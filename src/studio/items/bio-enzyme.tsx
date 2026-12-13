/**
 * 生物实验室 · 酶的活性与酵母菌呼吸：胶头滴管（装生物试剂）、锥形瓶、气球。
 * 仿真在 shared/studio/bio-enzyme.js（试剂和反应登记在化学内核上）；这里只画外观、列操作和读数。
 * 容器里的液体颜色、沉淀、冒泡都由仿真算好放在 state 里，外观每帧直接读。
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { childrenOf, fin, type Item } from '../../../shared/studio/world';
import { BALLOON_MAX, BIO_REAGENT_IDS } from '../../../shared/studio/bio-enzyme';
import { DROPPER_CAP, SOLID_COLOR, gasList, newSol, reagentName, solOf, solidList, soluteList } from '../../../shared/studio/chem';
import { clamp, fmt } from '../../lib/drag';
import { Glass, INK, Ink, profiles, radiusAt, Toon } from '../kit';
import { world } from '../state';
import { mutate } from '../store';
import type { Action, ItemDef, ReadRow } from '../types';
import { DropperView, dropperInit } from './chem';

const WATER = '#8CCBF2', PAPER = '#F4F1EA', RED = '#E2392B', YELLOW = '#FFD43B';

/** 滴管里可以装的试剂（按钮按这个顺序列）。 */
export const REAGENT_IDS: string[] = BIO_REAGENT_IDS;

/* ------------------------------------------------------------------ 锥形瓶 */

const FLASK_R = 0.42, FLASK_H = 1.45, FLASK_NECK = 0.18, FLASK_CAP = 250;
const FLASK_PROFILE = profiles.flask(FLASK_R, FLASK_H, FLASK_NECK);
const LIQ_Y0 = 0.024, LIQ_INSET = 0.03, LIQ_SEG = 20, LIQ_RINGS = 6; // 瓶底比台面高出一点，玻璃底面不和台面重合

/** 锥形瓶的容积表：从瓶底往上每一小段的累计容积（mL），用来把水的体积换算成液面高度。 */
const LEVEL_N = 48;
const LEVEL_VOL: number[] = (() => {
  const out = [0];
  for (let i = 1; i <= LEVEL_N; i++) {
    const y0 = (FLASK_H * (i - 1)) / LEVEL_N, y1 = (FLASK_H * i) / LEVEL_N;
    const r0 = radiusAt(FLASK_PROFILE, y0), r1 = radiusAt(FLASK_PROFILE, y1);
    out.push(out[i - 1] + ((Math.PI * (r0 * r0 + r0 * r1 + r1 * r1)) / 3) * (y1 - y0) * 1000); // 1 单位³ = 1000 mL
  }
  return out;
})();
/** 多少毫升水对应的液面高度（世界单位）。 */
function levelOf(water: unknown): number {
  const v = clamp(fin(water), 0, LEVEL_VOL[LEVEL_N]);
  let lo = 0, hi = LEVEL_N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (LEVEL_VOL[mid] <= v) lo = mid; else hi = mid;
  }
  const span = LEVEL_VOL[hi] - LEVEL_VOL[lo];
  return (FLASK_H * (lo + (span > 0 ? (v - LEVEL_VOL[lo]) / span : 0))) / LEVEL_N;
}

