import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const PI = Math.PI;
const rad = (d: number) => (d * PI) / 180;
const degOf = (r: number) => (r * 180) / PI;
const n2 = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const f1 = (v: number) => v.toFixed(1);
const d1 = (v: number) => `${n2(v, 1)}°`;

type P = { x: number; y: number };
type Mode = 'ssa' | 'sine' | 'cosine';
type Dir = 'sas' | 'sss';
type Count = 0 | 1 | 2;
type Rec = { a: number; A: number; k: number; R2: number };

// —— 模式一：A 在原点，AC 沿 x 轴，AB 是 ∠A 的终边 ——
const U = 32, AX = 150, AY = 250;
const PX = (x: number) => AX + U * x;
const PY = (y: number) => AY - U * y;
// —— 模式二：三个顶点直接用像素坐标，长度按 48 像素 = 1 个单位换算 ——
const U2 = 48;
// —— 模式三：C 在原点，CA 沿 x 轴，CB 与它成 ∠C ——
const U3 = 33, CX3 = 175, CY3 = 262;

const at = (o: P, deg: number, r: number): P => ({ x: o.x + r * Math.cos(rad(deg)), y: o.y - r * Math.sin(rad(deg)) });
const dist = (p: P, q: P) => Math.hypot(p.x - q.x, p.y - q.y);
const mid = (p: P, q: P): P => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
/** 从 p 看向 q 的方向（数学角，逆时针为正，y 轴向上）。 */
const dirTo = (p: P, q: P) => degOf(Math.atan2(-(q.y - p.y), q.x - p.x));
const diffDeg = (a1: number, a2: number) => ((a2 - a1 + 540) % 360) - 180;
/** 以 o 为顶点、两条边方向 d1、d2 之间的小弧（半径 r 像素）：路径、扇形、中线方向、角度大小。 */
const wedge = (o: P, d1: number, d2: number, r: number) => {
  const d = diffDeg(d1, d2);
  const p1 = at(o, d1, r), p2 = at(o, d1 + d, r);
  const arc = `M${f1(p1.x)} ${f1(p1.y)}A${r} ${r} 0 0 ${d >= 0 ? 0 : 1} ${f1(p2.x)} ${f1(p2.y)}`;
  return { arc, sec: `M${f1(o.x)} ${f1(o.y)}L${arc.slice(1)}Z`, mid: d1 + d / 2, len: Math.abs(d) };
};
/** 三角形 pqr 在 p 处的内角（度）。 */
const angleAt = (p: P, q: P, r: P) => wedge(p, dirTo(p, q), dirTo(p, r), 10).len;
/** 三角形的外接圆：圆心和半径（像素）；三点共线时返回 null。 */
const circum = (p: P, q: P, r: P) => {
  const d = 2 * (p.x * (q.y - r.y) + q.x * (r.y - p.y) + r.x * (p.y - q.y));
  if (Math.abs(d) < 1e-6) return null;
  const p2 = p.x * p.x + p.y * p.y, q2 = q.x * q.x + q.y * q.y, r2 = r.x * r.x + r.y * r.y;
  const x = (p2 * (q.y - r.y) + q2 * (r.y - p.y) + r2 * (p.y - q.y)) / d;
  const y = (p2 * (r.x - q.x) + q2 * (p.x - r.x) + r2 * (q.x - p.x)) / d;
  return { x, y, r: Math.hypot(p.x - x, p.y - y) };
};
/** 边 pq 的中点、垂直于它且背离 centroid 的单位向量：把标签放到三角形外面。 */
const outward = (p: P, q: P, centroid: P) => {
  const m = mid(p, q), dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
  let nx = -dy / l, ny = dx / l;
  if (nx * (centroid.x - m.x) + ny * (centroid.y - m.y) > 0) { nx = -nx; ny = -ny; }
  return { m, nx, ny };
};
/** 顶点 p 处、指向三角形内部的角平分线方向（单位向量）。 */
const inward = (p: P, q: P, r: P) => {
  const l1 = dist(p, q) || 1, l2 = dist(p, r) || 1;
  const ux = (q.x - p.x) / l1 + (r.x - p.x) / l2, uy = (q.y - p.y) / l1 + (r.y - p.y) / l2, l = Math.hypot(ux, uy) || 1;
  return { x: ux / l, y: uy / l };
};

type Ssa = {
  h: number; sinA: number; cosA: number; // b·sinA、sinA、cosA
  c1: number; c2: number; // 圆弧与射线 AB 的交点到 A 的距离：c1 远（∠B 锐角或直角），c2 近（∠B 钝角）；≤ 0 表示不在射线上
  count: Count; sinB: number; B1: number; B2: number; row: number; tangent: boolean;
};
/** 已知 a、b 和 ∠A（SSA），用「以 C 为圆心、a 为半径的圆弧与射线 AB 相交」求交点个数。 */
const solveSsa = (a: number, b: number, A: number): Ssa => {
  const sinA = Math.sin(rad(A)), cosA = Math.cos(rad(A));
  const h = b * sinA;
  const tangent = Math.abs(a - h) < 1e-9;
  const disc = tangent ? 0 : a * a - h * h; // 圆心 C 到射线 AB 的距离是 h：a < h 时圆弧够不到射线
  const root = disc > 0 ? Math.sqrt(disc) : 0;
  const c1 = disc < 0 ? 0 : b * cosA + root;
  const c2 = root > 1e-9 ? b * cosA - root : 0; // 相切时两个根重合，只算 1 个交点
  const count = ((c1 > 1e-6 ? 1 : 0) + (c2 > 1e-6 ? 1 : 0)) as Count;
  const sinB = h / a;
  const B1 = degOf(Math.asin(Math.min(1, sinB)));
  const row = A < 90 ? (a < h - 1e-9 ? 0 : tangent ? 1 : a < b - 1e-9 ? 2 : 3) : a <= b + 1e-9 ? 0 : 1;
  return { h, sinA, cosA, c1, c2, count, sinB, B1, B2: 180 - B1, row, tangent };
};
/** 模式二里一个三角形的全部量：边长按 U2 换算成单位，k = 2R。 */
const measure = (p: P, q: P, r: P) => {
  const cc = circum(p, q, r);
  const a = dist(q, r) / U2, b = dist(r, p) / U2, c = dist(p, q) / U2;
  const A = angleAt(p, q, r), B = angleAt(q, r, p), C = angleAt(r, p, q);
  const k = cc ? (2 * cc.r) / U2 : NaN;
  return { a, b, c, A, B, C, cc, k, R: k / 2, ka: a / Math.sin(rad(A)), kb: b / Math.sin(rad(B)), kc: c / Math.sin(rad(C)) };
};
const COUNT_WORD: Record<Count, string> = { 0: '无解', 1: '一解', 2: '两解' };
const COUNT_COLOR: Record<Count, string> = { 0: RED, 1: GREEN, 2: VIOLET };

