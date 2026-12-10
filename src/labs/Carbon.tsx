import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', SUB = '#6B6874';
const GAS = '#8E7CF0'; // 画面里用浅紫色表示 CO₂（它本身是无色的）
const RHO = 1.977; // 标准状况下 CO₂ 的密度 g/L，用来把体积换算成质量
const SPEED = 3; // 仿真时间比真实时间快 3 倍
const T_END = 180; // 每次只记录反应开始后 180 s
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
type Talk = { text: ReactNode; mood: Mood };

/* ---------------- 锥形瓶的几何：250 mL，局部坐标里瓶底中心为原点，向上为负 ---------------- */
const FX = 112, FB = 404;
const FL_D = 'M-15,-128V-100L-42,-12Q-45,0 -36,0H36Q45,0 42,-12L15,-100V-128';
const fhw = (h: number) => (h <= 12 ? 36 + h / 2 : h <= 100 ? 42 - (27 * (h - 12)) / 88 : 15); // 高度 h 处的半宽
const VT = (() => {
  const t = [0];
  let s = 0;
  for (let h = 1; h <= 128; h++) { const r = fhw(h - 0.5); s += r * r; t.push(s); }
  return t.map((v) => (v * 250) / t[100]); // 瓶颈下沿以下正好 250 mL
})();
const volAt = (h: number) => { const i = clamp(Math.floor(h), 0, 127); return VT[i] + (VT[i + 1] - VT[i]) * clamp(h - i, 0, 1); };
const levelOf = (v: number) => { let lo = 0, hi = 128; for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (volAt(m) < v) lo = m; else hi = m; } return lo; };
/** 瓶内高度 h0~h1 之间的区域，用来画液体和气体。 */
const band = (h0: number, h1: number) => {
  const hs = [h0, ...[12, 100].filter((v) => v > h0 && v < h1), h1];
  return `M${hs.map((h) => `${-fhw(h)},${-h}`).join('L')}L${hs.slice().reverse().map((h) => `${fhw(h)},${-h}`).join('L')}Z`;
};
const ACID_ML = 80, SOLID_ML = 2; // 加入的酸、固体占的体积
const STOP_H = 118; // 胶塞下沿离瓶底的高度
const TIP = { long: 7, short: 98 } as const; // 长颈漏斗下端离瓶底：伸到接近瓶底 / 只插进胶塞一点
const VH = volAt(STOP_H) - ACID_ML - SOLID_ML; // 加酸后瓶内上部空间 ≈ 180 mL，开始时装满空气
const SX = FX - 7, BULB = 178; // 漏斗颈的 x、漏斗球（锥口）下沿
const TUBE_Y = 196; // 导管水平段高度
const STEM_A = 0.2, P0_CM = 1033; // 漏斗颈内截面积 cm²，大气压约等于 1033 cm 高的水柱
/* ---------------- 集气瓶：125 mL ---------------- */
const JX = 300, JB = 404, JH = 150, JAR_V = 125;
const MOUTH = JB - JH;
const TROUGH = { x: 210, y: 326, w: 210, h: 78, water: 342 };
const WJ = { top: 234, mouth: 384, idle: 262, over: 318 }; // 排水法：倒立的集气瓶（瓶底在上）

type Solid = 'marble' | 'soda';
type Acid = 'hcl' | 'h2so4' | 'conc';
type Method = 'up' | 'water';
type Funnel = 'long' | 'short';
type Step = 'seal' | 'load' | 'run';
const SOLIDS = {
  marble: { name: '大理石', full: '大理石块 5 g（含 CaCO₃ 80%）', cap: 890, area: 1 }, // 4 g CaCO₃ → 1.76 g CO₂ ≈ 890 mL
  soda: { name: '碳酸钠粉末', full: '碳酸钠粉末 2 g', cap: 420, area: 10 }, // 2 g Na₂CO₃ → 0.83 g CO₂ ≈ 420 mL
} as const;
const ACIDS = { hcl: { name: '稀盐酸', k: 1 }, h2so4: { name: '稀硫酸', k: 0.9 }, conc: { name: '浓盐酸', k: 2.2 } } as const;
const EQ: Record<string, string> = {
  'marble-hcl': 'CaCO₃ + 2HCl = CaCl₂ + H₂O + CO₂↑',
  'marble-conc': 'CaCO₃ + 2HCl = CaCl₂ + H₂O + CO₂↑',
  'marble-h2so4': 'CaCO₃ + H₂SO₄ = CaSO₄ + H₂O + CO₂↑',
  'soda-hcl': 'Na₂CO₃ + 2HCl = 2NaCl + H₂O + CO₂↑',
  'soda-conc': 'Na₂CO₃ + 2HCl = 2NaCl + H₂O + CO₂↑',
  'soda-h2so4': 'Na₂CO₃ + H₂SO₄ = Na₂SO₄ + H₂O + CO₂↑',
};

type Layer = { v: number; x: number }; // 一段气体：体积 mL、其中 CO₂ 的体积分数
type Sim = {
  t: number; V: number; r: number; cover: number; fl: number; jar: Layer[]; esc: number; hcl: number;
  wg: number; wx: number; over: number; hist: [number, number, number][];
};
const freshSim = (): Sim => ({ t: 0, V: 0, r: 0, cover: 0, fl: 0, jar: [{ v: JAR_V, x: 0 }], esc: 0, hcl: 0, wg: 0, wx: 0, over: 0, hist: [[0, 0, 0]] });
type Cfg = { solid: Solid; acid: Acid; funnel: Funnel; method: Method; moved: boolean };

/** 锥形瓶上部空间里 CO₂ 从液面往上一层层把空气顶出去：导管口出来的气体里 CO₂ 占多少。 */
const outX = (fl: number) => { const u = clamp((fl / VH - 0.78) / 0.44, 0, 1); return u * u * (3 - 2 * u); };
/** 新气体从集气瓶底部进入，把上面的气体往上顶，最上面那一段从瓶口出去。返回溢出的 CO₂ 体积。 */
function pushJar(jar: Layer[], v: number, x: number) {
  if (Math.abs(jar[0].x - x) < 0.02) jar[0].v += v; else jar.unshift({ v, x });
  let extra = v, out = 0;
  while (extra > 1e-9 && jar.length) {
    const top = jar[jar.length - 1], d = Math.min(top.v, extra);
    top.v -= d; extra -= d; out += d * top.x;
    if (top.v <= 1e-9 && jar.length > 1) jar.pop(); else if (top.v <= 1e-9) break;
  }
  return out;
}
const jarTop = (jar: Layer[]) => jar[jar.length - 1].x;
const jarAvg = (jar: Layer[]) => jar.reduce((a, g) => a + g.v * g.x, 0) / JAR_V;
/** 集气瓶里离瓶底 frac（0~1）处的 CO₂ 体积分数。 */
const jarAt = (jar: Layer[], frac: number) => { let acc = 0; for (const g of jar) { acc += g.v; if (acc >= frac * JAR_V - 1e-9) return g.x; } return jarTop(jar); };

/** 一小步反应（h 为仿真秒）。速率 ∝ 固体剩余表面 × 酸的浓度 ×（稀硫酸时）没被 CaSO₄ 盖住的部分。 */
function react(s: Sim, c: Cfg, h: number) {
  const so = SOLIDS[c.solid];
  const left = Math.max(0, 1 - s.V / so.cap);
  const acidLeft = 1 - 0.4 * (s.V / so.cap);
  const open = c.solid === 'marble' && c.acid === 'h2so4' ? 1 - s.cover : 1;
  s.r = 6 * so.area * ACIDS[c.acid].k * Math.pow(left, 2 / 3) * acidLeft * open;
  const dv = s.r * h;
  s.V += dv;
  if (c.solid === 'marble' && c.acid === 'h2so4') s.cover += (dv / 30) * (1 - s.cover); // 微溶的 CaSO₄ 越积越多
  if (c.acid === 'conc') s.hcl += dv * 0.18; // 浓盐酸挥发出 HCl，混进气体里（示意）
  const xo = outX(s.fl);
  s.fl += dv; // CO₂ 从液面往上积累
  const esc = c.funnel === 'short' ? 0.85 : 0; // 漏斗下端没液封：大部分气体从漏斗跑掉
  s.esc += dv * esc;
  const q = dv * (1 - esc);
  if (c.method === 'up') {
    s.over += pushJar(s.jar, q, xo); // 集气瓶满了以后，多余的气体从瓶口逸出
  } else if (c.moved) {
    const room = Math.max(0, JAR_V - s.wg), get = Math.min(room, q * (1 - 0.25 * xo)); // 约四分之一的 CO₂ 溶进水里
    s.wx += get * (q > 0 ? (xo * 0.75) / (1 - 0.25 * xo || 1) : 0);
    s.wg += get;
  }
  s.t += h;
}

/** 火焰：k 让几处火焰各自跳动。 */
function Flame({ x, y, s = 1, clock, k = 0, blue = false }: { x: number; y: number; s?: number; clock: number; k?: number; blue?: boolean }) {
  const f = 1 + 0.12 * Math.sin(clock * 17 + k * 2) + 0.07 * Math.sin(clock * 29 + k);
  return (
    <g transform={`translate(${x} ${y}) scale(${s} ${s * f})`}>
      <path d="M0 0C-9 -2 -9 -13 -2 -21C-1 -15 2 -16 2 -23C8 -16 10 -5 0 0Z" fill={blue ? '#7FB6FF' : ORANGE} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M0 -1C-4 -2 -4 -8 0 -12C1 -9 3 -8 3 -5C4 -3 2 -1 0 -1Z" fill={blue ? '#DDEBFF' : YELLOW} />
    </g>
  );
}
/** 熄灭后的一缕白烟：age 是熄灭后的秒数。 */
function Smoke({ x, y, age }: { x: number; y: number; age: number }) {
  if (age > 2.4) return null;
  const o = 1 - age / 2.4;
  return <path d={`M${x} ${y}c-6 -8 6 -14 0 -22s6 -14 0 -22`} transform={`translate(0 ${-age * 10})`} fill="none" stroke="#B9B4C4" strokeWidth="3" strokeLinecap="round" opacity={o} />;
}
const frac = (v: number) => v - Math.floor(v);
/** 混合两个 #rrggbb 颜色。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}
/** 玻璃导管：黑色外壁 + 浅色内腔。 */
function Pipe({ d, inner = '#F4FBFF' }: { d: string; inner?: string }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth="7" />
      <path d={d} stroke={inner} strokeWidth="3" />
    </g>
  );
}
const MARBLES = [[-22, 5, 9], [-6, 6, 10], [11, 5, 9], [25, 4, 7], [2, 13, 8]] as const; // 大理石块：x、离瓶底高度、大小

