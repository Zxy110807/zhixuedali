/**
 * 热学器材：烧杯、酒精灯（带三脚架）、温度计。
 * 仿真在 shared/studio/thermal.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上。
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { childrenOf, fin, itemById, type Item } from '../../../shared/studio/world';
import { CONTAINER_CAP } from '../../../shared/studio/thermal';
import { Glass, Ink, profiles, Rod, Ticks, Toon } from '../kit';
import { fmt } from '../../lib/drag';
import { world } from '../state';
import { mutate } from '../store';
import type { ItemDef } from '../types';

const BEAKER = profiles.beaker(0.46, 1.25);
const WATER = '#8CCBF2';
const RHO: Record<string, number> = { al: 2.7, cu: 8.9, fe: 7.9 }; // g/cm³

/**
 * 容器里固体占掉的体积（cm³）：金属块、冰块、小球放进水里会把水面顶高。
 * 浮在水面的冰排开的水等于它自己的质量，所以按质量算。
 */
export function solidVolume(it: Item): number {
  const water = Math.max(0, fin(it.state.water));
  let v = 0;
  for (const c of childrenOf(world, it.id)) {
    const m = Math.max(0, fin(c.state.m));
    if (c.type === 'block') v += m / (RHO[c.state.mat] ?? RHO.al);
    else if (c.type === 'ice') v += water > 1 ? m : 0;
    else if (c.type === 'ball') v += Math.max(0, fin(c.state.V));
  }
  return v;
}

/** 烧杯的外观。化学实验室的烧杯另加 tint（液体颜色随反应变）和 fizz（反应冒泡）。 */
export function BeakerView({ it, tint, fizz }: { it: Item; tint?: () => string; fizz?: () => boolean }) {
  const liquid = useRef<THREE.Mesh>(null);
  const ice = useRef<THREE.Mesh>(null);
  const bubbles = useRef<THREE.Group>(null);
  const steam = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const s = it.state, m = liquid.current;
    const h = 1.1 * Math.min(1.12, (Math.max(0, s.water ?? 0) + solidVolume(it)) / CONTAINER_CAP.beaker);
    if (m) {
      m.visible = h > 0.01; m.scale.y = Math.max(h, 0.001); m.position.y = 0.05 + h / 2;
      if (tint) (m.material as THREE.MeshToonMaterial).color.set(tint());
    }
    if (ice.current) { ice.current.visible = (s.ice ?? 0) > 0.5 && h > 0.05; ice.current.position.y = 0.05 + h; }
    t.current += dt;
    const g = bubbles.current;
    const bubbling = !!s.boil || !!(fizz && fizz());
    if (g) {
      g.visible = bubbling;
      if (bubbling) {
        g.children.forEach((b, i) => {
          const k = (t.current * (0.9 + i * 0.13) + i * 0.37) % 1;
          b.position.set(Math.cos(i * 2.4) * 0.22 * (1 - k * 0.5), 0.08 + k * h, Math.sin(i * 2.4) * 0.22 * (1 - k * 0.5));
          b.scale.setScalar(0.5 + k);
        });
      }
    }
    // 沸腾时冒出的水蒸气：一团团往上飘，越来越淡
    const st = steam.current;
    if (st) {
      const hot = s.boil || (s.heated && (s.Tw ?? 0) > 70);
      st.visible = !!hot;
      if (hot) {
        st.children.forEach((p, i) => {
          const k = (t.current * 0.45 + i / 4) % 1;
          p.position.set(Math.sin(i * 1.7 + t.current * 0.8) * 0.16, 1.28 + k * 1.1, Math.cos(i * 2.3 + t.current * 0.6) * 0.12);
          p.scale.setScalar(0.6 + k * 1.5);
          ((p as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - k);
        });
      }
    }
  });
  return (
    <>
      <mesh ref={liquid} position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.41, 0.41, 1, 28]} />
        <Toon color={WATER} opacity={0.85} />
        <Ink width={1.6} />
      </mesh>
      <mesh ref={ice} position={[0, 0.5, 0]} visible={false}>
        <cylinderGeometry args={[0.36, 0.36, 0.07, 20]} />
        <Toon color="#F4F8FF" />
        <Ink width={1.4} />
      </mesh>
      <group ref={bubbles} visible={false}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh key={i}><sphereGeometry args={[0.05, 8, 6]} /><meshBasicMaterial color="#fff" /></mesh>
        ))}
      </group>
      <group ref={steam} visible={false}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i}><sphereGeometry args={[0.12, 10, 8]} /><meshBasicMaterial color="#fff" transparent opacity={0.4} depthWrite={false} /></mesh>
        ))}
      </group>
      <Glass profile={BEAKER} position={[0, 0.012, 0]} /> {/* 杯底比台面高一点，玻璃底面不和台面重合（会闪） */}
      <Ticks r={0.47} from={0.2} to={1.1} step={0.3} major={2} />
    </>
  );
}

