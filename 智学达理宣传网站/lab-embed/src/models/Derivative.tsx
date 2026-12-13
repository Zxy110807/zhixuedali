import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const GW = 520; // 左边 0~520 是画图区，右边 532~808 放数据卡片
const RX = 532, RW = 276;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const PI = Math.PI;
const NB = 240; // 导函数模式：横轴分成 240 格，记下 P 走过了哪些地方
const HS = [1, 0.5, 0.1, 0.01, 0.001]; // 表格里的 |Δx|
const DXS = [-1, -0.5, -0.2, -0.1, -0.05, -0.01, -0.001, 0.001, 0.01, 0.05, 0.1, 0.2, 0.5, 1]; // Δx 滑块的档位：可正可负，没有 0
const HOLD = 0.8, MOVE = 0.75; // 「让 Δx → 0」：每一档停 0.8 秒，换档用 0.75 秒
// 导函数模式：上图 f(x)、下图 f′(x)，横轴对齐，纵轴各有刻度
const L2 = 46, R2 = 512, T1 = 16, B1 = 216, T2 = 246, B2 = 444;

type Mode = 'secant' | 'prime' | 'tangent';
type FnId = 'sq' | 'cube' | 'cubic' | 'sin' | 'exp' | 'ln' | 'abs';
type Kind = 'max' | 'min' | 'flat' | 'corner';
/** 单调性表格的一行：区间 (a, b)，或 a = b 时是一个点。 */
type MRow = { a: number; b: number; x: string; d: string; f: string };
type Fn = {
  name: string; dName: string;
  f: (x: number) => number;
  /** 导数；不可导的点返回 null。 */
  d: (x: number) => number | null;
  fSub: (x: number) => string; dSub: (x: number) => string; // f(x₀)、f′(x₀) 的代入式
  lo: number; hi: number; x0: number; dom: number; // P 的范围、开始的位置、定义域左端（只有 ln x 是 0）
  ux: number; uy: number; ox: number; oy: number; tx: number; ty: number; // 主图：每单位多少像素、原点、刻度间隔
  tag: [number, number]; // 图例卡片放在曲线不经过的角落
  v2: { x: [number, number]; y: [number, number]; g: [number, number]; tx: number; ty: number; tg: number }; // 导函数模式的坐标范围
  snaps: number[]; names: [number, string][]; // 拖动时吸附的特殊点，以及它们的写法（π/2、e）
  crit: { x: number; k: Kind }[]; // 极值点、f′ = 0 却不是极值的点、尖点
  rows: MRow[];
  pi?: boolean;
};

