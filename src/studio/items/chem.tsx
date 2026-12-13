/**
 * 化学实验室的通用器材：烧杯、试管、试管架、胶头滴管、pH 计、滴定管和铁架台。
 * 仿真在 shared/studio/chem.js（溶液模型在 solution.js）；这里只画外观、列操作和读数。
 * 容器（烧杯、试管）里的液体颜色、沉淀、冒泡都由仿真算好放在 state 里，外观每帧直接读。
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { type Item } from '../../../shared/studio/world';
import {
  BURETTE_CAP, BURETTE_REAGENTS, BURETTE_TIP, DROPPER_CAP, RACK_SLOTS, RACK_Y, REAGENTS, REAGENT_IDS, SOLID_COLOR,
  gasList, liquidColor, newSol, reagentName, solidList, soluteList,
} from '../../../shared/studio/chem';
import { clamp, fmt } from '../../lib/drag';
import { Block, Glass, Ink, Rod, Toon, profiles } from '../kit';
import { mutate } from '../store';
import type { Action, ItemDef, ReadRow } from '../types';
import { beaker as thermalBeaker, BeakerView } from './thermal';

const WATER = '#8CCBF2';
const STEEL = '#9AA3B5', DARK = '#6B6874', WOOD = '#8C6B4A', PAPER = '#F4F1EA', RED = '#E2392B', YELLOW = '#FFD43B';

/** 配一份试剂的初始状态（生物实验室的滴管也用它）。 */
export const dropperInit = () => ({ reagent: 'water', ml: DROPPER_CAP, dripping: false });
/** 能挂到容器「加入固体」卡位上的药品（固体药品那一组加载时往里加）。 */
export const SOLID_TYPES: string[] = [];
/** 能挂在容器口的器材（比如燃着的木条）。 */
export const MOUTH_TYPES: string[] = [];

/** 试剂的颜色：按它的成分配一小份溶液算出来。 */
const reagentColorCache: Record<string, string> = {};
export function reagentColor(id: string): string {
  if (!reagentColorCache[id]) {
    const r = REAGENTS[id];
    const s: Record<string, any> = { water: 1, sol: {}, solid: {}, gas: {}, indicator: r?.indicator ?? '', ph: 7 };
    for (const sp in r?.perMl ?? {}) s.sol[sp] = r.perMl[sp];
    reagentColorCache[id] = liquidColor(s);
  }
  return reagentColorCache[id];
}

/** 沉淀 / 没溶的固体：沉在容器底部的一薄层，颜色跟着最多的那种固体走。 */
function SolidLayer({ it, r, y0 }: { it: Item; r: number; y0: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const solid = it.state.solid ?? {};
    let n = 0, top = '', tn = 0;
    for (const id in solid) {
      const v = solid[id] ?? 0;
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

/** 反应冒出的气泡（试管用；烧杯的外观里自带）。 */
function Fizz({ it, r, y0, top }: { it: Item; r: number; y0: number; top: number }) {
  const ref = useRef<THREE.Group>(null);
  const t = useRef(0);
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    const on = (it.state.bubbling ?? 0) > 1e-7;
    g.visible = on;
    if (!on) return;
    t.current += dt;
    g.children.forEach((b, i) => {
      const k = (t.current * (0.8 + i * 0.17) + i * 0.31) % 1;
      b.position.set(Math.cos(i * 2.4) * r * 0.6, y0 + k * (top - y0), Math.sin(i * 2.4) * r * 0.6);
      b.scale.setScalar(0.5 + k * 0.8);
    });
  });
  return (
    <group ref={ref} visible={false}>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i}><sphereGeometry args={[0.03, 8, 6]} /><meshBasicMaterial color="#fff" /></mesh>
      ))}
    </group>
  );
}