/** 锥形瓶里的液体：液面高度跟着水量走，颜色跟着 state.color 走。 */
function FlaskLiquid({ it }: { it: Item }) {
  const body = useRef<THREE.Mesh>(null);
  const rim = useRef<THREE.Mesh>(null);
  // 一个单位圆柱（半径 1、高 1），每帧把顶点挪到液面以下的瓶壁轮廓上——只改顶点，不新建几何体
  const geo = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, LIQ_SEG, LIQ_RINGS), []);
  const base = useMemo(() => Float32Array.from(geo.getAttribute('position').array as ArrayLike<number>), [geo]);
  const shown = useRef(-1);
  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(() => {
    const m = body.current, r = rim.current;
    if (!m || !r) return;
    const level = levelOf(it.state.water);
    const on = level > LIQ_Y0 + 0.004;
    m.visible = on;
    r.visible = on;
    if (!on) return;
    if (Math.abs(level - shown.current) > 1e-4) {
      shown.current = level;
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      const a = pos.array as Float32Array;
      for (let i = 0; i < a.length; i += 3) {
        const y = LIQ_Y0 + (base[i + 1] + 0.5) * (level - LIQ_Y0);
        const rad = Math.max(0.001, radiusAt(FLASK_PROFILE, y) - LIQ_INSET);
        a[i] = base[i] * rad;
        a[i + 1] = y;
        a[i + 2] = base[i + 2] * rad;
      }
      pos.needsUpdate = true;
    }
    (m.material as THREE.MeshToonMaterial).color.set(it.state.color || WATER);
    // 液面上的一圈描边
    const rr = Math.max(0.001, radiusAt(FLASK_PROFILE, level) - LIQ_INSET);
    r.position.y = level;
    r.scale.set(rr, 1, rr);
  });
  return (
    <>
      <mesh ref={body} geometry={geo} frustumCulled={false} visible={false} renderOrder={1}>
        <Toon color={WATER} opacity={0.85} />
      </mesh>
      <mesh ref={rim} visible={false} renderOrder={1}>
        <cylinderGeometry args={[1, 1, 0.02, LIQ_SEG, 1, true]} />
        <meshBasicMaterial color={INK} side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}

/** 沉淀 / 没溶的固体：沉在瓶底的一薄层，颜色跟着最多的那种固体走。 */
function SolidLayer({ it, r, y0 }: { it: Item; r: number; y0: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const solid = (it.state.solid ?? {}) as Record<string, unknown>;
    let n = 0, top = '', tn = 0;
    for (const id in solid) {
      const v = fin(solid[id]);
      n += v;
      if (v > tn) { tn = v; top = id; }
    }
    const h = Math.min(0.2, n * 40); // 1 mmol 约 4 mm 高
    m.visible = h > 0.004;
    if (!m.visible) return;
    m.scale.y = Math.max(h, 0.001);
    m.position.y = y0 + h / 2;
    (m.material as THREE.MeshToonMaterial).color.set(SOLID_COLOR[top] ?? PAPER);
  });
  return (
    <mesh ref={ref} position={[0, y0, 0]} visible={false}>
      <cylinderGeometry args={[r, r, 1, 20]} />
      <Toon color={PAPER} />
    </mesh>
  );
}

/** 反应冒出的气泡：在液体里往上冒，贴着瓶壁收窄。 */
function Fizz({ it }: { it: Item }) {
  const ref = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    const on = fin(it.state.bubbling) > 1e-7;
    g.visible = on;
    if (!on) return;
    t.current += dt;
    const top = levelOf(it.state.water);
    const deep = Math.max(0.01, top - LIQ_Y0); // 液体只有薄薄一层时，气泡也跟着变小
    g.children.forEach((b, i) => {
      const k = (t.current * (0.8 + i * 0.17) + i * 0.31) % 1;
      const y = LIQ_Y0 + 0.02 + k * Math.max(0.02, deep - 0.03);
      const rad = Math.max(0.02, radiusAt(FLASK_PROFILE, y) - LIQ_INSET) * 0.6;
      b.position.set(Math.cos(i * 2.4) * rad, y, Math.sin(i * 2.4) * rad);
      b.scale.setScalar(Math.min(0.5 + k * 0.8, 0.3 + deep * 8));
    });
  });
  return (
    <group ref={ref} visible={false}>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i}><sphereGeometry args={[0.035, 8, 6]} /><meshBasicMaterial color="#fff" /></mesh>
      ))}
    </group>
  );
}

