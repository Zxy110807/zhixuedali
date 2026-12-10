import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { unitState } from '../../shared/sceneMath';

const W = 820, H = 460;
const PI = Math.PI;
const CX = 196, CY = 224, R = 146; // 「三角函数线」「弧度制」「诱导公式」共用的大单位圆
const WX = 150, WY = 232, WR = 110; // 「图像展开」里的小单位圆
const GX0 = 300, GX1 = 796; // 图像上 x = 0 与 x = 2π 的位置
const PANEL = 452, PW = 354; // 右侧信息栏
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const LIM = 1.4; // 正切线在画面里最多画到 ±1.4（再长就伸出画面了）

type Mode = 'lines' | 'radian' | 'sym' | 'wave';
type TransKey = 'neg' | 'pi' | 'pi2' | 'half' | 'half2';
type Row = { t: string; c?: string; b?: boolean; o?: number };
type Pt = { x: number; y: number };

const n2 = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : Math.abs(x));
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
const QN = ['', '一', '二', '三', '四'];
const AXIS = ['x 轴正半轴', 'y 轴正半轴', 'x 轴负半轴', 'y 轴负半轴'];
const norm = (d: number) => ((d % 360) + 360) % 360;
/** 终边所在位置的说法：在坐标轴上的角说「在 x 轴正半轴上」，其余说第几象限。 */
const posText = (d: number) => { const n = norm(d); return n % 90 === 0 ? `在${AXIS[n / 90]}上` : `在第${QN[Math.floor(n / 90) + 1]}象限`; };
/** 15° 的整数倍写成弧度：30 → π/6，45 → π/4，120 → 2π/3；其余写小数。 */
const radText = (d: number) => {
  if (!Number.isInteger(d) || d % 15 !== 0) return `${n2((d * PI) / 180)} rad`;
  const k = Math.round(d / 15);
  if (k === 0) return '0';
  const g = gcd(k, 12), a = k / g, b = 12 / g;
  return `${a === 1 ? '' : a === -1 ? '−' : n2(a)}π${b === 1 ? '' : `/${b}`}`;
};
const sgn = (v: number) => (v > 1e-9 ? '正' : v < -1e-9 ? '负' : '零');
/** 特殊角的精确值：[sin, cos, tan]。 */
const EXACT: Record<number, [string, string, string]> = {
  0: ['0', '1', '0'], 30: ['1/2', '√3/2', '√3/3'], 45: ['√2/2', '√2/2', '1'], 60: ['√3/2', '1/2', '√3'],
  90: ['1', '0', '—'], 120: ['√3/2', '−1/2', '−√3'], 135: ['√2/2', '−√2/2', '−1'], 150: ['1/2', '−√3/2', '−√3/3'],
  180: ['0', '−1', '0'], 210: ['−1/2', '−√3/2', '√3/3'], 225: ['−√2/2', '−√2/2', '1'], 240: ['−√3/2', '−1/2', '√3'],
  270: ['−1', '0', '—'], 300: ['−√3/2', '1/2', '−√3'], 315: ['−√2/2', '√2/2', '−1'], 330: ['−1/2', '√3/2', '−√3/3'],
};
const SPECIAL = [0, 30, 45, 60, 90, 120, 150, 180];
const SIGN_ROWS = [['一', '+', '+', '+'], ['二', '+', '−', '−'], ['三', '−', '−', '+'], ['四', '−', '+', '−']];

/** 诱导公式：k·π/2 ± α 的正弦、余弦。α 取锐角，这样「符号看象限」可以直接用。 */
const TRANS: Record<TransKey, { name: string; sym: string; ang: (a: number) => number; sin: string; cos: string; k: number }> = {
  neg: { name: '−α', sym: '关于 x 轴对称', ang: (a) => -a, sin: '−sin α', cos: 'cos α', k: 0 },
  pi: { name: 'π − α', sym: '关于 y 轴对称', ang: (a) => 180 - a, sin: 'sin α', cos: '−cos α', k: 2 },
  pi2: { name: 'π + α', sym: '关于原点对称', ang: (a) => 180 + a, sin: '−sin α', cos: '−cos α', k: 2 },
  half: { name: 'π/2 − α', sym: '关于直线 y = x 对称', ang: (a) => 90 - a, sin: 'cos α', cos: 'sin α', k: 1 },
  half2: { name: 'π/2 + α', sym: '绕原点转 90°', ang: (a) => 90 + a, sin: 'cos α', cos: '−sin α', k: 1 },
};
const TRANS_KEYS = Object.keys(TRANS) as TransKey[];

/** 卡片：白底描边，一行一条。 */
const card = (x: number, y: number, w: number, rows: Row[], title?: string) => (
  <g transform={`translate(${x} ${y})`} pointerEvents="none">
    <rect width={w} height={(title ? 30 : 8) + rows.length * 22 + 8} rx="5" fill="#fff" fillOpacity="0.96" stroke={INK} strokeWidth="2.5" />
    {title && <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>{title}</text>}
    {rows.map((r, i) => <text key={i} x="12" y={(title ? 30 : 8) + i * 22 + 16} fontSize="14" fontWeight={r.b ? 800 : 500} fill={r.c ?? INK} opacity={r.o ?? 1}>{r.t}</text>)}
  </g>
);

/** 带箭头的有向线段：从 (x1, y1) 指向 (x2, y2)，太短时不画箭头。 */
const arrow = (x1: number, y1: number, x2: number, y2: number, color: string, w = 5) => {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len, uy = dy / len, h = len >= 24 ? 13 : 0;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * h} y2={y2 - uy * h} stroke={color} strokeWidth={w} strokeLinecap="round" />
      {h > 0 && <path d={`M${x2} ${y2}L${x2 - ux * 13 - uy * 7} ${y2 - uy * 13 + ux * 7}L${x2 - ux * 13 + uy * 7} ${y2 - uy * 13 - ux * 7}Z`} fill={color} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />}
    </g>
  );
};

