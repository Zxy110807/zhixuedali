/**
 * 光学器材：光具座、蜡烛、凸透镜、光屏。
 * 仿真在 shared/studio/optics.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度；挂在光具座上时原点在导轨顶面，y 向上。
 * 光轴在导轨顶面以上 OPT_AXIS 处——蜡烛火焰底端、透镜光心、光屏中心都在这个高度。
 */
import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { childrenOf, fin, itemById, type Item } from '../../../shared/studio/world';
import { OPT_AXIS, OPT_CLEAR, OPT_F, OPT_H, OPT_RAIL_TOP, OPT_RAY_MAX, OPT_SLOTS, slotName, type RaySeg } from '../../../shared/studio/optics';
import { Block, GlassMat, Ink, INK, Toon } from '../kit';
import { clamp, fmt } from '../../lib/drag';
import { world } from '../state';
import { mutate } from '../store';
import type { Action, ItemDef, ReadRow, SlotDef } from '../types';

const METAL = '#9AA3B5', DARK = '#6B6874', PAPER = '#F4F1EA';
const FLAME = '#FF5B24', FLAME_IN = '#FFD43B', RAY = '#FF5B24', RAY_GHOST = '#FFB08A';
const AXIS_Y = OPT_RAIL_TOP + OPT_AXIS; // 光轴在光具座局部坐标里的高度
const TICKS = [-40, -30, -20, -10, 0, 10, 20, 30, 40]; // 每 10 cm 一个刻度
const FLAME_H = 0.3; // 火焰的基准高度（对应物高 3 cm），物高变了就按比例缩放
const LENS_R = 0.6; // 透镜半径 6 cm：物高最大 6 cm 时平行光也还在镜面内
const IMG_MAX = 0.62; // 光屏上画得下的最大像高

/* ------------------------------------------------------------------ 光具座 */

