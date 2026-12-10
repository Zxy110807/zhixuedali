/**
 * 力学器材：铁架台、单摆、弹簧测力计、钩码、金属小球、停表。
 * 仿真在 shared/studio/mechanics.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上；1 个单位 = 10 cm。
 * 测力计、钩码、小球挂在卡位上时原点落在卡位上，它们的原点都在自己的下端（测力计的顶环在 y = 2.0）。
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import {
  BALL_CLAMP_H, BALL_LIFT, BALL_MASSES, BALL_MAT_NAME, BALL_R, BALL_RHO,
  PENDULUM_ANGLES, PENDULUM_LENGTHS, PENDULUM_PIVOT_Y,
  SCALE_BODY, SCALE_F_MAX, SCALE_HOOK_Y, SCALE_PTR0, SCALE_PTR_SPAN, SCALE_TOP, SCALE_X_MAX,
  STAND_CLAMP, STAND_HOOK, WEIGHT_BELOW_Y, WEIGHT_MASSES,
  ballMount, hangingMass, pendulumPeriod, weightsBelow,
} from '../../../shared/studio/mechanics';
import { fin, type Item } from '../../../shared/studio/world';
import { Block, Ink, Rod, Toon } from '../kit';
import { clamp, fmt } from '../../lib/drag';
import { world } from '../state';
import { mutate, poseOf } from '../store';
import type { Action, ItemDef, ReadRow, Vec3 } from '../types';

const INK = '#15141A', YELLOW = '#FFD43B', ORANGE = '#FF5B24', BLUE = '#2F5BEA', GREEN = '#17A673';
const RED = '#E2392B', STEEL = '#9AA3B5', DARK = '#6B6874', WOOD = '#8C6B4A', PAPER = '#F4F1EA';

/** 读 state 里的数：坏值退回默认值。 */
const num = (v: unknown, d = 0) => fin(v, d);
/** 定小数位显示（标签上要「0.49 N」「1.00 s」这样对齐）。 */
const fix = (v: number, d: number) => (Number.isFinite(v) ? v.toFixed(d) : '∞');
const deg = (rad: number) => (rad * 180) / Math.PI;
const matOf = (rho: number) => Object.keys(BALL_RHO).find((k) => Math.abs(BALL_RHO[k] - rho) < 1e-6) ?? 'fe';
const BALL_COLOR: Record<string, string> = { fe: DARK, al: STEEL, cu: ORANGE };
const WEIGHT_COLOR: Record<number, string> = { 50: GREEN, 100: BLUE, 200: ORANGE };

/* ------------------------------------------------------------------ 铁架台 */

function StandView() {
  return (
    <>
      <Block size={[1.2, 0.14, 0.9]} position={[-0.3, 0.07, 0]} color={DARK} />
      <Rod from={[-0.55, 0.14, 0]} to={[-0.55, 4.2, 0]} r={0.05} color={STEEL} />
      <Rod from={[-0.55, 4.2, 0]} to={[0.78, 4.2, 0]} r={0.045} color={STEEL} />
      <Block size={[0.18, 0.18, 0.18]} position={[-0.55, 4.2, 0]} color={DARK} ink={1.8} />
      {/* 横杆上垂下来的挂钩：测力计的顶环挂在这里 */}
      <Rod from={[STAND_HOOK[0], 4.2, 0]} to={[STAND_HOOK[0], SCALE_TOP + STAND_HOOK[1] + 0.03, 0]} r={0.022} color={DARK} ink={1.4} />
      <mesh position={[STAND_HOOK[0], SCALE_TOP + STAND_HOOK[1] + 0.02, 0]}>
        <sphereGeometry args={[0.04, 10, 8]} />
        <Toon color={DARK} />
      </mesh>
      {/* 夹小球的夹子：从立杆伸到 32 cm 高处 */}
      <Rod from={[-0.55, STAND_CLAMP[1] + BALL_R, 0]} to={[0.38, STAND_CLAMP[1] + BALL_R, 0]} r={0.035} color={STEEL} />
      <Block size={[0.08, 0.16, 0.2]} position={[0.4, STAND_CLAMP[1] + BALL_R, 0]} color={DARK} ink={1.8} />
    </>
  );
}

