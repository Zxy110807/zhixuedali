/**
 * 化学反应与药品这一组的器材：固体药品（锌粒、铁钉、铜片、大理石、硝酸钾、氯化钠）、木条、导气管。
 * 仿真在 shared/studio/chem-metal.js；这里只画外观、列操作和读数。
 * 固体药品拖到容器的「加入固体」卡位上，仿真就把它们倒进容器；木条和导气管挂在容器口上。
 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { M, SOLID_COLOR } from '../../../shared/studio/chem';
import { DELIVERY_LEN, SOLID_DEFS } from '../../../shared/studio/chem-metal';
import { fin, itemById, type Item } from '../../../shared/studio/world';
import { clamp, fmt } from '../../lib/drag';
import { sfx } from '../../lib/sound';
import { Block, Glass, Ink, profiles, Toon } from '../kit';
import { world } from '../state';
import { drag, mutate, poseOf } from '../store';
import type { ItemDef, Vec3 } from '../types';
import { beaker, MOUTH_TYPES, SOLID_TYPES, tube } from './chem';

const INK = '#15141A', WOOD = '#8C6B4A', GLASS = '#DDEFFF', FLAME = '#FF5B24', YELLOW = '#FFD43B';
const STEEL = SOLID_COLOR.zn, IRON = SOLID_COLOR.fe, COPPER = SOLID_COLOR.cu, MARBLE = SOLID_COLOR.caco3, SALT = SOLID_COLOR.kno3;

const vesselName = (type: string) => (type === 'beaker' ? beaker.name : type === 'tube' ? tube.name : '容器');

/* ------------------------------------------------------------------ 固体药品 */

const DISH = profiles.dish(0.2, 0.05);

/** 一小堆药：局部坐标从 y = 0 开始，半径不超过 0.12（要能放进试管里）。 */
const ZINC: [number, number, number, number][] = [
  [0, 0.03, 0, 0.036], [0.065, 0.027, 0.02, 0.033], [-0.06, 0.028, 0.03, 0.034], [0.02, 0.027, -0.068, 0.032],
  [-0.035, 0.027, -0.055, 0.033], [0.058, 0.025, -0.04, 0.03], [-0.072, 0.025, -0.02, 0.03], [0.012, 0.072, 0.006, 0.031],
];
/** 锌粒：灰色小颗粒。 */
function ZincPile() {
  return (
    <>
      {ZINC.map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]} rotation={[i * 1.3, i * 2.1, 0]}>
          <dodecahedronGeometry args={[r, 0]} />
          <Toon color={i % 3 === 1 ? IRON : STEEL} />
          <Ink width={1.4} />
        </mesh>
      ))}
    </>
  );
}

/** 一根铁钉：尖头朝 +x，钉帽在 -x。 */
function Nail({ at, yaw }: { at: Vec3; yaw: number }) {
  return (
    <group position={at} rotation-y={yaw}>
      <mesh rotation-z={-Math.PI / 2}>
        <cylinderGeometry args={[0.005, 0.016, 0.18, 8]} />
        <Toon color={IRON} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[-0.09, 0, 0]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.032, 0.032, 0.012, 10]} />
        <Toon color={IRON} />
        <Ink width={1.4} />
      </mesh>
    </group>
  );
}
/** 铁钉：三根，叉开放着。 */
function IronPile() {
  return (
    <>
      <Nail at={[0, 0.03, -0.045]} yaw={0.35} />
      <Nail at={[0.005, 0.03, 0]} yaw={0} />
      <Nail at={[0, 0.03, 0.045]} yaw={-0.35} />
    </>
  );
}

/** 铜片：三片紫红色的薄片，叠在一起。 */
function CopperPile() {
  return (
    <>
      <mesh position={[0, 0.008, 0]} rotation-y={0.15}>
        <boxGeometry args={[0.19, 0.012, 0.12]} />
        <Toon color={COPPER} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[0.012, 0.024, -0.008]} rotation={[0, -0.3, 0.05]}>
        <boxGeometry args={[0.18, 0.012, 0.11]} />
        <Toon color={COPPER} />
        <Ink width={1.4} />
      </mesh>
      <mesh position={[-0.01, 0.04, 0.01]} rotation={[0.04, 0.55, -0.06]}>
        <boxGeometry args={[0.17, 0.012, 0.1]} />
        <Toon color={COPPER} />
        <Ink width={1.4} />
      </mesh>
    </>
  );
}

