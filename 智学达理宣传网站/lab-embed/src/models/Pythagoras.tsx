import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874';
const SQA = '#BFE6FF', SQB = '#FFD9C2', SQC = '#D4F3E7', TRI = '#F6D7A7';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const PANEL = 462; // 右侧信息栏的左边（面积拼图、弦图、逆定理）
const PANEL2 = 504; // 最短路径模式的信息栏

type Mode = 'squares' | 'zhao' | 'angle' | 'path';
type Pt = { x: number; y: number };
type V3 = { x: number; y: number; z: number };
type Row = { t: string; c?: string; b?: boolean; o?: number };

const n2 = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const pts = (ps: Pt[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : Math.abs(x));
/** 点 p 绕 o 逆时针转 deg 度（数学坐标，y 向上）。 */
const rot = (p: Pt, o: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), dx = p.x - o.x, dy = p.y - o.y;
  return { x: o.x + dx * c - dy * s, y: o.y + dx * s + dy * c };
};
const center = (ps: Pt[]): Pt => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });
/** √n 化成最简二次根式：返回 [k, m]，√n = k√m。 */
const simp = (n: number): [number, number] => {
  for (let i = Math.floor(Math.sqrt(n)); i >= 2; i--) if (n % (i * i) === 0) return [i, n / (i * i)];
  return [1, n];
};
/** 正整数 n 的算术平方根写成文字：25 → 5，20 → √20 = 2√5 ≈ 4.47。 */
const rootText = (n: number) => {
  const r = Math.round(Math.sqrt(n));
  if (r * r === n) return String(r);
  const [k, m] = simp(n);
  return `√${n}${k > 1 ? ` = ${k}√${m}` : ''} ≈ ${n2(Math.sqrt(n))}`;
};
/** 以线段 pq 为边、朝远离 away 的一侧作正方形。 */
const sqOn = (p: Pt, q: Pt, away: Pt): Pt[] => {
  let nx = -(q.y - p.y), ny = q.x - p.x;
  if (nx * (away.x - p.x) + ny * (away.y - p.y) > 0) { nx = -nx; ny = -ny; }
  return [p, q, { x: q.x + nx, y: q.y + ny }, { x: p.x + nx, y: p.y + ny }];
};

// ---------- 面积拼图：直角顶点 C 固定，按「能放下的最长直角边」分三档缩放 ----------
const LEVELS = [5, 8, 12];
const sqU = (a: number, b: number) => 144 / (LEVELS.find((v) => v >= Math.max(a, b) + 2) ?? 12);
const C0: Pt = { x: 158, y: 302 }; // 这样摆，任一档里最长的直角边都恰好能放进 [14, 446] 的方框

// ---------- 赵爽弦图：每一步的动画时长（秒） ----------
const ZDUR = [0.6, 2.7, 0.8, 0.8, 0.8, 2.2];

// ---------- 是直角吗：∠C 的可拖动范围 ----------
const G_MIN = 20, G_MAX = 160;
const angPts = (a: number, b: number, g: number) => {
  const r = (g * Math.PI) / 180;
  const C = { x: 0, y: 0 }, B = { x: a, y: 0 }, A = { x: b * Math.cos(r), y: b * Math.sin(r) };
  return { C, B, A, sa: sqOn(C, B, A), sb: sqOn(C, A, B), sc: sqOn(A, B, C) };
};
/** 角度在整个可拖动范围内变化时都放得下的比例和原点（只随 a、b 变，拖角度时不跳）。 */
const angView = (a: number, b: number) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let g = G_MIN; g <= G_MAX; g += 5) {
    const q = angPts(a, b, g);
    for (const p of [...q.sa, ...q.sb, ...q.sc]) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  }
  const U = Math.min(420 / (x1 - x0), 420 / (y1 - y0), 40);
  return { U, ox: 18 + (420 - (x1 - x0) * U) / 2 - x0 * U, oy: 20 + (420 - (y1 - y0) * U) / 2 + y1 * U };
};
const PRESETS: [number, number, number][] = [[3, 4, 5], [5, 12, 13], [4, 5, 6], [2, 3, 4], [5, 5, 7]];

// ---------- 最短路径：圆柱 ----------
const TILT = 0.3, CYX = 255, BASE = 404; // 俯视压扁系数、A 点在画面上的位置
const cylU = (L: number, h: number) => Math.min(460 / L, 340 / (h + (L / Math.PI) * TILT), 28);

// ---------- 最短路径：长方体（斜二测：宽度方向画成 45°、长度减半） ----------
const KB = 0.5 * Math.SQRT1_2;
const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });
const boxFaces = (l: number, w: number, h: number) => ({
  front: [v3(0, 0, 0), v3(l, 0, 0), v3(l, 0, h), v3(0, 0, h)],
  right: [v3(l, 0, 0), v3(l, w, 0), v3(l, w, h), v3(l, 0, h)],
  top: [v3(0, 0, h), v3(l, 0, h), v3(l, w, h), v3(0, w, h)],
  left: [v3(0, 0, 0), v3(0, w, 0), v3(0, w, h), v3(0, 0, h)],
});
type FaceKey = 'front' | 'right' | 'top' | 'left';
const FACE_FILL: Record<FaceKey, string> = { front: '#FFE3B8', right: '#F7CB8E', top: '#FFF1D6', left: '#FFE3B8' };
/** 展开：路线 1 上面绕前上棱翻到前面所在平面；路线 2 右面绕前右棱转到前面所在平面；路线 3 左面绕左上棱翻到上面所在平面。 */
const boxMove = (route: number, p: V3, deg: number, l: number, h: number): V3 => {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  if (route === 1) return { x: p.x, y: p.y * c, z: h + p.y * s };
  if (route === 2) return { x: l + p.y * s, y: p.y * c, z: p.z };
  return { x: -(h - p.z) * s, y: p.y, z: h - (h - p.z) * c };
};
const boxView = (l: number, w: number, h: number) => {
  const F = boxFaces(l, w, h);
  const all: V3[] = [...F.front, ...F.right, ...F.top, ...F.left];
  for (let d = 0; d <= 90; d += 15) all.push(...F.top.map((p) => boxMove(1, p, d, l, h)), ...F.right.map((p) => boxMove(2, p, d, l, h)), ...F.left.map((p) => boxMove(3, p, d, l, h)));
  const X = all.map((p) => p.x + p.y * KB), Y = all.map((p) => p.z + p.y * KB);
  const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
  const U = Math.min(430 / (x1 - x0), 360 / (y1 - y0), 58);
  return { U, ox: 44 + (430 - (x1 - x0) * U) / 2 - x0 * U, oy: 42 + (360 - (y1 - y0) * U) / 2 + y1 * U };
};
const ROUTE_NAME = ['', '前面 + 上面', '前面 + 右面', '左面 + 上面'];
const CIRCLED = ['', '①', '②', '③'];

/** 卡片：白底描边，一行一条。 */
const card = (x: number, y: number, w: number, rows: Row[], title?: string, lh = 22) => (
  <g transform={`translate(${x} ${y})`} pointerEvents="none">
    <rect width={w} height={(title ? 30 : 8) + rows.length * lh + 8} rx="5" fill="#fff" fillOpacity="0.96" stroke={INK} strokeWidth="2.5" />
    {title && <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>{title}</text>}
    {rows.map((r, i) => <text key={i} x="12" y={(title ? 30 : 8) + i * lh + 16} fontSize="14" fontWeight={r.b ? 800 : 500} fill={r.c ?? INK} opacity={r.o ?? 1}>{r.t}</text>)}
  </g>
);
const cardH = (n: number, title: boolean, lh = 22) => (title ? 30 : 8) + n * lh + 8;