/** 小球夹在夹子上时，卡位跟着小球的高度走（释放以后它会落到台面上）。 */
const clampDyn = (host: Item): Vec3 => {
  const b = world.items.find((i) => i.host?.id === host.id && i.host?.slot === 'clamp');
  if (!b || b.state.at !== 'clamp') return STAND_CLAMP;
  return [STAND_CLAMP[0], clamp(num(b.state.h, BALL_CLAMP_H), 0, 80) / 10, 0];
};
/** 这件器材的某个卡位上现在有没有挂东西。 */
const taken = (host: Item, slot: string) => world.items.some((i) => i.host?.id === host.id && i.host?.slot === slot);

/* ------------------------------------------------------------------ 单摆 */

function PendulumView({ it }: { it: Item }) {
  const swing = useRef<THREE.Group>(null);
  const line = useRef<THREE.Mesh>(null);
  const bob = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = it.state, L = clamp(num(s.L, 25), 5, 100) / 10;
    if (swing.current) swing.current.rotation.z = clamp(num(s.theta, 0), -3.2, 3.2);
    if (line.current) { line.current.scale.y = L; line.current.position.y = -L / 2; }
    if (bob.current) bob.current.position.y = -L;
  });
  return (
    <>
      <Block size={[1.8, 0.12, 0.8]} position={[0, 0.06, 0]} color={WOOD} />
      <Rod from={[-0.5, 0.12, -0.3]} to={[-0.5, PENDULUM_PIVOT_Y + 0.04, -0.3]} r={0.045} color={STEEL} />
      <Rod from={[-0.5, PENDULUM_PIVOT_Y, -0.3]} to={[0, PENDULUM_PIVOT_Y, 0]} r={0.035} color={STEEL} />
      <mesh position={[0, PENDULUM_PIVOT_Y, 0]}>
        <sphereGeometry args={[0.055, 12, 8]} />
        <Toon color={DARK} />
        <Ink width={1.6} />
      </mesh>
      <group ref={swing} position={[0, PENDULUM_PIVOT_Y, 0]}>
        <mesh ref={line} position={[0, -1.25, 0]} scale={[1, 2.5, 1]}>
          <cylinderGeometry args={[0.012, 0.012, 1, 6]} />
          <meshBasicMaterial color={INK} />
        </mesh>
        <mesh ref={bob} position={[0, -2.5, 0]}>
          <sphereGeometry args={[0.14, 20, 14]} />
          <Toon color={YELLOW} />
          <Ink width={2} />
        </mesh>
      </group>
    </>
  );
}

const pendulumRest = (L: number) => ({ L, theta: 0, omega: 0, running: false, period: 0, crossings: 0, lastCross: -1, t: 0 });

/* ------------------------------------------------------------------ 弹簧测力计 */