const MARBLE_CHUNKS: [number, number, number, number][] = [[0, 0.034, 0, 0.046], [0.07, 0.028, 0.024, 0.038], [-0.064, 0.03, 0.03, 0.04], [0.012, 0.028, -0.07, 0.036], [-0.03, 0.027, -0.052, 0.034]];
/** 大理石：白色碎块。 */
function MarblePile() {
  return (
    <>
      {MARBLE_CHUNKS.map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]} rotation={[i * 0.9, i * 1.7, i * 0.4]} scale={[1, 0.72, 0.88]}>
          <dodecahedronGeometry args={[r, 0]} />
          <Toon color={MARBLE} />
          <Ink width={1.4} />
        </mesh>
      ))}
    </>
  );
}

/** 白色粉末：硝酸钾堆得高一点（针状晶体），氯化钠摊得平一点。 */
function PowderPile({ tall }: { tall: boolean }) {
  const h = tall ? 0.085 : 0.065;
  return (
    <mesh position={[0, h / 2, 0]}>
      <cylinderGeometry args={[0.03, tall ? 0.1 : 0.112, h, 20]} />
      <Toon color={SALT} />
      <Ink width={1.4} />
    </mesh>
  );
}

/** 台面上放大一点，看得清；挂到容器上要放进试管里，不能大。 */
const BENCH_SCALE = 1.25;

