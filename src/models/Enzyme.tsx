import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', SOFT = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const frac = (v: number) => v - Math.floor(v);
const pct = (v: number) => `${fmt(v * 100, 0)}%`;

/** 混合两个颜色（#rrggbb 或 rgb(r,g,b) 都可以）。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : (c.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number));
  const A = p(a), B = p(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',')})`;
}
/** 把一段中文折成几行：每行约 n 个汉字宽（数字、字母算半个），标点不放在行首。 */
function wrap(s: string, n: number) {
  const out: string[] = [];
  let line = '', w = 0;
  for (const ch of s) {
    const cw = /[ -~₀-₉¹²³⁰⁴-⁹·]/.test(ch) ? 0.55 : 1;
    if (w + cw > n && line && !/[，。、；：！？）%]/.test(ch)) { out.push(line); line = ''; w = 0; }
    line += ch;
    w += cw;
  }
  if (line) out.push(line);
  return out;
}
const hexPts = (cx: number, cy: number, r: number) =>
  Array.from({ length: 6 }, (_, k) => { const a = (k * Math.PI) / 3 + Math.PI / 6; return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`; }).join(' ');

/* ============================ 模型 ============================ */
// 温度（平衡模型）：升温使反应加快（每升高 10 ℃ 约为原来的 2.5 倍）；同时酶分子在「活性构象」和「松散构象」之间可逆地转换，
// 温度越高松散的越多。两者相乘，正好在 37 ℃ 处活性最高。另外 40 ℃ 以上酶会逐渐变性，这一步不可逆，用 N（结构完好的比例）表示。
const Q10 = 2.5, WT = 3.5, T_OPT = 37;
const SIG = (Math.log(Q10) / 10) * WT;
const T_MID = T_OPT - WT * Math.log(SIG / (1 - SIG)); // ≈ 39.6 ℃
const rawT = (T: number) => Math.pow(Q10, (T - T_OPT) / 10) / (1 + Math.exp((T - T_MID) / WT));
const R_OPT = rawT(T_OPT);
/** 结构完好的酶在温度 T 时的相对活性（%）：0 ℃ 约 5，37 ℃ 为 100，50 ℃ 约 24，60 ℃ 约 4。 */
const tAct = (T: number) => (100 * rawT(T)) / R_OPT;
/** 高温变性（不可逆）的速率（每分钟）：60 ℃ 时一半的酶约 0.7 min 就失活，50 ℃ 约 15 min，40 ℃ 以下几乎不变性。 */
const kHeat = (T: number) => (T <= 38 ? 0 : Math.exp(Math.min(40, (T - 60) / 3.25)));

type EnzKey = 'amylase' | 'pepsin';
type EnzInfo = { name: string; sub: string; opt: number; w: number; lo: number; hi: number; color: string; light: string };
const ENZ: Record<EnzKey, EnzInfo> = {
  amylase: { name: '唾液淀粉酶', sub: '淀粉', opt: 6.8, w: 1.4, lo: 4, hi: 10, color: BLUE, light: '#A9C2FF' },
  pepsin: { name: '胃蛋白酶', sub: '蛋白质', opt: 1.5, w: 1.2, lo: -99, hi: 6.5, color: ORANGE, light: '#FFBE9F' },
};
const CAT: EnzInfo = { name: '过氧化氢酶', sub: 'H₂O₂', opt: 7, w: 1.6, lo: 4, hi: 10.5, color: GREEN, light: '#9FE3C8' };
/** 结构完好的酶在 pH 下的相对活性（%）。 */
const phAct = (e: EnzInfo, p: number) => 100 * Math.exp(-((p - e.opt) ** 2) / (2 * e.w * e.w));
/** 过酸、过碱使酶变性（不可逆）的速率（每分钟）：pH 超出 [lo, hi] 越多越快。 */
const kPH = (e: EnzInfo, p: number) =>
  2 * (Math.exp(Math.min(30, Math.max(0, e.lo - p) / 0.4)) - 1) + 2 * (Math.exp(Math.min(30, Math.max(0, p - e.hi) / 0.4)) - 1);

// ---------- 温度 / pH：水浴里的一支试管（画面上 1 s = 1 min） ----------
const TAU = 0.6; // 试管里的温度追上水浴温度的时间常数（min）
type ExcKind = 'cold' | 'hot' | 'acid' | 'base';
type Exc = { kind: ExcKind; ext: number; before: number };
type Rec = Exc & { after: number; enz: EnzKey };
type Pt = { t: number; T: number; p: number; a: number };
type Live = { t: number; T: number; N: number; clk: number; idle: number; cyc: number[]; hist: Pt[]; exc: Exc | null; settle: number; lastPh: number; drop: number; dropUp: boolean };
const freshLive = (p: number): Live => ({ t: 0, T: 37, N: 1, clk: 0, idle: 0, cyc: [0.1, 0.45, 0.8, 0.3, 0.62, 0.95], hist: [], exc: null, settle: 0, lastPh: p, drop: -9, dropUp: false });
/** 6 个酶分子里第 i 个被破坏的程度（0~1）：结构完好的比例 N 下降时，分子一个接一个地散开。 */
const unfoldOf = (N: number, i: number) => clamp((1 - N) * 6 - i, 0, 1);
const MOL: [number, number][] = [[-42, -18], [0, -24], [42, -18], [-42, 38], [0, 32], [42, 38]];
const recovered = (r: Rec) => r.after >= r.before * 0.9 - 0.5;
const lostAll = (r: Rec) => r.after <= Math.max(5, r.before * 0.1);

// ---------- 底物浓度和酶浓度 ----------
const KM = 1, V1 = 6; // 酶有一半被占用时的底物浓度（mmol/L）；每份酶的最大速率（μmol/min）
const vOf = (S: number, E: number) => (V1 * E * S) / (KM + S);
const E_POS: [number, number][] = [[39, -39], [-39, 39], [0, 112], [-39, -39], [39, 39], [0, -112], [112, 0], [-112, 0], [79, 79], [-79, -79], [-79, 79], [79, -79]];
const S_POS: [number, number][] = (() => {
  const out: [number, number][] = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 11; c++) {
    const x = -150 + c * 30 + (r % 2 ? 15 : 0), y = -135 + r * 30;
    if (Math.hypot(x, y) > 128) continue;
    if (E_POS.some(([ex, ey]) => Math.hypot(x - ex, y - ey) < 28 || Math.hypot(x - ex, y - ey + 22) < 20)) continue;
    out.push([x, y]);
  }
  let seed = 11;
  for (let i = out.length - 1; i > 0; i--) { seed = (seed * 16807) % 2147483647; const j = seed % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
})();
const E_COL = [BLUE, GREEN, VIOLET, ORANGE];

// ---------- 高效性：4 支 H₂O₂ 试管（画面上按真实秒走） ----------
const O2MAX = 22; // 2 mL 质量分数 3% 的 H₂O₂ 完全分解，约放出 22 mL O₂
type Eff = { t: number; on: boolean[]; T2: number; h: number[]; o2: number[]; order: ('fe' | 'liver')[]; peak: number[]; probe: number; res: string[] | null; hist: number[][]; idle: number; act: { i: number; k: number } | null };
const freshEff = (): Eff => ({ t: 0, on: [true, false, false, false], T2: 25, h: [1, 1, 1, 1], o2: [0, 0, 0, 0], order: [], peak: [0, 0, 0, 0], probe: -1, res: null, hist: [[0, 0, 0, 0, 0]], idle: 0, act: null });
const glowOf = (o2: number) => { const f = 1 - Math.exp(-o2 / 6); return f >= 0.75 ? '复燃，燃烧猛烈' : f >= 0.35 ? '复燃' : f >= 0.12 ? '变亮' : '无明显变化'; };
const bubbleWord = (r: number) => (r < 0.01 ? '几乎没有' : r < 0.06 ? '少量' : r < 0.5 ? '较多' : '大量');
const TUBE_C = ['#9A97A3', RED, '#C9822B', GREEN];
const EFF_X = [70, 175, 280, 385];

// ---------- 专一性 ----------
type SpecSt = { step: 0 | 1 | 2 | 3 | 4; k: number; det: 'fehling' | 'iodine' };
const SPEC0: SpecSt = { step: 0, k: 1, det: 'fehling' };
const FEHLING = '#5B8EDB', BRICK = '#B4472B', IODINE = '#E3C26E', STARCH_BLUE = '#27358F';

// ---------- 设计实验 ----------
type Plan = { factor: 'temp' | 'ph'; mat: 'starch' | 'h2o2'; det: 'iodine' | 'fehling' | 'bubble'; order: 'pre' | 'mix' };
type DTube = { Te: number; Ts: number; S: number; N: number; mixed: boolean; rate: number; on: boolean };
type Seen = 'high' | 'part' | 'low';
type DRes = { label: string; cond: number; S: number; o2w: number; o2pre: number; gone: boolean; obs: string; seen: Seen; truth: string; real: Seen; bad: boolean };
type DRun = { plan: Plan; frames: DTube[][]; tMix: number; tSet: number; tDet: number; tEnd: number; p: number; res: DRes[]; ok: boolean };
const ROOM = 25, FR = 0.05, K_STARCH = 1.2, K_H2O2 = 3;
/** 酸使淀粉水解的速率（每分钟，示意）。 */
const kAcid = (p: number) => (p < 3 ? 0.08 * Math.pow(10, 1 - p) : 0);
/** H₂O₂ 受热分解的速率（每分钟）：100 ℃ 时 5 min 分解约 70%，37 ℃ 以下可以忽略。 */
const kHot = (T: number) => 0.25 * Math.exp((T - 100) / 12);
const planOk = (p: Plan) => (p.factor === 'temp' ? p.mat === 'starch' && p.det === 'iodine' : p.mat === 'h2o2') && p.order === 'pre';

/** 按方案把三组实验从头到尾算一遍（时间单位 min），记下每 0.05 min 的状态，画面按这份记录播放。 */
function simulate(plan: Plan): DRun {
  const starch = plan.mat === 'starch', temp = plan.factor === 'temp', pre = plan.order === 'pre';
  const e = starch ? ENZ.amylase : CAT;
  const conds = temp ? [0, 37, 100] : [1, 7, 13];
  const tMix = pre ? (temp ? 5 : 1) : 0; // 什么时候把酶倒进底物
  const tSet = pre ? 0 : 1; // 什么时候加上设定的条件（放进水浴或加酸碱）
  const tDet = starch ? tMix + (pre ? 5 : 6) : tMix + 1.5;
  const fehling = starch && plan.det === 'fehling';
  const tEnd = fehling ? tDet + 2 : tDet + 0.6;
  const nF = Math.round(tEnd / FR) + 1;
  const frames: DTube[][] = Array.from({ length: nF }, () => []);
  const res: DRes[] = [];
  conds.forEach((c, ci) => {
    const Tset = temp ? c : 37, pset = temp ? e.opt : c;
    let Te = ROOM, Ts = ROOM, N = 1, S = 1, mixed = false, o2w = 0, o2pre = 0, rate = 0, t = 0, fi = 0;
    const h = 0.005;
    while (fi < nF) {
      if (t >= fi * FR - 1e-9) { frames[fi][ci] = { Te, Ts, S, N, mixed, rate, on: t >= tSet }; fi++; continue; }
      const on = t >= tSet;
      const heating = fehling && t >= tDet;
      const target = heating ? 60 : on ? Tset : ROOM;
      const tau = heating ? 0.3 : TAU;
      const pNow = on ? pset : e.opt;
      Te = target + (Te - target) * Math.exp(-h / tau);
      Ts = target + (Ts - target) * Math.exp(-h / tau);
      if (!mixed && t >= tMix) { mixed = true; Te = Ts = (Te + Ts) / 2; }
      N *= Math.exp(-(kHeat(Te) + kPH(e, pNow)) * h);
      if (mixed) {
        const a = (N * tAct(Te) * phAct(e, pNow)) / 1e4;
        const k = starch ? K_STARCH * a + (heating ? 0 : kAcid(pNow)) : K_H2O2 * a + kHot(Ts);
        const d = k * S * h;
        S -= d;
        rate = starch ? k * S : k * S * O2MAX;
        if (!starch && t < tMix + 1.5) o2w += d * O2MAX;
      } else if (!starch) {
        const d = kHot(Ts) * S * h;
        S -= d;
        o2pre += d * O2MAX;
        rate = kHot(Ts) * S * O2MAX;
      }
      t += h;
    }
    const gone = starch && plan.det === 'iodine' && pset >= 11; // 碘被 NaOH 消耗
    let obs: string, seen: Seen;
    if (starch && plan.det === 'iodine') {
      if (gone || S < 0.15) { obs = '不变蓝'; seen = 'high'; } else if (S >= 0.7) { obs = '变蓝'; seen = 'low'; } else { obs = S >= 0.4 ? '浅蓝' : '微蓝'; seen = 'part'; }
    } else if (starch) {
      const r = 1 - S;
      if (r >= 0.6) { obs = '砖红色沉淀'; seen = 'high'; } else if (r >= 0.25) { obs = '少量砖红色沉淀'; seen = 'part'; } else { obs = '仍是蓝色'; seen = 'low'; }
    } else {
      obs = o2w >= 12 ? '大量气泡' : o2w >= 5 ? '较多气泡' : o2w >= 1 ? '少量气泡' : '几乎没有气泡';
      seen = o2w >= 12 ? 'high' : o2w >= 5 ? 'part' : 'low';
      if (o2pre >= 3) obs = `保温时就冒泡；混合后${obs}`;
    }
    const real: Seen = (temp ? c === 37 : c === 7) ? 'high' : 'low';
    const truth = temp ? (c === 0 ? '低温抑制，活性很低' : c === 37 ? '活性最高' : '高温变性失活') : c === 7 ? '活性最高' : c < 7 ? '过酸变性失活' : '过碱变性失活';
    res.push({ label: temp ? `${c} ℃` : `pH ${c}`, cond: c, S, o2w, o2pre, gone, obs, seen, truth, real, bad: seen !== real || o2pre >= 3 });
  });
  return { plan, frames, tMix, tSet, tDet, tEnd, p: 0, res, ok: planOk(plan) };
}

/** 这个方案的问题（没有问题返回空数组）。数字取自模拟结果。 */
function issuesOf(r: DRun): { key: 'mat' | 'det' | 'order'; text: string }[] {
  const { plan, res } = r;
  const out: { key: 'mat' | 'det' | 'order'; text: string }[] = [];
  const temp = plan.factor === 'temp', starch = plan.mat === 'starch';
  if (temp && !starch) {
    const hot = res[2];
    out.push({ key: 'mat', text: `H₂O₂ 受热会自己分解：100 ℃ 那组还没加酶，保温时就放出约 ${fmt(hot.o2pre, 0)} mL O₂（H₂O₂ 分解掉 ${fmt((hot.o2pre / O2MAX) * 100, 0)}%），这些气泡和酶无关，各组剩下的底物也不一样多了。探究温度应改用淀粉 + 淀粉酶。` });
  }
  if (temp && starch && plan.det === 'fehling') out.push({ key: 'det', text: '斐林试剂要在 50~65 ℃ 水浴中加热才显色，检测时各组都被加热到约 60 ℃：0 ℃ 组的酶升温后恢复活性，又水解了一部分淀粉，也出现砖红色沉淀。探究温度应该用碘液检测。' });
  if (!temp && starch) out.push({ key: 'mat', text: `酸能使淀粉水解：HCl 组的酶已失活，淀粉仍减少了约 ${fmt((1 - res[0].S) * 100, 0)}%，不是酶的作用。${plan.det === 'iodine' ? '碘还会和 NaOH 反应而被消耗，NaOH 组不变蓝并不说明淀粉被分解了。' : '斐林试剂本身含 NaOH，会和 HCl 反应，检测还要加热。'}探究 pH 应改用 H₂O₂ + 过氧化氢酶。` });
  if (plan.order === 'mix') out.push({ key: 'order', text: temp ? '先混合再放进水浴：试管达到设定温度之前，酶已在室温下催化了约 1 min，0 ℃ 组、100 ℃ 组的底物也被分解了不少，各组差别变小。应先把酶和底物分别保温到设定温度，再混合。' : '先混合再加酸碱：加 HCl、NaOH 之前，酶已在中性条件下催化了约 1 min，三组一开始都冒出大量气泡。应先用 HCl、蒸馏水、NaOH 分别处理酶液，再加入底物。' });
  return out;
}

/* ============================ 小图形 ============================ */
/** 酶分子：上方的凹槽是活性部位。u（0~1）是空间结构被破坏的程度，1 时散成一条弯曲的肽链。 */
function EnzGlyph({ x, y, u, fill, r = 13 }: { x: number; y: number; u: number; fill: string; r?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {u < 1 && (
        <g opacity={1 - u} transform={`rotate(${u * 50}) scale(${1 - 0.3 * u})`}>
          <path d={`M${-0.36 * r},${-0.93 * r}A${r},${r} 0 1 0 ${0.36 * r},${-0.93 * r}L0,${-0.22 * r}Z`} fill={fill} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
        </g>
      )}
      {u > 0 && <path d={`M${-r * 1.1},${r * 0.3}q${r * 0.35},${-r} ${r * 0.7},${-r * 0.15}t${r * 0.7},0t${r * 0.7},${-r * 0.3}`} fill="none" stroke="#8F8C99" strokeWidth="3" strokeLinecap="round" opacity={u} />}
    </g>
  );
}
/** 底物：淀粉画成一串葡萄糖（六边形），蛋白质画成一串氨基酸（圆珠）。 */
function Chain({ x, y, n, kind, op = 1 }: { x: number; y: number; n: number; kind: 'starch' | 'protein'; op?: number }) {
  const d = 8.4;
  return (
    <g transform={`translate(${x} ${y})`} opacity={op}>
      {Array.from({ length: n }, (_, i) => {
        const cx = (i - (n - 1) / 2) * d;
        return kind === 'starch'
          ? <polygon key={i} points={hexPts(cx, 0, 4.4)} fill={YELLOW} stroke={INK} strokeWidth="1.3" />
          : <circle key={i} cx={cx} cy={0} r={3.9} fill="#F48FB1" stroke={INK} strokeWidth="1.3" />;
      })}
    </g>
  );
}
/** 从液体底部冒到液面的气泡。 */
function Bubbles({ x, w, top, bot, n, clk, r = 2 }: { x: number; w: number; top: number; bot: number; n: number; clk: number; r?: number }) {
  if (n <= 0) return null;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const f = frac(clk * (0.55 + (i % 3) * 0.12) + i / n);
        return <circle key={i} cx={x + Math.sin(i * 2.3) * (w / 2 - 5) + Math.sin(clk * 3 + i) * 1.2} cy={bot - (bot - top) * f} r={r + (i % 3) * 0.6} fill="#fff" stroke={INK} strokeWidth="1" opacity={0.95 - f * 0.4} />;
      })}
    </g>
  );
}
/** 竖直的试管：液面 level 以下装着 fill 颜色的液体。 */
function Tube({ x, top, bot, w, level, fill, children }: { x: number; top: number; bot: number; w: number; level: number; fill: string; children?: ReactNode }) {
  const r = w / 2;
  return (
    <g>
      {level < bot && <path d={`M${x - r + 2},${level}V${bot - r}A${r - 2},${r - 2} 0 0 0 ${x + r - 2},${bot - r}V${level}Z`} fill={fill} />}
      {children}
      <path d={`M${x - r},${top}V${bot - r}A${r},${r} 0 0 0 ${x + r},${bot - r}V${top}`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
    </g>
  );
}

type Mode = 'temp' | 'ph' | 'conc' | 'trait' | 'design';

export default function Enzyme() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('temp');
  const { tasks, complete } = useTasks('enzyme', [
    '温度：一份酶先冷到 0 ℃ 再回 37 ℃，另一份先热到 60 ℃ 以上再回 37 ℃，比较活性',
    '高效·专一：做完 4 支 H₂O₂ 试管的对比并用卫生香检验，再用斐林试剂检验淀粉酶的专一性',
    '设计实验：为「温度」和「pH」各做出一个正确的方案',
    '算出练一练里的答案',
  ]);
  const [, force] = useState(0);
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);

  // ===== 温度 / pH =====
  const live = useRef<Live>(freshLive(6.8));
  const [enz, setEnz] = useState<EnzKey>('amylase');
  const [bath, setBath] = useState(37);
  const [ph, setPh] = useState(6.8);
  const [liveOn, setLiveOn] = useState(true);
  const [recs, setRecs] = useState<Rec[]>([]);
  const E = ENZ[enz];
  const kind = enz === 'amylase' ? 'starch' : 'protein';

  // ===== 浓度 =====
  const [sub, setSub] = useState(2);
  const [amt, setAmt] = useState(1);
  const [concLast, setConcLast] = useState<{ what: 'sub' | 'amt'; from: number } | null>(null);

  // ===== 高效·专一 =====
  const [trait, setTrait] = useState<'eff' | 'spec'>('eff');
  const eff = useRef<Eff>(freshEff());
  const [effOn, setEffOn] = useState(false);
  const [shared, setShared] = useState(false);
  const [boiled, setBoiled] = useState(false);
  const [spec, setSpec] = useState<SpecSt>(SPEC0);
  const [traitOk, setTraitOk] = useState({ eff: false, spec: false });

  // ===== 设计实验 =====
  const [plan, setPlan] = useState<Plan>({ factor: 'temp', mat: 'h2o2', det: 'bubble', order: 'mix' });
  const [run, setRun] = useState<DRun | null>(null);
  const [okPlans, setOkPlans] = useState({ temp: false, ph: false });

  const markTrait = (k: 'eff' | 'spec') => {
    const n = { ...traitOk, [k]: true };
    setTraitOk(n);
    if (n.eff && n.spec) complete(1);
  };

  /* ---------------- 温度 / pH 的仿真 ---------------- */
  const addRec = (rec: Rec) => {
    const all = [...recs, rec].slice(-12);
    setRecs(all);
    const coldOk = all.some((r) => r.kind === 'cold' && r.before > 50 && recovered(r));
    const hotOk = all.some((r) => r.kind === 'hot' && r.ext >= 60 && r.after <= 10);
    const both = coldOk && hotOk;
    if (both) complete(0);
    const ok = recovered(rec), lost = lostAll(rec);
    if (ok) sfx.ding(); else sfx.fail();
    const back = rec.kind === 'cold' || rec.kind === 'hot' ? '回到 37 ℃' : `调回 pH ${fmt(ENZ[rec.enz].opt, 1)}`;
    const aft = fmt(rec.after, 0);
    let text: ReactNode;
    if (rec.kind === 'cold') text = <>先冷到 {fmt(rec.ext, 0)} ℃，活性一度只有约 {fmt(tAct(rec.ext), 0)}；{back}后活性又是 <b>{aft}</b>。低温只是<b>抑制</b>酶的活性，空间结构没有被破坏，所以酶制剂适宜在<b>低温下保存</b>。{both ? '' : '接下来点「换一份新的酶」，把它热到 60 ℃ 以上再降回 37 ℃，对比一下。'}</>;
    else if (rec.kind === 'hot') text = lost
      ? <>先热到 {fmt(rec.ext, 0)} ℃，再{back}，活性只有 <b>{aft}</b>：高温破坏了酶的空间结构，酶<b>永久失活</b>，降温也不能恢复。这和低温完全不同！{both ? '' : '再试试：换一份新的酶，先冷到 0 ℃ 再回 37 ℃。'}</>
      : ok ? <>最高到 {fmt(rec.ext, 0)} ℃，时间很短，酶几乎没有变性，{back}后活性 {aft}。60 ℃ 以上酶会很快变性，把水浴调到 60 ℃ 或沸水，多放一会儿再降温试试。</>
        : <>最高到 {fmt(rec.ext, 0)} ℃，{back}后活性 {aft}（原来 {fmt(rec.before, 0)}）：在高温中时间不长，只有一部分酶变性失活，失活的那部分不会再恢复。温度越高、时间越长，失活的酶越多。</>;
    else {
      const word = rec.kind === 'acid' ? '酸' : '碱';
      text = lost
        ? <>pH 先{rec.kind === 'acid' ? '降' : '升'}到 {fmt(rec.ext, 1)}，再{back}，活性只有 <b>{aft}</b>：过{word}和高温一样，破坏了酶的空间结构，酶<b>永久失活</b>。{rec.enz === 'pepsin' ? '胃蛋白酶随食物进入小肠（pH 约 8）后就是这样失去活性的。' : '唾液淀粉酶随食物进入胃（pH 约 1.5）后也会这样失活。'}</>
        : ok ? <>pH 先{rec.kind === 'acid' ? '降' : '升'}到 {fmt(rec.ext, 1)}，再{back}，活性恢复到 {aft}：偏离最适 pH 不太远时，空间结构没有被破坏，活性可以恢复。再调得更{word}一些试试。</>
          : <>pH 先{rec.kind === 'acid' ? '降' : '升'}到 {fmt(rec.ext, 1)}，再{back}，活性 {aft}（原来 {fmt(rec.before, 0)}）：一部分酶已经变性失活，不能恢复。</>;
    }
    if (both) text = <>{text} <b>结论：低温使酶活性很低，但结构稳定，回到适宜温度能恢复；高温（以及过酸、过碱）破坏空间结构，酶永久失活。</b></>;
    setNote({ text, mood: ok ? 'wow' : lost ? 'oops' : 'think' });
  };

  const tickLive = (dt: number) => {
    const s = live.current;
    const n = Math.max(1, Math.ceil(dt / 0.01)), h = dt / n;
    for (let i = 0; i < n; i++) {
      s.T = bath + (s.T - bath) * Math.exp(-h / TAU);
      s.N *= Math.exp(-(kHeat(s.T) + kPH(E, ph)) * h);
    }
    if (s.N < 1e-4) s.N = 0;
    s.t += dt;
    s.clk += dt;
    const per = (tAct(s.T) * phAct(E, ph)) / 100;
    for (let i = 0; i < 6; i++) if (unfoldOf(s.N, i) < 0.5) s.cyc[i] = frac(s.cyc[i] + dt * 1.3 * (per / 100));
    const last = s.hist[s.hist.length - 1];
    if (!last || s.t - last.t >= 0.1) {
      s.hist.push({ t: s.t, T: s.T, p: ph, a: s.N * per });
      if (s.hist.length > 360) s.hist.shift();
    }
    const atOpt = Math.abs(s.T - T_OPT) <= 1.5 && Math.abs(ph - E.opt) <= 0.3;
    if (!s.exc) {
      const k: ExcKind | null = s.T >= 45 ? 'hot' : s.T <= 5 ? 'cold' : ph <= E.opt - 2 ? 'acid' : ph >= E.opt + 2 ? 'base' : null;
      if (k) s.exc = { kind: k, ext: k === 'hot' || k === 'cold' ? s.T : ph, before: s.N * 100 };
    } else {
      const x = s.exc;
      if (x.kind !== 'hot' && s.T >= 45) { x.kind = 'hot'; x.ext = s.T; }
      else if (x.kind === 'hot') x.ext = Math.max(x.ext, s.T);
      else if (x.kind === 'cold') x.ext = Math.min(x.ext, s.T);
      else if (x.kind === 'acid') x.ext = Math.min(x.ext, ph);
      else x.ext = Math.max(x.ext, ph);
    }
    if (s.exc && atOpt) {
      s.settle += dt;
      if (s.settle >= 0.8) {
        const rec: Rec = { ...s.exc, after: s.N * 100, enz };
        s.exc = null;
        s.settle = 0;
        addRec(rec);
      }
    } else s.settle = 0;
    const busy = Math.abs(s.T - bath) > 0.05 || s.N * (kHeat(s.T) + kPH(E, ph)) > 0.005 || (s.exc !== null && atOpt) || s.clk - s.drop < 1;
    s.idle = busy ? 0 : s.idle + dt;
    if (s.idle > 2.5) setLiveOn(false);
    force((k) => k + 1);
  };
  const wake = () => { live.current.idle = 0; setLiveOn(true); };
  const changeBath = (v: number) => { setBath(clamp(Math.round(v), 0, 100)); setNote(null); wake(); };
  const changePh = (v: number) => {
    const nv = clamp(Math.round(v * 10) / 10, 0, 14), s = live.current;
    if (Math.abs(nv - s.lastPh) < 1e-9) return;
    s.drop = s.clk;
    s.dropUp = nv > s.lastPh;
    s.lastPh = nv;
    setPh(nv);
    setNote(null);
    wake();
  };
  const newEnzyme = (k: EnzKey) => {
    sfx.pop();
    setEnz(k);
    live.current = freshLive(ENZ[k].opt);
    setBath(37);
    setPh(ENZ[k].opt);
    setNote(null);
    setLiveOn(true);
  };

  /* ---------------- 高效性 ---------------- */
  const contaminated = (s: Eff) => shared && s.order.includes('liver') && s.order.includes('fe') && s.order.indexOf('liver') < s.order.indexOf('fe');
  const effK = (s: Eff, i: number) => {
    if (i === 0 || !s.on[i]) return 0.0002;
    if (i === 1) return 0.0002 + (0.25 / 60) * Math.exp((s.T2 - 100) / 12);
    if (i === 2) return 0.004 + (contaminated(s) ? 0.05 : 0);
    return boiled ? 0.0002 : 0.12;
  };
  const effRate = (s: Eff, i: number) => effK(s, i) * s.h[i] * O2MAX; // mL/s
  const tickEff = (dt: number) => {
    const s = eff.current;
    if (s.act) {
      const a = s.act;
      a.k = Math.min(1, a.k + dt / 0.9);
      if (a.i !== 1 && a.k >= 0.6 && !s.on[a.i]) { s.on[a.i] = true; s.order.push(a.i === 2 ? 'fe' : 'liver'); sfx.drip(); }
      if (a.i === 1 && a.k >= 1 && !s.on[1]) { s.on[1] = true; sfx.splash(); }
      if (a.k >= 1) s.act = null;
    }
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    for (let j = 0; j < n; j++) {
      if (s.on[1]) s.T2 = 90 + (s.T2 - 90) * Math.exp(-h / 6);
      for (let i = 0; i < 4; i++) { const d = effK(s, i) * s.h[i] * h; s.h[i] -= d; s.o2[i] += d * O2MAX; }
    }
    s.t += dt;
    for (let i = 0; i < 4; i++) s.peak[i] = Math.max(s.peak[i], effRate(s, i));
    const last = s.hist[s.hist.length - 1];
    if (s.t - last[0] >= 0.5) s.hist.push([s.t, ...s.o2]);
    if (s.probe >= 0 && s.probe < 1) {
      s.probe = Math.min(1, s.probe + dt / 1.2);
      if (s.probe >= 1) {
        s.res = [glowOf(s.o2[2]), glowOf(s.o2[3])];
        if (s.res[1].startsWith('复燃')) sfx.whoosh(); else sfx.fail();
        if (s.on[1] && s.on[2] && s.on[3] && !contaminated(s) && !boiled && s.res[1] === '复燃，燃烧猛烈') markTrait('eff');
      }
    }
    const maxR = Math.max(...[0, 1, 2, 3].map((i) => effRate(s, i)));
    if (maxR > 0.4 && Math.random() < dt * 9) sfx.bubble();
    const busy = s.act !== null || (s.probe >= 0 && s.probe < 1) || maxR > 0.02;
    s.idle = busy ? 0 : s.idle + dt;
    if (s.idle > 1.5 || s.t > 180) setEffOn(false);
    force((k) => k + 1);
  };
  const effDo = (i: number) => {
    const s = eff.current;
    if (s.act || s.on[i]) return;
    sfx.tap();
    s.act = { i, k: 0 };
    s.idle = 0;
    setNote(null);
    setEffOn(true);
  };
  const effReset = () => { eff.current = freshEff(); setEffOn(false); setNote(null); force((k) => k + 1); };
  const probe = () => { const s = eff.current; if (s.probe >= 0) return; sfx.tap(); s.probe = 0; s.idle = 0; setEffOn(true); };

  /* ---------------- 专一性 ---------------- */
  const tickSpec = (dt: number) => {
    const dur = spec.step === 1 ? 1 : spec.step === 2 ? 3 : spec.det === 'fehling' ? 3.4 : 1.2;
    const k = Math.min(1, spec.k + dt / dur);
    if (spec.step === 3 && spec.k < 0.15 && k >= 0.15) sfx.drip();
    if (k >= 1 && spec.step === 3) {
      setSpec({ ...spec, step: 4, k: 1 });
      if (spec.det === 'fehling') { sfx.success(); markTrait('spec'); } else sfx.fail();
      return;
    }
    setSpec({ ...spec, k });
  };
  const specNext = () => {
    if (spec.k < 1 || spec.step >= 3) return;
    sfx.tap();
    setNote(null);
    setSpec({ ...spec, step: (spec.step + 1) as SpecSt['step'], k: 0 });
  };

  /* ---------------- 设计实验 ---------------- */
  const tickRun = (dt: number) => {
    if (!run) return;
    const speed = run.tEnd / 9; // 整个实验约 9 s 放完
    const p = Math.min(run.tEnd, run.p + dt * speed);
    if (run.p < run.tMix && p >= run.tMix) sfx.pour(0.4);
    if (run.p < run.tDet && p >= run.tDet) sfx.drip();
    if (p >= run.tEnd) {
      if (run.ok) {
        sfx.success();
        const n = { ...okPlans, [run.plan.factor]: true };
        setOkPlans(n);
        if (n.temp && n.ph) complete(2);
      } else sfx.fail();
    }
    setRun({ ...run, p });
  };
  const startRun = () => { sfx.whoosh(); setNote(null); setRun(simulate(plan)); };
  const changePlan = (p: Partial<Plan>) => {
    const n = { ...plan, ...p };
    if (p.mat === 'h2o2') n.det = 'bubble';
    if (p.mat === 'starch' && n.det === 'bubble') n.det = 'iodine';
    setPlan(n);
    setRun(null);
    setNote(null);
  };

  const specBusy = spec.k < 1;
  const runBusy = run !== null && run.p < run.tEnd;
  const rafOn = mode === 'temp' || mode === 'ph' ? liveOn : mode === 'trait' ? (trait === 'eff' ? effOn : specBusy) : mode === 'design' ? runBusy : false;
  useRaf(rafOn, (dt) => {
    if (mode === 'temp' || mode === 'ph') tickLive(dt);
    else if (mode === 'trait' && trait === 'eff') tickEff(dt);
    else if (mode === 'trait') tickSpec(dt);
    else if (mode === 'design') tickRun(dt);
  });

  const switchMode = (m: Mode) => {
    setMode(m);
    setNote(null);
    const s = live.current;
    s.exc = null;
    s.settle = 0;
    if (m === 'temp' && Math.abs(ph - E.opt) > 1e-9) { s.lastPh = E.opt; setPh(E.opt); }
    if (m === 'ph') setBath(37);
    if (m === 'temp' || m === 'ph') wake();
  };

  /* ======================= 画面：温度 / pH ======================= */
  const s = live.current;
  const per = (tAct(s.T) * phAct(E, ph)) / 100;
  const actNow = s.N * per;
  const kNow = kHeat(s.T) + kPH(E, ph);
  const dead = s.N < 0.02;
  const dying = !dead && kNow > 0.01;
  const stateText = dead ? '已永久失活' : dying ? '正在变性（不可逆）' : s.N < 0.97 ? '部分酶已失活' : s.T <= 10 ? '低温抑制 · 结构完好' : per >= 90 ? '结构完好 · 活性最高' : '结构完好';
  const stateCol = dead ? '#FF8A80' : dying ? '#FFB38A' : s.T <= 10 ? '#8FD3FF' : '#9FE3C8';

  const P = { x: 372, y: 30, w: 428, h: 186 };
  const xT = (T: number) => P.x + (T / 100) * P.w;
  const xP = (p: number) => P.x + (p / 14) * P.w;
  const yA = (a: number) => P.y + P.h - (a / 110) * P.h;
  const path = (f: (x: number) => number, x1: number, X: (x: number) => number) => {
    let d = '';
    for (let i = 0; i <= 160; i++) { const x = (x1 * i) / 160; d += `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${yA(clamp(f(x), 0, 110)).toFixed(1)}`; }
    return d;
  };
  const dragPlot = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const f = clamp((p.x - P.x) / P.w, 0, 1);
      if (mode === 'temp') changeBath(f * 100); else changePh(f * 14);
    });
  };

  const MX = 258, MY = 140, MR = 74;
  const BX = 12, BY = 66, BW = 140, BH = 170, WY = 100;
  const TX = 74, TW = 34, TT = 34, TB = 228, TL = 132;
  const bathT = mode === 'ph' ? 37 : bath;
  const cycle = (x: number, y: number, f: number) => {
    if (f < 0.45) { const q = f / 0.45; return <Chain x={x} y={y - 16 - (1 - q) * 22} n={4} kind={kind} op={0.35 + 0.65 * q} />; }
    if (f < 0.8) return <Chain x={x} y={y - 16} n={4} kind={kind} />;
    const q = (f - 0.8) / 0.2;
    return <g opacity={1 - q}><Chain x={x - 9 - q * 12} y={y - 16 - q * 14} n={2} kind={kind} /><Chain x={x + 9 + q * 12} y={y - 16 - q * 14} n={2} kind={kind} /></g>;
  };
  const amp = 0.5 + 2.6 * clamp(s.T / 100, 0, 1), om = 1.5 + s.T / 12;
  const bathScene = (
    <g>
      {/* 水浴烧杯 */}
      <rect x={BX + 3} y={WY} width={BW - 6} height={BY + BH - WY - 3} fill={mix('#D4EEFF', '#FFCBAE', bathT / 100)} />
      {bathT <= 4 && [[20, 92], [38, 95], [108, 93], [126, 90]].map(([x, y], i) => <rect key={i} x={x} y={y} width="13" height="11" rx="2" fill="#F1FAFF" stroke="#7FB6E0" strokeWidth="1.5" transform={`rotate(${i * 17 - 20} ${x + 6} ${y + 5})`} />)}
      {bathT >= 95 && <><Bubbles x={34} w={30} top={WY + 4} bot={BY + BH - 8} n={6} clk={s.clk} /><Bubbles x={128} w={30} top={WY + 4} bot={BY + BH - 8} n={6} clk={s.clk + 0.4} /></>}
      {bathT >= 55 && [36, 124].map((x, i) => <path key={x} d={`M${x},${BY - 4}q7,-8 0,-15t0,-15`} fill="none" stroke="#B8B6C0" strokeWidth="2.5" strokeLinecap="round" opacity={clamp((bathT - 55) / 40, 0.2, 0.9)} transform={`translate(${Math.sin(s.clk * 2 + i) * 2} 0)`} />)}
      <Tube x={TX} top={TT} bot={TB} w={TW} level={TL} fill={enz === 'amylase' ? '#F6F1DE' : '#F7E6EC'}>
        {/* 温度计：玻璃泡插在液体里 */}
        <rect x={TX + 5} y={18} width="6" height={196} rx="3" fill="#fff" stroke={INK} strokeWidth="1.5" />
        <rect x={TX + 6.5} y={206 - clamp(s.T, 0, 100) * 1.6} width="3" height={clamp(s.T, 0, 100) * 1.6 + 8} fill={RED} />
        <circle cx={TX + 8} cy={216} r="5.5" fill={RED} stroke={INK} strokeWidth="1.5" />
      </Tube>
      <path d={`M${BX},${BY}V${BY + BH - 8}Q${BX},${BY + BH} ${BX + 8},${BY + BH}H${BX + BW - 8}Q${BX + BW},${BY + BH} ${BX + BW},${BY + BH - 8}V${BY}`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d={`M${BX - 4},${BY}H${BX + 8}M${BX + BW - 8},${BY}H${BX + BW + 4}`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <g transform="translate(94 14)">
        <rect width="58" height="22" rx="5" fill="#15141A" />
        <text x="29" y="16" fontSize="13" textAnchor="middle" fill="#FFD43B" fontFamily="var(--num)" fontWeight="700">{fmt(s.T, 1)} ℃</text>
      </g>
      <text x={BX + BW / 2} y={BY + BH + 18} fontSize="13" textAnchor="middle" fontWeight="700">{mode === 'ph' ? '水浴保持 37 ℃' : `水浴 ${bath} ℃${bath <= 4 ? '（冰水）' : bath >= 98 ? '（沸水）' : ''}`}</text>
      {mode === 'ph' && (
        <g>
          <rect x={TX - 30} y={TL + 18} width="44" height="20" rx="4" fill="#fff" stroke={VIOLET} strokeWidth="2" />
          <text x={TX - 8} y={TL + 32} fontSize="12" textAnchor="middle" fontWeight="700" fill={VIOLET}>pH {fmt(ph, 1)}</text>
        </g>
      )}
      {mode === 'ph' && s.clk - s.drop < 1 && (
        <g transform={`translate(${TX - 6} ${-4 + (s.clk - s.drop) * 6})`}>
          <rect x="-4" y="0" width="8" height="26" fill="#fff" stroke={INK} strokeWidth="1.5" />
          <ellipse cx="0" cy="-5" rx="7" ry="8" fill={s.dropUp ? VIOLET : ORANGE} stroke={INK} strokeWidth="1.5" />
          <text x="-12" y="16" fontSize="11" textAnchor="end" fontWeight="700" fill={s.dropUp ? VIOLET : ORANGE} {...halo}>{s.dropUp ? 'NaOH' : 'HCl'}</text>
        </g>
      )}
      {/* 放大镜：看酶分子 */}
      <line x1={TX + TW / 2} y1={176} x2={MX - MR + 6} y2={MY + 16} stroke={SOFT} strokeWidth="1.5" strokeDasharray="4 4" />
      <defs><clipPath id="enzyme-lens"><circle cx={MX} cy={MY} r={MR - 2} /></clipPath></defs>
      <circle cx={MX} cy={MY} r={MR} fill="#F7FBFF" />
      <g clipPath="url(#enzyme-lens)">
        <Chain x={MX - 52} y={MY + 4} n={4} kind={kind} op={0.55} />
        <Chain x={MX + 50} y={MY + 8} n={3} kind={kind} op={0.55} />
        {MOL.map(([dx, dy], i) => {
          const u = unfoldOf(s.N, i);
          const x = MX + dx + amp * Math.sin(om * s.clk + i * 1.7), y = MY + dy + amp * Math.cos(om * 0.8 * s.clk + i);
          return <g key={i}>{u < 0.5 ? cycle(x, y, s.cyc[i]) : null}<EnzGlyph x={x} y={y} u={u} fill={E.light} /></g>;
        })}
      </g>
      <circle cx={MX} cy={MY} r={MR} fill="none" stroke={INK} strokeWidth="3" />
      <line x1={MX + MR * 0.71} y1={MY + MR * 0.71} x2={MX + MR * 0.71 + 16} y2={MY + MR * 0.71 + 16} stroke={INK} strokeWidth="7" strokeLinecap="round" />
      <text x={MX} y={MY + MR + 22} fontSize="12" textAnchor="middle" fill={SOFT}>放大看：{E.name}和{E.sub}</text>
    </g>
  );

  const plotTemp = (
    <g className="handle" onPointerDown={dragPlot}>
      <rect x={P.x - 10} y={P.y} width={P.w + 20} height={P.h + 42} fill="transparent" />
      <rect x={P.x} y={P.y} width={P.w} height={P.h} fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x={xT(0)} y={P.y} width={xT(10) - xT(0)} height={P.h} fill="#E3F1FF" />
      <rect x={xT(45)} y={P.y} width={xT(60) - xT(45)} height={P.h} fill="#FFF1EC" />
      <rect x={xT(60)} y={P.y} width={xT(100) - xT(60)} height={P.h} fill="#FDE1DD" />
      <text x={xT(5)} y={P.y + 17} fontSize="12" textAnchor="middle" fontWeight="700" fill={BLUE}>低温</text>
      <text x={xT(5)} y={P.y + 32} fontSize="12" textAnchor="middle" fontWeight="700" fill={BLUE}>抑制</text>
      <text x={xT(80)} y={P.y + 17} fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>高温：很快变性失活</text>
      <text x={xT(80)} y={P.y + 32} fontSize="12" textAnchor="middle" fill={RED}>降温也不能恢复</text>
      {[25, 50, 75, 100].map((v) => <line key={v} x1={P.x} x2={P.x + P.w} y1={yA(v)} y2={yA(v)} stroke={INK} strokeOpacity="0.08" />)}
      {[0, 25, 50, 75, 100].map((v) => <text key={v} x={P.x - 6} y={yA(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      {[0, 20, 40, 60, 80, 100].map((v) => <text key={v} x={xT(v)} y={P.y + P.h + 15} fontSize="11" textAnchor={v === 100 ? 'end' : 'middle'} fill={SOFT}>{v === 100 ? '100 ℃' : v}</text>)}
      <text x={P.x - 6} y={P.y - 6} fontSize="11" textAnchor="end" fill={SOFT}>活性</text>
      <line x1={xT(37)} x2={xT(37)} y1={P.y} y2={P.y + P.h} stroke={GREEN} strokeWidth="1.5" strokeDasharray="4 4" />
      <text x={xT(37) + 4} y={P.y + P.h - 7} fontSize="12" fontWeight="700" fill={GREEN} {...halo}>最适 37 ℃</text>
      {s.N < 0.995 && <path d={path((x) => (tAct(x) * phAct(E, ph)) / 100, 100, xT)} fill="none" stroke="#B8B6C0" strokeWidth="2.5" strokeDasharray="6 5" />}
      <path d={path((x) => (s.N * tAct(x) * phAct(E, ph)) / 100, 100, xT)} fill="none" stroke={dead ? RED : ORANGE} strokeWidth={dead ? 3 : 4} strokeDasharray={dead ? '7 5' : undefined} strokeLinejoin="round" />
      {s.N < 0.995 && (
        <g>
          <line x1={xT(64)} x2={xT(70)} y1={P.y + 50} y2={P.y + 50} stroke={dead ? RED : ORANGE} strokeWidth="3" />
          <text x={xT(71)} y={P.y + 54} fontSize="12">这份酶现在（结构完好 {pct(s.N)}）</text>
          <line x1={xT(64)} x2={xT(70)} y1={P.y + 68} y2={P.y + 68} stroke="#B8B6C0" strokeWidth="2.5" strokeDasharray="4 3" />
          <text x={xT(71)} y={P.y + 72} fontSize="12" fill={SOFT}>新鲜的酶</text>
        </g>
      )}
      <line x1={xT(s.T)} x2={xT(s.T)} y1={yA(actNow)} y2={P.y + P.h} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
      <circle cx={xT(s.T)} cy={yA(actNow)} r="8" fill={dead ? '#D3D1DA' : YELLOW} stroke={INK} strokeWidth="3" />
      <g transform={`translate(${clamp(xT(bath), P.x + 36, P.x + P.w - 36)} ${P.y + P.h + 21})`}>
        <line x1={xT(bath) - clamp(xT(bath), P.x + 36, P.x + P.w - 36)} y1="-21" x2={xT(bath) - clamp(xT(bath), P.x + 36, P.x + P.w - 36)} y2="0" stroke={ORANGE} strokeWidth="2" />
        <rect x="-36" y="0" width="72" height="19" rx="4" fill={ORANGE} stroke={INK} strokeWidth="1.5" />
        <text x="0" y="14" fontSize="12" textAnchor="middle" fill="#fff" fontWeight="700">水浴 {bath} ℃</text>
      </g>
    </g>
  );

  const others = (Object.keys(ENZ) as EnzKey[]).filter((k) => k !== enz);
  const plotPh = (
    <g className="handle" onPointerDown={dragPlot}>
      <rect x={P.x - 10} y={P.y} width={P.w + 20} height={P.h + 42} fill="transparent" />
      <rect x={P.x} y={P.y} width={P.w} height={P.h} fill="#fff" stroke={INK} strokeWidth="2.5" />
      {E.lo > 0 && <rect x={xP(0)} y={P.y} width={xP(E.lo) - xP(0)} height={P.h} fill="#FDE1DD" />}
      <rect x={xP(E.hi)} y={P.y} width={xP(14) - xP(E.hi)} height={P.h} fill="#FDE1DD" />
      {E.lo > 0 && <text x={xP(E.lo / 2)} y={P.y + 17} fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>过酸：变性失活</text>}
      <text x={xP((E.hi + 14) / 2)} y={P.y + 17} fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>过碱：变性失活</text>
      {[25, 50, 75, 100].map((v) => <line key={v} x1={P.x} x2={P.x + P.w} y1={yA(v)} y2={yA(v)} stroke={INK} strokeOpacity="0.08" />)}
      {[0, 25, 50, 75, 100].map((v) => <text key={v} x={P.x - 6} y={yA(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      {[0, 2, 4, 6, 8, 10, 12, 14].map((v) => <text key={v} x={xP(v)} y={P.y + P.h + 15} fontSize="11" textAnchor={v === 14 ? 'end' : 'middle'} fill={SOFT}>{v === 14 ? 'pH 14' : v}</text>)}
      <text x={P.x - 6} y={P.y - 6} fontSize="11" textAnchor="end" fill={SOFT}>活性</text>
      {([[1.5, '胃液 1.5', 'middle'], [6.8, '口腔 6.8', 'end'], [8, '小肠 8', 'start']] as [number, string, 'middle' | 'end' | 'start'][]).map(([v, t, a]) => (
        <g key={t}>
          <line x1={xP(v)} x2={xP(v)} y1={P.y + 40} y2={P.y + P.h} stroke={SOFT} strokeWidth="1.2" strokeDasharray="3 4" />
          <text x={xP(v) + (a === 'end' ? -3 : a === 'start' ? 3 : 0)} y={P.y + P.h - 7} fontSize="12" textAnchor={a} fill={SOFT} fontWeight="700" {...halo}>{t}</text>
        </g>
      ))}
      {others.map((k) => <path key={k} d={path((x) => (tAct(s.T) * phAct(ENZ[k], x)) / 100, 14, xP)} fill="none" stroke={ENZ[k].color} strokeOpacity="0.35" strokeWidth="2.5" strokeDasharray="6 5" />)}
      {others.map((k) => <text key={k} x={xP(ENZ[k].opt) + (ENZ[k].opt < 4 ? 14 : -14)} y={yA(96) + 4} fontSize="12" textAnchor={ENZ[k].opt < 4 ? 'start' : 'end'} fill={ENZ[k].color} opacity="0.7" {...halo}>{ENZ[k].name}（新鲜）</text>)}
      {s.N < 0.995 && <path d={path((x) => (tAct(s.T) * phAct(E, x)) / 100, 14, xP)} fill="none" stroke="#B8B6C0" strokeWidth="2.5" strokeDasharray="6 5" />}
      <path d={path((x) => (s.N * tAct(s.T) * phAct(E, x)) / 100, 14, xP)} fill="none" stroke={dead ? RED : E.color} strokeWidth={dead ? 3 : 4} strokeDasharray={dead ? '7 5' : undefined} strokeLinejoin="round" />
      <text x={xP(E.opt) + (E.opt < 4 ? 14 : -14)} y={yA(Math.max(8, s.N * 100 * tAct(s.T) / 100)) - 10} fontSize="13" fontWeight="700" textAnchor={E.opt < 4 ? 'start' : 'end'} fill={dead ? RED : E.color} {...halo}>{E.name}{s.N < 0.995 ? `（结构完好 ${pct(s.N)}）` : ''}</text>
      <line x1={xP(ph)} x2={xP(ph)} y1={yA(actNow)} y2={P.y + P.h} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
      <circle cx={xP(ph)} cy={yA(actNow)} r="8" fill={dead ? '#D3D1DA' : YELLOW} stroke={INK} strokeWidth="3" />
      <g transform={`translate(${clamp(xP(ph), P.x + 32, P.x + P.w - 32)} ${P.y + P.h + 21})`}>
        <line x1={xP(ph) - clamp(xP(ph), P.x + 32, P.x + P.w - 32)} y1="-21" x2={xP(ph) - clamp(xP(ph), P.x + 32, P.x + P.w - 32)} y2="0" stroke={VIOLET} strokeWidth="2" />
        <rect x="-32" y="0" width="64" height="19" rx="4" fill={VIOLET} stroke={INK} strokeWidth="1.5" />
        <text x="0" y="14" fontSize="12" textAnchor="middle" fill="#fff" fontWeight="700">pH {fmt(ph, 1)}</text>
      </g>
    </g>
  );

  // 下排：状态卡、随时间变化的曲线、对比记录
  const hud = (
    <g transform="translate(10 262)">
      <rect width="242" height="190" rx="6" fill={INK} />
      <text x="12" y="24" fontSize="13" fill="#fff" fontWeight="700">{E.name} + {E.sub}溶液</text>
      <text x="12" y="48" fontSize="12" fill="#D9D6E0">水浴 {bathT} ℃ · 试管内 <tspan fontFamily="var(--num)" fontWeight="700" fill="#FFD43B">{fmt(s.T, 1)} ℃</tspan></text>
      <text x="12" y="68" fontSize="12" fill="#D9D6E0">pH {fmt(ph, 1)} · 已保温 {fmt(s.t, 1)} min</text>
      <text x="12" y="94" fontSize="12" fill="#D9D6E0">结构完好的酶分子</text>
      <text x="230" y="94" fontSize="14" textAnchor="end" fill="#9FE3C8" fontFamily="var(--num)" fontWeight="700">{pct(s.N)}</text>
      <rect x="12" y="102" width="218" height="10" rx="3" fill="#5A3B3B" />
      <rect x="12" y="102" width={218 * s.N} height="10" rx="3" fill={GREEN} />
      <text x="12" y="146" fontSize="13" fill="#fff">相对活性</text>
      <text x="230" y="148" fontSize="30" textAnchor="end" fill="#FFD43B" fontFamily="var(--num)" fontWeight="700">{fmt(actNow, 0)}</text>
      <text x="12" y="176" fontSize="13" fill={stateCol} fontWeight="700">{stateText}</text>
    </g>
  );
  const HC = { x: 262, y: 262, w: 270, h: 190 };
  const g0 = HC.x + 34, g1 = HC.x + HC.w - 36, gt = HC.y + 34, gb = HC.y + HC.h - 28;
  const t0 = Math.max(0, s.t - 30);
  const gX = (t: number) => g0 + ((t - t0) / 30) * (g1 - g0);
  const gY = (v: number) => gb - (clamp(v, 0, 100) / 100) * (gb - gt);
  const hpts = s.hist.filter((p) => p.t >= t0);
  const other = (p: Pt) => (mode === 'temp' ? p.T : (p.p / 14) * 100);
  const history = (
    <g>
      <rect x={HC.x} y={HC.y} width={HC.w} height={HC.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={HC.x + 10} y={HC.y + 19} fontSize="12" fontWeight="700">随时间的变化</text>
      <text x={HC.x + 108} y={HC.y + 19} fontSize="12" fontWeight="700" fill={BLUE}>━ 活性</text>
      <text x={HC.x + 170} y={HC.y + 19} fontSize="12" fontWeight="700" fill={mode === 'temp' ? ORANGE : VIOLET}>━ {mode === 'temp' ? '试管温度' : 'pH'}</text>
      <path d={`M${g0},${gt - 4}V${gb}H${g1}V${gt - 4}`} fill="none" stroke={INK} strokeWidth="1.5" />
      <line x1={g0} x2={g1} y1={gY(mode === 'temp' ? 37 : (E.opt / 14) * 100)} y2={gY(mode === 'temp' ? 37 : (E.opt / 14) * 100)} stroke={mode === 'temp' ? ORANGE : VIOLET} strokeOpacity="0.4" strokeDasharray="3 4" />
      {[0, 100].map((v) => <text key={`a${v}`} x={g0 - 4} y={gY(v) + 4} fontSize="11" textAnchor="end" fill={BLUE}>{v}</text>)}
      {[0, 100].map((v) => <text key={`b${v}`} x={g1 + 4} y={gY(v) + 4} fontSize="11" fill={mode === 'temp' ? ORANGE : VIOLET}>{mode === 'temp' ? `${v}℃` : v === 0 ? '0' : '14'}</text>)}
      <text x={g0} y={gb + 16} fontSize="11" textAnchor="middle" fill={SOFT}>{fmt(t0, 0)}</text>
      <text x={g1} y={gb + 16} fontSize="11" textAnchor="end" fill={SOFT}>{fmt(t0 + 30, 0)} min</text>
      {hpts.length > 1 && <path d={hpts.map((p, i) => `${i ? 'L' : 'M'}${gX(p.t).toFixed(1)} ${gY(other(p)).toFixed(1)}`).join('')} fill="none" stroke={mode === 'temp' ? ORANGE : VIOLET} strokeWidth="2.5" strokeLinejoin="round" />}
      {hpts.length > 1 && <path d={hpts.map((p, i) => `${i ? 'L' : 'M'}${gX(p.t).toFixed(1)} ${gY(p.a).toFixed(1)}`).join('')} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
      {hpts.length <= 1 && <text x={(g0 + g1) / 2} y={(gt + gb) / 2} fontSize="12" textAnchor="middle" fill={SOFT}>改变{mode === 'temp' ? '温度' : 'pH'}后开始记录</text>}
    </g>
  );
  const RT = { x: 542, y: 262, w: 266, h: 190 };
  const rows = recs.slice(-5);
  const records = (
    <g>
      <rect x={RT.x} y={RT.y} width={RT.w} height={RT.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={RT.x + 10} y={RT.y + 19} fontSize="12" fontWeight="700">对比记录：回到最适条件后再测活性</text>
      {['经历', '之后活性', '结论'].map((t, i) => <text key={t} x={RT.x + [12, 146, 200][i]} y={RT.y + 40} fontSize="12" fill={SOFT}>{t}</text>)}
      <line x1={RT.x + 8} x2={RT.x + RT.w - 8} y1={RT.y + 46} y2={RT.y + 46} stroke={INK} strokeOpacity="0.25" />
      {rows.length === 0 && wrap(mode === 'ph' ? '把 pH 调得很酸或很碱，再调回最适 pH，结果会记在这里。也可以只偏离一点点试试。' : '把水浴调到 0 ℃ 或 60 ℃ 以上，再调回 37 ℃，结果会记在这里。', 18).map((l, i) => <text key={i} x={RT.x + 12} y={RT.y + 70 + i * 18} fontSize="12" fill={SOFT}>{l}</text>)}
      {rows.map((r, i) => {
        const ok = recovered(r), lost = lostAll(r);
        const label = r.kind === 'cold' ? `先冷到 ${fmt(r.ext, 0)} ℃` : r.kind === 'hot' ? `先热到 ${fmt(r.ext, 0)} ℃` : `pH 先${r.kind === 'acid' ? '降' : '升'}到 ${fmt(r.ext, 1)}`;
        return (
          <g key={i} transform={`translate(${RT.x} ${RT.y + 66 + i * 24})`}>
            <circle cx="15" cy="-4" r="4.5" fill={ENZ[r.enz].color} stroke={INK} strokeWidth="1.2" />
            <text x="24" y="0" fontSize="12">{label}</text>
            <text x="146" y="0" fontSize="14" fontFamily="var(--num)" fontWeight="700">{fmt(r.after, 0)}</text>
            <text x="200" y="0" fontSize="13" fontWeight="700" fill={ok ? GREEN : lost ? RED : ORANGE}>{ok ? '恢复' : lost ? '永久失活' : '部分失活'}</text>
          </g>
        );
      })}
      <circle cx={RT.x + 16} cy={RT.y + RT.h - 14} r="4.5" fill={BLUE} stroke={INK} strokeWidth="1.2" />
      <text x={RT.x + 24} y={RT.y + RT.h - 10} fontSize="11" fill={SOFT}>唾液淀粉酶</text>
      <circle cx={RT.x + 100} cy={RT.y + RT.h - 14} r="4.5" fill={ORANGE} stroke={INK} strokeWidth="1.2" />
      <text x={RT.x + 108} y={RT.y + RT.h - 10} fontSize="11" fill={SOFT}>胃蛋白酶</text>
    </g>
  );
  const plotTitle = mode === 'temp' ? `${E.name}：活性—温度曲线（pH ${fmt(ph, 1)}）` : `活性—pH 曲线（37 ℃ 水浴）`;

  /* ======================= 画面：浓度 ======================= */
  const theta = sub / (KM + sub);
  const vNow = vOf(sub, amt);
  const nE = 3 * amt, nS = Math.min(S_POS.length, Math.round(sub * 3.2)), nB = Math.min(Math.round(nE * theta), nS);
  const CP = { x: 392, y: 34, w: 404, h: 196 };
  const cX = (v: number) => CP.x + (v / 10) * CP.w;
  const cY = (v: number) => CP.y + CP.h - (v / 26) * CP.h;
  const dragSub = (e: React.PointerEvent) => {
    sfx.tap();
    const from = sub;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      setSub(clamp(Math.round(((p.x - CP.x) / CP.w) * 50) / 5, 0, 10));
    }, () => setConcLast({ what: 'sub', from }));
  };
  const ccx = 176, ccy = 196, ccr = 148;
  const concScene = (
    <g>
      <text x={ccx} y={30} fontSize="13" textAnchor="middle" fontWeight="700">放大：唾液淀粉酶分子和淀粉分子</text>
      <defs><clipPath id="enzyme-conc"><circle cx={ccx} cy={ccy} r={ccr - 2} /></clipPath></defs>
      <circle cx={ccx} cy={ccy} r={ccr} fill="#F7FBFF" />
      <g clipPath="url(#enzyme-conc)">
        {S_POS.slice(0, Math.max(0, nS - nB)).map(([x, y], i) => <Chain key={i} x={ccx + x} y={ccy + y} n={3} kind="starch" />)}
        {E_POS.slice(0, nE).map(([x, y], i) => (
          <g key={i}>
            {i < nB && <Chain x={ccx + x} y={ccy + y - 16} n={3} kind="starch" />}
            <EnzGlyph x={ccx + x} y={ccy + y} u={0} fill={i < nB ? '#7FA4FF' : '#C9D8FF'} r={14} />
          </g>
        ))}
      </g>
      <circle cx={ccx} cy={ccy} r={ccr} fill="none" stroke={INK} strokeWidth="3" />
      <g transform="translate(14 358)">
        <rect width="324" height="94" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13">正在工作（活性部位被占用）的酶：<tspan fontWeight="700" fill={BLUE}>{nB} / {nE}</tspan> 个</text>
        <text x="12" y="48" fontSize="13">反应速率 v = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="15">{fmt(vNow, 1)}</tspan> μmol/min（最大 {V1 * amt}）</text>
        <text x="12" y="74" fontSize="13" fontWeight="700" fill={theta < 0.8 ? BLUE : ORANGE}>此时限制速率的是：{theta < 0.8 ? '底物浓度' : '酶的数量（酶浓度）'}</text>
      </g>
    </g>
  );
  const concPlot = (
    <g>
      <text x={CP.x} y={22} fontSize="13" fontWeight="700">反应速率—底物浓度（37 ℃、pH 6.8）</text>
      <rect x={CP.x} y={CP.y} width={CP.w} height={CP.h} fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x={cX(0)} y={CP.y} width={cX(4) - cX(0)} height={CP.h} fill="#EEF4FF" />
      <rect x={cX(4)} y={CP.y} width={cX(10) - cX(4)} height={CP.h} fill="#FFF5E6" />
      {[6, 12, 18, 24].map((v) => <line key={v} x1={CP.x} x2={CP.x + CP.w} y1={cY(v)} y2={cY(v)} stroke={INK} strokeOpacity="0.08" />)}
      {[0, 6, 12, 18, 24].map((v) => <text key={v} x={CP.x - 6} y={cY(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      {[0, 2, 4, 6, 8, 10].map((v) => <text key={v} x={cX(v)} y={CP.y + CP.h + 15} fontSize="11" textAnchor="middle" fill={SOFT}>{v}</text>)}
      <text x={CP.x + CP.w / 2} y={CP.y + CP.h + 32} fontSize="12" textAnchor="middle" fill={SOFT}>底物（淀粉）浓度 / (mmol·L⁻¹)</text>
      <text x={CP.x - 34} y={CP.y + CP.h / 2} fontSize="12" textAnchor="middle" fill={SOFT} transform={`rotate(-90 ${CP.x - 34} ${CP.y + CP.h / 2})`}>速率 / (μmol·min⁻¹)</text>
      <text x={cX(1.3)} y={CP.y + CP.h - 8} fontSize="12" fontWeight="700" fill={BLUE} {...halo}>底物浓度限制</text>
      <text x={cX(4) + 10} y={CP.y + CP.h - 8} fontSize="12" fontWeight="700" fill={ORANGE} {...halo}>酶的数量限制</text>
      {[1, 2, 3, 4].map((k) => {
        let d = '';
        for (let i = 0; i <= 100; i++) { const x = i / 10; d += `${i ? 'L' : 'M'}${cX(x).toFixed(1)} ${cY(vOf(x, k)).toFixed(1)}`; }
        const on = k === amt;
        return (
          <g key={k}>
            <path d={d} fill="none" stroke={E_COL[k - 1]} strokeWidth={on ? 4 : 2} strokeOpacity={on ? 1 : 0.45} strokeDasharray={on ? undefined : '6 4'} />
            <text x={CP.x + CP.w - 6} y={cY(vOf(10, k)) - 7} fontSize="12" textAnchor="end" fontWeight={on ? 700 : 400} fill={E_COL[k - 1]} opacity={on ? 1 : 0.7} {...halo}>酶 {k} 份</text>
          </g>
        );
      })}
      <line x1={CP.x} x2={CP.x + CP.w} y1={cY(V1 * amt)} y2={cY(V1 * amt)} stroke={E_COL[amt - 1]} strokeWidth="1.5" strokeDasharray="3 4" />
      <text x={CP.x + 6} y={cY(V1 * amt) - 5} fontSize="12" fill={E_COL[amt - 1]} {...halo}>最大速率 {V1 * amt}</text>
      <line x1={cX(sub)} x2={cX(sub)} y1={cY(vNow)} y2={CP.y + CP.h} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
      <g className="handle" onPointerDown={dragSub}>
        <circle cx={cX(sub)} cy={cY(vNow)} r="22" fill="transparent" />
        <circle cx={cX(sub)} cy={cY(vNow)} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
      </g>
      <text x={cX(sub) + (sub > 7 ? -14 : 14)} y={cY(vNow) + (vNow > 20 ? 20 : -12)} fontSize="13" fontWeight="700" textAnchor={sub > 7 ? 'end' : 'start'} pointerEvents="none" {...halo}>({fmt(sub, 1)}, {fmt(vNow, 1)})</text>
    </g>
  );
  const MB = { x: 392, y: 284, w: 404, h: 168 };
  const concBars = (
    <g>
      <rect x={MB.x} y={MB.y} width={MB.w} height={MB.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={MB.x + 10} y={MB.y + 19} fontSize="12" fontWeight="700">底物浓度 {fmt(sub, 1)} mmol/L 时：速率与酶量成正比</text>
      <line x1={MB.x + 24} x2={MB.x + MB.w - 16} y1={MB.y + MB.h - 26} y2={MB.y + MB.h - 26} stroke={INK} strokeWidth="1.5" />
      {[1, 2, 3, 4].map((k) => {
        const v = vOf(sub, k), bh = (v / 24) * 96, x = MB.x + 48 + (k - 1) * 92;
        return (
          <g key={k}>
            <rect x={x} y={MB.y + MB.h - 26 - bh} width="52" height={bh} rx="2" fill={E_COL[k - 1]} fillOpacity={k === amt ? 1 : 0.35} stroke={INK} strokeWidth={k === amt ? 2.5 : 1.5} />
            <text x={x + 26} y={MB.y + MB.h - 32 - bh} fontSize="13" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{fmt(v, 1)}</text>
            <text x={x + 26} y={MB.y + MB.h - 9} fontSize="12" textAnchor="middle" fontWeight={k === amt ? 700 : 400}>酶 {k} 份</text>
          </g>
        );
      })}
    </g>
  );

  /* ======================= 画面：高效性 ======================= */
  const ef = eff.current;
  const contam = contaminated(ef);
  const effTubes = (
    <g>
      <text x="14" y="26" fontSize="14" fontWeight="900">比较过氧化氢在不同条件下的分解：每支试管装 2 mL 质量分数 3% 的 H₂O₂</text>
      <rect x="22" y="262" width="430" height="14" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      {/* 2 号的水浴烧杯 */}
      <rect x="134" y="212" width="82" height="102" fill={mix('#E1F1FF', '#FFCFB6', (ef.T2 - 25) / 65)} />
      {ef.on[1] && <Bubbles x={175} w={70} top={216} bot={308} n={ef.T2 > 80 ? 5 : 0} clk={ef.t} />}
      {ef.on[1] && ef.T2 > 60 && [150, 200].map((x, i) => <path key={x} d={`M${x},196q6,-7 0,-13t0,-13`} fill="none" stroke="#B8B6C0" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" transform={`translate(${Math.sin(ef.t * 2 + i) * 2} 0)`} />)}
      {EFF_X.map((x, i) => {
        const r = effRate(ef, i);
        const nb = Math.round(clamp(r * 9, 0, 16));
        const foam = r > 0.5 ? clamp(r / 2.6, 0, 1) * 40 : 0;
        const liq = i === 2 && ef.on[2] ? '#F7EFD2' : i === 3 && ef.on[3] ? '#F6E7DF' : '#F2F8FF';
        const moving = ef.act && ef.act.i === 1 && i === 1 ? ef.act.k : 1;
        const dy = i === 1 && !ef.on[1] ? -30 * (1 - (ef.act && ef.act.i === 1 ? moving : 0)) : 0;
        return (
          <g key={i} transform={`translate(0 ${dy})`}>
            <Tube x={x} top={104} bot={300} w={36} level={226} fill={liq}>
              <Bubbles x={x} w={36} top={230} bot={292} n={nb} clk={ef.t + i} r={i === 3 ? 2.4 : 1.6} />
              {foam > 0 && <path d={`M${x - 16},226V${226 - foam}q4,-6 8,0q4,-6 8,0q4,-6 8,0q4,-6 8,0V226Z`} fill="#FFFFFF" stroke={INK} strokeWidth="1.2" />}
            </Tube>
          </g>
        );
      })}
      <path d="M134,206V314H216V206" fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {EFF_X.map((x, i) => (
        <g key={i}>
          <text x={x} y={330} fontSize="13" textAnchor="middle" fontWeight="900" fill={TUBE_C[i]}>{i + 1} 号</text>
          <text x={x} y={346} fontSize="12" textAnchor="middle" fill={SOFT}>{['常温', ef.on[1] ? `水浴 ${fmt(ef.T2, 0)} ℃` : '待加热', ef.on[2] ? 'FeCl₃ 2 滴' : '待滴加', ef.on[3] ? `${boiled ? '煮过的' : ''}研磨液 2 滴` : '待滴加'][i]}</text>
        </g>
      ))}
      {ef.act && ef.act.i !== 1 && (() => {
        const x = EFF_X[ef.act.i], k = ef.act.k;
        return (
          <g>
            <g transform={`translate(${x} ${44 + Math.min(k, 0.4) * 50})`}>
              <rect x="-4" y="0" width="8" height="36" fill="#fff" stroke={INK} strokeWidth="1.5" />
              <ellipse cx="0" cy="-7" rx="8" ry="9" fill={ef.act.i === 2 ? '#C9822B' : '#9C3B2E'} stroke={INK} strokeWidth="1.5" />
            </g>
            {k > 0.4 && k < 0.62 && <circle cx={x} cy={84 + ((k - 0.4) / 0.22) * 138} r="4" fill={ef.act.i === 2 ? '#C9822B' : '#9C3B2E'} stroke={INK} strokeWidth="1" />}
          </g>
        );
      })()}
      {ef.probe >= 0 && [2, 3].map((i) => {
        const x = EFF_X[i], y = 36 + Math.min(1, ef.probe) * 92;
        const f = 1 - Math.exp(-ef.o2[i] / 6);
        const lit = ef.probe >= 1 && ef.res !== null && ef.res[i - 2].startsWith('复燃');
        return (
          <g key={i}>
            <line x1={x + 4} y1={y - 78} x2={x} y2={y} stroke="#8A5A36" strokeWidth="3" strokeLinecap="round" />
            <circle cx={x} cy={y} r={ef.probe >= 1 ? 3 + f * 4 : 3} fill={ef.probe >= 1 ? mix('#FF8A3D', '#FFE45C', f) : '#FF6A2B'} stroke={INK} strokeWidth="1" />
            {lit && <path d={`M${x},${y - 2}q-8,-10 0,-${14 + f * 10}q8,10 0,${14 + f * 10}z`} fill="#FFB020" stroke={ORANGE} strokeWidth="1.5" />}
          </g>
        );
      })}
      {contam && <text x="280" y="96" fontSize="12" textAnchor="middle" fontWeight="700" fill={RED} {...halo}>滴管带进了过氧化氢酶！</text>}
      {/* 结果表 */}
      <g transform="translate(12 356)">
        {['试管', '处理', '气泡（最多时）', '带火星的卫生香'].map((t, i) => <text key={t} x={[8, 52, 220, 340][i]} y="14" fontSize="12" fill={SOFT}>{t}</text>)}
        <line x1="4" x2="500" y1="20" y2="20" stroke={INK} strokeOpacity="0.25" />
        {[0, 1, 2, 3].map((i) => (
          <g key={i} transform={`translate(0 ${36 + i * 18})`} fontSize="12">
            <text x="8" fontWeight="700" fill={TUBE_C[i]}>{i + 1} 号</text>
            <text x="52">{['常温，不处理（对照）', '90 ℃ 左右水浴加热', '滴入 2 滴 3.5% FeCl₃ 溶液', `滴入 2 滴 20% ${boiled ? '煮过的' : '新鲜'}肝脏研磨液`][i]}</text>
            <text x="220" fontWeight="700">{i === 0 || ef.on[i] ? `${bubbleWord(ef.peak[i])}${ef.h[i] < 0.05 ? '，已反应完' : ''}` : '—'}</text>
            <text x="340" fontWeight="700" fill={ef.res && i >= 2 && ef.res[i - 2].startsWith('复燃') ? ORANGE : INK}>{ef.res && i >= 2 ? ef.res[i - 2] : '—'}</text>
          </g>
        ))}
      </g>
    </g>
  );
  const OC = { x: 540, y: 10, w: 268, h: 216 };
  const tMaxE = Math.max(60, Math.ceil(ef.t / 30) * 30);
  const oX = (t: number) => OC.x + 34 + (t / tMaxE) * (OC.w - 48);
  const oY = (v: number) => OC.y + OC.h - 42 - (v / O2MAX) * (OC.h - 76);
  const effChart = (
    <g>
      <rect x={OC.x} y={OC.y} width={OC.w} height={OC.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={OC.x + 10} y={OC.y + 19} fontSize="12" fontWeight="700">产生的 O₂（mL）随时间变化</text>
      <path d={`M${oX(0)},${OC.y + 30}V${oY(0)}H${OC.x + OC.w - 10}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 10, 20].map((v) => <text key={v} x={oX(0) - 5} y={oY(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      <text x={oX(0)} y={oY(0) + 15} fontSize="11" textAnchor="middle" fill={SOFT}>0</text>
      <text x={OC.x + OC.w - 10} y={oY(0) + 15} fontSize="11" textAnchor="end" fill={SOFT}>{tMaxE} s</text>
      {[0, 1, 2, 3].map((i) => ef.hist.length > 1 && <path key={i} d={ef.hist.map((p, j) => `${j ? 'L' : 'M'}${oX(p[0]).toFixed(1)} ${oY(p[i + 1]).toFixed(1)}`).join('') + `L${oX(ef.t).toFixed(1)} ${oY(ef.o2[i]).toFixed(1)}`} fill="none" stroke={TUBE_C[i]} strokeWidth="2.5" strokeLinejoin="round" />)}
      {[0, 1, 2, 3].map((i) => <text key={i} x={OC.x + 20 + i * 62} y={OC.y + OC.h - 10} fontSize="12" fontWeight="700" fill={TUBE_C[i]}>{i + 1} 号 {fmt(ef.o2[i], 1)}</text>)}
    </g>
  );
  const EA = { x: 540, y: 236, w: 268, h: 216 };
  const hump = (pk: number) => `M${EA.x + 22},${EA.y + 112}H${EA.x + 80}C${EA.x + 108},${EA.y + 112} ${EA.x + 112},${pk} ${EA.x + 136},${pk}C${EA.x + 160},${pk} ${EA.x + 166},${EA.y + 170} ${EA.x + 196},${EA.y + 170}H${EA.x + 256}`;
  const PK = [EA.y + 40, EA.y + 76, EA.y + 100];
  const energy = (
    <g>
      <rect x={EA.x} y={EA.y} width={EA.w} height={EA.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={EA.x + 10} y={EA.y + 19} fontSize="12" fontWeight="700">活化能：催化剂把「门槛」降低了多少</text>
      <path d={`M${EA.x + 16},${EA.y + 30}V${EA.y + 186}H${EA.x + 258}`} fill="none" stroke={INK} strokeWidth="1.5" />
      <text x={EA.x + 20} y={EA.y + 40} fontSize="11" fill={SOFT}>能量</text>
      <text x={EA.x + 258} y={EA.y + 200} fontSize="11" textAnchor="end" fill={SOFT}>反应过程 →</text>
      {['#9A97A3', '#C9822B', GREEN].map((c, i) => <path key={c} d={hump(PK[i])} fill="none" stroke={c} strokeWidth={3} opacity={i === 0 || ef.on[i + 1] ? 1 : 0.3} />)}
      <line x1={EA.x + 80} x2={EA.x + 150} y1={EA.y + 112} y2={EA.y + 112} stroke={INK} strokeDasharray="3 3" strokeWidth="1" />
      {[0, 2].map((i) => (
        <g key={i} stroke={i ? GREEN : '#9A97A3'} strokeWidth="2">
          <line x1={EA.x + 130 + i * 6} x2={EA.x + 130 + i * 6} y1={EA.y + 110} y2={PK[i] + 3} />
          <path d={`M${EA.x + 126 + i * 6},${PK[i] + 9}l4,-7l4,7`} fill="none" />
        </g>
      ))}
      <text x={EA.x + 30} y={EA.y + 130} fontSize="12" fontWeight="700">H₂O₂</text>
      <text x={EA.x + 254} y={EA.y + 162} fontSize="12" textAnchor="end" fontWeight="700">H₂O + O₂</text>
      {[['无催化剂', '#9A97A3'], ['加 Fe³⁺', '#C9822B'], ['加过氧化氢酶', GREEN]].map(([t, c], i) => (
        <g key={t} transform={`translate(${EA.x + 172} ${EA.y + 42 + i * 18})`}>
          <rect width="14" height="5" y="-5" rx="2" fill={c} />
          <text x="18" y="0" fontSize="11" fill={c} fontWeight="700">{t}</text>
        </g>
      ))}
      <text x={EA.x + 14} y={EA.y + EA.h - 8} fontSize="11" fill={SOFT}>酶降低活化能更显著；加热只是让分子获得能量</text>
    </g>
  );

  /* ======================= 画面：专一性 ======================= */
  const sk = spec.k;
  const specLevel = spec.step === 0 ? 240 : spec.step === 1 ? 240 - 44 * sk : spec.step === 2 ? 196 : spec.step === 3 && spec.det === 'fehling' ? 196 - 44 * clamp(sk / 0.2, 0, 1) : spec.det === 'fehling' ? 152 : 190;
  const heat = spec.det === 'fehling' && spec.step >= 3 ? clamp((spec.step === 4 ? 1 : (sk - 0.2) / 0.8), 0, 1) : 0;
  const specCol = (i: number) => {
    const base = i === 0 ? '#F2F0E6' : '#F3F8FF';
    if (spec.step < 3 || (spec.step === 3 && sk < 0.12)) return base;
    if (spec.det === 'iodine') return mix(base, IODINE, spec.step === 4 ? 1 : clamp((sk - 0.12) / 0.5, 0, 1));
    return i === 0 ? mix(FEHLING, BRICK, heat) : FEHLING;
  };
  const inBath = spec.step === 2 || (spec.step >= 3 && spec.det === 'fehling' && (spec.step === 4 || sk > 0.2));
  const specBathT = spec.step === 2 ? 37 : 60;
  const specScene = (
    <g>
      <text x="14" y="26" fontSize="14" fontWeight="900">淀粉酶对淀粉和蔗糖的水解作用（验证专一性）</text>
      {!inBath && <rect x="40" y="262" width="222" height="14" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />}
      {inBath && <rect x="50" y="200" width="202" height="112" fill={mix('#D4EEFF', '#FFCBAE', specBathT / 100)} />}
      {[96, 206].map((x, i) => (
        <Tube key={x} x={x} top={110} bot={292} w={40} level={specLevel} fill={specCol(i)}>
          {spec.det === 'fehling' && i === 0 && heat > 0.3 && <rect x={x - 16} y={276} width="32" height={10 * heat} fill={BRICK} opacity="0.9" />}
        </Tube>
      ))}
      {inBath && <path d="M48,190V314H254V190" fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />}
      {inBath && <text x="151" y="330" fontSize="12" textAnchor="middle" fontWeight="700" fill={ORANGE}>{spec.step === 2 ? '37 ℃ 水浴，保温 5 min' : '50~65 ℃ 水浴，加热约 2 min'}</text>}
      {[96, 206].map((x, i) => (
        <g key={x}>
          <text x={x} y={inBath ? 348 : 300} fontSize="13" textAnchor="middle" fontWeight="900">{i + 1} 号</text>
          <text x={x} y={inBath ? 364 : 316} fontSize="12" textAnchor="middle" fill={SOFT}>{i === 0 ? '可溶性淀粉溶液' : '蔗糖溶液'}</text>
        </g>
      ))}
      {spec.step === 1 && sk < 1 && [96, 206].map((x) => <g key={x} transform={`translate(${x} ${60 + sk * 20})`}><path d="M-6,0L6,0L3,30H-3Z" fill="#EAF2FF" stroke={INK} strokeWidth="1.5" /><text x="10" y="8" fontSize="11" fill={SOFT}>淀粉酶</text></g>)}
      {spec.step === 3 && sk < 0.25 && [96, 206].map((x) => <circle key={x} cx={x} cy={70 + (sk / 0.25) * 100} r="5" fill={spec.det === 'fehling' ? FEHLING : IODINE} stroke={INK} strokeWidth="1.2" />)}
      {/* 放大：活性部位与底物 */}
      <g transform="translate(290 40)">
        <rect width="232" height="270" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="116" y="22" fontSize="12" textAnchor="middle" fontWeight="700">放大：淀粉酶的活性部位</text>
        <line x1="116" x2="116" y1="34" y2="232" stroke={INK} strokeOpacity="0.15" strokeDasharray="4 4" />
        <text x="58" y="46" fontSize="12" textAnchor="middle" fill={SOFT}>1 号：淀粉</text>
        <text x="174" y="46" fontSize="12" textAnchor="middle" fill={SOFT}>2 号：蔗糖</text>
        {(() => {
          const q = spec.step < 2 ? 0 : spec.step === 2 ? frac(sk * 3) : 1;
          const cut = spec.step > 2 || (spec.step === 2 && q > 0.6);
          return (
            <g>
              {!cut && <Chain x={58} y={150 - 60 * (1 - clamp(q / 0.5, 0, 1))} n={4} kind="starch" />}
              {cut && <><Chain x={40 - (q - 0.6) * 30} y={140 - (q - 0.6) * 60} n={2} kind="starch" /><Chain x={76 + (q - 0.6) * 30} y={140 - (q - 0.6) * 60} n={2} kind="starch" /></>}
              <EnzGlyph x={58} y={178} u={0} fill="#A9C2FF" r={24} />
              <g transform={`translate(174 ${150 - 60 * (1 - clamp(q / 0.5, 0, 1)) - (q > 0.5 ? (q - 0.5) * 50 : 0)})`}>
                <polygon points={hexPts(-6, 0, 6)} fill={YELLOW} stroke={INK} strokeWidth="1.3" />
                <polygon points="6,-6 13,-2 11,6 2,6 0,-2" transform="translate(4 0)" fill="#FFB0C8" stroke={INK} strokeWidth="1.3" />
              </g>
              <EnzGlyph x={174} y={178} u={0} fill="#A9C2FF" r={24} />
              {spec.step >= 2 && <text x="58" y="224" fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN}>{cut ? '水解成麦芽糖' : '结合中…'}</text>}
              {spec.step >= 2 && <text x="174" y="224" fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>形状不吻合</text>}
            </g>
          );
        })()}
        {wrap('酶的活性部位只能和特定的底物结合：淀粉酶能催化淀粉水解成麦芽糖（还原糖），不能催化蔗糖水解。', 17).map((l, i) => <text key={i} x="12" y={246 + i * 15} fontSize="11" fill={SOFT}>{l}</text>)}
      </g>
      {/* 结果表 */}
      <g transform="translate(12 380)">
        {['试管', '底物', '检测结果', '说明'].map((t, i) => <text key={t} x={[8, 52, 160, 290][i]} y="12" fontSize="12" fill={SOFT}>{t}</text>)}
        <line x1="4" x2="510" y1="18" y2="18" stroke={INK} strokeOpacity="0.25" />
        {[0, 1].map((i) => {
          const done = spec.step === 4;
          const r = !done ? '—' : spec.det === 'fehling' ? (i === 0 ? '砖红色沉淀' : '蓝色，无沉淀') : '都不变蓝';
          const why = !done ? '' : spec.det === 'fehling' ? (i === 0 ? '淀粉被水解，产生了还原糖' : '蔗糖没有被水解') : i === 0 ? '淀粉已被水解' : '蔗糖遇碘本来就不变蓝';
          return (
            <g key={i} transform={`translate(0 ${38 + i * 22})`} fontSize="12">
              <text x="8" fontWeight="700">{i + 1} 号</text>
              <text x="52">{i === 0 ? '淀粉 + 淀粉酶' : '蔗糖 + 淀粉酶'}</text>
              <text x="160" fontWeight="700" fill={done && spec.det === 'fehling' && i === 0 ? BRICK : done && spec.det === 'fehling' ? BLUE : INK}>{r}</text>
              <text x="290" fill={SOFT}>{why}</text>
            </g>
          );
        })}
      </g>
    </g>
  );
  const specSteps = [
    '1 号加 2 mL 淀粉溶液，2 号加 2 mL 蔗糖溶液',
    '各加 2 mL 唾液淀粉酶溶液，振荡',
    '37 ℃ 水浴保温 5 min',
    spec.det === 'fehling' ? '各加 2 mL 斐林试剂（甲液、乙液等量混合，现配现用），50~65 ℃ 水浴加热约 2 min' : '各滴加 2 滴碘液',
    '观察颜色变化',
  ];
  const specCard = (
    <g transform="translate(540 10)">
      <rect width="268" height="442" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="22" fontSize="13" fontWeight="900">实验步骤</text>
      {(() => {
        let y = 46;
        return specSteps.map((t, i) => {
          const done = spec.step > i || (spec.step === i && i === 0) || spec.step === 4;
          const cur = spec.step === i && spec.k < 1;
          const lines = wrap(t, 17);
          const g = (
            <g key={i}>
              <circle cx="20" cy={y - 4} r="9" fill={done ? GREEN : cur ? YELLOW : '#fff'} stroke={INK} strokeWidth="1.5" />
              <text x="20" y={y} fontSize="11" textAnchor="middle" fontWeight="700" fill={done ? '#fff' : INK}>{i + 1}</text>
              {lines.map((l, j) => <text key={j} x="36" y={y + j * 17} fontSize="12" fontWeight={cur ? 700 : 400}>{l}</text>)}
            </g>
          );
          y += lines.length * 17 + 12;
          return g;
        });
      })()}
      {spec.step === 4 && (
        <g transform="translate(10 290)">
          <rect width="248" height="142" rx="6" fill={spec.det === 'fehling' ? INK : '#FDE1DD'} />
          {(spec.det === 'fehling'
            ? wrap('结论：淀粉酶能催化淀粉水解成还原糖，不能催化蔗糖水解。一种酶只能催化一种或一类化学反应，这就是酶的专一性。', 18)
            : wrap('两支试管加碘液都不变蓝：1 号是因为淀粉被水解了；但蔗糖本来就不和碘反应，2 号蔗糖到底有没有被水解，碘液检测不出来。应改用斐林试剂。', 18)
          ).map((l, i) => <text key={i} x="12" y={24 + i * 19} fontSize="12" fill={spec.det === 'fehling' ? '#fff' : RED} fontWeight="700">{l}</text>)}
        </g>
      )}
    </g>
  );

  /* ======================= 画面：设计实验 ======================= */
  const dr = run;
  const fi = dr ? Math.min(dr.frames.length - 1, Math.floor(dr.p / FR + 1e-6)) : 0;
  const fr = dr ? dr.frames[fi] : null;
  const starchPlan = plan.mat === 'starch';
  const dPre = plan.order === 'pre';
  const conds = plan.factor === 'temp' ? [0, 37, 100] : [1, 7, 13];
  const DCX = [96, 262, 428];
  const stepNames = dPre
    ? ['选方案', plan.factor === 'temp' ? '分别保温' : '酶液调 pH', plan.factor === 'temp' ? '混合' : '加入底物', '反应', '检测', '结果']
    : ['选方案', '先混合', plan.factor === 'temp' ? '再放进水浴' : '再加酸碱', '反应', '检测', '结果'];
  const stepIdx = !dr ? 0 : dr.p >= dr.tEnd ? 5 : dr.p >= dr.tDet ? 4 : dPre ? (dr.p < dr.tMix ? 1 : dr.p < dr.tMix + 0.4 ? 2 : 3) : (dr.p < dr.tSet ? 1 : dr.p < dr.tSet + 0.4 ? 2 : 3);
  const detK = dr && dr.p >= dr.tDet ? clamp((dr.p - dr.tDet) / (dr.tEnd - dr.tDet), 0, 1) : 0;
  const designScene = (
    <g>
      {stepNames.map((t, i) => (
        <g key={t}>
          <rect x={12 + i * 86} y="10" width="80" height="24" rx="4" fill={i === stepIdx ? YELLOW : i < stepIdx ? '#E7F5EE' : '#fff'} stroke={INK} strokeWidth="2" />
          <text x={52 + i * 86} y="27" fontSize="12" textAnchor="middle" fontWeight={i === stepIdx ? 900 : 700} fill={i < stepIdx ? GREEN : INK}>{i + 1} {t}</text>
        </g>
      ))}
      {conds.map((c, ci) => {
        const cx = DCX[ci];
        const tb = fr ? fr[ci] : { Te: ROOM, Ts: ROOM, S: 1, N: 1, mixed: false, rate: 0, on: false };
        const heatingF = dr && starchPlan && plan.det === 'fehling' && dr.p >= dr.tDet;
        const bT = heatingF ? 60 : plan.factor === 'temp' ? (tb.on ? c : ROOM) : tb.on ? 37 : ROOM;
        const name = ['甲', '乙', '丙'][ci];
        const condText = plan.factor === 'temp' ? `${c} ℃${c === 0 ? '（冰水）' : c === 100 ? '（沸水）' : '（温水）'}` : `pH ${c}${c === 1 ? '（HCl）' : c === 7 ? '（蒸馏水）' : '（NaOH）'}`;
        const subFill = starchPlan ? '#F2F0E6' : '#F2F8FF';
        let mixFill = subFill;
        if (dr && starchPlan && dr.p >= dr.tDet) {
          if (plan.det === 'iodine') mixFill = dr.res[ci].gone ? mix(subFill, '#EFE6C4', detK) : mix(subFill, mix(IODINE, STARCH_BLUE, clamp(tb.S * 1.15, 0, 1)), clamp(detK * 3, 0, 1));
          else mixFill = mix(FEHLING, BRICK, clamp((1 - tb.S) * 1.25, 0, 1) * clamp((detK - 0.1) / 0.9, 0, 1));
        }
        const nb = starchPlan ? 0 : Math.round(clamp(tb.rate * 2.2, 0, 14));
        const lit = dr && !starchPlan && dr.p >= dr.tDet;
        return (
          <g key={c}>
            <text x={cx} y="58" fontSize="14" textAnchor="middle" fontWeight="900">{name}组 · {condText}</text>
            <rect x={cx - 60} y="182" width="120" height="114" fill={mix('#D4EEFF', '#FFCBAE', bT / 100)} opacity={tb.on || heatingF ? 1 : 0.35} />
            {(tb.on || heatingF) && bT <= 4 && [[-52, 176], [-36, 178], [34, 177], [48, 175]].map(([x, y], k) => <rect key={k} x={cx + x} y={y} width="11" height="10" rx="2" fill="#F1FAFF" stroke="#7FB6E0" strokeWidth="1.2" />)}
            {tb.on && bT >= 95 && <Bubbles x={cx} w={110} top={186} bot={290} n={5} clk={(dr ? dr.p : 0) * 3} />}
            {!tb.mixed && (
              <>
                <Tube x={cx - 24} top={92} bot={286} w={26} level={248} fill={starchPlan ? '#EAF2FF' : '#F6E7DF'} />
                <Tube x={cx + 22} top={92} bot={286} w={28} level={222} fill={subFill}>
                  <Bubbles x={cx + 22} w={28} top={226} bot={280} n={nb} clk={(dr ? dr.p : 0) * 4 + ci} r={1.5} />
                </Tube>
                <text x={cx - 24} y="86" fontSize="11" textAnchor="middle" fill={SOFT}>酶</text>
                <text x={cx + 22} y="86" fontSize="11" textAnchor="middle" fill={SOFT}>{starchPlan ? '淀粉' : 'H₂O₂'}</text>
              </>
            )}
            {tb.mixed && (
              <Tube x={cx} top={92} bot={286} w={32} level={200} fill={mixFill}>
                <Bubbles x={cx} w={32} top={204} bot={280} n={nb} clk={(dr ? dr.p : 0) * 4 + ci} r={1.8} />
                {nb > 9 && <path d={`M${cx - 14},200V${200 - nb * 2}q3.5,-5 7,0q3.5,-5 7,0q3.5,-5 7,0q3.5,-5 7,0V200Z`} fill="#fff" stroke={INK} strokeWidth="1" />}
              </Tube>
            )}
            <path d={`M${cx - 62},176V298H${cx + 62}V176`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            <rect x={cx + 34} y="70" width="50" height="18" rx="4" fill={INK} />
            <text x={cx + 59} y="83" fontSize="11" textAnchor="middle" fill="#FFD43B" fontFamily="var(--num)" fontWeight="700">{fmt(tb.mixed ? tb.Te : tb.Ts, 0)} ℃</text>
            {lit && (() => {
              const o = dr.res[ci].o2w, f = 1 - Math.exp(-o / 6), k = clamp(detK * 2.5, 0, 1);
              const y = 30 + k * 150;
              return (
                <g>
                  <line x1={cx + 4} y1={y - 70} x2={cx} y2={y} stroke="#8A5A36" strokeWidth="3" strokeLinecap="round" />
                  <circle cx={cx} cy={y} r={3 + f * 4 * k} fill={mix('#FF8A3D', '#FFE45C', f * k)} stroke={INK} strokeWidth="1" />
                  {k >= 1 && o >= 8 && <path d={`M${cx},${y - 2}q-7,-9 0,-${12 + f * 8}q7,9 0,${12 + f * 8}z`} fill="#FFB020" stroke={ORANGE} strokeWidth="1.5" />}
                </g>
              );
            })()}
          </g>
        );
      })}
      {/* 结果表 */}
      <g transform="translate(12 316)">
        <rect width="508" height="136" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {['组别', '看到的现象', '酶实际的状态', ''].map((t, i) => <text key={i} x={[12, 110, 300, 440][i]} y="20" fontSize="12" fill={SOFT}>{t}</text>)}
        <line x1="8" x2="500" y1="27" y2="27" stroke={INK} strokeOpacity="0.25" />
        {conds.map((c, ci) => {
          const r = dr && dr.p >= dr.tEnd ? dr.res[ci] : null;
          return (
            <g key={c} transform={`translate(0 ${50 + ci * 26})`} fontSize="12">
              <text x="12" fontWeight="700">{['甲', '乙', '丙'][ci]} {plan.factor === 'temp' ? `${c} ℃` : `pH ${c}`}</text>
              <text x="110" fontWeight="700" fill={r ? (r.bad ? RED : INK) : SOFT}>{r ? r.obs : '—'}</text>
              <text x="300" fill={r ? SOFT : SOFT}>{r ? r.truth : '—'}</text>
              {r && <text x="440" fontWeight="700" fill={r.bad ? RED : GREEN}>{r.bad ? '✖ 对不上' : '✔ 一致'}</text>}
            </g>
          );
        })}
        <text x="12" y="128" fontSize="11" fill={SOFT}>{starchPlan ? (plan.det === 'iodine' ? '碘液：淀粉剩得越多越蓝；不变蓝说明淀粉被分解了' : '斐林试剂：还原糖（麦芽糖）越多，砖红色沉淀越多') : '气泡越多、卫生香越亮，说明 H₂O₂ 分解得越快'}</text>
      </g>
    </g>
  );
  const issues = dr && dr.p >= dr.tEnd ? issuesOf(dr) : [];
  const marks = (k: 'mat' | 'det' | 'order') => (!dr || dr.p < dr.tEnd ? '' : issues.some((x) => x.key === k) ? '✖ ' : '✔ ');
  const planRows: [string, string, 'mat' | 'det' | 'order' | null][] = [
    ['自变量', plan.factor === 'temp' ? '温度（0 / 37 / 100 ℃）' : 'pH（1 / 7 / 13）', null],
    ['底物和酶', starchPlan ? '淀粉 + 唾液淀粉酶' : 'H₂O₂ + 肝脏研磨液', 'mat'],
    ['检测方法', plan.det === 'iodine' ? '滴加碘液' : plan.det === 'fehling' ? '斐林试剂（水浴加热）' : '观察气泡、卫生香', 'det'],
    ['操作顺序', dPre ? (plan.factor === 'temp' ? '先分别保温，再混合' : '先用酸碱处理酶液，再加底物') : (plan.factor === 'temp' ? '先混合，再放进水浴' : '先混合，再加酸碱'), 'order'],
  ];
  const critique: string[] = !dr
    ? ['想一想：', '· 加热会不会让底物自己分解？', '· 检测时要不要加热？会不会改变温度？', '· 酸、碱会不会影响底物或检测试剂？', '· 酶和底物应该什么时候混合？', '选好后点「▶ 按方案做实验」。']
    : dr.p < dr.tEnd ? ['实验进行中……', `第 ${stepIdx + 1} 步：${stepNames[stepIdx]}`]
      : dr.ok ? wrap(plan.factor === 'temp'
        ? '✔ 方案正确：0 ℃ 组变蓝、37 ℃ 组不变蓝、100 ℃ 组变蓝，说明 37 ℃ 时酶活性最高，温度过低、过高活性都很低。'
        : '✔ 方案正确：只有 pH 7 组产生大量气泡、卫生香复燃，HCl 组和 NaOH 组几乎没有气泡，说明过酸、过碱都使过氧化氢酶失活。', 19)
        : issues.flatMap((x) => [...wrap(x.text, 19), '']);
  const designCards = (
    <g>
      <g transform="translate(534 10)">
        <rect width="274" height="150" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="900">你的方案</text>
        {planRows.map(([k, v, key], i) => {
          const m = key ? marks(key) : '';
          return (
            <g key={k} transform={`translate(12 ${48 + i * 26})`}>
              <text fontSize="12" fill={SOFT}>{k}</text>
              <text x="62" fontSize="12" fontWeight="700" fill={m === '✖ ' ? RED : m === '✔ ' ? GREEN : INK}>{m}{v}</text>
            </g>
          );
        })}
      </g>
      <g transform="translate(534 170)">
        <rect width="274" height="282" rx="6" fill={dr && dr.p >= dr.tEnd && !dr.ok ? '#FFF4F2' : '#fff'} stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="900">{!dr ? '动手之前' : dr.p < dr.tEnd ? '观察' : dr.ok ? '评价：结论可靠' : `评价：有 ${issues.length} 处问题`}</text>
        {critique.slice(0, 15).map((l, i) => <text key={i} x="12" y={46 + i * 16} fontSize="12" fill={dr && dr.p >= dr.tEnd && !dr.ok ? '#8A1F14' : INK}>{l}</text>)}
        {(okPlans.temp || okPlans.ph) && <text x="12" y="270" fontSize="12" fontWeight="700" fill={GREEN}>已做对：{[okPlans.temp ? '温度' : '', okPlans.ph ? 'pH' : ''].filter(Boolean).join('、')}</text>}
      </g>
    </g>
  );

  /* ======================= 讲解 ======================= */
  let say: ReactNode = null;
  let mood: Mood = 'happy';
  if (mode === 'temp') {
    if (dead) { mood = 'oops'; say = Math.abs(s.T - 37) <= 1.5 ? <>回到 37 ℃，活性还是 <b>0</b>：高温已经破坏了酶的空间结构，酶<b>永久失活</b>，降温也救不回来。点「换一份新的酶」再做。</> : <>{fmt(s.T, 0)} ℃ 时，所有酶分子的空间结构都被破坏了（放大镜里散成了一条条链），活性为 0。把水浴调回 37 ℃，看看能不能恢复。</>; }
    else if (dying) { mood = 'oops'; say = <>试管内 {fmt(s.T, 1)} ℃，酶的空间结构<b>正在被破坏</b>：结构完好的只剩 {pct(s.N)}，而且还在减少。这种变化<b>不可逆</b>。温度越高，失活越快。</>; }
    else if (s.T <= 10) { mood = 'think'; say = <>试管内 {fmt(s.T, 1)} ℃，活性只有 <b>{fmt(actNow, 0)}</b>：分子运动很慢，酶和{E.sub}很少结合，催化很慢。但看放大镜：酶分子的形状完好，活性部位还在——这是<b>低温抑制</b>。现在把水浴调回 37 ℃ 看看。</>; }
    else if (Math.abs(s.T - bath) > 1) { mood = 'think'; say = <>水浴已调到 {bath} ℃，试管里的温度要过一会儿才能跟上（现在 {fmt(s.T, 1)} ℃）。盯住曲线上的黄点和放大镜里的酶分子。</>; }
    else if (s.T > 40) { mood = 'think'; say = <>{fmt(s.T, 0)} ℃ 高于最适温度，活性降到 {fmt(actNow, 0)}：酶分子的结构开始变松散。{s.T >= 45 ? '时间一长，越来越多的酶会变性失活。' : ''}</>; }
    else if (s.N < 0.97) { mood = 'think'; say = <>这份酶有 {pct(1 - s.N)} 已经变性失活，所以整条曲线都变低了（虚线是新鲜的酶）。</>; }
    else if (per >= 95) say = recs.length ? <>回到 37 ℃，活性 {fmt(actNow, 0)}。继续对比：{recs.some((r) => r.kind === 'cold') ? '再试试高温：把水浴调到 60 ℃ 以上（或沸水），再降回 37 ℃。' : '再试试低温：把水浴换成 0 ℃ 冰水，再调回 37 ℃。'}</> : <>试管里是{E.sub}溶液和{E.name}，放在 37 ℃ 水浴中，活性最高（{fmt(actNow, 0)}）。目标：比较<b>低温</b>和<b>高温</b>对酶的影响有什么不同。先点「冰水 0 ℃」，或者拖动曲线下方的橙色标签改变水浴温度。</>;
    else say = <>{fmt(s.T, 0)} ℃ 低于最适温度，活性 {fmt(actNow, 0)}：温度升高，分子运动加快，酶促反应加快；37 ℃ 左右最快。</>;
  } else if (mode === 'ph') {
    const word = ph < E.opt ? '酸' : '碱';
    if (dead) { mood = 'oops'; say = Math.abs(ph - E.opt) <= 0.3 ? <>调回 pH {fmt(E.opt, 1)}，活性还是 <b>0</b>：过酸、过碱和高温一样，破坏了酶的空间结构，酶<b>永久失活</b>。{enz === 'pepsin' ? '所以胃蛋白酶随食糜进入小肠（pH 约 8）后就不再起作用。' : '所以唾液淀粉酶随食物进入胃后，在胃酸中会失活。'}</> : <>pH {fmt(ph, 1)} 太{word}了，{E.name}已经全部变性失活。把 pH 调回最适 pH {fmt(E.opt, 1)} 看看能不能恢复。</>; }
    else if (dying) { mood = 'oops'; say = <>pH {fmt(ph, 1)} 太{word}了，酶的空间结构<b>正在被破坏</b>：结构完好的只剩 {pct(s.N)}。</>; }
    else if (Math.abs(ph - E.opt) > 0.6) { mood = 'think'; say = <>pH {fmt(ph, 1)} 偏离了最适 pH {fmt(E.opt, 1)}，活性降到 {fmt(actNow, 0)}。偏离不太大时空间结构没有被破坏（看放大镜），调回去活性还能恢复；但再{word}下去就会永久失活（红色区域）。</>; }
    else say = <>温度固定在 37 ℃，只改变 pH。{E.name}的最适 pH 约 <b>{fmt(E.opt, 1)}</b>，活性 {fmt(actNow, 0)}。不同的酶最适 pH 不同：胃蛋白酶约 1.5，唾液淀粉酶约 6.8。试试快捷按钮，把它放进{enz === 'pepsin' ? '小肠（pH 8）' : '胃液（pH 1.5）'}，再调回来。</>;
  } else if (mode === 'conc') {
    if (concLast && concLast.what === 'amt') { mood = 'wow'; say = <>酶从 {concLast.from} 份变成 {amt} 份，同样的底物浓度下速率从 {fmt(vOf(sub, concLast.from), 1)} 变成 <b>{fmt(vNow, 1)}</b> μmol/min（{fmt(amt / concLast.from, 2)} 倍）：底物充足时，<b>反应速率与酶浓度成正比</b>，最大速率也变成 {V1 * amt}。</>; }
    else if (theta >= 0.8) { mood = 'think'; say = <>底物浓度 {fmt(sub, 1)} mmol/L 时，{nB} / {nE} 个酶的活性部位都被占着，速率 {fmt(vNow, 1)}，已接近最大值 {V1 * amt}：曲线变平。再加底物，速率几乎不再增加——此时限制反应速率的是<b>酶的数量</b>。试试增加酶量。</>; }
    else if (concLast && concLast.what === 'sub') { mood = 'happy'; say = <>底物浓度从 {fmt(concLast.from, 1)} 变到 {fmt(sub, 1)} mmol/L，速率从 {fmt(vOf(concLast.from, amt), 1)} 变到 {fmt(vNow, 1)}。底物浓度较低时，还有空闲的酶，<b>增加底物，速率随之加快</b>。</>; }
    else say = <>酶量一定（{amt} 份）。拖动曲线上的黄点或用滑块增大底物浓度，看放大镜里有多少酶在工作，曲线怎样变化。现在 {nB} / {nE} 个酶在工作，速率 {fmt(vNow, 1)} μmol/min。</>;
  } else if (mode === 'trait' && trait === 'eff') {
    const done = ef.on[2] && ef.on[3];
    if (boiled && ef.on[3]) { mood = 'oops'; say = <>4 号几乎没有气泡：肝脏研磨液<b>煮过</b>，里面的过氧化氢酶（蛋白质）高温变性失活了。做实验要用<b>新鲜</b>的肝脏。把「肝脏」换回新鲜的重做。</>; }
    else if (contam) { mood = 'oops'; say = <>3 号也冒出大量气泡！你用滴过肝脏研磨液的滴管去滴 FeCl₃，带进了少量过氧化氢酶。酶的催化效率极高，一点点就会干扰结果，所以两种溶液<b>不能共用一支滴管</b>。点「重做」，各用一支滴管。</>; }
    else if (ef.res) { mood = ef.res[1].startsWith('复燃') ? 'wow' : 'think'; say = <>带火星的卫生香：4 号<b>{ef.res[1]}</b>，3 号{ef.res[0]}。4 号又快又多地产生了 O₂（{fmt(ef.o2[3], 1)} mL，3 号 {fmt(ef.o2[2], 1)} mL）。与无机催化剂相比，<b>酶降低活化能的作用更显著，催化效率更高</b>——这就是酶的<b>高效性</b>，酶的催化效率大约是无机催化剂的 10⁷～10¹³ 倍。{traitOk.spec ? '' : '接着去「专一性」做另一个实验。'}</>; }
    else if (done) { mood = 'think'; say = <>4 号冒出<b>大量</b>气泡，3 号只有较多小气泡{ef.on[1] ? '，2 号加热后也有少量气泡（加热使 H₂O₂ 分子获得能量）' : ''}，1 号几乎没有。{ef.on[1] ? '' : '别忘了把 2 号放进 90 ℃ 水浴。'}现在点「卫生香检验 3、4 号」，比较哪支产生的 O₂ 多。</>; }
    else say = <>4 支试管各装 2 mL 质量分数 3% 的 H₂O₂ 溶液，1 号不做处理作<b>对照</b>。依次点按钮：2 号放进 90 ℃ 水浴，3 号滴入 2 滴 FeCl₃ 溶液（Fe³⁺ 是无机催化剂），4 号滴入 2 滴新鲜的肝脏研磨液（含过氧化氢酶）。观察气泡产生的快慢。</>;
  } else if (mode === 'trait') {
    if (spec.step === 0) say = <>验证酶的<b>专一性</b>：1 号试管装 2 mL 可溶性淀粉溶液，2 号装 2 mL 蔗糖溶液。点「各加 2 mL 唾液淀粉酶」开始。</>;
    else if (spec.step === 1) say = spec.k < 1 ? <>正在加入淀粉酶溶液，振荡混匀……</> : <>两支试管里都有了淀粉酶。下一步放进 37 ℃ 水浴保温 5 min，让酶充分发挥作用。</>;
    else if (spec.step === 2) say = spec.k < 1 ? <>37 ℃ 保温中。看右边的放大图：淀粉能嵌进活性部位被切开，蔗糖形状不吻合，结合不上。</> : <>保温完毕。淀粉和蔗糖本身都<b>不是还原糖</b>，水解产物（麦芽糖、葡萄糖、果糖）是还原糖。选好检测试剂再点「加入检测试剂」：用哪种试剂才能同时判断两支试管？</>;
    else if (spec.step === 3) { mood = 'think'; say = spec.det === 'fehling' ? <>加入斐林试剂（蓝色），放进 50~65 ℃ 水浴加热。注意哪支试管出现砖红色沉淀。</> : <>滴入碘液……</>; }
    else if (spec.det === 'fehling') { mood = 'wow'; say = <>1 号出现<b>砖红色沉淀</b>：淀粉被水解成了还原糖；2 号仍是斐林试剂的蓝色：蔗糖没有被水解。说明淀粉酶只能催化淀粉水解——<b>一种酶只能催化一种或一类化学反应</b>，这就是酶的专一性。{traitOk.eff ? '' : '再去「高效性」做 4 支 H₂O₂ 试管的对比。'}</>; }
    else { mood = 'oops'; say = <>两支都不变蓝，能说明什么？1 号不变蓝，说明淀粉被水解了；可是<b>蔗糖本来就不和碘反应</b>，无论蔗糖有没有被水解，2 号都不会变蓝。所以碘液判断不了，应该用<b>斐林试剂</b>检测还原糖。点「重做」换试剂。</>; }
  } else {
    if (!dr) { mood = 'think'; say = <>自己设计实验：选好探究的因素、底物和酶、检测方法和操作顺序，再点「▶ 按方案做实验」。现在的方案能得出可靠的结论吗？先想一想右边的问题。</>; }
    else if (dr.p < dr.tEnd) { mood = 'think'; say = <>按你的方案进行：{stepNames[stepIdx]}。{stepIdx === 1 && plan.factor === 'temp' && plan.mat === 'h2o2' ? '注意 100 ℃ 那组的 H₂O₂ 试管。' : stepIdx === 1 && !dPre ? '酶和底物已经混在一起了，还在室温、中性条件下。' : '注意观察三组的变化。'}</>; }
    else if (dr.ok) { mood = 'wow'; say = <>方案正确！{plan.factor === 'temp' ? '探究温度：用淀粉 + 淀粉酶，碘液检测，酶和底物先分别保温再混合。' : '探究 pH：用 H₂O₂ + 过氧化氢酶，先用 HCl、蒸馏水、NaOH 处理酶液再加 H₂O₂。'}{okPlans.temp && okPlans.ph ? <b>两种方案都做对了：选材料和检测方法时，要保证它们本身不受自变量（温度、pH）的影响，也不改变自变量。</b> : `再试试为「${plan.factor === 'temp' ? 'pH' : '温度'}」设计方案。`}</>; }
    else { mood = 'oops'; say = <>这个方案有 {issues.length} 处问题，结果和酶的真实状态<b>对不上</b>（表里标 ✖ 的行）。{issues[0] ? wrap(issues[0].text, 999)[0].split('。')[0] + '。' : ''}看右边的评价，改正后再做一次。</>; }
  }
  if (note) { say = note.text; mood = note.mood; }

  /* ======================= 组装 ======================= */
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="酶的活性与影响因素">
      <rect width={W} height={H} fill="#FFFDF8" />
      {(mode === 'temp' || mode === 'ph') && (
        <>
          {bathScene}
          <text x={P.x} y="20" fontSize="13" fontWeight="700">{plotTitle}</text>
          {mode === 'temp' ? plotTemp : plotPh}
          {hud}
          {history}
          {records}
        </>
      )}
      {mode === 'conc' && <>{concScene}{concPlot}{concBars}</>}
      {mode === 'trait' && trait === 'eff' && <>{effTubes}{effChart}{energy}</>}
      {mode === 'trait' && trait === 'spec' && <>{specScene}{specCard}</>}
      {mode === 'design' && <>{designScene}{designCards}</>}
    </svg>
  );

  const quickT: [number, string][] = [[0, '冰水 0 ℃'], [37, '37 ℃'], [60, '热水 60 ℃'], [100, '沸水 100 ℃']];
  const quickP: [number, string][] = [[1.5, '胃液 1.5'], [6.8, '口腔 6.8'], [8, '小肠 8'], [12, '强碱 12']];
  const controls = (
    <>
      <Seg value={mode} onChange={switchMode} options={[['temp', '温度'], ['ph', 'pH'], ['conc', '浓度'], ['trait', '高效·专一'], ['design', '设计实验']]} />
      {(mode === 'temp' || mode === 'ph') && (
        <>
          <Seg value={enz} onChange={newEnzyme} options={[['amylase', '唾液淀粉酶'], ['pepsin', '胃蛋白酶']]} />
          {mode === 'temp'
            ? <Slider label="水浴温度" value={bath} min={0} max={100} step={1} unit="℃" onChange={changeBath} color="var(--orange)" />
            : <Slider label="pH" value={ph} min={0} max={14} step={0.1} format={(v) => fmt(v, 1)} onChange={changePh} color="var(--violet)" />}
          <div className="quick">
            {(mode === 'temp' ? quickT : quickP).map(([v, t]) => <button key={t} type="button" onClick={() => { sfx.tap(); if (mode === 'temp') changeBath(v); else changePh(v); }}>{t}</button>)}
          </div>
          <button type="button" className={`btn sm ${dead || s.N < 0.97 ? 'sun' : ''}`} onClick={() => newEnzyme(enz)}>换一份新的酶</button>
        </>
      )}
      {mode === 'conc' && (
        <>
          <Slider label="底物浓度" value={sub} min={0} max={10} step={0.2} unit="mmol/L" format={(v) => fmt(v, 1)} onChange={(v) => { setSub(v); setConcLast(null); }} color="var(--cobalt)" />
          <Slider label="酶量" value={amt} min={1} max={4} step={1} unit="份" onChange={(v) => { setConcLast({ what: 'amt', from: amt }); setAmt(v); }} color="var(--green)" />
          <div className="quick">
            <button type="button" onClick={() => { sfx.tap(); setConcLast({ what: 'sub', from: sub }); setSub(clamp(Math.round(sub * 2 * 5) / 5, 0, 10)); }}>底物加倍</button>
            <button type="button" onClick={() => { sfx.tap(); if (amt * 2 <= 4) { setConcLast({ what: 'amt', from: amt }); setAmt(amt * 2); } }} disabled={amt * 2 > 4}>酶量加倍</button>
          </div>
        </>
      )}
      {mode === 'trait' && (
        <>
          <Seg value={trait} onChange={(v) => { setTrait(v); setNote(null); }} options={[['eff', '高效性'], ['spec', '专一性']]} />
          {trait === 'eff' && (
            <>
              <button type="button" className="btn sm" disabled={ef.on[1] || ef.act !== null} onClick={() => effDo(1)}>2 号：放进 90 ℃ 水浴</button>
              <button type="button" className="btn sm" disabled={ef.on[2] || ef.act !== null} onClick={() => effDo(2)}>3 号：滴 2 滴 FeCl₃</button>
              <button type="button" className="btn sm" disabled={ef.on[3] || ef.act !== null} onClick={() => effDo(3)}>4 号：滴 2 滴肝脏研磨液</button>
              <button type="button" className="btn sm sun" disabled={!(ef.on[2] && ef.on[3]) || ef.probe >= 0} onClick={probe}>卫生香检验 3、4 号</button>
              <Seg value={shared ? 'shared' : 'own'} onChange={(v) => { setShared(v === 'shared'); effReset(); }} options={[['own', '各用一支滴管'], ['shared', '共用一支滴管']]} />
              <Seg value={boiled ? 'boiled' : 'fresh'} onChange={(v) => { setBoiled(v === 'boiled'); effReset(); }} options={[['fresh', '新鲜肝脏'], ['boiled', '煮过的肝脏']]} />
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); effReset(); }}>重做</button>
            </>
          )}
          {trait === 'spec' && (
            <>
              {spec.step === 0 && <button type="button" className="btn sm sun" onClick={specNext}>各加 2 mL 唾液淀粉酶</button>}
              {spec.step === 1 && <button type="button" className="btn sm sun" disabled={spec.k < 1} onClick={specNext}>37 ℃ 水浴保温 5 min</button>}
              {spec.step === 2 && (
                <>
                  <Seg value={spec.det} onChange={(v) => setSpec({ ...spec, det: v })} options={[['fehling', '斐林试剂'], ['iodine', '碘液']]} />
                  <button type="button" className="btn sm sun" disabled={spec.k < 1} onClick={specNext}>加入检测试剂</button>
                </>
              )}
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setSpec({ ...SPEC0, det: spec.det }); setNote(null); }}>重做</button>
            </>
          )}
        </>
      )}
      {mode === 'design' && (
        <>
          <Seg value={plan.factor} onChange={(v) => changePlan({ factor: v })} options={[['temp', '探究温度'], ['ph', '探究 pH']]} />
          <Seg value={plan.mat} onChange={(v) => changePlan({ mat: v })} options={[['starch', '淀粉 + 淀粉酶'], ['h2o2', 'H₂O₂ + 肝脏研磨液']]} />
          {starchPlan
            ? <Seg value={plan.det} onChange={(v) => changePlan({ det: v })} options={[['iodine', '碘液'], ['fehling', '斐林试剂']]} />
            : <Seg value={plan.det} onChange={(v) => changePlan({ det: v })} options={[['bubble', '气泡 + 卫生香']]} />}
          <Seg value={plan.order} onChange={(v) => changePlan({ order: v })} options={[['pre', plan.factor === 'temp' ? '先分别保温再混合' : '先调 pH 再加底物'], ['mix', '先混合再调条件']]} />
          <button type="button" className="btn sm sun" disabled={runBusy} onClick={startRun}>▶ 按方案做实验</button>
        </>
      )}
    </>
  );

  const readout: [string, ReactNode][] =
    mode === 'temp' || mode === 'ph'
      ? [[mode === 'temp' ? '试管内温度' : 'pH', mode === 'temp' ? `${fmt(s.T, 1)} ℃` : fmt(ph, 1)], ['结构完好的酶', pct(s.N)], ['相对活性', fmt(actNow, 0)], ['状态', stateText]]
      : mode === 'conc'
        ? [['底物浓度', `${fmt(sub, 1)} mmol/L`], ['酶量', `${amt} 份`], ['反应速率', `${fmt(vNow, 1)} μmol/min`], ['被占用的酶', `${fmt(theta * 100, 0)}%`]]
        : mode === 'trait' && trait === 'eff'
          ? [['时间', `${fmt(ef.t, 0)} s`], ['3 号 O₂', `${fmt(ef.o2[2], 1)} mL`], ['4 号 O₂', `${fmt(ef.o2[3], 1)} mL`], ['4 号是 3 号的', ef.o2[2] > 0.05 ? `${fmt(ef.o2[3] / ef.o2[2], 1)} 倍` : '—']]
          : mode === 'trait'
            ? [['步骤', `${Math.min(5, spec.step + 1)} / 5`], ['检测试剂', spec.det === 'fehling' ? '斐林试剂' : '碘液'], ['1 号', spec.step === 4 ? (spec.det === 'fehling' ? '砖红色沉淀' : '不变蓝') : '—'], ['2 号', spec.step === 4 ? (spec.det === 'fehling' ? '蓝色' : '不变蓝') : '—']]
            : [['自变量', plan.factor === 'temp' ? '温度' : 'pH'], ['方案评价', !dr || dr.p < dr.tEnd ? '未完成' : dr.ok ? '可靠' : `${issues.length} 处问题`], ['温度方案', okPlans.temp ? '✔ 做对了' : '—'], ['pH 方案', okPlans.ph ? '✔ 做对了' : '—']];

  return (
    <ItemShell
      id="enzyme"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={controls}
      readout={<Readout items={readout} />}
      side={
        <Problem
          q="在 37 ℃、pH 6.8 条件下，用一定量的唾液淀粉酶催化淀粉水解。淀粉浓度增大到一定值后，反应速率不再增加，此时为 6 μmol/min。（1）此时再把淀粉浓度增加一倍，反应速率是多少？（2）若酶量增加一倍（淀粉仍充足），反应速率最大可达多少？（3）把（2）中的反应体系先放在 80 ℃ 水浴中保温 10 min，再放回 37 ℃，反应速率是多少？"
          fields={[{ label: '（1）v', answer: 6, unit: 'μmol/min' }, { label: '（2）v', answer: 12, unit: 'μmol/min' }, { label: '（3）v', answer: 0, unit: 'μmol/min' }]}
          hint="速率不再随底物增加时，所有酶都在满负荷工作，限制速率的是酶的数量；高温破坏空间结构后，降温也不能恢复。"
          solution={<p>（1）速率已经不随淀粉浓度增加，说明酶的活性部位都被占满，限制因素是酶的数量，再加淀粉速率仍为 6 μmol/min。（2）淀粉充足时反应速率与酶浓度成正比，酶量加倍，最大速率为 6 × 2 = 12 μmol/min。（3）80 ℃ 保温 10 min，酶的空间结构被破坏而永久失活，放回 37 ℃ 也不能恢复，速率为 0。（如果是先放在 0 ℃ 再放回 37 ℃，活性能恢复，速率仍为 12 μmol/min。）</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
