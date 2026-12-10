import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B', VIOLET = '#7B5CFF', MUTED = '#6B6874', METAL = '#9AA3B5';
const HALO = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

// —— 画面几何 ——
const C = { x: 270, y: 300 }; // 铁夹夹住试管的位置（离试管口约 1/3），也是试管倾斜时的转轴
const TUBE = { x0: -108, x1: 62, r: 16 }; // 试管自身坐标：圆底圆心 x0、管口 x1、外半径 r；全长 186
const RODX = 300; // 铁架台立杆
const WATER = 354; // 水槽水面
const BENCH = 420; // 桌面
const TROUGH_B = BENCH - 6; // 水槽底
const RUN = 404; // 水下导管的水平段
const PV = 468; // 导管下弯处
const X_END = 548; // 导管口
const X_SHELF = 640; // 水槽里备用的集气瓶
const X_BENCH = [726, 786]; // 桌上正放的两瓶
const SHELF_Y = 398; // 倒立集气瓶的瓶口
const BW = 50, BH = 118; // 集气瓶宽、高
const LIFT = 80; // 导管移出水面时抬高的距离
const LAMP = { rest: 222, pre: 200, amp: 34, hot: 165 }; // 酒精灯：未点燃、预热摆动的中心与幅度、集中加热

// —— 化学量（画面上的数字都由这些量算出来）——
const VOL = 100; // 集气瓶容积（相对体积）= 250 mL
const ML = 2.5; // 1 个相对体积 = 2.5 mL
const WATER0 = 6; // 瓶底留下的少量水（相对体积）≈ 15 mL
const P0 = WATER0 / VOL;
const AIR = 40; // 装置里原有的空气（相对体积）≈ 100 mL
const PIPE_VOL = 8; // 导管容积（相对体积）：倒吸时水要灌满导管才到得了试管
const DRUG = 10; // 装入的高锰酸钾质量 g
const M_KMNO4 = 316, M_O2 = 32, V_MOL = 22400; // 2KMnO₄ 的相对分子质量、O₂ 的、气体摩尔体积 mL/mol
const O2_TOTAL = ((DRUG / M_KMNO4) * V_MOL) / ML; // 10 g KMnO₄ 完全分解 → 0.0316 mol O₂ ≈ 709 mL ≈ 283.5 个相对体积
const ANG = { flat: 0, down: 8, up: -9 } as const;
const TEST_T = { stick: 2.4, char: 5.6, iron: 4.4 } as const; // 三种检验动画的时长 s
const STEPS = ['查', '装', '定', '点', '收', '离', '熄'];
const BOT = 'M-22 0V-6H-19V-20L-25 -30V-108Q-25 -118 -15 -118H15Q25 -118 25 -108V-30L19 -20V-6H22V0Z'; // 集气瓶外形（瓶口 y=0，瓶底 y=-118）
const TEST_NAME: Record<keyof typeof TEST_T, string> = { stick: '带火星的木条', char: '木炭', iron: '铁丝' };
const HINTS = [
  ['检查气密性', '导管口浸入水中，手握试管：有气泡冒出；', '松手后导管内形成一段水柱'],
  ['装入药品', '高锰酸钾装到试管底部；', '试管口放一团棉花，防止粉末进入导管'],
  ['固定装置', '试管口略向下倾斜（防冷凝水回流）；', '铁夹夹在离试管口约 1/3 处'],
  ['加热', '先来回移动酒精灯预热，再集中加热；', '用外焰对准药品部位'],
  ['排水法收集', '气泡连续均匀时才收集；瓶口有大气泡', '冒出说明已集满；水下盖玻璃片后正放'],
  ['结束实验', '先把导管移出水面，再熄灭酒精灯；', '反过来水会倒吸进热试管，使试管炸裂'],
  ['熄灭酒精灯', '导管已移出水面；用灯帽盖灭酒精灯', ''],
  ['检验氧气的性质', '带火星的木条伸入瓶中；木炭、铁丝', '在氧气中燃烧'],
];

type Tilt = keyof typeof ANG;
type TestKind = keyof typeof TEST_T;
type Res = '' | 'relit' | 'dim' | 'out' | 'white' | 'weak' | 'vigorous' | 'no';
/** 桌上的一瓶：p 氧气体积分数，g 瓶内气体占瓶容积的比例，inv 倒放，flip 翻正动画进度，x 画面位置 */
type Bottle = { p: number; g: number; inv: boolean; flip: number; flipGo: boolean; x: number; sr: '' | 'relit' | 'dim' | 'out' };
type S = {
  clk: number; rest: number;
  checkT: number; checked: boolean; col: number; // ① 查：手握进度 0..4 s；col 导管里的水柱
  load: number; loading: boolean; cotton: boolean; plug: number; // ② 装：药量、棉花、橡皮塞是否塞紧
  fixing: boolean; fixed: boolean; tilt: Tilt; ang: number; // ③ 定
  lamp: 0 | 1 | 2; lx: number; pre: number; heat: number; ever: boolean; off: boolean; // ④ 点
  Ae: number; Oe: number; flow: number; cond: number; back: number; smoke: number; // 排出的空气、产生的氧气、气流、冷凝水、回流、粉末
  cracked: '' | 'tilt' | 'suck' | 'uneven'; crackT: number;
  lift: number; liftTo: 0 | 1; suck: number; rightOrder: boolean; wrongOrder: boolean; // ⑤ 收 / 离 / 熄
  mv: number; mvTo: 0 | 1; bAir: number; bO2: number; ofl: number; plate: number; plateGo: boolean; take: number; takeGo: boolean; inv: boolean;
  bench: Bottle[];
  test: '' | TestKind; tt: number; res: Res; sel: number; // ⑥ 检验
};
const INIT: S = {
  clk: 0, rest: 0,
  checkT: -1, checked: false, col: 0,
  load: 0, loading: false, cotton: false, plug: 1,
  fixing: false, fixed: false, tilt: 'flat', ang: 0,
  lamp: 0, lx: LAMP.rest, pre: 0, heat: 0, ever: false, off: false,
  Ae: 0, Oe: 0, flow: 0, cond: 0, back: 0, smoke: 0,
  cracked: '', crackT: 0,
  lift: 0, liftTo: 0, suck: 0, rightOrder: false, wrongOrder: false,
  mv: 0, mvTo: 0, bAir: 0, bO2: 0, ofl: 0, plate: 0, plateGo: false, take: 0, takeGo: false, inv: false,
  bench: [],
  test: '', tt: 0, res: '', sel: 0,
};

const purityOf = (air: number, o2: number) => (air + o2 > 0 ? (o2 + 0.21 * air) / (air + o2) : 0); // 氧气体积分数
const ease = (t: number) => t * t * (3 - 2 * t);
const pct = (v: number) => Math.round(v * 100);
const rot = (a: number, x: number, y: number) => { const r = (a * Math.PI) / 180; return { x: C.x + x * Math.cos(r) - y * Math.sin(r), y: C.y + x * Math.sin(r) + y * Math.cos(r) }; };
/** 混合两个 #rrggbb 颜色。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}
/** 试管炸裂：实验到此为止。 */
function burst(n: S, kind: Exclude<S['cracked'], ''>) { n.cracked = kind; n.crackT = 0; n.lamp = 0; n.off = true; }

/** 导管的折线（从试管里的导管口到水槽里的导管口）；lift 0..1 移出水面，open 0..1 橡皮塞拔开的程度 */
function pipePts(ang: number, lift: number, open: number) {
  const m = rot(ang, TUBE.x1 - 8, 0), run = RUN - LIFT * lift;
  return [[m.x + 30 * open, m.y - 22 * open], [PV, m.y - 22 * open], [PV, run], [X_END, run]] as const;
}
const ptsStr = (p: readonly (readonly number[])[]) => p.map((q) => q.join(',')).join(' ');
/** 折线上距起点 d 处的点。 */
function along(p: readonly (readonly number[])[], d: number) {
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= l || i === p.length - 1) { const k = l ? clamp(d / l, 0, 1) : 0; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; }
    d -= l;
  }
  return [p[0][0], p[0][1]];
}
/** 折线上从 d0 到 d1 的一段（用来画导管里的水柱、倒吸的水）。 */
function cut(p: readonly (readonly number[])[], d0: number, d1: number) {
  const out = [along(p, d0)];
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    acc += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (acc > d0 && acc < d1) out.push([p[i][0], p[i][1]]);
  }
  out.push(along(p, d1));
  return `M${ptsStr(out)}`;
}

