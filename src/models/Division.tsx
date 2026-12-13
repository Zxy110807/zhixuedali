import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const PAT = BLUE, MAT = ORANGE; // 父方、母方染色体
const CX = 250, CY = 160; // 细胞中心
const ZOOM = 'translate(250 156) scale(1.12) translate(-250 -160)'; // 把细胞图放大一点，放在画面左上区域
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const NUM = 'var(--num)';

type Kind = 'mit' | 'mei';
type Mode = Kind | 'quiz' | 'lab';
type Opt = { cross: boolean; egg: boolean; plant: boolean; assort: boolean };
type Phase = { name: string; short: string; feat: string[] };

const PH: Record<Kind, Phase[]> = {
  mit: [
    { name: '间期', short: '间期', feat: ['DNA 复制：每条染色体形成两条', '姐妹染色单体；染色体数不变'] },
    { name: '前期', short: '前期', feat: ['核膜、核仁消失，染色体出现，', '纺锤体形成'] },
    { name: '中期', short: '中期', feat: ['着丝粒排列在赤道板上；形态稳定、', '数目清晰，最适合观察计数'] },
    { name: '后期', short: '后期', feat: ['着丝粒分裂，姐妹染色单体分开', '成为两条染色体，染色体数加倍'] },
    { name: '末期', short: '末期', feat: ['核膜重现，染色体变成染色质；', '细胞质分裂（缢裂或细胞板）'] },
    { name: '子细胞', short: '子细胞', feat: ['两个子细胞，染色体数与', '亲代细胞相同（2n = 4）'] },
  ],
  mei: [
    { name: '间期', short: '间期', feat: ['DNA 复制一次；染色体数不变', '（2n = 4）'] },
    { name: '减Ⅰ前期', short: 'Ⅰ前', feat: ['同源染色体联会形成四分体；', '非姐妹染色单体可交叉互换'] },
    { name: '减Ⅰ中期', short: 'Ⅰ中', feat: ['同源染色体成对排列在', '赤道板两侧'] },
    { name: '减Ⅰ后期', short: 'Ⅰ后', feat: ['同源染色体分离，非同源', '染色体自由组合'] },
    { name: '减Ⅰ末期', short: 'Ⅰ末', feat: ['形成两个子细胞，', '染色体数目减半（4 → 2）'] },
    { name: '减Ⅱ前期', short: 'Ⅱ前', feat: ['没有同源染色体；每条染色体', '含两条姐妹染色单体'] },
    { name: '减Ⅱ中期', short: 'Ⅱ中', feat: ['着丝粒排列在赤道板上', '（细胞里没有同源染色体）'] },
    { name: '减Ⅱ后期', short: 'Ⅱ后', feat: ['着丝粒分裂，姐妹染色单体分开，', '染色体数暂时加倍（2 → 4）'] },
    { name: '减Ⅱ末期', short: 'Ⅱ末', feat: ['细胞质分裂，形成四个细胞', '（染色体数 4 → 2）'] },
    { name: '精细胞', short: '精', feat: ['四个精细胞，染色体数是体细胞', '的一半（n = 2）'] },
  ],
};
const phaseName = (kind: Kind, ph: number, egg: boolean) => (kind === 'mei' && ph === 9 ? (egg ? '卵细胞 + 极体' : '精细胞') : PH[kind][ph].name);
const phaseShort = (kind: Kind, ph: number, egg: boolean) => (kind === 'mei' && ph === 9 ? (egg ? '卵' : '精') : PH[kind][ph].short);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
const sat = (t: number) => clamp(t, 0, 1);
const lenOf = (k: number) => (k < 2 ? 44 : 28); // 染色体 k：0 长·父 1 长·母 2 短·父 3 短·母

/** 时刻 ph + p 的 [染色体数, 核 DNA 数, 染色单体数]（以 2n = 4 为例）。间期 DNA 逐渐加倍，着丝粒在后期一开始就分裂。 */
function counts(kind: Kind, ph: number, p: number): [number, number, number] {
  if (ph === 0) { const s = sat((p - 0.2) / 0.6); return [4, 4 + 4 * s, 8 * s]; }
  if (kind === 'mit') {
    if (ph <= 2) return [4, 8, 8];
    if (ph === 3) return p >= 0.1 ? [8, 8, 0] : [4, 8, 8];
    return ph === 4 ? [8, 8, 0] : [4, 4, 0];
  }
  if (ph <= 3) return [4, 8, 8];
  if (ph === 4) return p >= 0.5 ? [2, 4, 4] : [4, 8, 8];
  if (ph <= 6) return [2, 4, 4];
  if (ph === 7) return p >= 0.1 ? [4, 4, 0] : [2, 4, 4];
  if (ph === 8) return p >= 0.5 ? [2, 2, 0] : [4, 4, 0];
  return [2, 2, 0];
}
/** 细胞里的同源染色体对数：减Ⅰ结束后就没有同源染色体了。 */
const homologs = (kind: Kind, ph: number, p: number) => (kind === 'mit' || ph <= 3 || (ph === 4 && p < 0.5) ? 2 : 0);

type Pose = { x: number; y: number; a: number; f: number; op: number; sc: number };
type CellShape =
  | { t: 'c'; x: number; y: number; r: number }
  | { t: 'p'; x: number; y: number; d: number; r: number; v: boolean }
  | { t: 'r'; x: number; y: number; w: number; h: number; plate: number };
type Frame = {
  cells: CellShape[]; nuclei: { x: number; y: number; r: number; o: number }[];
  poles: [number, number][]; fibers: [number, number, number, number][]; fib: number;
  ch: (Pose & { k: number; s: number })[]; cens: [number, number][]; tags: { x: number; y: number; t: string; c?: string }[];
  sw: boolean; // 是否发生了交叉互换（两条非姐妹染色单体的下臂交换了颜色）
};
const blank = (): Frame => ({ cells: [], nuclei: [], poles: [], fibers: [], fib: 0, ch: [], cens: [], tags: [], sw: false });

type PutOpt = { f?: number; op?: number; sc?: number; sc1?: number; joined?: boolean; dx?: number; dy?: number; dy1?: number };
/** 把第 k 条染色体放进画面。joined：两条姐妹染色单体并排、共用一个着丝粒；否则各自一个着丝粒，位置由 dx / dy（s=0）和 dy1（s=1）给出。 */
function put(fr: Frame, k: number, x: number, y: number, a: number, o: PutOpt = {}) {
  const { f = 1, op = 1, sc = 1, sc1 = sc, joined = true, dx = 0, dy = 0, dy1 = dy } = o;
  const r = (a * Math.PI) / 180;
  for (let s = 0; s < 2; s++) {
    const sg = s ? 1 : -1, g = 4.5 * (s ? sc1 : sc);
    const px = x + (joined ? sg * g * Math.cos(r) : sg * dx), py = y + (joined ? sg * g * Math.sin(r) : s ? dy1 : -dy);
    fr.ch.push({ k, s, x: px, y: py, a, f, op: s ? op : 1, sc: s ? sc1 : sc });
    if (!joined) fr.cens.push([px, py]);
  }
  if (joined) fr.cens.push([x, y]);
}

// 4 条染色体在不同时期的位置 [x, y, 角度]：间期在细胞核里，前期散开，中期排到赤道板上，末期收进两个新细胞核
const NUC: [number, number, number][] = [[-20, -18, -35], [20, -16, 30], [-16, 20, 50], [18, 18, -40]];
const PRO: [number, number, number][] = [[-42, -34, -20], [38, -30, 15], [-34, 38, 25], [40, 32, -30]];
const MET: [number, number][] = [[0, -62], [0, -14], [0, 28], [0, 60]];
const TEL: [number, number, number][] = [[-16, -12, -25], [16, -10, 25], [-18, 20, 30], [18, 20, -30]];