/** 固体药品的外观：放在台面上用小表面皿托着；挂到容器上（已经倒进去）就只剩一小堆。堆的大小跟着剩下的量走。 */
function SolidView({ it, per, pile }: { it: Item; per: number; pile: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const k = clamp(fin(it.state.mol) / per, 0, 3);
    g.visible = k > 0.02;
    g.scale.setScalar((it.host ? 1 : BENCH_SCALE) * (0.7 + 0.1 * k));
  });
  return (
    <>
      <group ref={ref} position={it.host ? [0, 0, 0] : [0, 0.012, 0]}>{pile}</group>
      {!it.host && <group scale={BENCH_SCALE}><Glass profile={DISH} /></group>}
      {/* 倒进容器以后这一堆就看不见了：留一块看不见的拾取体，点容器底部还能选中它（「再取一份」） */}
      {it.host && (
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.2, 0.2, 0.24, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

type SolidSpec = { type: string; name: string; hint: string; pile: ReactNode };
const SOLIDS: SolidSpec[] = [
  { type: 'zinc', name: '锌粒', hint: '0.5 g 一份。拖到烧杯或试管的「加入固体」圆环上就倒进去；和稀盐酸反应放出氢气', pile: <ZincPile /> },
  { type: 'iron', name: '铁钉', hint: '0.5 g 一份。和稀盐酸反应比锌慢；能置换硫酸铜里的铜', pile: <IronPile /> },
  { type: 'copper', name: '铜片', hint: '0.5 g 一份。不和稀盐酸反应', pile: <CopperPile /> },
  { type: 'marble', name: '大理石', hint: '0.5 g 一份。和稀盐酸反应放出二氧化碳', pile: <MarblePile /> },
  { type: 'kno3', name: '硝酸钾', hint: '5 g 一份。溶在水里：温度越高溶得越多，冷却会析出结晶', pile: <PowderPile tall /> },
  { type: 'nacl', name: '氯化钠', hint: '5 g 一份。溶解度几乎不随温度变化', pile: <PowderPile tall={false} /> },
];

function solidItem({ type, name, hint, pile }: SolidSpec): ItemDef {
  const { id, per } = SOLID_DEFS[type]
  const howto = '倒完后点一下容器底部，还能再取';
  const grams = (n: number) => `${fmt(Math.max(0, n) * (M[id] ?? 0), 1)} g`;
  return {
    type,
    name,
    cat: 'reagent',
    hint: `${hint}；${howto}`,
    size: [0.52, 0.32, 0.52],
    init: () => ({ mol: per, used: 0 }),
    actions: () => [
      { label: '再取一份', tone: 'sun', run: (i) => mutate(() => { i.state.mol = per; }) },
      { label: '取三份', run: (i) => mutate(() => { i.state.mol = 3 * per; }) },
    ],
    read: (it) => [['这一份', grams(fin(it.state.mol))], ['已加入', grams(fin(it.state.used))]],
    tags: (it) => [{ at: [0, 0.4, 0], text: () => `${name} ${grams(fin(it.state.mol))} · 已加入 ${grams(fin(it.state.used))}` }],
    View: ({ it }) => <SolidView it={it} per={per} pile={pile} />,
  };
}

/* ------------------------------------------------------------------ 木条 */

const SPLINT_LEN = 1.5, TIP = -0.35; // 木条从 TIP（烧着的一头）到 TIP + SPLINT_LEN
const BENCH = Math.PI, HOSTED = -0.3, BENCH_LIFT = 1.27; // 台面上：倒过来竖在软木塞里，烧着的一头朝上；挂在容器口：斜着插进去，烧着的一头在下面

function SplintView({ it }: { it: Item }) {
  const stick = useRef<THREE.Group>(null);
  const flame = useRef<THREE.Group>(null);
  const flash = useRef<THREE.Mesh>(null);
  const t = useRef(0);
  const pose = useRef(it.host ? HOSTED : BENCH);
  const heard = useRef(fin(it.state.pop));
  const burst = useRef(0);
  useFrame((_, dt) => {
    const st = it.state;
    const pop = fin(st.pop);
    if (pop !== heard.current) { heard.current = pop; burst.current = 0.45; sfx.boom(); } // 仿真里爆鸣了一次
    const a = (pose.current += ((it.host ? HOSTED : BENCH) - pose.current) * Math.min(1, dt * 12));
    const lift = (BENCH_LIFT * (a - HOSTED)) / (BENCH - HOSTED);
    if (stick.current) {
      stick.current.position.y = lift;
      stick.current.rotation.z = a;
    }
    t.current += dt;
    const f = flame.current;
    if (f) {
      f.visible = !!st.lit;
      f.position.set(-TIP * Math.sin(a), lift + TIP * Math.cos(a), 0);
      f.scale.setScalar((st.rich ? 1.5 : 1) * (1 + 0.1 * Math.sin(t.current * 17) + 0.06 * Math.sin(t.current * 29))); // 氧气多的时候烧得更旺
    }
    const b = flash.current;
    burst.current = Math.max(0, burst.current - dt);
    if (b) {
      b.visible = burst.current > 0;
      if (b.visible) {
        const k = burst.current / 0.45;
        b.scale.setScalar(1 + (1 - k) * 2.2);
        (b.material as THREE.MeshBasicMaterial).opacity = 0.9 * k;
      }
    }
  });
  return (
    <>
      {!it.host && <Block size={[0.26, 0.16, 0.26]} position={[0, 0.08, 0]} color={WOOD} />}
      <group ref={stick}>
        <Block size={[0.06, SPLINT_LEN, 0.03]} position={[0, TIP + SPLINT_LEN / 2, 0]} color={WOOD} ink={1.6} />
        <mesh position={[0, TIP + 0.05, 0]}>
          <boxGeometry args={[0.068, 0.12, 0.038]} />
          <Toon color={INK} />
        </mesh>
      </group>
      <group ref={flame} visible={false}>
        <mesh position={[0, 0.15, 0]}>
          <coneGeometry args={[0.1, 0.32, 12]} />
          <Toon color={FLAME} emissive={FLAME} />
          <Ink width={1.4} />
        </mesh>
        <mesh position={[0, 0.09, 0]}>
          <coneGeometry args={[0.055, 0.18, 10]} />
          <Toon color={YELLOW} emissive={YELLOW} />
        </mesh>
      </group>
      <mesh ref={flash} visible={false}>
        <sphereGeometry args={[0.2, 14, 10]} />
        <meshBasicMaterial color={YELLOW} transparent opacity={0} depthWrite={false} />
      </mesh>
    </>
  );
}

export const splint: ItemDef = {
  type: 'splint',
  name: '木条',
  cat: 'apparatus',
  hint: '先点燃，再挂到容器口：检验氢气（爆鸣）、二氧化碳（熄灭）',
  size: [0.3, 1.75, 0.3],
  init: () => ({ lit: false, pop: 0, popT: 0, outT: 0, rich: false }),
  actions: (it) => [{ label: it.state.lit ? '熄灭' : '点燃', tone: it.state.lit ? '' : 'sun', run: (i) => mutate(() => { i.state.lit = !i.state.lit; }) }],
  read: (it) => {
    const host = it.host ? itemById(world, it.host.id) : null;
    return [['状态', it.state.lit ? '燃着' : '已熄灭'], ['位置', host ? `在${vesselName(host.type)}口` : '放在台面上']];
  },
  tags: (it) => [{
    at: [0.5, 0.15, 0],
    text: () => (fin(it.state.popT) > 0 ? '爆鸣！' : '熄灭了'),
    tone: () => (fin(it.state.popT) > 0 ? 'warn' : 'plain'),
    show: () => fin(it.state.popT) > 0 || fin(it.state.outT) > 0,
  }],
  View: SplintView,
};

/* ------------------------------------------------------------------ 导气管 */

const TUBE_R = 0.05, RISER_BOTTOM = -0.3, RISER_TOP = 0.45, OUTLET_BOTTOM = -0.9;
/** 三段玻璃管：从管口向上、水平、再向下。原点在插进容器口的那一头，另一头在 x = DELIVERY_LEN。 */
const TUBE_SEGMENTS: [Vec3, Vec3][] = [
  [[0, RISER_BOTTOM, 0], [0, RISER_TOP, 0]],
  [[0, RISER_TOP, 0], [DELIVERY_LEN, RISER_TOP, 0]],
  [[DELIVERY_LEN, RISER_TOP, 0], [DELIVERY_LEN, OUTLET_BOTTOM, 0]],
];
const ELBOWS: Vec3[] = [[0, RISER_TOP, 0], [DELIVERY_LEN, RISER_TOP, 0]];

function GlassTube({ from, to }: { from: Vec3; to: Vec3 }) {
  const { pos, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    return { pos: a.clone().add(b).multiplyScalar(0.5), quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), len: d.length() };
  }, [from, to]);
  return (
    <mesh position={pos} quaternion={quat}>
      <cylinderGeometry args={[TUBE_R, TUBE_R, len, 10]} />
      <Toon color={GLASS} opacity={0.7} />
      <Ink width={1.4} />
    </mesh>
  );
}

/**
 * 导气管：放在台面上是平躺的；靠近容器口、挂上去之后竖起来。
 * 另一头伸向哪个方向由器材自己的朝向（it.rot）决定——挂在卡位上时引擎按宿主的朝向摆放，
 * 这里把差值补上，仿真里也按 it.rot 找另一头的容器。
 */
function DeliveryView({ it }: { it: Item }) {
  const yaw = useRef<THREE.Group>(null);
  const tilt = useRef<THREE.Group>(null);
  const up = useRef(it.host ? 1 : 0);
  useFrame((_, dt) => {
    const k = (up.current += ((it.host || drag.slot ? 1 : 0) - up.current) * Math.min(1, dt * 12));
    const flat = 1 - k;
    if (yaw.current) yaw.current.rotation.y = it.rot - (drag.id === it.id ? it.rot : poseOf(it).rot);
    if (tilt.current) {
      tilt.current.rotation.x = (-flat * Math.PI) / 2;
      tilt.current.position.set((-flat * DELIVERY_LEN) / 2, flat * 0.05, -flat * 0.225);
    }
  });
  return (
    <group ref={yaw}>
      <group ref={tilt}>
        {TUBE_SEGMENTS.map(([from, to], i) => <GlassTube key={i} from={from} to={to} />)}
        {ELBOWS.map((p, i) => (
          <mesh key={i} position={p}>
            <sphereGeometry args={[TUBE_R * 1.15, 10, 8]} />
            <Toon color={GLASS} opacity={0.7} />
            <Ink width={1.4} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** 气体流量大于这个值（mol/s，约每分钟 0.15 mL）才算「通气中」，反应快结束时不算。 */
const FLOW_MIN = 1e-8;
const flowing = (it: Item) => fin(it.state.flow) > FLOW_MIN;

export const delivery: ItemDef = {
  type: 'delivery',
  name: '导气管',
  cat: 'apparatus',
  hint: '一头插在产气容器的口上，另一头对着约 20 cm 外装了水的容器，把气体引过去；挂上后点「转向 90°」换方向',
  size: [2.3, 0.3, 1.5],
  init: () => ({ to: 0, flow: 0 }),
  actions: () => [{ label: '转向 90°', run: (i) => mutate(() => { i.rot = (i.rot + Math.PI / 2) % (Math.PI * 2); }) }],
  read: (it) => {
    const to = fin(it.state.to) ? itemById(world, fin(it.state.to)) : null;
    if (!it.host) return [['状态', '放在台面上'], ['另一头', '还没插在容器口上']];
    return [['状态', flowing(it) ? '通气中' : '已接通'], ['另一头', to ? `对着${vesselName(to.type)}` : '没对着容器']];
  },
  tags: (it) => [{
    at: [0, 0.75, 0],
    text: () => (flowing(it) ? '通气中' : fin(it.state.to) ? '已接上' : '没接上'),
    tone: () => (flowing(it) ? 'ok' : fin(it.state.to) ? 'plain' : 'warn'),
    show: () => !!it.host,
  }],
  View: DeliveryView,
};

// 这一组的器材能挂到哪些卡位上（chem.tsx 的容器按这两个名单判断）
SOLID_TYPES.push('zinc', 'iron', 'copper', 'marble', 'kno3', 'nacl');
MOUTH_TYPES.push('splint', 'delivery');

/** 化学反应与药品：固体药品、木条、导气管。 */
export const chemMetalItems: ItemDef[] = [...SOLIDS.map(solidItem), splint, delivery];
