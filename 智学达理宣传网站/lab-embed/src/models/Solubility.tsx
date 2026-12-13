import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', SOFT = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

/** 人教版附录里的溶解度数据（g / 100 g 水），0～100 ℃ 每 10 ℃ 一个点。 */
const TS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const DATA = {
  kno3: [13.3, 20.9, 31.6, 45.8, 63.9, 85.5, 110, 138, 169, 202, 246],
  nacl: [35.7, 35.8, 36.0, 36.3, 36.6, 37.0, 37.3, 37.8, 38.4, 39.0, 39.8],
  caoh2: [0.185, 0.176, 0.165, 0.153, 0.141, 0.128, 0.116, 0.106, 0.094, 0.085, 0.077],
} as const;
type Sol = keyof typeof DATA;

/** 单调三次 Hermite 插值（Fritsch–Carlson）：过每个数据点，段内保持单调，不会在数据点之间乱拐。 */
function pchip(xs: readonly number[], ys: readonly number[]) {
  const n = xs.length, h: number[] = [], d: number[] = [], m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); d.push((ys[i + 1] - ys[i]) / h[i]); }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] > 0) {
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}
const S: Record<Sol, (t: number) => number> = { kno3: pchip(TS, DATA.kno3), nacl: pchip(TS, DATA.nacl), caoh2: pchip(TS, DATA.caoh2) };

type State = { T: number; m: number; water: number };
type Cfg = { name: string; full: string; color: string; tint: string; yMax: number; step: number; eps: number; snap: number; init: State };
/** yMax：图上纵轴最大刻度；step：点一次「加溶质」加多少克；eps：算「刚好在曲线上」的容差；snap：拖动时离曲线多近就吸附。 */
const SOL: Record<Sol, Cfg> = {
  kno3: { name: 'KNO₃', full: '硝酸钾 KNO₃', color: BLUE, tint: '#7FA4FF', yMax: 260, step: 5, eps: 0.05, snap: 4, init: { T: 60, m: 60, water: 100 } },
  nacl: { name: 'NaCl', full: '氯化钠 NaCl', color: ORANGE, tint: '#8FD9BC', yMax: 260, step: 2, eps: 0.05, snap: 4, init: { T: 20, m: 36, water: 100 } },
  caoh2: { name: 'Ca(OH)₂', full: '氢氧化钙 Ca(OH)₂', color: GREEN, tint: '#F6F6F0', yMax: 0.22, step: 0.02, eps: 0.0005, snap: 0.01, init: { T: 20, m: 0.165, water: 100 } },
};
type Kind = 'T' | 'add' | 'evap' | 'water' | 'drag';
type Trail = { k: Kind; pts: [number, number][] };
type Anim = { kind: 'cool' | 'heat' | 'cool20'; to: number } | { kind: 'add' | 'evap' | 'water'; left: number };
type Mode = 'explore' | 'trap1' | 'trap2' | 'trap3';
type Flags = { unsat: boolean; sat: State | null; kSat: State | null; kCool: boolean; nSat: State | null; nEvap: boolean; cSat: State | null };
const freshFlags = (keep?: Flags): Flags => ({ unsat: false, sat: null, kSat: null, kCool: keep?.kCool ?? false, nSat: null, nEvap: keep?.nEvap ?? false, cSat: null });

/** 状态点在曲线的哪一侧：+1 不饱和（曲线下方），0 正好在曲线上，-1 饱和且有晶体剩余（曲线上方）。 */
const side = (sol: Sol, t: number, m: number) => {
  const d = S[sol](t) - m;
  return Math.abs(d) <= SOL[sol].eps ? 0 : Math.sign(d);
};
/** 每 100 g 水溶了 m g 时的饱和温度：解 S(T) = m。 */
function satT(sol: Sol, m: number) {
  const up = DATA[sol][10] > DATA[sol][0];
  let a = 0, b = 100;
  for (let i = 0; i < 60; i++) { const mid = (a + b) / 2; if ((S[sol](mid) < m) === up) a = mid; else b = mid; }
  return (a + b) / 2;
}
/** KNO₃ 和 NaCl 两条曲线的交点。 */
const CROSS = (() => {
  let a = 0, b = 100;
  for (let i = 0; i < 60; i++) { const mid = (a + b) / 2; if (S.kno3(mid) < S.nacl(mid)) a = mid; else b = mid; }
  return (a + b) / 2;
})();
const CROSS_S = S.kno3(CROSS);
const pct = (s: number) => (100 * s) / (100 + s);

// 主图：温度 0..100 ℃、溶解度 0..260 g；右下放大图：温度 0..100 ℃、溶解度 0..0.2 g
const GX0 = 56, GKU = 4, GY0 = 394, GKV = 332 / 260;
const IX0 = 524, IKU = 2.56, IY0 = 426, IKV = 500;
const GX = (t: number) => GX0 + t * GKU;
const GY = (v: number) => GY0 - v * GKV;
const IX = (t: number) => IX0 + t * IKU;
const IY = (v: number) => IY0 - v * IKV;