/* ---------------- 性质实验的进度（单位：秒） ---------------- */
type Tab = 'make' | 'props';
type Prop = 'candle' | 'lime' | 'litmus' | 'bottle';
type PS = {
  gas: Prop | null; // 发生装置的气体正通到哪个实验里
  lime: number; // 通入澄清石灰水的秒数
  lit: number; // 通入紫色石蕊溶液的秒数
  heat: number; // 加热石蕊溶液的秒数
  pour: number; // 往烧杯里倾倒 CO₂ 的秒数
  lo: number; hi: number; // 下层、上层蜡烛熄灭的时刻（0 = 还燃着）
  fill: number; water: number; cap: boolean; shake: number; // 软塑料瓶：通气、加水、拧盖、振荡
};
const freshPS = (): PS => ({ gas: null, lime: 0, lit: 0, heat: 0, pour: 0, lo: 0, hi: 0, fill: 0, water: 0, cap: false, shake: 0 });
const LIME_END = 9, LIT_END = 6, HEAT_END = 6, POUR_END = 6.5, FILL_END = 5, SHAKE_END = 2.6;
const K_SOL = 0.88; // 20 °C 时 1 体积水约溶解 0.88 体积 CO₂
const BOT_GAS = 350, BOT_WATER = 150; // 500 mL 塑料瓶：150 mL 水 + 350 mL CO₂
const P_END = BOT_GAS / (BOT_GAS + K_SOL * BOT_WATER); // 振荡后瓶内气压（atm）
const BEK = { x: 530, y: 240, w: 150, h: 164 }; // 烧杯
const FLAME_LO = 0.39, FLAME_HI = 0.62; // 两支蜡烛的火焰离杯底的高度（占烧杯高的比例）
const pourLevel = (t: number) => 0.82 * clamp(t / 5.5, 0, 1); // 烧杯里 CO₂ 层的高度（比例）
const LIQ = '#CFE9F7';
const V_TOP = volAt(STOP_H); // 加酸前锥形瓶里的空气体积

/* ---------------- 检查气密性：漏斗里的水柱应该有多高 ----------------
   夹住导管后从漏斗加水，瓶内空气被压缩：压强 × 体积不变（玻意耳定律）。
   平衡时，漏斗内液面比瓶内液面高 h（cm 水柱），h ≈ 1033 × 瓶内水体积 ÷ 剩下空气体积。 */
function eqCol(wa: number) {
  if (wa <= 0) return 0;
  let lo = 0, hi = wa;
  for (let k = 0; k < 30; k++) {
    const wf = (lo + hi) / 2;
    const top = TIP.long / 10 + (wa - wf) / STEM_A - levelOf(wf) / 10;
    if (top > (P0_CM * wf) / (V_TOP - wf)) lo = wf; else hi = wf;
  }
  const wf = (lo + hi) / 2;
  return Math.min(228, 10 * (TIP.long / 10 + (wa - wf) / STEM_A - levelOf(wf) / 10));
}
const pct = (v: number) => Math.round(clamp(v, 0, 1) * 100);
const nice = (v: number, steps: number[]) => steps.find((x) => x >= v) ?? steps[steps.length - 1];

type Seal = { wa: number; goal: number; col: number; hold: number; pour: boolean; leak: boolean; wf: number };
type Test = { where: 'mouth' | 'inside'; k: number; x: number; out: boolean | null };

