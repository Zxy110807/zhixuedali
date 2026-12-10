/**
 * 力学二组器材：斜面小车、天平。
 * 仿真在 shared/studio/mechanics2.js；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上，1 个单位 = 10 cm。
 */
import { useFrame } from '@react-three/fiber';
import { useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { fin, type Item } from '../../../shared/studio/world';
import { BALANCE_ARM, BALANCE_HANG, BALANCE_PIVOT_Y, CART_LEN, CART_MASSES, CART_MUS, CART_THETAS, balanceSlot, cartAccel } from '../../../shared/studio/mechanics2';
import { Block, Ink, Rod, Toon } from '../kit';
import { clamp, fmt } from '../../lib/drag';
import { world } from '../state';
import { mutate } from '../store';
import type { Action, ItemDef } from '../types';

const g = () => fin(world.env.g, 9.8);

/* ------------------------------------------------------------------ 斜面小车 */

// 木板绕左端的铰链抬起：小车从右上方的顶端下滑到铰链一端。
const HINGE_X = -2.5; // 铰链 x
const HINGE_Y = 0.34; // 铰链轴的高度
const BASE_H = 0.2; // 底座厚度
const BOARD_L = 5; // 木板长（50 cm）
const BOARD_T = 0.1;
const BOARD_W = 0.9;
const POST_D = 3.9; // 支撑杆在木板上的位置（离铰链多远）
const WHEEL_R = 0.11;
const CART_TOP = 4.6; // 小车在木板上离铰链最远的位置（顶端）
const CART_BOTTOM = 0.48; // 滑到底时离铰链多远（被挡板挡住）
const BODY_TOP = 0.27; // 车身顶面离木板的高度
const WHEELS: [number, number][] = [[-0.21, 0.21], [0.21, 0.21], [-0.21, -0.21], [0.21, -0.21]];

/** 小车在木板上的位置（离铰链多远，世界单位）：s 是从顶端下滑的距离（cm）。 */
const cartAlong = (s: unknown) => CART_TOP - ((CART_TOP - CART_BOTTOM) * clamp(fin(s), 0, CART_LEN)) / CART_LEN;

function CartView({ it }: { it: Item }) {
  const board = useRef<THREE.Group>(null);
  const cart = useRef<THREE.Group>(null);
  const weight = useRef<THREE.Mesh>(null);
  const post = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = it.state;
    const th = (fin(s.theta, 15) * Math.PI) / 180;
    if (board.current) board.current.rotation.z = th;
    if (cart.current) cart.current.position.x = cartAlong(s.s);
    if (weight.current) {
      const h = 0.1 * clamp(fin(s.m, 200), 0, 600) / 100; // 配重越高越重
      weight.current.scale.y = Math.max(h, 0.01);
      weight.current.position.y = BODY_TOP + h / 2;
    }
    if (post.current) {
      // 支撑杆立在底座上，顶到木板的底面
      const top = HINGE_Y + POST_D * Math.tan(th) - BOARD_T / 2 / Math.cos(th);
      const h = Math.max(top - BASE_H, 0.02);
      post.current.scale.y = h;
      post.current.position.y = BASE_H + h / 2;
    }
  });
  return (
    <>
      <Block size={[5.6, BASE_H, 1.2]} position={[0, BASE_H / 2, 0]} color="#6B6874" />
      <Block size={[0.26, 0.3, 0.7]} position={[HINGE_X, BASE_H + 0.15, 0]} color="#9AA3B5" />
      <mesh ref={post} position={[HINGE_X + POST_D, 0.5, 0]}>
        <cylinderGeometry args={[0.06, 0.06, 1, 10]} />
        <Toon color="#9AA3B5" />
      </mesh>
      {/* 量角器：0°～30° 的弧，木板转到哪儿一目了然 */}
      <mesh position={[HINGE_X, HINGE_Y, BOARD_W / 2 + 0.02]} raycast={() => {}}>
        <ringGeometry args={[0.62, 0.7, 24, 1, 0, Math.PI / 6]} />
        <meshBasicMaterial color="#FFD43B" side={THREE.DoubleSide} />
      </mesh>
      <group ref={board} position={[HINGE_X, HINGE_Y, 0]}>
        <Block size={[BOARD_L, BOARD_T, BOARD_W]} position={[BOARD_L / 2, 0, 0]} color="#8C6B4A" />
        <Block size={[0.09, 0.16, 0.66]} position={[0.065, BOARD_T / 2 + 0.08, 0]} color="#E2392B" ink={1.8} />
        <group ref={cart} position={[CART_TOP, BOARD_T / 2, 0]}>
          <Block size={[0.7, 0.19, 0.4]} position={[0, BODY_TOP - 0.095, 0]} color="#2F5BEA" ink={2} />
          <mesh ref={weight} position={[0, BODY_TOP + 0.1, 0]}>
            <boxGeometry args={[0.32, 1, 0.28]} />
            <Toon color="#FFD43B" />
            <Ink width={1.8} />
          </mesh>
          {WHEELS.map(([x, z], i) => (
            <mesh key={i} position={[x, WHEEL_R, z]} rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[WHEEL_R, WHEEL_R, 0.07, 16]} />
              <Toon color="#6B6874" />
              <Ink width={1.4} />
            </mesh>
          ))}
        </group>
      </group>
    </>
  );
}