/** 容器里的液体：高度跟着水量走，颜色跟着 state.color 走。 */
function Liquid({ it, r, y0, maxH, cap }: { it: Item; r: number; y0: number; maxH: number; cap: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const h = maxH * Math.min(1, Math.max(0, it.state.water ?? 0) / cap);
    m.visible = h > 0.005;
    m.scale.y = Math.max(h, 0.001);
    m.position.y = y0 + h / 2;
    (m.material as THREE.MeshToonMaterial).color.set(it.state.color || WATER);
  });
  return (
    <mesh ref={ref} position={[0, y0, 0]} visible={false}>
      <cylinderGeometry args={[r, r, 1, 18]} />
      <Toon color={WATER} opacity={0.85} />
      <Ink width={1.4} />
    </mesh>
  );
}

/** 倒掉 v 毫升液体：溶质按比例跟着走，固体留下。 */
function drain(s: Record<string, any>, v: number) {
  const have = Math.max(0, s.water ?? 0), k = have > 0 ? Math.min(1, v / have) : 0;
  for (const sp in s.sol ?? {}) s.sol[sp] = (s.sol[sp] ?? 0) * (1 - k);
  s.water = have * (1 - k);
  if (k >= 1) s.indicator = '';
}

/** 容器的读数：液体、pH、温度、溶质、固体、气体。 */
function vesselRead(it: Item): ReadRow[] {
  const s = it.state;
  const list = (rows: [string, number][]) => rows.slice(0, 4).map(([n, v]) => `${n} ${fmt(v * 1000, 2)}`).join('、') || '无';
  const small = (t: string) => <span className="lab-small">{t}</span>;
  return [
    ['液体', `${fmt(Math.max(0, s.water ?? 0), 0)} g`],
    ['pH', fmt(s.ph ?? 7, 2)],
    ['温度', `${fmt(s.Tw ?? 22, 1)} ℃`],
    ['溶质 / mmol', small(list(soluteList(s)))],
    ['固体 / mmol', small(list(solidList(s)))],
    ['气体 / mmol', small(list(gasList(s)))],
  ];
}
const phTone = (it: Item) => ((it.state.ph ?? 7) < 3 || (it.state.ph ?? 7) > 11 ? 'warn' : 'plain');
const waterActions = (cap: number, step: number): ((it: Item) => Action[]) => (it) => [
  { label: `加 ${step} g 水`, run: (i) => mutate(() => { i.state.water = Math.min(cap, Math.max(0, i.state.water ?? 0) + step); }) },
  { label: `倒掉 ${step} g`, run: (i) => mutate(() => drain(i.state, step)) },
  { label: '倒空', run: (i) => mutate(() => { Object.assign(i.state, newSol(cap), { water: 0 }); }) },
];

/* ------------------------------------------------------------------ 烧杯 */

function ChemBeakerView({ it }: { it: Item }) {
  return (
    <>
      <BeakerView it={it} tint={() => it.state.color || WATER} fizz={() => (it.state.bubbling ?? 0) > 1e-7} />
      <SolidLayer it={it} r={0.39} y0={0.06} />
    </>
  );
}

export const beaker: ItemDef = {
  type: 'beaker',
  name: '烧杯',
  cat: 'apparatus',
  hint: '250 mL。滴管挂上来可以滴加液体，固体药品拖到杯底就加进去；放在酒精灯上可以加热',
  size: thermalBeaker.size,
  slots: [
    { name: 'in', label: '插温度计', pos: [-0.25, 0.1, 0.05], accepts: ['thermometer'] },
    { name: 'in2', label: '插 pH 计', pos: [0.22, 0.1, 0.12], accepts: ['phmeter'] },
    { name: 'add', label: '加入固体', pos: [0, 0.1, -0.15], accepts: SOLID_TYPES },
    { name: 'drop', label: '滴加液体', pos: [0, 1.32, 0], accepts: ['dropper'] },
    { name: 'mouth', label: '放在杯口', pos: [0.3, 1.5, 0], accepts: MOUTH_TYPES },
  ],
  init: () => ({ ...thermalBeaker.init(), ...newSol(250) }),
  actions: waterActions(250, 50),
  read: vesselRead,
  tags: (it) => [{ at: [0.95, 0.75, 0], text: () => `pH ${fmt(it.state.ph ?? 7, 2)}`, tone: () => phTone(it) }],
  View: ChemBeakerView,
};

