import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const SOFT = '#6B6874', PAPER = '#FFFDF8', MUTED = '#F4F1EA';

type Mode = 'gametes' | 'self' | 'test' | 'split' | 'variant';
type Link = 'free' | 'linked';
type Gam = 'YR' | 'Yr' | 'yR' | 'yr';
type Geno = { y: string; r: string };
/** 一条染色单体：k 属于第几对染色体，h 是哪一条同源染色体，s 是哪一条姐妹染色单体，sig 是移向哪一极。 */
type Chr = { k: number; h: number; s: number; sig: number; len: number; fill: string; loci: { off: number; a: string }[] };

const GAMS: Gam[] = ['YR', 'Yr', 'yR', 'yr'];
const PH: Record<Gam, { name: string; short: string; fill: string; line: string }> = {
  YR: { name: '黄色圆粒', short: '黄圆', fill: '#FFF3BF', line: '#B8860B' },
  Yr: { name: '黄色皱粒', short: '黄皱', fill: '#FFE3D1', line: ORANGE },
  yR: { name: '绿色圆粒', short: '绿圆', fill: '#D6F5E3', line: GREEN },
  yr: { name: '绿色皱粒', short: '绿皱', fill: '#D8E7FF', line: BLUE },
};
/** 教材里 9 种基因型的排列顺序。 */
const GENOS = ['YYRR', 'YYRr', 'YyRR', 'YyRr', 'YYrr', 'Yyrr', 'yyRR', 'yyRr', 'yyrr'];
const order = (a: string, b: string) => (a === a.toUpperCase() ? a + b : b + a);
const cross = (g1: Gam, g2: Gam): Geno => ({ y: order(g1[0], g2[0]), r: order(g1[1], g2[1]) });
const pheno = (g: Geno): Gam => `${g.y[0] === 'Y' ? 'Y' : 'y'}${g.r[0] === 'R' ? 'R' : 'r'}` as Gam;
const homo = (g: Gam): Geno => ({ y: g[0] + g[0], r: g[1] + g[1] });
const gt = (g: Geno) => g.y + g.r;

type Variant = { ratio: string; name: string; why: string[]; labels: string[]; cls: (g: Geno) => number };
const VARIANTS: Variant[] = [
  { ratio: '9 : 3 : 3 : 1', name: '独立遗传', labels: ['黄色圆粒 Y_R_', '黄色皱粒 Y_rr', '绿色圆粒 yyR_', '绿色皱粒 yyrr'],
    why: ['两对基因互不干扰，各自按分离定律遗传。', '黄色圆粒 9、黄色皱粒 3、绿色圆粒 3、绿色皱粒 1。'],
    cls: (g) => (g.y[0] === 'Y' ? (g.r[0] === 'R' ? 0 : 1) : g.r[0] === 'R' ? 2 : 3) },
  { ratio: '9 : 7', name: '互补作用', labels: ['Y_R_（两对都有显性基因）', 'Y_rr + yyR_ + yyrr'],
    why: ['两对基因中只要有一对是隐性纯合（yy 或 rr），', '就表现同一种性状；只有 Y_R_ 表现另一种。', '例：香豌豆紫花 : 白花 = 9 : 7。'],
    cls: (g) => (g.y[0] === 'Y' && g.r[0] === 'R' ? 0 : 1) },
  { ratio: '9 : 6 : 1', name: '累加作用', labels: ['Y_R_（2 个显性基因）', 'Y_rr + yyR_（1 个）', 'yyrr（0 个）'],
    why: ['性状由显性基因的个数决定：Y_R_ 有 2 个显性基因（9），', 'Y_rr 和 yyR_ 各有 1 个（3 + 3 = 6），yyrr 没有（1）。'],
    cls: (g) => (g.y[0] === 'Y' && g.r[0] === 'R' ? 0 : g.y === 'yy' && g.r === 'rr' ? 2 : 1) },
  { ratio: '15 : 1', name: '抑制作用', labels: ['Y_ _ _ + yyR_（有显性基因）', 'yyrr（没有显性基因）'],
    why: ['只要有一个显性基因，就表现同一种性状（15）；', '只有 yyrr 表现另一种（1）。'],
    cls: (g) => (g.y === 'yy' && g.r === 'rr' ? 1 : 0) },
  { ratio: '9 : 3 : 4', name: '隐性上位', labels: ['Y_R_', 'Y_rr', 'yyR_ + yyrr'],
    why: ['yy 纯合时会把 R/r 掩盖掉：yyR_ 和 yyrr 表现相同', '（3 + 1 = 4）。Y_R_ 9，Y_rr 3。'],
    cls: (g) => (g.y[0] === 'Y' ? (g.r[0] === 'R' ? 0 : 1) : 2) },
  { ratio: '12 : 3 : 1', name: '显性上位', labels: ['Y_ _ _（有 Y）', 'yyR_', 'yyrr'],
    why: ['只要有 Y 就表现同一种性状（9 + 3 = 12）；', '没有 Y 时 R_ 表现第二种（3），yyrr 第三种（1）。'],
    cls: (g) => (g.y[0] === 'Y' ? 0 : g.r[0] === 'R' ? 1 : 2) },
];
const VCOL = ['#FFE066', '#FFB8A1', '#A8E6C1', '#A9C7FF', '#D4C6FF'];

/* ---------- 画图用的小部件 ---------- */

/** 皱粒豌豆的轮廓：一圈凹凸不平的弧线。 */
const wrinkle = (cx: number, cy: number, r: number, n = 7) => {
  const pts: [number, number][] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n - Math.PI / 2, rr = i % 2 ? r * 0.72 : r * 1.06;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n * 2 - 1], pts[0]);
  let d = `M${m0[0].toFixed(1)} ${m0[1].toFixed(1)}`;
  for (let i = 0; i < n * 2; i++) {
    const p = pts[i], m = mid(p, pts[(i + 1) % (n * 2)]);
    d += `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  return d + 'Z';
};

/** 一粒豌豆：颜色表示黄/绿，形状表示圆/皱。 */
function Pea({ x, y, r, ph }: { x: number; y: number; r: number; ph: Gam }) {
  const fill = ph[0] === 'Y' ? YELLOW : '#5CC27A', sw = Math.max(1.5, r / 6);
  if (ph[1] === 'R') return <circle cx={x} cy={y} r={r} fill={fill} stroke={INK} strokeWidth={sw} />;
  return (
    <g>
      <path d={wrinkle(x, y, r)} fill={fill} stroke={INK} strokeWidth={sw} strokeLinejoin="round" />
      {r >= 10 && <path d={`M${x - r * 0.4} ${y - r * 0.15}q${r * 0.25} ${r * 0.3} ${r * 0.55} 0M${x - r * 0.3} ${y + r * 0.3}q${r * 0.3} -${r * 0.25} ${r * 0.5} 0`} fill="none" stroke={INK} strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />}
    </g>
  );
}

/** 基因座：染色体上的一个小圆，里面写着遗传因子。 */
function Bead({ x, y, a, r = 11 }: { x: number; y: number; a: string; r?: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={'YR'.includes(a.toUpperCase()) ? '#BFD3FF' : '#FFD0B5'} stroke={INK} strokeWidth="2" />
      <text x={x} y={y + r * 0.38} fontSize={r * 1.25} fontWeight="900" fontStyle="italic" textAnchor="middle">{a}</text>
    </g>
  );
}

function Arrow({ x1, y1, x2, y2, color = INK, w = 3 }: { x1: number; y1: number; x2: number; y2: number; color?: string; w?: number }) {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * 7} y2={y2 - uy * 7} stroke={color} strokeWidth={w} strokeLinecap="round" />
      <path d={`M${x2} ${y2}l${-ux * 10 - uy * 5.5} ${-uy * 10 + ux * 5.5}l${uy * 11} ${-ux * 11}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

function Card({ x, y, w, h, title, color, right }: { x: number; y: number; w: number; h: number; title?: string; color?: string; right?: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {title && <text x={x + 12} y={y + 21} fontSize="13" fontWeight="700" fill={color ?? INK}>{title}</text>}
      {right && <text x={x + w - 12} y={y + 21} fontSize="14" fontWeight="900" textAnchor="end" fill={color ?? INK} fontFamily="var(--num)">{right}</text>}
    </g>
  );
}

/* ---------- 配子形成动画的几何 ---------- */

const CX = 192, CY = 250;
const cell = 64, GX = 104, GY = 114;
const smooth = (u: number) => { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); };
/** 0 还没开始，1 减Ⅰ前期，2 减Ⅰ后期，3 减Ⅰ末期到减Ⅱ中期，4 减Ⅱ后期，5 四个配子。 */
const phaseOf = (p: number) => (p <= 0 ? 0 : p < 0.2 ? 1 : p < 0.5 ? 2 : p < 0.7 ? 3 : p < 0.85 ? 4 : 5);
const PHASE_NAME = ['准备', '减数分裂Ⅰ前期', '减数分裂Ⅰ后期', '减Ⅰ末期 · 减Ⅱ中期', '减数分裂Ⅱ后期', '形成 4 个配子'];