/** 让小车回到木板顶端静止。 */
const resetCart = (it: Item) => { it.state.s = 0; it.state.v = 0; it.state.t = 0; it.state.running = false; it.state.done = false; };
const pick = (label: string, on: boolean, run: (i: Item) => void): Action => ({ label, tone: on ? 'sun' : '', run });
const accelOf = (it: Item) => cartAccel(g(), it.state.theta, it.state.mu);
const released = (it: Item) => !!it.state.running || !!it.state.done || fin(it.state.t) > 0;

const cart: ItemDef = {
  type: 'cart',
  name: '斜面小车',
  cat: 'mech',
  hint: '木板绕铰链抬起，小车从顶端下滑。调好倾角、摩擦、配重后点「释放」，看加速度和下滑时间',
  size: [5.6, 2.8, 1.3],
  init: () => ({ theta: 15, mu: 0.1, m: 200, s: 0, v: 0, t: 0, running: false, done: false }),
  actions: (it) => [
    ...CART_THETAS.map((th) => pick(`倾角 ${th}°`, Math.abs(fin(it.state.theta, 15) - th) < 0.01, (i) => mutate(() => { i.state.theta = th; resetCart(i); }))),
    ...CART_MUS.map((mu) => pick(`摩擦 ${mu}`, Math.abs(fin(it.state.mu, 0.1) - mu) < 1e-6, (i) => mutate(() => { i.state.mu = mu; resetCart(i); }))),
    ...CART_MASSES.map((m) => pick(`配重 ${m} g`, Math.abs(fin(it.state.m, 200) - m) < 0.01, (i) => mutate(() => { i.state.m = m; resetCart(i); }))),
    { label: '释放', tone: 'sun', run: (i) => mutate(() => { resetCart(i); i.state.running = true; }) },
    { label: '重置', run: (i) => mutate(() => { resetCart(i); }) },
  ],
  read: (it) => {
    const a = accelOf(it);
    return [
      ['倾角', `${fmt(fin(it.state.theta, 15), 0)}°`],
      ['摩擦因数', fmt(fin(it.state.mu, 0.1), 2)],
      ['加速度', a > 0 ? `${fmt(a, 2)} m/s²` : '下滑不了'],
      ['下滑时间', `${fmt(fin(it.state.t), 2)} s`],
      ['末速度', `${fmt(fin(it.state.v), 2)} m/s`],
    ];
  },
  tags: (it) => [{
    at: [0, 3.05, 0],
    text: () => {
      const a = accelOf(it);
      if (a <= 0) return '摩擦太大，下滑不了';
      return released(it) ? `t = ${fmt(fin(it.state.t), 1)} s` : `a = ${fmt(a, 2)} m/s²`;
    },
    tone: () => (accelOf(it) <= 0 ? 'warn' : 'plain'),
  }],
  View: CartView,
};

/* ------------------------------------------------------------------ 天平 */

