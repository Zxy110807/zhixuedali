import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', MUTED = '#6B6874';
// 深色太空底板上要更亮的颜色才看得清
const L_BLUE = '#7FA8FF', L_ORANGE = '#FF9A5C', L_GREEN = '#4ADE9A', L_VIOLET = '#C9B4FF', L_RED = '#FF8A80', SPACE = '#141A2E';
const haloS = { paintOrder: 'stroke', stroke: SPACE, strokeWidth: 4, strokeLinejoin: 'round' } as const;

type Mode = 'heights' | 'transfer' | 'chase';
type View = 'far' | 'mid' | 'near';
type Body = { x: number; y: number; vx: number; vy: number };
type Ev = { burned?: boolean; hold?: boolean; docked?: boolean; crash?: boolean };

// —— 物理量纲 ——
// 长度用地球半径 R = 6400 km，时间用 τ = R/v₁ = 800 s，速度用第一宇宙速度 v₁ = √(gR) = 8 km/s（g 取 10 m/s²）。
// 这样无量纲化之后 GM = 1：加速度 a = 1/r²，圆轨道速度 v = √(1/r)，周期 T = 2π√(r³)，画面上的数都按真实比例算。
const R_KM = 6400, G0 = 10, V1 = 8, TAU = 800, GM = 4.096e14;
const R2 = 2; // 高圆轨道半径（单位 R）
const SYNC_R = Math.cbrt((24 * 3600 / TAU) ** 2 / (4 * Math.PI ** 2)); // T = 24 h 的轨道半径 ≈ 6.66R
const HMAX = 0.002; // 辛积分步长上限（单位 τ）：近地轨道一圈约 3100 步
const RATE: Record<Mode, number> = { heights: 2.09, transfer: 2.09, chase: 3.14 }; // 正常速度下屏幕每秒走多少 τ
const VIEW_R: Record<View, number> = { far: 30, mid: 62, near: 95 }; // 画面比例尺：1R 多少像素
const MODE_VIEW: Record<Mode, View> = { heights: 'far', transfer: 'near', chase: 'mid' };
const CX = 243, CY = 230; // 地球中心在画面里的位置

const speed = (b: Body) => Math.hypot(b.vx, b.vy);
const radius = (b: Body) => Math.hypot(b.x, b.y);
const vCirc = (r: number) => Math.sqrt(1 / r);
const vK = (v: number) => v * V1; // 无量纲速度 → km/s
const periodH = (a: number) => (2 * Math.PI * Math.sqrt(a ** 3) * TAU) / 3600; // 周期（小时）
const accAt = (r: number) => G0 / (r * r); // 向心加速度（m/s²）
const km = (r: number) => Math.round(r * R_KM);
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n: number) => String(n).split('').map((c) => (c === '-' ? '⁻' : SUP[Number(c)])).join('');
const sci = (v: number, d = 2) => { const e = Math.floor(Math.log10(Math.abs(v))); return `${(v / 10 ** e).toFixed(d)}×10${sup(e)}`; };
const signed = (v: number, d = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;
const f2 = (v: number) => v.toFixed(2);
const circ = (r: number, th: number): Body => ({ x: r * Math.cos(th), y: r * Math.sin(th), vx: -vCirc(r) * Math.sin(th), vy: vCirc(r) * Math.cos(th) });

/** 速度 Verlet（辛积分）：能量误差有界，轨道形状不会一圈圈漂走。 */
function verlet(b: Body, h: number) {
  const acc = (x: number, y: number) => { const r2 = x * x + y * y, k = 1 / (r2 * Math.sqrt(r2)); return [-x * k, -y * k]; };
  const [ax, ay] = acc(b.x, b.y);
  const nx = b.x + b.vx * h + 0.5 * ax * h * h, ny = b.y + b.vy * h + 0.5 * ay * h * h;
  const [bx, by] = acc(nx, ny);
  b.vx += 0.5 * (ax + bx) * h; b.vy += 0.5 * (ay + by) * h; b.x = nx; b.y = ny;
}

type El = { a: number; e: number; w: number; rp: number; ra: number; en: number };
/** 由位置和速度反推轨道要素：半长轴 a、离心率 e、近地点方位角 w、近/远地点半径。 */
function elements(b: Body): El {
  const r = radius(b), en = (b.vx * b.vx + b.vy * b.vy) / 2 - 1 / r, a = -1 / (2 * en);
  const hz = b.x * b.vy - b.y * b.vx, ex = b.vy * hz - b.x / r, ey = -b.vx * hz - b.y / r, e = Math.hypot(ex, ey);
  return { a, e, w: Math.atan2(ey, ex), rp: a * (1 - e), ra: a * (1 + e), en };
}

/** 轨道在 +x 轴（'P'）或 −x 轴（'Q'）上的拱点半径。圆轨道只在 r = R（P）或 r = 2R（Q）时才能点火。 */
function apsisR(el: El, at: 'P' | 'Q'): number | null {
  const want = at === 'P' ? 1 : R2;
  if (!(el.a > 0) || !Number.isFinite(el.a)) return null;
  if (el.e < 0.01) return Math.abs(el.a - want) < 0.03 ? el.a : null;
  if (Math.abs(Math.sin(el.w)) > 0.02) return null; // 拱线不在 x 轴上：轨道不经过这个点
  const peri = Math.cos(el.w) > 0; // 近地点在 +x 一侧
  return at === 'P' ? (peri ? el.rp : el.ra) : (peri ? el.ra : el.rp);
}

/** 卫星恰好在 at 点时的状态（速度垂直于半径）。 */
function bodyAtApsis(el: El, at: 'P' | 'Q'): Body | null {
  const r = apsisR(el, at);
  if (r === null) return null;
  const v = Math.sqrt(Math.max(0, 2 / r - 1 / el.a));
  return { x: at === 'P' ? r : -r, y: 0, vx: 0, vy: at === 'P' ? v : -v };
}

/** 沿速度方向改变 dv（km/s）后的状态；会倒转或挣脱地球引力时返回 null。 */
function afterBurn(b: Body, dv: number): Body | null {
  const v = speed(b), nv = v + dv / V1;
  if (!(nv > 0.2)) return null;
  const nb = { ...b, vx: (b.vx * nv) / v, vy: (b.vy * nv) / v }, el = elements(nb);
  return el.en < -0.02 && Number.isFinite(el.a) ? nb : null;
}

function conicPath(el: El, X: (x: number) => number, Y: (y: number) => number) {
  if (!(el.a > 0) || !Number.isFinite(el.a)) return '';
  const { a, e, w } = el, b = a * Math.sqrt(Math.max(0, 1 - e * e)), cw = Math.cos(w), sw = Math.sin(w);
  const cx = -a * e * cw, cy = -a * e * sw, n = 96;
  let d = '';
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * 2 * Math.PI, u = a * Math.cos(t), v = b * Math.sin(t);
    d += `${i ? 'L' : 'M'}${X(cx + u * cw - v * sw).toFixed(1)} ${Y(cy + u * sw + v * cw).toFixed(1)}`;
  }
  return d + 'Z';
}

const pushTrail = (tr: [number, number][], x: number, y: number) => { tr.push([x, y]); if (tr.length > 220) tr.shift(); };
const dist = (p: Body, q: Body) => Math.hypot(p.x - q.x, p.y - q.y);

// —— 模式一：不同高度的卫星 ——
type HSim = { t: number; b: Body[] };
const FIXED = [
  { name: '近地', r: 1, color: L_BLUE },
  { name: '中圆', r: R2, color: L_GREEN },
  { name: '同步', r: SYNC_R, color: L_VIOLET },
];
const freshH = (mineR: number): HSim => ({ t: 0, b: [circ(1, 1.2), circ(R2, 2.6), circ(SYNC_R, 0.5), circ(mineR, 4)] });
function stepH(s: HSim, dt: number) {
  const n = Math.max(1, Math.ceil(dt / HMAX)), h = dt / n;
  for (let i = 0; i < n; i++) for (const b of s.b) verlet(b, h);
  s.t += dt;
}

// —— 模式二：变轨 ——
type TEll = { a: number; rp: number; ra: number; vP: number; vQ: number | null; aP: number; aQ: number | null; drift: number | null };
type TSim = {
  t: number; b: Body; trail: [number, number][];
  armed: { at: 'P' | 'Q'; dv: number } | null; // 预约：下次经过该点时点火
  holdNext: 'P' | 'Q' | null; // 下次到哪个点时自动暂停
  hold: 'P' | 'Q' | null; // 正停在哪个点
  burns: { at: 'P' | 'Q'; dv: number }[];
  E: TEll | null; // 这次转移椭圆上实测的 P、Q 速度和加速度
  high: boolean; aQ3: number | null; // 是否已在高圆轨道上；在 Q 点实测的加速度
  flash: { x: number; y: number; t: number } | null;
  crash: boolean;
};
const freshT = (): TSim => ({
  t: 0, b: circ(1, 0.3), trail: [], armed: null, holdNext: 'P', hold: null, burns: [], E: null, high: false, aQ3: null, flash: null, crash: false,
});