/** 染色单体在分裂进程 p 时的位置和缩放。 */
const chromPos = (c: Chr, p: number, linked: boolean): [number, number, number] => {
  const u1 = smooth((p - 0.2) / 0.3), u2 = smooth((p - 0.5) / 0.1), u3 = smooth((p - 0.7) / 0.15);
  const kOff = linked ? 0 : c.k === 0 ? -20 : 20;
  const y0 = linked ? 0 : c.k === 0 ? -46 : 46;
  return [CX + c.sig * (30 + 40 * u1) + kOff * u2 + c.s * (18 - 9 * u2), CY + y0 * (1 - u2) + c.s * 62 * u3, 1 - 0.25 * u3];
};

/** 细胞膜：p < 0.5 是一个细胞，之后横缢成两个，再竖缢成四个。 */
const cellCircles = (p: number): [number, number, number][] => {
  if (p < 0.5) return [[CX, CY, 140]];
  const u = smooth((p - 0.5) / 0.1), v = smooth((p - 0.7) / 0.15);
  const d = 70 * u, r = 140 - 60 * u;
  if (v === 0) return [[CX - d, CY, r], [CX + d, CY, r]];
  return [[CX - 70, CY - 62 * v, r - 25 * v], [CX + 70, CY - 62 * v, r - 25 * v], [CX - 70, CY + 62 * v, r - 25 * v], [CX + 70, CY + 62 * v, r - 25 * v]];
};

/**
 * 自由组合定律：F₁（YyRr）形成配子时两对遗传因子自由组合 → 4×4 棋盘 → 9 种基因型、4 种表型 9 : 3 : 3 : 1；
 * 测交 1 : 1 : 1 : 1；拆分法 (3:1)(3:1)；连锁对照 3 : 1；9:3:3:1 的变式。
 */