/* ------------------------------------------------------------------ 试管、试管架 */

const TUBE_R = 0.15, TUBE_H = 1.5, TUBE_CAP = 20;
const TUBE_GLASS = profiles.cylinder(TUBE_R, TUBE_H);

function TubeView({ it }: { it: Item }) {
  return (
    <>
      <Liquid it={it} r={TUBE_R - 0.02} y0={0.05} maxH={TUBE_H - 0.3} cap={TUBE_CAP} />
      <SolidLayer it={it} r={TUBE_R - 0.02} y0={0.05} />
      <Fizz it={it} r={TUBE_R - 0.04} y0={0.08} top={Math.max(0.2, (TUBE_H - 0.3) * Math.min(1, (it.state.water ?? 0) / TUBE_CAP))} />
      <Glass profile={TUBE_GLASS} position={[0, 0.012, 0]} />
    </>
  );
}

export const tube: ItemDef = {
  type: 'tube',
  name: '试管',
  cat: 'apparatus',
  hint: '20 mL。放进试管架里，滴管挂上来滴加液体，固体药品拖到管底就加进去；可以放在酒精灯上加热',
  size: [0.36, 1.6, 0.36],
  slots: [
    { name: 'add', label: '加入固体', pos: [0, 0.08, 0], accepts: SOLID_TYPES },
    { name: 'drop', label: '滴加液体', pos: [0, 1.55, 0], accepts: ['dropper'] },
    { name: 'mouth', label: '放在管口', pos: [0.05, 1.62, 0], accepts: MOUTH_TYPES },
  ],
  init: () => ({ water: 0, Tw: 22, boil: false, ...newSol(TUBE_CAP) }),
  actions: waterActions(TUBE_CAP, 5),
  read: vesselRead,
  tags: (it) => [{ at: [0.4, 0.9, 0], text: () => (it.state.water > 0.05 ? `pH ${fmt(it.state.ph ?? 7, 2)}` : '空'), tone: () => phTone(it) }],
  View: TubeView,
};

function RackView() {
  return (
    <>
      <Block size={[1.5, 0.12, 0.62]} position={[0, 0.06, 0]} color={WOOD} />
      <Block size={[1.3, 0.06, 0.4]} position={[0, RACK_Y - 0.03, 0]} color={WOOD} ink={0} />
      <Block size={[0.1, 0.95, 0.5]} position={[-0.7, 0.5, 0]} color={WOOD} />
      <Block size={[0.1, 0.95, 0.5]} position={[0.7, 0.5, 0]} color={WOOD} />
      <Block size={[1.5, 0.1, 0.12]} position={[0, 0.9, -0.2]} color={WOOD} />
    </>
  );
}

export const rack: ItemDef = {
  type: 'rack',
  name: '试管架',
  cat: 'apparatus',
  hint: '一次放四支试管。把试管拖到架子上，反应就在试管里进行',
  size: [1.6, 1.0, 0.7],
  slots: RACK_SLOTS.map(([name, x]) => ({ name, label: '放试管', pos: [x, RACK_Y, 0] as [number, number, number], accepts: ['tube'] })),
  init: () => ({}),
  View: RackView,
};

/* ------------------------------------------------------------------ 胶头滴管 */

export function DropperView({ it }: { it: Item }) {
  const liquid = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = liquid.current;
    if (!m) return;
    const k = clamp((it.state.ml ?? 0) / DROPPER_CAP, 0, 1);
    m.visible = k > 0.01;
    m.scale.y = Math.max(0.9 * k, 0.001);
    m.position.y = 0.26 + (0.9 * k) / 2;
    (m.material as THREE.MeshToonMaterial).color.set(reagentColor(it.state.reagent));
  });
  return (
    <>
      <mesh ref={liquid} position={[0, 0.3, 0]} visible={false}>
        <cylinderGeometry args={[0.036, 0.036, 1, 10]} />
        <Toon color={WATER} />
      </mesh>
      <mesh position={[0, 0.13, 0]} rotation-x={Math.PI}>
        <coneGeometry args={[0.06, 0.26, 12]} />
        <Toon color="#DDEFFF" opacity={0.7} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[0, 0.71, 0]}>
        <cylinderGeometry args={[0.06, 0.06, 0.9, 12]} />
        <Toon color="#DDEFFF" opacity={0.45} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[0, 1.3, 0]}>
        <sphereGeometry args={[0.16, 14, 12]} />
        <Toon color={RED} />
        <Ink width={1.6} />
      </mesh>
    </>
  );
}