function doBurnT(s: TSim, at: 'P' | 'Q', dv: number) {
  const nb = afterBurn(s.b, dv);
  if (!nb) return false;
  const el = elements(nb), r = radius(nb), v = speed(nb);
  s.b = nb; s.burns = [...s.burns.slice(-5), { at, dv }];
  s.flash = { x: nb.x, y: nb.y, t: s.t };
  s.hold = null; s.holdNext = at === 'P' ? 'Q' : 'P';
  const ellipse = el.e > 0.01;
  s.high = !ellipse && Math.abs(el.a - R2) < 0.08;
  if (at === 'P') s.E = ellipse ? { a: el.a, rp: el.rp, ra: el.ra, vP: v, vQ: null, aP: accAt(r), aQ: null, drift: null } : null;
  else {
    if (s.E) { s.E.vQ = v; s.E.aQ = accAt(r); } // 椭圆上 Q 点的实测值
    if (s.high) s.aQ3 = accAt(r);
  }
  return true;
}

/** 卫星穿过 x 轴上的 P 或 Q 点：记录实测值、执行预约的点火，或在这里自动暂停。 */
function crossT(s: TSim, at: 'P' | 'Q', ev: Ev) {
  const el = elements(s.b), v = speed(s.b), r = radius(s.b);
  if (s.E) {
    const drift = (Math.abs(Math.asin(Math.sin(el.w))) * 180) / Math.PI; // 拱线偏离 x 轴的角度
    if (at === 'P') { s.E.vP = v; s.E.aP = accAt(r); s.E.drift = drift; } else { s.E.vQ = v; s.E.aQ = accAt(r); s.E.drift = drift; }
  } else if (s.high && at === 'Q') s.aQ3 = accAt(r);
  if (s.armed && s.armed.at === at) { const ok = doBurnT(s, at, s.armed.dv); s.armed = null; if (ok) ev.burned = true; }
  else if (s.holdNext === at) { s.holdNext = null; s.hold = at; ev.hold = true; }
}

function stepT(s: TSim, dt: number): Ev {
  const ev: Ev = {};
  let left = dt;
  while (left > 1e-9 && !ev.hold && !ev.crash) {
    const h = Math.min(HMAX, left), pre = s.b;
    verlet(s.b, h);
    left -= h; s.t += h;
    if (pre.y < 0 && s.b.y >= 0) {
      // 逆时针穿过 x 轴：x > 0 是 P，x < 0 是 Q。二分到恰好穿过的那一刻，保证点火位置精确。
      let lo = 0, hi = h;
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2, c = { ...pre }; verlet(c, mid); if (c.y >= 0) hi = mid; else lo = mid; }
      const c = { ...pre }; verlet(c, hi); c.y = 0;
      const at: 'P' | 'Q' = c.x > 0 ? 'P' : 'Q', r = apsisR(elements(c), at);
      if (r !== null && Math.abs(Math.abs(c.x) - r) < 0.02) { s.b = c; left += h - hi; s.t -= h - hi; crossT(s, at, ev); }
    }
    if (radius(s.b) < 1) { s.crash = true; ev.crash = true; }
  }
  pushTrail(s.trail, s.b.x, s.b.y);
  return ev;
}

// —— 模式三：追及对接 ——
const R0 = 2; // 两艘飞船所在的圆轨道
const GAP = Math.PI / 3; // B 领先 A 60°
/** 让 A 恰好在转满一圈、回到远地点时追上 B 的相位轨道：2π(1 − (a/R0)^1.5) = 60°。 */
const AP = R0 * Math.pow(1 - GAP / (2 * Math.PI), 2 / 3);
const DVC = (Math.sqrt(2 / R0 - 1 / AP) - vCirc(R0)) * V1; // 在 r = R0 处点一次火需要的速度改变量（约 −0.38 km/s）
type CSim = {
  t: number; A: Body; B: Body; trailA: [number, number][]; dHist: [number, number][];
  armed: number | null; holdNext: boolean; skip: number; hold: boolean;
  burns: number[]; docked: boolean; crash: boolean;
  minGap: number; // 上次点火后 A 落后 B 的最小角度（度）
  flash: { x: number; y: number; t: number } | null;
};
/** A 落后 B 的角度（度），范围 −180~180；负数表示 A 在前面。 */
const gapDeg = (A: Body, B: Body) => { const d = ((((Math.atan2(B.y, B.x) - Math.atan2(A.y, A.x)) * 180) / Math.PI) % 360 + 360) % 360; return d > 180 ? d - 360 : d; };
const freshC = (): CSim => ({ t: 0, A: circ(R0, -0.6), B: circ(R0, -0.6 + GAP), trailA: [], dHist: [], armed: null, holdNext: false, skip: 0, hold: false, burns: [], docked: false, crash: false, minGap: 60, flash: null });

function doBurnC(s: CSim, dv: number, ev: Ev) {
  const nb = afterBurn(s.A, dv);
  if (!nb) return false;
  const el = elements(nb);
  s.A = nb; s.burns = [...s.burns.slice(-5), dv];
  s.flash = { x: nb.x, y: nb.y, t: s.t };
  s.minGap = gapDeg(s.A, s.B);
  ev.burned = true;
  // 点火后轨道变成椭圆：跳过第一个拱点，在第二个拱点（回到点火处）自动暂停
  if (el.e > 0.01) { s.holdNext = true; s.skip = 1; } else { s.holdNext = false; s.skip = 0; }
  if (el.e <= 0.01 && Math.abs(el.a - R0) < 0.05 && dist(s.A, s.B) < 0.25) { s.docked = true; ev.docked = true; }
  return true;
}

function stepC(s: CSim, dt: number): Ev {
  const ev: Ev = {};
  let left = dt;
  while (left > 1e-9 && !ev.hold && !ev.crash) {
    const h = Math.min(HMAX, left), pre = s.A, rv0 = pre.x * pre.vx + pre.y * pre.vy;
    verlet(s.A, h); verlet(s.B, h);
    left -= h; s.t += h;
    const rv1 = s.A.x * s.A.vx + s.A.y * s.A.vy;
    if (Math.abs(rv0) > 1e-6 && rv0 * rv1 < 0) {
      // 经过近地点或远地点（径向速度变号）：二分到变号的那一刻
      let lo = 0, hi = h;
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2, c = { ...pre }; verlet(c, mid); if ((c.x * c.vx + c.y * c.vy > 0) === rv0 > 0) lo = mid; else hi = mid; }
      const c = { ...pre }; verlet(c, hi);
      s.A = c; left += h - hi; s.t -= h - hi;
      if (s.armed !== null) { const dv = s.armed; s.armed = null; doBurnC(s, dv, ev); }
      else if (s.skip > 0) s.skip--;
      else if (s.holdNext) { s.holdNext = false; s.hold = true; ev.hold = true; }
    }
    if (radius(s.A) < 1) { s.crash = true; ev.crash = true; }
  }
  pushTrail(s.trailA, s.A.x, s.A.y);
  s.minGap = Math.min(s.minGap, gapDeg(s.A, s.B));
  s.dHist.push([(s.t * TAU) / 3600, dist(s.A, s.B)]);
  if (s.dHist.length > 900) s.dHist.splice(0, 300);
  return ev;
}

/** 带箭头的线段，箭头头部随长度缩放。 */
function Arrow({ x1, y1, x2, y2, color, w = 4, dash }: { x1: number; y1: number; x2: number; y2: number; color: string; w?: number; dash?: boolean }) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 3) return null;
  const ux = dx / len, uy = dy / len, hl = Math.min(14, len * 0.6), hw = hl * 0.6, bx = x2 - ux * hl, by = y2 - uy * hl;
  return (
    <g>
      <line x1={x1} y1={y1} x2={bx + ux} y2={by + uy} stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={dash ? '6 5' : undefined} />
      <path d={`M${x2} ${y2}L${bx - uy * hw} ${by + ux * hw}L${bx + uy * hw} ${by - ux * hw}z`} fill={color} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />
    </g>
  );
}

