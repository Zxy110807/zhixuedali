import { useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A', SOFT = '#6B6874', TXT = '#3A3843', METAL = '#9AA3B5';
const BLUE = '#2F5BEA', RED = '#E2392B', GREEN = '#17A673', ORANGE = '#FF5B24', YELLOW = '#FFD43B';
const STEPS = ['称取剪碎', '研磨提取', '过滤', '制滤纸条', '画细线', '层析分离', '观察记录'];
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);
const rd = (v: number) => Math.round(v * 10) / 10; // 直尺读数：精确到 0.1 cm
const ease = (t: number) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
const anim = (v: number) => v > 0 && v < 1;

/** 四种色素，按滤纸条上从上到下的顺序。rf：迁移率（示意，和练一练、演示画面是同一组数）；w：色素带的基本宽度（cm，反映含量）。 */
const PIG = [
  { name: '胡萝卜素', color: '#F0861C', hue: '橙黄色', rf: 0.95, w: 0.14, chl: false },
  { name: '叶黄素', color: '#E5C12A', hue: '黄色', rf: 0.7, w: 0.24, chl: false },
  { name: '叶绿素 a', color: '#1E8C7A', hue: '蓝绿色', rf: 0.46, w: 0.46, chl: true },
  { name: '叶绿素 b', color: '#8CB63A', hue: '黄绿色', rf: 0.35, w: 0.34, chl: true },
];
/** 叶片里的色素（相对新鲜绿叶 = 1）：发黄的叶片中叶绿素已大量分解，类胡萝卜素较稳定。 */
const LEAF = {
  fresh: { name: '新鲜绿叶', chl: 1, car: 1, color: '#3E9B4A', vein: '#2A6E36' },
  yellow: { name: '发黄的叶片', chl: 0.22, car: 0.9, color: '#CDB542', vein: '#8F7D24' },
};
type Leaf = keyof typeof LEAF;
const SOLV = {
  eth10: { name: '无水乙醇 10 mL', liq: '无水乙醇', mL: 10, water: false },
  eth30: { name: '无水乙醇 30 mL', liq: '无水乙醇', mL: 30, water: false },
  water: { name: '蒸馏水 10 mL', liq: '蒸馏水', mL: 10, water: true },
};
type Solv = keyof typeof SOLV;
type Powder = 'sio2' | 'caco3';
const POWDER = { sio2: { name: '二氧化硅', f: 'SiO₂' }, caco3: { name: '碳酸钙', f: 'CaCO₃' } };

type Pt = { x: number; y: number };
type Ext = {
  leaf: Leaf; weigh: number; cut: number; // 称量、剪碎的动画进度 0~1
  sio2: boolean; caco3: boolean; spoon: { k: Powder; t: number } | null; // 用药匙加粉末的动画
  solv: Solv; pour: number; // 倒入提取液的动画 0~1
  grind: number; auto: boolean; px: number; py: number; // 研磨进度；是否自动研磨；研杵头的位置（相对研钵中心）
  filt: number; plug: boolean; // 过滤进度；滤液试管是否塞了棉塞
};
type Pass = { dev: number[]; wet: boolean }; // 画一遍滤液细线：每格偏离铅笔线多少 cm（向上为正）；画的时候上一遍干没干
type Sep = {
  corners: boolean; snip: number; pencil: number; // 剪去两角；剪角、画铅笔线的动画
  passes: Pass[]; cur: Pt[] | null; auto: number; penWet: boolean; dry: number; cap: Pt; // 已画的细线；正在拖动画的这一遍；自动画线动画（1 = 没在画）；这一遍是不是没等干就画；晾干剩余秒数；毛细吸管头的位置
  depth: number; insert: number; chrom: number; meas: number[]; // 层析液液面（高出纸条下端，cm）；插入动画；层析已进行秒数；已量的项（-1 是前沿，0~3 是色素带）
};
type St = { step: number; ext: Ext; sep: Sep; clock: number };

// 左侧放大 2 倍的滤纸条下端（制滤纸条、画细线时）：1 cm = 52 px，纸条宽 1.6 cm
const Z = { x: 150, w: 83.2, bot: 436, top: 150, cm: 52 };
const ZLINE = Z.bot - Z.cm; // 铅笔线：距下端 1 cm
const ZCUT = 0.3 * Z.cm;
const CAP_REST = { x: Z.x + Z.w + 46, y: ZLINE - 40 };
// 右侧试管里的滤纸条：1 cm = 26 px，纸条宽 1.6 cm、长约 12 cm
const SX = 690, CM = 26, SW = 1.6 * CM, S_BOT = 424;
// 研钵：研杵头只能在碗底这个椭圆里活动，研杵一共走过 1400 px（大约画 8 圈）算研磨充分
const MX = 190, MY = 376, BOWL = { rx: 50, ry: 20, cy: 2 }, GRIND_PX = 1400;
// 层析时左侧的放大镜（放大 2.5 倍）和距离—时间图
const MG = { x: 20, y: 108, w: 240, h: 336, cm: 65, bot: 430, sx: 72 };
const MSW = 1.6 * MG.cm;
const CH = { x: 272, y: 108, w: 276, h: 214, x0: 306, x1: 486, y0: 298, y1: 150 };

const BINS = 9; // 沿纸条宽度分 9 格记录滤液细线的形状
const CROOK = 0.12; // 细线弯曲超过 0.12 cm 算不直
const THICK = 0.25; // 细线宽超过 0.25 cm 算太粗
const DRY_T = 2.5; // 滤液细线晾干的时间（秒，加速演示）
const T_CHROM = 9, T0_CHROM = 2.5; // 层析时长（秒，加速演示）；前沿按 √t 的规律上升，越来越慢
const LINE_CM = 1, FRONT_END = 11; // 铅笔线距下端 1 cm；前沿升到 11 cm（离顶端约 1 cm）时取出
const LOAD = [0, 0.45, 0.8, 1]; // 画 0、1、2、3 遍时细线上的色素量
const ZEROS = new Array<number>(BINS).fill(0);
const PIECES = Array.from({ length: 14 }, (_, i) => ({ x: Math.sin(i * 2.39) * 46, y: Math.cos(i * 1.71) * 9, r: i * 47 }));
const GRAINS = Array.from({ length: 18 }, (_, i) => ({ x: Math.sin(i * 3.7) * 50, y: Math.cos(i * 2.3) * 4 }));

const EXT0: Ext = { leaf: 'fresh', weigh: 0, cut: 0, sio2: false, caco3: false, spoon: null, solv: 'eth10', pour: 0, grind: 0, auto: false, px: 0, py: 2, filt: 0, plug: false };
const SEP0: Sep = { corners: false, snip: 0, pencil: 0, passes: [], cur: null, auto: 1, penWet: false, dry: 0, cap: CAP_REST, depth: 0.5, insert: 0, chrom: 0, meas: [] };
const INIT: St = { step: 0, ext: EXT0, sep: SEP0, clock: 0 };

// ---------- 提取 ----------
type Pig = { chl: number; car: number; phe: number }; // 滤液里的叶绿素、类胡萝卜素、被破坏的叶绿素（相对正确操作 = 1）
function extract(e: Ext): Pig {
  if (e.pour < 1) return { chl: 0, car: 0, phe: 0 };
  const sv = SOLV[e.solv], lf = LEAF[e.leaf];
  // 没有二氧化硅磨不细，只提取出约 45%；乙醇越多滤液越稀；色素不溶于水
  const base = e.grind * (e.sio2 ? 1 : 0.45) * (10 / sv.mL) * (sv.water ? 0.04 : 1);
  const lost = e.caco3 ? 0 : 0.7 * e.grind; // 没有碳酸钙，研磨时细胞里的有机酸破坏叶绿素
  return { chl: lf.chl * base * (1 - lost), car: lf.car * base, phe: lf.chl * base * lost };
}
type RGB = [number, number, number];
const hx = (c: string): RGB => [0, 1, 2].map((i) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)) as RGB;
const lerp = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => v + (b[i] - v) * clamp(t, 0, 1)) as RGB;
const css = (c: RGB) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;
const PAPER: RGB = [244, 246, 236], SOLVENT: RGB = [244, 237, 203];
const C_CHL = hx('#1E6B3A'), C_CAR = hx('#D9A520'), C_PHE = hx('#8A7A35');
const inkOf = (x: Pig) => x.chl + 0.45 * x.car + 0.5 * x.phe; // 滤液颜色的深浅（正确操作约 1.45）
function extRGB(x: Pig): RGB {
  const wg = x.chl, wy = 0.45 * x.car, wo = 0.5 * x.phe, tot = wg + wy + wo;
  if (tot < 1e-6) return PAPER;
  const hue = [0, 1, 2].map((i) => (C_CHL[i] * wg + C_CAR[i] * wy + C_PHE[i] * wo) / tot) as RGB;
  return lerp(PAPER, hue, 0.06 + 0.9 * clamp(tot / 1.45, 0, 1));
}
function extName(x: Pig) {
  const tot = inkOf(x);
  if (tot < 0.15) return '几乎无色';
  return `${tot > 1.1 ? '深' : tot > 0.75 ? '' : '浅'}${x.chl / tot > 0.55 ? '绿色' : '黄绿色'}`;
}

// ---------- 滤液细线 ----------
type Line = { n: number; shape: number[]; offset: number; crooked: number; width: number; wet: number };
function lineOf(passes: Pass[]): Line {
  const n = passes.length;
  if (!n) return { n: 0, shape: ZEROS, offset: 0, crooked: 0, width: 0, wet: 0 };
  const shape = ZEROS.map((_, j) => passes.reduce((a, q) => a + q.dev[j], 0) / n);
  const offset = shape.reduce((a, v) => a + v, 0) / BINS;
  const crooked = Math.max(...shape.map((v) => Math.abs(v - offset)));
  // 几遍没画在同一位置，合起来就变宽；没干就重画，滤液晕开约 0.5 cm
  const spread = ZEROS.map((_, j) => { const vs = passes.map((q) => q.dev[j]); return Math.max(...vs) - Math.min(...vs); }).reduce((a, v) => a + v, 0) / BINS;
  const wet = passes.filter((q) => q.wet).length;
  return { n, shape, offset, crooked, width: 0.08 + 0.015 * (n - 1) + spread + 0.5 * wet, wet };
}
/** 把拖动毛细吸管经过的点归到 BINS 个格子里；横向没画到纸条宽度的 80% 返回 null。 */
function binsOf(pts: Pt[]): number[] | null {
  if (pts.length < 3) return null;
  const xs = pts.map((q) => q.x);
  if ((Math.max(...xs) - Math.min(...xs)) / Z.w < 0.8) return null;
  const sum = ZEROS.slice(), cnt = ZEROS.slice();
  for (const q of pts) {
    const j = clamp(Math.floor(((q.x - Z.x) / Z.w) * BINS), 0, BINS - 1);
    sum[j] += (ZLINE - q.y) / Z.cm;
    cnt[j] += 1;
  }
  const have = sum.map((v, j) => (cnt[j] ? v / cnt[j] : NaN));
  return have.map((v, j) => {
    if (!Number.isNaN(v)) return v;
    let l = j - 1, r = j + 1;
    while (l >= 0 && Number.isNaN(have[l])) l--;
    while (r < BINS && Number.isNaN(have[r])) r++;
    if (l < 0) return have[r];
    if (r >= BINS) return have[l];
    return have[l] + ((have[r] - have[l]) * (j - l)) / (r - l);
  });
}

// ---------- 层析 ----------
type Band = { z: number; T: number; op: number; a: number; vis: boolean; over: boolean };
type Chrom = { run: number; front: number; sub: boolean; dissolve: number; kEdge: number; extra: number; lineZ: number; lineBottom: number; bands: Band[] };
/** t 秒时层析液前沿离纸条下端的高度（cm）：毛细上升，近似 √t 规律。 */
const frontAt = (depth: number, t: number) => depth + ((FRONT_END - depth) * (Math.sqrt(clamp(t, 0, T_CHROM) + T0_CHROM) - Math.sqrt(T0_CHROM))) / (Math.sqrt(T_CHROM + T0_CHROM) - Math.sqrt(T0_CHROM));
function chromOf(x: Pig, ln: Line, p: Sep, t = p.chrom): Chrom {
  const lineZ = LINE_CM + ln.offset, lineBottom = lineZ - ln.width / 2;
  const sub = p.depth >= lineBottom - 1e-6; // 液面触及滤液细线
  const on = p.insert >= 1;
  const front = on ? frontAt(p.depth, t) : p.depth;
  const run = Math.max(0, front - lineZ); // 前沿越过细线的距离
  const extra = 1.6 * Math.max(0, ln.width - 0.1); // 细线粗，色素带一开始就宽
  const load = LOAD[Math.min(3, ln.n)];
  const bands = PIG.map((g): Band => {
    const a = sub ? 0 : (g.chl ? x.chl : x.car) * load;
    const T0 = 0.05 + g.w * Math.sqrt(Math.max(a, 0.05)) + 0.012 * run; // 含量越多越宽，走得越远扩散越宽
    const T = T0 + extra;
    return { z: lineZ + g.rf * run, T, op: clamp((0.1 + 0.95 * a) * Math.sqrt(T0 / T), 0, 1), a, vis: a >= 0.1, over: false };
  });
  for (let i = 0; i < 3; i++) {
    const u = bands[i], v = bands[i + 1];
    if (run > 6 && u.vis && v.vis && u.z - v.z - (u.T + v.T) / 2 < 0.1) { u.over = true; v.over = true; }
  }
  return { run, front, sub, dissolve: sub && on ? clamp(t / 2.5, 0, 1) : 0, kEdge: p.corners ? 0 : 0.035 * run, extra, lineZ, lineBottom, bands };
}
const quality = (b: Band) => (!b.vis ? '没有' : b.a < 0.25 ? '很浅' : b.a < 0.6 ? '较浅' : '清晰') + (b.over ? '、重叠' : '');

