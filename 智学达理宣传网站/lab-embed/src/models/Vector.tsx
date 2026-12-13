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
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));

// 坐标网格：1 个单位 40 像素，原点在 (240, 230)；终点只能落在 0.5 的格点上，范围 ±4
const U = 40, OX = 240, OY = 230, LIM = 4;
const PX = (x: number) => OX + U * x;
const PY = (y: number) => OY - U * y;
const GW = 486; // 网格区宽度；右侧 494 起是数据卡片
const CX = 494, CW = 314; // 卡片左上角 x 和宽度

type V = { x: number; y: number };
type Mode = 'add' | 'dot' | 'apply';
type Rule = 'none' | 'para' | 'tri';
type Row = { t: string; c?: string; b?: boolean };
const O: V = { x: 0, y: 0 };
const add = (p: V, q: V): V => ({ x: p.x + q.x, y: p.y + q.y });
const sub = (p: V, q: V): V => ({ x: p.x - q.x, y: p.y - q.y });
const mul = (p: V, k: number): V => ({ x: p.x * k, y: p.y * k });
const dot = (p: V, q: V) => p.x * q.x + p.y * q.y;
const cross = (p: V, q: V) => p.x * q.y - q.x * p.y;
const norm = (p: V) => Math.hypot(p.x, p.y);
/** 两个向量的夹角（度，0°~180°）。 */
const angle = (p: V, q: V) => degOf(Math.acos(clamp(dot(p, q) / (norm(p) * norm(q)), -1, 1)));
/** p 在 q 上的投影向量：(p·q ÷ |q|²)·q。 */
const proj = (p: V, q: V): V => mul(q, dot(p, q) / dot(q, q));
const vec = (p: V) => `(${n2(p.x)}, ${n2(p.y)})`;
/** 0.5 格点上、长度不小于 1 的最近点。 */
const snap = (x: number, y: number): V => ({ x: clamp(Math.round(x / 0.5) * 0.5, -LIM, LIM), y: clamp(Math.round(y / 0.5) * 0.5, -LIM, LIM) });