export const dropper: ItemDef = {
  type: 'dropper',
  name: '胶头滴管',
  cat: 'apparatus',
  hint: '先在下面选要吸的试剂，再挂到烧杯或试管的杯口上，液体就一滴一滴加进去',
  size: [0.34, 1.5, 0.34],
  init: dropperInit,
  actions: (it) => REAGENT_IDS.map((id): Action => ({
    label: `吸${reagentName(id)}`,
    tone: it.state.reagent === id ? 'sun' : '',
    run: (i) => mutate(() => { i.state.reagent = id; i.state.ml = DROPPER_CAP; }),
  })),
  read: (it) => [
    ['试剂', reagentName(it.state.reagent)],
    ['余量', `${fmt(Math.max(0, it.state.ml ?? 0), 2)} mL`],
    ['状态', it.state.dripping ? '正在滴加' : (it.state.ml ?? 0) > 0.01 ? '待用' : '空了'],
  ],
  tags: (it) => [{ at: [0.3, 1.0, 0], text: () => `${reagentName(it.state.reagent)} ${fmt(Math.max(0, it.state.ml ?? 0), 1)} mL` }],
  View: DropperView,
};

/* ------------------------------------------------------------------ pH 计 */

function PhMeterView() {
  return (
    <>
      <Rod from={[0, 0, 0]} to={[0, 1.5, 0]} r={0.05} color={DARK} />
      <mesh position={[0, 0.06, 0]}>
        <sphereGeometry args={[0.08, 12, 8]} />
        <Toon color="#2F5BEA" />
        <Ink width={1.4} />
      </mesh>
      <Block size={[0.62, 0.4, 0.18]} position={[0, 1.72, 0]} color={PAPER} />
      <Block size={[0.5, 0.24, 0.02]} position={[0, 1.74, 0.1]} color="#DDE8D4" ink={0} />
    </>
  );
}

export const phmeter: ItemDef = {
  type: 'phmeter',
  name: 'pH 计',
  cat: 'measure',
  hint: '插进烧杯或试管里，读出溶液的 pH',
  size: [0.66, 1.95, 0.3],
  init: () => ({ ph: 7 }),
  read: (it) => [['pH', fmt(it.state.ph ?? 7, 2)], ['测量对象', it.host ? '溶液' : '空气（没插进液体）']],
  tags: (it) => [{ at: [0, 2.15, 0], text: () => `pH ${fmt(it.state.ph ?? 7, 2)}` }],
  View: PhMeterView,
};

/* ------------------------------------------------------------------ 滴定管、铁架台 */

const BURETTE_H = 3.0;

function BuretteView({ it }: { it: Item }) {
  const liquid = useRef<THREE.Mesh>(null);
  const cock = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    const m = liquid.current;
    if (m) {
      const k = clamp((it.state.ml ?? 0) / BURETTE_CAP, 0, 1);
      const h = (BURETTE_H - 0.45) * k;
      m.visible = k > 0.003;
      m.scale.y = Math.max(h, 0.001);
      m.position.y = 0.42 + h / 2;
      (m.material as THREE.MeshToonMaterial).color.set(reagentColor(it.state.reagent));
    }
    const g = cock.current;
    if (g) g.rotation.z += ((it.state.open ? 0 : Math.PI / 2) - g.rotation.z) * Math.min(1, dt * 14); // 活塞：横着是关，竖着是开
  });
  return (
    <>
      <mesh ref={liquid} position={[0, 0.5, 0]} visible={false}>
        <cylinderGeometry args={[0.06, 0.06, 1, 10]} />
        <Toon color={WATER} />
      </mesh>
      <mesh position={[0, 0.12, 0]} rotation-x={Math.PI}>
        <coneGeometry args={[0.05, 0.24, 10]} />
        <Toon color="#DDEFFF" opacity={0.7} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[0, 1.75, 0]}>
        <cylinderGeometry args={[0.09, 0.09, BURETTE_H - 0.5, 14]} />
        <Toon color="#DDEFFF" opacity={0.4} />
        <Ink width={1.5} />
      </mesh>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[0, 0.7 + i * 0.5, 0.095]}>
          <boxGeometry args={[0.08, 0.014, 0.01]} />
          <meshBasicMaterial color="#15141A" />
        </mesh>
      ))}
      <group ref={cock} position={[0, 0.33, 0]} rotation-z={Math.PI / 2}>
        <Block size={[0.3, 0.07, 0.07]} color={YELLOW} ink={1.4} />
      </group>
    </>
  );
}

