import { Fragment, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', MUTED = '#6B6874';

type El = 'H' | 'C' | 'O' | 'P' | 'Cl' | 'K' | 'Fe';
type Tok = [El, number];
type Sp = { t: Tok[]; name: string; up?: boolean };
/** 一步配平思路：set 是这一步要配出的系数 [物质序号, 系数]，el 是这一步盯住的原子。 */
type Step = { text: string; set?: [number, number][]; el?: El };
type Eq = { name: string; level: '易' | '中' | '难'; method: string; cond: string; under?: string; L: Sp[]; R: Sp[]; steps: Step[] };

// 相对原子质量（人教版九年级附录）
const AR: Record<El, number> = { H: 1, C: 12, O: 16, P: 31, Cl: 35.5, K: 39, Fe: 56 };
const FILL: Record<El, string> = { H: '#FFFFFF', C: '#3A3843', O: ORANGE, P: YELLOW, Cl: '#5BC98B', K: VIOLET, Fe: '#9AA3B5' };
const LIGHT_TEXT = new Set<El>(['C', 'K']);

const tk = (f: string): Tok[] => [...f.matchAll(/([A-Z][a-z]?)(\d*)/g)].map((m) => [m[1] as El, m[2] ? Number(m[2]) : 1]);
const sp = (f: string, name: string, up = false): Sp => ({ t: tk(f), name, up });
const SUBD = '₀₁₂₃₄₅₆₇₈₉';
const subN = (n: number) => String(n).replace(/\d/g, (d) => SUBD[Number(d)]);
const fz = (t: Tok[]) => t.map(([e, n]) => e + (n > 1 ? subN(n) : '')).join('');
const keyOf = (t: Tok[]) => t.map(([e, n]) => e + (n > 1 ? n : '')).join('');
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

const EQS: Eq[] = [
  {
    name: '氢气燃烧', level: '易', method: '观察法', cond: '点燃', L: [sp('H2', '氢气'), sp('O2', '氧气')], R: [sp('H2O', '水')],
    steps: [
      { text: '先看 O：左边 O₂ 有 2 个 O，右边 H₂O 只有 1 个。给 H₂O 配 2，右边也有 2 个 O。', set: [[2, 2]], el: 'O' },
      { text: '再看 H：右边 2H₂O 含 2×2 = 4 个 H，每个 H₂ 含 2 个 H，所以 H₂ 配 2。', set: [[0, 2]], el: 'H' },
      { text: 'O₂ 的系数是 1。检查：H 4 = 4，O 2 = 2，配平完成。', set: [[1, 1]] },
    ],
  },
  {
    name: '过氧化氢分解', level: '易', method: '奇数配偶法', cond: 'MnO₂', L: [sp('H2O2', '过氧化氢')], R: [sp('H2O', '水'), sp('O2', '氧气', true)],
    steps: [
      { text: 'O 出现的次数最多。右边 H₂O 里 O 是奇数（1 个），先给 H₂O 配 2，把它变成偶数。', set: [[1, 2]], el: 'O' },
      { text: 'H：右边 2H₂O 含 4 个 H，每个 H₂O₂ 含 2 个 H，所以 H₂O₂ 配 2。', set: [[0, 2]], el: 'H' },
      { text: 'O：左边 2×2 = 4 个，右边 H₂O 里已有 2 个，还差 2 个，O₂ 配 1。检查：H 4 = 4，O 4 = 4。', set: [[2, 1]], el: 'O' },
    ],
  },
  {
    name: '甲烷燃烧', level: '中', method: '观察法', cond: '点燃', L: [sp('CH4', '甲烷'), sp('O2', '氧气')], R: [sp('CO2', '二氧化碳'), sp('H2O', '水')],
    steps: [
      { text: '从最复杂的 CH₄ 入手，系数先定为 1（含 1 个 C、4 个 H）。C 只在 CO₂ 里出现，CO₂ 配 1。', set: [[0, 1], [2, 1]], el: 'C' },
      { text: 'H：左边 4 个，每个 H₂O 含 2 个 H，所以 H₂O 配 2。', set: [[3, 2]], el: 'H' },
      { text: 'O 最后配：右边 1×2 + 2×1 = 4 个 O，每个 O₂ 含 2 个，所以 O₂ 配 2。检查：C 1 = 1，H 4 = 4，O 4 = 4。', set: [[1, 2]], el: 'O' },
    ],
  },
  {
    name: '铁丝燃烧', level: '中', method: '观察法', cond: '点燃', L: [sp('Fe', '铁'), sp('O2', '氧气')], R: [sp('Fe3O4', '四氧化三铁')],
    steps: [
      { text: 'Fe₃O₄ 最复杂，系数先定为 1：它含 3 个 Fe、4 个 O。', set: [[2, 1]], el: 'Fe' },
      { text: 'Fe：右边 3 个，左边 Fe 配 3。', set: [[0, 3]], el: 'Fe' },
      { text: 'O：右边 4 个，每个 O₂ 含 2 个，所以 O₂ 配 2。检查：Fe 3 = 3，O 4 = 4。', set: [[1, 2]], el: 'O' },
    ],
  },
  {
    name: '红磷燃烧', level: '中', method: '最小公倍数法', cond: '点燃', L: [sp('P', '磷'), sp('O2', '氧气')], R: [sp('P2O5', '五氧化二磷')],
    steps: [
      { text: '找左右各只出现一次、个数相差较大的原子：O。左边 O₂ 含 2 个，右边 P₂O₅ 含 5 个，2 和 5 的最小公倍数是 10。', el: 'O' },
      { text: 'O₂ 配 10 ÷ 2 = 5，P₂O₅ 配 10 ÷ 5 = 2，两边都是 10 个 O。', set: [[1, 5], [2, 2]], el: 'O' },
      { text: 'P：右边 2×2 = 4 个，左边 P 配 4。检查：P 4 = 4，O 10 = 10。', set: [[0, 4]], el: 'P' },
    ],
  },
  {
    name: '氯酸钾分解', level: '中', method: '最小公倍数法', cond: 'MnO₂', under: '△', L: [sp('KClO3', '氯酸钾')], R: [sp('KCl', '氯化钾'), sp('O2', '氧气', true)],
    steps: [
      { text: '看 O：左边 KClO₃ 含 3 个，右边 O₂ 含 2 个，3 和 2 的最小公倍数是 6。', el: 'O' },
      { text: 'KClO₃ 配 6 ÷ 3 = 2，O₂ 配 6 ÷ 2 = 3，两边都是 6 个 O。', set: [[0, 2], [2, 3]], el: 'O' },
      { text: 'K、Cl：左边各 2 个，KCl 配 2。检查：K 2 = 2，Cl 2 = 2，O 6 = 6。', set: [[1, 2]], el: 'K' },
    ],
  },
  {
    name: '一氧化碳炼铁', level: '难', method: '观察法（看氧的转移）', cond: '高温', L: [sp('Fe2O3', '氧化铁'), sp('CO', '一氧化碳')], R: [sp('Fe', '铁'), sp('CO2', '二氧化碳')],
    steps: [
      { text: '每个 CO 夺得 1 个 O 变成 CO₂。1 个 Fe₂O₃ 有 3 个 O，要 3 个 CO 来夺，生成 3 个 CO₂。', set: [[0, 1], [1, 3], [3, 3]], el: 'O' },
      { text: 'Fe：Fe₂O₃ 含 2 个 Fe，右边 Fe 配 2。', set: [[2, 2]], el: 'Fe' },
      { text: '检查：Fe 2 = 2，C 3 = 3，O 左边 3 + 3 = 6、右边 3×2 = 6。', el: 'O' },
    ],
  },
  {
    name: '乙醇燃烧', level: '难', method: '观察法（先碳、再氢、最后氧）', cond: '点燃', L: [sp('C2H5OH', '乙醇'), sp('O2', '氧气')], R: [sp('CO2', '二氧化碳'), sp('H2O', '水')],
    steps: [
      { text: 'C₂H₅OH 最复杂，系数定为 1。C：它含 2 个 C，CO₂ 配 2。', set: [[0, 1], [2, 2]], el: 'C' },
      { text: 'H：C₂H₅OH 含 5 + 1 = 6 个 H，每个 H₂O 含 2 个，所以 H₂O 配 3。', set: [[3, 3]], el: 'H' },
      { text: 'O：右边 2×2 + 3×1 = 7 个；乙醇自带 1 个，还差 6 个，O₂ 配 3。检查：C 2 = 2，H 6 = 6，O 7 = 7。', set: [[1, 3]], el: 'O' },
    ],
  },
  {
    name: '乙炔燃烧', level: '难', method: '奇数配偶法', cond: '点燃', L: [sp('C2H2', '乙炔'), sp('O2', '氧气')], R: [sp('CO2', '二氧化碳'), sp('H2O', '水')],
    steps: [
      { text: 'O 出现的次数最多。右边 H₂O 里 O 是奇数（1 个），左边 O₂ 里是偶数，先给 H₂O 配 2。', set: [[3, 2]], el: 'O' },
      { text: 'H：右边 2×2 = 4 个，每个 C₂H₂ 含 2 个，所以 C₂H₂ 配 2。', set: [[0, 2]], el: 'H' },
      { text: 'C：左边 2×2 = 4 个，CO₂ 配 4。', set: [[2, 4]], el: 'C' },
      { text: 'O：右边 4×2 + 2×1 = 10 个，O₂ 配 5。检查：C 4 = 4，H 4 = 4，O 10 = 10。', set: [[1, 5]], el: 'O' },
    ],
  },
];

// 改下标后可能变成的真实物质
const KNOWN: Record<string, string> = {
  H2: '氢气', O2: '氧气', O3: '臭氧', H2O: '水', H2O2: '过氧化氢', CH4: '甲烷', CO: '一氧化碳', CO2: '二氧化碳',
  Fe: '铁', FeO: '氧化亚铁', Fe2O3: '氧化铁', Fe3O4: '四氧化三铁', P: '磷', P4: '白磷', P2O3: '三氧化二磷', P2O5: '五氧化二磷',
  KClO3: '氯酸钾', KClO4: '高氯酸钾', KClO2: '亚氯酸钾', KClO: '次氯酸钾', KCl: '氯化钾', C2H5OH: '乙醇', C2H2: '乙炔', C2H4: '乙烯', C2H6: '乙烷',
};

// ---------- 分子的样子（比例模型，坐标以原子半径为单位，H 原子小一些） ----------
type Pt = [El, number, number];
const SHAPES: Record<string, Pt[]> = {
  H2: [['H', -0.66, 0], ['H', 0.66, 0]],
  O2: [['O', -0.85, 0], ['O', 0.85, 0]],
  O3: [['O', -1.45, 0.45], ['O', 0, -0.4], ['O', 1.45, 0.45]],
  H2O: [['O', 0, -0.3], ['H', -1.05, 0.55], ['H', 1.05, 0.55]],
  H2O2: [['H', -2.2, -0.55], ['O', -0.85, 0.1], ['O', 0.85, -0.1], ['H', 2.2, 0.55]],
  CO: [['C', -0.85, 0], ['O', 0.85, 0]],
  CO2: [['O', -1.7, 0], ['C', 0, 0], ['O', 1.7, 0]],
  CH4: [['C', 0, 0], ['H', 0, -1.35], ['H', 1.35, 0], ['H', 0, 1.35], ['H', -1.35, 0]],
  Fe: [['Fe', 0, 0]],
  P: [['P', 0, 0]],
  P4: [['P', -0.85, -0.85], ['P', 0.85, -0.85], ['P', -0.85, 0.85], ['P', 0.85, 0.85]],
  Fe3O4: [['Fe', -1.7, -0.75], ['O', 0, -0.75], ['Fe', 1.7, -0.75], ['O', -2.55, 0.75], ['O', -0.85, 0.75], ['Fe', 0.85, 0.75], ['O', 2.55, 0.75]],
  Fe2O3: [['O', -1.7, -0.75], ['O', 0, -0.75], ['O', 1.7, -0.75], ['Fe', -0.85, 0.75], ['Fe', 0.85, 0.75]],
  P2O5: [['P', -0.85, 0], ['P', 0.85, 0], ['O', -2.55, 0], ['O', 2.55, 0], ['O', -0.85, -1.7], ['O', 0.85, -1.7], ['O', 0, 1.5]],
  KClO3: [['K', -2.5, -0.6], ['Cl', 0, 0], ['O', 0, -1.7], ['O', -1.5, 0.85], ['O', 1.5, 0.85]],
  KCl: [['K', -0.85, 0], ['Cl', 0.85, 0]],
  C2H5OH: [['C', -1.7, 0], ['C', 0, 0], ['O', 1.7, 0], ['H', -3.05, 0], ['H', -1.7, -1.35], ['H', -1.7, 1.35], ['H', 0, -1.35], ['H', 0, 1.35], ['H', 2.65, -0.95]],
  C2H2: [['H', -2.2, 0], ['C', -0.85, 0], ['C', 0.85, 0], ['H', 2.2, 0]],
};
const RAD = (e: El) => (e === 'H' ? 0.72 : 1);
const countAtoms = (t: Tok[]) => { const o: Partial<Record<El, number>> = {}; for (const [e, n] of t) o[e] = (o[e] ?? 0) + n; return o; };

/** 没有现成样子的化学式（多半是改下标改出来的）：重原子排一行，H 原子贴在周围。 */
function generic(t: Tok[]): Pt[] {
  const heavy: El[] = [], hs: El[] = [];
  for (const [e, n] of t) for (let i = 0; i < n; i++) (e === 'H' ? hs : heavy).push(e);
  if (!heavy.length) return hs.map((e, i) => [e, (i - (hs.length - 1) / 2) * 1.32, 0]);
  const xs = heavy.map((_, i) => (i - (heavy.length - 1) / 2) * 1.7);
  const out: Pt[] = heavy.map((e, i) => [e, xs[i], 0]);
  const slots: [number, number][] = [[xs[0] - 1.35, 0], [xs[xs.length - 1] + 1.35, 0]];
  xs.forEach((x) => slots.push([x, -1.35], [x, 1.35]));
  for (let ring = 2; slots.length < hs.length; ring++) xs.forEach((x) => slots.push([x, -1.35 * ring], [x, 1.35 * ring]));
  hs.forEach((e, i) => out.push([e, slots[i][0], slots[i][1]]));
  return out;
}
function shapeOf(t: Tok[]): Pt[] {
  const sh = SHAPES[keyOf(t)];
  if (sh) {
    const want = countAtoms(t), got: Partial<Record<El, number>> = {};
    for (const [e] of sh) got[e] = (got[e] ?? 0) + 1;
    if ((Object.keys({ ...want, ...got }) as El[]).every((e) => want[e] === got[e])) return sh;
  }
  return generic(t);
}
function bbox(sh: Pt[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [e, x, y] of sh) { const r = RAD(e); x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); }
  return [x0, y0, x1, y1];
}