function BenchView({ it }: { it: Item }) {
  const rays = useRef<(THREE.Mesh | null)[]>([]);
  const ticks = useRef<THREE.InstancedMesh>(null);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const dir = useMemo(() => new THREE.Vector3(), []);

  useLayoutEffect(() => {
    const m = ticks.current;
    if (!m) return;
    const o = new THREE.Object3D();
    TICKS.forEach((cm, i) => {
      const big = cm === 0; // 中间的 0 刻度长一点
      o.position.set(cm / 10, big ? 0.47 : 0.5, 0.32);
      o.scale.set(big ? 1.5 : 1, big ? 1.6 : 1, 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, []);

  // 光线：细长圆柱，位置、朝向、长度每帧按仿真结果改；虚像的反向延长线画成淡色
  useFrame(() => {
    const list: RaySeg[] = Array.isArray(it.state.rays) ? it.state.rays : [];
    for (let i = 0; i < OPT_RAY_MAX; i++) {
      const m = rays.current[i];
      if (!m) continue;
      const g = list[i];
      if (!g || g.length < 4 || !Number.isFinite(g[0] + g[1] + g[2] + g[3])) { m.visible = false; continue; }
      const x1 = g[0] / 10, y1 = AXIS_Y + g[1] / 10, x2 = g[2] / 10, y2 = AXIS_Y + g[3] / 10;
      dir.set(x2 - x1, y2 - y1, 0);
      const len = dir.length();
      if (len < 1e-4) { m.visible = false; continue; }
      m.visible = true;
      m.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0);
      m.quaternion.setFromUnitVectors(up, dir.divideScalar(len));
      m.scale.set(1, len, 1);
      const ghost = (g[4] ?? 0) > 0.5;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set(ghost ? RAY_GHOST : RAY);
      mat.opacity = ghost ? 0.55 : 0.95;
    }
  });

  return (
    <>
      <Block size={[8, 0.36, 0.6]} position={[0, 0.42, 0]} color={METAL} />
      <Block size={[0.5, 0.24, 1]} position={[-3.75, 0.12, 0]} color={DARK} />
      <Block size={[0.5, 0.24, 1]} position={[3.75, 0.12, 0]} color={DARK} />
      <instancedMesh ref={ticks} args={[undefined, undefined, TICKS.length]} frustumCulled={false}>
        <boxGeometry args={[0.03, 0.14, 0.05]} />
        <meshBasicMaterial color={INK} />
      </instancedMesh>
      {Array.from({ length: OPT_RAY_MAX }, (_, i) => (
        <mesh key={i} ref={(m) => { rays.current[i] = m; }} visible={false}>
          <cylinderGeometry args={[0.026, 0.026, 1, 6]} />
          <meshBasicMaterial color={RAY} transparent opacity={0.95} depthWrite={false} />
        </mesh>
      ))}
    </>
  );
}

const BENCH_SLOTS: SlotDef[] = OPT_SLOTS.map((cm) => ({
  name: slotName(cm),
  label: `${cm} cm`,
  pos: [cm / 10, OPT_RAIL_TOP, 0],
  accepts: ['candle', 'lens', 'screen'],
}));

const NO_IMAGE: Record<string, string> = {
  nolens: '还没放凸透镜',
  noobject: '蜡烛没点燃，或透镜被遮住',
  none: '物距太近，或正好等于焦距',
};
const sizeWord = (m: number) => (Math.abs(Math.abs(m) - 1) < 0.005 ? '等大' : Math.abs(m) > 1 ? '放大' : '缩小');

function benchRead(it: Item): ReadRow[] {
  const s = it.state, kind = String(s.kind ?? 'nolens');
  if (kind !== 'real' && kind !== 'virtual') {
    return [['状态', NO_IMAGE[kind] ?? '不成像'], ['焦距', fin(s.f, 0) > 0 ? `${fmt(fin(s.f, 0), 0)} cm` : '—']];
  }
  const m = fin(s.m, 0), sharp = fin(s.sharp, 0);
  return [
    ['物距 u', `${fmt(fin(s.u, 0), 1)} cm`],
    ['像距 v', `${fmt(fin(s.v, 0), 1)} cm`],
    ['像的性质', `${m < 0 ? '倒立' : '正立'}${sizeWord(m)}${kind === 'real' ? '实像' : '虚像'}`],
    ['放大率', fmt(Math.abs(m), 2)],
    ['像高', `${fmt(Math.abs(fin(s.imgH, 0)), 1)} cm`],
    ['像的位置', `${fmt(fin(s.imgX, 0), 1)} cm`],
    ['光屏上的像', sharp > 0 ? `清晰度 ${fmt(sharp * 100, 0)}%` : '接不到像'],
  ];
}

function benchTag(it: Item): string {
  const s = it.state, kind = String(s.kind ?? 'nolens');
  if (kind === 'real') return `物距 ${fmt(fin(s.u, 0), 1)} cm · 像距 ${fmt(fin(s.v, 0), 1)} cm`;
  if (kind === 'virtual') return `虚像 · 像距 ${fmt(Math.abs(fin(s.v, 0)), 1)} cm`;
  if (kind === 'noobject') {
    const kids = childrenOf(world, it.id);
    if (!kids.some((c) => c.type === 'candle')) return '还没放蜡烛';
    return kids.some((c) => c.type === 'lens' && c.state.blocked) ? '透镜被遮住了' : '蜡烛还没点燃';
  }
  return NO_IMAGE[kind] ?? '不成像';
}

const bench: ItemDef = {
  type: 'bench',
  name: '光具座',
  cat: 'opt',
  hint: '80 cm 长的导轨，刻度以中间为 0。把蜡烛、凸透镜、光屏拖到导轨上，就能研究凸透镜成像',
  size: [8.6, 0.6, 1.2],
  slots: BENCH_SLOTS,
  init: () => ({ u: 0, v: 0, m: 0, f: 0, kind: 'nolens', imgX: 0, imgH: 0, sharp: 0, rays: [], ok: false }),
  read: benchRead,
  tags: (it) => [{ at: [0, 0.15, 1], text: () => benchTag(it), tone: () => (it.state.ok ? 'ok' : 'plain') }],
  View: BenchView,
};

/* ------------------------------------------------------------------ 蜡烛 */

function CandleView({ it }: { it: Item }) {
  const flame = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const g = flame.current;
    if (!g) return;
    g.visible = !!it.state.lit;
    if (!g.visible) return;
    t.current += dt;
    const k = clamp(fin(it.state.h, 3), 0.5, 20) / 3; // 物高 3 cm 时火焰是基准大小
    const w = 0.8 + 0.2 * k;
    g.scale.set(w, k * (1 + 0.1 * Math.sin(t.current * 15) + 0.06 * Math.sin(t.current * 27)), w);
    g.rotation.z = 0.05 * Math.sin(t.current * 9);
  });
  return (
    <>
      <Block size={[0.5, 0.12, 0.6]} position={[0, 0.06, 0]} color={DARK} />
      <mesh position={[0, 0.42, 0]}>
        <cylinderGeometry args={[0.06, 0.08, 0.6, 12]} />
        <Toon color={METAL} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 0.79, 0]}>
        <cylinderGeometry args={[0.17, 0.1, 0.14, 14]} />
        <Toon color={DARK} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 1.17, 0]}>
        <cylinderGeometry args={[0.1, 0.1, 0.62, 14]} />
        <Toon color={PAPER} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 1.49, 0]}>
        <cylinderGeometry args={[0.014, 0.014, 0.06, 6]} />
        <meshBasicMaterial color={INK} />
      </mesh>
      <group ref={flame} position={[0, OPT_AXIS, 0]}>
        <mesh position={[0, FLAME_H / 2, 0]}>
          <coneGeometry args={[0.1, FLAME_H, 14]} />
          <Toon color={FLAME} emissive={FLAME} />
          <Ink width={1.4} />
        </mesh>
        <mesh position={[0, 0.09, 0]}>
          <coneGeometry args={[0.055, 0.18, 12]} />
          <Toon color={FLAME_IN} emissive={FLAME_IN} />
        </mesh>
      </group>
    </>
  );
}