export const burette: ItemDef = {
  type: 'burette',
  name: '滴定管',
  cat: 'apparatus',
  hint: '夹在铁架台上，下面对着烧杯。先装入试剂，再打开活塞或逐滴加入',
  size: [0.36, BURETTE_H + 0.1, 0.36],
  init: () => ({ reagent: 'naoh', ml: BURETTE_CAP, open: false, drop: false, used: 0, dripping: false }),
  actions: (it) => [
    ...BURETTE_REAGENTS.map((id): Action => ({
      label: `装入${reagentName(id)}`,
      tone: it.state.reagent === id && (it.state.ml ?? 0) > BURETTE_CAP - 0.5 ? 'sun' : '',
      run: (i) => mutate(() => { i.state.reagent = id; i.state.ml = BURETTE_CAP; i.state.used = 0; }),
    })),
    { label: it.state.open ? '关闭活塞' : '打开活塞', tone: it.state.open ? '' : 'sun', run: (i) => mutate(() => { i.state.open = !i.state.open; if (i.state.open) i.state.drop = false; }) },
    { label: '逐滴', tone: it.state.drop ? 'sun' : '', run: (i) => mutate(() => { i.state.drop = !i.state.drop; if (i.state.drop) i.state.open = false; }) },
  ],
  read: (it) => [
    ['试剂', reagentName(it.state.reagent)],
    ['剩余', `${fmt(Math.max(0, it.state.ml ?? 0), 2)} mL`],
    ['已用', `${fmt(it.state.used ?? 0, 2)} mL`],
    ['状态', it.state.open ? '活塞打开' : it.state.drop ? '逐滴' : '关闭'],
  ],
  tags: (it) => [{ at: [0.4, 2.3, 0], text: () => `${fmt(Math.max(0, it.state.ml ?? 0), 1)} mL` }],
  View: BuretteView,
};

const STAND_H = 5.0;
function StandView() {
  const [tx] = BURETTE_TIP;
  return (
    <>
      <Block size={[1.7, 0.15, 1.0]} position={[0, 0.075, 0]} color={DARK} />
      <Rod from={[-0.55, 0.15, 0]} to={[-0.55, STAND_H, 0]} r={0.05} color={STEEL} />
      <Rod from={[-0.55, 3.3, 0]} to={[tx, 3.3, 0]} r={0.04} color={STEEL} />
      <Block size={[0.26, 0.2, 0.26]} position={[tx, 3.3, 0]} color={DARK} ink={1.6} />
      <Block size={[0.2, 0.2, 0.2]} position={[-0.55, 3.3, 0]} color={DARK} ink={1.6} />
    </>
  );
}

export const stand: ItemDef = {
  type: 'stand',
  name: '铁架台',
  cat: 'apparatus',
  hint: '夹滴定管用。把滴定管拖到夹子上，再把烧杯放到滴定管尖嘴的正下方',
  size: [1.9, STAND_H + 0.1, 1.0],
  slots: [{ name: 'clamp', label: '夹住滴定管', pos: BURETTE_TIP, accepts: ['burette'] }],
  init: () => ({}),
  View: StandView,
};

/** 化学实验室的通用器材。 */
export const chemItems: ItemDef[] = [beaker, tube, rack, dropper, phmeter, burette, stand];