function mitosis(ph: number, p: number, o: Opt): Frame {
  const fr = blank();
  const px = o.plant ? 120 : 88; // 纺锤体两极到细胞中心的距离
  const q = ph === 4 ? ease(p) : ph === 5 ? 1 : 0;
  const split = (ph === 3 && p >= 0.1) || ph >= 4;
  for (let k = 0; k < 4; k++) {
    const [nx, ny, na] = NUC[k], [qx, qy, qa] = PRO[k], [mx, my] = MET[k], [tx, ty, ta] = TEL[k];
    if (ph === 0) put(fr, k, CX + nx, CY + ny, na, { f: 0, op: sat((p - 0.2) / 0.6) });
    else if (ph === 1) { const t = ease(p); put(fr, k, CX + lerp(nx, qx, t), CY + lerp(ny, qy, t), lerp(na, qa, t), { f: sat(p * 1.6) }); }
    else if (ph === 2) { const t = ease(sat(p * 1.5)); put(fr, k, CX + lerp(qx, mx, t), CY + lerp(qy, my, t), lerp(qa, 0, t)); }
    else if (ph === 3 && !split) put(fr, k, CX, CY + my, 0);
    else if (ph === 3) { const m = ease(sat((p - 0.1) / 0.9)); put(fr, k, CX, CY + my * (1 - 0.3 * m), 0, { joined: false, dx: lerp(4.5, 62, m) }); }
    else { const t = ease(p); put(fr, k, CX + tx * t, CY + lerp(my * 0.7, ty, t), lerp(0, ta, t), { joined: false, dx: 62, f: 1 - t }); }
  }
  if (o.plant) {
    if (ph <= 4) fr.cells.push({ t: 'r', x: CX, y: CY, w: 300, h: 176, plate: q });
    else fr.cells.push({ t: 'r', x: CX - 75, y: CY, w: 148, h: 176, plate: 0 }, { t: 'r', x: CX + 75, y: CY, w: 148, h: 176, plate: 0 });
  } else if (ph <= 3) fr.cells.push({ t: 'c', x: CX, y: CY, r: 96 });
  else if (ph === 4) fr.cells.push({ t: 'p', x: CX, y: CY, d: 66 * q, r: 96 - 30 * q, v: false });
  else fr.cells.push({ t: 'c', x: CX - 66, y: CY, r: 64 }, { t: 'c', x: CX + 66, y: CY, r: 64 });
  const no = ph === 0 ? 1 : ph === 1 ? 1 - sat(p * 2.5) : 0;
  if (no > 0) fr.nuclei.push({ x: CX, y: CY, r: 54, o: no });
  if (ph >= 4) { const n2 = ph === 4 ? sat((p - 0.25) / 0.5) : 1; fr.nuclei.push({ x: CX - 62, y: CY, r: 46, o: n2 }, { x: CX + 62, y: CY, r: 46, o: n2 }); }
  fr.fib = ph === 1 ? sat((p - 0.3) / 0.6) : ph === 2 || ph === 3 ? 1 : ph === 4 ? 1 - sat(p * 2.5) : 0;
  if (fr.fib > 0) {
    fr.poles = [[CX - px, CY], [CX + px, CY]];
    for (const [x, y] of fr.cens) fr.fibers.push([CX - px, CY, x, y], [CX + px, CY, x, y]);
  }
  if (ph === 3 && split) fr.tags.push({ x: CX, y: CY + 118, t: '着丝粒分裂 → 染色体数加倍：4 → 8', c: RED });
  if (ph === 4) fr.tags.push({ x: CX, y: CY + 118, t: o.plant ? '细胞板向四周扩展 → 新的细胞壁' : '细胞膜从中部向内凹陷 → 缢裂', c: GREEN });
  if (ph === 5) fr.tags.push({ x: CX, y: CY + 118, t: '两个子细胞：2n = 4，与亲代细胞相同', c: GREEN });
  return fr;
}

function meiosis(ph: number, p: number, o: Opt): Frame {
  const fr = blank();
  fr.sw = o.cross && ph >= 1;
  const TET: [number, number][] = [[-46, -4], [50, 6]], MI: [number, number][] = [[0, -40], [0, 40]]; // 四分体的位置：减Ⅰ前期、减Ⅰ中期
  const BX = CX - 40, PX = CX + 84; // 卵细胞形成时：大细胞、极体的中心
  const q = ph === 4 ? ease(p) : ph >= 5 ? 1 : 0;
  for (let k = 0; k < 4; k++) {
    const pr = k < 2 ? 0 : 1, hx = k % 2 === 0 ? -9 : 9, my = MI[pr][1]; // hx：四分体里父方在左、母方在右
    const dir = (pr === 0 || !o.assort ? hx : -hx) > 0 ? 1 : -1; // 减Ⅰ后期这一条染色体移向哪一极（-1 左，+1 右）
    const big = dir < 0, cX = o.egg ? (big ? BX : PX) : CX + dir * 66, sc0 = o.egg && !big ? 0.45 : 1;
    const ox = (pr ? 1 : -1) * (o.egg ? (big ? 16 : 6) : 14);
    const [nx, ny, na] = NUC[k], [qx, qy, qa] = PRO[k];
    const tx = CX + TET[pr][0] + hx, ty = CY + TET[pr][1];
    if (ph === 0) put(fr, k, CX + nx, CY + ny, na, { f: 0, op: sat((p - 0.2) / 0.6) });
    else if (ph === 1) { const t = ease(sat(p / 0.5)); put(fr, k, lerp(CX + qx, tx, t), lerp(CY + qy, ty, t), lerp(qa, 0, t), { f: sat(p * 3) }); }
    else if (ph === 2) { const t = ease(p); put(fr, k, lerp(tx, CX + hx, t), lerp(ty, CY + my, t), 0); }
    else if (ph === 3) { const m = ease(sat((p - 0.05) / 0.95)); put(fr, k, CX + dir * lerp(9, 62, m), CY + my * (1 - 0.35 * m), 0); }
    else if (ph === 4) { const sy = o.egg && !big ? 7 : 16; put(fr, k, lerp(CX + dir * 62, cX, q), CY + lerp(my * 0.65, pr ? sy : -sy, q), 0, { sc: lerp(1, sc0, q) }); }
    else if (ph === 5) { const t = ease(p); put(fr, k, cX + ox, CY + (pr ? 8 : -8) * (1 - t), lerp(pr ? 110 : 70, 90, t), { sc: sc0 }); }
    else if (ph === 6 || (ph === 7 && (p < 0.1 || (o.egg && !big)))) put(fr, k, cX + ox, CY, 90, { sc: sc0 });
    else if (ph === 7) {
      const m = ease(sat((p - 0.1) / 0.9)), d = lerp(4.5, o.egg ? 40 : 30, m), d1 = lerp(4.5, o.egg ? 34 : 30, m);
      put(fr, k, cX + ox * (1 - 0.3 * m), CY, 90, { joined: false, dy: d, dy1: d1, sc: sc0 });
    } else if (!o.egg) put(fr, k, cX + (pr ? 9 : -9), CY, 90, { joined: false, dy: lerp(30, 44, q), sc: lerp(1, 0.8, q) });
    else if (!big) put(fr, k, PX + (pr ? 5 : -5), CY, 90, { joined: false, dy: lerp(2, 26, q), sc: lerp(0.45, 0.4, q) });
    else put(fr, k, BX + (pr ? 9 : -9), CY, 90, { joined: false, dy: lerp(40, 86, q), dy1: lerp(34, 14, q), sc: lerp(1, 0.5, q), sc1: lerp(1, 0.9, q) });
  }
  if (ph <= 3) fr.cells.push({ t: 'c', x: CX, y: CY, r: 96 });
  else if (!o.egg) {
    if (ph === 4) fr.cells.push({ t: 'p', x: CX, y: CY, d: 66 * q, r: 96 - 34 * q, v: false });
    else if (ph <= 7) fr.cells.push({ t: 'c', x: CX - 66, y: CY, r: 62 }, { t: 'c', x: CX + 66, y: CY, r: 62 });
    else if (ph === 8) for (const sx of [-1, 1]) fr.cells.push({ t: 'p', x: CX + sx * 66, y: CY, d: 44 * q, r: 62 - 22 * q, v: true });
    else for (const sx of [-1, 1]) for (const sy of [-1, 1]) fr.cells.push({ t: 'c', x: CX + sx * 66, y: CY + sy * 44, r: 38 });
  } else if (ph === 4) fr.cells.push({ t: 'c', x: lerp(CX, BX, q), y: CY, r: lerp(96, 80, q) }, { t: 'c', x: PX, y: CY, r: 26 * q });
  else if (ph <= 7) fr.cells.push({ t: 'c', x: BX, y: CY, r: 80 }, { t: 'c', x: PX, y: CY, r: 26 });
  else if (ph === 8) fr.cells.push({ t: 'c', x: BX, y: CY + 14 * q, r: lerp(80, 78, q) }, { t: 'c', x: BX, y: CY - 86, r: 24 * q }, { t: 'p', x: PX, y: CY, d: 26 * q, r: 26 - 6 * q, v: true });
  else fr.cells.push({ t: 'c', x: BX, y: CY + 14, r: 78 }, { t: 'c', x: BX, y: CY - 86, r: 24 }, { t: 'c', x: PX, y: CY - 26, r: 20 }, { t: 'c', x: PX, y: CY + 26, r: 20 });
  const no = ph === 0 ? 1 : ph === 1 ? 1 - sat(p * 2.5) : 0;
  if (no > 0) fr.nuclei.push({ x: CX, y: CY, r: 54, o: no });
  if (ph === 4 || ph === 5) {
    const n2 = ph === 4 ? 0.8 * sat((p - 0.3) / 0.5) : 0.8 * (1 - sat(p * 2.5));
    if (o.egg) fr.nuclei.push({ x: BX, y: CY, r: 48, o: n2 });
    else fr.nuclei.push({ x: CX - 66, y: CY, r: 42, o: n2 }, { x: CX + 66, y: CY, r: 42, o: n2 });
  }
  if (ph >= 8) {
    const n3 = ph === 8 ? sat((p - 0.3) / 0.5) : 1;
    if (o.egg) fr.nuclei.push({ x: BX, y: CY + 14, r: 46, o: n3 });
    else for (const sx of [-1, 1]) for (const sy of [-1, 1]) fr.nuclei.push({ x: CX + sx * 66, y: CY + sy * 44, r: 28, o: n3 });
  }
  fr.fib = ph === 1 ? sat((p - 0.7) / 0.3) : ph === 2 || ph === 3 || ph === 6 || ph === 7 ? 1 : ph === 4 || ph === 8 ? 1 - sat(p * 2.5) : ph === 5 ? sat((p - 0.3) / 0.6) : 0;
  if (fr.fib > 0) {
    if (ph <= 4) {
      fr.poles = [[CX - 88, CY], [CX + 88, CY]];
      for (const [x, y] of fr.cens) fr.fibers.push([CX - 88, CY, x, y], [CX + 88, CY, x, y]);
    } else {
      const half = o.egg ? 64 : 50;
      for (const c of o.egg ? [BX] : [CX - 66, CX + 66]) {
        fr.poles.push([c, CY - half], [c, CY + half]);
        for (const [x, y] of fr.cens) if (Math.abs(x - c) < 60) fr.fibers.push([c, CY - half, x, y], [c, CY + half, x, y]);
      }
    }
  }
  if (ph === 1 && o.cross && p > 0.45) fr.tags.push({ x: CX + TET[0][0], y: CY + TET[0][1] + 46, t: '交叉互换', c: RED });
  if (ph === 3) fr.tags.push({ x: CX, y: CY + 118, t: '同源染色体分离，非同源染色体自由组合', c: RED });
  if (ph === 4) fr.tags.push({ x: CX, y: CY + 118, t: '染色体数目减半：4 → 2', c: GREEN });
  if (ph === 7) fr.tags.push({ x: CX, y: CY + 118, t: '着丝粒分裂，姐妹染色单体分开', c: RED });
  if (ph === 9) fr.tags.push({ x: CX, y: CY + 118, t: o.egg ? '1 个卵细胞 + 3 个极体' : '4 个精细胞（n = 2）', c: GREEN });
  return fr;
}

