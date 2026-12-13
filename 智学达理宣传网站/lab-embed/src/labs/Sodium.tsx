import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { Block, Glass, GrabHint, Grabbable, Ink, Liquid, PLANES, profiles, Stage3D, Toon, toonGradient, useStage , Label } from '../three/kit';
import './Sodium.css';

type Metal = 'Li' | 'Na' | 'K';
type Size = 'small' | 'big';
type Body = 'lump' | Size;
type Hand = 'none' | Body;
type Key = 'float' | 'melt' | 'swim' | 'hiss' | 'red';
type EventKey = Key | 'flame' | 'pop';
type Zone = 'bottle' | 'paper' | 'tile' | 'water' | null;
type LumpAt = 'bottle' | 'hand' | 'tile';
type Phase = 'idle' | 'fall' | 'react' | 'done';
type Step = 'take' | 'dry' | 'tile' | 'cut' | 'pick' | 'drop' | 'react' | 'done';

type Info = {
  name: string; base: string; store: string; storeColor: string; fresh: string; dull: string; skin: string; rho: string; mp: string; oxide: string;
  life: number; speed: number; bub: number; dark: number; rs: number; re: number; flame?: string;
  t: Record<'float' | 'melt' | 'swim' | 'hiss', number>;
};
// life 是动画里反应持续的秒数（比真实快）；t 是各现象出现的时间（秒），-1 表示没有这个现象；
// dark 是新切面变暗用的秒数；rs、re 是溶液开始变红和变到最红的时间。
const METALS: Record<Metal, Info> = {
  Li: { name: '锂', base: 'LiOH', store: '石蜡', storeColor: '#F4EFE0', fresh: '#F2F3F8', dull: '#A3A3B0', skin: '#8F8F9B', rho: '0.53', mp: '180.5', oxide: 'Li₂O',
    life: 13, speed: 0.3, bub: 0.25, dark: 14, rs: 1.5, re: 11, t: { float: 0.4, melt: -1, swim: -1, hiss: -1 } },
  Na: { name: '钠', base: 'NaOH', store: '煤油', storeColor: '#F3D98A', fresh: '#F2F3F8', dull: '#9A97A6', skin: '#B4B1BE', rho: '0.97', mp: '97.8', oxide: 'Na₂O',
    life: 10, speed: 1, bub: 1, dark: 6, rs: 1.8, re: 6.5, t: { float: 0.3, melt: 1.5, swim: 2.7, hiss: 3.9 } },
  K: { name: '钾', base: 'KOH', store: '煤油', storeColor: '#F3D98A', fresh: '#EFEBF8', dull: '#8E8AA2', skin: '#A9A5BC', rho: '0.86', mp: '63.4', oxide: 'K₂O',
    life: 6.5, speed: 1.9, bub: 2, dark: 2.5, rs: 0.9, re: 4, flame: '#B58CFF', t: { float: 0.3, melt: 0.8, swim: 1.6, hiss: 2.3 } },
};
const OBS: { k: Key; name: string }[] = [{ k: 'float', name: '浮' }, { k: 'melt', name: '熔' }, { k: 'swim', name: '游' }, { k: 'hiss', name: '响' }, { k: 'red', name: '红' }];
const whyOf = (k: Key, m: Metal) => {
  const I = METALS[m];
  return {
    float: `${I.name}的密度 ${I.rho} g/cm³ 比水（1.00）小，浮在水面`,
    melt: `反应放热，${I.name}的熔点只有 ${I.mp} ℃，熔成闪亮的小球`,
    swim: '生成的 H₂ 向各方向喷出，推着它四处游动',
    hiss: '反应剧烈，放出 H₂，发出嘶嘶声',
    red: `生成碱 ${I.base}，使酚酞变红`,
  }[k];
};
const ABSENT: Record<Metal, Partial<Record<Key, string>>> = {
  Li: { melt: '锂的熔点 180.5 ℃ 较高，反应又慢、放热少，没有熔成小球', swim: '反应缓慢，气泡很少，推不动锂，它基本停在原处', hiss: '反应缓慢，几乎听不到响声' },
  Na: {}, K: {},
};
const GUIDE = ['夹出', '吸干', '切块', '入水', '观察'];
const GUIDE_AT: Record<Step, number> = { take: 0, dry: 1, tile: 2, cut: 2, pick: 3, drop: 3, react: 4, done: 5 };
const STEP_NAME: Record<Step, string> = { take: '夹出金属', dry: '吸干保存液', tile: '放到玻璃片', cut: '切下小块', pick: '夹起小块', drop: '放入水中', react: '观察现象', done: '反应结束' };

// 工作台从左到右：试剂瓶、滤纸、玻璃片、水槽。镊子只在 z = TZ 的平面里拖动，松手时按横坐标判断落在哪个区域。
const TZ = 0.3;
const BOTTLE_X = -3.05, PAPER_X = -1.95, TILE_X = -0.8, TILE_TOP = 0.055;
const DISH_POS = new THREE.Vector3(2.3, 0, 0.1);
const DISH_R = 1.55, WATER = 0.7;
const DISH = profiles.dish(DISH_R, 1.0);
const BOTTLE = profiles.cylinder(0.66, 1.5);
const HOME = new THREE.Vector3(0.3, 2.3, TZ);
// 钠条躺在玻璃片上，长边沿 z（朝向观众），从前端切，这样新切面正对镜头
const LUMP_LEN = 1.3, LUMP_ZB = -0.75, MIN_LEFT = 0.12, HALF = 0.17;
const DIMS: Record<Body, [number, number, number]> = { small: [0.34, 0.34, 0.22], big: [0.34, 0.34, 0.5], lump: [0.34, 0.34, LUMP_LEN] };
const BALL: Record<Body, number> = { small: 0.21, big: 0.28, lump: 0.34 };
const WDIMS: Record<Body, [number, number, number]> = { small: [0.34, 0.3, 0.34], big: [0.5, 0.36, 0.44], lump: [0.6, 0.38, 0.62] };
const VIO: Record<Body, number> = { small: 1, big: 1.6, lump: 2.4 };
const LIFE_K: Record<Body, number> = { small: 1, big: 1.35, lump: 1.7 };
const PIECE_REST = new THREE.Vector3(TILE_X + 0.45, TILE_TOP + HALF, 0.15);
const LUMP_X = TILE_X - 0.18;
const KNIFE_REST = new THREE.Vector3(0.05, 0.03, 1.0);
const KNIFE_T = 1.1;