/** 一帧的推进：查 → 装 → 定 → 点 → 收 → 离 → 熄，以及各种后果。 */
function step(s: S, dt: number): S {
  const n: S = { ...s, clk: s.clk + dt };
  const inWater = n.lift < 0.5;
  // ① 检查气密性：手握试管，空气受热膨胀冒出气泡；松手后降温收缩，水被压进导管形成水柱
  if (n.checkT >= 0 && n.checkT < 4) { n.checkT = Math.min(4, n.checkT + dt); if (n.checkT >= 4) n.checked = true; }
  if (n.checkT >= 2.6 && n.checkT < 4 && inWater) n.col = Math.min(1, n.col + dt / 0.9);
  // ② 装药品：拔开橡皮塞 → 装药 → 放棉花；③ 固定：塞紧橡皮塞
  if (n.loading) { n.load = Math.min(1, n.load + dt / 1.6); if (n.load >= 1) n.loading = false; }
  if (n.loading || (n.load > 0 && !n.fixed && !n.fixing)) n.plug = Math.max(0, n.plug - dt / 0.4);
  if (n.fixing) { n.plug = Math.min(1, n.plug + dt / 0.4); if (n.plug >= 1) { n.fixed = true; n.fixing = false; } }
  n.ang += clamp(ANG[n.tilt] - n.ang, -dt * 30, dt * 30);
  // ④ 加热：先来回移动预热，再集中加热；没预热就集中加热会受热不均
  const lampX = n.lamp === 1 ? LAMP.pre + LAMP.amp * Math.sin(n.clk * 2.4) : n.lamp === 2 ? LAMP.hot : LAMP.rest;
  n.lx += (lampX - n.lx) * Math.min(1, dt * 6);
  if (!n.cracked) {
    if (n.lamp === 1) { n.pre += dt; n.heat = Math.min(0.4, n.heat + dt * 0.1); }
    else if (n.lamp === 2) {
      n.heat = Math.min(1, n.heat + dt * (n.pre >= 2.5 ? 0.22 : 0.6));
      if (n.pre < 2.5 && n.heat > 0.6) burst(n, 'uneven');
    } else n.heat = Math.max(0, n.heat - dt * (n.suck > 0 ? 0.25 : 0.1));
  } else n.heat = Math.max(0, n.heat - dt * 0.08);
  if (n.cracked) n.crackT += dt;
  // 气体：空气受热膨胀 + 高锰酸钾分解放出的氧气；先从导管口出来的是装置里原有的空气
  const dHeat = n.heat - s.heat;
  const left = Math.max(0, O2_TOTAL * n.load - n.Oe);
  const gen = !n.cracked && n.heat > 0.45 ? Math.min(left, dt * 14 * ease((n.heat - 0.45) / 0.55)) : 0;
  n.Oe += gen;
  const out = (n.cracked ? 0 : Math.max(0, dHeat) * AIR * 0.35) + gen; // 这一帧从导管口出去的气体
  const airFrac = clamp((AIR - n.Ae) / (AIR * 0.15), 0, 1); // 出去的气体里空气占多少：先出来的全是空气
  n.Ae += out * airFrac;
  n.flow += (out / Math.max(dt, 1e-3) - n.flow) * Math.min(1, dt * 5);
  if (n.checkT >= 0 && n.checkT < 2.6 && inWater) n.flow = Math.max(n.flow, 3); // 手握试管：空气受热膨胀
  if (n.flow > 0.3 || !inWater) n.col = Math.max(0, n.col - dt * 3); // 气体把水柱压回水槽
  // ⑤ 排水集气：集气瓶的瓶口在导管口上方时收集
  n.lift += clamp(n.liftTo - n.lift, -dt / 1.1, dt / 1.1);
  n.mv += clamp(n.mvTo - n.mv, -dt / 1.4, dt / 1.4);
  if (inWater && n.mv > 0.95 && n.plate === 0 && !n.plateGo && !n.takeGo) {
    const room = Math.max(0, VOL - WATER0 - n.bAir - n.bO2);
    const take = Math.min(room, out);
    n.bAir += take * airFrac; n.bO2 += take * (1 - airFrac);
    if (room <= 0) n.ofl = Math.min(1, n.ofl + out * 0.12); // 集满后气体从瓶口冒出大气泡
  }
  n.ofl = Math.max(0, n.ofl - dt * 0.25);
  // 冷凝水：试管口朝上时会顺着管壁流回热的试管底部
  if (n.heat > 0.25 && !n.cracked) n.cond = Math.min(1, n.cond + dt * 0.06 * n.heat);
  if (n.ang < -2) n.back = Math.min(1, n.back + dt * 0.35 * n.cond); else n.back = Math.max(0, n.back - dt * 0.5);
  if (!n.cracked && n.back > 0.45 && n.heat > 0.5) burst(n, 'tilt');
  // 没放棉花：高锰酸钾粉末被气流带进导管，再落进水槽
  if (!n.cotton && gen > 0) n.smoke = Math.min(1, n.smoke + gen * 0.006);
  // 熄灯后降温：导管还在水里，水就会倒吸
  if (n.lamp > 0) n.suck = Math.max(0, n.suck - dt * 1.5);
  else if (inWater && dHeat < 0 && n.ever && !n.cracked) n.suck = Math.min(1, n.suck + (-dHeat * AIR * 0.35) / PIPE_VOL); // 降温收缩多少体积，就吸进多少水
  else if (!inWater) n.suck = Math.max(0, n.suck - dt * 0.8);
  if (!n.cracked && n.suck >= 1 && n.heat > 0.25) burst(n, 'suck');
  // 在水下盖玻璃片、取出
  if (n.plateGo) { n.plate = Math.min(1, n.plate + dt / 1.1); if (n.plate >= 1) n.plateGo = false; }
  if (n.takeGo) {
    if (n.take === 0 && n.bench.length >= 2) { n.bench = n.bench.slice(1); n.sel = n.bench.length - 1; } // 桌上最多放两瓶，最早的那瓶拿走
    n.take = Math.min(1, n.take + dt / 2);
    if (n.take >= 1) {
      const x = X_BENCH[Math.min(n.bench.length, 1)];
      n.bench = [...n.bench, { p: purityOf(n.bAir, n.bO2), g: (n.bAir + n.bO2) / VOL, inv: n.inv, flip: 0, flipGo: false, x, sr: '' }];
      Object.assign(n, { bAir: 0, bO2: 0, mv: 0, mvTo: 0, plate: 0, take: 0, takeGo: false, ofl: 0, test: '', tt: 0, res: '', sel: n.bench.length - 1 });
    }
  }
  // 桌上倒放的瓶子：氧气密度比空气大，会从朝下的瓶口逸散
  n.bench = n.bench.map((b, i) => {
    const p = b.inv ? 0.21 + (b.p - 0.21) * Math.exp(-0.35 * dt) : b.p;
    const x = b.x + (X_BENCH[i] - b.x) * Math.min(1, dt * 6);
    const flip = b.flipGo ? Math.min(1, b.flip + dt / 0.9) : b.flip;
    return { ...b, p, x, flip, inv: flip >= 1 ? false : b.inv, flipGo: flip >= 1 ? false : b.flipGo };
  });
  // ⑥ 检验氧气的性质：伸进瓶里 1 s 后出结果，结果由这瓶氧气的体积分数决定
  if (n.test) {
    n.tt = Math.min(TEST_T[n.test], n.tt + dt);
    if (n.res === '' && n.tt >= 1) {
      const p = n.bench[n.sel]?.p ?? 0;
      n.res = n.test === 'stick' ? (p >= 0.9 ? 'relit' : p >= 0.6 ? 'dim' : 'out') : n.test === 'char' ? (p >= 0.9 ? 'white' : 'weak') : p >= 0.9 ? 'vigorous' : 'no';
      if (n.test === 'stick') n.bench = n.bench.map((b, i) => (i === n.sel ? { ...b, sr: n.res as Bottle['sr'] } : b));
    }
  }
  // 没有任何东西在动就停掉动画
  const moving = (n.checkT >= 0 && n.checkT < 4) || n.loading || n.fixing || (n.plug > 0 && n.plug < 1) || n.ang !== ANG[n.tilt]
    || n.lamp > 0 || n.heat > 0 || n.flow > 0.05 || n.ofl > 0 || (n.col > 0 && (n.flow > 0.05 || n.checkT < 4))
    || n.lift !== n.liftTo || n.mv !== n.mvTo || n.plateGo || n.takeGo || (n.plate > 0 && n.plate < 1)
    || n.back > 0 || n.suck > 0 || (n.crackT > 0 && n.crackT < 4) || (n.test !== '' && n.tt < TEST_T[n.test])
    || n.bench.some((b, i) => (b.inv && b.p > 0.212) || b.flipGo || Math.abs(b.x - X_BENCH[i]) > 0.5);
  n.rest = moving ? 0 : n.rest + dt;
  return n;
}