/** 一条染色单体：f = 0 是细丝状的染色质，f = 1 是螺旋化后的短棒；上下两臂可以有不同的颜色（交叉互换）。 */
function Arms({ len, f, up, lo }: { len: number; f: number; up: string; lo: string }) {
  const w = 7, half = (len - w) / 2, hw = lerp(2.6, w, f), amp = (1 - f) * 4.5;
  const seg = (sg: number) => {
    if (f > 0.98) return `M0 0L0 ${sg * half}`;
    let d = 'M0 0';
    for (let y = 2; y <= half; y += 2) d += `L${(amp * Math.sin(y * 0.9)).toFixed(1)} ${sg * y}`;
    return d;
  };
  const P = { fill: 'none', strokeLinecap: 'round' as const };
  return (
    <>
      <path d={seg(-1)} stroke={INK} strokeWidth={hw + 3 * f} {...P} />
      <path d={seg(1)} stroke={INK} strokeWidth={hw + 3 * f} {...P} />
      <path d={seg(-1)} stroke={up} strokeWidth={hw} {...P} />
      <path d={seg(1)} stroke={lo} strokeWidth={hw} {...P} />
    </>
  );
}

/** 两个圆的并集（花生形），中间凹陷就是缢裂沟。 */
const peanut = (x: number, y: number, d: number, r: number) => {
  const h = Math.sqrt(Math.max(0, r * r - d * d));
  return `M${x} ${y - h}A${r} ${r} 0 1 1 ${x} ${y + h}A${r} ${r} 0 1 1 ${x} ${y - h}Z`;
};

