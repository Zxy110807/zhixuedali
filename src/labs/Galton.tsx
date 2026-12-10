import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (v: number | string) => String(v).replace(/\d/g, (d) => SUP[Number(d)]);
const f3 = (v: number) => v.toFixed(3);
const n2 = (v: number, d = 2) => fmt(v, d).replace('-', '−');

// ───────────── 数学 ─────────────
const LF: number[] = [0];
for (let i = 1; i <= 1000; i++) LF.push(LF[i - 1] + Math.log(i));
/** 组合数 C(n, k)。 */
const choose = (n: number, k: number) => (k < 0 || k > n ? 0 : Math.exp(LF[n] - LF[k] - LF[n - k]));
/** 二项分布的概率 P(X = k)：先取对数再算，n 到 1000 也不会溢出。 */
const binom = (n: number, p: number, k: number) => (k < 0 || k > n ? 0 : Math.exp(LF[n] - LF[k] - LF[n - k] + k * Math.log(p) + (n - k) * Math.log(1 - p)));
const erf = (x: number) => {
  const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
};
/** 标准正态分布的分布函数 Φ(z)。 */
const Phi = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));
/** 标准正态分布的密度 φ(z)。 */
const phi = (z: number) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
/** 正态分布落在 μ ± σ、μ ± 2σ、μ ± 3σ 内的概率：0.6827、0.9545、0.9973。 */
const NORM = [1, 2, 3].map((j) => 2 * Phi(j) - 1);
/** 落在 μ ± jσ 内的格子：|k − μ| ≤ jσ。 */
const inBand = (k: number, mu: number, sd: number, j: number) => Math.abs(k - mu) <= j * sd + 1e-9;
const bandOf = (k: number, mu: number, sd: number) => { for (let j = 1; j <= 3; j++) if (inBand(k, mu, sd, j)) return j; return 0; };
const BAND_FILL = [GREEN, YELLOW, '#FFB199'], BAND_OP = [0.3, 0.5, 0.38];
const niceStep = (v: number) => { for (const s of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500]) if (s >= v) return s; return 500; };

// ───────────── 画面几何（左边的板） ─────────────
const CX = 242, PY0 = 62, FLOOR = 436, SP_Y = 42, RP = 3.2;
const DROP = 0.22, HOP = 0.9, FALL = 0.3, LIFE = DROP + HOP + FALL; // 一颗球：漏斗下落 → n 次弹跳 → 落进槽里
const dxOf = (n: number) => Math.min(46, 440 / (n + 1)); // 钉子间距，也是槽宽
const dyOf = (n: number) => clamp(200 / n, 14.3, 32); // 排距
const rbOf = (n: number) => clamp(dxOf(n) * 0.16, 4.4, 6); // 小球半径
const pegX = (n: number, i: number, j: number) => CX + (j - (i - 1) / 2) * dxOf(n); // 第 i 排（1 起）第 j 颗（0 起）
const pegY = (n: number, i: number) => PY0 + (i - 1) * dyOf(n);
const binX = (n: number, k: number) => CX + (k - n / 2) * dxOf(n);
const binTop = (n: number) => PY0 + n * dyOf(n) + 6;
const perOf = (n: number) => Math.max(1, Math.floor((dxOf(n) - 2) / (2 * rbOf(n)))); // 一层能并排放几颗
const gapOf = (n: number) => { const per = perOf(n); return per > 1 ? clamp((dxOf(n) - 2 - per * 2 * rbOf(n)) / (per - 1), 0.5, 4) : 0; };
const maxLayers = (n: number) => Math.floor((FLOOR - binTop(n) - 4) / (2 * rbOf(n)));
/** 堆到 total 颗时，画面上每颗球代表几颗（取 2 的幂，堆满了才变）。 */
const scaleFor = (n: number, p: number, total: number) => {
  let top = 0;
  for (let k = 0; k <= n; k++) top = Math.max(top, binom(n, p, k));
  const need = (total * top) / (perOf(n) * maxLayers(n) * 0.92);
  return need <= 1 ? 1 : 2 ** Math.ceil(Math.log2(need));
};

// ───────────── 仿真 ─────────────
type Mode = 'drop' | 'approx' | 'trap';
type Sim = {
  t: number; // 仿真时钟：只有球在飞的时候才走
  rel: number[]; // 每颗球的释放时刻
  dir: number[]; // 每颗球每一排的方向（0 向左，1 向右）
  bin: number[]; // 每颗球落进的格子
  shown: boolean[]; // 这颗球在不在画面上画出来
  released: number; // 已经放出的颗数
  landed: number; // 已经落进槽里的颗数
  counts: number[]; // 每个槽里的球数
  scale: number; // 画面上每颗球代表多少颗
  rate: number; // 放球的速度（颗/秒），只用来控制音效的密度
  trace: number; // 正在追踪的那颗球
  last: number; // 最后一颗球的释放时刻
};
const freshSim = (n: number): Sim => ({ t: 0, rel: [], dir: [], bin: [], shown: [], released: 0, landed: 0, counts: new Array(n + 1).fill(0), scale: 1, rate: 3, trace: -1, last: -1 });

/** 第 b 颗球从释放到现在过了 u 秒时的位置。 */
function ballPos(n: number, b: number, u: number, counts: number[], scale: number, dir: number[]) {
  const rb = rbOf(n), touch = (i: number) => pegY(n, i) - RP - rb;
  if (u < DROP) { const v = u / DROP; return { x: CX, y: SP_Y + (touch(1) - SP_Y) * v * v }; }
  const h = Math.min(n, (u - DROP) / (HOP / n)); // 第几跳（0 起）
  const i = Math.min(n, Math.floor(h) + 1), f = h - (i - 1);
  let j = 0;
  for (let q = 0; q < i - 1; q++) j += dir[b * n + q];
  const ax = pegX(n, i, j), ay = touch(i), d = dir[b * n + i - 1];
  if (i < n) { // 在两颗钉子之间弹一下
    const bx = pegX(n, i + 1, j + d), by = touch(i + 1), k = clamp((f - 0.25) / 0.75, 0, 1);
    return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k - 5 * Math.sin(Math.PI * k) };
  }
  const bx = binX(n, j + d), ty = FLOOR - (counts[j + d] / (scale * perOf(n))) * 2 * rb - rb;
  if (f < 0.7) { const v = f / 0.7; return { x: ax + (bx - ax) * Math.min(1, v * 1.6), y: ay + (ty - ay) * v * v }; }
  return { x: bx, y: ty - 6 * Math.sin((Math.PI * (f - 0.7)) / 0.3) };
}