function FlaskView({ it }: { it: Item }) {
  return (
    <>
      <FlaskLiquid it={it} />
      <SolidLayer it={it} r={FLASK_R * 0.8} y0={LIQ_Y0} />
      <Fizz it={it} />
      <Glass profile={FLASK_PROFILE} position={[0, 0.012, 0]} />
    </>
  );
}

/** 倒掉 v 毫升液体：溶质按比例跟着走，固体留下。 */
function drain(s: Record<string, any>, v: number) {
  const have = Math.max(0, fin(s.water)), k = have > 0 ? Math.min(1, v / have) : 0;
  for (const sp in s.sol ?? {}) s.sol[sp] = fin(s.sol[sp]) * (1 - k);
  s.water = have * (1 - k);
  if (k >= 1) s.indicator = '';
}

/** 容器的读数：液体、pH、温度、溶质、固体、气体。 */
function vesselRead(it: Item): ReadRow[] {
  const s = solOf(it);
  const list = (rows: [string, number][]) => rows.slice(0, 4).map(([n, v]) => `${n} ${fmt(v * 1000, 2)}`).join('、') || '无';
  const small = (t: string) => <span className="lab-small">{t}</span>;
  return [
    ['液体', `${fmt(Math.max(0, fin(s.water)), 0)} g`],
    ['pH', fmt(fin(s.ph, 7), 2)],
    ['温度', `${fmt(fin(s.Tw, 22), 1)} ℃`],
    ['溶质 / mmol', small(list(soluteList(s)))],
    ['固体 / mmol', small(list(solidList(s)))],
    ['气体 / mmol', small(list(gasList(s)))],
  ];
}
const phTone = (it: Item) => (fin(it.state.ph, 7) < 3 || fin(it.state.ph, 7) > 11 ? 'warn' : 'plain');

/** 宿主器材的某个卡位上现在有没有挂着东西。 */
const onSlot = (host: Item, slot: string) => childrenOf(world, host.id).some((c) => c.host?.slot === slot);

export const flask: ItemDef = {
  type: 'flask',
  name: '锥形瓶',
  cat: 'apparatus',
  hint: '250 mL。滴管挂到瓶口可以滴加试剂；套上气球，瓶里产生的气体不逸散，会把气球吹大（套气球前先取下滴管）',
  size: [0.95, 1.6, 0.95],
  slots: [
    // 瓶口一次只容得下一件东西：滴管和气球不能同时挂在瓶口上
    { name: 'drop', label: '滴加液体', pos: [0, FLASK_H + 0.05, 0], accepts: ['dropper'], open: (h) => !onSlot(h, 'mouth') },
    { name: 'in', label: '插温度计', pos: [-0.08, 0.1, 0.05], accepts: ['thermometer'] },
    { name: 'mouth', label: '套气球', pos: [0, FLASK_H, 0], accepts: ['balloon'], open: (h) => !onSlot(h, 'drop') },
  ],
  init: () => ({ water: 0, Tw: 22, ...newSol(FLASK_CAP) }),
  actions: () => [
    { label: '加 50 g 水', run: (i) => mutate(() => { i.state.water = Math.min(FLASK_CAP, Math.max(0, fin(i.state.water)) + 50); }) },
    { label: '倒掉 50 g', run: (i) => mutate(() => drain(i.state, 50)) },
    { label: '倒空', run: (i) => mutate(() => { Object.assign(i.state, newSol(FLASK_CAP), { water: 0 }); }) },
  ],
  read: vesselRead,
  tags: (it) => [{
    at: [0.72, 0.95, 0],
    text: () => `pH ${fmt(fin(it.state.ph, 7), 2)} · ${fmt(fin(it.state.Tw, 22), 0)} ℃`,
    tone: () => phTone(it),
  }],
  View: FlaskView,
};

/* ------------------------------------------------------------------ 胶头滴管 */