function FrameView({ fr, plant }: { fr: Frame; plant: boolean }) {
  const fill = plant ? '#E6F5E0' : '#FFF1D0';
  return (
    <g>
      {fr.cells.map((c, i) => {
        if (c.t === 'c') return <circle key={`c${i}`} cx={c.x} cy={c.y} r={c.r} fill={fill} stroke={INK} strokeWidth="3" />;
        if (c.t === 'p') return <path key={`c${i}`} d={peanut(c.x, c.y, c.d, c.r)} fill={fill} stroke={INK} strokeWidth="3" strokeLinejoin="round" transform={c.v ? `rotate(90 ${c.x} ${c.y})` : undefined} />;
        return (
          <g key={`c${i}`}>
            <rect x={c.x - c.w / 2} y={c.y - c.h / 2} width={c.w} height={c.h} rx="4" fill={fill} stroke={INK} strokeWidth="3" />
            <rect x={c.x - c.w / 2 + 5} y={c.y - c.h / 2 + 5} width={c.w - 10} height={c.h - 10} rx="2" fill="none" stroke="#8FC98A" strokeWidth="2.5" />
            {c.plate > 0.02 && <line x1={c.x} y1={c.y - (c.h / 2) * c.plate} x2={c.x} y2={c.y + (c.h / 2) * c.plate} stroke="#5FAE5A" strokeWidth="5" strokeLinecap="round" />}
          </g>
        );
      })}
      {fr.fib > 0.02 && fr.fibers.map(([x1, y1, x2, y2], i) => <line key={`f${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#9AA3B5" strokeWidth="1.5" opacity={fr.fib} />)}
      {fr.fib > 0.02 && !plant && fr.poles.map(([x, y], i) => <circle key={`p${i}`} cx={x} cy={y} r="5" fill={GREEN} stroke={INK} strokeWidth="2" opacity={fr.fib} />)}
      {fr.nuclei.map((n, i) => n.o > 0.02 && (
        <g key={`n${i}`} opacity={n.o}>
          <circle cx={n.x} cy={n.y} r={n.r} fill="#FFFDF8" fillOpacity="0.5" stroke="#6B6874" strokeWidth="2.5" strokeDasharray="7 5" />
          <circle cx={n.x + n.r * 0.38} cy={n.y - n.r * 0.38} r={n.r * 0.2} fill={VIOLET} fillOpacity="0.45" />
        </g>
      ))}
      {fr.ch.map((c, i) => {
        const up = c.k % 2 === 0 ? PAT : MAT;
        const lo = fr.sw && ((c.k % 2 === 0 && c.s === 1) || (c.k % 2 === 1 && c.s === 0)) ? (c.k % 2 === 0 ? MAT : PAT) : up;
        return <g key={`h${i}`} transform={`translate(${c.x} ${c.y}) rotate(${c.a}) scale(${c.sc})`} opacity={c.op}><Arms len={lenOf(c.k)} f={c.f} up={up} lo={lo} /></g>;
      })}
      {fr.cens.map(([x, y], i) => <circle key={`k${i}`} cx={x} cy={y} r="3.4" fill="#fff" stroke={INK} strokeWidth="1.8" />)}
      {fr.tags.map((t, i) => <text key={`t${i}`} x={t.x} y={t.y} fontSize="13" fontWeight="700" textAnchor="middle" fill={t.c ?? INK} {...halo}>{t.t}</text>)}
    </g>
  );
}

const CH = { top: 334, bot: 440, bar: 300, bh: 22 };
/** 一条时间轴 + 数量曲线：上面一排是各时期（当前时期高亮，可以拖动），下面是染色体数、核 DNA 数、染色单体数。 */
function Chart({ kind, egg, x0, w, u, active, svg, onGrab }: {
  kind: Kind; egg: boolean; x0: number; w: number; u: number; active: boolean;
  svg: { current: SVGSVGElement | null }; onGrab: (kind: Kind, u: number) => void;
}) {
  const n = PH[kind].length, L = x0 + 26, R = x0 + w - 8;
  const px = (v: number) => L + (v / n) * (R - L), py = (v: number) => CH.bot - (v / 8) * (CH.bot - CH.top);
  const line = (idx: number) => {
    let d = '';
    for (let i = 0; i <= n * 50; i++) {
      const uu = (i / (n * 50)) * n, ph = Math.min(n - 1, Math.floor(uu));
      d += `${i ? 'L' : 'M'}${px(uu).toFixed(1)} ${py(counts(kind, ph, uu - ph)[idx]).toFixed(1)}`;
    }
    return d;
  };
  const seg = (R - L) / n, wide = seg >= 58, cur = Math.min(n - 1, Math.floor(u));
  return (
    <g className="handle" onPointerDown={(e) => startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      onGrab(kind, clamp(((p.x - L) / (R - L)) * n, 0, n - 0.001));
    })}>
      <rect x={x0} y={CH.bar - 4} width={w} height={CH.bot - CH.bar + 12} fill="transparent" />
      <rect x={L} y={CH.top - 6} width={R - L} height={CH.bot - CH.top + 6} fill="#fff" stroke={INK} strokeWidth="2" />
      {[0, 2, 4, 6, 8].map((v) => (
        <g key={v}>
          <line x1={L} x2={R} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity={v ? 0.1 : 0.5} />
          <text x={L - 6} y={py(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text>
        </g>
      ))}
      {PH[kind].map((_, i) => (
        <g key={i}>
          <rect x={px(i)} y={CH.bar} width={seg} height={CH.bh} fill={i === cur && active ? YELLOW : '#fff'} stroke={INK} strokeWidth="2" />
          <text x={px(i) + seg / 2} y={CH.bar + 15.5} fontSize={wide ? 12.5 : 11} fontWeight={i === cur && active ? 900 : 600} textAnchor="middle">
            {wide ? phaseName(kind, i, egg) : phaseShort(kind, i, egg)}
          </text>
          {i > 0 && <line x1={px(i)} x2={px(i)} y1={CH.top - 6} y2={CH.bot} stroke={INK} strokeOpacity="0.12" />}
        </g>
      ))}
      <path d={line(0)} fill="none" stroke={BLUE} strokeWidth="4.5" strokeLinejoin="round" />
      <path d={line(1)} fill="none" stroke={ORANGE} strokeWidth="3" strokeLinejoin="round" />
      <path d={line(2)} fill="none" stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 4" strokeLinejoin="round" />
      {active && (
        <g>
          <line x1={px(u)} x2={px(u)} y1={CH.bar} y2={CH.bot} stroke={INK} strokeWidth="2" />
          <circle cx={px(u)} cy={CH.bar + CH.bh / 2} r="9" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
        </g>
      )}
    </g>
  );
}

// —— 识图挑战：每题给一个时期的细胞图，obs 是四个观察点的答案，why 是解析 ——
type Quiz = { kind: Kind; ph: number; p: number; o?: Partial<Opt>; obs: string[]; why: string[] };
const QUIZ: Quiz[] = [
  { kind: 'mit', ph: 1, p: 0.75, obs: ['有（2 对）', '否', '否', '还没分裂'], why: ['4 条染色体散在细胞里，有 2 对同源染色体，不联会，', '着丝粒没有分裂 → 有丝分裂前期。'] },
  { kind: 'mit', ph: 2, p: 0.9, obs: ['有（2 对）', '否', '否', '还没分裂'], why: ['4 条染色体的着丝粒整齐地排列在赤道板上，', '有同源染色体 → 有丝分裂中期。'] },
  { kind: 'mit', ph: 3, p: 0.6, obs: ['有（2 对）', '否', '是', '还没分裂'], why: ['着丝粒已经分裂，姐妹染色单体分开移向两极，', '细胞里有 8 条染色体 → 有丝分裂后期。'] },
  { kind: 'mit', ph: 4, p: 0.7, obs: ['有（2 对）', '否', '否', '均等'], why: ['两组染色体各 4 条，核膜重新出现，细胞膜向内凹陷缢裂', '→ 有丝分裂末期。'] },
  { kind: 'mit', ph: 4, p: 0.8, o: { plant: true }, obs: ['有（2 对）', '否', '否', '均等'], why: ['细胞中央出现细胞板，细胞壁围成两个新细胞', '→ 植物细胞有丝分裂末期。'] },
  { kind: 'mit', ph: 5, p: 0.5, obs: ['有（2 对）', '否', '否', '均等'], why: ['两个子细胞，各有 4 条染色体（2 对同源染色体）', '→ 有丝分裂完成。'] },
  { kind: 'mei', ph: 1, p: 0.85, obs: ['有（2 对）', '是（2 个四分体）', '否', '还没分裂'], why: ['同源染色体联会形成四分体，非姐妹染色单体还发生了', '交叉互换 → 减Ⅰ前期。'] },
  { kind: 'mei', ph: 2, p: 0.9, obs: ['有（2 对）', '否', '否', '还没分裂'], why: ['同源染色体成对排列在赤道板两侧（着丝粒不在赤道板上）', '→ 减Ⅰ中期。'] },
  { kind: 'mei', ph: 3, p: 0.6, obs: ['有（2 对）', '否', '否', '还没分裂'], why: ['同源染色体分离，非同源染色体自由组合；着丝粒没有', '分裂 → 减Ⅰ后期。'] },
  { kind: 'mei', ph: 6, p: 0.9, obs: ['无', '否', '否', '还没分裂'], why: ['两个细胞里各只有 2 条染色体，没有同源染色体，', '着丝粒排列在赤道板上 → 减Ⅱ中期。'] },
  { kind: 'mei', ph: 7, p: 0.6, obs: ['无', '否', '是', '还没分裂'], why: ['没有同源染色体，着丝粒分裂，姐妹染色单体分开', '→ 减Ⅱ后期。'] },
  { kind: 'mei', ph: 9, p: 0.5, obs: ['无', '否', '否', '均等'], why: ['四个细胞，每个只有 2 条染色体、没有同源染色体', '→ 减数分裂产生的精细胞。'] },
  { kind: 'mei', ph: 6, p: 0.9, o: { egg: true }, obs: ['无', '否', '否', '不均等'], why: ['细胞质不均等分裂：一个大细胞加一个极体，', '没有同源染色体 → 卵细胞形成中的减Ⅱ中期。'] },
];
const CLUES = ['有无同源染色体', '是否联会 / 四分体', '着丝粒是否分裂', '细胞质是否均等'];
const Q_OPTS: Record<Kind, [number, string][]> = {
  mit: [[1, '前期'], [2, '中期'], [3, '后期'], [4, '末期'], [5, '子细胞']],
  mei: [[1, '减Ⅰ前期'], [2, '减Ⅰ中期'], [3, '减Ⅰ后期'], [6, '减Ⅱ中期'], [7, '减Ⅱ后期'], [9, '精细胞']],
};

// —— 根尖装片实验 ——
const LAB = [
  { n: '取材', d: ['剪取洋葱根尖 2～3 mm', '（分生区细胞正在分裂）'] },
  { n: '解离', d: ['盐酸和酒精混合液（1 : 1）', '3～5 min，细胞相互分离开'] },
  { n: '漂洗', d: ['清水漂洗约 10 min', '洗去药液，防止解离过度'] },
  { n: '染色', d: ['甲紫溶液或醋酸洋红液', '3～5 min，染色体着色'] },
  { n: '制片', d: ['弄碎根尖，盖上盖玻片', '拇指轻压，细胞分散成单层'] },
  { n: '观察', d: ['先低倍镜找到分生区', '再换高倍镜观察'] },
];
const FOV = [1, 1, 2, 1, 1, 3, 1, 1, 1, 4, 1, 1, 2, 1, 1, 1]; // 视野里的 16 个细胞：1 间期 2 前期 3 中期 4 后期
const fovCount = (t: number) => FOV.filter((v) => v === t).length;
const LAB_SAY: [React.ReactNode, Mood][] = [
  ['取材：剪取洋葱根尖 2～3 mm，这一段是<b>分生区</b>，细胞正在分裂。分生区细胞呈正方形、排列紧密。', 'happy'],
  ['解离：用盐酸和酒精混合液处理 3～5 min，细胞相互分离开。<b>解离后细胞已经死亡</b> —— 这就是「看不到一个细胞连续分裂」的原因。', 'think'],
  ['漂洗：用清水漂洗约 10 min，洗去药液，防止解离过度。漂洗之后才能染色。', 'happy'],
  ['染色：用甲紫溶液或醋酸洋红液染 3～5 min，染色体被染成深色（甲紫是紫色，醋酸洋红是红色）。', 'happy'],
  ['制片：把根尖弄碎，盖上盖玻片，再用拇指轻轻按压，使细胞分散成单层，否则细胞重叠在一起看不清。', 'happy'],
  ['观察：先在低倍镜下找到分生区，再换高倍镜。视野里 16 个细胞中间期有 12 个（75%），因为<b>间期在细胞周期中占的时间最长</b>。盯住一个细胞：活细胞会继续分裂，装片里的细胞一动不动。', 'wow'],
];

/** 根尖装片实验：六步流程、每步的器材、显微镜视野（16 个细胞），以及「活细胞 vs 装片里的细胞」的对比。 */
function LabView({ step, clock, onStep }: { step: number; clock: number; onStep: (i: number) => void }) {
  const st = step >= 3 ? '#6B3FD6' : '#D5D2DC'; // 染色以后才看得出染色体
  const liquid = ['#FFE9C7', '#D6ECFF', '#C9B6FF'][step - 1] ?? '#fff';
  const live = (clock * 0.3) % 6, lph = Math.floor(live), lp = live - lph;
  const c1 = fovCount(1), pct = Math.round((c1 / FOV.length) * 100);
  const mini = (x: number, fr: Frame) => (
    <g transform={`translate(${x} 152) scale(0.4) translate(${-CX} ${-CY})`}><FrameView fr={{ ...fr, tags: [] }} plant={false} /></g>
  );
  const root = (
    <g>
      <path d="M30 146H196Q232 148 252 165Q232 182 196 184H30Z" fill="#F3E3B5" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M226 150.5Q242 155 252 165Q242 175 226 179.5Z" fill={YELLOW} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <line x1="226" y1="140" x2="226" y2="190" stroke={RED} strokeWidth="2" strokeDasharray="4 3" />
      <path d="M226 204v8h26v-8" fill="none" stroke={INK} strokeWidth="2" />
      <text x="239" y="228" fontSize="13" fontWeight="700" textAnchor="middle" fill={RED}>2～3 mm</text>
      <text x="120" y="132" fontSize="13" fontWeight="700" textAnchor="middle">分生区：细胞正在分裂</text>
      <path d="M196 136L226 152" stroke={INK} strokeWidth="1.5" />
      <text x="110" y="170" fontSize="13" textAnchor="middle" fill="#6B6874">洋葱根尖</text>
    </g>
  );
  const beaker = (
    <g>
      <text x="152" y="112" fontSize="13" fontWeight="700" textAnchor="middle" fill="#6B6874">{['3～5 min', '约 10 min', '3～5 min'][step - 1]}</text>
      <rect x="100" y="138" width="104" height="80" rx="3" fill={liquid} />
      {[[122, 214, -12], [150, 216, 8], [178, 213, -4]].map(([x, y, r], i) => (
        <rect key={i} x={x - 9} y={y - 3} width="18" height="6" rx="3" fill={step === 3 ? '#6B3FD6' : '#F3E3B5'} stroke={INK} strokeWidth="1.5" transform={`rotate(${r} ${x} ${y})`} />
      ))}
      <path d="M98 120V214Q98 222 106 222H198Q206 222 206 214V120" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <text x="152" y="244" fontSize="13" fontWeight="700" textAnchor="middle">{['盐酸 + 酒精（1 : 1）', '清水', '甲紫溶液'][step - 1]}</text>
    </g>
  );
  const slide = (
    <g>
      <rect x="56" y="176" width="192" height="20" rx="3" fill="#E8F4FF" stroke={INK} strokeWidth="2.5" />
      <rect x="114" y="168" width="76" height="36" rx="2" fill="#fff" fillOpacity="0.6" stroke={INK} strokeWidth="2" />
      {Array.from({ length: 12 }, (_, i) => <circle key={i} cx={124 + (i % 6) * 11} cy={180 + Math.floor(i / 6) * 11} r="3.2" fill="#D9CCFF" stroke="#6B3FD6" strokeWidth="1.2" />)}
      <path d="M134 100Q128 136 134 164Q152 174 170 164Q176 136 170 100Z" fill="#F6C9A0" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M142 150Q152 142 162 150V164Q152 170 142 164Z" fill="#FFE9DC" stroke={INK} strokeWidth="1.5" />
      <path d="M226 112v40m-6 -10l6 10l6 -10" fill="none" stroke={RED} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <text x="226" y="104" fontSize="13" fontWeight="700" textAnchor="middle" fill={RED}>拇指轻压</text>
      <text x="152" y="244" fontSize="13" fontWeight="700" textAnchor="middle">根尖弄碎，细胞分散成单层</text>
    </g>
  );
  const scope = (
    <g>
      <rect x="100" y="212" width="104" height="12" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <path d="M188 212V150Q188 128 166 128H160" fill="none" stroke={INK} strokeWidth="12" strokeLinecap="round" />
      <path d="M188 212V150Q188 128 166 128H160" fill="none" stroke="#9AA3B5" strokeWidth="7" strokeLinecap="round" />
      <rect x="134" y="96" width="26" height="62" rx="4" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <rect x="128" y="88" width="38" height="12" rx="3" fill={INK} />
      <rect x="140" y="158" width="14" height="18" rx="2" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <rect x="112" y="180" width="76" height="8" rx="2" fill={INK} />
      <rect x="122" y="174" width="56" height="6" fill="#E8F4FF" stroke={INK} strokeWidth="1.5" />
      <text x="152" y="244" fontSize="13" fontWeight="700" textAnchor="middle">先低倍镜找到分生区，再换高倍镜</text>
    </g>
  );
  const boxes: [string, string[]][] = [
    ['为什么看不到连续分裂？', ['解离（盐酸 + 酒精）使细胞相互', '分离开，同时细胞已经死亡。', '装片里的细胞停在解离时的', '状态，不会再继续分裂。']],
    ['为什么大多数细胞在间期？', ['细胞周期中，间期占的时间最长', '（分裂期只占一小段），所以', '视野里大多数细胞处于间期。', `本视野：${c1}/${FOV.length} = ${pct}% 在间期。`]],
    ['六步不能颠倒', ['取材：根尖 2～3 mm', '解离：盐酸 + 酒精，细胞已死亡', '漂洗：清水洗去药液', '染色：甲紫溶液或醋酸洋红液', '制片：弄碎、盖片、拇指轻压']],
  ];
  return (
    <g>
      {LAB.map((s, i) => (
        <g key={s.n} onClick={() => onStep(i)} style={{ cursor: 'pointer' }}>
          <rect x={14 + i * 133} y={10} width={124} height={28} rx="4" fill={i === step ? YELLOW : i < step ? '#D8F3E6' : '#fff'} stroke={INK} strokeWidth="2" />
          <text x={76 + i * 133} y={29} fontSize="14" fontWeight="700" textAnchor="middle">{i + 1} {s.n}</text>
          {i < 5 && <path d={`M${140 + i * 133} 19l6 5l-6 5z`} fill={INK} />}
        </g>
      ))}
      {/* 左：当前步骤的器材 */}
      <rect x="14" y="48" width="276" height="248" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="26" y="72" fontSize="15" fontWeight="900">第 {step + 1} 步 · {LAB[step].n}</text>
      <text x="278" y="72" fontSize="12" fontWeight="700" textAnchor="end" fill={step === 1 ? RED : '#6B6874'}>{['分生区', '细胞已死亡', '', '染色体着色', '', '先低倍后高倍'][step]}</text>
      {step === 0 ? root : step <= 3 ? beaker : step === 4 ? slide : scope}
      {LAB[step].d.map((t, i) => <text key={i} x="152" y={264 + i * 19} fontSize="13" textAnchor="middle" fill="#3A3843">{t}</text>)}
      {/* 中：显微镜视野 */}
      <rect x="296" y="48" width="264" height="248" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <circle cx="428" cy="162" r="92" fill="#FFFDF8" stroke={INK} strokeWidth="4" />
      {step === 0 ? (
        <g><text x="428" y="158" fontSize="14" fontWeight="700" textAnchor="middle" fill="#6B6874">还没有装片</text><text x="428" y="178" fontSize="12" textAnchor="middle" fill="#6B6874">解离以后才能看到分散的细胞</text></g>
      ) : (
        <g clipPath="url(#division-fov)">
          {FOV.map((t, i) => {
            const x = 428 + ((i % 4) - 1.5) * 40 - 17, y = 162 + (Math.floor(i / 4) - 1.5) * 40 - 17;
            return (
              <g key={i} transform={`translate(${x} ${y})`}>
                <rect width="34" height="34" rx="3" fill="#F1FAEC" stroke={INK} strokeWidth="2" />
                {t === 1 && <><circle cx="17" cy="17" r="9" fill={step >= 3 ? '#D9CCFF' : '#EEF0F2'} stroke="#6B6874" strokeWidth="1.5" /><circle cx="20" cy="14" r="2.6" fill="#6B6874" /></>}
                {t === 2 && [[8, 9, 20], [17, 6, -30], [24, 14, 70], [11, 22, -50], [22, 25, 30]].map(([cx, cy, r], j) => (
                  <line key={j} x1={cx - 4} y1={cy} x2={cx + 4} y2={cy} stroke={st} strokeWidth="3" strokeLinecap="round" transform={`rotate(${r} ${cx} ${cy})`} />
                ))}
                {t === 3 && [9, 17, 25].map((cx) => <line key={cx} x1={cx} y1="8" x2={cx} y2="26" stroke={st} strokeWidth="3" strokeLinecap="round" />)}
                {t === 4 && [9, 17, 25].map((cx) => (
                  <g key={cx}><line x1={cx} y1="4" x2={cx} y2="11" stroke={st} strokeWidth="3" strokeLinecap="round" /><line x1={cx} y1="23" x2={cx} y2="30" stroke={st} strokeWidth="3" strokeLinecap="round" /></g>
                ))}
              </g>
            );
          })}
        </g>
      )}
      <text x="428" y="274" fontSize="12.5" fontWeight="700" textAnchor="middle">
        {['取材后做成装片才能观察', '解离后细胞已死亡，不能再分裂', '漂洗：洗去药液', '染色体被染成深色', '细胞分散成单层', `16 个细胞：间期 ${c1}、前期 ${fovCount(2)}、中期 ${fovCount(3)}、后期 ${fovCount(4)}`][step]}
      </text>
      {step === 5 && <text x="428" y="291" fontSize="12.5" fontWeight="700" textAnchor="middle" fill={GREEN}>间期占 {pct}% —— 间期时间最长</text>}
      {/* 右：盯住一个细胞 */}
      <rect x="566" y="48" width="240" height="248" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="578" y="72" fontSize="14" fontWeight="900">盯住一个细胞：它会分裂吗？</text>
      <text x="626" y="100" fontSize="12" fontWeight="700" textAnchor="middle" fill={GREEN}>活细胞（没解离）</text>
      <text x="746" y="100" fontSize="12" fontWeight="700" textAnchor="middle" fill={RED}>装片里的（已解离）</text>
      {mini(626, mitosis(lph, lp, { cross: false, egg: false, plant: false, assort: false }))}
      {mini(746, mitosis(2, 0.8, { cross: false, egg: false, plant: false, assort: false }))}
      <text x="626" y="208" fontSize="12" fontWeight="700" textAnchor="middle" fill={GREEN}>继续分裂：{PH.mit[lph].name}</text>
      <text x="746" y="208" fontSize="12" fontWeight="700" textAnchor="middle" fill={RED}>一直停在中期</text>
      {['解离时细胞已经死亡，', '装片里的细胞停在解离那一刻，', '所以看不到一个细胞连续分裂。'].map((t, i) => <text key={i} x="686" y={238 + i * 20} fontSize="13" textAnchor="middle" fill="#3A3843">{t}</text>)}
      {/* 下：三个要点 */}
      {boxes.map(([h, lines], i) => (
        <g key={h} transform={`translate(${14 + i * 265} 304)`}>
          <rect width="258" height="148" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="26" fontSize="14" fontWeight="900" fill={i === 0 ? RED : i === 1 ? GREEN : INK}>{h}</text>
          {lines.map((t, j) => <text key={j} x="12" y={52 + j * 21} fontSize="13" fill="#3A3843">{t}</text>)}
        </g>
      ))}
    </g>
  );
}

export default function Division() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('mit');
  const [kind, setKind] = useState<Kind>('mit');
  const [u, setU] = useState(0.5); // 时间轴位置：整数部分是时期序号，小数部分是这一时期里的进度
  const [playing, setPlaying] = useState(false);
  const [opt, setOpt] = useState<Opt>({ cross: true, egg: false, plant: false, assort: false });
  const [compare, setCompare] = useState(false);
  const [note, setNote] = useState<{ t: React.ReactNode; m: Mood } | null>(null);
  const seen = useState(() => ({ homolog: false, compared: false }))[0];
  const [qIdx, setQIdx] = useState(0);
  const [qKind, setQKind] = useState<Kind | null>(null);
  const [qPh, setQPh] = useState<number | null>(null);
  const [qDone, setQDone] = useState<boolean | null>(null); // null 还没答
  const [streak, setStreak] = useState(0);
  const [right, setRight] = useState(0);
  const [step, setStep] = useState(0);
  const [clock, setClock] = useState(0);
  const { tasks, complete } = useTasks('division', [
    '拖动时间轴，找到有丝分裂中染色体数目加倍的时期',
    '在减数分裂中找到同源染色体分离的时期，再对比两种分裂的数量曲线',
    '在识图模式中连续答对 3 次',
    '算出练一练里的答案',
  ]);

  const n = PH[kind].length, ph = Math.min(n - 1, Math.floor(u)), p = u - ph, end = n - 0.001;
  const [chr, dna, ctd] = counts(kind, ph, p), hom = homologs(kind, ph, p);
  const fr = kind === 'mit' ? mitosis(ph, p, opt) : meiosis(ph, p, opt);
  const q = QUIZ[qIdx], qOpt: Opt = { ...opt, plant: false, egg: false, ...q.o };
  const qfr = { ...(q.kind === 'mit' ? mitosis(q.ph, q.p, qOpt) : meiosis(q.ph, q.p, qOpt)), tags: [] };
  const uRef = useRef(u);
  uRef.current = u;
  useRaf(playing, (dt) => {
    const v = uRef.current + dt * 0.35;
    if (v >= end) { setPlaying(false); setU(end); } else setU(v);
  });
  useRaf(mode === 'lab', (dt) => setClock((c) => c + dt));

  const grab = (k: Kind, v: number) => {
    setPlaying(false); setNote(null);
    if (k !== kind) { setKind(k); setMode(k); }
    setU(v);
  };
  const switchMode = (m: Mode) => {
    sfx.tap(); setMode(m); setPlaying(false); setNote(null);
    if (m === 'mit' || m === 'mei') { setKind(m); setU(0.5); }
  };
  const play = () => {
    sfx.tap(); setNote(null);
    if (playing) { setPlaying(false); return; }
    if (u >= end - 0.02) setU(0);
    setPlaying(true);
  };
  const jump = (d: number) => {
    sfx.tap(); setPlaying(false); setNote(null);
    const i = (ph + d + n) % n;
    setU(i + 0.5);
  };
  const flip = (key: 'cross' | 'egg' | 'assort' | 'plant') => { sfx.tap(); setNote(null); setOpt((o) => ({ ...o, [key]: !o[key] })); };
  const toggleCompare = () => {
    sfx.tap(); setNote(null);
    setCompare((c) => !c);
    seen.compared = true;
    if (seen.homolog) complete(1);
  };
  const claim = () => {
    sfx.tap();
    const name = `${kind === 'mit' ? '有丝分裂' : '减数分裂'}${phaseName(kind, ph, opt.egg)}`;
    if (kind === 'mit' && ph === 3 && p >= 0.1) {
      complete(0); sfx.success();
      setNote({ m: 'wow', t: <>对了！<b>有丝分裂后期</b>着丝粒分裂，姐妹染色单体分开成为两条染色体，染色体数由 4 变成 <b>8（加倍）</b>；染色单体数由 8 变成 0，核 DNA 数不变。下方曲线上蓝线在这里突然跳到 8。</> });
    } else if (kind === 'mei' && ph === 3 && p >= 0.05) {
      seen.homolog = true;
      if (seen.compared) {
        complete(1); sfx.success();
        setNote({ m: 'wow', t: <>对了！<b>减Ⅰ后期</b>同源染色体分离，非同源染色体自由组合。对比两条曲线：有丝分裂后期染色体数加倍到 8，减Ⅰ后期仍是 4，<b>减半发生在减Ⅰ结束</b>。</> });
      } else {
        sfx.ding();
        setNote({ m: 'wow', t: <>对了！<b>减Ⅰ后期</b>同源染色体分离，分别移向细胞两极；非同源染色体自由组合。注意细胞里染色体数还是 4 —— <b>减半发生在减Ⅰ结束</b>。再点「对比两种分裂」比较两条曲线。</> });
      }
    } else {
      sfx.fail();
      const why = kind === 'mit'
        ? ph < 3 ? '着丝粒还没分裂，染色体数没有加倍，再往后拖。' : ph === 3 ? '后期刚开始，着丝粒还没分裂，再往后拖一点点。' : '已经分到子细胞里了，每个子细胞是 4 条。往前拖，找染色体数是 8 的那个时期。'
        : ph === 3 ? '减Ⅰ后期刚开始，再往后拖一点点。' : '同源染色体分离发生在减Ⅰ后期：着丝粒不分裂，染色体数到减Ⅰ结束才减半。';
      setNote({ m: 'oops', t: <>现在是{name}，染色体数是 {chr}。{why}</> });
    }
  };
  const answer = (pick: number) => {
    if (!qKind) { sfx.fail(); setNote({ m: 'think', t: '先判断是有丝分裂还是减数分裂，再选时期。' }); return; }
    setQPh(pick);
    const ok = qKind === q.kind && pick === q.ph, s = ok ? streak + 1 : 0;
    setQDone(ok); setStreak(s);
    const mine = `${qKind === 'mit' ? '有丝分裂' : '减数分裂'} · ${Q_OPTS[qKind].find(([i]) => i === pick)?.[1]}`;
    if (ok) {
      setRight((r) => r + 1); sfx.success();
      if (s >= 3) complete(2);
      setNote({ m: 'wow', t: <>答对了！{q.why.join('')}{s >= 3 ? ' <b>已经连续答对 3 次！</b>' : ` 连续答对 ${s} 次。`}</> });
    } else {
      sfx.fail();
      setNote({ m: 'oops', t: <>不对，你选的是{mine}。{q.why.join('')} 连续答对次数清零。</> });
    }
  };
  const nextQ = () => {
    sfx.tap();
    let i = qIdx;
    while (i === qIdx) i = Math.floor(Math.random() * QUIZ.length);
    setQIdx(i); setQKind(null); setQPh(null); setQDone(null); setNote(null);
  };
  const goStep = (i: number) => { sfx.tap(); setNote(null); setStep(clamp(i, 0, LAB.length - 1)); };

  const title = mode === 'mit' ? `有丝分裂 · ${opt.plant ? '植物细胞' : '动物细胞'} · 2n = 4`
    : mode === 'mei' ? `减数分裂 · ${opt.egg ? '卵细胞形成（细胞质不均等分裂）' : '精细胞形成'} · 2n = 4`
      : mode === 'quiz' ? '识图挑战：这是哪种分裂的哪个时期？' : '观察根尖分生区组织细胞的有丝分裂';
  const legend = (
    <g transform="translate(539 12)" fontSize="12" fontWeight="700">
      <line x1="0" y1="8" x2="18" y2="8" stroke={BLUE} strokeWidth="4.5" strokeLinecap="round" /><text x="23" y="12">染色体数</text>
      <line x1="88" y1="8" x2="106" y2="8" stroke={ORANGE} strokeWidth="3" strokeLinecap="round" /><text x="111" y="12">核 DNA 数</text>
      <line x1="184" y1="8" x2="202" y2="8" stroke={GREEN} strokeWidth="2.5" strokeDasharray="5 3" /><text x="207" y="12">染色单体数</text>
    </g>
  );
  const card = (
    <g transform="translate(506 40)">
      <rect width="300" height="252" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect width="300" height="34" rx="5" fill={INK} /><rect y="20" width="300" height="14" fill={INK} />
      <text x="12" y="23" fontSize="15" fontWeight="900" fill="#fff">{kind === 'mit' ? '有丝分裂' : '减数分裂'} · {phaseName(kind, ph, opt.egg)}</text>
      <text x="288" y="23" fontSize="12" fontWeight="700" fill="#FFD43B" textAnchor="end">2n = 4</text>
      {PH[kind][ph].feat.map((t, i) => <text key={i} x="12" y={58 + i * 21} fontSize="13" fill="#3A3843">{t}</text>)}
      <line x1="10" x2="290" y1="100" y2="100" stroke={INK} strokeOpacity="0.2" />
      {([['染色体数', String(chr), BLUE], ['核 DNA 数', fmt(dna, 1), ORANGE], ['染色单体数', String(ctd), GREEN]] as [string, string, string][]).map(([label, v, c], i) => (
        <g key={label} transform={`translate(12 ${126 + i * 30})`}>
          <rect width="14" height="14" y="-12" rx="2" fill={c} stroke={INK} strokeWidth="1.5" />
          <text x="22" y="0" fontSize="14" fontWeight="700">{label}</text>
          <text x="276" y="1" fontSize="21" fontWeight="900" textAnchor="end" fontFamily={NUM} fill={c}>{v}</text>
        </g>
      ))}
      <line x1="10" x2="290" y1="200" y2="200" stroke={INK} strokeOpacity="0.2" />
      <text x="12" y="220" fontSize="14" fontWeight="700">同源染色体</text>
      <text x="276" y="220" fontSize="14" fontWeight="900" textAnchor="end" fill={hom ? GREEN : RED}>{hom ? `${hom} 对` : '无'}</text>
      <text x="12" y="241" fontSize="12" fill="#6B6874">蓝 = 父方　橙 = 母方　长、短 = 两对同源染色体</text>
    </g>
  );
  const quizView = (
    <>
      <g transform={ZOOM}><FrameView fr={qfr} plant={qOpt.plant} /></g>
      <g transform="translate(506 40)">
        <rect width="300" height="252" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <rect width="300" height="34" rx="5" fill={INK} /><rect y="20" width="300" height="14" fill={INK} />
        <text x="12" y="23" fontSize="15" fontWeight="900" fill="#fff">识图挑战 · 第 {qIdx + 1} 题</text>
        <text x="288" y="23" fontSize="12" fontWeight="700" fill="#FFD43B" textAnchor="end">已答对 {right} 题</text>
        <text x="12" y="58" fontSize="13" fill="#3A3843">判断顺序：先看细胞里有几组染色体、</text>
        <text x="12" y="78" fontSize="13" fill="#3A3843">细胞质是否均等；再看有没有同源染色体、</text>
        <text x="12" y="98" fontSize="13" fill="#3A3843">是否联会；最后看着丝粒有没有分裂。</text>
        <line x1="10" x2="290" y1="112" y2="112" stroke={INK} strokeOpacity="0.2" />
        <text x="12" y="138" fontSize="14" fontWeight="700">连续答对</text>
        {[0, 1, 2].map((i) => <circle key={i} cx={96 + i * 26} cy={133} r="9" fill={i < streak ? YELLOW : '#fff'} stroke={INK} strokeWidth="2.5" />)}
        <text x="288" y="138" fontSize="13" fontWeight="700" textAnchor="end" fill="#6B6874">{streak} / 3</text>
        <text x="12" y="170" fontSize="14" fontWeight="700">你的判断</text>
        <text x="288" y="170" fontSize="14" fontWeight="700" textAnchor="end" fill={qDone === null ? '#6B6874' : qDone ? GREEN : RED}>
          {qKind ? (qKind === 'mit' ? '有丝分裂' : '减数分裂') : '还没选'}{qPh !== null && qKind ? ` · ${Q_OPTS[qKind].find(([i]) => i === qPh)?.[1]}` : ''}
        </text>
        {qDone !== null && <text x="12" y="200" fontSize="14" fontWeight="700" fill={qDone ? GREEN : RED}>{qDone ? '✔ 答对了' : '✘ 答错了'}</text>}
        {qDone !== null && <text x="288" y="200" fontSize="13" fontWeight="700" textAnchor="end">正确答案：{q.kind === 'mit' ? '有丝分裂' : '减数分裂'} · {Q_OPTS[q.kind].find(([i]) => i === q.ph)?.[1]}</text>}
        <text x="12" y="241" fontSize="12" fill="#6B6874">蓝色 = 父方染色体　橙色 = 母方染色体</text>
      </g>
      {CLUES.map((c, i) => (
        <g key={c} transform={`translate(${14 + i * 199} 304)`}>
          <rect width="192" height="92" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="24" fontSize="13" fontWeight="700" fill="#6B6874">{i + 1}. {c}</text>
          <text x="96" y="60" fontSize="18" fontWeight="900" textAnchor="middle" fill={qDone === null ? '#C9C6D0' : INK}>{qDone === null ? '？' : q.obs[i]}</text>
          {qDone === null && <text x="96" y="80" fontSize="11" textAnchor="middle" fill="#6B6874">答完再看</text>}
        </g>
      ))}
      {qDone !== null && q.why.map((t, i) => <text key={i} x="14" y={420 + i * 20} fontSize="13.5" fontWeight="700" fill={qDone ? GREEN : RED}>{t}</text>)}
    </>
  );
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="有丝分裂与减数分裂：染色体行为和染色体数、核 DNA 数、染色单体数的变化">
      <defs><clipPath id="division-fov"><circle cx="428" cy="162" r="90" /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="24" fontSize="15" fontWeight="900">{title}</text>
      {(mode === 'mit' || mode === 'mei') && (
        <>
          <g transform={ZOOM}><FrameView fr={fr} plant={opt.plant} /></g>
          {legend}
          {card}
          {compare ? (
            <>
              <Chart kind="mit" egg={false} x0={14} w={390} u={kind === 'mit' ? u : 0.5} active={kind === 'mit'} svg={svg} onGrab={grab} />
              <Chart kind="mei" egg={opt.egg} x0={416} w={390} u={kind === 'mei' ? u : 0.5} active={kind === 'mei'} svg={svg} onGrab={grab} />
            </>
          ) : <Chart kind={kind} egg={opt.egg} x0={14} w={792} u={u} active svg={svg} onGrab={grab} />}
        </>
      )}
      {mode === 'quiz' && quizView}
      {mode === 'lab' && <LabView step={step} clock={clock} onStep={goStep} />}
    </svg>
  );

  const dnaS = fmt(dna, 1), sPhase = sat((p - 0.2) / 0.6);
  const guide = (): { t: React.ReactNode; m: Mood } => {
    if (mode === 'quiz') return qDone === null
      ? { m: 'think', t: '看左边的细胞图：先判断有丝分裂还是减数分裂，再选时期。答完以后，四个观察点的答案会显示在下方。' }
      : { m: qDone ? 'happy' : 'think', t: '点「下一题」继续。' };
    if (mode === 'lab') return { m: LAB_SAY[step][1], t: LAB_SAY[step][0] };
    if (ph === 0) {
      if (sPhase <= 0) return { m: 'happy', t: <>间期：细胞核里有 4 条染色体（2 对同源染色体，蓝 = 父方、橙 = 母方），每条染色体含 1 个 DNA 分子。拖动时间轴上的黄色圆点，或点「播放」，看 DNA 复制。</> };
      if (sPhase < 1) return { m: 'think', t: <>间期（S 期）：DNA 正在复制，核 DNA 数由 4 增加到 {dnaS}；每条染色体形成两条姐妹染色单体，染色单体数 0 → {ctd}。注意：<b>染色体数仍是 4，没有加倍</b>。</> };
      return { m: 'wow', t: <>间期结束：DNA 复制完成，核 DNA 数 4 → <b>8（加倍）</b>，染色单体数 0 → 8。染色体数还是 4 —— 复制的是 DNA，不是染色体数目。</> };
    }
    if (kind === 'mit') {
      if (ph === 1) return { m: 'happy', t: <>前期：核膜、核仁消失，染色体螺旋化变粗变短，纺锤丝形成。染色体 {chr} 条，每条含两条姐妹染色单体（{ctd} 条），着丝粒没有分裂。</> };
      if (ph === 2) return { m: 'happy', t: <>中期：每条染色体的着丝粒排列在赤道板上，染色体形态最稳定、数目最清晰 —— <b>这是观察和计数的最佳时期</b>。染色体 4 条、染色单体 8 条。</> };
      if (ph === 3) return chr === 8
        ? { m: 'wow', t: <>后期：<b>着丝粒分裂</b>，姐妹染色单体分开成为两条染色体，分别移向细胞两极。染色体数 4 → <b>8（加倍）</b>，染色单体数 8 → 0，核 DNA 数不变（8）。</> }
        : { m: 'think', t: <>后期刚开始：着丝粒还没分裂，再往后拖一点就分开。</> };
      if (ph === 4) return { m: 'happy', t: <>末期：两组染色体到达两极，核膜、核仁重新出现。{opt.plant ? '植物细胞：在赤道板位置出现<b>细胞板</b>，由中央向四周扩展，形成新的细胞壁。' : '动物细胞：细胞膜从中部向内凹陷，把细胞<b>缢裂</b>成两个。'} 整个细胞里染色体数还是 8（两组各 4 条）。</> };
      return { m: 'wow', t: <>分裂完成：<b>两个子细胞</b>，各有 4 条染色体（2 对同源染色体）、核 DNA 4 个、染色单体 0，与亲代细胞完全相同。曲线上：染色体数 4 → 8 → 4，核 DNA 数 4 → 8 → 4。</> };
    }
    if (ph === 1) return { m: 'wow', t: <>减Ⅰ前期：同源染色体两两配对（<b>联会</b>），形成 2 个四分体。{opt.cross ? '非姐妹染色单体之间发生<b>交叉互换</b>：下臂交换了一小段，染色单体上带上了对方的颜色。' : '打开「交叉互换」，看非姐妹染色单体之间交换片段。'} 四分体数 = 同源染色体对数 = 2。</> };
    if (ph === 2) return { m: 'happy', t: <>减Ⅰ中期：<b>同源染色体成对排列在赤道板两侧</b> —— 着丝粒不在赤道板上，这是和有丝分裂中期的关键区别。每条染色体仍有两条姐妹染色单体。</> };
    if (ph === 3) return { m: 'wow', t: <>减Ⅰ后期：<b>同源染色体分离</b>，分别移向细胞两极；非同源染色体自由组合（{opt.assort ? '这次长染色体的父方和短染色体的母方一起向左' : '这次长、短染色体的父方染色体都向左'}）。细胞里染色体数还是 4 —— <b>减半发生在减Ⅰ结束</b>。</> };
    if (ph === 4) return { m: 'wow', t: <>减Ⅰ末期：细胞质分裂，形成两个子细胞。每个子细胞里染色体数 4 → <b>2（减半）</b>，没有同源染色体，但每条染色体还有两条姐妹染色单体（染色单体 {ctd} 条）。{opt.egg ? '卵细胞形成时细胞质<b>不均等分裂</b>：一个大的次级卵母细胞 + 一个小的极体。' : ''}</> };
    if (ph === 5) return { m: 'happy', t: <>减Ⅱ前期：两个细胞里各只有 2 条染色体，<b>没有同源染色体</b>（不再联会）。每条染色体含两条姐妹染色单体，纺锤体重新形成。</> };
    if (ph === 6) return { m: 'happy', t: <>减Ⅱ中期：染色体的着丝粒排列在赤道板上（和有丝分裂中期一样），但细胞里没有同源染色体。</> };
    if (ph === 7) return chr === 4
      ? { m: 'wow', t: <>减Ⅱ后期：着丝粒分裂，姐妹染色单体分开成为两条染色体，移向两极。每个细胞里染色体数 2 → <b>4（暂时加倍）</b>，染色单体数 4 → 0。<b>染色体数目减半不是发生在减Ⅱ！</b></> }
      : { m: 'think', t: <>减Ⅱ后期刚开始：着丝粒还没分裂，再往后拖一点。</> };
    if (ph === 8) return { m: 'happy', t: <>减Ⅱ末期：细胞质分裂，每个细胞形成两个子细胞。染色体数 4 → 2，核 DNA 数 4 → 2。{opt.egg ? '卵细胞形成时仍然是不均等分裂。' : ''}</> };
    return { m: 'wow', t: <>减数分裂完成：<b>{opt.egg ? '1 个卵细胞 + 3 个极体' : '4 个精细胞'}</b>，每个细胞有 2 条染色体（n = 2，是体细胞的一半）、核 DNA 2 个。受精后恢复为 2n = 4。</> };
  };
  const talk = note ?? guide();
  const c1 = fovCount(1);
  const items: [string, React.ReactNode][] = mode === 'quiz'
    ? [['已答对', `${right} 题`], ['连续答对', `${streak} 次`], ['目标', '连续 3 次'], ['细胞', qOpt.plant ? '植物细胞' : '动物细胞']]
    : mode === 'lab'
      ? [['当前步骤', `${step + 1} / 6 · ${LAB[step].n}`], ['视野细胞数', `${FOV.length} 个`], ['间期细胞', `${c1} 个（${Math.round((c1 / FOV.length) * 100)}%）`], ['分裂期细胞', `${FOV.length - c1} 个`]]
      : [['染色体数', `${chr} 条`], ['核 DNA 数', `${dnaS} 个`], ['染色单体数', `${ctd} 条`], ['同源染色体', hom ? `${hom} 对` : '无']];

  return (
    <ItemShell
      id="division"
      stage={stage}
      tasks={tasks}
      mood={talk.m}
      say={talk.t}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['mit', '有丝分裂'], ['mei', '减数分裂'], ['quiz', '识图'], ['lab', '根尖实验']]} />
          {(mode === 'mit' || mode === 'mei') && (
            <>
              <button type="button" className={`btn sm ${playing ? '' : 'sun'}`} onClick={play}>{playing ? '■ 暂停' : '▶ 播放'}</button>
              <button type="button" className="btn sm" onClick={() => jump(-1)}>◀ 上一时期</button>
              <button type="button" className="btn sm" onClick={() => jump(1)}>下一时期 ▶</button>
              <button type="button" className="btn sm sun" onClick={claim}>我找到了：确认当前时期</button>
              <button type="button" className={`btn sm ${compare ? 'mint' : ''}`} onClick={toggleCompare}>{compare ? '收起对比' : '对比两种分裂'}</button>
              {mode === 'mit' ? (
                <Seg value={opt.plant ? 'plant' : 'animal'} onChange={(v) => { sfx.tap(); setNote(null); setOpt((o) => ({ ...o, plant: v === 'plant' })); }} options={[['animal', '动物细胞'], ['plant', '植物细胞']]} />
              ) : (
                <>
                  <button type="button" className={`btn sm ${opt.cross ? 'mint' : ''}`} onClick={() => flip('cross')}>交叉互换：{opt.cross ? '开' : '关'}</button>
                  <button type="button" className={`btn sm ${opt.egg ? 'mint' : ''}`} onClick={() => flip('egg')}>卵细胞形成：{opt.egg ? '开' : '关'}</button>
                  <button type="button" className="btn sm" onClick={() => flip('assort')}>自由组合：{opt.assort ? '一父一母同向' : '父方都向左'}</button>
                </>
              )}
            </>
          )}
          {mode === 'quiz' && (
            <>
              <Seg value={qKind ?? 'none'} onChange={(v) => { if (v === 'none' || qDone !== null) return; sfx.tap(); setNote(null); setQKind(v); }} options={[['none', '① 有丝还是减数？'], ['mit', '有丝分裂'], ['mei', '减数分裂']]} />
              {qKind && qDone === null && <Seg value={String(qPh ?? -1)} onChange={(v) => answer(Number(v))} options={Q_OPTS[qKind].map(([i, t]) => [String(i), t] as [string, string])} />}
              <button type="button" className="btn sm sun" onClick={nextQ}>下一题</button>
            </>
          )}
          {mode === 'lab' && (
            <>
              <button type="button" className="btn sm" onClick={() => goStep(step - 1)} disabled={step === 0}>◀ 上一步</button>
              <button type="button" className="btn sm sun" onClick={() => goStep(step + 1)} disabled={step === LAB.length - 1}>下一步 ▶</button>
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="某二倍体动物体细胞有 8 条染色体。（1）有丝分裂后期细胞中的染色体数；（2）减数分裂Ⅰ前期的四分体数；（3）减数分裂Ⅱ后期细胞中的染色体数。"
          fields={[{ label: '（1）染色体数', answer: 16, unit: '条' }, { label: '（2）四分体数', answer: 4, unit: '个' }, { label: '（3）染色体数', answer: 8, unit: '条' }]}
          hint="体细胞 8 条，2n = 8，n = 4。有丝分裂后期着丝粒分裂，染色体数加倍；四分体数 = 同源染色体对数；减Ⅱ后期每个细胞有 n 条染色体，着丝粒分裂后再加倍。"
          solution={<p>（1）有丝分裂后期着丝粒分裂，姐妹染色单体分开成为两条染色体，染色体数加倍：8 × 2 = 16 条。（2）四分体数 = 同源染色体对数 = 8 ÷ 2 = 4 个。（3）减Ⅰ结束后每个细胞有 4 条染色体；减Ⅱ后期着丝粒分裂，染色体数加倍：4 × 2 = 8 条。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
