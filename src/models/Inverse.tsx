import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
// 横纵每格都是 41 像素，矩形才不会被拉变形。
const U = 41, OX = 410, OY = 230;
const PX = (x: number) => OX + U * x;
const PY = (y: number) => OY - U * y;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const Y_END = 5.2; // 靠 y 轴的一端画到 |y| = 5.2 就截断，末端画箭头，表示还会无限靠近 y 轴
const X_END = 10; // 另一端一直画到画布边缘（x = ±10）
const Y_MAX = 5, X_MAX = 8.5; // 点 P、Q 能到的范围
const SYM_MAX = 5; // 对称模式里 |x| 还要 ≤ 5，对称点的纵坐标才不出画
const STAMP_COLORS = [BLUE, GREEN, VIOLET, ORANGE, RED, '#8A6D00'];

type Mode = 'area' | 'compare' | 'line' | 'sym' | 'apply';
type Row = { t: string; c?: string; b?: boolean };
type SceneKey = 'trip' | 'lever' | 'press';
/** 三道实际应用题：横轴、纵轴各代表什么，乘积是什么。 */
type Scene = { title: string; x: string; xu: string; y: string; yu: string; kn: string; ku: string; rel: string; why: string };
const SCENES: Record<SceneKey, Scene> = {
  trip: { title: '路程一定', x: 'v', xu: 'km/h', y: 't', yu: 'h', kn: '路程 s', ku: 'km', rel: 'v · t', why: '速度越快，用的时间越短' },
  lever: { title: '杠杆平衡', x: 'l₁', xu: 'dm', y: 'F₁', yu: 'N', kn: 'F₁l₁', ku: 'N·dm', rel: 'F₁ · l₁', why: '动力臂越长，需要的动力越小' },
  press: { title: '压力一定', x: 'S', xu: 'm²', y: 'p', yu: 'kPa', kn: '压力 F', ku: 'kN', rel: 'p · S', why: '受力面积越大，压强越小' },
};
const TABLE_X = [2, 3, 4, 6];

const n2 = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const sgn = (v: number) => (v < 0 ? -1 : 1);
const stepOf = (k: number) => (Math.abs(k) < 2 ? 0.25 : 0.5);
/** 点能到的最小 |x|：再靠近 y 轴，|y| 就超过画面了。 */
const loOf = (k: number) => Number((Math.ceil(Math.abs(k) / Y_MAX / stepOf(k) - 1e-9) * stepOf(k)).toFixed(3));
/** 把 x 夹到画面里点能到的范围，并保持在第 s 支上（s = ±1）。 */
const fit = (x: number, k: number, max = X_MAX, s = sgn(x)) => s * clamp(Math.abs(x), loOf(k), max);
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const QN = ['', '一', '二', '三', '四'];
const quad = (x: number, y: number) => (x > 0 ? (y > 0 ? 1 : 4) : y > 0 ? 2 : 3);
const lineText = (m: number, b: number) => (m === 0 ? `y = ${n2(b)}` : `y = ${m === 1 ? '' : m === -1 ? '−' : n2(m)}x${b === 0 ? '' : b < 0 ? ` − ${n2(-b)}` : ` + ${n2(b)}`}`);
/** 把 a·x² + c·x + e = 0 写成文字。 */
const poly = (a: number, c: number, e: number) => {
  let s = '';
  const t = (v: number, u: string) => {
    if (v === 0) return;
    s += s ? (v < 0 ? ' − ' : ' + ') : v < 0 ? '−' : '';
    s += (Math.abs(v) === 1 && u ? '' : n2(Math.abs(v))) + u;
  };
  t(a, 'x²'); t(c, 'x'); t(e, '');
  return `${s || '0'} = 0`;
};