/** 单位圆和坐标轴（半径 r 的圆，圆心 (cx, cy)）。 */
const Axes = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => (
  <g>
    <line x1={cx - r - 26} x2={cx + r + 26} y1={cy} y2={cy} stroke={INK} strokeWidth="2" />
    <line x1={cx} x2={cx} y1={cy + r + 26} y2={cy - r - 26} stroke={INK} strokeWidth="2" />
    <polygon points={`${cx + r + 32},${cy} ${cx + r + 20},${cy - 6} ${cx + r + 20},${cy + 6}`} fill={INK} />
    <polygon points={`${cx},${cy - r - 32} ${cx - 6},${cy - r - 20} ${cx + 6},${cy - r - 20}`} fill={INK} />
    <circle cx={cx} cy={cy} r={r} fill="#F7FAFD" stroke={INK} strokeWidth="3" />
  </g>
);
/** 坐标轴上的刻度和字母：画在图形之后，免得被线压住。 */
const Ticks = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => (
  <g pointerEvents="none" fontSize="13" fontWeight="700" fill={GRAY}>
    <text x={cx + r + 27} y={cy - 10} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="middle" fill={INK}>x</text>
    <text x={cx - 14} y={cy - r - 30} fontSize="15" fontWeight="800" fontStyle="italic" textAnchor="end" fill={INK}>y</text>
    <text x={cx + r + 8} y={cy + 18}>1</text>
    <text x={cx - r - 8} y={cy - 10} textAnchor="end">−1</text>
    <text x={cx - 10} y={cy - r + 18} textAnchor="end" {...halo}>1</text>
    <text x={cx - 10} y={cy + r - 6} textAnchor="end" {...halo}>−1</text>
  </g>
);
/** 角 θ 的弧线（半径 ra，从 x 轴正方向到 deg 度；负角顺时针画）。 */
const angleArc = (cx: number, cy: number, ra: number, deg: number, color = VIOLET) => {
  if (Math.abs(deg) < 1e-6) return null;
  const t = (deg * PI) / 180, big = Math.abs(deg) > 180 ? 1 : 0;
  return <path d={`M${cx + ra} ${cy}A${ra} ${ra} 0 ${big} ${deg > 0 ? 0 : 1} ${(cx + ra * Math.cos(t)).toFixed(1)} ${(cy - ra * Math.sin(t)).toFixed(1)}`} fill="none" stroke={color} strokeWidth="3" />;
};
const GX = (r: number) => GX0 + (r / (2 * PI)) * (GX1 - GX0); // 图像的横坐标：0 到 2π
const GY = (v: number) => WY - v * WR;
const RAD_TABLE: [number, string, string][] = [[0, '0', '0'], [30, 'π/6', '0.52'], [45, 'π/4', '0.79'], [60, 'π/3', '1.05'], [90, 'π/2', '1.57'], [180, 'π', '3.14'], [360, '2π', '6.28']];
/** 常见角：度数、弧度、弧长是半径的几倍。点一列跳过去。 */
const radTable = (cur: number, y: number, onPick: (d: number) => void) => {
  const x0 = 66, cw = (PW - 12 - x0) / RAD_TABLE.length;
  return (
    <g transform={`translate(${PANEL} ${y})`}>
      <rect width={PW} height="126" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>常见角：度数、弧度、弧长 ÷ 半径（点一列）</text>
      {['角', '弧度', '弧长÷r'].map((h, r) => <text key={h} x="12" y={46 + 22 * r} fontSize="13" fontWeight="800" fill={GRAY}>{h}</text>)}
      {RAD_TABLE.map(([d, rt, lr], i) => {
        const on = Math.abs(cur - d) < 0.01;
        return (
          <g key={d} onClick={() => onPick(d)} style={{ cursor: 'pointer' }}>
            {on && <rect x={x0 + cw * i + 2} y="31" width={cw - 4} height="90" rx="4" fill={YELLOW} fillOpacity="0.5" />}
            <rect x={x0 + cw * i} y="30" width={cw} height="94" fill="transparent" />
            {[`${d}°`, rt, lr].map((t, r) => <text key={r} x={x0 + cw * (i + 0.5)} y={46 + 22 * r} fontSize="12.5" fontWeight={on ? 900 : 600} textAnchor="middle" fill={r === 1 ? VIOLET : r === 2 ? ORANGE : INK}>{t}</text>)}
          </g>
        );
      })}
    </g>
  );
};
/** 特殊角表：点一列就跳到那个角。 */
const specialTable = (cur: number, y: number, onPick: (d: number) => void) => {
  const x0 = 58, cw = (PW - 12 - x0) / SPECIAL.length;
  return (
    <g transform={`translate(${PANEL} ${y})`}>
      <rect width={PW} height="126" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>特殊角的三角函数值（点一列直接跳过去）</text>
      {['θ', 'sin', 'cos', 'tan'].map((h, r) => <text key={h} x="12" y={46 + 22 * r} fontSize="13" fontWeight="800" fill={GRAY}>{h}</text>)}
      {SPECIAL.map((d, i) => {
        const on = cur === d;
        return (
          <g key={d} onClick={() => onPick(d)} style={{ cursor: 'pointer' }}>
            {on && <rect x={x0 + cw * i + 2} y="31" width={cw - 4} height="90" rx="4" fill={YELLOW} fillOpacity="0.5" />}
            <rect x={x0 + cw * i} y="30" width={cw} height="94" fill="transparent" />
            {[`${d}°`, EXACT[d][0], EXACT[d][1], EXACT[d][2]].map((t, r) => (
              <text key={r} x={x0 + cw * (i + 0.5)} y={46 + 22 * r} fontSize={r ? 12.5 : 13} fontWeight={on ? 900 : 600} textAnchor="middle" fill={r === 1 ? ORANGE : r === 2 ? BLUE : r === 3 ? GREEN : INK}>{t}</text>
            ))}
          </g>
        );
      })}
    </g>
  );
};
/** 各象限里 sin、cos、tan 的符号；当前象限那一行高亮。 */
const signTable = (q: number | null, y: number) => (
  <g transform={`translate(${PANEL} ${y})`} pointerEvents="none">
    <rect width={PW} height="148" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
    <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>各象限的符号：一全正、二正弦、三正切、四余弦</text>
    {['象限', 'sin', 'cos', 'tan'].map((h, i) => <text key={h} x={[58, 158, 238, 318][i]} y="46" fontSize="13" fontWeight="800" textAnchor="middle" fill={GRAY}>{h}</text>)}
    {SIGN_ROWS.map((r, i) => (
      <g key={i}>
        {q === i + 1 && <rect x="8" y={52 + i * 22} width={PW - 16} height="22" rx="4" fill={YELLOW} fillOpacity="0.5" />}
        <text x="58" y={68 + i * 22} fontSize="14" fontWeight="900" textAnchor="middle" fill={q === i + 1 ? INK : GRAY}>第{r[0]}象限</text>
        {r.slice(1).map((s, j) => <text key={j} x={[158, 238, 318][j]} y={68 + i * 22} fontSize="16" fontWeight="900" textAnchor="middle" fill={s === '+' ? GREEN : RED}>{s}</text>)}
      </g>
    ))}
  </g>
);

