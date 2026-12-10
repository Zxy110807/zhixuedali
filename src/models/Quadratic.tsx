import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
// 左边 500 像素是坐标系，右边是推理卡片。横纵每格都是 36 像素。
const GW = 500, U = 36, OX = 250, OY = 230;
const PX = (x: number) => OX + U * x;
const PY = (y: number) => OY - U * y;
const XV = GW / 2 / U, YV = H / 2 / U; // 画面里能看见的范围：x 约 ±6.9，y 约 ±6.4
const XM = 6; // 区间端点、动点、顶点能到的范围
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874', METAL = '#9AA3B5';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const CARD_X = 510, CARD_W = 300, CARD_Y = 26;
const STEP_T = 1.5; // 配方每一步 1.5 秒
const FSTEP = 4; // 配方共 4 步
const MOVE_T = 1.6, SHIFT_T = 2.2; // 平移：每一步 2.2 秒，其中 1.6 秒在动

type Mode = 'form' | 'shift' | 'ineq' | 'range';
type Rel = 'gt' | 'lt' | 'ge' | 'le';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Row = { t?: string; c?: string; b?: boolean; s?: number; gap?: number; tag?: string; dot?: string };

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const neg = (s: string) => s.replace(/-/g, '−');
/** 实数写成文字：能写成小分母分数就写分数（精确），否则保留两位小数。 */
const rs = (v: number) => {
  if (!Number.isFinite(v)) return '∞';
  if (Math.abs(v) < 1e-6) return '0';
  for (let q = 1; q <= 200; q++) {
    const p = v * q;
    if (Math.abs(p - Math.round(p)) < 1e-9) { const P = Math.round(p), g = gcd(P, q); return neg(g === q ? String(P / g) : `${P / g}/${q / g}`); }
  }
  return neg(String(Number(v.toFixed(2))));
};
/** 小数写法（系数用）。 */
const dec = (v: number, d = 2) => neg(String(Number(v.toFixed(d))));
/** 系数乘以代数式：1 不写，−1 写成 −。 */
const coef = (v: number, u: string) => (v === 1 ? '' : v === -1 ? '−' : dec(v)) + u;
/** 带符号的一项：正数前加 +，负数前加 −。 */
const st = (v: number) => (v === 0 ? '' : ` ${v > 0 ? '+' : '−'} ${rs(Math.abs(v))}`);
/** 同上，后面跟一个 x：分数要放进括号。 */
const stx = (v: number) => { const s = rs(Math.abs(v)); return v === 0 ? '' : ` ${v > 0 ? '+' : '−'} ${s.includes('/') ? `(${s})` : s}x`; };
const quadText = (a: number, b: number, c: number) => `y = ${coef(a, 'x²')}${stx(b)}${st(c)}`;
/** 括号：x + p（p 为负写成 x − |p|），p = 0 时只写 x。 */
const br = (p: number) => (p === 0 ? 'x' : `(x ${p > 0 ? '+' : '−'} ${rs(Math.abs(p))})`);
/** 顶点式 y = a(x − h)² + k。 */
const vertexText = (a: number, h: number, k: number) => `y = ${coef(a, '')}${br(-h)}²${st(k)}`;
/** 估算一行文字的宽度（像素）：汉字按字号算，其余按 0.56 倍字号算。 */
const tw = (s: string, size: number) => { let w = 0; for (const ch of s) w += /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? size : size * 0.56; return w; };

/** 抛物线 y = a(x − h)² + k 落在 lo ≤ y ≤ hi 里的横坐标范围：1 段或 2 段。 */
const arcsOf = (a: number, h: number, k: number, lo: number, hi: number): [number, number][] => {
  const openUp = a > 0;
  const v1 = openUp ? (hi - k) / a : (k - lo) / -a; // 离顶点最远的一端：|x − h| ≤ r1
  if (v1 < 0) return [];
  const r1 = Math.sqrt(v1);
  const v2 = openUp ? (lo - k) / a : (k - hi) / -a; // 靠近顶点的一端：|x − h| ≥ r2
  if (v2 <= 0) return [[h - r1, h + r1]];
  const r2 = Math.sqrt(v2);
  return r2 >= r1 ? [] : [[h - r1, h - r2], [h + r2, h + r1]];
};
/** 把 [xa, xb] 上的一段抛物线画成路径。 */
const arcPath = (a: number, h: number, k: number, xa: number, xb: number) => {
  if (xb - xa < 1e-6) return '';
  const n = Math.max(6, Math.ceil((xb - xa) * 12));
  let d = '';
  for (let i = 0; i <= n; i++) {
    const x = xa + ((xb - xa) * i) / n;
    d += `${i ? 'L' : 'M'}${PX(x).toFixed(1)} ${PY(a * (x - h) * (x - h) + k).toFixed(1)}`;
  }
  return d;
};
/** 抛物线在画面里的路径。 */
const parabola = (a: number, h: number, k: number) =>
  arcsOf(a, h, k, -YV - 0.05, YV + 0.05).map(([xa, xb]) => arcPath(a, h, k, Math.max(xa, -XV - 0.1), Math.min(xb, XV + 0.1))).filter(Boolean).join(' ');

