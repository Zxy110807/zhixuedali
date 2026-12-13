/**
 * 电学器材：电池组、小灯泡、开关、滑动变阻器、定值电阻、电流表、电压表。
 * 仿真在 shared/studio/circuit.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上；1 个单位 = 10 cm。
 *
 * 所有器材的接线柱都在同一个高度 TY 上、并且落在点击框里面：
 * 从一个接线柱拉导线时，落点是在「起点接线柱高度的平面」上量的，
 * 高度一致才能保证「拖到另一个接线柱上」时对得上。
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { AMMETER_RANGE, BATTERY_E, BULB_RATED, RESISTOR_R, RHEOSTAT_RMAX, VOLTMETER_RANGE } from '../../../shared/studio/circuit';
import { fin, type Item } from '../../../shared/studio/world';
import { Block, GlassMat, Ink, Rod, Toon } from '../kit';
import { clamp, fmt } from '../../lib/drag';
import { mutate } from '../store';
import type { Action, ItemDef, TerminalDef, Vec3 } from '../types';

const INK = '#15141A', YELLOW = '#FFD43B', ORANGE = '#FF5B24', BLUE = '#2F5BEA', GREEN = '#17A673', VIOLET = '#7B5CFF';
const RED = '#E2392B', STEEL = '#9AA3B5', DARK = '#6B6874', WOOD = '#8C6B4A', PAPER = '#F4F1EA';

/** 接线柱的统一高度（世界单位）。 */
const TY = 0.45;
const term = (name: string, label: string, x: number, z: number): TerminalDef => ({ name, label, pos: [x, TY, z] });
/** 定小数位显示（标签上要「3.0 V」「0.30 A」这样对齐）。 */
const fix = (v: number, d: number) => (Number.isFinite(v) ? v.toFixed(d) : '∞');
const num = (v: unknown, d = 0) => fin(v, d);

/* ------------------------------------------------------------------ 电池组 */

function BatteryView({ it }: { it: Item }) {
  const n = Math.round(clamp(num(it.state.n, 1), 1, 4));
  return (
    <>
      <Block size={[1.9, 0.34, 0.9]} position={[0, 0.17, 0]} color={DARK} />
      {[-0.6, -0.2, 0.2, 0.6].map((x, i) => i < n && (
        <mesh key={x} position={[x, 0.64, -0.08]}>
          <cylinderGeometry args={[0.15, 0.17, 0.6, 18]} />
          <Toon color={BLUE} />
          <Ink width={1.8} />
        </mesh>
      ))}
      {/* 正极红色、负极黑色的小接线柱 */}
      <Block size={[0.2, 0.12, 0.2]} position={[0.85, 0.4, 0.3]} color={RED} ink={0} />
      <Block size={[0.2, 0.12, 0.2]} position={[-0.85, 0.4, 0.3]} color={INK} ink={0} />
    </>
  );
}

/* ------------------------------------------------------------------ 小灯泡 */

function BulbView({ it }: { it: Item }) {
  const fil = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const b = clamp(num(it.state.bright), 0, 1.5);
    const m = fil.current?.material as THREE.MeshToonMaterial | undefined;
    if (m) { m.color.set(b > 0.02 ? YELLOW : DARK); m.emissiveIntensity = 0.1 + 1.5 * b; }
    const h = halo.current;
    if (h) {
      h.visible = b > 0.01;
      h.scale.setScalar(0.8 + 0.5 * b);
      (h.material as THREE.MeshBasicMaterial).opacity = Math.min(0.4, 0.12 + 0.26 * b);
    }
  });
  return (
    <>
      <Block size={[1.0, 0.34, 0.7]} position={[0, 0.17, 0]} color={INK} />
      <mesh position={[0, 0.45, -0.05]}>
        <cylinderGeometry args={[0.2, 0.24, 0.22, 18]} />
        <Toon color={STEEL} />
        <Ink width={1.8} />
      </mesh>
      <Rod from={[-0.08, 0.56, -0.05]} to={[-0.08, 0.78, -0.05]} r={0.018} color={INK} ink={0} />
      <Rod from={[0.08, 0.56, -0.05]} to={[0.08, 0.78, -0.05]} r={0.018} color={INK} ink={0} />
      <mesh ref={fil} position={[0, 0.8, -0.05]}>
        <boxGeometry args={[0.18, 0.05, 0.05]} />
        <Toon color={DARK} emissive={YELLOW} emissiveIntensity={0} />
      </mesh>
      <mesh position={[0, 0.86, -0.05]} renderOrder={2}>
        <sphereGeometry args={[0.3, 20, 16]} />
        <GlassMat tint="#DDEFFF" opacity={0.22} />
        <Ink glass width={2} />
      </mesh>
      {/* 光晕：尺寸和透明度跟着亮度变 */}
      <mesh ref={halo} position={[0, 0.86, -0.05]} renderOrder={3} visible={false} raycast={() => {}}>
        <sphereGeometry args={[0.42, 18, 14]} />
        <meshBasicMaterial color={YELLOW} transparent opacity={0} depthWrite={false} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------------------ 开关 */

function SwitchView({ it }: { it: Item }) {
  const arm = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const g = arm.current;
    if (!g) return;
    const goal = it.state.closed ? 0 : 0.85; // 断开时刀闸抬起
    g.rotation.z += (goal - g.rotation.z) * Math.min(1, dt * 14);
  });
  return (
    <>
      <Block size={[1.4, 0.34, 0.7]} position={[0, 0.17, 0]} color={PAPER} />
      <Block size={[0.14, 0.2, 0.2]} position={[-0.3, 0.44, -0.05]} color={STEEL} />
      <Block size={[0.14, 0.2, 0.2]} position={[0.3, 0.44, -0.05]} color={STEEL} />
      <group ref={arm} position={[-0.3, 0.5, -0.05]} rotation-z={0.85}>
        <Block size={[0.72, 0.05, 0.1]} position={[0.36, 0, 0]} color={DARK} />
        <Block size={[0.14, 0.12, 0.16]} position={[0.74, 0.02, 0]} color={ORANGE} />
      </group>
    </>
  );
}