const n = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const neg = (v: number, d = 2) => Number(fmt(v, d)) < 0;
const par = (v: number, d = 2) => (neg(v, d) ? `(${n(v, d)})` : n(v, d));
const exact = (v: number, d = 2) => Math.abs(v - Number(fmt(v, d))) < 1e-9;
const eqs = (v: number, d = 2) => `${exact(v, d) ? '=' : '≈'} ${n(v, d)}`;
/** Δx 这样的小数：保留 3 位有效数字。 */
const nd = (v: number) => n(v, Math.max(2, 3 - Math.floor(Math.log10(Math.abs(v) || 1))));
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
/** 横轴 π/2 的整数倍写成 π/2、π、3π/2。 */
const piTick = (i: number) => {
  const a = Math.abs(i), c = a % 2 === 0 ? a / 2 : a;
  return `${i < 0 ? '−' : ''}${c === 1 ? '' : c}π${a % 2 === 0 ? '' : '/2'}`;
};
/** 估算文字宽度（汉字 1 个字号宽，其余约 0.6 个），用来摆放标签、避免越界。 */
const tw = (s: string, size = 13) => [...s].reduce((w, ch) => w + (/[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/.test(ch) ? 1 : /[ .,:;'|()[\]]/.test(ch) ? 0.34 : 0.6) * size, 0);
const lineTxt = (m: number, b: number, yv = 'y', xv = 'x') => {
  const mm = Number(fmt(m, 2)), bb = Number(fmt(b, 2));
  const head = mm === 0 ? '' : `${mm === 1 ? '' : mm === -1 ? '−' : n(mm)}${xv}`;
  const tail = bb === 0 ? (head ? '' : '0') : head ? ` ${bb < 0 ? '−' : '+'} ${n(Math.abs(bb))}` : n(bb);
  return `${yv} = ${head}${tail}`;
};

/** 在 [a, b] 上把 f 画成折线：y 夹在 [lo, hi] 里（画面外再裁掉），没有定义的地方断开；extra 里的点一定取到（如尖点 x = 0）。 */
const path = (f: (x: number) => number, a: number, b: number, px: (x: number) => number, py: (y: number) => number, lo: number, hi: number, extra: number[] = [], N = 420) => {
  const xs: number[] = [];
  for (let i = 0; i <= N; i++) xs.push(a + ((b - a) * i) / N);
  for (const e of extra) if (e > a && e < b) xs.push(e);
  xs.sort((p, q) => p - q);
  let d = '', pen = false;
  for (const x of xs) {
    const y = f(x);
    if (!Number.isFinite(y)) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${px(x).toFixed(1)} ${py(clamp(y, lo, hi)).toFixed(1)}`;
    pen = true;
  }
  return d;
};
/** 曲线上离屏幕点 p 最近的点的横坐标（只在 [a, b] 里找）。 */
const nearest = (f: (x: number) => number, px: (x: number) => number, py: (y: number) => number, p: { x: number; y: number }, a: number, b: number) => {
  let best = a, bd = Infinity;
  for (let i = 0; i <= 500; i++) {
    const x = a + ((b - a) * i) / 500, y = f(x);
    if (!Number.isFinite(y)) continue;
    const d = (px(x) - p.x) ** 2 + (py(y) - p.y) ** 2;
    if (d < bd) { bd = d; best = x; }
  }
  return best;
};

const INC = '↗ 递增', DEC = '↘ 递减';
const FNS: Record<FnId, Fn> = {
  sq: {
    name: 'x²', dName: '2x', f: (x) => x * x, d: (x) => 2 * x,
    fSub: (x) => `${par(x)}²`, dSub: (x) => `2 × ${par(x)}`,
    lo: -2, hi: 2, x0: 1, dom: -Infinity, ux: 60, uy: 60, ox: 260, oy: 410, tx: 1, ty: 1, tag: [10, 10],
    v2: { x: [-2.2, 2.2], y: [-0.6, 5], g: [-4.8, 4.8], tx: 1, ty: 1, tg: 2 },
    snaps: [0], names: [], crit: [{ x: 0, k: 'min' }],
    rows: [
      { a: -Infinity, b: 0, x: '(−∞, 0)', d: '−', f: DEC },
      { a: 0, b: 0, x: '0', d: '0', f: '极小值 0' },
      { a: 0, b: Infinity, x: '(0, +∞)', d: '+', f: INC },
    ],
  },
  cube: {
    name: 'x³', dName: '3x²', f: (x) => x ** 3, d: (x) => 3 * x * x,
    fSub: (x) => `${par(x)}³`, dSub: (x) => `3 × ${par(x)}²`,
    lo: -1.5, hi: 1.5, x0: 1, dom: -Infinity, ux: 60, uy: 60, ox: 260, oy: 230, tx: 1, ty: 1, tag: [10, 10],
    v2: { x: [-1.6, 1.6], y: [-4.2, 4.2], g: [-1.2, 8], tx: 0.5, ty: 2, tg: 2 },
    snaps: [0], names: [], crit: [{ x: 0, k: 'flat' }],
    rows: [
      { a: -Infinity, b: 0, x: '(−∞, 0)', d: '+', f: INC },
      { a: 0, b: 0, x: '0', d: '0', f: '不是极值' },
      { a: 0, b: Infinity, x: '(0, +∞)', d: '+', f: INC },
    ],
  },
  cubic: {
    name: 'x³ − 3x', dName: '3x² − 3', f: (x) => x ** 3 - 3 * x, d: (x) => 3 * x * x - 3,
    fSub: (x) => `${par(x)}³ − 3 × ${par(x)}`, dSub: (x) => `3 × ${par(x)}² − 3`,
    lo: -2, hi: 2, x0: 2, dom: -Infinity, ux: 52, uy: 52, ox: 260, oy: 230, tx: 1, ty: 1, tag: [10, 10],
    v2: { x: [-2.2, 2.2], y: [-4.4, 4.4], g: [-4, 12], tx: 1, ty: 2, tg: 4 },
    snaps: [-2, -1, 0, 1, 2], names: [], crit: [{ x: -1, k: 'max' }, { x: 1, k: 'min' }],
    rows: [
      { a: -Infinity, b: -1, x: '(−∞, −1)', d: '+', f: INC },
      { a: -1, b: -1, x: '−1', d: '0', f: '极大值 2' },
      { a: -1, b: 1, x: '(−1, 1)', d: '−', f: DEC },
      { a: 1, b: 1, x: '1', d: '0', f: '极小值 −2' },
      { a: 1, b: Infinity, x: '(1, +∞)', d: '+', f: INC },
    ],
  },
  sin: {
    name: 'sin x', dName: 'cos x', f: Math.sin, d: Math.cos,
    fSub: (x) => `sin ${n(x)}`, dSub: (x) => `cos ${n(x)}`,
    lo: -PI, hi: PI, x0: 1, dom: -Infinity, ux: 62, uy: 62, ox: 260, oy: 230, tx: PI / 2, ty: 1, tag: [10, 10], pi: true,
    v2: { x: [-PI, PI], y: [-1.3, 1.3], g: [-1.3, 1.3], tx: PI / 2, ty: 1, tg: 1 },
    snaps: [-PI, -PI / 2, 0, PI / 2, PI], names: [[-PI, '−π'], [-PI / 2, '−π/2'], [PI / 2, 'π/2'], [PI, 'π']],
    crit: [{ x: -PI / 2, k: 'min' }, { x: PI / 2, k: 'max' }],
    rows: [
      { a: -PI, b: -PI / 2, x: '(−π, −π/2)', d: '−', f: DEC },
      { a: -PI / 2, b: -PI / 2, x: '−π/2', d: '0', f: '极小值 −1' },
      { a: -PI / 2, b: PI / 2, x: '(−π/2, π/2)', d: '+', f: INC },
      { a: PI / 2, b: PI / 2, x: 'π/2', d: '0', f: '极大值 1' },
      { a: PI / 2, b: PI, x: '(π/2, π)', d: '−', f: DEC },
    ],
  },
  exp: {
    name: 'eˣ', dName: 'eˣ', f: Math.exp, d: Math.exp,
    fSub: (x) => `e^${par(x)}`, dSub: (x) => `e^${par(x)}`,
    lo: -3, hi: 1.5, x0: 0, dom: -Infinity, ux: 56, uy: 56, ox: 380, oy: 420, tx: 1, ty: 1, tag: [10, 10],
    v2: { x: [-3, 1.6], y: [-0.5, 5.5], g: [-0.5, 5.5], tx: 1, ty: 1, tg: 1 },
    snaps: [0, 1], names: [], crit: [],
    rows: [{ a: -Infinity, b: Infinity, x: '(−∞, +∞)', d: '+', f: INC }],
  },
  ln: {
    name: 'ln x', dName: '1/x', f: Math.log, d: (x) => 1 / x,
    fSub: (x) => `ln ${n(x)}`, dSub: (x) => `1 ÷ ${n(x)}`,
    lo: 0.2, hi: 8, x0: 1, dom: 0, ux: 56, uy: 56, ox: 36, oy: 220, tx: 1, ty: 1, tag: [64, 10],
    v2: { x: [0, 8], y: [-2.5, 2.4], g: [-0.5, 5.5], tx: 1, ty: 1, tg: 1 },
    snaps: [1, Math.E], names: [[Math.E, 'e']], crit: [],
    rows: [{ a: 0, b: Infinity, x: '(0, +∞)', d: '+', f: INC }],
  },
  abs: {
    name: '|x|', dName: '1（x>0）或 −1（x<0）', f: Math.abs, d: (x) => (x > 0 ? 1 : x < 0 ? -1 : null),
    fSub: (x) => `|${n(x)}|`, dSub: (x) => (x > 0 ? '1' : x < 0 ? '−1' : '不存在'),
    lo: -2.5, hi: 2.5, x0: 0, dom: -Infinity, ux: 70, uy: 70, ox: 260, oy: 380, tx: 1, ty: 1, tag: [10, 10],
    v2: { x: [-3, 3], y: [-0.5, 3.2], g: [-1.6, 1.6], tx: 1, ty: 1, tg: 1 },
    snaps: [0], names: [], crit: [{ x: 0, k: 'corner' }],
    rows: [
      { a: -Infinity, b: 0, x: '(−∞, 0)', d: '−1', f: DEC },
      { a: 0, b: 0, x: '0', d: '不存在', f: '极小值 0' },
      { a: 0, b: Infinity, x: '(0, +∞)', d: '1', f: INC },
    ],
  },
};
/** 物理意义：自由落体 s = 5t²（g 取 10 m/s²），v = s′ = 10t。横轴 1 s = 120 像素，纵轴 1 m = 8 像素。 */
const FALL: Fn = {
  name: '5t²', dName: '10t', f: (t) => 5 * t * t, d: (t) => 10 * t,
  fSub: (t) => `5 × ${par(t)}²`, dSub: (t) => `10 × ${par(t)}`,
  lo: 0, hi: 3, x0: 2, dom: -Infinity, ux: 120, uy: 8, ox: 56, oy: 420, tx: 0.5, ty: 10, tag: [104, 10],
  v2: { x: [0, 3], y: [0, 45], g: [0, 30], tx: 1, ty: 10, tg: 10 },
  snaps: [0, 1, 2, 3], names: [], crit: [], rows: [],
};
const FN_OPTS: [FnId, string][] = [['sq', 'x²'], ['cube', 'x³'], ['cubic', 'x³−3x'], ['sin', 'sin x'], ['exp', 'eˣ'], ['ln', 'ln x'], ['abs', '|x|']];
const BXC = 490, BT = 30, BS = 8; // 物理模式：右边竖直下落的小球，管口 s = 0，向下 1 m = 8 像素

type Ln = { t: string; c?: string; b?: boolean; s?: number };
const textRows = (ls: Ln[], x: number, y: number, lh = 20) => ls.map((l, i) => (
  <text key={i} x={x} y={y + i * lh} fontSize={l.s ?? 13} fontWeight={l.b ? 700 : 500} fill={l.c ?? INK}>{l.t}</text>
));
const card = (x: number, y: number, w: number, h: number, body: React.ReactNode, stroke = INK) => (
  <g transform={`translate(${x} ${y})`} pointerEvents="none">
    <rect width={w} height={h} rx="5" fill="#fff" fillOpacity="0.96" stroke={stroke} strokeWidth="2.5" />
    {body}
  </g>
);

export default function Derivative() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('secant');
  const [fn, setFn] = useState<FnId>('sq');
  const [phys, setPhys] = useState(false);
  const [x0s, setX0s] = useState(FNS.sq.x0);
  const [dx, setDx] = useState(1);
  const [cells, setCells] = useState<string[]>([]); // 表格里已经算过的格子：'+0.1'、'-0.01' ……
  const [showTan, setShowTan] = useState(false);
  const [animOn, setAnimOn] = useState(false);
  const [animDone, setAnimDone] = useState(false);
  const [walking, setWalking] = useState(false);
  const [full, setFull] = useState(false);
  const [, redraw] = useState(0);
  const anim = useRef({ side: 1, k: 0, t: 0, moving: false });
  const walk = useRef({ x: 0, hold: 0 });
  const trace = useRef({ key: '', bins: new Uint8Array(NB + 1) });
  const seen = useRef({ key: '', pos: false, neg: false });
  const lastX = useRef(FNS.sq.x0);
  const { tasks, complete } = useTasks('derivative', [
    '把 Δx 缩小到 0.01 以内，看割线斜率逼近切线斜率',
    '拖动 P，找到切线水平（f′ = 0）的位置',
    '在「导函数」模式里拖动 P，走过 f′ > 0 和 f′ < 0 的两段，看 f′ 的正负与 f(x) 增减的对应',
    '算出练一练里的答案',
  ]);

  const F = mode === 'tangent' && phys ? FALL : FNS[fn];
  const isFall = F === FALL;
  const x0 = clamp(x0s, F.lo, F.hi);
  const y0 = F.f(x0);
  const dRaw = F.d(x0);
  const dv = dRaw === null ? null : Math.abs(dRaw) < 1e-9 ? 0 : dRaw;
  const dOk = dv !== null;
  const dn = dv ?? 0;
  const xq = x0 + dx;
  const qOk = xq > F.dom + 1e-9; // x₀ + Δx 必须还在定义域里
  const yq = qOk ? F.f(xq) : NaN;
  const dy = yq - y0;
  const k = qOk ? dy / dx : NaN;
  const limR = dv ?? 1, limL = dv ?? -1; // 只有 |x| 在 0 处不可导：右侧极限 1，左侧极限 −1
  const avg = (h: number) => (x0 + h > F.dom + 1e-9 ? (F.f(x0 + h) - y0) / h : NaN);
  const dec = Math.abs(dx) >= 0.5 ? 3 : Math.abs(dx) >= 0.05 ? 4 : Math.abs(dx) >= 0.005 ? 5 : 6; // 函数值多保留几位，Δy 才看得出来
  const xn = (x: number) => F.names.find(([v]) => Math.abs(v - x) < 1e-9)?.[1] ?? n(x);
  const ck = F.crit.find((c) => Math.abs(c.x - x0) < 1e-9);

  // —— 导函数模式：P 走过的格子 ——
  const V = F.v2;
  if (trace.current.key !== fn) trace.current = { key: fn, bins: new Uint8Array(NB + 1) };
  const bins = trace.current.bins;
  const bi = (x: number) => ((x - V.x[0]) / (V.x[1] - V.x[0])) * NB;
  const bxv = (i: number) => V.x[0] + ((V.x[1] - V.x[0]) * i) / NB;
  const markTrace = (a: number, b: number) => {
    const t = trace.current.bins;
    const i0 = clamp(Math.round(bi(Math.min(a, b))), 0, NB), i1 = clamp(Math.round(bi(Math.max(a, b))), 0, NB);
    for (let i = i0; i <= i1; i++) t[i] = 1;
  };
  const anyOn = (i0: number, i1: number) => { for (let i = Math.max(0, i0); i <= Math.min(NB, i1); i++) if (bins[i]) return true; return false; };
  /** P 是否从点 c 的一侧走到了另一侧（或正停在 c 上）。 */
  const crossed = (c: number) => { const i = Math.round(bi(c)); return (anyOn(i - 3, i - 1) && anyOn(i + 1, i + 3)) || (mode === 'prime' && Math.abs(x0 - c) < 1e-9); };
  const rowOn = (r: MRow) => (r.a === r.b ? crossed(r.a) : anyOn(Math.floor(bi(Math.max(r.a, V.x[0]))) + 1, Math.ceil(bi(Math.min(r.b, V.x[1]))) - 1));
  const tableDone = F.rows.length > 0 && F.rows.every(rowOn);

  // ---------- 交互 ----------
  const stopAll = () => { setAnimOn(false); setWalking(false); };
  const record = (v: number) => {
    const h = HS.find((q) => Math.abs(Math.abs(v) - q) < 1e-12);
    if (h === undefined) return;
    const key = `${v > 0 ? '+' : '-'}${h}`;
    setCells((c) => (c.includes(key) ? c : [...c, key]));
  };
  const setDxUser = (v: number) => {
    setAnimOn(false);
    setDx(v);
    record(v);
    if (Math.abs(v) <= 0.01 + 1e-12 && dOk && x0 + v > F.dom) complete(0);
  };
  const snapP = (x: number) => {
    for (const s of F.snaps) if (Math.abs(x - s) < 0.06 && s >= F.lo - 1e-9 && s <= F.hi + 1e-9) return s;
    return clamp(Number((Math.round(x / 0.05) * 0.05).toFixed(2)), F.lo, F.hi);
  };
  /** P 换了位置：表格作废；导函数模式里描迹；拖到 f′ = 0 的地方算完成任务 2。 */
  const moveP = (nx: number, drag: boolean) => {
    const prev = lastX.current;
    lastX.current = nx;
    if (mode === 'prime') markTrace(prev, nx);
    if (nx === prev) { redraw((r) => r + 1); return; }
    setX0s(nx);
    setCells([]);
    setAnimDone(false);
    const d = F.d(nx);
    if (mode === 'prime' && drag) {
      const s = seen.current;
      if (s.key !== fn) { s.key = fn; s.pos = false; s.neg = false; }
      for (const x of [prev, (prev + nx) / 2, nx]) { const v = F.d(x); if (v !== null && v > 1e-9) s.pos = true; if (v !== null && v < -1e-9) s.neg = true; }
      if (s.pos && s.neg) complete(2);
    }
    if (drag && d !== null && Math.abs(d) < 1e-9) {
      sfx.ding();
      if (mode === 'secant') setShowTan(true);
      complete(1);
    }
  };
  const grabP = (e: React.PointerEvent) => {
    sfx.tap(); stopAll();
    lastX.current = x0;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      moveP(snapP(mode === 'prime' ? nearest(F.f, X2, Yf, p, F.lo, F.hi) : nearest(F.f, X, Y, p, F.lo, F.hi)), true);
    });
  };
  /** 导函数模式：在图上任意位置左右拖，P 跟着手的横坐标走，方便描迹。 */
  const grabSurface = (e: React.PointerEvent) => {
    sfx.tap(); stopAll();
    lastX.current = x0;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      moveP(snapP(clamp(V.x[0] + (p.x - L2) / sx2, F.lo, F.hi)), true);
    });
  };
  const grabQ = (e: React.PointerEvent) => {
    sfx.tap(); setAnimOn(false);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const xx = nearest(F.f, X, Y, p, Math.max(vx0, F.dom + 0.02, x0 - 1.5), Math.min(vx1, x0 + 1.5));
      let v = Number((Math.round((xx - x0) / 0.05) * 0.05).toFixed(2));
      if (v === 0) v = xx >= x0 ? 0.05 : -0.05;
      if (v !== dx) setDxUser(v);
    });
  };

  // 「让 Δx → 0」：Q 先从右边按 1、0.5、0.1、0.01、0.001 逼近，再从左边来一遍，每档停一下记进表格
  const startAnim = () => {
    sfx.whoosh(); setWalking(false);
    anim.current = { side: 1, k: 0, t: 0, moving: false };
    setDx(1); record(1); setShowTan(false); setAnimDone(false); setAnimOn(true);
  };
  useRaf(animOn, (dt) => {
    const a = anim.current;
    a.t += dt;
    if (!a.moving) {
      if (a.t < HOLD) return;
      a.t = 0;
      if (a.k < HS.length - 1) { a.moving = true; return; }
      if (a.side > 0) { a.side = -1; a.k = 0; setDx(-1); record(-1); sfx.whoosh(); return; }
      setAnimOn(false); setAnimDone(true);
      if (dOk) { setShowTan(true); sfx.success(); } else sfx.fail();
      return;
    }
    const u = Math.min(1, a.t / MOVE), h0 = HS[a.k], h1 = HS[a.k + 1];
    if (u >= 1) { a.k += 1; a.moving = false; a.t = 0; setDx(a.side * h1); record(a.side * h1); sfx.tick(a.k / 4); if (h1 <= 0.01 + 1e-12 && dOk) complete(0); return; }
    setDx(a.side * h0 * Math.pow(h1 / h0, ease(u)));
  });

  // 导函数模式「让 P 走一遍」：从左走到右，经过 f′ = 0 或尖点时停 1 秒（自动走不算任务）
  useRaf(walking, (dt) => {
    const w = walk.current;
    if (w.hold > 0) { w.hold -= dt; return; }
    let nx = Math.min(F.hi, w.x + ((F.hi - F.lo) / 7) * dt);
    const c = F.crit.find((q) => q.x > w.x + 1e-9 && q.x <= nx + 1e-9);
    if (c) { nx = c.x; w.hold = 1.1; sfx.ding(); }
    w.x = nx;
    moveP(nx, false);
    if (nx >= F.hi - 1e-9) { setWalking(false); sfx.success(); }
  });
  const startWalk = () => {
    sfx.tap(); setAnimOn(false);
    walk.current = { x: F.lo, hold: 0.4 };
    lastX.current = F.lo;
    setX0s(F.lo);
    markTrace(F.lo, F.lo);
    setWalking(true);
  };

  const changeFn = (v: FnId) => {
    stopAll(); setFn(v); setX0s(FNS[v].x0); lastX.current = FNS[v].x0;
    setCells([]); setShowTan(false); setAnimDone(false);
  };
  const changeMode = (v: Mode) => {
    stopAll(); setMode(v);
    if (phys && v !== 'tangent') { setPhys(false); setX0s(FNS[fn].x0); lastX.current = FNS[fn].x0; }
  };
  const togglePhys = () => {
    sfx.pop();
    const on = !phys, nx = on ? FALL.x0 : FNS[fn].x0;
    setPhys(on); setX0s(nx); lastX.current = nx;
  };
  const posOf = (v: number) => Math.sign(v) * (Math.log10(Math.abs(v)) + 4);
  const dxIndex = DXS.reduce((b, v, i) => (Math.abs(posOf(v) - posOf(dx)) < Math.abs(posOf(DXS[b]) - posOf(dx)) ? i : b), 0);

  // ---------- 主图（割线、切线模式）：等比例坐标 ----------
  const X = (x: number) => F.ox + F.ux * x;
  const Y = (y: number) => F.oy - F.uy * y;
  const vx0 = -F.ox / F.ux, vx1 = (GW - F.ox) / F.ux;
  const vy0 = (F.oy - H) / F.uy, vy1 = F.oy / F.uy;
  const AXR = isFall ? 436 : GW - 4; // 物理模式右边留给下落的小球
  const inView = (x: number, y: number) => Number.isFinite(y) && X(x) >= 4 && X(x) <= AXR && Y(y) >= 4 && Y(y) <= H - 4;
  const lineAt = (x1: number, y1: number, m: number) => { const a = vx0 - 1, b = vx1 + 1; return { x1: X(a), y1: Y(y1 + m * (a - x1)), x2: X(b), y2: Y(y1 + m * (b - x1)) }; };

  // ---------- 导函数模式的两幅图 ----------
  const sx2 = (R2 - L2) / (V.x[1] - V.x[0]), sy2 = (B1 - T1) / (V.y[1] - V.y[0]);
  const X2 = (x: number) => L2 + (x - V.x[0]) * sx2;
  const Yf = (y: number) => B1 - (y - V.y[0]) * sy2;
  const Yg = (y: number) => B2 - ((y - V.g[0]) / (V.g[1] - V.g[0])) * (B2 - T2);


  // ---------- 主图（割线、切线模式）----------
  const main = mode !== 'prime';
  const px = X(x0), py = Y(y0), qx = X(xq), qy = qOk ? Y(yq) : py;
  const b0 = y0 - dn * x0; // 切线的纵截距
  const gx: number[] = [], gy: number[] = [];
  for (let i = Math.ceil(vx0 / F.tx - 1e-9); i * F.tx <= vx1 + 1e-9; i++) gx.push(i);
  for (let i = Math.ceil(vy0 / F.ty - 1e-9); i * F.ty <= vy1 + 1e-9; i++) gy.push(i);
  const tickX = (i: number) => (F.pi ? piTick(i) : n(i * F.tx));
  const curveD = main ? path(F.f, isFall ? 0 : Math.max(vx0, F.dom + 1e-4), isFall ? 3.1 : vx1, X, Y, vy0 - 1, vy1 + 1, [0, ...F.snaps]) : '';
  const clipMain = `url(#derivative-${isFall ? 'phys' : 'main'})`;

  // 割线模式：Δx、Δy 构成的直角三角形
  const triEl = mode === 'secant' && qOk ? (() => {
    const hx = Math.sign(px - qx) || 1, vy = Math.sign(qy - py) || 1;
    const s = Math.min(9, Math.abs(qx - px) / 3, Math.abs(qy - py) / 3);
    const lx = `Δx = ${nd(dx)}`, ly = `Δy ${eqs(dy, dec)}`;
    const showX = Math.abs(qx - px) >= tw(lx) + 10, showY = Math.abs(qy - py) >= 20;
    let side = Math.sign(qx - px) || 1;
    if ((side > 0 && qx + 8 + tw(ly) > AXR) || (side < 0 && qx - 8 - tw(ly) < 4)) side = -side;
    return (
      <g>
        <g clipPath={clipMain}>
          <line x1={px} y1={py} x2={qx} y2={py} stroke={INK} strokeWidth="2.5" strokeDasharray="6 4" />
          <line x1={qx} y1={py} x2={qx} y2={qy} stroke={INK} strokeWidth="2.5" strokeDasharray="6 4" />
          {s > 2 && <path d={`M${qx + hx * s} ${py}v${vy * s}h${-hx * s}`} fill="none" stroke={INK} strokeWidth="1.8" />}
        </g>
        {showX && <text x={clamp((px + qx) / 2, 50, AXR - 50)} y={clamp(py + (qy < py ? 19 : -9), 16, H - 6)} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>{lx}</text>}
        {showY && <text x={qx + side * 8} y={clamp((py + clamp(qy, 0, H)) / 2 + 5, 18, H - 8)} fontSize="13" fontWeight="700" textAnchor={side > 0 ? 'start' : 'end'} {...halo}>{ly}</text>}
      </g>
    );
  })() : null;

  // 切线模式：斜率三角形（沿切线走 run，升高 k·run）、纵截距、切线与曲线的其他公共点
  const run = [1, 0.5, 0.25, 0.1].find((v) => Math.abs(dn * v * F.uy) <= 200 && v * F.ux >= 12);
  const sdir = run !== undefined && px + run * F.ux > AXR - 40 ? -1 : 1;
  const slopeEl = mode === 'tangent' && dOk && run !== undefined ? (() => {
    const ax = X(x0 + sdir * run), by = Y(y0 + dn * sdir * run), up = dn * sdir > 0;
    const runTxt = isFall ? `Δt = ${n(run)} s` : `${sdir > 0 ? '向右' : '向左'} ${n(run)}`;
    const riseTxt = isFall ? `Δs = ${n(dn * run)} m` : dn === 0 ? '斜率 k = 0' : `${up ? '升高' : '下降'} ${n(Math.abs(dn * run), 3)}`;
    let side = sdir;
    if ((side > 0 && ax + 8 + tw(riseTxt) > AXR) || (side < 0 && ax - 8 - tw(riseTxt) < 4)) side = -side;
    return (
      <g>
        <line x1={px} y1={py} x2={ax} y2={py} stroke={GREEN} strokeWidth="3" />
        {dn !== 0 && <line x1={ax} y1={py} x2={ax} y2={by} stroke={GREEN} strokeWidth="3" />}
        <text x={(px + ax) / 2} y={py + (up || dn === 0 ? 19 : -9)} fontSize="13" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>{runTxt}</text>
        {dn !== 0 ? <text x={ax + side * 8} y={(py + by) / 2 + 5} fontSize="13" fontWeight="700" textAnchor={side > 0 ? 'start' : 'end'} fill={GREEN} {...halo}>{riseTxt}</text>
          : <text x={(px + ax) / 2} y={py - 10} fontSize="13" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>{riseTxt}</text>}
      </g>
    );
  })() : null;
  const gT = (x: number) => F.f(x) - (y0 + dn * (x - x0)); // 曲线比切线高多少
  const others: number[] = [];
  let crossing = false;
  if (mode === 'tangent' && dOk && !isFall) {
    const a = Math.max(vx0, F.dom + 1e-3), b = vx1, N = 600;
    let pa = a, ga = gT(a);
    for (let i = 1; i <= N; i++) {
      const xb = a + ((b - a) * i) / N, gb = gT(xb);
      if (Number.isFinite(ga) && Number.isFinite(gb) && ga * gb < 0) {
        let lo = pa, hi = xb, glo = ga;
        for (let j = 0; j < 50; j++) { const m = (lo + hi) / 2, gm = gT(m); if (gm * glo <= 0) hi = m; else { lo = m; glo = gm; } }
        const r = (lo + hi) / 2;
        if (Math.abs(r - x0) > 0.05) others.push(r);
      }
      pa = xb; ga = gb;
    }
    const l = gT(x0 - 0.08), r = gT(x0 + 0.08);
    crossing = Number.isFinite(l) && Number.isFinite(r) && l * r < 0;
  }

  // 图例：放在这条曲线不经过的角落
  type Leg = { c: string; t: string; dash?: boolean };
  const legend: Leg[] = mode === 'secant'
    ? [{ c: BLUE, t: `f(x) = ${F.name}` }, { c: ORANGE, t: '割线 PQ' }, ...(showTan && dOk ? [{ c: VIOLET, t: '切线（极限位置）', dash: true }] : [])]
    : isFall ? [{ c: BLUE, t: 's = 5t²（位移-时间）' }, { c: VIOLET, t: `切线 ${lineTxt(dn, b0, 's', 't')}` }]
      : [{ c: BLUE, t: `f(x) = ${F.name}` }, dOk ? { c: VIOLET, t: `切线 ${lineTxt(dn, b0)}` } : { c: RED, t: '左右两条「半切线」', dash: true }];
  const legW = Math.max(...legend.map((l) => tw(l.t))) + 50;
  const legEl = card(F.tag[0], F.tag[1], legW, 14 + legend.length * 21, legend.map((l, i) => (
    <g key={i} transform={`translate(12 ${21 + i * 21})`}>
      <line x1="0" x2="24" y1="-4" y2="-4" stroke={l.c} strokeWidth="4" strokeDasharray={l.dash ? '6 4' : undefined} strokeLinecap="round" />
      <text x="32" y="0" fontSize="13" fontWeight="700">{l.t}</text>
    </g>
  )));

  const qShow = mode === 'secant' && qOk && inView(xq, yq) && Math.hypot(qx - px, qy - py) >= 22;
  const pSide = mode === 'secant' ? (dx > 0 ? -1 : 1) : -sdir; // P 的名字写在远离 Q（或斜率三角形）的一侧
  const mainEl = main ? (
    <g>
      <g clipPath={clipMain}>
        {gx.map((i) => <line key={`gx${i}`} x1={X(i * F.tx)} x2={X(i * F.tx)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" />)}
        {gy.map((i) => <line key={`gy${i}`} x1="0" x2={GW} y1={Y(i * F.ty)} y2={Y(i * F.ty)} stroke={INK} strokeOpacity="0.07" />)}
      </g>
      {/* 坐标轴和刻度 */}
      {Y(0) >= 0 && Y(0) <= H && (
        <g>
          <line x1="0" x2={AXR - 4} y1={Y(0)} y2={Y(0)} stroke={INK} strokeWidth="2.5" />
          <polygon points={`${AXR + 2},${Y(0)} ${AXR - 10},${Y(0) - 6} ${AXR - 10},${Y(0) + 6}`} fill={INK} />
          <text x={AXR - 4} y={Y(0) - 10} fontSize="15" fontWeight="700" fontStyle="italic" textAnchor="end" {...halo}>{isFall ? 't/s' : 'x'}</text>
          {gx.filter((i) => i !== 0 && X(i * F.tx) < AXR - 18 && X(i * F.tx) > 8).map((i) => <text key={`tx${i}`} x={X(i * F.tx)} y={Y(0) + 17} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{tickX(i)}</text>)}
        </g>
      )}
      {X(0) >= 0 && X(0) <= AXR && (
        <g>
          <line x1={X(0)} x2={X(0)} y1={H} y2="10" stroke={INK} strokeWidth="2.5" />
          <polygon points={`${X(0)},3 ${X(0) - 6},15 ${X(0) + 6},15`} fill={INK} />
          <text x={X(0) + 12} y="20" fontSize="15" fontWeight="700" fontStyle="italic" {...halo}>{isFall ? 's/m' : 'y'}</text>
          {gy.filter((i) => i !== 0 && Y(i * F.ty) > 28 && Y(i * F.ty) < H - 8).map((i) => <text key={`ty${i}`} x={X(0) - 7} y={Y(i * F.ty) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{n(i * F.ty)}</text>)}
          {Y(0) >= 0 && Y(0) <= H && <text x={X(0) - 10} y={Y(0) + 18} fontSize="13" fontWeight="700" textAnchor="middle">O</text>}
        </g>
      )}
      <g clipPath={clipMain}>
        <path d={curveD} fill="none" stroke={BLUE} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        {dOk && (mode === 'tangent' || showTan) && <line {...lineAt(x0, y0, dn)} stroke={VIOLET} strokeWidth={mode === 'tangent' ? 4 : 3} strokeDasharray={mode === 'secant' ? '10 6' : undefined} strokeLinecap="round" />}
        {mode === 'secant' && qOk && <line {...lineAt(x0, y0, k)} stroke={ORANGE} strokeWidth="3.5" strokeLinecap="round" />}
        {!dOk && (mode === 'tangent' || animDone) && (
          <g stroke={RED} strokeWidth="3" strokeDasharray="8 6" strokeLinecap="round">
            <line x1={px} y1={py} x2={X(x0 + 3)} y2={Y(y0 + 3 * limR)} />
            <line x1={px} y1={py} x2={X(x0 - 3)} y2={Y(y0 - 3 * limL)} />
          </g>
        )}
      </g>
      {triEl}
      {slopeEl}
      {/* 切线的纵截距、切线和曲线的其他公共点 */}
      {mode === 'tangent' && dOk && !isFall && Math.abs(X(0) - px) > 30 && inView(0, b0) && (
        <g>
          <circle cx={X(0)} cy={Y(b0)} r="5.5" fill="#fff" stroke={VIOLET} strokeWidth="2.5" />
          <text x={X(0) + 10} y={Y(b0) + (dn * (0 - x0) > 0 ? 18 : -9)} fontSize="13" fontWeight="700" fill={VIOLET} {...halo}>(0, {n(b0)})</text>
        </g>
      )}
      {mode === 'tangent' && others.map((r) => {
        const yr = F.f(r);
        if (!inView(r, yr)) return null;
        const left = r < x0, t = `又交于 (${n(r)}, ${n(yr)})`, ty = Y(yr) + 22 > H - 6 ? Y(yr) - 12 : Y(yr) + 22;
        return (
          <g key={r}>
            <circle cx={X(r)} cy={Y(yr)} r="7" fill={ORANGE} stroke={INK} strokeWidth="2.5" />
            <text x={clamp(X(r) + (left ? -10 : 10), left ? tw(t) + 4 : 4, left ? AXR : AXR - tw(t))} y={ty} fontSize="13" fontWeight="700" textAnchor={left ? 'end' : 'start'} fill={ORANGE} {...halo}>{t}</text>
          </g>
        );
      })}
      {mode === 'secant' && qOk && !inView(xq, yq) && (
        <text x={clamp(qx, 90, AXR - 90)} y={clamp(qy, 40, H - 12)} fontSize="13" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>Q({n(xq)}, {n(yq)}) 在画面外</text>
      )}
      {qShow && (
        <g className="handle" onPointerDown={grabQ}>
          <circle cx={qx} cy={qy} r="22" fill="transparent" />
          <circle cx={qx} cy={qy} r="9" fill={GREEN} stroke={INK} strokeWidth="3" />
          <text x={qx + (dx > 0 ? 13 : -13)} y={qy - 12} fontSize="16" fontWeight="900" textAnchor={dx > 0 ? 'start' : 'end'} pointerEvents="none" {...halo}>Q</text>
        </g>
      )}
      <g className="handle" onPointerDown={grabP}>
        <circle cx={px} cy={py} r="24" fill="transparent" />
        <circle cx={px} cy={py} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={px + pSide * 14} y={py - 13} fontSize="16" fontWeight="900" textAnchor={pSide > 0 ? 'start' : 'end'} pointerEvents="none" {...halo}>P</text>
      </g>
      {legEl}
    </g>
  ) : null;


  // 物理模式：竖直下落的小球（向下为正），频闪每 0.5 s 一个，箭头是瞬时速度
  const fallEl = isFall ? (
    <g pointerEvents="none">
      <rect x={BXC - 20} y={BT - 12} width="40" height={45 * BS + 24} rx="8" fill="#EEF3FB" stroke={INK} strokeWidth="2.5" />
      {Array.from({ length: 10 }, (_, i) => i * 5).map((s) => (
        <g key={s}>
          <line x1={BXC + 20} x2={BXC + (s % 10 === 0 ? 28 : 25)} y1={BT + s * BS} y2={BT + s * BS} stroke={INK} strokeWidth="1.5" />
          {s % 10 === 0 && <text x={BXC + 30} y={BT + s * BS + 4} fontSize="11" fill={GRAY}>{s}</text>}
        </g>
      ))}
      <text x={BXC} y={BT + 45 * BS + 28} fontSize="11" textAnchor="middle" fill={GRAY}>s/m</text>
      {Array.from({ length: 7 }, (_, i) => i * 0.5).filter((t) => t < x0 - 0.01).map((t) => <circle key={t} cx={BXC} cy={BT + 5 * t * t * BS} r="6" fill={ORANGE} fillOpacity="0.3" stroke={INK} strokeOpacity="0.4" strokeWidth="1.5" />)}
      <circle cx={BXC} cy={BT + y0 * BS} r="9" fill={ORANGE} stroke={INK} strokeWidth="2.5" />
      {dn > 0.5 && (
        <g>
          <line x1={BXC} y1={BT + y0 * BS + 10} x2={BXC} y2={BT + y0 * BS + 2 + dn * 1.3} stroke={BLUE} strokeWidth="4" />
          <polygon points={`${BXC},${BT + y0 * BS + 10 + dn * 1.3} ${BXC - 6},${BT + y0 * BS + dn * 1.3} ${BXC + 6},${BT + y0 * BS + dn * 1.3}`} fill={BLUE} />
        </g>
      )}
      <text x={BXC - 26} y={BT + y0 * BS + 5} fontSize="13" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>v = {n(dn)} m/s</text>
    </g>
  ) : null;

  // ---------- 导函数模式：上下两幅图 ----------
  const p2x = X2(x0), p2y = Yf(clamp(y0, V.y[0], V.y[1]));
  const mode2 = mode === 'prime' ? (() => {
    const fD = path(F.f, Math.max(V.x[0], F.dom + 1e-3), V.x[1], X2, Yf, V.y[0] - 0.3, V.y[1] + 0.3, [0, ...F.snaps]);
    const gOf = (x: number) => { const v = F.d(x); return v === null ? NaN : v; };
    const gD = full ? path(gOf, Math.max(V.x[0], F.dom + 1e-3), V.x[1], X2, Yg, V.g[0] - 0.3, V.g[1] + 0.3, [0]) : '';
    const fy = (x: number) => Yf(clamp(F.f(x), V.y[0] - 0.3, V.y[1] + 0.3)).toFixed(1);
    const gy2 = (v: number) => Yg(clamp(v, V.g[0] - 0.3, V.g[1] + 0.3)).toFixed(1);
    // 走过的地方按 f′ 的正负分段着色：上图给曲线描色，下图描出 f′(x)
    type S2 = { c: string; a: number; b: number; top: string; bot: string };
    const segs: S2[] = [];
    let cur: S2 | null = null;
    for (let i = 0; i < NB; i++) {
      const a = bxv(i), b = bxv(i + 1);
      if (!bins[i] || a <= F.dom) { cur = null; continue; }
      const da0 = F.d(a), db0 = F.d(b);
      if (da0 === null && db0 === null) { cur = null; continue; }
      const da = da0 ?? db0!, db = db0 ?? da0!;
      const m = F.d((a + b) / 2) ?? da;
      const c = m > 1e-9 ? GREEN : m < -1e-9 ? RED : ORANGE;
      if (!cur || cur.c !== c) { cur = { c, a, b, top: `M${X2(a).toFixed(1)} ${fy(a)}`, bot: `M${X2(a).toFixed(1)} ${gy2(da)}` }; segs.push(cur); }
      cur.top += `L${X2(b).toFixed(1)} ${fy(b)}`;
      cur.bot += `L${X2(b).toFixed(1)} ${gy2(db)}`;
      cur.b = b;
    }
    const xt: number[] = [], yt: number[] = [], gt: number[] = [];
    for (let i = Math.ceil(V.x[0] / V.tx - 1e-9); i * V.tx <= V.x[1] + 1e-9; i++) if (i) xt.push(i);
    for (let i = Math.ceil(V.y[0] / V.ty - 1e-9); i * V.ty <= V.y[1] + 1e-9; i++) if (i) yt.push(i);
    for (let i = Math.ceil(V.g[0] / V.tg - 1e-9); i * V.tg <= V.g[1] + 1e-9; i++) if (i) gt.push(i);
    const shownCrit = F.crit.filter((c) => crossed(c.x));
    const hasY = V.x[0] <= 0 && V.x[1] >= 0;
    const xAxis = (yy: number) => (
      <g>
        <line x1={L2 - 8} x2={R2 + 2} y1={yy} y2={yy} stroke={INK} strokeWidth="2.5" />
        <polygon points={`${R2 + 8},${yy} ${R2 - 4},${yy - 6} ${R2 - 4},${yy + 6}`} fill={INK} />
        <text x={R2 - 2} y={yy - 9} fontSize="14" fontWeight="700" fontStyle="italic" textAnchor="end" {...halo}>x</text>
      </g>
    );
    const yAxis = (top: number, bot: number, label: string, c: string) => hasY ? (
      <g>
        <line x1={X2(0)} x2={X2(0)} y1={bot + 2} y2={top + 2} stroke={INK} strokeWidth="2.5" />
        <polygon points={`${X2(0)},${top - 6} ${X2(0) - 6},${top + 6} ${X2(0) + 6},${top + 6}`} fill={INK} />
        <text x={X2(0) + 10} y={top + 8} fontSize="13" fontWeight="700" fill={c} {...halo}>{label}</text>
      </g>
    ) : null;
    const tc = !dOk ? RED : dn > 1e-9 ? GREEN : dn < -1e-9 ? RED : ORANGE;
    const sl = (-dn * sy2) / sx2, LL = Math.hypot(1, sl), ux = 72 / LL, uy = (72 * sl) / LL;
    const ckTxt = (c: { x: number; k: Kind }) => (c.k === 'max' ? `极大值 ${n(F.f(c.x))}` : c.k === 'min' ? `极小值 ${n(F.f(c.x))}` : c.k === 'flat' ? 'f′ = 0，不是极值' : '尖点：极小值 0');
    const ckY = (c: { x: number; k: Kind }) => (c.k === 'max' ? Yf(F.f(c.x)) - 15 : Yf(F.f(c.x)) + 26);
    const pgy = dOk ? Yg(clamp(dn, V.g[0], V.g[1])) : Yg(0);
    const pgRight = p2x < R2 - 150;
    return (
      <g>
        <rect x={L2 - 12} y={T1 - 8} width={R2 - L2 + 20} height={B2 - T1 + 12} fill="transparent" className="handle" onPointerDown={grabSurface} />
        <g pointerEvents="none">
          {xt.map((i) => <line key={`v${i}`} x1={X2(i * V.tx)} x2={X2(i * V.tx)} y1={T1} y2={B2} stroke={INK} strokeOpacity="0.06" />)}
          {yt.map((i) => <line key={`h${i}`} x1={L2} x2={R2} y1={Yf(i * V.ty)} y2={Yf(i * V.ty)} stroke={INK} strokeOpacity="0.06" />)}
          {gt.map((i) => <line key={`g${i}`} x1={L2} x2={R2} y1={Yg(i * V.tg)} y2={Yg(i * V.tg)} stroke={INK} strokeOpacity="0.06" />)}
          {xAxis(Yf(0))}{xAxis(Yg(0))}
          {yAxis(T1, B1, 'f(x)', BLUE)}{yAxis(T2, B2, 'f′(x)', VIOLET)}
          {xt.map((i) => <text key={`a${i}`} x={X2(i * V.tx)} y={Yf(0) + 16} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{F.pi ? piTick(i) : n(i * V.tx)}</text>)}
          {xt.filter((i) => !shownCrit.some((c) => Math.abs(X2(c.x) - X2(i * V.tx)) < 26)).map((i) => <text key={`b${i}`} x={X2(i * V.tx)} y={Yg(0) + 16} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{F.pi ? piTick(i) : n(i * V.tx)}</text>)}
          {hasY && yt.map((i) => <text key={`c${i}`} x={X2(0) - 6} y={Yf(i * V.ty) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{n(i * V.ty)}</text>)}
          {hasY && gt.map((i) => <text key={`d${i}`} x={X2(0) - 6} y={Yg(i * V.tg) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{n(i * V.tg)}</text>)}
          <text x={L2} y={T2 - 10} fontSize="12" fill={GRAY}>上图 y = f(x)，下图是它的导函数 y = f′(x)：两图横轴对齐，纵轴刻度不同</text>
          <g clipPath="url(#derivative-bot)">
            {segs.map((s, i) => <path key={`f${i}`} d={`${s.bot}L${X2(s.b).toFixed(1)} ${Yg(0).toFixed(1)}L${X2(s.a).toFixed(1)} ${Yg(0).toFixed(1)}Z`} fill={s.c} fillOpacity="0.16" />)}
            {full && <path d={gD} fill="none" stroke={GRAY} strokeWidth="2.5" strokeDasharray="6 5" />}
            {segs.map((s, i) => <path key={`g${i}`} d={s.bot} fill="none" stroke={s.c} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />)}
          </g>
          <g clipPath="url(#derivative-top)">
            {segs.map((s, i) => <path key={`t${i}`} d={s.top} fill="none" stroke={s.c} strokeOpacity="0.4" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />)}
            <path d={fD} fill="none" stroke={BLUE} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
            {dOk ? <line x1={p2x - ux} y1={p2y - uy} x2={p2x + ux} y2={p2y + uy} stroke={tc} strokeWidth="4" strokeLinecap="round" />
              : <g stroke={RED} strokeWidth="3" strokeDasharray="6 4"><line x1={p2x} y1={p2y} x2={X2(x0 + 0.6)} y2={Yf(y0 + 0.6)} /><line x1={p2x} y1={p2y} x2={X2(x0 - 0.6)} y2={Yf(y0 + 0.6)} /></g>}
          </g>
          {/* 极值点、f′ = 0 却不是极值的点、尖点：P 经过后才标出来 */}
          {shownCrit.map((c) => {
            const cx = X2(c.x), cy = Yf(F.f(c.x)), near = Math.abs(p2x - cx) < 40;
            return (
              <g key={c.x}>
                <line x1={cx} x2={cx} y1={cy + 7} y2={Yg(0)} stroke={GRAY} strokeWidth="1.5" strokeDasharray="3 4" />
                <circle cx={cx} cy={cy} r="6" fill={c.k === 'flat' ? ORANGE : '#fff'} stroke={INK} strokeWidth="2.5" />
                {!near && <text x={cx} y={ckY(c)} fontSize="13" fontWeight="700" textAnchor="middle" fill={c.k === 'flat' ? ORANGE : INK} {...halo}>{ckTxt(c)}</text>}
                {c.k === 'corner'
                  ? <><circle cx={cx} cy={Yg(-1)} r="5" fill="#fff" stroke={INK} strokeWidth="2" /><circle cx={cx} cy={Yg(1)} r="5" fill="#fff" stroke={INK} strokeWidth="2" /></>
                  : <circle cx={cx} cy={Yg(0)} r="5.5" fill={ORANGE} stroke={INK} strokeWidth="2" />}
                {!near && <text x={cx + (c.k === 'corner' ? 10 : 0)} y={c.k === 'corner' ? Yg(0) - 8 : Yg(0) + 18} fontSize="12" fontWeight="700" textAnchor={c.k === 'corner' ? 'start' : 'middle'} fill={ORANGE} {...halo}>{c.k === 'corner' ? 'f′(0) 不存在' : 'f′ = 0'}</text>}
              </g>
            );
          })}
          {/* P 和下图对应的 P′(x₀, f′(x₀)) */}
          <line x1={p2x} x2={p2x} y1={p2y + 11} y2={pgy - 8} stroke={VIOLET} strokeWidth="2" strokeDasharray="5 4" />
          {dOk ? <circle cx={p2x} cy={pgy} r="7" fill={VIOLET} stroke={INK} strokeWidth="2.5" />
            : <><circle cx={p2x} cy={Yg(-1)} r="6" fill="#fff" stroke={VIOLET} strokeWidth="2.5" /><circle cx={p2x} cy={Yg(1)} r="6" fill="#fff" stroke={VIOLET} strokeWidth="2.5" /></>}
          <text x={p2x + (pgRight ? 12 : -12)} y={(dOk ? pgy : Yg(1)) - 10} fontSize="13" fontWeight="700" textAnchor={pgRight ? 'start' : 'end'} fill={VIOLET} {...halo}>{dOk ? `f′(x₀) ${eqs(dn)}` : 'f′(0) 不存在'}</text>
        </g>
        <g className="handle" onPointerDown={grabP}>
          <circle cx={p2x} cy={p2y} r="24" fill="transparent" />
          <circle cx={p2x} cy={p2y} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
          {ck ? <text x={p2x} y={ckY(ck)} fontSize="13" fontWeight="900" textAnchor="middle" pointerEvents="none" {...halo}>P：{ckTxt(ck)}</text>
            : <text x={p2x - 13} y={p2y - 13} fontSize="16" fontWeight="900" textAnchor="end" pointerEvents="none" {...halo}>P</text>}
        </g>
      </g>
    );
  })() : null;


  // ---------- 右侧卡片 ----------
  const ZX0 = RX + 6, ZY0 = 344, ZW = RW - 12, ZH = 102; // 放大镜的画图区
  const ady = qOk ? Math.abs(dy) : 0;
  const S = Math.min((ZW / 2 - 22) / Math.abs(dx), ady > 1e-15 ? (ZH / 2 - 10) / ady : Infinity); // 放大镜里每单位多少像素
  const mag = S / F.ux;
  const lg = Math.floor(Math.log10(Math.max(mag, 1)));
  const magTxt = mag < 10 ? n(mag, 1) : String(Math.round(mag / 10 ** (lg - 1)) * 10 ** (lg - 1));
  const zoomOn = mode === 'secant' && qOk && mag >= 2.5;
  const zc = { x: ZX0 + ZW / 2, y: ZY0 + ZH / 2 };
  const zX = (x: number) => zc.x + (x - x0) * S, zY = (y: number) => zc.y - (y - y0) * S;
  const zhw = ZW / 2 / S;
  const rDone = cells.includes('+0.001'), lDone = cells.includes('-0.001');

  const side1 = mode === 'secant' ? (
    <g>
      {card(RX, 8, RW, 136, textRows([
        { t: '割线 PQ 的斜率 = 平均变化率', c: ORANGE, b: true },
        { t: `x₀ = ${xn(x0)}，Δx = ${nd(dx)}（Q 在 P ${dx > 0 ? '右' : '左'}侧）` },
        qOk ? { t: `f(x₀ + Δx) = f(${n(xq, 4)}) ${eqs(yq, dec)}` } : { t: `x₀ + Δx = ${n(xq, 4)}，不在定义域内`, c: RED, b: true },
        { t: `f(x₀) = f(${n(x0)}) ${eqs(y0, dec)}` },
        qOk ? { t: `Δy = f(x₀ + Δx) − f(x₀) ${eqs(dy, dec)}` } : { t: 'f(x₀ + Δx) 没有意义，Q 不存在', c: RED },
        qOk ? { t: `Δy/Δx ${exact(dy, dec) ? '=' : '≈'} ${n(dy, dec)} ÷ ${par(dx, 4)} ${eqs(k, 4)}`, c: ORANGE, b: true, s: 14 } : { t: '算不出割线的斜率', c: RED, b: true },
      ], 12, 24), qOk ? INK : RED)}
      {card(RX, 150, RW, 164, (
        <>
          <text x="12" y="18" fontSize="13" fontWeight="700">两侧逼近：Δy/Δx 的值</text>
          <text x="12" y="36" fontSize="12" fill={GRAY}>|Δx|</text>
          <text x="128" y="36" fontSize="12" fill={GRAY} textAnchor="middle">Δx {'>'} 0（Q 在右）</text>
          <text x="216" y="36" fontSize="12" fill={GRAY} textAnchor="middle">Δx {'<'} 0（Q 在左）</text>
          <line x1="8" x2={RW - 8} y1="42" y2="42" stroke={INK} strokeOpacity="0.25" />
          {HS.map((h, i) => (
            <g key={h}>
              <text x="12" y={59 + i * 19} fontSize="13" fontWeight="700">{n(h, 3)}</text>
              {[1, -1].map((s) => {
                const on = cells.includes(`${s > 0 ? '+' : '-'}${h}`), now = Math.abs(dx - s * h) < 1e-12, v = avg(s * h), cx = s > 0 ? 128 : 216;
                return (
                  <g key={s}>
                    {now && <rect x={cx - 40} y={45 + i * 19} width="80" height="18" rx="3" fill={YELLOW} fillOpacity="0.55" />}
                    <text x={cx} y={59 + i * 19} fontSize="13" fontWeight={now ? 700 : 500} textAnchor="middle" fill={on ? (Number.isFinite(v) ? INK : RED) : '#B9B6C2'}>{on ? (Number.isFinite(v) ? n(v, 4) : '无意义') : '?'}</text>
                  </g>
                );
              })}
            </g>
          ))}
          <line x1="8" x2={RW - 8} y1="142" y2="142" stroke={INK} strokeOpacity="0.25" />
          <text x="12" y="158" fontSize="13" fontWeight="700" fill={VIOLET}>→ 0</text>
          <text x="128" y="158" fontSize="13" fontWeight="700" textAnchor="middle" fill={!rDone ? '#B9B6C2' : dOk ? VIOLET : RED}>{rDone ? `→ ${n(limR, 4)}` : '?'}</text>
          <text x="216" y="158" fontSize="13" fontWeight="700" textAnchor="middle" fill={!lDone ? '#B9B6C2' : dOk ? VIOLET : RED}>{lDone ? `→ ${n(limL, 4)}` : '?'}</text>
          {rDone && lDone && <text x="172" y="158" fontSize="14" fontWeight="900" textAnchor="middle" fill={dOk ? VIOLET : RED}>{dOk ? '=' : '≠'}</text>}
        </>
      ))}
      {card(RX, 320, RW, 132, (
        <text x="12" y="17" fontSize="13" fontWeight="700">{zoomOn ? `放大镜 ×${magTxt}${!dOk ? '：尖点还是尖的' : mag > 30 ? '：曲线≈直线' : ''}` : '放大镜'}</text>
      ))}
      {zoomOn ? (
        <g clipPath="url(#derivative-zoom)" pointerEvents="none">
          <rect x={ZX0} y={ZY0} width={ZW} height={ZH} fill="#F7F9FF" />
          <path d={path(F.f, Math.max(x0 - zhw, F.dom + 1e-12), x0 + zhw, zX, zY, y0 - ZH / S, y0 + ZH / S, [x0], 160)} fill="none" stroke={BLUE} strokeWidth="5" strokeLinecap="round" />
          {dOk && showTan && <line x1={zX(x0 - 2 * zhw)} y1={zY(y0 - 2 * zhw * dn)} x2={zX(x0 + 2 * zhw)} y2={zY(y0 + 2 * zhw * dn)} stroke={VIOLET} strokeWidth="2.5" strokeDasharray="8 5" />}
          <line x1={zX(x0 - 2 * zhw)} y1={zY(y0 - 2 * zhw * k)} x2={zX(x0 + 2 * zhw)} y2={zY(y0 + 2 * zhw * k)} stroke={ORANGE} strokeWidth="2.5" />
          <circle cx={zX(xq)} cy={zY(yq)} r="6" fill={GREEN} stroke={INK} strokeWidth="2" />
          <circle cx={zc.x} cy={zc.y} r="6" fill={YELLOW} stroke={INK} strokeWidth="2" />
          <text x={zc.x - (dx > 0 ? 10 : -10)} y={zc.y - 9} fontSize="13" fontWeight="900" textAnchor={dx > 0 ? 'end' : 'start'} {...halo}>P</text>
          <text x={zX(xq) + (dx > 0 ? 10 : -10)} y={zY(yq) - 9} fontSize="13" fontWeight="900" textAnchor={dx > 0 ? 'start' : 'end'} {...halo}>Q</text>
        </g>
      ) : (
        <g pointerEvents="none">
          <text x={RX + RW / 2} y={384} fontSize="13" textAnchor="middle" fill={GRAY}>{qOk ? 'Δx 还比较大，主图里看得清。' : 'Q 不存在，放大镜里没有可看的。'}</text>
          <text x={RX + RW / 2} y={406} fontSize="13" textAnchor="middle" fill={GRAY}>Δx 越小，这里把 P 附近放得越大。</text>
        </g>
      )}
    </g>
  ) : null;


  const verdict: Ln = !dOk ? { t: '尖点：没有切线，却是极小值点', c: RED, b: true }
    : dn > 1e-9 ? { t: 'f′ > 0：切线上倾，f(x) 在递增', c: GREEN, b: true }
      : dn < -1e-9 ? { t: 'f′ < 0：切线下倾，f(x) 在递减', c: RED, b: true }
        : { t: ck?.k === 'flat' ? 'f′ = 0，但两侧同号：不是极值' : `f′ = 0：切线水平，${ck?.k === 'max' ? '极大值' : ck?.k === 'min' ? '极小值' : '看两侧'}`, c: ORANGE, b: true };
  const t2y = 138, t2h = 48 + F.rows.length * 20 + 6;
  const side2 = mode === 'prime' ? (
    <g>
      {card(RX, 8, RW, 122, textRows([
        { t: `f(x) = ${F.name}`, c: BLUE, b: true, s: 15 },
        { t: `f′(x) = ${F.dName}`, c: VIOLET, b: true, s: fn === 'abs' ? 13 : 15 },
        { t: `x₀ = ${xn(x0)}，f(x₀) ${eqs(y0, 3)}` },
        dOk ? { t: `f′(x₀) = ${F.dSub(x0)} ${eqs(dn, 3)}`, c: verdict.c, b: true } : { t: 'f′(0) 不存在：左侧 −1，右侧 1', c: RED, b: true },
        verdict,
      ], 12, 24))}
      {card(RX, t2y, RW, t2h, (
        <>
          <text x="12" y="18" fontSize="13" fontWeight="700">列表：f′ 的正负 ↔ f(x) 的增减</text>
          <text x="12" y="38" fontSize="12" fill={GRAY}>x</text>
          <text x="128" y="38" fontSize="12" fill={GRAY} textAnchor="middle">f′(x)</text>
          <text x="214" y="38" fontSize="12" fill={GRAY} textAnchor="middle">f(x)</text>
          <line x1="8" x2={RW - 8} y1="44" y2="44" stroke={INK} strokeOpacity="0.25" />
          {F.rows.map((r, i) => {
            const on = rowOn(r), pt = r.a === r.b, here = pt ? Math.abs(x0 - r.a) < 1e-9 : x0 > r.a && x0 < r.b;
            const c = !on ? '#B9B6C2' : r.f.includes('递增') ? GREEN : r.f.includes('递减') ? RED : ORANGE;
            return (
              <g key={i}>
                {here && <rect x="6" y={47 + i * 20} width={RW - 12} height="19" rx="3" fill={YELLOW} fillOpacity="0.45" />}
                <text x="12" y={62 + i * 20} fontSize="13" fontWeight={pt ? 700 : 500}>{r.x}</text>
                <text x="128" y={62 + i * 20} fontSize="13" fontWeight="700" textAnchor="middle" fill={c}>{on ? r.d : '?'}</text>
                <text x="214" y={62 + i * 20} fontSize="13" fontWeight="700" textAnchor="middle" fill={c}>{on ? r.f : '?'}</text>
              </g>
            );
          })}
        </>
      ))}
      {card(RX, t2y + t2h + 8, RW, 136, textRows([
        { t: 'f′(x) > 0 的区间 ⇒ f(x) 递增', c: GREEN, b: true },
        { t: 'f′(x) < 0 的区间 ⇒ f(x) 递减', c: RED, b: true },
        { t: 'f′ 在 x₀ 左正右负 ⇒ 极大值' },
        { t: 'f′ 在 x₀ 左负右正 ⇒ 极小值' },
        { t: 'f′(x₀) = 0 但两侧同号 ⇒ 不是极值', c: ORANGE, b: true },
        { t: '不可导的尖点也可能是极值点', c: GRAY },
      ], 12, 24))}
    </g>
  ) : null;

  const fitT = (full2: string, short: string, size = 13) => (tw(full2, size) <= RW - 24 ? full2 : short);
  const ptSlope = (x1: number, y1: number, m: number, yv = 'y', xv = 'x') => `${yv} − ${par(y1)} = ${par(m)}(${xv} − ${par(x1)})`;
  const t3rows: Ln[] = dOk ? [
    { t: '看清这条切线', b: true },
    { t: `k = ${n(dn, 3)}：x 每增加 1，切线上的 y ${dn >= 0 ? '增加' : '减少'} ${n(Math.abs(dn), 3)}` },
    { t: `与 y 轴交于 (0, ${n(b0)})，即截距 b = ${n(b0)}` },
    ...(fn === 'abs' ? [{ t: `x ${x0 > 0 ? '> 0' : '< 0'} 时 |x| = ${x0 > 0 ? 'x' : '−x'}：切线和这一支重合`, c: ORANGE, b: true }] : []),
    ...others.slice(0, 2).map((r) => ({ t: `还和曲线交于 (${n(r)}, ${n(F.f(r))})${inView(r, F.f(r)) ? '' : '（画面外）'}`, c: ORANGE, b: true })),
    ...(crossing ? [{ t: '切线在切点处穿过了曲线', c: ORANGE, b: true }] : []),
    ...(!others.length && !crossing && fn !== 'abs' ? [{ t: '画面里只有切点这一个公共点', c: GRAY }] : []),
  ] : [{ t: '看清这条切线', b: true }, { t: '尖点处的两条红虚线方向不同，', c: RED }, { t: '合不成一条切线', c: RED }];
  const side3 = mode === 'tangent' ? (isFall ? (
    <g>
      {card(RX, 8, RW, 146, textRows([
        { t: '瞬时速度 = 位移对时间的导数', c: VIOLET, b: true, s: 14 },
        { t: 's(t) = 5t²（自由落体，g 取 10 m/s²）' },
        { t: 'v(t) = s′(t) = 10t' },
        { t: `t₀ = ${n(x0)} s：s = 5 × ${par(x0)}² = ${n(y0)} m` },
        { t: `v = s′(${n(x0)}) = 10 × ${par(x0)} = ${n(dn)} m/s`, c: VIOLET, b: true },
        { t: `切线：${ptSlope(x0, y0, dn, 's', 't')}` },
      ], 12, 24, 21), VIOLET)}
      {card(RX, 162, RW, 142, (
        <>
          <text x="12" y="20" fontSize="13" fontWeight="700">平均速度 v̄ = Δs/Δt（t₀ 到 t₀ + Δt）</text>
          {[1, 0.1, 0.01, 0.001].map((h, i) => <text key={h} x="12" y={44 + i * 21} fontSize="13">{`Δt = ${n(h, 3)} s：v̄ = ${n((F.f(x0 + h) - y0) / h, 4)} m/s`}</text>)}
          <text x="12" y="132" fontSize="13" fontWeight="700" fill={VIOLET}>{`Δt → 0：v̄ → ${n(dn)} m/s，就是瞬时速度`}</text>
        </>
      ))}
      {card(RX, 312, RW, 140, textRows([
        { t: 's-t 图像上：', b: true },
        { t: '割线的斜率 = 这段时间的平均速度', c: ORANGE },
        { t: '切线的斜率 = 这一时刻的瞬时速度', c: VIOLET, b: true },
        { t: 't 越大切线越陡：下落越来越快' },
        { t: 't = 0 时 v = 0，切线是水平的', c: GRAY },
      ], 12, 26, 24))}
    </g>
  ) : (
    <g>
      {card(RX, 8, RW, 146, textRows(dOk ? [
        { t: '在点 P 处的切线方程', c: VIOLET, b: true, s: 14 },
        { t: '公式：y − f(x₀) = f′(x₀)(x − x₀)', c: GRAY },
        { t: fitT(`① 切点：f(${xn(x0)}) = ${F.fSub(x0)} ${eqs(y0)}`, `① 切点：f(${xn(x0)}) ${eqs(y0)}`) },
        { t: fitT(`② 斜率：k = f′(${xn(x0)}) = ${F.dSub(x0)} ${eqs(dn)}`, `② 斜率：k = f′(${xn(x0)}) ${eqs(dn)}`) },
        { t: `③ 代入：${ptSlope(x0, y0, dn)}` },
        { t: `④ 化简：${lineTxt(dn, b0)}`, c: VIOLET, b: true, s: 15 },
      ] : [
        { t: '在点 P 处的切线方程', c: VIOLET, b: true, s: 14 },
        { t: '① 切点：f(0) = |0| = 0' },
        { t: '② 斜率：f′(0) 不存在', c: RED, b: true },
        { t: '右侧割线斜率 → 1，左侧 → −1' },
        { t: '③ 没有切线，方程写不出来', c: RED, b: true },
      ], 12, 24, 21), dOk ? VIOLET : RED)}
      {card(RX, 162, RW, 132, textRows(t3rows.slice(0, 5), 12, 22, 23))}
      {card(RX, 302, RW, 150, textRows([
        { t: '易错提醒', c: RED, b: true },
        { t: dOk ? `✗ 斜率不是 f(${xn(x0)}) ${eqs(y0)}，而是 f′(${xn(x0)}) ${eqs(dn)}` : '✗ 尖点处不能硬写 k = 0' },
        { t: '✗ 切线 ≠「只有一个公共点」的直线' },
        { t: '✗「过点 P 的切线」：P 不一定是切点，' },
        { t: '　和「在点 P 处的切线」不是一回事' },
        { t: '✓ 先求切点和 f′(x₀)，再用点斜式', c: GREEN, b: true },
      ], 12, 24, 22))}
    </g>
  )) : null;


  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="导数：割线变切线、导函数与切线方程">
      <defs>
        <clipPath id="derivative-main"><rect x="0" y="0" width={GW} height={H} /></clipPath>
        <clipPath id="derivative-phys"><rect x="0" y="0" width="436" height={H} /></clipPath>
        <clipPath id="derivative-top"><rect x={L2 - 10} y={T1 - 8} width={R2 - L2 + 16} height={B1 - T1 + 10} /></clipPath>
        <clipPath id="derivative-bot"><rect x={L2 - 10} y={T2 - 6} width={R2 - L2 + 16} height={B2 - T2 + 10} /></clipPath>
        <clipPath id="derivative-zoom"><rect x={ZX0} y={ZY0} width={ZW} height={ZH} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {mainEl}
      {fallEl}
      {mode2}
      {side1}
      {side2}
      {side3}
    </svg>
  );

  // ---------- 老师的讲解 ----------
  let say: React.ReactNode;
  let mood: 'happy' | 'think' | 'wow' | 'oops' = 'happy';
  if (mode === 'secant') {
    if (animOn) {
      const a = anim.current;
      say = <>Q 从 P 的<b>{a.side > 0 ? '右' : '左'}边</b>逼近：Δx = {nd(dx)}，割线斜率 Δy/Δx = <b>{qOk ? n(k, 4) : '无意义'}</b>。{Math.abs(dx) < 0.05 ? '主图里 Q 已经和 P 挤在一起了，看右下角的放大镜。' : '割线绕着 P 转动，越来越贴近曲线在 P 点的方向。'}{a.side < 0 ? '右边已经记进表格，现在换左边。' : ''}</>;
      mood = 'think';
    } else if (!qOk) {
      say = <>x₀ + Δx = {n(xq, 4)} ≤ 0，不在 ln x 的定义域 (0, +∞) 里：<b>Q 根本不存在</b>，f(x₀ + Δx) 没有意义。Δx 可正可负，但必须让 x₀ + Δx 仍在定义域内——把 |Δx| 调小，或者把 P 往右拖。</>;
      mood = 'oops';
    } else if (!dOk) {
      say = animDone
        ? <>结果出来了：Q 从右边来，Δy/Δx 一直是 1；从左边来，一直是 −1。<b>左右两侧的极限不相等，所以 |x| 在 x = 0 处不可导</b>。放大镜放多大都还是尖的，两条红虚线是两个不同的「极限位置」，这里没有切线。</>
        : <>P 在 |x| 的尖点 O 上：Δx {'>'} 0 时 Δy/Δx = |Δx|/Δx = <b>1</b>，Δx {'<'} 0 时等于 <b>−1</b>，Δx 再小也不变。点「让 Δx → 0」从两边逼近，看两侧的结果一样不一样。</>;
      mood = animDone ? 'oops' : 'think';
    } else if (animDone) {
      say = <>两边都试过了：Δx 从右、从左趋于 0，平均变化率都趋向同一个数 <b>{n(dn, 4)}</b>。这个极限就是导数 <b>f′({xn(x0)}) = {n(dn, 4)}</b>，割线的极限位置就是紫色的切线。换一个 P 或换一个函数再试试。</>;
      mood = 'wow';
    } else if (Math.abs(dx) <= 0.01 + 1e-12) {
      say = <>Δx = {nd(dx)}：割线斜率 {n(k, 4)}，切线斜率 f′({xn(x0)}) = {n(dn, 4)}，只差 {n(Math.abs(k - dn), 4)}。右下角的放大镜把 P 附近放大了约 {magTxt} 倍：曲线几乎就是一条直线，割线和切线快要重合——<b>Δx → 0 时，割线的极限位置就是切线</b>。</>;
      mood = 'wow';
    } else {
      say = <>割线 PQ 的斜率就是平均变化率：Δy/Δx = {n(dy, dec)} ÷ {par(dx, 4)} {eqs(k, 4)}。{dx < 0 ? 'Δx 是负数：Q 在 P 的左边，Δy 也照样用「Q 的纵坐标减 P 的」，比值仍是割线斜率。' : ''}{ck && !showTan ? '这里 f′ = 0，点「显示切线」看看切线是什么样。' : ''}把 Δx 调小（Δx 不能等于 0，否则是 0/0，没有意义），或者拖绿点 Q 靠近 P，也可以点「让 Δx → 0」。</>;
    }
  } else if (mode === 'prime') {
    if (walking) {
      say = <>P 正从左往右走，下面同步描出 f′(x)：{!dOk ? '这里是尖点，f′ 不存在' : dn > 1e-9 ? 'f′ > 0（绿），切线上倾，f(x) 在增' : dn < -1e-9 ? 'f′ < 0（红），切线下倾，f(x) 在减' : '这里 f′ = 0，切线水平'}。经过 f′ = 0 或尖点时会停一下。（自己拖着走才算完成任务哦）</>;
      mood = 'think';
    } else if (ck?.k === 'max' || ck?.k === 'min') {
      const mx = ck.k === 'max';
      say = <>f′({xn(x0)}) = 0，切线水平。左边 f′ {mx ? '> 0（在增）' : '< 0（在减）'}，右边 f′ {mx ? '< 0（在减）' : '> 0（在增）'}：f′ <b>{mx ? '由正变负' : '由负变正'}</b>，所以 f({xn(x0)}) = {n(y0)} 是<b>{mx ? '极大值' : '极小值'}</b>。</>;
      mood = 'wow';
    } else if (ck?.k === 'flat') {
      say = <>陷阱！f′(0) = 0，切线水平，但 x = 0 <b>不是极值点</b>：左右两边 f′ = 3x² 都大于 0，f(x) 一直在增，只是在 0 处「平了一下」。f′(x₀) = 0 只是极值的必要条件，还要看 f′ 在两侧是否变号。</>;
      mood = 'oops';
    } else if (ck?.k === 'corner') {
      say = <>x = 0 是 |x| 的尖点：左边 f′ = −1（在减），右边 f′ = 1（在增），f′(0) 不存在，但 f(0) = 0 照样是<b>极小值</b>。所以极值点不一定满足 f′ = 0，也可能是不可导的点。</>;
      mood = 'think';
    } else if (tableDone && F.crit.length) {
      say = <>表格填满了：<b>f′ {'>'} 0 的区间上 f(x) 递增，f′ {'<'} 0 的区间上 f(x) 递减</b>；f′ 在某点两侧变号，那里才是极值点。{fn === 'cube' ? 'x³ 在 0 处 f′ = 0 却没有变号，所以不是极值。' : ''}换一个函数再描一遍。</>;
      mood = 'wow';
    } else if (!F.crit.length) {
      say = <>{fn === 'exp' ? 'f′(x) = eˣ 永远大于 0' : 'f′(x) = 1/x 在 x > 0 时永远大于 0'}：切线处处向上倾斜，f(x) 在定义域上一直递增，<b>没有极值，也找不到水平切线</b>。现在 f′({xn(x0)}) {eqs(dn, 3)}。{fn === 'ln' ? 'x 越大 f′ 越小：曲线一直在升，只是越升越慢。' : 'x 越大 f′ 越大：越升越快。'}</>;
    } else if (dn > 0) {
      say = <>f′({xn(x0)}) {eqs(dn, 3)} {'>'} 0：切线向上倾斜，f(x) 在这里<b>递增</b>（绿色）；下面 f′(x) 的图像在 x 轴<b>上方</b>。拖着 P（也可以在图上任意处左右拖）越过切线水平的点，看看 f′ 的符号会怎样。</>;
    } else {
      say = <>f′({xn(x0)}) {eqs(dn, 3)} {'<'} 0：切线向下倾斜，f(x) 在这里<b>递减</b>（红色）；下面 f′(x) 的图像在 x 轴<b>下方</b>。拖着 P（也可以在图上任意处左右拖）越过切线水平的点，看看 f′ 的符号会怎样。</>;
    }
  } else if (isFall) {
    say = <>自由落体 s = 5t²（g 取 10 m/s²）：t₀ = {n(x0)} s 时已经下落 {n(y0)} m，瞬时速度 v = s′({n(x0)}) = 10 × {par(x0)} = <b>{n(dn)} m/s</b>，正是 s-t 图像上切线的斜率。右边的平均速度 Δs/Δt 在 Δt → 0 时也趋向 {n(dn)} m/s。{x0 === 0 ? '刚释放时速度为 0，切线是水平的。' : '拖动 P 换一个时刻。'}</>;
    mood = x0 === 0 ? 'think' : 'happy';
  } else if (!dOk) {
    say = <>|x| 在 x = 0 处<b>没有切线</b>：左边割线斜率趋向 −1，右边趋向 1，导数不存在，切线方程写不出来。图上两条红虚线只是左右两侧各自的「半切线」，方向不同，合不成一条直线。</>;
    mood = 'oops';
  } else {
    const r0 = others[0];
    say = <>求切线方程三步：切点 ({n(x0)}, {n(y0)})，斜率 k = f′({xn(x0)}) {eqs(dn)}，代入点斜式 {ptSlope(x0, y0, dn)}，化简得 <b>{lineTxt(dn, b0)}</b>。{r0 !== undefined
      ? <>注意：这条切线还和曲线交于 ({n(r0)}, {n(F.f(r0))}){inView(r0, F.f(r0)) ? '' : '（在画面外）'}——<b>切线可以和曲线有不止一个公共点</b>。</>
      : crossing ? <>注意：切线在切点处<b>穿过</b>了曲线，切点两侧的曲线分在切线两边——切线不一定「只碰一下」。</>
        : fn === 'abs' ? <>x₀ 不在 0 时 |x| 就是一条射线，切线和这一支完全重合。</>
          : '拖动 P 换一个切点，看方程怎么变。'}</>;
    mood = r0 !== undefined || crossing ? 'wow' : 'happy';
  }

  const items: [string, React.ReactNode][] =
    mode === 'secant' ? [
      ['x₀', xn(x0)],
      ['Δx', nd(dx)],
      ['割线斜率 Δy/Δx', qOk ? n(k, 4) : '无意义'],
      ['切线斜率 f′(x₀)', dOk ? n(dn, 4) : '不存在（尖点）'],
    ] : mode === 'prime' ? [
      ['x₀', xn(x0)],
      ['f(x₀)', n(y0, 3)],
      ['f′(x₀)', dOk ? n(dn, 3) : '不存在'],
      ['这里', !dOk ? '尖点，不可导' : dn > 1e-9 ? '递增 ↗' : dn < -1e-9 ? '递减 ↘' : '切线水平'],
    ] : isFall ? [
      ['时刻 t₀', `${n(x0)} s`],
      ['已下落 s(t₀)', `${n(y0)} m`],
      ['瞬时速度 v = s′(t₀)', `${n(dn)} m/s`],
      ['切线', lineTxt(dn, b0, 's', 't')],
    ] : [
      ['切点 P', `(${n(x0)}, ${n(y0)})`],
      ['斜率 k = f′(x₀)', dOk ? n(dn, 3) : '不存在'],
      ['切线方程', dOk ? lineTxt(dn, b0) : '没有切线'],
      ['与 y 轴交点', dOk ? `(0, ${n(b0)})` : '—'],
    ];

  const toggleAnim = () => { if (animOn) { sfx.tap(); setAnimOn(false); } else startAnim(); };
  const toggleWalk = () => { if (walking) { sfx.tap(); setWalking(false); } else startWalk(); };
  const clearTrace = () => { sfx.tap(); setWalking(false); trace.current = { key: fn, bins: new Uint8Array(NB + 1) }; markTrace(x0, x0); redraw((r) => r + 1); };

  return (
    <ItemShell
      id="derivative"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={changeMode} options={[['secant', '割线变切线'], ['prime', '导函数'], ['tangent', '切线方程']]} />
          {!isFall && <Seg value={fn} onChange={changeFn} options={FN_OPTS} />}
          {mode === 'secant' && (
            <>
              <Slider label="Δx" value={dxIndex} min={0} max={DXS.length - 1} step={1} format={() => nd(dx)} onChange={(i) => setDxUser(DXS[i])} color="var(--orange)" />
              <button type="button" className="btn sm sun" onClick={toggleAnim}>{animOn ? '停止' : '让 Δx → 0'}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setShowTan(!showTan); }} disabled={!dOk}>{showTan ? '隐藏切线' : '显示切线'}</button>
            </>
          )}
          {mode === 'prime' && (
            <>
              <button type="button" className="btn sm sun" onClick={toggleWalk}>{walking ? '暂停' : '让 P 走一遍'}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setFull(!full); }}>{full ? '隐藏完整的 f′(x)' : '显示完整的 f′(x)'}</button>
              <button type="button" className="btn sm ghost" onClick={clearTrace}>清除描迹</button>
            </>
          )}
          {mode === 'tangent' && <button type="button" className="btn sm" onClick={togglePhys}>{phys ? '回到数学函数' : '物理意义：s = 5t²'}</button>}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="已知 f(x) = x³ − 3x。（1）求 f′(2)；（2）曲线 y = f(x) 在 x = 2 处的切线方程写成 y = kx + b，求 k 和 b；（3）求 f(x) 的极小值。"
          fields={[{ label: '（1）f′(2)', answer: 9, tol: 0.01 }, { label: '（2）k', answer: 9, tol: 0.01 }, { label: '（2）b', answer: -16, tol: 0.01 }, { label: '（3）极小值', answer: -2, tol: 0.01 }]}
          hint="f′(x) = 3x² − 3；切点是 (2, f(2))，斜率是 f′(2)，用点斜式；令 f′(x) = 0，再看两侧 f′ 的符号。负数请用英文减号输入。"
          solution={<p>（1）f′(x) = 3x² − 3，f′(2) = 3 × 4 − 3 = 9。（2）f(2) = 8 − 6 = 2，切点 (2, 2)，斜率 k = f′(2) = 9，切线 y − 2 = 9(x − 2)，即 y = 9x − 16，所以 k = 9，b = −16。（3）令 f′(x) = 3x² − 3 = 0，得 x = −1 或 x = 1。x {'<'} −1 时 f′ {'>'} 0，−1 {'<'} x {'<'} 1 时 f′ {'<'} 0，x {'>'} 1 时 f′ {'>'} 0，所以 f(x) 在 x = 1 处取得极小值 f(1) = 1 − 3 = −2（在 x = −1 处取得极大值 2）。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