const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const C_WATER = new THREE.Color('#9FD3F5'), C_PINK = new THREE.Color('#F04C8C');

function zoneOf(x: number): Zone {
  if (x > DISH_POS.x - DISH_R * 0.95) return 'water';
  if (x < BOTTLE_X + 0.7) return 'bottle';
  if (x < PAPER_X + 0.5) return 'paper';
  if (x < TILE_X + 0.85) return 'tile';
  return null;
}

// 一次反应、一次切割的逐帧状态，放在 ref 里由 useFrame 推进，避免每帧重渲染整个页面
type Sim = {
  phase: Phase; size: Body; metal: Metal; phenol: boolean;
  t: number; life: number; vio: number; red: number; molten: number;
  pos: THREE.Vector3; ang: number; vy: number; bubAcc: number; ringAcc: number; snd: number; tickAcc: number; popT: number;
  fired: Partial<Record<EventKey, boolean>>;
  knife: number; cutZ: number; hit: boolean; cutAge: number; dark: boolean; slide: number;
  bubbles: { p: THREE.Vector3; life: number }[]; rings: { x: number; z: number; age: number }[];
};
const newSim = (): Sim => ({
  phase: 'idle', size: 'small', metal: 'Na', phenol: true,
  t: 0, life: 10, vio: 1, red: 0, molten: 0,
  pos: new THREE.Vector3(), ang: 0, vy: 0, bubAcc: 0, ringAcc: 0, snd: 0, tickAcc: 0, popT: -1,
  fired: {},
  knife: -1, cutZ: 0, hit: false, cutAge: -1, dark: false, slide: 1,
  bubbles: Array.from({ length: 28 }, () => ({ p: new THREE.Vector3(), life: 0 })),
  rings: Array.from({ length: 12 }, () => ({ x: 0, z: 0, age: -1 })),
});
type Cb = {
  release: (zone: Zone, x: number, y: number) => void;
  cut: () => void; cutHit: () => void; dark: () => void; splash: () => void; event: (k: EventKey) => void; tick: (t: number, red: number) => void; end: () => void;
};
const C_FLAME_K = new THREE.Color('#B58CFF'), C_FLAME_NA = new THREE.Color('#FFC83D');
const C_RING = new THREE.Color('#FFFFFF'), C_RING_PINK = new THREE.Color('#FF7FB0');
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const _dull = new THREE.Color();
const BLADE_LOW = TILE_TOP + 0.12, KNIFE_X = LUMP_X + 0.12;
const RED_CAP: Record<Body, number> = { small: 0.8, big: 0.95, lump: 1 };
// 浮在水面时露出水面的部分 ≈ (1 − ρ金属/ρ水)，再加一点气体托起的高度
const rideY = (m: Metal, h: number) => WATER + h * (0.5 - Number(METALS[m].rho)) + 0.06;
type SceneProps = {
  metal: Metal; lumpAt: LumpAt; lumpLen: number; wet: boolean; stain: boolean; faceCut: boolean;
  hand: Hand; piece: Size | null; cutSize: Size; step: Step; knifeGo: number; red: number; phenol: boolean; tag: string; dropped: Body;
  sim: React.MutableRefObject<Sim>; cb: React.MutableRefObject<Cb>;
};

const TARGETS: Partial<Record<Step, [number, number, number, number]>> = {
  take: [BOTTLE_X, 1.62, 0, 0.5], dry: [PAPER_X, 0.06, 0.2, 0.36], tile: [TILE_X, 0.08, -0.1, 0.5], pick: [TILE_X, 0.08, 0.5, 0.36], drop: [DISH_POS.x, WATER + 0.02, DISH_POS.z, 0.6],
};