type Err = 'yellow' | 'nosio2' | 'nocaco3' | 'water' | 'eth30' | 'corners' | 'once' | 'thick' | 'crooked' | 'submerged';
const EXT_ERRS: Err[] = ['yellow', 'nosio2', 'nocaco3', 'water', 'eth30'];
const ERR: Record<Err, { tag: string; short: string; res: string; why: string }> = {
  yellow: { tag: '发黄叶片', short: '下两条浅', res: '下面两条叶绿素带很浅、很窄', why: '发黄的叶片里叶绿素已大量分解' },
  nosio2: { tag: '不加 SiO₂', short: '四条都浅', res: '四条色素带都变浅', why: '没加二氧化硅，研磨不充分，提取的色素少' },
  nocaco3: { tag: '不加 CaCO₃', short: '下两条浅', res: '下面两条叶绿素带明显变浅', why: '没加碳酸钙，研磨时叶绿素被破坏' },
  water: { tag: '用水提取', short: '没有色素带', res: '滤纸条上几乎没有色素带', why: '色素不溶于水，用蒸馏水提取不到色素' },
  eth30: { tag: '乙醇 30 mL', short: '四条都浅', res: '四条色素带都变浅', why: '无水乙醇加得太多，滤液太稀' },
  corners: { tag: '没剪两角', short: '带成弧形', res: '色素带两边上翘、弯成弧形', why: '没剪去两角，纸条边缘的层析液扩散得快' },
  once: { tag: '只画 1 遍', short: '四条都浅', res: '四条色素带颜色都浅', why: '滤液细线只画了一遍，细线上的色素太少' },
  thick: { tag: '细线画粗', short: '带宽、重叠', res: '色素带变宽、界限不清，甚至重叠', why: '滤液细线太粗，色素一开始就分布得宽' },
  crooked: { tag: '细线不直', short: '带歪斜', res: '色素带歪斜、不整齐', why: '滤液细线没沿铅笔线画直，色素带跟着歪' },
  submerged: { tag: '细线浸没', short: '没有色素带', res: '滤纸条上没有色素带，层析液变了色', why: '滤液细线触及层析液，色素溶解到层析液中' },
};
function errsOf(e: Ext, ln: Line, p: Sep, c: Chrom): Err[] {
  const out: Err[] = [];
  if (e.leaf === 'yellow') out.push('yellow');
  if (!e.sio2) out.push('nosio2');
  if (!e.caco3) out.push('nocaco3');
  if (e.solv === 'water') out.push('water');
  if (e.solv === 'eth30') out.push('eth30');
  if (!p.corners) out.push('corners');
  if (ln.n === 1) out.push('once');
  if (ln.width > THICK) out.push('thick');
  if (ln.crooked > CROOK) out.push('crooked');
  if (c.sub) out.push('submerged');
  return out;
}
type Run = { id: number; errs: Err[]; c: Chrom; shape: number[]; offset: number; corners: boolean };
type Talk = { text: ReactNode; mood: Mood };

