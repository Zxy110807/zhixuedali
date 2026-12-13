/**
 * 生物实验室 · 种子萌发与光合作用：培养皿、菜豆种子、金鱼藻、烧杯（多一个插金鱼藻的卡位）、台灯。
 * 仿真在 shared/studio/bio-plant.js（光合作用登记成 chem.js 的动力学反应）；这里只画外观、列操作和读数。
 * 坐标：原点在器材脚印中心的台面高度，y 向上。1 个单位 = 10 cm。
 * 外观每帧直接读 state：种子随吸水量、胚根、胚轴长度连续变化，子叶张开、真叶长出也按发育时数连续过渡。
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { itemById, type Item } from '../../../shared/studio/world';
import {
  ELODEA_H, LAMP_POWER, LAMP_REACH, PETRI_CAP, PLANT_SLOT_XZ, SEED_FLOOD, SEED_STAGES, SEED_WET, beakerSurface, co2Level, dishCount, lightAt, seedLook, seedStatus,
} from '../../../shared/studio/bio-plant';
import { newSol } from '../../../shared/studio/chem';
import { clamp, fmt } from '../../lib/drag';
import { Glass, Ink, profiles, Rod, Toon } from '../kit';
import { world } from '../state';
import { mutate, poseOf, selectedId } from '../store';
import type { Action, ItemDef, ReadRow } from '../types';
import { beaker } from './chem';

const WATER = '#8CCBF2', GREEN = '#17A673', CREAM = '#F4F1EA', STEEL = '#9AA3B5', DARK = '#6B6874', YELLOW = '#FFD43B', BLUE = '#2F5BEA';
const C_COAT = new THREE.Color('#8C6B4A'), C_DEAD = new THREE.Color(DARK), C_CREAM = new THREE.Color(CREAM), C_GREEN = new THREE.Color(GREEN);

const water = (it: Item) => Math.max(0, Number.isFinite(it.state.water) ? it.state.water : 0);
const stageOf = (it: Item) => clamp(Math.round(Number.isFinite(it.state.stage) ? it.state.stage : 0), 0, 5);
const num = (v: unknown, d = 0) => (Number.isFinite(v) ? (v as number) : d);
const tone = (m: THREE.Mesh) => m.material as THREE.MeshToonMaterial;

/* ------------------------------------------------------------------ 培养皿 */

const DISH_R = 0.6, DISH_H = 0.18;
const DISH = profiles.dish(DISH_R, DISH_H);
const WATER_R = DISH_R - 0.035;
/** 水膜厚度（世界单位）：内底面积约 102 cm²，1 g 水大约 0.1 mm；太薄看不见，加一点底。 */
const film = (g: number) => 0.004 + g / 1020;
/** 六个放种子的位置：围成一圈。种子的胚根端朝里偏 30°，根在皿底长成一个六角星，不会伸出皿壁。 */
const SEED_R = 0.33;
const SEED_SLOTS = [0, 1, 2, 3, 4, 5].map((i) => {
  const a = ((i + 0.5) * Math.PI) / 3;
  return { name: `seed${i + 1}`, label: '放种子', pos: [SEED_R * Math.cos(a), 0.012, SEED_R * Math.sin(a)] as [number, number, number], rot: (5 * Math.PI) / 6 - a, accepts: ['seed'] };
});

function PetriView({ it }: { it: Item }) {
  const filmRef = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = filmRef.current;
    if (!m) return;
    const g = water(it), h = film(g);
    m.visible = g > 0.05;
    m.scale.y = h;
    m.position.y = 0.008 + h / 2;
  });
  return (
    <>
      <mesh ref={filmRef} position={[0, 0.008, 0]} visible={false}>
        <cylinderGeometry args={[WATER_R, WATER_R, 1, 40]} />
        <Toon color={WATER} opacity={0.6} />
        <Ink width={1.2} />
      </mesh>
      <Glass profile={DISH} />
    </>
  );
}