function ScaleView({ it }: { it: Item }) {
  const ptr = useRef<THREE.Mesh>(null);
  const hook = useRef<THREE.Mesh>(null);
  const tip = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = it.state, x = clamp(num(s.x, 0), -0.02, SCALE_X_MAX), F = clamp(num(s.F, 0), 0, SCALE_F_MAX);
    if (ptr.current) ptr.current.position.y = SCALE_PTR0 + (SCALE_PTR_SPAN * F) / SCALE_F_MAX;
    // 弹簧伸长时，下端的挂钩往下走（挂着的钩码由卡位的 dyn 跟着走）
    const drop = 10 * x;
    if (hook.current) { hook.current.scale.y = SCALE_BODY[0] + drop; hook.current.position.y = (SCALE_BODY[0] - drop) / 2; }
    if (tip.current) tip.current.position.y = -drop - 0.04;
  });
  return (
    <>
      <Block size={[0.34, SCALE_BODY[1] - SCALE_BODY[0], 0.14]} position={[0, (SCALE_BODY[0] + SCALE_BODY[1]) / 2, 0]} color={PAPER} />
      <Block size={[0.38, 0.1, 0.18]} position={[0, SCALE_BODY[1] + 0.02, 0]} color={BLUE} ink={1.8} />
      <mesh position={[0, SCALE_TOP, 0]}>
        <torusGeometry args={[0.075, 0.018, 8, 20]} />
        <Toon color={STEEL} />
        <Ink width={1.6} />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((k) => (
        <mesh key={k} position={[-0.1, SCALE_PTR0 + (SCALE_PTR_SPAN * k) / 5, 0.075]}>
          <boxGeometry args={[0.11, 0.014, 0.01]} />
          <meshBasicMaterial color={INK} />
        </mesh>
      ))}
      <mesh ref={ptr} position={[0.06, SCALE_PTR0, 0.085]}>
        <boxGeometry args={[0.19, 0.04, 0.02]} />
        <Toon color={RED} />
        <Ink width={1.4} />
      </mesh>
      <mesh ref={hook} position={[0, SCALE_BODY[0] / 2, 0]}>
        <cylinderGeometry args={[0.022, 0.022, 1, 8]} />
        <Toon color={DARK} />
      </mesh>
      <mesh ref={tip} position={[0, -0.04, 0]}>
        <sphereGeometry args={[0.04, 10, 8]} />
        <Toon color={DARK} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------------------ 钩码 */

function WeightView({ it }: { it: Item }) {
  const col = WEIGHT_COLOR[Math.round(num(it.state.m, 50))] ?? STEEL;
  return (
    <>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.17, 0.17, 0.4, 20]} />
        <Toon color={STEEL} />
        <Ink width={2} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.176, 0.176, 0.1, 20]} />
        <Toon color={col} />
      </mesh>
      <Rod from={[0, 0.4, 0]} to={[0, 0.51, 0]} r={0.024} color={DARK} ink={1.4} />
      <mesh position={[0, 0.55, 0]}>
        <torusGeometry args={[0.045, 0.016, 8, 18]} />
        <Toon color={DARK} />
        <Ink width={1.4} />
      </mesh>
      {/* 下端的小钩：串在它下面的钩码就挂在这里（放在台面上时埋在台面里，看不见） */}
      <Rod from={[0, 0, 0]} to={[0, -0.07, 0]} r={0.02} color={DARK} ink={0} />
      <mesh position={[0, -0.08, 0]}>
        <sphereGeometry args={[0.032, 8, 6]} />
        <Toon color={DARK} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------------------ 金属小球 */