const candle: ItemDef = {
  type: 'candle',
  name: '蜡烛',
  cat: 'opt',
  hint: '火焰底端在光轴上，火焰顶端到光轴的高度就是物高。拖到光具座的导轨上再调',
  size: [0.6, 2.3, 0.6],
  init: () => ({ h: 3, lit: true }),
  actions: (it) => {
    const cur = fin(it.state.h, 3);
    const acts: Action[] = OPT_H.map((h) => ({
      label: `火焰高 ${h} cm`,
      tone: Math.abs(cur - h) < 0.01 ? 'sun' : '',
      run: (i) => mutate(() => { i.state.h = h; }),
    }));
    acts.push({
      label: it.state.lit ? '熄灭' : '点燃',
      tone: it.state.lit ? '' : 'sun',
      run: (i) => mutate(() => { i.state.lit = !i.state.lit; }),
    });
    return acts;
  },
  read: (it) => [
    ['物高', `${fmt(fin(it.state.h, 3), 0)} cm`],
    ['状态', it.state.lit ? '燃烧中' : '已熄灭'],
  ],
  tags: (it) => [{
    at: [-0.35, 2.45, 0],
    text: () => (it.state.lit ? `火焰高 ${fmt(fin(it.state.h, 3), 0)} cm` : '已熄灭'),
    tone: () => (it.state.lit ? 'plain' : 'warn'),
  }],
  View: CandleView,
};

/* ------------------------------------------------------------------ 凸透镜 */

function LensView({ it }: { it: Item }) {
  const lens = useRef<THREE.Mesh>(null);
  const block = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const f = clamp(fin(it.state.f, 10), 1, 100);
    if (lens.current) lens.current.scale.x = clamp(1.6 / f, 0.1, 0.32); // 焦距越短，透镜越厚
    if (block.current) block.current.visible = !!it.state.blocked;
  });
  return (
    <>
      <Block size={[0.5, 0.12, 0.6]} position={[0, 0.06, 0]} color={DARK} />
      <mesh position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.06, 0.08, 0.76, 12]} />
        <Toon color={METAL} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, OPT_AXIS, 0]} rotation-y={Math.PI / 2}>
        <torusGeometry args={[LENS_R + 0.03, 0.045, 8, 40]} />
        <Toon color={DARK} />
        <Ink width={1.8} />
      </mesh>
      <mesh ref={lens} position={[0, OPT_AXIS, 0]} scale={[0.3, 1, 1]} renderOrder={2}>
        <sphereGeometry args={[LENS_R, 32, 20]} />
        <GlassMat tint="#DDEFFF" opacity={0.35} />
        <Ink glass width={2} />
      </mesh>
      <mesh ref={block} position={[0, OPT_AXIS, 0]} rotation-z={Math.PI / 2} visible={false}>
        <cylinderGeometry args={[LENS_R + 0.09, LENS_R + 0.09, 0.44, 28]} />
        <Toon color={INK} />
        <Ink width={1.8} color="#6B6874" />
      </mesh>
    </>
  );
}

const lens: ItemDef = {
  type: 'lens',
  name: '凸透镜',
  cat: 'opt',
  hint: '光心在光轴上。拖到光具座的导轨上，可以换焦距，也可以用挡板遮光',
  size: [1.3, 2.3, 1.4], // 镜面比支架宽：点击框要盖住整面镜子，边缘才点得中
  init: () => ({ f: 10, blocked: false }),
  actions: (it) => {
    const cur = fin(it.state.f, 10);
    const acts: Action[] = OPT_F.map((f) => ({
      label: `焦距 ${f} cm`,
      tone: Math.abs(cur - f) < 0.01 ? 'sun' : '',
      run: (i) => mutate(() => { i.state.f = f; }),
    }));
    acts.push({
      label: it.state.blocked ? '取下遮光片' : '遮光',
      tone: it.state.blocked ? 'sun' : '',
      run: (i) => mutate(() => { i.state.blocked = !i.state.blocked; }),
    });
    return acts;
  },
  read: (it) => [
    ['焦距', `${fmt(fin(it.state.f, 10), 0)} cm`],
    ['状态', it.state.blocked ? '已遮光' : '正常'],
  ],
  tags: (it) => [{
    at: [0, 2.8, 0],
    text: () => (it.state.blocked ? '已遮光' : `焦距 ${fmt(fin(it.state.f, 10), 0)} cm`),
    tone: () => (it.state.blocked ? 'warn' : 'plain'),
  }],
  View: LensView,
};

