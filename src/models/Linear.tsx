import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
// 左边 540 像素是坐标系，右边是推理卡片。横纵每格都是 36 像素，k = 1 的直线才正好是 45°。
const GW = 540, U = 36, OX = 270, OY = 230;
const PX = (x: number) => OX + U * x;
const PY = (y: number) => OY - U * y;
const XM = 7, YM = 6; // 网格点（两点定线、探针）能到的范围
const XV = 7.4; // 画面里能看见的横坐标范围
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874', METAL = '#9AA3B5';
const STAMP_C = [GREEN, VIOLET, ORANGE];
const CIRC = ['①', '②', '③'];
const QN = ['', '一', '二', '三', '四'];
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const CARD_X = 552, CARD_W = 256;
const STEP_T = 1.4; // 分步求解：每一步 1.4 秒
const NSTEP = 7;

type Mode = 'kb' | 'two' | 'ineq';
type Rel = 'gt' | 'lt' | 'ge' | 'le';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Pt = { x: number; y: number };
type Ln = { k: number; b: number };
type Row = { t: string; c?: string; b?: boolean; s?: number; gap?: number };

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const neg = (s: string) => s.replace(/-/g, '−');
/** 数写成文字：整数、0.5 的倍数照常写，其他有理数写成最简分数（待定系数法常会算出 2/3 这样的数）。 */
const rs = (v: number): string => {
  if (!Number.isFinite(v)) return '∞';
  if (Math.abs(v - Math.round(v)) < 1e-9) return neg(String(Math.round(v) || 0));
  if (Math.abs(v * 2 - Math.round(v * 2)) < 1e-9) return neg(String(Math.round(v * 2) / 2));
  for (let q = 3; q <= 400; q++) {
    const p = v * q;
    if (Math.abs(p - Math.round(p)) < 1e-7) { const P = Math.round(p), g = gcd(P, q); return neg(`${P / g}/${q / g}`); }
  }
  return neg(String(Math.round(v * 100) / 100));
};
/** 分数后面补一个近似值，方便估计大小。 */
const rsx = (v: number) => (rs(v).includes('/') ? `${rs(v)} ≈ ${neg(String(Math.round(v * 100) / 100))}` : rs(v));
/** 负数放进括号：用在乘法里，如 4 − (−2) × 1。 */
const pr = (s: string) => (s.startsWith('−') ? `(${s})` : s);
/** kx 这一项：1、−1 不写，分数加括号。 */
const kxs = (k: number) => {
  if (k === 1) return 'x';
  if (k === -1) return '−x';
  const s = rs(k);
  return s.includes('/') ? (k < 0 ? `−(${s.slice(1)})x` : `(${s})x`) : `${s}x`;
};
const plusB = (b: number) => (b === 0 ? '' : b > 0 ? ` + ${rs(b)}` : ` − ${rs(-b)}`);
const expr = (l: Ln) => `${kxs(l.k)}${plusB(l.b)}`;
const lineText = (l: Ln) => `y = ${expr(l)}`;
const quadsOf = (l: Ln) => (l.b === 0 ? (l.k > 0 ? [1, 3] : [2, 4]) : l.k > 0 ? (l.b > 0 ? [1, 2, 3] : [1, 3, 4]) : l.b > 0 ? [1, 2, 4] : [2, 3, 4]);
const quadText = (l: Ln) => quadsOf(l).map((q) => QN[q]).join('、');
const same = (p: Ln, q: Ln) => p.k === q.k && p.b === q.b;
const meet = (p: Ln, q: Ln): Pt => { const x = (q.b - p.b) / (p.k - q.k); return { x, y: p.k * x + p.b }; };
const inView = (p: Pt) => Math.abs(p.x) <= XV && Math.abs(p.y) <= 6.2;
const rays = (slope: number) => [Math.atan(slope), Math.atan(slope) + Math.PI];

/**
 * 点旁边的标签放在哪：四个斜方向里，挑离经过这个点的线（rays 是这些线的方向角）最远、又不出坐标区的一个。
 * 返回文字的位置和对齐方式。
 */