export default function Pythagoras() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('squares');
  const [a, setA] = useState(3);
  const [b, setB] = useState(4);
  const [dragU, setDragU] = useState<number | null>(null);
  const [cut, setCut] = useState(false);
  const [gam, setGam] = useState(90);
  const [preset, setPreset] = useState<[number, number, number] | null>(null);
  const [solid, setSolid] = useState<'cyl' | 'box'>('cyl');
  const [ch, setCh] = useState(12);
  const [cl, setCl] = useState(18);
  const [fold, setFold] = useState(false);
  const [dims, setDims] = useState({ l: 4, w: 3, h: 2 });
  const [route, setRoute] = useState<'1' | '2' | '3'>('1');
  const [, force] = useState(0);
  const z = useRef({ step: 0, u: 1, hold: 0, auto: false });
  const cyl = useRef({ u: 0, target: 0, d: -1, on: false });
  const bx = useRef({ u: 0, target: 0 });
  const seen = useState(() => ({ found: [] as string[], ang: new Set<string>(), tried: new Set<string>() }))[0];
  const { tasks, complete } = useTasks('pythagoras', [
    '「面积拼图」里拖动顶点 A、B，找到两组不同的勾股数',
    '「赵爽弦图」一步步看完：面积算两遍，得出 c² = a² + b²',
    '「是直角吗」里把 ∠C 分别拖成锐角、直角、钝角，比较 a² + b² 与 c²',
    '算出练一练里的答案',
  ]);
  const redraw = () => force((k) => k + 1);

  const s2 = a * a + b * b;
  const cInt = Number.isInteger(Math.sqrt(s2));
  const cTxt = rootText(s2);

  /** 学生调出的一组直角边：三边都是整数就记成一组勾股数。 */
  const noteTriple = (na: number, nb: number) => {
    const t = na * na + nb * nb, c = Math.round(Math.sqrt(t));
    if (c * c !== t) return;
    const key = `${Math.min(na, nb)}、${Math.max(na, nb)}、${c}`;
    if (seen.found.includes(key)) return;
    seen.found.push(key);
    sfx.ding();
    if (seen.found.length >= 2) complete(0);
  };
  const setLeg = (which: 'a' | 'b', v: number) => {
    if (which === 'a') setA(v); else setB(v);
    if (mode === 'squares') noteTriple(which === 'a' ? v : a, which === 'b' ? v : b);
    if (mode === 'angle') setPreset(null);
  };

  // ---------- 动画：弦图分步、圆柱展开、蚂蚁、长方体展开 ----------
  const zs = z.current, cs = cyl.current, bs = bx.current;
  const lenShort = Math.hypot(cl / 2, ch), lenFold = ch + cl / 2;
  const zDone = () => { sfx.success(); complete(1); };
  const zAct = mode === 'zhao' && (zs.u < 1 || zs.auto);
  const cAct = mode === 'path' && solid === 'cyl' && (cs.u !== cs.target || cs.on);
  const bAct = mode === 'path' && solid === 'box' && bs.u !== bs.target;
  useRaf(zAct || cAct || bAct, (dt) => {
    if (zAct) {
      if (zs.u < 1) {
        zs.u = Math.min(1, zs.u + dt / ZDUR[zs.step]);
        if (zs.u >= 1 && zs.step === 1) sfx.pop();
        if (zs.u >= 1 && zs.step === 5) zDone();
      } else if (zs.auto) {
        zs.hold += dt;
        if (zs.hold >= 1.6) {
          zs.hold = 0;
          if (zs.step < 5) { zs.step += 1; zs.u = 0; sfx.whoosh(); } else zs.auto = false;
        }
      }
    }
    if (cAct) {
      if (cs.u !== cs.target) cs.u = cs.target > cs.u ? Math.min(cs.target, cs.u + dt / 2.2) : Math.max(cs.target, cs.u - dt / 2.2);
      if (cs.on) {
        cs.d += (dt * lenShort) / 3.2;
        if (cs.d >= (fold ? lenFold : lenShort)) { cs.d = fold ? lenFold : lenShort; cs.on = false; sfx.ding(); }
      }
    }
    if (bAct) {
      bs.u = bs.target > bs.u ? Math.min(1, bs.u + dt / 1.8) : Math.max(0, bs.u - dt / 1.8);
      if (bs.u >= 1 && bs.target === 1 && !seen.tried.has(route)) { seen.tried.add(route); sfx.ding(); }
    }
    redraw();
  });

  const zPlay = () => { sfx.tap(); if (zs.step >= 5 && zs.u >= 1) { zs.step = 0; zs.u = 0; } zs.auto = true; zs.hold = 0; redraw(); };
  const zNext = () => {
    sfx.tap();
    zs.auto = false;
    if (zs.u < 1) { zs.u = 1; if (zs.step === 5) zDone(); }
    else if (zs.step < 5) { zs.step += 1; zs.u = 0; sfx.whoosh(); }
    redraw();
  };
  const zPrev = () => { sfx.tap(); zs.auto = false; zs.step = Math.max(0, zs.step - 1); zs.u = 1; redraw(); };
  const zReset = () => { sfx.tap(); zs.auto = false; zs.step = 0; zs.u = 0; zs.hold = 0; redraw(); };
  const switchMode = (m: Mode) => { setMode(m); zs.auto = false; cs.on = false; setDragU(null); };

  // ================= 面积拼图 =================
  const U1 = dragU ?? sqU(a, b);
  const SQ = (x: number, y: number): Pt => ({ x: C0.x + x * U1, y: C0.y - y * U1 });
  const sqC = [SQ(0, b), SQ(a, 0), SQ(a + b, a), SQ(b, a + b)];
  const pA = SQ(0, b), pB = SQ(a, 0);
  const grabLeg = (which: 'a' | 'b') => (e: React.PointerEvent) => {
    sfx.tap();
    const U0 = U1, cap = Math.round(144 / U0); // 拖动时不缩放：这一档最多放得下 cap
    let last = which === 'a' ? a : b;
    setDragU(U0);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const v = clamp(Math.round(which === 'a' ? (p.x - C0.x) / U0 : (C0.y - p.y) / U0), 1, cap);
      if (v !== last) { last = v; sfx.tick(v / 12); setLeg(which, v); }
    }, () => setDragU(null));
  };
  const gridXs: number[] = [], gridYs: number[] = [];
  for (let k = Math.ceil((14 - C0.x) / U1); C0.x + k * U1 <= 446 + 1e-6; k++) gridXs.push(C0.x + k * U1);
  for (let k = Math.ceil((C0.y - 446) / U1); C0.y - k * U1 >= 14 - 1e-6; k++) gridYs.push(C0.y - k * U1);
  const cells = (x0: number, y0: number, n: number) => Array.from({ length: Math.max(0, n - 1) }, (_, i) => (
    <g key={i}>
      <line x1={x0 + (i + 1) * U1} x2={x0 + (i + 1) * U1} y1={y0} y2={y0 + n * U1} />
      <line x1={x0} x2={x0 + n * U1} y1={y0 + (i + 1) * U1} y2={y0 + (i + 1) * U1} />
    </g>
  ));
  const areaLabel = (p: Pt, px: number, name: string, v: string, color: string) =>
    px >= 76 ? <text x={p.x} y={p.y + 6} fontSize="16" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{name}² = {v}</text>
      : px >= 28 ? <text x={p.x} y={p.y + 5} fontSize="13" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{v}</text> : null;
  const cLen = Math.sqrt(s2);
  const mk = Math.min(14, (a * U1) / 3, (b * U1) / 3);
  const multiple = seen.found.map((k) => k.split('、').map(Number)).find(([x, y, c]) => gcd(gcd(x, y), c) > 1);
  const multNote = multiple ? (() => { const g = gcd(gcd(multiple[0], multiple[1]), multiple[2]); return `${multiple.join('、')} 是 ${multiple.map((v) => v / g).join('、')} 的 ${g} 倍`; })() : '';
  const rowsSq: Row[] = [
    { t: `直角边 a = ${a}，b = ${b}` },
    { t: `a² = ${a}² = ${a * a}（${a * a} 个小方格）`, c: BLUE },
    { t: `b² = ${b}² = ${b * b}（${b * b} 个小方格）`, c: '#C2410C' },
    { t: `a² + b² = ${a * a} + ${b * b} = ${s2}`, b: true },
    { t: `c² = ${s2}，c = ${cTxt}`, c: GREEN, b: true },
    ...(cut ? [
      { t: '割补：c² = (a + b)² − 4 × ½ab', c: VIOLET },
      { t: `　= ${a + b}² − 4 × ½ × ${a} × ${b}`, c: VIOLET },
      { t: `　= ${(a + b) ** 2} − ${2 * a * b} = ${s2}`, c: VIOLET, b: true },
    ] : []),
  ];
  const rowsFound: Row[] = [
    ...(seen.found.length ? seen.found.map((k) => ({ t: `✔ ${k}`, c: GREEN, b: true })) : [{ t: '还没有：拖动 A、B 试试', c: GRAY }]),
    ...(multNote ? [{ t: multNote, c: VIOLET }] : []),
  ];
  const h1 = cardH(rowsSq.length, false);
  const squaresView = (
    <g>
      <g stroke={INK} strokeOpacity="0.07" strokeWidth="1">
        {gridXs.map((x) => <line key={`x${x}`} x1={x} x2={x} y1="14" y2="446" />)}
        {gridYs.map((y) => <line key={`y${y}`} x1="14" x2="446" y1={y} y2={y} />)}
      </g>
      {cut && <rect x={C0.x} y={SQ(0, a + b).y} width={(a + b) * U1} height={(a + b) * U1} fill={VIOLET} fillOpacity="0.06" stroke="none" />}
      <rect x={C0.x} y={C0.y} width={a * U1} height={a * U1} fill={SQA} stroke={INK} strokeWidth="2.5" />
      <g stroke={INK} strokeOpacity="0.3" strokeWidth="1">{cells(C0.x, C0.y, a)}</g>
      <rect x={C0.x - b * U1} y={C0.y - b * U1} width={b * U1} height={b * U1} fill={SQB} stroke={INK} strokeWidth="2.5" />
      <g stroke={INK} strokeOpacity="0.3" strokeWidth="1">{cells(C0.x - b * U1, C0.y - b * U1, b)}</g>
      <polygon points={pts(sqC)} fill={SQC} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {/* 斜放的正方形压住了很多不完整的格子：方格线透出来，说明直接数不清 */}
      <g clipPath="url(#pythagoras-csq)" stroke={INK} strokeOpacity="0.25" strokeWidth="1">
        {Array.from({ length: a + b + 1 }, (_, i) => <line key={`v${i}`} x1={SQ(i, 0).x} x2={SQ(i, 0).x} y1={SQ(0, a + b).y} y2={C0.y} />)}
        {Array.from({ length: a + b + 1 }, (_, i) => <line key={`h${i}`} x1={C0.x} x2={SQ(a + b, 0).x} y1={SQ(0, i).y} y2={SQ(0, i).y} />)}
      </g>
      {cut && (
        <g>
          {[[SQ(a, 0), SQ(a + b, 0), SQ(a + b, a)], [SQ(a + b, a), SQ(a + b, a + b), SQ(b, a + b)], [SQ(b, a + b), SQ(0, a + b), SQ(0, b)]].map((t, i) => (
            <polygon key={i} points={pts(t)} fill={VIOLET} fillOpacity="0.22" stroke={VIOLET} strokeWidth="2" strokeLinejoin="round" />
          ))}
          <rect x={C0.x} y={SQ(0, a + b).y} width={(a + b) * U1} height={(a + b) * U1} fill="none" stroke={VIOLET} strokeWidth="3" strokeDasharray="8 5" />
          <text x={SQ(a + b, 0).x - 6} y={SQ(0, a + b).y + 18} fontSize="13" fontWeight="800" textAnchor="end" fill={VIOLET} {...halo}>a + b = {a + b}</text>
        </g>
      )}
      <polygon points={pts([SQ(0, 0), pB, pA])} fill={TRI} stroke={cut ? VIOLET : INK} strokeWidth="3" strokeLinejoin="round" />
      <path d={`M${C0.x + mk} ${C0.y}v${-mk}h${-mk}`} fill="none" stroke={INK} strokeWidth="2" />
      {areaLabel(center([SQ(0, 0), SQ(a, 0), SQ(a, -a), SQ(0, -a)]), a * U1, 'a', String(a * a), BLUE)}
      {areaLabel(center([SQ(0, 0), SQ(-b, 0), SQ(-b, b), SQ(0, b)]), b * U1, 'b', String(b * b), '#C2410C')}
      {areaLabel(SQ((a + b) / 2, (a + b) / 2), cLen * U1, 'c', String(s2), GREEN)}
      <text x={C0.x + (a * U1) / 2} y={C0.y - 7} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={BLUE} {...halo}>a</text>
      <text x={C0.x + 8} y={C0.y - (b * U1) / 2 + 5} fontSize="15" fontWeight="800" fontStyle="italic" fill="#C2410C" {...halo}>b</text>
      <text x={C0.x + (a * U1) / 2 + (14 * b) / cLen} y={C0.y - (b * U1) / 2 - (14 * a) / cLen + 5} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={GREEN} {...halo}>c</text>
      <text x={C0.x - 8} y={C0.y + 20} fontSize="14" fontWeight="800" textAnchor="end">C</text>
      <g className="handle" onPointerDown={grabLeg('a')}>
        <circle cx={pB.x} cy={pB.y} r="22" fill="transparent" />
        <circle cx={pB.x} cy={pB.y} r="10" fill={BLUE} stroke={INK} strokeWidth="3" />
        <text x={pB.x + 15} y={pB.y + 20} fontSize="14" fontWeight="800" pointerEvents="none" {...halo}>B</text>
      </g>
      <g className="handle" onPointerDown={grabLeg('b')}>
        <circle cx={pA.x} cy={pA.y} r="22" fill="transparent" />
        <circle cx={pA.x} cy={pA.y} r="10" fill={ORANGE} stroke={INK} strokeWidth="3" />
        <text x={pA.x - 15} y={pA.y - 8} fontSize="14" fontWeight="800" textAnchor="end" pointerEvents="none" {...halo}>A</text>
      </g>
      {card(PANEL, 14, 344, rowsSq)}
      {card(PANEL, 14 + h1 + 12, 344, rowsFound, `已发现的勾股数（${seen.found.length} 组）`)}
    </g>
  );

  // ================= 赵爽弦图 =================
  const sS = Math.min(a, b), sL = Math.max(a, b), nS = a <= b ? 'a' : 'b', nL = a <= b ? 'b' : 'a';
  const zU = Math.min(400 / (sS + sL), 64);
  const zx = 24 + (420 - (sS + sL) * zU) / 2, zy = 440 - (420 - (sS + sL) * zU) / 2;
  const ZP = (p: Pt): Pt => ({ x: zx + p.x * zU, y: zy - p.y * zU });
  const T1: Pt = { x: 0, y: sL }, Pz: Pt = { x: sS, y: 0 }, T2: Pt = { x: sS + sL, y: sS }, Qz: Pt = { x: sL, y: sS + sL }, Mz: Pt = { x: (sS + sL) / 2, y: (sS + sL) / 2 };
  const RA: Pt = { x: sS, y: sL }, mm = Math.min(0.4, sS * 0.3);
  // 三角形 ①：T1、P 和直角顶点，后面三点是直角记号
  const triA: Pt[] = [T1, Pz, RA, { x: sS - mm, y: sL }, { x: sS - mm, y: sL - mm }, { x: sS, y: sL - mm }];
  const zv = zs.step === 1 ? 3 * zs.u : zs.step > 1 ? 3 : 0;
  const stackDeg = 90 * (Math.floor(zv) + ease(zv - Math.floor(zv)));
  const e5 = zs.step === 5 ? ease(zs.u) : 0;
  const tris = [0, 1, 2, 3].map((k) => {
    let t = triA.map((p) => rot(p, Mz, Math.min(90 * k, stackDeg)));
    if (k === 2) t = t.map((p) => rot(p, T2, 90 * e5)); // 出入相补：这两块绕顶点转下来
    if (k === 3) t = t.map((p) => rot(p, T1, -90 * e5));
    return t;
  });
  const zStepDone = zs.u >= 1;
  const chairOn = zs.step === 5 && zStepDone;
  const inner = [{ x: sS, y: sS }, { x: sL, y: sS }, { x: sL, y: sL }, { x: sS, y: sL }].map(ZP);
  const bigSq = [T1, Pz, T2, Qz].map(ZP);
  const zRows: { st: number; t: string }[] = [
    { st: 0, t: `① 直角三角形：直角边 a = ${a}，b = ${b}，斜边 c` },
    { st: 1, t: '② 转动复制：4 个全等的直角三角形' },
    { st: 1, t: '　斜边朝外，围成边长为 c 的大正方形' },
    { st: 2, t: sL > sS ? `③ 中间是小正方形，边长 ${nL} − ${nS} = ${sL - sS}` : '③ a = b：中间的小正方形缩成一个点' },
    { st: 3, t: '④ 大正方形的面积算两遍：' },
    { st: 3, t: `　c² = 4 × ½ab + (${nL} − ${nS})²` },
    { st: 3, t: `　　= 4 × ½ × ${a} × ${b} + ${sL - sS}² = ${2 * a * b} + ${(sL - sS) ** 2}` },
    { st: 4, t: `⑤ 展开：2ab + ${nL}² − 2ab + ${nS}² = a² + b²` },
    { st: 4, t: `　所以 c² = a² + b² = ${a * a} + ${b * b} = ${s2}` },
    { st: 5, t: '⑥ 出入相补：两块三角形各转 90°' },
    { st: 5, t: `　拼成 ${nL}² 与 ${nS}² 两个正方形，面积不变` },
  ];
  const zCardRows: Row[] = zRows.map((r) => r.st < zs.step || (r.st === zs.step && zStepDone && zs.step === 5)
    ? { t: r.t }
    : r.st === zs.step ? { t: r.t, c: VIOLET, b: true, o: 0.35 + 0.65 * zs.u }
      : { t: r.t, c: GRAY, o: 0.3 });
  const barW = 300, bScale = barW / s2;
  const segs = (list: [number, string, string][], y: number) => {
    let x = PANEL + 22;
    return list.map(([v, fill, label], i) => {
      const x0 = x; x += v * bScale;
      return (
        <g key={i}>
          <rect x={x0} y={y} width={Math.max(0, v * bScale)} height="22" fill={fill} stroke={INK} strokeWidth="2" />
          {v * bScale >= 26 && <text x={x0 + (v * bScale) / 2} y={y + 16} fontSize="12" fontWeight="800" textAnchor="middle">{label}</text>}
        </g>
      );
    });
  };
  const zhaoView = (
    <g>
      {zs.step >= 1 && !chairOn && <polygon points={pts(bigSq)} fill="none" stroke={zs.step >= 3 ? GREEN : INK} strokeOpacity={zs.step >= 3 ? 1 : 0.35} strokeWidth={zs.step >= 3 ? 4 : 2} strokeDasharray={zs.step >= 3 ? undefined : '6 5'} strokeLinejoin="round" />}
      {chairOn && <polygon points={pts(bigSq)} fill="none" stroke={GRAY} strokeOpacity="0.6" strokeWidth="2" strokeDasharray="6 5" />}
      {zs.step >= 2 && sL > sS && <polygon points={pts(inner)} fill={YELLOW} fillOpacity={zs.step === 2 ? zs.u : 1} stroke={INK} strokeWidth="2.5" />}
      {tris.map((t, k) => (k === 0 || zs.step >= 1) && (
        <g key={k} opacity={k === 0 && zs.step === 0 ? 0.25 + 0.75 * zs.u : 1}>
          <polygon points={pts(t.slice(0, 3).map(ZP))} fill={TRI} stroke={zs.step === 5 && k >= 2 ? VIOLET : INK} strokeWidth={zs.step === 5 && k >= 2 ? 3.5 : 2.5} strokeLinejoin="round" />
          <polyline points={pts(t.slice(3).map(ZP))} fill="none" stroke={INK} strokeWidth="1.8" />
          {zs.step >= 1 && <text x={ZP(center(t.slice(0, 3))).x} y={ZP(center(t.slice(0, 3))).y + 5} fontSize="13" fontWeight="800" textAnchor="middle" fill="#8A5A1E">{['①', '②', '③', '④'][k]}</text>}
        </g>
      ))}
      {/* 三角形 ① 的边长 */}
      <text x={ZP({ x: sS / 2, y: sL }).x} y={ZP({ x: sS / 2, y: sL }).y - 9} fontSize="14" fontWeight="800" textAnchor="middle" fill={nS === 'a' ? BLUE : '#C2410C'} {...halo}>{nS} = {sS}</text>
      <text x={ZP({ x: sS, y: sL / 2 }).x + 9} y={ZP({ x: sS, y: sL / 2 }).y + 5} fontSize="14" fontWeight="800" fill={nL === 'a' ? BLUE : '#C2410C'} {...halo}>{nL} = {sL}</text>
      <text x={ZP({ x: sS / 2, y: sL / 2 }).x - (16 * sL) / Math.sqrt(s2)} y={ZP({ x: sS / 2, y: sL / 2 }).y + (16 * sS) / Math.sqrt(s2) + 5} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={GREEN} {...halo}>c</text>
      {zs.step >= 3 && !chairOn && <text x={ZP({ x: sS + sL / 2, y: sS / 2 }).x + (18 * sS) / Math.sqrt(s2)} y={ZP({ x: sS + sL / 2, y: sS / 2 }).y + (18 * sL) / Math.sqrt(s2) + 5} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={GREEN} {...halo}>c</text>}
      {zs.step >= 2 && sL > sS && !chairOn && <text x={ZP(Mz).x} y={ZP(Mz).y + 5} fontSize="13" fontWeight="800" textAnchor="middle" {...halo}>{(sL - sS) * zU >= 64 ? `边长 ${sL - sS}` : sL - sS}</text>}
      {chairOn && (
        <g>
          <polygon points={pts([{ x: 0, y: 0 }, { x: sS + sL, y: 0 }, { x: sS + sL, y: sS }, { x: sL, y: sS }, { x: sL, y: sL }, { x: 0, y: sL }].map(ZP))} fill="none" stroke={GREEN} strokeWidth="4" strokeLinejoin="round" />
          <line x1={ZP({ x: sL, y: 0 }).x} y1={ZP({ x: sL, y: 0 }).y} x2={ZP({ x: sL, y: sS }).x} y2={ZP({ x: sL, y: sS }).y} stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 4" />
          <text x={ZP({ x: sL / 2, y: sL * 0.62 }).x} y={ZP({ x: sL / 2, y: sL * 0.62 }).y} fontSize="17" fontWeight="900" textAnchor="middle" fill={GREEN} {...halo}>{nL}² = {sL * sL}</text>
          <text x={ZP({ x: sL + sS / 2, y: sS / 2 }).x} y={ZP({ x: sL + sS / 2, y: sS / 2 }).y + 6} fontSize={sS * zU >= 70 ? 17 : 13} fontWeight="900" textAnchor="middle" fill={GREEN} {...halo}>{sS * zU >= 70 ? `${nS}² = ${sS * sS}` : sS * sS}</text>
        </g>
      )}
      {card(PANEL, 14, 344, zCardRows, `赵爽弦图（三国·赵爽）　第 ${zs.step + 1} / 6 步`)}
      {zs.step >= 3 && (
        <g>
          <text x={PANEL + 22} y="350" fontSize="13" fontWeight="800" fill={GRAY}>面积账本：大正方形 c² = 4 个三角形 + 小正方形</text>
          {segs([[(a * b) / 2, TRI, n2((a * b) / 2)], [(a * b) / 2, TRI, n2((a * b) / 2)], [(a * b) / 2, TRI, n2((a * b) / 2)], [(a * b) / 2, TRI, n2((a * b) / 2)], [(sL - sS) ** 2, YELLOW, String((sL - sS) ** 2)]], 358)}
          <text x={PANEL + 22 + barW + 6} y="374" fontSize="13" fontWeight="800">{s2}</text>
        </g>
      )}
      {zs.step >= 4 && (
        <g>
          <text x={PANEL + 22} y="404" fontSize="13" fontWeight="800" fill={GRAY}>化简后：a² + b²</text>
          {segs([[a * a, SQA, `a² ${a * a}`], [b * b, SQB, `b² ${b * b}`]], 412)}
          <text x={PANEL + 22 + barW + 6} y="428" fontSize="13" fontWeight="800">{s2}</text>
        </g>
      )}
    </g>
  );

  // ================= 是直角吗（逆定理） =================
  const av = angView(a, b);
  const AP = (p: Pt): Pt => ({ x: av.ox + p.x * av.U, y: av.oy - p.y * av.U });
  const ag = angPts(a, b, gam);
  const gR = (gam * Math.PI) / 180;
  const isRight = Math.abs(gam - 90) < 1e-6;
  const c2g = isRight ? s2 : s2 - 2 * a * b * Math.cos(gR);
  const cmp = isRight ? 0 : s2 > c2g ? 1 : -1; // 1：a² + b² ＞ c²（锐角）
  const gTxt = `${Number.isInteger(Math.round(gam * 1e6) / 1e6) ? Math.round(gam) : n2(gam, 1)}°`;
  const kindTxt = cmp === 0 ? '直角' : cmp > 0 ? '锐角' : '钝角';
  const kindColor = cmp === 0 ? GREEN : cmp > 0 ? BLUE : RED;
  const noteAng = (g: number) => {
    seen.ang.add(g < 90 ? 'acute' : g > 90 ? 'obtuse' : 'right');
    if (g === 90) sfx.ding();
    if (seen.ang.size >= 3) complete(2);
  };
  const grabAngle = (e: React.PointerEvent) => {
    sfx.tap();
    setPreset(null);
    let last = gam;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const mx = (p.x - av.ox) / av.U, my = (av.oy - p.y) / av.U;
      let g = Math.round((Math.atan2(my, mx) * 180) / Math.PI);
      if (g < 0) g = g < -90 ? G_MAX : G_MIN;
      g = clamp(g, G_MIN, G_MAX);
      if (g !== last) { last = g; sfx.tick((g - G_MIN) / (G_MAX - G_MIN)); setGam(g); noteAng(g); }
    });
  };
  const usePreset = (t: [number, number, number]) => {
    sfx.tap();
    const [x, y, c] = t;
    setA(x); setB(y);
    setGam(Math.round(((Math.acos((x * x + y * y - c * c) / (2 * x * y)) * 180) / Math.PI) * 1e6) / 1e6);
    setPreset(t);
  };
  const Cs = AP(ag.C), As = AP(ag.A), Bs = AP(ag.B);
  const maxBar = Math.max(s2, c2g);
  const angRows: Row[] = [
    { t: `∠C = ${gTxt}（${kindTxt}）`, c: kindColor, b: true },
    { t: `a² + b² = ${a * a} + ${b * b} = ${s2}` },
    { t: `c² = ${n2(c2g)}（量得 c ≈ ${n2(Math.sqrt(c2g))}）` },
    { t: cmp === 0 ? 'a² + b² ＝ c²：正好相等' : cmp > 0 ? `a² + b² ＞ c²：多出 ${n2(s2 - c2g)}` : `a² + b² ＜ c²：少了 ${n2(c2g - s2)}`, c: kindColor, b: true },
  ];
  const ruleRows: Row[] = [
    { t: `${seen.ang.has('acute') ? '✔' : '○'} ∠C 是锐角：a² + b² ＞ c²`, c: seen.ang.has('acute') ? BLUE : GRAY },
    { t: `${seen.ang.has('right') ? '✔' : '○'} ∠C 是直角：a² + b² ＝ c²`, c: seen.ang.has('right') ? GREEN : GRAY },
    { t: `${seen.ang.has('obtuse') ? '✔' : '○'} ∠C 是钝角：a² + b² ＜ c²`, c: seen.ang.has('obtuse') ? RED : GRAY },
    { t: '逆定理：a² + b² = c² ⇒ ∠C = 90°', b: true, o: seen.ang.size >= 3 ? 1 : 0.35 },
  ];
  const presetRow: Row[] = preset ? [{ t: `三边 ${preset.join('、')}：${preset[0]}² + ${preset[1]}² = ${s2} ${cmp === 0 ? '＝' : cmp > 0 ? '＞' : '＜'} ${preset[2] ** 2} = ${preset[2]}²`, b: true, c: kindColor }] : [];
  const angleView = (
    <g>
      <polygon points={pts(ag.sa.map(AP))} fill={SQA} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points={pts(ag.sb.map(AP))} fill={SQB} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points={pts(ag.sc.map(AP))} fill={cmp === 0 ? SQC : cmp > 0 ? '#E3ECFF' : '#FFE0DC'} stroke={kindColor} strokeWidth="3" strokeLinejoin="round" />
      <polygon points={pts([Cs, Bs, As])} fill={TRI} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {isRight
        ? <path d={`M${Cs.x + 14} ${Cs.y}v-14h-14`} fill="none" stroke={GREEN} strokeWidth="3" />
        : <path d={`M${Cs.x + 26} ${Cs.y}A26 26 0 0 0 ${Cs.x + 26 * Math.cos(gR)} ${Cs.y - 26 * Math.sin(gR)}`} fill="none" stroke={kindColor} strokeWidth="3" />}
      <text x={Cs.x + 48 * Math.cos(gR / 2)} y={Cs.y - 48 * Math.sin(gR / 2) + 5} fontSize="14" fontWeight="800" textAnchor="middle" fill={kindColor} {...halo}>{gTxt}</text>
      {areaLabel(center(ag.sa.map(AP)), a * av.U, 'a', String(a * a), BLUE)}
      {areaLabel(center(ag.sb.map(AP)), b * av.U, 'b', String(b * b), '#C2410C')}
      {areaLabel(center(ag.sc.map(AP)), Math.sqrt(c2g) * av.U, 'c', n2(c2g, 1), kindColor)}
      <text x={(Cs.x + Bs.x) / 2} y={Cs.y - 8} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={BLUE} {...halo}>a</text>
      <text x={(Cs.x + As.x) / 2 + 12 * Math.sin(gR)} y={(Cs.y + As.y) / 2 + 12 * Math.cos(gR) + 4} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill="#C2410C" {...halo}>b</text>
      <text x={(As.x + Bs.x) / 2 + ((Cs.x - (As.x + Bs.x) / 2) / Math.hypot(Cs.x - (As.x + Bs.x) / 2, Cs.y - (As.y + Bs.y) / 2)) * 14} y={(As.y + Bs.y) / 2 + ((Cs.y - (As.y + Bs.y) / 2) / Math.hypot(Cs.x - (As.x + Bs.x) / 2, Cs.y - (As.y + Bs.y) / 2)) * 14 + 5} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={kindColor} {...halo}>c</text>
      <text x={Cs.x - 8} y={Cs.y + 20} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>C</text>
      <text x={Bs.x + 10} y={Bs.y + 20} fontSize="14" fontWeight="800" {...halo}>B</text>
      <g className="handle" onPointerDown={grabAngle}>
        <circle cx={As.x} cy={As.y} r="24" fill="transparent" />
        <circle cx={As.x} cy={As.y} r="10" fill={ORANGE} stroke={INK} strokeWidth="3" />
        <text x={As.x + (gam > 90 ? -16 : 16)} y={As.y - 10} fontSize="14" fontWeight="800" textAnchor={gam > 90 ? 'end' : 'start'} pointerEvents="none" {...halo}>A</text>
      </g>
      {card(PANEL, 14, 344, [...angRows, ...presetRow])}
      <g transform={`translate(${PANEL} ${14 + cardH(angRows.length + presetRow.length, false) + 10})`} pointerEvents="none">
        <rect width="344" height="84" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="20" fontSize="13" fontWeight="800" fill={GRAY}>比一比面积</text>
        <text x="12" y="44" fontSize="13" fontWeight="700">a² + b²</text>
        <rect x="70" y="31" width={(250 * s2) / maxBar} height="18" fill={SQA} stroke={INK} strokeWidth="2" />
        <text x="12" y="70" fontSize="13" fontWeight="700">c²</text>
        <rect x="70" y="57" width={(250 * c2g) / maxBar} height="18" fill={cmp === 0 ? SQC : cmp > 0 ? '#E3ECFF' : '#FFE0DC'} stroke={kindColor} strokeWidth="2" />
      </g>
      {card(PANEL, 14 + cardH(angRows.length + presetRow.length, false) + 106, 344, ruleRows, '规律（拖动时自动记录）')}
    </g>
  );

  // ================= 最短路径：圆柱 =================
  const L = cl, hh = ch, rr = L / (2 * Math.PI), Uc = cylU(L, hh);
  const cu = ease(cs.u), kk = (1 - cu) / rr;
  const CP = (s: number, y: number) => {
    const X = kk > 1e-6 ? Math.sin(kk * s) / kk : s, D = kk > 1e-6 ? (1 - Math.cos(kk * s)) / kk : 0;
    return { x: CYX + X * Uc, y: BASE - y * Uc - D * Uc * TILT, f: kk * Math.abs(s) <= Math.PI / 2 + 1e-6 };
  };
  const sF = kk > 1e-6 ? Math.min(L / 2, Math.PI / (2 * kk)) : L / 2;
  const curve = (y: number, s0: number, s1: number, n = 48) => Array.from({ length: n + 1 }, (_, i) => CP(s0 + ((s1 - s0) * i) / n, y));
  const strip = (s0: number, s1: number) => [...curve(0, s0, s1), ...curve(hh, s1, s0)];
  const backs: [number, number][] = sF < L / 2 - 1e-6 ? [[-L / 2, -sF], [sF, L / 2]] : [];
  const shortAt = (t: number): [number, number] => [(L / 2) * t, hh * t];
  const foldAt = (t: number): [number, number] => { const d = t * lenFold; return d <= hh ? [0, d] : [d - hh, hh]; };
  /** 曲面上的一条路线：按前面 / 背面分段，背面画虚线。 */
  const runs = (fn: (t: number) => [number, number], n = 90) => {
    const out: { f: boolean; p: Pt[] }[] = [];
    for (let i = 0; i <= n; i++) {
      const [s, y] = fn(i / n), p = CP(s, y), last = out[out.length - 1];
      if (last && last.f === p.f) last.p.push(p);
      else out.push({ f: p.f, p: last ? [last.p[last.p.length - 1], p] : [p] });
    }
    return out;
  };
  const drawRoute = (fn: (t: number) => [number, number], color: string, n = 90) => runs(fn, n).map((r, i) => (
    <polyline key={i} points={pts(r.p)} fill="none" stroke={color} strokeWidth={r.f ? 4.5 : 3} strokeDasharray={r.f ? undefined : '6 5'} strokeOpacity={r.f ? 1 : 0.7} strokeLinecap="round" strokeLinejoin="round" />
  ));
  const ant = (fn: (t: number) => [number, number], t: number, color: string) => {
    const [s, y] = fn(Math.min(1, t)), [s2_, y2_] = fn(Math.min(1, t + 0.01) === Math.min(1, t) ? Math.max(0, t - 0.01) : Math.min(1, t + 0.01));
    const p = CP(s, y), q = CP(s2_, y2_);
    let dx = q.x - p.x, dy = q.y - p.y;
    if (t >= 1) { dx = -dx; dy = -dy; }
    const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
    return (
      <g opacity={p.f ? 1 : 0.55} pointerEvents="none">
        {[-1, 0, 1].map((k) => <line key={k} x1={p.x + ux * k * 4 - uy * 7} y1={p.y + uy * k * 4 + ux * 7} x2={p.x + ux * k * 4 + uy * 7} y2={p.y + uy * k * 4 - ux * 7} stroke={INK} strokeWidth="1.6" />)}
        <ellipse cx={p.x - ux * 7} cy={p.y - uy * 7} rx="5" ry="4" fill={color} stroke={INK} strokeWidth="1.5" />
        <circle cx={p.x} cy={p.y} r="3.2" fill={color} stroke={INK} strokeWidth="1.5" />
        <circle cx={p.x + ux * 6} cy={p.y + uy * 6} r="3" fill={INK} />
      </g>
    );
  };
  const unrolled = cs.u >= 1 && cs.target === 1;
  const Acp = CP(0, 0), Bcp = CP(L / 2, hh), Ecp = CP(L / 2, 0);
  const abSum = (L / 2) ** 2 + hh * hh;
  const cylRows: Row[] = unrolled ? [
    { t: `展开图：长方形 ${L} cm × ${hh} cm`, b: true },
    { t: `横向：A 到 B 隔半个周长 ${L} ÷ 2 = ${L / 2} cm`, c: BLUE },
    { t: `竖向：A 到 B 隔一个高 ${hh} cm`, c: GREEN },
    { t: `AB² = ${L / 2}² + ${hh}² = ${(L / 2) ** 2} + ${hh * hh} = ${abSum}` },
    { t: `AB = ${rootText(abSum)} cm（最短）`, c: ORANGE, b: true },
    ...(fold ? [{ t: `折线：${hh} + ${L / 2} = ${lenFold} cm ＞ AB`, c: VIOLET, b: true }] : []),
  ] : [
    { t: `圆柱：高 ${hh} cm，底面周长 ${L} cm`, b: true },
    { t: '蚂蚁沿侧面从 A 爬到与 A 相对的 B' },
    { t: '曲面上的路线没法用直尺量', c: GRAY },
    { t: cs.target === 1 ? '正在沿过 B 的竖线剪开、摊平……' : '→ 沿过 B 的竖线剪开，把侧面展开', c: VIOLET, b: true },
  ];
  const antRows: Row[] = cs.d >= 0 ? [
    { t: `橙色蚂蚁（斜线）：${n2(Math.min(cs.d, lenShort), 1)} / ${n2(lenShort, 1)} cm`, c: ORANGE, b: true },
    ...(fold ? [{ t: `紫色蚂蚁（先上后绕）：${n2(Math.min(cs.d, lenFold), 1)} / ${lenFold} cm`, c: VIOLET, b: true }] : []),
    { t: cs.on ? '两只蚂蚁一样快，正在爬……' : cs.d >= lenShort ? '橙色蚂蚁先到 B' : '', c: GRAY },
  ] : [];
  const cylView = (
    <g>
      {backs.map(([s0, s1], i) => <polygon key={i} points={pts(strip(s0, s1))} fill="#C7DAF0" stroke="none" />)}
      <polygon points={pts(strip(-sF, sF))} fill="#E4EEFA" stroke="none" />
      {cs.u < 0.12 && <polygon points={pts(curve(hh, -L / 2, L / 2, 96))} fill="#F4F8FD" opacity={1 - cs.u / 0.12} />}
      {backs.map(([s0, s1], i) => <polyline key={`bb${i}`} points={pts(curve(0, s0, s1))} fill="none" stroke={INK} strokeWidth="2" strokeDasharray="6 5" strokeOpacity="0.7" />)}
      <polyline points={pts(curve(0, -sF, sF))} fill="none" stroke={INK} strokeWidth="3" />
      <polyline points={pts(curve(hh, -L / 2, L / 2, 96))} fill="none" stroke={INK} strokeWidth="3" />
      {[-sF, sF].map((s) => <line key={s} x1={CP(s, 0).x} y1={CP(s, 0).y} x2={CP(s, hh).x} y2={CP(s, hh).y} stroke={INK} strokeWidth="3" />)}
      {cs.u < 0.02 && <line x1={CP(L / 2, 0).x} y1={CP(L / 2, 0).y} x2={CP(L / 2, hh).x} y2={CP(L / 2, hh).y} stroke={RED} strokeWidth="2.5" strokeDasharray="5 4" />}
      {unrolled && (
        <g>
          <polyline points={pts([CP(0, 0), CP(-L / 2, hh)])} fill="none" stroke={ORANGE} strokeWidth="2.5" strokeDasharray="5 6" strokeOpacity="0.5" />
          <line x1={Acp.x} y1={Acp.y} x2={Ecp.x} y2={Ecp.y} stroke={BLUE} strokeWidth="5" strokeLinecap="round" />
          <line x1={Ecp.x} y1={Ecp.y} x2={Bcp.x} y2={Bcp.y} stroke={GREEN} strokeWidth="5" strokeLinecap="round" />
          <path d={`M${Ecp.x - 14} ${Ecp.y}v-14h14`} fill="none" stroke={INK} strokeWidth="2" />
          <text x={(Acp.x + Ecp.x) / 2} y={Acp.y + 22} fontSize="14" fontWeight="800" textAnchor="middle" fill={BLUE} {...halo}>半周长 {L / 2}</text>
          <text x={Ecp.x - 10} y={(Ecp.y + Bcp.y) / 2} fontSize="14" fontWeight="800" textAnchor="end" fill={GREEN} {...halo}>高 {hh}</text>
          <text x={CP(-L / 2, hh).x + 4} y={CP(-L / 2, hh).y - 10} fontSize="13" fontWeight="800" fill={GRAY} {...halo}>B（往左绕一样长）</text>
        </g>
      )}
      {fold && drawRoute(foldAt, VIOLET, 120)}
      {drawRoute(shortAt, ORANGE)}
      {unrolled && <text x={CP(L / 4, hh / 2).x - 12} y={CP(L / 4, hh / 2).y - 10} fontSize="15" fontWeight="900" textAnchor="end" fill={ORANGE} {...halo}>AB = {n2(lenShort)}</text>}
      <circle cx={Acp.x} cy={Acp.y} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={Acp.x - 12} y={Acp.y + 20} fontSize="15" fontWeight="900" textAnchor="end" {...halo}>A</text>
      <circle cx={Bcp.x} cy={Bcp.y} r="7" fill={Bcp.f ? YELLOW : '#fff'} stroke={INK} strokeWidth="2.5" strokeDasharray={Bcp.f ? undefined : '3 2'} />
      <text x={Bcp.x} y={Bcp.y - 13} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>{Bcp.f ? 'B' : 'B（背面）'}</text>
      {cs.d >= 0 && fold && ant(foldAt, Math.min(cs.d, lenFold) / lenFold, VIOLET)}
      {cs.d >= 0 && ant(shortAt, Math.min(cs.d, lenShort) / lenShort, ORANGE)}
      <g transform="translate(24 18)" pointerEvents="none">
        <rect width="16" height="6" y="3" rx="2" fill={ORANGE} stroke={INK} strokeWidth="1.5" />
        <text x="22" y="11" fontSize="12" fontWeight="700">最短路线（展开后是线段）</text>
        {fold && <><rect width="16" height="6" y="21" rx="2" fill={VIOLET} stroke={INK} strokeWidth="1.5" /><text x="22" y="29" fontSize="12" fontWeight="700">先竖直向上，再沿上底绕半圈</text></>}
      </g>
      {card(PANEL2, 14, 302, cylRows)}
      {antRows.length > 0 && card(PANEL2, 14 + cardH(cylRows.length, false) + 12, 302, antRows)}
    </g>
  );

  // ================= 最短路径：长方体 =================
  const { l: bl, w: bw, h: bh } = dims;
  const rt = Number(route);
  const bv = boxView(bl, bw, bh);
  const BP = (p: V3): Pt => ({ x: bv.ox + (p.x + p.y * KB) * bv.U, y: bv.oy - (p.z + p.y * KB) * bv.U });
  const th = ease(bs.u) * 90;
  const mv = (p: V3) => boxMove(rt, p, th, bl, bh);
  const F = boxFaces(bl, bw, bh);
  const mvKey: FaceKey = rt === 1 ? 'top' : rt === 2 ? 'right' : 'left';
  const mvPoly = F[mvKey].map(mv).map(BP);
  const leftBehind = rt === 3 && th < 45; // 左面翻过 45° 之前还在盒子后面
  const A3 = v3(0, 0, 0), G3 = v3(bl, bw, bh);
  const X3 = rt === 1 ? v3((bl * bh) / (bh + bw), 0, bh) : rt === 2 ? v3(bl, 0, (bh * bl) / (bl + bw)) : v3(0, (bw * bh) / (bl + bh), bh);
  const Anow = rt === 3 ? mv(A3) : A3, Gnow = rt === 3 ? G3 : mv(G3);
  const routes = [1, 2, 3].map((r) => {
    const p = r === 1 ? bl : r === 2 ? bl + bw : bl + bh, q = r === 1 ? bw + bh : r === 2 ? bh : bw;
    const expr = r === 1 ? `${bl}² + (${bw} + ${bh})²` : r === 2 ? `(${bl} + ${bw})² + ${bh}²` : `(${bl} + ${bh})² + ${bw}²`;
    return { r, p, q, sq: p * p + q * q, expr };
  });
  const best = Math.min(...routes.map((x) => x.sq));
  const cur = routes[rt - 1];
  const allTried = seen.tried.size >= 3;
  // 展开图（真实形状）
  const sN = Math.min(250 / cur.p, 104 / cur.q, 34);
  const nx0 = PANEL2 + (302 - cur.p * sN) / 2, ny0 = 150;
  const NP = (x: number, y: number): Pt => ({ x: nx0 + x * sN, y: ny0 - y * sN });
  const netFaces: { x: number; y: number; w: number; h: number; name: string; dim: string }[] = rt === 1
    ? [{ x: 0, y: 0, w: bl, h: bh, name: '前面', dim: `${bl}×${bh}` }, { x: 0, y: bh, w: bl, h: bw, name: '上面', dim: `${bl}×${bw}` }]
    : rt === 2 ? [{ x: 0, y: 0, w: bl, h: bh, name: '前面', dim: `${bl}×${bh}` }, { x: bl, y: 0, w: bw, h: bh, name: '右面', dim: `${bw}×${bh}` }]
      : [{ x: 0, y: 0, w: bh, h: bw, name: '左面', dim: `${bh}×${bw}` }, { x: bh, y: 0, w: bl, h: bw, name: '上面', dim: `${bl}×${bw}` }];
  const netOp = Math.max(0, (bs.u - 0.3) / 0.7);
  const tableRows: Row[] = [
    ...routes.flatMap((x) => seen.tried.has(String(x.r))
      ? [{ t: `${CIRCLED[x.r]} ${ROUTE_NAME[x.r]}：AG = ${rootText(x.sq)}`, c: allTried && x.sq === best ? GREEN : INK, b: allTried && x.sq === best },
        { t: `　AG² = ${x.expr} = ${x.sq}`, c: GRAY }]
      : [{ t: `${CIRCLED[x.r]} ${ROUTE_NAME[x.r]}：？`, c: GRAY }, { t: '　选这条路线，点「展开」', c: GRAY, o: 0.6 }]),
    { t: allTried ? `最短的是 √${best} ≈ ${n2(Math.sqrt(best))}` : `已比较 ${seen.tried.size} / 3 种`, b: true, c: allTried ? GREEN : INK },
  ];
  const boxView3D = (
    <g>
      {leftBehind && <polygon points={pts(mvPoly)} fill={FACE_FILL.left} fillOpacity="0.7" stroke={VIOLET} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />}
      {[[v3(0, bw, 0), v3(bl, bw, 0)], [v3(0, bw, 0), v3(0, 0, 0)], [v3(0, bw, 0), v3(0, bw, bh)]].map(([p, q], i) => (
        <line key={i} x1={BP(p).x} y1={BP(p).y} x2={BP(q).x} y2={BP(q).y} stroke={INK} strokeWidth="1.8" strokeDasharray="5 4" strokeOpacity="0.55" />
      ))}
      {(['front', 'right', 'top'] as FaceKey[]).map((k) => k === mvKey
        ? <polygon key={k} points={pts(F[k].map(BP))} fill="none" stroke={GRAY} strokeWidth="1.5" strokeDasharray="5 4" />
        : <polygon key={k} points={pts(F[k].map(BP))} fill={FACE_FILL[k]} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />)}
      {!leftBehind && <polygon points={pts(mvPoly)} fill={FACE_FILL[mvKey]} fillOpacity="0.95" stroke={VIOLET} strokeWidth="3" strokeLinejoin="round" />}
      <line x1={BP(Anow).x} y1={BP(Anow).y} x2={BP(X3).x} y2={BP(X3).y} stroke={ORANGE} strokeWidth={leftBehind ? 3 : 4.5} strokeDasharray={leftBehind ? '6 5' : undefined} strokeLinecap="round" />
      <line x1={BP(X3).x} y1={BP(X3).y} x2={BP(Gnow).x} y2={BP(Gnow).y} stroke={ORANGE} strokeWidth="4.5" strokeLinecap="round" />
      <circle cx={BP(X3).x} cy={BP(X3).y} r="4" fill="#fff" stroke={ORANGE} strokeWidth="2" />
      <text x={(BP(v3(0, 0, 0)).x + BP(v3(bl, 0, 0)).x) / 2} y={BP(v3(0, 0, 0)).y + 22} fontSize="14" fontWeight="800" textAnchor="middle" {...halo}>长 {bl}</text>
      <text x={BP(v3(0, 0, bh / 2)).x - 10} y={BP(v3(0, 0, bh / 2)).y + 5} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>高 {bh}</text>
      <text x={BP(v3(bl, bw / 2, 0)).x + 10} y={BP(v3(bl, bw / 2, 0)).y + 12} fontSize="14" fontWeight="800" {...halo}>宽 {bw}</text>
      <circle cx={BP(Anow).x} cy={BP(Anow).y} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={BP(Anow).x - 10} y={BP(Anow).y + 20} fontSize="15" fontWeight="900" textAnchor="end" {...halo}>A</text>
      <circle cx={BP(Gnow).x} cy={BP(Gnow).y} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={BP(Gnow).x + 10} y={BP(Gnow).y - 8} fontSize="15" fontWeight="900" {...halo}>G</text>
      <g transform={`translate(${PANEL2} 14)`} pointerEvents="none">
        <rect width="302" height="186" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>{CIRCLED[rt]} {ROUTE_NAME[rt]} 的展开图（实际形状）</text>
      </g>
      <g opacity={netOp} pointerEvents="none">
        {netFaces.map((f, i) => {
          const p0 = NP(f.x, f.y + f.h);
          return (
            <g key={i}>
              <rect x={p0.x} y={p0.y} width={f.w * sN} height={f.h * sN} fill={i ? FACE_FILL[mvKey] : FACE_FILL.front} stroke={INK} strokeWidth="2" />
              {f.w * sN >= 44 && f.h * sN >= 30 && <text x={p0.x + (f.w * sN) / 2} y={p0.y + (f.h * sN) / 2 + 5} fontSize="12" fontWeight="700" textAnchor="middle" fill={GRAY}>{f.name} {f.dim}</text>}
            </g>
          );
        })}
        <line x1={NP(0, 0).x} y1={NP(0, 0).y} x2={NP(cur.p, cur.q).x} y2={NP(cur.p, cur.q).y} stroke={ORANGE} strokeWidth="4" strokeLinecap="round" />
        <circle cx={NP(0, 0).x} cy={NP(0, 0).y} r="5" fill={YELLOW} stroke={INK} strokeWidth="2" />
        <circle cx={NP(cur.p, cur.q).x} cy={NP(cur.p, cur.q).y} r="5" fill={YELLOW} stroke={INK} strokeWidth="2" />
        <text x={NP(0, 0).x - 7} y={NP(0, 0).y + 5} fontSize="13" fontWeight="900" textAnchor="end">A</text>
        <text x={NP(cur.p, cur.q).x + 7} y={NP(cur.p, cur.q).y + 5} fontSize="13" fontWeight="900">G</text>
        <text x={PANEL2 + 12} y="174" fontSize="13" fontWeight="800" fill={ORANGE}>直角边 {cur.p} 和 {cur.q}：AG = √({cur.p}² + {cur.q}²) = {rootText(cur.sq).split(' = ').pop()}</text>
      </g>
      {bs.u < 0.3 && <text x={PANEL2 + 151} y="110" fontSize="13" textAnchor="middle" fill={GRAY}>点「展开」，把两个面摊到同一平面</text>}
      {card(PANEL2, 212, 302, tableRows, '三种展开方式比一比', 21)}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="勾股定理：面积拼图、赵爽弦图、逆定理与最短路径">
      <defs><clipPath id="pythagoras-csq"><polygon points={pts(sqC)} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'squares' && squaresView}
      {mode === 'zhao' && zhaoView}
      {mode === 'angle' && angleView}
      {mode === 'path' && (solid === 'cyl' ? cylView : boxView3D)}
    </svg>
  );

  // ---------- 讲解 ----------
  const tripleNow = cInt ? `${Math.min(a, b)}、${Math.max(a, b)}、${Math.sqrt(s2)}` : '';
  let say: React.ReactNode;
  let mood: 'happy' | 'think' | 'wow' | 'oops' = 'happy';
  if (mode === 'squares') {
    if (cut) {
      say = <>斜放的正方形压着许多不完整的格子，没法直接数。把它<b>补</b>成边长 a + b = {a + b} 的大正方形（紫色虚线），面积 {(a + b) ** 2}；再<b>割</b>去 4 个直角三角形，每个 ½ × {a} × {b} = {n2((a * b) / 2)}，共 {2 * a * b}。所以 c² = {(a + b) ** 2} − {2 * a * b} = <b>{s2}</b>，正好等于 a² + b² = {a * a} + {b * b}。</>;
      mood = 'wow';
    } else if (seen.found.length >= 2) {
      say = <>已经找到 {seen.found.join('；')}。它们都满足 a² + b² = c²。{multNote ? <>其中 {multNote}：<b>一组勾股数同时扩大相同的整数倍，仍是勾股数</b>。</> : '再找找看，有没有某一组的整数倍？'}现在是 {a}、{b}：{a * a} + {b * b} = {s2}，c = {cTxt}。</>;
      mood = 'wow';
    } else if (cInt) {
      say = <>两块小正方形一共 {a * a} + {b * b} = <b>{s2}</b> 个小方格，斜边上正方形的面积 c² 也是 {s2}，所以 c = {Math.sqrt(s2)}。三边都是正整数：<b>{tripleNow} 是一组勾股数</b>！{seen.found.length ? `已找到 ${seen.found.length} 组，再拖动 A、B 找一组。` : '拖动 A、B 改变直角边，再找一组。'}斜放的正方形面积怎么算？点「割补求 c²」。</>;
      mood = seen.found.includes(tripleNow) ? 'wow' : 'happy';
    } else {
      say = <>拖动蓝点 B 改变直角边 a，拖动橙点 A 改变直角边 b。现在 a² + b² = {a * a} + {b * b} = <b>{s2}</b>，斜边上正方形的面积 c² 也是 {s2}，c = {cTxt}，不是整数。找一找：a、b 取哪些整数时，c 也是整数？</>;
      mood = 'think';
    }
  } else if (mode === 'zhao') {
    const st = zs.step;
    say = st === 0 ? <>这是一个直角三角形：直角边 a = {a}、b = {b}，斜边 c。三国时的赵爽用 <b>4 个这样的三角形</b>拼出一张「弦图」来证明勾股定理。点「下一步」一步步看，或点「自动演示」。</>
      : st === 1 ? <>把三角形绕大正方形的中心<b>每次转 90°</b>，复制出 4 个全等的直角三角形。它们的斜边都朝外，围成一个<b>边长为 c</b> 的大正方形。</>
        : st === 2 ? (sL > sS ? <>4 个三角形在中间留出一个<b>小正方形</b>：它的边长 = 长直角边 − 短直角边 = {sL} − {sS} = <b>{sL - sS}</b>，面积 ({nL} − {nS})² = {(sL - sS) ** 2}。</> : <>a = b = {a}：长、短直角边一样长，中间的小正方形<b>缩成一个点</b>，4 个三角形正好拼满大正方形。</>)
          : st === 3 ? <>同一个大正方形，面积<b>算两遍</b>：整体看是 c²；分开看是 4 个三角形加小正方形 = 4 × ½ × {a} × {b} + {sL - sS}² = {2 * a * b} + {(sL - sS) ** 2} = <b>{s2}</b>。</>
            : st === 4 ? <>把 ({nL} − {nS})² 展开：4 × ½ab + ({nL} − {nS})² = 2ab + {nL}² − 2ab + {nS}² = <b>a² + b²</b>。所以 <b>c² = a² + b²</b> = {s2}，c = {cTxt}。</>
              : zStepDone ? <>再动一动：把 ③、④ 两块三角形各转 90°，同样这 5 块拼成了 <b>{nL}² 和 {nS}² 两个正方形</b>（{sL * sL} + {sS * sS}）。拼来拼去面积不变（出入相补），所以 <b>c² = a² + b²</b>。换一组 a、b 再演示，结论一样成立。</>
                : <>③、④ 两块三角形正在绕顶点转动……</>;
    mood = st === 5 && zStepDone ? 'wow' : st >= 3 ? 'happy' : 'think';
  } else if (mode === 'angle') {
    if (preset) {
      say = <>三边 {preset.join('、')}：较短两边的平方和 {preset[0]}² + {preset[1]}² = {s2}，最长边的平方 {preset[2]}² = {preset[2] ** 2}。{cmp === 0 ? <>两者<b>相等</b>，由勾股定理的逆定理，这是<b>直角三角形</b>，最长边 {preset[2]} 所对的角是直角。</> : <>两者<b>不相等</b>（{cmp > 0 ? '平方和更大' : '平方和更小'}），所以不是直角三角形：最长边所对的角是{kindTxt}（{gTxt}）。{preset[2] === 7 ? '差一点点也不行！' : ''}</>}</>;
      mood = cmp === 0 ? 'wow' : 'think';
    } else if (seen.ang.size >= 3) {
      say = <>三种情况都看到了：∠C 是锐角时 a² + b² ＞ c²，直角时 a² + b² ＝ c²，钝角时 a² + b² ＜ c²。所以反过来，<b>三边满足 a² + b² = c²，c 所对的角一定是直角</b>——这就是勾股定理的逆定理。现在 ∠C = {gTxt}：{s2} {cmp === 0 ? '＝' : cmp > 0 ? '＞' : '＜'} {n2(c2g)}。</>;
      mood = 'wow';
    } else if (cmp === 0) {
      say = <>∠C = 90°：c² = <b>{s2}</b>，和 a² + b² = {a * a} + {b * b} = {s2} <b>正好相等</b>。只有这一个角度能相等——再把 A 往两边拖，看看锐角、钝角时谁大。</>;
      mood = 'wow';
    } else {
      say = <>拖动橙点 A 改变 ∠C，a = {a}、b = {b} 不变。现在 ∠C = {gTxt} 是<b>{kindTxt}</b>：c² = {n2(c2g)}，比 a² + b² = {s2} {cmp > 0 ? '小' : '大'} {n2(Math.abs(s2 - c2g))}。{cmp > 0 ? '把角拖大，c 跟着变长。' : '把角拖小，c 跟着变短。'}什么时候正好相等？</>;
      mood = 'think';
    }
  } else if (solid === 'cyl') {
    if (cs.d >= 0 && (cs.on || cs.d > 0)) {
      say = cs.on ? <>两只蚂蚁一样快。橙色蚂蚁走的路线展开后是<b>线段 AB</b>（{n2(lenShort)} cm）{fold ? <>；紫色蚂蚁先竖直爬 {hh} cm、再绕半圈 {L / 2} cm，共 {lenFold} cm</> : ''}。{unrolled ? '' : '卷在圆柱上，这条线段变成了一段螺旋线。'}</>
        : <>橙色蚂蚁爬了 {n2(lenShort)} cm 到达 B{fold ? <>，紫色蚂蚁要爬 {lenFold} cm，晚到了</> : ''}。展开图里，「先上后绕」是两条直角边，最短路线是斜边：<b>两点之间，线段最短</b>。</>;
      mood = cs.on ? 'think' : 'wow';
    } else if (unrolled) {
      say = <>展开后侧面是长 {L} cm、宽 {hh} cm 的长方形。A 在底边中点，B 在顶边一端：横向隔<b>半个周长 {L / 2} cm</b>，竖向隔<b>高 {hh} cm</b>。两点之间线段最短，AB² = {L / 2}² + {hh}² = {abSum}，<b>AB = {rootText(abSum)} cm</b>。{fold ? <>先上后绕是 {hh} + {L / 2} = {lenFold} cm，更长。</> : '点「对比折线」看看别的走法。'}</>;
      mood = 'wow';
    } else if (cs.target === 1 || cs.u > 0) {
      say = <>{cs.target === 1 ? '侧面正在展开' : '正在卷回圆柱'}：沿过 B 的竖直线剪开，侧面像纸一样摊平。<b>曲面上的长度在展开时不变</b>，所以可以在平面里量。</>;
      mood = 'think';
    } else {
      say = <>蚂蚁要从下底面的 A 沿圆柱<b>侧面</b>爬到上底面与 A 相对的 B（B 在背面）。曲面上的路线没法直接量：点「展开侧面」，沿过 B 的竖直线（红色虚线）剪开摊平，看看最短路线是什么。</>;
      mood = 'think';
    }
  } else {
    if (allTried) {
      const bestR = routes.find((x) => x.sq === best)!;
      say = <>三种展开：{routes.map((x) => `${CIRCLED[x.r]} ${rootText(x.sq).split(' = ').pop()}`).join('，')}。最短的是 {CIRCLED[bestR.r]}，√{best} ≈ {n2(Math.sqrt(best))}。规律：<b>把较短的两条棱加起来作一条直角边、最长的棱作另一条直角边</b>，算出的斜边最短。只算一种展开就下结论，是中考里最常见的错！</>;
      mood = 'wow';
    } else if (bs.u >= 1 && bs.target === 1) {
      say = <>{ROUTE_NAME[rt]}展开后，A、G 在同一个平面上，连成线段最短。两条直角边是 {cur.p} 和 {cur.q}：AG² = {cur.p}² + {cur.q}² = {cur.sq}，AG = {rootText(cur.sq)}。还有别的展开方式吗？换一条路线再比一比（已比较 {seen.tried.size} / 3）。</>;
      mood = 'happy';
    } else if (bs.u > 0) {
      say = <>正在把{mvKey === 'top' ? '上面' : mvKey === 'right' ? '右面' : '左面'}绕着公共棱{bs.target === 1 ? '翻开' : '翻回去'}，让蚂蚁经过的两个面落在同一个平面上。</>;
      mood = 'think';
    } else {
      say = <>蚂蚁沿长方体表面从顶点 A 爬到最远的顶点 G，要经过两个相邻的面。现在选的是「{ROUTE_NAME[rt]}」：橙线在公共棱上拐了个弯。点「展开」把两个面摊平，再算 AG 的长。</>;
      mood = 'think';
    }
  }

  const readout: [string, React.ReactNode][] = mode === 'squares'
    ? [['直角边 a、b', `${a}、${b}`], ['a² + b²', `${a * a} + ${b * b} = ${s2}`], ['c²（斜边上的正方形）', String(s2)], ['斜边 c', cInt ? `${Math.sqrt(s2)}（整数）` : `≈ ${n2(Math.sqrt(s2))}`]]
    : mode === 'zhao'
      ? [['步骤', `第 ${zs.step + 1} / 6 步`], ['4 个三角形 4 × ½ab', String(2 * a * b)], ['小正方形', `(${nL} − ${nS})² = ${(sL - sS) ** 2}`], ['大正方形 c²', `${2 * a * b} + ${(sL - sS) ** 2} = ${s2}`]]
      : mode === 'angle'
        ? [['∠C', `${gTxt}（${kindTxt}）`], ['a² + b²', String(s2)], ['c²', n2(c2g)], ['比较', cmp === 0 ? 'a² + b² ＝ c²' : cmp > 0 ? 'a² + b² ＞ c²' : 'a² + b² ＜ c²']]
        : solid === 'cyl'
          ? [['底面周长 / 半周长', `${L} / ${L / 2} cm`], ['高', `${hh} cm`], ['最短路程 AB', unrolled ? `${n2(lenShort)} cm` : '展开后再算'], ['先上后绕半圈', `${lenFold} cm`]]
          : [['长 × 宽 × 高', `${bl} × ${bw} × ${bh}`], ['当前路线 AG', bs.u >= 1 ? `≈ ${n2(Math.sqrt(cur.sq))}` : '展开后再算'], ['已比较', `${seen.tried.size} / 3 种`], ['最短', allTried ? `√${best} ≈ ${n2(Math.sqrt(best))}` : '？']];

  const controls = (
    <>
      <Seg value={mode} onChange={switchMode} options={[['squares', '面积拼图'], ['zhao', '赵爽弦图'], ['angle', '是直角吗'], ['path', '最短路径']]} />
      {(mode === 'squares' || mode === 'zhao' || mode === 'angle') && (
        <>
          <Slider label={mode === 'angle' ? '边 a（CB）' : '直角边 a'} value={a} min={1} max={12} onChange={(v) => setLeg('a', v)} color="var(--cobalt)" />
          <Slider label={mode === 'angle' ? '边 b（CA）' : '直角边 b'} value={b} min={1} max={12} onChange={(v) => setLeg('b', v)} color="var(--orange)" />
        </>
      )}
      {mode === 'squares' && <button type="button" className={`btn sm ${cut ? '' : 'sun'}`} onClick={() => { sfx.tap(); setCut(!cut); }}>{cut ? '收起割补' : '割补求 c²'}</button>}
      {mode === 'zhao' && (
        <>
          <button type="button" className="btn sm sun" onClick={zPlay} disabled={zs.auto}>▶ 自动演示</button>
          <button type="button" className="btn sm" onClick={zPrev} disabled={zs.step === 0}>上一步</button>
          <button type="button" className="btn sm" onClick={zNext} disabled={zs.step === 5 && zs.u >= 1}>下一步</button>
          <button type="button" className="btn sm ghost" onClick={zReset}>重来</button>
        </>
      )}
      {mode === 'angle' && (
        <div className="quick">
          {PRESETS.map((t) => <button key={t.join()} type="button" onClick={() => usePreset(t)}>三边 {t.join('、')}</button>)}
        </div>
      )}
      {mode === 'path' && (
        <>
          <Seg value={solid} onChange={(v) => { setSolid(v); cs.on = false; }} options={[['cyl', '圆柱侧面'], ['box', '长方体表面']]} />
          {solid === 'cyl' ? (
            <>
              <button type="button" className="btn sm sun" onClick={() => { sfx.whoosh(); cs.target = cs.target === 1 ? 0 : 1; redraw(); }}>{cs.target === 1 ? '卷回圆柱' : '展开侧面'}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); cs.d = 0; cs.on = true; redraw(); }} disabled={cs.on}>蚂蚁出发</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setFold(!fold); cs.d = -1; cs.on = false; }}>{fold ? '隐藏折线' : '对比折线'}</button>
              <Slider label="高 h" value={ch} min={4} max={20} unit="cm" onChange={(v) => { setCh(v); cs.d = -1; cs.on = false; }} color="var(--green)" />
              <Slider label="底面周长" value={cl} min={8} max={36} step={2} unit="cm" onChange={(v) => { setCl(v); cs.d = -1; cs.on = false; }} color="var(--cobalt)" />
            </>
          ) : (
            <>
              <Seg value={route} onChange={(v) => { setRoute(v); bs.u = 0; bs.target = 0; }} options={[['1', '① 前+上'], ['2', '② 前+右'], ['3', '③ 左+上']]} />
              <button type="button" className="btn sm sun" onClick={() => { sfx.whoosh(); bs.target = bs.target === 1 ? 0 : 1; redraw(); }}>{bs.target === 1 ? '折回去' : '展开'}</button>
              {(['l', 'w', 'h'] as const).map((k) => (
                <Slider key={k} label={{ l: '长', w: '宽', h: '高' }[k]} value={dims[k]} min={1} max={6} onChange={(v) => { setDims({ ...dims, [k]: v }); bs.u = 0; bs.target = 0; seen.tried.clear(); }} color={k === 'l' ? 'var(--cobalt)' : k === 'w' ? 'var(--violet)' : 'var(--green)'} />
              ))}
            </>
          )}
        </>
      )}
    </>
  );

  return (
    <ItemShell
      id="pythagoras"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={controls}
      readout={<Readout items={readout} />}
      side={
        <Problem
          q="（1）圆柱的高为 8 cm，底面半径为 2 cm（π 取 3）。蚂蚁从下底面的点 A 沿侧面爬到上底面上与 A 相对的点 B，最短路程是多少？（2）长方体盒子长 4 cm、宽 2 cm、高 1 cm，蚂蚁从顶点 A 沿表面爬到离 A 最远的顶点 G，最短路程是多少？"
          fields={[{ label: '（1）最短路程', answer: 10, unit: 'cm' }, { label: '（2）最短路程', answer: 5, unit: 'cm' }]}
          hint="（1）把侧面展开成长方形，半个底面周长 πr 和高是两条直角边。（2）长方体有三种展开方式，三种都算出来再比较。"
          solution={<p>（1）半个底面周长 = πr = 3 × 2 = 6 cm。侧面展开后，AB² = 6² + 8² = 100，AB = 10 cm。（2）三种展开：(4 + 2)² + 1² = 37，(4 + 1)² + 2² = 29，(2 + 1)² + 4² = 25。最小的是 25，最短路程 √25 = 5 cm——把较短的宽 2 和高 1 加起来作一条直角边，最长的长 4 作另一条直角边。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