/** 卫星：中间是星体，两边是太阳能板。deg 是它在屏幕上的朝向，s 是缩放。 */
function Sat({ x, y, color, deg, s }: { x: number; y: number; color: string; deg: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${deg}) scale(${s})`}>
      <rect x="-18" y="-4.5" width="11" height="9" fill="#9CC3EE" stroke={INK} strokeWidth="2" />
      <rect x="7" y="-4.5" width="11" height="9" fill="#9CC3EE" stroke={INK} strokeWidth="2" />
      <path d="M-14 -4.5v9M-10.5 -4.5v9M10.5 -4.5v9M14 -4.5v9" stroke={INK} strokeWidth="1" opacity="0.45" />
      <rect x="-7" y="-6" width="14" height="12" rx="3" fill={color} stroke={INK} strokeWidth="2.5" />
    </g>
  );
}

/** 地球：按 100 个单位半径画好，再整体缩放到 Rpx 像素，描边宽度除以缩放系数保持不变。 */
function Earth({ Rpx }: { Rpx: number }) {
  const k = Rpx / 100, sw = 2 / k;
  return (
    <g transform={`translate(${CX} ${CY}) scale(${k})`}>
      <clipPath id="orbit-earth"><circle r="100" /></clipPath>
      <circle r="118" fill="#7FC8FF" opacity="0.16" />
      <circle r="100" fill="#4FA3E8" />
      <g clipPath="url(#orbit-earth)">
        <path d="M-78 -36q22 -34 56 -22q32 12 20 44q-12 32 -44 20q-34 -12 -32 -42z" fill="#63CF80" stroke={INK} strokeWidth={sw} />
        <path d="M18 6q32 -12 44 20q12 32 -20 44q-32 6 -38 -20q-6 -26 14 -44z" fill="#63CF80" stroke={INK} strokeWidth={sw} />
        <path d="M-46 58q22 -12 34 10q6 22 -16 28q-28 2 -28 -16q0 -16 10 -22z" fill="#63CF80" stroke={INK} strokeWidth={sw} />
        <path d="M30 -74q22 -6 28 10q2 16 -20 12q-18 -6 -8 -22z" fill="#63CF80" stroke={INK} strokeWidth={sw} />
        <path d="M-52 -70q26 -18 56 -6" fill="none" stroke="#fff" strokeWidth={7 / k} strokeLinecap="round" opacity="0.3" />
      </g>
      <circle r="100" fill="none" stroke={INK} strokeWidth={3 / k} />
    </g>
  );
}

const STARS = Array.from({ length: 44 }, (_, i) => [18 + (((i * 73 + 19) % 97) / 97) * 450, 18 + (((i * 41 + 7) % 89) / 89) * 424, 0.6 + (i % 3) * 0.45] as [number, number, number]);

export default function Orbit() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('heights');
  const [view, setView] = useState<View>('far');
  const [speedK, setSpeedK] = useState(1);
  const [running, setRunning] = useState(true);
  const [mineR, setMineR] = useState(1.5);
  const [dv, setDv] = useState(1.24);
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' } | null>(null);
  const [, force] = useState(0);
  const { tasks, complete } = useTasks('orbit', [
    '把「我的卫星」拖到同步轨道上（T = 24 h，r ≈ 6.6R）',
    '在 P 点加速、到 Q 点再加速，把卫星送进 r = 2R 的高圆轨道',
    '先减速再加速，让后面的飞船 A 追上并对接（直接加速会越追越落后）',
    '算出练一练里的答案',
  ]);
  const simH = useRef<HSim>(freshH(1.5));
  const simT = useRef<TSim>(freshT());
  const simC = useRef<CSim>(freshC());
  const cfg = useRef({ mode, speedK, mineR, dv });
  cfg.current = { mode, speedK, mineR, dv };

  /** 任务二：在 P 点加速、到 Q 点再加速，轨道变成 r = 2R 的圆。 */
  const judge = () => {
    const s = simT.current, n = s.burns.length;
    if (n < 2) return;
    const p = s.burns[n - 2], q = s.burns[n - 1], el = elements(s.b);
    if (p.at === 'P' && p.dv > 0 && q.at === 'Q' && q.dv > 0 && el.e < 0.02 && Math.abs(el.a - R2) < 0.08) complete(1);
  };

  useRaf(running, (dt) => {
    const c = cfg.current, simDt = dt * RATE[c.mode] * c.speedK;
    let ev: Ev = {};
    if (c.mode === 'heights') stepH(simH.current, simDt);
    else if (c.mode === 'transfer') ev = stepT(simT.current, simDt);
    else ev = stepC(simC.current, simDt);
    if (ev.burned) sfx.whoosh();
    if (ev.docked) { sfx.success(); complete(2); }
    if (ev.hold) { sfx.ding(); setRunning(false); }
    if (ev.crash) { sfx.thud(); setRunning(false); }
    judge();
    force((k) => k + 1);
  });

  const reset = () => {
    sfx.tap(); setNote(null);
    if (mode === 'heights') simH.current = freshH(mineR);
    else if (mode === 'transfer') simT.current = freshT();
    else simC.current = freshC();
    setView(MODE_VIEW[mode]); setRunning(true);
    force((k) => k + 1);
  };
  const switchMode = (m: Mode) => {
    setNote(null); setMode(m); setView(MODE_VIEW[m]);
    if (m === 'heights') simH.current = freshH(mineR);
    else if (m === 'transfer') simT.current = freshT();
    else simC.current = freshC();
    setRunning(true);
  };
  const toggle = () => {
    sfx.tap();
    if (running) { setRunning(false); return; }
    simT.current.hold = null; simC.current.hold = false; // 「继续」：不在 P/Q 点等点火，直接飞过去
    setRunning(true);
  };

  // —— 模式一：拖动「我的卫星」——
  const setMine = (r: number) => {
    const nr = clamp(Math.round(r * 20) / 20, 1, 7);
    setTouched(true);
    if (nr === cfg.current.mineR) return;
    setMineR(nr);
    const s = simH.current, b = s.b[3];
    s.b[3] = circ(nr, Math.atan2(b.y, b.x)); // 保持原来的方位角，只改半径
    if (Math.abs(periodH(nr) - 24) <= 0.4) complete(0);
  };
  const grabMine = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      setMine(Math.hypot(p.x - CX, p.y - CY) / VIEW_R[view]);
    });
  };

  // —— 模式二：点火 ——
  const fire = (at: 'P' | 'Q') => {
    const s = simT.current, el = elements(s.b), d = cfg.current.dv;
    if (s.crash) return;
    const here = bodyAtApsis(el, at);
    if (!here) {
      sfx.fail();
      setNote({
        text: at === 'P'
          ? <>现在的轨道不经过 P 点（r = R 处的拱点），不能在那里点火。{el.e < 0.01 ? `圆轨道只能在 r = R 的 P 点或 r = 2R 的 Q 点点火；现在在 r = ${f2(el.a)}R 的圆轨道上。` : ''}点「还原」重来。</>
          : <>现在的轨道在左边没有拱点（Q 点），不能在那里点火。点「还原」重来。</>,
        mood: 'oops',
      });
      return;
    }
    if (!afterBurn(here, d)) {
      sfx.fail();
      setNote({ text: <>Δv = {signed(d)} km/s 不行：{d > 0 ? '速度超过了这个位置的第二宇宙速度 √(2GM/r)，卫星会挣脱地球引力' : '速度太小，卫星会掉头或掉进大气层'}。把 Δv 调小一些。</>, mood: 'oops' });
      return;
    }
    // 卫星正停在这个点（或刚离开一点点）就立刻点火；否则预约到下一次经过时再点火
    const b = s.b, near = Math.abs(b.y) < 0.02 * radius(b) && Math.sign(b.x) === Math.sign(here.x);
    if (s.hold === at || near) { s.b = { ...here }; doBurnT(s, at, d); sfx.whoosh(); judge(); }
    else { s.armed = { at, dv: d }; sfx.tap(); }
    setNote(null);
    setRunning(true);
    force((k) => k + 1);
  };
  const grabDv = (e: React.PointerEvent) => {
    const s = simT.current;
    if (!s.hold) return;
    const b = s.b, v = speed(b), ux = b.vx / v, uy = -b.vy / v, kv = VIEW_R[view] * 0.07;
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const along = (p.x - (CX + b.x * VIEW_R[view])) * ux + (p.y - (CY - b.y * VIEW_R[view])) * uy;
      setDv(Number(clamp(Math.round((along / kv - v * V1) / 0.02) * 0.02, -2.5, 2.5).toFixed(2)));
    });
  };

  // —— 模式三：A 点火 ——
  const burnC = (d: number) => {
    const s = simC.current, ev: Ev = {};
    if (s.crash || s.docked) return;
    if (s.hold || elements(s.A).e < 0.01) { // 圆轨道上随时可点火；停在拱点时就在这里点火
      if (doBurnC(s, d, ev)) sfx.whoosh();
      s.hold = false;
      if (ev.docked) { sfx.success(); complete(2); }
    } else { s.armed = d; sfx.tap(); } // 椭圆轨道上：预约到下一个近/远地点再点火
    setNote(null);
    setRunning(true);
    force((k) => k + 1);
  };

  // —— 画面的公共部分 ——
  const Rpx = VIEW_R[view], X = (x: number) => CX + x * Rpx, Y = (y: number) => CY - y * Rpx;
  const satS = clamp(Rpx / 85, 0.55, 1.1), KV = Rpx * 0.07, KA = Rpx * 0.04; // 卫星图标大小；速度箭头每 km/s 多少像素；加速度箭头每 m/s² 多少像素
  const degOf = (b: Body) => (Math.atan2(-(Y(b.y) - CY), X(b.x) - CX) * 180) / Math.PI;
  const trailPath = (tr: [number, number][]) => tr.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('');
  const flashArt = (f: { x: number; y: number; t: number } | null, t: number) => {
    if (!f) return null;
    const k = (t - f.t) / 0.7;
    return k >= 0 && k < 1 ? <g><circle cx={X(f.x)} cy={Y(f.y)} r={8 + 34 * k} fill="none" stroke="#fff" strokeWidth={4 * (1 - k)} opacity={1 - k} /><circle cx={X(f.x)} cy={Y(f.y)} r={6 + 10 * k} fill={YELLOW} opacity={0.8 * (1 - k)} /></g> : null;
  };

  // —— 模式一的画面 ——
  const hs = simH.current, mine = hs.b[3], mr = radius(mine), mv = vCirc(mr), mT = periodH(mr), ma = accAt(mr);
  const syncOk = Math.abs(mT - 24) <= 0.4;
  const rowsH = [...FIXED.map((f) => ({ name: f.name, r: f.r, color: f.color })), { name: '我的', r: mr, color: YELLOW }];
  const heightsArt = (
    <g>
      {FIXED.map((f, i) => {
        const b = hs.b[i];
        return (
          <g key={f.name}>
            <circle cx={CX} cy={CY} r={f.r * Rpx} fill="none" stroke={f.color} strokeWidth="1.5" opacity="0.5" />
            <Sat x={X(b.x)} y={Y(b.y)} color={f.color} deg={degOf(b)} s={satS} />
            <text x={clamp(X(b.x) + 12, 18, 366)} y={clamp(Y(b.y) - 10, 26, 440)} fontSize="12" fontWeight="700" fill={f.color} style={haloS}>{f.name} {f2(vK(vCirc(f.r)))} km/s</text>
          </g>
        );
      })}
      <line x1={CX} y1={CY} x2={X(mine.x)} y2={Y(mine.y)} stroke="#fff" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.65" />
      <g className="handle" onPointerDown={grabMine}>
        <circle cx={X(mine.x)} cy={Y(mine.y)} r="24" fill="transparent" />
        {!touched && <circle cx={X(mine.x)} cy={Y(mine.y)} r="15" fill="none" stroke={ORANGE} strokeWidth="3" className="hint-ring" />}
        <Sat x={X(mine.x)} y={Y(mine.y)} color={YELLOW} deg={degOf(mine)} s={satS} />
      </g>
      <text x={clamp(X(mine.x) + 14, 18, 340)} y={clamp(Y(mine.y) + 22, 40, 444)} fontSize="12.5" fontWeight="700" fill={YELLOW} style={haloS}>我的卫星 r = {f2(mr)}R</text>
      <text x="18" y="28" fontSize="12" fontWeight="700" fill={L_VIOLET} style={haloS}>● 同步卫星：T = 24 h，r ≈ 6.6R</text>
      <text x="18" y="424" fontSize="12" fontWeight="700" fill={L_BLUE} style={haloS}>● 近地：v₁ = 8.0 km/s</text>
      <text x="18" y="442" fontSize="11.5" fill="#C9C7D6" style={haloS}>g 取 10；g = 9.8 时 7.9</text>
    </g>
  );
  const CH = { l: 40, r: 312, t: 34, b: 126 };
  const cX = (r: number) => CH.l + ((r - 1) / 6) * (CH.r - CH.l), cY = (v: number) => CH.b - (v / 9) * (CH.b - CH.t);
  const vCurve = Array.from({ length: 61 }, (_, i) => { const r = 1 + i / 10; return `${i ? 'L' : 'M'}${cX(r).toFixed(1)} ${cY(V1 / Math.sqrt(r)).toFixed(1)}`; }).join('');
  const hRow = (y: number, name: string, sub: string, val: string, color: string) => (
    <g>
      <text x="10" y={y} fontSize="13" fontWeight="700">{name}</text>
      <text x="104" y={y} fontSize="11.5" fill={MUTED}>{sub}</text>
      <text x="316" y={y} fontSize="14" fontWeight="700" textAnchor="end" fill={color} fontFamily="var(--num)">{val}</text>
    </g>
  );
  const heightsCards = (
    <g>
      <g transform="translate(486 8)">
        <rect width="326" height="136" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>我的卫星（黄点，拖动它改变轨道高度）</text>
        <text x="10" y="41" fontSize="13">r = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14">{f2(mr)}R</tspan> = {km(mr)} km（离地 {km(mr - 1)} km）</text>
        {hRow(63, 'v = √(GM/r)', `√(${sci(GM, 3)} ÷ ${sci(mr * 6.4e6)})`, `${f2(vK(mv))} km/s`, BLUE)}
        {hRow(85, 'ω = v/r', `${sci((mv * V1 * 1000) / (mr * 6.4e6))} rad/s`, `${fmt(360 / mT, 1)} °/h`, VIOLET)}
        {hRow(107, 'T = 2π√(r³/GM)', `2π × ${f2(mr ** 1.5)} × 800 s`, `${fmt(mT, 2)} h`, GREEN)}
        {hRow(129, 'a = GM/r²', `${sci(GM, 3)} ÷ (${sci(mr * 6.4e6)})²`, `${f2(ma)} m/s²`, ORANGE)}
      </g>
      <g transform="translate(486 152)">
        <rect width="326" height="128" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>不同高度的卫星（实时测量）</text>
        {[['r/R', 104], ['v (km/s)', 172], ['T (h)', 240], ['a (m/s²)', 316]].map(([t, x]) => <text key={t} x={x} y="38" fontSize="11" textAnchor="end" fill={MUTED}>{t}</text>)}
        <line x1="8" x2="318" y1="44" y2="44" stroke={INK} strokeOpacity="0.25" />
        {rowsH.map((s, i) => (
          <g key={s.name} fontSize="13">
            <circle cx="15" cy={55 + i * 20} r="4.5" fill={s.color} stroke={INK} strokeWidth="1.5" />
            <text x="26" y={60 + i * 20} fontWeight="700">{s.name}</text>
            <text x="104" y={60 + i * 20} textAnchor="end" fontFamily="var(--num)">{f2(s.r)}</text>
            <text x="172" y={60 + i * 20} textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{f2(vK(vCirc(s.r)))}</text>
            <text x="240" y={60 + i * 20} textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={GREEN}>{fmt(periodH(s.r), 2)}</text>
            <text x="316" y={60 + i * 20} textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={ORANGE}>{f2(accAt(s.r))}</text>
          </g>
        ))}
      </g>
      <g transform="translate(486 288)">
        <rect width="326" height="164" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>环绕速度随轨道半径变化</text>
        {[0, 3, 6, 9].map((v) => <g key={v}><line x1={CH.l} x2={CH.r} y1={cY(v)} y2={cY(v)} stroke={INK} strokeOpacity={v ? 0.1 : 1} /><text x={CH.l - 6} y={cY(v) + 4} fontSize="11" textAnchor="end" fill={MUTED}>{v}</text></g>)}
        {[1, 2, 3, 4, 5, 6, 7].map((r) => <text key={r} x={cX(r)} y={CH.b + 14} fontSize="11" textAnchor="middle" fill={MUTED}>{r}</text>)}
        <path d={vCurve} fill="none" stroke={BLUE} strokeWidth="3" strokeLinejoin="round" />
        <circle cx={cX(1)} cy={cY(8)} r="4" fill="#fff" stroke={INK} strokeWidth="2" />
        <text x={cX(1) + 8} y={cY(8) - 6} fontSize="11.5" fontWeight="700" fill={BLUE}>v₁ = 8.0</text>
        <circle cx={cX(SYNC_R)} cy={cY(vK(vCirc(SYNC_R)))} r="4" fill="#fff" stroke={INK} strokeWidth="2" />
        <text x={cX(SYNC_R) - 8} y={cY(vK(vCirc(SYNC_R))) - 8} fontSize="11.5" fontWeight="700" fill={VIOLET} textAnchor="end">同步 3.10</text>
        <line x1={cX(mr)} x2={cX(mr)} y1={cY(vK(mv))} y2={CH.b} stroke={YELLOW} strokeWidth="2" strokeDasharray="3 3" />
        <circle cx={cX(mr)} cy={cY(vK(mv))} r="6" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
        <text x={CH.l - 30} y={CH.t - 8} fontSize="11" fill={MUTED}>v (km/s)</text>
        <text x={CH.r} y={CH.b + 14} fontSize="11" fill={MUTED} textAnchor="end">r/R →</text>
        <text x="10" y="156" fontSize="11.5" fill={MUTED}>v ∝ 1/√r：r 变为 2 倍，v 变为 0.71 倍（g = 9.8 时 v₁ ≈ 7.9）</text>
      </g>
    </g>
  );

  // —— 模式二的画面 ——
  const ts = simT.current, tb = ts.b, tel = elements(tb), tr = radius(tb), tv = speed(tb), tE = ts.E;
  const here = ts.hold ? bodyAtApsis(tel, ts.hold) : null; // 暂停时卫星所在的拱点
  const probe = here ? afterBurn(here, dv) : null, pel = probe ? elements(probe) : null; // 点火后的状态和轨道（预览）
  const pP = apsisR(tel, 'P'), pQ = apsisR(tel, 'Q'), peri = Math.cos(tel.w) > 0;
  const tag = (at: 'P' | 'Q') => (tel.e > 0.01 ? ((at === 'P') === peri ? '近地点' : '远地点') : '点火点');
  const stdT = tE !== null && Math.abs(tE.ra - R2) < 0.15 && Math.abs(tE.rp - 1) < 0.05; // 这次转移是不是 rP = R、rQ = 2R 的标准霍曼转移
  const orbitText = tel.e > 0.01 ? `椭圆 a = ${f2(tel.a)}R（近 ${f2(tel.rp)}R，远 ${f2(tel.ra)}R）` : `圆轨道 r = ${f2(tel.a)}R`;
  const rx = (X(tb.x) - CX) / (tr * Rpx), ry = -(Y(tb.y) - CY) / (tr * Rpx); // 卫星处向外的径向（屏幕坐标）
  const tipX = X(tb.x) + tb.vx * V1 * KV, tipY = Y(tb.y) - tb.vy * V1 * KV;
  const dvTipX = X(tb.x) + tb.vx * (V1 + dv / Math.max(tv, 1e-6) * tv) * KV, dvTipY = Y(tb.y) - tb.vy * (V1 + dv / Math.max(tv, 1e-6) * tv) * KV;
  const transferArt = (
    <g>
      <circle cx={CX} cy={CY} r={Rpx} fill="none" stroke={L_BLUE} strokeWidth="2" opacity="0.7" />
      <circle cx={CX} cy={CY} r={R2 * Rpx} fill="none" stroke={L_GREEN} strokeWidth="2" strokeDasharray="7 6" opacity="0.85" />
      {tel.e > 0.01 && <path d={conicPath(tel, X, Y)} fill="none" stroke={L_ORANGE} strokeWidth="3" />}
      {ts.trail.length > 1 && <path d={trailPath(ts.trail)} fill="none" stroke="#fff" strokeWidth="2" opacity="0.45" strokeLinejoin="round" />}
      {pel && <path d={conicPath(pel, X, Y)} fill="none" stroke="#fff" strokeWidth="2.5" strokeDasharray="5 5" />}
      {pP !== null && <g><circle cx={X(pP)} cy={CY} r="5" fill="#fff" stroke={INK} strokeWidth="2" /><text x={X(pP) + 10} y={CY + 20} fontSize="13" fontWeight="700" fill="#fff" style={haloS}>P {tag('P')}</text></g>}
      {pQ !== null && <g><circle cx={X(-pQ)} cy={CY} r="5" fill="#fff" stroke={INK} strokeWidth="2" /><text x={X(-pQ) + 10} y={CY - 10} fontSize="13" fontWeight="700" fill="#fff" style={haloS}>Q {tag('Q')}</text></g>}
      {flashArt(ts.flash, ts.t)}
      <Arrow x1={X(tb.x)} y1={Y(tb.y)} x2={X(tb.x) - rx * accAt(tr) * KA} y2={Y(tb.y) - ry * accAt(tr) * KA} color={L_RED} />
      <text x={X(tb.x) - rx * (accAt(tr) * KA + 11)} y={Y(tb.y) - ry * (accAt(tr) * KA + 11) + 4} fontSize="12" fontWeight="700" textAnchor="middle" fill={L_RED} style={haloS}>a</text>
      {probe && <Arrow x1={X(tb.x)} y1={Y(tb.y)} x2={dvTipX} y2={dvTipY} color="#7DE3F4" w={3} dash />}
      <Arrow x1={X(tb.x)} y1={Y(tb.y)} x2={tipX} y2={tipY} color={YELLOW} />
      <text x={tipX + rx * 13} y={tipY + ry * 13 + 4} fontSize="12" fontWeight="700" textAnchor={rx > 0.3 ? 'start' : rx < -0.3 ? 'end' : 'middle'} fill={YELLOW} style={haloS}>v</text>
      {ts.crash ? <circle cx={X(tb.x)} cy={Y(tb.y)} r="9" fill={RED} stroke={INK} strokeWidth="2.5" /> : <Sat x={X(tb.x)} y={Y(tb.y)} color={YELLOW} deg={degOf(tb)} s={satS} />}
      {probe && (
        <g className="handle" onPointerDown={grabDv}>
          <circle cx={dvTipX} cy={dvTipY} r="22" fill="transparent" />
          <circle cx={dvTipX} cy={dvTipY} r="8" fill="#7DE3F4" stroke={INK} strokeWidth="2.5" />
          <text x={dvTipX + (rx < -0.3 && dvTipX - 100 > 14 ? -13 : 13)} y={dvTipY + 4} fontSize="12.5" fontWeight="700" textAnchor={rx < -0.3 && dvTipX - 100 > 14 ? 'end' : 'start'} fill="#7DE3F4" style={haloS} pointerEvents="none">Δv = {signed(dv)} km/s</text>
        </g>
      )}
      {ts.hold && <text x={CX} y="28" fontSize="13" fontWeight="700" textAnchor="middle" fill={YELLOW} style={haloS}>卫星停在 {ts.hold} 点：调好 Δv，点「在 {ts.hold} 点点火」</text>}
      {ts.armed && <text x={CX} y="28" fontSize="13" fontWeight="700" textAnchor="middle" fill="#7DE3F4" style={haloS}>已预约：下次经过 {ts.armed.at} 点时点火 Δv = {signed(ts.armed.dv)} km/s</text>}
      <text x="18" y="432" fontSize="12" fontWeight="700" style={haloS}><tspan fill={L_BLUE}>● 低圆 r₁ = R，v₁ = {f2(V1)} km/s</tspan><tspan dx="14" fill={L_GREEN}>● 高圆 r₃ = 2R，v₃ = {f2(vK(vCirc(R2)))} km/s</tspan></text>
      <text x="18" y="446" fontSize="11.5" fill={tel.e > 0.01 ? L_ORANGE : '#C9C7D6'} fontWeight="700" style={haloS}>{tel.e > 0.01 ? `● 椭圆 a = ${f2(tel.a)}R，T = ${fmt(periodH(tel.a), 2)} h` : '● 圆轨道'}</text>
      <text x="18" y="28" fontSize="11.5" fill="#C9C7D6" style={haloS}>数值积分：速度 Verlet（辛算法）{tE?.drift != null ? `，绕一圈后拱线偏转 ${tE.drift.toFixed(4)}°` : ''}</text>
    </g>
  );
  const kepler = (a: number, T: number) => sci(((a * 6.4e6) ** 3) / ((T * 3600) ** 2));
  const orderRows: [string, number | null, string][] = [
    ['vP（椭圆 P 点）', tE ? vK(tE.vP) : null, ORANGE],
    ['v₁（低圆轨道）', V1, BLUE],
    ['v₃（高圆轨道）', vK(vCirc(R2)), GREEN],
    ['vQ（椭圆 Q 点）', tE && tE.vQ !== null ? vK(tE.vQ) : null, ORANGE],
  ];
  const kepRows: [string, number, number, string][] = [
    [`低圆 r₁ = R，T₁ = ${fmt(periodH(1), 2)} h`, 1, periodH(1), BLUE],
    [`椭圆 a = ${tE ? f2(tE.a) : '—'}R，T = ${tE ? fmt(periodH(tE.a), 2) : '—'} h`, tE?.a ?? 0, tE ? periodH(tE.a) : 1, ORANGE],
    [`高圆 r₃ = 2R，T₃ = ${fmt(periodH(R2), 2)} h`, R2, periodH(R2), GREEN],
  ];
  const accRow = (y: number, name: string, c1: string, v1: string, c2: string, v2: string, same: boolean) => (
    <g fontSize="13">
      <text x="12" y={y} fontWeight="700">{name}</text>
      <text x="112" y={y} fill={c1} fontWeight="700">{v1}</text>
      <text x="186" y={y} fill={c2} fontWeight="700">{v2}</text>
      <text x="252" y={y} fontSize="11.5" fill={MUTED}>m/s²</text>
      <text x="316" y={y} textAnchor="end" fontWeight="700" fill={same ? GREEN : MUTED}>{same ? '✔ 相同' : '—'}</text>
    </g>
  );
  const transferCards = (
    <g>
      <g transform="translate(486 8)">
        <rect width="326" height="92" rx="5" fill={INK} />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={YELLOW}>此刻</text>
        <text x="10" y="40" fontSize="13" fill="#fff">轨道：{orbitText}</text>
        <text x="10" y="61" fontSize="13" fill="#fff">r = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill="#7FA8FF">{f2(tr)}R</tspan> = {km(tr)} km　　v = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={YELLOW}>{f2(vK(tv))} km/s</tspan></text>
        <text x="10" y="82" fontSize="13" fill="#fff">a = GM/r² = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={L_RED}>{f2(accAt(tr))} m/s²</tspan>　　T = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill="#4ADE9A">{fmt(periodH(tel.a), 2)} h</tspan></text>
      </g>
      <g transform="translate(486 108)">
        <rect width="326" height="122" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>速度排序（km/s）</text>
        {orderRows.map(([name, v, c], i) => {
          const next = orderRows[i + 1]?.[1] ?? v;
          return (
            <g key={name}>
              <text x="12" y={40 + i * 19} fontSize="13" fontWeight="700" fill={c}>{name}</text>
              <text x="262" y={40 + i * 19} fontSize="15" fontWeight="700" textAnchor="end" fontFamily="var(--num)" fill={c}>{v === null ? '？' : f2(v)}</text>
              <text x="274" y={40 + i * 19} fontSize="15" fontWeight="700" fill={v !== null && next !== null ? RED : '#D3D1DA'}>{i < 3 ? '＞' : '✔'}</text>
            </g>
          );
        })}
        <text x="12" y="114" fontSize="11.5" fontWeight="700" fill={!tE ? MUTED : tE.vQ === null ? BLUE : stdT ? GREEN : RED}>
          {!tE ? '在 P 点点火后，这里填入椭圆在 P、Q 两点的速度' : tE.vQ === null ? '卫星到 Q 点时会测出 vQ' : stdT ? '✔ vP > v₁ > v₃ > vQ：P 点最快，高轨比低轨慢' : `✘ 这次远地点在 ${f2(tE.ra)}R，不是 2R，排序不成立`}
        </text>
      </g>
      <g transform="translate(486 238)">
        <rect width="326" height="100" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>同一点加速度相同（a = GM/r²）</text>
        {accRow(42, 'P 点 r = R', BLUE, `低圆 ${f2(accAt(1))}`, ORANGE, tE ? `椭圆 ${f2(tE.aP)}` : '椭圆 —', !!tE && Math.abs(tE.aP - accAt(1)) < 1e-9)}
        {accRow(64, 'Q 点 r = 2R', ORANGE, tE && tE.aQ !== null ? `椭圆 ${f2(tE.aQ)}` : '椭圆 —', GREEN, ts.aQ3 !== null ? `高圆 ${f2(ts.aQ3)}` : '高圆 —', tE?.aQ != null && ts.aQ3 !== null && Math.abs(tE.aQ - ts.aQ3) < 1e-9)}
        <text x="12" y="88" fontSize="11.5" fill={MUTED}>a 只由到地心的距离 r 决定，与轨道形状、速度大小无关</text>
      </g>
      <g transform="translate(486 346)">
        <rect width="326" height="106" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>开普勒第三定律：a³/T² = GM/(4π²)</text>
        {kepRows.map(([name, a, T, c], i) => (
          <g key={i} fontSize="13">
            <text x="12" y={41 + i * 20} fill={c} fontWeight="700">{name}</text>
            <text x="316" y={41 + i * 20} textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={c}>{a > 0 ? kepler(a, T) : '—'}</text>
          </g>
        ))}
        <text x="12" y="97" fontSize="11.5" fill={MUTED}>单位 m³/s²：三条轨道完全相同（与卫星质量无关）</text>
      </g>
    </g>
  );

  // —— 模式三的画面 ——
  const cs = simC.current, cA = cs.A, cB = cs.B, cel = elements(cA), cr = radius(cA), cv = speed(cA), cd = dist(cA, cB);
  const gapW = gapDeg(cA, cB);
  const TA = periodH(cel.a), TB = periodH(R0), up = cel.ra > R0 + 0.05;
  const arcR = ((cr + R0) / 2) * Rpx * 0.9, th1 = Math.atan2(cA.y, cA.x), th2 = th1 + (gapW * Math.PI) / 180, thM = (th1 + th2) / 2;
  const arcD = `M${(CX + arcR * Math.cos(th1)).toFixed(1)} ${(CY - arcR * Math.sin(th1)).toFixed(1)}A${arcR.toFixed(1)} ${arcR.toFixed(1)} 0 ${Math.abs(gapW) > 180 ? 1 : 0} ${gapW > 0 ? 0 : 1} ${(CX + arcR * Math.cos(th2)).toFixed(1)} ${(CY - arcR * Math.sin(th2)).toFixed(1)}`;
  const vArrow = (b: Body, color: string, w: number) => {
    return <Arrow x1={X(b.x)} y1={Y(b.y)} x2={X(b.x) + b.vx * V1 * KV} y2={Y(b.y) - b.vy * V1 * KV} color={color} w={w} />;
  };
  const chaseArt = (
    <g>
      <circle cx={CX} cy={CY} r={R0 * Rpx} fill="none" stroke={L_GREEN} strokeWidth="2" strokeDasharray="7 6" opacity="0.85" />
      {cel.e > 0.01 && <path d={conicPath(cel, X, Y)} fill="none" stroke={L_ORANGE} strokeWidth="3" />}
      {cs.trailA.length > 1 && <path d={trailPath(cs.trailA)} fill="none" stroke="#fff" strokeWidth="2" opacity="0.45" strokeLinejoin="round" />}
      {Math.abs(gapW) > 1.5 && <path d={arcD} fill="none" stroke="#fff" strokeWidth="2.5" strokeDasharray="4 4" opacity="0.9" />}
      <text x={CX + (arcR - 22) * Math.cos(thM)} y={CY - (arcR - 22) * Math.sin(thM) + 4} fontSize="12.5" fontWeight="700" textAnchor="middle" fill="#fff" style={haloS}>{gapW >= 0 ? '落后' : '领先'} {fmt(Math.abs(gapW), 1)}°</text>
      {flashArt(cs.flash, cs.t)}
      {vArrow(cB, L_GREEN, 3)}
      {vArrow(cA, YELLOW, 4)}
      {cs.docked && <circle cx={(X(cA.x) + X(cB.x)) / 2} cy={(Y(cA.y) + Y(cB.y)) / 2} r="26" fill="none" stroke={YELLOW} strokeWidth="3" className="hint-ring" />}
      <Sat x={X(cB.x)} y={Y(cB.y)} color={GREEN} deg={degOf(cB)} s={satS} />
      <Sat x={X(cA.x)} y={Y(cA.y)} color={ORANGE} deg={degOf(cA)} s={satS} />
      <text x={X(cB.x) + ((X(cB.x) - CX) / (R0 * Rpx)) * 20} y={Y(cB.y) - ((Y(cB.y) - CY) / (R0 * Rpx)) * 20 + 4} fontSize="13" fontWeight="700" textAnchor="middle" fill={L_GREEN} style={haloS}>B</text>
      <text x={X(cA.x) + ((X(cA.x) - CX) / (cr * Rpx)) * 20} y={Y(cA.y) - ((Y(cA.y) - CY) / (cr * Rpx)) * 20 + 4} fontSize="13" fontWeight="700" textAnchor="middle" fill={L_ORANGE} style={haloS}>A</text>
      {cs.hold && <text x={CX} y="28" fontSize="13" fontWeight="700" textAnchor="middle" fill={YELLOW} style={haloS}>A 回到拱点并暂停：现在点火</text>}
      {cs.armed !== null && <text x={CX} y="28" fontSize="13" fontWeight="700" textAnchor="middle" fill="#7DE3F4" style={haloS}>已预约：A 到下一个近/远地点时点火 {signed(cs.armed)} km/s</text>}
      <text x="18" y="28" fontSize="11.5" fill="#C9C7D6" style={haloS}>数值积分：速度 Verlet（辛算法）</text>
      <text x="18" y="446" fontSize="12" fontWeight="700" style={haloS}><tspan fill={L_ORANGE}>● A 的轨道</tspan><tspan dx="14" fill={L_GREEN}>● B 的圆轨道 r₀ = 2R</tspan></text>
    </g>
  );
  const DG = { l: 44, r: 312, t: 36, b: 146 };
  const tMax = Math.max(4, Math.ceil((cs.t * TAU) / 3600)), dMax = Math.max(2.2, Math.ceil(Math.max(2.05, ...cs.dHist.map((p) => p[1])) * 2) / 2);
  const dX = (t: number) => DG.l + (t / tMax) * (DG.r - DG.l), dY = (d: number) => DG.b - (d / dMax) * (DG.b - DG.t);
  const dPath = cs.dHist.map(([t, d], i) => `${i ? 'L' : 'M'}${dX(t).toFixed(1)} ${dY(Math.min(d, dMax)).toFixed(1)}`).join('');
  const cStatus = cs.crash ? 'A 坠入大气层了：点「还原」重来' : cs.docked ? '✔ 已对接：A 和 B 在同一条圆轨道上并排飞行' : cs.armed !== null ? `已预约：A 到下一个拱点时点火 ${signed(cs.armed)} km/s` : cs.hold ? 'A 回到了拱点并暂停：现在点火' : cel.e > 0.01 ? (up ? `A 在高轨椭圆上：周期 ${fmt(TA, 2)} h，比 B 的 ${fmt(TB, 2)} h 长` : `A 在低轨椭圆上：周期 ${fmt(TA, 2)} h，比 B 的 ${fmt(TB, 2)} h 短`) : 'A、B 同在圆轨道上，间距保持不变';
  const chaseCards = (
    <g>
      <g transform="translate(486 8)">
        <rect width="326" height="112" rx="5" fill={INK} />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={YELLOW}>两艘飞船（圆轨道 r₀ = 2R）</text>
        <text x="10" y="40" fontSize="13" fill="#fff">A 的轨道：{cel.e > 0.01 ? `椭圆，近 ${f2(cel.rp)}R，远 ${f2(cel.ra)}R` : `圆 r = ${f2(cel.a)}R`}</text>
        <text x="10" y="61" fontSize="13" fill="#fff">A：v = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={L_ORANGE}>{f2(vK(cv))} km/s</tspan>，T = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={L_ORANGE}>{fmt(TA, 2)} h</tspan></text>
        <text x="10" y="82" fontSize="13" fill="#fff">B：v = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={L_GREEN}>{f2(vK(vCirc(R0)))} km/s</tspan>，T = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={L_GREEN}>{fmt(TB, 2)} h</tspan></text>
        <text x="10" y="103" fontSize="13" fill="#fff">A {gapW >= 0 ? '落后' : '领先'} B <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={YELLOW}>{fmt(Math.abs(gapW), 1)}°</tspan>，相距 <tspan fontFamily="var(--num)" fontWeight="700" fontSize="14" fill={YELLOW}>{f2(cd)}R</tspan> = {km(cd)} km</text>
      </g>
      <g transform="translate(486 128)">
        <rect width="326" height="178" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>A、B 之间的距离随时间变化（单位 R）</text>
        {[0, dMax / 2, dMax].map((d) => <g key={d}><line x1={DG.l} x2={DG.r} y1={dY(d)} y2={dY(d)} stroke={INK} strokeOpacity={d ? 0.1 : 1} /><text x={DG.l - 6} y={dY(d) + 4} fontSize="11" textAnchor="end" fill={MUTED}>{fmt(d, 1)}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={dX(tMax * f)} y={DG.b + 14} fontSize="11" textAnchor="middle" fill={MUTED}>{fmt(tMax * f, 1)}</text>)}
        <line x1={DG.l} x2={DG.r} y1={dY(0.25)} y2={dY(0.25)} stroke={GREEN} strokeWidth="1.5" strokeDasharray="5 4" />
        <text x={DG.r - 2} y={dY(0.25) - 5} fontSize="11" fontWeight="700" textAnchor="end" fill={GREEN}>对接距离 0.25R</text>
        {cs.dHist.length > 1 && <path d={dPath} fill="none" stroke={ORANGE} strokeWidth="3" strokeLinejoin="round" />}
        <circle cx={dX((cs.t * TAU) / 3600)} cy={dY(Math.min(cd, dMax))} r="5" fill={YELLOW} stroke={INK} strokeWidth="2" />
        <path d={`M${DG.l} ${DG.t - 4}V${DG.b}H${DG.r}`} fill="none" stroke={INK} strokeWidth="2" />
        <text x={DG.r} y={DG.b + 28} fontSize="11" fill={MUTED} textAnchor="end">时间 t (h)</text>
      </g>
      <g transform="translate(486 314)">
        <rect width="326" height="138" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700" fill={MUTED}>两种做法</text>
        <text x="12" y="42" fontSize="12.5" fontWeight="700" fill={RED}>✘ 直接加速：升到高轨，ω 变小，越追越落后</text>
        <text x="12" y="64" fontSize="12.5" fontWeight="700" fill={GREEN}>✔ 先减速：降到低轨，ω 变大，追上 B</text>
        <text x="12" y="86" fontSize="12.5" fontWeight="700" fill={GREEN}>✔ 再加速：回到原圆轨道，与 B 对接</text>
        <line x1="8" x2="318" y1="98" y2="98" stroke={INK} strokeOpacity="0.25" />
        <text x="12" y="118" fontSize="12" fontWeight="700" fill={cs.docked ? GREEN : cs.crash ? RED : INK}>{cStatus}</text>
        <text x="12" y="133" fontSize="11" fill={MUTED}>每次点火 {fmt(Math.abs(DVC), 2)} km/s；ω = √(GM/r³)，轨道越低 ω 越大</text>
      </g>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="卫星绕地球运动：轨道越高越慢、变轨、追及对接">
      <defs><clipPath id="orbit-clip"><rect x="9.5" y="9.5" width="467" height="441" rx="8" /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <rect x="8" y="8" width="470" height="444" rx="8" fill={SPACE} stroke={INK} strokeWidth="2.5" />
      <g clipPath="url(#orbit-clip)">
        {STARS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.3 + (i % 4) * 0.15} />)}
        <Earth Rpx={Rpx} />
        {mode === 'heights' ? heightsArt : mode === 'transfer' ? transferArt : chaseArt}
      </g>
      {mode === 'heights' ? heightsCards : mode === 'transfer' ? transferCards : chaseCards}
    </svg>
  );

  // —— 讲解：每一步都用画面上的实时数字说明 ——
  type Talk = { text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' };
  const sayH = (): Talk => {
    if (!touched) return { mood: 'happy', text: <>四颗卫星同时绕地球转。盯住快慢：近地卫星（r = R）转一圈只要 {fmt(periodH(1), 2)} h，同步卫星（r ≈ 6.6R）要 24 h。<b>拖动黄色的「我的卫星」</b>（或用 r/R 滑块），看它的 v、T、a 怎么变。</> };
    if (syncOk) return { mood: 'wow', text: <>同步卫星！r = {f2(mr)}R ≈ {km(mr)} km，T = {fmt(mT, 2)} h ≈ 24 h，v = {f2(vK(mv))} km/s。它绕一圈正好一天，所以相对地面静止（而且必须在赤道正上方）。</> };
    return { mood: 'happy', text: <>r = {f2(mr)}R：v = √(GM/r) = <b>{f2(vK(mv))} km/s</b>，T = <b>{fmt(mT, 2)} h</b>，a = {f2(ma)} m/s²。和近地卫星（8.00 km/s、{fmt(periodH(1), 2)} h）比：速度是它的 {f2(vK(mv) / V1)} 倍，周期是它的 {fmt(mT / periodH(1), 1)} 倍。{mr > 1.05 ? '轨道越高，速度越小、周期越长。' : '把它拖到更高的轨道试试。'}</> };
  };
  const sayT = (): Talk => {
    const v3 = vK(vCirc(R2)), last = ts.burns[ts.burns.length - 1];
    if (ts.crash) return { mood: 'oops', text: <>卫星坠入大气层了。在近地轨道（r = R）上减速，近地点会低于地面。减速降轨要从高轨道开始：点「还原」，先在 P 点加速到高圆轨道，再到 Q 点减速。</> };
    if (ts.hold && probe && pel && here) {
      const v0 = vK(speed(here)), v1 = vK(speed(probe));
      if (ts.hold === 'P') return { mood: 'think', text: <>到达 P 点，卫星暂停。v₁ = {f2(v0)} km/s，a = {f2(accAt(1))} m/s²。拖动 Δv 滑块（或拖青色箭头的尖）：白色虚线是点火后的轨道。Δv = {signed(dv)} km/s → 点火后 v = {f2(v1)} km/s，远地点 r = {f2(pel.ra)}R。{Math.abs(pel.ra - R2) < 0.15 && pel.rp > 0.99 ? '远地点正好落在绿色的高圆轨道上，点「在 P 点点火」。' : '想让远地点落在 r = 2R 的绿色虚线上，再调一调 Δv。'}</> };
      return { mood: 'think', text: <>到达远地点 Q（r = {f2(tr)}R），卫星暂停。v = {f2(v0)} km/s，比这个高度的环绕速度 v₃ = √(GM/2R) = {f2(v3)} km/s 小，所以卫星会做近心运动落回去。Δv = {signed(dv)} → 点火后 v = {f2(v1)} km/s：{Math.abs(v1 - v3) < 0.06 && Math.abs(pel.a - R2) < 0.08 ? '正好等于 v₃，点「在 Q 点点火」进入高圆轨道。' : `要进入 r = 2R 的圆轨道，速度要加到 ${f2(v3)} km/s（Δv ≈ ${signed(v3 - v0)} km/s）。`}</> };
    }
    if (ts.armed) return { mood: 'think', text: <>已预约：卫星下次经过 {ts.armed.at} 点时点火 Δv = {signed(ts.armed.dv)} km/s。它现在在{orbitText}上，r = {f2(tr)}R，v = {f2(vK(tv))} km/s。</> };
    if (!last) return { mood: 'happy', text: <>卫星在近地圆轨道上：v₁ = √(gR) = {f2(V1)} km/s，a = GM/R² = {f2(accAt(1))} m/s²。它到右边的 P 点会自动暂停，让你在那里点火。想好 Δv：要让远地点落在 r = 2R 的绿色虚线上。</> };
    if (ts.high) return { mood: 'wow', text: <>进入高圆轨道！r = {f2(tel.a)}R，v₃ = {f2(vK(tv))} km/s，比近地轨道的 {f2(V1)} km/s 还小：<b>轨道高了，速度反而小了</b>。两次点火共 Δv = {fmt(ts.burns.filter((b) => b.dv > 0).reduce((s, b) => s + b.dv, 0), 2)} km/s。再试试在 Q 点减速，卫星会降回低轨道。</> };
    if (last.at === 'P') return { mood: 'happy', text: <>点火成功！P 点速度 {f2(vK(tE?.vP ?? tv))} km/s {'>'} v₁ = {f2(V1)} km/s：需要的向心力 mv²/r 大于万有引力 GMm/r²，卫星做<b>离心运动</b>，远离地球。上升时万有引力做负功，速度越来越小：现在 r = {f2(tr)}R，v = {f2(vK(tv))} km/s。到远地点 Q 会自动暂停。</> };
    if (last.dv < 0 && tel.ra < R2 + 0.05) return { mood: 'happy', text: <>在 Q 点减速后，卫星做<b>近心运动</b>，向低轨道降下去：现在 r = {f2(tr)}R，v = {f2(vK(tv))} km/s。越往下万有引力做正功，速度越大：到近地点 P（r = {f2(tel.rp)}R）会自动暂停，在那里再减速才能进入低圆轨道。</> };
    return { mood: 'oops', text: <>点火后轨道还是椭圆（近地点 {f2(tel.rp)}R，远地点 {f2(tel.ra)}R）。圆轨道要求 v = √(GM/r)，r = 2R 时是 {f2(v3)} km/s。{tel.rp < 1 ? '近地点低于地面，卫星会坠入大气层。' : ''}点「还原」，把 Δv 调到让轨道变成圆。</> };
  };
  const sayC = (): Talk => {
    if (cs.crash) return { mood: 'oops', text: <>A 的近地点低于地面，坠入大气层烧毁了。点「还原」重来：先减速（降到低轨）→ 等它回到远地点（自动暂停）→ 再加速回原轨道。</> };
    if (cs.docked) return { mood: 'wow', text: <>对接成功！A 先减速降到近地点 {f2(cel.rp)}R 的低轨，角速度变大，追上了 B；再在远地点加速回到 r = 2R 的圆轨道，两船并排。<b>直接加速会升到高轨，角速度变小，越追越落后。</b></> };
    if (cs.hold) {
      if (cd < 0.25) return { mood: 'wow', text: <>A 转满一圈回到远地点（r = 2R），这时 B 也正好到这里：相距只有 {f2(cd)}R。点「A 加速 +{fmt(-DVC, 2)} km/s」，把速度加回 {f2(vK(vCirc(R0)))} km/s，A 就回到原来的圆轨道并与 B 对接。</> };
      return { mood: 'think', text: <>A 回到了拱点（r = {f2(cr)}R），但和 B 还差 {fmt(Math.abs(gapW), 1)}°（相距 {f2(cd)}R）。{up ? '加速升到高轨后，A 的周期变长，越追越落后——直接加速是错的。' : ''}点「还原」重来：先减速降到低轨，等它回到远地点再加速。</> };
    }
    if (!cs.burns.length) return { mood: 'think', text: <>A 在 B 后面 {fmt(gapW, 1)}°，同在 r = 2R 的圆轨道上，v = {f2(vK(vCirc(R0)))} km/s，周期都是 {fmt(TB, 2)} h。直接给 A 加速能追上吗？先点「A 加速」试试，盯住右边的距离曲线。</> };
    if (up) return { mood: 'oops', text: <>A 加速后做离心运动，升到远地点 {f2(cel.ra)}R 的椭圆轨道。轨道越高，周期越长：A 的周期 {fmt(TA, 2)} h，B 只有 {fmt(TB, 2)} h。{cs.minGap < 59.5 && gapW > cs.minGap + 0.5 ? `刚点火时 A 速度大，角速度也大，短暂靠近到 ${fmt(cs.minGap, 1)}°；升到高轨后角速度变小，` : 'A '}越追越落后：已落后 {fmt(gapW, 1)}°。</> };
    return { mood: 'happy', text: <>A 减速后做近心运动，降到近地点 {f2(cel.rp)}R 的椭圆轨道。轨道越低，周期越短：A 的周期 {fmt(TA, 2)} h，B 是 {fmt(TB, 2)} h，A 在追：现在落后 {fmt(gapW, 1)}°，相距 {f2(cd)}R。等它回到远地点（会自动暂停）再加速。</> };
  };
  const talk = note ?? (mode === 'heights' ? sayH() : mode === 'transfer' ? sayT() : sayC());

  const items: [string, React.ReactNode][] = mode === 'heights'
    ? [['我的卫星 v', `${f2(vK(mv))} km/s`], ['周期 T', `${fmt(mT, 2)} h`], ['角速度 ω', `${fmt(360 / mT, 1)} °/h`], ['向心加速度 a', `${f2(ma)} m/s²`]]
    : mode === 'transfer'
      ? [['速度 v', `${f2(vK(tv))} km/s`], ['加速度 a', `${f2(accAt(tr))} m/s²`], ['到地心距离 r', `${f2(tr)}R`], ['周期 T', `${fmt(periodH(tel.a), 2)} h`]]
      : [['A 的速度', `${f2(vK(cv))} km/s`], ['A 的周期', `${fmt(TA, 2)} h`], ['A 落后 B', `${fmt(Math.abs(gapW), 1)}°`], ['A、B 相距', `${f2(cd)}R`]];

  return (
    <ItemShell
      id="orbit"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['heights', '轨道越高越慢'], ['transfer', '变轨'], ['chase', '追及对接']]} />
          <button type="button" className={`btn sm ${running ? '' : 'sun'}`} onClick={toggle}>{running ? '暂停' : '继续'}</button>
          <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
          {mode === 'heights' && <Slider label="我的卫星 r/R" value={mineR} min={1} max={7} step={0.05} format={(v) => v.toFixed(2)} onChange={setMine} color="var(--sun)" />}
          {mode === 'transfer' && (
            <>
              <Slider label="点火速度改变量 Δv" value={dv} min={-2.5} max={2.5} step={0.02} unit="km/s" format={(v) => signed(v)} onChange={(v) => setDv(v)} color="var(--tomato)" />
              <button type="button" className={`btn sm ${pP !== null ? 'sun' : ''}`} onClick={() => fire('P')}>在 P 点点火</button>
              <button type="button" className={`btn sm ${pQ !== null ? 'sun' : ''}`} onClick={() => fire('Q')}>在 Q 点点火</button>
            </>
          )}
          {mode === 'chase' && (
            <>
              <button type="button" className="btn sm sun" onClick={() => burnC(DVC)} disabled={cs.docked || cs.crash}>A 减速 {signed(DVC)} km/s</button>
              <button type="button" className="btn sm" onClick={() => burnC(-DVC)} disabled={cs.docked || cs.crash}>A 加速 {signed(-DVC)} km/s</button>
            </>
          )}
          <Seg value={view} onChange={setView} options={[['far', '全景'], ['mid', '中景'], ['near', '近景']]} />
          <Seg value={String(speedK)} onChange={(v) => setSpeedK(Number(v))} options={[['0.5', '慢放'], ['1', '正常'], ['2', '快放']]} />
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="地球半径 R = 6400 km，g 取 10 m/s²。（1）第一宇宙速度是多大？（2）卫星在离地面高度等于 R 的圆轨道上运行，速度是多大？（3）这个卫星的向心加速度是多大？"
          fields={[{ label: '（1）v₁', answer: 8, unit: 'km/s' }, { label: '（2）v', answer: 5.66, unit: 'km/s', tol: 0.05 }, { label: '（3）a', answer: 2.5, unit: 'm/s²' }]}
          hint="GM = gR²。圆轨道上万有引力提供向心力：GMm/r² = mv²/r，r = R + h = 2R。"
          solution={<p>（1）v₁ = √(gR) = √(10 × 6.4×10⁶) = 8.0×10³ m/s = <b>8.0 km/s</b>（教材取 g = 9.8 时约 7.9 km/s）。（2）r = 2R，v = √(GM/r) = √(gR²/2R) = v₁/√2 = 8.0 ÷ 1.414 ≈ <b>5.66 km/s</b>。（3）a = GM/r² = gR²/(2R)² = g/4 = <b>2.5 m/s²</b>。把模型切到「轨道越高越慢」，把「我的卫星」拖到 r = 2R 核对。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
