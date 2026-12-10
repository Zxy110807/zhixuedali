import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', MUTED = '#6B6874';
const BROWN = '#B4441C'; // NO₂ 的红棕色

/* ---------------- 模型：2NO₂(g) ⇌ N₂O₄(g)，ΔH ≈ −57 kJ/mol ---------------- */
const R = 8.314; // J/(mol·K)
const DH = -57000; // 正反应放热
const T0 = 298.15, K0 = 170; // 25 °C 时 Kc ≈ 1.7×10² L/mol
const EA1 = 8000, EA2 = EA1 - DH; // 正、逆反应活化能（示意）：Ea逆 − Ea正 = −ΔH = 57 kJ/mol，所以 K = k正/k逆 满足范特霍夫关系
const K2_0 = 0.16; // 25 °C 时 k逆 = 0.16 s⁻¹、k正 = 27 L/(mol·s)：时间被放慢了（真实反应在瞬间达到平衡）
const CAT = 4; // 催化剂使 k正、k逆 都变为 4 倍
const TAU_T = 0.8; // 气体温度追上水浴温度的时间常数（s）
const RL = 8.314; // kPa·L/(mol·K)
const Kc = (T: number) => K0 * Math.exp((-DH / R) * (1 / T - 1 / T0));
const k2Of = (T: number) => K2_0 * Math.exp((-EA2 / R) * (1 / T - 1 / T0));
const k1Of = (T: number) => Kc(T) * k2Of(T);
/** 总量 a（全部按 NO₂ 计，mol/L）时的平衡 c(NO₂)：由 a = c₁ + 2K·c₁² 解出。 */
const eqC1 = (K: number, a: number) => (-1 + Math.sqrt(1 + 8 * K * a)) / (4 * K);

const V0 = 30, A0 = 0.1; // 开始：30 mL，相当于充入 0.100 mol/L 的 NO₂
const VMIN = 12, VMAX = 60;
const DOSE_NO2 = 0.6, DOSE_HE = 1; // 每次注入 NO₂ 0.6 mmol、He 1 mmol
const MAX_N = 4.2, MAX_HE = 2; // 注射器里最多 4.2 mmol（按 NO₂ 计，即起始 3 mmol + 注入 2 次）、2 mmol He
const BATH = {
  ice: { T: 273.15, name: '冰水', water: '#D8EEFB' },
  room: { T: 298.15, name: '室温水', water: '#E4F1F9' },
  hot: { T: 333.15, name: '热水', water: '#FBE2CC' },
} as const;
type Bath = keyof typeof BATH;
type Spd = '0.25' | '1' | '4';
const SPD: Record<Spd, number> = { '0.25': 0.25, '1': 1, '4': 4 };

type Pt = { t: number; c1: number; c2: number; vf: number; vr: number };
type Sim = {
  t: number; n1: number; n2: number; nHe: number; // 物质的量 mmol（c = n/V，mmol/mL = mol/L）
  V: number; T: number; Tb: number; cat: boolean; free: boolean; pExt: number; // free：恒压时活塞可自由移动
  hist: Pt[]; marks: { t: number; label: string }[]; lastSample: number;
};
type Snap = { t: number; c1: number; c2: number; V: number; T: number; Tb: number; p: number; Q: number; K: number; vf: number; vr: number; cat: boolean };
type Op = 'hot' | 'ice' | 'room' | 'press' | 'pull' | 'no2' | 'cat' | 'heV' | 'heP' | 'drag';
type Dir = 'fwd' | 'rev' | 'none';
type Pend = { op: Op; label: string; before: Snap; inst: Snap; dir: Dir; eqBefore: boolean };
type Ev = Pend & { guess: Dir; t0: number; peak: number; low: number; eqT: number; done: boolean; fin: Snap | null; dur: number };

function rates(s: Sim) {
  const c1 = s.n1 / s.V, c2 = s.n2 / s.V, f = s.cat ? CAT : 1;
  return { c1, c2, vf: k1Of(s.T) * f * c1 * c1, vr: k2Of(s.T) * f * c2 }; // v 以 N₂O₄ 表示，mol/(L·s)
}
const point = (s: Sim): Pt => { const r = rates(s); return { t: s.t, c1: r.c1, c2: r.c2, vf: r.vf, vr: r.vr }; };
const pressure = (s: Sim) => ((s.n1 + s.n2 + s.nHe) / s.V) * RL * s.T;
function snap(s: Sim): Snap {
  const r = rates(s);
  return { t: s.t, c1: r.c1, c2: r.c2, V: s.V, T: s.T, Tb: s.Tb, p: pressure(s), Q: r.c2 / (r.c1 * r.c1), K: Kc(s.T), vf: r.vf, vr: r.vr, cat: s.cat };
}
/** 平衡：Q 与 K 相差不到 0.2%（这样 c(NO₂) 的第 4 位小数已经稳定），而且气体温度已经等于水浴温度。 */
const EQ_TOL = 0.002;
const isEq = (s: Sim) => { const r = rates(s); return Math.abs(Math.log(r.c2 / (r.c1 * r.c1) / Kc(s.T))) < EQ_TOL && Math.abs(s.T - s.Tb) < 0.3; };
const dirOf = (Q: number, K: number): Dir => { const l = Math.log(Q / K); return Math.abs(l) < EQ_TOL ? 'none' : l < 0 ? 'fwd' : 'rev'; };

function fresh(): Sim {
  const c1 = eqC1(K0, A0), c2 = K0 * c1 * c1;
  const s: Sim = { t: 0, n1: c1 * V0, n2: c2 * V0, nHe: 0, V: V0, T: T0, Tb: T0, cat: false, free: false, pExt: 0, hist: [], marks: [], lastSample: 0 };
  s.hist.push(point(s));
  return s;
}
/** 一小步：气体温度追随水浴，按 v正 − v逆 改变 N₂O₄ 的量；恒压时体积随气体总量变化。 */
function step(s: Sim, h: number) {
  s.T += (s.Tb - s.T) * (1 - Math.exp(-h / TAU_T));
  const r = rates(s);
  const dn2 = (r.vf - r.vr) * s.V * h; // mmol/(mL·s) × mL × s
  s.n2 += dn2;
  s.n1 -= 2 * dn2;
  if (s.free) s.V = clamp(((s.n1 + s.n2 + s.nHe) * RL * s.T) / s.pExt, VMIN, VMAX);
  s.t += h;
}

/* ---------------- 分子画面：个数跟着模型走，碰撞结合、自发分解 ---------------- */
const SX = 205, GW = 116, GX0 = SX - GW / 2; // 注射器中轴、内腔宽、内腔左壁
const TIP = 432, PXML = 3, ROD = 190; // 注射口（气体底部）y、每 mL 的高度、活塞杆长
const S_UNIT = 16, S_HE = 14; // 每 mmol（按 NO₂ 计）画 16 个 NO₂ 单位；每 mmol He 画 14 个原子
const RAD = [3.7, 5.6, 2.2]; // 碰壁半径：NO₂、N₂O₄（两个小球）、He
const SPEED = [44, 31, 78]; // 298 K 时画面里的平均速率（px/s），越轻越快，随 √T 增大
type Mol = { id: number; k: 0 | 1 | 2; x: number; y: number; vx: number; vy: number; a: number; glow: number; neu: number; cool: number; m: null | { kind: 'merge' | 'split'; t: number; mate: number; tx: number; ty: number } };
type Swarm = { list: Mol[]; next: number; ex: number; qm: number; wait: number };