function BurnerView({ it }: { it: Item }) {
  const flame = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const g = flame.current;
    if (!g) return;
    const on = !!it.state.on;
    g.visible = on;
    if (!on) return;
    t.current += dt;
    g.scale.set(1, 1 + 0.12 * Math.sin(t.current * 17) + 0.07 * Math.sin(t.current * 29), 1);
  });
  return (
    <>
      <Rod from={[-0.55, 0, 0.45]} to={[-0.3, 1.1, 0.25]} r={0.035} color="#6B6874" />
      <Rod from={[0.55, 0, 0.45]} to={[0.3, 1.1, 0.25]} r={0.035} color="#6B6874" />
      <Rod from={[0, 0, -0.6]} to={[0, 1.1, -0.32]} r={0.035} color="#6B6874" />
      <mesh position={[0, 1.1, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.36, 0.035, 8, 28]} />
        <Toon color="#6B6874" />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <cylinderGeometry args={[0.3, 0.38, 0.6, 20]} />
        <Toon color="#DCE9FF" opacity={0.9} />
        <Ink width={2} />
      </mesh>
      <mesh position={[0, 0.68, 0]}>
        <cylinderGeometry args={[0.1, 0.14, 0.18, 14]} />
        <Toon color="#9AA3B5" />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 0.82, 0]}>
        <cylinderGeometry args={[0.03, 0.03, 0.12, 8]} />
        <Toon color="#F4F1EA" />
      </mesh>
      <group ref={flame} position={[0, 0.86, 0]} visible={false}>
        <mesh position={[0, 0.16, 0]}>
          <coneGeometry args={[0.12, 0.34, 14]} />
          <Toon color="#FF5B24" emissive="#FF5B24" />
          <Ink width={1.4} />
        </mesh>
        <mesh position={[0, 0.1, 0]}>
          <coneGeometry args={[0.065, 0.2, 12]} />
          <Toon color="#FFD43B" emissive="#FFD43B" />
        </mesh>
      </group>
    </>
  );
}

function ThermoView({ it }: { it: Item }) {
  const col = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = col.current;
    if (!m) return;
    const f = Math.min(1, Math.max(0, ((it.state.T ?? 22) + 20) / 140)); // 刻度范围 −20 ~ 120 ℃
    m.scale.y = Math.max(f, 0.01);
    m.position.y = 0.18 + (1.5 * f) / 2;
  });
  return (
    <>
      <mesh position={[0, 0.14, 0]}>
        <sphereGeometry args={[0.13, 14, 10]} />
        <Toon color="#E2392B" />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[0, 0.97, 0]}>
        <cylinderGeometry args={[0.08, 0.08, 1.7, 12]} />
        <Toon color="#F4F8FF" opacity={0.75} />
        <Ink width={1.6} />
      </mesh>
      <mesh ref={col} position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.034, 0.034, 1.5, 8]} />
        <Toon color="#E2392B" />
      </mesh>
    </>
  );
}