/** 正态分布 N(μ, σ²) 落在 μ ± jσ 内的概率，用连续性修正前的普通近似：2Φ(j) − 1。 */
const bandText = (j: number) => (j === 1 ? 'μ ± σ' : `μ ± ${j}σ`);

export default function Galton() {
  const [mode, setMode] = useState<Mode>('drop');
  const [n, setN] = useState(10);
  const [p, setP] = useState(0.5);
  const [busy, setBusy] = useState(false);
  const [pascal, setPascal] = useState(false);
  const [bigN, setBigN] = useState(10);
  const [seed, setSeed] = useState(1);
  const [sigma, setSigma] = useState(1);
  const [wrong, setWrong] = useState(false);
  const [draws, setDraws] = useState(5);
  const [, force] = useState(0);
  const sim = useRef<Sim>(freshSim(10));
  const seen = useState(() => ({ cfgs: new Map<string, number>() }))[0];
  const { tasks, complete } = useTasks('galton', [
    '累计放 1000 颗以上，看直方图变钟形，核对样本均值与 np',
    '换两种设置（n 不同、p 也不同），各放 100 颗以上，比较中心 np 和宽度 σ',
    '在「大 n 近似」里把 n 调到 1000，核对 μ±σ 内的比例接近 68%',
    '算出练一练里的答案',
  ]);

  const reset = (nn: number) => { sim.current = freshSim(nn); setBusy(false); force((x) => x + 1); };
  const changeN = (v: number) => { sfx.tap(); setN(v); reset(v); };
  const changeP = (v: number) => { sfx.tap(); setP(v); reset(n); };

  /** 放 count 颗球：每颗球每一排的左右选择用随机数决定。 */
  const drop = (count: number) => {
    const s = sim.current, gap = Math.min(1 / 3, 4.2 / count), stride = Math.max(1, Math.ceil((Math.max(3, count / 4.2) * LIFE) / 40));
    let r = Math.max(s.t + 0.04, s.last + Math.min(gap, 0.3));
    const first = s.rel.length;
    for (let i = 0; i < count; i++) {
      s.rel.push(r);
      r += gap;
      let k = 0;
      for (let q = 0; q < n; q++) { const d = Math.random() < p ? 1 : 0; s.dir.push(d); k += d; }
      s.bin.push(k);
      s.shown.push(count === 1 || (first + i) % stride === 0);
    }
    s.last = r - gap;
    s.rate = Math.max(s.rate, 3, count / 4.2);
    s.trace = first;
    s.scale = scaleFor(n, p, s.counts.reduce((a, b) => a + b, 0) + count);
    sfx.tap();
    setBusy(true);
  };

  /** 每落下一颗球就检查任务：次数够不够、样本均值和 np 对不对得上。 */
  const judge = () => {
    const s = sim.current, total = s.counts.reduce((a, b) => a + b, 0), mu = n * p, sd = Math.sqrt(n * p * (1 - p));
    seen.cfgs.set(`${n}|${p}`, total);
    if (total >= 1000) {
      const mean = s.counts.reduce((a, c, k) => a + c * k, 0) / total;
      if (Math.abs(mean - mu) <= Math.max(0.1, (4 * sd) / Math.sqrt(total))) complete(0);
    }
    const good = [...seen.cfgs].filter(([, c]) => c >= 100).map(([k]) => k.split('|'));
    if (good.length >= 2 && new Set(good.map((c) => c[0])).size >= 2 && new Set(good.map((c) => c[1])).size >= 2) complete(1);
  };

  useRaf(busy, (dt) => {
    const s = sim.current;
    s.t += dt;
    while (s.released < s.rel.length && s.rel[s.released] <= s.t) s.released++;
    const before = s.landed;
    while (s.landed < s.rel.length && s.rel[s.landed] + LIFE <= s.t) {
      const b = s.landed++;
      s.counts[s.bin[b]]++;
      if (b === s.trace) sfx.pop();
      else if (b % Math.max(1, Math.round(s.rate / 12)) === 0) sfx.tick(s.bin[b] / n);
    }
    if (s.landed !== before) judge();
    if (s.landed >= s.rel.length) { setBusy(false); sfx.ding(); }
    force((x) => x + 1);
  });

  // ───────────── 落球实验：实时统计量 ─────────────
  const s = sim.current;
  const dx = dxOf(n), rb = rbOf(n), per = perOf(n), gap = gapOf(n), top = binTop(n);
  const total = s.counts.reduce((a, b) => a + b, 0);
  const unit = (2 * rb) / (s.scale * per); // 槽里每颗球占的高度（像素）
  const mu = n * p, sd = Math.sqrt(n * p * (1 - p)), q = 1 - p;
  const probs = Array.from({ length: n + 1 }, (_, k) => binom(n, p, k));
  const mean = total ? s.counts.reduce((a, c, k) => a + c * k, 0) / total : NaN;
  const variance = total ? s.counts.reduce((a, c, k) => a + c * (k - mean) ** 2, 0) / total : NaN;
  const skew = total >= 20 && variance > 0 ? s.counts.reduce((a, c, k) => a + c * (k - mean) ** 3, 0) / total / variance ** 1.5 : NaN;
  const skewTheory = (1 - 2 * p) / sd;
  const expBands = [1, 2, 3].map((j) => probs.reduce((a, v, k) => a + (inBand(k, mu, sd, j) ? v : 0), 0));
  const gotBands = [1, 2, 3].map((j) => (total ? s.counts.reduce((a, c, k) => a + (inBand(k, mu, sd, j) ? c : 0), 0) / total : NaN));
  const kLo = Math.ceil(mu - sd - 1e-9), kHi = Math.floor(mu + sd + 1e-9); // μ ± σ 盖住的格子
  const kMax = probs.indexOf(Math.max(...probs)); // 理论概率最大的一格

  // 追踪的那颗球：已经弹了几跳、碰过几排钉子、路线画到哪
  const tb = s.trace;
  const tu = tb >= 0 ? s.t - s.rel[tb] : -1;
  const hops = tu < DROP ? 0 : Math.min(n, (tu - DROP) / (HOP / n));
  const touched = tu < DROP ? 0 : Math.min(n, Math.floor(hops) + 1);
  const done = tu >= LIFE;
  const tk = tb >= 0 ? s.bin[tb] : -1;
  const reach = tu < DROP ? 0 : Math.min(n, Math.floor(hops) + 2);
  const visit: number[] = [0]; // visit[i]：经过前 i 排后已经向右的次数（第 i + 1 排的钉子就在第 visit[i] 列）
  for (let i = 1; i <= n; i++) visit.push(visit[i - 1] + (tb >= 0 ? s.dir[tb * n + i - 1] : 0));
  const nowRights = done ? tk : visit[touched];
  const pathPts: string[] = [];
  for (let i = 1; i <= reach; i++) pathPts.push(`${pegX(n, i, visit[i - 1])},${pegY(n, i)}`);
  if (done) pathPts.push(`${binX(n, tk)},${top + 2}`);

  const flying: ReactNode[] = [];
  for (let b = s.landed; b < s.released; b++) {
    if (b === tb || !s.shown[b]) continue;
    const pos = ballPos(n, b, s.t - s.rel[b], s.counts, s.scale, s.dir);
    flying.push(<circle key={b} cx={pos.x} cy={pos.y} r={rb} fill={BLUE} stroke={INK} strokeWidth="1.8" />);
  }
  const tp = tb >= 0 && !done && s.released > tb ? ballPos(n, tb, tu, s.counts, s.scale, s.dir) : null;

  const left = CX - ((n + 1) * dx) / 2, right = CX + ((n + 1) * dx) / 2;
  const hopper = [[-34, 13], [-22, 20], [-12, 13], [34, 13], [22, 20], [12, 13]]; // 漏斗里还没放出去的小球
  let normalPath = '';
  if (total > 0) {
    for (let i = 0; i <= 120; i++) {
      const x = -0.5 + ((n + 1) * i) / 120, y = FLOOR - ((total * phi((x - mu) / sd)) / sd) * unit;
      normalPath += `${i ? 'L' : 'M'}${(CX + (x - n / 2) * dx).toFixed(1)} ${Math.max(top - 6, y).toFixed(1)}`;
    }
  }
  const ballRow = (k: number, m: number, j: number, key: string) => (
    <circle key={key} cx={binX(n, k) + (j - (per - 1) / 2) * (2 * rb + gap)} cy={FLOOR - rb - m * 2 * rb} r={rb - 0.4} fill={BLUE} stroke={INK} strokeWidth="1.4" />
  );

  const board = (
    <g>
      <rect x="10" y="6" width="464" height="448" rx="8" fill="#F6F2E9" stroke={INK} strokeWidth="2.5" />
      <text x="22" y="26" fontSize="12" fill={GREY}>{s.scale > 1 ? `画面上每颗球代表 ${s.scale} 颗` : '一颗球就是一颗球'}</text>
      <text x="462" y="26" fontSize="12" textAnchor="end" fill={GREY}>已落下 {total} 颗</text>
      {/* 漏斗 */}
      <path d={`M${CX - 54} 12L${CX - 8} 34V${SP_Y + 4}M${CX + 54} 12L${CX + 8} 34V${SP_Y + 4}`} fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {hopper.map(([ox, y], i) => <circle key={i} cx={CX + ox} cy={y} r="5" fill={BLUE} stroke={INK} strokeWidth="1.5" />)}
      {/* 槽：底色表示这一格落在哪个 σ 区间 */}
      <rect x={left} y={top} width={right - left} height={FLOOR - top} fill="#fff" />
      {probs.map((_, k) => { const j = bandOf(k, mu, sd); return j ? <rect key={k} x={binX(n, k) - dx / 2} y={top} width={dx} height={FLOOR - top} fill={BAND_FILL[j - 1]} fillOpacity={BAND_OP[j - 1]} /> : null; })}
      {Array.from({ length: n + 2 }, (_, k) => { const x = CX + (k - n / 2 - 0.5) * dx; return <line key={k} x1={x} x2={x} y1={top} y2={FLOOR} stroke={INK} strokeWidth="2.5" />; })}
      <line x1={left} x2={right} y1={FLOOR} y2={FLOOR} stroke={INK} strokeWidth="3" />
      {/* 理论：二项分布（黄点连成折线）和正态曲线（紫色） */}
      {total > 0 && <polyline points={probs.map((v, k) => `${binX(n, k)},${FLOOR - total * v * unit}`).join(' ')} fill="none" stroke={INK} strokeWidth="2" strokeLinejoin="round" />}
      {total > 0 && <path d={normalPath} fill="none" stroke={VIOLET} strokeWidth="3" strokeLinejoin="round" />}
      {/* 堆起来的球 */}
      {s.counts.map((c, k) => {
        const drawn = c / s.scale, full = Math.floor(drawn + 1e-9), extra = Math.round((drawn - full) * per), out: ReactNode[] = [];
        for (let m = 0; m * per < full; m++) for (let j = 0; j < per; j++) out.push(ballRow(k, m, j, `${m}-${j}`));
        for (let j = 0; j < extra; j++) out.push(ballRow(k, Math.floor(full / per), j, `x${j}`));
        return <g key={k}>{out}</g>;
      })}
      {total > 0 && probs.map((v, k) => <circle key={k} cx={binX(n, k)} cy={FLOOR - total * v * unit} r="4.5" fill={YELLOW} stroke={INK} strokeWidth="2" />)}
      {/* 均值 μ 的位置 */}
      <line x1={binX(n, mu)} x2={binX(n, mu)} y1={top} y2={FLOOR} stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 5" />
      <text x={binX(n, mu)} y={top + 14} fontSize="12" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>μ = {fmt(mu, 2)}</text>
      {done && <rect x={binX(n, tk) - dx / 2} y={top} width={dx} height={FLOOR - top} fill="none" stroke={ORANGE} strokeWidth="3.5" />}
      {/* 钉子 */}
      {Array.from({ length: n }, (_, r) => Array.from({ length: r + 1 }, (_, j) => <circle key={`${r}-${j}`} cx={pegX(n, r + 1, j)} cy={pegY(n, r + 1)} r={RP} fill="#9AA3B5" stroke={INK} strokeWidth="1.5" />))}
      {/* 追踪球的路线 */}
      {pathPts.length > 1 && <polyline points={pathPts.join(' ')} fill="none" stroke={ORANGE} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" strokeOpacity="0.85" />}
      {flying}
      {tp && <g><circle cx={tp.x} cy={tp.y} r={rb + 4.5} fill="none" stroke={ORANGE} strokeWidth="1.8" /><circle cx={tp.x} cy={tp.y} r={rb + 0.6} fill={ORANGE} stroke={INK} strokeWidth="2" /></g>}
      {/* 杨辉三角：到每颗钉子有多少条路径 */}
      {pascal && n <= 12 && Array.from({ length: n }, (_, r) => Array.from({ length: r + 1 }, (_, j) => {
        const i = r + 1, on = tb >= 0 && i <= reach && visit[i - 1] === j;
        return <text key={`${r}-${j}`} x={pegX(n, i, j)} y={pegY(n, i) - 6} fontSize={dx >= 36 ? 12 : 11} fontWeight="700" textAnchor="middle" fill={on ? ORANGE : INK} {...halo} strokeWidth="3.5">{choose(i - 1, j)}</text>;
      }))}
      {probs.map((_, k) => <text key={k} x={binX(n, k)} y={FLOOR + 15} fontSize="12" fontWeight={done && k === tk ? 900 : 500} textAnchor="middle" fill={done && k === tk ? ORANGE : GREY}>{k}</text>)}
    </g>
  );

  // ───────────── 落球实验：右边的三张卡片 ─────────────
  const RX = 486, RW = 322;
  const gap1 = Math.abs(expBands[0] - NORM[0]);
  const pmf = (k: number) => `C(${n},${k})·${fmt(p, 2)}${sup(k)}·${fmt(q, 2)}${sup(n - k)}`;
  const cards = (
    <g>
      {/* 卡片一：追踪的一颗球 */}
      <g transform={`translate(${RX} 8)`}>
        <rect width={RW} height={112} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="20" fontSize="13" fontWeight="700">追踪最新放的一颗球</text>
        <text x={RW - 12} y="20" fontSize="12" textAnchor="end" fontWeight="700" fill={tb < 0 ? GREY : done ? GREEN : ORANGE}>{tb < 0 ? '还没放球' : done ? `落在第 ${tk} 格` : '下落中…'}</text>
        {Array.from({ length: n }, (_, i) => {
          const d = tb >= 0 && i < touched ? s.dir[tb * n + i] : -1;
          return (
            <g key={i} transform={`translate(${12 + i * 21} 28)`}>
              <rect width="20" height="22" rx="3" fill={d < 0 ? '#fff' : d ? ORANGE : BLUE} stroke={INK} strokeWidth="1.5" strokeDasharray={d < 0 ? '3 3' : undefined} />
              {d >= 0 && <text x="10" y="15.5" fontSize="11" fontWeight="900" textAnchor="middle" fill="#fff">{d ? '右' : '左'}</text>}
            </g>
          );
        })}
        <text x="12" y="70" fontSize="13" fontWeight="700">
          {tb < 0 ? `每碰一颗钉子：向右 ${fmt(p, 2)}，向左 ${fmt(q, 2)}`
            : done ? `向右 ${tk} 次 → 落入第 ${tk} 格（${n} 排钉子，${n} 次选择）`
              : `下落中：碰过 ${touched} 排钉子，已向右 ${nowRights} 次`}
        </text>
        <text x="12" y="90" fontSize="13">
          {done ? <>P(X = {tk}) = {pmf(tk)} = <tspan fontWeight="700" fill={ORANGE}>{f3(probs[tk])}</tspan></>
            : <>落入第 k 格：P(X = k) = C({n},k)·{fmt(p, 2)}<tspan baselineShift="super" fontSize="10">k</tspan>·{fmt(q, 2)}<tspan baselineShift="super" fontSize="10">{n}−k</tspan></>}
        </text>
        <text x="12" y="106" fontSize="12" fill={GREY}>
          {done ? `第 ${tk} 格：理论 ${total} × ${f3(probs[tk])} ≈ ${fmt(total * probs[tk], 1)} 颗，实测 ${s.counts[tk]} 颗`
            : `k 就是向右的次数；${n} 排钉子共 ${n} 次独立的选择`}
        </text>
      </g>
      {/* 卡片二：样本的数字特征和理论对比 */}
      <g transform={`translate(${RX} 126)`}>
        <rect width={RW} height={124} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="20" fontSize="13" fontWeight="700">统计：实验（频率）和理论（概率）</text>
        <text x="140" y="42" fontSize="12" fill={GREY}>实验</text>
        <text x="214" y="42" fontSize="12" fill={GREY}>理论</text>
        <line x1="8" x2={RW - 8} y1="48" y2="48" stroke={INK} strokeOpacity="0.25" />
        {([
          ['均值', total ? n2(mean) : '—', `np = ${n2(mu)}`],
          ['方差', total ? n2(variance) : '—', `np(1−p) = ${n2(sd * sd)}`],
          ['偏度', Number.isFinite(skew) ? n2(skew) : '—', `(1−2p)/σ = ${n2(skewTheory)}`],
        ] as [string, string, string][]).map(([label, got, theory], i) => (
          <g key={label} transform={`translate(0 ${68 + i * 22})`}>
            <text x="12" fontSize="13">{label}</text>
            <text x="140" fontSize="14" fontWeight="700" fontFamily="var(--num)" fill={BLUE}>{got}</text>
            <text x="214" fontSize="13" fontWeight="700" fill={GREEN}>{theory}</text>
          </g>
        ))}
      </g>
      {/* 卡片三：μ ± kσ 区间 */}
      <g transform={`translate(${RX} 256)`}>
        <rect width={RW} height={196} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="20" fontSize="13" fontWeight="700">落在 μ ± kσ 内的比例</text>
        <text x="12" y="38" fontSize="12" fill={GREY}>μ = np = {n2(mu)}，σ = √(np(1−p)) ≈ {n2(sd)}</text>
        {['区间', '实验', '二项', '正态'].map((h, i) => <text key={h} x={[12, 100, 168, 236][i]} y="58" fontSize="12" fill={GREY}>{h}</text>)}
        <line x1="8" x2={RW - 8} y1="64" y2="64" stroke={INK} strokeOpacity="0.25" />
        {[1, 2, 3].map((j, i) => (
          <g key={j} transform={`translate(0 ${84 + i * 22})`}>
            <rect x="12" y="-10" width="11" height="11" fill={BAND_FILL[i]} fillOpacity={BAND_OP[i]} stroke={INK} strokeWidth="1.2" />
            <text x="28" fontSize="13" fontWeight="700">{bandText(j)}</text>
            <text x="100" fontSize="14" fontWeight="700" fontFamily="var(--num)" fill={BLUE}>{total ? f3(gotBands[i]) : '—'}</text>
            <text x="168" fontSize="14" fontWeight="700" fontFamily="var(--num)">{f3(expBands[i])}</text>
            <text x="236" fontSize="14" fontWeight="700" fontFamily="var(--num)" fill={VIOLET}>{f3(NORM[i])}</text>
          </g>
        ))}
        <text x="12" y="152" fontSize="12" fill={GREY}>μ ± σ = [{n2(mu - sd)}, {n2(mu + sd)}]，只盖住第 {kLo}~{kHi} 格</text>
        <text x="12" y="170" fontSize="12" fill={GREY}>二项分布算出来是 {f3(expBands[0])}，{gap1 > 0.005 ? `和正态的 0.6827 差 ${f3(gap1)}` : '和正态的 0.6827 基本一致'}</text>
        <text x="12" y="188" fontSize="12" fill={GREY}>n 小时区间端点落在两格之间；n 越大越接近</text>
      </g>
    </g>
  );

  // ───────────── 大 n 近似：二项分布的精确概率 + 正态曲线 + 20000 次模拟 ─────────────
  const PL = 58, PR = 800, PT = 44, PB = 278;
  const big = useMemo(() => {
    const ps = Array.from({ length: bigN + 1 }, (_, k) => binom(bigN, p, k));
    const cdf: number[] = [0];
    for (let k = 0; k <= bigN; k++) cdf.push(cdf[k] + ps[k]);
    return { ps, m: bigN * p, sdv: Math.sqrt(bigN * p * (1 - p)), cdf };
  }, [bigN, p]);
  const TRIALS = 20000;
  const simBands = useMemo(() => {
    const { m, sdv, cdf } = big, hit = [0, 0, 0];
    for (let i = 0; i < TRIALS; i++) { // 用累积分布函数反查，每次都得到一个真正的二项分布随机数
      const r = Math.random() * cdf[bigN];
      let lo = 0, hi = bigN;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid + 1] <= r) lo = mid + 1; else hi = mid; }
      for (let j = 0; j < 3; j++) if (inBand(lo, m, sdv, j + 1)) hit[j]++;
    }
    return hit.map((h) => h / TRIALS);
  }, [big, bigN, seed]);
  const bigExact = [1, 2, 3].map((j) => big.ps.reduce((a, v, k) => a + (inBand(k, big.m, big.sdv, j) ? v : 0), 0));
  const bigGap = Math.abs(simBands[0] - NORM[0]);
  // 任务三：n 很大时，落在 μ ± σ 内的实验比例和 0.6827 相差不到 0.03。
  useEffect(() => {
    if (bigN >= 1000 && Math.abs(simBands[0] - NORM[0]) <= 0.03) complete(2);
  }, [bigN, simBands, complete]);

  const yMax = 1.18 * Math.max(Math.max(...big.ps), phi(0) / big.sdv);
  const bx = (k: number) => PL + ((k + 0.5) / (bigN + 1)) * (PR - PL);
  const by = (v: number) => PB - (v / yMax) * (PB - PT);
  const xStep = niceStep(bigN / 6), xTicks: number[] = [];
  for (let v = 0; v <= bigN; v += xStep) xTicks.push(v);
  let bigHist = '';
  if (bigN > 40) {
    bigHist = `M${bx(-0.5)} ${PB}`;
    for (let k = 0; k <= bigN; k++) bigHist += `L${bx(k - 0.5).toFixed(1)} ${by(big.ps[k]).toFixed(1)}L${bx(k + 0.5).toFixed(1)} ${by(big.ps[k]).toFixed(1)}`;
    bigHist += `L${bx(bigN + 0.5)} ${PB}Z`;
  }
  let bigNormal = '';
  for (let i = 0; i <= 300; i++) {
    const x = -0.5 + ((bigN + 1) * i) / 300;
    bigNormal += `${i ? 'L' : 'M'}${bx(x).toFixed(1)} ${by(phi((x - big.m) / big.sdv) / big.sdv).toFixed(1)}`;
  }
  /** 第 j 层 σ 环：j = 1 是 μ ± σ 以内，j = 2、3 是它和 μ ± 2σ、μ ± 3σ 之间的两条。 */
  const ring = (j: number) => {
    const span = (a: number, b: number) => {
      const lo = Math.max(-0.5, a), hi = Math.min(bigN + 0.5, b);
      return hi > lo ? <rect key={`${j}-${a}`} x={bx(lo)} y={PT} width={bx(hi) - bx(lo)} height={PB - PT} fill={BAND_FILL[j - 1]} fillOpacity={BAND_OP[j - 1]} /> : null;
    };
    return j === 1 ? span(big.m - big.sdv, big.m + big.sdv)
      : [span(big.m - j * big.sdv, big.m - (j - 1) * big.sdv), span(big.m + (j - 1) * big.sdv, big.m + j * big.sdv)];
  };

  const approx = (
    <g>
      <text x={PL} y="28" fontSize="15" fontWeight="900">X ~ B({bigN}, {fmt(p, 2)})，μ = np = {n2(big.m)}，σ ≈ {n2(big.sdv)}</text>
      {['μ±σ', 'μ±2σ', 'μ±3σ'].map((t, i) => (
        <g key={t} transform={`translate(${560 + i * 90} 16)`}>
          <rect width="13" height="13" fill={BAND_FILL[i]} fillOpacity={BAND_OP[i]} stroke={INK} strokeWidth="1.2" />
          <text x="19" y="11.5" fontSize="12" fontWeight="700">{t}</text>
        </g>
      ))}
      {ring(3)}{ring(2)}{ring(1)}
      <line x1={bx(big.m)} x2={bx(big.m)} y1={PT} y2={PB} stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 5" />
      {bigN <= 40
        ? big.ps.map((v, k) => <rect key={k} x={bx(k - 0.5)} y={by(v)} width={bx(k + 0.5) - bx(k - 0.5)} height={PB - by(v)} fill={BLUE} fillOpacity="0.55" stroke={INK} strokeWidth="1" />)
        : <path d={bigHist} fill={BLUE} fillOpacity="0.55" stroke={INK} strokeWidth="1" strokeLinejoin="round" />}
      <path d={bigNormal} fill="none" stroke={VIOLET} strokeWidth="3.5" strokeLinejoin="round" />
      <path d={`M${PL} ${PT}V${PB}H${PR}`} fill="none" stroke={INK} strokeWidth="2.5" />
      {[0, yMax / 2, yMax].map((v) => <text key={v} x={PL - 8} y={by(v) + 4} fontSize="11" textAnchor="end" fill={GREY}>{fmt(v, 3)}</text>)}
      {xTicks.map((v) => <text key={v} x={bx(v)} y={PB + 16} fontSize="11" textAnchor="middle" fill={GREY}>{v}</text>)}
      <text x={PR} y={PB + 32} fontSize="12" textAnchor="end" fill={GREY}>落入的格号 k →</text>
      <text x={PL - 44} y={PT + 4} fontSize="12" fill={GREY}>概率</text>
      <text x="20" y="312" fontSize="12" fill={GREY}>蓝条 = 二项分布精确概率，橙点 = 模拟 {TRIALS} 次的实验比例，紫线 = 正态分布</text>
      {[1, 2, 3].map((j, i) => {
        const y0 = 338 + i * 38, ex = bigExact[i], got = simBands[i];
        return (
          <g key={j}>
            <rect x="20" y={y0 - 11} width="11" height="11" fill={BAND_FILL[i]} fillOpacity={BAND_OP[i]} stroke={INK} strokeWidth="1.2" />
            <text x="36" y={y0} fontSize="14" fontWeight="700">{bandText(j)}</text>
            <rect x="120" y={y0 - 9} width="400" height="16" fill="#EEEAF0" stroke={INK} strokeWidth="1.5" />
            <rect x="120" y={y0 - 9} width={400 * ex} height="16" fill={BLUE} fillOpacity="0.6" stroke={INK} strokeWidth="1.5" />
            <line x1={120 + 400 * NORM[i]} x2={120 + 400 * NORM[i]} y1={y0 - 14} y2={y0 + 12} stroke={VIOLET} strokeWidth="3" />
            <circle cx={120 + 400 * got} cy={y0 - 1} r="5" fill={ORANGE} stroke={INK} strokeWidth="2" />
            <text x="536" y={y0 + 4} fontSize="13" fontWeight="700" fill={ORANGE}>实验 {f3(got)}</text>
            <text x="630" y={y0 + 4} fontSize="13" fontWeight="700" fill={BLUE}>二项 {f3(ex)}</text>
            <text x="724" y={y0 + 4} fontSize="13" fontWeight="700" fill={VIOLET}>正态 {f3(NORM[i])}</text>
          </g>
        );
      })}
      <text x="20" y="448" fontSize="13" fontWeight="700" fill={bigGap <= 0.03 ? GREEN : ORANGE}>
        n = {bigN}：落在 μ ± σ 内的比例是 {f3(simBands[0])}，{bigGap <= 0.03 ? `和正态的 0.6827 只差 ${f3(bigGap)}` : `和正态的 0.6827 还差 ${f3(bigGap)}`}
      </text>
    </g>
  );

  // ───────────── 两个误解 ─────────────
  const AX = 208, AY = 250, AU = 40;
  const peak = phi(0) / sigma, peakWrong = phi(0) / (sigma * sigma), dMax = Math.max(0.45, 1.12 * peak), AD = 190 / dMax;
  const gx = (x: number) => AX + AU * x;
  const gy = (v: number) => Math.max(50, AY - v * AD);
  const bell = (sd: number) => {
    let d = '';
    for (let i = 0; i <= 160; i++) { const x = -4.5 + (9 * i) / 160; d += `${i ? 'L' : 'M'}${gx(x).toFixed(1)} ${gy(phi(x / sd) / sd).toFixed(1)}`; }
    return d;
  };
  const hypP = (k: number) => (choose(8, k) * choose(12, draws - k)) / choose(20, draws);
  const varBin = 1.2 * draws, varHyp = (1.2 * draws * (20 - draws)) / 19;
  const CL = 470, CR = 790, CW = 76; // 右边两张小柱状图：左边界、右边界、柱高（0.45 对应 76 像素）
  const gw = (CR - CL) / (draws + 1), bw = Math.min(30, gw * 0.6);
  const rows = [222, 312].map((base, r) => (
    <g key={r}>
      <rect x="428" y={base - CW / 2 - 7} width="13" height="13" fill={r ? ORANGE : BLUE} stroke={INK} strokeWidth="1.5" />
      <text x="446" y={base - CW / 2 + 4} fontSize="12" fontWeight="700">{r ? '不放回' : '放回'}</text>
      <line x1={CL} x2={CR} y1={base} y2={base} stroke={INK} strokeWidth="2.5" />
      {Array.from({ length: draws + 1 }, (_, k) => {
        const v = r ? hypP(k) : binom(draws, 0.4, k), h = (v / 0.45) * CW, x = CL + gw * k + (gw - bw) / 2;
        return (
          <g key={k}>
            <rect x={x} y={base - h} width={bw} height={h} fill={r ? ORANGE : BLUE} stroke={INK} strokeWidth="1.5" />
            <text x={x + bw / 2} y={base - h - 4} fontSize="11" fontWeight="700" textAnchor="middle" fill={r ? ORANGE : BLUE}>{fmt(v, 2)}</text>
            {r === 1 && <text x={x + bw / 2} y={base + 15} fontSize="12" textAnchor="middle" fill={GREY}>{k}</text>}
          </g>
        );
      })}
    </g>
  ));

  const trap = (
    <g>
      {/* 左：σ 决定高矮胖瘦 */}
      <rect x="12" y="8" width="392" height="444" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="32" fontSize="15" fontWeight="900">误解一：σ 越大，曲线越高越瘦？</text>
      <line x1={gx(-4.5)} x2={gx(4.5)} y1={AY} y2={AY} stroke={INK} strokeWidth="2.5" />
      <line x1={AX} x2={AX} y1={AY} y2="50" stroke={INK} strokeOpacity="0.2" />
      {[-4, -3, -2, -1, 1, 2, 3, 4].map((v) => <text key={v} x={gx(v)} y={AY + 16} fontSize="11" textAnchor="middle" fill={GREY}>{v}</text>)}
      <path d={bell(1)} fill="none" stroke={BLUE} strokeWidth="3" strokeDasharray="7 5" />
      <path d={bell(sigma)} fill="none" stroke={ORANGE} strokeWidth="4.5" strokeLinejoin="round" />
      {wrong && <path d={bell(sigma * sigma)} fill="none" stroke={RED} strokeWidth="3.5" strokeDasharray="4 5" />}
      <text x={AX - 10} y={Math.max(60, AY - phi(0) * AD - 4)} fontSize="12" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>σ = 1：最高点 {f3(phi(0))}</text>
      <text x={AX + 10} y={Math.max(60, AY - peak * AD - 4)} fontSize="12" fontWeight="700" fill={ORANGE} {...halo}>σ = {fmt(sigma, 2)}：最高点 {f3(peak)}</text>
      {wrong && <text x={AX - 10} y={clamp(AY - peakWrong * AD + 14, 60, 240)} fontSize="12" fontWeight="700" textAnchor="end" fill={RED} {...halo}>错：σ = {n2(sigma * sigma)}</text>}
      <text x="24" y="298" fontSize="13">σ = {fmt(sigma, 2)}：最高点 1/(σ√(2π)) = <tspan fontWeight="700" fill={ORANGE}>{f3(peak)}</tspan>（σ = 1 时是 {f3(phi(0))}）</text>
      <text x="24" y="320" fontSize="13">曲线下的面积恒为 1：σ 越大，最高点越低、曲线越矮越胖</text>
      <text x="24" y="342" fontSize="13">N(0, {n2(sigma * sigma)}) 的第二个参数是方差 σ² = {n2(sigma * sigma)}，所以 σ = {fmt(sigma, 2)}</text>
      <text x="24" y="364" fontSize="13" fill={wrong ? RED : GREY} fontWeight={wrong ? 700 : 400}>
        {wrong ? (sigma === 1 ? 'σ = 1 时两种读法碰巧一样；把 σ 调成 2 再看' : `把 σ² 当成 σ 就错了：红色虚线是 N(0, ${n2(sigma ** 4)})，最高点只有 ${f3(peakWrong)}`)
          : '点「把第二个参数当成 σ」，看会错成什么样'}
      </text>
      <text x="24" y="386" fontSize="13">μ ± σ、μ ± 2σ、μ ± 3σ 内的概率：{NORM.map(f3).join('、')}（与 σ 无关）</text>
      <text x="24" y="424" fontSize="13" fontWeight="700">结论：σ 管胖瘦，不管高矮；第二个参数是 σ²。</text>
      {/* 右：放回 vs 不放回 */}
      <rect x="416" y="8" width="392" height="444" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="428" y="32" fontSize="15" fontWeight="900">误解二：摸球「放回」和「不放回」一样吗？</text>
      <rect x="428" y="46" width="116" height="48" rx="4" fill="#F6F2E9" stroke={INK} strokeWidth="2.5" />
      {Array.from({ length: 20 }, (_, i) => <circle key={i} cx={439 + (i % 10) * 10.4} cy={59 + Math.floor(i / 10) * 22} r="4.6" fill={i < 8 ? RED : '#fff'} stroke={INK} strokeWidth="1.4" />)}
      <text x="556" y="62" fontSize="13">袋里有 20 个球：</text>
      <text x="556" y="82" fontSize="13"><tspan fill={RED} fontWeight="700">8 个红球</tspan>，12 个白球</text>
      <text x="556" y="102" fontSize="13">摸 {draws} 次，X = 摸到红球的个数</text>
      {rows}
      <text x={CR} y="343" fontSize="12" textAnchor="end" fill={GREY}>摸到红球的个数 k →</text>
      <text x="428" y="374" fontSize="13">放回：每次摸到红球的概率都是 0.4，X ~ B({draws}, 0.4)</text>
      <text x="428" y="396" fontSize="13">不放回：概率一次一变，X 服从超几何分布</text>
      <text x="428" y="418" fontSize="13">E(X) 都是 {n2(0.4 * draws)}；D(X) 从 {n2(varBin)} 变成 <tspan fontWeight="700" fill={ORANGE}>{n2(varHyp)}</tspan></text>
      <text x="428" y="440" fontSize="13" fontWeight="700">
        {draws === 1 ? 'm = 1 时两种情况完全一样' : `方差乘了 (20 − ${draws})/19 ≈ ${n2((20 - draws) / 19)}：不放回时结果更集中`}
      </text>
    </g>
  );

  // ───────────── 讲解 ─────────────
  const skewNote = p !== 0.5
    ? <>p = {fmt(p, 2)} ≠ 0.5：峰顶偏在{p < 0.5 ? '左' : '右'}边、{p < 0.5 ? '右' : '左'}边拖着长尾（偏度 (1 − 2p)/√(np(1 − p)) = {n2(skewTheory)}），n 越大越接近 0，分布越对称。</>
    : null;
  const sayDrop = total === 0 && !busy
    ? <>点「放 1 颗」看一颗球怎么走：每碰一颗钉子，向右的概率是 p = {fmt(p, 2)}，向左是 {fmt(q, 2)}。{n} 排钉子要做 {n} 次独立的选择，最后落进第 k 格，k 就是向右的次数。放多了，槽里的球会堆成什么形状？</>
    : busy
      ? <>正在放：{s.rel.length} 颗里已经落下 {s.landed} 颗。小球每碰一颗钉子就做一次独立的选择，{n} 排钉子共 {n} 次，所以落进哪一格只取决于向右的次数。</>
        : total < 30
          ? <>才落下 {total} 颗：样本均值 {n2(mean)}，理论 E(X) = np = {n2(mu)}，差了 {n2(Math.abs(mean - mu))}。次数少时直方图坑坑洼洼：第 {kMax} 格的理论概率最大（{f3(probs[kMax])}），但频率可以偏离它很远。</>
          : total < 1000
            ? <>落下 {total} 颗：x̄ = {n2(mean)}（理论 {n2(mu)}），s² = {n2(variance)}（理论 {n2(sd * sd)}）。频率已经在向概率靠拢，但还不够稳。{skewNote}{!tasks[1].done ? '试试把 n 调成别的值、p 调成 0.3，各放 100 颗，比较中心 np 和宽度 σ。' : ''}</>
            : <>落下 <b>{total}</b> 颗：直方图已经是钟形，x̄ = <b>{n2(mean)}</b> ≈ np = {n2(mu)}，s² = <b>{n2(variance)}</b> ≈ np(1 − p) = {n2(sd * sd)}：频率稳定在概率附近。{skewNote}</>;
  const sayApprox = bigN < 50
    ? <>n = {bigN} 时二项分布是一根一根的柱子，离散得很：落在 μ ± σ 内的比例是 {f3(simBands[0])}（二项精确值 {f3(bigExact[0])}），和正态的 0.6827 还差 {f3(bigGap)}。把 n 调大，看柱子怎样连成钟形。</>
    : bigGap > 0.03
      ? <>n = {bigN}：柱子密多了，落在 μ ± σ 内的比例是 {f3(simBands[0])}，和 0.6827 还差 {f3(bigGap)}。区间端点落在两格之间，n 越大这个偏差越小。</>
      : <>n = {bigN}：柱子密得连成一片，落在 μ ± σ 内的比例是 <b>{f3(simBands[0])}</b>，和正态的 0.6827 只差 {f3(bigGap)}；μ ± 2σ 内 {f3(simBands[1])}（正态 0.9545），μ ± 3σ 内 {f3(simBands[2])}（正态 0.9973）。<b>n 越大，二项分布越接近正态分布。</b></>;
  const sayTrap = wrong && sigma !== 1
    ? <>N(0, {n2(sigma * sigma)}) 的第二个参数是方差 σ² = {n2(sigma * sigma)}，所以 σ = {fmt(sigma, 2)}（橙色曲线）。把它当成 σ = {n2(sigma * sigma)}（红色虚线）就错了：最高点从 {f3(peak)} 变成 {f3(peakWrong)}。再看看右边：摸 {draws} 次，放回是二项分布，不放回是超几何分布，方差 {n2(varBin)} → {n2(varHyp)}。</>
    : <>σ = {fmt(sigma, 2)} 时最高点 1/(σ√(2π)) = {f3(peak)}，σ = 1 时是 {f3(phi(0))}：σ 越大，曲线越矮越胖，不是越高越瘦（曲线下的面积永远是 1）。右边：摸 {draws} 次，放回时每次概率都是 0.4，是二项分布；不放回时概率一次一变，是超几何分布。</>;
  const say = mode === 'drop' ? sayDrop : mode === 'approx' ? sayApprox : sayTrap;
  const mood = mode === 'drop' ? (total >= 1000 ? 'wow' : busy || total < 30 ? 'think' : 'happy')
    : mode === 'approx' ? (bigGap <= 0.03 ? 'wow' : bigN < 50 ? 'think' : 'happy')
      : wrong && sigma !== 1 ? 'oops' : 'think';

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="高尔顿板：小球在钉子间左右碰撞，在槽里堆出二项分布的直方图">
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'drop' ? <>{board}{cards}</> : mode === 'approx' ? approx : trap}
    </svg>
  );

  const items: [string, ReactNode][] = mode === 'drop'
    ? [
      ['已落下的小球', `${total} 颗`],
      ['样本均值 x̄（理论 np）', `${total ? n2(mean) : '—'}（${n2(mu)}）`],
      ['样本方差 s²（理论 np(1−p)）', `${total ? n2(variance) : '—'}（${n2(sd * sd)}）`],
      ['μ ± σ 内的比例（二项精确值）', `${total ? f3(gotBands[0]) : '—'}（${f3(expBands[0])}）`],
    ]
    : mode === 'approx'
      ? [
        ['钉子排数 n', String(bigN)],
        ['均值 μ = np', n2(big.m)],
        ['标准差 σ = √(np(1−p))', n2(big.sdv)],
        ['μ ± σ 内的比例（正态 0.6827）', `${f3(simBands[0])}（${f3(NORM[0])}）`],
      ]
      : [
        ['标准差 σ', fmt(sigma, 2)],
        ['曲线最高点 1/(σ√(2π))', f3(peak)],
        ['摸球次数 m', String(draws)],
        ['方差：放回 / 不放回', `${n2(varBin)} / ${n2(varHyp)}`],
      ];

  return (
    <ItemShell
      id="galton"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { sfx.tap(); setMode(v); }} options={[['drop', '落球实验'], ['approx', '大 n 近似'], ['trap', '两个误解']]} />
          {mode === 'drop' && (
            <>
              <Slider label="钉子排数 n" value={n} min={4} max={14} step={1} onChange={changeN} color="var(--cobalt)" />
              <Slider label="向右的概率 p" value={p} min={0.1} max={0.9} step={0.05} format={(v) => fmt(v, 2)} onChange={changeP} color="var(--orange)" />
              <button type="button" className="btn sm sun" onClick={() => drop(1)}>放 1 颗</button>
              <button type="button" className="btn sm" onClick={() => drop(10)}>放 10 颗</button>
              <button type="button" className="btn sm" onClick={() => drop(100)}>放 100 颗</button>
              <button type="button" className="btn sm" onClick={() => drop(1000)}>放 1000 颗</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(n); }}>清空</button>
              <button type="button" className="btn sm" disabled={n > 12} onClick={() => { sfx.tap(); setPascal(!pascal); }}>
                {n > 12 ? 'n 太大，不标路径数' : pascal ? '隐藏路径数' : '标出路径数（杨辉三角）'}
              </button>
            </>
          )}
          {mode === 'approx' && (
            <>
              <Slider label="钉子排数 n" value={bigN} min={10} max={1000} step={10} onChange={setBigN} color="var(--cobalt)" />
              <Slider label="向右的概率 p" value={p} min={0.1} max={0.9} step={0.05} format={(v) => fmt(v, 2)} onChange={changeP} color="var(--orange)" />
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setSeed((x) => x + 1); }}>再模拟一次</button>
            </>
          )}
          {mode === 'trap' && (
            <>
              <Slider label="标准差 σ" value={sigma} min={0.5} max={3} step={0.25} format={(v) => fmt(v, 2)} onChange={setSigma} color="var(--orange)" />
              <button type="button" className={`btn sm ${wrong ? 'tomato' : ''}`} onClick={() => { sfx.tap(); setWrong(!wrong); }}>{wrong ? '收起错误读法' : '把第二个参数当成 σ'}</button>
              <Slider label="摸球次数 m" value={draws} min={1} max={10} step={1} onChange={setDraws} color="var(--violet)" />
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="高尔顿板有 10 排钉子，小球每次向左、向右的概率都是 1/2，X 为落入的槽号（向右的次数）。（1）E(X) 是多少？（2）D(X) 是多少？（3）P(X = 5) 是多少（保留三位小数）？"
          fields={[{ label: '（1）E(X)', answer: 5 }, { label: '（2）D(X)', answer: 2.5 }, { label: '（3）P(X = 5)', answer: 0.246, tol: 0.002 }]}
          hint="E(X) = np，D(X) = np(1 − p)；落入第 5 格有 C(10,5) = 252 条路径，每条路径的概率是 (1/2)¹⁰。"
          solution={<p>（1）E(X) = np = 10 × 1/2 = 5。（2）D(X) = np(1 − p) = 10 × 1/2 × 1/2 = 2.5。（3）P(X = 5) = C(10,5)·(1/2)⁵·(1/2)⁵ = 252/1024 ≈ 0.246。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
