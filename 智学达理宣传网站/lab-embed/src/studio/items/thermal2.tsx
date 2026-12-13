/**
 * 热学补充器材：金属块、冰块、量筒。
 * 仿真在 shared/studio/thermal.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上。
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { childrenOf, fin, itemById, type Item } from '../../../shared/studio/world';
import { C_MAT, CONTAINER_CAP, MAT_NAME, addWater, emptyContainer, pourWater, refreezeIce } from '../../../shared/studio/thermal';
import { Glass, Ink, profiles, Ticks, Toon } from '../kit';
import { clamp, fmt } from '../../lib/drag';
import { world } from '../state';
import { mutate } from '../store';
import type { ItemDef } from '../types';
import { solidVolume } from './thermal';

const WATER = '#8CCBF2';
const ICE = '#F4F8FF';
const LABEL = '#F4F1EA';
/** 三种金属的颜色：铝（浅灰）、铜（橙）、铁（深灰）。 */
const MAT_COLOR: Record<string, string> = { al: '#9AA3B5', cu: '#FF5B24', fe: '#6B6874' };
/** 同一套颜色，useFrame 里直接改材质颜色用。 */
const MAT_TINT: Record<string, THREE.Color> = Object.fromEntries(Object.entries(MAT_COLOR).map(([k, v]) => [k, new THREE.Color(v)]));
/** 烧到几百度时金属发红。 */
const HOT = new THREE.Color('#FF5B24');
const MATS = ['al', 'cu', 'fe'];
const BLOCK_MASS = [50, 100, 200];
const ICE_MASS = [20, 50, 100];

/** state 里的材料名是不是真的金属；不是（比如坏数据）就按铝算。 */
const matKey = (it: Item): string => (typeof it.state.mat === 'string' && Object.prototype.hasOwnProperty.call(C_MAT, it.state.mat) ? it.state.mat : 'al');
const tone = (on: boolean): '' | 'sun' => (on ? 'sun' : '');
const num = (v: unknown, d: number) => fin(v, d);

/* ------------------------------------------------------------------ 金属块 */

function BlockView({ it }: { it: Item }) {
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = it.state, g = group.current;
    if (g) {
      // 质量越大块越大；底面大小有上限，放进量筒里不会穿出玻璃
      const k = clamp(num(s.m, 100), 20, 400) / 100;
      const flat = clamp(Math.cbrt(k), 0.75, 1.05);
      g.scale.set(flat, clamp(Math.sqrt(k), 0.7, 1.45), flat);
    }
    const m = body.current;
    if (m) {
      // 150 ℃ 以下是金属本色，越烧越红（直接改材质的颜色，不重绘）
      const hot = clamp((num(s.T, 22) - 150) / 350, 0, 1);
      const mat = m.material as THREE.MeshToonMaterial;
      mat.color.copy(MAT_TINT[matKey(it)]).lerp(HOT, hot * 0.85);
      mat.emissive.setRGB(hot * 0.25, hot * 0.04, 0);
    }
  });
  return (
    <group ref={group}>
      <mesh ref={body} position={[0, 0.18, 0]}>
        <boxGeometry args={[0.4, 0.36, 0.4]} />
        <Toon color={MAT_COLOR[matKey(it)]} />
        <Ink width={2.2} />
      </mesh>
      <mesh position={[0, 0.18, 0.203]}>
        <boxGeometry args={[0.22, 0.12, 0.012]} />
        <Toon color={LABEL} />
      </mesh>
    </group>
  );
}

export const block: ItemDef = {
  type: 'block',
  name: '金属块',
  cat: 'thermal',
  hint: '可以放在酒精灯上加热，也可以放进烧杯或量筒的水里',
  size: [0.6, 0.5, 0.6],
  init: () => ({ mat: 'al', m: 100, T: num(world.env.temp, 22) }),
  actions: (it) => [
    ...MATS.map((mat) => ({ label: MAT_NAME[mat], tone: tone(matKey(it) === mat), run: (i: Item) => mutate(() => { i.state.mat = mat; }) })),
    ...BLOCK_MASS.map((m) => ({ label: `${m} g`, tone: tone(Math.abs(num(it.state.m, 100) - m) < 1), run: (i: Item) => mutate(() => { i.state.m = m; }) })),
  ],
  read: (it) => [
    ['材料', MAT_NAME[matKey(it)]],
    ['质量', `${fmt(num(it.state.m, 100), 0)} g`],
    ['温度', `${fmt(num(it.state.T, 22), 1)} ℃`],
    ['比热容', `${fmt(C_MAT[matKey(it)], 3)} J/(g·℃)`],
  ],
  tags: (it) => [{
    at: [0, 0.66, 0],
    text: () => `${fmt(num(it.state.T, 22), 1)} ℃`,
    tone: () => (num(it.state.T, 22) > 100 ? 'warn' : 'plain'),
  }],
  View: BlockView,
};