const water = (it: Item) => Math.max(0, it.state.water ?? 0);
const cap = CONTAINER_CAP.beaker;

export const beaker: ItemDef = {
  type: 'beaker',
  name: '烧杯',
  cat: 'thermal',
  hint: '250 mL。装水，可以放在酒精灯上加热，也可以把温度计、金属块、冰块放进去',
  size: [1.0, 1.3, 1.0],
  // 两个卡位：温度计和金属块可以同时放在杯里（做量热实验要一边放热一边看水温）
  slots: [
    { name: 'in', label: '放进杯里', pos: [-0.2, 0.1, 0], accepts: ['thermometer', 'block', 'ice', 'ball'] },
    { name: 'in2', label: '放进杯里（另一侧）', pos: [0.14, 0.1, 0.06], accepts: ['thermometer', 'block', 'ice', 'ball'] },
  ],
  init: () => ({ water: 200, Tw: 22, ice: 0, boil: false, heated: false }),
  actions: (it) => [
    { label: '加 50 g 水', run: (i) => mutate(() => { i.state.water = Math.min(cap, water(i) + 50); }) },
    { label: '倒掉 50 g', run: (i) => mutate(() => { i.state.water = Math.max(0, water(i) - 50); }) },
    { label: '倒空', run: (i) => mutate(() => { i.state.water = 0; i.state.ice = 0; }) },
  ],
  read: (it) => [
    ['水的质量', `${fmt(water(it), 0)} g`],
    ['水温', `${fmt(it.state.Tw, 1)} ℃`],
    ['状态', it.state.boil ? '沸腾' : it.state.heated ? '加热中' : water(it) > 0 ? '静置' : '空杯'],
  ],
  tags: (it) => [{
    at: [0.95, 0.75, 0],
    text: () => `${fmt(water(it), 0)} g · ${fmt(it.state.Tw, 1)} ℃${it.state.boil ? ' 沸腾' : ''}`,
    tone: () => (it.state.boil ? 'warn' : 'plain'),
  }],
  View: BeakerView,
};

export const burner: ItemDef = {
  type: 'burner',
  name: '酒精灯',
  cat: 'thermal',
  hint: '带三脚架。点燃后把烧杯、金属块放在上面加热',
  size: [1.2, 1.15, 1.2],
  slots: [{ name: 'top', label: '放在火焰上', pos: [0, 1.14, 0], accepts: ['beaker', 'cylinder', 'block'] }],
  init: () => ({ on: false }),
  actions: (it) => [{ label: it.state.on ? '熄灭' : '点燃', tone: it.state.on ? '' : 'sun', run: (i) => mutate(() => { i.state.on = !i.state.on; }) }],
  read: (it) => [['状态', it.state.on ? '燃烧中' : '已熄灭'], ['有效功率', it.state.on ? '120 W' : '0 W']],
  View: BurnerView,
};

export const thermometer: ItemDef = {
  type: 'thermometer',
  name: '温度计',
  cat: 'measure',
  hint: '插进液体里读液体温度，放在空气里读室温',
  size: [0.3, 1.9, 0.3],
  init: () => ({ T: 22 }),
  read: (it) => {
    const host = it.host ? itemById(world, it.host.id) : null;
    const what = !host ? '空气' : host.type === 'beaker' || host.type === 'cylinder' ? '液体' : host.type === 'block' ? '金属块' : '空气';
    return [['示数', `${fmt(it.state.T, 1)} ℃`], ['测量对象', what]];
  },
  tags: (it) => [{ at: [0, 2.1, 0], text: () => `${fmt(it.state.T, 1)} ℃` }],
  View: ThermoView,
};

/** 热学器材：烧杯、酒精灯、温度计。 */
export const thermalItems: ItemDef[] = [beaker, burner, thermometer];