const TRAIL: Record<Kind, string> = { T: RED, add: VIOLET, evap: GREEN, water: '#8A6D00', drag: SOFT };
const LEGEND: [string, number, string][] = [['KNO₃', 24, BLUE], ['NaCl', 86, ORANGE], ['降温/升温', 150, RED], ['加溶质', 232, VIOLET], ['蒸发水', 304, GREEN], ['加水', 376, '#8A6D00']];
const BK = { x: 490, y: 90, w: 150, h: 202 }; // 烧杯
const TH = { x: 660, y0: 270, y1: 96 }; // 温度计：0 ℃ 在 y0，100 ℃ 在 y1

function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1), p = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}
const curve = (f: (t: number) => number, x: (t: number) => number, y: (v: number) => number) => {
  let d = '';
  for (let t = 0; t <= 100; t += 2) d += `${t ? 'L' : 'M'}${x(t).toFixed(1)} ${y(f(t)).toFixed(1)}`;
  return d;
};
const K_PATH = curve(S.kno3, GX, GY), N_PATH = curve(S.nacl, GX, GY), C_PATH = curve(S.caoh2, IX, IY);
const W_NACL20 = pct(S.nacl(20));
const COOL = [['KNO₃', S.kno3(60) - S.kno3(40)], ['NaCl', S.nacl(60) - S.nacl(40)], ['Ca(OH)₂', S.caoh2(60) - S.caoh2(40)]] as const;