const tagAt = (P: Pt, dirs: number[], w = 74) => {
  const diag: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const gap = (a: number) => (dirs.length ? Math.min(...dirs.map((r) => Math.abs((((a - r + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI))) : 1);
  const order = [...diag].sort((p, q) => gap(Math.atan2(q[1], q[0])) - gap(Math.atan2(p[1], p[0])));
  const place = ([dx, dy]: [number, number]) => ({ x: PX(P.x) + dx * 13, y: PY(P.y) + (dy > 0 ? -12 : 24), anchor: (dx > 0 ? 'start' : 'end') as 'start' | 'end' });
  for (const d of order) {
    const p = place(d);
    const x0 = d[0] > 0 ? p.x : p.x - w, x1 = d[0] > 0 ? p.x + w : p.x;
    if (x0 >= 4 && x1 <= GW - 4 && p.y - 14 >= 4 && p.y + 3 <= H - 4) return p;
  }
  return place(order[0]);
};

/** 阶梯放在哪里：最多 3 级，整个阶梯都要在画面里，尽量从 y 轴（x = 0）出发。 */
const stairsOf = (l: Ln) => {
  for (let n = 3; n >= 1; n--) {
    let best: number | null = null, score = Infinity;
    for (let s = -XM; s + n <= XM; s++) {
      let ok = true;
      for (let i = 0; i <= n; i++) { const y = l.k * (s + i) + l.b; if (y < -5.6 || y > 5.6) { ok = false; break; } }
      const sc = Math.abs(s) * 2 + (s < 0 ? 1 : 0);
      if (ok && sc < score) { score = sc; best = s; }
    }
    if (best !== null) return { s: best, n };
  }
  return null;
};
/** 直线从坐标区右侧（或上、下边）离开的位置，用来放编号。 */
const exitOf = (l: Ln): Pt => {
  const xr = 7.1, yr = l.k * xr + l.b;
  if (Math.abs(yr) <= 5.8) return { x: xr, y: yr };
  const yE = l.k > 0 ? 5.8 : -5.8;
  return { x: (yE - l.b) / l.k, y: yE };
};

type Two = { kind: 'same' | 'vertical' | 'flat' | 'ok'; k: number; b: number; x0: number; area: number; dx: number; dy: number };
/** 待定系数法：由两点求 k、b，以及与两轴围成的三角形面积。分子分母都是整数，最后再除。 */
const solveTwo = (A: Pt, B: Pt): Two => {
  const dx = B.x - A.x, dy = B.y - A.y;
  if (dx === 0) return { kind: dy === 0 ? 'same' : 'vertical', k: 0, b: 0, x0: A.x, area: 0, dx, dy };
  if (dy === 0) return { kind: 'flat', k: 0, b: A.y, x0: 0, area: 0, dx, dy };
  const num = A.y * B.x - A.x * B.y; // b = num / dx，与 x 轴交点 x0 = −num / dy
  return { kind: 'ok', k: dy / dx, b: num / dx, x0: -num / dy, area: Math.abs((num * num) / (dx * dy)) / 2, dx, dy };
};
/** 把点代入 y = kx + b 得到的方程，如「3k + b = 0」「b = 4」。 */
const subst = (P: Pt) => `${P.x === 0 ? '' : `${P.x === 1 ? '' : P.x === -1 ? '−' : rs(P.x)}k + `}b = ${rs(P.y)}`;
const coefK = (v: number) => (v === 1 ? '' : v === -1 ? '−' : rs(v));

export default function Linear() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('kb');
  const [k, setK] = useState(2);
  const [b, setB] = useState(-1);
  const [stamps, setStamps] = useState<Ln[]>([]);
  const [pa, setPa] = useState<Pt>({ x: 1, y: 4 });
  const [pb, setPb] = useState<Pt>({ x: 3, y: 0 });
  const [step, setStep] = useState<number | null>(null); // 分步求解进行到第几步；null 表示全部显示
  const clock = useRef(0);
  const [rel, setRel] = useState<Rel>('gt');
  const [t, setT] = useState(3); // 探针的横坐标
  const [warn, setWarn] = useState('');
  const seen = useRef({ pos: false, neg: false });
  const { tasks, complete } = useTasks('linear', [
    '留下一条直线，再只调 b，调出一条和它平行的直线',
    '在「两点定线」里拖动 A、B，使直线与两坐标轴围成的三角形面积是 6',
    '在「解不等式」里，k 取正、取负各看一次 kx + b ＞ 0 的解集',
    '算出练一练里的答案',
  ]);

  const cur: Ln = { k, b };
  const last = stamps.length ? stamps[stamps.length - 1] : null;
  const lastNo = stamps.length - 1;
  const x0 = -b / k;
  const P = last && !same(last, cur) && last.k !== k ? meet(last, cur) : null; // 与上一条留下的直线的交点

  // ---------- 操作 ----------
  const noteSign = (kk: number) => {
    if (kk > 0) seen.current.pos = true; else seen.current.neg = true;
    if (seen.current.pos && seen.current.neg) complete(2);
  };
  const checkParallel = (l: Ln) => { if (stamps.some((s) => s.k === l.k && s.b !== l.b)) complete(0); };
  const changeK = (v: number) => {
    // k = 0 时 y = b 是常函数，不是一次函数：滑块经过 0 时直接跳到另一边
    const nv = v === 0 ? (k > 0 ? -0.5 : 0.5) : v;
    if (nv === k) return;
    setK(nv);
    setWarn(v === 0 ? 'k = 0 时 y = b 是常函数，不是一次函数（一次函数要求 k ≠ 0），所以滑块跳过了 0。' : '');
    checkParallel({ k: nv, b });
    if (mode === 'ineq') noteSign(nv);
  };
  const changeB = (v: number) => {
    if (v === b) return;
    setB(v);
    setWarn('');
    checkParallel({ k, b: v });
  };
  const stamp = () => {
    if (stamps.some((s) => same(s, cur))) { sfx.fail(); setWarn('这条直线已经留过了：先调 k 或 b，再留下新的一条。'); return; }
    setStamps([...stamps, cur].slice(-3));
    setWarn('');
    sfx.pop();
  };
  const switchMode = (m: Mode) => {
    setMode(m);
    setWarn('');
    setStep(null);
    if (m === 'ineq') noteSign(k);
  };

  const pick = (ev: PointerEvent): Pt => {
    const p = svgPoint(svg.current, ev.clientX, ev.clientY);
    return { x: clamp(Math.round((p.x - OX) / U), -XM, XM), y: clamp(Math.round((OY - p.y) / U), -YM, YM) };
  };
  const grab = (which: 'A' | 'B') => (e: React.PointerEvent) => {
    sfx.tap();
    setStep(null);
    const other = which === 'A' ? pb : pa;
    let lastP = which === 'A' ? pa : pb;
    startDrag(e, (ev) => {
      const q = pick(ev);
      if ((q.x === lastP.x && q.y === lastP.y) || (q.x === other.x && q.y === other.y)) return; // 两点不能重合
      lastP = q;
      sfx.tick(0.5);
      if (which === 'A') setPa(q); else setPb(q);
      const r = which === 'A' ? solveTwo(q, other) : solveTwo(other, q);
      if (r.kind === 'ok' && r.b !== 0 && Math.abs(r.area - 6) < 1e-9) { complete(1); sfx.ding(); }
    });
  };
  const grabProbe = (e: React.PointerEvent) => {
    sfx.tap();
    let lastT = t;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const nt = clamp(Math.round(((p.x - OX) / U) * 2) / 2, -XM, XM);
      if (nt !== lastT) { lastT = nt; sfx.tick((nt + XM) / (2 * XM)); setT(nt); }
    });
  };

  // ---------- 两点定线 ----------
  const two = solveTwo(pa, pb);
  const twoLine: Ln = { k: two.k, b: two.b };
  const okTwo = two.kind === 'ok';
  const hasK = two.kind === 'ok' || two.kind === 'flat';
  const shown = step ?? NSTEP; // 已经显示到第几步
  const playSolve = () => { sfx.whoosh(); clock.current = 0; setStep(0); };
  useRaf(step !== null, (dt) => {
    clock.current += dt;
    const s = Math.floor(clock.current / STEP_T);
    if (s >= NSTEP) { setStep(null); sfx.success(); return; }
    if (s !== step) { setStep(s); sfx.pop(); }
  });

  // ---------- 解不等式 ----------
  const above = rel === 'gt' || rel === 'ge'; // 找直线在 x 轴上方的部分
  const strict = rel === 'gt' || rel === 'lt';
  const sym = { gt: '＞', lt: '＜', ge: '≥', le: '≤' }[rel];
  const toRight = above === k > 0; // 解集在交点右边（x 大于交点）
  const solText = `x ${toRight ? (strict ? '＞' : '≥') : strict ? '＜' : '≤'} ${rs(x0)}`;
  const yt = k * t + b;
  const tOk = rel === 'gt' ? yt > 1e-9 : rel === 'lt' ? yt < -1e-9 : rel === 'ge' ? yt > -1e-9 : yt < 1e-9;
  const flipped = k < 0;

  // ---------- 右侧推理卡片 ----------
  const rows: Row[] = [];
  if (mode === 'kb') {
    rows.push({ t: lineText(cur), c: BLUE, b: true, s: 18 });
    rows.push({ t: '', gap: 70 }); // 阶梯数值表
    rows.push({ t: k > 0 ? 'k ＞ 0：y 随 x 增大而增大' : 'k ＜ 0：y 随 x 增大而减小', c: k > 0 ? GREEN : RED, b: true });
    rows.push({ t: b === 0 ? 'b = 0：过原点，是正比例函数' : `与 y 轴交于 (0, ${rs(b)})，b = ${rs(b)}` });
    if (b !== 0) rows.push({ t: `与 x 轴交于 (${rs(x0)}, 0)` });
    rows.push({ t: `图像经过第${quadText(cur)}象限` });
    stamps.forEach((s, i) => rows.push({ t: `${CIRC[i]} ${lineText(s)}`, c: STAMP_C[i], b: i === lastNo }));
    if (last) {
      if (same(last, cur)) rows.push({ t: `与 ${CIRC[lastNo]} 重合：先调 k 或 b`, c: GRAY });
      else if (last.k === k) {
        rows.push({ t: `k 相同、b 不同 → 与 ${CIRC[lastNo]} 平行`, c: GREEN, b: true });
        rows.push({ t: '联立的方程组无解（没有交点）' });
      } else if (P) {
        rows.push({ t: `k 不同 → 与 ${CIRC[lastNo]} 相交`, b: true });
        rows.push({ t: `联立：${expr(last)} = ${expr(cur)}` });
        rows.push({ t: `x = ${rs(P.x)}，y = ${rs(P.y)}`, c: VIOLET, b: true });
        rows.push({ t: '交点坐标就是方程组的解', c: VIOLET });
      }
    }
  } else if (mode === 'two') {
    rows.push({ t: '设 y = kx + b，把两点代入：', b: true, s: 15 });
    if (two.kind === 'same') rows.push({ t: 'A、B 重合，确定不了直线', c: RED, b: true });
    else if (two.kind === 'vertical') {
      rows.push({ t: `A：${subst(pa)}　①`, c: ORANGE });
      rows.push({ t: `B：${subst(pb)}　②`, c: GREEN });
      rows.push({ t: '① ② 左边一样、右边不同：', c: RED, b: true });
      rows.push({ t: '方程组无解', c: RED, b: true });
      rows.push({ t: `x = ${rs(pa.x)} 是一条竖直线：` });
      rows.push({ t: '一个 x 对应无数个 y，不是函数' });
    } else {
      if (shown >= 1) rows.push({ t: `A(${rs(pa.x)}, ${rs(pa.y)})：${subst(pa)}　①`, c: ORANGE });
      if (shown >= 2) rows.push({ t: `B(${rs(pb.x)}, ${rs(pb.y)})：${subst(pb)}　②`, c: GREEN });
      if (shown >= 3) {
        rows.push({ t: `② − ①：${coefK(two.dx)}k = ${rs(two.dy)}${two.dx === 1 ? '' : `，k = ${rs(two.k)}`}`, b: true });
        rows.push({ t: `（就是 Δy ÷ Δx = ${rs(two.dy)} ÷ ${pr(rs(two.dx))}）`, c: GRAY });
      }
      if (shown >= 4) {
        if (pa.x === 0) rows.push({ t: `由 ①：b = ${rs(two.b)}`, b: true });
        else {
          rows.push({ t: '代入 ① 求 b：', b: true });
          rows.push({ t: `b = ${rs(pa.y)} − ${pr(rs(two.k))} × ${pr(rs(pa.x))} = ${rs(two.b)}`, b: true });
        }
      }
      if (shown >= 5) {
        if (two.kind === 'flat') {
          rows.push({ t: `∴ y = ${rs(two.b)}（k = 0）`, c: RED, b: true, s: 16 });
          rows.push({ t: '常函数，不是一次函数', c: RED });
        } else rows.push({ t: `∴ ${lineText(twoLine)}`, c: BLUE, b: true, s: 17 });
      }
      if (shown >= 6 && okTwo) {
        if (two.b === 0) rows.push({ t: '过原点，围不成三角形', c: GRAY });
        else {
          rows.push({ t: `与 y 轴交点 (0, ${rs(two.b)})` });
          rows.push({ t: `与 x 轴交点 (${rs(two.x0)}, 0)` });
          rows.push({ t: `S = ½ × ${rs(Math.abs(two.b))} × ${rs(Math.abs(two.x0))} = ${rs(two.area)}`, c: '#8A6D00', b: true });
        }
      }
    }
  } else {
    rows.push({ t: lineText(cur), c: BLUE, b: true, s: 18 });
    rows.push({ t: `① 方程 ${expr(cur)} = 0`, b: true });
    rows.push({ t: `看交点 (${rs(x0)}, 0)：x = ${rs(x0)}`, c: VIOLET });
    rows.push({ t: `② 不等式 ${expr(cur)} ${sym} 0`, b: true });
    rows.push({ t: `看 x 轴${above ? '上方' : '下方'}${strict ? '' : '（含交点）'}：${solText}`, c: GREEN, b: true });
    rows.push({ t: '③ 代数法核对：', b: true });
    rows.push({ t: `${kxs(k)} ${sym} ${rs(-b)}` });
    if (flipped) {
      rows.push({ t: `两边除以负数 ${rs(k)}，`, c: RED, b: true });
      rows.push({ t: `不等号变向：${solText}`, c: RED, b: true });
    } else rows.push({ t: `两边除以 ${rs(k)}：${solText}` });
    rows.push({ t: `探针：x = ${rs(t)}，y = ${rs(yt)} ${tOk ? '✔' : '✘'}`, c: tOk ? GREEN : RED, b: true });
    if (Math.abs(x0) > XV) rows.push({ t: '（交点在画面外）', c: GRAY });
  }
  let cy = 22, tableY = 0;
  const rowEls = rows.map((r, i) => {
    if (r.gap) { tableY = cy + 2; cy += r.gap; return null; }
    const s = r.s ?? 14;
    cy += s + 9;
    return <text key={i} x={CARD_X + 12} y={cy} fontSize={s} fontWeight={r.b ? 700 : 500} fill={r.c ?? INK}>{r.t}</text>;
  });
  const cardH = cy - 12 + 14;
  // 「调 k 和 b」：x 每增加 1，y 增加 k 的数值表
  const table = mode === 'kb' && (
    <g transform={`translate(${CARD_X + 12} ${tableY})`}>
      <text x="0" y="16" fontSize="13" fill={GRAY} fontStyle="italic">x</text>
      <text x="0" y="38" fontSize="13" fill={GRAY} fontStyle="italic">y</text>
      {[0, 1, 2, 3].map((x, i) => (
        <g key={i}>
          <text x={40 + i * 52} y="16" fontSize="13" textAnchor="middle">{x}</text>
          <text x={40 + i * 52} y="38" fontSize="14" fontWeight="700" textAnchor="middle" fill={BLUE}>{rs(k * x + b)}</text>
          {i > 0 && (
            <g>
              <path d={`M${40 + (i - 1) * 52 + 8} 45q18 12 36 0`} fill="none" stroke={ORANGE} strokeWidth="2" />
              <text x={40 + (i - 0.5) * 52} y="67" fontSize="12" fontWeight="700" textAnchor="middle" fill={ORANGE}>{k > 0 ? '+' : ''}{rs(k)}</text>
            </g>
          )}
        </g>
      ))}
    </g>
  );

  // ---------- 画面元素 ----------
  const fullLine = (l: Ln, color: string, width: number, dash?: string, op = 1) => (
    <line x1={PX(-9)} y1={PY(-9 * l.k + l.b)} x2={PX(9)} y2={PY(9 * l.k + l.b)} stroke={color} strokeWidth={width} strokeDasharray={dash} strokeOpacity={op} strokeLinecap="round" />
  );
  const stairsEl = (l: Ln, op = 1, labels = true) => {
    const st = stairsOf(l);
    if (!st) return null;
    const y0 = l.k * st.s + l.b;
    return (
      <g opacity={op}>
        {Array.from({ length: st.n }, (_, i) => {
          const x = st.s + i, y = l.k * x + l.b;
          return (
            <g key={i}>
              <line x1={PX(x)} y1={PY(y)} x2={PX(x + 1)} y2={PY(y)} stroke={GREEN} strokeWidth="3" strokeLinecap="round" />
              <line x1={PX(x + 1)} y1={PY(y)} x2={PX(x + 1)} y2={PY(y + l.k)} stroke={ORANGE} strokeWidth="3" strokeLinecap="round" />
            </g>
          );
        })}
        {labels && (
          <g fontWeight="700" fontSize="13">
            <text x={PX(st.s + 0.5)} y={l.k > 0 ? PY(y0) + 17 : PY(y0) - 8} textAnchor="middle" fill={GREEN} {...halo}>+1</text>
            <text x={PX(st.s + 1) + 6} y={PY(y0 + l.k / 2) + 5} fill={ORANGE} {...halo}>{l.k > 0 ? '+' : ''}{rs(l.k)}</text>
          </g>
        )}
      </g>
    );
  };
  // 与两轴的交点：标签放在直线不经过的一侧
  const yTag = (l: Ln) => <text x={OX - 10} y={l.k > 0 ? PY(l.b) - 10 : PY(l.b) + 21} fontSize="13" fontWeight="700" textAnchor="end" {...halo}>(0, {rs(l.b)})</text>;
  const xTag = (X0: number, slope: number) => <text x={slope > 0 ? PX(X0) - 8 : PX(X0) + 8} y={OY - 10} fontSize="13" fontWeight="700" textAnchor={slope > 0 ? 'end' : 'start'} {...halo}>({rs(X0)}, 0)</text>;

  // 和标签重叠的刻度数字不画
  const hideY = mode === 'kb' ? b : mode === 'two' && okTwo && shown >= 4 ? two.b : null;
  const tickX = Array.from({ length: 2 * XM + 1 }, (_, i) => i - XM).filter((v) => v !== 0 && !(mode === 'ineq' && Math.abs(v - t) < 0.6));
  const tickY = Array.from({ length: 2 * YM + 1 }, (_, i) => i - YM).filter((v) => v !== 0 && v !== hideY);
  const quads = quadsOf(cur);

  // 解不等式：x 轴上的解集（射线）
  const xa = clamp(x0, -XV, XV), xEnd = toRight ? XV : -XV;
  const solBand = (toRight ? x0 < XV : x0 > -XV) && (
    <g>
      <line x1={PX(xa)} y1={OY} x2={PX(xEnd) - (toRight ? 10 : -10)} y2={OY} stroke={GREEN} strokeWidth="9" strokeOpacity="0.55" strokeLinecap="round" />
      <polygon points={toRight ? `${PX(xEnd) + 4},${OY} ${PX(xEnd) - 10},${OY - 9} ${PX(xEnd) - 10},${OY + 9}` : `${PX(xEnd) - 4},${OY} ${PX(xEnd) + 10},${OY - 9} ${PX(xEnd) + 10},${OY + 9}`} fill={GREEN} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
    </g>
  );
  const ytClamp = clamp(yt, -6.2, 6.2);
  const probeTag = PX(t) > GW - 110 ? { x: PX(t) - 12, a: 'end' as const } : { x: PX(t) + 12, a: 'start' as const };

  // 两点定线：阶梯三角形 A → C → B，标签不出坐标区
  const C: Pt = { x: pb.x, y: pa.y };
  const dxLabelY = (() => { const up = PY(pa.y) - 9, down = PY(pa.y) + 20; const want = two.dy < 0 ? up : down; return want < 16 ? down : want > H - 6 ? up : want; })();
  // Δy 标签放在竖边外侧（远离三角形）；外侧放不下时放到另一侧
  const dyRight = two.dx > 0 ? PX(pb.x) + 90 <= GW : PX(pb.x) - 90 < 4;
  const dirA = hasK ? [...rays(two.k), two.dx > 0 ? 0 : Math.PI] : [Math.PI / 2, -Math.PI / 2];
  const dirB = hasK ? [...rays(two.k), pa.y > pb.y ? Math.PI / 2 : -Math.PI / 2] : [Math.PI / 2, -Math.PI / 2];
  const tagA = tagAt(pa, dirA), tagB = tagAt(pb, dirB);

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="一次函数 y = kx + b 的图像">
      <defs><clipPath id="linear-plot"><rect width={GW} height={H} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <g clipPath="url(#linear-plot)">
        {Array.from({ length: 17 }, (_, i) => i - 8).map((v) => <line key={`gx${v}`} x1={PX(v)} x2={PX(v)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" />)}
        {Array.from({ length: 15 }, (_, i) => i - 7).map((v) => <line key={`gy${v}`} x1="0" x2={GW} y1={PY(v)} y2={PY(v)} stroke={INK} strokeOpacity="0.07" />)}
        {mode === 'ineq' && <rect x="0" y={above ? 0 : OY} width={GW} height={above ? OY : H - OY} fill={GREEN} fillOpacity="0.06" />}
        {mode === 'kb' && ([[1, GW - 22, 30], [2, 22, 30], [3, 22, H - 12], [4, GW - 22, H - 12]] as [number, number, number][]).map(([q, x, y]) => (
          <text key={q} x={x} y={y} fontSize="19" fontWeight="900" textAnchor="middle" fill={quads.includes(q) ? ORANGE : '#D3D1DA'} {...halo}>{['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ'][q]}</text>
        ))}

        {/* 两点定线：与两轴围成的直角三角形 */}
        {mode === 'two' && okTwo && two.b !== 0 && shown >= 6 && (
          <g>
            <polygon points={`${OX},${OY} ${OX},${PY(two.b)} ${PX(two.x0)},${OY}`} fill={YELLOW} fillOpacity="0.45" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            <path d={`M${OX + Math.sign(two.x0) * 10} ${OY}V${OY - Math.sign(two.b) * 10}H${OX}`} fill="none" stroke={INK} strokeWidth="2" />
            {Math.abs(two.x0) * U >= 70 && Math.abs(two.b) * U >= 50 && (
              <text x={PX(two.x0 / 3)} y={PY(two.b / 3) + 5} fontSize="14" fontWeight="700" textAnchor="middle" {...halo}>S = {rs(two.area)}</text>
            )}
          </g>
        )}
      </g>

      {/* 坐标轴 */}
      <line x1="0" x2={GW - 8} y1={OY} y2={OY} stroke={INK} strokeWidth="2.5" />
      <line x1={OX} x2={OX} y1={H} y2="6" stroke={INK} strokeWidth="2.5" />
      <polygon points={`${GW - 4},${OY} ${GW - 16},${OY - 6} ${GW - 16},${OY + 6}`} fill={INK} />
      <polygon points={`${OX},2 ${OX - 6},14 ${OX + 6},14`} fill={INK} />
      <text x={GW - 14} y={OY + 24} fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">x</text>
      <text x={OX + 16} y="18" fontSize="15" fontWeight="700" textAnchor="middle" fontStyle="italic">y</text>
      <text x={OX - 11} y={OY + 18} fontSize="13" fontWeight="700" textAnchor="middle">O</text>

      <g clipPath="url(#linear-plot)">
        {/* 调 k 和 b：留下的直线（平行时把它的阶梯也画出来比一比）、当前直线、阶梯 */}
        {mode === 'kb' && stamps.map((s, i) => (
          <g key={i}>
            {fullLine(s, STAMP_C[i], 3.5, '9 6', 0.9)}
            {i === lastNo && s.k === k && s.b !== b && stairsEl(s, 0.45, false)}
          </g>
        ))}
        {mode === 'kb' && fullLine(cur, BLUE, 5)}
        {mode === 'kb' && stairsEl(cur)}

        {/* 解不等式：满足不等式的那一段变绿 */}
        {mode === 'ineq' && fullLine(cur, METAL, 4)}
        {mode === 'ineq' && <line x1={PX(x0)} y1={OY} x2={PX(toRight ? 9 : -9)} y2={PY(k * (toRight ? 9 : -9) + b)} stroke={GREEN} strokeWidth="6.5" strokeLinecap="round" />}
        {mode === 'ineq' && Math.abs(x0) <= XV && <line x1={PX(x0)} x2={PX(x0)} y1="8" y2={H - 8} stroke={VIOLET} strokeWidth="2" strokeDasharray="6 5" />}
        {mode === 'ineq' && <text x={GW - 14} y={above ? 26 : H - 12} fontSize="13" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>{above ? 'x 轴上方：y ＞ 0' : 'x 轴下方：y ＜ 0'}</text>}

        {/* 两点定线：直线和阶梯三角形 */}
        {mode === 'two' && two.kind === 'vertical' && <line x1={PX(pa.x)} x2={PX(pa.x)} y1="0" y2={H} stroke={RED} strokeWidth="4" strokeDasharray="10 7" />}
        {mode === 'two' && hasK && shown >= 5 && fullLine(twoLine, two.kind === 'flat' ? RED : BLUE, 5, two.kind === 'flat' ? '10 7' : undefined)}
        {mode === 'two' && hasK && shown >= 3 && (
          <g>
            <line x1={PX(pa.x)} y1={PY(pa.y)} x2={PX(C.x)} y2={PY(C.y)} stroke={ORANGE} strokeWidth="3" strokeDasharray="7 5" />
            {two.dy !== 0 && <line x1={PX(C.x)} y1={PY(C.y)} x2={PX(pb.x)} y2={PY(pb.y)} stroke={GREEN} strokeWidth="3" strokeDasharray="7 5" />}
            <text x={PX((pa.x + pb.x) / 2)} y={dxLabelY} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>Δx = {rs(two.dx)}</text>
            {two.dy !== 0 && <text x={dyRight ? PX(pb.x) + 9 : PX(pb.x) - 9} y={PY((pa.y + pb.y) / 2) + 5} fontSize="13" fontWeight="700" textAnchor={dyRight ? 'start' : 'end'} fill={GREEN} {...halo}>Δy = {rs(two.dy)}</text>}
          </g>
        )}
      </g>

      {/* 刻度 */}
      {tickX.map((v) => <text key={`tx${v}`} x={PX(v)} y={OY + 17} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{rs(v)}</text>)}
      {tickY.map((v) => <text key={`ty${v}`} x={OX - 7} y={PY(v) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{rs(v)}</text>)}

      {/* 调 k 和 b：截距、留下的直线编号、交点 */}
      {mode === 'kb' && (b === 0 ? (
        <g>
          <circle cx={OX} cy={OY} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          <text x={k > 0 ? OX - 12 : OX + 12} y={OY - 10} fontSize="13" fontWeight="700" textAnchor={k > 0 ? 'end' : 'start'} {...halo}>过原点</text>
        </g>
      ) : (
        <g>
          <circle cx={OX} cy={PY(b)} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          {yTag(cur)}
          {Math.abs(x0) <= XV && <circle cx={PX(x0)} cy={OY} r="6" fill="#fff" stroke={INK} strokeWidth="2.5" />}
          {Math.abs(x0) <= XV && xTag(x0, k)}
        </g>
      ))}
      {mode === 'kb' && stamps.map((s, i) => {
        const e = exitOf(s), tg = tagAt(e, rays(s.k), 20);
        return <text key={i} x={tg.x} y={tg.y} fontSize="15" fontWeight="900" textAnchor={tg.anchor} fill={STAMP_C[i]} {...halo}>{CIRC[i]}</text>;
      })}
      {mode === 'kb' && P && inView(P) && (() => {
        const tg = tagAt(P, [...rays(k), ...rays(last ? last.k : 0)], 96);
        return (
          <g>
            <circle cx={PX(P.x)} cy={PY(P.y)} r="8" fill={VIOLET} stroke={INK} strokeWidth="3" />
            <text x={tg.x} y={tg.y} fontSize="14" fontWeight="700" textAnchor={tg.anchor} fill={VIOLET} {...halo}>P({rs(P.x)}, {rs(P.y)})</text>
          </g>
        );
      })()}

      {/* 解不等式：解集、方程的解、探针 */}
      {mode === 'ineq' && solBand}
      {mode === 'ineq' && Math.abs(x0) <= XV && (
        <g>
          <circle cx={PX(x0)} cy={OY} r="7" fill={strict ? '#fff' : GREEN} stroke={INK} strokeWidth="2.5" />
          <text x={k > 0 ? PX(x0) - 9 : PX(x0) + 9} y={OY - 11} fontSize="13" fontWeight="700" textAnchor={k > 0 ? 'end' : 'start'} fill={VIOLET} {...halo}>x = {rs(x0)}</text>
        </g>
      )}
      {mode === 'ineq' && (
        <g>
          <line x1={PX(t)} y1={OY} x2={PX(t)} y2={PY(ytClamp)} stroke={tOk ? GREEN : RED} strokeWidth="2.5" strokeDasharray="5 4" />
          {Math.abs(yt) <= 6.2 && <circle cx={PX(t)} cy={PY(yt)} r="6" fill={tOk ? GREEN : RED} stroke={INK} strokeWidth="2" />}
          <text x={probeTag.x} y={clamp(PY(ytClamp) + (yt >= 0 ? -6 : 16), 18, H - 6)} fontSize="13" fontWeight="700" textAnchor={probeTag.a} fill={tOk ? GREEN : RED} {...halo}>y = {rs(yt)} {tOk ? '✔' : '✘'}</text>
          <g className="handle" onPointerDown={grabProbe}>
            <circle cx={PX(t)} cy={OY + 8} r="22" fill="transparent" />
            <path d={`M${PX(t)} ${OY - 2}l-9 16h18z`} fill={VIOLET} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            <text x={PX(t)} y={OY + 31} fontSize="12" fontWeight="700" textAnchor="middle" fill={VIOLET} pointerEvents="none" {...halo}>探针 {rs(t)}</text>
          </g>
        </g>
      )}

      {/* 两点定线：截距、A、B */}
      {mode === 'two' && okTwo && shown >= 4 && (
        <g>
          <circle cx={OX} cy={PY(two.b)} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          {two.b !== 0 && yTag(twoLine)}
        </g>
      )}
      {mode === 'two' && okTwo && shown >= 6 && two.b !== 0 && Math.abs(two.x0) <= XV && (
        <g>
          <circle cx={PX(two.x0)} cy={OY} r="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
          {xTag(two.x0, two.k)}
        </g>
      )}
      {mode === 'two' && ([['A', pa, ORANGE, tagA, 1], ['B', pb, GREEN, tagB, 2]] as const).map(([name, p, c, tg, at]) => (
        <g key={name} className="handle" onPointerDown={grab(name)}>
          <circle cx={PX(p.x)} cy={PY(p.y)} r="24" fill="transparent" />
          {step === at && <circle cx={PX(p.x)} cy={PY(p.y)} r="17" fill="none" stroke={c} strokeWidth="3" opacity="0.75" />}
          <circle cx={PX(p.x)} cy={PY(p.y)} r="10" fill={c} stroke={INK} strokeWidth="3" />
          <text x={tg.x} y={tg.y} fontSize="15" fontWeight="900" textAnchor={tg.anchor} pointerEvents="none" {...halo}>{name}({rs(p.x)}, {rs(p.y)})</text>
        </g>
      ))}

      {/* 右侧推理卡片 */}
      <g pointerEvents="none">
        <rect x={CARD_X} y="12" width={CARD_W} height={cardH} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {rowEls}
        {table}
        {mode === 'two' && step !== null && <text x={CARD_X + CARD_W - 12} y="36" fontSize="12" fontWeight="700" textAnchor="end" fill={GRAY}>第 {step + 1}/{NSTEP} 步</text>}
      </g>
    </svg>
  );

  // ---------- 讲解 ----------
  const talk = ((): { text: ReactNode; mood: Mood } => {
    if (warn) return { text: <>{warn}</>, mood: 'oops' };
    if (mode === 'kb') {
      const up = k > 0;
      const head = <>现在是 <b>{lineText(cur)}</b>。看阶梯：x 每增加 1，y 就{up ? '增加' : '减少'} {rs(Math.abs(k))}——这个「每一步的变化量」就是 <b>k = {rs(k)}</b>，所以 y 随 x 增大而{up ? '增大' : '减小'}，直线从左到右{up ? '上升' : '下降'}；|k| 越大，阶梯越陡。</>;
      if (!last) return { text: <>{head}{b === 0 ? ' b = 0，直线过原点，这时是正比例函数 y = kx。' : ` b = ${rs(b)} 是直线与 y 轴交点 (0, ${rs(b)}) 的纵坐标。`}点「留下这条线」，再调 k 或 b 做比较。</>, mood: 'happy' };
      if (same(last, cur)) return { text: <>已经留下 {CIRC[lastNo]}（虚线），现在蓝线和它重合。先<b>只拖 b</b>，看两条线是什么关系；再改 k 试试。</>, mood: 'think' };
      if (last.k === k) {
        const d = b - last.b;
        return { text: <>两条直线的 k 都是 {rs(k)}：阶梯一模一样，倾斜程度相同；b 不同（{rs(last.b)} 和 {rs(b)}），蓝线就是把 {CIRC[lastNo]} 向{d > 0 ? '上' : '下'}平移 {rs(Math.abs(d))} 得到的。所以<b>两直线平行</b>，联立它们的方程组没有解。</>, mood: 'wow' };
      }
      const Q = P ?? meet(last, cur);
      return { text: <>k 不同（{rs(last.k)} 和 {rs(k)}），两条直线一定相交。联立两个解析式：{expr(last)} = {expr(cur)}，解得 x = {rs(Q.x)}，y = {rs(Q.y)}——<b>交点 ({rs(Q.x)}, {rs(Q.y)}) 的坐标就是这个二元一次方程组的解</b>。{inView(Q) ? '' : '这个交点在画面外。'}</>, mood: 'happy' };
    }
    if (mode === 'two') {
      if (two.kind === 'same') return { text: <>A、B 重合了：一个点确定不了直线，把其中一个拖开。</>, mood: 'oops' };
      if (two.kind === 'vertical') return { text: <>A、B 的横坐标都是 {rs(pa.x)}，连成的是竖直线 x = {rs(pa.x)}：一个 x 对应无数个 y，<b>不是函数的图像</b>。代入后 ① 和 ② 左边相同、右边不同，方程组无解。把其中一点左右挪一挪。</>, mood: 'oops' };
      if (step !== null) {
        const lines: ReactNode[] = [
          <>第 1 步：设所求直线为 y = kx + b。有 k、b 两个未知数，就需要两个方程——两个点正好给出两个。</>,
          <>第 2 步：点 A({rs(pa.x)}, {rs(pa.y)}) 在直线上，它的坐标满足解析式：把 x = {rs(pa.x)}、y = {rs(pa.y)} 代入，得 ① {subst(pa)}。</>,
          <>第 3 步：同理把 B({rs(pb.x)}, {rs(pb.y)}) 代入，得 ② {subst(pb)}。</>,
          <>第 4 步：② − ① 消去 b：{coefK(two.dx)}k = {rs(two.dy)}，<b>k = {rs(two.k)}</b>。这正是阶梯三角形里的 Δy ÷ Δx = {rs(two.dy)} ÷ {pr(rs(two.dx))}。</>,
          <>第 5 步：把 k = {rs(two.k)} 代回 ①，得 <b>b = {rs(two.b)}</b>：直线与 y 轴交于 (0, {rs(two.b)})。</>,
          two.kind === 'flat' ? <>第 6 步：k = 0，得到 y = {rs(two.b)}，这是常函数，不是一次函数。</> : <>第 6 步：所以 <b>{lineText(twoLine)}</b>。两点确定一条直线，画出来正好经过 A、B。</>,
          two.kind === 'flat' ? <>第 7 步：水平线和 x 轴平行，围不成三角形。</> : two.b === 0 ? <>第 7 步：b = 0，直线过原点，和坐标轴围不成三角形。</> : <>第 7 步：令 y = 0 得 x = {rs(two.x0)}。直线和两坐标轴围成直角三角形，两条直角边长 {rs(Math.abs(two.b))} 和 {rs(Math.abs(two.x0))}，面积 ½ × {rs(Math.abs(two.b))} × {rs(Math.abs(two.x0))} = <b>{rs(two.area)}</b>。</>,
        ];
        return { text: lines[step], mood: 'think' };
      }
      if (two.kind === 'flat') return { text: <>A、B 一样高：Δy = 0，k = 0，得到 y = {rs(two.b)}。这是常函数，<b>不是一次函数</b>（一次函数要求 k ≠ 0），也围不成三角形。</>, mood: 'think' };
      if (two.b === 0) return { text: <>算出 {lineText(twoLine)}：b = 0，直线过原点，是正比例函数，和两坐标轴围不成三角形。把直线挪开原点再试。</>, mood: 'think' };
      const six = Math.abs(two.area - 6) < 1e-9;
      return {
        text: <>两点确定一条直线。设 y = kx + b，代入 A、B 得到方程组，② − ① 消去 b 得 k = {rs(two.k)}，代回得 b = {rs(two.b)}：<b>{lineText(twoLine)}</b>。令 y = 0 得它与 x 轴交于 ({rs(two.x0)}, 0)，与两坐标轴围成的三角形面积 ½ × {rs(Math.abs(two.b))} × {rs(Math.abs(two.x0))} = <b>{rsx(two.area)}</b>{six ? '，正好是 6！两条直角边就是两个截距的绝对值。' : '。'}{six ? '' : ' 拖动 A、B 换一条直线，或点「分步求解」一步步看。'}</>,
        mood: six ? 'wow' : 'happy',
      };
    }
    const tail = <> 探针 x = {rs(t)}：y = {rs(k)} × {pr(rs(t))}{plusB(b)} = {rs(yt)}，{tOk ? '满足不等式 ✔' : '不满足 ✘'}。</>;
    return {
      text: <>直线 {lineText(cur)} 与 x 轴交于 ({rs(x0)}, 0)，所以方程 {expr(cur)} = 0 的解是 <b>x = {rs(x0)}</b>。解 {expr(cur)} {sym} 0，就是找直线在 x 轴{above ? '上方' : '下方'}{strict ? '' : '（含 x 轴上）'}的部分（绿色），它对应 <b>{solText}</b>。{flipped ? <>注意 k ＜ 0：直线下降，{above ? '上方' : '下方'}的部分在交点{toRight ? '右' : '左'}边；代数法两边除以负数 {rs(k)} 时，<b>不等号要变向</b>。</> : ''}{tail}</>,
      mood: flipped ? 'think' : 'happy',
    };
  })();

  const items: [string, ReactNode][] =
    mode === 'kb'
      ? [['解析式', lineText(cur)], ['k（增减、陡缓）', `${rs(k)}（y 随 x ${k > 0 ? '增大' : '减小'}）`], ['与两轴交点', b === 0 ? '原点 (0, 0)' : `(0, ${rs(b)})、(${rs(x0)}, 0)`], ['经过象限', quadText(cur)]]
      : mode === 'two'
        ? [['A、B', `(${rs(pa.x)}, ${rs(pa.y)})、(${rs(pb.x)}, ${rs(pb.y)})`], ['k = Δy ÷ Δx', hasK ? rs(two.k) : '不存在'], ['解析式', okTwo ? lineText(twoLine) : two.kind === 'flat' ? `y = ${rs(two.b)}（不是一次函数）` : '—'], ['与两轴围成的面积', okTwo && two.b !== 0 ? rsx(two.area) : '—']]
        : [['方程的解', `x = ${rs(x0)}`], ['不等式', `${expr(cur)} ${sym} 0`], ['解集', solText], ['探针', `x = ${rs(t)} → y = ${rs(yt)}`]];

  return (
    <ItemShell
      id="linear"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['kb', '调 k 和 b'], ['two', '两点定线'], ['ineq', '解不等式']]} />
          {mode !== 'two' && (
            <>
              <Slider label="k" value={k} min={-4} max={4} step={0.5} format={rs} onChange={changeK} color="var(--cobalt)" />
              <Slider label="b" value={b} min={-6} max={6} step={1} format={rs} onChange={changeB} color="var(--orange)" />
            </>
          )}
          {mode === 'kb' && (
            <>
              <button type="button" className="btn sm sun" onClick={stamp}>留下这条线{stamps.length ? `（${stamps.length}）` : ''}</button>
              <button type="button" className="btn sm" disabled={!stamps.length} onClick={() => { sfx.tap(); setStamps([]); setWarn(''); }}>清除</button>
            </>
          )}
          {mode === 'two' && (
            <>
              <button type="button" className="btn sm sun" onClick={playSolve} disabled={step !== null || two.kind === 'same' || two.kind === 'vertical'}>{step !== null ? '正在求解…' : '分步求解'}</button>
              {step !== null && <button type="button" className="btn sm" onClick={() => setStep(null)}>跳过</button>}
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setStep(null); setPa({ x: 1, y: 4 }); setPb({ x: 3, y: 0 }); }}>还原</button>
            </>
          )}
          {mode === 'ineq' && <Seg value={rel} onChange={setRel} options={[['gt', '＞ 0'], ['lt', '＜ 0'], ['ge', '≥ 0'], ['le', '≤ 0']]} />}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="某通信公司有两种套餐：甲套餐月租 18 元，通话每分钟 0.1 元；乙套餐不收月租，通话每分钟 0.2 元。设每月通话 x 分钟。（1）通话多少分钟时，两种套餐的费用相同？（2）若每月通话 300 分钟，选更省钱的套餐，每月要付多少元？"
          fields={[{ label: '（1）x', answer: 180, unit: '分钟', tol: 0.5 }, { label: '（2）费用', answer: 48, unit: '元', tol: 0.05 }]}
          hint="先写出两个一次函数：y甲 = 0.1x + 18，y乙 = 0.2x。两条直线交点的横坐标就是费用相同的时候；交点右边，哪条直线在下方，哪个套餐就省钱。"
          solution={<p>（1）y甲 = 0.1x + 18，y乙 = 0.2x。令 0.1x + 18 = 0.2x，得 x = 180，此时两种套餐都是 36 元，即两条直线交于 (180, 36)。（2）x = 300 时，y甲 = 0.1 × 300 + 18 = 48（元），y乙 = 0.2 × 300 = 60（元）。48 ＜ 60，选甲套餐，每月付 48 元。从图像看：x ＞ 180 时甲的直线在乙的下方，通话越多越该选甲。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