// ---------- 托盘里摆分子 ----------
type Item = { si: number; sh: Pt[]; bb: [number, number, number, number] };
type AtomP = { id: string; el: El; x: number; y: number; rad: number };
type MolP = { si: number; cx: number; cy: number; atoms: AtomP[] };
const PAN_L = 215, PAN_R = 605, PAN_W = 312, PAN_TOP = 186, PAN_H = 146, TRAY_Y = 336;
const PIV = { x: 410, y: 392 }, ARM = PAN_R - PIV.x;
const RS = [10, 9, 8, 7, 6, 5, 4];

const itemsOf = (list: { t: Tok[]; c: number }[]): Item[] => list.flatMap((s, si) => { const sh = shapeOf(s.t), bb = bbox(sh); return Array.from({ length: s.c }, () => ({ si, sh, bb })); });
/** 按行摆放（同一种物质挨在一起），放不下就返回 null。 */
function rowsOf(items: Item[], r: number) {
  const rows: { its: Item[]; w: number; h: number }[] = [];
  for (const it of items) {
    const w = (it.bb[2] - it.bb[0]) * r, h = (it.bb[3] - it.bb[1]) * r;
    if (w > PAN_W) return null;
    const row = rows[rows.length - 1];
    const gap = row ? (row.its[row.its.length - 1].si !== it.si ? 14 : 5) : 0;
    if (!row || row.w + gap + w > PAN_W) rows.push({ its: [it], w, h });
    else { row.its.push(it); row.w += gap + w; row.h = Math.max(row.h, h); }
  }
  return rows.reduce((s, x) => s + x.h, 0) + Math.max(0, rows.length - 1) * 5 <= PAN_H ? rows : null;
}
const fitR = (items: Item[]) => RS.find((r) => rowsOf(items, r)) ?? 4;
function place(items: Item[], r: number, cx: number, side: string): MolP[] {
  const rows = rowsOf(items, r) ?? [];
  const out: MolP[] = [];
  let yb = PAN_TOP + PAN_H; // 从盘底往上一行一行摆
  for (const row of rows) {
    let x = cx - row.w / 2;
    row.its.forEach((it, j) => {
      if (j) x += row.its[j - 1].si !== it.si ? 14 : 5;
      const mx = x - it.bb[0] * r, my = yb - row.h / 2 - ((it.bb[1] + it.bb[3]) / 2) * r, mi = out.length;
      out.push({ si: it.si, cx: mx, cy: my, atoms: it.sh.map(([el, dx, dy], ai) => ({ id: `${side}${mi}-${ai}`, el, x: mx + dx * r, y: my + dy * r, rad: RAD(el) * r })) });
      x += (it.bb[2] - it.bb[0]) * r;
    });
    yb -= row.h + 5;
  }
  return out;
}