/* ------------------------------------------------------------------ 光屏 */

/** 像的性质：放大还是缩小要看光具座算出来的放大率。 */
function nature(it: Item): string {
  const s = it.state;
  if (!s.show) return '光屏上接不到像';
  if (fin(s.sharp, 0) < OPT_CLEAR) return '像模糊';
  const host = it.host ? itemById(world, it.host.id) : null;
  const m = host && host.type === 'bench' ? fin(host.state.m, 1) : fin(s.h, 0) < 0 ? -1 : 1;
  return `清晰的${s.inverted ? '倒立' : '正立'}${sizeWord(m)}实像`;
}

function ScreenView({ it }: { it: Item }) {
  const img = useRef<THREE.Group>(null);
  const parts = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(() => {
    const g = img.current;
    if (!g) return;
    const s = it.state, h = fin(s.h, 0);
    g.visible = !!s.show && Number.isFinite(h);
    if (!g.visible) return;
    const sharp = clamp(fin(s.sharp, 0), 0, 1);
    const tall = Math.abs(h) / 10; // 像高（世界单位）
    // 倒立的像尖端朝下；太大就只画得下屏上这一段
    g.rotation.x = h < 0 ? Math.PI : 0;
    g.scale.set(0.14, clamp(tall, 0.04, IMG_MAX), clamp(tall * 0.34, 0.03, 0.42) / 0.3);
    const [blur, outer, inner] = parts.current;
    const k = 1 - sharp; // 越糊：外圈越大越淡，火焰本身越淡
    if (blur) {
      blur.scale.set(1 + k * 0.9, 1 + k * 0.25, 1 + k * 0.9);
      (blur.material as THREE.MeshToonMaterial).opacity = 0.4 * k;
    }
    if (outer) (outer.material as THREE.MeshToonMaterial).opacity = 0.15 + 0.8 * sharp;
    if (inner) (inner.material as THREE.MeshToonMaterial).opacity = 0.1 + 0.85 * sharp;
  });
  return (
    <>
      <Block size={[0.5, 0.12, 0.6]} position={[0, 0.06, 0]} color={DARK} />
      <mesh position={[0, 0.46, 0]}>
        <cylinderGeometry args={[0.06, 0.08, 0.68, 12]} />
        <Toon color={METAL} />
        <Ink width={1.6} />
      </mesh>
      <Block size={[0.04, 1.4, 1.2]} position={[0, OPT_AXIS, 0]} color={PAPER} />
      <group ref={img} position={[0, OPT_AXIS, 0]} visible={false}>
        <mesh ref={(m) => { parts.current[0] = m; }} position={[0, 0.5, 0]} renderOrder={1}>
          <coneGeometry args={[0.3, 1, 16]} />
          <Toon color={FLAME} opacity={0.4} />
        </mesh>
        <mesh ref={(m) => { parts.current[1] = m; }} position={[0, 0.5, 0]} renderOrder={2}>
          <coneGeometry args={[0.3, 1, 16]} />
          <Toon color={FLAME} opacity={0.9} />
        </mesh>
        <mesh ref={(m) => { parts.current[2] = m; }} position={[0, 0.36, 0]} renderOrder={3}>
          <coneGeometry args={[0.17, 0.72, 14]} />
          <Toon color={FLAME_IN} opacity={0.9} />
        </mesh>
      </group>
    </>
  );
}

const screen: ItemDef = {
  type: 'screen',
  name: '光屏',
  cat: 'opt',
  hint: '白色方屏，中心在光轴上。拖到光具座的导轨上，来回移动它找到最清晰的像',
  size: [0.5, 2.3, 1.4],
  init: () => ({ show: false, sharp: 0, h: 0, inverted: false }),
  read: (it) => [
    ['像的性质', nature(it)],
    ['像高', it.state.show ? `${fmt(Math.abs(fin(it.state.h, 0)), 1)} cm` : '—'],
    ['清晰度', it.state.show ? `${fmt(fin(it.state.sharp, 0) * 100, 0)}%` : '—'],
  ],
  tags: (it) => [{
    at: [0.35, 2.45, 0],
    text: () => nature(it),
    tone: () => (!it.state.show ? 'plain' : fin(it.state.sharp, 0) >= OPT_CLEAR ? 'ok' : 'warn'),
  }],
  View: ScreenView,
};

export const opticsItems: ItemDef[] = [bench, candle, lens, screen];