/** 培养皿的读数：水量、温度、种子数、发芽数。 */
function dishRead(it: Item): ReadRow[] {
  const { seeds, sprouted } = dishCount(world, it);
  const g = water(it);
  return [
    ['水量', `${fmt(g, 1)} g`],
    ['温度', `${fmt(num(it.state.Tw, 22), 1)} ℃`],
    ['种子数', `${seeds} 粒`],
    ['发芽数', `${sprouted} 粒`],
    ['状态', g < SEED_WET ? '干燥' : g > SEED_FLOOD ? '水太多（淹没缺氧）' : '湿润'],
  ];
}

const petri: ItemDef = {
  type: 'petri',
  name: '培养皿',
  cat: 'apparatus',
  hint: '12 cm。先加水（用滴管滴，或点「加 5 g 水」），再把菜豆种子拖到六个位置上；水太少不萌发，水太多把种子淹没会缺氧',
  size: [1.3, 0.3, 1.3],
  slots: [
    ...SEED_SLOTS,
    { name: 'drop', label: '滴加水', pos: [0, 0.7, 0], accepts: ['dropper'] },
  ],
  init: () => ({ water: 0, Tw: 22, ...newSol(PETRI_CAP) }),
  actions: (it) => [
    { label: '加 5 g 水', run: (i) => mutate(() => { i.state.water = Math.min(PETRI_CAP, water(i) + 5); }) },
    { label: '倒掉 5 g', run: (i) => mutate(() => { i.state.water = Math.max(0, water(i) - 5); }) },
    { label: '倒空', run: (i) => mutate(() => { i.state.water = 0; }) },
  ],
  read: dishRead,
  tags: (it) => [{
    at: [0, 0.05, 1.05], // 皿的前下方：不挡皿里的种子
    text: () => {
      const { seeds, sprouted } = dishCount(world, it);
      return `水 ${fmt(water(it), 1)} g · ${fmt(num(it.state.Tw, 22), 0)} ℃${seeds ? ` · 发芽 ${sprouted}/${seeds}` : ''}`;
    },
    tone: () => {
      const { seeds } = dishCount(world, it), g = water(it);
      return seeds > 0 && (g < SEED_WET || g > SEED_FLOOD) ? 'warn' : 'plain';
    },
  }],
  View: PetriView,
};

/* ------------------------------------------------------------------ 菜豆种子 */

const HALF_LEN = 0.1, HALF_TH = 0.0575, HALF_W = 0.065; // 种子的半长、半厚、半宽
const NODE_X = 0.085; // 胚根、胚轴从种子的这一端（胚根端）长出来
const COT_LEN = 0.1, COT_W = 0.06, COT_TH = 0.062; // 一片子叶的半长、半宽、半厚
const LEAF_HALF = 0.07;