function Scene(p: SceneProps) {
  const { metal, lumpAt, lumpLen, wet, stain, faceCut, hand, piece, cutSize, step, knifeGo, red, phenol, tag, dropped, sim, cb } = p;
  const M = METALS[metal];
  const stage = useStage();
  const tw = useRef<THREE.Group>(null);
  const tip = useRef(HOME.clone());
  const dragging = useRef(false);
  const [holding, setHolding] = useState(false);
  const knife = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const cube = useRef<THREE.Group>(null);
  const sphere = useRef<THREE.Mesh>(null);
  const flame = useRef<THREE.Mesh>(null);
  const bubbleRefs = useRef<(THREE.Mesh | null)[]>([]);
  const ringRefs = useRef<(THREE.Mesh | null)[]>([]);
  const pieceRef = useRef<THREE.Group>(null);
  // 新切面共用一个材质，颜色由 useFrame 从银白渐变到暗灰
  const faceMat = useMemo(() => new THREE.MeshToonMaterial({ color: M.fresh, gradientMap: toonGradient() }), [M.fresh]);
  useEffect(() => () => faceMat.dispose(), [faceMat]);
  const reacting = sim.current.phase === 'fall' || sim.current.phase === 'react';

  useEffect(() => {
    if (!knifeGo) return;
    const s = sim.current;
    s.knife = 0;
    s.hit = false;
    s.cutZ = LUMP_ZB + lumpLen - DIMS[cutSize][2];
  }, [knifeGo]); // eslint-disable-line react-hooks/exhaustive-deps

  const grab = (e: Parameters<typeof stage.grab>[0]) => {
    if (reacting) return;
    sfx.tap();
    dragging.current = true;
    setHolding(true);
    const origin = new THREE.Vector3(0, 1, TZ);
    stage.grab(e, (ev) => {
      const q = stage.project(ev.clientX, ev.clientY, origin, PLANES.front);
      if (q) tip.current.set(clamp(q.x, -3.7, 3.8), clamp(q.y, 0.45, 3.2), TZ);
    }, () => {
      dragging.current = false;
      setHolding(false);
      const t = tip.current;
      cb.current.release(zoneOf(t.x), t.x, t.y);
      tip.current.copy(HOME);
    });
  };

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const s = sim.current;
    const g = tw.current;
    if (g) {
      g.position.lerp(tip.current, dragging.current ? 0.45 : 0.12);
      g.rotation.z = dragging.current ? -0.12 : 0;
    }
    // 小刀：从旁边移到钠条上方 → 下压切开 → 抬起 → 回到原位
    const k = knife.current;
    if (k) {
      if (s.knife >= 0) {
        s.knife += dt / KNIFE_T;
        const u = s.knife;
        const z = s.cutZ;
        let x = KNIFE_X, y = 0.75, zz = z;
        if (u < 0.3) { const a = smooth(u / 0.3); x = lerp(KNIFE_REST.x, KNIFE_X, a); y = lerp(KNIFE_REST.y, 0.75, a); zz = lerp(KNIFE_REST.z, z, a); }
        else if (u < 0.6) y = lerp(0.75, BLADE_LOW, smooth((u - 0.3) / 0.3));
        else if (u < 0.75) y = lerp(BLADE_LOW, 0.75, smooth((u - 0.6) / 0.15));
        else { const a = smooth((u - 0.75) / 0.25); x = lerp(KNIFE_X, KNIFE_REST.x, a); y = lerp(0.75, KNIFE_REST.y, a); zz = lerp(z, KNIFE_REST.z, a); }
        k.position.set(x, y, zz);
        if (!s.hit && u >= 0.6) { s.hit = true; s.cutAge = 0; s.dark = false; s.slide = 0; faceMat.color.set(METALS[s.metal].fresh); cb.current.cutHit(); }
        if (u >= 1 && s.knife >= 1) cb.current.cut();
        if (u >= 1) { s.knife = -1; k.position.copy(KNIFE_REST); }
      } else k.position.copy(KNIFE_REST);
    }
    // 新切面：先银白，几秒内被氧气氧化变暗
    if (s.cutAge >= 0) {
      s.cutAge += dt;
      const a = smooth(s.cutAge / METALS[s.metal].dark);
      faceMat.color.set(METALS[s.metal].fresh).lerp(_dull.set(METALS[s.metal].dull), a);
      if (a >= 1 && !s.dark) { s.dark = true; cb.current.dark(); }
    }
    // 切下的小块用刀推到右边，并转过来让切面朝向观众
    const pg = pieceRef.current;
    if (pg && s.slide < 1) {
      s.slide = Math.min(1, s.slide + dt * 1.6);
      const a = smooth(s.slide);
      pg.position.set(lerp(LUMP_X, PIECE_REST.x, a), PIECE_REST.y, lerp(s.cutZ + DIMS[cutSize][2] / 2 + 0.02, PIECE_REST.z, a));
      pg.rotation.y = Math.PI * a;
    }
    const b = body.current;
    if (!b) return;
    const I = METALS[s.metal];
    const h = WDIMS[s.size][1];
    if (s.phase === 'idle') { b.visible = false; return; }
    b.visible = s.phase !== 'done';
    if (s.phase === 'fall') {
      // 从镊子尖自由落下，碰到水面溅起水花
      s.vy -= 9.8 * dt;
      s.pos.y += s.vy * dt;
      const floor = rideY(s.metal, h);
      if (s.pos.y <= floor) { s.pos.y = floor; s.phase = 'react'; s.t = 0; cb.current.splash(); }
      b.position.copy(s.pos);
      return;
    }
    if (s.phase !== 'react') return;
    s.t += dt;
    const t = s.t;
    const ev = (key: EventKey, at: number) => { if (at >= 0 && t >= at && !s.fired[key]) { s.fired[key] = true; cb.current.event(key); } };
    ev('float', I.t.float);
    ev('melt', I.t.melt);
    ev('swim', I.t.swim);
    ev('hiss', I.t.hiss);
    // 大块的钠、或者钾，放热来不及散失，会燃烧；钾的火焰是紫色，钠是黄色
    const flameAt = s.metal === 'K' ? 1.2 : s.metal === 'Na' && s.size !== 'small' ? 2.6 / s.vio : -1;
    ev('flame', flameAt);
    // 熔化：方块在 0.5 s 内变成球
    if (I.t.melt >= 0 && t > I.t.melt) s.molten = Math.min(1, s.molten + dt * 2);
    // 越来越小（被消耗），体积按 1 − t/life 减小，半径按立方根
    const left = clamp(1 - t / s.life, 0, 1);
    const sc = Math.max(0.18, Math.cbrt(left));
    // 游动：方向随机缓慢改变，碰到槽壁反弹
    const swimOn = I.t.swim >= 0 && t > I.t.swim;
    const v = swimOn ? I.speed * 1.1 * Math.min(1, (t - I.t.swim) * 1.5) * (0.6 + 0.4 * left) : I.speed * 0.06;
    s.ang += (Math.random() - 0.5) * dt * 6 * I.speed;
    s.pos.x += Math.cos(s.ang) * v * dt;
    s.pos.z += Math.sin(s.ang) * v * dt;
    const dx = s.pos.x - DISH_POS.x, dz = s.pos.z - DISH_POS.z, R = DISH_R - 0.32;
    const d = Math.hypot(dx, dz);
    if (d > R) { s.pos.x = DISH_POS.x + (dx / d) * R; s.pos.z = DISH_POS.z + (dz / d) * R; s.ang = Math.atan2(-dz, -dx) + (Math.random() - 0.5) * 1.4; }
    s.pos.y = rideY(s.metal, h * sc) + (swimOn ? Math.sin(clock.elapsedTime * 25) * 0.008 : 0);
    b.position.copy(s.pos);
    if (cube.current) { cube.current.visible = s.molten < 0.5; cube.current.scale.setScalar(sc * (1 - s.molten * 0.4)); }
    if (sphere.current) {
      sphere.current.visible = s.molten >= 0.5;
      const wob = swimOn ? 1 + Math.sin(clock.elapsedTime * 38) * 0.05 : 1;
      sphere.current.scale.set(sc * wob, sc / wob, sc * wob);
    }
    if (flame.current) {
      const on = flameAt >= 0 && t > flameAt && left > 0.05;
      flame.current.visible = on;
      if (on) {
        flame.current.scale.set(sc * (0.9 + Math.random() * 0.2), sc * (0.8 + Math.random() * 0.6), sc);
        (flame.current.material as THREE.MeshBasicMaterial).color.copy(s.metal === 'K' ? C_FLAME_K : C_FLAME_NA);
      }
    }
    // 气泡：数量和反应剧烈程度成正比
    s.bubAcc += dt * 14 * I.bub * s.vio * (0.3 + 0.7 * left);
    while (s.bubAcc >= 1) {
      s.bubAcc -= 1;
      const free = s.bubbles.find((q) => q.life <= 0);
      if (free) { free.p.set(s.pos.x + (Math.random() - 0.5) * 0.3, WATER + 0.02, s.pos.z + (Math.random() - 0.5) * 0.3); free.life = 1; }
    }
    // 游过的地方留下一圈圈波纹；滴了酚酞时波纹是粉红的（生成的碱从那里开始扩散）
    if (swimOn || s.metal === 'Li') {
      s.ringAcc += dt * (s.metal === 'Li' ? 1.2 : 5);
      if (s.ringAcc >= 1) {
        s.ringAcc = 0;
        const r = s.rings.find((q) => q.age < 0) ?? s.rings[0];
        r.x = s.pos.x; r.z = s.pos.z; r.age = 0;
      }
    }
    // 声音：嘶嘶声从「响」开始，钾偶尔噼啪
    s.snd -= dt;
    if (I.t.hiss >= 0 && t > I.t.hiss && s.snd <= 0 && left > 0.05) { sfx.sizzle(0.25 + Math.random() * 0.25 * s.vio); s.snd = 0.35 / I.speed; }
    if (Math.random() < dt * 6 * I.bub) sfx.bubble();
    if (s.metal === 'K' && Math.random() < dt * 1.5) sfx.zap();
    // 钾快反应完时常发生轻微爆炸
    if ((s.metal === 'K' || (s.metal === 'Na' && s.size === 'lump')) && t > s.life * 0.88 && !s.fired.pop) { s.fired.pop = true; s.popT = 0; cb.current.event('pop'); }
    // 酚酞变红：溶液里的 OH⁻ 越来越多，颜色逐渐加深；红到一定程度才算「看得出变红」
    const rr = s.phenol ? smooth((t - I.rs) / (I.re - I.rs)) * RED_CAP[s.size] : 0;
    if (rr >= 0.3) ev('red', 0);
    s.tickAcc += dt;
    if (s.tickAcc > 0.1) { s.tickAcc = 0; cb.current.tick(t, rr); }
    if (t >= s.life) { s.phase = 'done'; b.visible = false; if (flame.current) flame.current.visible = false; cb.current.end(); }
  });

  // 气泡和波纹每帧更新
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const s = sim.current;
    s.bubbles.forEach((q, i) => {
      const m = bubbleRefs.current[i];
      if (!m) return;
      if (q.life > 0) {
        q.life -= dt * 2.2;
        q.p.y += dt * 0.5;
        m.visible = true;
        m.position.copy(q.p);
        m.scale.setScalar(0.4 + (1 - q.life) * 0.9);
      } else m.visible = false;
    });
    s.rings.forEach((r, i) => {
      const m = ringRefs.current[i];
      if (!m) return;
      if (r.age >= 0 && r.age < 1.6) {
        r.age += dt;
        m.visible = true;
        m.position.set(r.x, WATER + 0.012, r.z);
        m.scale.setScalar(0.15 + r.age * 0.45);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.75 * (1 - r.age / 1.6);
        mat.color.copy(s.phenol ? C_RING_PINK : C_RING);
      } else { m.visible = false; if (r.age >= 1.6) r.age = -1; }
    });
  });

  const waterColor = C_WATER.clone().lerp(C_PINK, phenol ? red : 0);
  const lumpZ = LUMP_ZB + lumpLen / 2;
  const target = TARGETS[step];
  const skin = wet ? M.storeColor : M.skin;
  const inHand = hand !== 'none';
  const handDims = hand === 'none' ? DIMS.small : DIMS[hand];
  const lumpOnTile = lumpAt === 'tile' && lumpLen > 0.02;
  return (
    <>
      {/* StrictMode 下场景里第一个 <Label> 的内容会被清空（drei 的 createRoot 被重复卸载），先放一个空的占位 */}      {/* bench */}
      <Block size={[9.6, 0.3, 4.4]} position={[0, -0.15, 0]} color="#E9DCC4" />
      {/* reagent bottle: metal stored under kerosene (Li under paraffin) */}
      <group position={[BOTTLE_X, 0, -0.35]}>
        <Liquid profile={BOTTLE} level={1.05} color={M.storeColor} opacity={0.7} />
        <Glass profile={BOTTLE} />
        {lumpAt === 'bottle' && <Block size={[0.5, 0.34, 0.6]} position={[0, 0.2, 0]} rotation={[0, 0.5, 0]} color={M.skin} ink={1.8} />}
        <Block size={[0.32, 0.22, 0.32]} position={[0.28, 0.13, 0.22]} rotation={[0, -0.3, 0]} color={M.skin} ink={1.6} />
        <Label zIndexRange={[20, 0]} position={[0, -0.32, 0.9]} center style={{ pointerEvents: 'none' }}><span className="hud-label">{M.name}（{M.store}中）</span></Label>
      </group>
      {/* filter paper */}
      <group position={[PAPER_X, 0, 0.2]}>
        <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.5, 32]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        {stain && (
          <mesh position={[0.03, 0.02, -0.02]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.26, 24]} />
            <meshBasicMaterial color={M.storeColor} transparent opacity={0.75} />
          </mesh>
        )}
        <Label zIndexRange={[20, 0]} position={[0, -0.32, 0.75]} center style={{ pointerEvents: 'none' }}><span className="hud-label">滤纸</span></Label>
      </group>
      {/* glass plate */}
      <group>
        <Block size={[1.45, 0.05, 2.3]} position={[TILE_X, 0.025, -0.05]} color="#E4F2FA" ink={1.4} />
        <Label zIndexRange={[20, 0]} position={[TILE_X, -0.32, 1.35]} center style={{ pointerEvents: 'none' }}><span className="hud-label">玻璃片</span></Label>
        {lumpOnTile && (
          <group position={[LUMP_X, TILE_TOP + HALF, lumpZ]}>
            <Block size={[0.34, 0.34, lumpLen]} color={skin} ink={2} />
            {faceCut && <mesh position={[0, 0, lumpLen / 2 + 0.003]} material={faceMat}><planeGeometry args={[0.31, 0.31]} /></mesh>}
          </group>
        )}
        {piece && (
          <group ref={pieceRef} position={PIECE_REST} rotation={[0, Math.PI, 0]}>
            <Block size={DIMS[piece]} color={skin} ink={2} />
            <mesh position={[0, 0, -DIMS[piece][2] / 2 - 0.003]} rotation={[0, Math.PI, 0]} material={faceMat}><planeGeometry args={[0.31, 0.31]} /></mesh>
          </group>
        )}
      </group>
      {/* knife (blade faces down, cuts across the bar) */}
      <group ref={knife} position={KNIFE_REST}>
        <Block size={[0.62, 0.22, 0.03]} position={[0.05, 0.11, 0]} color="#D7DDE6" ink={1.6} />
        <Block size={[0.6, 0.12, 0.09]} position={[0.65, 0.18, 0]} color="#5A3E2B" ink={1.6} />
      </group>
      {/* trough */}
      <group position={DISH_POS}>
        <Liquid profile={DISH} level={WATER} color={waterColor} opacity={0.8} />
        <Glass profile={DISH} />
        <Label zIndexRange={[20, 0]} position={[0, -0.32, DISH_R + 0.25]} center style={{ pointerEvents: 'none' }}><span className="hud-label">{phenol ? '水 + 酚酞' : '水'}</span></Label>
      </group>
      {/* the piece in the water */}
      <group ref={body} visible={false}>
        <group ref={cube}><Block size={WDIMS[dropped]} color={dropped === 'lump' ? M.skin : M.fresh} ink={2} /></group>
        <mesh ref={sphere} visible={false}>
          <sphereGeometry args={[BALL[dropped], 20, 14]} />
          <Toon color="#FBFBFF" emissive="#FFFFFF" emissiveIntensity={0.25} />
          <Ink width={2} />
        </mesh>
        <mesh ref={flame} position={[0, 0.38, 0]} visible={false}>
          <coneGeometry args={[0.15, 0.6, 12]} />
          <meshBasicMaterial color="#FFC83D" transparent opacity={0.85} depthWrite={false} />
        </mesh>
      </group>
      {Array.from({ length: 28 }, (_, i) => (
        <mesh key={i} ref={(m) => { bubbleRefs.current[i] = m; }} visible={false}>
          <sphereGeometry args={[0.04, 8, 6]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
      ))}
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} ref={(m) => { ringRefs.current[i] = m; }} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
          <ringGeometry args={[0.8, 1, 28]} />
          <meshBasicMaterial color="#FFFFFF" transparent depthWrite={false} />
        </mesh>
      ))}
      {/* target ring: where to bring the tweezers next */}
      {target && !reacting && (
        <group position={[target[0], target[1], target[2]]}><GrabHint r={target[3]} facing="up" color="#17A673" /></group>
      )}
      {/* tweezers */}
      <Grabbable onGrab={grab} enabled={!reacting}>
        <group ref={tw} position={HOME}>
          <Block size={[0.05, 1.6, 0.06]} position={[-0.09, 0.85, 0]} rotation={[0, 0, -0.06]} color="#A7AFBE" ink={1.6} />
          <Block size={[0.05, 1.6, 0.06]} position={[0.09, 0.85, 0]} rotation={[0, 0, 0.06]} color="#A7AFBE" ink={1.6} />
          <Block size={[0.32, 0.08, 0.08]} position={[0, 1.65, 0]} color="#A7AFBE" ink={1.6} />
          {inHand && (
            <group position={[0, -handDims[1] / 2 + 0.06, 0]}>
              <Block size={hand === 'lump' ? [0.5, 0.34, 0.6] : handDims} color={hand === 'lump' ? skin : M.skin} ink={2} />
              {hand !== 'lump' && <mesh position={[0, 0, handDims[2] / 2 + 0.003]} material={faceMat}><planeGeometry args={[0.31, 0.31]} /></mesh>}
              {wet && hand === 'lump' && <mesh position={[0.1, -0.24, 0.1]}><sphereGeometry args={[0.05, 8, 6]} /><meshBasicMaterial color={M.storeColor} /></mesh>}
            </group>
          )}
          <mesh position={[0, 0.7, 0]}><boxGeometry args={[0.9, 2.2, 0.7]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
          {!holding && !reacting && step !== 'cut' && step !== 'done' && <group position={[0, 1.0, 0]}><GrabHint r={0.42} /></group>}
        </group>
      </Grabbable>
      {tag && <Label zIndexRange={[20, 0]} position={[DISH_POS.x, 2.25, 0]} center style={{ pointerEvents: 'none' }}><span className="hud-chip">{tag}</span></Label>}
    </>
  );
}