/** 制取并收集 CO₂，再做四个性质实验。 */
export default function Carbon() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>(freshSim());
  const seal = useRef<Seal>({ wa: 0, goal: 0, col: 0, hold: 0, pour: false, leak: false, wf: 0 });
  const ps = useRef<PS>(freshPS());
  const clock = useRef(0);
  const loadK = useRef(1); // 装固体动画的进度 0→1
  const acidV = useRef(0); // 已经从漏斗加进去的酸 mL
  const test = useRef<Test | null>(null);
  const [, force] = useState(0);
  const [tab, setTab] = useState<Tab>('make');
  const [prop, setProp] = useState<Prop>('candle');
  const [step, setStep] = useState<Step>('seal');
  const [solid, setSolid] = useState<Solid>('marble');
  const [acid, setAcid] = useState<Acid>('hcl');
  const [funnel, setFunnel] = useState<Funnel>('long');
  const [method, setMethod] = useState<Method>('up');
  const [clampOn, setClampOn] = useState(false);
  const [sealed, setSealed] = useState(false);
  const [solidIn, setSolidIn] = useState(false);
  const [running, setRunning] = useState(false);
  const [moved, setMoved] = useState(false);
  const [taken, setTaken] = useState(false);
  const [capped, setCapped] = useState(false);
  const [last, setLast] = useState<Test | null>(null); // 最近一次验满的结果
  const [note, setNote] = useState<Talk | null>(null);
  const [pd, setPd] = useState({ lime: false, lit: false }); // 性质实验做到哪一步
  const { tasks, complete } = useTasks('carbon', [
    '检查气密性后，用大理石和稀盐酸制取一瓶 CO₂，把燃着的木条放在瓶口验满',
    '把 CO₂ 倒进阶梯蜡烛的烧杯，观察哪支蜡烛先熄灭',
    '把 CO₂ 通入澄清石灰水和紫色石蕊溶液，再加热石蕊',
    '算出练一练里的答案',
  ]);

  const s = sim.current, sl = seal.current, p = ps.current;
  const cfg: Cfg = { solid, acid, funnel, method, moved };
  const wf = sl.wf; // 检查气密性时留在瓶底的一点水
  const hfl = levelOf(wf + acidV.current + (solidIn ? SOLID_ML : 0)); // 瓶内液面离瓶底的高度 px
  const mouthX = method === 'water' ? (taken && s.wg > 1 ? s.wx / s.wg : 0) : jarTop(s.jar); // 瓶口处 CO₂ 的体积分数
  const wX = s.wg > 1 ? s.wx / s.wg : 0; // 排水法收集到的气体里 CO₂ 占多少
  const full = mouthX >= 0.9;
  const genOk = sealed && solidIn && acidV.current >= ACID_ML && solid === 'marble' && acid === 'hcl' && funnel === 'long';
  const tgt = clampOn && funnel === 'long' ? eqCol(sl.wa) : 0; // 漏斗里的水柱应该有多高
  const inWater = method === 'water' && !taken;
  const sealBusy = step === 'seal' && !sealed && (sl.pour || Math.abs(tgt - sl.col) > 0.6 || sl.hold > 0);
  const botBusy = (p.water > 0 && p.water < 1) || (p.shake > 0 && p.shake < SHAKE_END);
  const act = tab === 'make'
    ? sealBusy || loadK.current < 1 || (acidV.current > 0 && acidV.current < ACID_ML) || running || test.current !== null
    : p.gas !== null || (p.pour > 0 && p.pour < POUR_END) || (p.heat > 0 && p.heat < HEAT_END) || botBusy;

  useRaf(act, (dt) => {
    clock.current += dt;
    if (tab === 'make') {
      if (loadK.current < 1) loadK.current = Math.min(1, loadK.current + dt / 1.1);
      if (step === 'seal' && !sealed) {
        if (sl.pour) {
          sl.wa = Math.min(sl.goal, sl.wa + 3 * dt);
          if (sl.wa >= sl.goal) { sl.pour = false; sfx.drip(); }
        }
        const d = tgt - sl.col;
        if (sl.pour) sl.col += d * Math.min(1, dt * 10); // 加水时水柱跟着升高
        else if (d < 0) sl.col = Math.max(tgt, sl.col - 70 * dt); // 漏气时水柱下降
        sl.wf = clamp(sl.wa - (sl.col / 10) * STEM_A, 0, 12);
        if (!sl.pour && Math.abs(tgt - sl.col) < 0.6) {
          if (tgt > 20) {
            sl.hold += dt;
            if (sl.hold >= 2) { setSealed(true); setStep('load'); sfx.ding(); }
          } else { if (sl.wa > 0) sl.leak = true; sl.hold = 0; }
        } else sl.hold = 0;
      }
      if (acidV.current > 0 && acidV.current < ACID_ML) acidV.current = Math.min(ACID_ML, acidV.current + 20 * dt);
      if (running) {
        const n = Math.max(1, Math.round((dt * SPEED) / 0.02)), h = (dt * SPEED) / n;
        for (let i = 0; i < n && s.t < T_END; i++) {
          react(s, cfg, h);
          if (s.t - s.hist[s.hist.length - 1][0] >= 1) s.hist.push([s.t, s.V, s.r]);
        }
        if (s.t >= T_END) { s.hist.push([T_END, s.V, s.r]); setRunning(false); }
        if (Math.random() < dt * Math.min(10, 1 + s.r * 0.6)) sfx.bubble();
      }
      const t = test.current;
      if (t) {
        t.k += dt;
        if (t.out === null && t.k >= 0.8) {
          t.x = t.where === 'mouth' ? mouthX : method === 'water' ? (s.wg > 1 ? s.wx / s.wg : 0) : jarAt(s.jar, 0.6);
          t.out = t.x >= (t.where === 'mouth' ? 0.9 : 0.6);
          setLast({ ...t });
          if (t.out) {
            sfx.fizz(0.3);
            if (t.where === 'mouth' && genOk && full) { complete(0); sfx.success(); }
          }
        }
        if (t.k >= 2.4) test.current = null;
      }
    } else {
      if (p.gas === 'lime') { p.lime = Math.min(LIME_END, p.lime + dt); if (p.lime >= LIME_END) p.gas = null; }
      if (p.gas === 'litmus') { p.lit = Math.min(LIT_END, p.lit + dt); if (p.lit >= LIT_END) p.gas = null; }
      if (p.gas === 'bottle') { p.fill = Math.min(FILL_END, p.fill + dt); if (p.fill >= FILL_END) p.gas = null; }
      if (p.gas && Math.random() < dt * 5) sfx.bubble();
      if (p.pour > 0 && p.pour < POUR_END) {
        p.pour = Math.min(POUR_END, p.pour + dt);
        const lv = pourLevel(p.pour);
        if (!p.lo && lv >= FLAME_LO) { p.lo = p.pour; sfx.fizz(0.25); }
        if (!p.hi && lv >= FLAME_HI) { p.hi = p.pour; sfx.fizz(0.25); if (p.lo) { complete(1); sfx.ding(); } }
      }
      if (p.heat > 0 && p.heat < HEAT_END) p.heat = Math.min(HEAT_END, p.heat + dt);
      if (p.water > 0 && p.water < 1) p.water = Math.min(1, p.water + dt / 1.4);
      if (p.cap && p.shake > 0 && p.shake < SHAKE_END) p.shake = Math.min(SHAKE_END, p.shake + dt);
      const okLime = p.lime >= 5, okLit = p.lit >= LIT_END && p.heat >= HEAT_END;
      if (okLime !== pd.lime || okLit !== pd.lit) {
        if (okLime && !pd.lime) sfx.ding();
        if (okLit && !pd.lit) sfx.ding();
        setPd({ lime: okLime, lit: okLit });
        if (okLime && okLit) complete(2);
      }
    }
    force((k) => k + 1);
  });

  /* ---------------- 操作 ---------------- */
  const say = (text: ReactNode, mood: Mood = 'happy') => setNote({ text, mood });
  const kick = () => force((k) => k + 1); // 改了 ref 里的动画状态后要重画一次，动画循环才会启动
  const resetAll = () => {
    sim.current = freshSim();
    seal.current = { wa: 0, goal: 0, col: 0, hold: 0, pour: false, leak: false, wf: 0 };
    ps.current = freshPS();
    loadK.current = 1; acidV.current = 0; test.current = null;
    setStep('seal'); setSealed(false); setSolidIn(false); setRunning(false); setMoved(false); setTaken(false); setCapped(false);
    setClampOn(false); setLast(null); setNote(null); setPd({ lime: false, lit: false });
    sfx.pop();
  };
  const toggleClamp = () => {
    sfx.tap();
    if (!clampOn && sl.col > 1) { sl.wf = clamp(sl.wf + (sl.col / 10) * STEM_A, 0, 12); sl.col = 0; } // 水柱落回瓶里
    setClampOn(!clampOn);
    if (!sealed) { sl.leak = false; sl.hold = 0; }
    setNote(null);
    kick();
  };
  const addWater = () => {
    if (sealed) return;
    if (sl.pour) return;
    if (sl.wa >= 12) { say('漏斗里的水已经加满了。水柱还是不上升，说明气体有地方跑出去。', 'oops'); return; }
    sl.goal = Math.min(12, sl.wa + 6);
    sl.pour = true; sl.leak = false; sl.hold = 0;
    sfx.pour(1.6);
    setNote(null);
    kick();
  };
  const loadSolid = () => {
    if (solidIn) return;
    loadK.current = 0;
    setSolidIn(true);
    sfx.thud();
    setNote(null);
    kick();
  };
  const addAcid = () => {
    if (!solidIn || acidV.current > 0) return;
    if (clampOn) { sfx.fail(); say('止水夹还夹着导管！酸加进去以后 CO₂ 出不去，瓶内气压会把酸液压回长颈漏斗里。先点「打开止水夹」，再加入稀酸。', 'oops'); return; }
    acidV.current = 0.01;
    setRunning(true);
    setStep('run');
    sfx.pour(2);
    setNote(null);
    kick();
  };
  const changeMethod = (m: Method) => {
    if (m === method) return;
    setMethod(m);
    setMoved(false); setTaken(false); setCapped(false); setLast(null);
    sim.current.jar = [{ v: JAR_V, x: 0 }];
    sim.current.wg = 0; sim.current.wx = 0;
    setNote(null);
    kick();
  };
  const capJar = () => {
    if (inWater) {
      if (s.wg < JAR_V - 0.5) { sfx.fail(); say('集气瓶里的水还没排完（已收集 xx mL / 125 mL），现在取出就混进空气了。', 'oops'); return; }
      setTaken(true); setCapped(true); setRunning(false);
      sfx.pop();
      say(<>盖上玻璃片，把集气瓶从水槽里取出、正放在桌上。现在可以用燃着的木条在瓶口验满。排水法收集到的 CO₂ 里混有水蒸气，所以通常用向上排空气法。</>, 'happy');
      return;
    }
    setCapped(!capped);
    sfx.tap();
    setNote(null);
  };
  const doTest = (where: 'mouth' | 'inside') => {
    if (test.current) return;
    if (inWater) { sfx.fail(); say('集气瓶还倒立在水槽里。先点「盖上玻璃片，取出正放」，再验满。', 'oops'); return; }
    if (capped) { sfx.fail(); say('集气瓶盖着玻璃片。验满时瓶口要敞开着，先取下玻璃片。', 'oops'); return; }
    test.current = { where, k: 0, x: 0, out: null };
    sfx.tap();
    setNote(null);
    kick();
  };
  const go = (t: Tab) => {
    setTab(t);
    setNote(null);
    if (t === 'props' && !genOk) say('发生装置还没配好：用大理石和稀盐酸、长颈漏斗下端伸入液面以下，并完成气密性检查和加酸，才能做性质实验。先回「制取与收集」完成。', 'oops');
  };
  const need = (ok: boolean, text: string) => { if (!ok) { sfx.fail(); say(text, 'oops'); } return ok; };
  const gasTo = (g: Prop) => { if (need(genOk, '发生装置还没配好（见上方提示）。')) { p.gas = g; setNote(null); kick(); } };
  const pour = () => {
    if (!need(genOk, '发生装置还没配好（见上方提示）。')) return;
    if (!need(full, '还没有收集满一瓶 CO₂。先回「制取与收集」收集一瓶（瓶口 CO₂ 达到 90% 以上）。')) return;
    p.pour = 0.001; p.lo = 0; p.hi = 0;
    sfx.pour(2);
    setNote(null);
    kick();
  };
  const relight = () => { p.pour = 0; p.lo = 0; p.hi = 0; sfx.pop(); setNote(null); kick(); };
  const heat = () => {
    if (!need(genOk, '发生装置还没配好（见上方提示）。')) return;
    if (!need(p.lit > 0, '还没通入 CO₂，石蕊溶液仍是紫色，没有碳酸可以分解。先点「通入 CO₂」。')) return;
    p.gas = null; p.heat = 0.001;
    sfx.tap();
    setNote(null);
    kick();
  };
  const addBottleWater = () => { if (p.fill >= 4 && p.water === 0) { p.water = 0.001; sfx.pour(1.2); setNote(null); kick(); } };
  const capBottle = () => { if (p.water >= 1 && !p.cap) { p.cap = true; sfx.tap(); setNote(null); kick(); } };
  const shake = () => { if (p.cap && p.shake === 0) { p.shake = 0.001; sfx.splash(); setNote(null); kick(); } };

  /* ---------------- 发生装置（制取和性质实验都用它） ---------------- */
  const flow = tab === 'make' ? running && s.r > 0.05 : p.gas !== null;
  const left = Math.max(0, 1 - s.V / SOLIDS[solid].cap); // 固体还剩多少
  const gasFrac = tab === 'make' ? clamp(s.fl / VH, 0, 1) : 0.6;
  const colShown = step === 'seal' ? sl.col : 0;
  const lift = Math.sin(Math.PI * loadK.current) * 26; // 装固体时把胶塞和漏斗提起来
  const tipY = FB - TIP[funnel];
  const stemTop = Math.max(hfl, hfl + colShown); // 漏斗颈里液面的高度
  const pool = step === 'seal' ? (sl.pour ? 1 : 0) : acidV.current > 0 && acidV.current < ACID_ML ? 1 - acidV.current / ACID_ML : 0;
  const nb = tab === 'make' ? (running ? clamp(Math.round(s.r / 1.4), 0, 14) : 0) : p.gas ? 7 : 0;
  const tubeEnd = tab === 'make' ? (inWater ? 370 : taken ? MOUTH - 14 : JB - 12)
    : prop === 'candle' ? MOUTH - 14 : prop === 'lime' ? 385 : prop === 'litmus' ? 322 : p.cap ? TUBE_Y : 386; // 瓶盖拧紧后把导管拔出来
  const tubeX = tab === 'make' || prop === 'candle' ? JX : TTX;
  const tube = `M${FX + 7} ${FB - 124}V${TUBE_Y}H${tubeX}V${tubeEnd}`;
  const tubePts: [number, number][] = [[FX + 7, FB - 124], [FX + 7, TUBE_Y], [tubeX, TUBE_Y], [tubeX, tubeEnd]].map(([x, y]) => [x, y - lift]);

  const generator = (
    <g>
      <g transform={`translate(${FX} ${FB})`}>
        {gasFrac > 0.01 && <path d={band(hfl, hfl + gasFrac * (STOP_H - hfl))} fill={GAS_L} opacity="0.75" />}
        <path d={band(0, hfl)} fill={LIQ} />
        {solidIn && solid === 'marble' && MARBLES.map(([x, h, r], i) => {
          const k = Math.max(0.1, Math.cbrt(left));
          return <ellipse key={i} cx={x} cy={-h * k} rx={r * k} ry={r * 0.78 * k} fill={mix('#D9D4C7', '#FFFFFF', s.cover)} stroke={INK} strokeWidth="2" />;
        })}
        {solidIn && solid === 'soda' && <path d={`M-33 -1Q0 ${-1 - 26 * Math.cbrt(left)} 33 -1Z`} fill="#fff" stroke={INK} strokeWidth="2" />}
        {Array.from({ length: nb }, (_, i) => {
          const f = frac(clock.current * (0.55 + 0.04 * i) + i * 0.37);
          return <circle key={i} cx={Math.sin(i * 7.3) * 22} cy={-14 - f * Math.max(4, hfl - 18)} r={2 + (i % 3) * 0.7} fill="#fff" stroke={INK} strokeWidth="1.2" opacity={0.95 - f * 0.4} />;
        })}
      </g>
      <g transform={`translate(0 ${-lift})`}>
        <rect x={FX - 18} y={FB - 131} width="36" height="15" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
        <path d={`M${SX - 3.5} ${tipY}V${BULB - 8}L${SX - 22} ${BULB - 40}H${SX + 22}L${SX + 3.5} ${BULB - 8}V${tipY}Z`} fill="#F4FBFF" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        {stemTop > TIP[funnel] + 0.5 && <rect x={SX - 2} y={FB - stemTop} width="4" height={stemTop - TIP[funnel]} fill={LIQ} />}
        {pool > 0.02 && <path d={`M${SX - 3.5} ${BULB - 8}L${SX - 3.5 - 8 * pool} ${BULB - 8 - 14 * pool}H${SX + 3.5 + 8 * pool}L${SX + 3.5} ${BULB - 8}Z`} fill={LIQ} />}
        <Pipe d={tube} />
        {flow && <Flow pts={tubePts} clock={clock.current} color={GAS} />}
      </g>
      <path d={FL_D} transform={`translate(${FX} ${FB})`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {tab === 'make' && running && funnel === 'short' && Array.from({ length: 5 }, (_, i) => {
        const f = frac(clock.current * 0.7 + i / 5); // 没液封：CO₂ 从漏斗口跑掉
        return <circle key={i} cx={SX + Math.sin(i * 2.3) * 8} cy={BULB - 46 - f * 34} r={4 + f * 5} fill={GAS_L} stroke={GAS} strokeWidth="1.5" opacity={1 - f} />;
      })}
      {tab === 'make' && (
        <g transform={`translate(190 ${TUBE_Y})`}>
          <rect x="-8" y={clampOn ? -10 : -17} width="16" height="8" rx="2" fill={clampOn ? VIOLET : '#B8B6C0'} stroke={INK} strokeWidth="2" />
          <rect x="-8" y={clampOn ? 2 : 9} width="16" height="8" rx="2" fill={clampOn ? VIOLET : '#B8B6C0'} stroke={INK} strokeWidth="2" />
          {step !== 'run' && <text x="0" y="34" fontSize="12" textAnchor="middle" fontWeight="700" fill={clampOn ? VIOLET : SUB}>{clampOn ? '止水夹已夹紧' : '止水夹打开'}</text>}
        </g>
      )}
      {tab === 'make' && step === 'seal' && colShown > 20 && (
        <g>
          <line x1={SX - 12} x2={SX + 10} y1={FB - stemTop} y2={FB - stemTop} stroke={BLUE} strokeWidth="2" strokeDasharray="4 3" />
          <text x={SX - 14} y={FB - stemTop + 4} fontSize="12" textAnchor="end" fontWeight="700" fill={BLUE}>水柱 {fmt(colShown / 10, 1)} cm</text>
        </g>
      )}
      {tab === 'make' && acidV.current > 0 && funnel === 'short' && (
        <g>
          <line x1={SX} x2={SX} y1={tipY + 3} y2={FB - hfl - 3} stroke={RED} strokeWidth="2" strokeDasharray="4 3" />
          <text x="142" y={(tipY + FB - hfl) / 2 + 4} fontSize="12" fontWeight="700" fill={RED}>✘ 没液封</text>
        </g>
      )}
      {tab === 'make' && acidV.current > 0 && funnel === 'long' && <text x="158" y={FB - 22} fontSize="12" fontWeight="700" fill={GREEN}>✔ 下端在液面下</text>}
      <text x={SX - 28} y={BULB - 22} fontSize="12" textAnchor="end" fill={SUB}>长颈漏斗</text>
      {tab === 'make' && acidV.current > 0 && <text x={SX + 9} y={FB - 26} fontSize="12" fontWeight="700" fill="#245B86">{ACIDS[acid].name}</text>}
      <text x={FX} y={FB + 24} fontSize="13" textAnchor="middle" fontWeight="700">锥形瓶</text>
    </g>
  );

  /* ---------------- 集气瓶和验满用的木条 ---------------- */
  const REST: [number, number] = [366, 250];
  const drag = useRef<[number, number] | null>(null);
  const t = test.current;
  const m = t ? (t.k < 0.5 ? t.k / 0.5 : t.k < 1.9 ? 1 : clamp(1 - (t.k - 1.9) / 0.5, 0, 1)) : 0;
  const goal: [number, number] = t?.where === 'inside' ? [JX + 4, MOUTH + 96] : [JX + 22, MOUTH - 10];
  const tip: [number, number] = drag.current ?? (t ? [REST[0] + (goal[0] - REST[0]) * m, REST[1] + (goal[1] - REST[1]) * m] : REST);
  const lit = !t || t.out === null || !t.out;
  const grabStick = (e: React.PointerEvent) => {
    if (test.current || inWater) return;
    sfx.tap();
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      drag.current = [clamp(q.x, 10, 400), clamp(q.y, 76, 400)];
      force((k) => k + 1);
    }, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      drag.current = null;
      if (q.y > MOUTH - 46 && q.y < MOUTH + 4 && Math.abs(q.x - JX) < 48) doTest('mouth');
      else if (q.y >= MOUTH + 4 && q.y < JB - 8 && Math.abs(q.x - JX) < 35) doTest('inside');
      force((k) => k + 1);
    });
  };
  const splint = !inWater && tab === 'make' && (
    <g className="handle" onPointerDown={grabStick}>
      <circle cx={tip[0] + 13} cy={tip[1] - 31} r="40" fill="transparent" />
      {full && !last?.out && !t && <circle cx={tip[0] + 13} cy={tip[1] - 31} r="34" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      <line x1={tip[0]} y1={tip[1]} x2={tip[0] + 26} y2={tip[1] - 62} stroke={INK} strokeWidth="7" strokeLinecap="round" />
      <line x1={tip[0]} y1={tip[1]} x2={tip[0] + 26} y2={tip[1] - 62} stroke="#E3B77E" strokeWidth="3.5" strokeLinecap="round" />
      {lit ? <Flame x={tip[0]} y={tip[1] - 1} clock={clock.current} k={5} /> : t && <Smoke x={tip[0]} y={tip[1] - 6} age={t.k - 0.8} />}
      {!t && <text x="376" y="278" fontSize="12" textAnchor="middle" fontWeight="700" fill={SUB}>燃着的木条</text>}
      {!t && <text x="376" y="294" fontSize="11" textAnchor="middle" fill={SUB}>拖到瓶口验满</text>}
    </g>
  );

  /* ---------------- 制取与收集：右侧的步骤清单和曲线 ---------------- */
  type Mark = 'ok' | 'bad' | 'now' | 'todo';
  const rows: [string, string, Mark][] = [
    ['检查气密性', sealed ? '✔ 水柱稳定，气密性良好' : clampOn ? '已夹住导管，从漏斗加水' : '先夹住导管', sealed ? 'ok' : 'now'],
    ['装入固体', !solidIn ? '还没装' : solid === 'marble' ? '✔ 大理石 5 g' : '✘ 碳酸钠粉末：反应太快', !solidIn ? (step === 'load' ? 'now' : 'todo') : solid === 'marble' ? 'ok' : 'bad'],
    ['加入稀盐酸', acidV.current <= 0 ? '还没加' : acid !== 'hcl' ? `✘ 用了${ACIDS[acid].name}` : funnel !== 'long' ? '✘ 漏斗下端没伸入液面' : '✔ 漏斗下端已液封', acidV.current <= 0 ? (solidIn ? 'now' : 'todo') : acid === 'hcl' && funnel === 'long' ? 'ok' : 'bad'],
    ['收集一瓶 CO₂', inWater ? `排水法：已收集 ${fmt(s.wg, 0)} mL` : `瓶口 CO₂ ${pct(mouthX)}%${full ? '，已满' : ''}`, full ? 'ok' : acidV.current > 0 ? 'now' : 'todo'],
    ['验满：燃着的木条放瓶口', !last ? '还没验' : last.where === 'inside' ? '✘ 木条伸进了瓶内' : last.out ? '✔ 木条熄灭，已满' : '✘ 木条没熄灭', !last ? (full ? 'now' : 'todo') : last.where === 'mouth' && last.out ? 'ok' : 'bad'],
  ];
  const checklist = (
    <g transform="translate(414 10)">
      <rect width="394" height="172" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="22" fontSize="14" fontWeight="900">实验步骤</text>
      <text x="382" y="22" fontSize="12" textAnchor="end" fill={SUB}>第 {step === 'seal' ? 1 : step === 'load' ? 2 : 3} 步 / 共 3 步</text>
      {rows.map(([label, status, mk], i) => (
        <g key={i} transform={`translate(0 ${46 + i * 25})`}>
          <circle cx="20" cy="-4" r="9" fill={mk === 'ok' ? GREEN : mk === 'bad' ? RED : mk === 'now' ? YELLOW : '#fff'} stroke={INK} strokeWidth="2" />
          <text x="20" y="0" fontSize="11" textAnchor="middle" fontWeight="900" fill={mk === 'ok' || mk === 'bad' ? '#fff' : INK}>{mk === 'ok' ? '✔' : mk === 'bad' ? '✘' : i + 1}</text>
          <text x="36" y="0" fontSize="13" fontWeight="700">{label}</text>
          <text x="382" y="0" fontSize="12" textAnchor="end" fontWeight={mk === 'now' ? 700 : 400} fill={mk === 'ok' ? GREEN : mk === 'bad' ? RED : mk === 'now' ? INK : SUB}>{status}</text>
        </g>
      ))}
    </g>
  );
  const vmax = nice(Math.max(s.V, 100), [300, 600, 900, 1200]);
  const rmax = nice(Math.max(s.r, 2), [8, 16, 40, 80]);
  const plot = (x0: number, title: string, unit: string, ymax: number, pick: (h: [number, number, number]) => number, color: string, cur: number) => {
    const x1 = x0 + 172, yT = 62, yB = 220;
    const px = (v: number) => x0 + 28 + (v / T_END) * (x1 - x0 - 36);
    const py = (v: number) => yB - (clamp(v, 0, ymax) / ymax) * (yB - yT);
    const d = s.hist.map((h, i) => `${i ? 'L' : 'M'}${px(h[0]).toFixed(1)} ${py(pick(h)).toFixed(1)}`).join('') + `L${px(s.t).toFixed(1)} ${py(cur).toFixed(1)}`;
    return (
      <g>
        <text x={x0 + 28} y={yT - 9} fontSize="12" fontWeight="700">{title}</text>
        <path d={`M${x0 + 28} ${yT}V${yB}H${x1 - 8}`} fill="none" stroke={INK} strokeWidth="1.5" />
        {[0, 0.5, 1].map((f) => <text key={f} x={x0 + 22} y={py(ymax * f) + 4} fontSize="11" textAnchor="end" fill={SUB}>{fmt(ymax * f, 0)}</text>)}
        {[0, 60, 120, 180].map((v) => <text key={v} x={px(v)} y={yB + 14} fontSize="11" textAnchor="middle" fill={SUB}>{v}</text>)}
        <text x={x1 - 8} y={yB + 28} fontSize="11" textAnchor="end" fill={SUB}>t / s</text>
        <path d={d} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={px(s.t)} cy={py(cur)} r="4" fill={color} stroke={INK} strokeWidth="1.5" />
        <text x={x0 + 34} y={yT + 14} fontSize="12" fontWeight="700" fill={color}>{fmt(cur, 1)} {unit}</text>
      </g>
    );
  };
  const charts = (
    <g transform="translate(414 190)">
      <rect width="394" height="258" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="22" fontSize="14" fontWeight="900">CO₂ 的量和产生速率</text>
      <text x="382" y="22" fontSize="12" textAnchor="end" fill={SUB}>已反应 {fmt(s.t, 0)} s / {T_END} s</text>
      {plot(12, '累计 V(CO₂) / mL', 'mL', vmax, (h) => h[1], VIOLET, s.V)}
      {plot(206, '产生速率 r / (mL/s)', 'mL/s', rmax, (h) => h[2], ORANGE, s.r)}
    </g>
  );
  const hud1 = step === 'seal' ? '检查装置的气密性'
    : !solidIn ? '装药品：先固体，后液体'
    : acidV.current <= 0 ? '装药品：先固体，后液体'
    : EQ[`${solid}-${acid}`];
  const hud2 = step === 'seal' ? '夹住导管 → 从长颈漏斗加水 → 漏斗内水柱不下降'
    : !solidIn ? '实验室制 CO₂：大理石（或石灰石）+ 稀盐酸'
    : acidV.current <= 0 ? `${SOLIDS[solid].full}，再从长颈漏斗加酸`
    : `${SOLIDS[solid].full} + ${ACIDS[acid].name}，${method === 'up' ? '向上排空气法' : '排水法'}`;
  const xo = outX(s.fl); // 现在从导管口出来的气体里 CO₂ 占多少
  const stageMake = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="实验室制取并收集二氧化碳">
      <rect width={W} height={H} fill="#FFFDF8" />
      <g transform="translate(14 10)">
        <rect width="392" height="54" rx="6" fill={INK} />
        <text x="12" y="23" fontSize="15" fontWeight="900" fill="#fff">{hud1}</text>
        <text x="12" y="44" fontSize="12" fill={YELLOW}>{hud2}</text>
      </g>
      <rect x="14" y={FB + 1} width="392" height="9" rx="2" fill="#E9E2D4" stroke={INK} strokeWidth="2.5" />
      {inWater && (
        <g>
          <rect x={TROUGH.x + 2} y={TROUGH.water} width={TROUGH.w - 4} height={JB - TROUGH.water - 2} fill="#BFE6FF" />
          <path d={`M${TROUGH.x} ${TROUGH.y}V${JB}H${TROUGH.x + TROUGH.w}V${TROUGH.y}`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
          <text x={TROUGH.x + TROUGH.w - 8} y={JB - 8} fontSize="12" textAnchor="end" fill="#245B86">水槽</text>
        </g>
      )}
      {inWater
        ? <Jar x={moved ? 324 : 252} y={WJ.mouth} gasFrac={s.wg / JAR_V} gasX={s.wg > 1 ? s.wx / s.wg : 0} />
        : <Jar x={JX} y={MOUTH} layers={s.jar} plate={capped} flip />}
      {generator}
      {inWater && running && s.r > 0.05 && Array.from({ length: 6 }, (_, i) => {
        const top = moved ? WJ.top + 126 * (s.wg / JAR_V) + 4 : TROUGH.water;
        const f = frac(clock.current * 0.9 + i / 6);
        return <circle key={i} cx={JX + Math.sin(i * 3 + clock.current * 4) * 4} cy={370 - f * (370 - top)} r={2.5 + (i % 3)} fill="#fff" stroke={INK} strokeWidth="1.3" opacity={0.95 - f * 0.4} />;
      })}
      {inWater && !moved && running && (
        <g textAnchor="middle" fontSize="12" fontWeight="700">
          <text x="364" y="268" fill={xo > 0.9 ? GREEN : ORANGE}>冒出气体里 CO₂ {pct(xo)}%</text>
          <text x="364" y="286" fill={SUB}>气泡连续均匀后</text>
          <text x="364" y="302" fill={SUB}>再把集气瓶移过来</text>
        </g>
      )}
      {tab === 'make' && method === 'up' && running && s.over > 0 && Array.from({ length: 4 }, (_, i) => {
        const f = frac(clock.current * 0.6 + i / 4); // 满了以后，多余的 CO₂ 从瓶口逸出
        return <circle key={i} cx={JX - 24 + i * 16} cy={MOUTH - 8 - f * 30} r={3 + f * 5} fill={GAS_L} stroke={GAS} strokeWidth="1.2" opacity={1 - f} />;
      })}
      {!inWater && jarAt(s.jar, 0.12) > 0.5 && <text x={JX} y={JB - 14} fontSize="13" textAnchor="middle" fontWeight="900" fill={GAS} {...halo}>CO₂</text>}
      {!inWater && mouthX < 0.5 && acidV.current > 0 && <text x={JX} y={MOUTH + 46} fontSize="12" textAnchor="middle" fill={SUB}>空气</text>}
      {splint}
      <text x={JX} y={FB + 24} fontSize="13" textAnchor="middle" fontWeight="700">{inWater ? '集气瓶（装满水，倒立）' : '集气瓶'}</text>
      {checklist}
      {charts}
    </svg>
  );

  /* ---------------- 性质实验 ---------------- */
  const turb = 1 - Math.exp(-p.lime / 3.2); // 石灰水的浑浊程度
  const litK = (1 - Math.exp(-p.lit / 2)) * Math.exp(-p.heat / 2.2); // 石蕊有多红
  const litName = litK < 0.08 ? '紫色' : litK < 0.5 ? '紫红色' : '红色';
  const botF = 1 - Math.exp(-p.fill / 1.6); // 瓶里 CO₂ 排走空气的比例
  const crush = 1 - Math.exp(-p.shake / 1.1);
  const pNow = 1 - (1 - P_END) * crush; // 瓶内气压 atm
  const pin = (1 - pNow) * 40;
  const lv = pourLevel(p.pour);
  const mv = p.pour <= 0 ? 0 : p.pour < 1 ? p.pour : p.pour < 5.5 ? 1 : clamp(1 - (p.pour - 5.5), 0, 1); // 集气瓶移到烧杯口并倾斜
  const jarK = clamp(1 - p.pour / 5.5, 0, 1); // 集气瓶里还剩多少 CO₂
  const lab = (x: number, text: string) => <text x={x} y={FB + 24} fontSize="13" textAnchor="middle" fontWeight="700">{text}</text>;
  const beaker = (
    <g>
      <rect x={BEK.x + 3} y={JB - lv * (BEK.h - 3)} width={BEK.w - 6} height={lv * (BEK.h - 3)} fill={GAS_L} />
      <rect x="618" y="364" width="59" height="40" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <rect x="577" y="360" width="16" height="44" rx="2" fill="#FFF4D6" stroke={INK} strokeWidth="2.5" />
      <line x1="585" x2="585" y1="360" y2="353" stroke={INK} strokeWidth="2" />
      <rect x="630" y="320" width="16" height="44" rx="2" fill="#FFF4D6" stroke={INK} strokeWidth="2.5" />
      <line x1="638" x2="638" y1="320" y2="313" stroke={INK} strokeWidth="2" />
      {p.lo ? <Smoke x={585} y={348} age={p.pour - p.lo} /> : <Flame x={585} y={354} clock={clock.current} k={1} />}
      {p.hi ? <Smoke x={638} y={308} age={p.pour - p.hi} /> : <Flame x={638} y={314} clock={clock.current} k={2} />}
      {p.pour > 0.6 && p.pour < 5.5 && <rect x={BEK.x + 3} y={BEK.y} width="12" height={Math.max(0, JB - lv * (BEK.h - 3) - BEK.y)} fill={GAS_L} opacity="0.85" />}
      <path d={`M${BEK.x} ${BEK.y}V${JB}H${BEK.x + BEK.w}V${BEK.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      {p.pour > 0.6 && p.pour < 5.5 && <text x={BEK.x + 20} y={BEK.y + 22} fontSize="12" fontWeight="700" fill={GAS}>CO₂ 沿内壁流下</text>}
      {lv > 0.2 && <text x={BEK.x + 16} y={JB - 10} fontSize="13" fontWeight="900" fill={GAS}>CO₂</text>}
      {lab(585, '下层蜡烛')}{lab(648, '上层蜡烛')}
    </g>
  );
  const tubeLime = (
    <g>
      <path d={`M${TTX - 17} 330V386A17 17 0 0 0 ${TTX + 17} 386V330Z`} fill={mix('#EAF5FB', '#F1F0EA', turb)} />
      {Array.from({ length: Math.round(turb * 18) }, (_, i) => <circle key={i} cx={TTX + Math.sin(i * 4.1) * 13} cy={338 + ((i * 17) % 52)} r="1.7" fill="#CFCBC0" />)}
      {p.gas === 'lime' && Array.from({ length: 6 }, (_, i) => {
        const f = frac(clock.current * 0.8 + i / 6);
        return <circle key={i} cx={TTX + Math.sin(i * 2.7 + clock.current * 3) * 4} cy={385 - f * 54} r={2 + (i % 3) * 0.8} fill="#fff" stroke={INK} strokeWidth="1.2" opacity={0.95 - f * 0.3} />;
      })}
      <path d={`M${TTX - 19} 236V386A19 19 0 0 0 ${TTX + 19} 386V236`} fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <text x={TTX + 40} y="372" fontSize="15" fontWeight="900" fill={turb > 0.4 ? INK : SUB}>{turb < 0.05 ? '澄清' : turb < 0.4 ? '微浑浊' : turb < 0.8 ? '浑浊' : '很浑浊'}</text>
      <text x={TTX + 40} y="392" fontSize="12" fill={SUB}>浑浊程度 {pct(turb)}%</text>
      {lab(TTX, '澄清石灰水')}
    </g>
  );
  const tubeLitmus = (
    <g>
      <rect x="618" y="400" width="76" height="8" rx="2" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <rect x="652" y="196" width="7" height="206" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <rect x="580" y="247" width="74" height="6" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <path d={`M${TTX - 17} 282V318A17 17 0 0 0 ${TTX + 17} 318V282Z`} fill={mix('#8E5BD9', '#E2392B', litK)} />
      {p.gas === 'litmus' && Array.from({ length: 5 }, (_, i) => {
        const f = frac(clock.current * 0.8 + i / 5);
        return <circle key={i} cx={TTX + Math.sin(i * 2.7 + clock.current * 3) * 4} cy={322 - f * 39} r={2 + (i % 3) * 0.8} fill="#fff" stroke={INK} strokeWidth="1.2" opacity={0.95 - f * 0.3} />;
      })}
      {p.heat > 0 && p.heat < HEAT_END && Array.from({ length: 6 }, (_, i) => {
        const f = frac(clock.current * 0.7 + i / 6); // 加热：H₂CO₃ 分解，CO₂ 从溶液里逸出
        return <circle key={i} cx={TTX + Math.sin(i * 5.1) * 11} cy={300 - f * 92} r={1.8 + (i % 3) * 0.7} fill="#fff" stroke={INK} strokeWidth="1.1" opacity={1 - f * 0.7} />;
      })}
      <path d={`M${TTX - 19} 204V318A19 19 0 0 0 ${TTX + 19} 318V204`} fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <path d={`M${TTX - 26} ${FB}H${TTX + 26}L${TTX + 15} 372H${TTX - 15}Z`} fill="#DDE8F0" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x={TTX - 4} y="361" width="8" height="11" fill="#fff" stroke={INK} strokeWidth="2" />
      {p.heat > 0 && p.heat < HEAT_END && <Flame x={TTX} y={363} s={1.2} clock={clock.current} k={7} blue />}
      <text x={TTX + 40} y="300" fontSize="15" fontWeight="900" fill={litK > 0.5 ? RED : '#6B3FB8'}>{litName}</text>
      <text x={TTX + 44} y="388" fontSize="12" fill={SUB}>酒精灯</text>
      {lab(TTX, '紫色石蕊溶液')}
    </g>
  );
  const bottle = (
    <g transform={`translate(${p.shake > 0 && p.shake < 1.3 ? Math.sin(clock.current * 34) * 3 : 0} 0)`}>
      <clipPath id="carbon-bottle"><path d={BOT_D(pin)} /></clipPath>
      <g clipPath="url(#carbon-bottle)">
        <rect x="515" y="256" width="90" height="148" fill="#F6F3EC" />
        <rect x="515" y={JB - 148 * botF} width="90" height={148 * botF} fill={GAS_L} />
        <rect x="515" y={JB - 49 * p.water} width="90" height={49 * p.water} fill="#BFE6FF" />
      </g>
      <path d={BOT_D(pin)} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {p.cap && <rect x="543" y="210" width="34" height="11" rx="2" fill={BLUE} stroke={INK} strokeWidth="2.5" />}
      <text x={TTX + 62} y="322" fontSize="12" fontWeight="700" fill={SUB}>瓶内气压</text>
      <text x={TTX + 62} y="346" fontSize="20" fontFamily="var(--num)" fontWeight="900" fill={pNow < 0.95 ? RED : INK}>{pNow.toFixed(2)} atm</text>
      <text x={TTX + 62} y="366" fontSize="12" fill={SUB}>CO₂ 排走空气 {pct(botF)}%</text>
      {lab(TTX, '软塑料瓶（500 mL）')}
    </g>
  );
  const HUD: Record<Prop, [string, string]> = {
    candle: ['性质①：CO₂ 倒入阶梯蜡烛的烧杯', 'CO₂ 密度比空气大，不燃烧也不支持燃烧'],
    lime: ['性质②：CO₂ 通入澄清石灰水', 'Ca(OH)₂ + CO₂ = CaCO₃↓ + H₂O'],
    litmus: ['性质③：CO₂ 通入紫色石蕊溶液，再加热', 'CO₂ + H₂O = H₂CO₃　　H₂CO₃ = H₂O + CO₂↑（加热）'],
    bottle: ['性质④：软塑料瓶里加水、拧紧、振荡', 'CO₂ 能溶于水：瓶内气压减小，瓶子变瘪'],
  };
  const infoLines: Record<Prop, string[]> = {
    candle: ['集气瓶口紧挨烧杯口，沿内壁慢慢倾倒', '现象：下层蜡烛先熄灭，上层蜡烛后熄灭', '结论：CO₂ 密度比空气大；不燃烧也不支持燃烧'],
    lime: ['把导管通入澄清石灰水，再通入 CO₂', '现象：澄清石灰水变浑浊（白色碳酸钙沉淀）', '用途：检验气体是不是 CO₂'],
    litmus: ['CO₂ + H₂O = H₂CO₃，碳酸使紫色石蕊变红', '加热：H₂CO₃ = H₂O + CO₂↑，红色又变回紫色', '说明：使石蕊变红的是碳酸，不是 CO₂ 本身'],
    bottle: ['先通 CO₂ 排尽瓶内空气，再加约 1/3 的水', '拧紧瓶盖后振荡：CO₂ 溶于水，气压减小', '现象：瓶子变瘪（大气压把瓶壁压进去）'],
  };
  const infoLive = !genOk ? ''
    : prop === 'candle' ? `CO₂ 层高度 ${pct(lv / 0.82)}% · 下层：${p.lo ? '已熄灭' : '燃着'} · 上层：${p.hi ? '已熄灭' : '燃着'}`
    : prop === 'lime' ? `已通入 ${fmt(p.lime, 1)} s · 浑浊程度 ${pct(turb)}%`
    : prop === 'litmus' ? `已通入 ${fmt(p.lit, 1)} s · 已加热 ${fmt(p.heat, 1)} s · 溶液：${litName}`
    : `瓶内气压 ${pNow.toFixed(2)} atm（1 atm = 101 kPa）· 水 ${fmt(p.water * BOT_WATER, 0)} mL`;
  const propsJar: Layer[] = prop === 'candle' && p.pour > 0
    ? [{ v: JAR_V * (1 - jarK), x: 0 }, { v: JAR_V * jarK, x: 1 }]
    : method === 'water' ? [{ v: JAR_V, x: mouthX }] : s.jar;
  const stageProps = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="二氧化碳的性质实验">
      <rect width={W} height={H} fill="#FFFDF8" />
      <g transform="translate(14 10)">
        <rect width="392" height="54" rx="6" fill={INK} />
        <text x="12" y="23" fontSize="15" fontWeight="900" fill="#fff">{HUD[prop][0]}</text>
        <text x="12" y="44" fontSize="12" fill={YELLOW}>{HUD[prop][1]}</text>
      </g>
      <rect x="14" y={FB + 1} width="792" height="9" rx="2" fill="#E9E2D4" stroke={INK} strokeWidth="2.5" />
      {prop === 'candle' && beaker}
      {prop === 'lime' && tubeLime}
      {prop === 'litmus' && tubeLitmus}
      {prop === 'bottle' && bottle}
      <g transform={`translate(${JX + 240 * mv} ${MOUTH - 24 * mv}) rotate(${110 * mv})`}>
        <Jar x={0} y={0} layers={propsJar} plate={prop === 'candle' ? mv === 0 : true} flip />
      </g>
      {generator}
      <text x={JX} y={FB + 24} fontSize="13" textAnchor="middle" fontWeight="700">集气瓶（已验满）</text>
      <g transform="translate(414 10)">
        <rect width="394" height="110" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {genOk ? (
          <>
            <text x="12" y="22" fontSize="14" fontWeight="900">操作要点</text>
            {infoLines[prop].map((ln, i) => <text key={i} x="12" y={44 + i * 19} fontSize="12.5" fill={INK}>{ln}</text>)}
            <text x="12" y="102" fontSize="12" fontWeight="700" fill={BLUE}>{infoLive}</text>
          </>
        ) : (
          <>
            <text x="12" y="22" fontSize="14" fontWeight="900" fill={RED}>发生装置还没配好</text>
            <text x="12" y="46" fontSize="12.5">需要大理石 + 稀盐酸，长颈漏斗下端伸入液面以下，</text>
            <text x="12" y="66" fontSize="12.5">并完成气密性检查和加酸。</text>
            <text x="12" y="92" fontSize="12.5" fontWeight="700" fill={BLUE}>请先回到「制取与收集」完成，再做性质实验。</text>
          </>
        )}
      </g>
    </svg>
  );

  /* ---------------- 老师的话：每一步、每个状态都换一句 ---------------- */
  const eq = EQ[`${solid}-${acid}`];
  const guideProps = (): Talk => {
    if (!genOk) return { text: <>发生装置还没配好：要用大理石和稀盐酸、长颈漏斗下端伸入液面以下，并完成气密性检查和加酸。先回「制取与收集」完成，再做性质实验。</>, mood: 'oops' };
    if (prop === 'candle') {
      if (p.pour <= 0) return { text: full
        ? <>取一瓶收集满的 CO₂，<b>瓶口紧挨烧杯口，沿烧杯内壁慢慢倾倒</b>。烧杯里两支燃着的蜡烛一高一低。点「倾倒 CO₂」，看哪支先灭。</>
        : <>这个实验要用一瓶收集满的 CO₂。先回「制取与收集」收集满一瓶（瓶口 CO₂ 达到 90% 以上）。</>, mood: full ? 'happy' : 'think' };
      if (!p.hi) return { text: <>CO₂ 沿烧杯内壁流到杯底，<b>先聚集在下部</b>。CO₂ 层升到 {pct(lv / 0.82)}%。{p.lo ? '下层蜡烛的火焰先被 CO₂ 淹没，熄灭了；' : ''}上层的还在烧。</>, mood: 'wow' };
      return { text: <><b>下层蜡烛先熄灭，上层蜡烛后熄灭</b>。CO₂ 密度比空气大（标准状况下约 {RHO} g/L，空气约 1.29 g/L），沉在下部；它<b>不燃烧也不支持燃烧</b>，所以能用来灭火。</>, mood: 'wow' };
    }
    if (prop === 'lime') {
      if (p.gas === 'lime') return { text: <>CO₂ 通入澄清石灰水：<b>Ca(OH)₂ + CO₂ = CaCO₃↓ + H₂O</b>。白色碳酸钙固体越来越多，石灰水浑浊程度 {pct(turb)}%。</>, mood: 'wow' };
      if (turb > 0.05) return { text: <>澄清石灰水变<b>浑浊</b>了（浑浊程度 {pct(turb)}%），生成了不溶于水的白色 CaCO₃。这个反应常用来<b>检验 CO₂</b>。</>, mood: 'wow' };
      return { text: <>把导管通入澄清石灰水，点「通入 CO₂」，观察石灰水有什么变化。</>, mood: 'happy' };
    }
    if (prop === 'litmus') {
      if (p.gas === 'litmus') return { text: <>CO₂ 通入紫色石蕊溶液：<b>CO₂ + H₂O = H₂CO₃</b>，生成的碳酸使紫色石蕊变<b>红</b>。注意：使石蕊变红的是碳酸，不是 CO₂ 本身。</>, mood: 'wow' };
      if (p.heat > 0 && p.heat < HEAT_END) return { text: <>加热：碳酸不稳定，<b>H₂CO₃ = H₂O + CO₂↑</b>，CO₂ 从溶液里逸出，溶液的红色慢慢褪去……</>, mood: 'think' };
      if (p.lit >= LIT_END && p.heat >= HEAT_END) return { text: <>溶液又变回<b>紫色</b>了：碳酸受热分解，CO₂ 逸出，溶液不再显酸性。</>, mood: 'wow' };
      if (p.lit > 0) return { text: <>石蕊溶液变红了。现在点「停止通气并加热」，看看红色会不会褪去。</>, mood: 'think' };
      return { text: <>把导管通入紫色石蕊溶液，点「通入 CO₂」；变红以后再加热。</>, mood: 'happy' };
    }
    if (p.shake > 0) return { text: p.shake < SHAKE_END
      ? <>振荡！CO₂ 不断溶于水：瓶内气压降到 {pNow.toFixed(2)} atm，外面的空气压强（约 1 atm）把瓶壁压了进去。</>
      : <>瓶子<b>变瘪</b>了：{BOT_WATER} mL 水约能溶解 {fmt(K_SOL * BOT_WATER, 0)} mL CO₂（20 °C 时 1 体积水约溶 {K_SOL} 体积），瓶内气压降到约 <b>{P_END.toFixed(2)} atm</b>。这说明 <b>CO₂ 能溶于水</b>。</>, mood: 'wow' };
    if (p.cap) return { text: <>瓶盖拧紧了。现在点「振荡」，看瓶子会怎样。</>, mood: 'think' };
    if (p.water >= 1) return { text: <>加了约 {BOT_WATER} mL 水（瓶容积的 1/3）。点「拧紧瓶盖」。</>, mood: 'think' };
    if (p.water > 0) return { text: <>正在往瓶里加水……</>, mood: 'think' };
    if (p.fill >= 4) return { text: <>瓶里的空气已被 CO₂ 排走（{pct(botF)}%）。点「加入约 1/3 的水」。</>, mood: 'happy' };
    if (p.gas === 'bottle') return { text: <>CO₂ 从导管进入瓶底，把空气向上排出。已排走 {pct(botF)}% 的空气。</>, mood: 'think' };
    return { text: <>软塑料瓶（500 mL）。先通入 CO₂ 排尽瓶里的空气，再加水、拧紧瓶盖、振荡。</>, mood: 'happy' };
  };
  const guide = (): Talk => {
    if (tab === 'props') return guideProps();
    if (step === 'seal') {
      if (sl.pour) return { text: <>水顺着长颈漏斗流进锥形瓶，瓶里的空气被压缩。{tgt > 20 ? <>注意看漏斗颈：水面升到了 <b>{fmt(sl.col / 10, 1)} cm</b> 高。</> : '可是漏斗颈里的水面没有升高——瓶里的空气有地方跑。'}</>, mood: 'think' };
      if (sl.leak) return { text: funnel === 'short'
        ? <>水加进去了，漏斗颈里却<b>没有形成水柱</b>：长颈漏斗下端没有伸入液面以下，瓶里的空气从漏斗口跑掉了。检查气密性时漏斗下端要伸到接近瓶底。请把漏斗改成「伸入液面以下」，再夹紧导管加水。</>
        : <>水加进去了，漏斗颈里却<b>没有形成水柱</b>：导管没有夹住，瓶里的空气从导管口跑掉了。请先点「夹紧止水夹」，再从长颈漏斗加水。</>, mood: 'oops' };
      if (tgt > 20 && sl.col > 20) return { text: <>漏斗颈里形成了一段 <b>{fmt(sl.col / 10, 1)} cm</b> 高的水柱。盯住它：已经保持 {fmt(sl.hold, 1)} s，没有下降，说明装置<b>气密性良好</b>。</>, mood: 'think' };
      return { text: <>第一步：<b>检查气密性</b>。先点「夹紧止水夹」夹住导管，再点「从长颈漏斗加水」。如果装置不漏气，漏斗颈里会形成一段<b>稳定的水柱</b>，不下降。</>, mood: 'happy' };
    }
    if (!solidIn) return { text: <>气密性良好 ✔。第二步：<b>装药品</b>。实验室制 CO₂ 用<b>大理石（或石灰石）和稀盐酸</b>。先选固体，再点「装入固体」——记住：<b>先加固体，后加液体</b>。{solid === 'soda' ? '（你选的是碳酸钠粉末，也可以试试看会发生什么。）' : ''}</>, mood: 'happy' };
    if (acidV.current <= 0) {
      if (solid === 'soda') return { text: <>你装的是碳酸钠粉末。它和稀盐酸反应<b>太快</b>，气体一下子涌出来，来不及收集，所以实验室制 CO₂ 用大理石块而不用碳酸钠粉末。可以继续加酸看看，也可以点「重做」换回大理石。</>, mood: 'oops' };
      return { text: <>大理石装好了（5 g，含 CaCO₃ 80%）。现在<b>打开止水夹</b>，选好酸，从长颈漏斗加进去。加酸前确认：长颈漏斗下端要<b>伸入液面以下</b>，形成液封。</>, mood: 'happy' };
    }
    if (acidV.current < ACID_ML) return { text: <>{ACIDS[acid].name}正顺着长颈漏斗流进锥形瓶，浸没大理石，反应开始：<b>{eq}</b>。</>, mood: 'think' };
    if (funnel === 'short') return { text: <>长颈漏斗下端<b>没有伸入液面以下</b>，没有液封！生成的 CO₂ 大部分从漏斗口逸出（已逸出 {fmt(s.esc, 0)} mL），进集气瓶的只有 {fmt(s.V - s.esc, 0)} mL，收集得很慢。正确做法：漏斗下端要伸到液面以下。</>, mood: 'oops' };
    if (solid === 'soda') return { text: <>碳酸钠粉末和{ACIDS[acid].name}反应<b>太快</b>了：速率 {fmt(s.r, 0)} mL/s，约是大理石的 {fmt(s.r / 6 / ACIDS[acid].k, 0)} 倍，气体来不及收集就逸散到空气中。实验室制 CO₂ 应该用<b>大理石块</b>。</>, mood: 'oops' };
    if (acid === 'h2so4') return { text: <>稀硫酸和大理石反应生成<b>微溶的 CaSO₄</b>，覆盖在大理石表面（已覆盖 {pct(s.cover)}%），反应越来越慢：速率从开始的 {fmt(6 * ACIDS.h2so4.k, 1)} mL/s 降到 {fmt(s.r, 2)} mL/s，很快停止。所以制 CO₂ 要用<b>稀盐酸</b>，不能用稀硫酸。</>, mood: 'oops' };
    if (acid === 'conc') return { text: <>浓盐酸有挥发性，制得的 CO₂ 里混有 <b>HCl 气体</b>（约 {pct(s.hcl / Math.max(1, s.V))}%），不纯。应该用<b>稀盐酸</b>。</>, mood: 'oops' };
    if (inWater) {
      if (!moved) return { text: <>排水法：集气瓶装满水倒立在水槽里。现在导管口冒出的气体里 CO₂ 占 {pct(xo)}%——开始时锥形瓶里是空气，要先让它排掉。<b>气泡连续均匀冒出</b>（CO₂ 接近 100%）时，再把集气瓶移到导管口。排水法也能收集 CO₂，但 CO₂ 能溶于水，通常不用。</>, mood: xo > 0.9 ? 'happy' : 'think' };
      if (s.wg < JAR_V - 0.5) return { text: <>集气瓶里已收集 {fmt(s.wg, 0)} mL 气体，其中 CO₂ 占 {pct(wX)}%（约四分之一的 CO₂ 溶进了水里）。{wX < 0.9 ? '移得太早了，瓶里混有不少空气。' : ''}等水被完全排出，就盖上玻璃片取出。</>, mood: wX < 0.9 ? 'oops' : 'think' };
      return { text: <>集气瓶里的水已经排完，收集满了。点「盖上玻璃片，取出正放」，再用燃着的木条在瓶口验满。</>, mood: 'wow' };
    }
    if (last && last.where === 'inside') return { text: last.out
      ? <>木条在瓶内熄灭了（此处 CO₂ 约 {pct(last.x)}%），但这<b>不能说明已满</b>：CO₂ 密度大，先聚集在瓶的下部，木条伸进去就会熄灭。验满要把燃着的木条放在<b>瓶口</b>。</>
      : <>木条伸进瓶内还燃着：这里的 CO₂ 只有 {pct(last.x)}%，还很少。验满要把燃着的木条放在<b>瓶口</b>。</>, mood: 'oops' };
    if (last && last.where === 'mouth' && !last.out) return { text: <>木条在瓶口<b>没有熄灭</b>：瓶口的 CO₂ 只有 {pct(last.x)}%，说明还没收集满。继续通气，等集气瓶里的空气被完全排出再验。</>, mood: 'think' };
    if (full && !last?.out) return { text: <>集气瓶里的空气已被排尽：瓶口 CO₂ 达到 <b>{pct(mouthX)}%</b>。现在把<b>燃着的木条放在瓶口</b>验满（拖动木条，或点下面的按钮）。</>, mood: 'wow' };
    if (last?.out) return { text: <>木条在瓶口熄灭，说明集气瓶里已<b>收集满 CO₂</b>（瓶口 CO₂ {pct(last.x)}%）。{genOk ? '制取完成！点「性质实验」继续。' : '不过这次用的药品或装置有问题（见上方），严格说不算成功。'}</>, mood: genOk ? 'wow' : 'think' };
    return { text: <>CO₂ 从导管进入集气瓶<b>底部</b>，把空气从瓶口向上排出（向上排空气法）。已产生 <b>{fmt(s.V, 0)} mL</b>（约 {fmt((s.V / 1000) * RHO, 2)} g），速率 {fmt(s.r, 1)} mL/s；瓶口 CO₂ {pct(mouthX)}%。</>, mood: 'happy' };
  };
  const summary: Talk | null = tasks[0].done && tasks[1].done && tasks[2].done && !note
    ? { text: <>小结：实验室用<b>大理石和稀盐酸</b>制 CO₂：CaCO₃ + 2HCl = CaCl₂ + H₂O + CO₂↑，用<b>向上排空气法</b>收集，燃着的木条放在瓶口验满。CO₂ 密度比空气大、不燃烧也不支持燃烧（灭火），能使澄清石灰水变浑浊（检验），溶于水生成碳酸（使石蕊变红）。</>, mood: 'wow' }
    : null;
  const talk = note ?? summary ?? guide();

  const turbName = turb < 0.05 ? '澄清' : turb < 0.4 ? '微浑浊' : turb < 0.8 ? '浑浊' : '很浑浊';
  return (
    <ItemShell
      id="carbon"
      stage={tab === 'make' ? stageMake : stageProps}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={tab} onChange={go} options={[['make', '制取与收集'], ['props', '性质实验']]} />
          {tab === 'make' ? (
            <>
              {step !== 'run' && <button type="button" className={`btn sm ${clampOn ? '' : 'sun'}`} onClick={toggleClamp}>{clampOn ? '打开止水夹' : '夹紧止水夹'}</button>}
              {step === 'seal' && <button type="button" className={`btn sm ${clampOn && !sl.pour ? 'sun' : ''}`} onClick={addWater} disabled={sealed || sl.pour}>从长颈漏斗加水</button>}
              {step !== 'seal' && !solidIn && <Seg value={solid} onChange={setSolid} options={[['marble', '大理石'], ['soda', '碳酸钠粉末']]} />}
              {step !== 'seal' && !solidIn && <button type="button" className="btn sm sun" onClick={loadSolid}>装入固体</button>}
              {step !== 'seal' && acidV.current <= 0 && <Seg value={acid} onChange={setAcid} options={[['hcl', '稀盐酸'], ['h2so4', '稀硫酸'], ['conc', '浓盐酸']]} />}
              {step !== 'seal' && acidV.current <= 0 && <button type="button" className={`btn sm ${solidIn ? 'sun' : ''}`} onClick={addAcid} disabled={!solidIn}>从长颈漏斗加酸</button>}
              {step !== 'seal' && acidV.current <= 0 && <Seg value={funnel} onChange={setFunnel} options={[['long', '漏斗下端伸入液面以下'], ['short', '漏斗下端没伸入（错误）']]} />}
              {step === 'run' && <Seg value={method} onChange={changeMethod} options={[['up', '向上排空气法'], ['water', '排水法']]} />}
              {step === 'run' && inWater && !moved && <button type="button" className={`btn sm ${xo > 0.9 ? 'sun' : ''}`} onClick={() => { setMoved(true); sfx.splash(); setNote(null); }}>把集气瓶移到导管口</button>}
              {step === 'run' && <button type="button" className={`btn sm ${full && !capped && !inWater ? 'sun' : ''}`} onClick={capJar}>{inWater ? '盖上玻璃片，取出正放' : capped ? '取下玻璃片' : '盖上玻璃片'}</button>}
              {step === 'run' && !inWater && <button type="button" className={`btn sm ${full && !last?.out ? 'sun' : ''}`} onClick={() => doTest('mouth')}>木条放瓶口验满</button>}
              {step === 'run' && !inWater && <button type="button" className="btn sm" onClick={() => doTest('inside')}>木条伸进瓶内</button>}
              <button type="button" className="btn sm ghost" onClick={resetAll}>重做</button>
            </>
          ) : (
            <>
              <Seg value={prop} onChange={(v) => { setProp(v); setNote(null); }} options={[['candle', '① 阶梯蜡烛'], ['lime', '② 澄清石灰水'], ['litmus', '③ 紫色石蕊'], ['bottle', '④ 软塑料瓶']]} />
              {prop === 'candle' && <button type="button" className="btn sm sun" onClick={p.pour > 0 ? relight : pour}>{p.pour > 0 ? '重新点燃蜡烛' : '倾倒 CO₂'}</button>}
              {prop === 'lime' && <button type="button" className={`btn sm ${p.gas === 'lime' ? '' : 'sun'}`} onClick={() => gasTo('lime')} disabled={p.gas === 'lime'}>通入 CO₂</button>}
              {prop === 'litmus' && p.lit < LIT_END && <button type="button" className={`btn sm ${p.gas === 'litmus' ? '' : 'sun'}`} onClick={() => gasTo('litmus')} disabled={p.gas === 'litmus'}>通入 CO₂</button>}
              {prop === 'litmus' && p.lit >= LIT_END && p.heat <= 0 && <button type="button" className="btn sm sun" onClick={heat}>停止通气并加热</button>}
              {prop === 'litmus' && p.heat >= HEAT_END && <button type="button" className="btn sm" onClick={() => { p.lit = 0; p.heat = 0; sfx.pop(); setNote(null); kick(); }}>重做这个实验</button>}
              {prop === 'bottle' && p.fill < FILL_END && <button type="button" className={`btn sm ${p.gas === 'bottle' ? '' : 'sun'}`} onClick={() => gasTo('bottle')} disabled={p.gas === 'bottle'}>通入 CO₂ 排尽空气</button>}
              {prop === 'bottle' && p.fill >= 4 && p.water <= 0 && <button type="button" className="btn sm sun" onClick={addBottleWater}>加入约 1/3 的水</button>}
              {prop === 'bottle' && p.water >= 1 && !p.cap && <button type="button" className="btn sm sun" onClick={capBottle}>拧紧瓶盖</button>}
              {prop === 'bottle' && p.cap && p.shake <= 0 && <button type="button" className="btn sm sun" onClick={shake}>振荡</button>}
              {prop === 'bottle' && p.shake >= SHAKE_END && <button type="button" className="btn sm" onClick={() => { p.fill = 0; p.water = 0; p.cap = false; p.shake = 0; sfx.pop(); setNote(null); kick(); }}>换一瓶再做</button>}
            </>
          )}
        </>
      }
      readout={
        tab === 'make'
          ? <Readout items={[
            ['已产生 CO₂', `${fmt(s.V, 0)} mL`],
            ['集气瓶 CO₂（平均）', `${pct(method === 'water' ? wX : jarAvg(s.jar))}%`],
            ['产生速率', `${fmt(s.r, 1)} mL/s`],
            ['瓶口 CO₂ 体积分数', `${pct(mouthX)}%`],
          ]} />
          : <Readout items={[
            ['下层蜡烛', p.lo ? '已熄灭' : '燃着'],
            ['上层蜡烛', p.hi ? '已熄灭' : '燃着'],
            ['石灰水 / 石蕊', `${turbName} / ${litName}`],
            ['瓶内气压', `${pNow.toFixed(2)} atm`],
          ]} />
      }
      side={
        <Problem
          q="25 g 含 CaCO₃ 80% 的大理石与足量稀盐酸反应（杂质不反应）：CaCO₃ + 2HCl = CaCl₂ + H₂O + CO₂↑。（1）大理石中 CaCO₃ 的质量是多少？（2）生成 CO₂ 的质量是多少？（相对原子质量 Ca 40，C 12，O 16）"
          fields={[{ label: '（1）CaCO₃', answer: 20, unit: 'g' }, { label: '（2）CO₂', answer: 8.8, unit: 'g' }]}
          hint="先算出纯 CaCO₃ 的质量，再除以 100 得到物质的量；1 mol CaCO₃ 生成 1 mol CO₂（44 g）。"
          solution={<p>（1）m(CaCO₃) = 25 g × 80% = 20 g。（2）n(CaCO₃) = 20 ÷ 100 = 0.2 mol，由方程式可知 n(CO₂) = n(CaCO₃) = 0.2 mol，m(CO₂) = 0.2 × 44 = 8.8 g。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

/* ---------------- 画图用的小部件 ---------------- */
const TTX = 560; // 性质实验里试管、塑料瓶所在的 x
const GAS_L = '#CFC4F8'; // 画面上 CO₂ 的颜色（它本身是无色的）
const AIR = '#F6F3EC';
const WATER = '#BFE6FF';
const JAR_D = 'M-22 0V-24H-35V-144Q-35 -150 -29 -150H29Q35 -150 35 -144V-24H22V0';
const BOT_D = (pin: number) => `M545 228L515 256Q${515 + pin * 1.6} 330 ${515 + pin * 0.4} 404H${605 - pin * 0.4}Q${605 - pin * 1.6} 330 605 256L575 228Z`;

/** 沿折线流动的小圆点，表示气体的流向。 */
function Flow({ pts, clock, color }: { pts: [number, number][]; clock: number; color: string }) {
  const segs = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
  const len = segs.reduce((a, b) => a + b, 0), n = Math.max(3, Math.round(len / 30));
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        let d = frac(clock * 0.5 + i / n) * len, k = 0;
        while (k < segs.length - 1 && d > segs[k]) { d -= segs[k]; k++; }
        const [x0, y0] = pts[k], [x1, y1] = pts[k + 1], f = Math.min(1, d / segs[k]);
        return <circle key={i} cx={x0 + (x1 - x0) * f} cy={y0 + (y1 - y0) * f} r="2.6" fill={color} stroke={INK} strokeWidth="1" />;
      })}
    </g>
  );
}

/** 集气瓶：瓶口在 (x, y)。正放时瓶底在 y + 150（flip），倒立在水槽里时瓶底在 y − 150。
    layers 是从瓶底往上排的气层；gasFrac 是倒立时瓶里气体占的比例。 */
function Jar({ x, y, layers, gasFrac, gasX = 0, plate, flip }: { x: number; y: number; layers?: Layer[]; gasFrac?: number; gasX?: number; plate?: boolean; flip?: boolean }) {
  let acc = 0;
  const top = layers ? layers[layers.length - 1] : null;
  return (
    <g transform={`translate(${x} ${y})`}>
      <g transform={flip ? 'scale(1 -1)' : undefined}>
      {layers && layers.map((g, i) => {
        const y0 = -150 + 126 * (acc / JAR_V);
        acc += g.v;
        return <rect key={i} x="-33.5" y={y0} width="67" height={126 * (g.v / JAR_V) + 0.6} fill={mix(AIR, GAS_L, g.x)} />;
      })}
      {layers && <rect x="-20.5" y="-24.6" width="41" height="24.6" fill={mix(AIR, GAS_L, top ? top.x : 0)} />}
      {gasFrac !== undefined && (
        <>
          <rect x="-33.5" y="-150" width="67" height={126 * gasFrac} fill={mix(AIR, GAS_L, gasX)} />
          <rect x="-33.5" y={-150 + 126 * gasFrac} width="67" height={126 * (1 - gasFrac) + 0.6} fill={WATER} />
          <rect x="-20.5" y="-24.6" width="41" height="24.6" fill={WATER} />
        </>
      )}
      <path d={JAR_D} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      </g>
      {plate && <rect x="-31" y="-7" width="62" height="6" rx="1" fill="#DDE8F0" stroke={INK} strokeWidth="2" />}
    </g>
  );
}