function BallView({ it }: { it: Item }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    const s = it.state;
    // 放在台面上被提到空中时，小球画在原点上方 h/10 处；挂在卡位上时原点就是球底
    if (g.current) g.current.position.y = !it.host && s.at === 'table' ? clamp(num(s.h, 0), 0, 80) / 10 : 0;
  });
  const col = BALL_COLOR[matOf(num(it.state.rho, BALL_RHO.fe))] ?? DARK;
  return (
    <group ref={g}>
      <mesh position={[0, BALL_R, 0]}>
        <sphereGeometry args={[BALL_R, 24, 16]} />
        <Toon color={col} />
        <Ink width={2} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ 停表 */

function StopwatchView({ it }: { it: Item }) {
  const hand = useRef<THREE.Group>(null);
  useFrame(() => {
    // 秒针 60 秒转一圈，顺时针
    if (hand.current) hand.current.rotation.y = -(num(it.state.t, 0) / 60) * Math.PI * 2;
  });
  return (
    <>
      <mesh position={[0, 0.11, 0]}>
        <cylinderGeometry args={[0.45, 0.45, 0.22, 32]} />
        <Toon color={STEEL} />
        <Ink width={2.2} />
      </mesh>
      <mesh position={[0, 0.225, 0]}>
        <cylinderGeometry args={[0.39, 0.39, 0.02, 32]} />
        <Toon color={PAPER} />
      </mesh>
      <Block size={[0.16, 0.1, 0.14]} position={[0, 0.13, -0.5]} color={ORANGE} ink={1.8} />
      <group ref={hand} position={[0, 0.25, 0]}>
        <mesh position={[0, 0, -0.15]}>
          <boxGeometry args={[0.03, 0.012, 0.34]} />
          <Toon color={RED} />
        </mesh>
      </group>
      <mesh position={[0, 0.255, 0]}>
        <cylinderGeometry args={[0.035, 0.035, 0.03, 12]} />
        <Toon color={INK} />
      </mesh>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[Math.sin((i * Math.PI) / 2) * 0.31, 0.24, -Math.cos((i * Math.PI) / 2) * 0.31]} rotation={[0, (-i * Math.PI) / 2, 0]}>
          <boxGeometry args={[0.025, 0.008, 0.09]} />
          <meshBasicMaterial color={INK} />
        </mesh>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ 器材定义 */

export const stand: ItemDef = {
  type: 'stand',
  name: '铁架台',
  cat: 'mech',
  hint: '把测力计挂到横杆的挂钩上称重，或把小球夹在 32 cm 高处做自由落体（两样一次只能挂一样）',
  size: [1.8, 4.3, 1.0],
  slots: [
    // 挂钩和夹子在同一根立杆的同一侧：挂着测力计时小球没地方夹，夹着小球时挂钩也不开放
    { name: 'hook', label: '挂上测力计', pos: STAND_HOOK, accepts: ['scale'], open: (it) => !taken(it, 'clamp') },
    { name: 'clamp', label: '夹住小球', pos: STAND_CLAMP, accepts: ['ball'], dyn: clampDyn, open: (it) => !taken(it, 'hook') },
  ],
  init: () => ({}),
  read: () => [['立杆高度', '42 cm'], ['夹球高度', '32 cm']],
  View: StandView,
};

export const pendulum: ItemDef = {
  type: 'pendulum',
  name: '单摆',
  cat: 'mech',
  hint: '摆长 15 / 25 / 35 cm。拉起后释放，比一比实测周期和公式周期',
  size: [1.8, 4.3, 0.8],
  init: () => pendulumRest(25),
  actions: (it) => [
    ...PENDULUM_LENGTHS.map((L): Action => ({
      label: `摆长 ${L} cm`,
      tone: Math.abs(num(it.state.L, 25) - L) < 1e-6 ? 'sun' : '',
      run: (i) => mutate(() => { Object.assign(i.state, pendulumRest(L)); }),
    })),
    ...PENDULUM_ANGLES.map((d): Action => ({
      label: `拉起 ${d}° 并释放`,
      run: (i) => mutate(() => { Object.assign(i.state, { theta: (d * Math.PI) / 180, omega: 0, running: true, period: 0, crossings: 0, lastCross: -1, t: 0 }); }),
    })),
    { label: '停', tone: 'tomato', run: (i) => mutate(() => { i.state.running = false; }) },
  ],
  read: (it) => {
    const s = it.state, L = num(s.L, 25), T = num(s.period, 0);
    return [
      ['摆长', `${fmt(L, 0)} cm`],
      ['偏角', `${fmt(Math.abs(deg(num(s.theta, 0))), 1)}°`],
      ['周期（实测）', T > 0 ? `${fix(T, 2)} s` : '未测到'],
      ['周期（公式 2π√(L/g)）', `${fix(pendulumPeriod(L, world.env.g), 2)} s`],
    ];
  },
  tags: (it) => {
    const s = it.state;
    return [
      {
        at: [1.2, 3.75, 0],
        text: () => {
          const T = num(s.period, 0);
          return T > 0 ? `T = ${fix(T, 2)} s` : `T = ${fix(pendulumPeriod(num(s.L, 25), world.env.g), 2)} s（理论）`;
        },
        tone: () => (num(s.period, 0) > 0 ? 'ok' : 'plain'),
      },
      { at: [1.2, 3.35, 0], text: () => `偏角 ${fmt(Math.abs(deg(num(s.theta, 0))), 0)}°` },
    ];
  },
  View: PendulumView,
};

export const scale: ItemDef = {
  type: 'scale',
  name: '弹簧测力计',
  cat: 'measure',
  hint: '量程 0–5 N。先挂到铁架台的挂钩上，再挂钩码称重；示数稳定后可以调零',
  size: [0.5, 2.1, 0.3],
  slots: [{
    name: 'hook',
    label: '挂上钩码',
    pos: [0, SCALE_HOOK_Y, 0],
    accepts: ['weight'],
    // 弹簧伸长 x（m）时挂钩往下走 10x（世界单位），挂着的钩码跟着走
    dyn: (it) => [0, SCALE_HOOK_Y - 10 * clamp(num(it.state.x, 0), -0.02, SCALE_X_MAX), 0],
    open: (it) => !!it.host,
  }],
  init: () => ({ F: 0, x: 0, v: 0, zero: 0 }),
  actions: (it) => {
    const out: Action[] = [
      // 把当前示数记成零位：之后同样的负载读出来是 0
      { label: '调零', run: (i) => mutate(() => { i.state.zero = -num(i.state.F, 0); }) },
    ];
    // 挂在测力计下面的钩码被铁架台的点击框挡住、点不中（引擎只往下选一层），
    // 所以在这里也能换钩码的质量：一次把挂着的钩码都设成同一个质量
    const below = weightsBelow(world, it.id);
    if (below.length) {
      for (const m of WEIGHT_MASSES) {
        out.push({
          label: `钩码 ${m} g`,
          tone: below.every((w) => Math.round(num(w.state.m, 50)) === m) ? 'sun' : '',
          run: () => mutate(() => { for (const w of below) w.state.m = m; }),
        });
      }
    }
    return out;
  },
  read: (it) => {
    const s = it.state, F = num(s.F, 0), m = hangingMass(world, it.id);
    const target = it.host ? (m * world.env.g) / 1000 : 0;
    return [
      ['示数', `${fix(F, 2)} N`],
      ['挂钩上的质量', `${fmt(m, 0)} g`],
      ['状态', !it.host ? '没挂在铁架台上' : Math.abs(F - target) < 0.005 ? '稳定' : '示数还在摆动'],
    ];
  },
  tags: (it) => [{
    at: [0.45, 1.2, 0],
    text: () => (it.host ? `${fix(num(it.state.F, 0), 2)} N` : '挂到铁架台上才能称重'),
    tone: () => (it.host ? 'plain' : 'warn'),
  }],
  View: ScaleView,
};

export const weight: ItemDef = {
  type: 'weight',
  name: '钩码',
  cat: 'mech',
  hint: '50 / 100 / 200 g。挂在测力计的挂钩上称重，也可以几个串起来',
  size: [0.4, 0.6, 0.4],
  slots: [{
    name: 'below',
    label: '再挂一个钩码',
    pos: [0, WEIGHT_BELOW_Y, 0],
    accepts: ['weight'],
    // 只有自己挂在别的器材下面时才能再挂；下面已经放不下（会碰到台面）时也不开放
    open: (it) => !!it.host && poseOf(it).y >= 0.8,
  }],
  init: () => ({ m: 50 }),
  actions: (it) => WEIGHT_MASSES.map((m): Action => ({
    label: `${m} g`,
    tone: Math.round(num(it.state.m, 50)) === m ? 'sun' : '',
    run: (i) => mutate(() => { i.state.m = m; }),
  })),
  read: (it) => {
    const m = num(it.state.m, 50);
    return [['质量', `${fmt(m, 0)} g`], ['重力 G = mg', `${fmt((m * world.env.g) / 1000, 2)} N`]];
  },
  tags: (it) => [{ at: [0.32, 0.3, 0], text: () => `${fmt(num(it.state.m, 50), 0)} g` }],
  View: WeightView,
};

export const ball: ItemDef = {
  type: 'ball',
  name: '金属小球',
  cat: 'mech',
  hint: '铁 / 铝 / 铜球。夹在铁架台上释放，或提到 20 / 50 cm 落下；放进装水的烧杯里看浮力',
  size: [0.4, 0.4, 0.4],
  init: () => ({ m: 100, rho: BALL_RHO.fe, V: 100 / BALL_RHO.fe, h: 0, v: 0, t: 0, falling: false, landed: false, inWater: false, buoy: 0, at: 'table' }),
  actions: (it) => {
    const s = it.state, m = Math.round(num(s.m, 100)), rho = num(s.rho, BALL_RHO.fe), mount = ballMount(world, it);
    const out: Action[] = [
      ...BALL_MASSES.map((v): Action => ({ label: `${v} g`, tone: v === m ? 'sun' : '', run: (i) => mutate(() => { i.state.m = v; }) })),
      ...Object.keys(BALL_RHO).map((k): Action => ({
        label: `${BALL_MAT_NAME[k]}球`,
        tone: Math.abs(BALL_RHO[k] - rho) < 1e-6 ? 'sun' : '',
        run: (i) => mutate(() => { i.state.rho = BALL_RHO[k]; }),
      })),
    ];
    const lift = (h: number) => (i: Item) => mutate(() => { Object.assign(i.state, { h, v: 0, t: 0, falling: true, landed: false, at: 'table' }); });
    if (mount === 'clamp') {
      if (s.falling) { /* 正在下落：没有可点的 */ }
      else if (num(s.h, 0) > 0) out.push({ label: '释放', tone: 'sun', run: (i) => mutate(() => { Object.assign(i.state, { v: 0, t: 0, falling: true, landed: false }); }) });
      else out.push({ label: '夹回 32 cm', run: (i) => mutate(() => { Object.assign(i.state, { h: BALL_CLAMP_H, v: 0, t: 0, falling: false, landed: false }); }) });
    } else if (mount === 'table') {
      for (const h of BALL_LIFT) out.push({ label: `提到 ${h} cm 并释放`, run: lift(h) });
    }
    return out;
  },
  read: (it) => {
    const s = it.state, m = num(s.m, 100), V = num(s.V, m / BALL_RHO.fe), G = (m * world.env.g) / 1000;
    const inWater = !!s.inWater, buoy = inWater ? num(s.buoy, 0) : 0, t = num(s.t, 0);
    const rows: ReadRow[] = [
      ['质量', `${fmt(m, 0)} g`],
      ['体积', `${fmt(V, 2)} cm³`],
      ['重力 G', `${fmt(G, 2)} N`],
    ];
    if (inWater) rows.push(['浮力 F浮', `${fmt(buoy, 3)} N`]);
    rows.push(['视重', `${fmt(G - buoy, 2)} N`]);
    rows.push(['下落时间', s.falling || t > 0 ? `${fix(t, 2)} s` : '—']);
    rows.push(['落地速度', s.landed ? `${fix(num(s.v, 0), 2)} m/s` : '—']);
    return rows;
  },
  tags: (it) => {
    const s = it.state;
    return [{
      at: [0.45, 0.22, 0],
      text: () => (s.inWater ? `F浮 = ${fix(num(s.buoy, 0), 2)} N` : `t = ${fix(num(s.t, 0), 2)} s`),
      show: () => !!s.inWater || !!s.falling || (!!s.landed && num(s.t, 0) > 0),
      tone: () => (s.inWater ? 'ok' : 'plain'),
    }];
  },
  View: BallView,
};

export const stopwatch: ItemDef = {
  type: 'stopwatch',
  name: '停表',
  cat: 'measure',
  hint: '开始 / 停止 / 清零。用来给单摆、自由落体计时',
  size: [0.9, 0.3, 0.9],
  init: () => ({ t: 0, running: false }),
  actions: (it) => [
    { label: it.state.running ? '停止' : '开始', tone: it.state.running ? 'tomato' : 'sun', run: (i) => mutate(() => { i.state.running = !i.state.running; }) },
    { label: '清零', run: (i) => mutate(() => { i.state.t = 0; i.state.running = false; }) },
  ],
  read: (it) => [['计时', `${fix(num(it.state.t, 0), 1)} s`], ['状态', it.state.running ? '计时中' : '已停止']],
  tags: (it) => [{ at: [0, 0.3, -0.62], text: () => `${fix(num(it.state.t, 0), 1)} s`, tone: () => (it.state.running ? 'ok' : 'plain') }],
  View: StopwatchView,
};

export const mechanicsItems: ItemDef[] = [stand, pendulum, scale, weight, ball, stopwatch];