export const dropper: ItemDef = {
  type: 'dropper',
  name: '胶头滴管',
  cat: 'apparatus',
  hint: '先在下面选要吸的试剂，再挂到烧杯、试管或锥形瓶的瓶口上，液体就一滴一滴加进去',
  size: [0.34, 1.5, 0.34],
  init: dropperInit,
  actions: (it) => REAGENT_IDS.map((id): Action => ({
    label: `吸${reagentName(id)}`,
    tone: it.state.reagent === id ? 'sun' : '',
    run: (i) => mutate(() => { i.state.reagent = id; i.state.ml = DROPPER_CAP; }),
  })),
  read: (it) => [
    ['试剂', reagentName(it.state.reagent)],
    ['余量', `${fmt(Math.max(0, fin(it.state.ml)), 2)} mL`],
    ['状态', it.state.dripping ? '正在滴加' : fin(it.state.ml) > 0.01 ? '待用' : '空了'],
  ],
  tags: (it) => [{ at: [0.3, 1.0, 0], text: () => `${reagentName(it.state.reagent)} ${fmt(Math.max(0, fin(it.state.ml)), 1)} mL` }],
  View: DropperView,
};

/* ------------------------------------------------------------------ 气球 */

const NECK_H = 0.22; // 气球嘴的高度

function BalloonView({ it }: { it: Item }) {
  const body = useRef<THREE.Mesh>(null);
  const on = !!it.host; // 套在瓶口上：气球嘴往下套住瓶颈；放在台面上：嘴朝下立着
  const neck = on ? 1 : 0.62;
  useFrame(() => {
    const m = body.current;
    if (!m) return;
    const vol = clamp(fin(it.state.vol), 0, BALLOON_MAX);
    // 球的半径：V = 4/3·π·r³（1 单位 = 10 cm）；没气的时候瘪着
    const r = Math.max(0.13, Math.cbrt((3 * vol) / (4 * Math.PI)) / 10);
    const tall = vol < 5 ? 1.2 : 1;
    m.scale.set(r, r * tall, r);
    m.position.y = (on ? 0.04 : NECK_H) + r * tall * 0.95;
  });
  return (
    <>
      <mesh ref={body} position={[0, NECK_H + 0.12, 0]}>
        <sphereGeometry args={[1, 24, 18]} />
        <Toon color={RED} />
        <Ink width={2.2} />
      </mesh>
      <mesh position={[0, on ? -0.05 : NECK_H / 2, 0]} scale={[neck, 1, neck]}>
        <cylinderGeometry args={[0.2, 0.215, NECK_H, 18]} />
        <Toon color={RED} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, on ? -0.02 : 0.03, 0]} scale={[neck, 1, neck]}>
        <cylinderGeometry args={[0.235, 0.235, 0.06, 18]} />
        <Toon color={YELLOW} />
        <Ink width={1.4} />
      </mesh>
    </>
  );
}

export const balloon: ItemDef = {
  type: 'balloon',
  name: '气球',
  cat: 'apparatus',
  hint: '套在锥形瓶口上，瓶里产生的气体不逸散，会把气球吹大（瓶口挂着滴管时先取下滴管）',
  size: [1.05, 1.35, 1.05],
  init: () => ({ vol: 0 }),
  actions: () => [{ label: '放气', run: (i) => mutate(() => { i.state.vol = 0; }) }],
  read: (it) => [
    ['体积', `${fmt(fin(it.state.vol), 0)} mL`],
    ['状态', it.host ? '套在瓶口上' : '放在台面上'],
  ],
  tags: (it) => [{ at: [0.62, 0.75, 0], text: () => `${fmt(fin(it.state.vol), 0)} mL` }],
  View: BalloonView,
};

/** 生物实验室 · 酶的活性与酵母菌呼吸：胶头滴管、锥形瓶、气球。 */
export const bioEnzymeItems: ItemDef[] = [dropper, flask, balloon];