/* ------------------------------------------------------------------ 滑动变阻器 */

function RheostatView({ it }: { it: Item }) {
  const slider = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = slider.current;
    if (g) g.position.x = -1.0 + 2.0 * clamp(num(it.state.p, 0.5), 0, 1);
  });
  return (
    <>
      <Block size={[2.5, 0.34, 0.85]} position={[0, 0.17, 0]} color={WOOD} />
      <mesh position={[0, 0.58, -0.08]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.2, 0.2, 2.0, 20]} />
        <Toon color={BLUE} />
        <Ink width={1.8} />
      </mesh>
      <Block size={[0.14, 0.62, 0.5]} position={[-1.07, 0.65, -0.08]} color={DARK} />
      <Block size={[0.14, 0.62, 0.5]} position={[1.07, 0.65, -0.08]} color={DARK} />
      <Rod from={[-1.07, 0.92, -0.08]} to={[1.07, 0.92, -0.08]} r={0.035} color={STEEL} />
      {/* 滑片：位置跟着 p 走 */}
      <group ref={slider} position={[0, 0.92, -0.08]}>
        <Block size={[0.2, 0.18, 0.34]} color={STEEL} />
        <mesh position={[0, 0.16, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.14, 12]} />
          <Toon color={RED} />
        </mesh>
      </group>
      {/* 滑片接线柱 c 到滑杆的那根引线 */}
      <Rod from={[0, 0.47, 0.28]} to={[0, 0.92, -0.02]} r={0.02} color={STEEL} ink={0} />
    </>
  );
}

/* ------------------------------------------------------------------ 定值电阻 */

const RES_COLOR = (R: number) => (R <= 5 ? ORANGE : R <= 10 ? BLUE : R <= 20 ? GREEN : VIOLET);

function ResistorView({ it }: { it: Item }) {
  const body = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = body.current?.material as THREE.MeshToonMaterial | undefined;
    if (m) m.color.set(RES_COLOR(num(it.state.R, 10)));
  });
  return (
    <>
      <Block size={[1.3, 0.34, 0.65]} position={[0, 0.17, 0]} color={PAPER} />
      <mesh ref={body} position={[0, 0.5, -0.05]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.15, 0.15, 0.72, 18]} />
        <Toon color={BLUE} />
        <Ink width={1.8} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------------------ 电流表 / 电压表 */

const SWEEP = 1.75; // 指针摆幅（弧度），0 在左边、满量程在右边
const PIVOT: Vec3 = [0, 0.56, 0.2];