export default function Oxygen() {
  const [s, setS] = useState<S>(INIT);
  const sRef = useRef(s);
  sRef.current = s;
  const bubT = useRef(0);
  const relitSeen = useRef(false);
  if (s.res === 'relit') relitSeen.current = true;
  const { tasks, complete } = useTasks('oxygen', [
    '手握试管，检查装置的气密性',
    '预热后集中加热，等气泡连续均匀冒出再收集，得到一瓶较纯的氧气',
    '用带火星的木条检验氧气，并按「先撤导管、后熄灯」结束实验',
    '算出练一练里的答案',
  ]);

  useRaf(s.rest < 0.4, (dt) => {
    const p = sRef.current;
    setS((q) => step(q, dt));
    bubT.current -= dt;
    if (p.lift < 0.5 && p.flow > 1.5 && bubT.current <= 0) { sfx.bubble(); bubT.current = p.flow > 8 ? 0.25 : 0.6; }
  });
  const up = (f: (q: S) => Partial<S>) => setS((q) => ({ ...q, ...f(q), rest: 0 }));

  // —— 由状态算出的实时量 ——
  const inWater = s.lift < 0.5;
  const gas = s.bAir + s.bO2; // 正在收集的集气瓶里的气体
  const gTop = clamp(gas / (VOL - WATER0), 0, 1); // 瓶内气体占可用容积的比例
  const full = gas >= (VOL - WATER0) * 0.985;
  const airFrac = clamp((AIR - s.Ae) / (AIR * 0.15), 0, 1); // 导管口出来的气体里空气占多少
  const steady = s.flow > 5 && airFrac < 0.15 && !s.cracked; // 气泡连续均匀
  const bottleP = purityOf(s.bAir, s.bO2);
  const lastB = s.bench[s.bench.length - 1];
  const lastP = lastB?.p ?? 0;
  const sel = Math.min(s.sel, Math.max(0, s.bench.length - 1));
  const selB = s.bench[sel];
  const testing = s.test !== '' && s.tt < TEST_T[s.test];
  const o2ml = s.Oe * ML, o2g = (o2ml / V_MOL) * M_O2, kmg = (o2g * M_KMNO4) / M_O2; // 已产生的 O₂ 体积、质量，已分解的 KMnO₄
  const tempC = Math.round(20 + 400 * s.heat); // 试管底部的温度
  const usedUp = s.load > 0 && s.Oe >= O2_TOTAL * s.load - 0.05; // 药品完全分解
  const colUp = s.col > 0.5 && s.checkT >= 2.6 && s.checkT < 4;
  const phase = !s.checked ? 0 : s.load < 1 ? 1 : !s.fixed ? 2 : !s.ever ? 3 : s.bench.length === 0 ? 4 : s.lamp > 0 ? (s.lift < 0.5 ? 5 : 6) : 7;

  // —— 闯关任务：都由真实的操作达成 ——
  useEffect(() => { if (s.checked) complete(0); }, [s.checked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (lastP >= 0.9) complete(1); }, [lastP]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (relitSeen.current && s.rightOrder) complete(2); }, [s.res, s.rightOrder]); // eslint-disable-line react-hooks/exhaustive-deps
  // —— 音效 ——
  useEffect(() => { if (s.cracked) sfx.boom(); }, [s.cracked]);
  useEffect(() => { if (s.res === 'relit') sfx.whoosh(); else if (s.res === 'dim' || s.res === 'out' || s.res === 'no') sfx.fail(); else if (s.res === 'white' || s.res === 'vigorous') sfx.sizzle(0.9); }, [s.res]);
  useEffect(() => { if (s.checked) sfx.ding(); }, [s.checked]);
  useEffect(() => { if (colUp) sfx.drip(); }, [colUp]);

  // —— 操作 ——
  const act = {
    check: () => { sfx.tap(); up((q) => (q.checkT < 0 && !q.ever ? { checkT: 0 } : {})); },
    load: () => { sfx.pour(); up((q) => (q.load === 0 && !q.loading ? { loading: true } : {})); },
    cotton: () => { sfx.tap(); up((q) => (q.load >= 1 && !q.fixed && !q.fixing ? { cotton: !q.cotton } : {})); },
    fix: () => { sfx.thud(); up((q) => (!q.fixed && !q.fixing ? { fixing: true } : {})); },
    tilt: (t: Tilt) => up((q) => (!q.ever && !q.cracked ? { tilt: t } : {})),
    lamp: (l: 1 | 2) => { sfx.fizz(); up((q) => (q.fixed && !q.cracked ? { lamp: l, ever: true, off: false } : {})); },
    off: () => {
      sfx.tap();
      up((q) => (q.lamp === 0 ? {} : q.lift < 0.5 ? { lamp: 0, off: true, wrongOrder: q.heat > 0.25 } : { lamp: 0, off: true, rightOrder: q.Oe > 20 || q.rightOrder }));
    },
    pipe: () => { sfx.splash(); up((q) => ({ liftTo: q.liftTo ? 0 : 1 })); },
    bottle: () => { sfx.splash(); up((q) => (q.mv === 0 && q.plate === 0 && !q.takeGo ? { mvTo: 1 } : {})); },
    plate: () => { sfx.pop(); up((q) => (q.mv > 0.95 && q.plate === 0 && !q.plateGo && !q.takeGo ? { plateGo: true } : {})); },
    take: (inv: boolean) => { sfx.tap(); up((q) => (q.plate >= 1 && !q.takeGo ? { takeGo: true, inv } : {})); },
    flip: () => { sfx.tap(); up((q) => ({ bench: q.bench.map((b, i) => (i === q.sel && b.inv && !b.flipGo ? { ...b, flipGo: true } : b)) })); },
    test: (k: TestKind) => { sfx.whoosh(); up((q) => (q.bench[q.sel] && !q.bench[q.sel].inv && !q.bench[q.sel].flipGo ? { test: k, tt: 0, res: '' } : {})); },
    pick: (i: number) => up(() => ({ sel: i, test: '', tt: 0, res: '' })),
    reset: () => { sfx.pop(); relitSeen.current = false; setS({ ...INIT }); },
  };

  // —— 老师的讲解：每一步、每个状态、每个后果都有话说 ——
  const talk = (): { text: ReactNode; mood: Mood } => {
    if (s.cracked === 'tilt') return { mood: 'oops', text: <>试管炸裂了！试管口向上倾斜，加热时产生的冷凝水顺着试管壁流回了热的试管底部，热的玻璃骤然变冷，<b>炸裂</b>。点「还原」重来：试管口要<b>略向下倾斜</b>。</> };
    if (s.cracked === 'suck') return { mood: 'oops', text: <>水倒吸进热的试管，<b>试管炸裂了</b>！熄灭酒精灯后，试管里的气体降温收缩，压强变小，水槽里的水沿导管被压进试管。正确的顺序是<b>先把导管移出水面，再熄灭酒精灯</b>。点「还原」重来。</> };
    if (s.cracked === 'uneven') return { mood: 'oops', text: <>试管炸裂了！没有预热就直接集中加热，试管各部分受热不均。应该先<b>来回移动酒精灯预热</b>，让试管均匀受热，再对准药品部位加热。点「还原」重来。</> };
    if (s.wrongOrder && s.suck > 0.02 && s.lamp === 0) return { mood: 'oops', text: <>先熄灯了！试管里的气体降温收缩，压强变小，水正沿导管往回流（已流到导管的 {pct(s.suck)}%）。水一旦进入热的试管就会使它炸裂——<b>赶紧把导管移出水面</b>还来得及。</> };
    if (s.test && selB && s.res) {
      const p = pct(selB.p);
      if (s.test === 'stick') {
        if (s.res === 'relit') return { mood: 'wow', text: <>带火星的木条伸进去，<b>复燃了</b>！这瓶气体里 O₂ 约占 {p}%，说明收集到的气体是氧气。</> };
        if (s.res === 'dim') return { mood: 'oops', text: <>木条没有复燃，只是火星亮了一下：这瓶气体里 O₂ 只占 {p}%，混进了空气，<b>氧气不纯</b>。收集时要等气泡连续均匀冒出、装置里的空气排尽后再收。</> };
        return { mood: 'oops', text: <>木条上的火星熄灭了：这瓶气体里 O₂ 只占 {p}%，大部分是空气。收集时要等气泡连续均匀冒出再收。</> };
      }
      if (s.test === 'char') return s.res === 'white'
        ? { mood: 'wow', text: <>木炭在氧气里剧烈燃烧，发出<b>白光</b>（比在空气里亮得多），生成二氧化碳：C + O₂ = CO₂。倒入澄清石灰水，石灰水变浑浊：CO₂ + Ca(OH)₂ = CaCO₃↓ + H₂O。</> }
        : { mood: 'think', text: <>这瓶氧气不纯（O₂ 约 {p}%），木炭只是发红，没有发出白光。生成的气体同样能让澄清石灰水变浑浊。</> };
      return s.res === 'vigorous'
        ? { mood: 'wow', text: <>铁丝在氧气里剧烈燃烧，<b>火星四射</b>，生成黑色固体四氧化三铁：3Fe + 2O₂ = Fe₃O₄。瓶底留的少量水吸收热量，防止熔融物溅落把瓶底炸裂。</> }
        : { mood: 'think', text: <>这瓶氧气不纯（O₂ 约 {p}%），铁丝没有燃烧。铁丝在空气中不能燃烧，在纯氧中才能剧烈燃烧。</> };
    }
    if (selB?.inv && !selB.flipGo) return { mood: 'oops', text: <>这瓶是<b>倒放</b>的：氧气密度比空气大，会从朝下的瓶口逸散，瓶里只剩 {pct(selB.p)}% 的氧气（空气里本来就有 21%），木条也伸不进去。点「把这瓶正放过来」再检验。</> };
    if (s.takeGo) return { mood: 'happy', text: <>把集气瓶从水里取出……{s.inv ? '你选的是<b>倒放</b>：瓶口朝下，氧气会从瓶口逸散。' : '瓶口朝上，正放在桌上。'}</> };
    if (s.plate >= 1) return { mood: 'happy', text: <>玻璃片盖住了瓶口。现在把它从水里取出，<b>正放</b>在桌上：氧气密度比空气大，正放才不会逸散。</> };
    if (s.mv > 0.95 && full) return { mood: 'wow', text: <>集气瓶口有<b>大气泡</b>向外冒出，说明已经集满（瓶内 O₂ 约 {pct(bottleP)}%）。在水下用玻璃片盖住瓶口，再取出。</> };
    if (s.mv > 0.95) return { mood: 'happy', text: <>正在收集：瓶内已有 {Math.round(gas * ML)} mL 气体，O₂ 约占 {pct(bottleP)}%。{airFrac > 0.15 ? '排出的气体里还有空气，氧气还不纯。' : '气泡连续均匀，氧气越来越纯。'}</> };
    if (s.checkT >= 0 && s.checkT < 2.6) return { mood: 'think', text: <>用手握住试管：手的温度让试管里的空气受热膨胀，导管口有气泡冒出。气泡不断冒出，说明装置不漏气。</> };
    if (s.checkT >= 2.6 && s.checkT < 4) return { mood: 'wow', text: <>松手。试管里的空气降温收缩，压强变小，水被压进导管，形成一段<b>水柱</b>——气密性良好。</> };
    if (!s.checked) return { mood: 'happy', text: <>今天用加热高锰酸钾的方法制取氧气：<b>2KMnO₄ △ K₂MnO₄ + MnO₂ + O₂↑</b>。第一步检查装置的气密性：导管口已经浸在水里，用手握住试管，如果装置不漏气，导管口会有气泡冒出。点「手握试管」。</> };
    if (s.load < 1) return { mood: 'happy', text: s.loading ? <>拔开橡皮塞，用药匙（或纸槽）把高锰酸钾送到试管底部……</> : <>气密性良好！第二步装药品：点「装入高锰酸钾」，把 {DRUG} g 暗紫色的高锰酸钾装到试管底部。</> };
    if (!s.fixed) {
      if (s.fixing) return { mood: 'happy', text: <>塞紧橡皮塞，把试管固定在铁架台上……</> };
      if (!s.cotton) return { mood: 'think', text: <>药品装好了（{DRUG} g 高锰酸钾）。试管口还要放一团<b>棉花</b>：加热时高锰酸钾粉末会随气流进入导管，棉花能把它挡住。不放也能继续做，但看看会发生什么。</> };
      return { mood: 'happy', text: <>棉花放好了。第三步：塞紧橡皮塞，把试管固定在铁架台上。固定时试管口要<b>略向下倾斜</b>，铁夹夹在<b>离试管口约 1/3</b> 处。</> };
    }
    if (!s.ever) {
      if (s.tilt === 'up') return { mood: 'oops', text: <>试管口向上倾斜了！加热后冷凝水会流回热的试管底部，很可能把试管炸裂。趁还没加热，把它改成「略向下」。</> };
      if (s.tilt === 'flat') return { mood: 'think', text: <>试管固定好了，铁夹夹在离试管口约 1/3 处。不过试管口是<b>水平</b>的，应该<b>略向下倾斜</b>：否则冷凝水可能流回热的试管底部，使试管炸裂。现在还可以改。</> };
      return { mood: 'happy', text: <>试管口略向下倾斜，铁夹夹在离试管口约 1/3 处：这样冷凝水会顺着试管壁流到管口，不会流回热的试管底部。第四步：点燃酒精灯，先<b>预热</b>。</> };
    }
    if (s.lamp === 1) return s.pre < 2.5
      ? { mood: 'think', text: <>预热：来回移动酒精灯，让试管均匀受热（已预热 {fmt(s.pre, 1)} s）。导管口开始有气泡冒出，那是装置里的空气受热膨胀——<b>这时不要收集</b>。</> }
      : { mood: 'wow', text: <>预热完成（{fmt(s.pre, 1)} s），试管已均匀受热。现在把酒精灯的<b>外焰</b>对准药品部位，集中加热。</> };
    if (s.lamp === 2) {
      if (usedUp) return { mood: 'wow', text: <>高锰酸钾已完全分解：产生 O₂ {fmt(o2ml, 0)} mL（{fmt(o2g, 2)} g），消耗 KMnO₄ {fmt(kmg, 2)} g。导管口不再有气泡。</> };
      if (s.heat < 1) return { mood: 'think', text: <>集中加热：试管底部 {tempC} °C，高锰酸钾分解出氧气（已产生 {fmt(o2ml, 0)} mL）。</> };
      if (steady && s.bench.length === 0) return { mood: 'wow', text: <>气泡<b>连续均匀</b>地冒出来了！装置里的空气已基本排尽（已排出约 {Math.round(s.Ae * ML)} mL）。现在把导管口伸入盛满水的集气瓶，开始收集。</> };
      if (steady) return { mood: 'think', text: <>气泡连续均匀，氧气还在不断产生（已产生 {fmt(o2ml, 0)} mL）。可以再收一瓶，也可以结束实验——想一想：结束时<b>先撤导管还是先熄灯</b>？</> };
      return { mood: 'think', text: <>有气泡，但排出的气体里还有 {pct(airFrac)}% 是装置里的空气，氧气还不纯。等气泡连续均匀冒出时再收集。</> };
    }
    if (s.bench.length === 0) return { mood: 'think', text: <>酒精灯熄灭了，但还没有收集到氧气。点「重新点燃」可以接着做。</> };
    if (s.rightOrder) return { mood: 'happy', text: <>实验结束：<b>先撤导管、后熄灯</b>，水没有倒吸。桌上这瓶气体里 O₂ 约占 {pct(lastP)}%。用带火星的木条检验一下，也可以做木炭、铁丝的燃烧实验。</> };
    return { mood: 'happy', text: <>酒精灯熄灭了。桌上这瓶气体里 O₂ 约占 {pct(lastP)}%。用带火星的木条检验一下，也可以做木炭、铁丝的燃烧实验。</> };
  };
  const say = talk();

    // —— 画面几何 ——
  const open = 1 - s.plug; // 橡皮塞拔开了多少
  const pts = pipePts(s.ang, ease(s.lift), open);
  const pipeLen = pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  const tk = s.take;
  const lift1 = ease(clamp(tk / 0.4, 0, 1)), mov = ease(clamp((tk - 0.4) / 0.6, 0, 1));
  const benchX = X_BENCH[Math.min(s.bench.length, 1)];
  const fromX = X_END + 36 * ease(clamp(s.plate / 0.5, 0, 1)); // 盖玻璃片前，先把集气瓶挪离导管口
  const bx = tk > 0 ? fromX + (benchX - fromX) * mov : X_SHELF + (X_END - X_SHELF) * ease(s.mv);
  const toY = s.inv ? BENCH - 4 : BENCH - BH;
  const by = tk > 0 ? SHELF_Y - 130 * lift1 + (toY - (SHELF_Y - 130)) * mov : SHELF_Y;
  const bRot = s.inv ? 180 : 180 * (1 - mov);
  const swap = tk > 0 ? ease(clamp((tk - 0.45) / 0.3, 0, 1)) : 0; // 翻转时瓶里的水和气体交换位置
  const wFrac = 1 - (1 - P0) * gTop; // 正在收集的瓶里水的比例
  const r = TUBE.r, x0 = TUBE.x0, x1 = TUBE.x1, ri = r - 2.5;
  const tubeBody = `M ${x1} ${-r} L ${x0} ${-r} A ${r} ${r} 0 0 0 ${x0} ${r} L ${x1} ${r}`;
  const tubeInner = `M ${x1 + 2} ${-ri} L ${x0} ${-ri} A ${ri} ${ri} 0 0 0 ${x0} ${ri} L ${x1 + 2} ${ri} Z`;
  const used = s.load > 0 ? clamp(s.Oe / (O2_TOTAL * s.load), 0, 1) : 0; // 药品分解了多少
  const drugCol = mix('#7B2D8E', '#2F2B33', used); // 高锰酸钾（紫）→ 锰酸钾 + 二氧化锰（黑）
  const sl = -Math.tan((s.ang * Math.PI) / 180); // 药粉面是水平的：试管倾斜后在试管坐标里的斜率
  const far = x0 - r + 4 + 40 * ease(s.load);
  const drug = `M ${far} ${1 + sl * (far - x0)} L ${x0 - r - 2} ${1 + sl * (-r - 2)} V ${r} H ${far} Z`;
  const holding = s.checkT >= 0 && s.checkT < 2.6;
  const mouth = rot(s.ang, x1, 0);
  const lampY = Math.max(0, rot(s.ang, -100, ri).y - 302); // 试管口朝上时底部更低，酒精灯要垫高
  const waterC = mix('#BFE6FF', '#C04A9E', s.smoke * 0.9); // 没放棉花：水槽里的水变成紫红色

  /** 酒精灯的火焰：外焰（橙）、内焰（黄）、焰心（蓝）。k 大小，seed 让每朵火苗闪得不一样。 */
  const flame = (x: number, y: number, k: number, seed: number) => {
    const f = 1 + 0.12 * Math.sin(s.clk * 17 + seed * 2) + 0.07 * Math.sin(s.clk * 29 + seed);
    return (
      <g transform={`translate(${x} ${y}) scale(${1.25 * k} ${1.25 * k * f})`}>
        <path d="M0 0C-17 -4 -16 -22 -4 -36C-3 -26 3 -28 3 -40C14 -28 17 -10 0 0Z" fill={ORANGE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
        <path d="M0 -2C-8 -4 -8 -14 -1 -22C0 -16 4 -16 5 -10C7 -6 4 -2 0 -2Z" fill={YELLOW} />
        <path d="M0 -1C-4 -2 -4 -7 0 -11C4 -7 4 -2 0 -1Z" fill="#7FA4FF" />
      </g>
    );
  };

  /** 集气瓶（局部坐标：瓶口 y=0，瓶底 y=-BH）。gasF 气体占可用容积的比例；up 0 倒立（气在瓶底一侧）→ 1 正放（水在瓶底）。 */
  const bottleBody = (gasF: number, up: number) => {
    const h = (1 - (1 - P0) * gasF) * BH; // 水的厚度
    return (
      <g>
        <path d={BOT} fill="#EAF6FF" fillOpacity="0.55" />
        <g clipPath="url(#oxygen-bottle)">
          <rect x={-BW / 2} y={-BH} width={BW} height={h} fill={waterC} opacity={up} />
          <rect x={-BW / 2} y={-BH + h} width={BW} height={BH - h} fill={waterC} opacity={1 - up} />
          <rect x={-BW / 2} y={-BH + h} width={BW} height={BH - h} fill="#fff" opacity={0.92 * up} />
          <rect x={-BW / 2} y={-BH} width={BW} height={h} fill="#fff" opacity={0.92 * (1 - up)} />
          {gasF > 0.02 && gasF < 0.98 && <line x1={-BW / 2} x2={BW / 2} y1={-BH + h} y2={-BH + h} stroke="#4A9BD8" strokeWidth="1.5" strokeDasharray="4 3" />}
        </g>
        <path d={BOT} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M-17 -104V-42" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.7" />
      </g>
    );
  };

  // —— 铁架台、酒精灯 ——
  const stand = (
    <g>
      <rect x={RODX - 4} y={168} width="8" height={BENCH - 178} fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x={268} y={BENCH - 12} width="88" height="12" rx="3" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x={RODX - 10} y={C.y - 10} width="20" height="20" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" />
      <line x1={RODX} y1={C.y} x2={C.x} y2={C.y} stroke={INK} strokeWidth="8" strokeLinecap="round" />
      <line x1={RODX} y1={C.y} x2={C.x} y2={C.y} stroke={METAL} strokeWidth="4" strokeLinecap="round" />
    </g>
  );
  const lamp = (
    <g transform={`translate(${s.lx} ${-lampY})`}>
      {lampY > 1 && <rect x="-38" y={BENCH} width="76" height={lampY} rx="2" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />}
      <rect x="-32" y="386" width="64" height="34" rx="9" fill="#EAF6FF" stroke={INK} strokeWidth="2.5" />
      <rect x="-27" y="396" width="54" height="20" rx="6" fill="#CFEAF8" />
      <path d="M-15 386L-10 371H10L15 386Z" fill="#EAF6FF" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="-9" y="362" width="18" height="10" rx="2" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x="-3" y="354" width="6" height="9" rx="1.5" fill="#F4F1EA" stroke={INK} strokeWidth="2" />
      {s.lamp > 0 ? flame(0, 356, 1, 1) : s.off ? <rect x="-12" y="343" width="24" height="22" rx="4" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /> : null}
    </g>
  );

  // —— 试管：药品、棉花、冷凝水、铁夹、检查气密性时握住它的手 ——
  const tube = (
    <g transform={`translate(${C.x} ${C.y}) rotate(${s.ang})`}>
      {holding && <ellipse cx={-52} cy={6} rx={36} ry={25} fill="#F6C9A0" stroke={INK} strokeWidth="2.5" />}
      <path d={tubeBody} fill="#EAF6FF" fillOpacity="0.6" />
      <g clipPath="url(#oxygen-tube)">
        {s.load > 0 && <path d={drug} fill={drugCol} />}
        {s.heat > 0.02 && <ellipse cx={x0 + 8} cy={2} rx={46} ry={22} fill={ORANGE} opacity={0.45 * s.heat} />}
        {s.suck >= 1 && <rect x={x0 - r} y={3} width={56} height={r} fill="#8CCBF2" />}
        {s.loading && <><rect x={x1 - 62} y={-3} width={84} height={5} rx="2" fill="#fff" stroke={INK} strokeWidth="1.5" /><rect x={x1 - 62} y={-6} width={42} height={3.5} fill="#7B2D8E" /></>}
        {s.cotton && s.load >= 1 && (
          <g transform={`translate(${x1 - 17} 0)`} stroke="#C9C5BB" strokeWidth="1.5">
            <circle cx="-3" cy="-4" r="6.5" fill="#fff" /><circle cx="4" cy="-3" r="6" fill="#fff" /><circle cx="0" cy="4" r="6.5" fill="#fff" /><circle cx="0" cy="0" r="5" fill="#fff" stroke="none" />
          </g>
        )}
        {s.cond > 0.25 && [[x1 - 30, -ri + 3], [x1 - 42, ri - 3], [x1 - 24, ri - 3]].map(([dx, dy], i) => <circle key={i} cx={dx} cy={dy} r={2 + 1.5 * Math.min(1, s.cond)} fill="#4A9BD8" opacity={Math.min(1, s.cond * 1.5)} />)}
        {s.back > 0.02 && [0, 1, 2].map((i) => { const k = clamp(s.back * 1.3 - i * 0.15, 0, 1); return <circle key={i} cx={x1 - 30 - k * (x1 - x0 - 38)} cy={ri - 3} r={2.5 + 1.5 * k} fill="#4A9BD8" opacity={k > 0 ? 1 : 0} />; })}
        {s.cracked && <path d={`M${x0 + 2} ${r}l-3 -8l5 -5l-4 -7M${x0 + 18} ${r}l2 -9l-5 -4l3 -8M${x0 - r + 3} 3l7 -3l4 5l7 -4`} fill="none" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />}
      </g>
      <path d={tubeBody} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x={x1 - 2} y={-r - 2} width="4.5" height={2 * r + 4} rx="2" fill="#fff" stroke={INK} strokeWidth="2" />
      {holding && [-74, -61, -48, -35].map((fx) => <rect key={fx} x={fx} y={-21} width="11.5" height="42" rx="5.75" fill="#F6C9A0" stroke={INK} strokeWidth="2.5" />)}
      {s.fixed && <g><rect x="-6" y={-r - 5} width="12" height={2 * r + 10} rx="3" fill={METAL} stroke={INK} strokeWidth="2.5" /><circle cx="0" cy={-r - 9} r="3.5" fill="#fff" stroke={INK} strokeWidth="2" /></g>}
    </g>
  );
  const stopper = (
    <g transform={`translate(${C.x + 30 * open} ${C.y - 22 * open}) rotate(${s.ang})`}>
      <path d={`M${x1 - 6} ${-ri} L${x1 + 10} ${-r - 1} V${r + 1} L${x1 - 6} ${ri} Z`} fill="#B5654A" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
    </g>
  );

  // —— 导管：气流（灰 = 空气，蓝 = 氧气）、水柱、倒吸的水、没放棉花时带出来的粉末 ——
  const pipeD = `M${ptsStr(pts)}`;
  const pipe = (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={pipeD} stroke={INK} strokeWidth="6.5" />
      <path d={pipeD} stroke="#F4FBFF" strokeWidth="2.8" />
      {s.col > 0.02 && <path d={cut(pts, pipeLen - 64 * ease(s.col), pipeLen)} stroke="#4A9BD8" strokeWidth="2.8" />}
      {s.suck > 0.02 && <path d={cut(pts, pipeLen * (1 - s.suck), pipeLen)} stroke="#4A9BD8" strokeWidth="2.8" />}
      {s.flow > 0.4 && Array.from({ length: 7 }, (_, i) => { const q = along(pts, ((s.clk * (0.3 + s.flow * 0.02) + i / 7) % 1) * pipeLen); return <circle key={i} cx={q[0]} cy={q[1]} r="2.3" fill={mix('#9AA3B5', BLUE, 1 - airFrac)} />; })}
      {s.smoke > 0.05 && !s.cotton && s.flow > 0.4 && Array.from({ length: 6 }, (_, i) => { const q = along(pts, ((s.clk * 0.35 + i / 6) % 1) * pipeLen); return <circle key={i} cx={q[0]} cy={q[1]} r="1.8" fill="#7B2D8E" />; })}
    </g>
  );

  // —— 水槽、搁板 ——
  const trough = (
    <g>
      <rect x={438} y={WATER} width={236} height={TROUGH_B - WATER} fill={waterC} />
      <rect x={560} y={SHELF_Y + 3} width={108} height={5} rx="1.5" fill="#C9CFDA" stroke={INK} strokeWidth="2" />
      {[562, 660].map((x) => <rect key={x} x={x} y={SHELF_Y + 8} width={6} height={TROUGH_B - SHELF_Y - 8} fill="#C9CFDA" stroke={INK} strokeWidth="2" />)}
    </g>
  );
  const troughFront = (
    <g>
      <rect x={438} y={WATER} width={236} height={TROUGH_B - WATER} fill={waterC} opacity="0.28" />
      <line x1={438} x2={674} y1={WATER} y2={WATER} stroke="#5AA6D8" strokeWidth="2.5" />
      <path d={`M436 336V${TROUGH_B}H676V336`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
    </g>
  );

  // —— 集气瓶：水槽里倒立的那瓶（备用 → 收集 → 盖玻璃片 → 取出），以及桌上的两瓶 ——
  const collecting = tk === 0 && s.plate === 0;
  const collector = (
    <g transform={`translate(${bx} ${by}) rotate(${bRot})`}>
      {bottleBody(gTop, swap)}
      {s.plate > 0 && <rect x={-30 + 100 * (1 - ease(clamp((s.plate - 0.5) / 0.5, 0, 1)))} y="0" width="60" height="3" rx="1" fill="#D7EEF7" stroke={INK} strokeWidth="1.8" />}
    </g>
  );
  const bubbles: { x: number; y: number; r: number }[] = [];
  if (inWater && s.flow > 0.8) {
    const nB = Math.min(9, Math.round(s.flow / 1.5) + 1);
    const top = s.mv > 0.95 && collecting ? Math.max(WATER + 6, SHELF_Y - BH + wFrac * BH) : WATER + 4;
    for (let k = 0; k < nB; k++) {
      const ph = (s.clk * (0.9 + s.flow * 0.04) + k / nB) % 1;
      bubbles.push({ x: X_END + 3 * Math.sin(k * 2.1 + s.clk * 5), y: RUN - 3 - ph * (RUN - 3 - top), r: 3 + (k % 3) });
    }
  }
  const spill: { x: number; y: number; r: number }[] = [];
  if (s.ofl > 0.05 && s.mv > 0.95 && collecting) {
    for (let k = 0; k < 4; k++) {
      const ph = (s.clk * 0.8 + k / 4) % 1;
      spill.push({ x: X_END + (k % 2 ? 30 : -30) + 6 * ph * (k % 2 ? 1 : -1), y: SHELF_Y - ph * (SHELF_Y - WATER - 6), r: 6 + 2 * (k % 2) });
    }
  }
  const benchBottles = s.bench.map((b, i) => {
    const up = b.inv ? ease(b.flip) : 1;
    const y = b.inv ? BENCH - 4 - (BH - 4) * up : BENCH - BH;
    return (
      <g key={i} transform={`translate(${b.x} ${y}) rotate(${180 * (1 - up)})`}>
        {bottleBody(clamp((b.g * VOL) / (VOL - WATER0), 0, 1), up)}
        <rect x="-30" y="0" width="60" height="3" rx="1" fill="#D7EEF7" stroke={INK} strokeWidth="1.8" />
        {b.inv && b.flip === 0 && [0, 1, 2, 3, 4, 5].map((k) => { const ph = (s.clk * 0.5 + k / 6) % 1, d = k % 2 ? 1 : -1; return <circle key={k} cx={d * (24 + 26 * ph)} cy={2 - 4 * ph} r="2.4" fill={BLUE} opacity={1 - ph} />; })}
      </g>
    );
  });

    // —— 检验氧气的性质：木条、木炭、铁丝伸进选中的那一瓶 ——
  const TX = selB?.x ?? X_BENCH[0], MY = BENCH - BH;
  const testArt = () => {
    if (!s.test || !selB || selB.inv) return null;
    if (s.test === 'stick') {
      const ins = ease(clamp(s.tt / 0.9, 0, 1));
      const tip = MY - 52 + ins * 124; // 火星从瓶口上方 52 px 伸到瓶内 72 px
      const lit = s.res === 'relit' ? ease(clamp((s.tt - 1) / 0.5, 0, 1)) : 0;
      const fade = clamp((s.tt - 1) / 0.9, 0, 1);
      const ember = s.res === '' || s.res === 'relit' ? 1 : s.res === 'dim' ? 1 - 0.5 * fade : 1 - fade;
      return (
        <g>
          <line x1={TX + 15} y1={tip - 98} x2={TX + 2} y2={tip - 5} stroke={INK} strokeWidth="6.5" strokeLinecap="round" />
          <line x1={TX + 15} y1={tip - 98} x2={TX + 2} y2={tip - 5} stroke="#D9A066" strokeWidth="3.5" strokeLinecap="round" />
          {ember > 0.02 && <circle cx={TX + 1} cy={tip - 3} r={4 + 4 * ember} fill={ORANGE} opacity={0.3 + 0.4 * ember} />}
          <circle cx={TX + 1} cy={tip - 3} r="3.2" fill={ember > 0.3 ? RED : '#8A8794'} stroke={INK} strokeWidth="1.2" />
          {lit > 0 && flame(TX + 1, tip, 0.55 * lit, 3)}
        </g>
      );
    }
    if (s.test === 'char') {
      const ins = ease(clamp(s.tt / 0.9, 0, 1)) * (1 - ease(clamp((s.tt - 3) / 0.6, 0, 1)));
      const tip = MY - 50 + ins * 112; // 燃烧匙伸进瓶里
      const burn = s.res === 'white' ? clamp((s.tt - 1) / 0.3, 0, 1) * (1 - clamp((s.tt - 3) / 0.5, 0, 1)) : 0;
      const pour = ease(clamp((s.tt - 3.7) / 0.7, 0, 1)); // 倒入澄清石灰水
      const turb = s.res ? ease(clamp((s.tt - 4.5) / 0.8, 0, 1)) : 0;
      const lvl = 7 + 9 * pour; // 瓶底液面的高度
      return (
        <g>
          <line x1={TX + 13} y1={tip - 112} x2={TX + 2} y2={tip - 6} stroke={INK} strokeWidth="5" strokeLinecap="round" />
          <line x1={TX + 13} y1={tip - 112} x2={TX + 2} y2={tip - 6} stroke={METAL} strokeWidth="2.4" strokeLinecap="round" />
          <path d={`M${TX - 8} ${tip - 7}h18l-3 6h-12z`} fill={METAL} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
          <path d={`M${TX - 6} ${tip - 7}l2 -9l7 -2l6 5l-1 6z`} fill={burn > 0.3 ? '#FFF3C4' : '#3A3538'} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
          {burn > 0 && (
            <g opacity={burn}>
              <circle cx={TX + 1} cy={tip - 10} r={19 + 2 * Math.sin(s.clk * 30)} fill="#FFF7D6" opacity="0.8" />
              {Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5 + s.clk * 0.6; return <line key={i} x1={TX + 1 + Math.cos(a) * 12} y1={tip - 10 + Math.sin(a) * 12} x2={TX + 1 + Math.cos(a) * 23} y2={tip - 10 + Math.sin(a) * 23} stroke="#FFE58A" strokeWidth="2.5" strokeLinecap="round" />; })}
            </g>
          )}
          {s.res === 'weak' && s.tt >= 1 && s.tt < 3.2 && <circle cx={TX + 1} cy={tip - 10} r="9" fill={ORANGE} opacity="0.45" />}
          {pour > 0 && (
            <g>
              <g transform={`translate(${TX - 42} ${MY - 34}) rotate(${55 * pour})`}>
                <path d="M-11 -14V12H11V-14" fill="#EAF6FF" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                <rect x="-9" y={-2 + 12 * pour} width="18" height={12 * (1 - pour)} fill="#CFEAF8" />
              </g>
              {pour > 0.3 && pour < 1 && <path d={`M${TX - 24} ${MY - 33}Q${TX - 3} ${MY - 36} ${TX - 3} ${MY - 6}V${BENCH - lvl}`} fill="none" stroke="#CFEAF8" strokeWidth="3" strokeLinecap="round" />}
            </g>
          )}
          {pour > 0 && <rect x={TX - 23} y={BENCH - lvl} width="46" height={lvl} fill={mix('#BFE6FF', '#F4F3EE', turb)} />}
        </g>
      );
    }
    const ins = ease(clamp(s.tt / 0.9, 0, 1));
    const tip = MY - 46 + ins * 116; // 螺旋铁丝的下端
    const burn = s.res === 'vigorous' ? clamp((s.tt - 1) / 0.3, 0, 1) * (1 - clamp((s.tt - 3.2) / 0.7, 0, 1)) : 0;
    const dead = s.res === 'no' ? clamp((s.tt - 1) / 0.6, 0, 1) : 0;
    const black = s.res === 'vigorous' ? ease(clamp((s.tt - 1.5) / 1.5, 0, 1)) : 0;
    const coil = Array.from({ length: 11 }, (_, i) => `${TX - 5 + (i % 2) * 10},${tip - 50 + i * 4.5}`).join(' ');
    return (
      <g>
        <line x1={TX + 1} y1={tip - 124} x2={TX + 1} y2={tip - 50} stroke={INK} strokeWidth="3" />
        <polyline points={coil} fill="none" stroke={INK} strokeWidth="4.5" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={coil} fill="none" stroke={burn > 0.3 ? '#FFD27A' : '#C9CFDA'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {dead < 1 && <path d={`M${TX} ${tip - 3}v9`} stroke="#C98B5A" strokeWidth="3" strokeLinecap="round" />}
        {dead < 1 && flame(TX + 1, tip + 6, 0.3 * (1 - dead), 5)}
        {burn > 0 && (
          <g opacity={burn}>
            <circle cx={TX} cy={tip - 12} r="21" fill="#FFF3C4" opacity="0.55" />
            {Array.from({ length: 16 }, (_, i) => { const a = i * 2.4 + s.clk * 7, r0 = 4 + ((s.clk * 50 + i * 9) % 13); return <line key={i} x1={TX + Math.cos(a) * r0} y1={tip - 10 + Math.sin(a) * r0} x2={TX + Math.cos(a) * (r0 + 7)} y2={tip - 10 + Math.sin(a) * (r0 + 7)} stroke={i % 2 ? YELLOW : ORANGE} strokeWidth="2" strokeLinecap="round" />; })}
          </g>
        )}
        {black > 0 && [0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx={TX - 15 + i * 6} cy={BENCH - 4 - (i % 2) * 3} r={2.4 * black} fill="#1F1D22" />)}
      </g>
    );
  };
  const CAP: Record<Exclude<Res, ''>, [string, string]> = {
    relit: ['带火星的木条：复燃 ✔', GREEN], dim: ['带火星的木条：没复燃（氧气不纯）', ORANGE], out: ['带火星的木条：火星熄灭', RED],
    white: ['木炭：发出白光', GREEN], weak: ['木炭：只发红（氧气不纯）', ORANGE], vigorous: ['铁丝：火星四射', GREEN], no: ['铁丝：不燃烧（氧气不纯）', ORANGE],
  };
  const caption = s.test && selB && !selB.inv && !s.takeGo ? (s.res ? CAP[s.res] : [`${TEST_NAME[s.test]}伸入瓶中……`, MUTED]) : null;

  // —— 顶部的步骤条、操作要点、化学方程式、导管口状态 ——
  const strip = (
    <g transform="translate(12 10)" fontSize="13" fontWeight="700" textAnchor="middle">
      {STEPS.map((t, i) => {
        const st = s.cracked && i === phase ? 'bad' : i < phase ? 'done' : i === phase ? 'on' : 'todo';
        return (
          <g key={t} transform={`translate(${i * 44} 0)`}>
            <rect width="40" height="24" rx="12" fill={st === 'bad' ? RED : st === 'done' ? GREEN : st === 'on' ? INK : '#fff'} stroke={INK} strokeWidth="2" />
            <text x="20" y="17" fill={st === 'todo' ? INK : '#fff'}>{i + 1} {t}</text>
          </g>
        );
      })}
    </g>
  );
  const hint = (
    <g transform="translate(12 44)">
      <rect width="300" height="62" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect width="6" height="62" rx="3" fill={s.cracked ? RED : BLUE} />
      {s.cracked ? (
        <>
          <text x="16" y="19" fontSize="13" fontWeight="700" fill={RED}>试管炸裂了</text>
          <text x="16" y="38" fontSize="12">{s.cracked === 'tilt' ? '试管口向上，冷凝水流回热的试管底部' : s.cracked === 'suck' ? '先熄灯后撤导管，水倒吸进热的试管' : '没有预热就集中加热，受热不均'}</text>
          <text x="16" y="54" fontSize="12">点「还原」重新开始</text>
        </>
      ) : (
        <>
          <text x="16" y="19" fontSize="13" fontWeight="700" fill={BLUE}>第 {phase + 1} 步 · {HINTS[phase][0]}</text>
          <text x="16" y="38" fontSize="12">{HINTS[phase][1]}</text>
          <text x="16" y="54" fontSize="12">{HINTS[phase][2]}</text>
        </>
      )}
    </g>
  );
  const eq = (
    <g transform="translate(440 10)">
      <rect width="368" height="84" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="14" y="27" fontSize="15" fontWeight="700">2KMnO₄</text>
      <line x1="76" y1="22" x2="140" y2="22" stroke={INK} strokeWidth="2" />
      <text x="108" y="17" fontSize="13" textAnchor="middle" fontWeight="700">△</text>
      <text x="150" y="27" fontSize="15" fontWeight="700">K₂MnO₄ + MnO₂ + O₂↑</text>
      <line x1="12" y1="37" x2="356" y2="37" stroke={INK} strokeOpacity="0.15" />
      <text x="14" y="55" fontSize="13">已分解 KMnO₄ <tspan fontFamily="var(--num)" fontWeight="700" fill={VIOLET}>{fmt(kmg, 2)} g</tspan> → O₂ <tspan fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{fmt(o2g, 2)} g</tspan> ≈ <tspan fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{fmt(o2ml, 0)} mL</tspan></text>
      <text x="14" y="75" fontSize="12" fill={MUTED}>316 g KMnO₄ 完全分解 → 32 g O₂（约 22.4 L）</text>
    </g>
  );
  const status = (): [string, string] => {
    if (s.cracked) return ['试管炸裂了！', RED];
    if (s.suck > 0.02 && s.lamp === 0) return [`水沿导管倒吸（${pct(s.suck)}%）`, RED];
    if (s.checkT >= 0 && s.checkT < 2.6) return ['手握试管：空气受热膨胀，冒出气泡', BLUE];
    if (s.checkT >= 2.6 && s.checkT < 4) return ['松手：导管内形成水柱，气密性良好', GREEN];
    if (s.lamp === 0) return s.off ? ['酒精灯已熄灭（灯帽盖灭）', MUTED] : ['导管口浸在水中', MUTED];
    if (!inWater) return ['导管已移出水面', MUTED];
    if (s.mv > 0.95 && full) return ['瓶口有大气泡冒出：已集满', GREEN];
    if (s.mv > 0.95) return [`正在收集：瓶内 O₂ 约 ${pct(bottleP)}%`, BLUE];
    if (steady) return ['气泡连续均匀：可以收集', GREEN];
    if (s.flow > 0.8) return [`气泡断续：排出的是空气（${pct(airFrac)}%）`, ORANGE];
    return ['导管口还没有气泡', MUTED];
  };
  const [chipText, chipColor] = status();

    // —— 器材上的标注：药品、棉花、试管口朝向、铁夹位置、温度、外焰、水柱、倒吸、氧气体积分数 ——
  const tags = (
    <g fontSize="12" fontWeight="700">
      {s.load >= 1 && !s.cracked && <><path d="M128 290L150 297" stroke="#7B2D8E" strokeWidth="1.5" /><text x="126" y="294" textAnchor="end" fill="#7B2D8E" {...HALO}>{used > 0.6 ? 'K₂MnO₄ + MnO₂' : '高锰酸钾'}</text></>}
      {s.cotton && s.fixed && !s.cracked && <><path d={`M${mouth.x + 11} ${mouth.y - 24}L${mouth.x - 8} ${mouth.y - 7}`} stroke={MUTED} strokeWidth="1.5" /><text x={mouth.x + 12} y={mouth.y - 22} fill={MUTED} {...HALO}>棉花</text></>}
      {s.fixed && !s.cracked && <text x="336" y="252" fill={s.tilt === 'down' ? GREEN : s.tilt === 'up' ? RED : MUTED} {...HALO}>{s.tilt === 'down' ? '试管口略向下倾斜' : s.tilt === 'up' ? '试管口向上倾斜 ✘' : '试管口水平'}</text>}
      {s.fixed && !s.ever && !s.cracked && <><path d={`M${C.x} 263v-8H${mouth.x}v8`} fill="none" stroke={INK} strokeWidth="1.8" /><text x={C.x - 8} y="251" textAnchor="end" {...HALO}>铁夹离试管口约 1/3</text></>}
      {s.heat > 0.05 && <text x="128" y="258" fill={ORANGE} {...HALO}>试管底部 <tspan fontFamily="var(--num)">{tempC}</tspan> °C</text>}
      {s.lamp > 0 && !s.cracked && <><path d={`M124 316L${s.lx - 16} ${318 - lampY}`} stroke={ORANGE} strokeWidth="1.5" /><text x="122" y="320" textAnchor="end" fill={ORANGE} {...HALO}>{s.lamp === 1 ? '来回移动 · 预热' : '外焰对准药品部位'}</text></>}
      {holding && <><text x="218" y="244" textAnchor="middle" {...HALO}>手握试管</text>{[0, 1, 2].map((i) => <path key={i} d={`M${200 + i * 16} 278q5 -6 0 -12q-5 -6 0 -12`} fill="none" stroke={ORANGE} strokeWidth="2.5" strokeLinecap="round" opacity={0.55 + 0.45 * Math.sin(s.clk * 6 + i)} />)}</>}
      {s.col > 0.3 && s.checkT < 4 && <><path d="M492 333V397" stroke={BLUE} strokeWidth="1.5" strokeDasharray="3 3" /><text x="478" y="330" fill={BLUE} {...HALO}>水柱</text></>}
      {s.suck > 0.05 && !s.cracked && <text x="478" y="330" fill={RED} {...HALO}>倒吸 ↑</text>}
      {collecting && gas > 12 && <text x={bx} y={by - BH + ((1 - wFrac) * BH) / 2 + 4} textAnchor="middle" fill={BLUE} fontFamily="var(--num)" fontSize="11" {...HALO}>{pct(bottleP)}%</text>}
      {s.bench.map((b, i) => { const top = b.inv ? BENCH - 4 - BH : BENCH - BH; return <text key={i} x={b.x} y={top - 10} textAnchor="middle" fontFamily="var(--num)" fill={b.p >= 0.9 ? GREEN : b.p >= 0.6 ? ORANGE : RED} {...HALO}>O₂ {pct(b.p)}%</text>; })}
      {s.bench.length > 1 && selB && <path d={`M${selB.x - 5} ${(selB.inv ? BENCH - 4 - BH : BENCH - BH) - 31}h10l-5 7z`} fill={BLUE} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />}
      {caption && <text x="690" y="196" textAnchor="end" fontSize="13" fill={caption[1]} {...HALO}>{caption[0]}</text>}
      <g fontWeight="500" fill={MUTED} textAnchor="middle">
        <text x="312" y="452">铁架台</text>
        <text x={s.lx} y="452">酒精灯</text>
        <text x="556" y="452">水槽</text>
        {s.bench.map((b, i) => <text key={i} x={b.x} y="452" fill={b.inv ? RED : GREEN} fontWeight="700">{b.inv ? '倒放 ✘' : '正放 ✔'}</text>)}
      </g>
    </g>
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="加热高锰酸钾制取氧气，并用排水法收集">
      <defs>
        <clipPath id="oxygen-tube"><path d={tubeInner} /></clipPath>
        <clipPath id="oxygen-bottle"><path d={BOT} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {strip}{hint}{eq}
      <g transform="translate(440 102)">
        <rect width="300" height="26" rx="4" fill={chipColor} stroke={INK} strokeWidth="2" />
        <text x="12" y="18" fontSize="13" fontWeight="700" fill="#fff">{chipText}</text>
      </g>
      <rect x="0" y={BENCH} width={W} height={H - BENCH} fill="#EBD3A8" />
      <line x1="0" x2={W} y1={BENCH} y2={BENCH} stroke={INK} strokeWidth="3" />
      {stand}{lamp}{trough}
      {tube}{stopper}{pipe}
      {collector}
      {bubbles.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r={b.r} fill="#fff" stroke={INK} strokeWidth="1.5" />)}
      {spill.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r={b.r} fill="#fff" stroke={INK} strokeWidth="1.8" />)}
      {troughFront}
      {benchBottles}{testArt()}
      {tags}
      {s.cracked && s.crackT < 0.9 && (() => {
        const q = rot(s.ang, x0 - 6, 0), k = 1 - s.crackT / 0.9;
        return (
          <g transform={`translate(${q.x} ${q.y})`} opacity={k}>
            <path d="M0 -30L7 -9L29 -12L12 2L22 22L2 12L-12 28L-9 6L-30 0L-9 -8L-16 -28L0 -14Z" fill={YELLOW} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
            {[[-1, -0.6], [0.8, -0.9], [1, 0.5], [-0.7, 0.9], [0.1, -1.2]].map(([dx, dy], i) => <path key={i} d="M-4 -3L5 -1L-1 5Z" transform={`translate(${dx * (18 + 46 * s.crackT)} ${dy * (18 + 46 * s.crackT)}) rotate(${i * 70 + s.crackT * 300})`} fill="#EAF6FF" stroke={INK} strokeWidth="1.5" />)}
          </g>
        );
      })()}
    </svg>
  );

  // —— 操作按钮：只显示当前这一步用得上的，但每一步的「错误做法」都真的能做 ——
  const tiltSeg = <Seg value={s.tilt} onChange={act.tilt} options={[['flat', '试管口水平'], ['down', '略向下'], ['up', '向上']]} />;
  const canTest = !!selB && !selB.inv && !selB.flipGo && !testing;
  const controls = (
    <>
      {!s.ever && !s.cracked && !s.checked && <button type="button" className="btn sm sun" onClick={act.check}>手握试管 · 检查气密性</button>}
      {!s.ever && !s.cracked && s.checked && s.load < 1 && <button type="button" className="btn sm sun" onClick={act.load} disabled={s.loading}>装入高锰酸钾</button>}
      {!s.ever && !s.cracked && s.checked && s.load >= 1 && !s.fixed && (
        <>
          <button type="button" className={`btn sm ${s.cotton ? '' : 'sun'}`} onClick={act.cotton} disabled={s.fixing}>{s.cotton ? '取出棉花' : '在试管口放棉花'}</button>
          <button type="button" className={`btn sm ${s.cotton ? 'sun' : ''}`} onClick={act.fix} disabled={s.fixing}>塞紧橡皮塞 · 固定到铁架台</button>
          {tiltSeg}
        </>
      )}
      {s.fixed && !s.cracked && !s.ever && (
        <>
          <button type="button" className="btn sm sun" onClick={() => act.lamp(1)}>点燃酒精灯 · 来回移动预热</button>
          {tiltSeg}
        </>
      )}
      {s.fixed && !s.cracked && s.ever && (
        <>
          {s.lamp === 0 && <button type="button" className="btn sm sun" onClick={() => act.lamp(1)}>重新点燃 · 预热</button>}
          {s.lamp === 1 && <button type="button" className={`btn sm ${s.pre >= 2.5 ? 'sun' : ''}`} onClick={() => act.lamp(2)}>集中加热药品</button>}
          {s.lamp === 2 && <button type="button" className="btn sm" onClick={() => act.lamp(1)}>改回预热</button>}
          {s.lamp > 0 && (
            <>
              <button type="button" className={`btn sm ${steady && s.mv === 0 && s.plate === 0 ? 'sun' : ''}`} onClick={act.bottle} disabled={!inWater || s.mv > 0 || s.plate > 0 || s.takeGo}>把集气瓶移到导管口</button>
              <button type="button" className={`btn sm ${full && s.plate === 0 ? 'sun' : ''}`} onClick={act.plate} disabled={s.mv < 0.95 || s.plate > 0 || s.takeGo}>水下盖上玻璃片</button>
              <button type="button" className={`btn sm ${s.plate >= 1 ? 'sun' : ''}`} onClick={() => act.take(false)} disabled={s.plate < 1 || s.takeGo}>取出正放</button>
              <button type="button" className="btn sm" onClick={() => act.take(true)} disabled={s.plate < 1 || s.takeGo}>取出倒放</button>
            </>
          )}
          {s.bench.length > 0 && s.lamp > 0 && (
            <>
              <button type="button" className={`btn sm ${s.lift < 0.5 ? 'sun' : ''}`} onClick={act.pipe}>{s.lift < 0.5 ? '把导管移出水面' : '把导管放回水里'}</button>
              <button type="button" className="btn sm" onClick={act.off}>熄灭酒精灯</button>
            </>
          )}
        </>
      )}
      {s.bench.length > 0 && !s.takeGo && !s.cracked && (
        <>
          {s.bench.length > 1 && <Seg value={String(sel)} onChange={(v) => act.pick(Number(v))} options={[['0', '第 1 瓶'], ['1', '第 2 瓶']]} />}
          {(Object.keys(TEST_NAME) as TestKind[]).map((k) => <button key={k} type="button" className="btn sm" onClick={() => act.test(k)} disabled={!canTest}>{TEST_NAME[k]}</button>)}
          {selB?.inv && <button type="button" className="btn sm sun" onClick={act.flip} disabled={selB.flipGo}>把这瓶正放过来</button>}
        </>
      )}
      <button type="button" className="btn sm ghost" onClick={act.reset}>还原</button>
    </>
  );

  const SR: Record<Bottle['sr'], string> = { '': '—', relit: '复燃', dim: '没复燃', out: '火星熄灭' };
  const record = s.bench.length > 0 && (
    <div className="card">
      <h3>实验记录</h3>
      <div className="table-wrap">
        <table className="table" style={{ fontSize: 13 }}>
          <thead><tr><th>集气瓶</th><th>收集时机</th><th>O₂ 体积分数</th><th>木条检验</th></tr></thead>
          <tbody>
            {s.bench.map((b, i) => (
              <tr key={i}>
                <td>第 {i + 1} 瓶{b.inv ? '（倒放）' : ''}</td>
                <td>{b.p >= 0.9 ? '气泡连续均匀时' : '空气还没排尽'}</td>
                <td>{pct(b.p)}%</td>
                <td>{SR[b.sr]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <ItemShell
      id="oxygen"
      stage={stage}
      tasks={tasks}
      mood={say.mood}
      say={say.text}
      controls={controls}
      readout={
        <Readout items={[
          ['试管底部温度', `${tempC} °C`],
          ['已产生 O₂', `${fmt(o2ml, 0)} mL（${fmt(o2g, 2)} g）`],
          ['已分解 KMnO₄', `${fmt(kmg, 2)} g / ${DRUG} g`],
          ['集气瓶内 O₂', s.mv > 0.95 && gas > 0 ? `${pct(bottleP)}%（正在收集）` : lastB ? `${pct(lastB.p)}%（第 ${s.bench.length} 瓶）` : '—'],
        ]} />
      }
      side={
        <>
          {record}
          <Problem
            q="加热 15.8 g 高锰酸钾到完全分解：2KMnO₄ △ K₂MnO₄ + MnO₂ + O₂↑。（1）生成氧气的质量是多少克？（2）剩余固体的质量是多少克？"
            fields={[{ label: '（1）O₂', answer: 1.6, unit: 'g' }, { label: '（2）剩余固体', answer: 14.2, unit: 'g' }]}
            hint="2KMnO₄ 的相对分子质量总和是 2 × 158 = 316，对应 1 个 O₂（32）。剩余固体 = 原来的固体 − 逸出的氧气。"
            solution={<p>（1）由方程式可知，316 份质量的高锰酸钾完全分解生成 32 份质量的氧气：15.8 g × 32/316 = <b>1.6 g</b>。（2）氧气逸出，剩余固体 = 15.8 g − 1.6 g = <b>14.2 g</b>（其中 K₂MnO₄ 9.85 g、MnO₂ 4.35 g，符合质量守恒定律）。</p>}
            onSolved={() => complete(3)}
          />
        </>
      }
    />
  );
}