type Row = { metal: Metal; size: Body; phenol: boolean; seen: string };
const SIZE_NAME: Record<Body, string> = { small: '绿豆大小', big: '黄豆大小', lump: '整大块' };

export default function Sodium() {
  const [metal, setMetal] = useState<Metal>('Na');
  const [phenol, setPhenol] = useState(true);
  const [lumpAt, setLumpAt] = useState<LumpAt>('bottle');
  const [lumpLen, setLumpLen] = useState(LUMP_LEN);
  const [wet, setWet] = useState(true);
  const [stain, setStain] = useState(false);
  const [faceCut, setFaceCut] = useState(false);
  const [faceDark, setFaceDark] = useState(false);
  const [hand, setHand] = useState<Hand>('none');
  const [piece, setPiece] = useState<Size | null>(null);
  const [cutSize, setCutSize] = useState<Size>('small');
  const [cutting, setCutting] = useState(false);
  const [knifeGo, setKnifeGo] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [dropped, setDropped] = useState<Body>('small');
  const [shown, setShown] = useState<Key[]>([]);
  const [flame, setFlame] = useState(false);
  const [red, setRed] = useState(0);
  const [tRun, setTRun] = useState(0);
  const [seen, setSeen] = useState<Key[]>([]);
  const [wrong, setWrong] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [shake, setShake] = useState(false);
  const [say, setSay] = useState<React.ReactNode>(<>金属钠很活泼，保存在<b>煤油</b>里隔绝空气和水。先用<b>镊子</b>把它从试剂瓶里夹出来（绝不能用手拿：钠会和手上的汗水反应，腐蚀皮肤）。</>);
  const [mood, setMood] = useState<'happy' | 'think' | 'wow' | 'oops'>('think');
  const sim = useRef<Sim>(newSim());
  const { tasks, complete } = useTasks('sodium', ['按步骤取钠：夹出、吸干、切绿豆大小，放进滴有酚酞的水里', '说出「浮、熔、游、响、红」五个现象和原因', '换成锂和钾各做一次，比较剧烈程度', '算出练一练里的答案']);
  const M = METALS[metal];
  const triedLi = useRef(false), triedK = useRef(false), proper = useRef(false);

  const step: Step = phase === 'react' || phase === 'fall' ? 'react' : phase === 'done' ? 'done'
    : hand === 'lump' ? (wet ? 'dry' : 'tile')
      : hand === 'small' || hand === 'big' ? 'drop'
        : lumpAt === 'bottle' ? 'take'
          : piece ? 'pick' : 'cut';

  const oops = (msg: React.ReactNode) => { sfx.fail(); setMood('oops'); setSay(msg); };

  const dropInto = (body: Body) => {
    const s = sim.current;
    Object.assign(s, newSim(), { phase: 'fall', size: body, metal, phenol, life: METALS[metal].life * LIFE_K[body], vio: VIO[body], cutAge: s.cutAge, dark: s.dark });
    s.pos.set(DISH_POS.x + (Math.random() - 0.5) * 0.6, 1.9, DISH_POS.z);
    proper.current = metal === 'Na' && phenol && !wet && body === 'small';
    s.ang = Math.random() * Math.PI * 2;
    setDropped(body);
    setHand('none');
    setPhase('fall');
    setShown([]);
    setFlame(false);
    setRed(0);
    setTRun(0);
    setMood('think');
    setSay(<>{metal === 'Na' ? '注意看：它落到水面后，是沉下去还是浮着？' : `${M.name}放进去了，和钠比一比，有什么不一样？`}点右上角「看水槽」可以凑近看。</>);
  };

  const release = (zone: Zone) => {
    if (step === 'react' || step === 'done') return;
    if (hand === 'none') {
      if (zone === 'bottle' && lumpAt === 'bottle') {
        sfx.pop(); setHand('lump'); setLumpAt('hand'); setWet(true); setMood('think');
        setSay(<>夹出来了。表面沾着{M.store}，{M.store}会燃烧，也会妨碍观察，要先在<b>滤纸</b>上吸干。</>);
      } else if (zone === 'tile' && piece) {
        sfx.pop(); setHand(piece); setPiece(null); setMood('think');
        setSay(<>夹起了{SIZE_NAME[piece]}的一块{M.name}。拿到<b>水槽</b>上方，松手放进去。剩下的大块{M.name}要放回试剂瓶，不能丢进垃圾桶。</>);
      } else if (zone === 'tile' && lumpAt === 'tile') {
        oops('先用小刀切下一小块，再夹起来。整块放进水里太危险。');
      }
      return;
    }
    if (hand === 'lump') {
      if (zone === 'paper') {
        if (!wet) return;
        sfx.tap(); setWet(false); setStain(true); setMood('happy');
        setSay(<>{M.store}吸干了，滤纸上留下一片油迹。看：{M.name}表面是灰暗的，那是久置后生成的氧化物外皮。下一步放到<b>玻璃片</b>上切。</>);
      } else if (zone === 'tile') {
        sfx.tap(); setHand('none'); setLumpAt('tile'); setMood('think');
        setSay(wet ? <>表面还沾着{M.store}，按规范应该先用滤纸吸干。选好大小，用<b>小刀</b>切下一块。</> : <>钠很软，用小刀就能切开。选「绿豆大小」，点「小刀切下一块」，注意看<b>新切面</b>的颜色。</>);
      } else if (zone === 'water') {
        setLumpAt('tile');
        setLumpLen(0.02);
        dropInto('lump');
        setSay(<><b>危险！</b>你把一整大块{M.name}直接丢进了水里。放热太多来不及散失，会燃烧甚至爆炸。正确做法是切<b>绿豆大小</b>的一块。</>);
        setMood('oops');
      } else if (zone === 'bottle') {
        sfx.tap(); setHand('none'); setLumpAt('bottle');
      }
      return;
    }
    // 夹着切好的小块
    if (zone === 'water') dropInto(hand);
    else if (zone === 'tile') { sfx.tap(); setPiece(hand); setHand('none'); }
  };

  const cut = () => {
    if (step !== 'cut' || cutting) return;
    if (lumpLen - DIMS[cutSize][2] < MIN_LEFT) { oops('剩下的不多了，点「换一盆水」重新取一块。'); return; }
    setCutting(true);
    setKnifeGo((k) => k + 1);
  };

  const NOTE: Record<EventKey, string> = {
    float: `【浮】它浮在水面上：${whyOf('float', metal)}。`,
    melt: `【熔】${whyOf('melt', metal)}。`,
    swim: `【游】${whyOf('swim', metal)}。`,
    hiss: `【响】${whyOf('hiss', metal)}。`,
    red: `【红】${whyOf('red', metal)}，红色从它游过的地方扩散开。`,
    flame: metal === 'K' ? '钾燃烧起来了，火焰是紫色的（钾的焰色）。钾比钠更活泼，放热更快，达到了着火点。' : '钠块太大，放热来不及散失，燃起了黄色火焰！',
    pop: '「啪」的一声轻微爆炸！反应放出的 H₂ 和空气混合，被高温引燃。',
  };

  const cb = useRef<Cb>(null as unknown as Cb);
  cb.current = {
    release,
    cutHit: () => {
      sfx.thud();
      const len = lumpLen - DIMS[cutSize][2];
      sim.current.cutZ = LUMP_ZB + len;
      setLumpLen(len);
      setPiece(cutSize);
      setFaceCut(true);
      setFaceDark(false);
      setMood('wow');
      setSay(<>切开了！看<b>新切面</b>：银白色，有金属光泽。盯着它看几秒……</>);
    },
    cut: () => setCutting(false),
    dark: () => {
      setFaceDark(true);
      setSay(<>切面很快<b>变暗</b>了：{M.name}和空气里的氧气反应，生成了白色的 {M.oxide}（4{metal} + O₂ = 2{M.oxide}）。说明{M.name}很活泼，所以要保存在{M.store}里。{cutSize === 'small' ? '现在用镊子夹起这块绿豆大小的。' : '这块偏大，夹起来试试看会怎样。'}</>);
    },
    splash: () => { sfx.splash(); setPhase('react'); },
    event: (k) => {
      if (k === 'flame') { setFlame(true); sfx.whoosh(); }
      else if (k === 'pop') { sfx.boom(); setShake(true); setTimeout(() => setShake(false), 900); }
      else setShown((v) => (v.includes(k) ? v : [...v, k]));
      setSay(NOTE[k]);
      setMood(k === 'flame' || k === 'pop' ? 'oops' : 'wow');
    },
    tick: (t, r) => { setTRun(t); setRed(r); },
    end: () => {
      setPhase('done');
      sfx.fizz(0.6);
      const s = sim.current;
      const got = OBS.filter((o) => (o.k === 'red' ? s.phenol : METALS[metal].t[o.k as 'float'] >= 0)).map((o) => o.name).join('、');
      setRows((rs) => [...rs.slice(-5), { metal, size: s.size, phenol: s.phenol, seen: got + (s.fired.flame ? (metal === 'K' ? '，紫色火焰' : '，燃烧') : '') + (s.fired.pop ? '，爆鸣' : '') }]);
      if (metal === 'Li') triedLi.current = true;
      if (metal === 'K') triedK.current = true;
      if (proper.current) complete(0);
      if (triedLi.current && triedK.current) complete(2);
      setMood('happy');
      setSay(metal === 'Li' ? <>锂反应温和：浮在水面慢慢冒气泡，不熔化、不游动。2Li + 2H₂O = 2LiOH + H₂↑。</>
        : metal === 'K' ? <>钾比钠剧烈得多：熔成小球飞快游动，燃起<b>紫色火焰</b>并轻微爆炸。2K + 2H₂O = 2KOH + H₂↑。从 Li → Na → K，金属性越来越强。</>
          : s.size !== 'small' ? <>块太大，反应过于剧烈。实验里一定只取<b>绿豆大小</b>。</>
            : <>反应完成：<b>2Na + 2H₂O = 2NaOH + H₂↑</b>。在右边点出你看到的五个现象。</>);
    },
  };

  const guess = (k: Key) => {
    if (phase !== 'done' || metal !== 'Na') { setWrong('先把钠放进水里，等反应结束再回答'); sfx.fail(); return; }
    if (seen.includes(k)) return;
    if (!phenol && k === 'red') { setWrong('这次没有滴酚酞，看不到变红。滴入酚酞再做一次'); sfx.fail(); return; }
    sfx.pop();
    setWrong('');
    const n = [...seen, k];
    setSeen(n);
    if (n.length === OBS.length) {
      complete(1);
      setMood('wow');
      setSay(<>五个现象都对了！浮（密度小）、熔（放热、熔点低）、游和响（生成 H₂）、红（生成 NaOH）。再换锂和钾比一比。</>);
    }
  };

  const reset = (m: Metal = metal, ph: boolean = phenol) => {
    sim.current = newSim();
    setLumpAt('bottle'); setLumpLen(LUMP_LEN); setWet(true); setStain(false); setFaceCut(false); setFaceDark(false);
    setHand('none'); setPiece(null); setCutting(false); setPhase('idle'); setShown([]); setFlame(false); setRed(0); setTRun(0);
    setWrong(''); setShake(false); setMood('think');
    const I = METALS[m];
    setSay(<>换了一盆{ph ? '滴有酚酞的' : ''}水。{I.name}保存在{I.store}里，先用镊子从试剂瓶里夹出一块。</>);
  };

  const absent = metal === 'Li' && phase === 'done' ? ABSENT.Li : {};
  const last = phase === 'react' || phase === 'fall' ? shown[shown.length - 1] : undefined;
  const busy = phase === 'fall' || phase === 'react';
  const stageEl = (
    <div className={shake ? 'shake' : undefined}>
      <Stage3D
        views={[
          { label: '斜视', az: 0, el: 26, dist: 11.5, target: [0, 0.8, 0] },
          { label: '看水槽', az: 0, el: 40, dist: 6.5, target: [DISH_POS.x, 0.6, 0] },
          { label: '看切面', az: 10, el: 18, dist: 4, target: [TILE_X, 0.3, 0.3] },
        ]}
        overlay={
          <div className="hud">
            <span className="hud-chip">{M.name} {metal} · {STEP_NAME[step]}</span>
            {busy && <span className="hud-chip warn">反应中 · 放热 · t = <b>{fmt(tRun, 1)}</b> s</span>}
            {phase !== 'idle' && (
              <span className="sodium-obs">
                {OBS.map((o) => <i key={o.k} className={shown.includes(o.k) ? 'on' : absent[o.k] ? 'no' : ''}>{o.name}</i>)}
              </span>
            )}
            {last && <span className="hud-chip ok sodium-why">{OBS.find((o) => o.k === last)?.name}：{whyOf(last, metal)}</span>}
            {Object.entries(absent).map(([k, v]) => <span key={k} className="hud-chip sodium-why">没有「{OBS.find((o) => o.k === k)?.name}」：{v}</span>)}
            {flame && <span className="hud-chip warn">{metal === 'K' ? '紫色火焰' : '燃烧'}</span>}
          </div>
        }
      >
        <Scene metal={metal} lumpAt={lumpAt} lumpLen={lumpLen} wet={wet} stain={stain} faceCut={faceCut} hand={hand} piece={piece} cutSize={cutSize}
          step={step} knifeGo={knifeGo} red={red} phenol={phenol} tag="" dropped={dropped} sim={sim} cb={cb} />
      </Stage3D>
    </div>
  );

  const gi = GUIDE_AT[step];
  return (
    <ItemShell
      id="sodium"
      stage={
        <>
          <div className="sodium-steps">
            {GUIDE.map((g, i) => <span key={g} className={i < gi ? 'done' : i === gi ? 'on' : ''}>{i + 1}. {g}</span>)}
          </div>
          {stageEl}
        </>
      }
      tasks={tasks}
      say={say}
      mood={mood}
      controls={
        <>
          <Seg value={metal} onChange={(m) => { if (busy) return; setMetal(m); reset(m); }} options={[['Li', '锂 Li'], ['Na', '钠 Na'], ['K', '钾 K']]} />
          <button type="button" className={`btn sm ${phenol ? 'is-on sun' : ''}`} disabled={busy} onClick={() => { sfx.drip(); const n = !phenol; setPhenol(n); reset(metal, n); }}>
            {phenol ? '已滴酚酞' : '滴入酚酞'}
          </button>
          {step === 'cut' && (
            <>
              <Seg value={cutSize} onChange={setCutSize} options={[['small', '绿豆大小'], ['big', '黄豆大小']]} />
              <button type="button" className="btn sm tomato" onClick={cut} disabled={cutting}>小刀切下一块</button>
            </>
          )}
          <button type="button" className="btn sm" disabled={busy} onClick={() => reset()}>换一盆水</button>
        </>
      }
      readout={
        <Readout items={[
          ['金属', `${M.name}，密度 ${M.rho} g/cm³`],
          ['熔点', `${M.mp} ℃`],
          ['切面', !faceCut ? '—' : faceDark ? '变暗（被氧化）' : '银白，有光泽'],
          ['溶液', phenol ? (red >= 0.3 ? '红色（碱性）' : red > 0.05 ? '开始变红' : '无色') : '未加酚酞'],
        ]} />
      }
      side={
        <>
          <div className="card">
            <h3>你看到了什么？</h3>
            <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>用绿豆大小的钠做完一次后，点出五个现象</p>
            <div className="quick">
              {OBS.map((o) => (
                <button key={o.k} type="button" onClick={() => guess(o.k)} style={seen.includes(o.k) ? { background: 'var(--green)', color: '#fff', borderColor: 'var(--green)' } : undefined}>
                  {o.name}{seen.includes(o.k) ? `：${whyOf(o.k, 'Na')}` : ''}
                </button>
              ))}
            </div>
            {wrong && <p className="error-text" style={{ marginTop: 8 }}>{wrong}</p>}
          </div>
          {rows.length > 0 && (
            <div className="card">
              <h3>实验记录</h3>
              <table className="sodium-table">
                <thead><tr><th>金属</th><th>大小</th><th>现象</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => <tr key={i}><td>{METALS[r.metal].name}</td><td>{SIZE_NAME[r.size]}</td><td>{r.seen}</td></tr>)}
                </tbody>
              </table>
              <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>剧烈程度：Li &lt; Na &lt; K，同主族从上到下金属性增强。</p>
            </div>
          )}
          <Problem
            q="把 2.3 g 金属钠投入足量水中，生成氢气的物质的量是多少 mol？（Na 的相对原子质量为 23）"
            fields={[{ label: 'n(H₂)', answer: 0.05, unit: 'mol', tol: 0.001 }]}
            hint="先求钠的物质的量，再看方程式里 Na 和 H₂ 的系数比。"
            solution={<p>n(Na) = 2.3 / 23 = 0.1 mol。2Na ~ H₂，所以 n(H₂) = 0.05 mol。</p>}
            onSolved={() => complete(3)}
          />
        </>
      }
    />
  );
}