export default function Solvetri() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('ssa');
  // —— 模式一：解的个数 ——
  const [a, setA] = useState(3);
  const [b, setB] = useState(4);
  const [angA, setAngA] = useState(30);
  const [trapSsa, setTrapSsa] = useState(false);
  const [sweep, setSweep] = useState(false);
  // —— 模式二：正弦定理与外接圆 ——
  const [pa, setPa] = useState<P>({ x: 120, y: 330 });
  const [pb, setPb] = useState<P>({ x: 400, y: 330 });
  const [pc, setPc] = useState<P>({ x: 230, y: 110 });
  const [bis, setBis] = useState(true);
  const [recs, setRecs] = useState<Rec[]>([]);
  // —— 模式三：余弦定理 ——
  const [ca, setCa] = useState(3);
  const [cb, setCb] = useState(5);
  const [angC, setAngC] = useState(120);
  const [cs, setCs] = useState(7);
  const [dir, setDir] = useState<Dir>('sas');
  const [trapCos, setTrapCos] = useState(false);
  const [guess, setGuess] = useState('');
  const [shown, setShown] = useState(false);
  const [verdict, setVerdict] = useState<'right' | 'wrong' | null>(null);
  const [sweepC, setSweepC] = useState(false);
  const phase = useRef(0);
  const phaseC = useRef(0);
  const lastCount = useRef(-1);
  const lastRel = useRef(9);
  const seen = useState(() => new Set<number>())[0];
  const { tasks, complete } = useTasks('solvetri', [
    '在「解的个数」里亲手调出无解、一解、两解三种情况',
    '拖动顶点改变三角形，记下 3 组数据，验证 a/sinA = 2R',
    '用余弦定理算出第三边 c，在图上核对',
    '算出练一练里的答案',
  ]);

  /* ================= 模式一：解的个数 ================= */
  const ssa = solveSsa(a, b, angA);
  /** 改 a、b、∠A。靠近临界值 b·sinA 时把 a 吸过去，方便看清「相切」；byHand 才是学生亲手调的。 */
  const applySsa = (na: number, nb: number, nA: number, byHand: boolean) => {
    const h = nb * Math.sin(rad(nA));
    const va = Math.abs(na - h) <= 0.26 ? h : na;
    setA(va); setB(nb); setAngA(nA);
    if (!byHand) return;
    const s = solveSsa(va, nb, nA);
    if (!seen.has(s.count)) { seen.add(s.count); sfx.pop(); }
    if (seen.size >= 3) complete(0);
  };
  const presetSsa = (na: number, nb: number, nA: number) => { sfx.tap(); setSweep(false); applySsa(na, nb, nA, false); };
  const ssaRef = useRef({ b, angA });
  ssaRef.current = { b, angA };
  useRaf(sweep, (dt) => {
    phase.current = Math.min(1, phase.current + dt * 0.11);
    const { b: nb, angA: nA } = ssaRef.current;
    const raw = 1 + 5 * phase.current, h = nb * Math.sin(rad(nA));
    const na = Math.abs(raw - h) <= 0.26 ? h : raw;
    const s = solveSsa(na, nb, nA);
    if (s.count !== lastCount.current) { lastCount.current = s.count; sfx.tick(s.count / 2); }
    setA(na);
    if (phase.current >= 1) { setSweep(false); sfx.ding(); }
  });
  const toggleSweep = () => {
    sfx.tap();
    if (sweep) { setSweep(false); return; }
    phase.current = (a - 1) / 5; lastCount.current = -1; setSweep(true);
  };
  /** 拖 C：改 b；拖圆弧与 AC 的交点：改 a；拖 ∠A 的终边：改 ∠A。 */
  const grabSsa = (which: 'b' | 'a' | 'A') => (e: React.PointerEvent) => {
    sfx.tap(); setSweep(false);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      if (which === 'b') {
        const nb = clamp(Math.round((p.x - AX) / U / 0.5) * 0.5, 2, 5);
        if (nb !== b) applySsa(a, nb, angA, true);
      } else if (which === 'a') {
        const na = clamp(Math.round(((p.x - AX) / U - b) / 0.5) * 0.5, 1, 6);
        if (na !== a) applySsa(na, b, angA, true);
      } else {
        const nA = clamp(Math.round(degOf(Math.atan2(AY - p.y, p.x - AX)) / 5) * 5, 10, 150);
        if (nA !== angA) applySsa(a, b, nA, true);
      }
    });
  };

  type Row = { t: string; c?: string; b?: boolean };
  /** 右侧的信息卡：白底、描边，每行一句话。 */
  const InfoCard = ({ x, y, w, rows, title, stroke = INK }: { x: number; y: number; w: number; rows: Row[]; title?: string; stroke?: string }) => (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect width={w} height={(title ? 28 : 10) + rows.length * 21 + 4} rx="5" fill="#fff" fillOpacity="0.96" stroke={stroke} strokeWidth="2.5" />
      {title && <text x="12" y="20" fontSize="12.5" fontWeight="700" fill="#6B6874">{title}</text>}
      {rows.map((r, i) => <text key={i} x="12" y={(title ? 42 : 24) + i * 21} fontSize="13" fontWeight={r.b ? 700 : 500} fill={r.c ?? INK}>{r.t}</text>)}
    </g>
  );

  const ssaRows: Row[] = [
    { t: `已知：a = ${n2(a)}，b = ${n2(b)}，∠A = ${angA}°`, b: true },
    { t: `b·sinA = ${n2(b)} × ${n2(ssa.sinA)} = ${n2(ssa.h)}` },
    { t: `圆弧与射线 AB 有 ${ssa.count} 个交点 → ${COUNT_WORD[ssa.count]}`, c: COUNT_COLOR[ssa.count], b: true },
  ];
  const tableRows: Row[] = (angA < 90
    ? [`a ＜ b·sinA = ${n2(ssa.h)} → 无解`, `a = b·sinA = ${n2(ssa.h)} → 一解（∠B = 90°）`, 'b·sinA ＜ a ＜ b → 两解', 'a ≥ b → 一解']
    : ['a ≤ b → 无解', 'a ＞ b → 一解']
  ).map((t, i) => (i === ssa.row ? { t: `▶ ${t}`, c: COUNT_COLOR[ssa.count], b: true } : { t: `　${t}` }));
  const sinBRows: Row[] = (() => {
    const head = { t: '正弦定理求 B：sinB = b·sinA ÷ a' };
    const sub = { t: `= ${n2(b)} × ${n2(ssa.sinA)} ÷ ${n2(a)} = ${n2(ssa.sinB, 3)}` };
    if (ssa.count === 0) return [head, sub, { t: 'sinB ＞ 1：没有这样的角 B', c: RED, b: true }, { t: '圆弧离射线 AB 还差一段，够不到' }, { t: '调大 a，或调小 b、∠A 试试' }];
    const eq = Math.abs(a - b) < 1e-9;
    if (ssa.count === 1) return [
      head, sub,
      { t: `B = ${d1(ssa.B1)}${ssa.tangent ? '（直角）' : ''}`, b: true, c: GREEN },
      ssa.tangent ? { t: 'a = b·sinA：圆弧与射线 AB 相切' }
        : eq ? { t: 'B₂ = 180° − A：三点共线，舍去' }
          : { t: `B₂ = ${d1(ssa.B2)}：A + B₂ = ${d1(angA + ssa.B2)} ＞ 180°，舍去` },
      ssa.tangent ? { t: 'a 正好是点 C 到射线 AB 的距离' } : eq ? { t: '大边对大角：a = b → A = B' } : { t: '大边对大角：a ＞ b → A ＞ B' },
      { t: `检验：A + B = ${d1(angA + ssa.B1)} ＜ 180° ✔` },
    ];
    return [
      head, sub,
      { t: `B₁ = ${d1(ssa.B1)}，B₂ = 180° − ${d1(ssa.B1)} = ${d1(ssa.B2)}`, b: true, c: VIOLET },
      { t: 'B₁ + B₂ = 180°（同一个正弦值的两个角）' },
      { t: `A + B₁ = ${d1(angA + ssa.B1)}，A + B₂ = ${d1(angA + ssa.B2)} ＜ 180°` },
      { t: '大边对大角：b ＞ a → B ＞ A，两个都成立' },
    ];
  })();
  const trapRows: Row[] = trapSsa && ssa.count === 2 ? [
    { t: `陷阱：只取锐角 B = ${d1(ssa.B1)}`, c: RED, b: true },
    { t: `漏掉了 B₂ = ${d1(ssa.B2)} 的那一个三角形` },
  ] : [];

  const ssaStage = (() => {
    const pA: P = { x: AX, y: AY }, pC: P = { x: PX(b), y: AY };
    const onRay = (c: number): P => ({ x: PX(c * ssa.cosA), y: PY(c * ssa.sinA) });
    const L = b + a + 0.6;
    const rayB = onRay(L);
    const handle = { x: PX(b + a), y: AY };
    const sol = ssa.count === 0 ? [] : ssa.count === 1
      ? [{ c: ssa.c1, name: 'B₁', color: BLUE }]
      : [{ c: ssa.c1, name: 'B₁', color: BLUE }, { c: ssa.c2, name: 'B₂', color: ORANGE }];
    const drawn = trapSsa && ssa.count === 2 ? sol.slice(0, 1) : sol; // 陷阱：只画锐角那个三角形
    const ang = wedge(pA, 0, angA, 26);
    const angLabel = at(pA, angA / 2, 46), angHandle = at(pA, angA, 52);
    const vertexLabel = (c: number, name: string, color: string) => {
      const p = onRay(c), v = inward(p, pA, pC);
      return <text x={p.x - v.x * 26} y={p.y - v.y * 26 + 5} fontSize="14" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{name}</text>;
    };
    const sideLabel = (c: number, name: string, flip: boolean) => {
      const o = outward(pA, onRay(c), pC), k = flip ? -15 : 15;
      return <text x={o.m.x + o.nx * k} y={o.m.y + o.ny * k + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={flip ? ORANGE : BLUE} {...halo}>{`${name} = ${n2(c)}`}</text>;
    };
    return (
      <g>
        {/* ∠A 的两条射线 */}
        <g clipPath="url(#solvetri-clip)">
          <line x1={AX} y1={AY} x2={PX(L)} y2={AY} stroke={INK} strokeWidth="2" strokeDasharray="6 5" opacity="0.45" />
          <line x1={AX} y1={AY} x2={rayB.x} y2={rayB.y} stroke={INK} strokeWidth="2" strokeDasharray="6 5" opacity="0.45" />
        </g>
        {/* 以 C 为圆心、a 为半径的圆弧 */}
        <circle cx={pC.x} cy={pC.y} r={a * U} fill={GREEN} fillOpacity="0.05" stroke={GREEN} strokeWidth="2.5" />
        {drawn.map((s) => { const p = onRay(s.c); return <polygon key={`f${s.name}`} points={`${pA.x},${pA.y} ${pC.x},${pC.y} ${p.x},${p.y}`} fill={s.color} fillOpacity={s.name === 'B₂' ? 0.22 : 0.1} />; })}
        <line x1={pC.x} y1={pC.y} x2={handle.x} y2={handle.y} stroke={GREEN} strokeWidth="4" strokeLinecap="round" />
        <line x1={pA.x} y1={pA.y} x2={pC.x} y2={pC.y} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
        {drawn.map((s) => { const p = onRay(s.c); return <line key={`e${s.name}`} x1={pA.x} y1={pA.y} x2={p.x} y2={p.y} stroke={s.color} strokeWidth="3.5" strokeLinecap="round" />; })}
        <path d={ang.sec} fill={VIOLET} fillOpacity="0.28" stroke={VIOLET} strokeWidth="2" />
        <text x={angLabel.x} y={angLabel.y + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>{`${angA}°`}</text>
        {ssa.count === 0 && <text x={pC.x} y={pC.y - a * U - 8} fontSize="13" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>圆弧够不到射线 AB</text>}
        <circle cx={pA.x} cy={pA.y} r="5" fill={INK} />
        <text x={AX - 14} y={AY + 18} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>A</text>
        <text x={pC.x - 5} y={pC.y - 10} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>C</text>
        <text x={PX(b / 2)} y={AY + 19} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>{`b = ${n2(b)}`}</text>
        <text x={PX(b + a / 2)} y={AY + 19} fontSize="13" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>{`a = ${n2(a)}`}</text>
        {drawn.map((s, i) => { const p = onRay(s.c); return <g key={`v${s.name}`}><circle cx={p.x} cy={p.y} r="7" fill="#fff" stroke={s.color} strokeWidth="3" />{vertexLabel(s.c, s.name, s.color)}{sideLabel(s.c, s.name === 'B₁' ? 'c₁' : 'c₂', i === 1)}</g>; })}
        {trapSsa && ssa.count === 2 && <circle cx={onRay(ssa.c2).x} cy={onRay(ssa.c2).y} r="8" fill="none" stroke={RED} strokeWidth="2.5" strokeDasharray="3 3" />}
        {/* 三个可以拖的地方：C（改 b）、圆弧与 AC 的交点（改 a）、∠A 的终边（改 ∠A） */}
        <g className="handle" onPointerDown={grabSsa('b')}><circle cx={pC.x} cy={pC.y} r="22" fill="transparent" /><circle cx={pC.x} cy={pC.y} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" /></g>
        <g className="handle" onPointerDown={grabSsa('a')}><circle cx={handle.x} cy={handle.y} r="22" fill="transparent" /><circle cx={handle.x} cy={handle.y} r="8" fill={GREEN} stroke={INK} strokeWidth="3" /></g>
        <g className="handle" onPointerDown={grabSsa('A')}><circle cx={angHandle.x} cy={angHandle.y} r="22" fill="transparent" /><circle cx={angHandle.x} cy={angHandle.y} r="7" fill={VIOLET} stroke={INK} strokeWidth="3" /></g>
        {/* 右侧：已知量 + 判定表 + 正弦定理求 B */}
        <g transform="translate(520 12)" pointerEvents="none">
          <rect width="288" height="96" rx="5" fill="#fff" fillOpacity="0.96" stroke={INK} strokeWidth="2.5" />
          {ssaRows.map((r, i) => <text key={i} x="12" y={24 + i * 21} fontSize="13" fontWeight={r.b ? 700 : 500} fill={r.c ?? INK}>{r.t}</text>)}
          <text x="12" y="88" fontSize="12" fontWeight="700" fill="#6B6874">已调出</text>
          {([0, 1, 2] as Count[]).map((k, i) => (
            <g key={k} transform={`translate(${52 + i * 76} 74)`}>
              <rect width="68" height="18" rx="3" fill={seen.has(k) ? COUNT_COLOR[k] : '#fff'} fillOpacity={seen.has(k) ? 0.16 : 1} stroke={seen.has(k) ? COUNT_COLOR[k] : '#C9C7D0'} strokeWidth="1.5" />
              <text x="34" y="13.5" fontSize="12" fontWeight="700" textAnchor="middle" fill={seen.has(k) ? COUNT_COLOR[k] : '#9A97A6'}>{seen.has(k) ? '✔ ' : ''}{COUNT_WORD[k]}</text>
            </g>
          ))}
        </g>
        <InfoCard x={520} y={116} w={288} title={angA < 90 ? `∠A 锐角：比 a、b·sinA = ${n2(ssa.h)}、b = ${n2(b)}` : `∠A ${angA === 90 ? '直角' : '钝角'}：比 a、b = ${n2(b)}`} rows={tableRows} />
        <InfoCard x={520} y={240} w={288} rows={sinBRows} />
        {trapRows.length > 0 && <InfoCard x={520} y={388} w={288} rows={trapRows} stroke={RED} />}
      </g>
    );
  })();

  /* ================= 模式二：正弦定理与外接圆 ================= */
  const [warn, setWarn] = useState('');
  const t = measure(pa, pb, pc);
  /** 拖动时不让三角形变得太扁或太小：每条边 ≥ 70 像素，每个角 ≥ 8°。 */
  const okTri = (p: P, q: P, r: P) => dist(p, q) >= 70 && dist(q, r) >= 70 && dist(r, p) >= 70 && angleAt(p, q, r) >= 8 && angleAt(q, r, p) >= 8 && angleAt(r, p, q) >= 8;
  const grabTri = (which: 'a' | 'b' | 'c') => (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const np = { x: clamp(Math.round(p.x / 4) * 4, 28, 478), y: clamp(Math.round(p.y / 4) * 4, 28, 432) };
      const A0 = which === 'a' ? np : pa, B0 = which === 'b' ? np : pb, C0 = which === 'c' ? np : pc;
      if (!okTri(A0, B0, C0)) return;
      if (which === 'a') setPa(np); else if (which === 'b') setPb(np); else setPc(np);
    });
  };
  const presetTri = (p: P, q: P, r: P) => { sfx.tap(); setWarn(''); setPa(p); setPb(q); setPc(r); };
  const record = () => {
    const last = recs[recs.length - 1];
    if (last && Math.abs(last.R2 - t.k) < 1e-6 && Math.abs(last.a - t.a) < 1e-6) { sfx.fail(); setWarn('这一组和上一组一模一样：先拖动顶点换个形状，再记。'); return; }
    const next = [...recs, { a: t.a, A: t.A, k: t.ka, R2: t.k }].slice(-3);
    setRecs(next); setWarn(''); sfx.pop();
    const ks = next.map((r) => r.R2).sort((x, y) => x - y);
    if (next.length >= 3 && ks[1] - ks[0] >= 0.2 && ks[2] - ks[1] >= 0.2) complete(1);
  };
  const inTri = (p: P, a: P, b: P, c: P) => {
    const cr = (o: P, q: P, r: P) => (q.x - o.x) * (r.y - o.y) - (q.y - o.y) * (r.x - o.x);
    const d1 = cr(a, b, p), d2 = cr(b, c, p), d3 = cr(c, a, p);
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
  };
  const sides = [
    { s: 'a', len: t.a, ang: 'A', deg: t.A, k: t.ka, sin: Math.sin(rad(t.A)), color: ORANGE },
    { s: 'b', len: t.b, ang: 'B', deg: t.B, k: t.kb, sin: Math.sin(rad(t.B)), color: BLUE },
    { s: 'c', len: t.c, ang: 'C', deg: t.C, k: t.kc, sin: Math.sin(rad(t.C)), color: GREEN },
  ];
  const big = sides.reduce((m, x) => (x.len > m.len ? x : m));
  const right = sides.find((x) => Math.abs(x.deg - 90) < 0.05);
  const ccIn = t.cc ? inTri(t.cc, pa, pb, pc) : false;

  const sineStage = (() => {
    const cc = t.cc ?? { x: 0, y: 0, r: 0 };
    const cen = { x: (pa.x + pb.x + pc.x) / 3, y: (pa.y + pb.y + pc.y) / 3 };
    const vert = (p: P, q: P, r: P, name: string, ang: number, color: string) => {
      const w = wedge(p, dirTo(p, q), dirTo(p, r), 24), v = inward(p, q, r);
      return (
        <g key={name}>
          <path d={w.sec} fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2" />
          <text x={p.x + v.x * 42} y={p.y + v.y * 42 + 5} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{d1(ang)}</text>
          <text x={p.x - v.x * 22} y={p.y - v.y * 22 + 6} fontSize="16" fontWeight="900" textAnchor="middle" {...halo}>{name}</text>
        </g>
      );
    };
    const side = (p: P, q: P, name: string, len: number, color: string) => {
      const o = outward(p, q, cen);
      return <text key={name} x={o.m.x + o.nx * 16} y={o.m.y + o.ny * 16 + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{`${name} = ${n2(len)}`}</text>;
    };
    const rx = pa.x - cc.x, ry = pa.y - cc.y, rl = Math.hypot(rx, ry) || 1;
    return (
      <g>
        <g clipPath="url(#solvetri-clip)">
          <circle cx={cc.x} cy={cc.y} r={cc.r} fill={VIOLET} fillOpacity="0.05" stroke={VIOLET} strokeWidth="2.5" />
          {bis && [[pa, pb], [pb, pc]].map(([p, q], i) => {
            const m = mid(p, q), dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1, ux = -dy / l, uy = dx / l, e = cc.r + 24;
            return <line key={i} x1={m.x - ux * e} y1={m.y - uy * e} x2={m.x + ux * e} y2={m.y + uy * e} stroke="#9AA3B5" strokeWidth="1.5" strokeDasharray="5 5" />;
          })}
          <line x1={cc.x} y1={cc.y} x2={pa.x} y2={pa.y} stroke={VIOLET} strokeWidth="2" strokeDasharray="5 4" />
        </g>
        <polygon points={`${pa.x},${pa.y} ${pb.x},${pb.y} ${pc.x},${pc.y}`} fill={YELLOW} fillOpacity="0.3" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        {vert(pa, pb, pc, 'A', t.A, ORANGE)}
        {vert(pb, pc, pa, 'B', t.B, BLUE)}
        {vert(pc, pa, pb, 'C', t.C, GREEN)}
        {side(pb, pc, 'a', t.a, ORANGE)}
        {side(pc, pa, 'b', t.b, BLUE)}
        {side(pa, pb, 'c', t.c, GREEN)}
        <circle cx={cc.x} cy={cc.y} r="4.5" fill={VIOLET} stroke={INK} strokeWidth="2" />
        <text x={cc.x + 11} y={cc.y - 9} fontSize="14" fontWeight="900" fill={VIOLET} {...halo}>O</text>
        <text x={cc.x + rx * 0.55 - (ry / rl) * 12} y={cc.y + ry * 0.55 + (rx / rl) * 12 + 4} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>{`R = ${n2(t.R)}`}</text>
        {([['a', pa], ['b', pb], ['c', pc]] as const).map(([k, p]) => (
          <g key={k} className="handle" onPointerDown={grabTri(k)}>
            <circle cx={p.x} cy={p.y} r="22" fill="transparent" />
            <circle cx={p.x} cy={p.y} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
          </g>
        ))}
        {/* 右侧：四个相等的比 + 大边对大角 + 记录表 */}
        <g transform="translate(520 12)" pointerEvents="none">
          <rect width="288" height="162" rx="5" fill="#fff" fillOpacity="0.96" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="22" fontSize="12.5" fontWeight="700" fill="#6B6874">正弦定理：每条边 ÷ 它对角的正弦</text>
          {[...sides, { s: '2R', len: 0, ang: '', deg: 0, k: t.k, sin: 0, color: VIOLET }].map((r, i) => (
            <g key={r.s} transform={`translate(12 ${32 + i * 32})`}>
              <text x="0" y="13" fontSize="13" fontWeight="700" fill={r.color}>{r.s === '2R' ? `2R = 2 × ${n2(t.R)} = ${n2(t.k)}` : `${r.s}/sin${r.ang} = ${n2(r.len)} ÷ ${n2(r.sin, 3)} = ${n2(r.k)}`}</text>
              <rect x="0" y="18" width={Math.min(264, r.k * 30)} height="7" rx="2" fill={r.color} />
            </g>
          ))}
        </g>
        <InfoCard x={520} y={182} w={288} rows={[
          { t: `大边对大角：${big.s} = ${n2(big.len)} 最大 ↔ ${big.ang} = ${d1(big.deg)}`, b: true },
          { t: `边角互化：${big.s} = 2R·sin${big.ang}` },
          { t: `= ${n2(t.k)} × ${n2(big.sin, 3)} = ${n2(big.len)}` },
          right ? { t: `∠${right.ang} = 90°：斜边 ${right.s} = 2R（直径）`, c: VIOLET, b: true } : { t: `外接圆半径 R = ${n2(t.R)}，圆心 O 在三角形${ccIn ? '内部' : '外部'}` },
        ]} />
        <g transform="translate(520 288)" pointerEvents="none">
          <rect width="288" height="118" rx="5" fill="#fff" fillOpacity="0.96" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="21" fontSize="12.5" fontWeight="700" fill="#6B6874">记录表：换 3 个形状，记下 a/sinA 和 2R</text>
          {['a', '∠A', 'a/sinA', '2R'].map((h, i) => <text key={h} x={[14, 82, 150, 230][i]} y="43" fontSize="12.5" fontWeight="700" fill="#6B6874">{h}</text>)}
          <line x1="12" x2="276" y1="49" y2="49" stroke="#C9C7D0" strokeWidth="1.5" />
          {[0, 1, 2].map((i) => {
            const r = recs[i];
            return r ? (
              <text key={i} x="14" y={68 + i * 21} fontSize="13" fontWeight="700" fontFamily="var(--num)">
                <tspan x="14">{n2(r.a)}</tspan><tspan x="82">{d1(r.A)}</tspan><tspan x="150" fill={ORANGE}>{n2(r.k)}</tspan><tspan x="230" fill={VIOLET}>{n2(r.R2)}</tspan>
              </text>
            ) : <text key={i} x="14" y={68 + i * 21} fontSize="13" fill="#C9C7D0">第 {i + 1} 组：还没有记</text>;
          })}
        </g>
        <text x="532" y="428" fontSize="12.5" fontWeight="700" fill={tasks[1].done ? GREEN : '#6B6874'} pointerEvents="none">{tasks[1].done ? '✔ 三组形状不同，每一组里 a/sinA 都等于 2R' : '拖动顶点换形状 → 点「记下这组数据」'}</text>
      </g>
    );
  })();

  /* ================= 模式三：余弦定理 ================= */
  const sssOk = ca + cb > cs + 1e-9 && ca + cs > cb + 1e-9 && cb + cs > ca + 1e-9;
  const ok = dir === 'sas' || sssOk; // 现在的三条边能不能组成三角形
  const sssCos = sssOk ? clamp((ca * ca + cb * cb - cs * cs) / (2 * ca * cb), -1, 1) : NaN;
  const Cnow = dir === 'sas' ? angC : sssOk ? degOf(Math.acos(sssCos)) : NaN;
  const cr = rad(Cnow), cosC = ok ? Math.cos(cr) : NaN, sinC = ok ? Math.sin(cr) : NaN;
  const cNow = dir === 'sas' ? Math.sqrt(Math.max(0, ca * ca + cb * cb - 2 * ca * cb * Math.cos(cr))) : cs;
  const c2 = ca * ca + cb * cb - 2 * ca * cb * cosC; // 余弦定理算出的 c²
  const proj = ca * cosC, hgt = ca * sinC; // 垂足 D 的位置 CD = a·cosC（带符号）、高 BD = a·sinC
  const area = 0.5 * ca * cb * sinC;
  const Adeg = ok ? degOf(Math.acos(clamp((cb * cb + cNow * cNow - ca * ca) / (2 * cb * cNow), -1, 1))) : NaN;
  const cWrong2 = ca * ca + cb * cb - 2 * ca * cb * Math.cos(rad(Adeg)); // 陷阱：把 ∠A 当成 a、b 的夹角
  const maskC = dir === 'sas' && !shown; // 还没自己算过：先把 c 的数值藏起来
  const rel = !ok ? -2 : Cnow < 90 - 1e-9 ? -1 : Cnow > 90 + 1e-9 ? 1 : 0;
  const relColor = rel === 0 ? GREEN : rel < 0 ? BLUE : ORANGE;
  const sum2 = n2(ca * ca + cb * cb, 0);
  const relShort = !ok ? '构不成三角形' : rel === 0 ? `∠C = 90°：c² = a² + b² = ${sum2}` : rel < 0 ? `∠C 锐角：c² ＜ a² + b² = ${sum2}` : `∠C 钝角：c² ＞ a² + b² = ${sum2}`;
  const relLong = !ok ? '' : rel === 0
    ? `∠C = 90°：c² = a² + b² = ${sum2}，−2ab·cosC = 0（勾股定理）`
    : rel < 0
      ? `∠C = ${d1(Cnow)} 是锐角：c² ${maskC ? '' : `= ${n2(c2, 0)} `}＜ a² + b² = ${sum2}（少掉 2ab·cosC = ${n2(2 * ca * cb * cosC)}）`
      : `∠C = ${d1(Cnow)} 是钝角：c² ${maskC ? '' : `= ${n2(c2, 0)} `}＞ a² + b² = ${sum2}（多出 −2ab·cosC = ${n2(-2 * ca * cb * cosC)}）`;
  /** 改了两边夹角这一组数据：之前算的 c 作废，重新算。 */
  const setSas = (na: number, nb: number, nC: number) => { setSweepC(false); setCa(na); setCb(nb); setAngC(nC); setShown(false); setVerdict(null); setGuess(''); };
  const setSss = (na: number, nb: number, nc: number) => { setCa(na); setCb(nb); setCs(nc); };
  const switchDir = (d: Dir) => {
    sfx.tap(); setSweepC(false);
    if (d === dir) return;
    if (d === 'sss') setCs(Math.round(cNow * 2) / 2); else setAngC(clamp(Math.round(Cnow / 5) * 5, 20, 160));
    setDir(d); setShown(false); setVerdict(null); setGuess('');
  };
  const checkC = () => {
    const v = Number(guess.replace(/[，,\s]/g, ''));
    setShown(true);
    if (guess.trim() !== '' && Number.isFinite(v) && Math.abs(v - cNow) <= Math.max(0.02 * cNow, 0.01)) { setVerdict('right'); sfx.success(); complete(2); }
    else { setVerdict('wrong'); sfx.fail(); }
  };
  const cosRef = useRef({ dir, ca, cb, angC });
  cosRef.current = { dir, ca, cb, angC };
  useRaf(sweepC, (dt) => {
    const c = cosRef.current;
    if (c.dir !== 'sas') { setSweepC(false); return; }
    phaseC.current += dt * 16; // 每秒 16°，每 5° 停一下
    let nc = Math.round(phaseC.current / 5) * 5;
    if (nc >= 160) { nc = 160; setSweepC(false); sfx.ding(); }
    if (nc !== c.angC) {
      const r = nc < 90 ? -1 : nc > 90 ? 1 : 0;
      if (r !== lastRel.current) { lastRel.current = r; sfx.tick((r + 1) / 2); }
      setAngC(nc); setShown(false); setVerdict(null); setGuess('');
    }
  });
  const toggleSweepC = () => {
    sfx.tap();
    if (sweepC) { setSweepC(false); return; }
    phaseC.current = angC >= 150 ? 20 : angC; lastRel.current = 9; setSweepC(true);
  };
  /** 拖 A：改 b；拖 B：改 a 和 ∠C（两边夹角模式）或只改 c（三边模式）。 */
  const grabA = (e: React.PointerEvent) => {
    sfx.tap(); setSweepC(false);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const nb = clamp(Math.round((p.x - CX3) / U3 / 0.5) * 0.5, 1, 5);
      if (nb !== cb) { if (dir === 'sas') setSas(ca, nb, angC); else setSss(ca, nb, cs); }
    });
  };
  const grabB = (e: React.PointerEvent) => {
    sfx.tap(); setSweepC(false);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      if (dir === 'sas') {
        const dx = (p.x - CX3) / U3, dy = (CY3 - p.y) / U3;
        const na = clamp(Math.round(Math.hypot(dx, dy) / 0.5) * 0.5, 1, 5);
        const nC = clamp(Math.round(degOf(Math.atan2(dy, dx)) / 5) * 5, 20, 160);
        if (na !== ca || nC !== angC) setSas(na, cb, nC);
      } else {
        const nc = clamp(Math.round(Math.hypot(p.x - (CX3 + cb * U3), p.y - CY3) / U3 / 0.5) * 0.5, 0.5, 10);
        if (nc !== cs) setSss(ca, cb, nc);
      }
    });
  };

  const cosStage = (() => {
    const pC: P = { x: CX3, y: CY3 }, pA: P = { x: CX3 + cb * U3, y: CY3 };
    const pB: P = { x: CX3 + (ok ? proj : 0) * U3, y: CY3 - (ok ? hgt : 0) * U3 }, pD: P = { x: pB.x, y: CY3 };
    const cen: P = { x: (pC.x + pA.x + pB.x) / 3, y: (pC.y + pA.y + pB.y) / 3 };
    const ang = wedge(pC, 0, ok ? Cnow : 0, 26), angLabel = at(pC, (ok ? Cnow : 0) / 2, 48);
    const oa = outward(pC, pB, cen), oc = outward(pA, pB, cen);
    const trapA = wedge(pA, dirTo(pA, pC), dirTo(pA, pB), 22), trapLabel = at(pA, trapA.mid, 40);
    const left = pD.x < pC.x ? 9 : -9;
    const bars = [
      { name: 'a²', v: ca * ca, color: VIOLET, text: n2(ca * ca, 0), dashed: false },
      { name: 'b²', v: cb * cb, color: BLUE, text: n2(cb * cb, 0), dashed: false },
      { name: 'a² + b²', v: ca * ca + cb * cb, color: '#6B6874', text: sum2, dashed: false },
      { name: 'c²', v: ok ? c2 : 0, color: ORANGE, text: !ok ? '—' : maskC ? '？' : n2(c2, 0), dashed: maskC },
    ];
    return (
      <g>
        <g clipPath="url(#solvetri-fig)">
          <line x1="0" x2="500" y1={CY3} y2={CY3} stroke={INK} strokeWidth="1.5" strokeDasharray="6 5" opacity="0.35" />
          {dir === 'sss' && (
            <>
              <circle cx={pC.x} cy={pC.y} r={ca * U3} fill="none" stroke={GREEN} strokeWidth="2" strokeDasharray="7 5" />
              <circle cx={pA.x} cy={pA.y} r={cs * U3} fill="none" stroke={BLUE} strokeWidth="2" strokeDasharray="7 5" />
            </>
          )}
          <line x1={pC.x} y1={CY3} x2={pA.x} y2={CY3} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
          {ok && (
            <>
              <polygon points={`${pC.x},${pC.y} ${pA.x},${pA.y} ${pB.x},${pB.y}`} fill={YELLOW} fillOpacity="0.3" />
              {/* 作 BD ⊥ CA：把 c² 拆成 DA² + BD² */}
              <line x1={pB.x} y1={pB.y} x2={pD.x} y2={pD.y} stroke={GREEN} strokeWidth="2.5" strokeDasharray="5 4" />
              <path d={`M${pD.x + left} ${CY3}v-9h${-left}`} fill="none" stroke={GREEN} strokeWidth="2" />
              <line x1={pC.x} y1={CY3} x2={pD.x} y2={CY3} stroke={ORANGE} strokeWidth="5" strokeLinecap="round" />
              <line x1={pD.x} y1={CY3} x2={pA.x} y2={CY3} stroke={BLUE} strokeWidth="5" strokeLinecap="round" />
              <line x1={pC.x} y1={pC.y} x2={pB.x} y2={pB.y} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
              <line x1={pA.x} y1={pA.y} x2={pB.x} y2={pB.y} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
              <path d={ang.sec} fill={VIOLET} fillOpacity="0.28" stroke={VIOLET} strokeWidth="2" />
              {trapCos && <path d={trapA.sec} fill={RED} fillOpacity="0.35" stroke={RED} strokeWidth="2" />}
            </>
          )}
        </g>
        {ok && (
          <>
            <text x={angLabel.x} y={angLabel.y + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>{d1(Cnow)}</text>
            {trapCos && <text x={trapLabel.x} y={trapLabel.y + 5} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>{`∠A = ${d1(Adeg)}`}</text>}
            <text x={oa.m.x + oa.nx * 16} y={oa.m.y + oa.ny * 16 + 5} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>{`a = ${n2(ca)}`}</text>
            <text x={oc.m.x + oc.nx * 16} y={oc.m.y + oc.ny * 16 + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>{maskC ? 'c = ？' : `c = ${n2(cNow)}`}</text>
            <text x={pB.x} y={pB.y - 13} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>B</text>
            <circle cx={pD.x} cy={pD.y} r="4" fill={GREEN} stroke={INK} strokeWidth="2" />
            {Math.abs(pD.x - pC.x) >= 16 && Math.abs(pD.x - pA.x) >= 16 && <text x={pD.x} y={CY3 + 18} fontSize="14" fontWeight="900" textAnchor="middle" fill={GREEN} {...halo}>D</text>}
            <text x={clamp((pC.x + pD.x) / 2, 62, 440)} y={CY3 + 37} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>{`a·cosC = ${n2(proj)}`}</text>
            <text x={clamp((pD.x + pA.x) / 2, 72, 430)} y={CY3 + 55} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={BLUE} {...halo}>{`b − a·cosC = ${n2(cb - proj)}`}</text>
          </>
        )}
        {!ok && <text x="250" y="120" fontSize="15" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>两个圆弧碰不到：两边之和小于等于第三边</text>}
        <text x={pC.x - 4} y={CY3 + 18} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>C</text>
        <text x={pA.x + 3} y={CY3 + 18} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>A</text>
        {Math.abs(pD.x - (pC.x + pA.x) / 2) > 40 && <text x={(pC.x + pA.x) / 2} y={CY3 + 18} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>{`b = ${n2(cb)}`}</text>}
        <g className="handle" onPointerDown={grabA}><circle cx={pA.x} cy={pA.y} r="22" fill="transparent" /><circle cx={pA.x} cy={pA.y} r="8" fill="#fff" stroke={INK} strokeWidth="3" /></g>
        {ok && <g className="handle" onPointerDown={grabB}><circle cx={pB.x} cy={pB.y} r="22" fill="transparent" /><circle cx={pB.x} cy={pB.y} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" /></g>}
        {/* 左下：a²、b²、a² + b²、c² 的条形对比 */}
        <g transform="translate(10 336)" pointerEvents="none">
          {bars.map((r, i) => (
            <g key={r.name} transform={`translate(0 ${i * 22})`}>
              <text x="0" y="12" fontSize="12.5" fontWeight="700" fill={r.color}>{r.name}</text>
              <rect x="64" y="1" width={Math.max(2, r.v * 3)} height="14" rx="2" fill={r.color} fillOpacity={r.dashed ? 0.2 : 0.85} stroke={r.dashed ? r.color : 'none'} strokeWidth="1.5" strokeDasharray={r.dashed ? '4 3' : undefined} />
              <text x={70 + r.v * 3} y="12.5" fontSize="12.5" fontWeight="700" fill={r.color}>{r.text}</text>
            </g>
          ))}
          <text x="0" y="106" fontSize="12.5" fontWeight="700" fill={relColor}>{relLong}</text>
        </g>
        {/* 右侧：代入数字的余弦定理、投影解释、面积、反过来用 */}
        <InfoCard x={512} y={12} w={296} title={dir === 'sas' ? '余弦定理：已知两边和夹角求第三边' : '余弦定理：已知三边求夹角'} rows={!ok
          ? [{ t: `a = ${n2(ca)}，b = ${n2(cb)}，c = ${n2(cs)}`, b: true }, { t: `a + b = ${n2(ca + cb)} ≤ c = ${n2(cs)}`, c: RED, b: true }, { t: '构不成三角形', c: RED }]
          : dir === 'sas'
            ? [
              { t: 'c² = a² + b² − 2ab·cosC', b: true },
              { t: `= ${n2(ca * ca, 0)} + ${n2(cb * cb, 0)} − 2×${n2(ca)}×${n2(cb)}×(${n2(cosC)})` },
              { t: maskC ? '= ？　（自己算）' : `= ${n2(c2)}`, b: true, c: ORANGE },
              { t: maskC ? 'c = ？' : `c = √${n2(c2)} = ${n2(cNow)}`, b: true, c: ORANGE },
            ]
            : [
              { t: 'cosC = (a² + b² − c²) ÷ (2ab)', b: true },
              { t: `= (${n2(ca * ca, 0)} + ${n2(cb * cb, 0)} − ${n2(cs * cs, 0)}) ÷ (2×${n2(ca)}×${n2(cb)})` },
              { t: `= ${n2(sssCos)}`, b: true, c: ORANGE },
              { t: `∠C = ${d1(Cnow)}`, b: true, c: ORANGE },
            ]} />
        {ok && <InfoCard x={512} y={136} w={296} title="为什么有 −2ab·cosC：作 BD ⊥ CA" rows={[
          { t: `CD = a·cosC = ${n2(ca)} × (${n2(cosC)}) = ${n2(proj)}` },
          { t: `DA = b − a·cosC = ${n2(cb)} − (${n2(proj)}) = ${n2(cb - proj)}` },
          { t: `BD = a·sinC = ${n2(ca)} × ${n2(sinC)} = ${n2(hgt)}` },
          { t: maskC ? 'c² = DA² + BD² = ？' : `c² = DA² + BD² = ${n2((cb - proj) ** 2)} + ${n2(hgt ** 2)} = ${n2(c2)} ✔`, b: true },
        ]} />}
        {ok && <InfoCard x={512} y={260} w={296} title="面积、c² 与 a² + b² 的大小" rows={[
          { t: `S = ½ab·sinC = ½×${n2(ca)}×${n2(cb)}×${n2(sinC)} = ${n2(area)}`, b: true },
          { t: relShort, c: relColor, b: true },
        ]} />}
        {ok && (trapCos
          ? <InfoCard x={512} y={342} w={296} stroke={RED} title="陷阱：把 ∠A 当成 a、b 的夹角" rows={[
            { t: `∠A = ${d1(Adeg)} 是 b、c 的夹角，不是 a、b 的`, c: RED },
            { t: `错算：c² = a² + b² − 2ab·cosA = ${n2(cWrong2)}` },
            { t: `c = ${n2(Math.sqrt(cWrong2))}，和图上的 ${maskC ? '？' : n2(cNow)} 对不上`, c: RED, b: true },
          ]} />
          : <InfoCard x={512} y={342} w={296} title="反过来用：已知三边求角" rows={[
            { t: 'cosC = (a² + b² − c²) ÷ (2ab)' },
            { t: maskC ? '= ？' : `= (${n2(ca * ca, 0)} + ${n2(cb * cb, 0)} − ${n2(c2)}) ÷ ${n2(2 * ca * cb)} = ${n2(cosC)}` },
            { t: `∠C = ${d1(Cnow)} ✔`, b: true },
          ]} />)}
      </g>
    );
  })();

  /* ================= 讲解、实时数据、整体 ================= */
  const sinA = Math.sin(rad(angA));
  const ssaSay = sweep
    ? <>a 正在自己走：现在 a = {n2(a)}，圆弧和射线 AB 有 <b>{ssa.count} 个交点（{COUNT_WORD[ssa.count]}）</b>。盯住两个临界值 a = b·sinA = {n2(ssa.h)} 和 a = b = {n2(b)}。</>
    : trapSsa && ssa.count === 2
      ? <>陷阱演示：只取锐角 B = {d1(ssa.B1)}，图上就只剩 1 个三角形，<b>漏掉了 B₂ = {d1(ssa.B2)} 的那一个</b>。b·sinA ＜ a ＜ b 时两个三角形都成立：sinB = {n2(ssa.sinB, 3)} 对应 {d1(ssa.B1)} 和 {d1(ssa.B2)} 两个角。</>
      : ssa.count === 0
        ? <>圆弧（半径 a = {n2(a)}）离射线 AB 还差一截，够不到，所以<b>无解</b>。用正弦定理看：sinB = b·sinA ÷ a = {n2(ssa.sinB, 3)} ＞ 1，<b>没有这样的角 B</b>。{angA >= 90 ? '∠A 是直角或钝角时，a ≤ b 就一定无解。' : ''}</>
        : ssa.tangent
          ? <>刚好够到！a = b·sinA = {n2(ssa.h)}，圆弧和射线 AB <b>相切</b>，只有 1 个交点，这时 ∠B = 90°。a 再大一点就变两解，再小一点就无解。</>
          : ssa.count === 2
            ? <>圆弧和射线 AB 有 <b>2 个交点</b>：B₁（∠B₁ = {d1(ssa.B1)}）和 B₂（∠B₂ = {d1(ssa.B2)}），B₁ + B₂ = 180°。sinB = {n2(ssa.sinB, 3)} 有一个锐角解和一个钝角解，<b>两个三角形都成立</b>。</>
            : angA >= 90
              ? <>∠A = {angA}° 是{angA === 90 ? '直角' : '钝角'}，射线 AB 背向点 C：只有 a ＞ b 才交得上。现在 a = {n2(a)} ＞ b = {n2(b)}，<b>一解</b>，∠B = {d1(ssa.B1)}。</>
              : Math.abs(a - b) < 1e-9
                ? <>a = b：圆弧正好过点 A，另一个交点落在 A 上（c = 0，构不成三角形），所以只有 <b>1 个交点</b>。a 再大一点仍然是 1 个。</>
                : <>a = {n2(a)} ＞ b = {n2(b)}，圆弧只和射线 AB 有 <b>1 个交点</b>。sinB = {n2(ssa.sinB, 3)} 虽然有两个角，但 B₂ = {d1(ssa.B2)} 时 A + B₂ = {d1(angA + ssa.B2)} ＞ 180°，<b>舍去</b>——这正是「大边对大角」：a ＞ b，所以 A ＞ B。</>;
  const sineSay = warn ? <>{warn}</>
    : tasks[1].done
      ? <>三组数据的形状不同（2R 分别是 {recs.map((r) => n2(r.R2)).join('、')}），但每一组里 a/sinA 都等于 2R。<b>正弦定理说的就是：边与它对角的正弦之比是常数 2R</b>，R 是外接圆半径。{right ? `直角三角形里斜边就是直径，所以 ${right.s} = 2R = ${n2(t.k)}。` : ''}</>
      : recs.length > 0
        ? <>已经记下 {recs.length} 组：a/sinA = {n2(t.ka)}，2R = {n2(t.k)}，<b>两个数相等</b>。再拖动顶点换个形状记一组，看形状变了以后这两个数还相不相等。</>
        : right
          ? <>∠{right.ang} = 90°：直角三角形的外接圆以斜边为直径，圆心 O 是斜边中点，<b>{right.s} = 2R = {n2(t.k)}</b>。</>
          : <>拖动 A、B、C 任意一个顶点：外接圆跟着变，但 <b>a/sinA = b/sinB = c/sinC = 2R = {n2(t.k)}</b> 始终成立（现在 a/sinA = {n2(t.a)} ÷ {n2(sinA, 3)} = {n2(t.ka)}）。点「记下这组数据」，换几个形状记 3 组再比。</>;
  const gv = Number(guess.replace(/[，,\s]/g, ''));
  const plusWrong = Math.sqrt(Math.max(0, ca * ca + cb * cb + 2 * ca * cb * cosC)); // 把 −2ab·cosC 的符号写反
  const wrongHint = !guess.trim() || !Number.isFinite(gv) ? '先在输入框里填上你算出的 c，再点「核对」。'
    : Math.abs(gv - Math.sqrt(cWrong2)) < 0.05 ? `你算的 ${n2(gv)} 正好是把 ∠A = ${d1(Adeg)} 当成了夹角：a、b 的夹角是 ∠C。`
      : Math.abs(gv - plusWrong) < 0.05 ? `你算的 ${n2(gv)} 是把 −2ab·cosC 的符号写反了：cosC = ${n2(cosC)}，所以 c² = a² + b² ${cosC < 0 ? '+' : '−'} ${n2(Math.abs(2 * ca * cb * cosC))}。`
        : `再检查一遍：c² = ${n2(ca * ca, 0)} + ${n2(cb * cb, 0)} − 2×${n2(ca)}×${n2(cb)}×(${n2(cosC)}) = ${n2(c2)}，再开平方得 c。`;
  const cosSay = !ok
    ? <>a + b = {n2(ca + cb)}，而 c = {n2(cs)}：两边之和小于等于第三边，两个圆弧碰不到，<b>构不成三角形</b>。把 c 调小，或把 a、b 调大。</>
    : trapCos
      ? <>陷阱演示：把 ∠A = {d1(Adeg)} 当成 a、b 的夹角，算出来 c = {n2(Math.sqrt(cWrong2))}（错）。<b>a 和 b 的夹角是 ∠C</b>；∠A 是 b 和 c 的夹角，对应的是 a² = b² + c² − 2bc·cosA。</>
      : sweepC
        ? <>∠C 正在自己走：盯住左下角的条形图。∠C 是锐角时 c² ＜ a² + b²，<b>∠C = 90° 时 c² = a² + b²（勾股定理）</b>，钝角时 c² ＞ a² + b²。</>
        : Math.abs(Cnow - 90) < 0.05
          ? <>∠C = 90° 时 cosC = 0，−2ab·cosC 这一项消失，余弦定理变成 <b>c² = a² + b² = {sum2}</b>：这就是勾股定理。垂足 D 和点 C 重合。</>
          : dir === 'sss'
            ? <>已知三边 a = {n2(ca)}、b = {n2(cb)}、c = {n2(cs)}：cosC = (a² + b² − c²) ÷ (2ab) = {n2(sssCos)}，所以 <b>∠C = {d1(Cnow)}</b>。图上两个圆弧的交点就是 B，量出来的角和算出来的一样。</>
            : verdict === 'right'
              ? <>对了！c² = {n2(ca * ca, 0)} + {n2(cb * cb, 0)} − 2×{n2(ca)}×{n2(cb)}×({n2(cosC)}) = {n2(c2)}，<b>c = {n2(cNow)}</b>，和图上量出来的一样。{rel > 0 ? '∠C 是钝角，cosC ＜ 0，所以 −2ab·cosC 是加正的。' : rel < 0 ? '∠C 是锐角，cosC ＞ 0，所以 c² 比 a² + b² 小。' : ''}</>
              : verdict === 'wrong'
                ? <>{wrongHint}</>
                : <>已知两边 a = {n2(ca)}、b = {n2(cb)} 和它们的夹角 ∠C = {angC}°。在下面自己算 c² = a² + b² − 2ab·cosC，再和图上比一比。{rel > 0 ? '∠C 是钝角，cosC ＜ 0，所以 −2ab·cosC 这一项是加正的。' : rel < 0 ? '∠C 是锐角，cosC ＞ 0，所以 c² 比 a² + b² 小。' : ''}</>;
  const say = mode === 'ssa' ? ssaSay : mode === 'sine' ? sineSay : cosSay;
  const mood = mode === 'ssa'
    ? (sweep ? 'think' : trapSsa && ssa.count === 2 ? 'oops' : ssa.count === 0 ? 'think' : ssa.tangent || ssa.count === 2 ? 'wow' : 'happy')
    : mode === 'sine'
      ? (tasks[1].done || right ? 'wow' : 'happy')
      : (!ok ? 'think' : trapCos || verdict === 'wrong' ? 'oops' : verdict === 'right' || Math.abs(Cnow - 90) < 0.05 ? 'wow' : 'happy');
  const items: [string, React.ReactNode][] = mode === 'ssa'
    ? [['a（圆弧半径）', n2(a)], ['b（AC）', n2(b)], ['∠A', `${angA}°`], ['解的个数', `${ssa.count} 个（${COUNT_WORD[ssa.count]}）`]]
    : mode === 'sine'
      ? [['a/sinA', n2(t.ka)], ['2R', n2(t.k)], ['外接圆半径 R', n2(t.R)], ['最大边 ↔ 最大角', `${big.s} = ${n2(big.len)} ↔ ${big.ang} = ${d1(big.deg)}`]]
      : [['a（CB）', n2(ca)], ['b（CA）', n2(cb)], ['∠C', ok ? d1(Cnow) : '—'], ['c（第三边）', !ok ? '—' : maskC ? '？自己算' : n2(cNow)]];

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="解三角形：解的个数、正弦定理与外接圆、余弦定理">
      <defs>
        <clipPath id="solvetri-clip"><rect width="506" height={H} /></clipPath>
        <clipPath id="solvetri-fig"><rect width="500" height="324" /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'ssa' ? ssaStage : mode === 'sine' ? sineStage : cosStage}
    </svg>
  );

  return (
    <ItemShell
      id="solvetri"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setSweep(false); setSweepC(false); setWarn(''); }} options={[['ssa', '解的个数'], ['sine', '正弦定理'], ['cosine', '余弦定理']]} />
          {mode === 'ssa' && (
            <>
              <Slider label="a（圆弧半径）" value={a} min={1} max={6} step={0.5} format={(v) => n2(v)} onChange={(v) => applySsa(v, b, angA, true)} color="var(--green)" />
              <Slider label="b（AC）" value={b} min={2} max={5} step={0.5} format={(v) => n2(v)} onChange={(v) => applySsa(a, v, angA, true)} color="var(--ink)" />
              <Slider label="∠A" value={angA} min={10} max={150} step={5} unit="°" onChange={(v) => applySsa(a, b, v, true)} color="var(--violet)" />
              <button type="button" className="btn sm sun" onClick={toggleSweep}>{sweep ? '暂停' : '让 a 自己走一遍'}</button>
              <button type="button" className={`btn sm ${trapSsa ? 'tomato' : ''}`} onClick={() => { sfx.tap(); setTrapSsa(!trapSsa); }}>陷阱：只取锐角 B</button>
              <div className="quick">
                <button type="button" onClick={() => presetSsa(1.5, 4, 30)}>无解</button>
                <button type="button" onClick={() => presetSsa(2, 4, 30)}>相切</button>
                <button type="button" onClick={() => presetSsa(3, 4, 30)}>两解</button>
                <button type="button" onClick={() => presetSsa(5, 4, 30)}>一解</button>
                <button type="button" onClick={() => presetSsa(3, 4, 120)}>∠A 钝角</button>
              </div>
            </>
          )}
          {mode === 'sine' && (
            <>
              <button type="button" className="btn sm sun" onClick={record}>记下这组数据{recs.length ? `（${recs.length}/3）` : ''}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setBis(!bis); }}>{bis ? '隐藏垂直平分线' : '显示垂直平分线'}</button>
              <div className="quick">
                <button type="button" onClick={() => presetTri({ x: 120, y: 330 }, { x: 400, y: 330 }, { x: 230, y: 110 })}>锐角三角形</button>
                <button type="button" onClick={() => presetTri({ x: 130, y: 310 }, { x: 410, y: 270 }, { x: 250, y: 150 })}>直角三角形</button>
                <button type="button" onClick={() => presetTri({ x: 110, y: 330 }, { x: 410, y: 330 }, { x: 250, y: 250 })}>钝角三角形</button>
              </div>
            </>
          )}
          {mode === 'cosine' && (
            <>
              <Seg value={dir} onChange={switchDir} options={[['sas', '两边夹角 → 第三边'], ['sss', '三边 → 夹角']]} />
              <Slider label="a（CB）" value={ca} min={1} max={5} step={0.5} format={(v) => n2(v)} onChange={(v) => (dir === 'sas' ? setSas(v, cb, angC) : setSss(v, cb, cs))} color="var(--ink)" />
              <Slider label="b（CA）" value={cb} min={1} max={5} step={0.5} format={(v) => n2(v)} onChange={(v) => (dir === 'sas' ? setSas(ca, v, angC) : setSss(ca, v, cs))} color="var(--ink)" />
              {dir === 'sas' ? (
                <>
                  <Slider label="∠C（夹角）" value={angC} min={20} max={160} step={5} unit="°" onChange={(v) => setSas(ca, cb, v)} color="var(--violet)" />
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 700 }}>
                    自己算 c =
                    <input className="input" inputMode="decimal" value={guess} style={{ width: 84 }} aria-label="自己算出的第三边 c" onChange={(e) => setGuess(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && checkC()} />
                  </span>
                  <button type="button" className="btn sm sun" onClick={checkC}>核对</button>
                  <button type="button" className="btn sm" onClick={toggleSweepC}>{sweepC ? '暂停' : '让 ∠C 自己走一遍'}</button>
                </>
              ) : (
                <Slider label="c（AB）" value={cs} min={0.5} max={10} step={0.5} format={(v) => n2(v)} onChange={(v) => setSss(ca, cb, v)} color="var(--orange)" />
              )}
              <button type="button" className={`btn sm ${trapCos ? 'tomato' : ''}`} onClick={() => { sfx.tap(); setTrapCos(!trapCos); }}>陷阱：用错夹角</button>
              <div className="quick">
                <button type="button" onClick={() => { sfx.tap(); if (dir === 'sas') setSas(3, 4, 90); else setSss(3, 4, 5); }}>3-4-5（直角）</button>
                <button type="button" onClick={() => { sfx.tap(); if (dir === 'sas') setSas(3, 5, 120); else setSss(3, 5, 7); }}>3、5、120°</button>
                <button type="button" onClick={() => { sfx.tap(); if (dir === 'sas') setSas(2, 3, 105); else setSss(2, 3, 4); }}>2、3、4（钝角）</button>
              </div>
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="（1）△ABC 中，∠A = 30°，b = 4，a = 3，这个三角形有几个解？（2）若 b = 3，c = 5，∠A = 120°，求 a。（3）求（2）中三角形的面积（保留两位小数）。"
          fields={[{ label: '（1）解的个数', answer: 2 }, { label: '（2）a', answer: 7 }, { label: '（3）面积 S', answer: 6.5, tol: 0.02 }]}
          hint="（1）b·sinA = 4 × sin30° = 2，看 a = 3 落在哪里。（2）a² = b² + c² − 2bc·cosA，cos120° = −0.5。（3）S = ½bc·sinA。"
          solution={<p>（1）b·sinA = 4 × 0.5 = 2，b·sinA ＜ a ＜ b（2 ＜ 3 ＜ 4），所以有两解。（2）a² = 3² + 5² − 2 × 3 × 5 × cos120° = 9 + 25 − 30 × (−0.5) = 49，所以 a = 7。（3）S = ½bc·sinA = ½ × 3 × 5 × sin120° = 7.5 × 0.866 ≈ 6.50。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