export default function Dihybrid() {
  const [mode, setMode] = useState<Mode>('gametes');
  const [link, setLink] = useState<Link>('free');
  const [std, setStd] = useState(true); // true：P = YYRR × yyrr；false：P = YYrr × yyRR（重组类型 10/16 的陷阱）
  const [filled, setFilled] = useState(0);
  const [auto, setAuto] = useState(false);
  const [pick, setPick] = useState<Gam | null>(null);
  const [meio, setMeio] = useState(0);
  const [play, setPlay] = useState(false);
  const [arr, setArr] = useState(0);
  const [vi, setVi] = useState(0);
  const [total, setTotal] = useState(1600);
  const [quiz, setQuiz] = useState<number | null>(null);
  const filledRef = useRef(0), meioRef = useRef(0), acc = useRef(0);
  const { tasks, complete } = useTasks('dihybrid', [
    '填完 F₁ 自交的 4×4 棋盘，数出 9 : 3 : 3 : 1',
    '做一次测交，填出 1 : 1 : 1 : 1',
    '把两对基因放到同一对同源染色体上，填完棋盘并说明原因',
    '算出练一练里的答案',
  ]);

  // —— 模型：F₁ 的配子、棋盘、统计 ——
  const p1: Gam = std ? 'YR' : 'Yr', p2: Gam = std ? 'yr' : 'yR';
  const linked = link === 'linked';
  const f1: Gam[] = linked && mode !== 'variant' ? [p1, p2] : GAMS;
  const isTest = mode === 'test';
  const rows: Gam[] = isTest ? ['yr'] : f1, cols: Gam[] = f1;
  const n = rows.length * cols.length;
  const cells = rows.flatMap((rg, i) => cols.map((cg, j) => { const g = cross(rg, cg); return { g, ph: pheno(g), i, j }; }));
  const shown = mode === 'variant' ? n : Math.min(filled, n);
  const list = cells.slice(0, shown);
  const pc: Record<Gam, number> = { YR: 0, Yr: 0, yR: 0, yr: 0 };
  const gc: Record<string, number> = {};
  for (const c of list) { pc[c.ph]++; gc[gt(c.g)] = (gc[gt(c.g)] ?? 0) + 1; }
  const full = shown >= n;
  const ratio = `${pc.YR} : ${pc.Yr} : ${pc.yR} : ${pc.yr}`;
  const P1 = homo(p1), P2 = homo(p2);
  const recomb = GAMS.filter((g) => g !== p1 && g !== p2);
  const recombSum = recomb.reduce((s, g) => s + pc[g], 0);
  // 拆分法用的概率：自由组合时两对性状独立，连锁时由 2×2 棋盘直接数出来。
  const joint: Record<Gam, number> = { YR: 0, Yr: 0, yR: 0, yr: 0 };
  for (const rg of f1) for (const cg of f1) joint[pheno(cross(rg, cg))] += 1 / (f1.length * f1.length);
  const pY = joint.YR + joint.Yr, pR = joint.YR + joint.yR;
  const sg: Gam = pick ?? 'Yr', sYel = sg[0] === 'Y', sRnd = sg[1] === 'R'; // 拆分法里选中的那种表型
  const frac = (v: number) => `${Math.round(v * 16)}/16`;
  // 这一次减数分裂得到的两类配子（各 2 个）
  const gA: Gam = linked ? p1 : arr === 0 ? 'YR' : 'Yr';
  const gB: Gam = linked ? p2 : arr === 0 ? 'yr' : 'yR';
  const other = GAMS.filter((g) => g !== p1 && g !== p2);
  const genoRatio = (() => {
    const ks = GENOS.filter((k) => gc[k]);
    if (ks.length === 9) return `基因型比 = ${GENOS.map((k) => gc[k]).join(' : ')}`;
    if (ks.length > 1) return `${ks.join(' : ')} = ${ks.map((k) => gc[k]).join(' : ')}`;
    return '';
  })();

  const setF = (v: number) => { filledRef.current = v; setFilled(v); };
  /** 棋盘填满时：按当前模式判定任务。 */
  const finish = (m: Mode, l: Link) => {
    sfx.ding();
    if (m === 'self' && l === 'free') complete(0);
    if (m === 'test' && l === 'free') complete(1);
  };
  const step = () => {
    if (filledRef.current >= n) return;
    sfx.pop();
    const nf = filledRef.current + 1;
    setF(nf);
    if (nf >= n) finish(mode, link);
  };
  const fillAll = () => { sfx.tap(); setAuto(false); setF(n); finish(mode, link); };
  const clear = () => { sfx.tap(); setAuto(false); setF(0); };
  const startAuto = () => {
    sfx.tap();
    if (filledRef.current >= n) setF(0);
    acc.current = 0;
    setAuto(true);
  };
  useRaf(auto, (dt) => {
    acc.current += dt;
    if (acc.current < 0.3) return;
    acc.current = 0;
    const nf = Math.min(n, filledRef.current + 1);
    setF(nf);
    sfx.pop();
    if (nf >= n) { setAuto(false); finish(mode, link); }
  });

  useRaf(play, (dt) => {
    const before = phaseOf(meioRef.current);
    const nv = Math.min(1, meioRef.current + dt * 0.15);
    meioRef.current = nv;
    setMeio(nv);
    if (phaseOf(nv) !== before) sfx.pop();
    if (nv >= 1) { setPlay(false); sfx.ding(); }
  });
  const togglePlay = () => {
    sfx.tap();
    if (!play && meioRef.current >= 1) { meioRef.current = 0; setMeio(0); }
    setPlay(!play);
  };
  const setMeioBy = (v: number) => { setPlay(false); meioRef.current = v; setMeio(v); };

  const reset = () => { setAuto(false); setF(0); setPick(null); setQuiz(null); };
  const switchMode = (v: Mode) => { setMode(v); setPlay(false); reset(); if (v === 'split') setPick('Yr'); };
  const switchLink = (v: Link) => { setLink(v); reset(); };
  const switchStd = (v: boolean) => { setStd(v); reset(); };
  const togglePick = (g: Gam) => { sfx.tap(); setPick(pick === g ? null : g); };
  const answer = (i: number) => {
    setQuiz(i);
    if (i === 0) { sfx.success(); complete(2); } else sfx.fail();
  };

  /* ---------- 顶部：P → F₁ → 现在在做什么 ---------- */
  const modeText: Record<Mode, string> = {
    gametes: '的花粉母细胞 → 减数分裂 → 配子',
    self: linked ? '自交 → F₂（2×2 棋盘）' : '自交 → F₂（4×4 棋盘，16 种结合方式）',
    test: '× 绿色皱粒 yyrr（测交）→ 测交后代',
    split: '自交 → F₂：把两对性状拆开算',
    variant: '自交 → F₂：两对基因相互作用时的比例',
  };
  const strip = (
    <g>
      <rect x="8" y="6" width="804" height="42" rx="6" fill={MUTED} stroke={INK} strokeWidth="2" />
      <text x="22" y="33" fontSize="16" fontWeight="900">P</text>
      <Pea x={48} y={27} r={10} ph={p1} />
      <text x="64" y="33" fontSize="15" fontWeight="700" fontStyle="italic">{gt(P1)}</text>
      <text x="110" y="33" fontSize="15" fontWeight="700">×</text>
      <Pea x={132} y={27} r={10} ph={p2} />
      <text x="148" y="33" fontSize="15" fontWeight="700" fontStyle="italic">{gt(P2)}</text>
      <path d="M192 27h22m-7 -6l7 6l-7 6" fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <text x="224" y="33" fontSize="16" fontWeight="900">F₁</text>
      <Pea x={258} y={27} r={10} ph="YR" />
      <text x="274" y="33" fontSize="15" fontWeight="700" fontStyle="italic">YyRr</text>
      <text x="326" y="33" fontSize="14" fontWeight="700" fill={BLUE}>{modeText[mode]}</text>
    </g>
  );

  /* ---------- 模式一：配子形成 ---------- */
  const gametesView = () => {
    const chr: Chr[] = [];
    const add = (k: number, h: number, alleles: string[], offs: number[], sig: number, len: number) => {
      for (const s of [-1, 1]) chr.push({ k, h, s, sig, len, fill: k === 0 ? '#BFD3FF' : '#FFD0B5', loci: alleles.map((a, i) => ({ off: offs[i], a })) });
    };
    if (linked) {
      add(0, 0, [p1[0], p1[1]], [-22, 22], -1, 84);
      add(0, 1, [p2[0], p2[1]], [-22, 22], 1, 84);
    } else {
      add(0, 0, ['Y'], [-14], -1, 60);
      add(0, 1, ['y'], [-14], 1, 60);
      const sR = arr === 0 ? -1 : 1; // 排列①：R 和 Y 移向同一极；排列②：R 和 y 移向同一极
      add(1, 0, ['R'], [10], sR, 40);
      add(1, 1, ['r'], [10], -sR, 40);
    }
    const ph = phaseOf(meio);
    const u1 = smooth((meio - 0.2) / 0.3), u3 = smooth((meio - 0.7) / 0.15);
    const lines: string[][] = linked
      ? [
        ['Y 和 R 在同一条染色体上，y 和 r 在另一条上。', '点「▶ 播放」或拖动滑块。'],
        ['只有一对同源染色体，联会成一个四分体。', '两对基因在同一对同源染色体上。'],
        ['同源染色体分离：Y 与 y 分开，R、r 跟着分开。', '没有第二种排列，所以不会自由组合。'],
        ['形成两个次级性母细胞。', '每个细胞里只有一种染色体。'],
        ['姐妹染色单体分开。', '每个次级性母细胞分成两个细胞。'],
        [`这一次得到 2 个 ${gA} 和 2 个 ${gB}。`, 'F₁ 只有这两种配子，没有自由组合。'],
      ]
      : [
        ['F₁ 的两对遗传因子在两对同源染色体上。', '点「▶ 播放」或拖动滑块，看它怎样形成配子。'],
        ['同源染色体联会，形成两个四分体。', '每条染色体已复制，含两条姐妹染色单体。'],
        ['同源染色体分离：Y 与 y 分开，R 与 r 分开。', '非同源染色体自由组合：Y 可以和 R 一起走，也可以和 r 一起走。'],
        ['形成两个次级性母细胞，染色体数目减半。', '每个细胞里只剩每对同源染色体中的一条。'],
        ['姐妹染色单体分开，移向细胞两极。', '每个次级性母细胞分成两个细胞。'],
        [`这一次得到 2 个 ${gA} 和 2 个 ${gB}。`, '换成另一种排列，就得到另外两种配子。'],
      ];
    const arrRow = (y: number, left: string[], right: string[], gam: string, on: boolean, pick2: () => void, joined: boolean) => (
      <g onClick={pick2} style={{ cursor: 'pointer' }}>
        <rect x="390" y={y - 17} width="410" height="34" rx="4" fill={on ? '#FFF3BF' : 'transparent'} stroke={on ? INK : 'transparent'} strokeWidth="2" />
        {joined && <line x1="430" y1={y} x2="590" y2={y} stroke={INK} strokeWidth="5" strokeLinecap="round" />}
        {left.map((a, i) => <Bead key={`l${i}`} x={430 + i * 32} y={y} a={a} />)}
        {right.map((a, i) => <Bead key={`r${i}`} x={558 + i * 32} y={y} a={a} />)}
        <path d={`M408 ${y}h-12m5 -5l-5 5l5 5M612 ${y}h12m-5 -5l5 5l-5 5`} fill="none" stroke={SOFT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <text x="640" y={y + 5} fontSize="13" fontWeight="700">配子 {gam}</text>
      </g>
    );
    return (
      <g>
        <text x={CX} y={80} fontSize="14" fontWeight="700" textAnchor="middle">F₁ 的花粉母细胞（YyRr）</text>
        {cellCircles(meio).map(([x, y, r], i) => <circle key={`o${i}`} cx={x} cy={y} r={r} fill="none" stroke={INK} strokeWidth="5" />)}
        {cellCircles(meio).map(([x, y, r], i) => <circle key={`f${i}`} cx={x} cy={y} r={Math.max(0, r - 2.5)} fill="#FFF4DC" />)}
        {ph === 2 && chr.filter((c) => c.s === 1).map((c) => {
          const cxh = CX + c.sig * (30 + 40 * u1), yh = linked ? CY : CY + (c.k === 0 ? -46 : 46);
          return <Arrow key={`a${c.k}${c.h}`} x1={cxh + c.sig * 32} y1={yh} x2={cxh + c.sig * 52} y2={yh} color={SOFT} w={2.5} />;
        })}
        {chr.map((c, i) => {
          const [x, y, sc] = chromPos(c, meio, linked);
          const L = c.len * sc;
          const showBead = u3 > 0.05 || (c.sig < 0 ? c.s > 0 : c.s < 0);
          return (
            <g key={i}>
              <rect x={x - 6} y={y - L / 2} width="12" height={L} rx="6" fill={c.fill} stroke={INK} strokeWidth="2" />
              {showBead && c.loci.map((l) => (
                <g key={l.a}>
                  <circle cx={x} cy={y + l.off * sc} r="9" fill="#fff" stroke={INK} strokeWidth="1.5" />
                  <text x={x} y={y + l.off * sc + 4} fontSize="11.5" fontWeight="900" fontStyle="italic" textAnchor="middle">{l.a}</text>
                </g>
              ))}
            </g>
          );
        })}
        {ph === 5 && [-1, 1].flatMap((sg) => [-1, 1].map((s) => (
          <text key={`${sg}${s}`} x={CX + sg * 70} y={CY + s * 62 - 36} fontSize="15" fontWeight="900" fontStyle="italic" textAnchor="middle" paintOrder="stroke" stroke="#FFF4DC" strokeWidth="4" strokeLinejoin="round">{sg < 0 ? gA : gB}</text>
        )))}
        <text x={CX} y={418} fontSize="14" fontWeight="700" textAnchor="middle">{ph === 5 ? `这一次分裂得到：2 个 ${gA} + 2 个 ${gB}` : '拖动滑块或点「▶ 播放」，看减数分裂怎样形成配子'}</text>
        <text x={CX} y={438} fontSize="12.5" textAnchor="middle" fill={SOFT}>
          {ph === 5 ? (linked ? 'F₁ 只有这两种配子' : `换成排列${arr === 0 ? '②' : '①'}，得到 2 个 ${arr === 0 ? 'Yr' : 'YR'} + 2 个 ${arr === 0 ? 'yR' : 'yr'}`) : ' '}
        </text>

        {linked ? (
          <>
            <Card x={384} y={60} w={422} h={138} title="两对基因在同一对同源染色体上：只有一种排列" />
            {arrRow(112, [p1[0], p1[1]], [p2[0], p2[1]], `${p1}、${p2}`, true, () => {}, true)}
            <text x="396" y="184" fontSize="12.5" fontWeight="700" fill={RED}>不考虑互换：没有 {other.join('、')} 配子</text>
          </>
        ) : (
          <>
            <Card x={384} y={60} w={422} h={138} title="减数分裂Ⅰ后期：非同源染色体有两种排列方式" />
            {arrRow(108, ['Y', 'R'], ['y', 'r'], 'YR、yr', arr === 0, () => setArr(0), false)}
            {arrRow(142, ['Y', 'r'], ['y', 'R'], 'Yr、yR', arr === 1, () => setArr(1), false)}
            <text x="396" y="184" fontSize="12.5" fontWeight="700" fill={GREEN}>两种排列机会均等 → 四种配子各占 1/4</text>
          </>
        )}
        <Card x={384} y={206} w={422} h={122} title="F₁ 产生的配子" right={linked ? '1 : 1' : '1 : 1 : 1 : 1'} color={GREEN} />
        {f1.map((g, i) => (
          <g key={g}>
            <circle cx={424 + i * 96} cy={262} r="19" fill="#fff" stroke={INK} strokeWidth="2.5" />
            <text x={424 + i * 96} y={268} fontSize="17" fontWeight="900" fontStyle="italic" textAnchor="middle">{g}</text>
            <text x={424 + i * 96} y={304} fontSize="14" fontWeight="700" textAnchor="middle" fontFamily="var(--num)">{linked ? '1/2' : '1/4'}</text>
          </g>
        ))}
        {linked && (
          <>
            <text x="580" y="258" fontSize="13" fontWeight="700" fill={RED}>没有 {other.join('、')} 两种配子</text>
            <text x="580" y="280" fontSize="12" fill={SOFT}>（不考虑互换）</text>
          </>
        )}
        <Card x={384} y={336} w={422} h={116} title={`现在：${PHASE_NAME[ph]}`} color={BLUE} />
        {lines[ph].map((t, i) => <text key={i} x="396" y={379 + i * 20} fontSize="12.5">{t}</text>)}
        <text x="396" y="439" fontSize="12.5" fontWeight="700" fill={VIOLET}>{linked ? '自由组合的前提：非同源染色体上的非等位基因' : '实质：非同源染色体上的非等位基因自由组合'}</text>
      </g>
    );
  };

  /* ---------- 模式二、三：棋盘（F₁ 自交 / 测交） ---------- */
  const boardView = () => {
    const R = rows.length, C = cols.length;
    const share = linked ? '1/2' : '1/4';
    const topLabel = isTest ? `F₁ 的配子（花粉，各占 ${share}）` : `雄配子（花粉，各占 ${share}）`;
    const sideLabel = isTest ? 'yyrr 的配子' : '雌配子（卵细胞）';
    const ratioLine = `黄圆 : 黄皱 : 绿圆 : 绿皱 = ${ratio}`;
    const phenoRows = (y0: number, tot: number) => GAMS.map((g, i) => {
      const yy = y0 + i * 24, c = pc[g], on = pick === g;
      return (
        <g key={g} onClick={() => togglePick(g)} style={{ cursor: 'pointer' }}>
          <rect x="392" y={yy - 17} width="406" height="23" rx="4" fill={on ? PH[g].fill : 'transparent'} stroke={on ? PH[g].line : 'transparent'} strokeWidth="2" />
          <Pea x={408} y={yy - 5} r={8} ph={g} />
          <text x="424" y={yy} fontSize="13" fontWeight="700" fill={c ? INK : SOFT}>{PH[g].name}</text>
          <text x="520" y={yy} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)" fill={c ? INK : SOFT}>{c} 格</text>
          <text x="566" y={yy} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)" fill={c ? INK : SOFT}>{c}/{tot}</text>
          <rect x="576" y={yy - 11} width="210" height="12" rx="3" fill={MUTED} />
          <rect x="576" y={yy - 11} width={(210 * c) / tot} height="12" rx="3" fill={PH[g].line} />
        </g>
      );
    });
    const flow = [
      '观察：F₁ 自交，F₂ 出现 9 : 3 : 3 : 1',
      linked ? `假说：F₁ 只产生 ${p1}、${p2} 两种配子` : '假说：F₁ 产生 4 种配子，比例相等',
      linked ? '演绎：F₁ × yyrr，后代应为 1 : 1' : '演绎：F₁ × yyrr，后代应为 1 : 1 : 1 : 1',
      `验证：实际测交后代 ${linked ? '1 : 1' : '1 : 1 : 1 : 1'}${full ? ' ✔' : ''}`,
    ];
    const quizOpts = [`F₁ 只产生 ${p1}、${p2} 两种配子，随机结合`, '四种配子比例不相等，Yr、yR 很少', 'F₂ 的隐性性状没有表现出来'];
    const quizFb = quiz === null ? '' : quiz === 0 ? '✔ 棋盘只有 4 格：YYRR : YyRr : yyrr = 1 : 2 : 1' : quiz === 1 ? '✘ 不考虑互换时 Yr、yR 根本不产生' : '✘ 绿皱 yyrr 有 1 格，占 1/4';
    return (
      <g>
        <text x={GX + (C * cell) / 2} y={66} fontSize="12" fontWeight="700" textAnchor="middle" fill={SOFT}>{topLabel}</text>
        {cols.map((g, j) => {
          const x = GX + cell * j + cell / 2;
          return <g key={`c${j}`}><circle cx={x} cy={GY - 24} r="17" fill="#fff" stroke={INK} strokeWidth="2.5" /><text x={x} y={GY - 18} fontSize="16" fontWeight="900" fontStyle="italic" textAnchor="middle">{g}</text></g>;
        })}
        <text x={34} y={GY + (R * cell) / 2} fontSize="12" fontWeight="700" textAnchor="middle" fill={SOFT} transform={`rotate(-90 34 ${GY + (R * cell) / 2})`}>{sideLabel}</text>
        {rows.map((g, i) => {
          const y = GY + cell * i + cell / 2;
          return <g key={`r${i}`}><circle cx={GX - 30} cy={y} r="17" fill="#fff" stroke={INK} strokeWidth="2.5" /><text x={GX - 30} y={y + 6} fontSize="16" fontWeight="900" fontStyle="italic" textAnchor="middle">{g}</text></g>;
        })}
        {cells.map((c, k) => {
          const x = GX + cell * c.j, y = GY + cell * c.i, on = k < shown, hit = on && pick === c.ph, dim = on && pick !== null && c.ph !== pick;
          return (
            <g key={k} opacity={dim ? 0.3 : 1}>
              <rect x={x} y={y} width={cell} height={cell} fill={on ? PH[c.ph].fill : '#fff'} stroke={hit ? PH[c.ph].line : INK} strokeWidth={hit ? 4 : 2.5} strokeDasharray={on ? undefined : '5 4'} />
              {on ? (
                <>
                  <Pea x={x + cell / 2} y={y + 22} r={12} ph={c.ph} />
                  <text x={x + cell / 2} y={y + 53} fontSize="12.5" fontWeight="900" fontStyle="italic" textAnchor="middle">{gt(c.g)}</text>
                </>
              ) : <text x={x + cell / 2} y={y + 39} fontSize="20" textAnchor="middle" fill="#C9C5BB">?</text>}
            </g>
          );
        })}

        {isTest ? (
          <>
            <text x="24" y="198" fontSize="13.5" fontWeight="700">测交后代（已填 {shown}/{n} 格）　{ratioLine}</text>
            {flow.map((t, i) => (
              <g key={i}>
                <rect x="24" y={214 + i * 48} width="336" height="38" rx="5" fill={i === 3 && full ? '#D6F5E3' : '#fff'} stroke={INK} strokeWidth="2.5" />
                <circle cx="44" cy={233 + i * 48} r="11" fill={INK} />
                <text x="44" y={237.5 + i * 48} fontSize="13" fontWeight="900" textAnchor="middle" fill="#fff">{i + 1}</text>
                <text x="64" y={238 + i * 48} fontSize="13" fontWeight={i === 3 ? 700 : 500}>{t}</text>
                {i < 3 && <path d={`M192 ${262 + i * 48}l-5 -7h10z`} fill={SOFT} />}
              </g>
            ))}
            <text x="24" y="432" fontSize="14" fontWeight="700" fill={full ? (linked ? RED : GREEN) : SOFT}>
              {full ? (linked ? '结论：没有发生自由组合（连锁）' : '结论：自由组合定律成立') : `把 ${n} 格填满，验证第 3 步的预测`}
            </text>
          </>
        ) : (
          <>
            {linked && (
              <g>
                <Card x={14} y={252} w={356} h={126} title={full ? '为什么 F₂ 变成了 3 : 1？' : '把棋盘填满，再回答这个问题'} color={BLUE} />
                {full && quizOpts.map((t, i) => (
                  <g key={i} onClick={() => answer(i)} style={{ cursor: 'pointer' }}>
                    <rect x="22" y={283 + i * 24} width="340" height="22" rx="4" fill={quiz === i ? (i === 0 ? '#D6F5E3' : '#FFE3E0') : MUTED} stroke={quiz === i ? INK : 'transparent'} strokeWidth="1.5" />
                    <text x="30" y={299 + i * 24} fontSize="12.5" fontWeight={quiz === i ? 700 : 500}>{'ABC'[i]}. {t}</text>
                  </g>
                ))}
                {full && quiz !== null && <text x="26" y="369" fontSize="12" fontWeight="700" fill={quiz === 0 ? GREEN : RED}>{quizFb}</text>}
              </g>
            )}
            <text x="24" y="396" fontSize="13.5" fontWeight="700">F₂（已填 {shown}/{n} 格）　{ratioLine}</text>
            {linked ? (
              <>
                <text x="24" y="418" fontSize="13" fill={SOFT}>和自由组合时的 9 : 3 : 3 : 1 相比，只剩两种表型</text>
                <text x="24" y="440" fontSize="13" fontWeight="700" fill={RED}>原因：F₁ 只产生 2 种配子，没有自由组合</text>
              </>
            ) : (
              <>
                <text x="24" y="418" fontSize="13">重组类型（与亲本不同的表型）：{recomb.map((g) => PH[g].short).join(' + ')} = {recombSum}/16</text>
                <text x="24" y="440" fontSize="13" fontWeight="700" fill={GREEN}>拆分法：(3 : 1) × (3 : 1) = 9 : 3 : 3 : 1</text>
              </>
            )}
          </>
        )}

        <Card x={384} y={60} w={422} h={136} title={`表型统计 · 已填 ${shown}/${n} 格（点一行高亮）`} right={ratio} />
        {phenoRows(104, n)}
        {isTest ? (
          <>
            <Card x={384} y={204} w={422} h={116} title="为什么测交能检验 F₁ 产生的配子？" />
            <text x="396" y="248" fontSize="13">{linked ? `F₁（YyRr）只产生 ${p1}、${p2} 两种配子，各占 1/2` : 'F₁（YyRr）产生 4 种配子：YR、Yr、yR、yr，各占 1/4'}</text>
            <text x="396" y="270" fontSize="13">yyrr 只产生 yr 一种配子，不会掩盖 F₁ 配子的差别</text>
            <text x="396" y="292" fontSize="13" fontWeight="700" fill={GREEN}>所以后代的表现型正好反映 F₁ 配子的种类和比例</text>
            <Card x={384} y={328} w={422} h={124} title="测交结果" />
            <text x="396" y="380" fontSize="28" fontWeight="900" fontFamily="var(--num)" fill={GREEN}>{ratio}</text>
            <text x="396" y="406" fontSize="13" fontWeight="700">{full ? (linked ? 'F₁ 只有两种配子 → 没有自由组合' : '四种配子比例相等 → 自由组合定律成立') : `已填 ${shown}/${n} 格，填满后看比例`}</text>
            <text x="396" y="432" fontSize="12" fill={SOFT}>陷阱：若待测个体是纯合子 YYRR，测交后代全是黄圆</text>
          </>
        ) : (
          <>
            <Card x={384} y={204} w={422} h={124} title={`基因型统计（已出现 ${Object.keys(gc).length} 种）`} />
            {GENOS.map((k, i) => (
              <text key={k} x={398 + (i % 3) * 136} y={249 + Math.floor(i / 3) * 21} fontSize="13" fontWeight="900" fontStyle="italic" fill={gc[k] ? INK : '#C9C5BB'}>
                {k}<tspan dx="6" fontFamily="var(--num)" fontStyle="normal">{gc[k] ?? 0}</tspan>
              </text>
            ))}
            <text x="396" y="316" fontSize="12.5" fontWeight="700" fill={full ? BLUE : SOFT}>{full ? genoRatio : '（填满 16 格后化简比例）'}</text>
            <Card x={384} y={336} w={422} h={116} title="重组类型 · 拆分法" />
            {linked ? (
              <>
                <text x="396" y="380" fontSize="12.5">两对基因在同一对同源染色体上（不考虑互换）</text>
                <text x="396" y="402" fontSize="14" fontWeight="700" fill={ORANGE}>F₁ 只产生 {p1}、{p2} 两种配子</text>
                <text x="396" y="424" fontSize="12.5" fontWeight="700" fill={GREEN}>自由组合的前提：非同源染色体上的非等位基因</text>
                <text x="396" y="444" fontSize="12" fill={SOFT}>把「基因位置」切回非同源染色体，再填一次棋盘对比</text>
              </>
            ) : (
              <>
                <text x="396" y="380" fontSize="12.5">亲本是 {PH[p1].short} 和 {PH[p2].short}，与亲本不同的表型是 {recomb.map((g) => PH[g].short).join('、')}</text>
                <text x="396" y="402" fontSize="14" fontWeight="700" fill={ORANGE}>重组类型占 {recomb.map((g) => pc[g]).join(' + ')} = {recombSum}/16</text>
                <text x="396" y="424" fontSize="12.5" fontWeight="700" fill={GREEN}>拆分法：(3 : 1) × (3 : 1) = 9 : 3 : 3 : 1</text>
                <text x="396" y="444" fontSize="12" fontWeight="700" fill={RED}>{std ? '陷阱：若亲本是 YYrr × yyRR，重组类型占 10/16' : '注意：亲本换成 YYrr × yyRR，重组类型是 9 + 1 = 10/16'}</text>
              </>
            )}
          </>
        )}
      </g>
    );
  };

  /* ---------- 模式四：拆分法 ---------- */
  const splitView = () => {
    const TX = 112, TY = 96, CW = 116, CH = 100;
    const cells4: [Gam, number, number][] = [['YR', 0, 0], ['Yr', 0, 1], ['yR', 1, 0], ['yr', 1, 1]];
    return (
      <g>
        <Card x={14} y={60} w={356} h={392} title="拆分法：每对性状各按分离定律算" />
        {(['R', 'r'] as const).map((a, j) => {
          const cx = TX + j * CW + CW / 2;
          return (
            <g key={a}>
              <Pea x={cx - 32} y={TY - 16} r={9} ph={a === 'R' ? 'YR' : 'Yr'} />
              <text x={cx - 16} y={TY - 11} fontSize="13" fontWeight="700">{a === 'R' ? '圆粒' : '皱粒'} {frac(a === 'R' ? pR : 1 - pR)}</text>
            </g>
          );
        })}
        {(['Y', 'y'] as const).map((a, i) => {
          const cy = TY + i * CH + CH / 2;
          return (
            <g key={a}>
              <Pea x={36} y={cy - 4} r={9} ph={a === 'Y' ? 'YR' : 'yR'} />
              <text x="50" y={cy + 1} fontSize="13" fontWeight="700">{a === 'Y' ? '黄色' : '绿色'}</text>
              <text x="80" y={cy + 1} fontSize="13" fontWeight="700" fontFamily="var(--num)">{frac(a === 'Y' ? pY : 1 - pY)}</text>
            </g>
          );
        })}
        {cells4.map(([ph, i, j]) => {
          const x = TX + j * CW, y = TY + i * CH, on = ph === sg;
          const pr = linked ? (joint[ph] === 0 ? '不能相乘' : '2 种配子结合') : `${frac(ph[0] === 'Y' ? pY : 1 - pY)} × ${frac(ph[1] === 'R' ? pR : 1 - pR)}`;
          return (
            <g key={ph} onClick={() => togglePick(ph)} style={{ cursor: 'pointer' }}>
              <rect x={x} y={y} width={CW} height={CH} fill={on ? PH[ph].fill : '#fff'} stroke={on ? PH[ph].line : INK} strokeWidth={on ? 4 : 2.5} />
              <Pea x={x + 24} y={y + 24} r={11} ph={ph} />
              <text x={x + CW / 2 + 14} y={y + 34} fontSize="22" fontWeight="900" textAnchor="middle" fontFamily="var(--num)">{frac(joint[ph])}</text>
              <text x={x + CW / 2} y={y + 62} fontSize="12" textAnchor="middle" fill={linked && joint[ph] === 0 ? RED : SOFT}>{pr}</text>
              <text x={x + CW / 2} y={y + 84} fontSize="13" fontWeight="700" textAnchor="middle">{PH[ph].name}</text>
            </g>
          );
        })}
        <text x="192" y="328" fontSize="16" fontWeight="900" textAnchor="middle" fill={linked ? RED : INK}>{linked ? '连锁：F₂ 黄圆 : 绿皱 = 3 : 1' : '(3 : 1) × (3 : 1) = 9 : 3 : 3 : 1'}</text>
        <text x="192" y="352" fontSize="12.5" textAnchor="middle" fill={SOFT}>{linked ? '两对性状不独立，所以不能拆开相乘' : '每对性状都按 3 : 1 分离，再把两个分数相乘'}</text>
        <text x="192" y="386" fontSize="12.5" textAnchor="middle">{GAMS.map((q) => `${PH[q].short} ${frac(joint[q])}`).join(' · ')}</text>
        <text x="192" y="412" fontSize="12.5" textAnchor="middle" fill={SOFT}>点格子或用下面的按钮选一种表型</text>
        <text x="192" y="436" fontSize="12.5" textAnchor="middle" fill={SOFT}>（杂合子自交：显性 3/4，隐性 1/4）</text>

        <Card x={384} y={60} w={422} h={392} title="用拆分法算概率" />
        <text x="396" y="106" fontSize="13">黄色（Y_）：{frac(pY)}　　绿色（yy）：{frac(1 - pY)}</text>
        <text x="396" y="128" fontSize="13">圆粒（R_）：{frac(pR)}　　皱粒（rr）：{frac(1 - pR)}</text>
        <text x="396" y="162" fontSize="16" fontWeight="900" fill={ORANGE}>
          P（{PH[sg].name}）{linked ? '=' : `= ${frac(sYel ? pY : 1 - pY)} × ${frac(sRnd ? pR : 1 - pR)} =`} {frac(joint[sg])}
        </text>
        <text x="396" y="188" fontSize="14" fontWeight="700">F₂ 共 {total} 株 → 约 {Math.round(total * joint[sg])} 株</text>
        <line x1="396" x2="794" y1="204" y2="204" stroke={INK} strokeOpacity="0.25" />
        {linked ? (
          <>
            <text x="396" y="230" fontSize="13" fontWeight="700" fill={BLUE}>连锁时不能这样算</text>
            <text x="396" y="256" fontSize="13">F₁ 只产生 {p1}、{p2} 两种配子</text>
            <text x="396" y="280" fontSize="13">两对性状不独立：P（黄皱）= 0，P（绿圆）= 0</text>
            <text x="396" y="304" fontSize="13" fontWeight="700" fill={RED}>所以不能把 3/4 和 1/4 直接相乘</text>
            <text x="396" y="340" fontSize="13" fill={SOFT}>自由组合时才能拆开算：</text>
            <text x="396" y="364" fontSize="15" fontWeight="900" fill={GREEN}>(3 : 1) × (3 : 1) = 9 : 3 : 3 : 1</text>
          </>
        ) : (
          <>
            <text x="396" y="230" fontSize="13" fontWeight="700" fill={BLUE}>基因型也能拆开算</text>
            {['YYRR', 'YYrr', 'yyRR', 'yyrr'].map((k, i) => (
              <text key={k} x="396" y={254 + i * 21} fontSize="13"><tspan fontStyle="italic" fontWeight="700">{k}</tspan>：1/4 × 1/4 = 1/16</text>
            ))}
            <text x="396" y="350" fontSize="13">F₂ 黄色圆粒中纯合子（YYRR）占：</text>
            <text x="396" y="374" fontSize="16" fontWeight="900" fill={GREEN}>1/16 ÷ 9/16 = 1/9 ≈ 0.111</text>
            <text x="396" y="398" fontSize="12" fill={SOFT}>（练一练第 3 问）</text>
          </>
        )}
        <text x="396" y="434" fontSize="12.5" fontWeight="700" fill={VIOLET}>前提：两对基因自由组合（位于非同源染色体上）</text>
      </g>
    );
  };

  /* ---------- 模式五：9 : 3 : 3 : 1 的变式 ---------- */
  const variantView = () => {
    const v = VARIANTS[vi];
    const cnt = [0, 0, 0, 0];
    for (const c of cells) cnt[v.cls(c.g)]++;
    return (
      <g>
        <text x={GX + 128} y={66} fontSize="12" fontWeight="700" textAnchor="middle" fill={SOFT}>雄配子（花粉，各占 1/4）</text>
        {cols.map((g, j) => {
          const x = GX + cell * j + cell / 2;
          return <g key={`c${j}`}><circle cx={x} cy={GY - 24} r="17" fill="#fff" stroke={INK} strokeWidth="2.5" /><text x={x} y={GY - 18} fontSize="16" fontWeight="900" fontStyle="italic" textAnchor="middle">{g}</text></g>;
        })}
        <text x={34} y={GY + 128} fontSize="12" fontWeight="700" textAnchor="middle" fill={SOFT} transform={`rotate(-90 34 ${GY + 128})`}>雌配子（卵细胞）</text>
        {rows.map((g, i) => {
          const y = GY + cell * i + cell / 2;
          return <g key={`r${i}`}><circle cx={GX - 30} cy={y} r="17" fill="#fff" stroke={INK} strokeWidth="2.5" /><text x={GX - 30} y={y + 6} fontSize="16" fontWeight="900" fontStyle="italic" textAnchor="middle">{g}</text></g>;
        })}
        {cells.map((c, k) => {
          const x = GX + cell * c.j, y = GY + cell * c.i, cls = v.cls(c.g);
          return (
            <g key={k}>
              <rect x={x} y={y} width={cell} height={cell} fill={VCOL[cls]} stroke={INK} strokeWidth="2.5" />
              <text x={x + 9} y={y + 18} fontSize="12" fontWeight="700" fill={SOFT}>{'①②③④'[cls]}</text>
              <text x={x + cell / 2} y={y + 42} fontSize="14" fontWeight="900" fontStyle="italic" textAnchor="middle">{gt(c.g)}</text>
            </g>
          );
        })}
        <text x="24" y="396" fontSize="13.5" fontWeight="700">F₂ 的 16 格按 {v.ratio} 分成 {v.labels.length} 类</text>
        <text x="24" y="420" fontSize="13" fill={SOFT}>把 Y/y 看成 A/a、R/r 看成 B/b，就是教材里的变式</text>
        <text x="24" y="442" fontSize="13" fontWeight="700" fill={GREEN}>只有 9 : 3 : 3 : 1 才是两对基因互不干扰</text>

        <Card x={384} y={60} w={422} h={392} title={`${v.name}　${v.ratio}`} color={BLUE} />
        {v.why.map((t, i) => <text key={i} x="396" y={108 + i * 21} fontSize="13">{t}</text>)}
        {v.labels.map((t, i) => {
          const yy = 208 + i * 40;
          return (
            <g key={i}>
              <rect x="396" y={yy - 14} width="18" height="18" rx="3" fill={VCOL[i]} stroke={INK} strokeWidth="2" />
              <text x="422" y={yy} fontSize="13" fontWeight="700">{'①②③④'[i]} {t}</text>
              <text x="794" y={yy} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)">{cnt[i]} 格</text>
              <rect x="396" y={yy + 8} width="398" height="10" rx="3" fill={MUTED} />
              <rect x="396" y={yy + 8} width={(398 * cnt[i]) / 16} height="10" rx="3" fill={VCOL[i]} stroke={INK} strokeWidth="1" />
            </g>
          );
        })}
        <text x="396" y="412" fontSize="13" fontWeight="700" fill={GREEN}>比例 = {v.ratio}</text>
        <text x="396" y="436" fontSize="12" fill={SOFT}>两对基因相互作用时，9 : 3 : 3 : 1 会变成这些比例</text>
      </g>
    );
  };

  /* ---------- 讲解 ---------- */
  const ph = phaseOf(meio);
  const say = (() => {
    if (mode === 'gametes') {
      if (linked) {
        if (ph === 0) return <>「连锁」对照：Y 和 R 在<b>同一条</b>染色体上，y 和 r 在另一条上。不考虑互换，F₁ 只能产生 <b>{p1}、{p2}</b> 两种配子。点「▶ 播放」看看。</>;
        if (ph === 1) return <>减数分裂Ⅰ前期：只有一对同源染色体，联会成一个四分体。Y 和 R 在同一条染色体上，y 和 r 在另一条上。</>;
        if (ph === 2) return <>减数分裂Ⅰ后期：只有一对同源染色体，Y、y 分离时 R、r 跟着走，<b>没有第二种排列</b>，所以不会自由组合。</>;
        if (ph < 5) return <>减数分裂Ⅱ：姐妹染色单体分开，每个次级性母细胞分成两个细胞。</>;
        return <>分裂结束：4 个配子是 2 个 {p1} 和 2 个 {p2}，<b>各占 1/2</b>。没有 {other.join('、')}，所以 F₂ 的性状不会自由组合。切到「F₁ 自交」填棋盘，看比例变成多少。</>;
      }
      if (ph === 0) return <>F₁（YyRr）的两对遗传因子分别在<b>两对同源染色体</b>上：Y/y 在一对上，R/r 在另一对上。点「▶ 播放」，看它怎样产生配子。</>;
      if (ph === 1) return <>减数分裂Ⅰ前期：每对同源染色体联会。Y 和 y、R 和 r 已经在各自的染色体上。</>;
      if (ph === 2) return <>减数分裂Ⅰ后期：同源染色体分离，Y 和 y 分开、R 和 r 分开；<b>非同源染色体自由组合</b>——排列① Y 和 R 一起走，排列② Y 和 r 一起走。</>;
      if (ph === 3) return <>减Ⅰ末期形成两个次级性母细胞，染色体数目减半。每个细胞里只剩每对同源染色体中的一条。</>;
      if (ph === 4) return <>减数分裂Ⅱ：姐妹染色单体分开，每个次级性母细胞再分成两个。</>;
      return <>这一次分裂得到 2 个 {gA} 和 2 个 {gB}。换成排列{arr === 0 ? '②' : '①'}就得到另外两种。两种排列机会均等，所以四种配子 <b>YR : Yr : yR : yr = 1 : 1 : 1 : 1</b>。</>;
    }
    if (mode === 'self') {
      if (!full) return <>F₁ 自交：YyRr 产生 {f1.length} 种配子（各占 {linked ? '1/2' : '1/4'}），雌雄配子随机结合。用「填一格」或「自动填满」把棋盘填起来，一边填一边数：现在已填 {shown}/{n} 格。</>;
      if (linked) {
        if (quiz === 0) return <>对了！F₁ 只有 {p1}、{p2} 两种配子，棋盘只有 4 格：YYRR : YyRr : yyrr = 1 : 2 : 1，所以黄圆 : 绿皱 = <b>3 : 1</b>。自由组合的前提是<b>非同源染色体上的非等位基因</b>。</>;
        if (quiz === 1) return <>不对。不考虑互换时，Yr、yR <b>根本不产生</b>，不是「很少」。再选一次。</>;
        if (quiz === 2) return <>不对。绿皱 yyrr 有 1 格，占 1/4，隐性性状照样出现。再选一次。</>;
        return <>棋盘只有 4 格：黄圆 3 格、绿皱 1 格，<b>3 : 1</b>。想一想为什么：在左边选一个解释。</>;
      }
      if (pick) return <>高亮的是<b>{PH[pick].name}</b>：{pc[pick]} 格，占 {pc[pick]}/16。点「拆分法」可以看这个分数是怎样用 3/4 × 1/4 算出来的。</>;
      return <>16 格填满：4 种表型 <b>9 : 3 : 3 : 1</b>，9 种基因型 <b>1 : 2 : 2 : 4 : 1 : 2 : 1 : 2 : 1</b>。与亲本（{PH[p1].short}、{PH[p2].short}）不同的重组类型是{recomb.map((g) => PH[g].short).join('、')}，占 <b>{recombSum}/16</b>。{std ? '试试把亲本换成 YYrr × yyRR，重组类型会变成多少？' : '注意：亲本是黄皱和绿圆时，重组类型是黄圆和绿皱，占 10/16，不是 6/16。'}</>;
    }
    if (mode === 'test') {
      if (!full) return <>测交：F₁（YyRr）× yyrr。yyrr 只产生 yr 一种配子，后代的表现型就是 F₁ 的那种配子。把 {n} 格填满，看是不是 {linked ? '1 : 1' : '1 : 1 : 1 : 1'}。</>;
      if (linked) return <>测交后代 {ratio}：只有两种表现型。F₁ 只产生 {p1}、{p2} 两种配子，没有自由组合。</>;
      return <>测交后代 <b>1 : 1 : 1 : 1</b>，和演绎推理的预测完全一致：F₁ 确实产生 4 种比例相等的配子，<b>自由组合定律成立</b>。</>;
    }
    if (mode === 'split') {
      if (linked) return <>连锁时两对性状<b>不独立</b>：F₁ 只有 {p1}、{p2} 两种配子，P（黄皱）= 0、P（绿圆）= 0，所以<b>不能</b>把 3/4 和 1/4 相乘。</>;
      return <>拆分法：黄色 : 绿色 = 3 : 1，圆粒 : 皱粒 = 3 : 1，两对性状独立，概率直接相乘。<b>P（{PH[sg].name}）= {frac(sYel ? pY : 1 - pY)} × {frac(sRnd ? pR : 1 - pR)} = {frac(joint[sg])}</b>，{total} 株里约 {Math.round(total * joint[sg])} 株。</>;
    }
    const v = VARIANTS[vi];
    return <>变式「{v.name}」：F₂ 的 16 格按 {v.ratio} 分成 {v.labels.length} 类。{v.why.join('')} 棋盘着色能帮你看清哪几格合成一类。</>;
  })();
  const mood = mode === 'self' && linked && (quiz === 1 || quiz === 2) ? 'oops'
    : (mode === 'gametes' && ph === 5) || ((mode === 'self' || mode === 'test') && full) ? 'wow'
      : mode === 'split' && linked ? 'think' : 'happy';

  const items: [string, ReactNode][] = mode === 'gametes'
    ? [['F₁ 的配子', linked ? `${p1}、${p2}` : 'YR、Yr、yR、yr'], ['配子比例', linked ? '1 : 1' : '1 : 1 : 1 : 1'], ['基因位置', linked ? '同一对同源染色体' : '非同源染色体'], ['分裂进程', `${Math.round(meio * 100)}%`]]
    : mode === 'self' || mode === 'test'
      ? [['杂交组合', isTest ? 'YyRr × yyrr' : `${gt(P1)} × ${gt(P2)}`], ['F₁ 的配子', `${f1.length} 种`], ['已填格子', `${shown}/${n}`], [isTest ? '测交后代比例' : 'F₂ 表型比', ratio]]
      : mode === 'split'
        ? [[`P（${PH[sg].name}）`, frac(joint[sg])], ['F₂ 株数', `${total} 株`], ['约', `${Math.round(total * joint[sg])} 株`], ['拆分', linked ? '不能相乘' : '(3:1)(3:1)']]
        : [['变式', VARIANTS[vi].ratio], ['名称', VARIANTS[vi].name], ['分成的类别', `${VARIANTS[vi].labels.length} 类`], ['棋盘', '16 格']];

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="自由组合定律：配子形成、4×4 棋盘、测交、拆分法与连锁对照">
      <rect width={W} height={H} fill={PAPER} />
      {strip}
      {mode === 'gametes' && gametesView()}
      {(mode === 'self' || mode === 'test') && boardView()}
      {mode === 'split' && splitView()}
      {mode === 'variant' && variantView()}
    </svg>
  );

  return (
    <ItemShell
      id="dihybrid"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['gametes', '配子形成'], ['self', 'F₁ 自交'], ['test', '测交'], ['split', '拆分法'], ['variant', '9:3:3:1 变式']]} />
          {mode === 'gametes' && (
            <>
              <Slider label="减数分裂进程" value={Math.round(meio * 100)} min={0} max={100} step={1} unit="%" onChange={setMeioBy} color="var(--cobalt)" />
              <button type="button" className="btn sm sun" onClick={togglePlay}>{play ? '暂停' : '▶ 播放'}</button>
              {!linked && <Seg value={String(arr)} onChange={(v) => setArr(v === '0' ? 0 : 1)} options={[['0', '排列① YR、yr'], ['1', '排列② Yr、yR']]} />}
            </>
          )}
          {(mode === 'self' || mode === 'test') && (
            <>
              <button type="button" className="btn sm sun" onClick={step} disabled={full}>填一格</button>
              <button type="button" className="btn sm" onClick={auto ? () => setAuto(false) : startAuto}>{auto ? '暂停' : '自动填满'}</button>
              <button type="button" className="btn sm" onClick={fillAll}>一键填满</button>
              <button type="button" className="btn sm ghost" onClick={clear} disabled={!filled}>清空</button>
            </>
          )}
          {mode === 'split' && (
            <>
              <Seg value={sg} onChange={setPick} options={GAMS.map((q) => [q, PH[q].name] as [Gam, string])} />
              <Slider label="F₂ 株数" value={total} min={100} max={3200} step={100} unit="株" onChange={setTotal} color="var(--green)" />
            </>
          )}
          {mode === 'variant' && <Seg value={String(vi)} onChange={(v) => setVi(Number(v))} options={VARIANTS.map((v, i) => [String(i), v.ratio] as [string, string])} />}
          {mode !== 'variant' && <Seg value={link} onChange={switchLink} options={[['free', '两对基因在非同源染色体上'], ['linked', '两对基因在同一对同源染色体上']]} />}
          {(mode === 'self' || mode === 'split') && <Seg value={std ? 'std' : 'swap'} onChange={(v) => switchStd(v === 'std')} options={[['std', 'P：YYRR × yyrr'], ['swap', 'P：YYrr × yyRR']]} />}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="YyRr 自交，F₂ 共 1600 株。（1）绿色皱粒约多少株？（2）黄色皱粒约多少株？（3）F₂ 黄色圆粒中纯合子所占比例是多少（填小数，保留三位）？"
          fields={[{ label: '（1）绿色皱粒', answer: 100, unit: '株' }, { label: '（2）黄色皱粒', answer: 300, unit: '株' }, { label: '（3）纯合子比例', answer: 0.111, tol: 0.005 }]}
          hint="用拆分法：绿色占 1/4，皱粒占 1/4，黄色占 3/4。（3）黄色圆粒占 9/16，其中纯合子只有 YYRR，占 1/16。"
          solution={<p>（1）绿色皱粒 yyrr：1/4 × 1/4 = 1/16，1600 × 1/16 = 100 株。（2）黄色皱粒 Y_rr：3/4 × 1/4 = 3/16，1600 × 3/16 = 300 株。（3）黄色圆粒占 9/16，其中纯合子只有 YYRR（1/16），所以占 1/16 ÷ 9/16 = 1/9 ≈ 0.111。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