export default function Vector() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('add');
  const [a, setA] = useState<V>({ x: 3, y: 2 });
  const [b, setB] = useState<V>({ x: 2, y: -1 });
  const [c, setC] = useState<V>({ x: 1, y: 2 });
  // —— 加减法 ——
  const [rule, setRule] = useState<Rule>('none');
  const [anim, setAnim] = useState<{ rule: Rule; u: number } | null>(null);
  const [showSub, setShowSub] = useState(false);
  const [showMul, setShowMul] = useState(false);
  const [lam, setLam] = useState(1.5);
  // —— 数量积与投影 ——
  const [showProj, setShowProj] = useState(true);
  // —— 几何应用 ——
  const [showTri, setShowTri] = useState(false);
  const played = useState(() => new Set<string>())[0];
  const seen = useState(() => new Set<number>())[0];
  const { tasks, complete } = useTasks('vector', [
    '用平行四边形法则和三角形法则各做一次加法',
    '在「数量积与投影」里拖动向量，让数量积分别为正、零、负',
    '找到一组 b ≠ c 但 a·b = a·c 的反例',
    '算出练一练里的答案',
  ]);

  const sum = add(a, b), dif = sub(a, b), la = mul(a, lam);
  const d = dot(a, b), th = angle(a, b), na = norm(a), nb = norm(b), dc = dot(a, c);
  const foot = proj(a, b); // a 在 b 上的投影向量（垂足的位置）
  const sgn = Math.sign(d);
  const same = Math.abs(d - dc) < 1e-9 && (b.x !== c.x || b.y !== c.y); // 反例：a·b = a·c 但 b ≠ c
  const th0 = th < 0.05, th180 = th > 179.95;

  /** 学生把数量积调成了正、零、负中的哪一种（只算亲手调出来的）。 */
  const noteSign = (na2: V, nb2: V) => {
    if (mode !== 'dot') return;
    const s = Math.sign(dot(na2, nb2));
    if (!seen.has(s)) { seen.add(s); sfx.pop(); }
    if (seen.size >= 3) complete(1);
  };
  /** 反例判定：a·b = a·c 而 b ≠ c。 */
  const noteApply = (na2: V, nb2: V, nc2: V) => {
    if (mode !== 'apply') return;
    if (Math.abs(dot(na2, nb2) - dot(na2, nc2)) < 1e-9 && (nb2.x !== nc2.x || nb2.y !== nc2.y)) complete(2);
  };
  const grab = (which: 'a' | 'b' | 'c') => (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const np = snap((p.x - OX) / U, (OY - p.y) / U);
      if (Math.hypot(np.x, np.y) < 1) return; // 零向量没有方向，也没有夹角
      const na2 = which === 'a' ? np : a, nb2 = which === 'b' ? np : b, nc2 = which === 'c' ? np : c;
      if (which === 'a') setA(np); else if (which === 'b') setB(np); else setC(np);
      noteSign(na2, nb2); noteApply(na2, nb2, nc2);
    });
  };
  const setVec = (na2: V, nb2: V, nc2?: V) => {
    sfx.tap(); setA(na2); setB(nb2); if (nc2) setC(nc2);
    noteSign(na2, nb2); noteApply(na2, nb2, nc2 ?? c);
  };
  /** 一键垂直：在 0.5 的格点上找一个与 a 垂直、长度不小于 1.5 的 b，离现在的 b 最近。 */
  const makePerp = () => {
    let best: V | null = null, bd = Infinity;
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
      const q = { x: i / 2, y: j / 2 };
      if (Math.abs(dot(a, q)) > 1e-9 || Math.hypot(q.x, q.y) < 1.5) continue;
      const dist = Math.hypot(q.x - b.x, q.y - b.y);
      if (dist < bd) { bd = dist; best = q; }
    }
    if (best) setVec(a, best); else sfx.fail();
  };
  /** 让 b 与 a 同向（sgn = 1）或反向（sgn = −1），长度取 a 的一半（a 的两个分量都是整数时）。 */
  const makeParallel = (s: number) => {
    const k = Number.isInteger(a.x) && Number.isInteger(a.y) && na >= 2 ? 0.5 : 1;
    setVec(a, mul(a, s * k));
  };

  /* ================= 加减法：两种法则的动画 ================= */
  useRaf(anim !== null, (dt) => {
    setAnim((an) => {
      if (!an) return an;
      const u = an.u + dt / 2.6;
      if (u < 1) return { ...an, u };
      played.add(an.rule);
      if (played.has('para') && played.has('tri')) complete(0);
      sfx.success();
      return null;
    });
  });
  const play = (r: Rule) => { sfx.tap(); setRule(r); setAnim({ rule: r, u: 0 }); };
  const clear = () => { sfx.tap(); setAnim(null); setRule('none'); setShowSub(false); setShowMul(false); };

  /* ================= 画图用的小零件 ================= */
  const Arrow = ({ from, to, color, w = 4.5, dash, ghost }: { from: V; to: V; color: string; w?: number; dash?: boolean; ghost?: boolean }) => {
    const x1 = PX(from.x), y1 = PY(from.y), x2 = PX(to.x), y2 = PY(to.y);
    const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
    if (l < 3) return <circle cx={x1} cy={y1} r="5" fill={color} stroke={INK} strokeWidth="2" />;
    const ux = dx / l, uy = dy / l, hl = Math.min(15, l * 0.7), hw = hl * 0.52;
    const bx = x2 - ux * hl, by = y2 - uy * hl;
    return (
      <g opacity={ghost ? 0.6 : 1}>
        {!ghost && <line x1={x1} y1={y1} x2={bx} y2={by} stroke={INK} strokeWidth={w + 3} strokeLinecap="round" />}
        <line x1={x1} y1={y1} x2={bx} y2={by} stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={dash ? '8 6' : undefined} />
        <polygon points={`${x2},${y2} ${bx - uy * hw},${by + ux * hw} ${bx + uy * hw},${by - ux * hw}`} fill={color} stroke={ghost ? color : INK} strokeWidth="2" strokeLinejoin="round" />
      </g>
    );
  };
  /** 箭头终点处的名字：沿箭头方向再往前 k 像素，再垂直偏 side 像素（side 用来错开两个方向相近的箭头）。 */
  const tipLabel = (from: V, to: V, text: string, color: string, k = 18, side = 0) => {
    const l = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const ux = (to.x - from.x) / l, uy = (to.y - from.y) / l;
    const x = clamp(PX(to.x) + ux * k - uy * side, 24, GW - 24), y = clamp(PY(to.y) - uy * k - ux * side, 16, H - 8);
    return <text x={x} y={y + 5} fontSize="14" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{text}</text>;
  };
  /** 线段中点处的名字：垂直于线段偏 14 像素。 */
  const midLabel = (from: V, to: V, text: string, color: string, side = 1) => {
    const mx = (PX(from.x) + PX(to.x)) / 2, my = (PY(from.y) + PY(to.y)) / 2;
    const dx = PX(to.x) - PX(from.x), dy = PY(to.y) - PY(from.y), l = Math.hypot(dx, dy) || 1;
    return <text x={clamp(mx - (dy / l) * 14 * side, 34, GW - 34)} y={clamp(my + (dx / l) * 14 * side, 16, H - 8) + 5} fontSize="13" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{text}</text>;
  };
  /** 垂足处的直角标记：ub 是投影方向，un 是垂线方向（都是单位向量）。 */
  const rightMark = (h: V, ub: V, un: V) => {
    const p1 = add(h, mul(ub, 0.22)), p2 = add(p1, mul(un, 0.22)), p3 = add(h, mul(un, 0.22));
    return <path d={`M${f1(PX(p1.x))} ${f1(PY(p1.y))}L${f1(PX(p2.x))} ${f1(PY(p2.y))}L${f1(PX(p3.x))} ${f1(PY(p3.y))}`} fill="none" stroke={GREEN} strokeWidth="2" />;
  };
  const InfoCard = ({ y, rows, title, stroke = INK }: { y: number; rows: Row[]; title?: string; stroke?: string }) => (
    <g transform={`translate(${CX} ${y})`} pointerEvents="none">
      <rect width={CW} height={(title ? 28 : 10) + rows.length * 21 + 4} rx="5" fill="#fff" fillOpacity="0.96" stroke={stroke} strokeWidth="2.5" />
      {title && <text x="12" y="20" fontSize="12.5" fontWeight="700" fill="#6B6874">{title}</text>}
      {rows.map((r, i) => <text key={i} x="12" y={(title ? 42 : 24) + i * 21} fontSize="13" fontWeight={r.b ? 700 : 500} fill={r.c ?? INK}>{r.t}</text>)}
    </g>
  );
  const Handle = ({ p, color, which }: { p: V; color: string; which: 'a' | 'b' | 'c' }) => (
    <g className="handle" onPointerDown={grab(which)}>
      <circle cx={PX(p.x)} cy={PY(p.y)} r="22" fill="transparent" />
      <circle cx={PX(p.x)} cy={PY(p.y)} r="6" fill={color} stroke={INK} strokeWidth="2.5" />
    </g>
  );
  /** 已完成的步骤：打勾的小标签。 */
  const Chips = ({ y, label, items }: { y: number; label: string; items: [string, boolean][] }) => (
    <g transform={`translate(${CX} ${y})`} pointerEvents="none">
      <text x="12" y="14" fontSize="12" fontWeight="700" fill="#6B6874">{label}</text>
      {items.map(([t, on], i) => (
        <g key={t} transform={`translate(${12 + i * 98} 22)`}>
          <rect width="92" height="20" rx="3" fill={on ? GREEN : '#fff'} fillOpacity={on ? 0.16 : 1} stroke={on ? GREEN : '#C9C7D0'} strokeWidth="1.5" />
          <text x="46" y="14.5" fontSize="12" fontWeight="700" textAnchor="middle" fill={on ? GREEN : '#9A97A6'}>{on ? '✔ ' : ''}{t}</text>
        </g>
      ))}
    </g>
  );
  const grid = (
    <g>
      {Array.from({ length: 13 }, (_, i) => i - 6).map((v) => <line key={`gx${v}`} x1={PX(v)} x2={PX(v)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" strokeWidth="1" />)}
      {Array.from({ length: 13 }, (_, i) => i - 6).map((v) => <line key={`gy${v}`} x1="0" x2={GW} y1={PY(v)} y2={PY(v)} stroke={INK} strokeOpacity="0.07" strokeWidth="1" />)}
      <line x1="0" x2={GW - 4} y1={OY} y2={OY} stroke={INK} strokeWidth="2.5" />
      <line x1={OX} x2={OX} y1={H} y2="4" stroke={INK} strokeWidth="2.5" />
      <polygon points={`${GW - 2},${OY} ${GW - 14},${OY - 6} ${GW - 14},${OY + 6}`} fill={INK} />
      <polygon points={`${OX},2 ${OX - 6},14 ${OX + 6},14`} fill={INK} />
      <text x={GW - 14} y={OY + 24} fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">x</text>
      <text x={OX + 16} y="20" fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">y</text>
      {[-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].map((v) => <text key={`tx${v}`} x={PX(v)} y={OY + 17} fontSize="11" textAnchor="middle" fill="#6B6874" {...halo} strokeWidth="4">{v}</text>)}
      {[-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].map((v) => <text key={`ty${v}`} x={OX - 7} y={PY(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874" {...halo} strokeWidth="4">{v}</text>)}
      <text x={OX - 11} y={OY + 18} fontSize="13" fontWeight="700" textAnchor="middle">O</text>
    </g>
  );

  /* ================= 模式一：加减法 ================= */
  const addStage = (() => {
    const u = anim ? anim.u : 1;
    const para = rule === 'para', tri = rule === 'tri';
    const k1 = para ? ease(clamp(u / 0.4, 0, 1)) : 1; // 平行四边形：b 的副本滑到 a 的终点
    const k2 = para ? ease(clamp((u - 0.4) / 0.4, 0, 1)) : 1; // a 的副本滑到 b 的终点
    const k3 = ease(clamp((u - 0.8) / 0.2, 0, 1)); // 对角线长出来
    const kt = tri ? ease(clamp(u / 0.65, 0, 1)) : 1; // 三角形：b 的起点滑到 a 的终点
    const kg = tri ? ease(clamp((u - 0.65) / 0.35, 0, 1)) : 1; // 和向量长出来
    const grown = para ? k3 : kg;
    const out = Math.abs(sum.x) > 6 || Math.abs(sum.y) > 5.5;
    const rows: Row[] = [
      { t: `a = ${vec(a)}，b = ${vec(b)}` },
      { t: `a + b = (${n2(a.x)} + ${n2(b.x)}, ${n2(a.y)} + (${n2(b.y)})) = ${vec(sum)}`, b: true, c: VIOLET },
      { t: '平行四边形法则：a + b 是对角线' },
      { t: '三角形法则：b 的起点接 a 的终点' },
    ];
    if (showSub) rows.push({ t: `a − b = (${n2(a.x)} − ${n2(b.x)}, ${n2(a.y)} − (${n2(b.y)})) = ${vec(dif)}`, b: true, c: RED }, { t: '从 b 的终点指向 a 的终点' });
    if (showMul) rows.push({ t: `λa = ${n2(lam)} × ${vec(a)} = ${vec(la)}`, b: true, c: GREEN }, { t: lam < 0 ? 'λ ＜ 0：方向与 a 相反' : lam > 0 ? 'λ ＞ 0：方向与 a 相同' : 'λ = 0：零向量' });
    const cardH = 28 + rows.length * 21 + 4;
    return (
      <g>
        <g clipPath="url(#vector-clip)">
          {grid}
          {para && <Arrow from={mul(a, k1)} to={add(mul(a, k1), b)} color={ORANGE} dash />}
          {para && k2 > 0 && <Arrow from={mul(b, k2)} to={add(mul(b, k2), a)} color={BLUE} dash />}
          {tri && <Arrow from={mul(a, kt)} to={add(mul(a, kt), b)} color={ORANGE} dash={kt < 1} />}
          {rule !== 'none' && grown > 0 && <Arrow from={O} to={mul(sum, grown)} color={VIOLET} w={5.5} />}
          {showSub && <Arrow from={b} to={a} color={RED} w={5} />}
          {showMul && <Arrow from={O} to={la} color={GREEN} w={5} />}
          <Arrow from={O} to={a} color={BLUE} />
          <Arrow from={O} to={b} color={ORANGE} />
        </g>
        {tipLabel(O, a, 'a', BLUE)}
        {tipLabel(O, b, 'b', ORANGE, 18, 14)}
        {rule !== 'none' && grown > 0.98 && !out && tipLabel(O, sum, 'a + b', VIOLET)}
        {showSub && midLabel(b, a, 'a − b', RED)}
        {showMul && Math.abs(lam) > 0.01 && tipLabel(O, la, 'λa', GREEN, 18, -14)}
        <Handle p={a} color={BLUE} which="a" />
        <Handle p={b} color={ORANGE} which="b" />
        <InfoCard y={12} title="向量的加减法（坐标运算）" rows={rows} />
        <Chips y={12 + cardH + 10} label="已演示的法则" items={[['平行四边形', played.has('para')], ['三角形', played.has('tri')]]} />
        {out && rule !== 'none' && <text x={CX + 12} y={12 + cardH + 76} fontSize="12.5" fontWeight="700" fill={RED}>a + b 的终点跑出网格了，把 a 或 b 拖短一点</text>}
      </g>
    );
  })();

  /* ================= 模式二：数量积与投影 ================= */
  const angOf = (p: V) => degOf(Math.atan2(p.y, p.x));
  /** 以 o（数学坐标）为圆心、半径 r 像素，从方向 d1 到 d2 的小弧。 */
  const arcAt = (o: V, d1: number, d2: number, r: number) => {
    const diff = ((d2 - d1 + 540) % 360) - 180;
    const p1 = { x: PX(o.x) + r * Math.cos(rad(d1)), y: PY(o.y) - r * Math.sin(rad(d1)) };
    const p2 = { x: PX(o.x) + r * Math.cos(rad(d1 + diff)), y: PY(o.y) - r * Math.sin(rad(d1 + diff)) };
    return { d: `M${f1(p1.x)} ${f1(p1.y)}A${r} ${r} 0 0 ${diff >= 0 ? 0 : 1} ${f1(p2.x)} ${f1(p2.y)}`, mid: d1 + diff / 2 };
  };
  const polar = (o: V, r: number, deg: number) => ({ x: PX(o.x) + r * Math.cos(rad(deg)), y: PY(o.y) - r * Math.sin(rad(deg)) });
  const dotStage = (() => {
    const ub = mul(b, 1 / nb), far = mul(ub, 7); // b 方向的单位向量
    const perp = sub(a, foot), pl = norm(perp);
    const un = pl > 1e-6 ? mul(perp, 1 / pl) : { x: -ub.y, y: ub.x }; // 垂线方向
    const toward = norm(foot) > 0.05 ? mul(foot, -1 / norm(foot)) : ub; // 直角标记画在垂足靠原点的一侧
    const cosT = d / (na * nb);
    const col = sgn > 0 ? (th0 ? '#8A6D00' : GREEN) : sgn < 0 ? RED : '#6B6874';
    const arc = arcAt(O, angOf(a), angOf(b), 28);
    const lab = th0 ? polar(O, 62, angOf(a) + 30) : th180 ? polar(O, 62, angOf(a) - 30) : polar(O, 56, arc.mid);
    const rows: Row[] = [
      { t: `a = ${vec(a)}，|a| = ${n2(na)}` },
      { t: `b = ${vec(b)}，|b| = ${n2(nb)}` },
      { t: `θ = ${d1(th)}${th0 ? '（同向）' : th180 ? '（反向）' : sgn > 0 ? '（锐角）' : sgn < 0 ? '（钝角）' : '（直角）'}`, b: true },
      { t: 'a·b = |a||b|cosθ', b: true },
      { t: `= ${n2(na)} × ${n2(nb)} × ${n2(cosT, 3)} = ${n2(d)}`, b: true, c: col },
      { t: 'a·b = x₁x₂ + y₁y₂', b: true },
      { t: `= ${n2(a.x)}×${n2(b.x)} + ${n2(a.y)}×(${n2(b.y)}) = ${n2(d)}`, b: true, c: col },
      { t: '投影向量 = (a·b ÷ |b|²)·b', b: true },
      { t: `= (${n2(d)} ÷ ${n2(nb * nb)})×${vec(b)} = ${vec(foot)}` },
      { t: `= |a|cosθ·e = ${n2(na * cosT)} × ${vec(ub)}` },
    ];
    const badge: [string, string] = th0
      ? [`a·b = ${n2(d)} ＞ 0，但 θ = 0° 不是锐角！`, 'a·b ＞ 0 只能推出 θ ＜ 90°']
      : sgn > 0 ? [`a·b = ${n2(d)} ＞ 0 ⇔ θ 是锐角`, `投影向量与 b 同向，长度 |a|cosθ = ${n2(na * cosT)}`]
        : sgn < 0 ? [`a·b = ${n2(d)} ＜ 0 ⇔ θ 是钝角`, `投影向量与 b 反向，长度 |a|cosθ = ${n2(-na * cosT)}`]
          : ['a·b = 0 ⇔ a ⊥ b（θ = 90°）', '投影向量是零向量：垂足就是原点'];
    return (
      <g>
        <g clipPath="url(#vector-clip)">
          {grid}
          {/* b 所在的直线：投影向量落在它上面 */}
          <line x1={PX(-far.x)} y1={PY(-far.y)} x2={PX(far.x)} y2={PY(far.y)} stroke="#9AA3B5" strokeWidth="1.5" strokeDasharray="6 5" />
          {showProj && (
            <>
              {norm(foot) > 0.05 && <polygon points={`${OX},${OY} ${PX(foot.x)},${PY(foot.y)} ${PX(a.x)},${PY(a.y)}`} fill={VIOLET} fillOpacity="0.14" />}
              {pl > 0.15 && <line x1={PX(a.x)} y1={PY(a.y)} x2={PX(foot.x)} y2={PY(foot.y)} stroke={GREEN} strokeWidth="2" strokeDasharray="5 4" />}
              {pl > 0.15 && norm(foot) > 0.05 && rightMark(foot, toward, un)}
              <Arrow from={O} to={foot} color={VIOLET} w={6} />
            </>
          )}
          {!th0 && !th180 && <path d={arc.d} fill="none" stroke={VIOLET} strokeWidth="3" />}
          <Arrow from={O} to={a} color={BLUE} />
          <Arrow from={O} to={b} color={ORANGE} />
        </g>
        {tipLabel(O, a, 'a', BLUE)}
        {tipLabel(O, b, 'b', ORANGE, 18, 14)}
        {showProj && (norm(foot) > 0.05 ? tipLabel(O, foot, '投影', VIOLET, 20, -14) : <text x={OX + 12} y={OY - 12} fontSize="13" fontWeight="900" fill={VIOLET} {...halo}>投影 = 0</text>)}
        <text x={lab.x} y={lab.y + 5} fontSize="13" fontWeight="900" textAnchor="middle" fill={VIOLET} {...halo}>{`θ = ${d1(th)}`}</text>
        <Handle p={a} color={BLUE} which="a" />
        <Handle p={b} color={ORANGE} which="b" />
        <InfoCard y={12} title="数量积：两种算法结果一样" rows={rows} />
        <g transform={`translate(${CX} 262)`} pointerEvents="none">
          <rect width={CW} height="58" rx="5" fill={th0 ? YELLOW : '#fff'} fillOpacity={th0 ? 0.45 : 0.96} stroke={th0 ? '#8A6D00' : col} strokeWidth="2.5" />
          <text x="12" y="24" fontSize="15" fontWeight="900" fill={col}>{badge[0]}</text>
          <text x="12" y="46" fontSize="12.5" fontWeight="700" fill={INK}>{badge[1]}</text>
        </g>
        <Chips y={330} label="亲手调出过的数量积符号" items={[['正（锐角）', seen.has(1)], ['零（垂直）', seen.has(0)], ['负（钝角）', seen.has(-1)]]} />
      </g>
    );
  })();

  /* ================= 模式三：几何应用 ================= */
  const applyStage = (() => {
    const cr2 = cross(a, b), cosT = d / (na * nb);
    const hB = proj(b, a), hC = proj(c, a); // b、c 在 a 上的投影
    const pC = add(a, b); // 三角形 ABC：A 在原点，B 是 a 的终点，BC = b
    const ua = mul(a, 1 / na), far = mul(ua, 7);
    const inw = (p: V, q: V, r: V) => { // 顶点 p 处的内角平分线方向（单位向量）
      const l1 = norm(sub(q, p)) || 1, l2 = norm(sub(r, p)) || 1;
      const u = add(mul(sub(q, p), 1 / l1), mul(sub(r, p), 1 / l2));
      return mul(u, 1 / (norm(u) || 1));
    };
    const vName = (p: V, q: V, r: V, name: string) => {
      const u = inw(p, q, r);
      return <text x={PX(p.x + u.x * 0.5)} y={PY(p.y + u.y * 0.5) + 5} fontSize="13" fontWeight="900" textAnchor="middle" {...halo}>{name}</text>;
    };
    const wB = arcAt(a, angOf(mul(a, -1)), angOf(b), 24), uB = inw(a, O, pC);
    const arcO = arcAt(O, angOf(a), angOf(b), 26), labO = polar(O, 56, arcO.mid);
    const perpB = sub(b, hB), perpC = sub(c, hC);
    const unB = norm(perpB) > 1e-6 ? mul(perpB, 1 / norm(perpB)) : { x: -ua.y, y: ua.x };
    const unC = norm(perpC) > 1e-6 ? mul(perpC, 1 / norm(perpC)) : { x: -ua.y, y: ua.x };
    const toward = norm(hB) > 0.05 ? mul(hB, -1 / norm(hB)) : ua;
    const outC = Math.abs(pC.x) > 6 || Math.abs(pC.y) > 5.5;
    const rows: Row[] = [
      { t: `a = ${vec(a)}，b = ${vec(b)}，c = ${vec(c)}` },
      { t: 'cosθ = a·b ÷ (|a||b|)', b: true },
      { t: `= ${n2(d)} ÷ (${n2(na)} × ${n2(nb)}) = ${n2(cosT, 3)}`, b: true, c: VIOLET },
      { t: `θ = ${d1(th)}`, b: true, c: VIOLET },
      { t: '垂直？x₁x₂ + y₁y₂', b: true },
      { t: `= ${n2(a.x)}×${n2(b.x)} + ${n2(a.y)}×(${n2(b.y)}) = ${n2(d)} ${d === 0 ? '= 0：垂直' : '≠ 0：不垂直'}`, b: true, c: d === 0 ? GREEN : INK },
      { t: '平行？x₁y₂ − x₂y₁', b: true },
      { t: `= ${n2(a.x)}×(${n2(b.y)}) − ${n2(b.x)}×${n2(a.y)} = ${n2(cr2)} ${cr2 === 0 ? '= 0：平行' : '≠ 0：不平行'}`, b: true, c: cr2 === 0 ? GREEN : INK },
      same ? { t: `反例：a·b = a·c = ${n2(d)}，但 b ≠ c ✔`, b: true, c: GREEN } : { t: `反例：a·b = ${n2(d)}，a·c = ${n2(dc)}，${d === dc ? '相等，但 b = c' : '不相等'}` },
      { t: `b − c = ${vec(sub(b, c))}，a·(b − c) = ${n2(d - dc)}${same ? '：b − c ⊥ a' : ''}` },
      { t: `做功：W = F·s = |F||s|cosθ = ${n2(d)} J` },
    ];
    return (
      <g>
        <g clipPath="url(#vector-clip)">
          {grid}
          {same && (
            <>
              <line x1={PX(-far.x)} y1={PY(-far.y)} x2={PX(far.x)} y2={PY(far.y)} stroke="#9AA3B5" strokeWidth="1.5" strokeDasharray="6 5" />
              <polygon points={`${OX},${OY} ${PX(hB.x)},${PY(hB.y)} ${PX(b.x)},${PY(b.y)}`} fill={VIOLET} fillOpacity="0.12" />
              <polygon points={`${OX},${OY} ${PX(hC.x)},${PY(hC.y)} ${PX(c.x)},${PY(c.y)}`} fill={VIOLET} fillOpacity="0.12" />
              {norm(perpB) > 0.15 && <line x1={PX(b.x)} y1={PY(b.y)} x2={PX(hB.x)} y2={PY(hB.y)} stroke={GREEN} strokeWidth="2" strokeDasharray="5 4" />}
              {norm(perpC) > 0.15 && <line x1={PX(c.x)} y1={PY(c.y)} x2={PX(hC.x)} y2={PY(hC.y)} stroke={GREEN} strokeWidth="2" strokeDasharray="5 4" />}
              {norm(perpB) > 0.15 && norm(hB) > 0.05 && rightMark(hB, toward, unB)}
              {norm(perpC) > 0.15 && norm(hC) > 0.05 && rightMark(hC, toward, unC)}
              <Arrow from={O} to={hB} color={VIOLET} w={6} />
            </>
          )}
          {showTri && (
            <>
              <line x1={OX} y1={OY} x2={PX(pC.x)} y2={PY(pC.y)} stroke={VIOLET} strokeWidth="3" strokeDasharray="6 4" />
              <line x1={PX(a.x)} y1={PY(a.y)} x2={PX(pC.x)} y2={PY(pC.y)} stroke={ORANGE} strokeWidth="4" strokeLinecap="round" />
              <path d={`M${PX(a.x)} ${PY(a.y)}L${wB.d.slice(1)}Z`} fill={YELLOW} fillOpacity="0.6" stroke="#8A6D00" strokeWidth="2" />
              {!th0 && !th180 && <path d={arcO.d} fill="none" stroke={VIOLET} strokeWidth="3" />}
            </>
          )}
          <Arrow from={O} to={a} color={BLUE} />
          <Arrow from={O} to={b} color={ORANGE} />
          <Arrow from={O} to={c} color={GREEN} />
        </g>
        {tipLabel(O, a, 'a', BLUE)}
        {tipLabel(O, b, 'b', ORANGE, 18, 14)}
        {tipLabel(O, c, 'c', GREEN, 18, -14)}
        {same && norm(hB) > 0.05 && tipLabel(O, hB, '相同的投影', VIOLET, 22, -16)}
        {showTri && (
          <>
            {vName(O, a, pC, 'A')}
            {vName(a, O, pC, 'B')}
            {vName(pC, O, a, 'C')}
            <text x={PX(a.x + uB.x * 1.2)} y={PY(a.y + uB.y * 1.2) + 5} fontSize="13" fontWeight="900" textAnchor="middle" fill="#8A6D00" {...halo}>{`∠B = ${d1(180 - th)}`}</text>
            <text x={labO.x} y={labO.y + 5} fontSize="13" fontWeight="900" textAnchor="middle" fill={VIOLET} {...halo}>{`θ = ${d1(th)}`}</text>
          </>
        )}
        <Handle p={a} color={BLUE} which="a" />
        <Handle p={b} color={ORANGE} which="b" />
        <Handle p={c} color={GREEN} which="c" />
        <InfoCard y={12} title="用数量积求夹角、判断垂直和平行" rows={rows} />
        {showTri
          ? <InfoCard y={285} stroke="#8A6D00" rows={[
            { t: `a = AB，b = BC：a、b 的夹角 θ = ${d1(th)}` },
            { t: '∠B 的两边是 BA 和 BC，而 BA = −AB' },
            { t: `∠B = 180° − θ = ${d1(180 - th)}`, b: true, c: '#8A6D00' },
          ]} />
          : <text x={CX + 12} y="300" fontSize="13" fontWeight="700" fill={same ? GREEN : '#6B6874'} pointerEvents="none">{same ? '✔ 已找到：a·b = a·c，但 b ≠ c' : `还差一步：拖动绿点 c，让 a·c 等于 a·b（现在是 ${n2(dc)}，要等于 ${n2(d)}）`}</text>}
        {showTri && outC && <text x={CX + 12} y="384" fontSize="12.5" fontWeight="700" fill={RED} pointerEvents="none">点 C 跑出网格了，把向量拖短一点</text>}
      </g>
    );
  })();

  /* ================= 讲解、实时数据、整体 ================= */
  const cosT = d / (na * nb);
  const addSay = anim
    ? anim.rule === 'para'
      ? anim.u < 0.4 ? <>平行四边形法则 · 第 1 步：把 <b>b 平移到 a 的终点</b>（虚线），和 a 首尾相接。</>
        : anim.u < 0.8 ? <>第 2 步：再把 <b>a 平移到 b 的终点</b>，四条边补成一个平行四边形。</>
          : <>第 3 步：从原点出发的<b>对角线就是 a + b = {vec(sum)}</b>。</>
      : anim.u < 0.65 ? <>三角形法则 · 第 1 步：把 <b>b 的起点从原点挪到 a 的终点</b>，首尾相接。</>
        : <>第 2 步：从原点指向最后的终点，<b>就是 a + b = {vec(sum)}</b>。</>
    : showSub ? <>a − b = {vec(dif)}：<b>从 b 的终点指向 a 的终点</b>，不是从 a 指向 b。画在图上就是平行四边形里从 b 到 a 的那条边。</>
      : showMul ? (lam > 0 ? <>λ = {n2(lam)}：λa = {n2(lam)} × {vec(a)} = {vec(la)}，长度变成 {n2(lam)} 倍，<b>方向不变</b>。</>
        : lam < 0 ? <>λ = {n2(lam)} ＜ 0：λa = {vec(la)}，<b>方向与 a 相反</b>，长度是 |λ| = {n2(-lam)} 倍。</>
          : <>λ = 0：λa 是<b>零向量</b>，长度为 0。</>)
        : played.size >= 2 ? <>两种法则都看过了：平行四边形法则把 a + b 画成<b>对角线</b>，三角形法则把 b 接到 a 的末尾，<b>结果都是 {vec(sum)}</b>。再试试「a − b」和「数乘 λa」。</>
          : played.size === 1 ? <>已经演示了一种法则，结果是 a + b = {vec(sum)}。再点另一种法则，看它是不是得到同一个和向量。</>
            : <>拖动蓝点 a、橙点 b（终点落在 0.5 的格点上）。先点「平行四边形法则」和「三角形法则」各看一遍：两种做法得到的和向量都是 <b>a + b = {vec(sum)}</b>。</>;
  const dotSay = th0
    ? <>陷阱：a·b = {n2(d)} ＞ 0，但 a、b <b>同向，θ = 0°，不是锐角</b>。所以「a·b ＞ 0」只能推出 θ ＜ 90°，推不出「θ 是锐角」。</>
    : sgn === 0
      ? <>a·b = 0：两种算法都算出 0（|a||b|cosθ = {n2(na)} × {n2(nb)} × 0，x₁x₂ + y₁y₂ = {n2(d)}）。投影向量是零向量，垂足就是原点，<b>a ⊥ b，θ = 90°</b>。</>
      : sgn > 0
        ? <>a·b = {n2(d)} ＞ 0：θ = {d1(th)} 是锐角。投影向量 = {vec(foot)}，与 b <b>同向</b>，长度 |a|cosθ = {n2(na * cosT)}。两种算法（{n2(na)} × {n2(nb)} × {n2(cosT, 3)} 和 {n2(a.x)}×{n2(b.x)} + {n2(a.y)}×({n2(b.y)})）都得到 {n2(d)}。</>
        : <>a·b = {n2(d)} ＜ 0：θ = {d1(th)} 是钝角。投影向量 = {vec(foot)}，<b>与 b 反向</b>（落在 b 所在直线的另一侧），长度 |a|cosθ = {n2(-na * cosT)}。</>;
  const applySay = showTri
    ? <>陷阱演示：a = AB、b = BC 时，a、b 的夹角是 θ = {d1(th)}，而 <b>∠B = 180° − θ = {d1(180 - th)}</b>。因为 ∠B 的两边是 BA 和 BC，BA = −AB，方向正好相反。</>
    : same
      ? <>找到了：a·b = a·c = {n2(d)}，但 <b>b = {vec(b)} ≠ c = {vec(c)}</b>。a·b = a·c ⇔ a·(b − c) = 0 ⇔ <b>b − c ⊥ a</b>：b、c 在 a 上的投影相同（紫色），只差一个垂直于 a 的向量。</>
      : <>拖动 a、b、c：卡片给出 cosθ、垂直判定（x₁x₂ + y₁y₂ = 0）和平行判定（x₁y₂ − x₂y₁ = 0）。<b>任务：找到一组 b ≠ c 但 a·b = a·c 的例子</b>——现在 a·b = {n2(d)}，a·c = {n2(dc)}，{d === dc ? '两个相等，但 b = c，不算' : `还差 ${n2(Math.abs(d - dc))}`}。</>;
  const say = mode === 'add' ? addSay : mode === 'dot' ? dotSay : applySay;
  const mood = mode === 'add' ? (anim ? 'think' : played.size >= 2 ? 'wow' : 'happy')
    : mode === 'dot' ? (th0 ? 'oops' : sgn === 0 ? 'wow' : 'happy')
      : (showTri ? 'oops' : same ? 'wow' : 'happy');
  const items: [string, React.ReactNode][] = mode === 'add'
    ? [['a', vec(a)], ['b', vec(b)], ['a + b', vec(sum)], ['a − b', vec(dif)]]
    : mode === 'dot'
      ? [['a·b', n2(d)], ['|a|', n2(na)], ['|b|', n2(nb)], ['夹角 θ', d1(th)]]
      : [['cosθ', n2(cosT, 3)], ['θ', d1(th)], ['a·b', n2(d)], ['a·c', n2(dc)]];

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="平面向量：加减法、数量积与投影、几何应用">
      <defs><clipPath id="vector-clip"><rect width={GW} height={H} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'add' ? addStage : mode === 'dot' ? dotStage : applyStage}
    </svg>
  );

  return (
    <ItemShell
      id="vector"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setAnim(null); }} options={[['add', '加减法'], ['dot', '数量积与投影'], ['apply', '几何应用']]} />
          {mode === 'add' && (
            <>
              <button type="button" className="btn sm sun" onClick={() => play('para')}>平行四边形法则</button>
              <button type="button" className="btn sm sun" onClick={() => play('tri')}>三角形法则</button>
              <button type="button" className={`btn sm ${showSub ? 'tomato' : ''}`} onClick={() => { sfx.tap(); setShowSub(!showSub); }}>a − b</button>
              <button type="button" className={`btn sm ${showMul ? 'mint' : ''}`} onClick={() => { sfx.tap(); setShowMul(!showMul); }}>数乘 λa</button>
              {showMul && <Slider label="λ" value={lam} min={-2} max={2} step={0.5} format={(v) => n2(v)} onChange={setLam} color="var(--green)" />}
              <button type="button" className="btn sm ghost" onClick={clear}>还原</button>
            </>
          )}
          {mode === 'dot' && (
            <>
              <button type="button" className="btn sm sun" onClick={makePerp}>一键垂直</button>
              <button type="button" className="btn sm" onClick={() => makeParallel(1)}>同向（θ = 0）</button>
              <button type="button" className="btn sm" onClick={() => makeParallel(-1)}>反向（θ = 180°）</button>
              <button type="button" className="btn sm" onClick={() => setVec({ x: 3, y: 4 }, { x: 2, y: -1 })}>练习题这组</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setShowProj(!showProj); }}>{showProj ? '隐藏投影' : '显示投影'}</button>
            </>
          )}
          {mode === 'apply' && (
            <button type="button" className={`btn sm ${showTri ? 'sun' : ''}`} onClick={() => { sfx.tap(); setShowTri(!showTri); }}>陷阱：∠B 就是 a、b 的夹角？</button>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="已知 a = (3, 4)，b = (2, −1)。（1）求 a·b；（2）求 a 在 b 上的投影向量的坐标（先填 x，再填 y）；（3）若 (a + λb) ⊥ b，求 λ。"
          fields={[{ label: '（1）a·b', answer: 2 }, { label: '（2）投影 x', answer: 0.8 }, { label: '（2）投影 y', answer: -0.4 }, { label: '（3）λ', answer: -0.4 }]}
          hint="（1）a·b = x₁x₂ + y₁y₂。（2）投影向量 = (a·b ÷ |b|²)·b，|b|² = 2² + (−1)² = 5。（3）(a + λb)·b = a·b + λ|b|² = 0。"
          solution={<p>（1）a·b = 3 × 2 + 4 × (−1) = 6 − 4 = 2。（2）|b|² = 5，投影向量 = (2 ÷ 5) × (2, −1) = (0.8, −0.4)。（3）(a + λb)·b = a·b + λ|b|² = 2 + 5λ = 0，所以 λ = −0.4。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