function MeterView({ it, range, ticks, accent }: { it: Item; range: { min: number; max: number }; ticks: number[]; accent: string }) {
  const needle = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const g = needle.current;
    if (!g) return;
    const v = it.type === 'ammeter' ? num(it.state.I) : num(it.state.U);
    const f = clamp((v - range.min) / (range.max - range.min), 0, 1); // 指针不超量程
    g.rotation.z += ((0.5 - f) * SWEEP - g.rotation.z) * Math.min(1, dt * 12);
  });
  return (
    <>
      <Block size={[1.2, 0.34, 0.8]} position={[0, 0.17, 0]} color={accent} />
      <Block size={[1.1, 0.72, 0.5]} position={[0, 0.7, -0.12]} color={PAPER} />
      <mesh position={[0, 0.74, 0.145]}>
        <boxGeometry args={[0.94, 0.58, 0.03]} />
        <Toon color="#FFFFFF" />
      </mesh>
      {ticks.map((t) => {
        const a = (0.5 - (t - range.min) / (range.max - range.min)) * SWEEP;
        return (
          <mesh key={t} position={[PIVOT[0] - Math.sin(a) * 0.4, PIVOT[1] + Math.cos(a) * 0.4, PIVOT[2] - 0.02]} rotation-z={a}>
            <boxGeometry args={[0.024, 0.08, 0.012]} />
            <meshBasicMaterial color={INK} />
          </mesh>
        );
      })}
      <group ref={needle} position={PIVOT}>
        <mesh position={[0, 0.21, 0]}>
          <boxGeometry args={[0.03, 0.42, 0.015]} />
          <Toon color={RED} />
        </mesh>
      </group>
      {/* 正接线柱红色、负接线柱黑色 */}
      <Block size={[0.2, 0.12, 0.2]} position={[-0.4, 0.4, 0.3]} color={RED} ink={0} />
      <Block size={[0.2, 0.12, 0.2]} position={[0.4, 0.4, 0.3]} color={INK} ink={0} />
    </>
  );
}

const AMMETER_TICKS = [0, 0.6, 1.2, 1.8, 2.4, 3];
const VOLTMETER_TICKS = [0, 3, 6, 9, 12, 15];

/* ------------------------------------------------------------------ 器材定义 */

const battery: ItemDef = {
  type: 'battery',
  name: '电池组',
  cat: 'elec',
  hint: '1～4 节干电池，每节 1.5 V、内阻 0.3 Ω。红色接线柱是正极 p，黑色是负极 n',
  size: [2.0, 1.0, 1.0],
  terminals: [term('p', '正极', 0.85, 0.3), term('n', '负极', -0.85, 0.3)],
  init: () => ({ n: 2, E: 2 * BATTERY_E, r: 0.3, U: 0, I: 0, P: 0, short: false }),
  actions: (it) => [1, 2, 3, 4].map((n) => ({
    label: `${n} 节`,
    tone: Math.round(num(it.state.n, 1)) === n ? 'sun' : '',
    run: (i) => mutate(() => { i.state.n = n; i.state.E = BATTERY_E * n; }),
  })),
  read: (it) => [
    ['电动势', `${fix(num(it.state.E, 1.5), 1)} V`],
    ['端电压', `${fix(num(it.state.U), 2)} V`],
    ['电流', `${fix(num(it.state.I), 2)} A`],
    ['内阻', `${fix(num(it.state.r, 0.3), 1)} Ω`],
  ],
  tags: (it) => [{
    at: [0, 1.25, 0],
    text: () => (it.state.short ? '短路！' : `${fix(num(it.state.E, 1.5), 1)} V · ${fix(num(it.state.I), 2)} A`),
    tone: () => (it.state.short ? 'warn' : 'plain'),
  }],
  View: BatteryView,
};

const bulb: ItemDef = {
  type: 'bulb',
  name: '小灯泡',
  cat: 'elec',
  hint: '额定 2.5 V、0.3 A。电压越高灯丝越热、越亮；电压降低时灯丝电阻变小',
  size: [1.1, 1.2, 0.8],
  terminals: [term('a', '接线柱 a', -0.36, 0.22), term('b', '接线柱 b', 0.36, 0.22)],
  init: () => ({ U: 0, I: 0, P: 0, R: BULB_RATED.U / BULB_RATED.I, bright: 0 }),
  read: (it) => [
    ['电压', `${fix(num(it.state.U), 2)} V`],
    ['电流', `${fix(num(it.state.I), 2)} A`],
    ['电阻', `${fix(num(it.state.R, BULB_RATED.U / BULB_RATED.I), 2)} Ω`],
    ['功率', `${fix(num(it.state.P), 2)} W`],
    ['亮度', `${fmt(clamp(num(it.state.bright), 0, 1.5) * 100, 0)} %`],
  ],
  tags: (it) => [{ at: [0, 1.5, 0], text: () => `${fix(num(it.state.P), 2)} W` }],
  View: BulbView,
};

const sw: ItemDef = {
  type: 'switch',
  name: '开关',
  cat: 'elec',
  hint: '闸刀开关。闭合后电路接通；断开时电路里没有电流',
  size: [1.5, 1.15, 0.8],
  terminals: [term('a', '接线柱 a', -0.5, 0.22), term('b', '接线柱 b', 0.5, 0.22)],
  init: () => ({ closed: false, U: 0, I: 0, P: 0 }),
  actions: (it) => [
    { label: '闭合', tone: it.state.closed ? 'sun' : '', run: (i) => mutate(() => { i.state.closed = true; }) },
    { label: '断开', tone: it.state.closed ? '' : 'sun', run: (i) => mutate(() => { i.state.closed = false; }) },
  ],
  read: (it) => [['状态', it.state.closed ? '闭合' : '断开'], ['电流', `${fix(num(it.state.I), 2)} A`]],
  View: SwitchView,
};