function spawn(sw: Swarm, k: 0 | 1 | 2, gh: number, x?: number, y?: number): Mol {
  const ang = Math.random() * Math.PI * 2, sp = SPEED[k];
  return {
    id: sw.next++, k, x: x ?? RAD[k] + Math.random() * (GW - 2 * RAD[k]), y: y ?? RAD[k] + Math.random() * Math.max(1, gh - 2 * RAD[k]),
    vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, a: Math.random() * Math.PI, glow: 0, neu: 0, cool: 0, m: null,
  };
}
function initSwarm(s: Sim): Swarm {
  const sw: Swarm = { list: [], next: 1, ex: 0, qm: 0, wait: 0 };
  const gh = s.V * PXML, nb = Math.round(s.n2 * S_UNIT), units = Math.round((s.n1 + 2 * s.n2) * S_UNIT);
  for (let i = 0; i < nb; i++) sw.list.push(spawn(sw, 1, gh));
  for (let i = 0; i < units - 2 * nb; i++) sw.list.push(spawn(sw, 0, gh));
  return sw;
}
function mergePair(p: Mol, q: Mol) {
  const tx = (p.x + q.x) / 2, ty = (p.y + q.y) / 2;
  p.m = { kind: 'merge', t: 0, mate: q.id, tx, ty };
  q.m = { kind: 'merge', t: 0, mate: p.id, tx, ty };
  p.glow = q.glow = 0.3;
}
/** 离得最近的两个 NO₂ 结合（排队太久没碰上时才用）。 */
function forceMerge(sw: Swarm) {
  const free = sw.list.filter((m) => m.k === 0 && !m.m);
  let best = Infinity, P: Mol | null = null, Q: Mol | null = null;
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
    const d = (free[i].x - free[j].x) ** 2 + (free[i].y - free[j].y) ** 2;
    if (d < best) { best = d; P = free[i]; Q = free[j]; }
  }
  if (P && Q) { mergePair(P, Q); return true; }
  return false;
}
function startSplit(sw: Swarm) {
  const free = sw.list.filter((m) => m.k === 1 && !m.m);
  if (!free.length) return false;
  const p = free[Math.floor(Math.random() * free.length)];
  p.m = { kind: 'split', t: 0, mate: 0, tx: p.x, ty: p.y };
  p.glow = 0.3;
  return true;
}
/**
 * 让画面上的分子个数跟模型一致：N₂O₄ 少了就排队等两个 NO₂ 碰撞结合，多了就让 N₂O₄ 分解；
 * 平衡时也按 min(v正, v逆) 不停地「一个分解、一对结合」，这就是动态平衡。
 */
function sync(sw: Swarm, s: Sim, exDt: number, dtv: number) {
  const gh = s.V * PXML;
  let a = 0, aM = 0, b = 0, he = 0;
  for (const m of sw.list) {
    if (m.k === 0) { if (m.m) aM++; else a++; } else if (m.k === 1) { if (!m.m) b++; } else he++;
  }
  const bS = sw.list.filter((m) => m.k === 1 && m.m).length;
  const tB = Math.round(s.n2 * S_UNIT), tU = Math.round((s.n1 + 2 * s.n2) * S_UNIT), tHe = Math.round(s.nHe * S_HE);
  for (let i = a + aM + 2 * (b + bS); i < tU; i++) { const n = spawn(sw, 0, gh); n.neu = 1.6; sw.list.push(n); a++; }
  for (let i = he; i < tHe; i++) { const n = spawn(sw, 2, gh); n.neu = 1.6; sw.list.push(n); }
  sw.ex += exDt;
  while (sw.ex >= 1) { sw.ex -= 1; if (sw.qm < 3 && startSplit(sw)) { b--; sw.qm += 1; } }
  sw.qm = Math.min(sw.qm, Math.floor(a / 2));
  const diff = tB - (b + aM / 2 + sw.qm);
  if (diff >= 1) sw.qm += Math.min(4, Math.floor(diff));
  else for (let k = 0; k < Math.min(4, Math.floor(-diff)); k++) startSplit(sw);
  if (sw.qm >= 1) {
    const free = sw.list.filter((m) => m.k === 0 && !m.m && m.cool <= 0);
    for (let i = 0; i < free.length && sw.qm >= 1; i++) for (let j = i + 1; j < free.length && sw.qm >= 1; j++) {
      if (free[i].m || free[j].m) continue;
      if ((free[i].x - free[j].x) ** 2 + (free[i].y - free[j].y) ** 2 < 81) { mergePair(free[i], free[j]); sw.qm -= 1; sw.wait = 0; }
    }
    sw.wait += dtv;
    if (sw.qm >= 1 && sw.wait > 0.7 && forceMerge(sw)) { sw.qm -= 1; sw.wait = 0; }
  } else sw.wait = 0;
}
function advanceSwarm(sw: Swarm, dtv: number, T: number, gh: number) {
  const L = sw.list, f = Math.sqrt(T / 298);
  for (const m of L) {
    m.glow = Math.max(0, m.glow - dtv);
    m.neu = Math.max(0, m.neu - dtv);
    m.cool = Math.max(0, m.cool - dtv);
    if (m.m) {
      m.m.t += dtv;
      if (m.m.kind === 'merge') { const k = Math.min(1, dtv * 12); m.x += (m.m.tx - m.x) * k; m.y += (m.m.ty - m.y) * k; }
    } else {
      const sp = SPEED[m.k] * f;
      const ang = Math.atan2(m.vy, m.vx) + (Math.random() - 0.5) * 4 * Math.sqrt(dtv);
      const cur = Math.hypot(m.vx, m.vy), ns = cur + (sp - cur) * Math.min(1, dtv * 1.5);
      m.vx = Math.cos(ang) * ns;
      m.vy = Math.sin(ang) * ns;
      m.x += m.vx * dtv;
      m.y += m.vy * dtv;
      if (m.k === 1) m.a += dtv * 1.6;
    }
    const r = RAD[m.k];
    if (m.x < r) { m.x = r; m.vx = Math.abs(m.vx); } else if (m.x > GW - r) { m.x = GW - r; m.vx = -Math.abs(m.vx); }
    if (m.y < r) { m.y = r; m.vy = Math.abs(m.vy); } else if (m.y > gh - r) { m.y = Math.max(r, gh - r); m.vy = -Math.abs(m.vy); }
  }
  const gone = new Set<number>(), add: Mol[] = [];
  for (const m of L) {
    if (gone.has(m.id) || !m.m) continue;
    if (m.m.kind === 'merge' && m.m.t >= 0.3) {
      gone.add(m.id);
      gone.add(m.m.mate);
      const n = spawn(sw, 1, gh, m.m.tx, m.m.ty);
      n.glow = 0.45;
      add.push(n);
    } else if (m.m.kind === 'split' && m.m.t >= 0.22) {
      gone.add(m.id);
      const cx = Math.cos(m.a), cy = Math.sin(m.a);
      for (const sg of [1, -1]) {
        const n = spawn(sw, 0, gh, m.x + sg * 4 * cx, m.y + sg * 4 * cy);
        n.vx = sg * cx * 70;
        n.vy = sg * cy * 70;
        n.cool = 0.6;
        n.glow = 0.45;
        add.push(n);
      }
    }
  }
  if (gone.size || add.length) sw.list = L.filter((m) => !gone.has(m.id)).concat(add);
}

