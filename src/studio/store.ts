/**
 * 自由实验室 · 状态仓库。
 * world 是一个可变的普通对象（仿真每帧直接改它）；这里只负责「结构性的改动」：
 * 增删器材、移动、挂载、连线、选中、改环境——这些才触发 React 重绘和存档。
 */
import { useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { BENCH, ENV_DEFAULT, addItem, attach, clamp, connect, detach, disconnect, itemById, removeItem, restore, serialize, type Env, type Item, type Term, type World } from '../../shared/studio/world';
import { sfx } from '../lib/sound';
import { DEFS, useLab, type Lab } from './items';
import { world } from './state';
import type { Vec3 } from './types';

/** 每间实验室的台面各存一份（浏览器本地）。 */
const KEY: Record<Lab, string> = { physics: 'zx_studio_physics_v1', chemistry: 'zx_studio_chemistry_v1', biology: 'zx_studio_biology_v1' };
let lab: Lab = 'physics';
const stash: Partial<Record<Lab, unknown>> = {}; // 切走时先把当前台面收起来

export { world };
let version = 0;
let selected: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => { version++; listeners.forEach((l) => l()); };
export const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
/** 订阅结构性变化，返回 world。仿真量（温度、指针、液面……）每帧在变，不走这里。 */
export function useStudio(): World {
  useSyncExternalStore(subscribe, () => version);
  return world;
}
/** 只订阅版本号：需要知道「结构变了」但不读 world 的组件用。 */
export function useStudioVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}
/** 只重绘、不存档（拖拽开始和结束时用）。 */
export function touch() { emit(); }