const rheostat: ItemDef = {
  type: 'rheostat',
  name: '滑动变阻器',
  cat: 'elec',
  hint: 'a、b 是线圈两端，c 是滑片。a–c 段接入电路可以限流；a、b 接电源、c 接负载可以分压',
  size: [2.6, 1.2, 0.9],
  terminals: [term('a', 'a（线圈左端）', -1.1, 0.3), term('b', 'b（线圈右端）', 1.1, 0.3), term('c', 'c（滑片）', 0, 0.3)],
  init: () => ({ p: 0.5, Rmax: 20, U: 0, I: 0, R: 10, P: 0 }),
  actions: (it) => {
    const step = (i: Item, d: number) => mutate(() => { i.state.p = clamp(Math.round((num(i.state.p, 0.5) + d) * 10) / 10, 0, 1); });
    return [
      { label: '滑片左移', run: (i) => step(i, -0.1) },
      { label: '滑片右移', run: (i) => step(i, 0.1) },
      ...RHEOSTAT_RMAX.map((R): Action => ({
        label: `${R} Ω`,
        tone: Math.round(num(it.state.Rmax, 20)) === R ? 'sun' : '',
        run: (i) => mutate(() => { i.state.Rmax = R; }),
      })),
    ];
  },
  read: (it) => [
    ['总阻值', `${fmt(num(it.state.Rmax, 20), 0)} Ω`],
    ['a–c 段阻值', `${fix(num(it.state.R, 10), 1)} Ω`],
    ['电流', `${fix(num(it.state.I), 2)} A`],
  ],
  tags: (it) => [{ at: [0, 1.4, 0], text: () => `R = ${fix(num(it.state.R, 10), 1)} Ω` }],
  View: RheostatView,
};

const resistor: ItemDef = {
  type: 'resistor',
  name: '定值电阻',
  cat: 'elec',
  hint: '阻值可以换：5 / 10 / 20 / 50 Ω，颜色跟着阻值变',
  size: [1.4, 0.72, 0.7],
  terminals: [term('a', '接线柱 a', -0.5, 0.2), term('b', '接线柱 b', 0.5, 0.2)],
  init: () => ({ R: 10, U: 0, I: 0, P: 0 }),
  actions: () => [{
    label: '换阻值',
    run: (i) => mutate(() => {
      const k = RESISTOR_R.indexOf(num(i.state.R, 10));
      i.state.R = RESISTOR_R[(k + 1) % RESISTOR_R.length];
    }),
  }],
  read: (it) => [
    ['阻值', `${fmt(num(it.state.R, 10), 0)} Ω`],
    ['电压', `${fix(num(it.state.U), 2)} V`],
    ['电流', `${fix(num(it.state.I), 2)} A`],
  ],
  tags: (it) => [{ at: [0, 0.9, 0], text: () => `${fmt(num(it.state.R, 10), 0)} Ω` }],
  View: ResistorView,
};

const ammeter: ItemDef = {
  type: 'ammeter',
  name: '电流表',
  cat: 'elec',
  hint: '串联进电路测电流。红色接线柱 a 是正极，黑色 b 是负极；量程 −0.6～3 A',
  size: [1.3, 1.12, 0.9],
  terminals: [term('a', '正接线柱', -0.4, 0.3), term('b', '负接线柱', 0.4, 0.3)],
  init: () => ({ I: 0, U: 0, P: 0 }),
  read: (it) => [['电流', `${fix(num(it.state.I), 2)} A`]],
  tags: (it) => [{ at: [0, 1.4, 0], text: () => `${fix(num(it.state.I), 2)} A` }],
  View: ({ it }) => <MeterView it={it} range={AMMETER_RANGE} ticks={AMMETER_TICKS} accent={BLUE} />,
};

const voltmeter: ItemDef = {
  type: 'voltmeter',
  name: '电压表',
  cat: 'elec',
  hint: '并联在待测元件两端测电压。红色接线柱 a 是正极，黑色 b 是负极；量程 −1～15 V',
  size: [1.3, 1.12, 0.9],
  terminals: [term('a', '正接线柱', -0.4, 0.3), term('b', '负接线柱', 0.4, 0.3)],
  init: () => ({ U: 0, I: 0, P: 0 }),
  read: (it) => [['电压', `${fix(num(it.state.U), 2)} V`]],
  tags: (it) => [{ at: [0, 1.4, 0], text: () => `${fix(num(it.state.U), 2)} V` }],
  View: ({ it }) => <MeterView it={it} range={VOLTMETER_RANGE} ticks={VOLTMETER_TICKS} accent={GREEN} />,
};

export const electricItems: ItemDef[] = [battery, bulb, sw, rheostat, resistor, ammeter, voltmeter];