/* ---------------- 小工具 ---------------- */
const f4 = (c: number) => c.toFixed(4);
/** 三位有效数字；1000 以上写成 a×10³。 */
const sig = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}×10³` : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const vk = (v: number) => sig(v * 1000); // 速率，单位 10⁻³ mol/(L·s)
const degC = (T: number) => (T - 273.15).toFixed(0);
const DIRN: Record<Dir, string> = { fwd: '正向移动', rev: '逆向移动', none: '不移动' };
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}
/** 从侧面看注射器：光程不变，颜色深浅由 c(NO₂) 决定（按吸光度换算成颜色）。 */
const depth = (c1: number) => 1 - Math.exp(-c1 / 0.03);
const gasColor = (c1: number) => mix('#FBF8F3', '#9A3412', depth(c1));
/** 坐标轴：给出数据最大值，返回 4–6 个刻度的上限和间隔（上限只增不减，避免坐标轴来回跳）。 */
function niceAxis(v: number) {
  const target = v * 1.08, p = Math.pow(10, Math.floor(Math.log10(target)) - 1);
  let best: { max: number; step: number; dec: number } | null = null;
  for (const mant of [1, 2, 2.5, 5, 10, 20, 25, 50]) {
    const step = mant * p, n = Math.ceil(target / step - 1e-9), max = n * step;
    if (n < 3 || n > 6) continue;
    if (!best || max < best.max - 1e-12) best = { max, step, dec: (String(Number(step.toPrecision(6))).split('.')[1] ?? '').length };
  }
  return best ?? { max: target, step: target / 4, dec: 3 };
}
const TWIN = 30; // 曲线窗口：最近 30 s
const plateBottom = (V: number) => TIP - V * PXML - 13 - ROD; // 推柄下沿
const thY = (tc: number) => 432 - (tc + 10) * 2.4; // 温度计刻度
const C1_0 = eqC1(K0, A0); // 起始平衡时 c(NO₂)
const N2O4C = '#F1EEF8'; // N₂O₄ 无色，画成浅色小球
const CX0 = 348, CW = 464, C1Y = 120, C1H = 162, C2Y = 290, C2H = 162, PLOT_X0 = 386, PLOT_X1 = 760; // 右栏：Q–K 卡、两张曲线图
const TX0 = 80, TX1 = 332, TY0 = 250, TY1 = 456, WY = 258; // 水槽
type Kind = 'temp' | 'cmp' | 'exp' | 'no2' | 'cat' | 'heV' | 'heP';
const kindOf = (p: Pend): Kind => (p.op === 'hot' || p.op === 'ice' || p.op === 'room' ? 'temp' : p.op === 'press' ? 'cmp' : p.op === 'pull' ? 'exp' : p.op === 'drag' ? (p.inst.V < p.before.V ? 'cmp' : 'exp') : p.op);

export default function Equilibrium() {
  const svg = useRef<SVGSVGElement>(null);
  const [init] = useState(() => { const s = fresh(); return { s, sw: initSwarm(s) }; });
  const sim = useRef<Sim>(init.s);
  const swarm = useRef<Swarm>(init.sw);
  const [, force] = useState(0);
  const [bath, setBath] = useState<Bath>('room');
  const [speed, setSpeed] = useState<Spd>('1');
  const [running, setRunning] = useState(true);
  const [pending, setPending] = useState<Pend | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const ev = useRef<Ev | null>(null);
  const eqs = useRef<{ t: number; v: number }[]>([]); // 重新达到平衡（v正 = v逆）的时刻
  const seen = useRef({ hot: false, ice: false });
  const idle = useRef(0);
  const clock = useRef(0);
  const axes = useRef({ c: niceAxis(0.045), v: niceAxis(4.3) });
  const durs = useRef<Record<string, number>>({});
  const drag = useRef<{ before: Snap; eqBefore: boolean; V0: number; off: number; t: number } | null>(null);
  const { tasks, complete } = useTasks('equilibrium', [
    '把注射器放进热水、再放进冰水，等颜色稳定后比较',
    '快速把体积压到一半：颜色先变深、后变浅，最终比原来深',
    '平衡时加入催化剂，确认平衡状态不变',
    '算出练一练里的答案',
  ]);

  /** 坐标轴上限跟着数据变大（只增不减）。 */
  const grow = () => {
    const a = axes.current, r = rates(sim.current);
    let cm = Math.max(r.c1, r.c2), vm = Math.max(r.vf, r.vr);
    for (const pt of sim.current.hist) { cm = Math.max(cm, pt.c1, pt.c2); vm = Math.max(vm, pt.vf, pt.vr); }
    if (cm * 1.08 > a.c.max) a.c = niceAxis(cm);
    if (vm * 1.08 > a.v.max) a.v = niceAxis(vm);
  };
  const durKey = (e: Pend, cat: boolean) => `${kindOf(e)}|${e.before.Tb}|${Math.round(e.before.V)}|${cat ? 1 : 0}`;
  /** 一次改变之后重新达到平衡：记下终态，判定任务。 */
  const finish = (e: Ev, s: Sim) => {
    e.done = true;
    e.fin = snap(s);
    e.dur = Math.max(0, s.t - e.eqT - e.t0);
    sfx.tap();
    const ratio = e.inst.V / e.before.V;
    const half = e.op === 'press' || (e.op === 'drag' && ratio > 0.44 && ratio < 0.56);
    if (half && e.eqBefore && e.fin.Tb === e.before.Tb && e.fin.c1 > e.before.c1 * 1.02 && e.inst.c1 > e.fin.c1 * 1.02) complete(1);
    if (e.op === 'cat' && e.dir === 'none' && e.eqBefore && Math.abs(e.fin.c1 / e.before.c1 - 1) < 0.01) complete(2);
    if (e.dir !== 'none') {
      durs.current[durKey(e, e.inst.cat)] = e.dur;
      eqs.current.push({ t: s.t - e.eqT, v: e.fin.vf });
    }
  };

  useRaf(running && !pending, (dt) => {
    const s = sim.current, sw = swarm.current;
    const mult = SPD[speed], dm = dt * mult;
    const n = Math.max(1, Math.ceil(dm / 0.002)), h = dm / n;
    for (let i = 0; i < n; i++) {
      step(s, h);
      if (s.t - s.lastSample >= 0.05) { s.hist.push(point(s)); s.lastSample = s.t; }
    }
    while (s.hist.length > 2 && s.hist[1].t < s.t - TWIN - 1) s.hist.shift();
    while (s.marks.length && s.marks[0].t < s.t - TWIN - 1) s.marks.shift();
    while (eqs.current.length && eqs.current[0].t < s.t - TWIN - 1) eqs.current.shift();
    const r = rates(s);
    const dtv = dt * clamp(mult, 0.25, 1.5); // 分子运动的动画速度（快进时不必快 4 倍）
    clock.current += dtv;
    // 画面上「一分解 + 一结合」的次数（示意，比模型里的速率快得多，只为让学生看见动态平衡）
    sync(sw, s, 0.9 * Math.sqrt(s.T / 298) * (s.cat ? 2.4 : 1) * dt * clamp(mult, 0.25, 2), dtv);
    advanceSwarm(sw, dtv, s.T, s.V * PXML);
    grow();
    const eq = isEq(s);
    const e = ev.current;
    if (e && !e.done) {
      e.peak = Math.max(e.peak, r.c1);
      e.low = Math.min(e.low, r.c1);
      e.eqT = eq ? e.eqT + dm : 0;
      if (e.eqT >= (e.dir === 'none' ? 3 : 0.4)) finish(e, s);
    }
    if (eq && !tasks[0].done) {
      if (s.Tb === BATH.hot.T) seen.current.hot = true;
      if (s.Tb === BATH.ice.T) seen.current.ice = true;
      if (seen.current.hot && seen.current.ice) complete(0);
    }
    // 平衡且没有在变化：30 秒后停掉动画，省电
    idle.current = eq && (!e || e.done) && !drag.current ? idle.current + dt : 0;
    if (idle.current > 30) { idle.current = 0; setRunning(false); }
    force((k) => k + 1);
  });

  /** 改变一个条件：先瞬间改变，再暂停时间让学生猜。 */
  const apply = (op: Op, label: string, fn: (s: Sim) => void) => {
    if (pending) return;
    const s = sim.current;
    const eqBefore = isEq(s), before = snap(s);
    s.hist.push(point(s));
    fn(s);
    s.hist.push(point(s));
    s.marks.push({ t: s.t, label });
    grow();
    const inst = snap(s);
    ev.current = null;
    idle.current = 0;
    setPending({ op, label, before, inst, dir: dirOf(inst.Q, Kc(s.Tb)), eqBefore });
    force((k) => k + 1);
  };
  const chooseBath = (b: Bath) => {
    if (b === bath || pending) return;
    sfx.splash();
    setBath(b);
    apply(b, BATH[b].name, (s) => { s.Tb = BATH[b].T; s.free = false; });
  };
  const press = () => { sfx.whoosh(); apply('press', '压缩', (s) => { s.free = false; s.V /= 2; }); };
  const pull = () => { sfx.whoosh(); apply('pull', '拉伸', (s) => { s.free = false; s.V *= 2; }); };
  const addNO2 = () => { sfx.fizz(0.35); apply('no2', '注入NO₂', (s) => { s.free = false; s.n1 += DOSE_NO2; }); };
  const addCat = () => { sfx.pop(); apply('cat', '催化剂', (s) => { s.cat = true; }); };
  const heV = () => { sfx.fizz(0.4); apply('heV', '恒容He', (s) => { s.free = false; s.nHe += DOSE_HE; }); };
  const heP = () => {
    sfx.fizz(0.4);
    apply('heP', '恒压He', (s) => {
      s.pExt = pressure(s);
      s.nHe += DOSE_HE;
      s.free = true;
      s.V = clamp(((s.n1 + s.n2 + s.nHe) * RL * s.T) / s.pExt, VMIN, VMAX);
    });
  };
  const guess = (g: Dir) => {
    const p = pending;
    if (!p) return;
    const ok = g === p.dir;
    if (ok) sfx.ding(); else sfx.fail();
    setScore((x) => ({ right: x.right + (ok ? 1 : 0), total: x.total + 1 }));
    ev.current = { ...p, guess: g, t0: sim.current.t, peak: p.inst.c1, low: p.inst.c1, eqT: 0, done: false, fin: null, dur: 0 };
    idle.current = 0;
    setPending(null);
    setRunning(true);
  };
  const reset = () => {
    sfx.tap();
    const s = fresh();
    sim.current = s;
    swarm.current = initSwarm(s);
    ev.current = null;
    eqs.current = [];
    drag.current = null;
    idle.current = 0;
    axes.current = { c: niceAxis(0.045), v: niceAxis(4.3) };
    setPending(null);
    setBath('room');
    setRunning(true);
    force((k) => k + 1);
  };
  const toggleRun = () => { sfx.tap(); idle.current = 0; setRunning((v) => !v); };

  /** 拖动推柄：体积连续变化（分子个数不变），松手后同样先猜再看。 */
  const grab = (e: React.PointerEvent) => {
    if (pending) return;
    const s = sim.current;
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    drag.current = { before: snap(s), eqBefore: isEq(s), V0: s.V, off: plateBottom(s.V) - p0.y, t: s.t };
    s.free = false;
    ev.current = null;
    idle.current = 0;
    setRunning(true);
    sfx.tap();
    startDrag(e, (pe) => {
      const d = drag.current;
      if (!d || sim.current !== s) return;
      const p = svgPoint(svg.current, pe.clientX, pe.clientY);
      const V = clamp((TIP - 13 - ROD - (p.y + d.off)) / PXML, VMIN, VMAX);
      if (Math.abs(V - s.V) > 1e-6) {
        s.hist.push(point(s));
        s.V = V;
        s.hist.push(point(s));
        sfx.tick((V - VMIN) / (VMAX - VMIN));
      }
      force((k) => k + 1);
    }, () => {
      const d = drag.current;
      drag.current = null;
      if (!d || sim.current !== s || Math.abs(s.V - d.V0) < 1.5) return;
      grow();
      const inst = snap(s);
      const label = s.V < d.V0 ? '压缩' : '拉伸';
      s.marks.push({ t: d.t, label });
      setPending({ op: 'drag', label, before: d.before, inst, dir: dirOf(inst.Q, Kc(s.Tb)), eqBefore: d.eqBefore });
      force((k) => k + 1);
    });
  };

  // ---------- 当前状态 ----------
  const s = sim.current, sw = swarm.current;
  const r = rates(s);
  const Q = r.c2 / (r.c1 * r.c1), K = Kc(s.T), p = pressure(s);
  const lq = Math.log(Q / K);
  const eqNow = isEq(s);
  const e = ev.current;
  const nTot = s.n1 + s.n2 + s.nHe;
  const canPress = s.V / 2 >= VMIN - 1e-6, canPull = s.V * 2 <= VMAX + 1e-6;
  const canNO2 = s.n1 + 2 * s.n2 + DOSE_NO2 <= MAX_N + 1e-6;
  const canHeV = s.nHe + DOSE_HE <= MAX_HE + 1e-6;
  const canHeP = canHeV && (s.V * (nTot + DOSE_HE)) / nTot <= VMAX;
  const cmpQK = (a: number, b: number) => (a > b * 1.01 ? '＞' : a < b * 0.99 ? '＜' : '＝');

  // ---------- 老师的讲解 ----------
  const ask = <b>你猜平衡往哪边移？</b>;
  const pendText = (pd: Pend): ReactNode => {
    const b = pd.before, i = pd.inst, k = kindOf(pd);
    if (k === 'temp') {
      const up = i.Tb > b.Tb;
      return <>把注射器从 {degC(b.Tb)} °C 的水里移进 {degC(i.Tb)} °C 的{BATH[pd.op as Bath].name}，气体温度马上要{up ? '升高' : '降低'}。正反应<b>放热</b>（ΔH = −57 kJ/mol），逆反应吸热。{ask}颜色会变深还是变浅？</>;
    }
    if (k === 'cmp' || k === 'exp') {
      return <>体积 {b.V.toFixed(1)} mL → {i.V.toFixed(1)} mL 的一瞬间：分子个数没变，浓度都变为原来的 {fmt(b.V / i.V, 2)} 倍——c(NO₂) 由 {f4(b.c1)} 变成 {f4(i.c1)} mol/L，颜色立刻{k === 'cmp' ? '变深' : '变浅'}（看左上的比色），总压 {b.p.toFixed(0)} → {i.p.toFixed(0)} kPa。注意：2 个 NO₂ 分子结合成 1 个 N₂O₄，气体分子数减少。{ask}</>;
    }
    if (k === 'no2') return <>通过注射口再注入 {DOSE_NO2} mmol NO₂（绿圈标出的是新注入的分子）：c(NO₂) 由 {f4(b.c1)} 增大到 {f4(i.c1)} mol/L，c(N₂O₄) 还是 {f4(i.c2)} mol/L，颜色立刻变深。{ask}</>;
    if (k === 'cat') return <>加入催化剂（假设有一种催化剂能加快这个反应）：正反应、逆反应的速率常数都变大了。{ask}</>;
    if (k === 'heV') return <>活塞固定不动（<b>恒容</b>），充入 {DOSE_HE} mmol 氦气：体积仍是 {i.V.toFixed(1)} mL，总压由 {b.p.toFixed(0)} kPa 增大到 {i.p.toFixed(0)} kPa。He 不参加反应。{ask}</>;
    return <>松开活塞（<b>恒压</b>），充入 {DOSE_HE} mmol 氦气：为了保持总压 {b.p.toFixed(0)} kPa 不变，活塞被推出，体积 {b.V.toFixed(1)} → {i.V.toFixed(1)} mL，NO₂、N₂O₄ 的浓度都变为原来的 {fmt(b.V / i.V, 2)} 倍。{ask}</>;
  };
  const runText = (ex: Ev): ReactNode => {
    const b = ex.before, i = ex.inst, k = kindOf(ex);
    const pre = ex.guess === ex.dir ? <>猜对了！</> : <>你猜「{DIRN[ex.guess]}」，实际是<b>「{DIRN[ex.dir]}」</b>。</>;
    const vv = <>v正 = {vk(r.vf)}、v逆 = {vk(r.vr)}（×10⁻³ mol·L⁻¹·s⁻¹）</>;
    if (k === 'temp') {
      return i.Tb > b.Tb
        ? <>{pre}气体正在升温（{degC(s.T)} °C）：K 由 {sig(b.K)} 降到 {sig(K)} L/mol，Q = {sig(Q)} {cmpQK(Q, K)} K，平衡<b>逆向移动</b>——N₂O₄ 吸热分解成 NO₂，c(NO₂) 由 {f4(b.c1)} 增大到 {f4(r.c1)} mol/L，颜色变深。升温时 v正、v逆 都增大，但吸热方向的 v逆 增大得更多：{vv}。</>
        : <>{pre}气体正在降温（{degC(s.T)} °C）：K 由 {sig(b.K)} 增大到 {sig(K)} L/mol，Q = {sig(Q)} {cmpQK(Q, K)} K，平衡<b>正向移动</b>——NO₂ 结合成 N₂O₄ 并放出热量，c(NO₂) 由 {f4(b.c1)} 减小到 {f4(r.c1)} mol/L，颜色变浅。降温时 v正、v逆 都减小，但 v逆 减小得更多：{vv}。低温时反应慢，可以点「快进」。</>;
    }
    if (k === 'cmp') {
      const f = b.V / i.V;
      return <>{pre}压缩后 Q = {sig(i.Q)} ＜ K = {sig(K)}，平衡<b>正向移动</b>，也就是向<b>气体分子数减少</b>的方向移动：c(NO₂) 从 {f4(i.c1)} 往回降，现在 {f4(r.c1)} mol/L，颜色在变浅。压缩瞬间 v正 = k正·c²(NO₂) 变为原来的 {fmt(f * f, 2)} 倍，v逆 = k逆·c(N₂O₄) 只变为 {fmt(f, 2)} 倍，所以 v正 ＞ v逆；现在 {vv}。</>;
    }
    if (k === 'exp') {
      const f = b.V / i.V;
      return <>{pre}体积变大后 Q = {sig(i.Q)} ＞ K = {sig(K)}，平衡<b>逆向移动</b>，向<b>气体分子数增多</b>的方向移动：N₂O₄ 分解，c(NO₂) 从 {f4(i.c1)} 回升到 {f4(r.c1)} mol/L。体积变大的瞬间 v正 变为原来的 {fmt(f * f, 2)} 倍，v逆 变为 {fmt(f, 2)} 倍，v正 减小得更多；现在 {vv}。</>;
    }
    if (k === 'no2') return <>{pre}注入后 Q = {sig(i.Q)} ＜ K = {sig(K)}，平衡<b>正向移动</b>：多出来的 NO₂ 有一部分结合成 N₂O₄，c(NO₂) 由 {f4(i.c1)} 减小到 {f4(r.c1)}，c(N₂O₄) 由 {f4(i.c2)} 增大到 {f4(r.c2)} mol/L。</>;
    if (k === 'cat') {
      return ex.dir === 'none'
        ? <>{pre}催化剂使 k正、k逆 都变为原来的 {CAT} 倍：v正 = v逆 = {vk(r.vf)}×10⁻³ mol/(L·s)，两者仍然相等，所以<b>平衡不移动</b>，c(NO₂) 一直是 {f4(r.c1)} mol/L。看注射器里：结合、分解都更频繁了，但一样快。</>
        : <>{pre}加入催化剂时体系还没有平衡（Q = {sig(i.Q)}，K = {sig(Kc(s.Tb))}）。催化剂不决定平衡往哪边移，只让它更快到达平衡。</>;
    }
    if (k === 'heV') return <>{pre}恒容充入 He：总压由 {b.p.toFixed(0)} 增大到 {p.toFixed(0)} kPa，但体积没变，NO₂、N₂O₄ 的物质的量也没变，c(NO₂) = {f4(r.c1)}、c(N₂O₄) = {f4(r.c2)} mol/L，Q 仍等于 K = {sig(K)}，<b>平衡不移动</b>。</>;
    return <>{pre}恒压充入 He，体积变大、浓度变小，相当于<b>减小压强</b>：Q = {sig(i.Q)} ＞ K = {sig(K)}，平衡逆向移动（向气体分子数增多的方向）。气体分子变多，活塞还在被慢慢推出：V = {s.V.toFixed(1)} mL。</>;
  };
  const doneText = (ex: Ev): ReactNode => {
    const b = ex.before, i = ex.inst, f = ex.fin ?? snap(s), k = kindOf(ex);
    const took = ex.dir !== 'none' ? <>（这次用了 {fmt(ex.dur, 1)} s 达到新平衡{i.cat ? '，有催化剂' : ''}。）</> : null;
    if (k === 'temp') {
      return i.Tb > b.Tb
        ? <>新平衡（{degC(f.Tb)} °C）：c(NO₂) = {f4(f.c1)} mol/L，是原来 {f4(b.c1)} 的 {fmt(f.c1 / b.c1, 2)} 倍，颜色明显变深；K 由 {sig(b.K)} 减小到 {sig(f.K)} L/mol。<b>升高温度，平衡向吸热反应的方向（逆向）移动。</b>{took}{seen.current.ice ? '' : '再放进冰水试试。'}</>
        : <>新平衡（{degC(f.Tb)} °C）：c(NO₂) = {f4(f.c1)} mol/L，只有原来 {f4(b.c1)} 的 {fmt((f.c1 / b.c1) * 100, 0)}%，颜色变浅；K 由 {sig(b.K)} 增大到 {sig(f.K)} L/mol。<b>降低温度，平衡向放热反应的方向（正向）移动。</b>{took}{seen.current.hot ? '' : '再放进热水试试。'}</>;
    }
    if (k === 'cmp') {
      const plain = durs.current[durKey(ex, false)];
      return <>看 c(NO₂) 的三个值：{f4(b.c1)} →（压缩瞬间）{f4(i.c1)} →（新平衡）{f4(f.c1)} mol/L。颜色先变深、后变浅，<b>但最终仍比原来深</b>；总压 {b.p.toFixed(0)} → {i.p.toFixed(0)} → {f.p.toFixed(0)} kPa 也是这样。平衡移动只能<b>减弱</b>这种改变，不能抵消。{took}{i.cat && plain !== undefined ? `同样的压缩，没有催化剂时用了 ${fmt(plain, 1)} s，新平衡的浓度却完全一样。` : ''}</>;
    }
    if (k === 'exp') return <>c(NO₂)：{f4(b.c1)} →（体积变大瞬间）{f4(i.c1)} →（新平衡）{f4(f.c1)} mol/L。颜色先变浅、后又变深一些，<b>但最终仍比原来浅</b>；总压 {b.p.toFixed(0)} → {i.p.toFixed(0)} → {f.p.toFixed(0)} kPa。减小压强，平衡向气体分子数增多的方向移动，同样只是<b>减弱</b>。{took}</>;
    if (k === 'no2') return <>c(NO₂)：{f4(b.c1)} →（注入后）{f4(i.c1)} →（新平衡）{f4(f.c1)} mol/L。增大反应物浓度，平衡正向移动，但新平衡时 NO₂ 仍比原来多——<b>减弱而不是抵消</b>。温度没变，K 仍是 {sig(f.K)} L/mol。{took}</>;
    if (k === 'cat') {
      return ex.dir === 'none'
        ? <>过了 3 s，c(NO₂) 仍是 {f4(f.c1)} mol/L，Q = K：<b>催化剂同等程度地加快正、逆反应，平衡不移动</b>，各物质的浓度都不变。它的作用是缩短达到平衡的时间——现在再「推活塞」压缩一次，看看这次多快达到新平衡。</>
        : <>体系达到了平衡：c(NO₂) = {f4(f.c1)} mol/L。催化剂只是让它到得更快。{took}</>;
    }
    if (k === 'heV') return <>3 s 过去了，浓度一点没变：<b>恒容时充入不参加反应的气体，平衡不移动。</b>总压虽然增大了，但决定平衡的是 NO₂、N₂O₄ 各自的浓度。</>;
    return <>新平衡：V = {f.V.toFixed(1)} mL，c(NO₂) = {f4(f.c1)} mol/L——比充 He 前的 {f4(b.c1)} 小（颜色变浅），但比刚充入时的 {f4(i.c1)} 大：<b>恒压充入稀有气体，相当于减小压强</b>，平衡向气体分子数增多的方向（逆向）移动。{took}</>;
  };
  const caveat = (x: Pend) => (x.eqBefore ? null : <>（注意：上一次改变后还没达到平衡就又改了条件，这次的前后对比只供参考。）</>);
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
  let say: ReactNode;
  let mood: Mood;
  if (pending) { say = pendText(pending); mood = 'think'; }
  else if (allDone && !running && (!e || e.done)) {
    say = <>规律（勒夏特列原理）：改变影响平衡的一个条件，平衡就向<b>能够减弱这种改变</b>的方向移动——升温向吸热方向，加压向气体分子数减少的方向，增大反应物浓度向正反应方向；但只能减弱、不能抵消。催化剂、恒容充入稀有气体都不能使平衡移动。<b>只有温度能改变 K。</b></>;
    mood = 'wow';
  } else if (!e) {
    say = <>注射器里是 NO₂ 和 N₂O₄ 的平衡混合气体：c(NO₂) = {f4(r.c1)}、c(N₂O₄) = {f4(r.c2)} mol/L，Q = {sig(Q)} = K。看分子：时刻有两个 NO₂ 碰撞结合成 N₂O₄（黄圈闪一下），也有 N₂O₄ 分解成两个 NO₂，v正 = v逆 = {vk(r.vf)}×10⁻³ mol/(L·s) ≠ 0，这是<b>动态平衡</b>。用下面的按钮改变一个条件——每次改变后时间会先暂停，请你先猜平衡往哪边移。（真实反应在瞬间达到平衡，这里把时间放慢了。）</>;
    mood = 'happy';
  } else if (!e.done) { say = <>{runText(e)}{caveat(e)}</>; mood = e.guess !== e.dir ? 'oops' : 'think'; }
  else { say = <>{doneText(e)}{caveat(e)}</>; mood = e.eqBefore ? 'wow' : 'think'; }

  const stateText = pending ? '暂停，先猜' : eqNow ? '平衡' : Math.abs(s.T - s.Tb) >= 0.3 ? `${s.Tb > s.T ? '升温' : '降温'}中${lq > 0.01 ? '，逆向移动' : lq < -0.01 ? '，正向移动' : ''}` : lq < 0 ? '正向移动中' : '逆向移动中';

  // ---------- 画面几何 ----------
  const gh = s.V * PXML, pf = TIP - gh, rodTop = plateBottom(s.V);
  const BTOP = TIP - VMAX * PXML - 17; // 针筒上口
  const tbC = BATH[bath].T - 273.15;
  const t0 = Math.max(0, s.t - TWIN);
  const tx = (t: number) => PLOT_X0 + ((t - t0) / TWIN) * (PLOT_X1 - PLOT_X0);
  const ymap = (v: number, max: number, top: number, bottom: number) => bottom - clamp(v / max, 0, 1) * (bottom - top);
  const ac = axes.current.c, av = axes.current.v;
  const cTop = C1Y + 26, cBot = C1Y + C1H - 20, vTop = C2Y + 26, vBot = C2Y + C2H - 20;
  const beforeC = pending ? pending.before.c1 : e ? e.before.c1 : C1_0;
  const instC = pending ? pending.inst.c1 : e ? e.inst.c1 : C1_0;
  const wide = (txt: string) => [...txt].reduce((w, ch) => w + (/[\u4e00-\u9fa5]/.test(ch) ? 11 : 5.5), 0);
  const pill = pending ? '暂停 · 先猜' : eqNow ? (running ? '平衡' : '已平衡') : running ? stateText : '已暂停';
  const pillC = pending || (!running && !eqNow) ? INK : eqNow ? GREEN : lq < 0 ? BLUE : ORANGE;
  const pillW = wide(pill) + 14;
  const qu = clamp(Math.log10(Q / K), -2, 2);
  const QX = (u: number) => 580 + u * 100;

  // 左上：颜色比色卡（原来 → 瞬间 → 现在）
  const colorCard = (
    <g transform="translate(8 8)">
      <rect width="142" height="106" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="71" y="17" fontSize="12" fontWeight="700" textAnchor="middle">颜色深浅 ∝ c(NO₂)</text>
      {[beforeC, instC, r.c1].map((c, i) => (
        <g key={i} transform={`translate(${9 + i * 43} 24)`}>
          <rect width="38" height="30" rx="3" fill={gasColor(c)} stroke={INK} strokeWidth="2" />
          <text x="19" y="44" fontSize="11" textAnchor="middle" fontWeight="700">{['原来', '瞬间', '现在'][i]}</text>
          <text x="19" y="58" fontSize="11" textAnchor="middle" fontFamily="var(--num)">{f4(c)}</text>
        </g>
      ))}
      <text x="71" y="98" fontSize="11" textAnchor="middle" fill={MUTED}>c(NO₂) / (mol·L⁻¹)</text>
    </g>
  );

  // 注射器里的分子
  const mols = sw.list.map((m) => {
    const x = GX0 + m.x, y = TIP - m.y;
    const ring = m.glow > 0 ? <circle cx={x} cy={y} r="8" fill="none" stroke={YELLOW} strokeWidth="2.5" opacity={m.glow / 0.45} /> : null;
    const neu = m.neu > 0 ? <circle cx={x} cy={y} r="7" fill="none" stroke={GREEN} strokeWidth="2" opacity={m.neu / 1.6} /> : null;
    if (m.k === 2) return <circle key={m.id} cx={x} cy={y} r="2.2" fill={VIOLET} stroke={INK} strokeWidth="1" />;
    if (m.k === 0) return <g key={m.id}>{ring}{neu}<circle cx={x} cy={y} r="3.7" fill={BROWN} stroke={INK} strokeWidth="1.2" /></g>;
    const split = m.m?.kind === 'split' ? Math.min(1, m.m.t / 0.22) : 0; // 分解动画：两个小球分开、变回红棕色
    const d = 3.7 + split * 5, cx = Math.cos(m.a) * d, cy = Math.sin(m.a) * d;
    const fill = split > 0 ? mix(N2O4C, BROWN, split) : N2O4C;
    return (
      <g key={m.id}>
        {ring}
        <line x1={x - cx} y1={y - cy} x2={x + cx} y2={y + cy} stroke={INK} strokeWidth="3" />
        <circle cx={x - cx} cy={y - cy} r="3.7" fill={fill} stroke={INK} strokeWidth="1.2" />
        <circle cx={x + cx} cy={y + cy} r="3.7" fill={fill} stroke={INK} strokeWidth="1.2" />
      </g>
    );
  });

  // 水槽 + 注射器（竖放：针口朝下，针筒浸在水浴里）
  const apparatus = (
    <g>
      <rect x={TX0 + 1.5} y={WY} width={TX1 - TX0 - 3} height={TY1 - WY - 1.5} fill={BATH[bath].water} />
      <line x1={TX0 + 1.5} x2={TX1 - 1.5} y1={WY} y2={WY} stroke="#5AA6D8" strokeWidth="2" />
      {bath === 'ice' && [86, 122].map((x) => <rect key={x} x={x} y={WY - 8} width="16" height="14" rx="3" fill="#fff" stroke="#7FB8E0" strokeWidth="1.8" />)}
      {bath === 'hot' && [0, 1, 2].map((i) => {
        const f = (clock.current * 0.5 + i / 3) % 1, x = [92, 288, 312][i];
        return <path key={i} d={`M${x} ${WY - 6 - f * 22}q-5 -5 0 -10q5 -5 0 -10`} fill="none" stroke="#D9A98A" strokeWidth="2.5" strokeLinecap="round" opacity={1 - f} />;
      })}
      {/* 推杆和推柄：可以上下拖动 */}
      <rect x={SX - 5} y={rodTop} width="10" height={pf - 13 - rodTop} fill="#DDE1EA" stroke={INK} strokeWidth="2" />
      <g className="handle" onPointerDown={grab}>
        <rect x={SX - 46} y={rodTop - 32} width="92" height="50" fill="transparent" />
        <rect x={SX - 34} y={rodTop - 14} width="68" height="14" rx="4" fill="#DDE1EA" stroke={INK} strokeWidth="2.5" />
        <path d={`M${SX - 22} ${rodTop - 7}h44`} stroke={INK} strokeOpacity="0.35" strokeWidth="2" />
      </g>
      <text x={SX + 40} y={rodTop - 3} fontSize="11" fill={MUTED}>↕ 可拖动推柄</text>
      {/* 针筒 */}
      <rect x={GX0 - 6} y={BTOP} width={GW + 12} height={436 - BTOP} fill="#fff" fillOpacity="0.6" />
      <rect x={GX0 + 1} y={pf} width={GW - 2} height={gh - 1} fill={gasColor(r.c1)} />
      {mols}
      <rect x={GX0 + 1} y={pf - 13} width={GW - 2} height="13" fill="#3A3843" stroke={INK} strokeWidth="2.5" />
      <line x1={GX0 + 6} x2={GX0 + GW - 6} y1={pf - 9} y2={pf - 9} stroke="#fff" strokeOpacity="0.3" strokeWidth="2" />
      <path d={`M${GX0 - 6} ${BTOP}V436H${GX0 + GW + 6}V${BTOP}`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x={GX0 - 14} y={BTOP - 3} width="20" height="7" rx="2" fill="#E8ECF4" stroke={INK} strokeWidth="2.5" />
      <rect x={GX0 + GW - 6} y={BTOP - 3} width="20" height="7" rx="2" fill="#E8ECF4" stroke={INK} strokeWidth="2.5" />
      {/* 体积刻度：每 5 mL 一小格、10 mL 一大格 */}
      {Array.from({ length: 11 }, (_, i) => (i + 1) * 5).map((v) => (
        <line key={v} x1={v % 10 ? GX0 - 3 : GX0 - 6} x2={GX0 - 0.5} y1={TIP - v * PXML} y2={TIP - v * PXML} stroke={INK} strokeWidth={v % 10 ? 1 : 1.5} />
      ))}
      {[10, 20, 30, 40, 50, 60].map((v) => <text key={v} x="138" y={TIP - v * PXML + 4} fontSize="11" textAnchor="end" fill={MUTED} fontFamily="var(--num)" {...halo} strokeWidth="3">{v}</text>)}
      <text x="138" y={TIP - 60 * PXML - 7} fontSize="11" textAnchor="end" fill={MUTED} {...halo} strokeWidth="3">mL</text>
      <path d={`M${SX - 14} 436L${SX - 7} 446H${SX + 7}L${SX + 14} 436Z`} fill="#E8ECF4" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x={SX - 10} y="446" width="20" height="7" rx="2" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      {/* 体积、温度、压强读数 */}
      <line x1={GX0 + GW + 6} x2={GX0 + GW + 10} y1={pf} y2={pf} stroke={INK} strokeWidth="2" />
      <text x="275" y={pf + 4} fontSize="11" fontWeight="700" {...halo} strokeWidth="3">{s.V.toFixed(1)} mL</text>
      <text x="275" y="417" fontSize="11" fontWeight="700" {...halo} strokeWidth="3">{degC(s.T)} °C</text>
      <text x="275" y="435" fontSize="11" fontWeight="700" {...halo} strokeWidth="3">{p.toFixed(0)} kPa</text>
      {/* 水浴温度计 */}
      <rect x="102" y="210" width="8" height="228" rx="4" fill="#fff" stroke={INK} strokeWidth="2" />
      <rect x="104.5" y={thY(tbC)} width="3" height={438 - thY(tbC)} fill={RED} />
      <circle cx="106" cy="440" r="8" fill={RED} stroke={INK} strokeWidth="2" />
      {Array.from({ length: 10 }, (_, i) => i * 10 - 10).map((c) => <line key={c} x1="110" x2={c % 20 ? 114 : 118} y1={thY(c)} y2={thY(c)} stroke={INK} strokeWidth="1.2" />)}
      {[0, 20, 40, 60, 80].map((c) => <text key={c} x="98" y={thY(c) + 4} fontSize="11" textAnchor="end" fill={MUTED} fontFamily="var(--num)" {...halo} strokeWidth="3">{c}</text>)}
      <text x="106" y="204" fontSize="11" textAnchor="middle" fill={MUTED}>°C</text>
      <path d={`M${TX0} ${TY0}V${TY1}H${TX1}V${TY0}`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
    </g>
  );

  // 右上：Q 与 K 的比较（对数数轴，Q 随反应进行滑向 K）
  const qkCard = (
    <g>
      <rect x={CX0} y="8" width={CW} height="104" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={CX0 + 12} y="28" fontSize="13" fontWeight="700">Q 与 K 的比较</text>
      <rect x={CX0 + 110} y="15" width={pillW} height="18" rx="9" fill={pillC} />
      <text x={CX0 + 110 + pillW / 2} y="28" fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">{pill}</text>
      <text x="606" y="28" fontSize="14" fontWeight="700" fill={ORANGE} fontFamily="var(--num)">Q = {pending ? '?' : sig(Q)}</text>
      <text x="800" y="28" fontSize="14" fontWeight="700" fill={GREEN} textAnchor="end" fontFamily="var(--num)">K = {sig(K)}<tspan fontSize="11" fontWeight="500" fill={MUTED}> L/mol</tspan></text>
      <text x={QX(-1)} y="52" fontSize="11" fontWeight="700" textAnchor="middle" fill={BLUE}>← Q ＜ K：正向移动</text>
      <text x={QX(1)} y="52" fontSize="11" fontWeight="700" textAnchor="middle" fill={ORANGE}>Q ＞ K：逆向移动 →</text>
      <line x1={QX(-2)} x2={QX(2)} y1="66" y2="66" stroke={INK} strokeWidth="2" />
      {[-2, -1, 0, 1, 2].map((u) => (
        <g key={u}>
          <line x1={QX(u)} x2={QX(u)} y1="62" y2="70" stroke={u ? INK : GREEN} strokeWidth={u ? 1.2 : 3} />
          <text x={QX(u)} y="84" fontSize="11" textAnchor="middle" fill={u ? MUTED : GREEN} fontWeight={u ? 400 : 700}>{['0.01K', '0.1K', 'K', '10K', '100K'][u + 2]}</text>
        </g>
      ))}
      {!pending && <circle cx={QX(qu)} cy="66" r="6.5" fill={ORANGE} stroke={INK} strokeWidth="2.5" />}
      <text x={CX0 + 12} y="103" fontSize="11" fill={MUTED}>K = k正/k逆，只随温度改变</text>
      {pending ? <text x="800" y="103" fontSize="13" fontWeight="700" textAnchor="end">时间暂停：先猜平衡往哪边移（在下方选）</text>
        : lq < -0.01 ? <text x="800" y="103" fontSize="13" fontWeight="700" textAnchor="end" fill={BLUE}>Q ＜ K → v正 ＞ v逆，正向移动</text>
          : lq > 0.01 ? <text x="800" y="103" fontSize="13" fontWeight="700" textAnchor="end" fill={ORANGE}>Q ＞ K → v正 ＜ v逆，逆向移动</text>
            : <text x="800" y="103" fontSize="13" fontWeight="700" textAnchor="end" fill={GREEN}>Q ＝ K → v正 ＝ v逆，处于平衡</text>}
    </g>
  );

  // ---------- 两张曲线图：共用时间轴和操作标记 ----------
  const xTicks = Array.from({ length: Math.floor((t0 + TWIN) / 5) - Math.ceil(t0 / 5) + 1 }, (_, i) => (Math.ceil(t0 / 5) + i) * 5);
  const lastRow = [-1e9, -1e9];
  const marks = s.marks.map((m, i) => ({ i, x: tx(m.t), label: m.label })).filter((m) => m.x >= PLOT_X0 - 0.5 && m.x <= PLOT_X1 + 0.5).map((m) => {
    const row = m.x - lastRow[0] > 60 ? 0 : m.x - lastRow[1] > 60 ? 1 : -1;
    if (row >= 0) lastRow[row] = m.x;
    return { ...m, row };
  });
  const markEls = (top: number, bottom: number) => marks.map((m) => (
    <g key={m.i}>
      <line x1={m.x} x2={m.x} y1={top} y2={bottom} stroke={INK} strokeOpacity="0.4" strokeWidth="1.2" strokeDasharray="3 3" />
      {m.row >= 0 && <text x={m.x + (m.x < PLOT_X0 + 28 ? 3 : m.x > PLOT_X1 - 28 ? -3 : 0)} y={top + 11 + m.row * 13} fontSize="11" fontWeight="700" textAnchor={m.x < PLOT_X0 + 28 ? 'start' : m.x > PLOT_X1 - 28 ? 'end' : 'middle'} {...halo} strokeWidth="3">{m.label}</text>}
    </g>
  ));
  const xt = (bottom: number) => xTicks.map((k) => (
    <g key={k}>
      <line x1={tx(k)} x2={tx(k)} y1={bottom} y2={bottom + 4} stroke={INK} strokeWidth="1.2" />
      <text x={tx(k)} y={bottom + 15} fontSize="11" textAnchor="middle" fill={MUTED} fontFamily="var(--num)">{k}</text>
    </g>
  ));
  const yt = (ax: { max: number; step: number; dec: number }, top: number, bottom: number) => Array.from({ length: Math.round(ax.max / ax.step) + 1 }, (_, i) => {
    const v = i * ax.step, y = ymap(v, ax.max, top, bottom);
    return (
      <g key={i}>
        {i > 0 && <line x1={PLOT_X0} x2={PLOT_X1} y1={y} y2={y} stroke={INK} strokeOpacity="0.08" />}
        <text x={PLOT_X0 - 5} y={y + 4} fontSize="11" textAnchor="end" fill={MUTED} fontFamily="var(--num)">{v.toFixed(ax.dec)}</text>
      </g>
    );
  });
  const line = (f: (pt: Pt) => number, max: number, top: number, bottom: number) =>
    s.hist.map((pt, i) => `${i ? 'L' : 'M'}${tx(pt.t).toFixed(1)} ${ymap(f(pt), max, top, bottom).toFixed(1)}`).join('');
  /** 曲线末端的实时数值；两条线挨得太近时把两个数错开。 */
  const endLabels = (vals: number[], cols: string[], texts: string[], max: number, top: number, bottom: number) => {
    const ys = vals.map((v) => ymap(v, max, top, bottom));
    const up = ys[0] <= ys[1] ? 0 : 1;
    if (Math.abs(ys[0] - ys[1]) < 14) {
      const mid = (ys[0] + ys[1]) / 2, a = Math.max(top + 6, mid - 7);
      ys[up] = a;
      ys[1 - up] = Math.min(bottom - 2, Math.max(a + 14, mid + 7));
    }
    return vals.map((_, i) => <text key={i} x={PLOT_X1 + 4} y={ys[i] + 4} fontSize="11" fontWeight="700" fill={cols[i]} fontFamily="var(--num)">{texts[i]}</text>);
  };

  const cChart = (
    <g>
      <rect x={CX0} y={C1Y} width={CW} height={C1H} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={CX0 + 10} y={C1Y + 17} fontSize="12" fontWeight="700">浓度–时间曲线（mol/L）</text>
      <line x1="648" x2="668" y1={C1Y + 13} y2={C1Y + 13} stroke={BROWN} strokeWidth="3" strokeLinecap="round" />
      <text x="673" y={C1Y + 17} fontSize="11" fontWeight="700" fill={BROWN}>c(NO₂)</text>
      <line x1="728" x2="748" y1={C1Y + 13} y2={C1Y + 13} stroke={VIOLET} strokeWidth="3" strokeLinecap="round" />
      <text x="753" y={C1Y + 17} fontSize="11" fontWeight="700" fill={VIOLET}>c(N₂O₄)</text>
      {yt(ac, cTop, cBot)}
      <path d={`M${PLOT_X0} ${cTop}V${cBot}H${PLOT_X1}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {xt(cBot)}
      <text x={PLOT_X1 + 40} y={cBot + 15} fontSize="11" textAnchor="end" fill={MUTED}>t/s</text>
      {markEls(cTop, cBot)}
      <g clipPath="url(#equilibrium-clipc)">
        <path d={line((pt) => pt.c2, ac.max, cTop, cBot)} fill="none" stroke={VIOLET} strokeWidth="2.5" strokeLinejoin="round" />
        <path d={line((pt) => pt.c1, ac.max, cTop, cBot)} fill="none" stroke={BROWN} strokeWidth="2.5" strokeLinejoin="round" />
      </g>
      {endLabels([r.c2, r.c1], [VIOLET, BROWN], [f4(r.c2), f4(r.c1)], ac.max, cTop, cBot)}
    </g>
  );
  const vChart = (
    <g>
      <rect x={CX0} y={C2Y} width={CW} height={C2H} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={CX0 + 10} y={C2Y + 17} fontSize="12" fontWeight="700">速率–时间曲线（10⁻³ mol·L⁻¹·s⁻¹）</text>
      <line x1="648" x2="668" y1={C2Y + 13} y2={C2Y + 13} stroke={BLUE} strokeWidth="3" strokeLinecap="round" />
      <text x="673" y={C2Y + 17} fontSize="11" fontWeight="700" fill={BLUE}>v正</text>
      <line x1="728" x2="748" y1={C2Y + 13} y2={C2Y + 13} stroke={ORANGE} strokeWidth="3" strokeLinecap="round" />
      <text x="753" y={C2Y + 17} fontSize="11" fontWeight="700" fill={ORANGE}>v逆</text>
      {yt(av, vTop, vBot)}
      <path d={`M${PLOT_X0} ${vTop}V${vBot}H${PLOT_X1}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {xt(vBot)}
      <text x={PLOT_X1 + 40} y={vBot + 15} fontSize="11" textAnchor="end" fill={MUTED}>t/s</text>
      {markEls(vTop, vBot)}
      {eqs.current.map((q, i) => {
        const x = tx(q.t);
        if (x < PLOT_X0 || x > PLOT_X1) return null;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={vTop} y2={vBot} stroke={GREEN} strokeWidth="1.5" strokeOpacity="0.7" />
            <text x={x + (x > PLOT_X1 - 30 ? -3 : 0)} y={vTop + 37} fontSize="11" fontWeight="700" fill={GREEN} textAnchor={x > PLOT_X1 - 30 ? 'end' : 'middle'} {...halo} strokeWidth="3">v正=v逆</text>
          </g>
        );
      })}
      <g clipPath="url(#equilibrium-clipv)">
        <path d={line((pt) => pt.vr * 1000, av.max, vTop, vBot)} fill="none" stroke={ORANGE} strokeWidth="2.5" strokeLinejoin="round" />
        <path d={line((pt) => pt.vf * 1000, av.max, vTop, vBot)} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />
      </g>
      {endLabels([r.vf * 1000, r.vr * 1000], [BLUE, ORANGE], [vk(r.vf), vk(r.vr)], av.max, vTop, vBot)}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="2NO₂ ⇌ N₂O₄ 化学平衡移动：带活塞的注射器、浓度曲线、速率曲线和 Q 与 K 的比较">
      <defs>
        <clipPath id="equilibrium-clipc"><rect x={PLOT_X0} y={cTop - 2} width={PLOT_X1 - PLOT_X0} height={cBot - cTop + 4} /></clipPath>
        <clipPath id="equilibrium-clipv"><rect x={PLOT_X0} y={vTop - 2} width={PLOT_X1 - PLOT_X0} height={vBot - vTop + 4} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {colorCard}
      <text x="10" y="138" fontSize="11" fill={MUTED}>水浴</text>
      <text x="10" y="157" fontSize="14" fontWeight="700" fill={bath === 'hot' ? '#C2410C' : bath === 'ice' ? '#1D4ED8' : INK}>{BATH[bath].name} {degC(BATH[bath].T)} °C</text>
      <text x="10" y="176" fontSize="11" fill={MUTED}>先猜后看：猜对 {score.right} / {score.total} 次</text>
      <g transform="translate(8 258)">
        <rect width="68" height="72" rx="5" fill="#fff" stroke={INK} strokeWidth="2" />
        <circle cx="15" cy="14" r="3.7" fill={BROWN} stroke={INK} strokeWidth="1.2" />
        <text x="27" y="18" fontSize="12" fontWeight="700">NO₂</text>
        <line x1="11.3" y1="36" x2="18.7" y2="36" stroke={INK} strokeWidth="3" />
        <circle cx="11.3" cy="36" r="3.7" fill={N2O4C} stroke={INK} strokeWidth="1.2" />
        <circle cx="18.7" cy="36" r="3.7" fill={N2O4C} stroke={INK} strokeWidth="1.2" />
        <text x="27" y="40" fontSize="12" fontWeight="700">N₂O₄</text>
        <circle cx="15" cy="57" r="2.2" fill={VIOLET} stroke={INK} strokeWidth="1" />
        <text x="27" y="61" fontSize="12" fontWeight="700">He</text>
      </g>
      {apparatus}
      {qkCard}
      {cChart}
      {vChart}
    </svg>
  );

  return (
    <ItemShell
      id="equilibrium"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        pending ? (
          <>
            <span className="muted">时间暂停了。先猜：这次平衡往哪边移？</span>
            <button type="button" className="btn sm sun" onClick={() => guess('fwd')}>正向移动（→ N₂O₄）</button>
            <button type="button" className="btn sm sun" onClick={() => guess('rev')}>逆向移动（→ NO₂）</button>
            <button type="button" className="btn sm sun" onClick={() => guess('none')}>不移动</button>
          </>
        ) : (
          <>
            <Seg value={bath} onChange={chooseBath} options={[['ice', '冰水 0 °C'], ['room', '室温 25 °C'], ['hot', '热水 60 °C']]} />
            <button type="button" className="btn sm" onClick={press} disabled={!canPress}>压缩到一半</button>
            <button type="button" className="btn sm" onClick={pull} disabled={!canPull}>拉伸到 2 倍</button>
            <button type="button" className="btn sm" onClick={addNO2} disabled={!canNO2}>注入 NO₂</button>
            <button type="button" className={`btn sm ${s.cat ? 'mint' : ''}`} onClick={addCat} disabled={s.cat}>{s.cat ? '已加催化剂' : '加催化剂'}</button>
            <button type="button" className="btn sm" onClick={heV} disabled={!canHeV}>恒容充 He</button>
            <button type="button" className="btn sm" onClick={heP} disabled={!canHeP}>恒压充 He</button>
            <Seg value={speed} onChange={setSpeed} options={[['0.25', '慢放'], ['1', '正常'], ['4', '快进']]} />
            <button type="button" className="btn sm ghost" onClick={toggleRun}>{running ? '暂停' : '继续'}</button>
            <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
          </>
        )
      }
      readout={
        <Readout items={[
          ['c(NO₂)', `${f4(r.c1)} mol/L`],
          ['c(N₂O₄)', `${f4(r.c2)} mol/L`],
          ['体积 V', `${s.V.toFixed(1)} mL`],
          ['气体温度 T', `${degC(s.T)} °C`],
          ['总压 p', `${p.toFixed(0)} kPa`],
        ]} />
      }
      side={
        <Problem
          q="某温度下，在 2 L 密闭容器中充入 2 mol NO₂，发生反应 2NO₂(g) ⇌ N₂O₄(g)，达到平衡时测得 N₂O₄ 为 0.6 mol。（1）NO₂ 的平衡转化率是多少？（2）该温度下的平衡常数 K 是多少？"
          fields={[{ label: '（1）转化率', answer: 60, unit: '%' }, { label: '（2）K', answer: 1.875, unit: 'L/mol' }]}
          hint="先按三段式算：每生成 1 mol N₂O₄ 消耗 2 mol NO₂，转化率 = 转化的量 ÷ 起始的量。K = c(N₂O₄) / c²(NO₂)，浓度要用 mol/L。"
          solution={<p>（1）生成 0.6 mol N₂O₄ 消耗 NO₂ 0.6 × 2 = 1.2 mol，NO₂ 的转化率 = 1.2 ÷ 2 × 100% = 60%。（2）平衡时 n(NO₂) = 2 − 1.2 = 0.8 mol，c(NO₂) = 0.8 ÷ 2 = 0.4 mol/L，c(N₂O₄) = 0.6 ÷ 2 = 0.3 mol/L，K = 0.3 ÷ 0.4² = 1.875 L/mol。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