function readSaved(l: Lab): unknown | null {
  try {
    const raw = localStorage.getItem(KEY[l]);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function save() {
  if (timer) clearTimeout(timer);
  const l = lab;
  timer = setTimeout(() => {
    try { localStorage.setItem(KEY[l], JSON.stringify(serialize(world))); } catch { /* 存不了就算了 */ }
  }, 500);
}
/** 结构性改动之后调用：重绘 + 防抖存档。 */
export function changed() { emit(); save(); }
/** 改了某件器材的状态（开关、倒水……）之后调用。 */
export function mutate(fn: () => void) { fn(); changed(); }

export const selectedId = () => selected;
export function select(id: number | null) { if (selected !== id) { selected = id; emit(); } }

// ---------- 位置 ----------
export type Pose = { x: number; y: number; z: number; rot: number };
/** 物品当前的世界位置：放在台面上的用 x、z；挂在卡位上的跟着宿主走。 */
export function poseOf(it: Item): Pose {
  if (!it.host) return { x: it.x, y: 0, z: it.z, rot: it.rot };
  const h = itemById(world, it.host.id);
  const slot = h ? DEFS[h.type]?.slots?.find((s) => s.name === it.host!.slot) : undefined;
  if (!h || !slot) return { x: it.x, y: 0, z: it.z, rot: it.rot };
  const p = slot.dyn ? slot.dyn(h) : slot.pos;
  const hp = poseOf(h), c = Math.cos(hp.rot), s = Math.sin(hp.rot);
  return { x: hp.x + p[0] * c + p[2] * s, y: hp.y + p[1], z: hp.z - p[0] * s + p[2] * c, rot: hp.rot + (slot.rot ?? 0) };
}
/** 把物品局部坐标里的点换算成世界坐标。 */
export function toWorld(p: Pose, v: Vec3): Vec3 {
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  return [p.x + v[0] * c + v[2] * s, p.y + v[1], p.z - v[0] * s + v[2] * c];
}
/** 接线柱的世界坐标。 */
export function termPos(id: number, t: string): Vec3 | null {
  const it = itemById(world, id), d = it ? DEFS[it.type]?.terminals?.find((x) => x.name === t) : undefined;
  return it && d ? toWorld(poseOf(it), d.pos) : null;
}

// ---------- 卡位 ----------
export type SlotHit = { hostId: number; slot: string; x: number; y: number; z: number };
const under = (h: Item, id: number) => {
  for (let p = h.host ? itemById(world, h.host.id) : null; p; p = p.host ? itemById(world, p.host.id) : null) if (p.id === id) return true;
  return false;
};
/** 现在能挂这种器材、而且还空着的卡位。 */
export function freeSlotsFor(type: string, selfId: number): SlotHit[] {
  const out: SlotHit[] = [];
  for (const h of world.items) {
    const slots = DEFS[h.type]?.slots;
    if (!slots || h.id === selfId || under(h, selfId)) continue;
    for (const s of slots) {
      if (!s.accepts.includes(type) || (s.open && !s.open(h)) || world.items.some((c) => c.host && c.host.id === h.id && c.host.slot === s.name)) continue;
      const [x, y, z] = toWorld(poseOf(h), s.dyn ? s.dyn(h) : s.pos);
      out.push({ hostId: h.id, slot: s.name, x, y, z });
    }
  }
  return out;
}
/** 指针射线离哪个可用卡位最近——也就是屏幕上看起来离圆环最近的那个。 */
export function slotNearRay(type: string, ray: THREE.Ray, selfId: number, reach = 0.75): SlotHit | null {
  let best: SlotHit | null = null, bd = reach;
  const v = new THREE.Vector3();
  for (const s of freeSlotsFor(type, selfId)) {
    const d = ray.distanceToPoint(v.set(s.x, s.y, s.z));
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// ---------- 拖拽中的实时状态（不进 React，useFrame 里直接读） ----------
export const drag = {
  id: 0, type: '', x: 0, y: 0, z: 0, slot: null as SlotHit | null,
  wire: null as null | { from: Term; x: number; y: number; z: number },
};

// ---------- 小理老师搭建实验时的动画 ----------
/** 正在飞向自己位置的器材：每帧由 ItemView 推进，到时间后自动删掉。 */
export const motion = new Map<number, { t: number; dur: number; from: Vec3; arc: number; pop: boolean }>();
/** 让一件器材从 from 飞到它该在的位置（dur 秒）；arc 是途中拱起的高度，pop 是落位时带一个放大弹跳。 */
export function flyIn(id: number, from: Vec3, dur = 0.7, arc = 0, pop = false) {
  motion.set(id, { t: 0, dur, from, arc, pop });
}
let focus: number | null = null;
/** 小理老师正在操作哪件器材（画一圈绿环）。 */
export const focusId = () => focus;
export function setFocus(id: number | null) {
  if (focus !== id) { focus = id; emit(); }
}

// ---------- 操作 ----------
/** BENCH 是「脚印中心」能到的范围，离台面边缘留了 EDGE；大器材要再往里收，免得悬出台面。 */
const EDGE = 0.4;
/** 这件器材的脚印中心能放的范围。 */
export function boundsFor(type: string) {
  const s = DEFS[type]?.size ?? [0, 0, 0];
  const hx = Math.max(0, s[0] / 2 - EDGE), hz = Math.max(0, s[2] / 2 - EDGE);
  return { x0: BENCH.x0 + hx, x1: BENCH.x1 - hx, z0: BENCH.z0 + hz, z1: BENCH.z1 - hz };
}
const overlaps = (a: Item, x: number, z: number, skip: number) => {
  const sa = DEFS[a.type].size;
  return world.items.some((o) => {
    if (o.host || o.id === skip) return false;
    const so = DEFS[o.type].size;
    return Math.abs(x - o.x) < (sa[0] + so[0]) / 2 + 0.1 && Math.abs(z - o.z) < (sa[2] + so[2]) / 2 + 0.1;
  });
};
/** 找一个不压着别人的台面位置：在台面上按 6 cm 的网格找，优先台面中间、离现有器材最不挤的那个空位。 */
function freeSpot(type: string): [number, number] {
  const b = boundsFor(type);
  const s = DEFS[type].size;
  // 这个位置离最近一件器材的间隙（越大越不挤）
  const gap = (x: number, z: number) => {
    let g = Infinity;
    for (const o of world.items) {
      if (o.host) continue;
      const so = DEFS[o.type].size;
      g = Math.min(g, Math.max(Math.abs(x - o.x) - (s[0] + so[0]) / 2, Math.abs(z - o.z) - (s[2] + so[2]) / 2));
    }
    return g;
  };
  let best: [number, number] | null = null, bs = -Infinity;
  for (let x = b.x0; x <= b.x1 + 1e-6; x += 0.6) {
    for (let z = b.z0; z <= b.z1 + 1e-6; z += 0.6) {
      if (overlaps({ type } as Item, x, z, -1)) continue;
      const central = Math.abs(x) <= 3.6 && z >= -1.2 && z <= 2.0;
      const score = Math.min(gap(x, z), 1.2) + (central ? 100 : 0) - Math.hypot(x, z - 0.4) * 0.05;
      if (score > bs) { bs = score; best = [x, z]; }
    }
  }
  return best ?? [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
}
/** 从器材架上拿一件器材放到台面上，并选中它。 */
export function spawn(type: string): Item | null {
  const def = DEFS[type];
  if (!def) return null;
  const [x, z] = freeSpot(type);
  const it = addItem(world, type, x, z, def.init());
  selected = it.id;
  sfx.pop();
  changed();
  return it;
}
/** 小理老师搭建用：在指定位置放一件器材（不给位置、或者那个位置压着别的器材，就找空位）。 */
export function place(type: string, x: number | null, z: number | null, state: Record<string, unknown> = {}): Item | null {
  const def = DEFS[type];
  if (!def) return null;
  const b = boundsFor(type);
  let px = x !== null && Number.isFinite(x) ? clamp(x, b.x0, b.x1) : null;
  let pz = z !== null && Number.isFinite(z) ? clamp(z, b.z0, b.z1) : null;
  if (px === null || pz === null || overlaps({ type } as Item, px, pz, -1)) [px, pz] = freeSpot(type);
  const it = addItem(world, type, px, pz, { ...def.init(), ...state });
  changed();
  return it;
}
/** 松手：有合适的卡位就挂上去，否则放在台面上（压着别的器材会被挤开）。 */
export function drop(id: number, x: number, z: number, slot: SlotHit | null) {
  if (slot && attach(world, id, slot.hostId, slot.slot)) { sfx.tap(); changed(); return; }
  const it = itemById(world, id);
  if (!it) return;
  detach(world, id, x, z);
  const b = boundsFor(it.type);
  for (let k = 0; k < 12 && overlaps(it, it.x, it.z, it.id); k++) {
    const o = world.items.find((q) => !q.host && q.id !== it.id && Math.abs(it.x - q.x) < (DEFS[it.type].size[0] + DEFS[q.type].size[0]) / 2 + 0.1 && Math.abs(it.z - q.z) < (DEFS[it.type].size[2] + DEFS[q.type].size[2]) / 2 + 0.1);
    const dx = it.x - (o?.x ?? 0), dz = it.z - (o?.z ?? 0) || 0.3, d = Math.hypot(dx, dz) || 1;
    it.x = clamp(it.x + (dx / d) * 0.25, b.x0, b.x1);
    it.z = clamp(it.z + (dz / d) * 0.25, b.z0, b.z1);
  }
  sfx.tap();
  changed();
}
export function remove(id: number) {
  if (selected === id) selected = null;
  removeItem(world, id);
  sfx.pop();
  changed();
}
export function setEnv(patch: Partial<Env>) {
  Object.assign(world.env, patch);
  changed();
}
export function wire(a: Term, b: Term) {
  const w = connect(world, a, b);
  if (w) { sfx.zap(); changed(); }
  return w;
}
export function unwire(id: number) {
  disconnect(world, id);
  sfx.tap();
  changed();
}
export function clear() {
  world.items = [];
  world.wires = [];
  world.time = 0;
  selected = null;
  focus = null;
  motion.clear();
  sfx.whoosh();
  changed();
}
/** 清空台面，再按给定的函数摆一套器材（示例实验用）。 */
export function rebuild(build: (w: World) => void) {
  world.items = [];
  world.wires = [];
  world.time = 0;
  selected = null;
  focus = null;
  motion.clear();
  build(world);
  sfx.whoosh();
  changed();
}

let loaded = false;
/** 读当前实验室的档；没有存档时摆一套入门器材。只会执行一次（严格模式下 effect 会跑两遍）。 */
export function load() {
  if (loaded) return;
  loaded = true;
  const data = readSaved(lab);
  if (data) {
    try { if (restore(world, data, new Set(Object.keys(DEFS)))) { changed(); return; } } catch { /* 存档坏了：从头开始 */ }
  }
  seed();
  changed();
}

/** 切换实验室：当前台面先收起来，再把那一间实验室的台面（存档或空台面）摆到 world 里。 */
export function setLab(next: Lab) {
  if (next === lab) return;
  stash[lab] = JSON.parse(JSON.stringify(serialize(world)));
  lab = next;
  world.lab = next;
  useLab(next); // 换器材表：读档时不认识的器材会被丢掉
  selected = null;
  drag.id = 0; drag.slot = null; drag.wire = null;
  const data = stash[next] ?? readSaved(next);
  let ok = false;
  if (data) {
    try { ok = restore(world, data, new Set(Object.keys(DEFS))); } catch { ok = false; }
  }
  if (!ok) {
    world.items = [];
    world.wires = [];
    world.time = 0;
    world.nextId = 1;
    world.env = { ...ENV_DEFAULT };
    seed();
  }
  sfx.whoosh();
  changed();
}

/**
 * 进页面时用：进这间实验室（器材表、台面、存档）。
 * 第一次进的是物理实验室（仓库的初始状态），要读档；其它实验室走 setLab（读那间实验室的存档，没有就摆入门器材）。
 */
export function openLab(next: Lab) {
  useLab(next);
  if (next === lab) load();
  else setLab(next);
}

/** 第一次进这间实验室时摆的一套入门器材。 */
function seed() {
  const put = (type: string, x: number, z: number) => (DEFS[type] ? addItem(world, type, x, z, DEFS[type].init()) : null);
  if (lab === 'physics') {
    const burner = put('burner', -1.6, 0.4), beaker = put('beaker', 1.4, 0.4), th = put('thermometer', 3.2, 0.2);
    if (burner && beaker) attach(world, beaker.id, burner.id, 'top');
    if (beaker && th) attach(world, th.id, beaker.id, 'in');
  } else if (lab === 'chemistry') {
    const beaker = put('beaker', 0, 0.4), dropper = put('dropper', 2.4, 0.6), tube = put('tube', -2.2, 0.6), rack = put('rack', -3.8, -0.8);
    if (rack && tube) attach(world, tube.id, rack.id, 't2');
    if (beaker && dropper) attach(world, dropper.id, beaker.id, 'drop');
  } else if (lab === 'biology') {
    const scope = put('microscope', -1.4, 0), slide = put('slide', 1.6, 0.8);
    if (scope && slide) attach(world, slide.id, scope.id, 'stage');
  }
}