function SeedView({ it }: { it: Item }) {
  const coat = useRef<THREE.Mesh>(null);
  const root = useRef<THREE.Mesh>(null);
  const stem = useRef<THREE.Mesh>(null);
  const top = useRef<THREE.Group>(null); // 子叶和真叶：挂在胚轴顶端的节点上
  const cotA = useRef<THREE.Mesh>(null);
  const cotB = useRef<THREE.Mesh>(null);
  const leaves = useRef<THREE.Mesh>(null);
  // 一对真叶：从节点向两侧斜上方展开，合成一个几何体（只画一次）
  const leafGeo = useMemo(() => {
    const parts = [-1, 1].map((dir) => {
      const g = new THREE.SphereGeometry(1, 10, 8);
      g.scale(0.034, LEAF_HALF, 0.01);
      g.translate(0, LEAF_HALF, 0); // 叶柄在原点
      g.rotateZ(-dir * 0.6);
      g.translate(dir * Math.sin(0.6) * LEAF_HALF, 0.02 + Math.cos(0.6) * LEAF_HALF, 0);
      return g;
    });
    const merged = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    return merged;
  }, []);

  useFrame(() => {
    const s = it.state;
    const look = seedLook(s);
    const dead = s.alive === false;
    const base = dead ? C_DEAD : C_CREAM;

    // 种皮：吸水膨胀；子叶被拉出去以后瘪一点
    const k = look.swell * (1 - 0.12 * look.lift);
    const c = coat.current;
    if (c) {
      c.scale.set(HALF_LEN * k, HALF_TH * k, HALF_W * k);
      c.position.y = HALF_TH * k;
      tone(c).color.copy(dead ? C_DEAD : C_COAT);
    }

    // 胚根：贴着皿底往前长
    const len = look.root * 0.1;
    const r = root.current;
    if (r) {
      r.visible = len > 0.004;
      r.scale.y = Math.max(len, 0.001);
      r.position.x = NODE_X + len / 2;
      tone(r).color.copy(base);
    }

    // 胚轴：把子叶顶起来
    const h = look.shoot * 0.1;
    const st = stem.current;
    if (st) {
      st.visible = h > 0.004;
      st.scale.y = Math.max(h, 0.001);
      st.position.y = 0.02 + h / 2;
      tone(st).color.lerpColors(base, dead ? C_DEAD : C_GREEN, dead ? 0 : 0.15 + 0.45 * look.open);
    }

    // 子叶：先躺在种皮里（朝 -x），被顶起来，最后竖直；张开时两片各自向外倒
    const g = top.current;
    if (g) {
      g.visible = h > 0.004;
      g.position.set(NODE_X, 0.02 + h, 0);
      g.rotation.z = ((1 - look.lift) * Math.PI) / 2 + (1 - clamp(look.open * 2, 0, 1)) * 0.44;
    }
    const spread = look.open * 1.0;
    for (const [m, dir] of [[cotA.current, 1], [cotB.current, -1]] as [THREE.Mesh | null, number][]) {
      if (!m) continue;
      m.rotation.x = dir * spread;
      tone(m).color.lerpColors(base, dead ? C_DEAD : C_GREEN, dead ? 0 : clamp(0.25 * look.lift + 0.75 * look.open, 0, 1));
    }

    // 真叶：从两片子叶中间长出来，向两侧斜上方展开
    const lf = leaves.current;
    if (lf) {
      lf.visible = look.leaf > 0.02;
      lf.scale.setScalar(Math.max(look.leaf, 0.001));
      tone(lf).color.copy(dead ? C_DEAD : C_GREEN);
    }
  });

  return (
    <>
      <mesh ref={coat} position={[0, HALF_TH, 0]} scale={[HALF_LEN, HALF_TH, HALF_W]}>
        <sphereGeometry args={[1, 18, 12]} />
        <Toon color="#8C6B4A" />
        <Ink width={1.8} />
      </mesh>
      {/* 胚根：圆台，尖的一端朝前（+x） */}
      <mesh ref={root} position={[NODE_X, 0.016, 0]} rotation-z={-Math.PI / 2} visible={false}>
        <cylinderGeometry args={[0.007, 0.016, 1, 8]} />
        <Toon color={CREAM} />
        <Ink width={1.4} />
      </mesh>
      <mesh ref={stem} position={[NODE_X, 0.02, 0]} visible={false}>
        <cylinderGeometry args={[0.014, 0.018, 1, 8]} />
        <Toon color={CREAM} />
        <Ink width={1.4} />
      </mesh>
      {/* 看不见的拾取体：茎和子叶很细，点在幼苗附近就算点中这粒种子（否则会选中后面的培养皿） */}
      <mesh position={[0.04, 0.36, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.72, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <group ref={top} visible={false}>
        <mesh ref={cotA} position={[0, COT_LEN, 0]} scale={[COT_W, COT_LEN, COT_TH]}>
          <sphereGeometry args={[1, 14, 10, 0, Math.PI]} />
          <Toon color={CREAM} side={THREE.DoubleSide} />
          <Ink width={1.6} />
        </mesh>
        <mesh ref={cotB} position={[0, COT_LEN, 0]} rotation-y={Math.PI} scale={[COT_W, COT_LEN, COT_TH]}>
          <sphereGeometry args={[1, 14, 10, 0, Math.PI]} />
          <Toon color={CREAM} side={THREE.DoubleSide} />
          <Ink width={1.6} />
        </mesh>
        <mesh ref={leaves} geometry={leafGeo} visible={false}>
          <Toon color={GREEN} />
          <Ink width={1.4} />
        </mesh>
      </group>
    </>
  );
}

const SEED_WHY: Record<string, string> = { ok: '萌发中', out: '不在培养皿里', dry: '缺水', flood: '被水淹没，缺氧', dead: '已失活' };
const seedInit = () => ({ stage: 0, water: 0, hours: 0, alive: true, root: 0, shoot: 0, dev: 0 });
/** 种子的标签：第几天、到了哪个阶段；条件不满足时说出原因。培养皿里种子多时只显示选中那一粒的，免得挤。 */
function seedTag(it: Item) {
  const status = () => seedStatus(world, it);
  return {
    at: (it.host ? [0.24, 0.5, 0] : [0, 0.26, 0]) as [number, number, number], // 幼苗长高了标签放在一旁；干种子放在台面上时贴近种子
    text: () => {
      const st = status();
      if (st === 'dead') return '已失活';
      if (st === 'dry') return '缺水';
      if (st === 'flood') return '缺氧';
      const stage = SEED_STAGES[stageOf(it)], hours = num(it.state.hours);
      if (st === 'out') return hours > 0 ? stage : '干种子';
      return hours > 0 ? `第 ${Math.floor(hours / 24) + 1} 天 · ${stage}` : '干种子';
    },
    tone: () => (status() === 'ok' || status() === 'out' ? 'plain' : 'warn') as 'plain' | 'warn', // 缺水、缺氧、失活才标红
    show: () => {
      if (selectedId() === it.id) return true;
      const host = it.host ? itemById(world, it.host.id) : null;
      return !host || host.type !== 'petri' || dishCount(world, host).seeds <= 3;
    },
  };
}

const seed: ItemDef = {
  type: 'seed',
  name: '菜豆种子',
  cat: 'material',
  hint: '放进培养皿的水里才会萌发：需要水、5~40 ℃ 的温度和空气，25 ℃ 最快。点「换一粒干种子」重来',
  size: [0.3, 0.62, 0.3],
  init: seedInit,
  actions: () => [{ label: '换一粒干种子', run: (i) => mutate(() => { Object.assign(i.state, seedInit()); }) }],
  read: (it) => {
    const s = it.state;
    return [
      ['阶段', SEED_STAGES[stageOf(it)]],
      ['萌发时数', `${fmt(num(s.hours), 1)} h`],
      ['吸水量', `${fmt(num(s.water) * 100, 0)} %`],
      ['胚根', `${fmt(num(s.root), 1)} cm`],
      ['胚轴', `${fmt(num(s.shoot), 1)} cm`],
      ['状态', s.alive === false ? SEED_WHY.dead : SEED_WHY[seedStatus(world, it)]],
    ];
  },
  tags: (it) => [seedTag(it)],
  View: SeedView,
};

/* ------------------------------------------------------------------ 金鱼藻 */

const BUBBLES = [0, 1, 2];

function ElodeaView({ it }: { it: Item }) {
  const plant = useRef<THREE.Group>(null);
  const bubbles = useRef<THREE.Group>(null);
  const t = useRef(0);
  // 烧杯里的水是一大块半透明的颜色，植物排在它后面画会被染得看不清。
  // 让金鱼藻（连同描边和气泡）排在水之后、玻璃之前画，泡在水里也是清楚的绿色。
  useEffect(() => {
    plant.current?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.renderOrder = 1;
      (m.material as THREE.Material).transparent = true;
    });
  }, []);
  // 轮生的叶子：六轮、每轮四片，合成一个几何体（只画一次）
  const leaves = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 6; k++) {
      for (let j = 0; j < 4; j++) {
        const g = new THREE.SphereGeometry(1, 6, 4);
        g.scale(0.017, 0.058, 0.006); // 细长、扁平的叶片
        g.translate(0, 0.058, 0); // 叶柄在原点
        g.rotateZ(-1.15); // 向外斜上方张开
        g.rotateY((j * Math.PI) / 2 + k * 0.6);
        g.translate(0, 0.09 + k * 0.118, 0);
        parts.push(g);
      }
    }
    const merged = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    return merged;
  }, []);

  useFrame((_, dt) => {
    const g = bubbles.current;
    if (!g) return;
    const host = it.host ? itemById(world, it.host.id) : null;
    const surface = host && host.type === 'beaker' ? beakerSurface(host.state.water) - 0.1 : 0; // 水面相对金鱼藻根部的高度
    const rate = Math.max(0, num(it.state.rate));
    const on = rate > 1e-9 && surface > ELODEA_H + 0.02; // 净放氧、而且茎顶在水下才冒泡
    g.visible = on;
    if (!on) return;
    t.current += dt;
    const k = Math.min(1, rate / 9e-7); // 速率越大，泡越多、越大、越快
    const n = 1 + Math.round(k * 2);
    g.children.forEach((b, i) => {
      b.visible = i < n;
      const p = (t.current * (0.4 + 0.5 * k) + i * 0.37) % 1;
      b.position.set(Math.cos(i * 2.1) * 0.035, ELODEA_H + p * (surface - ELODEA_H), Math.sin(i * 2.1) * 0.035);
      b.scale.setScalar(0.55 + 0.6 * k + p * 0.35);
    });
  });

  return (
    // 往杯心偏一点：卡位在杯底靠壁的地方，叶子才不会伸出杯壁
    <group ref={plant} position={[-0.07, 0, 0.05]}>
      <mesh position={[0, ELODEA_H / 2, 0]}>
        <cylinderGeometry args={[0.013, 0.02, ELODEA_H, 8]} />
        <Toon color={GREEN} />
        <Ink width={1.4} />
      </mesh>
      <mesh geometry={leaves}>
        <Toon color="#5CCB98" />
        <Ink width={1.2} />
      </mesh>
      {/* 看不见的拾取体：茎叶之间有空隙，点在植株上就算点中金鱼藻 */}
      <mesh position={[0, ELODEA_H / 2, 0]}>
        <cylinderGeometry args={[0.11, 0.11, ELODEA_H, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <group ref={bubbles} visible={false}>
        {BUBBLES.map((i) => (
          <mesh key={i}><sphereGeometry args={[0.028, 8, 6]} /><meshBasicMaterial color="#fff" /></mesh>
        ))}
      </group>
    </group>
  );
}

/** 金鱼藻的读数：光照强度、光合速率（净）、累计氧气、累计吸收的 CO₂、水里能用的 CO₂。 */
function elodeaRead(it: Item): ReadRow[] {
  const host = it.host ? itemById(world, it.host.id) : null;
  const inBeaker = !!host && host.type === 'beaker';
  const rate = inBeaker ? num(it.state.rate) : 0;
  const light = lightAt(world, it);
  return [
    ['光照强度', `${fmt(light * 100, 0)} %`],
    ['光合速率', `${rate > 0 ? '+' : ''}${fmt(rate * 1e6, 2)} µmol/s`],
    ['累计氧气', `${fmt(num(it.state.o2) * 1e3, 3)} mmol`],
    ['累计吸收 CO₂', `${fmt(num(it.state.co2) * 1e3, 3)} mmol`],
    ['水中 CO₂', inBeaker ? `${fmt(co2Level(host.state) * 1e3, 2)} mmol/L` : '—'],
    ['状态', !inBeaker ? '不在烧杯里' : rate > 0 ? '光合 > 呼吸，净放氧' : rate < 0 ? '光合 < 呼吸，净耗氧' : '没有光合作用'],
  ];
}

const elodea: ItemDef = {
  type: 'elodea',
  name: '金鱼藻',
  cat: 'material',
  hint: '插进烧杯的水里，在光下进行光合作用放出氧气，夜里只呼吸。光照越强、水里的 CO₂ 越多（滴加碳酸氢钠溶液）越快',
  size: [0.34, 0.8, 0.34],
  init: () => ({ o2: 0, co2: 0, rate: 0 }),
  read: elodeaRead,
  tags: (it) => [{
    at: it.host ? [-0.3, 1.55, 0.1] : [0, 0.95, 0], // 插在烧杯里时放在杯口上方
    text: () => {
      const host = it.host ? itemById(world, it.host.id) : null;
      if (!host || host.type !== 'beaker') return '插进烧杯里';
      const rate = num(it.state.rate);
      return `${rate >= 0 ? '光合' : '呼吸'} ${rate > 0 ? '+' : ''}${fmt(rate * 1e6, 2)} µmol/s`;
    },
    tone: () => (num(it.state.rate) > 0 ? 'ok' : 'plain'),
  }],
  View: ElodeaView,
};

/* ------------------------------------------------------------------ 烧杯（生物版） */

/** 和化学实验室的烧杯完全一样，只多一个插金鱼藻的卡位（杯底一侧）。 */
const bioBeaker: ItemDef = {
  ...beaker,
  slots: [...(beaker.slots ?? []), { name: 'plant', label: '插金鱼藻', pos: [PLANT_SLOT_XZ[0], 0.1, PLANT_SLOT_XZ[1]], accepts: ['elodea'] }],
};

/* ------------------------------------------------------------------ 台灯 */

const LAMP_NAMES = ['弱', '中', '强'];
const SHADE_TILT = 0.5; // 灯罩朝斜下方（朝 +x 一侧）歪的角度
const AXIS_X = Math.sin(SHADE_TILT), AXIS_Y = -Math.cos(SHADE_TILT); // 灯罩口朝外的方向
const SHADE = [0.66, 1.86] as const; // 灯罩中心
const BULB = [SHADE[0] + AXIS_X * 0.17, SHADE[1] + AXIS_Y * 0.17] as const; // 灯泡：探出灯罩口一点
const BEAM_LEN = 1.5;

function LampView({ it }: { it: Item }) {
  const head = useRef<THREE.Group>(null); // 灯臂 + 灯罩 + 灯泡 + 光柱：绕立柱转
  const shade = useRef<THREE.Mesh>(null);
  const bulb = useRef<THREE.Mesh>(null);
  const beam = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    // 灯头自动转向照得到的范围内最近的一株金鱼藻（光照按距离算，不分方向；转过去只是好看）
    const hd = head.current;
    if (hd) {
      let aim: number | null = null, near = LAMP_REACH;
      for (const e of world.items) {
        if (e.type !== 'elodea') continue;
        const p = poseOf(e), d = Math.hypot(p.x - it.x, p.z - it.z);
        if (d < near) { near = d; aim = Math.atan2(-(p.z - it.z), p.x - it.x); }
      }
      if (aim !== null) {
        const diff = Math.atan2(Math.sin(aim - hd.rotation.y), Math.cos(aim - hd.rotation.y));
        hd.rotation.y += diff * Math.min(1, dt * 8);
      }
    }
    const on = !!it.state.on, p = clamp(num(it.state.power, 0.6), 0, 1);
    const sm = shade.current;
    if (sm) { tone(sm).emissive.set(YELLOW); tone(sm).emissiveIntensity = on ? 0.12 + 0.3 * p : 0; } // 开着时灯罩发亮
    const bm = bulb.current;
    if (bm) {
      tone(bm).color.set(on ? YELLOW : STEEL);
      tone(bm).emissive.set(on ? YELLOW : '#000000');
      tone(bm).emissiveIntensity = on ? 0.5 + 0.5 * p : 0;
    }
    const be = beam.current;
    if (be) { be.visible = on; (be.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.16 * p; }
  });
  return (
    <>
      <mesh position={[0, 0.05, 0]}>
        <cylinderGeometry args={[0.32, 0.38, 0.1, 24]} />
        <Toon color={DARK} />
        <Ink width={2} />
      </mesh>
      <Rod from={[0, 0.1, 0]} to={[0, 1.55, 0]} r={0.04} color={STEEL} />
      <group ref={head}>
        <Rod from={[0, 1.55, 0]} to={[SHADE[0] - AXIS_X * 0.19, SHADE[1] - AXIS_Y * 0.19, 0]} r={0.035} color={STEEL} />
        <mesh ref={shade} position={[SHADE[0], SHADE[1], 0]} rotation-z={SHADE_TILT}>
          <cylinderGeometry args={[0.13, 0.36, 0.38, 24, 1, true]} />
          <Toon color={BLUE} side={THREE.DoubleSide} />
          <Ink width={2} />
        </mesh>
        <mesh ref={bulb} position={[BULB[0], BULB[1], 0]}>
          <sphereGeometry args={[0.12, 14, 10]} />
          <Toon color={STEEL} />
          <Ink width={1.4} />
        </mesh>
        {/* 光柱：尖在灯泡上，朝灯罩口的方向张开 */}
        <mesh ref={beam} position={[BULB[0] + (AXIS_X * BEAM_LEN) / 2, BULB[1] + (AXIS_Y * BEAM_LEN) / 2, 0]} rotation-z={SHADE_TILT} visible={false}>
          <coneGeometry args={[0.7, BEAM_LEN, 24, 1, true]} />
          <meshBasicMaterial color={YELLOW} transparent opacity={0.14} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </group>
    </>
  );
}