export default function Trig() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('lines');
  const [deg, setDeg] = useState(30); // 终边位置（度）；弧度制里会出现 180/π 这样的非整数
  const [alpha, setAlpha] = useState(30); // 「诱导公式」里的 α，限制在 0°–90°
  const [tr, setTr] = useState<TransKey>('neg');
  const [showCos, setShowCos] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [bending, setBending] = useState(false);
  const [, force] = useState(0);
  const play = useRef({ on: false, d: 0 });
  const bend = useRef(0); // 半径弯到圆周上的进度 0..1
  const seen = useState(() => ({ q: new Set<number>(), axis: new Set<number>(), bent: false, rad2: false }))[0];
  const { tasks, complete } = useTasks('trig', [
    '拖动终边，让它经过第一、二、三、四象限',
    '把角拖到 90° 和 270°，看正切线为什么伸出画面',
    '「弧度制」：把半径弯上圆周（1 rad），再把角拖到 2 rad',
    '算出练一练里的答案',
  ]);
  const redraw = () => force((k) => k + 1);

  /** 拖动终边时记录：经过了哪些象限，到没到过 90° 和 270°。 */
  const noteDeg = (d: number) => {
    if (d % 90 !== 0) seen.q.add(Math.floor(d / 90) + 1);
    if (seen.q.size >= 4) complete(0);
    if (d === 90 || d === 270) seen.axis.add(d);
    if (seen.axis.size >= 2) complete(1);
  };
  const noteRad = (r: number) => {
    if (Math.abs(r - 2) < 1e-6) seen.rad2 = true;
    if (seen.bent && seen.rad2) complete(2);
  };
  /** 弧度制里改角：弯半径的动画作废。 */
  const setRad = (r: number) => {
    setBending(false);
    bend.current = 0;
    setDeg((r * 180) / PI);
    noteRad(r);
  };

  useRaf(playing || bending, (dt) => {
    if (play.current.on) {
      const p = play.current;
      p.d = Math.min(360, p.d + dt * 60);
      setDeg(p.d);
      if (p.d >= 360) { p.on = false; setPlaying(false); sfx.ding(); }
    }
    if (bending) {
      bend.current = Math.min(1, bend.current + dt / 2.2);
      if (bend.current >= 1) {
        setBending(false);
        seen.bent = true;
        sfx.ding();
        if (seen.rad2) complete(2);
      }
      redraw();
    }
  });

  const togglePlay = () => {
    sfx.tap();
    if (playing) { play.current.on = false; setPlaying(false); return; }
    if (deg >= 360) { play.current.d = 0; setDeg(0); } else play.current.d = deg;
    play.current.on = true;
    setPlaying(true);
  };
  const startBend = () => {
    sfx.tap();
    setDeg(180 / PI);
    bend.current = 0;
    setBending(true);
  };
  const switchMode = (m: Mode) => {
    sfx.tap();
    play.current.on = false;
    setPlaying(false);
    // 弧度制里的角不是整数度，回到以度为单位的模式时取最近的 5°；360° 在「三角函数线」里记作 355°
    if (m !== 'radian' && (mode === 'radian' || deg >= 360)) setDeg(clamp(Math.round(deg / 5) * 5, 0, m === 'wave' ? 360 : 355));
    setMode(m);
  };

  const grab = (e: React.PointerEvent) => {
    sfx.tap();
    play.current.on = false;
    setPlaying(false);
    const big = mode !== 'wave', ox = big ? CX : WX, oy = big ? CY : WY;
    let last = mode === 'sym' ? alpha : deg;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      let d = (Math.atan2(oy - p.y, p.x - ox) * 180) / PI;
      if (mode === 'sym') {
        // α 只取 0°–90°：指针落到别处时夹到最近的边界
        if (d < 0) d = d < -90 ? 90 : 0;
        const n = clamp(Math.round(d / 5) * 5, 0, 90);
        if (n !== last) { last = n; sfx.tick(n / 90); setAlpha(n); }
        return;
      }
      if (d < 0) d += 360;
      if (mode === 'radian') {
        const n = clamp(Math.round(((d * PI) / 180) / 0.1) * 0.1, 0, 6.2);
        if (Math.abs((n * 180) / PI - last) > 1e-6) { last = (n * 180) / PI; sfx.tick(n / 6.2); setRad(n); }
        return;
      }
      let n = Math.round(d / 5) * 5;
      if (n >= 360 && mode !== 'wave') n = 0;
      if (n !== last) { last = n; sfx.tick(n / 360); setDeg(n); noteDeg(n); }
    });
  };

  // ================= 三角函数线 =================
  const u = unitState(deg), rad = (deg * PI) / 180;
  const px = CX + R * u.cos, py = CY - R * u.sin;
  const nrm = norm(deg), onAxis = nrm % 90 === 0, qIdx = Math.floor(nrm / 90) % 4;
  const tan = u.tan;
  const tanY = tan === null ? 0 : clamp(tan, -LIM, LIM);
  const tanClipped = tan !== null && Math.abs(tan) > LIM;
  const tx = CX + R, tEnd = CY - tanY * R;
  const ex = EXACT[deg];
  const up = u.sin >= 0 ? 1 : -1, pLeft = u.cos > 0.28; // P 的字母放左边还是右边
  // 终边（或它的反向延长线）与正切线 x = 1 的交点 T；T 伸出画面时画到边界
  const ext = (() => {
    if (tan === null || Math.abs(u.sin) < 1e-9) return null;
    const s = u.cos >= 0 ? 1 : -1, t = Math.min(1 / Math.abs(u.cos), LIM / Math.abs(u.sin));
    return { x: CX + s * t * u.cos * R, y: CY - s * t * u.sin * R, fx: s > 0 ? px : CX, fy: s > 0 ? py : CY };
  })();
  // 正弦线的标签：线太短不写；靠近 (−1, 0) 时写在三角形内侧，免得压到坐标轴上的刻度
  const sinLabel = Math.abs(u.sin) * R < 60 ? null : u.cos > 0.7 || u.cos < -0.2 ? { x: px - 8, a: 'end' as const } : { x: px + 8, a: 'start' as const };
  const cosLabel = Math.abs(u.cos) * R < 28 ? null : { x: (CX + px) / 2, y: CY + (u.sin >= 0 ? 20 : -10) };
  const tanLen = Math.abs(tanY) * R;
  // 正切线的标签：伸出画面时只写「tan θ ↑」；线很短时写在端点外侧，免得压到 x 轴的字母
  const tanLabel = tan === null || tanLen < 28 ? null
    : tanClipped ? { x: tx + 8, y: tEnd + (tanY > 0 ? 14 : -8), s: `tan θ ${tanY > 0 ? '↑' : '↓'}` }
      : { x: tx + 8, y: tanLen < 80 ? (tanY > 0 ? tEnd - 6 : tEnd + 18) : (CY + tEnd) / 2 + 5, s: `tan θ = ${n2(tan, 2)}` };
  const rowsLines: Row[] = [
    { t: `θ = ${deg}° = ${radText(deg)} rad，终边${posText(deg)}`, b: true },
    { t: `cos θ = ${n2(u.cos, 3)}${ex ? `（${ex[1]}）` : ''}　${sgn(u.cos)}`, c: BLUE },
    { t: `sin θ = ${n2(u.sin, 3)}${ex ? `（${ex[0]}）` : ''}　${sgn(u.sin)}`, c: ORANGE },
    tan === null ? { t: 'tan θ 没有意义（cos θ = 0，分母为 0）', c: RED, b: true } : { t: `tan θ = ${n2(tan, 3)}${ex ? `（${ex[2]}）` : ''}　${sgn(tan)}`, c: GREEN },
    { t: `sin²θ + cos²θ = ${n2(u.sin * u.sin + u.cos * u.cos, 3)} → |sin θ| ≤ 1，|cos θ| ≤ 1`, c: VIOLET },
  ];
  const linesView = (
    <g>
      <Axes cx={CX} cy={CY} r={R} />
      {([['Ⅰ', 1, -1], ['Ⅱ', -1, -1], ['Ⅲ', -1, 1], ['Ⅳ', 1, 1]] as [string, number, number][]).map(([t, sx, sy], i) => (
        <text key={t} x={CX + sx * (R + 26)} y={CY + sy * (R + 8) + 7} fontSize="20" fontWeight="900" textAnchor="middle" fill={!onAxis && qIdx === i ? ORANGE : '#D3D1DA'}>{t}</text>
      ))}
      <text x={CX - 10} y={CY + (u.sin >= 0 ? -10 : 20)} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>O</text>
      {angleArc(CX, CY, 30, deg)}
      <text x={CX + 52 * Math.cos(rad / 2)} y={CY - 52 * Math.sin(rad / 2) + (u.sin > 1e-9 ? -8 : u.sin < -1e-9 ? 16 : -12)} fontSize="13" fontWeight="800" textAnchor="middle" fill={VIOLET} {...halo}>{deg}°</text>
      {ext && <line x1={ext.fx} y1={ext.fy} x2={ext.x} y2={ext.y} stroke={INK} strokeWidth="2" strokeDasharray="6 5" strokeOpacity="0.7" />}
      {tan === null && (
        <g>
          <line x1={CX} y1={CY} x2={CX} y2={CY - up * LIM * R} stroke={INK} strokeWidth="2" strokeDasharray="6 5" />
          <line x1={tx} y1={CY} x2={tx} y2={CY - up * LIM * R} stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 5" />
          <text x={tx + 8} y={CY - up * 1.22 * R} fontSize="13" fontWeight="800" fill={GREEN} {...halo}>正切线 ∥ 终边</text>
        </g>
      )}
      <line x1={CX} y1={CY} x2={px} y2={py} stroke={INK} strokeWidth="3" />
      {arrow(CX, CY, px, CY, BLUE)}
      {arrow(px, CY, px, py - up * 10, ORANGE)}
      {tan !== null && arrow(tx, CY, tx, tEnd, GREEN)}
      {cosLabel && <text x={cosLabel.x} y={cosLabel.y} fontSize="13" fontWeight="800" textAnchor="middle" fill={BLUE} {...halo}>cos θ</text>}
      {sinLabel && <text x={sinLabel.x} y={(CY + py) / 2 + 5} fontSize="13" fontWeight="800" textAnchor={sinLabel.a} fill={ORANGE} {...halo}>sin θ</text>}
      {tanLabel && <text x={tanLabel.x} y={tanLabel.y} fontSize="13" fontWeight="800" fill={GREEN} {...halo}>{tanLabel.s}</text>}
      <g className="handle" onPointerDown={grab}>
        <circle cx={px} cy={py} r="22" fill="transparent" />
        <circle cx={px} cy={py} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={px + (pLeft ? -12 : 12)} y={py + (u.sin >= 0 ? -10 : 20)} fontSize="14" fontWeight="900" textAnchor={pLeft ? 'end' : 'start'} pointerEvents="none" {...halo}>P</text>
      </g>
      <Ticks cx={CX} cy={CY} r={R} />
      <text x="24" y="444" fontSize="12" fill={GRAY}>拖动黄点 P 改变角 θ；箭头表示有向线段的方向（正负）</text>
      {card(PANEL, 14, PW, rowsLines)}
      {signTable(onAxis ? null : qIdx + 1, 148)}
      {specialTable(deg, 304, (d) => { sfx.tap(); setDeg(d); })}
    </g>
  );
  // ================= 弧度制 =================
  const rv = (deg * PI) / 180;
  const UR = 54, RX0 = 64; // 标尺：每 1 个半径画 54 像素
  const be = ease(bend.current);
  // 半径 OA 上的点 s（0 在圆心、1 在 A）沿「直线 → 圆弧」插值：弯的过程中长度不变
  const morph = Array.from({ length: 41 }, (_, i) => {
    const s = i / 40;
    return `${(CX + ((1 - be) * s + be * Math.cos(1 - s)) * R).toFixed(1)},${(CY - be * Math.sin(1 - s) * R).toFixed(1)}`;
  }).join(' ');
  const full = rv >= 2 * PI - 1e-6;
  const sector = full ? '' : `M${CX} ${CY}L${CX + R} ${CY}A${R} ${R} 0 ${rv > PI ? 1 : 0} 0 ${px.toFixed(1)} ${py.toFixed(1)}Z`;
  const arcD = full ? '' : `M${CX + R} ${CY}A${R} ${R} 0 ${rv > PI ? 1 : 0} 0 ${px.toFixed(1)} ${py.toFixed(1)}`;
  const rowsRad: Row[] = [
    { t: `θ = ${n2(rv)} rad ≈ ${n2(deg, 1)}°`, b: true },
    { t: `弧长 l = r·θ = ${n2(rv)} r`, c: ORANGE, b: true },
    { t: `用半径 r 去量弧长，正好量了 ${n2(rv)} 个`, c: GRAY },
    { t: '1 rad ≈ 57.3°；180° = π rad；360° = 2π rad', c: GRAY },
  ];
  const rowsBend: Row[] = seen.bent ? [
    { t: '半径 OA 弯到圆周上：弧长正好等于半径 r', c: RED, b: true },
    { t: '→ 这个圆心角就是 1 rad ≈ 57.3°', c: ORANGE, b: true },
  ] : [
    { t: '点「把半径弯上圆周」：', c: GRAY },
    { t: '看半径 OA 怎样变成一段弧', c: GRAY },
  ];
  const radianView = (
    <g>
      <Axes cx={CX} cy={CY} r={R} />
      <text x={CX - 10} y={CY + 20} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>O</text>
      {full ? <circle cx={CX} cy={CY} r={R} fill={ORANGE} fillOpacity="0.12" /> : <path d={sector} fill={ORANGE} fillOpacity="0.14" />}
      {bend.current > 0 && <line x1={CX} y1={CY} x2={CX + R} y2={CY} stroke={GRAY} strokeWidth="2.5" strokeDasharray="6 5" />}
      <line x1={CX} y1={CY} x2={px} y2={py} stroke={INK} strokeWidth="3" />
      {angleArc(CX, CY, 30, deg, ORANGE)}
      {full ? <circle cx={CX} cy={CY} r={R} fill="none" stroke={ORANGE} strokeWidth="6" /> : <path d={arcD} fill="none" stroke={ORANGE} strokeWidth="6" strokeLinecap="round" />}
      {bend.current > 0 && bend.current < 1 && <polyline points={morph} fill="none" stroke={RED} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />}
      {bend.current > 0 && <text x={CX + R / 2} y={CY + 20} fontSize="13" fontWeight="800" textAnchor="middle" fill={bend.current < 1 ? RED : GRAY} {...halo}>半径 r</text>}
      <text x={CX + 56 * Math.cos(rv / 2)} y={CY - 56 * Math.sin(rv / 2) + (rv > 0.35 ? -8 : 18)} fontSize="13" fontWeight="800" textAnchor="middle" fill={ORANGE} {...halo}>{n2(rv)} rad</text>
      <g className="handle" onPointerDown={grab}>
        <circle cx={px} cy={py} r="22" fill="transparent" />
        <circle cx={px} cy={py} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={px + (pLeft ? -12 : 12)} y={py + (u.sin >= 0 ? -10 : 20)} fontSize="14" fontWeight="900" textAnchor={pLeft ? 'end' : 'start'} pointerEvents="none" {...halo}>P</text>
      </g>
      <Ticks cx={CX} cy={CY} r={R} />
      {/* 标尺：把弧拉直，用半径去量 */}
      <g pointerEvents="none">
        <text x={RX0 - 8} y="403" fontSize="12" fontWeight="800" textAnchor="end" fill={RED}>半径 r</text>
        <rect x={RX0} y="394" width={UR} height="8" fill={RED} stroke={INK} strokeWidth="1.5" />
        <text x={RX0 - 8} y="421" fontSize="12" fontWeight="800" textAnchor="end" fill={ORANGE}>弧长 l</text>
        <rect x={RX0} y="408" width={Math.max(0, rv * UR)} height="16" fill={ORANGE} stroke={INK} strokeWidth="1.5" />
        {Array.from({ length: 7 }, (_, k) => (
          <g key={k}>
            <line x1={RX0 + k * UR} x2={RX0 + k * UR} y1="404" y2="428" stroke={INK} strokeWidth="1.5" />
            <text x={RX0 + k * UR} y="443" fontSize="12" textAnchor="middle" fill={GRAY}>{k}</text>
          </g>
        ))}
        <text x={RX0 + 6 * UR + 16} y="443" fontSize="12" fill={GRAY}>（格）</text>
      </g>
      {card(PANEL, 14, PW, rowsRad)}
      {radTable(deg, 126, (d) => { sfx.tap(); setRad((d * PI) / 180); })}
      {card(PANEL, 260, PW, rowsBend)}
    </g>
  );

  // ================= 诱导公式 =================
  const T = TRANS[tr];
  const ar = (alpha * PI) / 180, ca = Math.cos(ar), sa = Math.sin(ar);
  const ta = T.ang(alpha), tb = (ta * PI) / 180, cb = Math.cos(tb), sb = Math.sin(tb);
  const P1 = { x: CX + R * ca, y: CY - R * sa }, P2 = { x: CX + R * cb, y: CY - R * sb };
  const odd = T.k % 2 === 1;
  const rotEnd = ar + PI / 2, RR = R + 34;
  const rotTip = { x: CX + RR * Math.cos(rotEnd), y: CY - RR * Math.sin(rotEnd) };
  const rotDir = { x: -Math.sin(rotEnd), y: -Math.cos(rotEnd) };
  // P 和 P′ 重合时只写一个「P = P′」，位置避开坐标轴上的刻度
  const same = Math.hypot(P1.x - P2.x, P1.y - P2.y) < 6;
  // 点的字母：默认沿半径向外；贴近 x 轴时让开刻度；正好落在 (±1, 0) 上时写在圆内
  const labelOf = (P: Pt, c: number, v: number) => (Math.abs(v) < 1e-6
    ? (c > 0 ? { x: P.x - 16, y: P.y - 12, a: 'end' as const } : { x: P.x + 16, y: P.y + 22, a: 'start' as const })
    : { x: P.x + 17 * c, y: P.y - 17 * v + 5 + (Math.abs(v) < 0.2 ? (v > 0 ? -20 : 20) : 0), a: 'middle' as const });
  const sameLabel = Math.abs(sa) < 0.01 ? { x: P1.x - 16, y: P1.y - 12, a: 'end' as const }
    : sa > 0.9 ? { x: P1.x + 22, y: P1.y + 6, a: 'start' as const }
      : { x: P1.x + 26 * ca, y: P1.y - 26 * sa + 5, a: 'middle' as const };
  const rowsSym: Row[] = [
    { t: `α = ${alpha}° = ${radText(alpha)} rad`, b: true },
    { t: `P（cos α, sin α）= (${n2(ca)}, ${n2(sa)})` },
    { t: `P′（${T.sym}）= (${n2(cb)}, ${n2(sb)})`, c: VIOLET },
    { t: `sin(${ta}°) = ${n2(sb, 3)} = ${T.sin}`, c: ORANGE, b: true },
    { t: `cos(${ta}°) = ${n2(cb, 3)} = ${T.cos}`, c: BLUE, b: true },
  ];
  const rowsMn: Row[] = [
    { t: `${T.name} = ${T.k}·π/2 ${tr === 'pi2' || tr === 'half2' ? '+' : '−'} α：k = ${T.k} 是${odd ? '奇' : '偶'}数` },
    { t: odd ? '奇变：sin 变 cos，cos 变 sin' : '偶不变：sin 仍是 sin，cos 仍是 cos', c: VIOLET, b: true },
    { t: `符号看象限：${ta}° ${posText(ta)}，sin ${sgn(sb)}、cos ${sgn(cb)}`, c: GREEN },
  ];
  const symView = (
    <g>
      <Axes cx={CX} cy={CY} r={R} />
      <text x={CX - 10} y={CY + 20} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>O</text>
      {tr === 'neg' && <line x1={CX - R - 22} x2={CX + R + 22} y1={CY} y2={CY} stroke={VIOLET} strokeWidth="6" strokeOpacity="0.5" />}
      {tr === 'pi' && <line x1={CX} x2={CX} y1={CY - R - 22} y2={CY + R + 22} stroke={VIOLET} strokeWidth="6" strokeOpacity="0.5" />}
      {tr === 'half' && <line x1={CX - R * 0.74} y1={CY + R * 0.74} x2={CX + R * 0.74} y2={CY - R * 0.74} stroke={VIOLET} strokeWidth="4" strokeDasharray="8 5" />}
      {tr === 'half' && <text x={CX + 52} y={CY + 62} fontSize="13" fontWeight="800" fill={VIOLET} {...halo}>y = x</text>}
      {tr === 'pi2' && <line x1={P1.x} y1={P1.y} x2={P2.x} y2={P2.y} stroke={VIOLET} strokeWidth="2.5" strokeDasharray="5 5" />}
      {tr === 'pi2' && <circle cx={CX} cy={CY} r="6" fill={VIOLET} stroke={INK} strokeWidth="2" />}
      {tr === 'half2' && (
        <g>
          <path d={`M${(CX + RR * ca).toFixed(1)} ${(CY - RR * sa).toFixed(1)}A${RR} ${RR} 0 0 0 ${rotTip.x.toFixed(1)} ${rotTip.y.toFixed(1)}`} fill="none" stroke={VIOLET} strokeWidth="3" />
          <path d={`M${rotTip.x + rotDir.x * 8} ${rotTip.y + rotDir.y * 8}L${rotTip.x - rotDir.x * 6 - rotDir.y * 7} ${rotTip.y - rotDir.y * 6 + rotDir.x * 7}L${rotTip.x - rotDir.x * 6 + rotDir.y * 7} ${rotTip.y - rotDir.y * 6 - rotDir.x * 7}Z`} fill={VIOLET} stroke={VIOLET} strokeLinejoin="round" />
        </g>
      )}
      {tr !== 'half2' && tr !== 'pi2' && <line x1={P1.x} y1={P1.y} x2={P2.x} y2={P2.y} stroke={GRAY} strokeWidth="2.5" strokeDasharray="5 5" />}
      <line x1={CX} y1={CY} x2={P2.x} y2={P2.y} stroke={VIOLET} strokeWidth="3" />
      <line x1={CX} y1={CY} x2={P1.x} y2={P1.y} stroke={INK} strokeWidth="3" />
      {angleArc(CX, CY, 26, alpha, ORANGE)}
      {angleArc(CX, CY, 46, ta, VIOLET)}
      <text x={CX + 34 * Math.cos(ar / 2)} y={CY - 34 * Math.sin(ar / 2) + (alpha > 10 ? 5 : -6)} fontSize="13" fontWeight="800" textAnchor="middle" fill={ORANGE} {...halo}>α</text>
      {Math.abs(ta) > 1 && <text x={CX + 78 * Math.cos(tb / 2)} y={CY - 78 * Math.sin(tb / 2) + (ta < 0 ? 16 : 5)} fontSize="13" fontWeight="800" textAnchor="middle" fill={VIOLET} {...halo}>{T.name}</text>}
      <circle cx={P2.x} cy={P2.y} r="8" fill={VIOLET} stroke={INK} strokeWidth="2.5" />
      {!same && <text x={labelOf(P2, cb, sb).x} y={labelOf(P2, cb, sb).y} fontSize="14" fontWeight="900" textAnchor={labelOf(P2, cb, sb).a} {...halo}>P′</text>}
      <g className="handle" onPointerDown={grab}>
        <circle cx={P1.x} cy={P1.y} r="22" fill="transparent" />
        <circle cx={P1.x} cy={P1.y} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        {same ? <text x={sameLabel.x} y={sameLabel.y} fontSize="14" fontWeight="900" textAnchor={sameLabel.a} pointerEvents="none" {...halo}>P = P′</text>
          : <text x={labelOf(P1, ca, sa).x} y={labelOf(P1, ca, sa).y} fontSize="14" fontWeight="900" textAnchor={labelOf(P1, ca, sa).a} pointerEvents="none" {...halo}>P</text>}
      </g>
      <Ticks cx={CX} cy={CY} r={R} />
      <text x="24" y="444" fontSize="12" fill={GRAY}>拖动黄点 P 改变 α（0°–90°）；紫点 P′ 是由 P 按「{T.sym}」得到的</text>
      {card(PANEL, 14, PW, rowsSym)}
      <g transform={`translate(${PANEL} 148)`}>
        <rect width={PW} height="148" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="21" fontSize="13" fontWeight="800" fill={GRAY}>诱导公式（点一行切换）</text>
        {TRANS_KEYS.map((k, i) => {
          const t = TRANS[k], on = k === tr;
          return (
            <g key={k} onClick={() => { sfx.tap(); setTr(k); }} style={{ cursor: 'pointer' }}>
              {on && <rect x="6" y={30 + i * 22} width={PW - 12} height="22" rx="4" fill={YELLOW} fillOpacity="0.5" />}
              <rect x="6" y={30 + i * 22} width={PW - 12} height="22" fill="transparent" />
              <text x="14" y={46 + i * 22} fontSize="13" fontWeight="900" fill={on ? INK : GRAY}>{t.name}</text>
              <text x="74" y={46 + i * 22} fontSize="13" fontWeight={on ? 800 : 500} fill={on ? ORANGE : INK}>sin({t.name}) = {t.sin}</text>
              <text x="212" y={46 + i * 22} fontSize="13" fontWeight={on ? 800 : 500} fill={on ? BLUE : INK}>cos({t.name}) = {t.cos}</text>
            </g>
          );
        })}
      </g>
      {card(PANEL, 304, PW, rowsMn, '口诀：奇变偶不变，符号看象限')}
    </g>
  );
  // ================= 图像展开 =================
  const wr = (deg * PI) / 180;
  const wpx = WX + WR * u.cos, wpy = WY - WR * u.sin, gx = GX(wr);
  const wavePath = (f: (r: number) => number, a0: number, a1: number) => {
    const n = Math.max(2, Math.ceil(((a1 - a0) * 180) / PI / 3));
    let d = '';
    for (let i = 0; i <= n; i++) { const r = a0 + ((a1 - a0) * i) / n; d += `${i ? 'L' : 'M'}${GX(r).toFixed(1)} ${GY(f(r)).toFixed(1)}`; }
    return d;
  };
  const rowsWave: Row[] = [
    { t: `θ = ${Math.round(deg)}° = ${radText(Math.round(deg))} rad　　P 绕了 ${n2(deg / 360)} 圈`, b: true },
    { t: `sin θ = ${n2(u.sin, 3)}：P 的纵坐标，展开后是图像上点 (θ, sin θ) 的纵坐标`, c: ORANGE },
    { t: showCos ? `cos θ = ${n2(u.cos, 3)}：P 的横坐标（蓝色虚线是 y = cos x）` : 'y = sin x：周期 2π，值域 [−1, 1]', c: BLUE },
  ];
  const waveView = (
    <g>
      <Axes cx={WX} cy={WY} r={WR} />
      <text x={WX - 10} y={WY + (u.sin >= 0 ? -10 : 20)} fontSize="14" fontWeight="800" textAnchor="end" {...halo}>O</text>
      {/* 图像的坐标轴 */}
      <line x1={GX0 - 8} x2={GX1 + 10} y1={WY} y2={WY} stroke={INK} strokeWidth="2" />
      <polygon points={`${GX1 + 16},${WY} ${GX1 + 4},${WY - 6} ${GX1 + 4},${WY + 6}`} fill={INK} />
      <line x1={GX0} x2={GX0} y1={WY + 128} y2={WY - 128} stroke={INK} strokeWidth="2" />
      <polygon points={`${GX0},${WY - 134} ${GX0 - 6},${WY - 122} ${GX0 + 6},${WY - 122}`} fill={INK} />
      <text x={GX1 + 12} y={WY - 10} fontSize="15" fontWeight="800" fontStyle="italic">x</text>
      {Array.from({ length: 13 }, (_, k) => <line key={k} x1={GX((k * PI) / 6)} x2={GX((k * PI) / 6)} y1={WY - (k % 3 ? 4 : 7)} y2={WY + (k % 3 ? 4 : 7)} stroke={INK} strokeWidth="1.5" />)}
      {([[0, '0'], [1, 'π/2'], [2, 'π'], [3, '3π/2'], [4, '2π']] as [number, string][]).map(([j, t]) => <text key={j} x={GX((j * PI) / 2)} y={WY + 20} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{t}</text>)}
      <text x={GX0 - 8} y={WY - WR + 4} fontSize="12" textAnchor="end" fill={GRAY}>1</text>
      <text x={GX0 - 8} y={WY + WR + 4} fontSize="12" textAnchor="end" fill={GRAY}>−1</text>
      <Ticks cx={WX} cy={WY} r={WR} />
      {/* 整条曲线先画成淡色：已经展开的部分再描粗 */}
      <path d={wavePath(Math.sin, 0, 2 * PI)} fill="none" stroke={ORANGE} strokeOpacity="0.22" strokeWidth="4" />
      {showCos && <path d={wavePath(Math.cos, 0, 2 * PI)} fill="none" stroke={BLUE} strokeOpacity="0.6" strokeWidth="3" strokeDasharray="7 5" />}
      {deg > 0 && <path d={wavePath(Math.sin, 0, wr)} fill="none" stroke={ORANGE} strokeWidth="4.5" strokeLinecap="round" />}
      {[0, 1, 2, 3, 4].map((j) => <circle key={j} cx={GX((j * PI) / 2)} cy={GY([0, 1, 0, -1, 0][j])} r={Math.abs(deg - j * 90) <= 2.5 ? 7 : 5} fill={Math.abs(deg - j * 90) <= 2.5 ? YELLOW : '#fff'} stroke={INK} strokeWidth="2.5" />)}
      {/* 单位圆上的余弦线、正弦线、终边 */}
      <line x1={WX} y1={WY} x2={wpx} y2={wpy} stroke={INK} strokeWidth="3" />
      {arrow(WX, WY, wpx, WY, BLUE, 4.5)}
      {arrow(wpx, WY, wpx, wpy - up * 10, ORANGE, 4.5)}
      {angleArc(WX, WY, 24, deg)}
      <text x={WX + 44 * Math.cos(wr / 2)} y={WY - 44 * Math.sin(wr / 2) + (u.sin > 1e-9 ? -8 : u.sin < -1e-9 ? 16 : -12)} fontSize="12" fontWeight="800" textAnchor="middle" fill={VIOLET} {...halo}>{Math.round(deg)}°</text>
      {/* 把 P 的高度平移到图像上 */}
      <line x1={wpx} y1={wpy} x2={gx} y2={wpy} stroke={ORANGE} strokeWidth="2" strokeDasharray="5 5" />
      <line x1={gx} y1={WY} x2={gx} y2={wpy} stroke={ORANGE} strokeWidth="2" strokeDasharray="5 5" />
      <circle cx={gx} cy={wpy} r="6.5" fill={ORANGE} stroke={INK} strokeWidth="2.5" />
      {/* P 贴近 x 轴时标签写在轴的上方，免得压到刻度 */}
      <text x={gx + (gx > 690 ? -10 : 10)} y={Math.abs(u.sin) * WR < 30 ? WY - 16 : wpy + (u.sin >= 0 ? -10 : 20)} fontSize="13" fontWeight="800" textAnchor={gx > 690 ? 'end' : 'start'} fill={ORANGE} {...halo}>sin θ = {n2(u.sin, 3)}</text>
      {showCos && <circle cx={gx} cy={GY(u.cos)} r="5" fill={BLUE} stroke={INK} strokeWidth="2" />}
      <g className="handle" onPointerDown={grab}>
        <circle cx={wpx} cy={wpy} r="22" fill="transparent" />
        <circle cx={wpx} cy={wpy} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={wpx + (pLeft ? -12 : 12)} y={wpy + (u.sin >= 0 ? -10 : 20)} fontSize="14" fontWeight="900" textAnchor={pLeft ? 'end' : 'start'} pointerEvents="none" {...halo}>P</text>
      </g>
      <text x="24" y="444" fontSize="12" fill={GRAY}>拖动黄点 P，或点「自动转一圈」</text>
      {card(GX0, 14, 506, rowsWave)}
      {card(GX0, 392, 506, [
        { t: '五点：x = 0、π/2、π、3π/2、2π 时，sin x = 0、1、0、−1、0', c: VIOLET },
        { t: '周期 2π（单位圆转一圈，图像重复一次）；振幅 1，值域 [−1, 1]', c: GRAY },
      ])}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="三角函数：单位圆、三角函数线、弧度制、诱导公式与正弦图像">
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'lines' && linesView}
      {mode === 'radian' && radianView}
      {mode === 'sym' && symView}
      {mode === 'wave' && waveView}
    </svg>
  );

  // ---------- 讲解 ----------
  let say: React.ReactNode;
  let mood: 'happy' | 'think' | 'wow' | 'oops' = 'happy';
  if (mode === 'lines') {
    if (tan === null) {
      say = <>θ = {deg}°：终边在 y 轴上，cos θ = 0。正切线 x = 1 和终边<b>平行</b>，没有交点；tan θ = sin θ ÷ cos θ 的<b>分母是 0</b>，所以 tan {deg}° 没有意义。</>;
      mood = 'think';
    } else if (tanClipped) {
      say = <>θ = {deg}°：绿色的正切线已经<b>伸出画面</b>，tan θ = {n2(tan, 2)}。θ 越靠近 90°，cos θ 越接近 0，正切线越长——到 90° 时分母为 0，tan θ 没有意义。</>;
      mood = 'think';
    } else if (seen.q.size >= 4 && seen.axis.size >= 2) {
      say = <>四个象限都走过了：sin 的符号依次是 +、+、−、−，cos 是 +、−、−、+，tan 是 +、−、+、−（一全正、二正弦、三正切、四余弦）。θ = {deg}° 时终边{posText(deg)}，P = ({n2(u.cos)}, {n2(u.sin)})。</>;
      mood = 'wow';
    } else {
      say = <>终边与单位圆交于 P(cos θ, sin θ) = (<b>{n2(u.cos)}</b>, <b>{n2(u.sin)}</b>)。蓝色有向线段是<b>余弦线</b>（长 {n2(Math.abs(u.cos))}，指向{u.cos >= 0 ? '右' : '左'}，所以为{sgn(u.cos)}），橙色是<b>正弦线</b>（长 {n2(Math.abs(u.sin))}，指向{u.sin >= 0 ? '上' : '下'}，所以为{sgn(u.sin)}），绿色是<b>正切线</b>。{seen.q.size < 4 ? '拖动 P，把四个象限都走一遍。' : '再把角拖到 90° 和 270°，看正切线。'}</>;
    }
  } else if (mode === 'radian') {
    if (bending) {
      say = <>看：红色的<b>半径 OA</b> 正被弯到圆周上。半径有多长，弯出来的弧就有多长。</>;
      mood = 'think';
    } else if (Math.abs(rv - 1) < 1e-6 && seen.bent) {
      say = <>半径 OA 弯到圆周上，正好量出一段弧：<b>弧长 = 半径 r</b>。这个圆心角就是 <b>1 弧度（1 rad）</b>，约 57.3°。下面的标尺：1 格 = 1 个半径。</>;
      mood = 'wow';
    } else if (Math.abs(rv - 2) < 1e-6 && seen.bent) {
      say = <>弧长是半径的 2 倍，所以 θ = <b>2 rad</b> ≈ 114.6°。1 rad ≈ 57.3°；半个圆周（180°）是 π rad ≈ 3.14 rad；一整圈是 2π rad。</>;
      mood = 'wow';
    } else {
      say = <>θ = <b>{n2(rv)} rad</b> ≈ {n2(deg, 1)}°。把弧拉直（下面橙色的条），用半径 r 去量，量了 <b>{n2(rv)}</b> 个：所以 l = r·θ，θ = l ÷ r。{seen.bent ? '' : '先点「把半径弯上圆周」，看 1 rad 是怎么来的。'}</>;
    }
  } else if (mode === 'sym') {
    say = <>α = {alpha}°，P = ({n2(ca)}, {n2(sa)})。把 P <b>{T.sym}</b>得到 P′，它对应的角是 {T.name} = {ta}°。{odd ? 'π/2 的奇数倍：<b>sin 变 cos、cos 变 sin</b>；' : 'π/2 的偶数倍：<b>sin、cos 的名称不变</b>；'}符号看 {ta}° {posText(ta)}：sin(…) = {T.sin}，cos(…) = {T.cos}。{alpha === 45 && tr === 'half' ? 'α = 45° 时 P′ 和 P 重合：π/2 − 45° = 45°。' : ''}</>;
  } else if (playing) {
    say = <>P 绕单位圆转，{Math.round(deg)}° 时它的纵坐标是 {n2(u.sin, 2)}。把这条水平线（橙色虚线）向右平移到 θ 处，就画出图像上的点。转满一圈（360° = 2π），图像正好画完<b>一个周期</b>。</>;
    mood = 'think';
  } else if (deg >= 360) {
    say = <>转满一圈了：y = sin x 的图像在 0 到 2π 之间正好是一个完整的波。x = π/2 时最高（1），x = 3π/2 时最低（−1），x = 0、π、2π 时穿过 x 轴。再转一圈试试。</>;
    mood = 'wow';
  } else {
    say = <>θ = {Math.round(deg)}°：P 的纵坐标 sin θ = <b>{n2(u.sin, 3)}</b>。单位圆上 P 的高度，展开后就是图像上点 (θ, sin θ) 的高度。拖动 P 或点「自动转一圈」，看图像怎样一点一点画出来。{showCos ? '蓝色虚线是 y = cos x：它是把 y = sin x 向左平移 π/2 得到的。' : ''}</>;
  }

  const readout: [string, React.ReactNode][] = mode === 'lines'
    ? [['角 θ', `${deg}° = ${radText(deg)} rad`], ['cos θ（横坐标）', n2(u.cos, 3)], ['sin θ（纵坐标）', n2(u.sin, 3)], ['tan θ', tan === null ? '没有意义' : n2(tan, 3)]]
    : mode === 'radian'
      ? [['角 θ', `${n2(rv)} rad ≈ ${n2(deg, 1)}°`], ['弧长 ÷ 半径', n2(rv)], ['1 rad', '≈ 57.3°'], ['180°', 'π rad ≈ 3.14']]
      : mode === 'sym'
        ? [['角 α', `${alpha}° = ${radText(alpha)} rad`], ['P 的坐标', `(${n2(ca)}, ${n2(sa)})`], ['P′ 的坐标', `(${n2(cb)}, ${n2(sb)})`], ['P′ 对应的角', `${T.name} = ${ta}°`]]
        : [['角 θ', `${Math.round(deg)}° = ${radText(Math.round(deg))} rad`], ['sin θ', n2(u.sin, 3)], ['cos θ', n2(u.cos, 3)], ['周期 T', '2π']];

  const controls = (
    <>
      <Seg value={mode} onChange={switchMode} options={[['lines', '三角函数线'], ['radian', '弧度制'], ['sym', '诱导公式'], ['wave', '图像展开']]} />
      {mode === 'sym' ? (
        <>
          <Slider label="角 α" value={alpha} min={0} max={90} step={5} unit="°" onChange={setAlpha} color="var(--violet)" />
          <Seg value={tr} onChange={(v) => { sfx.tap(); setTr(v); }} options={TRANS_KEYS.map((k) => [k, TRANS[k].name] as [TransKey, string])} />
        </>
      ) : mode === 'radian' ? (
        <>
          <Slider label="角 θ" value={Math.min(6.2, Math.round(rv * 10) / 10)} min={0} max={6.2} step={0.1} format={(v) => `${n2(v)} rad`} onChange={setRad} color="var(--violet)" />
          <button type="button" className="btn sm sun" onClick={startBend} disabled={bending}>把半径弯上圆周</button>
          <div className="quick">
            {([['1 rad', 1], ['π/2', PI / 2], ['π', PI], ['2π', 2 * PI]] as [string, number][]).map(([t, r]) => <button key={t} type="button" onClick={() => { sfx.tap(); setRad(r); }}>{t}</button>)}
          </div>
        </>
      ) : (
        <>
          <Slider label="角 θ" value={Math.min(deg, mode === 'wave' ? 360 : 355)} min={0} max={mode === 'wave' ? 360 : 355} step={5} unit="°" onChange={(v) => { play.current.on = false; setPlaying(false); setDeg(v); }} color="var(--violet)" />
          {mode === 'wave' && <button type="button" className="btn sm sun" onClick={togglePlay}>{playing ? '暂停' : deg >= 360 ? '再转一圈' : '▶ 自动转一圈'}</button>}
          {mode === 'wave' && <button type="button" className="btn sm" onClick={() => { sfx.tap(); setShowCos(!showCos); }}>{showCos ? '隐藏 y = cos x' : '显示 y = cos x'}</button>}
          {mode === 'lines' && (
            <div className="quick">
              {[0, 30, 45, 60, 90, 120, 180, 270].map((d) => <button key={d} type="button" onClick={() => { sfx.tap(); setDeg(d); }}>{d}°</button>)}
            </div>
          )}
        </>
      )}
    </>
  );

  return (
    <ItemShell
      id="trig"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={controls}
      readout={<Readout items={readout} />}
      side={
        <Problem
          q="已知 sin α = 3/5，α 是锐角。（1）求 cos α；（2）求 tan α；（3）求 sin(π/2 + α)。（都填小数）"
          fields={[{ label: '（1）cos α', answer: 0.8 }, { label: '（2）tan α', answer: 0.75, tol: 0.01 }, { label: '（3）sin(π/2 + α)', answer: 0.8 }]}
          hint="用平方关系 sin²α + cos²α = 1 求 cos α（锐角取正）；tan α = sin α ÷ cos α；π/2 + α 是「π/2 的奇数倍 + α」，sin 变 cos。"
          solution={<p>（1）cos²α = 1 − 9/25 = 16/25，α 是锐角，所以 cos α = 4/5 = 0.8。（2）tan α = (3/5) ÷ (4/5) = 3/4 = 0.75。（3）sin(π/2 + α) = cos α = 0.8。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