// ---------- 动画计划 ----------
type Anim = { kind: 'micro' | 'count'; t: number; done: boolean; last: number };
const T_BREAK = 0.8, T_FLY = 0.9, SPREAD = 1.8, DUR = 0.9, T_END = T_FLY + SPREAD + DUR + 0.6;
type Ev = { id: string; el: El; side: 0 | 1; n: number; at: number };
/** 逐个数原子：一种原子一种原子地数，先数左盘，再数右盘。 */
function countPlan(els: El[], L: MolP[], R: MolP[]) {
  const evs: Ev[] = [];
  let t = 0.3;
  for (const el of els) {
    const la = L.flatMap((m) => m.atoms.filter((a) => a.el === el)), ra = R.flatMap((m) => m.atoms.filter((a) => a.el === el));
    const step = Math.min(0.22, 1.8 / Math.max(la.length, ra.length, 1));
    la.forEach((a, i) => evs.push({ id: a.id, el, side: 0, n: i + 1, at: t + step * (i + 1) }));
    t += step * la.length + 0.35;
    ra.forEach((a, i) => evs.push({ id: a.id, el, side: 1, n: i + 1, at: t + step * (i + 1) }));
    t += step * ra.length + 0.75;
  }
  return { evs, total: t };
}
/** 微观过程：每个生成物分子里的原子，按顺序从反应物原子里认领同种原子。 */
function microPlan(L: MolP[], R: MolP[]) {
  const pool = new Map<El, { a: AtomP; m: MolP }[]>();
  L.forEach((m) => m.atoms.forEach((a) => { const q = pool.get(a.el) ?? []; q.push({ a, m }); pool.set(a.el, q); }));
  const fl: { a: AtomP; m: MolP; to: AtomP }[] = [], miss: AtomP[] = [];
  R.forEach((m) => m.atoms.forEach((to) => { const p = pool.get(to.el)?.shift(); if (p) fl.push({ ...p, to }); else miss.push(to); }));
  return { fl, miss, extra: [...pool.values()].flat() };
}
/** 把一组原子按元素归类，写成「2 个 H、1 个 O」。多余原子是 { a } 的形状，缺少的原子是原子本身。 */
const groupText = (list: ({ el: El } | { a: AtomP })[]) => {
  const m = new Map<El, number>();
  list.forEach((x) => { const e = 'a' in x ? x.a.el : x.el; m.set(e, (m.get(e) ?? 0) + 1); });
  return [...m].map(([e, n]) => `${n} 个 ${e}`).join('、');
};

// ---------- 方程式一行的排版 ----------
const FS = 30;
const EMW: Record<string, number> = { C: 0.66, H: 0.75, O: 0.78, P: 0.62, K: 0.67, F: 0.55, e: 0.55, l: 0.27 };
const tokW = ([e, n]: Tok) => [...e].reduce((w, ch) => w + (EMW[ch] ?? 0.62) * FS, 0) + (n > 1 ? 11 : 0);
const COEFW = 34, GAP = 6, PLUSW = 36, ARRW = 104, UPW = 18, FORM_Y = 96;
function rowLayout(toks: Tok[][], nL: number, ups: boolean[]) {
  const widths = toks.map((t, i) => COEFW + GAP + t.reduce((w, k) => w + tokW(k), 0) + (ups[i] ? UPW : 0));
  const total = widths.reduce((a, b) => a + b, 0) + PLUSW * (toks.length - 2) + ARRW;
  let x = (W - total) / 2, arrow = 0;
  const plus: number[] = [];
  const terms = toks.map((t, i) => {
    if (i === nL) { arrow = x + ARRW / 2; x += ARRW; } else if (i > 0) { plus.push(x + PLUSW / 2); x += PLUSW; }
    const cx = x + COEFW / 2, fx = x + COEFW + GAP;
    let tx = fx;
    const tw = t.map((k) => { const s = tx; tx += tokW(k); return [s, tokW(k)] as [number, number]; });
    x += widths[i];
    return { cx, fx, tw, end: tx };
  });
  return { terms, plus, arrow };
}

const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
/** 估算一行字的宽度：汉字按 cjk 像素算，其余（数字、字母、符号）按 num 像素算。 */
const estW = (s: string, cjk: number, num: number) => [...s].reduce((w, ch) => w + (/[\u4e00-\u9fff]/.test(ch) ? cjk : num), 0);