const levelOf = (it: Item) => {
  const p = num(it.state.power, 0.6);
  return clamp(LAMP_POWER.reduce((best, v, i) => (Math.abs(v - p) < Math.abs(LAMP_POWER[best] - p) ? i : best), 1), 0, 2);
};

const lamp: ItemDef = {
  type: 'lamp',
  name: '台灯',
  cat: 'apparatus',
  hint: '放在金鱼藻 40 cm 以内提供光照，离得越近越亮，灯头会自动转过去；夜里也能让植物继续光合作用',
  size: [1.9, 2.3, 1.9],
  init: () => ({ on: false, power: LAMP_POWER[1] }),
  actions: (it) => [
    { label: it.state.on ? '关灯' : '开灯', tone: it.state.on ? '' : 'sun', run: (i) => mutate(() => { i.state.on = !i.state.on; }) },
    ...LAMP_NAMES.map((name, k): Action => ({
      label: `亮度 ${name}`,
      tone: levelOf(it) === k ? 'sun' : '',
      run: (i) => mutate(() => { i.state.power = LAMP_POWER[k]; }),
    })),
  ],
  read: (it) => [
    ['状态', it.state.on ? '开着' : '关着'],
    ['亮度', LAMP_NAMES[levelOf(it)]],
  ],
  tags: (it) => [{ at: [0.45, 2.3, 0], text: () => `台灯 · ${it.state.on ? LAMP_NAMES[levelOf(it)] : '关'}` }],
  View: LampView,
};

/** 生物实验室 · 种子萌发与光合作用这一组。烧杯登记在后面，覆盖通用的烧杯。 */
export const bioPlantItems: ItemDef[] = [petri, seed, elodea, bioBeaker, lamp];