export default function Quadratic() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('form');
  const [a, setA] = useState(1);
  const [b, setB] = useState(-2);
  const [c, setC] = useState(-3);
  const [fstep, setFstep] = useState<number | null>(null); // 分步配方进行到第几步；null 表示全部显示
  const clock = useRef(0);
  const [px, setPx] = useState(3); // 曲线上的动点 P 的横坐标
  const [vt, setVt] = useState({ a: 1, h: 1, k: -4 }); // 顶点式 y = a(x − h)² + k
  const [sanim, setSanim] = useState<number | null>(null); // 平移动画已播放的秒数
  const sclock = useRef(0);
  const [trap, setTrap] = useState(false);
  const [rel, setRel] = useState<Rel>('gt');
  const [m, setM] = useState(0);
  const [n, setN] = useState(4);
  const seen = useRef({ key: '', set: new Set<string>() });
  const { tasks, complete } = useTasks('quadratic', [
    '在「平移」里把顶点拖到 (2, −3)，再把 a 调成 −1',
    '在「解不等式」里调出开口向下、零点为 −1 和 3 的抛物线',
    '在「区间最值」里，对同一条抛物线让对称轴在区间左侧、内部、右侧各看一次',
    '算出练一练里的答案',
  ]);

  // —— 一般式 y = ax² + bx + c 决定的量。a、b 是 0.5 的倍数，c 是整数，所以这些量都能写成分数 ——
  const A2 = Math.round(2 * a), B2 = Math.round(2 * b);
  const D = B2 * B2 - 8 * A2 * c; // = 4Δ
  const disc = D / 4;
  const h = -B2 / (2 * A2), k = -D / (8 * A2);
  const up = a > 0;
  const f = (x: number) => a * x * x + b * x + c;
  const roots = D > 0 ? [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)].sort((p, q) => p - q) : D === 0 ? [h] : [];
  const exactRoots = Number.isInteger(Math.sqrt(disc));
  const rz = (v: number) => (exactRoots ? rs(v) : `≈ ${dec(v)}`);
  const dText = `${neg(String(disc))} ${D > 0 ? '＞ 0' : D === 0 ? '= 0' : '＜ 0'}`;
  const dColor = D > 0 ? GREEN : D === 0 ? BLUE : RED;
  const inView = (x: number, y: number) => Math.abs(x) <= XV && Math.abs(y) <= YV;

  // ---------- 操作 ----------
  const skipZero = (v: number, cur: number) => (v === 0 ? (cur > 0 ? -0.5 : 0.5) : v); // a = 0 就不再是二次函数
  /** 抛物线变了以后，把动点 P 挪到离它最近的、还在画面里的横坐标上。 */
  const fitP = (aa: number, bb: number, cc: number) => {
    for (let i = 0; i <= 24; i++) {
      for (const s of [1, -1]) {
        const x = px + (i / 2) * s;
        if (Math.abs(x) <= XM && Math.abs(aa * x * x + bb * x + cc) <= YV - 0.4) { setPx(x); return; }
      }
    }
  };
  const changeA = (v: number) => { const nv = skipZero(v, a); if (nv === a) return; setA(nv); fitP(nv, b, c); };
  const changeB = (v: number) => { if (v === b) return; setB(v); fitP(a, v, c); };
  const changeC = (v: number) => { if (v === c) return; setC(v); fitP(a, b, v); };
  const switchMode = (v: Mode) => {
    if (v === 'shift') setVt({ a, h, k }); // 带着同一条抛物线进入顶点式
    setFstep(null);
    setSanim(null);
    setTrap(false);
    setMode(v);
  };
  const reset = () => {
    sfx.tap();
    setFstep(null);
    setSanim(null);
    setTrap(false);
    if (mode === 'shift') setVt({ a: 1, h: 1, k: -4 });
    else { setA(1); setB(-2); setC(-3); fitP(1, -2, -3); }
    if (mode === 'range') { setM(0); setN(4); }
  };
  const checkShift = (v: { a: number; h: number; k: number }) => { if (v.a === -1 && v.h === 2 && v.k === -3) complete(0); };
  const changeVA = (v: number) => {
    const nv = skipZero(v, vt.a);
    if (nv === vt.a) return;
    const next = { ...vt, a: nv };
    setVt(next);
    setSanim(null);
    checkShift(next);
  };
  /** 拖动顶点：落在整格点上。 */
  const grabVertex = (e: React.PointerEvent) => {
    sfx.tap();
    setSanim(null);
    let last = vt;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const nh = clamp(Math.round((p.x - OX) / U), -XM, XM), nk = clamp(Math.round((OY - p.y) / U), -5, 5);
      if (nh === last.h && nk === last.k) return;
      last = { ...last, h: nh, k: nk };
      sfx.tick(0.5);
      setVt(last);
      checkShift(last);
    });
  };
  /** 拖动曲线上的点 P（只在「配方」里出现）。 */
  const grabP = (e: React.PointerEvent) => {
    sfx.tap();
    let last = px;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const nx = clamp(Math.round(((p.x - OX) / U) * 2) / 2, -XM, XM);
      if (nx !== last) { last = nx; sfx.tick((nx + XM) / (2 * XM)); setPx(nx); }
    });
  };
  /** 拖动区间端点 m 或 n。 */
  const grabEnd = (which: 'm' | 'n') => (e: React.PointerEvent) => {
    sfx.tap();
    let last = which === 'm' ? m : n;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const raw = Math.round((p.x - OX) / U);
      const nv = which === 'm' ? clamp(raw, -XM, n - 1) : clamp(raw, m + 1, XM);
      if (nv !== last) { last = nv; sfx.tick((nv + XM) / (2 * XM)); if (which === 'm') setM(nv); else setN(nv); }
    });
  };
  const playForm = () => { sfx.whoosh(); clock.current = 0; setFstep(0); };
  const playShift = () => { sfx.whoosh(); sclock.current = 0; setSanim(0); };
  useRaf(fstep !== null, (dt) => {
    clock.current += dt;
    const s = Math.floor(clock.current / STEP_T);
    if (s >= FSTEP) { setFstep(null); sfx.success(); return; }
    if (s !== fstep) { setFstep(s); sfx.pop(); }
  });
  useRaf(sanim !== null, (dt) => {
    sclock.current += dt;
    if (sclock.current >= 2 * SHIFT_T) { setSanim(null); sfx.success(); return; }
    setSanim(sclock.current);
  });
  // 任务 2：开口向下、零点为 −1 和 3
  useEffect(() => {
    if (mode !== 'ineq' || a > 0) return;
    const d = b * b - 4 * a * c;
    if (d <= 0) return;
    const s = Math.sqrt(d), x1 = (-b - s) / (2 * a), x2 = (-b + s) / (2 * a);
    if (Math.abs(Math.min(x1, x2) + 1) < 1e-9 && Math.abs(Math.max(x1, x2) - 3) < 1e-9) complete(1);
  }, [mode, a, b, c]);
  // 任务 3：同一条抛物线上，对称轴在区间左、内、右各看过一次
  useEffect(() => {
    if (mode !== 'range') return;
    const s = seen.current, key = `${a}|${b}|${c}`;
    if (s.key !== key) { s.key = key; s.set = new Set(); }
    s.set.add(h < m ? 'left' : h > n ? 'right' : 'in');
    if (s.set.size === 3) complete(2);
  }, [mode, a, b, c, m, n]);

  // ---------- 配方：分 4 步显示 ----------
  const shown = fstep ?? FSTEP;
  const r = b / a, half = b / (2 * a), p2 = half * half;
  const qx = 2 * h - px;
  const pq = mode === 'form' && fstep === null && Math.abs(px - h) >= 0.4 && inView(px, f(px)) && inView(qx, f(qx));

  // ---------- 平移：先左右，再上下 ----------
  const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
  const u1 = sanim === null ? 1 : ease(clamp(sanim / MOVE_T, 0, 1));
  const u2 = sanim === null ? 1 : ease(clamp((sanim - SHIFT_T) / MOVE_T, 0, 1));
  const sh = vt.h * u1, sk = vt.k * u2; // 动画里顶点的位置
  const sStage = sanim === null ? -1 : sanim < SHIFT_T ? 0 : 1;

  // ---------- 解不等式 ----------
  const above = rel === 'gt' || rel === 'ge', strict = rel === 'gt' || rel === 'lt';
  const sym = { gt: '＞', lt: '＜', ge: '≥', le: '≤' }[rel];
  const outside = above === up; // 开口向上取上方（或开口向下取下方）：解集在零点之外
  const sol: [number, number][] = D > 0 ? (outside ? [[-99, roots[0]], [roots[1], 99]] : [[roots[0], roots[1]]])
    : D === 0 ? (outside ? (strict ? [[-99, h], [h, 99]] : [[-99, 99]]) : strict ? [] : [[h, h]])
      : outside ? [[-99, 99]] : [];
  const S = strict ? ['＜', '＞'] : ['≤', '≥'];
  const solText = D > 0 ? (outside ? `x ${S[0]} ${rs(roots[0])} 或 x ${S[1]} ${rs(roots[1])}` : `${rs(roots[0])} ${S[0]} x ${S[1]} ${rs(roots[1])}`)
    : D === 0 ? (outside ? (strict ? `x ≠ ${rs(h)}` : '全体实数') : strict ? '无解' : `x = ${rs(h)}`)
      : outside ? '全体实数' : '无解';

  // ---------- 闭区间 [m, n] 上的最值 ----------
  const xm = clamp(h, m, n);
  const far = Math.abs(m - h) >= Math.abs(n - h) ? m : n;
  const tie = Math.abs(Math.abs(m - h) - Math.abs(n - h)) < 1e-9;
  const loX = up ? xm : far, hiX = up ? far : xm;
  const fmin = f(loX), fmax = f(hiX);
  const where = h < m ? 'left' : h > n ? 'right' : 'in';
  const vertAt = `x = ${rs(h)}`, farAt = tie ? `x = ${m} 或 ${n}` : `x = ${far}`;
  const endAt = where === 'left' ? `x = ${m}` : `x = ${n}`;
  const loAt = up ? (where === 'in' ? vertAt : endAt) : farAt;
  const hiAt = up ? farAt : (where === 'in' ? vertAt : endAt);
  const seenNow = seen.current.set;
  const stuck = (h >= 5 && !seenNow.has('left')) || (h <= -5 && !seenNow.has('right'));

  // ---------- 右侧推理卡片 ----------
  const rows: Row[] = [];
  if (mode === 'form') {
    rows.push({ t: '配方：y = a(x + b/2a)² + (4ac − b²)/4a', c: GRAY, s: 12 });
    rows.push({ t: quadText(a, b, c), c: BLUE, b: true, s: 16 });
    if (shown >= 1) rows.push({ t: `= ${coef(a, '')}(x²${stx(r)})${st(c)}`, tag: '提取' });
    if (shown >= 2) rows.push({ t: p2 === 0 ? `= ${coef(a, '')}[x²]${st(c)}` : `= ${coef(a, '')}[x²${stx(r)}x${st(p2)} − ${rs(p2)}]${st(c)}`, tag: '配方' });
    if (shown >= 3) {
      rows.push({ t: `= ${vertexText(a, h, k).slice(4)}`, c: BLUE, b: true, s: 15, tag: '合并' });
      rows.push({ t: `其中 h = −b/2a = ${rs(h)}，k = (4ac − b²)/4a = ${rs(k)}`, c: GRAY, s: 12 });
    }
    rows.push({ gap: 6 });
    rows.push({ t: `顶点 (${rs(h)}, ${rs(k)})，对称轴 x = ${rs(h)}`, b: true, dot: YELLOW });
    rows.push({ t: `与 y 轴交于 (0, ${dec(c)})`, dot: '#fff' });
    rows.push({ t: `Δ = b² − 4ac = ${dText}：${D > 0 ? '两个零点' : D === 0 ? '一个零点' : '没有零点'}`, c: dColor, b: true });
    if (D > 0) rows.push({ t: `x₁ = ${rz(roots[0])}，x₂ = ${rz(roots[1])}`, c: ORANGE, b: true, dot: ORANGE });
    else if (D === 0) rows.push({ t: `x₁ = x₂ = ${rs(h)}`, c: ORANGE, b: true, dot: ORANGE });
    if (pq) rows.push({ t: `对称：f(${dec(px)}) = f(${dec(qx)}) = ${dec(f(px))}`, c: VIOLET, b: true });
  } else if (mode === 'shift') {
    rows.push({ t: vertexText(vt.a, vt.h, vt.k), c: BLUE, b: true, s: 17 });
    rows.push({ t: `顶点 (${rs(vt.h)}, ${rs(vt.k)})，对称轴 x = ${rs(vt.h)}`, b: true, dot: YELLOW });
    rows.push({ t: `由 y = ${coef(vt.a, '')}x² 出发（灰色虚线）`, c: GRAY, s: 12.5 });
    rows.push({ gap: 4 });
    rows.push({ t: vt.h === 0 ? '① 左右：不平移' : `① 左右：向${vt.h > 0 ? '右' : '左'}平移 ${rs(Math.abs(vt.h))}，括号里 ${br(-vt.h)}`, c: sStage === 0 ? BLUE : INK, b: sStage >= 0 });
    rows.push({ t: vt.k === 0 ? '② 上下：不平移' : `② 上下：向${vt.k > 0 ? '上' : '下'}平移 ${rs(Math.abs(vt.k))}，常数项 ${st(vt.k).trim()}`, c: sStage === 1 ? BLUE : INK, b: sStage >= 0 });
    rows.push({ gap: 4 });
    rows.push({ t: '左加右减：括号里是 (x − h)', c: VIOLET, b: true });
    rows.push({ t: '　h ＞ 0 向右，h ＜ 0 向左', c: GRAY, s: 12.5 });
    rows.push({ t: '上加下减：常数项是 k', c: VIOLET, b: true });
    rows.push({ t: '　k ＞ 0 向上，k ＜ 0 向下', c: GRAY, s: 12.5 });
    rows.push({ t: `a ${vt.a > 0 ? '＞ 0，开口向上' : '＜ 0，开口向下'}，|a| 越大越窄` });
    if (trap) rows.push({ t: `陷阱：${br(vt.h)}² 的顶点在 (${rs(-vt.h)}, ${rs(vt.k)})`, c: RED, b: true });
  } else if (mode === 'ineq') {
    rows.push({ t: quadText(a, b, c), c: BLUE, b: true, s: 16 });
    rows.push({ t: `Δ = ${dText}：${D > 0 ? '两个零点' : D === 0 ? '一个零点' : '没有零点'}`, c: dColor, b: true });
    if (D > 0) rows.push({ t: `x₁ = ${rz(roots[0])}，x₂ = ${rz(roots[1])}`, c: ORANGE, b: true, dot: ORANGE });
    else if (D === 0) rows.push({ t: `x₁ = x₂ = ${rs(h)}`, c: ORANGE, b: true, dot: ORANGE });
    rows.push({ gap: 4 });
    rows.push({ t: `解 ${quadText(a, b, c).slice(4)} ${sym} 0`, b: true, s: 15 });
    rows.push({ t: `开口${up ? '向上' : '向下'}，找 x 轴${above ? '上方' : '下方'}的部分` });
    rows.push({ t: `解集：${solText}${D > 0 && !exactRoots ? '（近似）' : ''}`, c: GREEN, b: true, s: 15 });
    rows.push({ gap: 4 });
    rows.push({ t: '代数法核对', c: GRAY, s: 12.5 });
    if (D > 0) {
      rows.push({ t: `分解：${coef(a, '')}${br(-roots[0])}${br(-roots[1])}${exactRoots ? '' : '（近似）'}` });
      rows.push({ t: '零点把数轴分成三段，逐段看符号', s: 12.5 });
    } else if (D === 0) rows.push({ t: `完全平方：${coef(a, '')}${br(-h)}²${st(k)}` });
    else rows.push({ t: `配方：${vertexText(a, h, k).slice(4)}，恒${up ? '正' : '负'}` });
  } else {
    rows.push({ t: quadText(a, b, c), c: BLUE, b: true, s: 16 });
    rows.push({ t: `开口${up ? '向上' : '向下'}，对称轴 x = ${rs(h)}`, b: true });
    rows.push({ t: `区间 [${m}, ${n}]：f(${m}) = ${dec(f(m))}，f(${n}) = ${dec(f(n))}` });
    rows.push({ gap: 4 });
    rows.push({ t: where === 'left' ? '轴在区间左侧：f 在区间上递增' : where === 'right' ? '轴在区间右侧：f 在区间上递减' : `轴在区间内：顶点是${up ? '最低' : '最高'}点`, c: VIOLET, b: true });
    rows.push({ t: where === 'in' ? `离轴最远的端点：${farAt}${tie ? '（一样远）' : ''}` : where === 'left' ? '左端点离轴最近' : '右端点离轴最近', s: 13 });
    rows.push({ t: `最小值 ${dec(fmin)}，在 ${loAt} 取得`, c: GREEN, b: true, s: 15, dot: GREEN });
    rows.push({ t: `最大值 ${dec(fmax)}，在 ${hiAt} 取得`, c: RED, b: true, s: 15, dot: RED });
    rows.push({ gap: 4 });
    rows.push({ t: `已看过：轴在左 ${seenNow.has('left') ? '✔' : '✘'}　轴在内 ${seenNow.has('in') ? '✔' : '✘'}　轴在右 ${seenNow.has('right') ? '✔' : '✘'}`, c: GRAY, s: 12.5 });
  }
  let cy = CARD_Y + 10;
  const rowEls = rows.map((row, i) => {
    if (row.gap) { cy += row.gap; return null; }
    const s = row.s ?? 14, t = row.t ?? '';
    cy += s + 9;
    const showTag = !!row.tag && tw(t, s) + tw(row.tag, 11) + 30 <= CARD_W - 24;
    return (
      <g key={i}>
        {row.dot && <circle cx={CARD_X + 18} cy={cy - 5} r="5.5" fill={row.dot} stroke={INK} strokeWidth="2" />}
        <text x={CARD_X + (row.dot ? 30 : 12)} y={cy} fontSize={s} fontWeight={row.b ? 700 : 500} fill={row.c ?? INK}>{t}</text>
        {showTag && <text x={CARD_X + CARD_W - 12} y={cy} fontSize="11" textAnchor="end" fill={GRAY}>{row.tag}</text>}
      </g>
    );
  });
  const cardH = cy - CARD_Y + 8;

  // ---------- 画面 ----------
  const curve = (aa: number, hh: number, kk: number, color: string, width: number, dash?: string) => (
    <path d={parabola(aa, hh, kk)} fill="none" stroke={color} strokeWidth={width} strokeDasharray={dash} strokeLinecap="round" />
  );
  const dot = (x: number, y: number, fill: string, r = 6) => <circle cx={PX(x)} cy={PY(y)} r={r} fill={fill} stroke={INK} strokeWidth="2.5" />;
  const axisLine = (hh: number) => (Math.abs(hh) < XV ? <line x1={PX(hh)} x2={PX(hh)} y1="0" y2={H} stroke={VIOLET} strokeWidth="2" strokeDasharray="6 5" /> : null);
  /** 对称轴的标注放在底边；抛物线的两臂离它太近时不标。 */
  const axisTag = (hh: number, kk: number, aa: number) => {
    const t = `对称轴 x = ${rs(hh)}`, x = PX(hh), w = tw(t, 12.5);
    const gap = Math.sqrt(Math.abs(-YV - kk) / Math.abs(aa)) * U;
    if (x < 4 || x > GW - 4 || gap < 56) return null;
    const right = x + 6 + w <= GW - 4;
    return <text x={right ? x + 6 : x - 6} y={H - 10} fontSize="12.5" fontWeight="700" textAnchor={right ? 'start' : 'end'} fill={VIOLET} {...halo}>{t}</text>;
  };
  /** 顶点（或极值点）旁边的文字：开口向上放在下方，向下放在上方；放不下就放在同一高度的侧面。 */
  const vLabel = (hh: number, kk: number, openUp: boolean, text: string, color = INK) => {
    const x = PX(hh), y = PY(kk), w = tw(text, 13);
    if (x < 4 || x > GW - 4 || y < 4 || y > H - 4) return null;
    if (openUp ? y + 26 <= H - 4 : y - 12 >= 16) {
      return <text x={clamp(x, 6 + w / 2, GW - 6 - w / 2)} y={openUp ? y + 24 : y - 12} fontSize="13" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{text}</text>;
    }
    const right = x + 14 + w <= GW - 4;
    return <text x={right ? x + 14 : x - 14} y={y + 5} fontSize="13" fontWeight="700" textAnchor={right ? 'start' : 'end'} fill={color} {...halo}>{text}</text>;
  };
  /** 区间端点上的极值标签：朝区间内侧。 */
  const endLabel = (x: number, y: number, text: string, color: string) => {
    const w = tw(text, 13), x0 = PX(x), y0 = clamp(PY(y) + 5, 16, H - 6);
    const right = x === m ? x0 + 13 + w <= GW - 4 : x0 - 13 - w < 4;
    return <text x={right ? x0 + 13 : x0 - 13} y={y0} fontSize="13" fontWeight="700" textAnchor={right ? 'start' : 'end'} fill={color} {...halo}>{text}</text>;
  };
  /** 曲线上 P、Q 的标签：朝远离对称轴的一侧。 */
  const ptLabel = (x: number, y: number, outward: number, text: string, color: string) => {
    const w = tw(text, 14), x0 = PX(x), y0 = clamp(PY(y) + 5, 16, H - 6);
    const right = outward > 0 ? x0 + 13 + w <= GW - 4 : x0 - 13 - w < 4;
    return <text x={right ? x0 + 13 : x0 - 13} y={y0} fontSize="14" fontWeight="900" textAnchor={right ? 'start' : 'end'} fill={color} {...halo}>{text}</text>;
  };
  /** 平移箭头：从 (x1, y1) 指向 (x2, y2)，终点留出顶点的位置。 */
  const arrow = (x1: number, y1: number, x2: number, y2: number) => {
    const l = Math.hypot(x2 - x1, y2 - y1);
    if (l < 30) return null;
    const ux = (x2 - x1) / l, uy = (y2 - y1) / l, ex = x2 - ux * 14, ey = y2 - uy * 14;
    return (
      <g>
        <line x1={x1} y1={y1} x2={ex - ux * 9} y2={ey - uy * 9} stroke={VIOLET} strokeWidth="2.5" strokeDasharray="6 5" />
        <polygon points={`${ex},${ey} ${ex - ux * 12 - uy * 6},${ey - uy * 12 + ux * 6} ${ex - ux * 12 + uy * 6},${ey - uy * 12 - ux * 6}`} fill={VIOLET} />
      </g>
    );
  };
  /** 解集在 x 轴上的一段：伸到画面边上的画箭头。 */
  const band = (u: number, v: number, key: number) => {
    const L = u <= -XV, R = v >= XV, x1 = L ? 14 : PX(u), x2 = R ? GW - 30 : PX(v);
    if (x2 - x1 < 2) return null;
    return (
      <g key={key}>
        <line x1={x1} y1={OY} x2={x2} y2={OY} stroke={GREEN} strokeWidth="9" strokeOpacity="0.6" strokeLinecap="round" />
        {L && <polygon points={`2,${OY} 14,${OY - 9} 14,${OY + 9}`} fill={GREEN} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />}
        {R && <polygon points={`${GW - 18},${OY} ${GW - 30},${OY - 9} ${GW - 30},${OY + 9}`} fill={GREEN} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />}
      </g>
    );
  };

  // 「配方」：抛物线、对称轴、顶点、与 y 轴交点、零点，以及一对对称点 P、Q
  const formPlot = (
    <>
      <g clipPath="url(#quadratic-plot)">
        {axisLine(h)}
        {curve(a, h, k, BLUE, 5)}
        {pq && <line x1={PX(px)} y1={PY(f(px))} x2={PX(qx)} y2={PY(f(qx))} stroke={VIOLET} strokeWidth="2.5" strokeDasharray="6 5" />}
      </g>
      {axisTag(h, k, a)}
      {Math.abs(c) <= YV && dot(0, c, '#fff', 5.5)}
      {roots.map((x, i) => inView(x, 0) && <g key={i}>{dot(x, 0, ORANGE, 6.5)}</g>)}
      {inView(h, k) && dot(h, k, YELLOW, 7)}
      {inView(h, k) && vLabel(h, k, up, `顶点 (${rs(h)}, ${rs(k)})`)}
      {pq && <>{dot(qx, f(qx), VIOLET, 6.5)}{ptLabel(qx, f(qx), qx > h ? 1 : -1, 'Q', VIOLET)}</>}
      {fstep === null && inView(px, f(px)) && (
        <g className="handle" onPointerDown={grabP}>
          <circle cx={PX(px)} cy={PY(f(px))} r="24" fill="transparent" />
          <circle cx={PX(px)} cy={PY(f(px))} r="9" fill={ORANGE} stroke={INK} strokeWidth="3" />
          {ptLabel(px, f(px), px > h ? 1 : -1, 'P', INK)}
        </g>
      )}
    </>
  );

  // 「平移」：参照抛物线 y = ax²、平移箭头、陷阱曲线
  const shiftPlot = (
    <>
      <g clipPath="url(#quadratic-plot)">
        {curve(vt.a, 0, 0, METAL, 3, '8 6')}
        {trap && curve(vt.a, -vt.h, vt.k, RED, 4, '9 6')}
        {curve(vt.a, sh, sk, BLUE, 5)}
        {arrow(OX, OY, PX(sh), PY(sk))}
      </g>
      {dot(0, 0, METAL, 5)}
      {inView(sh, sk) && dot(sh, sk, YELLOW, 8)}
      {inView(sh, sk) && vLabel(sh, sk, vt.a > 0, `(${rs(sh)}, ${rs(sk)})`)}
      {trap && vt.h !== 0 && inView(-vt.h, vt.k) && (() => {
        const t = `错 (${rs(-vt.h)}, ${rs(vt.k)})`, x0 = PX(-vt.h), w = tw(t, 13);
        const left = vt.h > 0 ? x0 - 13 - w >= 4 : x0 + 13 + w > GW - 4;
        return (
          <>
            {dot(-vt.h, vt.k, RED, 6)}
            <text x={left ? x0 - 13 : x0 + 13} y={clamp(PY(vt.k) + 5, 16, H - 6)} fontSize="13" fontWeight="700" textAnchor={left ? 'end' : 'start'} fill={RED} {...halo}>{t}</text>
          </>
        );
      })()}
      {sanim === null && inView(vt.h, vt.k) && (
        <g className="handle" onPointerDown={grabVertex}>
          <circle cx={PX(vt.h)} cy={PY(vt.k)} r="24" fill="transparent" />
          <circle cx={PX(vt.h)} cy={PY(vt.k)} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        </g>
      )}
    </>
  );

  // 「解不等式」：满足不等式的那几段曲线变绿，解集画在 x 轴上
  const ineqPlot = (
    <>
      <g clipPath="url(#quadratic-plot)">
        {curve(a, h, k, METAL, 4)}
        {sol.map(([u, v], i) => arcsOf(a, h, k, -YV - 0.05, YV + 0.05).map(([xa, xb], j) => {
          const lo = Math.max(u, xa), hi = Math.min(v, xb);
          return hi - lo > 0.02 ? <path key={`${i}-${j}`} d={arcPath(a, h, k, lo, hi)} fill="none" stroke={GREEN} strokeWidth="7" strokeLinecap="round" /> : null;
        }))}
        {roots.map((x, i) => inView(x, 0) && <line key={i} x1={PX(x)} x2={PX(x)} y1="8" y2={H - 8} stroke={VIOLET} strokeWidth="2" strokeDasharray="6 5" />)}
      </g>
      {sol.map(([u, v], i) => band(u, v, i))}
      {inView(h, k) && dot(h, k, YELLOW, 6)}
      {roots.map((x, i) => inView(x, 0) && <g key={i}>{dot(x, 0, strict ? '#fff' : GREEN, 6.5)}</g>)}
      <text x={GW - 12} y={above ? 24 : H - 12} fontSize="13" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>{above ? 'x 轴上方：f(x) ＞ 0' : 'x 轴下方：f(x) ＜ 0'}</text>
    </>
  );

  // 「区间最值」：区间内的那段抛物线加粗，最大、最小值点标出来
  const rangePlot = (
    <>
      <g clipPath="url(#quadratic-plot)">
        {axisLine(h)}
        {curve(a, h, k, BLUE, 4)}
        <path d={arcPath(a, h, k, m, n)} fill="none" stroke={ORANGE} strokeWidth="7" strokeLinecap="round" />
        {inView(m, f(m)) && <line x1={PX(m)} x2={PX(m)} y1={OY} y2={PY(f(m))} stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" />}
        {inView(n, f(n)) && <line x1={PX(n)} x2={PX(n)} y1={OY} y2={PY(f(n))} stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" />}
      </g>
      {axisTag(h, k, a)}
      <line x1={PX(m)} y1={OY} x2={PX(n)} y2={OY} stroke={ORANGE} strokeWidth="9" strokeOpacity="0.55" strokeLinecap="round" />
      {inView(h, k) && where === 'in' && dot(h, k, YELLOW, 6)}
      {inView(loX, fmin) && <>{dot(loX, fmin, GREEN, 8)}{where === 'in' && loX === xm ? vLabel(loX, fmin, up, `最小 ${dec(fmin)}`, GREEN) : endLabel(loX, fmin, `最小 ${dec(fmin)}`, GREEN)}</>}
      {inView(hiX, fmax) && <>{dot(hiX, fmax, RED, 8)}{where === 'in' && hiX === xm ? vLabel(hiX, fmax, up, `最大 ${dec(fmax)}`, RED) : endLabel(hiX, fmax, `最大 ${dec(fmax)}`, RED)}</>}
      {([['m', m], ['n', n]] as const).map(([name, v]) => (
        <g key={name} className="handle" onPointerDown={grabEnd(name)}>
          <circle cx={PX(v)} cy={OY} r="22" fill="transparent" />
          <circle cx={PX(v)} cy={OY} r="9" fill={ORANGE} stroke={INK} strokeWidth="3" />
          <text x={PX(v)} y={OY + 32} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} pointerEvents="none" {...halo}>{name} = {v}</text>
        </g>
      ))}
    </>
  );

  const tickX = Array.from({ length: 2 * XM + 1 }, (_, i) => i - XM).filter((v) => v !== 0 && !(mode === 'range' && (Math.abs(v - m) < 0.5 || Math.abs(v - n) < 0.5)));
  const tickY = Array.from({ length: 2 * XM + 1 }, (_, i) => i - XM).filter((v) => v !== 0);
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="二次函数 y = ax² + bx + c 的图像">
      <defs><clipPath id="quadratic-plot"><rect width={GW} height={H} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <g clipPath="url(#quadratic-plot)">
        {Array.from({ length: 15 }, (_, i) => i - 7).map((v) => <line key={`gx${v}`} x1={PX(v)} x2={PX(v)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" />)}
        {Array.from({ length: 15 }, (_, i) => i - 7).map((v) => <line key={`gy${v}`} x1="0" x2={GW} y1={PY(v)} y2={PY(v)} stroke={INK} strokeOpacity="0.07" />)}
        {mode === 'ineq' && <rect x="0" y={above ? 0 : OY} width={GW} height={above ? OY : H - OY} fill={GREEN} fillOpacity="0.06" />}
      </g>
      {/* 坐标轴 */}
      <line x1="0" x2={GW - 8} y1={OY} y2={OY} stroke={INK} strokeWidth="2.5" />
      <line x1={OX} x2={OX} y1={H} y2="6" stroke={INK} strokeWidth="2.5" />
      <polygon points={`${GW - 4},${OY} ${GW - 16},${OY - 6} ${GW - 16},${OY + 6}`} fill={INK} />
      <polygon points={`${OX},2 ${OX - 6},14 ${OX + 6},14`} fill={INK} />
      <text x={GW - 14} y={OY + 24} fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">x</text>
      <text x={OX + 16} y="18" fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">y</text>
      <text x={OX - 11} y={OY + 18} fontSize="13" fontWeight="700" textAnchor="middle">O</text>
      {tickX.map((v) => <text key={`tx${v}`} x={PX(v)} y={OY + 17} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{rs(v)}</text>)}
      {tickY.map((v) => <text key={`ty${v}`} x={OX - 7} y={PY(v) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{rs(v)}</text>)}
      {mode === 'form' && formPlot}
      {mode === 'shift' && shiftPlot}
      {mode === 'ineq' && ineqPlot}
      {mode === 'range' && rangePlot}
      {/* 右侧推理卡片 */}
      <g pointerEvents="none">
        {mode === 'form' && fstep !== null && <text x={CARD_X + CARD_W - 2} y={CARD_Y - 8} fontSize="12.5" fontWeight="700" textAnchor="end" fill={GRAY}>分步配方 · 第 {fstep + 1}/{FSTEP} 步</text>}
        <rect x={CARD_X} y={CARD_Y} width={CARD_W} height={cardH} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {rowEls}
      </g>
    </svg>
  );

  // ---------- 讲解 ----------
  const talk = ((): { text: ReactNode; mood: Mood } => {
    if (mode === 'form') {
      if (fstep !== null) {
        const steps: ReactNode[] = [
          <>第 1 步：写出一般式 <b>{quadText(a, b, c)}</b>。a = {dec(a)} 决定开口{up ? '向上' : '向下'}，c = {dec(c)} 是与 y 轴交点的纵坐标。</>,
          <>第 2 步：把含 x 的两项提公因式 a = {dec(a)}，常数项留在括号外：{coef(a, '')}(x²{stx(r)}){st(c)}。括号里 x 的一次项系数变成 b/a = {rs(r)}。</>,
          <>第 3 步：配方。括号里 x 的一次项系数是 {rs(r)}，它的一半是 {rs(half)}，平方得 {rs(p2)}：加上 {rs(p2)} 再减去 {rs(p2)}，式子的值不变。</>,
          <>第 4 步：x²{stx(r)}x{st(p2)} 正好是 {br(half)}²；括号外剩下 {rs(-a * p2)} 和 {dec(c)}，合起来是 {rs(k)}。所以 <b>{vertexText(a, h, k)}</b>，顶点 ({rs(h)}, {rs(k)})，对称轴 x = {rs(h)}。</>,
        ];
        return { text: steps[fstep], mood: 'think' };
      }
      const zeroText = D > 0 ? `Δ = ${dText}，有两个零点 x₁ = ${rz(roots[0])}、x₂ = ${rz(roots[1])}`
        : D === 0 ? `Δ = 0，配方后 k = 0，顶点正好落在 x 轴上，抛物线与 x 轴相切，只有一个零点 x = ${rs(h)}`
          : `Δ = ${dText}，配方后 k = ${rs(k)} ${up ? '＞' : '＜'} 0，抛物线整个在 x 轴${up ? '上方' : '下方'}，没有零点`;
      return {
        text: <>配方得 <b>{vertexText(a, h, k)}</b>：顶点 ({rs(h)}, {rs(k)})，对称轴 x = {rs(h)}；{up ? '开口向上，顶点是最低点' : '开口向下，顶点是最高点'}。{zeroText}。{pq ? `拖动 P：它和 Q 到对称轴一样远，函数值都是 ${dec(f(px))}。` : '拖动曲线上的点 P，看 Q 怎样跟着对称地移动。'}</>,
        mood: D === 0 ? 'wow' : D < 0 ? 'think' : 'happy',
      };
    }
    if (mode === 'shift') {
      const start = `y = ${coef(vt.a, '')}x²`;
      if (sanim !== null) {
        return sStage === 0
          ? { text: <>第 1 步：<b>左右平移</b>。{vt.h === 0 ? 'h = 0，不用平移。' : `把 ${start} 向${vt.h > 0 ? '右' : '左'}平移 ${rs(Math.abs(vt.h))}，得到 y = ${coef(vt.a, '')}${br(-vt.h)}²：顶点从 (0, 0) 移到 (${rs(vt.h)}, 0)，形状不变。`}</>, mood: 'think' }
          : { text: <>第 2 步：<b>上下平移</b>。{vt.k === 0 ? 'k = 0，不用平移。' : `再向${vt.k > 0 ? '上' : '下'}平移 ${rs(Math.abs(vt.k))}，得到 <b>${vertexText(vt.a, vt.h, vt.k)}</b>：顶点到 (${rs(vt.h)}, ${rs(vt.k)})。`}</>, mood: 'think' };
      }
      if (trap) {
        if (vt.h === 0) return { text: <>h = 0 时 (x + h)² 和 (x − h)² 是同一个式子，两条曲线重合，这个陷阱不存在。把顶点拖离 y 轴再试。</>, mood: 'think' };
        return { text: <>陷阱：把顶点式写成 y = {coef(vt.a, '')}{br(vt.h)}²{st(vt.k)}（红虚线），顶点跑到了 ({rs(-vt.h)}, {rs(vt.k)})，<b>方向反了</b>。配方得到的括号里是 {br(-vt.h)}，因为 h = −b/2a = {rs(vt.h)}；写成 (x + h)² 就把 h 的符号弄反了。</>, mood: 'oops' };
      }
      return {
        text: <>顶点式 <b>{vertexText(vt.a, vt.h, vt.k)}</b>：灰虚线是 {start}，蓝线由它平移而来。h = {rs(vt.h)}：括号里是 {br(-vt.h)}，{vt.h === 0 ? '不用左右平移' : `向${vt.h > 0 ? '右' : '左'}平移 ${rs(Math.abs(vt.h))}`}（左加右减）；k = {rs(vt.k)}：{vt.k === 0 ? '不用上下平移' : `向${vt.k > 0 ? '上' : '下'}平移 ${rs(Math.abs(vt.k))}`}（上加下减）。拖动顶点，或点「播放平移」看过程。</>,
        mood: 'happy',
      };
    }
    if (mode === 'ineq') {
      const zeroText = D > 0 ? `Δ = ${dText}，有两个零点 ${rz(roots[0])} 和 ${rz(roots[1])}` : D === 0 ? `Δ = 0，抛物线与 x 轴相切于 x = ${rs(h)}` : `Δ = ${dText}，抛物线与 x 轴没有交点`;
      const sideText = D > 0 ? (outside ? `开口${up ? '向上' : '向下'}，x 轴${above ? '上方' : '下方'}的部分在两个零点的外侧` : `开口${up ? '向上' : '向下'}，x 轴${above ? '上方' : '下方'}的部分夹在两个零点之间`)
        : D === 0 ? (outside ? `开口${up ? '向上' : '向下'}，除了顶点之外全在 x 轴${above ? '上方' : '下方'}` : `开口${up ? '向上' : '向下'}，只有顶点在 x 轴${above ? '上方' : '下方'}`)
          : `开口${up ? '向上' : '向下'}，整条抛物线都在 x 轴${up ? '上方' : '下方'}`;
      return {
        text: <>解 <b>{quadText(a, b, c).slice(4)} {sym} 0</b>，就是找图像在 x 轴{above ? '上方' : '下方'}{strict ? '' : '（含 x 轴上）'}的部分。{zeroText}；{sideText}（绿色），所以解集是 <b>{solText}</b>。</>,
        mood: D === 0 ? 'wow' : 'happy',
      };
    }
    const caseText = where === 'left' ? `对称轴 x = ${rs(h)} 在区间 [${m}, ${n}] 的左侧，f 在区间上单调递增：最小值在左端点 x = ${m}，最大值在右端点 x = ${n}`
      : where === 'right' ? `对称轴 x = ${rs(h)} 在区间 [${m}, ${n}] 的右侧，f 在区间上单调递减：最大值在左端点 x = ${m}，最小值在右端点 x = ${n}`
        : `对称轴 x = ${rs(h)} 落在区间 [${m}, ${n}] 内，${up ? '顶点是最低点' : '顶点是最高点'}；离对称轴最远的端点是${tie ? '两个端点（一样远）' : ` x = ${far}`}，${up ? '最大值' : '最小值'}在那里取得`;
    return {
      text: <>{caseText}。所以最小值 <b>{dec(fmin)}</b>（{loAt}），最大值 <b>{dec(fmax)}</b>（{hiAt}）。{stuck ? '这条抛物线的对称轴太靠边，区间移不到它的另一侧：点「还原」回到 y = x² − 2x − 3 再试。' : ''}拖动 m、n 看区间移动时最值点怎样换位；也可以固定区间、拖 b 让对称轴动。</>,
      mood: where === 'in' ? 'wow' : 'happy',
    };
  })();

  const items: [string, ReactNode][] =
    mode === 'form'
      ? [['一般式', quadText(a, b, c)], ['顶点式', vertexText(a, h, k)], ['顶点 / 对称轴', `(${rs(h)}, ${rs(k)}) / x = ${rs(h)}`], ['Δ', `${neg(String(disc))}（${D > 0 ? '两个零点' : D === 0 ? '一个零点' : '没有零点'}）`]]
      : mode === 'shift'
        ? [['顶点式', vertexText(vt.a, vt.h, vt.k)], ['顶点', `(${rs(vt.h)}, ${rs(vt.k)})`], ['平移', `${vt.h === 0 ? '左右不动' : `${vt.h > 0 ? '右' : '左'} ${rs(Math.abs(vt.h))}`}，${vt.k === 0 ? '上下不动' : `${vt.k > 0 ? '上' : '下'} ${rs(Math.abs(vt.k))}`}`], ['开口', vt.a > 0 ? '向上' : '向下']]
        : mode === 'ineq'
          ? [['不等式', `${quadText(a, b, c).slice(4)} ${sym} 0`], ['解集', solText], ['Δ', dText], ['零点', D > 0 ? `${rz(roots[0])}、${rz(roots[1])}` : D === 0 ? rs(h) : '没有']]
          : [['区间', `[${m}, ${n}]`], ['f(m) / f(n)', `${dec(f(m))} / ${dec(f(n))}`], ['最小值', `${dec(fmin)}（${loAt}）`], ['最大值', `${dec(fmax)}（${hiAt}）`]];

  return (
    <ItemShell
      id="quadratic"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['form', '配方'], ['shift', '平移'], ['ineq', '解不等式'], ['range', '区间最值']]} />
          {mode === 'shift' ? (
            <Slider label="a（开口）" value={vt.a} min={-3} max={3} step={0.5} format={dec} onChange={changeVA} color="var(--cobalt)" />
          ) : (
            <>
              <Slider label="a（开口）" value={a} min={-3} max={3} step={0.5} format={dec} onChange={changeA} color="var(--cobalt)" />
              <Slider label="b（一次项）" value={b} min={-6} max={6} step={1} format={dec} onChange={changeB} color="var(--orange)" />
              <Slider label="c（常数项）" value={c} min={-5} max={5} step={1} format={dec} onChange={changeC} color="var(--green)" />
            </>
          )}
          {mode === 'form' && (
            <>
              <button type="button" className="btn sm sun" onClick={playForm} disabled={fstep !== null}>{fstep !== null ? '正在配方…' : '分步配方'}</button>
              {fstep !== null && <button type="button" className="btn sm" onClick={() => setFstep(null)}>跳过</button>}
              <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
            </>
          )}
          {mode === 'shift' && (
            <>
              <button type="button" className="btn sm sun" onClick={playShift} disabled={sanim !== null}>播放平移</button>
              <button type="button" className={`btn sm ${trap ? 'tomato' : ''}`} onClick={() => { sfx.tap(); setTrap(!trap); setSanim(null); }}>{trap ? '关掉陷阱' : '陷阱：写成 (x + h)²'}</button>
              <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
            </>
          )}
          {mode === 'ineq' && <Seg value={rel} onChange={setRel} options={[['gt', '＞ 0'], ['lt', '＜ 0'], ['ge', '≥ 0'], ['le', '≤ 0']]} />}
          {mode === 'range' && <button type="button" className="btn sm ghost" onClick={reset}>还原</button>}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="已知函数 f(x) = x² − 2x − 3。（1）它在区间 [0, 4] 上的最小值是多少？（2）在区间 [0, 4] 上的最大值是多少？（3）若把区间换成 [−3, 0]，最小值又是多少？"
          fields={[{ label: '（1）最小值', answer: -4 }, { label: '（2）最大值', answer: 5 }, { label: '（3）最小值', answer: -3 }]}
          hint="先求对称轴 x = −b/2a。开口向上时：对称轴在区间内，最小值在顶点；对称轴在区间外，函数在区间上单调，最值在端点。最大值总是取离对称轴最远的端点。"
          solution={<p>对称轴 x = −b/2a = 1，开口向上。（1）x = 1 在 [0, 4] 内，最小值在顶点：f(1) = 1 − 2 − 3 = −4。（2）最大值在离对称轴最远的端点：f(0) = −3，f(4) = 16 − 8 − 3 = 5，所以最大值为 5。（3）区间 [−3, 0] 在对称轴 x = 1 的左侧，f 在区间上单调递减，最小值在右端点 x = 0：f(0) = −3。同一个函数，换了区间，最小值就从 −4 变成 −3。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