/* ------------------------------------------------------------------ 冰块 */

/** 冰现在是「冰」「正在融化」还是「已经化完」。 */
function iceStatus(it: Item): string {
  const s = it.state;
  if (s.melted || num(s.m, 50) <= 0) return '已融化';
  if (num(s.T, -5) < -0.05) return '冰';
  const host = it.host ? itemById(world, it.host.id) : null;
  if (host && (host.type === 'beaker' || host.type === 'cylinder')) return num(host.state.Tw, 0) > 0 ? '正在融化' : '冰';
  return num(world.env.temp, 22) > 0 ? '正在融化' : '冰';
}

function IceView({ it }: { it: Item }) {
  const cube = useRef<THREE.Group>(null);
  const puddle = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = it.state, m = num(s.m, 50), gone = !!s.melted || m <= 0.01;
    const host = it.host ? itemById(world, it.host.id) : null;
    const inCup = !!host && (host.type === 'beaker' || host.type === 'cylinder');
    const c = cube.current, p = puddle.current;
    if (c) { c.visible = !gone; c.scale.setScalar(clamp(Math.cbrt(m / 100), 0.15, 1.05)); } // 融化时越化越小
    if (p) p.visible = gone && !inCup; // 化在容器里的冰变成了容器里的水，不再画水摊
  });
  return (
    <>
      <group ref={cube}>
        {/* renderOrder 比水靠后：沉在水里的冰块不会被半透明的水盖住 */}
        <mesh position={[0, 0.2, 0]} rotation={[0, 0.4, 0]} renderOrder={1}>
          <boxGeometry args={[0.4, 0.4, 0.4]} />
          <Toon color={ICE} opacity={0.92} />
          <Ink width={2} />
        </mesh>
      </group>
      <mesh ref={puddle} position={[0, 0.012, 0]} visible={false}>
        <cylinderGeometry args={[0.2, 0.22, 0.024, 24]} />
        <Toon color={WATER} opacity={0.85} />
        <Ink width={1.4} />
      </mesh>
    </>
  );
}

export const ice: ItemDef = {
  type: 'ice',
  name: '冰块',
  cat: 'thermal',
  hint: '放在空气里会慢慢融化；放进水里可以做冰水混合物',
  size: [0.6, 0.5, 0.6],
  init: () => ({ m: 50, T: -5, melted: false }),
  actions: (it) => [
    ...ICE_MASS.map((m) => ({ label: `${m} g`, tone: tone(!it.state.melted && Math.abs(num(it.state.m, 50) - m) < 1), run: (i: Item) => mutate(() => { refreezeIce(i, m); }) })),
    { label: '重新冻一块', tone: tone(!!it.state.melted), run: (i) => mutate(() => { refreezeIce(i); }) },
  ],
  read: (it) => [
    ['质量', `${fmt(num(it.state.m, 0), 1)} g`],
    ['温度', `${fmt(num(it.state.T, -5), 1)} ℃`],
    ['状态', iceStatus(it)],
  ],
  tags: (it) => [{
    at: [0, 0.66, 0],
    text: () => (it.state.melted || num(it.state.m, 50) <= 0 ? '已融化' : `${fmt(num(it.state.T, -5), 1)} ℃`),
  }],
  View: IceView,
};

/* ------------------------------------------------------------------ 量筒 */

const R = 0.3; // 玻璃筒半径
const H = 1.72; // 玻璃筒高度
const FOOT = 0.06; // 底座高度
const CYL = profiles.cylinder(R, H);
const CAP = CONTAINER_CAP.cylinder; // 100 g
const BOTTOM = FOOT + 0.03; // 筒底内壁的高度
const FULL = 1.1; // 满刻度（100 g）对应的液面高度
const TICK = FULL / 5; // 20 mL 一大格