export default function Balance() {
  const [idx, setIdx] = useState(0);
  const eq = EQS[idx];
  const nL = eq.L.length;
  const all = [...eq.L, ...eq.R];
  const [coefs, setCoefs] = useState<number[]>(() => all.map(() => 1));
  const [subs, setSubs] = useState<number[][]>(() => all.map((s) => s.t.map(([, n]) => n)));
  const [mode, setMode] = useState<'coef' | 'sub'>('coef');
  const [hintN, setHintN] = useState(0);
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const [solvedList, setSolvedList] = useState<number[]>([]);
  const [running, setRunning] = useState(false);
  const [swing, setSwing] = useState(true);
  const anim = useRef<Anim | null>(null);
  const beam = useRef({ a: 0, v: 0 });
  const [, force] = useState(0);
  const { tasks, complete } = useTasks('balance', [
    '配平「氢气燃烧」，再点「播放微观过程」，看分子拆成原子、原子重新组合',
    '配平一道标「难」的方程式（炼铁、乙醇或乙炔燃烧），系数化成最简整数比',
    '试试错误做法：只改下标让两边原子数相等，看看物质还是不是原来那种',
    '算出练一练里的答案',
  ]);

  // ---------- 由系数和化学式算出的一切 ----------
  const toks: Tok[][] = all.map((s, i) => s.t.map(([e], j) => [e, subs[i]?.[j] ?? s.t[j][1]] as Tok));
  const tampered = toks.map((t, i) => t.some(([, n], j) => n !== all[i].t[j][1]));
  const anyTamper = tampered.some(Boolean);
  const per = toks.map(countAtoms);
  const els: El[] = [];
  toks.forEach((t) => t.forEach(([e]) => { if (!els.includes(e)) els.push(e); }));
  const sideCount = (lo: number, hi: number) => {
    const o = {} as Record<El, number>;
    for (const e of els) o[e] = 0;
    for (let i = lo; i < hi; i++) for (const e of els) o[e] += coefs[i] * (per[i][e] ?? 0);
    return o;
  };
  const Lc = sideCount(0, nL), Rc = sideCount(nL, all.length);
  const okEls = els.filter((e) => Lc[e] === Rc[e]);
  const balanced = okEls.length === els.length;
  const g = coefs.reduce((a, b) => gcd(a, b));
  const isSolved = balanced && g === 1 && !anyTamper;
  const Mr = toks.map((t) => t.reduce((s, [e, n]) => s + AR[e] * n, 0));
  const massOf = (lo: number, hi: number) => coefs.slice(lo, hi).reduce((s, c, k) => s + c * Mr[lo + k], 0);
  const Lm = massOf(0, nL), Rm = massOf(nL, all.length);
  const sameMass = Math.abs(Lm - Rm) < 1e-9;
  const nMolL = coefs.slice(0, nL).reduce((a, b) => a + b, 0), nMolR = coefs.slice(nL).reduce((a, b) => a + b, 0);
  const target = clamp(((Lm - Rm) / (Lm + Rm)) * 12, -4, 4); // 正：左盘重，左盘下沉
  const tgt = useRef(target);
  tgt.current = target;

  const itL = itemsOf(toks.slice(0, nL).map((t, i) => ({ t, c: coefs[i] })));
  const itR = itemsOf(toks.slice(nL).map((t, i) => ({ t, c: coefs[nL + i] })));
  const r = Math.min(fitR(itL), fitR(itR)); // 两盘的原子画成一样大，方便比较
  const molL = place(itL, r, PAN_L, 'L'), molR = place(itR, r, PAN_R, 'R');
  const ang = beam.current.a;
  const dyL = ARM * Math.sin((ang * Math.PI) / 180), dyR = -dyL;

  const a = anim.current;
  const micro = a?.kind === 'micro' ? a : null;
  const counting = a?.kind === 'count' ? a : null;
  const cplan = countPlan(els, molL, molR);
  const mplan = microPlan(molL, molR);

  useRaf(running || swing, (dt) => {
    const b = beam.current;
    const n = Math.max(1, Math.round(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) { b.v += (36 * (tgt.current - b.a) - 6 * b.v) * h; b.a += b.v * h; }
    if (swing && Math.abs(tgt.current - b.a) < 0.004 && Math.abs(b.v) < 0.01) { b.a = tgt.current; b.v = 0; setSwing(false); }
    const an = anim.current;
    if (an && !an.done) {
      an.t += dt;
      if (an.kind === 'count') {
        const k = cplan.evs.filter((e) => e.at <= an.t).length;
        if (k > an.last) { sfx.tick(0.25 + (k % 8) * 0.08); an.last = k; }
        if (an.t >= cplan.total) {
          an.done = true;
          anim.current = null;
          setRunning(false);
          if (balanced) sfx.ding(); else sfx.fail();
          setNote({
            text: <>数完了：{els.map((e) => `${e} 左 ${Lc[e]} 右 ${Rc[e]}`).join('，')}。{balanced ? <>每种原子左右都一样多，<b>原子守恒</b>。</> : <><b>{els.filter((e) => Lc[e] !== Rc[e]).join('、')}</b> 两边不相等，还没配平。</>}</>,
            mood: balanced ? 'wow' : 'think',
          });
        }
      } else if (an.t >= T_END) {
        an.done = true;
        setRunning(false);
        if (balanced) { sfx.success(); if (idx === 0 && isSolved) complete(0); } else sfx.fail();
      }
    } else if (running) setRunning(false);
    force((k) => k + 1);
  });

  // ---------- 操作 ----------
  const stopAnim = () => { anim.current = null; setRunning(false); };
  const changed = () => { stopAnim(); setNote(null); setSwing(true); };
  const bump = (i: number, d: number) => {
    const next = coefs.map((c, j) => (j === i ? clamp(c + d, 1, 9) : c));
    if (next[i] === coefs[i]) { sfx.fail(); setNote({ text: d > 0 ? '系数最大调到 9 就够用了。' : <>系数最小是 1。系数是 0 就等于这种物质不参加反应，<b>不能把物质「配没了」</b>。</>, mood: 'think' }); return; }
    sfx.pop();
    setCoefs(next);
    changed();
    // 新系数下是否配平（化学式没被改过才算）
    const cnt = (lo: number, hi: number, e: El) => { let s = 0; for (let k = lo; k < hi; k++) s += next[k] * (per[k][e] ?? 0); return s; };
    const ok = els.every((e) => cnt(0, nL, e) === cnt(nL, all.length, e)) && next.reduce((p, q) => gcd(p, q)) === 1 && !anyTamper;
    if (ok && !solvedList.includes(idx)) {
      sfx.success();
      setSolvedList([...solvedList, idx]);
    }
    if (ok && eq.level === '难') complete(1);
  };
  const tapTok = (i: number, j: number) => {
    if (mode !== 'sub') {
      sfx.fail();
      setNote({ text: <>这是化学式里的<b>下标</b>：{fz(toks[i])} 表示一个分子（或一个化学式单位）里有几个原子，由物质本身决定，<b>不能改</b>。想看看硬改会出什么事，切换到「改下标（错误做法）」。</>, mood: 'oops' });
      return;
    }
    const next = subs.map((row, k) => (k === i ? row.map((n, q) => (q === j ? (n % 4) + 1 : n)) : row));
    setSubs(next);
    changed();
    sfx.zap();
    // 改完后原子数是否「凑齐」了
    const t2 = all.map((s, k) => s.t.map(([e], q) => [e, next[k][q]] as Tok)).map(countAtoms);
    const cnt = (lo: number, hi: number, e: El) => { let s = 0; for (let k = lo; k < hi; k++) s += coefs[k] * (t2[k][e] ?? 0); return s; };
    const fake = els.every((e) => cnt(0, nL, e) === cnt(nL, all.length, e)) && next.some((row, k) => row.some((n, q) => n !== all[k].t[q][1]));
    if (fake) complete(2);
  };
  const resetForms = () => all.map((s) => s.t.map(([, n]) => n));
  const pick = (k: number) => {
    if (k === idx) return;
    sfx.tap();
    const e2 = EQS[k];
    setIdx(k);
    setCoefs([...e2.L, ...e2.R].map(() => 1));
    setSubs([...e2.L, ...e2.R].map((s) => s.t.map(([, n]) => n)));
    setHintN(0);
    changed();
  };
  const switchMode = (m: 'coef' | 'sub') => {
    setMode(m);
    if (m === 'coef') setSubs(resetForms()); // 回到正确做法，化学式恢复原样
    changed();
  };
  const playMicro = () => {
    if (micro?.done) { sfx.tap(); stopAnim(); return; }
    sfx.whoosh();
    setNote(null);
    anim.current = { kind: 'micro', t: 0, done: false, last: 0 };
    setRunning(true);
  };
  const startCount = () => {
    sfx.tap();
    setNote(null);
    anim.current = { kind: 'count', t: 0, done: false, last: 0 };
    setRunning(true);
  };
  const nextHint = () => {
    sfx.tap();
    stopAnim();
    setNote(null);
    setHintN(Math.min(eq.steps.length, hintN + 1));
  };
  const restart = () => {
    sfx.tap();
    setCoefs(all.map(() => 1));
    setSubs(resetForms());
    setHintN(0);
    changed();
  };

  // ---------- 文字 ----------
  const term = (c: number, t: Tok[]) => (c > 1 ? c : '') + fz(t);
  const sideText = (lo: number, hi: number) => toks.slice(lo, hi).map((t, k) => term(coefs[lo + k], t)).join(' + ');
  const eqText = `${sideText(0, nL)} ${isSolved ? '=' : '—'} ${sideText(nL, all.length)}`;
  const massExpr = (lo: number, hi: number) => toks.slice(lo, hi).map((_, k) => `${coefs[lo + k]}×${fmt(Mr[lo + k], 1)}`).join(' + ');
  const elTerms = (lo: number, hi: number, e: El) => toks.slice(lo, hi).map((_, k) => ({ c: coefs[lo + k], n: per[lo + k][e] ?? 0 })).filter((x) => x.n > 0).map((x) => `${x.c}×${x.n}`).join(' + ');
  const bad = els.filter((e) => Lc[e] !== Rc[e]);
  const badText = bad.map((e) => `${e} 左 ${Lc[e]}、右 ${Rc[e]}（${Lc[e] > Rc[e] ? '左' : '右'}边多 ${Math.abs(Lc[e] - Rc[e])} 个）`).join('；');
  const dm = Lm - Rm;
  const heavyText = sameMass ? '两盘一样重' : `${dm > 0 ? '左' : '右'}盘重 ${fmt(Math.abs(dm), 1)} 份`;
  const whyMass = bad.length === 1 ? `，正好是 ${Math.abs(Lc[bad[0]] - Rc[bad[0]])} 个 ${bad[0]} 原子的质量（${Math.abs(Lc[bad[0]] - Rc[bad[0]])}×${AR[bad[0]]}）` : '';
  const step = hintN > 0 ? eq.steps[hintN - 1] : null;
  const stepDone = (s: Step) => !s.set || s.set.every(([i, v]) => coefs[i] === v);
  const untouched = coefs.every((c) => c === 1) && hintN === 0 && !anyTamper;
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
  const atomsText = (t: Tok[]) => (Object.entries(countAtoms(t)) as [El, number][]).map(([e, n]) => `${n} 个 ${e}`).join(' 和 ');
  const prodMake = toks.slice(nL).map((t, k) => `${atomsText(t)} 结合成 1 个 ${fz(t)}${coefs[nL + k] > 1 ? `（这样的分子共 ${coefs[nL + k]} 个）` : ''}`).join('；');
  const phase = micro ? (micro.t < T_BREAK ? 0 : micro.t < T_FLY + SPREAD + DUR ? 1 : 2) : -1;
  const changedSp = toks.map((t, i) => ({ t, i })).filter((x) => tampered[x.i]);

  const talk = ((): { text: ReactNode; mood: Mood } => {
    if (micro) {
      if (!micro.done) {
        if (micro.t < T_BREAK) return { text: <>① <b>分子破裂</b>：{toks.slice(0, nL).map((t, k) => `${coefs[k]} 个 ${fz(t)}`).join('、')} 分子拆成一个个原子。</>, mood: 'think' };
        if (micro.t < T_FLY + SPREAD + DUR) return { text: <>② <b>原子重新组合</b>：{prodMake}。原子只是换了「搭档」，自己没有变。</>, mood: 'think' };
        return { text: <>③ 新分子生成了。数一数：原子有没有多、有没有少？</>, mood: 'think' };
      }
      if (balanced) return {
        text: <>反应前后：<b>原子种类不变</b>（{els.join('、')}），<b>原子个数不变</b>（{els.map((e) => `${e} ${Lc[e]} 个`).join('、')}），每个原子的质量也不变，所以总质量不变：{fmt(Lm, 1)} 份 = {fmt(Rm, 1)} 份。变的是分子：{nMolL} 个分子变成了 {nMolR} 个{nMolL !== nMolR ? <>——<b>分子个数可以改变</b>，守恒的是原子</> : '（这个反应分子个数碰巧没变，但这不是规律）'}。{anyTamper ? <>可惜右边的 {changedSp.map((x) => fz(x.t)).join('、')} 是你改出来的化学式，这不是真实发生的反应！</> : ''}</>,
        mood: anyTamper ? 'oops' : 'wow',
      };
      return {
        text: <>原子对不上：{mplan.extra.length ? <>多出 <b>{groupText(mplan.extra)}</b> 原子没有分子可以装</> : ''}{mplan.extra.length && mplan.miss.length ? '；' : ''}{mplan.miss.length ? <>生成物还缺 <b>{groupText(mplan.miss)}</b> 原子，凭空变不出来</> : ''}。化学反应里原子不会凭空产生、也不会消失，所以方程式必须配平。</>,
        mood: 'oops',
      };
    }
    if (counting) {
      const done = cplan.evs.filter((e) => e.at <= counting.t);
      const cur = done.length ? done[done.length - 1] : cplan.evs[0];
      if (!cur) return { text: '开始数……', mood: 'think' };
      const nl = done.filter((e) => e.el === cur.el && e.side === 0).length, nr = done.filter((e) => e.el === cur.el && e.side === 1).length;
      return { text: <>正在逐个数 <b>{cur.el}</b> 原子：左盘 {nl} 个{cur.side === 1 || nr ? <>，右盘 {nr} 个</> : '……'}。算式：左边 {elTerms(0, nL, cur.el)} = {Lc[cur.el]}，右边 {elTerms(nL, all.length, cur.el)} = {Rc[cur.el]}（系数 × 下标）。</>, mood: 'think' };
    }
    if (note) return note;
    if (mode === 'sub') {
      if (!anyTamper) return { text: <>这是<b>错误做法</b>演示：点化学式里的元素符号，它右下角的下标就会变（1→2→3→4）。试着只改下标让两边原子数相等，看看会发生什么。</>, mood: 'think' };
      const what = changedSp.map((x) => { const nm = KNOWN[keyOf(x.t)]; return <Fragment key={x.i}>把{all[x.i].name} {fz(all[x.i].t)} 改成了 <b>{fz(x.t)}</b>{nm ? `——那是「${nm}」，另一种物质` : '——世界上没有这种物质'}；</Fragment>; });
      if (balanced) return { text: <>原子数确实凑齐了（{els.map((e) => `${e} ${Lc[e]} = ${Rc[e]}`).join('，')}），可是：{what}{eq.name}真正生成的是{eq.R.map((s) => `${s.name} ${fz(s.t)}`).join('和')}，这是实验测定的事实。<b>改下标就等于换了物质</b>，方程式就写错了。配平只能改系数。</>, mood: 'oops' };
      return { text: <>{what}下标表示一个分子里有几个原子，由物质本身决定，不能为了凑数改动。现在 {badText}。</>, mood: 'oops' };
    }
    if (isSolved) return {
      text: <>配平了！{els.map((e) => `${e} ${Lc[e]} = ${Rc[e]}`).join('，')}。写成 <b>{eqText}</b>（条件「{eq.cond}{eq.under ? ` ${eq.under}` : ''}」写在等号上，系数 1 省略不写{eq.R.some((s) => s.up) ? '，生成的气体标「↑」' : ''}）。称一称：反应物 {massExpr(0, nL)} = {fmt(Lm, 1)} 份，生成物 {massExpr(nL, all.length)} = {fmt(Rm, 1)} 份，<b>质量守恒</b>。{allDone ? <>总结：反应的实质是分子拆成原子、原子重新组合，原子种类、个数、质量都不变；配平只改系数、不改下标，系数化成最简整数比。</> : <>点「播放微观过程」看原子怎么重新组合。</>}</>,
      mood: 'wow',
    };
    if (balanced) return { text: <>每种原子都相等了，但系数 {coefs.join(' : ')} 有公约数 {g}，要化成<b>最简整数比</b> {coefs.map((c) => c / g).join(' : ')}。</>, mood: 'think' };
    if (step) return { text: <>第 {hintN} 步（{eq.method}）：{step.text}{stepDone(step) ? <> <b>✔ 这一步做到了</b>{hintN < eq.steps.length ? '，接着点「提示下一步」。' : '。'}</> : ''}</>, mood: 'think' };
    if (sameMass) return { text: <>天平居然平了：两盘都是 {fmt(Lm, 1)} 份。可是 {badText}——<b>质量相等不等于配平</b>，不能用天平代替数原子，要一种一种原子地清点。</>, mood: 'think' };
    if (untouched) return { text: <>这是「{eq.name}」：{eqText}。左盘放反应物分子，右盘放生成物分子。现在 {els.map((e) => `${e} 左 ${Lc[e]} 右 ${Rc[e]}`).join('，')}，{heavyText}{whyMass}。<b>只能改化学式前面的系数</b>（点数字上下的 ▲▼），让每种原子左右一样多。</>, mood: 'happy' };
    return { text: <>还没平：{badText}。{heavyText}{whyMass}。先配左右各只出现一次的原子，O、H 常常放到最后；卡住了就点「提示下一步」。</>, mood: 'think' };
  })();

  // ---------- 画面 ----------
  const lay = rowLayout(toks, nL, all.map((s) => !!s.up));
  const focusEl = !a && !note && mode === 'coef' && !isSolved && step?.el ? step.el : null;
  const counted = new Map<string, number>();
  let countEl: El | null = null;
  if (counting) {
    for (const e of cplan.evs) if (e.at <= counting.t) { counted.set(e.id, e.n); countEl = e.el; }
    if (!countEl && cplan.evs[0]) countEl = cplan.evs[0].el;
  }
  const ball = (key: string, el: El, x: number, y: number, rad: number, o: { ring?: string; label?: string; dim?: boolean } = {}) => (
    <g key={key} opacity={o.dim ? 0.28 : 1}>
      {o.ring && <circle cx={x} cy={y} r={rad + 3} fill="none" stroke={o.ring} strokeWidth="3" />}
      <circle cx={x} cy={y} r={rad} fill={FILL[el]} stroke={INK} strokeWidth={r >= 7 ? 2 : 1.5} />
      {(o.label || r >= 8) && <text x={x} y={y + 4} fontSize="11" fontWeight="900" textAnchor="middle" fill={o.label ? INK : LIGHT_TEXT.has(el) ? '#fff' : INK} {...(o.label ? halo : {})} strokeWidth={o.label ? 3 : undefined}>{o.label ?? el}</text>}
    </g>
  );
  const staticMols = (mols: MolP[], dy: number) => mols.map((m, mi) => (
    <g key={mi}>
      {m.atoms.map((at) => {
        const n = counted.get(at.id);
        return ball(at.id, at.el, at.x, at.y + dy, at.rad, {
          ring: n ? YELLOW : focusEl === at.el ? YELLOW : undefined,
          label: n ? String(n) : undefined,
          dim: (counting && countEl !== at.el) || false,
        });
      })}
    </g>
  ));
  const microView = () => {
    if (!micro) return null;
    const t = micro.t, N = mplan.fl.length;
    const sep = (at: AtomP, m: MolP) => { const e = ease(clamp(t / T_BREAK, 0, 1)); return { x: m.cx + (at.x - m.cx) * (1 + 0.75 * e), y: m.cy + (at.y - m.cy) * (1 + 0.75 * e) + dyL }; };
    const late = t >= T_FLY + SPREAD + DUR;
    return (
      <g>
        {mplan.fl.map((f, k) => {
          const t0 = T_FLY + (N > 1 ? (SPREAD * k) / (N - 1) : 0), u = ease(clamp((t - t0) / DUR, 0, 1));
          return u < 1 ? <circle key={`s${f.to.id}`} cx={f.to.x} cy={f.to.y + dyR} r={f.to.rad} fill="none" stroke={MUTED} strokeWidth="1.5" strokeDasharray="3 3" /> : null;
        })}
        {mplan.miss.map((m) => <circle key={`m${m.id}`} cx={m.x} cy={m.y + dyR} r={m.rad} fill="#FFE9E5" stroke={RED} strokeWidth="2" strokeDasharray="3 3" />)}
        {mplan.extra.map((x) => { const p = sep(x.a, x.m); return ball(`e${x.a.id}`, x.a.el, p.x, p.y, x.a.rad, { ring: late ? RED : undefined }); })}
        {mplan.fl.map((f, k) => {
          const t0 = T_FLY + (N > 1 ? (SPREAD * k) / (N - 1) : 0), u = ease(clamp((t - t0) / DUR, 0, 1));
          const s = sep(f.a, f.m), e = { x: f.to.x, y: f.to.y + dyR };
          const c = { x: (s.x + e.x) / 2, y: Math.max(174, Math.min(s.y, e.y) - 60) };
          const x = (1 - u) * (1 - u) * s.x + 2 * (1 - u) * u * c.x + u * u * e.x, y = (1 - u) * (1 - u) * s.y + 2 * (1 - u) * u * c.y + u * u * e.y;
          return ball(`f${f.a.id}`, f.a.el, x, y, f.a.rad, { ring: late && micro.done && balanced ? GREEN : undefined });
        })}
        {late && mplan.extra.length > 0 && <text x={PAN_L} y={PAN_TOP - 6} fontSize="13" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>多出：{groupText(mplan.extra)}</text>}
        {late && mplan.miss.length > 0 && <text x={PAN_R} y={PAN_TOP - 6} fontSize="13" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>缺少：{groupText(mplan.miss)}</text>}
        {late && !mplan.extra.length && <text x={PAN_L} y={PAN_TOP + PAN_H - 8} fontSize="13" textAnchor="middle" fill={MUTED} {...halo}>反应物分子全部拆开了</text>}
      </g>
    );
  };

  const chipW = (800 - 10 * (els.length - 1)) / els.length;
  const tray = (cx: number, dy: number, label: string, expr: string, m: number) => (
    <g transform={`translate(0 ${dy})`}>
      <rect x={cx - 5} y={TRAY_Y + 22} width="10" height={PIV.y - TRAY_Y - 22} fill="#9AA3B5" stroke={INK} strokeWidth="2" />
      <path d={`M${cx - 168} ${TRAY_Y}H${cx + 168}L${cx + 152} ${TRAY_Y + 22}H${cx - 152}Z`} fill="#E6EAF1" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <text x={cx} y={TRAY_Y + 16} fontSize="13" fontWeight="700" textAnchor="middle" fill={INK}>
        {label} <tspan fontFamily="var(--num)" fontSize="14">{expr} = </tspan><tspan fontFamily="var(--num)" fontSize="15" fill={balanced && !micro ? GREEN : BLUE}>{fmt(m, 1)}</tspan> 份
      </text>
    </g>
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="原子天平：配平化学方程式">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="22" fontSize="13" fontWeight="700" fill={MUTED}>{idx + 1} / {EQS.length} · {eq.name}（{eq.level}）· 推荐：{eq.method}</text>
      <text x={W - 14} y="22" fontSize="13" textAnchor="end" fill={MUTED}>相对原子质量 <tspan fontFamily="var(--num)" fontWeight="700">{els.map((e) => `${e}-${AR[e]}`).join('  ')}</tspan></text>

      {/* 方程式：系数（可改）+ 化学式（下标不能改） */}
      {lay.plus.map((x, k) => <text key={`p${k}`} x={x} y={FORM_Y - 2} fontSize="28" fontWeight="700" textAnchor="middle">+</text>)}
      <g>
        {isSolved ? (
          <path d={`M${lay.arrow - 34} ${FORM_Y - 15}h68M${lay.arrow - 34} ${FORM_Y - 7}h68`} stroke={INK} strokeWidth="3" />
        ) : (
          <path d={`M${lay.arrow - 34} ${FORM_Y - 11}h68`} stroke={anyTamper ? RED : INK} strokeWidth="3" />
        )}
        <text x={lay.arrow} y={FORM_Y - 24} fontSize="13" fontWeight="700" textAnchor="middle" fill={isSolved ? INK : MUTED}>{eq.cond}</text>
        {eq.under && <text x={lay.arrow} y={FORM_Y + 10} fontSize="14" fontWeight="700" textAnchor="middle" fill={isSolved ? INK : MUTED}>{eq.under}</text>}
        {mode === 'sub' && anyTamper && <text x={lay.arrow} y={FORM_Y + 26} fontSize="13" fontWeight="900" textAnchor="middle" fill={RED}>✘ 物质变了</text>}
      </g>
      {lay.terms.map((tm, i) => {
        const c = coefs[i];
        return (
          <g key={`t${idx}-${i}`}>
            {mode === 'coef' && (
              <>
                <g className="handle" onPointerDown={(e) => { e.preventDefault(); if (!running) bump(i, 1); }} role="button" aria-label={`${fz(toks[i])} 的系数加 1`}>
                  <rect x={tm.cx - 19} y="30" width="38" height="28" rx="6" fill="#fff" stroke={INK} strokeWidth="2" />
                  <path d={`M${tm.cx - 8} 49l8 -10l8 10z`} fill={INK} />
                </g>
                <g className="handle" onPointerDown={(e) => { e.preventDefault(); if (!running) bump(i, -1); }} role="button" aria-label={`${fz(toks[i])} 的系数减 1`}>
                  <rect x={tm.cx - 19} y="104" width="38" height="26" rx="6" fill="#fff" stroke={INK} strokeWidth="2" />
                  <path d={`M${tm.cx - 8} 112l8 10l8 -10z`} fill={INK} />
                </g>
              </>
            )}
            <text x={tm.cx} y={FORM_Y + 1} fontSize="36" fontWeight="700" textAnchor="middle" fontFamily="var(--num)" fill={mode === 'sub' ? '#C9C6D1' : c > 1 ? BLUE : '#B9B6C3'}>{c}</text>
            <text x={tm.fx} y={FORM_Y} fontSize={FS} fontWeight="800" fill={INK}>
              {toks[i].map(([e, n], j) => {
                const prevSub = j > 0 && toks[i][j - 1][1] > 1, bad2 = n !== all[i].t[j][1];
                return (
                  <Fragment key={j}>
                    <tspan dy={prevSub ? -7 : 0} fill={bad2 ? RED : INK}>{e}</tspan>
                    {n > 1 && <tspan fontSize="18" dy="7" fill={bad2 ? RED : INK}>{n}</tspan>}
                  </Fragment>
                );
              })}
            </text>
            {all[i].up && isSolved && <text x={tm.end + 3} y={FORM_Y - 2} fontSize="24" fontWeight="700">↑</text>}
            {tm.tw.map(([x, w], j) => (
              <g key={`h${j}`} className="handle" onPointerDown={(e) => { e.preventDefault(); if (!running) tapTok(i, j); }}>
                <rect x={x - 1} y="64" width={w + 2} height="42" fill="transparent" />
                {mode === 'sub' && <line x1={x + 1} x2={x + w - 1} y1="108" y2="108" stroke={tampered[i] && toks[i][j][1] !== all[i].t[j][1] ? RED : VIOLET} strokeWidth="2" strokeDasharray="4 3" />}
              </g>
            ))}
            {mode === 'sub' && tampered[i] && (
              <text x={(tm.fx + tm.end) / 2} y="124" fontSize="12" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>{KNOWN[keyOf(toks[i])] ?? '不存在的物质'}</text>
            )}
          </g>
        );
      })}

      {/* 每种原子的清点：系数 × 下标。微观动画期间换成三步进度条，原子飞行时不会和文字叠在一起 */}
      {micro ? (
        ['① 分子破裂：拆成原子', '② 原子重新组合', '③ 新分子生成：数一数'].map((s, k) => {
          const on = micro.done || k <= phase, cur = !micro.done && k === phase;
          return (
            <g key={s} transform={`translate(${10 + k * 270} 136)`}>
              <rect width="260" height="28" rx="5" fill={cur ? YELLOW : on ? '#E3F6EE' : '#fff'} stroke={INK} strokeWidth={cur ? 3 : 2} />
              <text x="130" y="19" fontSize="13" fontWeight="700" textAnchor="middle" fill={on ? INK : MUTED}>{micro.done ? '✔ ' : ''}{s}</text>
            </g>
          );
        })
      ) : els.map((e, k) => {
        const ok = Lc[e] === Rc[e], x = 10 + k * (chipW + 10), hi = focusEl === e || countEl === e;
        const exL = elTerms(0, nL, e), exR = elTerms(nL, all.length, e);
        const wide = 46 + estW(e, 13, 8) + estW(`${exL} = ${Lc[e]} ${exR} = ${Rc[e]}`, 0, 7.4) + 13 * 2 + 22 <= chipW;
        return (
          <g key={`c${e}`} transform={`translate(${x} 136)`}>
            <rect width={chipW} height="28" rx="5" fill={ok ? '#E3F6EE' : '#FFE9E5'} stroke={hi ? YELLOW : ok ? GREEN : RED} strokeWidth={hi ? 3.5 : 2} />
            <circle cx="16" cy="14" r="8" fill={FILL[e]} stroke={INK} strokeWidth="1.8" />
            <text x="30" y="19" fontSize="13" fontWeight="700">
              {e}<tspan dx="6" fill={MUTED}>左</tspan> <tspan fontFamily="var(--num)" fontSize="14">{wide ? `${exL} = ` : ''}{Lc[e]}</tspan>
              <tspan dx="8" fill={MUTED}>右</tspan> <tspan fontFamily="var(--num)" fontSize="14">{wide ? `${exR} = ` : ''}{Rc[e]}</tspan>
              <tspan dx="6" fill={ok ? GREEN : RED} fontWeight="900">{ok ? '✔' : '✘'}</tspan>
            </text>
          </g>
        );
      })}

      {/* 托盘天平 */}
      <rect x="150" y="424" width="520" height="24" rx="8" fill="#3A3843" stroke={INK} strokeWidth="3" />
      <rect x="398" y={PIV.y} width="24" height="34" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      {[-8, -4, 0, 4, 8].map((d) => {
        const th = (d * Math.PI) / 180, r1 = d ? 96 : 92, r2 = 104;
        return <line key={d} x1={PIV.x + r1 * Math.sin(th)} y1={PIV.y - r1 * Math.cos(th)} x2={PIV.x + r2 * Math.sin(th)} y2={PIV.y - r2 * Math.cos(th)} stroke={d ? MUTED : GREEN} strokeWidth={d ? 1.5 : 3} />;
      })}
      {tray(PAN_L, dyL, '反应物', massExpr(0, nL), Lm)}
      {tray(PAN_R, dyR, '生成物', massExpr(nL, all.length), Rm)}
      <g transform={`rotate(${-ang} ${PIV.x} ${PIV.y})`}>
        <rect x={PAN_L - 12} y={PIV.y - 6} width={PAN_R - PAN_L + 24} height="12" rx="6" fill="#C9CFDB" stroke={INK} strokeWidth="2.5" />
        <line x1={PIV.x} y1={PIV.y} x2={PIV.x} y2={PIV.y - 98} stroke={RED} strokeWidth="3" strokeLinecap="round" />
        <circle cx={PIV.x} cy={PIV.y} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      </g>
      {!micro && staticMols(molL, dyL)}
      {!micro && staticMols(molR, dyR)}
      {microView()}
      {counting && countEl && (
        <>
          <text x={PAN_L} y={PAN_TOP - 6} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>左盘 {countEl}：{cplan.evs.filter((e) => e.at <= counting.t && e.el === countEl && e.side === 0).length} 个</text>
          <text x={PAN_R} y={PAN_TOP - 6} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>右盘 {countEl}：{cplan.evs.filter((e) => e.at <= counting.t && e.el === countEl && e.side === 1).length} 个</text>
        </>
      )}
      {!a && !note && sameMass && !balanced && <text x={PIV.x} y={PAN_TOP - 6} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>天平平了，原子却不相等！</text>}
    </svg>
  );

  return (
    <ItemShell
      id="balance"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['coef', '改系数（正确）'], ['sub', '改下标（错误做法）']]} />
          <button type="button" className="btn sm sun" onClick={playMicro} disabled={running && !micro?.done}>{micro?.done ? '↺ 回到反应前' : '▶ 播放微观过程'}</button>
          <button type="button" className="btn sm" onClick={startCount} disabled={running}>逐个数原子</button>
          <button type="button" className="btn sm" onClick={nextHint} disabled={mode === 'sub' || isSolved || hintN >= eq.steps.length}>提示下一步（{hintN}/{eq.steps.length}）</button>
          <button type="button" className="btn sm ghost" onClick={restart}>重来</button>
        </>
      }
      readout={
        <Readout items={[
          ['原子守恒', `${okEls.length} / ${els.length} 种相等`],
          ['反应物质量', `${fmt(Lm, 1)} 份`],
          ['生成物质量', `${fmt(Rm, 1)} 份`],
          ['分子个数', `${nMolL} → ${nMolR}`],
        ]} />
      }
      side={
        <>
          <div className="card">
            <h3>选一道方程式（由易到难）</h3>
            <div className="quick">
              {EQS.map((e, k) => (
                <button key={e.name} type="button" onClick={() => pick(k)} style={k === idx ? { background: 'var(--sun)' } : solvedList.includes(k) ? { background: '#D4F3E7' } : undefined}>
                  {solvedList.includes(k) ? '✔ ' : ''}{e.level} · {e.name}
                </button>
              ))}
            </div>
            <h3 style={{ marginTop: 14 }}>配平思路 · {eq.method}</h3>
            {hintN === 0 ? (
              <p className="muted" style={{ fontSize: 14, margin: '6px 0 0' }}>先自己试；卡住了点「提示下一步」，每次只看一步。</p>
            ) : (
              <ol style={{ margin: '6px 0 0', paddingLeft: 20, fontSize: 14, lineHeight: 1.6 }}>
                {eq.steps.slice(0, hintN).map((s, k) => <li key={k} style={{ color: stepDone(s) ? GREEN : undefined }}>{stepDone(s) ? '✔ ' : ''}{s.text}</li>)}
              </ol>
            )}
          </div>
          <Problem
            q="丙烷（C₃H₈）是液化石油气的成分之一，在空气中完全燃烧生成二氧化碳和水。（1）配平 C₃H₈ + O₂ — CO₂ + H₂O 后，O₂ 前面的化学计量数是多少？（2）22 g 丙烷完全燃烧，生成水的质量是多少？（相对原子质量 H-1 C-12 O-16）"
            fields={[{ label: '（1）O₂ 的系数', answer: 5 }, { label: '（2）m(H₂O)', answer: 36, unit: 'g' }]}
            hint="（1）先配 C：右边 3CO₂；再配 H：8 个 H 要 4H₂O；最后数右边的 O：3×2 + 4×1。（2）按方程式，C₃H₈ 与 4H₂O 的质量比是 44 : (4×18)。"
            solution={<p>（1）C：3CO₂；H：8 ÷ 2 = 4，4H₂O；O：右边 3×2 + 4×1 = 10 个，O₂ 配 5。C₃H₈ + 5O₂ ==点燃== 3CO₂ + 4H₂O，检查 C 3 = 3、H 8 = 8、O 10 = 10。（2）设生成水的质量为 x：C₃H₈ ~ 4H₂O，44 : 72 = 22 g : x，x = 36 g。质量守恒验证：44 + 5×32 = 204 = 3×44 + 4×18。</p>}
            onSolved={() => complete(3)}
          />
        </>
      }
    />
  );
}