const PAN_R = 0.45;
/** 托盘：圆盘顶面正好在卡位上，两根吊杆挂到梁端。 */
function Pan({ group }: { group: RefObject<THREE.Group | null> }) {
  return (
    <group ref={group}>
      <mesh position={[0, -0.025, 0]}>
        <cylinderGeometry args={[PAN_R, PAN_R * 0.9, 0.05, 24]} />
        <Toon color="#9AA3B5" />
        <Ink width={1.8} />
      </mesh>
      <Rod from={[0, BALANCE_HANG, 0]} to={[0, 0, PAN_R * 0.9]} r={0.018} color="#6B6874" ink={0} />
      <Rod from={[0, BALANCE_HANG, 0]} to={[0, 0, -PAN_R * 0.9]} r={0.018} color="#6B6874" ink={0} />
    </group>
  );
}

function BalanceView({ it }: { it: Item }) {
  const beam = useRef<THREE.Group>(null);
  const left = useRef<THREE.Group>(null);
  const right = useRef<THREE.Group>(null);
  useFrame(() => {
    const tilt = fin(it.state.tilt);
    if (beam.current) beam.current.rotation.z = tilt;
    // 托盘和引擎算卡位用的是同一个函数，位置永远对得上
    const l = balanceSlot('left', tilt), r = balanceSlot('right', tilt);
    if (left.current) left.current.position.set(l[0], l[1], l[2]);
    if (right.current) right.current.position.set(r[0], r[1], r[2]);
  });
  return (
    <>
      <Block size={[3.4, 0.2, 1.0]} position={[0, 0.1, 0]} color="#6B6874" />
      <Rod from={[0, 0.2, 0]} to={[0, BALANCE_PIVOT_Y, 0]} r={0.09} color="#9AA3B5" />
      <Block size={[0.5, 0.1, 0.04]} position={[0, 0.92, 0.11]} color="#F4F1EA" ink={1.6} />
      <mesh position={[0, BALANCE_PIVOT_Y, 0]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[0.1, 0.1, 0.3, 14]} />
        <Toon color="#FFD43B" />
        <Ink width={1.6} />
      </mesh>
      <group ref={beam} position={[0, BALANCE_PIVOT_Y, 0]}>
        <Block size={[BALANCE_ARM * 2 + 0.2, 0.09, 0.1]} color="#9AA3B5" />
        <mesh position={[0, -0.36, 0.11]}>
          <boxGeometry args={[0.045, 0.62, 0.03]} />
          <Toon color="#E2392B" />
        </mesh>
      </group>
      <Pan group={left} />
      <Pan group={right} />
    </>
  );
}

/** 两边的质量差（g）：正数表示左盘重。 */
const diffOf = (it: Item) => fin(it.state.mL) - fin(it.state.mR);

const balance: ItemDef = {
  type: 'balance',
  name: '天平',
  cat: 'measure',
  hint: '把钩码、金属块、冰块拖到左右托盘上，看横梁往哪边偏、差多少牛',
  size: [4.4, 3.0, 1.4],
  slots: [
    { name: 'left', label: '放在左盘', pos: balanceSlot('left', 0), accepts: ['weight', 'block', 'ice'], dyn: (h) => balanceSlot('left', fin(h.state.tilt)) },
    { name: 'right', label: '放在右盘', pos: balanceSlot('right', 0), accepts: ['weight', 'block', 'ice'], dyn: (h) => balanceSlot('right', fin(h.state.tilt)) },
  ],
  init: () => ({ mL: 0, mR: 0, tilt: 0, w: 0, settled: true }),
  read: (it) => {
    const d = diffOf(it);
    return [
      ['左盘质量', `${fmt(fin(it.state.mL), 0)} g`],
      ['右盘质量', `${fmt(fin(it.state.mR), 0)} g`],
      ['状态', Math.abs(d) < 0.5 ? '平衡' : d > 0 ? '左盘重' : '右盘重'],
      ['偏角', `${fmt((fin(it.state.tilt) * 180) / Math.PI, 1)}°`],
    ];
  },
  tags: (it) => [{
    at: [0, 3.05, 0],
    text: () => {
      const d = diffOf(it);
      if (Math.abs(d) < 0.5) return '平衡';
      return `${d > 0 ? '左重' : '右重'} ${fmt((Math.abs(d) * g()) / 1000, 2)} N`;
    },
    tone: () => (Math.abs(diffOf(it)) < 0.5 ? 'ok' : 'plain'),
  }],
  View: BalanceView,
};

export const mechanics2Items: ItemDef[] = [cart, balance];