/** 双曲线的一支：横坐标的绝对值 a 从 a0 走到 a1，等比取点，靠近坐标轴的地方取得密。 */
const branch = (k: number, s: number, a0: number, a1: number) => {
  let d = '';
  for (let i = 0; i <= 140; i++) {
    const a = a0 * Math.pow(a1 / a0, i / 140);
    d += `${i ? 'L' : 'M'}${PX(s * a).toFixed(1)} ${PY(k / (s * a)).toFixed(1)}`;
  }
  return d;
};
/** 曲线截断处的小箭头：从 x 出发，朝 further 的方向，表示曲线还在延伸。 */
const tip = (k: number, x: number, further: number) => {
  const bx = PX(x), by = PY(k / x);
  const dx = PX(further) - bx, dy = PY(k / further) - by, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
  return <polygon points={`${bx + ux * 14},${by + uy * 14} ${bx - uy * 7},${by + ux * 7} ${bx + uy * 7},${by - ux * 7}`} fill={BLUE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />;
};

export default function Inverse() {
  const svg = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(6);
  const [mode, setMode] = useState<Mode>('area');
  const [scene, setScene] = useState<SceneKey>('trip');
  const [x1, setX1] = useState(2); // 点 P 的横坐标
  const [x2, setX2] = useState(4); // 点 Q 的横坐标（比较增减性时用）
  const [stamps, setStamps] = useState<number[]>([]);
  const [tri, setTri] = useState(true);
  const [m, setM] = useState(1);
  const [b, setB] = useState(1);
  const [warn, setWarn] = useState('');
  const [playing, setPlaying] = useState(false);
  const phase = useRef(0);
  const seen = useState(() => ({ same: false, cross: false, drag: false }))[0];
  const { tasks, complete } = useTasks('inverse', [
    '把 k 调成负数，看双曲线跑到哪两个象限',
    '拖动 P，用「留下矩形」留下 3 个形状不同的矩形，比一比面积',
    '拖动 P 或 Q：先在同一象限比较两点，再放进不同象限比较',
    '算出练一练里的答案',
  ]);

  const sc = SCENES[scene];
  const xMax = mode === 'sym' ? SYM_MAX : X_MAX;
  const branchOf = (x: number) => (mode === 'apply' ? 1 : sgn(x));
  const xp = fit(x1, k, xMax, branchOf(x1)), yp = k / xp;
  const xq = fit(x2, k, xMax), yq = k / xq;
  const S = Math.abs(k);
  const pos = k > 0;
  const eq = `y = ${n2(k)}/x`;
  const sameQ = sgn(xp) === sgn(xq);
  // 对称模式：P 关于 y = x 的对称点 P₁(y, x)，关于 y = −x 的对称点 P₂(−y, −x)
  const p1 = { x: yp, y: xp }, p2 = { x: -yp, y: -xp };

  // 在比较增减的模式里，学生每动一次点，就记一次「同象限 / 跨象限」。
  const noteCompare = (a: number, c: number, kk: number) => {
    const u = fit(a, kk, xMax), v = fit(c, kk, xMax);
    if (Math.abs(u - v) < 0.15) return;
    if (sgn(u) === sgn(v)) seen.same = true;
    else if (seen.same) seen.cross = true;
    if (seen.drag && seen.same && seen.cross) complete(2);
  };

  const changeK = (v: number) => {
    // k = 0 不是反比例函数：滑块经过 0 时直接跳到另一边
    const nv = v === 0 ? (k > 0 ? -0.5 : 0.5) : v;
    if (nv === k) return;
    setK(nv);
    setStamps([]);
    setWarn('');
    if (nv < 0) complete(0);
  };

  const pick = (ev: PointerEvent, prev: number) => {
    const p = svgPoint(svg.current, ev.clientX, ev.clientY);
    const mx = (p.x - OX) / U, my = (OY - p.y) / U;
    const s = mode === 'apply' ? 1 : Math.abs(mx) > 0.08 ? sgn(mx) : sgn(prev);
    const lo = loOf(k), st = stepOf(k);
    let best = lo, bd = Infinity;
    for (let i = 0; i <= 240; i++) {
      const a = lo * Math.pow(xMax / lo, i / 240);
      const d = (s * a - mx) ** 2 + (k / (s * a) - my) ** 2;
      if (d < bd) { bd = d; best = a; }
    }
    return s * clamp(Math.round(best / st) * st, lo, xMax);
  };
  const grabP = (e: React.PointerEvent) => {
    sfx.tap();
    setPlaying(false);
    startDrag(e, (ev) => {
      const nx = pick(ev, xp);
      seen.drag = true;
      setX1(nx);
      if (mode === 'compare') noteCompare(nx, xq, k);
    });
  };
  const grabQ = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const nx = pick(ev, xq);
      seen.drag = true;
      setX2(nx);
      noteCompare(xp, nx, k);
    });
  };

  // P 沿着曲线自己来回走：对数刻度，靠近坐标轴时不会一下子冲出去
  useRaf(playing, (dt) => {
    phase.current = (phase.current + dt * 0.2) % 2;
    const u = phase.current < 1 ? phase.current : 2 - phase.current;
    const lo = loOf(k);
    setX1(branchOf(xp) * lo * Math.pow(xMax / lo, u));
  });
  const togglePlay = () => {
    sfx.tap();
    if (!playing) {
      const lo = loOf(k);
      phase.current = Math.log(Math.abs(xp) / lo) / Math.log(xMax / lo) || 0;
    }
    setPlaying(!playing);
  };

  const shapeKey = (x: number) => Math.min(Math.abs(x), S / Math.abs(x));
  const stamp = () => {
    if (stamps.some((s) => Math.abs(shapeKey(s) - shapeKey(xp)) < 0.3)) { sfx.fail(); setWarn('这个形状已经留过了，把 P 拖到别处再留。'); return; }
    const next = [...stamps, xp].slice(-6);
    setStamps(next);
    setWarn('');
    setPlaying(false);
    sfx.pop();
    if (next.length >= 3) complete(1);
  };
  const quickSame = () => {
    sfx.tap();
    const nx = fit(Math.abs(xp) < 5 ? xp + 2.5 * sgn(xp) : xp - 2.5 * sgn(xp), k, xMax);
    setX2(nx);
    noteCompare(xp, nx, k);
  };
  const quickCross = () => {
    sfx.tap();
    const nx = fit(-xp * 1.5, k, xMax);
    setX2(nx);
    noteCompare(xp, nx, k);
  };
  const switchMode = (v: Mode) => {
    setMode(v); setWarn(''); setPlaying(false);
    // 实际应用题里的速度、力臂、面积都只能是正数
    if (v === 'apply' && k < 0) setK(6);
  };

  // —— 叠加一次函数 y = mx + b：联立 m·x² + b·x − k = 0 ——
  const disc = b * b + 4 * m * k;
  let roots: number[] = [];
  if (m === 0) { if (b !== 0) roots = [k / b]; }
  else if (disc > 1e-9) { const sq = Math.sqrt(disc); roots = [(-b - sq) / (2 * m), (-b + sq) / (2 * m)].sort((p, q) => p - q); }
  else if (Math.abs(disc) <= 1e-9) roots = [-b / (2 * m)];
  const hits = roots.map((x) => ({ x, y: k / x }));
  const shown = hits.filter((h) => Math.abs(h.x) <= X_END && Math.abs(h.y) <= Y_END);
  const hitText = hits.length === 0 ? '没有交点' : hits.map((h) => `(${n2(h.x)}, ${n2(h.y)})`).join('、');
  const lineVerdict = m === 0 ? (b === 0 ? 'y = 0 就是 x 轴：永远碰不到' : '水平线：只有 1 个交点') : disc > 1e-9 ? `Δ = ${n2(disc)} ＞ 0：两个交点` : Math.abs(disc) <= 1e-9 ? 'Δ = 0：相切，只有 1 个交点' : `Δ = ${n2(disc)} ＜ 0：没有交点`;

  // —— 矩形和三角形（面积模式、实际应用模式） ——
  const aw = Math.abs(xp) * U, ah = Math.abs(yp) * U;
  const rx = Math.min(OX, PX(xp)), ry = Math.min(OY, PY(yp));
  const exact = Math.abs(Number(n2(Math.abs(xp))) * Number(n2(Math.abs(yp))) - S) < 0.005;
  const eqs = exact ? '=' : '≈';
  const mk = Math.min(9, aw / 3, ah / 3);
  const sy = yp > 0 ? -1 : 1; // 像素坐标里「朝 P 的纵向」的方向
  const rect = mode === 'area' || mode === 'apply';
  const tableRows: Row[] = [0, 2].map((i) => ({
    t: `${sc.x} = ${TABLE_X[i]} → ${sc.y} = ${n2(k / TABLE_X[i])}　${sc.x} = ${TABLE_X[i + 1]} → ${sc.y} = ${n2(k / TABLE_X[i + 1])}`,
  }));

  const rows: Row[] =
    mode === 'area'
      ? [
        { t: `${eq}　（第${QN[quad(1, k)]}、${QN[quad(-1, -k)]}象限）`, c: BLUE, b: true },
        { t: `点 P (${n2(xp)}, ${n2(yp)})，x·y = ${n2(k)}` },
        { t: `矩形面积 = ${n2(Math.abs(xp))} × ${n2(Math.abs(yp))} ${eqs} ${n2(S)} = |k|`, c: '#8A6D00', b: true },
        ...(tri ? [{ t: `△OPA 面积 = ½ × ${n2(Math.abs(xp))} × ${n2(Math.abs(yp))} ${eqs} ${n2(S / 2)} = |k|/2`, c: ORANGE, b: true }] : []),
      ]
      : mode === 'compare'
        ? xp === xq
          ? [{ t: eq, c: BLUE, b: true }, { t: 'P、Q 重合了', b: true }, { t: '把其中一个点拖开，比一比' }]
          : [
            { t: eq, c: BLUE, b: true },
            { t: `x₁ = ${n2(xp)} ${xp < xq ? '＜' : '＞'} x₂ = ${n2(xq)}`, c: ORANGE },
            { t: `y₁ = ${n2(yp)} ${yp < yq ? '＜' : '＞'} y₂ = ${n2(yq)}`, c: GREEN },
            sameQ
              ? { t: `同在第${QN[quad(xp, yp)]}象限：x 增大，y ${(xq - xp) * (yq - yp) > 0 ? '增大' : '减小'}`, b: true }
              : { t: `跨象限：x 增大，y 也${(xq - xp) * (yq - yp) > 0 ? '增大' : '减小'}`, c: RED, b: true },
            ...(sameQ ? [] : [{ t: '这不是增减性，跨象限不能比', c: RED }]),
          ]
        : mode === 'line'
          ? [
            { t: `${eq}　与　${lineText(m, b)}`, c: BLUE, b: true },
            { t: `联立：${poly(m, b, -k)}`, c: ORANGE },
            { t: lineVerdict, b: true },
            { t: `交点：${hitText}`, c: VIOLET },
          ]
          : mode === 'sym'
            ? [
              { t: `${eq}　关于 y = x、y = −x 对称`, c: BLUE, b: true },
              { t: `y = x：P (${n2(xp)}, ${n2(yp)}) ↔ P₁ (${n2(p1.x)}, ${n2(p1.y)})`, c: VIOLET },
              { t: `y = −x：P (${n2(xp)}, ${n2(yp)}) ↔ P₂ (${n2(p2.x)}, ${n2(p2.y)})`, c: GREEN },
              { t: `检验：${n2(k)}/${n2(p1.x)} = ${n2(p1.y)} ✓　${n2(k)}/(${n2(p2.x)}) = ${n2(p2.y)} ✓`, b: true },
            ]
            : [
              { t: `${sc.title}：${sc.rel} = ${n2(k)} ${sc.ku}`, c: BLUE, b: true },
              { t: `现在：${sc.x} = ${n2(xp)} ${sc.xu}，${sc.y} = ${n2(yp)} ${sc.yu}` },
              { t: `矩形面积 = ${n2(Math.abs(xp))} × ${n2(Math.abs(yp))} = ${n2(S)} = ${sc.kn}`, c: '#8A6D00', b: true },
              ...tableRows,
            ];
  const cardW = mode === 'line' ? 340 : 330, cardH = 18 + rows.length * 25;
  const cardX = pos ? 40 : W - 40 - cardW, cardY = 48;

  const tickX = Array.from({ length: 19 }, (_, i) => i - 9).filter((v) => v !== 0);
  const tickY = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5];
  const guide = (x: number, y: number, c: string, tag: string) => (
    <g>
      <line x1={PX(x)} y1={PY(y)} x2={PX(x)} y2={OY} stroke={c} strokeWidth="2.5" strokeDasharray="6 5" />
      <line x1={PX(x)} y1={PY(y)} x2={OX} y2={PY(y)} stroke={c} strokeWidth="2.5" strokeDasharray="6 5" />
      <text x={PX(x)} y={y > 0 ? OY + 36 : OY - 10} fontSize="14" fontWeight="700" textAnchor="middle" fill={c} {...halo}>x{tag}={n2(x)}</text>
      <text x={x > 0 ? OX + 10 : OX - 10} y={PY(y) + (y > 0 ? -8 : 20)} fontSize="14" fontWeight="700" textAnchor={x > 0 ? 'start' : 'end'} fill={c} {...halo}>y{tag}={n2(y)}</text>
    </g>
  );
  /** 对称点：实心圆 + 名字。 */
  const twin = (p: { x: number; y: number }, name: string, color: string) => (
    <g>
      <circle cx={PX(p.x)} cy={PY(p.y)} r="8" fill={color} stroke={INK} strokeWidth="2.5" />
      <text x={PX(p.x) + (p.x > 0 ? 13 : -13)} y={PY(p.y) + (p.y > 0 ? -11 : 22)} fontSize="15" fontWeight="900" textAnchor={p.x > 0 ? 'start' : 'end'} fill={color} {...halo}>{name}</text>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="反比例函数 y = k/x 的图像与矩形面积">
      <defs><clipPath id="inverse-clip"><rect width={W} height={H} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {Array.from({ length: 21 }, (_, i) => i - 10).map((v) => <line key={`gx${v}`} x1={PX(v)} x2={PX(v)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" strokeWidth="1" />)}
      {Array.from({ length: 11 }, (_, i) => i - 5).map((v) => <line key={`gy${v}`} x1="0" x2={W} y1={PY(v)} y2={PY(v)} stroke={INK} strokeOpacity="0.07" strokeWidth="1" />)}
      {/* 象限编号：曲线所在的两个象限高亮（实际应用题只看第一象限，不标） */}
      {mode !== 'apply' && ([[1, W - 26, 38], [2, 26, 38], [3, 26, H - 12], [4, W - 26, H - 12]] as [number, number, number][]).map(([q, x, y]) => {
        const on = q === quad(1, k) || q === quad(-1, -k);
        return <text key={q} x={x} y={y} fontSize="20" fontWeight="900" textAnchor="middle" fill={on ? ORANGE : '#D3D1DA'}>{['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ'][q]}</text>;
      })}

      {/* 比较增减性：P、Q 之间的曲线段（同一象限才连得上） */}
      {mode === 'compare' && sameQ && xp !== xq && (
        <path d={branch(k, sgn(xp), Math.min(Math.abs(xp), Math.abs(xq)), Math.max(Math.abs(xp), Math.abs(xq)))} fill="none" stroke={GREEN} strokeOpacity="0.4" strokeWidth="14" strokeLinecap="round" />
      )}

      {/* 对称：两条对称轴 + 对称点 */}
      {mode === 'sym' && (
        <g clipPath="url(#inverse-clip)">
          <line x1={PX(-11)} y1={PY(-11)} x2={PX(11)} y2={PY(11)} stroke={VIOLET} strokeWidth="2.5" strokeDasharray="9 6" />
          <line x1={PX(-11)} y1={PY(11)} x2={PX(11)} y2={PY(-11)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="9 6" />
          <line x1={PX(xp)} y1={PY(yp)} x2={PX(p1.x)} y2={PY(p1.y)} stroke={VIOLET} strokeWidth="2" strokeDasharray="4 4" />
          <line x1={PX(xp)} y1={PY(yp)} x2={PX(p2.x)} y2={PY(p2.y)} stroke={GREEN} strokeWidth="2" strokeDasharray="4 4" />
        </g>
      )}
      {mode === 'sym' && (
        <g>
          <text x={PX(-4.6) + 10} y={PY(-4.6) - 6} fontSize="14" fontWeight="700" fill={VIOLET} {...halo}>y = x</text>
          <text x={PX(4.6) - 10} y={PY(-4.6) - 6} fontSize="14" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>y = −x</text>
          {twin(p1, 'P₁', VIOLET)}
          {twin(p2, 'P₂', GREEN)}
        </g>
      )}

      {/* 留下的矩形 */}
      {mode === 'area' && stamps.map((s, i) => {
        const ys = k / s, c = STAMP_COLORS[i % STAMP_COLORS.length];
        return (
          <g key={i}>
            <rect x={Math.min(OX, PX(s))} y={Math.min(OY, PY(ys))} width={Math.abs(s) * U} height={Math.abs(ys) * U} fill={c} fillOpacity="0.14" stroke={c} strokeWidth="2.5" strokeDasharray="7 5" />
            <circle cx={PX(s)} cy={PY(ys)} r="5" fill={c} stroke={INK} strokeWidth="2" />
          </g>
        );
      })}

      {/* 当前矩形 + 三角形 OPA */}
      {rect && (
        <g>
          <rect x={rx} y={ry} width={aw} height={ah} fill={YELLOW} fillOpacity="0.5" stroke={INK} strokeWidth="2.5" />
          {mode === 'area' && tri && <polygon points={`${OX},${OY} ${PX(xp)},${PY(yp)} ${PX(xp)},${OY}`} fill={ORANGE} fillOpacity="0.45" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />}
          {mode === 'area' && <line x1={OX} y1={OY} x2={PX(xp)} y2={PY(yp)} stroke={INK} strokeWidth="2.5" strokeDasharray={tri ? undefined : '6 5'} />}
          <path d={`M${PX(xp) - sgn(xp) * mk} ${OY}v${sy * mk}h${sgn(xp) * mk}`} fill="none" stroke={INK} strokeWidth="2" />
          <path d={`M${OX} ${PY(yp) - sy * mk}h${sgn(xp) * mk}v${sy * mk}`} fill="none" stroke={INK} strokeWidth="2" />
          {aw >= 120 && ah >= 64 && (
            <>
              <text x={PX(xp / 3)} y={PY((yp * 2) / 3) + 5} fontSize="15" fontWeight="700" textAnchor="middle" {...halo}>{mode === 'apply' ? `${n2(S)} ${sc.ku}` : tri ? `矩形 ${n2(S)}` : `面积 ${n2(S)}`}</text>
              {mode === 'area' && tri && <text x={PX((xp * 2) / 3)} y={PY(yp / 3) + 5} fontSize="15" fontWeight="700" textAnchor="middle" {...halo}>{`△ ${n2(S / 2)}`}</text>}
            </>
          )}
          {mode === 'area' && (
            <>
              <circle cx={PX(xp)} cy={OY} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
              <circle cx={OX} cy={PY(yp)} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
              <text x={PX(xp)} y={yp > 0 ? OY + 36 : OY - 10} fontSize="15" fontWeight="700" textAnchor="middle" {...halo}>A</text>
              <text x={xp > 0 ? OX + 12 : OX - 12} y={PY(yp) + (yp > 0 ? -8 : 20)} fontSize="15" fontWeight="700" textAnchor={xp > 0 ? 'start' : 'end'} {...halo}>B</text>
            </>
          )}
        </g>
      )}

      {/* 比较增减：从两点向两轴作辅助线 */}
      {mode === 'compare' && xp !== xq && <>{guide(xp, yp, ORANGE, '₁')}{guide(xq, yq, GREEN, '₂')}</>}

      {/* 叠加的一次函数 */}
      {mode === 'line' && (
        <g clipPath="url(#inverse-clip)">
          <line x1={PX(-11)} y1={PY(-11 * m + b)} x2={PX(11)} y2={PY(11 * m + b)} stroke={ORANGE} strokeWidth="4.5" strokeLinecap="round" />
        </g>
      )}

      {/* 坐标轴、刻度 */}
      <line x1="0" x2={W - 4} y1={OY} y2={OY} stroke={INK} strokeWidth="2.5" />
      <line x1={OX} x2={OX} y1={H} y2="4" stroke={INK} strokeWidth="2.5" />
      <polygon points={`${W - 2},${OY} ${W - 14},${OY - 6} ${W - 14},${OY + 6}`} fill={INK} />
      <polygon points={`${OX},2 ${OX - 6},14 ${OX + 6},14`} fill={INK} />
      {mode === 'apply'
        ? <><text x={W - 8} y={OY + 38} fontSize="14" fontWeight="700" textAnchor="end" {...halo}>{sc.x} / {sc.xu}</text><text x={OX - 10} y="20" fontSize="14" fontWeight="700" textAnchor="end" {...halo}>{sc.y} / {sc.yu}</text></>
        : <><text x={W - 14} y={OY + 24} fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">x</text><text x={OX + 16} y="20" fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">y</text></>}

      {/* 双曲线：靠近 y 轴处截断并画箭头，另一端画到画布边缘 */}
      {(mode === 'apply' ? [1] : [1, -1]).map((s) => (
        <g key={s}>
          <path d={branch(k, s, S / Y_END, X_END)} fill="none" stroke={BLUE} strokeWidth="5" strokeLinecap="round" />
          {tip(k, s * (S / Y_END), s * (S / Y_END) * 0.8)}
        </g>
      ))}

      {tickX.map((v) => <text key={`tx${v}`} x={PX(v)} y={OY + 17} fontSize="12" textAnchor="middle" fill="#6B6874" {...halo} strokeWidth="4">{n2(v)}</text>)}
      {tickY.map((v) => <text key={`ty${v}`} x={OX - 7} y={PY(v) + 4} fontSize="12" textAnchor="end" fill="#6B6874" {...halo} strokeWidth="4">{n2(v)}</text>)}
      <text x={OX - 11} y={OY + 18} fontSize="13" fontWeight="700" textAnchor="middle">O</text>

      {mode === 'line' && shown.map((h, i) => (
        <g key={i}>
          <circle cx={PX(h.x)} cy={PY(h.y)} r="8" fill={VIOLET} stroke={INK} strokeWidth="3" />
          <text x={PX(h.x) + (PX(h.x) > 700 ? -12 : 12)} y={PY(h.y) - 12} fontSize="14" fontWeight="700" textAnchor={PX(h.x) > 700 ? 'end' : 'start'} fill={VIOLET} {...halo}>({n2(h.x)}, {n2(h.y)})</text>
        </g>
      ))}

      {/* 可以拖动的点 */}
      {mode !== 'line' && (
        <g className="handle" onPointerDown={grabP}>
          <circle cx={PX(xp)} cy={PY(yp)} r="24" fill="transparent" />
          <circle cx={PX(xp)} cy={PY(yp)} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
          <text x={PX(xp) + (xp > 0 ? 14 : -14)} y={PY(yp) + (yp > 0 ? -12 : 24)} fontSize="16" fontWeight="900" textAnchor={xp > 0 ? 'start' : 'end'} pointerEvents="none" {...halo}>P</text>
        </g>
      )}
      {mode === 'compare' && (
        <g className="handle" onPointerDown={grabQ}>
          <circle cx={PX(xq)} cy={PY(yq)} r="24" fill="transparent" />
          <circle cx={PX(xq)} cy={PY(yq)} r="10" fill={GREEN} stroke={INK} strokeWidth="3" />
          <text x={PX(xq) + (xq > 0 ? 14 : -14)} y={PY(yq) + (yq > 0 ? -12 : 24)} fontSize="16" fontWeight="900" textAnchor={xq > 0 ? 'start' : 'end'} pointerEvents="none" {...halo}>Q</text>
        </g>
      )}

      {/* 数据卡片：放在曲线没有经过的那个象限里 */}
      <g transform={`translate(${cardX} ${cardY})`} pointerEvents="none">
        <rect width={cardW} height={cardH} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {rows.map((r, i) => <text key={i} x="12" y={26 + i * 25} fontSize="14" fontWeight={r.b ? 700 : 500} fill={r.c ?? INK}>{r.t}</text>)}
      </g>
    </svg>
  );

  const stampList = stamps.map((s) => `${n2(Math.abs(s))}×${n2(Math.abs(k / s))}`).join('、');
  const dirWord = pos ? '减小' : '增大';
  const rise = (xq - xp) * (yq - yp) > 0 ? '增大' : '减小';
  const say = warn ? <>{warn}</> :
    mode === 'area'
      ? playing ? <>看：P 在曲线上跑，矩形一会儿又扁又长，一会儿又瘦又高，<b>面积却一直是 {n2(S)}</b>。</>
        : stamps.length >= 3 ? <>留下的矩形有 {stampList}，形状都不同，面积全是 <b>{n2(S)}</b>。因为 y = k/x，所以 xy = k，矩形面积 |x|·|y| = |xy| = <b>|k|</b>。△OPA 是矩形的一半，面积 |k|/2 = <b>{n2(S / 2)}</b>。</>
          : stamps.length > 0 ? <>已经留下 {stamps.length} 个矩形，面积都是 {n2(S)}。再换几个位置留下来，比一比。</>
            : <>拖动黄点 P 沿曲线移动：从 P 向两轴作垂线，围成的矩形（黄色）面积是 |x|·|y| = <b>{n2(S)}</b>。{pos ? '' : 'k 是负数时 P 的纵坐标和横坐标一正一负，面积要取绝对值。'}双曲线无限靠近两轴却永不相交，也不经过原点（x = 0 时 y = k/x 没有意义）。试试「留下矩形」，看形状变了面积变不变。</>
      : mode === 'compare'
        ? xp === xq ? <>P 和 Q 重合了，把其中一个点拖开再比较。</>
          : sameQ ? <>P、Q 都在第{QN[quad(xp, yp)]}象限：x 从 {n2(Math.min(xp, xq))} 增大到 {n2(Math.max(xp, xq))}，y {rise}。k {pos ? '＞' : '＜'} 0，所以<b>在每个象限内，y 随 x 增大而{dirWord}</b>。再把 Q 拖到另一支上试试。</>
            : <>小心：P 在第{QN[quad(xp, yp)]}象限，Q 在第{QN[quad(xq, yq)]}象限。x 增大时 y 反而{rise}，和「k {pos ? '＞' : '＜'} 0 时 y 随 x 增大而{dirWord}」对不上。因为曲线在 y 轴处断开了，<b>增减性只能「在每个象限内」说</b>。</>
        : mode === 'line'
          ? m === 0 && b === 0 ? <>y = 0 就是 x 轴，双曲线永远碰不到 x 轴，所以没有交点。</>
            : hits.length === 0 ? <>联立方程 {poly(m, b, -k)} 的 Δ = {n2(disc)} 小于 0，没有实数解：直线和双曲线<b>没有交点</b>。</>
              : Math.abs(disc) <= 1e-9 && m !== 0 ? <>Δ = 0，方程有两个相等的实数根：直线刚好和双曲线<b>相切</b>，只有 1 个交点 {hitText}。</>
                : <>联立 {lineText(m, b)} 和 {eq}，得 {poly(m, b, -k)}。{m === 0 ? '这是一次方程' : `Δ = ${n2(disc)} 大于 0`}，交点：<b>{hitText}</b>。{shown.length < hits.length ? '有的交点在画面外。' : ''}</>
          : mode === 'sym'
            ? <>双曲线是<b>轴对称图形</b>：关于直线 y = x 和 y = −x 都对称。拖动黄点 P：它关于 y = x 的对称点 P₁ ({n2(p1.x)}, {n2(p1.y)})、关于 y = −x 的对称点 P₂ ({n2(p2.x)}, {n2(p2.y)}) 始终落在曲线上，因为 {n2(k)}/{n2(p1.x)} = {n2(p1.y)}，{n2(k)}/({n2(p2.x)}) = {n2(p2.y)}。</>
            : <>{sc.title}时，{sc.x} 和 {sc.y} 的乘积固定：{sc.rel} = <b>{n2(k)} {sc.ku}</b>，所以 {sc.why}。黄色矩形的面积就是 {sc.kn}。现在 {sc.x} = {n2(xp)} {sc.xu}，{sc.y} = {n2(yp)} {sc.yu}。拖动 P，或者切换下面三道应用题。</>;
  const mood = mode === 'compare' && xp !== xq && !sameQ ? 'oops' : mode === 'line' && hits.length === 0 ? 'think' : mode === 'sym' ? 'wow' : stamps.length >= 3 && mode === 'area' ? 'wow' : 'happy';

  const items: [string, React.ReactNode][] = [
    mode === 'apply' ? ['乘积（定值）', `${sc.rel} = ${n2(k)} ${sc.ku}`] : ['比例系数 k', n2(k)],
    mode === 'apply' ? ['曲线所在象限', '第一象限（都是正数）'] : ['曲线所在象限', pos ? '一、三象限' : '二、四象限'],
    mode === 'line' ? ['直线', lineText(m, b)] : mode === 'sym' ? ['关于 y = x 对称', `P₁ (${n2(p1.x)}, ${n2(p1.y)})`] : ['点 P', `(${n2(xp)}, ${n2(yp)})`],
    mode === 'compare' ? ['点 Q', `(${n2(xq)}, ${n2(yq)})`]
      : mode === 'line' ? ['直线的交点', hitText]
        : mode === 'sym' ? ['关于 y = −x 对称', `P₂ (${n2(p2.x)}, ${n2(p2.y)})`]
          : mode === 'apply' ? ['矩形面积', `${n2(S)} ${sc.ku}`] : ['矩形面积 / △OPA', `${n2(S)} / ${n2(S / 2)}`],
  ];

  return (
    <ItemShell
      id="inverse"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['area', '面积'], ['compare', '比较增减'], ['line', '叠加直线'], ['sym', '对称'], ['apply', '实际应用']]} />
          {mode === 'apply' && <Seg value={scene} onChange={(v) => { sfx.tap(); setScene(v); }} options={[['trip', '路程一定'], ['lever', '杠杆'], ['press', '压强']]} />}
          <Slider label="比例系数 k" value={k} min={mode === 'apply' ? 0.5 : -8} max={8} step={0.5} format={(v) => n2(v)} onChange={changeK} color="var(--cobalt)" />
          {mode === 'area' && (
            <>
              <button type="button" className="btn sm sun" onClick={stamp}>留下矩形{stamps.length ? `（${stamps.length}）` : ''}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setStamps([]); setWarn(''); }} disabled={!stamps.length}>清除</button>
              <button type="button" className="btn sm" onClick={togglePlay}>{playing ? '暂停' : '让 P 自己走'}</button>
              <button type="button" className="btn sm" onClick={() => { sfx.tap(); setTri(!tri); }}>{tri ? '隐藏 △OPA' : '显示 △OPA'}</button>
            </>
          )}
          {mode === 'compare' && (
            <div className="quick">
              <button type="button" onClick={quickSame}>Q 放到 P 同一支上</button>
              <button type="button" onClick={quickCross}>Q 放到另一支上</button>
            </div>
          )}
          {mode === 'line' && (
            <>
              <Slider label="斜率 m" value={m} min={-3} max={3} step={0.5} format={(v) => n2(v)} onChange={setM} color="var(--orange)" />
              <Slider label="截距 b" value={b} min={-5} max={5} step={1} format={(v) => n2(v)} onChange={setB} color="var(--green)" />
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="反比例函数 y = k/x 的图象与直线 y = x + 3 交于 A、B 两点，点 A 的坐标是 (1, 4)。（1）求 k 的值；（2）求点 B 的横坐标；（3）求 △AOB 的面积。"
          fields={[{ label: '（1）k', answer: 4 }, { label: '（2）B 的横坐标', answer: -4 }, { label: '（3）S△AOB', answer: 7.5 }]}
          hint="A 在双曲线上，k = 1 × 4；把 y = x + 3 和 y = k/x 联立得二次方程；△AOB 被 y 轴分成两个三角形，先求直线与 y 轴的交点 C。"
          solution={<p>（1）A(1, 4) 在 y = k/x 上，所以 k = 1 × 4 = 4。（2）联立 y = x + 3 和 y = 4/x：x² + 3x − 4 = 0，即 (x − 1)(x + 4) = 0，x = 1 或 −4，所以 B(−4, −1)，横坐标是 −4。（3）直线 y = x + 3 与 y 轴交于 C(0, 3)：S△AOC = ½ × 3 × 1 = 1.5，S△BOC = ½ × 3 × 4 = 6，所以 S△AOB = 1.5 + 6 = 7.5。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