// ---------- 画图小工具 ----------
const zig = (x0: number, w: number, y: number) => {
  let d = `M${x0},${y}`;
  for (let i = 1; i <= 8; i++) d += `L${x0 + (w * i) / 8},${y + (i % 2 ? -5 : 0)}`;
  return d;
};
/** 滤纸条的外形：一端（下端）可以剪去两角；zigTop 表示上端是撕开的（只画了一部分）。 */
function stripPath(x0: number, w: number, top: number, bot: number, c: number, cutL: boolean, cutR: boolean, zigTop = false) {
  let d = zigTop ? zig(x0, w, top) : `M${x0},${top}H${x0 + w}`;
  d += cutR ? `V${bot - c}L${x0 + w - c},${bot}` : `V${bot}`;
  d += cutL ? `H${x0 + c}L${x0},${bot - c}` : `H${x0}`;
  return `${d}Z`;
}
/** 横穿滤纸条的一条线（色素带、细线、前沿）：中心高度 z（cm），各格偏移 shape 减去平均偏移 off，两边上翘 k（cm）。 */
function bandPath(x0: number, w: number, Y: (z: number) => number, z: number, shape: number[], off: number, k: number) {
  const n = shape.length;
  let d = '';
  for (let j = -1; j <= n; j++) {
    const xx = j < 0 ? x0 : j >= n ? x0 + w : x0 + ((j + 0.5) / n) * w;
    const u = ((xx - x0) / w) * 2 - 1;
    d += `${j < 0 ? 'M' : 'L'}${xx.toFixed(1)},${Y(z + shape[clamp(j, 0, n - 1)] - off + k * u * u).toFixed(1)}`;
  }
  return d;
}
/** 把一组标签的 y 排开：相邻至少隔 gap，限制在 [lo, hi] 里。返回原来顺序的新 y。 */
function spreadY(ys: number[], gap: number, lo: number, hi: number) {
  const o = ys.map((y, i) => ({ y: clamp(y, lo, hi), i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < o.length; k++) o[k].y = Math.max(o[k].y, o[k - 1].y + gap);
  if (o.length && o[o.length - 1].y > hi) {
    o[o.length - 1].y = hi;
    for (let k = o.length - 2; k >= 0; k--) o[k].y = Math.min(o[k].y, o[k + 1].y - gap);
  }
  const out = ys.slice();
  for (const q of o) out[q.i] = q.y;
  return out;
}
const hw = (y: number) => 84 * Math.sqrt(Math.max(0, (40 - y) / 86)); // 研钵内壁在局部高度 y 处的半宽
const pieceAt = (q: { x: number; y: number }, base: number) => { const y = base + q.y * 0.5; return { x: (q.x / 46) * (hw(y) - 9), y }; };
const scissorsG = (x: number, y: number, o: number, flip = 1) => (
  <g transform={`translate(${x} ${y}) scale(${flip} 1)`}>
    <path d={`M0,0L-42,${-8 - o}M0,0L-42,${8 + o}`} stroke={METAL} strokeWidth="5" strokeLinecap="round" />
    <circle cx="13" cy="-9" r="8" fill="none" stroke={ORANGE} strokeWidth="4" />
    <circle cx="13" cy="9" r="8" fill="none" stroke={ORANGE} strokeWidth="4" />
    <circle cx="0" cy="0" r="2.5" fill={INK} />
  </g>
);

/** 每帧推进所有动画。 */
function tick(o: St, dt: number): St {
  let e = o.ext, p = o.sep;
  if (anim(e.weigh)) e = { ...e, weigh: Math.min(1, e.weigh + dt / 1.4) };
  if (anim(e.cut)) e = { ...e, cut: Math.min(1, e.cut + dt / 1.8) };
  if (e.spoon) {
    const t = e.spoon.t + dt / 0.9;
    e = t < 1 ? { ...e, spoon: { k: e.spoon.k, t } } : e.spoon.k === 'sio2' ? { ...e, spoon: null, sio2: true } : { ...e, spoon: null, caco3: true };
  }
  if (anim(e.pour)) e = { ...e, pour: Math.min(1, e.pour + dt / 1.6) };
  if (e.auto) {
    const g = Math.min(1, e.grind + dt / 3), a = g * 30;
    e = { ...e, grind: g, px: Math.cos(a) * 42, py: BOWL.cy + Math.sin(a) * 15, auto: g < 1 };
  }
  if (anim(e.filt)) e = { ...e, filt: Math.min(1, e.filt + dt / 3) };
  if (anim(p.snip)) { const v = Math.min(1, p.snip + dt / 1.4); p = { ...p, snip: v, corners: v >= 1 }; }
  if (anim(p.pencil)) p = { ...p, pencil: Math.min(1, p.pencil + dt / 0.9) };
  if (p.auto < 1) {
    const v = Math.min(1, p.auto + dt / 1.1);
    p = v < 1 ? { ...p, auto: v, cap: { x: Z.x + Z.w * v, y: ZLINE } }
      : { ...p, auto: 1, cap: CAP_REST, dry: DRY_T, passes: [...p.passes, { dev: ZEROS.slice(), wet: p.penWet }] };
  } else if (p.dry > 0) p = { ...p, dry: Math.max(0, p.dry - dt) };
  if (anim(p.insert)) p = { ...p, insert: Math.min(1, p.insert + dt / 1.2) };
  else if (p.insert >= 1 && p.chrom < T_CHROM) p = { ...p, chrom: Math.min(T_CHROM, p.chrom + dt) };
  return { ...o, ext: e, sep: p, clock: o.clock + dt };
}

export default function Pigment() {
  const svg = useRef<SVGSVGElement>(null);
  const [s, setS] = useState<St>(INIT);
  const [runs, setRuns] = useState<Run[]>([]);
  const [note, setNote] = useState<Talk | null>(null);
  const runId = useRef(0);
  const { tasks, complete } = useTasks('pigment', [
    '加齐二氧化硅、碳酸钙和 10 mL 无水乙醇，充分研磨、过滤，塞严试管口',
    '剪去两角，画细而直的滤液细线并干后重画，层析得到四条清晰的色素带，量出距离',
    '每次只故意做错一处，比较 2 种错误操作得到的滤纸条',
    '算出练一练里的答案',
  ]);
  const e = s.ext, p = s.sep, sv = SOLV[e.solv], lf = LEAF[e.leaf];
  const x = extract(e);
  const ln = lineOf(p.passes);
  const c = chromOf(x, ln, p);
  const errs = errsOf(e, ln, p, c);
  const extErrs = errs.filter((k) => EXT_ERRS.includes(k));
  const goodExt = e.leaf === 'fresh' && e.sio2 && e.caco3 && e.solv === 'eth10' && e.grind >= 1;
  const clear = errs.length === 0 && c.bands.every((b) => b.vis && b.a >= 0.6 && !b.over);
  const extRgb = extRGB(x), extCss = css(extRgb);
  const liquidRgb: RGB = sv.water ? [214, 235, 248] : [236, 242, 252];
  const pasteCss = css(lerp(lerp(liquidRgb, extRgb, clamp(e.grind * 4, 0, 1)), hx(lf.color), 0.3 * e.grind));
  const done = p.insert >= 1 && p.chrom >= T_CHROM;
  const order = [-1, ...[0, 1, 2, 3].filter((i) => c.bands[i].vis)];
  const next = order.find((k) => !p.meas.includes(k));
  const allMeasured = next === undefined;
  const dF = c.front - LINE_CM;
  const dist = (i: number) => c.bands[i].z - LINE_CM;
  const rfm = (i: number) => rd(dist(i)) / rd(dF);
  const reading = 5 * clamp((e.weigh - 0.05) / 0.85, 0, 1);
  const vol = e.filt * 0.8 * sv.mL; // 研磨液里约 80% 的液体能滤出来
  const lineOp = clamp(0.25 + 0.6 * (inkOf(x) / 1.45), 0.25, 0.85);

  // ---------- 动画 ----------
  const active = anim(e.weigh) || anim(e.cut) || !!e.spoon || anim(e.pour) || e.auto || anim(e.filt)
    || anim(p.snip) || anim(p.pencil) || p.auto < 1 || p.dry > 0 || anim(p.insert) || (p.insert >= 1 && p.chrom < T_CHROM);
  useRaf(active, (dt) => {
    if (anim(e.cut) && Math.floor(e.cut * 7) !== Math.floor((e.cut + dt / 1.8) * 7)) sfx.tap();
    if (e.spoon && e.spoon.t < 0.62 && e.spoon.t + dt / 0.9 >= 0.62) sfx.pop();
    if (e.auto && Math.random() < dt * 9) sfx.tick(0.25);
    if (anim(e.filt) && Math.random() < dt * 3) sfx.drip();
    if (anim(p.snip) && [0.3, 0.65].some((k) => p.snip < k && p.snip + dt / 1.4 >= k)) sfx.tap();
    if (p.auto >= 1 && p.dry > 0 && p.dry - dt <= 0) sfx.tap();
    if (p.insert >= 1 && p.chrom < T_CHROM && p.chrom + dt >= T_CHROM) sfx.ding();
    setS((o) => tick(o, dt));
  });

  // ---------- 操作 ----------
  const upE = (q: Partial<Ext>) => setS((o) => ({ ...o, ext: { ...o.ext, ...q } }));
  const upP = (q: Partial<Sep>) => setS((o) => ({ ...o, sep: { ...o.sep, ...q } }));
  const go = (step: number) => { sfx.pop(); setNote(null); setS((o) => ({ ...o, step })); };
  const weigh = () => { sfx.tap(); setNote(null); upE({ weigh: 0.001 }); };
  const cut = () => { sfx.tap(); setNote(null); upE({ cut: 0.001 }); };
  const addPowder = (k: Powder) => {
    if (e.spoon || e.grind > 0 || e[k]) return;
    sfx.tap();
    setNote(null);
    upE({ spoon: { k, t: 0 } });
  };
  const pourIn = () => { if (e.pour > 0 || e.spoon) return; sfx.pour(1.2); setNote(null); upE({ pour: 0.001 }); };
  const autoGrind = () => { if (e.pour < 1 || e.grind >= 1) return; sfx.tap(); setNote(null); upE({ auto: true }); };
  const grabPestle = (ev: RPointerEvent) => {
    if (e.pour < 1) {
      sfx.fail();
      setNote({ mood: 'think', text: <>研钵里还没有提取液。先选好提取液，点「倒入研钵」，再研磨。</> });
      return;
    }
    if (e.grind >= 1 || e.auto) return;
    setNote(null);
    const q0 = svgPoint(svg.current, ev.clientX, ev.clientY);
    const ox = MX + e.px - q0.x, oy = MY + e.py - q0.y; // 抓住研杵的位置和研杵头的偏移
    startDrag(ev, (pe) => {
      const q = svgPoint(svg.current, pe.clientX, pe.clientY);
      let lx = q.x + ox - MX, ly = q.y + oy - MY;
      const r = Math.hypot(lx / BOWL.rx, (ly - BOWL.cy) / BOWL.ry);
      if (r > 1) { lx /= r; ly = BOWL.cy + (ly - BOWL.cy) / r; }
      setS((o) => {
        if (o.ext.grind >= 1) return o;
        const d = Math.hypot(lx - o.ext.px, ly - o.ext.py);
        return { ...o, ext: { ...o.ext, px: lx, py: ly, grind: Math.min(1, o.ext.grind + d / GRIND_PX) } };
      });
      sfx.tick(0.25);
    });
  };
  const filter = () => { sfx.pour(1); setNote(null); upE({ filt: 0.001 }); };
  const plugTube = () => {
    sfx.pop();
    upE({ plug: true });
    if (goodExt) { complete(0); sfx.success(); }
  };
  const snip = () => { if (p.corners || p.snip > 0 || p.pencil > 0) return; sfx.tap(); setNote(null); upP({ snip: 0.001 }); };
  const pencil = () => { if (p.pencil > 0 || anim(p.snip)) return; sfx.tick(0.4); setNote(null); upP({ pencil: 0.001 }); };
  const autoDraw = () => {
    if (p.passes.length >= 3 || p.auto < 1 || p.cur) return;
    sfx.drip();
    setNote(null);
    upP({ auto: 0.001, penWet: p.dry > 0, cap: { x: Z.x, y: ZLINE } });
  };
  const grabCap = (ev: RPointerEvent) => {
    if (p.passes.length >= 3) { setNote({ mood: 'think', text: <>已经画了 3 遍，够了：再画，细线会越来越粗。点「下一步：层析」。</> }); return; }
    if (p.auto < 1) return;
    const wet = p.dry > 0;
    const q0 = svgPoint(svg.current, ev.clientX, ev.clientY);
    const ox = p.cap.x - q0.x, oy = p.cap.y - q0.y;
    const pts: Pt[] = [];
    sfx.drip();
    setNote(null);
    upP({ penWet: wet });
    startDrag(ev, (pe) => {
      const q = svgPoint(svg.current, pe.clientX, pe.clientY);
      const cx = clamp(q.x + ox, Z.x - 30, Z.x + Z.w + 30), cy = clamp(q.y + oy, ZLINE - 0.5 * Z.cm, ZLINE + 0.5 * Z.cm);
      if (cx >= Z.x && cx <= Z.x + Z.w) pts.push({ x: cx, y: cy });
      setS((o) => ({ ...o, sep: { ...o.sep, cap: { x: cx, y: cy }, cur: pts.slice() } }));
    }, () => {
      const dev = binsOf(pts);
      if (!dev) {
        if (pts.length) {
          sfx.fail();
          setNote({ mood: 'oops', text: <>这一遍没画完整：要让毛细吸管<b>从纸条一边一直画到另一边</b>。这一遍不算，再画一次。</> });
        }
        setS((o) => ({ ...o, sep: { ...o.sep, cur: null, cap: CAP_REST } }));
        return;
      }
      sfx.tap();
      setS((o) => ({ ...o, sep: { ...o.sep, cur: null, cap: CAP_REST, dry: DRY_T, passes: [...o.sep.passes, { dev, wet }] } }));
    });
  };
  const insert = () => { if (p.insert > 0) return; sfx.splash(); setNote(null); upP({ insert: 0.001, chrom: 0 }); };
  const takeOut = () => {
    if (!done) return;
    const run: Run = { id: ++runId.current, errs, c, shape: ln.shape, offset: ln.offset, corners: p.corners };
    const all = [...runs, run].slice(-6);
    setRuns(all);
    if (new Set(all.filter((r) => r.errs.length === 1).map((r) => r.errs[0])).size >= 2) complete(2);
    if (errs.length === 0) sfx.success(); else sfx.fail();
    go(6);
  };
  const measure = (k: number) => {
    if (s.step !== 6 || p.meas.includes(k) || (k >= 0 && !c.bands[k].vis)) return;
    sfx.tick(0.7);
    setNote(null);
    const meas = [...p.meas, k];
    upP({ meas });
    if (clear && order.every((i) => meas.includes(i))) { complete(1); sfx.ding(); }
  };
  const newStrip = () => { sfx.pop(); setNote(null); setS((o) => ({ ...o, step: 3, sep: SEP0 })); };
  const restart = () => { sfx.pop(); setNote(null); setS(INIT); };

  // ---------- 讲解 ----------
  const extWhy = extErrs.map((k) => ERR[k].why).join('；');
  const guide = (): Talk => {
    if (s.step === 0) {
      if (e.weigh === 0) return { mood: 'happy', text: <>这个实验分两部分：先用<b>无水乙醇提取</b>绿叶中的色素，再用<b>层析液分离</b>它们。第一步：选叶片，称取 5 g。{e.leaf === 'fresh' ? '新鲜、颜色深绿的叶片色素含量多。' : '你选了发黄的叶片，等会儿可以和新鲜绿叶的结果比一比。'}</> };
      if (e.weigh < 1) return { mood: 'think', text: <>把{lf.name}放到天平的称量纸上：示数 {f2(reading)} g，加到 5.00 g 为止。</> };
      if (e.cut === 0) return { mood: 'happy', text: <>称好了 5.00 g {lf.name}。接着<b>剪去主叶脉</b>（主叶脉几乎不含色素，又难磨碎），再把叶片剪碎，放入研钵。</> };
      if (e.cut < 1) return { mood: 'think', text: <>剪碎叶片：碎片越小，研磨时细胞越容易被磨破，叶绿体里的色素越容易释放出来。</> };
      return e.leaf === 'fresh'
        ? { mood: 'happy', text: <>5 g 新鲜绿叶已经剪碎、放入研钵。下一步：加试剂研磨。</> }
        : { mood: 'think', text: <>发黄的叶片已剪碎、放入研钵。叶片发黄，说明其中的<b>叶绿素已大量分解</b>，类胡萝卜素还比较多。看看最后的色素带有什么不同。</> };
    }
    if (s.step === 1) {
      const added = [e.sio2 && '二氧化硅', e.caco3 && '碳酸钙'].filter(Boolean).join('、');
      if (e.grind >= 1) return goodExt
        ? { mood: 'happy', text: <>研磨好了，研磨液呈<b>{extName(x)}</b>。三种试剂各有用处：<b>二氧化硅</b>使研磨充分，<b>碳酸钙</b>防止研磨中色素被破坏，<b>无水乙醇</b>溶解色素。下一步：过滤。</> }
        : { mood: 'think', text: <>研磨好了，研磨液呈<b>{extName(x)}</b>：{extWhy}。先别重做，接着做下去，看最后的色素带会怎样。</> };
      if (e.grind > 0) return { mood: 'think', text: <>正在研磨 {Math.round(e.grind * 100)}%：细胞被磨破，色素溶解到{sv.liq}里，研磨液渐渐变成{extName(x)}。{sv.water ? <b>几乎不变绿：色素不溶于水。</b> : !e.caco3 && e.grind > 0.25 ? <b>颜色在发黄：没有碳酸钙，叶绿素正被破坏。</b> : !e.sio2 ? '没有二氧化硅，叶片碎块磨不细。' : '要迅速：无水乙醇易挥发。'}</> };
      if (e.pour >= 1) return { mood: extErrs.length ? 'think' : 'happy', text: <>{added ? `已加入${added}和${sv.name}` : `只加了${sv.name}`}。现在<b>拖动研杵在研钵里画圈</b>，迅速、充分地研磨；也可以点「自动研磨」。{extErrs.length ? <>注意：{extErrs.map((k) => ERR[k].tag).join('、')}，想一想会有什么后果。</> : null}</> };
      if (e.pour > 0) return { mood: 'happy', text: <>把量筒里的 {sv.mL} mL {sv.liq}倒入研钵。{sv.water ? '用水代替无水乙醇，能把色素提取出来吗？' : '无水乙醇是有机溶剂，能溶解绿叶中的色素。'}</> };
      if (e.spoon) return { mood: 'happy', text: <>用药匙取少许{POWDER[e.spoon.k].name}加入研钵。{e.spoon.k === 'sio2' ? '二氧化硅颗粒坚硬，能帮助磨破细胞。' : '碳酸钙能中和细胞里的有机酸，保护叶绿素。'}</> };
      return { mood: 'happy', text: <>向研钵中加入少许<b>二氧化硅</b>和少许<b>碳酸钙</b>，再用量筒量取 <b>10 mL 无水乙醇</b>倒入。{added ? `已加入${added}。` : ''}想故意做错，可以漏加一种粉末，或换成别的提取液。</> };
    }
    if (s.step === 2) {
      if (e.filt === 0) return { mood: 'happy', text: <>将研磨液迅速倒入玻璃漏斗，漏斗基部放一块<b>单层尼龙布</b>。为什么不用滤纸？滤纸会<b>吸附色素</b>，过滤又慢，乙醇会挥发掉。</> };
      if (e.filt < 1) return { mood: 'think', text: <>过滤中：溶解了色素的滤液穿过尼龙布流进试管，叶片残渣留在布上。已收集约 {f1(vol)} mL。</> };
      if (!e.plug) return { mood: 'think', text: <>过滤完毕，得到约 {f1(vol)} mL {extName(x)}的滤液。马上<b>用棉塞塞严试管口</b>{sv.water ? '。' : '：无水乙醇易挥发。'}</> };
      return goodExt
        ? { mood: 'wow', text: <>得到了<b>{extName(x)}</b>的滤液：绿叶中的色素已溶解在无水乙醇里，<b>提取成功</b>。下一步：制备滤纸条，把这几种色素分开。</> }
        : { mood: 'think', text: <>滤液呈<b>{extName(x)}</b>：{extWhy}。带着这份滤液继续做，看会得到什么样的色素带；也可以点「从头再做」。</> };
    }
    if (s.step === 3) {
      if (p.pencil >= 1) return { mood: p.corners ? 'happy' : 'think', text: <>铅笔线画好了，距这一端 1 cm。用<b>铅笔</b>是因为铅笔芯（石墨）不溶于层析液，不会混进色素带；钢笔、圆珠笔的墨水会被层析液溶解。{p.corners ? null : <b>你没剪去两角：纸条边缘的层析液扩散得快，色素带会弯成弧形。</b>}点「下一步」画滤液细线。</> };
      if (p.pencil > 0) return { mood: 'think', text: <>在距下端 1 cm 处，用铅笔轻轻画一条细横线。</> };
      if (p.corners) return { mood: 'happy', text: <>两角剪好了。剪去两角，可以使层析液<b>同时到达滤液细线</b>，色素带整齐。接着在距这一端 1 cm 处用铅笔画一条细线。</> };
      if (p.snip > 0) return { mood: 'think', text: <>把纸条一端的两个角剪掉……</> };
      return { mood: 'happy', text: <>取一张<b>干燥的定性滤纸</b>（干燥的滤纸吸收层析液快），剪成比试管略短、略窄的长条。先把一端<b>剪去两角</b>，再在距这一端 1 cm 处画铅笔线。也可以故意不剪两角，看看后果。</> };
    }
    if (s.step === 4) {
      const n = ln.n;
      if (p.cur || p.auto < 1) return { mood: p.penWet ? 'oops' : 'think', text: <>毛细吸管轻触滤纸，沿铅笔线移动，滤液渗进滤纸……{p.penWet ? <b>可是上一遍还没干！</b> : '要细、要直、要均匀。'}</> };
      if (n === 0) return { mood: 'happy', text: <>用毛细吸管吸取少量滤液，<b>沿铅笔线均匀地画一条细而直的线</b>：按住毛细吸管从纸条一边拖到另一边，或点「沿铅笔线画一遍」。{inkOf(x) < 0.15 ? '滤液几乎无色，画出的线也几乎看不见。' : null}</> };
      if (ln.wet) return { mood: 'oops', text: <>滤液还没干就重画，细线<b>晕开、变粗</b>了（宽约 {f2(ln.width)} cm）。层析后色素带会变宽、<b>相互重叠</b>。正确做法：<b>待滤液干后</b>再画。可以点「换新滤纸条」重做，也可以做下去看看。</> };
      if (ln.crooked > CROOK) return { mood: 'oops', text: <>细线画歪了：最大偏离 {f2(ln.crooked)} cm。层析时色素从细线各处一起出发，色素带也会跟着<b>歪斜、不整齐</b>。可以「换新滤纸条」重画，也可以做下去看看。</> };
      if (ln.width > THICK) return { mood: 'oops', text: <>几遍细线没有画在同一位置，合起来宽约 {f2(ln.width)} cm，<b>太粗</b>了。色素带会变宽、界限不清。</> };
      if (p.dry > 0) return { mood: 'think', text: <>第 {n} 遍画好了，细线还是湿的。等它<b>晾干</b>（约 {f1(p.dry)} s，实验中可以用吹风机吹冷风）再画下一遍，否则细线会晕开。</> };
      if (n === 1) return { mood: 'think', text: <>第 1 遍已经干了。只画一遍，细线上的色素太少，层析后色素带颜色浅。<b>再画一两次</b>，每次都等干了再画。</> };
      return { mood: 'happy', text: <>已画 {n} 遍，每遍都等干了再画：细线<b>细而直</b>（宽约 {f2(ln.width)} cm），色素多而集中。{n < 3 ? '可以再画 1 遍，也可以去层析了。' : '够了，去层析吧。'}</> };
    }
    if (s.step === 5) {
      const gap = c.lineBottom - p.depth;
      if (p.insert === 0) {
        if (c.sub) return { mood: 'oops', text: <>液面高出纸条下端 {f1(p.depth)} cm，<b>已经触及滤液细线</b>（细线下沿约在 {f2(c.lineBottom)} cm）！这样插进去，细线上的色素会直接溶解到层析液里。可以故意插进去看看后果，也可以把液面调低。</> };
        if (gap < 0.25) return { mood: 'think', text: <>液面 {f1(p.depth)} cm，离滤液细线只有 {f2(gap)} cm，插纸条时稍一晃动就会碰到。层析液再少一点更稳妥。</> };
        return { mood: 'happy', text: <>倒入适量层析液：液面高出纸条下端 {f1(p.depth)} cm，<b>低于滤液细线</b>（{f2(c.lineZ)} cm）。把滤纸条有细线的一端朝下轻轻插入，随后<b>用棉塞塞紧试管口</b>：层析液易挥发、有毒。也可以调高液面，试试细线触及层析液的后果。</> };
      }
      if (p.insert < 1) return { mood: 'think', text: <>轻轻插入滤纸条，别让纸条贴到试管壁上；随后塞紧棉塞……</> };
      if (c.sub) return { mood: 'oops', text: <>滤液细线泡在层析液里：色素<b>溶解到层析液中</b>，试管底的层析液变了色，滤纸条上不会出现色素带。层析液照样沿滤纸条上升（已越过细线 {f1(c.run)} cm），却没有色素跟着走。</> };
      if (c.run < 0.2) return { mood: 'think', text: <>层析液靠毛细作用沿滤纸条上升，马上就要到达滤液细线了。</> };
      if (!done) return { mood: 'think', text: <>层析液已越过细线 {f1(c.run)} cm。色素溶解在层析液里随之扩散，<b>溶解度高的扩散得快</b>：胡萝卜素已离铅笔线 {f1(dist(0))} cm，叶绿素 b 才 {f1(dist(3))} cm。{p.corners ? null : '看纸条两边：层析液走得快，色素带弯了。'}</> };
      return { mood: 'happy', text: <>层析液前沿已升到离铅笔线 {f1(dF)} cm，接近滤纸条顶端。及时<b>取出滤纸条</b>，用铅笔标出前沿的位置，晾干后观察。</> };
    }
    // 第 7 步：观察记录
    const last = p.meas[p.meas.length - 1];
    const hasF = p.meas.includes(-1);
    const lastText = last === undefined ? '' : last === -1 ? `层析液前沿离铅笔线 ${f1(rd(dF))} cm。` : `${PIG[last].name}带中央离铅笔线 ${f1(rd(dist(last)))} cm${hasF ? `，迁移率 ${f1(rd(dist(last)))} ÷ ${f1(rd(dF))} ≈ ${f2(rfm(last))}` : ''}。`;
    const how = '用直尺量：先量层析液前沿，再量每条色素带中央到铅笔线的距离（点「用直尺量」，或直接点滤纸条上的带）。';
    if (errs.length === 0) {
      if (!allMeasured) return { mood: 'wow', text: <>出现了<b>四条色素带</b>，从上到下：胡萝卜素（橙黄色，最窄）、叶黄素（黄色）、叶绿素 a（蓝绿色，最宽）、叶绿素 b（黄绿色）。{lastText || how}</> };
      return { mood: 'wow', text: <>迁移率：胡萝卜素 {f2(rfm(0))} ＞ 叶黄素 {f2(rfm(1))} ＞ 叶绿素 a {f2(rfm(2))} ＞ 叶绿素 b {f2(rfm(3))}。迁移率越大，说明在层析液中<b>溶解度越大、扩散越快</b>，位置越高。带的宽窄反映含量：<b>叶绿素 a 最多、最宽</b>，胡萝卜素最少、最窄。{tasks[2].done ? null : '接着试试每次只故意做错一处，比较滤纸条。'}</> };
    }
    const one = errs.length === 1;
    const res = [...new Set(errs.map((k) => ERR[k].res))].join('；');
    const why = errs.map((k) => ERR[k].why).join('；');
    const nVis = c.bands.filter((b) => b.vis).length;
    return { mood: one ? 'think' : 'oops', text: <>{one ? null : <>这一次有 <b>{errs.length} 处</b>做错（{errs.map((k) => ERR[k].tag).join('、')}），几种后果混在一起，分不清各是哪一步造成的，下次<b>每次只改一处</b>。</>}结果：<b>{res}</b>。原因：{why}。{nVis && !allMeasured ? lastText || how : null}这条滤纸条已放进左下的对比栏。</> };
  };
  const summary: Talk | null = tasks[0].done && tasks[1].done && tasks[2].done && s.step === 6 && allMeasured && errs.length === 0
    ? { mood: 'wow', text: <>总结：色素能溶于<b>无水乙醇</b>而被提取（二氧化硅助研磨，碳酸钙护色素）；不同色素在<b>层析液</b>中溶解度不同而被分开，从上到下是胡萝卜素、叶黄素、叶绿素 a、叶绿素 b。叶绿素 a、b 主要吸收<b>红光和蓝紫光</b>，胡萝卜素、叶黄素主要吸收<b>蓝紫光</b>。</> }
    : null;
  const talk = note ?? summary ?? guide();

  // ---------- 画面：通用部件 ----------
  const head = (t: string, sub: string) => (
    <g>
      <text x="20" y="66" fontSize="15" fontWeight="900">{t}</text>
      <text x="20" y="88" fontSize="13" fill={TXT}>{sub}</text>
    </g>
  );
  const leafG = (cx: number, cy: number, rot: number) => (
    <g transform={`translate(${cx} ${cy}) rotate(${rot})`}>
      <path d="M-34,0Q-6,-22 34,0Q-6,22 -34,0Z" fill={lf.color} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M-30,0H30M-12,0L0,-9M6,0L16,-7M-12,0L0,9M6,0L16,7" fill="none" stroke={lf.vein} strokeWidth="1.8" strokeLinecap="round" />
    </g>
  );
  const ex = e.px * 0.3 + 34, ey = -126 + e.py * 0.2; // 研杵柄的上端（局部坐标）
  const pestleG = (
    <g className="handle" onPointerDown={grabPestle}>
      <line x1={e.px} y1={e.py} x2={ex} y2={ey} stroke="transparent" strokeWidth="46" strokeLinecap="round" />
      <line x1={e.px} y1={e.py} x2={ex} y2={ey} stroke={INK} strokeWidth="21" strokeLinecap="round" />
      <line x1={e.px} y1={e.py} x2={ex} y2={ey} stroke="#E8E2D4" strokeWidth="15" strokeLinecap="round" />
      <ellipse cx={e.px} cy={e.py} rx="13" ry="9" fill="#E8E2D4" stroke={INK} strokeWidth="2.5" />
    </g>
  );
  const mortarG = (cx: number, cy: number, o: { pieces: number; size: number; paste: string | null; level: number; powder: boolean; pestle: boolean; vapor: boolean }) => {
    const ys = 26 - 52 * o.level, base = o.paste ? ys + 6 : 26;
    return (
      <g transform={`translate(${cx} ${cy})`}>
        <path d="M-92,-46Q-88,44 0,48Q88,44 92,-46Z" fill="#F2EEE4" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        {o.paste && <path d={`M${-hw(ys)},${ys}Q0,${80 - ys} ${hw(ys)},${ys}Z`} fill={o.paste} />}
        {o.powder && GRAINS.map((g, i) => <circle key={i} cx={(g.x / 50) * (hw(base + 4) - 8)} cy={base + 4 + g.y} r="1.8" fill="#fff" stroke="#9C988C" strokeWidth="0.8" />)}
        {PIECES.slice(0, o.pieces).map((q, i) => {
          const at = pieceAt(q, base);
          return <path key={i} d="M-7,0Q0,-5 7,0Q0,5 -7,0Z" transform={`translate(${at.x} ${at.y}) rotate(${q.r}) scale(${o.size})`} fill={lf.color} stroke={INK} strokeWidth="1.2" />;
        })}
        <path d="M-92,-46H92" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        {o.vapor && [-36, 0, 36].map((vx, i) => {
          const k = (s.clock * 0.8 + i * 0.33) % 1;
          return <path key={i} d={`M${vx},${-54 - k * 26}q6,-6 0,-12q-6,-6 0,-12`} fill="none" stroke="#B9C3D6" strokeWidth="2" strokeLinecap="round" opacity={0.7 * (1 - k)} />;
        })}
        {o.pestle && pestleG}
        <text x="0" y="68" fontSize="13" textAnchor="middle" fontWeight="700">研钵</text>
      </g>
    );
  };

  // ---------- 顶部步骤条 ----------
  const stepper = (
    <g>
      {STEPS.map((t, i) => {
        const x0 = 16 + i * 76, on = i === s.step, past = i < s.step;
        return (
          <g key={t}>
            <rect x={x0} y="12" width="72" height="26" rx="4" fill={on ? YELLOW : past ? '#E7F5EE' : '#fff'} stroke={INK} strokeWidth="2" />
            <text x={x0 + 36} y="30" fontSize="12" textAnchor="middle" fontWeight={on ? 900 : 700} fill={past ? GREEN : INK}>{i + 1} {t}</text>
          </g>
        );
      })}
    </g>
  );

  // ---------- 左侧：当前步骤的操作画面 ----------
  let left: ReactNode = null;
  if (s.step === 0) {
    const off = clamp((e.cut - 0.25) / 0.25, 0, 1); // 叶片从称量纸上拿走
    const fly = clamp((e.cut - 0.4) / 0.6, 0, 1); // 碎片飞进研钵
    const vk = ease((e.cut - 0.1) / 0.4); // 主叶脉被拣出来
    left = (
      <g>
        {head('称取 5 g 绿叶，剪去主叶脉，剪碎，放入研钵', '选新鲜、颜色深绿的叶片，色素含量多；也可以故意选发黄的叶片来比较')}
        <rect x="300" y="108" width="244" height="104" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="314" y="130" fontSize="13" fontWeight="900">为什么剪去主叶脉？</text>
        <text x="314" y="150" fontSize="12" fill={TXT}>主叶脉几乎不含色素，又难以磨碎。</text>
        <text x="314" y="176" fontSize="13" fontWeight="900">为什么要剪碎？</text>
        <text x="314" y="196" fontSize="12" fill={TXT}>研磨时细胞更容易破裂，释放色素。</text>
        {/* 电子天平 */}
        <rect x="44" y="338" width="176" height="64" rx="8" fill="#fff" stroke={INK} strokeWidth="3" />
        <rect x="78" y="350" width="108" height="36" rx="4" fill={INK} />
        <text x="132" y="375" fontSize="20" textAnchor="middle" fill={YELLOW} fontFamily="var(--num)" fontWeight="700">{f2(off > 0 ? 0 : reading)} g</text>
        <rect x="60" y="324" width="144" height="12" rx="3" fill="#D9D5CC" stroke={INK} strokeWidth="2.5" />
        <path d="M72,324L82,316H182L192,324Z" fill="#fff" stroke={INK} strokeWidth="1.5" />
        <text x="132" y="422" fontSize="13" textAnchor="middle" fontWeight="700">电子天平</text>
        {off < 1 && [0.15, 0.45, 0.75].map((th, i) => {
          const k = clamp((e.weigh - th) / 0.2, 0, 1);
          return k > 0 ? <g key={i} opacity={1 - off}>{leafG(100 + i * 32, 302 - i * 6 - (1 - ease(k)) * 60, -10 + i * 12)}</g> : null;
        })}
        {e.cut > 0 && e.cut < 0.45 && scissorsG(214, 280, Math.abs(Math.sin(e.cut * 34)) * 9)}
        {e.cut > 0.1 && [0, 1, 2].map((i) => (
          <path key={i} d={`M${-24 + i * 4},${i * 3}H${22 + i * 3}`} transform={`translate(${132 + 130 * vk} ${300 + 100 * vk}) rotate(${-8 + i * 7})`} stroke={lf.vein} strokeWidth="3" strokeLinecap="round" />
        ))}
        {e.cut >= 0.5 && <text x="262" y="426" fontSize="12" textAnchor="middle" fill={SOFT}>主叶脉（弃去）</text>}
        {fly > 0 && fly < 1 && PIECES.map((q, i) => {
          const k = clamp(fly * 1.3 - i * 0.02, 0, 1), at = pieceAt(q, 26);
          const x0 = 132 + q.x * 0.6, y0 = 300, x1 = 420 + at.x, y1 = 372 + at.y;
          return <path key={i} d="M-7,0Q0,-5 7,0Q0,5 -7,0Z" transform={`translate(${x0 + (x1 - x0) * k} ${y0 + (y1 - y0) * k - Math.sin(k * Math.PI) * 70}) rotate(${q.r + k * 200})`} fill={lf.color} stroke={INK} strokeWidth="1.2" />;
        })}
        {mortarG(420, 372, { pieces: fly >= 1 ? 14 : 0, size: 1, paste: null, level: 0, powder: false, pestle: false, vapor: false })}
      </g>
    );
  } else if (s.step === 1) {
    const eff = e.sio2 ? 1 : 0.5;
    const pk = e.pour;
    const mv = pk <= 0 ? 0 : pk < 0.3 ? ease(pk / 0.3) : pk < 0.85 ? 1 : 1 - ease((pk - 0.85) / 0.15);
    const cylX = 350 - 50 * mv, cylY = 196 + 66 * mv, cylA = -110 * mv, rad = (cylA * Math.PI) / 180;
    const mouth = { x: cylX + 104 * Math.sin(rad), y: cylY - 104 * Math.cos(rad) };
    const cylMl = pk <= 0.3 ? sv.mL : pk < 0.85 ? sv.mL * (1 - (pk - 0.3) / 0.55) : 0;
    const level = (sv.mL === 30 ? 0.85 : 0.55) * clamp((pk - 0.3) / 0.55, 0, 1);
    const liq = css(liquidRgb);
    const tips: [string, string][] = [];
    if (e.pour < 1) tips.push(['先加二氧化硅和碳酸钙，再倒入提取液', TXT]);
    else if (e.grind < 1) tips.push(['拖动研杵画圈，或点「自动研磨」', TXT]);
    if (!sv.water && e.pour >= 1 && e.grind < 1) tips.push(['无水乙醇易挥发，研磨要迅速', TXT]);
    if (e.leaf === 'yellow') tips.push(['发黄叶片：叶绿素少，研磨液偏黄', RED]);
    if (!e.sio2 && e.grind > 0) tips.push(['没有二氧化硅：碎片磨不细', RED]);
    if (!e.caco3 && e.grind > 0.2) tips.push(['没有碳酸钙：叶绿素被破坏，变黄', RED]);
    if (sv.water && e.pour >= 1) tips.push(['色素不溶于水：研磨液不变绿', RED]);
    if (e.solv === 'eth30' && e.pour >= 1) tips.push(['乙醇加太多：研磨液颜色淡', RED]);
    if (goodExt) tips.push(['研磨充分，色素已溶进无水乙醇', GREEN]);
    const bottle = (bx: number, k: Powder) => (
      <g transform={`translate(${bx} 196)`} opacity={e.grind > 0 && !e[k] ? 0.45 : 1}>
        <rect x="-26" y="-56" width="52" height="56" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <rect x="-22" y="-24" width="44" height="20" rx="3" fill="#ECEAE2" />
        <rect x="-18" y="-68" width="36" height="12" rx="3" fill="#B9B4A6" stroke={INK} strokeWidth="2" />
        <text x="0" y="-32" fontSize="12" textAnchor="middle" fontWeight="700">{POWDER[k].f}</text>
        <text x="0" y="18" fontSize="13" textAnchor="middle" fontWeight="700">{POWDER[k].name}</text>
        <text x="0" y="34" fontSize="12" textAnchor="middle" fontWeight="700" fill={e[k] ? GREEN : SOFT}>{e[k] ? '✓ 已加少许' : e.spoon?.k === k ? '加入中…' : '待加入'}</text>
      </g>
    );
    const sp = e.spoon;
    left = (
      <g>
        {head('加少许二氧化硅、碳酸钙和 10 mL 无水乙醇，迅速充分研磨', '二氧化硅使研磨充分；碳酸钙防止研磨中色素被破坏；无水乙醇溶解色素')}
        {bottle(70, 'sio2')}
        {bottle(160, 'caco3')}
        {/* 提取液（细口瓶）和量筒 */}
        <g transform="translate(262 196)">
          <path d="M-24,0V-40Q-24,-50 -10,-54V-64H10V-54Q24,-50 24,-40V0Z" fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
          <rect x="-20" y="-34" width="40" height="30" rx="3" fill={liq} />
          <text x="0" y="-14" fontSize="11" textAnchor="middle" fontWeight="700">{sv.water ? 'H₂O' : 'C₂H₅OH'}</text>
          <text x="0" y="18" fontSize="13" textAnchor="middle" fontWeight="700">{sv.liq}</text>
          <text x="0" y="34" fontSize="12" textAnchor="middle" fill={sv.water ? RED : SOFT}>{sv.water ? '代替无水乙醇' : '溶解色素'}</text>
        </g>
        <g transform={`translate(${cylX} ${cylY}) rotate(${cylA})`}>
          {cylMl > 0.05 && <path d={`M-10,${-6 - cylMl * 3}Q0,${-3 - cylMl * 3} 10,${-6 - cylMl * 3}V-5H-10Z`} fill={liq} stroke="#8DA6C8" strokeWidth="1" />}
          <path d="M-12,-106V-4H12V-106" fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M-12,-106L-17,-110" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
          <rect x="-22" y="-5" width="44" height="7" rx="2" fill="#fff" stroke={INK} strokeWidth="2" />
          {[5, 10, 15, 20, 25, 30].map((v) => <line key={v} x1="-12" y1={-6 - v * 3} x2={v % 10 ? -6 : -2} y2={-6 - v * 3} stroke={INK} strokeWidth="1.2" />)}
          {mv === 0 && [10, 20, 30].map((v) => <text key={v} x="-16" y={-2 - v * 3} fontSize="11" textAnchor="end" fill={SOFT} fontFamily="var(--num)">{v}</text>)}
        </g>
        {mv === 0 && (
          <g>
            <text x="350" y="214" fontSize="13" textAnchor="middle" fontWeight="700">量筒</text>
            <text x="350" y="230" fontSize="12" textAnchor="middle" fill={SOFT}>{e.pour >= 1 ? '已倒入研钵' : `${sv.mL} mL`}</text>
          </g>
        )}
        {pk > 0.3 && pk < 0.85 && <path d={`M${mouth.x},${mouth.y}Q${mouth.x - 8},${mouth.y + 22} ${MX + 4},${MY - 10}`} fill="none" stroke={liq} strokeWidth="5" strokeLinecap="round" opacity="0.9" />}
        {sp && (() => {
          const bx = sp.k === 'sio2' ? 70 : 160, k = ease(sp.t / 0.6);
          const sx = bx + (MX - 10 - bx) * k, sy = 128 + (MY - 84 - 128) * k - Math.sin(k * Math.PI) * 30;
          const fall = clamp((sp.t - 0.62) / 0.38, 0, 1);
          return (
            <g>
              <g transform={`translate(${sx} ${sy}) rotate(${sp.t > 0.6 ? clamp((sp.t - 0.6) / 0.15, 0, 1) * 40 : 0})`}>
                <path d="M2,0H40" stroke={METAL} strokeWidth="4" strokeLinecap="round" />
                <ellipse cx="-6" cy="0" rx="9" ry="5" fill="#fff" stroke={INK} strokeWidth="2" />
              </g>
              {fall > 0 && [0, 1, 2, 3, 4].map((i) => <circle key={i} cx={sx - 8 + (i - 2) * 3} cy={sy + 6 + fall * (44 + i * 5)} r="1.8" fill="#fff" stroke="#9C988C" strokeWidth="0.8" />)}
            </g>
          );
        })()}
        {mortarG(MX, MY, {
          pieces: Math.round(14 * (1 - e.grind * eff)), size: 1 - 0.5 * e.grind * eff, paste: pk >= 0.3 ? pasteCss : null, level,
          powder: e.sio2 || e.caco3, pestle: true, vapor: !sv.water && e.pour >= 1 && e.grind > 0 && e.grind < 1,
        })}
        {/* 研磨进度和提示 */}
        <rect x="300" y="292" width="244" height="152" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="314" y="316" fontSize="13" fontWeight="900">研磨 {Math.round(e.grind * 100)}%</text>
        <rect x="384" y="305" width="146" height="13" rx="3" fill="#EEE" stroke={INK} strokeWidth="2" />
        <rect x="384" y="305" width={146 * e.grind} height="13" rx="3" fill={GREEN} />
        <text x="314" y="343" fontSize="12" fill={SOFT}>研磨液</text>
        <rect x="356" y="332" width="22" height="14" rx="2" fill={e.pour >= 1 ? pasteCss : '#fff'} stroke={INK} strokeWidth="1.5" />
        <text x="386" y="344" fontSize="13" fontWeight="700">{e.pour >= 1 ? (e.grind > 0 ? extName(x) : `${sv.liq}，还没研磨`) : '还没加提取液'}</text>
        {tips.slice(0, 4).map(([t, col], i) => <text key={i} x="314" y={370 + i * 22} fontSize="12" fill={col} fontWeight={col === TXT ? 400 : 700}>{t}</text>)}
      </g>
    );
  } else if (s.step === 2) {
    const FX = 170;
    const lvl = Math.min(110, (vol / 24) * 110); // 试管里液柱高度（试管约 24 mL）
    const ysT = 436 - lvl;
    const fk = clamp((e.filt - 0.12) / 0.88, 0, 1);
    const inFun = e.filt <= 0 ? 0 : e.filt < 0.12 ? e.filt / 0.12 : 1 - fk; // 漏斗里还有多少研磨液
    const cone = (y: number) => 9 + (67 * (238 - y)) / 88; // 漏斗在高度 y 处的半宽
    const yt = 212 - 56 * inFun;
    const tubeFill = ysT <= 414 ? `M${FX - 20},${ysT}V414A20,20 0 0 0 ${FX + 20},414V${ysT}Z`
      : (() => { const w2 = Math.sqrt(Math.max(0, 400 - (ysT - 414) ** 2)); return `M${FX - w2},${ysT}A20,20 0 0 0 ${FX + w2},${ysT}Z`; })();
    const lines: [string, string][] = e.filt < 1 ? [['过滤中…', TXT]] : goodExt ? [['色素已溶解在无水乙醇中', GREEN]] : extErrs.slice(0, 3).map((k) => [ERR[k].why, RED]);
    left = (
      <g>
        {head('把研磨液倒入漏斗（基部放一块单层尼龙布）过滤', '将滤液收集到试管中，及时用棉塞塞严试管口，防止乙醇挥发')}
        {/* 试管架和试管 */}
        <rect x={FX - 62} y="352" width="124" height="12" rx="2" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
        <path d={`M${FX - 56},364V440M${FX + 56},364V440`} stroke={INK} strokeWidth="3" />
        {lvl > 0.5 && <path d={tubeFill} fill={extCss} />}
        <path d={`M${FX - 22},300V414A22,22 0 0 0 ${FX + 22},414V300`} fill="none" stroke={INK} strokeWidth="3" />
        {lvl > 0.5 && <text x={FX + 32} y={Math.max(ysT + 4, 330)} fontSize="12" fill={SOFT}>滤液 {f1(vol)} mL</text>}
        {!e.plug && (
          <g>
            {inFun > 0.02 && <path d={`M${FX - cone(yt)},${yt}H${FX + cone(yt)}L${FX + cone(212)},212Q${FX},224 ${FX - cone(212)},212Z`} fill={pasteCss} />}
            {e.filt > 0.5 && <ellipse cx={FX} cy="216" rx="17" ry="5" fill={lf.color} stroke={INK} strokeWidth="1.2" opacity={fk} />}
            <path d={`M${FX - 28},212Q${FX},234 ${FX + 28},212`} fill="none" stroke={METAL} strokeWidth="3" strokeDasharray="2 2" />
            <path d={`M${FX - 76},150L${FX - 9},238V318H${FX + 9}V238L${FX + 76},150`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
            <text x="94" y="166" fontSize="12" textAnchor="end" fill={SOFT}>玻璃漏斗</text>
            <path d={`M${FX - 46},228L${FX - 26},218`} stroke={SOFT} strokeWidth="1.2" />
            <text x={FX - 48} y="234" fontSize="12" textAnchor="end" fill={SOFT}>单层尼龙布</text>
            {anim(e.filt) && fk > 0 && <circle cx={FX} cy={322 + ((s.clock * 150) % Math.max(10, ysT - 326))} r="3.5" fill={extCss} stroke={INK} strokeWidth="1" />}
            {e.filt > 0 && e.filt < 0.3 && (
              <g>
                <g transform="translate(290 132) rotate(-38) scale(0.5)">
                  <path d="M-92,-46Q-88,44 0,48Q88,44 92,-46Z" fill="#F2EEE4" stroke={INK} strokeWidth="5" strokeLinejoin="round" />
                </g>
                <path d={`M250,136Q214,140 ${FX + 6},${Math.min(200, yt + 4)}`} fill="none" stroke={pasteCss} strokeWidth="6" strokeLinecap="round" />
              </g>
            )}
          </g>
        )}
        {e.plug && (
          <g>
            <rect x={FX - 25} y="288" width="50" height="22" rx="7" fill="#F7F3E6" stroke={INK} strokeWidth="2.5" />
            <path d={`M${FX - 15},298q4,-5 8,0t8,0t8,0`} fill="none" stroke="#C9C0A8" strokeWidth="1.5" />
            <text x={FX + 32} y="304" fontSize="12" fill={SOFT}>棉塞（防止乙醇挥发）</text>
          </g>
        )}
        {/* 结果卡 */}
        <rect x="300" y="340" width="244" height="104" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="314" y="364" fontSize="12" fill={SOFT}>滤液</text>
        <rect x="344" y="353" width="22" height="14" rx="2" fill={e.filt > 0 ? extCss : '#fff'} stroke={INK} strokeWidth="1.5" />
        <text x="374" y="365" fontSize="14" fontWeight="900">{e.filt > 0 ? extName(x) : '—'}</text>
        {lines.map(([t, col], i) => <text key={i} x="314" y={388 + i * 20} fontSize="12" fontWeight="700" fill={col}>{t}</text>)}
        {lines.length < 3 && <text x="314" y="432" fontSize="12" fill={SOFT}>尼龙布不吸附色素；滤纸会吸附色素</text>}
      </g>
    );
  } else if (s.step === 3 || s.step === 4) {
    const cutL = p.corners || p.snip >= 0.3, cutR = p.corners || p.snip >= 0.65;
    const zStrip = stripPath(Z.x, Z.w, Z.top, Z.bot, ZCUT, cutL, cutR, true);
    const Yz = (z: number) => Z.bot - z * Z.cm;
    const linePath = (dev: number[]) => bandPath(Z.x, Z.w, Yz, LINE_CM, dev, 0, 0);
    type Chk = 'ok' | 'bad' | 'todo';
    const stOf = (ok: boolean, bad: boolean): Chk => (ok ? 'ok' : bad ? 'bad' : 'todo');
    const items: { t: string; n: string; st: Chk }[] = [
      { t: '一端剪去两角', n: '层析液同时到达细线，色素带整齐', st: stOf(p.corners, p.pencil > 0) },
      { t: '距这端 1 cm 画铅笔线', n: '铅笔芯不溶于层析液，不干扰色素', st: stOf(p.pencil >= 1, false) },
      { t: '沿铅笔线画细而直的滤液细线', n: '用毛细吸管吸少量滤液，均匀地画', st: ln.n === 0 ? 'todo' : ln.crooked > CROOK || ln.width > THICK ? 'bad' : 'ok' },
      { t: '待滤液干后再画一两次', n: '色素多而集中，细线又不会变粗', st: ln.wet ? 'bad' : ln.n >= 2 ? 'ok' : 'todo' },
    ];
    const icon = { ok: ['✓', GREEN], bad: ['✗', RED], todo: ['○', SOFT] } as const;
    const verdict: [string, string] = ln.n === 0 ? ['', SOFT] : ln.wet ? ['✗ 没干就重画，细线晕开变粗', RED] : ln.crooked > CROOK ? ['✗ 细线不直，色素带会歪', RED]
      : ln.width > THICK ? ['✗ 细线太粗，色素带会变宽', RED] : ln.n === 1 ? ['只画了 1 遍，色素太少', ORANGE] : ['✓ 细而直，色素集中', GREEN];
    const scX = p.snip < 0.3 ? Z.x - 4 : p.snip < 0.4 ? Z.x - 4 + (Z.w + 8) * ((p.snip - 0.3) / 0.1) : Z.x + Z.w + 4;
    left = (
      <g>
        <defs><clipPath id="pigment-zclip"><path d={zStrip} /></clipPath></defs>
        {s.step === 3
          ? head('制备滤纸条：一端剪去两角，距这端 1 cm 处画铅笔线', '用干燥的定性滤纸。剪去两角使层析液同时到达滤液细线，色素带整齐')
          : head('画滤液细线：沿铅笔线画细而直的线，干后再画一两次', '按住毛细吸管从纸条一边拖到另一边，或点下方按钮自动画（放大 2 倍）')}
        <text x="96" y="138" fontSize="12" fill={SOFT}>放大 2 倍，只画出下端 5 cm</text>
        {/* 直尺：0 刻度对齐纸条下端 */}
        <rect x="96" y={Z.top - 2} width="32" height={Z.bot - Z.top + 4} fill="#FFF6D8" stroke={INK} strokeWidth="2" />
        {Array.from({ length: 55 }, (_, mm) => {
          const y = Z.bot - (mm * Z.cm) / 10, L = mm % 10 === 0 ? 12 : mm % 5 === 0 ? 8 : 4;
          return <line key={mm} x1={128 - L} y1={y} x2="128" y2={y} stroke={INK} strokeWidth={mm % 10 === 0 ? 1.6 : 1} />;
        })}
        {[0, 1, 2, 3, 4, 5].map((v) => <text key={v} x="101" y={Math.min(Z.bot - v * Z.cm + 4, Z.bot)} fontSize="11" fontWeight="700" fontFamily="var(--num)">{v}</text>)}
        <text x="101" y={Z.top + 14} fontSize="11" fill={SOFT}>cm</text>
        {/* 滤纸条 */}
        <path d={zStrip} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        {[[0.3, Z.x, 1], [0.65, Z.x + Z.w, -1]].map(([t0, cx0, dir]) => {
          const k = (p.snip - t0) / 0.3;
          return k > 0 && k < 1 ? <path key={t0} d={`M${cx0},${Z.bot - ZCUT}L${cx0 + dir * ZCUT},${Z.bot}L${cx0},${Z.bot}Z`} transform={`translate(${dir * k * 10} ${k * 40})`} fill="#fff" stroke={INK} strokeWidth="1.5" opacity={1 - k} /> : null;
        })}
        {anim(p.snip) && p.snip < 0.75 && scissorsG(scX, Z.bot - 6, Math.abs(Math.sin(p.snip * 40)) * 7, scX > Z.x + Z.w / 2 ? -1 : 1)}
        {p.pencil > 0 && <line x1={Z.x + 3} y1={ZLINE} x2={Z.x + 3 + (Z.w - 6) * p.pencil} y2={ZLINE} stroke="#8E8C96" strokeWidth="1.5" />}
        {anim(p.pencil) && (
          <g transform={`translate(${Z.x + 3 + (Z.w - 6) * p.pencil} ${ZLINE}) rotate(-35)`}>
            <rect x="-3" y="-62" width="6" height="54" fill={YELLOW} stroke={INK} strokeWidth="1.5" />
            <path d="M-3,-8L0,0L3,-8Z" fill="#E9C9A0" stroke={INK} strokeWidth="1.2" />
          </g>
        )}
        <g clipPath="url(#pigment-zclip)">
          {p.passes.map((q, i) => (
            <g key={i}>
              {q.wet && <path d={linePath(q.dev)} stroke={extCss} strokeWidth={0.5 * Z.cm} fill="none" opacity={0.3 * lineOp} />}
              <path d={linePath(q.dev)} stroke={extCss} strokeWidth={0.08 * Z.cm} fill="none" opacity={lineOp} strokeLinejoin="round" />
            </g>
          ))}
          {p.dry > 0 && p.passes.length > 0 && <path d={linePath(p.passes[p.passes.length - 1].dev)} stroke="#fff" strokeWidth="1.2" fill="none" opacity={(0.7 * p.dry) / DRY_T} />}
          {p.cur && p.cur.length > 1 && <path d={p.cur.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('')} stroke={extCss} strokeWidth={0.08 * Z.cm} fill="none" opacity={lineOp} strokeLinejoin="round" strokeLinecap="round" />}
          {p.auto < 1 && <line x1={Z.x} y1={ZLINE} x2={Z.x + Z.w * p.auto} y2={ZLINE} stroke={extCss} strokeWidth={0.08 * Z.cm} opacity={lineOp} />}
        </g>
        {p.pencil >= 1 && (
          <g>
            <text x={Z.x + Z.w + 8} y={ZLINE - 8} fontSize="12" fill={SOFT}>铅笔线</text>
            <path d={`M${Z.x + Z.w + 28},${ZLINE}V${Z.bot}M${Z.x + Z.w + 23},${ZLINE}H${Z.x + Z.w + 33}M${Z.x + Z.w + 23},${Z.bot}H${Z.x + Z.w + 33}`} stroke={BLUE} strokeWidth="1.5" />
            <text x={Z.x + Z.w + 34} y={(ZLINE + Z.bot) / 2 + 4} fontSize="12" fill={BLUE} fontWeight="700">1 cm</text>
          </g>
        )}
        {s.step === 4 && (
          <g className="handle" onPointerDown={grabCap}>
            <circle cx={p.cap.x} cy={p.cap.y} r="24" fill="transparent" />
            <g transform={`translate(${p.cap.x} ${p.cap.y}) rotate(16)`}>
              <rect x="-12" y="-84" width="24" height="84" fill="transparent" />
              <rect x="-3.5" y="-80" width="7" height="78" rx="3" fill="#F4FBFF" stroke={INK} strokeWidth="2" />
              <rect x="-1.8" y="-34" width="3.6" height="32" fill={extCss} />
            </g>
          </g>
        )}
        {/* 要点卡 */}
        <rect x="312" y="108" width="232" height="336" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="326" y="132" fontSize="14" fontWeight="900">操作要点</text>
        {items.map((it, i) => (
          <g key={i} transform={`translate(0 ${160 + i * 46})`}>
            <text x="326" y="0" fontSize="14" fontWeight="900" fill={icon[it.st][1]}>{icon[it.st][0]}</text>
            <text x="344" y="0" fontSize="13" fontWeight="700">{it.t}</text>
            <text x="344" y="18" fontSize="12" fill={SOFT}>{it.n}</text>
          </g>
        ))}
        <line x1="324" y1="334" x2="532" y2="334" stroke="#E4DFD3" strokeWidth="1.5" />
        <text x="326" y="356" fontSize="13" fontWeight="900">滤液细线：{ln.n ? `已画 ${ln.n} 遍` : '还没画'}</text>
        <text x="326" y="378" fontSize="12" fill={TXT}>{ln.n ? `线宽约 ${f2(ln.width)} cm · 最大偏离 ${f2(ln.crooked)} cm` : '沿铅笔线，从纸条一边画到另一边'}</text>
        {ln.n > 0 && (
          <g>
            <rect x="326" y="390" width="140" height="10" rx="3" fill="#EEE" stroke={INK} strokeWidth="1.5" />
            <rect x="326" y="390" width={140 * (1 - p.dry / DRY_T)} height="10" rx="3" fill={p.dry > 0 ? ORANGE : GREEN} />
            <text x="474" y="400" fontSize="12" fontWeight="700" fill={p.dry > 0 ? ORANGE : GREEN}>{p.dry > 0 ? `晾干 ${f1(p.dry)} s` : '已干'}</text>
          </g>
        )}
        <text x="326" y="428" fontSize="13" fontWeight="700" fill={verdict[1]}>{verdict[0]}</text>
      </g>
    );
  } else if (s.step === 5) {
    // 放大镜：看液面和滤液细线的位置关系
    const liftM = (1 - ease(p.insert)) * 150;
    const Ym = (z: number) => MG.bot - z * MG.cm - liftM;
    const mSurf = MG.bot - p.depth * MG.cm;
    const mStrip = stripPath(MG.sx, MSW, 40 - liftM, MG.bot - liftM, 0.3 * MG.cm, p.corners, p.corners);
    const solvCss = css(lerp(SOLVENT, extRgb, c.dissolve * Math.min(1, (inkOf(x) * LOAD[Math.min(3, ln.n)]) / 1.45) * 0.6));
    const lineVis = c.sub ? 1 - c.dissolve : 1 - clamp(c.run / 1.2, 0, 0.88);
    const bandsOn = p.insert >= 1 && c.run > 0.05 && !c.sub;
    const sdM = (0.6 + 9 * c.extra) * (MG.cm / CM);
    const mLab = spreadY([Ym(c.lineZ) + 4, mSurf + 16], 16, MG.y + 60, MG.y + MG.h - 6);
    const gapNow = c.lineBottom - p.depth;
    const status: [string, string] = p.insert >= 1
      ? (c.sub ? ['✗ 细线泡在层析液里', RED] : ['✓ 层析液从细线下方上升', GREEN])
      : (c.sub ? ['✗ 液面已触及滤液细线', RED] : [`✓ 液面比细线低 ${f2(gapNow)} cm`, gapNow < 0.25 ? ORANGE : GREEN]);
    // 距离—时间图
    const tx = (t: number) => CH.x0 + (t / T_CHROM) * (CH.x1 - CH.x0);
    const ty = (d: number) => CH.y0 - (clamp(d, 0, 11) / 11) * (CH.y0 - CH.y1);
    const tNow = p.insert >= 1 ? p.chrom : 0;
    const curve = (f: (t: number) => number) => Array.from({ length: 41 }, (_, i) => { const t = (tNow * i) / 40; return `${i ? 'L' : 'M'}${tx(t).toFixed(1)},${ty(f(t)).toFixed(1)}`; }).join('');
    const runAt = (t: number) => Math.max(0, frontAt(p.depth, t) - c.lineZ);
    const series = [
      { name: '前沿', color: SOFT, f: (t: number) => frontAt(p.depth, t) - LINE_CM, dash: true },
      ...(c.sub ? [] : PIG.map((g, i) => ({ name: g.name, color: g.color, f: (t: number) => c.lineZ - LINE_CM + g.rf * runAt(t), dash: false, i })).filter((q) => c.bands[q.i].vis)),
    ];
    const endY = spreadY(series.map((q) => ty(q.f(tNow)) + 4), 13, CH.y1 - 4, CH.y0 + 4);
    const dd = (i: number) => (c.run > 0.05 && c.bands[i].vis ? f1(dist(i)) : '—');
    const rr = (i: number) => (c.run > 0.3 && c.bands[i].vis ? f2((dist(i) - (c.lineZ - LINE_CM)) / c.run) : '—');
    left = (
      <g>
        {head('倒入层析液，插入滤纸条（细线一端朝下），塞紧棉塞', '滤液细线不能触及层析液；层析液易挥发、有毒，要塞紧试管口')}
        <defs>
          <clipPath id="pigment-mclip"><rect x={MG.x + 2} y={MG.y + 50} width={MG.w - 4} height={MG.h - 52} /></clipPath>
          <clipPath id="pigment-mstrip"><path d={mStrip} /></clipPath>
          <filter id="pigment-softm" filterUnits="userSpaceOnUse" x="0" y="100" width="280" height="360"><feGaussianBlur stdDeviation={`0.3 ${f2(sdM)}`} /></filter>
        </defs>
        <rect x={MG.x} y={MG.y} width={MG.w} height={MG.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={MG.x + 12} y={MG.y + 20} fontSize="13" fontWeight="900">放大 2.5 倍：液面和滤液细线</text>
        <text x={MG.x + 12} y={MG.y + 40} fontSize="12" fontWeight="700" fill={status[1]}>{status[0]}</text>
        <g clipPath="url(#pigment-mclip)">
          <rect x={MG.x} y={mSurf} width={MG.w} height={MG.y + MG.h - mSurf} fill={solvCss} />
          <g clipPath="url(#pigment-mstrip)">
            <path d={mStrip} fill="#fff" />
            {p.insert >= 1 && <path d={`${bandPath(MG.sx, MSW, Ym, c.front, ZEROS, 0, c.kEdge)}L${MG.sx + MSW},${MG.bot + 4}L${MG.sx},${MG.bot + 4}Z`} fill="#EFE5BC" opacity="0.8" />}
            <line x1={MG.sx} y1={Ym(LINE_CM)} x2={MG.sx + MSW} y2={Ym(LINE_CM)} stroke="#8E8C96" strokeWidth="1.5" />
            {lineVis > 0.02 && <path d={bandPath(MG.sx, MSW, Ym, c.lineZ, ln.shape, ln.offset, 0)} stroke={extCss} strokeWidth={Math.max(2.5, ln.width * MG.cm)} fill="none" opacity={lineOp * lineVis} />}
            {bandsOn && (
              <g filter="url(#pigment-softm)">
                {c.bands.map((b, i) => (b.vis ? <path key={i} d={bandPath(MG.sx, MSW, Ym, b.z, ln.shape, ln.offset, c.kEdge * PIG[i].rf)} stroke={PIG[i].color} strokeWidth={Math.max(2, b.T * MG.cm)} fill="none" opacity={b.op} /> : null))}
              </g>
            )}
          </g>
          <path d={mStrip} fill="none" stroke={INK} strokeWidth="2" />
          <rect x={MG.sx} y={mSurf} width={MSW} height={Math.max(0, MG.bot - liftM - mSurf)} fill={solvCss} opacity="0.4" />
          <line x1={MG.x} y1={mSurf} x2={MG.x + MG.w} y2={mSurf} stroke="#B8A650" strokeWidth="1.5" />
        </g>
        {/* 放大镜里的直尺：0 对齐纸条插好后的下端 */}
        <rect x={MG.x + 8} y={MG.y + 52} width="22" height={MG.bot - MG.y - 46} fill="#FFF6D8" stroke={INK} strokeWidth="1.5" />
        {Array.from({ length: 41 }, (_, mm) => {
          const y = MG.bot - (mm * MG.cm) / 10, L = mm % 10 === 0 ? 10 : mm % 5 === 0 ? 7 : 3.5;
          return y > MG.y + 54 ? <line key={mm} x1={MG.x + 30 - L} y1={y} x2={MG.x + 30} y2={y} stroke={INK} strokeWidth={mm % 10 === 0 ? 1.4 : 0.9} /> : null;
        })}
        {[0, 1, 2, 3, 4].map((v) => (MG.bot - v * MG.cm > MG.y + 62 ? <text key={v} x={MG.x + 11} y={MG.bot - v * MG.cm + (v ? 4 : 0)} fontSize="11" fontWeight="700" fontFamily="var(--num)">{v}</text> : null))}
        <text x={MG.sx + MSW + 8} y={mLab[0]} fontSize="12" fontWeight="700" fill={TXT} {...halo}>细线 {f2(c.lineZ)} cm</text>
        <text x={MG.sx + MSW + 8} y={mLab[1]} fontSize="12" fontWeight="700" fill={c.sub ? RED : '#8A7A2A'} {...halo}>液面 {f1(p.depth)} cm</text>
        {/* 距离—时间图 */}
        <rect x={CH.x} y={CH.y} width={CH.w} height={CH.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={CH.x + 12} y={CH.y + 20} fontSize="13" fontWeight="900">离铅笔线的距离随时间变化</text>
        <path d={`M${CH.x0},${CH.y1 - 6}V${CH.y0}H${CH.x1 + 4}`} fill="none" stroke={INK} strokeWidth="1.8" />
        {[0, 2, 4, 6, 8, 10].map((v) => <text key={v} x={CH.x0 - 5} y={ty(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
        {[0, 3, 6, 9].map((t) => <text key={t} x={tx(t)} y={CH.y0 + 14} fontSize="11" textAnchor="middle" fill={SOFT}>{t}</text>)}
        <text x={CH.x0 + 4} y={CH.y1 - 8} fontSize="11" fill={SOFT}>cm</text>
        <text x={CH.x + CH.w - 8} y={CH.y0 + 14} fontSize="11" textAnchor="end" fill={SOFT}>t/s</text>
        {tNow > 0 && series.map((q, k) => (
          <g key={q.name}>
            <path d={curve(q.f)} fill="none" stroke={q.color} strokeWidth="2.5" strokeDasharray={q.dash ? '5 4' : undefined} strokeLinejoin="round" />
            <circle cx={tx(tNow)} cy={ty(q.f(tNow))} r="3.5" fill={q.color} stroke={INK} strokeWidth="1.2" />
            <text x={CH.x1 + 8} y={endY[k]} fontSize="12" fontWeight="700" fill={q.dash ? SOFT : INK}>{q.name}</text>
          </g>
        ))}
        {tNow === 0 && <text x={(CH.x0 + CH.x1) / 2} y={(CH.y0 + CH.y1) / 2} fontSize="12" textAnchor="middle" fill={SOFT}>插入滤纸条后开始记录</text>}
        {c.sub && tNow > 0 && <text x={(CH.x0 + CH.x1) / 2} y={CH.y0 - 14} fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>色素溶进了层析液，没有随前沿上升</text>}
        {/* 实时数据 */}
        <rect x={CH.x} y="332" width={CH.w} height="112" rx="6" fill={INK} />
        <text x={CH.x + 12} y="354" fontSize="13" fill="#fff" fontWeight="700">层析液前沿离铅笔线 {f1(Math.max(0, dF))} cm</text>
        {c.sub
          ? <text x={CH.x + 12} y="378" fontSize="12" fill="#FF8A80">细线上的色素已溶进层析液</text>
          : (
            <g>
              <text x={CH.x + 12} y="376" fontSize="12" fill="#fff">胡萝卜素 {dd(0)} · 叶黄素 {dd(1)} cm</text>
              <text x={CH.x + 12} y="396" fontSize="12" fill="#fff">叶绿素 a {dd(2)} · 叶绿素 b {dd(3)} cm</text>
              <text x={CH.x + 12} y="418" fontSize="12" fill={YELLOW}>走过的距离 ÷ 前沿：{rr(0)}、{rr(1)}、{rr(2)}、{rr(3)}</text>
              <text x={CH.x + 12} y="436" fontSize="11" fill="#fff" opacity="0.75">比值不随时间变化，叫做迁移率</text>
            </g>
          )}
      </g>
    );
  } else {
    // 第 7 步：测量记录表 + 滤纸条对比栏
    const cols = [28, 150, 222, 312, 384, 448];
    const rowsT = [
      { k: -1, name: '层析液前沿', color: null as string | null, hue: '—', d: rd(dF), rf: '—', wd: '—', res: '已标出' },
      ...PIG.map((g, i) => ({ k: i, name: g.name, color: g.color, hue: c.bands[i].vis ? g.hue : '—', d: rd(dist(i)), rf: f2(rfm(i)), wd: `${f1(c.bands[i].T)} cm`, res: quality(c.bands[i]) })),
    ];
    const miniStrip = (r: Run, cx0: number, hl: boolean) => {
      const k = 8.5, x0 = cx0 - 12, w = 24, y0 = 292, bot = y0 + 102;
      const Y = (z: number) => bot - z * k;
      const tag = r.errs.length === 0 ? '正确操作' : r.errs.length === 1 ? ERR[r.errs[0]].tag : `${r.errs.length} 处错误`;
      const sh = r.errs.length === 0 ? '四条清晰' : r.errs.length === 1 ? ERR[r.errs[0]].short : '不好比较';
      return (
        <g key={r.id}>
          {hl && <rect x={cx0 - 40} y={y0 - 6} width="80" height="144" rx="5" fill="#FFF3C4" />}
          <path d={stripPath(x0, w, y0, bot, 3, r.corners, r.corners)} fill="#fff" stroke={INK} strokeWidth="1.8" />
          <path d={`${bandPath(x0 + 1, w - 2, Y, r.c.front, ZEROS, 0, r.c.kEdge)}L${x0 + w - 1},${bot - 4}L${x0 + 1},${bot - 4}Z`} fill="#F1E8C2" opacity="0.6" />
          <line x1={x0 + 1} y1={Y(1)} x2={x0 + w - 1} y2={Y(1)} stroke="#8E8C96" strokeWidth="1" />
          {r.c.bands.map((b, i) => (b.vis ? <path key={i} d={bandPath(x0 + 1, w - 2, Y, b.z, r.shape, r.offset, r.c.kEdge * PIG[i].rf)} stroke={PIG[i].color} strokeWidth={Math.max(1.6, b.T * k)} fill="none" opacity={b.op} /> : null))}
          <text x={cx0} y={y0 + 120} fontSize="12" textAnchor="middle" fontWeight="700" fill={r.errs.length ? RED : GREEN}>{tag}</text>
          <text x={cx0} y={y0 + 134} fontSize="11" textAnchor="middle" fill={TXT}>{sh}</text>
        </g>
      );
    };
    left = (
      <g>
        {head('观察色素带，用直尺量出距离，算迁移率', '迁移率 = 色素带中央到铅笔线的距离 ÷ 层析液前沿到铅笔线的距离')}
        <rect x="16" y="102" width="532" height="154" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {['色素带', '颜色', '距铅笔线', '迁移率', '带宽', '结果'].map((t, i) => <text key={t} x={cols[i]} y="122" fontSize="13" fontWeight="900">{t}</text>)}
        <line x1="24" y1="130" x2="540" y2="130" stroke={INK} strokeOpacity="0.3" />
        {rowsT.map((r, i) => {
          const y = 150 + i * 24, m = p.meas.includes(r.k), vis = r.k < 0 || c.bands[r.k].vis;
          return (
            <g key={r.k} opacity={vis ? 1 : 0.5}>
              {r.color && <rect x={cols[0]} y={y - 11} width="12" height="12" fill={r.color} stroke={INK} strokeWidth="1.2" />}
              <text x={r.color ? cols[0] + 18 : cols[0]} y={y} fontSize="13" fontWeight="700">{r.name}</text>
              <text x={cols[1]} y={y} fontSize="13">{r.hue}</text>
              <text x={cols[2]} y={y} fontSize="13" fontFamily="var(--num)" fontWeight="700" fill={m ? BLUE : SOFT}>{!vis ? '—' : m ? `${f1(r.d)} cm` : '待量'}</text>
              <text x={cols[3]} y={y} fontSize="13" fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{r.k >= 0 && m && p.meas.includes(-1) ? r.rf : '—'}</text>
              <text x={cols[4]} y={y} fontSize="13" fontFamily="var(--num)">{r.k >= 0 && m ? r.wd : '—'}</text>
              <text x={cols[5]} y={y} fontSize="13" fontWeight="700" fill={r.k < 0 ? SOFT : c.bands[r.k].vis && c.bands[r.k].a >= 0.6 && !c.bands[r.k].over ? GREEN : RED}>{r.k < 0 ? r.res : r.res}</text>
            </g>
          );
        })}
        <text x="20" y="280" fontSize="13" fontWeight="900">滤纸条对比</text>
        <text x="104" y="280" fontSize="12" fill={SOFT}>每次只改一处，才看得清是哪一步的后果</text>
        {runs.map((r, i) => miniStrip(r, 56 + i * 84, i === runs.length - 1))}
      </g>
    );
  }

  // ---------- 右侧 ----------
  let right: ReactNode;
  if (s.step <= 4) {
    type StK = 'ok' | 'bad' | 'warn' | 'todo';
    const mark = { ok: ['✓', GREEN], bad: ['✗', RED], warn: ['!', ORANGE], todo: ['·', SOFT] } as const;
    const rec: [string, string, StK, boolean][] = [
      ['叶片', e.weigh >= 1 ? `${lf.name} 5.00 g` : '—', e.weigh < 1 ? 'todo' : e.leaf === 'fresh' ? 'ok' : 'bad', false],
      ['主叶脉', e.cut >= 1 ? '已剪去，叶片剪碎' : '—', e.cut >= 1 ? 'ok' : 'todo', false],
      ['二氧化硅', e.sio2 ? '已加少许' : e.grind > 0 ? '没加' : '—', e.sio2 ? 'ok' : e.grind > 0 ? 'bad' : 'todo', false],
      ['碳酸钙', e.caco3 ? '已加少许' : e.grind > 0 ? '没加' : '—', e.caco3 ? 'ok' : e.grind > 0 ? 'bad' : 'todo', false],
      ['提取液', e.pour >= 1 ? sv.name : '—', e.pour < 1 ? 'todo' : e.solv === 'eth10' ? 'ok' : 'bad', false],
      ['研磨', e.grind > 0 ? `${Math.round(e.grind * 100)}%` : '—', e.grind >= 1 ? 'ok' : 'todo', false],
      ['过滤', e.filt >= 1 ? '单层尼龙布过滤' : e.filt > 0 ? '过滤中…' : '—', e.filt >= 1 ? 'ok' : 'todo', false],
      ['滤液', e.filt >= 1 ? extName(x) : '—', e.filt < 1 ? 'todo' : goodExt ? 'ok' : 'bad', e.filt >= 1],
      ['棉塞', e.plug ? '已塞严试管口' : '—', e.plug ? 'ok' : 'todo', false],
      ['滤纸条', p.corners ? '一端剪去两角' : p.pencil > 0 ? '没剪两角' : '—', p.corners ? 'ok' : p.pencil > 0 ? 'bad' : 'todo', false],
      ['铅笔线', p.pencil >= 1 ? '距下端 1 cm' : '—', p.pencil >= 1 ? 'ok' : 'todo', false],
      ['滤液细线', ln.n ? `画 ${ln.n} 遍${ln.wet ? '，没干就重画' : ''}` : '—', !ln.n ? 'todo' : ln.wet ? 'bad' : ln.n === 1 ? 'warn' : 'ok', false],
      ['细线形状', !ln.n ? '—' : ln.crooked > CROOK ? `不直（偏 ${f2(ln.crooked)} cm）` : ln.width > THICK ? `太粗（${f2(ln.width)} cm）` : `细而直（${f2(ln.width)} cm）`, !ln.n ? 'todo' : ln.crooked > CROOK || ln.width > THICK ? 'bad' : 'ok', false],
    ];
    right = (
      <g>
        <rect x="566" y="48" width="242" height="396" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="580" y="74" fontSize="14" fontWeight="900">实验记录</text>
        <text x="644" y="74" fontSize="12" fill={SOFT}>随操作自动记下</text>
        {rec.map(([k, v, st, sw], i) => {
          const y = 102 + i * 26;
          return (
            <g key={k}>
              <text x="580" y={y} fontSize="12" fill={SOFT}>{k}</text>
              {sw && <rect x="644" y={y - 11} width="14" height="12" rx="2" fill={extCss} stroke={INK} strokeWidth="1.2" />}
              <text x={sw ? 662 : 644} y={y} fontSize="13" fontWeight="700" fill={st === 'bad' ? RED : INK}>{v}</text>
              <text x="796" y={y} fontSize="14" fontWeight="900" textAnchor="end" fill={mark[st][1]}>{mark[st][0]}</text>
              <line x1="578" y1={y + 8} x2="796" y2={y + 8} stroke="#EEEAE0" strokeWidth="1" />
            </g>
          );
        })}
      </g>
    );
  } else {
    const out = s.step === 6;
    const lift = out ? 0 : (1 - ease(p.insert)) * 60;
    const Yr = (z: number) => S_BOT - z * CM - lift;
    const surfY = S_BOT - p.depth * CM;
    const sTop = (out ? 112 : 100) - lift;
    const rStrip = stripPath(SX - SW / 2, SW, sTop, S_BOT - lift, 0.3 * CM, p.corners, p.corners);
    const solvCss = css(lerp(SOLVENT, extRgb, c.dissolve * Math.min(1, (inkOf(x) * LOAD[Math.min(3, ln.n)]) / 1.45) * 0.6));
    const lineVis = c.sub ? 1 - c.dissolve : 1 - clamp(c.run / 1.2, 0, 0.88);
    const bandsOn = p.insert >= 1 && c.run > 0.05 && !c.sub;
    const sd = 0.6 + 9 * c.extra;
    const plugK = ease((p.insert - 0.6) / 0.4);
    // 右边的标签：前沿和各色素带
    const labs: { y: number; t: string; col: string; k: number }[] = [];
    if (p.insert >= 1 && c.run > 0.3) labs.push({ y: Yr(c.front), t: out ? '前沿（标出）' : '前沿', col: SOFT, k: -1 });
    if (bandsOn && (c.run > 3 || out)) c.bands.forEach((b, i) => { if (b.vis) labs.push({ y: Yr(b.z), t: PIG[i].name, col: INK, k: i }); });
    const ly = spreadY(labs.map((l) => l.y + 4), 15, 60, 440);
    const lLab = spreadY([Yr(c.lineZ) + 4, surfY + 4], 15, 120, 440);
    right = (
      <g>
        <defs>
          <clipPath id="pigment-rclip"><path d={rStrip} /></clipPath>
          <filter id="pigment-soft" filterUnits="userSpaceOnUse" x="600" y="0" width="180" height="460"><feGaussianBlur stdDeviation={`0.2 ${f2(sd)}`} /></filter>
        </defs>
        {out
          ? <text x="572" y="66" fontSize="13" fontWeight="900">取出的滤纸条（已晾干）</text>
          : (
            <g>
              <path d="M579,100L587,114H571Z" fill={YELLOW} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
              <path d="M579,104.5V109" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="579" cy="111.6" r="1" fill={INK} />
              <text x="592" y="113" fontSize="12" fontWeight="900" fill={ORANGE}>层析液</text>
              <text x="572" y="132" fontSize="12" fill={ORANGE}>有毒、易挥发</text>
            </g>
          )}
        {!out && <path d={`M${SX - 37},${surfY}V432A37,13 0 0 0 ${SX + 37},432V${surfY}Z`} fill={solvCss} />}
        <path d={rStrip} fill="#fff" />
        <g clipPath="url(#pigment-rclip)">
          {p.insert >= 1 && <path d={`${bandPath(SX - SW / 2, SW, Yr, c.front, ZEROS, 0, c.kEdge)}L${SX + SW / 2},${S_BOT + 2}L${SX - SW / 2},${S_BOT + 2}Z`} fill={out ? '#F4EDD3' : '#EFE5BC'} opacity="0.8" />}
          <line x1={SX - SW / 2} y1={Yr(LINE_CM)} x2={SX + SW / 2} y2={Yr(LINE_CM)} stroke="#8E8C96" strokeWidth="1.2" />
          {lineVis > 0.02 && <path d={bandPath(SX - SW / 2, SW, Yr, c.lineZ, ln.shape, ln.offset, 0)} stroke={extCss} strokeWidth={Math.max(2, ln.width * CM)} fill="none" opacity={lineOp * lineVis} />}
          {bandsOn && (
            <g filter="url(#pigment-soft)">
              {c.bands.map((b, i) => (b.vis ? <path key={i} d={bandPath(SX - SW / 2, SW, Yr, b.z, ln.shape, ln.offset, c.kEdge * PIG[i].rf)} stroke={PIG[i].color} strokeWidth={Math.max(1.5, b.T * CM)} fill="none" opacity={b.op} /> : null))}
            </g>
          )}
        </g>
        <path d={rStrip} fill="none" stroke={INK} strokeWidth="2" />
        {!out && (
          <g>
            <rect x={SX - SW / 2} y={surfY} width={SW} height={Math.max(0, S_BOT - lift - surfY)} fill={solvCss} opacity="0.4" />
            <path d={`M${SX - 39},96V432A39,14 0 0 0 ${SX + 39},432V96`} fill="none" stroke={INK} strokeWidth="3" />
            {p.insert > 0.6 && (
              <g transform={`translate(0 ${-(1 - plugK) * 26})`} opacity={plugK}>
                <rect x={SX - 32} y="80" width="64" height="26" rx="8" fill="#F7F3E6" stroke={INK} strokeWidth="2.5" />
                <path d={`M${SX - 20},91q5,-6 10,0t10,0t10,0t10,0`} fill="none" stroke="#C9C0A8" strokeWidth="1.5" />
                <text x={SX - 40} y="98" fontSize="12" textAnchor="end" fill={SOFT}>棉塞</text>
              </g>
            )}
            <text x={SX - 46} y={lLab[0]} fontSize="12" textAnchor="end" fill={SOFT}>滤液细线</text>
            <text x={SX - 46} y={lLab[1]} fontSize="12" textAnchor="end" fontWeight="700" fill={c.sub ? RED : '#8A7A2A'}>液面</text>
          </g>
        )}
        {out && (
          <g>
            {/* 直尺：0 刻度对齐铅笔线 */}
            <rect x={SX - 48} y={Yr(11.6)} width="18" height={Yr(LINE_CM) - Yr(11.6) + 4} fill="#FFF6D8" stroke={INK} strokeWidth="1.5" />
            {Array.from({ length: 22 }, (_, h) => <line key={h} x1={SX - 30 - (h % 2 ? 4 : 8)} y1={Yr(LINE_CM + h / 2)} x2={SX - 30} y2={Yr(LINE_CM + h / 2)} stroke={INK} strokeWidth={h % 2 ? 1 : 1.4} />)}
            {Array.from({ length: 11 }, (_, v) => <text key={v} x={SX - 52} y={Yr(LINE_CM + v) + 4} fontSize="11" textAnchor="end" fill={SOFT} fontFamily="var(--num)">{v}</text>)}
            <text x={SX - 39} y={Yr(11.6) - 6} fontSize="11" textAnchor="middle" fill={SOFT}>cm</text>
            <path d={bandPath(SX - SW / 2, SW, Yr, c.front, ZEROS, 0, c.kEdge)} fill="none" stroke="#6B6874" strokeWidth="1.4" strokeDasharray="3 3" />
            {p.meas.map((k) => {
              const y = Yr(k < 0 ? c.front : c.bands[k].z);
              return <path key={k} d={`M${SX - 29},${y}l7,-5v10z`} fill={RED} stroke={INK} strokeWidth="1" />;
            })}
            {[{ k: -1, y: Yr(c.front), h: 14 }, ...c.bands.map((b, i) => ({ k: i, y: Yr(b.z), h: Math.max(14, b.T * CM) })).filter((q) => c.bands[q.k].vis)].map((q) => (
              <rect key={q.k} className="handle" x={SX - SW / 2 - 4} y={q.y - q.h / 2} width={SW + 8} height={q.h} fill="transparent" onClick={() => measure(q.k)} />
            ))}
          </g>
        )}
        {labs.map((l, i) => (
          <g key={l.k} onClick={out ? () => measure(l.k) : undefined} className={out ? 'handle' : undefined}>
            <path d={`M${SX + SW / 2 + 3},${l.y}L${SX + 44},${ly[i] - 4}`} stroke={INK} strokeWidth="1" opacity="0.6" />
            <text x={SX + 48} y={ly[i]} fontSize={l.k < 0 ? 12 : 13} fontWeight="700" fill={l.col}>{l.t}</text>
          </g>
        ))}
      </g>
    );
  }

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="绿叶中色素的提取和分离">
      <rect width={W} height={H} fill="#FFFDF8" />
      {stepper}
      {left}
      <line x1="556" y1="46" x2="556" y2="446" stroke="#D8D4CA" strokeWidth="2" strokeDasharray="6 6" />
      {right}
    </svg>
  );

  // ---------- 下方按钮 ----------
  let actions: ReactNode = null;
  if (s.step === 0) {
    actions = e.weigh === 0 ? (
      <>
        <Seg value={e.leaf} onChange={(v) => upE({ leaf: v })} options={[['fresh', '新鲜绿叶'], ['yellow', '发黄的叶片']]} />
        <button type="button" className="btn sm sun" onClick={weigh}>称取 5 g 叶片</button>
      </>
    ) : e.cut < 1
      ? <button type="button" className="btn sm sun" disabled={e.weigh < 1 || e.cut > 0} onClick={cut}>剪去主叶脉，剪碎放入研钵</button>
      : <button type="button" className="btn sm sun" onClick={() => go(1)}>下一步：加试剂研磨</button>;
  } else if (s.step === 1) {
    actions = e.grind >= 1 ? <button type="button" className="btn sm sun" onClick={() => go(2)}>下一步：过滤</button> : (
      <>
        {e.grind === 0 && !e.auto && (['sio2', 'caco3'] as Powder[]).map((k) => (
          <button key={k} type="button" className={`btn sm ${e[k] ? 'mint' : ''}`} disabled={e[k] || !!e.spoon} onClick={() => addPowder(k)}>{e[k] ? `✓ 已加${POWDER[k].name}` : `加少许${POWDER[k].name}`}</button>
        ))}
        {e.pour === 0 && <Seg value={e.solv} onChange={(v) => upE({ solv: v })} options={[['eth10', '无水乙醇 10 mL'], ['eth30', '无水乙醇 30 mL'], ['water', '蒸馏水 10 mL']]} />}
        {e.pour < 1
          ? <button type="button" className="btn sm sun" disabled={e.pour > 0 || !!e.spoon} onClick={pourIn}>倒入研钵</button>
          : <button type="button" className="btn sm sun" disabled={e.auto} onClick={autoGrind}>{e.auto ? '研磨中…' : '自动研磨'}</button>}
      </>
    );
  } else if (s.step === 2) {
    actions = e.filt === 0 ? <button type="button" className="btn sm sun" onClick={filter}>倒入漏斗过滤</button>
      : !e.plug ? <button type="button" className="btn sm sun" disabled={e.filt < 1} onClick={plugTube}>用棉塞塞严试管口</button>
        : <button type="button" className="btn sm sun" onClick={() => go(3)}>下一步：制备滤纸条</button>;
  } else if (s.step === 3) {
    const snipFirst = !p.corners && p.snip === 0 && p.pencil === 0;
    actions = (
      <>
        <button type="button" className={`btn sm ${snipFirst ? 'sun' : ''}`} disabled={p.corners || p.snip > 0 || p.pencil > 0} onClick={snip}>{p.corners ? '✓ 已剪去两角' : '剪去两角'}</button>
        <button type="button" className={`btn sm ${!snipFirst && p.pencil === 0 ? 'sun' : ''}`} disabled={p.pencil > 0 || anim(p.snip)} onClick={pencil}>{p.pencil >= 1 ? '✓ 已画铅笔线' : '画铅笔线（距下端 1 cm）'}</button>
        <button type="button" className={`btn sm ${p.pencil >= 1 ? 'sun' : ''}`} disabled={p.pencil < 1} onClick={() => go(4)}>下一步：画滤液细线</button>
      </>
    );
  } else if (s.step === 4) {
    const busy = !!p.cur || p.auto < 1, wetNow = p.dry > 0;
    actions = (
      <>
        <button type="button" className={`btn sm ${wetNow ? 'tomato' : ln.n < 2 ? 'sun' : ''}`} disabled={busy || ln.n >= 3} onClick={autoDraw}>
          {ln.n >= 3 ? '已画 3 遍' : ln.n === 0 ? '沿铅笔线画一遍' : wetNow ? '不等晾干就再画' : '晾干了，再画一遍'}
        </button>
        <button type="button" className={`btn sm ${ln.n >= 2 && !wetNow ? 'sun' : ''}`} disabled={busy || ln.n === 0 || wetNow} onClick={() => go(5)}>{wetNow ? '等细线晾干…' : '下一步：层析'}</button>
      </>
    );
  } else if (s.step === 5) {
    actions = p.insert === 0 ? (
      <>
        <Slider label="层析液液面（高出纸条下端）" value={p.depth} min={0.2} max={1.6} step={0.1} unit="cm" format={f1} onChange={(v) => upP({ depth: v })} color="var(--orange)" />
        <button type="button" className="btn sm sun" onClick={insert}>插入滤纸条，塞紧棉塞</button>
      </>
    ) : <button type="button" className="btn sm sun" disabled={!done} onClick={takeOut}>{done ? '取出滤纸条，标出前沿' : '层析中…'}</button>;
  } else {
    actions = (
      <>
        <button type="button" className="btn sm sun" disabled={allMeasured} onClick={() => next !== undefined && measure(next)}>
          {next === undefined ? '✓ 都量好了' : `用直尺量${next < 0 ? '层析液前沿' : `${PIG[next].name}带`}`}
        </button>
        <button type="button" className="btn sm" onClick={newStrip}>换新滤纸条，重新层析</button>
      </>
    );
  }

  return (
    <ItemShell
      id="pigment"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          {actions}
          {s.step >= 3 && s.step <= 5 && <button type="button" className="btn sm" onClick={newStrip}>换新滤纸条</button>}
          <button type="button" className="btn sm ghost" onClick={restart}>从头再做</button>
        </>
      }
      readout={
        <Readout items={[
          ['当前步骤', `${s.step + 1}/7 ${STEPS[s.step]}`],
          ['滤液', e.filt > 0 || (s.step === 1 && e.grind > 0) ? extName(x) : '—'],
          ['层析液前沿', s.step >= 5 && p.insert >= 1 ? `${f1(Math.max(0, dF))} cm` : '—'],
          ['色素带', s.step >= 5 && p.insert >= 1 && c.run > 3 ? `${c.bands.filter((b) => b.vis).length} 条` : '—'],
        ]} />
      }
      side={
        <Problem
          q="某同学层析后量得：层析液前沿距铅笔线 8.0 cm，胡萝卜素带中央距铅笔线 7.6 cm，叶绿素 b 带中央距铅笔线 2.8 cm。（1）胡萝卜素的迁移率（色素移动距离 ÷ 层析液移动距离）是多少？（2）叶绿素 b 的迁移率是多少？（3）用同样的层析液再做一次，层析液前沿只走了 6.0 cm 就取出滤纸条，叶绿素 b 带离铅笔线约多少？"
          fields={[{ label: '（1）胡萝卜素', answer: 0.95, tol: 0.01 }, { label: '（2）叶绿素 b', answer: 0.35, tol: 0.01 }, { label: '（3）距离', answer: 2.1, unit: 'cm', tol: 0.05 }]}
          hint="迁移率 = 色素带中央到铅笔线的距离 ÷ 层析液前沿到铅笔线的距离；用同一种层析液，同一种色素的迁移率基本不变。"
          solution={<p>（1）7.6 ÷ 8.0 = 0.95。（2）2.8 ÷ 8.0 = 0.35。（3）叶绿素 b 的迁移率仍约为 0.35，距离 ≈ 0.35 × 6.0 = 2.1 cm。迁移率越大，说明这种色素在层析液中的溶解度越大，随层析液扩散得越快，所以胡萝卜素在最上面，叶绿素 b 在最下面。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