export default function Solubility() {
  const svg = useRef<SVGSVGElement>(null);
  const [, force] = useState(0);
  const [naclIn, setNaclIn] = useState(0); // 误解③：往 KNO₃ 饱和溶液里加的 NaCl
  const sim = useRef({ sol: 'kno3' as Sol, mode: 'explore' as Mode, st: { ...SOL.kno3.init } as State, trail: [] as Trail[], anim: null as Anim | null, touched: false, note: '' });
  const flags = useRef<Flags>(freshFlags());
  const { tasks, complete } = useTasks('solubility', [
    'KNO₃：把不饱和溶液降温到刚好饱和，再继续降温，看到晶体析出',
    'KNO₃ 用降温结晶、NaCl 用蒸发结晶，各做一次',
    '把饱和石灰水升温，看到 Ca(OH)₂ 析出',
    '算出练一练里的答案',
  ]);

  /** 每次状态变化都走这里：判定任务、记下轨迹、刷新画面。 */
  const commit = (next: State, k: Kind) => {
    const o = sim.current, prev = o.st, sol = o.sol, c = SOL[sol], f = flags.current;
    next = { T: clamp(next.T, 0, 100), m: clamp(next.m, 0, c.yMax), water: clamp(next.water, 50, 150) };
    if (next.T === prev.T && next.m === prev.m && next.water === prev.water) return;
    const s = S[sol](next.T);
    const sat = Math.abs(next.m - s) <= c.eps, unsat = next.m < s - c.eps, over = next.m > s + c.eps;
    if (sol === 'kno3') {
      // ① 先不饱和 → 降温到刚好饱和 → 再降 5 ℃ 以上并析出晶体
      if (unsat) { f.unsat = true; f.sat = null; }
      else if (sat && f.unsat) { if (!f.sat || next.T < f.sat.T) { f.sat = { ...next }; sfx.ding(); } }
      else if (over && f.sat && next.T <= f.sat.T - 5 && Math.abs(next.m - f.sat.m) <= c.eps) complete(0);
      // ② KNO₃ 降温结晶：30 ℃ 以上饱和，再降 15 ℃ 以上
      if (sat && next.T >= 30) f.kSat = { ...next };
      if (over && f.kSat && next.T <= f.kSat.T - 15 && Math.abs(next.m - f.kSat.m) <= c.eps) f.kCool = true;
    } else if (sol === 'nacl') {
      // ② NaCl 蒸发结晶：饱和溶液蒸发掉 5 g 以上的水
      if (sat) f.nSat = { ...next };
      if (over && f.nSat && next.water <= f.nSat.water - 5 && Math.abs(next.T - f.nSat.T) < 1e-6) f.nEvap = true;
    } else {
      // ③ 饱和石灰水升温 5 ℃ 以上，Ca(OH)₂ 析出
      if (sat) f.cSat = { ...next };
      if (over && f.cSat && next.T >= f.cSat.T + 5 && Math.abs(next.m - f.cSat.m) <= c.eps) complete(2);
    }
    if (f.kCool && f.nEvap) complete(1);
    const tr = o.trail, last = tr[tr.length - 1], lp = last?.pts[last.pts.length - 1];
    if (last && last.k === k && lp && lp[0] === prev.T && lp[1] === prev.m) { if (last.pts.length < 80) last.pts.push([next.T, next.m]); }
    else { tr.push({ k, pts: [[prev.T, prev.m], [next.T, next.m]] }); if (tr.length > 8) tr.shift(); }
    o.st = next;
    force((n) => n + 1);
  };
  /** 改温度。降温或升温时如果正好越过曲线，就停在曲线上（刚好饱和 / 晶体刚好溶完）。 */
  const setT = (t: number) => {
    const o = sim.current, m = o.st.m;
    const a = side(o.sol, o.st.T, m), b = side(o.sol, t, m);
    if (a !== 0 && b !== 0 && a !== b) t = satT(o.sol, m);
    commit({ ...o.st, T: t }, 'T');
  };
  const start = (a: Anim) => {
    const o = sim.current;
    o.anim = o.anim?.kind === a.kind ? null : a;
    o.touched = true; o.note = '';
    force((n) => n + 1);
  };
  const addSolute = () => {
    const o = sim.current, c = SOL[o.sol], cur = o.anim;
    if (cur?.kind === 'add') cur.left += c.step; else start({ kind: 'add', left: c.step });
    sfx.pour(0.3);
  };
  const reset = () => {
    const o = sim.current;
    sfx.tap();
    o.st = { ...SOL[o.sol].init }; o.trail = []; o.anim = null; o.note = '';
    flags.current = freshFlags(flags.current);
    force((n) => n + 1);
  };
  const pickSol = (v: Sol) => {
    const o = sim.current;
    sfx.tap();
    o.sol = v; o.st = { ...SOL[v].init }; o.trail = []; o.anim = null; o.note = ''; o.touched = true;
    flags.current = freshFlags(flags.current);
    force((n) => n + 1);
  };
  const pickMode = (v: Mode) => {
    const o = sim.current;
    sfx.pop();
    o.mode = v; o.anim = null; o.note = ''; o.touched = true; o.trail = [];
    if (v === 'trap1') { o.sol = 'kno3'; o.st = { T: 100, m: 5, water: 100 }; }
    if (v === 'trap2') { o.sol = 'kno3'; o.st = { T: 60, m: S.kno3(60), water: 100 }; }
    if (v === 'trap3') { o.sol = 'kno3'; o.st = { T: 20, m: S.kno3(20), water: 100 }; setNaclIn(0); }
    flags.current = freshFlags(flags.current);
    force((n) => n + 1);
  };
  /** 误解②：先配成当前温度的饱和溶液，再降温 20 ℃。 */
  const cool20 = () => {
    const o = sim.current;
    sfx.whoosh();
    commit({ ...o.st, m: S[o.sol](o.st.T) }, 'T');
    o.anim = { kind: 'cool20', to: Math.max(0, o.st.T - 20) };
    force((n) => n + 1);
  };

  useRaf(sim.current.anim !== null, (dt) => {
    const o = sim.current, a = o.anim, c = SOL[o.sol];
    if (!a) return;
    if (a.kind === 'add') {
      const M = (o.st.m * o.st.water) / 100, d = Math.min(a.left, c.step * 2 * dt);
      if (((M + d) * 100) / o.st.water > c.yMax) { o.anim = null; o.note = `不能再加了：图上最多画到每 100 g 水 ${c.yMax} g。`; }
      else { commit({ ...o.st, m: ((M + d) * 100) / o.st.water }, 'add'); a.left -= d; if (a.left <= 1e-6) o.anim = null; }
    } else if (a.kind === 'evap' || a.kind === 'water') {
      const d = Math.min(a.left, 12 * dt);
      commit({ ...o.st, water: o.st.water + (a.kind === 'evap' ? -d : d) }, a.kind);
      a.left -= d;
      if (a.left <= 1e-6) o.anim = null;
    } else {
      const dir = a.kind === 'heat' ? 1 : -1, next = clamp(o.st.T + dir * 12 * dt, 0, 100);
      const before = side(o.sol, o.st.T, o.st.m);
      setT(next);
      sfx.tick(o.st.T / 100);
      if (next <= 0 || next >= 100) { o.anim = null; o.note = next <= 0 ? '已经降到 0 ℃，不能再降了。' : '已经升到 100 ℃，再高水就要沸腾了。'; }
      else if (before !== 0 && side(o.sol, o.st.T, o.st.m) === 0) { o.anim = null; o.note = '正好停在曲线上：溶液刚好饱和。'; }
      else if (a.kind === 'cool20' && o.st.T <= a.to) o.anim = null;
    }
    force((n) => n + 1);
  });
  useRaf(naclIn > 0 && naclIn < 36, (dt) => setNaclIn((v) => Math.min(36, v + 14 * dt)));

  /** 拖动状态点：温度和每 100 g 水里的溶质质量一起变；离曲线很近时吸附到曲线上。 */
  const grab = (e: React.PointerEvent) => {
    sfx.tap();
    const o = sim.current;
    o.anim = null; o.touched = true; o.note = '';
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const sol = o.sol, c = SOL[sol], inset = sol === 'caoh2';
      const t = clamp(inset ? (p.x - IX0) / IKU : (p.x - GX0) / GKU, 0, 100);
      let m = clamp(inset ? (IY0 - p.y) / IKV : (GY0 - p.y) / GKV, 0, c.yMax);
      if (Math.abs(m - S[sol](t)) <= c.snap) m = S[sol](t);
      commit({ ...o.st, T: t, m }, 'drag');
    });
  };

  // ---------- 由状态算出的量 ----------
  const o = sim.current, sol = o.sol, c = SOL[sol], st = o.st;
  const s0 = S[sol](st.T);
  const M = (st.m * st.water) / 100; // 实际加入的溶质质量 g
  const dissolved = Math.min(M, (s0 * st.water) / 100); // 已溶解 g
  const crystals = Math.max(0, M - dissolved); // 杯底晶体 g
  const wPct = (dissolved / (st.water + dissolved)) * 100;
  const sd = side(sol, st.T, st.m);
  const X = sol === 'caoh2' ? IX : GX, Y = sol === 'caoh2' ? IY : GY;
  const px = X(st.T), py = Y(st.m);
  const g = (v: number) => fmt(v, sol === 'caoh2' ? 3 : 1);
  const d100 = (dissolved * 100) / st.water;
  const verdict: [string, string] = sd > 0 ? ['不饱和溶液', GREEN] : sd < 0 ? ['饱和 · 有晶体剩余', ORANGE] : ['恰好饱和', YELLOW];
  const crossShown = !(sol !== 'caoh2' && st.T > CROSS - 2 && st.T < CROSS + 40 && st.m < 62);
  const caNoteShown = !(sol !== 'caoh2' && st.T < 50 && st.m > 232);

  const trail = (
    <>
      {o.trail.map((seg, i) => {
        const pts = seg.pts.map(([t, v]) => [X(t), Y(v)] as [number, number]);
        const n = pts.length, [x1, y1] = pts[n - 1], [x0, y0] = pts[Math.max(0, n - 2)];
        const len = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / (len || 1), uy = (y1 - y0) / (len || 1);
        const d = pts.map(([x, y], j) => `${j ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
        return (
          <g key={i} opacity="0.9" pointerEvents="none">
            <path d={d} fill="none" stroke={TRAIL[seg.k]} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            {len > 5 && <path d={`M${x1} ${y1}L${x1 - 9 * ux - 5 * uy} ${y1 - 9 * uy + 5 * ux}L${x1 - 9 * ux + 5 * uy} ${y1 - 9 * uy - 5 * ux}Z`} fill={TRAIL[seg.k]} stroke={TRAIL[seg.k]} strokeWidth="1" strokeLinejoin="round" />}
          </g>
        );
      })}
    </>
  );
  const handle = (x0: number, y0: number, hit: number) => (
    <g className="handle" onPointerDown={grab} role="slider" aria-label="状态点" aria-valuenow={Math.round(st.T)}>
      <circle cx={px} cy={py} r={hit} fill="transparent" />
      <line x1={px} y1={py} x2={px} y2={y0} stroke={INK} strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="4 4" pointerEvents="none" />
      <line x1={px} y1={py} x2={x0} y2={py} stroke={INK} strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="4 4" pointerEvents="none" />
      <circle cx={px} cy={py} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
    </g>
  );
  const tag = (right: boolean, below: boolean) => (
    <text x={px + (right ? 14 : -14)} y={py + (below ? 25 : -13)} fontSize="12" fontWeight="700" textAnchor={right ? 'start' : 'end'} pointerEvents="none" {...halo}>
      {fmt(st.T, 1)} ℃，{g(st.m)} g
    </text>
  );

  // ---------- 左：溶解度曲线 ----------
  const mainGraph = (
    <g>
      <rect x="12" y="10" width="458" height="440" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="30" fontSize="13" fontWeight="700">溶解度曲线<tspan fontSize="12" fontWeight="500" fill={SOFT}>　S：每 100 g 水里最多溶解的质量（g）</tspan></text>
      {LEGEND.map(([t, x, col]) => (
        <g key={t}><line x1={x} x2={x + 16} y1="44" y2="44" stroke={col} strokeWidth="3.5" strokeLinecap="round" /><text x={x + 20} y="48" fontSize="12" fill={SOFT}>{t}</text></g>
      ))}
      {[50, 100, 150, 200, 250].map((v) => <line key={v} x1={GX(0)} x2={GX(100)} y1={GY(v)} y2={GY(v)} stroke={INK} strokeOpacity="0.09" />)}
      {TS.map((t) => <line key={t} x1={GX(t)} x2={GX(t)} y1={GY(0)} y2={GY(260)} stroke={INK} strokeOpacity="0.06" />)}
      {[0, 50, 100, 150, 200, 250].map((v) => <text key={v} x={GX(0) - 6} y={GY(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      {TS.map((t) => <text key={t} x={GX(t)} y={GY(0) + 16} fontSize="11" textAnchor="middle" fill={SOFT}>{t}</text>)}
      <text x={GX(50)} y={GY(0) + 36} fontSize="12" textAnchor="middle" fill={SOFT}>温度 / ℃</text>
      <path d={`M${GX(0)} ${GY(260) - 4}V${GY(0)}H${GX(100) + 8}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <path d={`M${GX(0)} ${GY(260) - 11}l-5 9h10z`} fill={INK} />
      <path d={K_PATH} fill="none" stroke={BLUE} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={N_PATH} fill="none" stroke={ORANGE} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={GX(CROSS)} cy={GY(CROSS_S)} r="4.5" fill="#fff" stroke={INK} strokeWidth="2" />
      {crossShown && <text x={GX(CROSS) + 9} y={GY(CROSS_S) + 21} fontSize="11" fontWeight="700">交点约 {fmt(CROSS, 1)} ℃，S 都约 {fmt(CROSS_S, 1)} g</text>}
      {caNoteShown && <text x={GX(0) + 8} y={GY(250)} fontSize="11" fill={SOFT}>Ca(OH)₂ 的 S 不到 0.2 g，见右下角放大图</text>}
      {sol !== 'caoh2' && <>{trail}{handle(GX(0), GY(0), 24)}{tag(px < 330, py < 96)}</>}
    </g>
  );

  // ---------- 右：烧杯、温度计、数据 ----------
  const bottom = BK.y + BK.h - 3, surf = bottom - 1.2 * st.water;
  const conc = dissolved / (st.water + dissolved);
  const liquid = sol === 'caoh2' ? mix('#E4F4FB', '#F4F4EC', clamp(crystals / 0.04, 0, 1)) : mix('#D8EDFB', c.tint, clamp(conc / 0.55, 0, 1));
  const nC = sol === 'caoh2' ? Math.min(30, Math.ceil(crystals / 0.004)) : Math.min(44, Math.ceil(crystals / 2));
  const pile = Array.from({ length: nC }, (_, i) => ({ x: BK.x + 16 + (i % 11) * 11 + (Math.floor(i / 11) % 2) * 5.5, y: bottom - 6 - Math.floor(i / 11) * 9, r: (i * 37) % 180 }));
  const thY = (v: number) => TH.y0 - (clamp(v, 0, 100) / 100) * (TH.y0 - TH.y1);
  const beaker = (
    <g>
      <rect x={BK.x + 3} y={surf} width={BK.w - 6} height={bottom - surf} fill={liquid} />
      <line x1={BK.x + 3} x2={BK.x + BK.w - 3} y1={surf} y2={surf} stroke="#5AA6D8" strokeWidth="2.5" />
      {[50, 100, 150].map((v) => <line key={v} x1={BK.x + 3} x2={BK.x + 12} y1={bottom - 1.2 * v} y2={bottom - 1.2 * v} stroke={INK} strokeWidth="1.5" opacity="0.55" />)}
      {pile.map((p, i) => sol === 'nacl'
        ? <rect key={i} x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill="#F4F6FA" stroke={INK} strokeWidth="1.2" />
        : sol === 'kno3'
          ? <rect key={i} x={p.x - 5.5} y={p.y - 1.8} width="11" height="3.6" rx="1.5" fill="#fff" stroke={INK} strokeWidth="1.1" transform={`rotate(${p.r} ${p.x} ${p.y})`} />
          : <circle key={i} cx={p.x} cy={p.y} r="3" fill="#fff" stroke="#9AA3B5" strokeWidth="1" />)}
      <path d={`M${BK.x - 6} ${BK.y - 4}L${BK.x} ${BK.y + 6}V${BK.y + BK.h}H${BK.x + BK.w}V${BK.y + 6}L${BK.x + BK.w + 6} ${BK.y - 4}`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      <text x={BK.x + 10} y={surf + 17} fontSize="12" fontWeight="700" {...halo}>水 {fmt(st.water, 0)} g</text>
      <text x={BK.x + BK.w / 2} y={BK.y - 10} fontSize="12" fontWeight="700" textAnchor="middle">{c.full}</text>
    </g>
  );
  const thermo = (
    <g>
      <rect x={TH.x - 8} y={TH.y1 - 6} width="16" height={TH.y0 - TH.y1 + 6} rx="8" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x={TH.x - 3} y={thY(st.T)} width="6" height={TH.y0 - thY(st.T)} fill={RED} />
      <circle cx={TH.x} cy={TH.y0 + 8} r="10" fill={RED} stroke={INK} strokeWidth="2.5" />
      {[0, 20, 40, 60, 80, 100].map((v) => (
        <g key={v}><line x1={TH.x + 8} x2={TH.x + 14} y1={thY(v)} y2={thY(v)} stroke={INK} strokeWidth="1.5" /><text x={TH.x + 17} y={thY(v) + 4} fontSize="11" fill={SOFT}>{v}</text></g>
      ))}
      <text x={TH.x} y={TH.y1 - 14} fontSize="13" fontWeight="900" textAnchor="middle">{fmt(st.T, 1)} ℃</text>
    </g>
  );
  const column = (
    <g>
      {([['水', `${fmt(st.water, 0)} g`, 112], ['已溶', `${g(dissolved)} g`, 136], ['晶体', `${g(crystals)} g`, 160]] as [string, string, number][]).map(([k, v, y]) => (
        <g key={k}><text x="706" y={y} fontSize="12" fill={SOFT}>{k}</text><text x="804" y={y} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)">{v}</text></g>
      ))}
      <rect x="702" y="178" width="104" height="108" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="710" y="196" fontSize="11" fill={SOFT}>溶质质量分数</text>
      <text x="710" y="224" fontSize="22" fontWeight="700" fontFamily="var(--num)" fill={sd > 0 ? BLUE : GREEN}>{fmt(wPct, sol === 'caoh2' ? 3 : 1)}%</text>
      <text x="710" y="246" fontSize="11" fill={SOFT}>= {sd > 0 ? 'm/(100+m)' : 'S/(100+S)'}</text>
      <text x="710" y="268" fontSize="12" fontWeight="700" fontFamily="var(--num)">= {g(d100)}/{fmt(100 + d100, sol === 'caoh2' ? 3 : 1)}</text>
    </g>
  );
  const hud = (
    <g>
      <rect x="482" y="10" width="324" height="54" rx="5" fill={INK} />
      <text x="494" y="32" fontSize="15" fontWeight="900" fill={verdict[1]}>{verdict[0]}</text>
      <text x="794" y="31" fontSize="12" textAnchor="end" fill="#fff" opacity="0.85">{fmt(st.T, 1)} ℃ · 100 g 水加 {g(st.m)} g</text>
      <text x="494" y="53" fontSize="12" fill="#fff">溶解度 S = {g(s0)} g　　溶质质量分数 w = {fmt(wPct, sol === 'caoh2' ? 3 : 1)}%</text>
    </g>
  );

  // ---------- 右下：Ca(OH)₂ 放大图，或「误解」对比卡 ----------
  const box = (title: string) => (
    <>
      <rect x="482" y="296" width="324" height="154" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="492" y="314" fontSize="12" fontWeight="700">{title}<tspan fill={RED}>　✘</tspan></text>
    </>
  );
  const svgBtn = (x: number, y: number, w: number, label: string, fn: () => void, sun = false) => (
    <g className="handle" role="button" aria-label={label} onClick={fn}>
      <rect x={x} y={y} width={w} height="22" rx="4" fill={sun ? YELLOW : '#fff'} stroke={INK} strokeWidth="2" />
      <text x={x + w / 2} y={y + 15.5} fontSize="12" fontWeight="700" textAnchor="middle">{label}</text>
    </g>
  );
  const barRow = (y: number, w: number, col: string) => (
    <g>
      <rect x="492" y={y - 9} width="250" height="10" rx="2" fill="#EEECE6" stroke={INK} strokeWidth="1.5" />
      <rect x="492" y={y - 9} width={250 * clamp(w / 60, 0, 1)} height="10" rx="2" fill={col} />
      <text x="796" y={y} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)">{fmt(w, 1)}%</text>
    </g>
  );
  const sNa = S.nacl(20), bigS = s0 > sNa + 0.05, thin = wPct < W_NACL20 - 0.05;
  const trap1 = (
    <g>
      {box('误解①：溶解度大的溶液一定浓')}
      <text x="492" y="334" fontSize="12">甲杯：NaCl 20 ℃ 饱和溶液，S = {fmt(sNa, 1)} g</text>
      {barRow(349, W_NACL20, ORANGE)}
      <text x="492" y="371" fontSize="12">乙杯：{c.name} {fmt(st.T, 1)} ℃，100 g 水加 {g(st.m)} g</text>
      {barRow(386, wPct, c.color)}
      <text x="492" y="410" fontSize="12" fontWeight="700" fill={bigS && thin ? RED : INK}>
        {bigS && thin ? `乙的溶解度 ${g(s0)} g 比甲大，溶液却更稀` : thin ? '乙比甲稀：溶解度大不大，和浓不浓是两回事' : Math.abs(wPct - W_NACL20) <= 0.05 ? '乙和甲是同一种溶液' : '现在乙比甲浓：它溶得多，接近饱和'}
      </text>
      <text x="492" y="428" fontSize="12">溶解度只说明「最多能溶多少」，浓不浓要看实际溶了多少。</text>
      <text x="492" y="444" fontSize="11" fill={SOFT}>拖动黄点或用下面的按钮改变乙杯，再和甲杯比</text>
    </g>
  );
  const trap2 = (
    <g>
      {box('误解②：饱和溶液降温一定析出晶体')}
      {COOL.map(([n, d], i) => (
        <text key={n} x="492" y={336 + i * 20} fontSize="12" fontWeight={i === 2 ? 700 : 500} fill={d <= 0 ? GREEN : i === 0 ? RED : INK}>
          {n} 60→40 ℃：{d > 1 ? `析出 ${fmt(d, 1)} g` : d > 0 ? `只析出 ${fmt(d, 1)} g` : `不析出，多溶 ${fmt(-d, 3)} g`}
        </text>
      ))}
      {svgBtn(492, 390, 190, '把当前溶液降温 20 ℃ 看看', cool20, true)}
      <text x="692" y="405" fontSize="11" fill={SOFT}>可切换溶质再试</text>
      <text x="492" y="430" fontSize="12">Ca(OH)₂ 的溶解度随温度升高而减小，降温反而更不饱和。</text>
      <text x="492" y="445" fontSize="12" fontWeight="700">所以饱和溶液降温不一定析出晶体。</text>
    </g>
  );
  const trap3 = (
    <g>
      {box('误解③：饱和溶液不能再溶解任何物质')}
      <text x="492" y="336" fontSize="12">甲杯：20 ℃ 的 KNO₃ 饱和溶液（100 g 水 + {fmt(S.kno3(20), 1)} g）</text>
      <text x="492" y="358" fontSize="12">往甲杯里加 NaCl：已溶 <tspan fontWeight="700" fontFamily="var(--num)">{fmt(naclIn, 1)}</tspan> g，最多 {fmt(sNa, 1)} g</text>
      <rect x="492" y="366" width="250" height="10" rx="2" fill="#EEECE6" stroke={INK} strokeWidth="1.5" />
      <rect x="492" y="366" width={250 * (naclIn / sNa)} height="10" rx="2" fill={ORANGE} />
      {svgBtn(492, 388, 132, naclIn < 36 ? '往甲杯里加 NaCl' : 'NaCl 也饱和了', () => { sfx.pour(0.5); setNaclIn(0.001); }, true)}
      {svgBtn(634, 388, 76, '倒掉重来', () => { sfx.tap(); setNaclIn(0); })}
      <text x="492" y="430" fontSize="12">KNO₃ 饱和了，NaCl 还能再溶 {fmt(sNa, 1)} g。</text>
      <text x="492" y="445" fontSize="12" fontWeight="700">饱和是「对某一种溶质」而言的，还能溶别的溶质。</text>
    </g>
  );
  const inset = (
    <g>
      <rect x="482" y="296" width="324" height="154" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="492" y="314" fontSize="12" fontWeight="700">Ca(OH)₂ 的溶解度（纵轴放大）<tspan fontWeight="500" fill={SOFT}>　g / 100 g 水</tspan></text>
      {[0.05, 0.1, 0.15, 0.2].map((v) => (
        <g key={v}><line x1={IX(0)} x2={IX(100)} y1={IY(v)} y2={IY(v)} stroke={INK} strokeOpacity="0.09" /><text x={IX(0) - 5} y={IY(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v.toFixed(2)}</text></g>
      ))}
      <text x={IX(0) - 5} y={IY(0) + 4} fontSize="11" textAnchor="end" fill={SOFT}>0</text>
      {[0, 20, 40, 60, 80, 100].map((t) => (
        <g key={t}><line x1={IX(t)} x2={IX(t)} y1={IY(0)} y2={IY(0) + 4} stroke={INK} strokeWidth="1.5" /><text x={IX(t)} y={IY(0) + 16} fontSize="11" textAnchor="middle" fill={SOFT}>{t}</text></g>
      ))}
      <text x={IX(100) + 9} y={IY(0) + 16} fontSize="11" fill={SOFT}>℃</text>
      <path d={`M${IX(0)} ${IY(0.2) - 2}V${IY(0)}H${IX(100) + 5}`} fill="none" stroke={INK} strokeWidth="2" />
      <path d={C_PATH} fill="none" stroke={GREEN} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {sol === 'caoh2' ? <>{trail}{handle(IX(0), IY(0), 20)}{tag(px < 690, py < 350)}</>
        : (
          <g pointerEvents="none">
            <line x1={px} x2={px} y1={IY(0)} y2={IY(S.caoh2(st.T))} stroke={INK} strokeOpacity="0.4" strokeWidth="1.5" strokeDasharray="3 3" />
            <circle cx={px} cy={IY(S.caoh2(st.T))} r="4" fill="#fff" stroke={GREEN} strokeWidth="2.5" />
            <text x={px + (st.T < 62 ? 8 : -8)} y={IY(S.caoh2(st.T)) - 9} fontSize="11" fontWeight="700" textAnchor={st.T < 62 ? 'start' : 'end'} fill={GREEN}>此时 S = {fmt(S.caoh2(st.T), 3)} g</text>
          </g>
        )}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="溶解度曲线、状态点和烧杯">
      <rect width={W} height={H} fill="#FFFDF8" />
      {mainGraph}
      {hud}
      {beaker}
      {thermo}
      {column}
      {o.mode === 'explore' ? inset : o.mode === 'trap1' ? trap1 : o.mode === 'trap2' ? trap2 : trap3}
    </svg>
  );

  // ---------- 讲解：随状态变化 ----------
  const t = fmt(st.T, 1), sg = g(s0), mg = g(st.m), wv = fmt(wPct, sol === 'caoh2' ? 3 : 1);
  const water = st.water === 100 ? '' : `（烧杯里现在有 ${fmt(st.water, 0)} g 水）`;
  const note = o.note ? <> {o.note}</> : null;
  const talk = (): { text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' } => {
    if (o.mode === 'trap1') {
      if (bigS && thin) return { mood: 'oops', text: <>看甲、乙两杯：乙杯里 {c.name} 的溶解度有 <b>{sg} g</b>，比甲杯 NaCl 的 {fmt(sNa, 1)} g 大得多，乙杯的溶质质量分数却只有 <b>{wv}%</b>，比甲杯的 {fmt(W_NACL20, 1)}% 还稀。所以<b>「溶解度大的溶液一定浓」是错的</b>：溶解度说的是饱和时最多能溶多少，溶液浓不浓要看实际溶了多少。{note}</> };
      return { mood: 'think', text: <>现在乙杯（{c.name}，{t} ℃，每 100 g 水加 {mg} g）的质量分数是 <b>{wv}%</b>，甲杯是 {fmt(W_NACL20, 1)}%。拖动黄点，让乙杯变稀或变浓，再看溶解度和质量分数是不是一起变。{note}</> };
    }
    if (o.mode === 'trap2') return { mood: 'oops', text: <>把 60 ℃ 的饱和溶液降到 40 ℃：KNO₃ 析出 <b>{fmt(COOL[0][1], 1)} g</b>，NaCl 只析出 {fmt(COOL[1][1], 1)} g，而 Ca(OH)₂ <b>不析出</b>，反而能多溶 {fmt(-COOL[2][1], 3)} g——因为它的溶解度随温度升高而减小。所以<b>「饱和溶液降温一定析出晶体」是错的</b>。点「把当前溶液降温 20 ℃ 看看」，再切换溶质比较。{note}</> };
    if (o.mode === 'trap3') return { mood: naclIn >= 36 ? 'wow' : 'oops', text: <>甲杯里 KNO₃ 已经饱和（再加 KNO₃ 不会溶），但往里加 NaCl 还能继续溶：已经溶了 {fmt(naclIn, 1)} g，最多能溶 {fmt(sNa, 1)} g。所以<b>「饱和溶液不能再溶解任何物质」是错的</b>：饱和是针对某一种溶质说的，换成别的溶质还能溶。{note}</> };
    if (!o.touched) return { mood: 'happy', text: <>左图是溶解度曲线：横坐标是温度，纵坐标是每 100 g 水里最多溶解的质量。黄点是<b>状态点</b>——它表示「多少度、每 100 g 水加了多少溶质」。拖动它，或者用下面的「降温」「加溶质」「蒸发水」，右边的烧杯会同步变化：溶液颜色深浅表示溶了多少，杯底的晶体表示多出来的溶质。</> };
    if (sd > 0) return { mood: 'think', text: <>{t} ℃ 时 {c.name} 的溶解度是 {sg} g，现在每 100 g 水只加了 {mg} g，<b>还能再溶 {g(s0 - st.m)} g</b>，是不饱和溶液。质量分数 = {mg}/(100+{mg}) = <b>{wv}%</b>。{water}{note}</> };
    if (sd === 0) return { mood: 'wow', text: <>刚好饱和！{t} ℃ 时 100 g 水最多溶 {sg} g {c.name}，现在正好溶了这么多。饱和溶液的溶质质量分数 = S/(100+S) = {sg}/(100+{sg}) = <b>{wv}%</b>。{sol === 'caoh2' ? 'Ca(OH)₂ 的溶解度随温度升高而减小，<b>升温</b>就会析出晶体。' : '再<b>降温</b>，溶解度变小，多出来的溶质就会析出晶体。'}{water}{note}</> };
    return { mood: 'wow', text: <>每 100 g 水加了 {mg} g，但 {t} ℃ 时最多只能溶 {sg} g：多出的 <b>{g(st.m - s0)} g</b> 溶不进去，在杯底析出晶体。溶液始终是饱和的，质量分数 = S/(100+S) = <b>{wv}%</b>，不会因为多加了溶质而变大。{water}{note}</> };
  };
  const say = talk();
  const anim = o.anim;

  return (
    <ItemShell
      id="solubility"
      stage={stage}
      tasks={tasks}
      mood={say.mood}
      say={say.text}
      controls={
        <>
          <Seg value={sol} onChange={pickSol} options={[['kno3', 'KNO₃'], ['nacl', 'NaCl'], ['caoh2', 'Ca(OH)₂']]} />
          <Seg value={o.mode} onChange={pickMode} options={[['explore', '曲线探秘'], ['trap1', '误解①'], ['trap2', '误解②'], ['trap3', '误解③']]} />
          <Slider label="温度" value={st.T} min={0} max={100} step={1} unit="℃" color="#E2392B"
            onChange={(v) => { o.anim = null; o.touched = true; o.note = ''; setT(v); }} />
          <button type="button" className={`btn sm ${anim?.kind === 'cool' ? '' : 'sun'}`} onClick={() => { sfx.whoosh(); start({ kind: 'cool', to: 0 }); }}>{anim?.kind === 'cool' ? '■ 停止降温' : '◀ 降温'}</button>
          <button type="button" className={`btn sm ${anim?.kind === 'heat' ? '' : 'sun'}`} onClick={() => { sfx.whoosh(); start({ kind: 'heat', to: 100 }); }}>{anim?.kind === 'heat' ? '■ 停止升温' : '升温 ▶'}</button>
          <button type="button" className="btn sm" onClick={addSolute}>加 {c.step} g {c.name}</button>
          <button type="button" className="btn sm" disabled={st.water <= 55} onClick={() => { sfx.fizz(0.8); start({ kind: 'evap', left: 10 }); }}>蒸发 10 g 水</button>
          <button type="button" className="btn sm" disabled={st.water >= 140} onClick={() => { sfx.pour(0.5); start({ kind: 'water', left: 10 }); }}>加 10 g 水</button>
          <button type="button" className="btn sm" disabled={!o.trail.length} onClick={() => { sfx.tap(); o.trail = []; force((n) => n + 1); }}>清轨迹</button>
          <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
        </>
      }
      readout={
        <Readout items={[
          ['溶解度 S', `${sg} g`],
          ['每 100 g 水加入', `${mg} g`],
          ['溶液状态', verdict[0]],
          ['溶质质量分数', `${wv}%`],
        ]} />
      }
      side={
        <Problem
          q="20 ℃ 时 KNO₃ 的溶解度是 31.6 g，60 ℃ 时是 110 g。（1）20 ℃ 时 KNO₃ 饱和溶液的溶质质量分数是多少？（2）60 ℃ 时 210 g KNO₃ 饱和溶液降温到 20 ℃，析出晶体多少克？"
          fields={[{ label: '（1）质量分数', answer: 24.0, unit: '%', tol: 0.06 }, { label: '（2）析出', answer: 78.4, unit: 'g', tol: 0.1 }]}
          hint="质量分数 = 溶质质量 ÷ 溶液质量 × 100%；降温时水的质量不变，析出 = 高温时溶解的 − 低温时还能溶解的。"
          solution={<p>（1）20 ℃ 时 100 g 水最多溶 31.6 g KNO₃，饱和溶液质量 = 100 + 31.6 = 131.6 g，w = 31.6 ÷ 131.6 × 100% ≈ <b>24.0%</b>。（2）60 ℃ 时 210 g 饱和溶液里溶质 = 210 × 110/(100 + 110) = 110 g，水 100 g。降到 20 ℃，100 g 水最多溶 31.6 g，析出 110 − 31.6 = <b>78.4 g</b>。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