function CylinderView({ it }: { it: Item }) {
  const liquid = useRef<THREE.Mesh>(null);
  const iceDisc = useRef<THREE.Mesh>(null);
  const bubbles = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const s = it.state, m = liquid.current;
    // 液面 = 水 + 放进来的固体占掉的体积（和烧杯同一套算法）
    const h = FULL * Math.min(1.12, (Math.max(0, num(s.water, 0)) + num(solidVolume(it), 0)) / CAP);
    if (m) { m.visible = h > 0.01; m.scale.y = Math.max(h, 0.001); m.position.y = BOTTOM + h / 2; }
    if (iceDisc.current) { iceDisc.current.visible = num(s.ice, 0) > 0.5 && h > 0.05; iceDisc.current.position.y = BOTTOM + h; }
    const g = bubbles.current;
    if (g) {
      g.visible = !!s.boil;
      if (s.boil) {
        t.current += dt;
        g.children.forEach((b, i) => {
          const k = (t.current * (0.9 + i * 0.13) + i * 0.37) % 1;
          b.position.set(Math.cos(i * 2.4) * 0.16 * (1 - k * 0.5), BOTTOM + 0.03 + k * h, Math.sin(i * 2.4) * 0.16 * (1 - k * 0.5));
          b.scale.setScalar(0.5 + k);
        });
      }
    }
  });
  return (
    <>
      <mesh ref={liquid} position={[0, BOTTOM, 0]}>
        <cylinderGeometry args={[R - 0.03, R - 0.03, 1, 28]} />
        <Toon color={WATER} opacity={0.85} />
        <Ink width={1.6} />
      </mesh>
      <mesh ref={iceDisc} position={[0, BOTTOM, 0]} visible={false}>
        <cylinderGeometry args={[R - 0.06, R - 0.06, 0.06, 20]} />
        <Toon color={ICE} />
        <Ink width={1.4} />
      </mesh>
      <group ref={bubbles} visible={false}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i}><sphereGeometry args={[0.045, 8, 6]} /><meshBasicMaterial color="#fff" /></mesh>
        ))}
      </group>
      <group position={[0, FOOT, 0]}>
        <Glass profile={CYL} />
        <Ticks r={R} from={BOTTOM - FOOT + TICK} to={BOTTOM - FOOT + FULL} step={TICK} major={1} />
      </group>
      <mesh position={[0, FOOT / 2, 0]}>
        <cylinderGeometry args={[R + 0.03, R + 0.05, FOOT, 28]} />
        <Toon color="#DCE9FF" opacity={0.9} />
        <Ink width={1.8} />
      </mesh>
    </>
  );
}

const waterOf = (it: Item) => Math.max(0, num(it.state.water, 0));
/** 量筒里现在有没有冰：自己结的冰，或者放进来还没化完的冰块。 */
const hasIce = (it: Item) => num(it.state.ice, 0) > 0.5 || childrenOf(world, it.id).some((c) => c.type === 'ice' && !c.state.melted && num(c.state.m, 0) > 0.5);
const cylStatus = (it: Item) => (it.state.boil ? '沸腾' : it.state.heated ? '加热中' : hasIce(it) ? '冰水混合物' : waterOf(it) > 0 ? '静置' : '空筒');

export const cylinder: ItemDef = {
  type: 'cylinder',
  name: '量筒',
  cat: 'thermal',
  hint: '100 mL。装水，可以放在酒精灯上加热，也可以把温度计、金属块、冰块、金属小球放进去',
  size: [0.6, 1.9, 0.6],
  slots: [{ name: 'in', label: '放进筒里', pos: [0, 0.1, 0], accepts: ['thermometer', 'block', 'ice', 'ball'] }],
  init: () => ({ water: 50, Tw: num(world.env.temp, 22), ice: 0, boil: false, heated: false }),
  actions: (it) => [
    { label: '加 20 g 水', run: (i) => mutate(() => { addWater(i, 20); }) },
    { label: '倒掉 20 g', run: (i) => mutate(() => { pourWater(i, 20); }) },
    { label: '倒空', run: (i) => mutate(() => { emptyContainer(i); }) },
  ],
  read: (it) => [
    ['水的质量', `${fmt(waterOf(it), 0)} g`],
    ['水温', `${fmt(num(it.state.Tw, 22), 1)} ℃`],
    ['状态', cylStatus(it)],
  ],
  tags: (it) => [{
    at: [1.1, 0.95, 0],
    text: () => `${fmt(waterOf(it), 0)} g · ${fmt(num(it.state.Tw, 22), 1)} ℃${it.state.boil ? ' 沸腾' : ''}`,
    tone: () => (it.state.boil ? 'warn' : 'plain'),
  }],
  View: CylinderView,
};

/** 热学补充器材：金属块、冰块、量筒。 */
export const thermal2Items: ItemDef[] = [block, ice, cylinder];
