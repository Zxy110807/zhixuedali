import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, GW = 520; // 左边 0~520 是作图区，右边 532~808 放数据卡片
const CX = 260, CY = 230, U = 44; // 原点在画面中心，横纵每单位都是 44 像素（等比例）
const RX = 532, RW = 276;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const PI = Math.PI, TAU = 2 * PI;
const NBIN = 60; // 轨迹按角度分成 60 格（每格 6°），走过的格子留下痕迹
const A_MAX = 4, C_MAX = 3.75; // 绳长 2a 最大 8，钉距 2c 最大 7.5
const E_STEPS = 19; // 离心率滑块：e = 0, 0.05, …, 0.95
const PULSE = 2.4; // 光从 F₁ 到 P 再到 F₂，一遍 2.4 秒

type Mode = 'draw' | 'abc' | 'tri';
type Kind = 'ellipse' | 'segment' | 'none';
type Pt = { x: number; y: number };
type Rec = { t: number; r1: number; r2: number; per: number };
type Ln = { t: string; c?: string; b?: boolean; s?: number };

const n = (v: number, d = 2) => fmt(v, d).replace('-', '−');
const rad = (d: number) => (d * PI) / 180;
/** 弧度换成 0~359 的整数角度。 */
const degN = (t: number) => Math.round((((t * 180) / PI) % 360 + 360) % 360) % 360;
/** 估算文字宽度（汉字 1 个字号宽，其余约 0.6 个），用来摆放标签、避免越界。 */
const tw = (s: string, size = 13) => [...s].reduce((w, ch) => w + (/[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/.test(ch) ? 1 : /[ .,:;'|()[\]]/.test(ch) ? 0.34 : 0.6) * size, 0);
const textRows = (ls: Ln[], x: number, y: number, lh = 20) => ls.map((l, i) => (
  <text key={i} x={x} y={y + i * lh} fontSize={l.s ?? 13} fontWeight={l.b ? 700 : 500} fill={l.c ?? INK}>{l.t}</text>
));
const card = (x: number, y: number, w: number, h: number, body: React.ReactNode, stroke = INK) => (
  <g transform={`translate(${x} ${y})`} pointerEvents="none">
    <rect width={w} height={h} rx="5" fill="#fff" fillOpacity="0.96" stroke={stroke} strokeWidth="2.5" />
    {body}
  </g>
);
/** 椭圆（或退化线段）上参数角为 t 的点。 */
const ptAt = (t: number, a: number, b: number, c: number, kind: Kind): Pt => (kind === 'segment' ? { x: c * Math.cos(t), y: 0 } : { x: a * Math.cos(t), y: b * Math.sin(t) });
/** 把 t 换成 0~2π 之间。 */
const norm = (t: number) => ((t % TAU) + TAU) % TAU;
const binOf = (t: number) => Math.min(NBIN - 1, Math.floor((norm(t) / TAU) * NBIN));
/** P 靠近长轴端点、短轴端点（3° 以内）时吸上去。 */
const snapAngle = (t: number) => { for (const q of [0, PI / 2, PI, -PI / 2]) if (Math.abs(t - q) < rad(3)) return q; return t; };

export default function Ellipse() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('draw');
  const [a, setA] = useState(4); // 绳长的一半：长半轴
  const [c, setC] = useState(2.5); // 钉距的一半：半焦距
  const [th, setTh] = useState(PI / 3); // 笔尖 P 的参数角（弧度）
  const [cover, setCover] = useState(0); // 轨迹覆盖了多少格
  const [recs, setRecs] = useState<Rec[]>([]); // 焦点三角形：P 停在不同位置时记下的周长
  const [light, setLight] = useState(false); // 光的反射动画
  const [ph, setPh] = useState(0); // 动画进度 0~1
  const trail = useRef(new Uint8Array(NBIN));
  const lastTh = useRef(PI / 3);
  const recsRef = useRef<Rec[]>([]);
  recsRef.current = recs;
  const seen = useRef({ max: false, lo: false, hi: false, done: false });
  const { tasks, complete } = useTasks('ellipse', [
    '在「画椭圆」里拉着绳子画一个完整的椭圆（走过的地方都留下轨迹）',
    '在「a、b、c 与离心率」里把离心率调到接近 0，再调到接近 1，看椭圆从圆变扁',
    '在「焦点三角形」里把 P 拖到面积最大的位置，并记下 3 个不同位置的周长',
    '算出练一练里的答案',
  ]);

  const kind: Kind = a > c + 1e-9 ? 'ellipse' : Math.abs(a - c) < 1e-9 ? 'segment' : 'none';
  const b = Math.sqrt(Math.max(0, a * a - c * c));
  const e = c / a;
  const eIdx = clamp(Math.round(e * 20), 0, E_STEPS);
  const P = ptAt(th, a, b, c, kind);
  const r1 = Math.hypot(P.x + c, P.y), r2 = Math.hypot(P.x - c, P.y);
  const per = r1 + r2 + 2 * c;
  const area = c * Math.abs(P.y);
  const fAng = kind === 'ellipse' ? Math.acos(clamp((r1 * r1 + r2 * r2 - 4 * c * c) / (2 * r1 * r2 || 1), -1, 1)) : 0; // ∠F₁PF₂
  const fMax = kind === 'ellipse' ? 2 * Math.asin(clamp(e, 0, 1)) : 0;
  const onMinor = kind === 'ellipse' && Math.abs(Math.cos(th)) < 1e-9; // P 在短轴端点上
  const px = CX + U * P.x, py = CY - U * P.y;
  const X = (x: number) => CX + U * x, Y = (y: number) => CY - U * y;

  // ---------- 轨迹 ----------
  const clearTrail = () => { trail.current = new Uint8Array(NBIN); setCover(0); };
  /** 把参数角从 t0 走到 t1 时经过的格子都记下来（走较短的那一边）。 */
  const markTrail = (t0: number, t1: number) => {
    let from = t0, d = norm(t1 - t0);
    if (d > PI) { from = t1; d = TAU - d; }
    const i0 = binOf(from), cnt = Math.ceil((d / TAU) * NBIN);
    const tr = trail.current;
    for (let i = 0; i <= cnt; i++) tr[(i0 + i) % NBIN] = 1;
    const nOn = tr.reduce((s, v) => s + v, 0);
    setCover((v) => (v === nOn ? v : nOn));
    if (kind === 'ellipse' && nOn >= NBIN - 2 && !seen.current.done) { seen.current.done = true; sfx.success(); complete(0); }
  };

  // ---------- 交互 ----------
  const resetAll = () => { clearTrail(); setRecs([]); seen.current.max = false; };
  const changeGeom = (na: number, nc: number) => {
    if (na === a && nc === c) return;
    setA(na); setC(nc); resetAll();
  };
  const angleOf = (ev: PointerEvent) => { const p = svgPoint(svg.current, ev.clientX, ev.clientY); return Math.atan2(CY - p.y, p.x - CX); };
  /** 笔尖 P：只能沿椭圆（或线段）移动，所以把鼠标位置按角度投影到曲线上。 */
  const grabP = (ev: React.PointerEvent) => {
    sfx.tap();
    startDrag(ev, (p) => {
      const t = mode === 'tri' ? snapAngle(angleOf(p)) : angleOf(p);
      markTrail(lastTh.current, t); lastTh.current = t;
      setTh(t);
      // P 到了短轴端点：面积最大
      if (mode === 'tri' && kind === 'ellipse' && Math.abs(Math.cos(t)) < 1e-9 && !seen.current.max) { seen.current.max = true; sfx.ding(); }
      if (seen.current.max && recsRef.current.length >= 3) complete(2);
    }, () => {
      // 松手：记下这个位置的周长（和已有记录相隔 15° 以上才记）
      if (mode !== 'tri' || kind !== 'ellipse') return;
      const t = lastTh.current, rs = recsRef.current;
      if (rs.some((r) => Math.abs(Math.cos(r.t - t)) > Math.cos(rad(15)))) return;
      const q = ptAt(t, a, b, c, kind), R1 = Math.hypot(q.x + c, q.y), R2 = Math.hypot(q.x - c, q.y);
      const next = [...rs, { t, r1: R1, r2: R2, per: R1 + R2 + 2 * c }].slice(-4);
      setRecs(next);
      if (next.length >= 3) sfx.pop();
      if (next.length >= 3 && seen.current.max) complete(2);
    });
  };
  /** 钉子：拖动改变钉距 2c（F₁、F₂ 关于 O 对称）。 */
  const grabPin = (ev: React.PointerEvent) => {
    sfx.tap();
    startDrag(ev, (p) => {
      const q = svgPoint(svg.current, p.clientX, p.clientY);
      changeGeom(a, clamp(Math.round(Math.abs(q.x - CX) / U / 0.25) * 0.25, 0, C_MAX));
    });
  };
  const setRope = (v: number) => changeGeom(v / 2, c);
  const setE = (i: number) => {
    if (i === eIdx) return;
    const ne = i / 20, s = seen.current;
    setC(a * ne); resetAll();
    if (ne <= 0.1) { if (!s.lo) sfx.pop(); s.lo = true; }
    if (ne >= 0.85) { if (!s.hi) sfx.pop(); s.hi = true; }
    if (s.lo && s.hi) complete(1);
  };
  const switchMode = (v: Mode) => {
    sfx.tap(); setLight(false);
    if (v === 'tri') {
      // 焦点三角形需要真正的椭圆：2a 必须比 2c 大出至少 0.5
      let na = a, nc = c;
      if (nc > na - 0.25) { na = Math.min(A_MAX, Math.ceil((nc + 0.25) * 2) / 2); if (nc > na - 0.25) nc = Math.floor((na - 0.25) * 4) / 4; }
      changeGeom(na, nc);
    } else if (v === 'abc') { setC((a * eIdx) / 20); resetAll(); }
    setMode(v);
  };

  // 光的反射：从 F₁ 到 P，再从 P 到 F₂，一遍一遍地走
  useRaf(light, (dt) => {
    setPh((p) => {
      const q = p + dt / PULSE;
      if (q >= 1) { sfx.drip(); return 0; }
      return q;
    });
  });


  // ---------- 作图区 ----------
  const GRID = Array.from({ length: 11 }, (_, i) => i - 5);
  const ellD = (aa: number, bb: number) => {
    let d = '';
    for (let i = 0; i <= 120; i++) { const t = (i / 120) * TAU; d += `${i ? 'L' : 'M'}${X(aa * Math.cos(t)).toFixed(1)} ${Y(bb * Math.sin(t)).toFixed(1)}`; }
    return d;
  };
  /** 一小段轨迹：参数角从 t0 到 t1。 */
  const trailArc = (t0: number, t1: number) => {
    let d = '';
    for (let i = 0; i <= 4; i++) { const q = ptAt(t0 + ((t1 - t0) * i) / 4, a, b, c, kind); d += `${i ? 'L' : 'M'}${X(q.x).toFixed(1)} ${Y(q.y).toFixed(1)}`; }
    return d;
  };
  /** 以 (ox, oy) 为圆心、从角 a1 到 a2（弧度，屏幕坐标）走较短一边的小弧。 */
  const arcBetween = (ox: number, oy: number, a1: number, a2: number, r: number) => {
    const d = norm(a2 - a1), dd = d <= PI ? d : d - TAU, e = a1 + dd;
    return `M${(ox + r * Math.cos(a1)).toFixed(1)} ${(oy + r * Math.sin(a1)).toFixed(1)}A${r} ${r} 0 0 ${dd > 0 ? 1 : 0} ${(ox + r * Math.cos(e)).toFixed(1)} ${(oy + r * Math.sin(e)).toFixed(1)}`;
  };
  /** 线段 pq 的中点外侧（背离 O 的一侧）放一个标签；forceY = 1 强制在上方，−1 在下方。 */
  const sideLabel = (p: Pt, q: Pt, text: string, color: string, away = 1, forceY = 0, off = 20) => {
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    let nx = 0, ny = forceY;
    if (!forceY) {
      nx = -(q.y - p.y); ny = q.x - p.x;
      const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const dot = nx * mx + ny * my;
      if (Math.abs(dot) < 1e-6 ? ny < 0 : dot * away < 0) { nx = -nx; ny = -ny; }
    }
    const cx = X(mx) + nx * off, cy = Y(my) - ny * off + 5;
    const anc = nx < -0.3 ? 'end' : nx > 0.3 ? 'start' : 'middle';
    const w = tw(text);
    let tx = cx + (anc === 'end' ? 14 : anc === 'start' ? -14 : 0);
    if (anc === 'middle') tx = clamp(tx, w / 2 + 4, GW - w / 2 - 4);
    else if (anc === 'end') tx = Math.max(tx, w + 4);
    else tx = Math.min(tx, GW - w - 4);
    return <text x={tx} y={clamp(cy, 16, H - 8)} fontSize="13" fontWeight="700" textAnchor={anc} fill={color} {...halo}>{text}</text>;
  };
  const axesEl = (
    <g>
      {GRID.map((v) => <line key={`gx${v}`} x1={X(v)} x2={X(v)} y1="0" y2={H} stroke={INK} strokeOpacity="0.07" />)}
      {GRID.map((v) => <line key={`gy${v}`} x1="0" x2={GW} y1={Y(v)} y2={Y(v)} stroke={INK} strokeOpacity="0.07" />)}
      <line x1="0" x2={GW - 4} y1={CY} y2={CY} stroke={INK} strokeWidth="2.5" />
      <polygon points={`${GW - 2},${CY} ${GW - 14},${CY - 6} ${GW - 14},${CY + 6}`} fill={INK} />
      <line x1={CX} x2={CX} y1={H} y2="4" stroke={INK} strokeWidth="2.5" />
      <polygon points={`${CX},2 ${CX - 6},14 ${CX + 6},14`} fill={INK} />
      <text x={GW - 14} y={CY - 10} fontSize="14" fontWeight="700" fontStyle="italic" textAnchor="middle" {...halo}>x</text>
      <text x={CX + 14} y="20" fontSize="14" fontWeight="700" fontStyle="italic" {...halo}>y</text>
      {GRID.filter((v) => v !== 0 && Math.abs(v) <= 4 && Math.abs(X(v) - X(-c)) >= 20 && Math.abs(X(v) - X(c)) >= 20).map((v) => <text key={`tx${v}`} x={X(v)} y={CY + 17} fontSize="12" textAnchor="middle" fill={GRAY} {...halo} strokeWidth="4">{n(v, 0)}</text>)}
      {GRID.filter((v) => v !== 0 && Math.abs(v) <= 4 && !(mode === 'abc' && v < 0)).map((v) => <text key={`ty${v}`} x={CX - 7} y={Y(v) + 4} fontSize="12" textAnchor="end" fill={GRAY} {...halo} strokeWidth="4">{n(v, 0)}</text>)}
      <text x={CX - 11} y={CY + 17} fontSize="12" fontWeight="700" textAnchor="middle">O</text>
    </g>
  );
  /** 两颗钉子（焦点）：在「画椭圆」里可以拖动，改变钉距 2c。 */
  const pinsEl = (
    <g>
      {([-1, 1] as const).map((s) => {
        const x = X(s * c), inner = (
          <>
            <circle cx={x} cy={CY} r="22" fill="transparent" />
            <circle cx={x} cy={CY} r="7.5" fill={RED} stroke={INK} strokeWidth="2.5" />
            <circle cx={x - 2} cy={CY - 2} r="2" fill="#fff" />
          </>
        );
        return mode === 'draw' && s === 1
          ? <g key={s} className="handle" onPointerDown={grabPin}>{inner}</g>
          : <g key={s} pointerEvents={mode === 'draw' ? 'auto' : 'none'} onPointerDown={mode === 'draw' ? grabPin : undefined}>{inner}</g>;
      })}
      <text x={X(-c) - 10} y={CY + 23} fontSize="14" fontWeight="900" textAnchor="end" {...halo}>F₁</text>
      <text x={X(c) + 10} y={CY + 23} fontSize="14" fontWeight="900" {...halo}>F₂</text>
    </g>
  );
  /** 笔尖 P：一支铅笔，笔尖在 P，笔身朝外。 */
  const pencilEl = (
    <g className="handle" onPointerDown={grabP}>
      <circle cx={px} cy={py} r="24" fill="transparent" />
      <g transform={`translate(${px} ${py}) rotate(${-degN(th)})`}>
        <path d="M0 0l10 -4.5v9z" fill="#F6D7A7" stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="10" y="-4.5" width="30" height="9" fill={YELLOW} stroke={INK} strokeWidth="2" />
        <rect x="40" y="-4.5" width="7" height="9" rx="1.5" fill="#F4A9BC" stroke={INK} strokeWidth="2" />
      </g>
      <text x={px + 36 * Math.cos(th + 0.5)} y={py - 36 * Math.sin(th + 0.5) + 5} fontSize="15" fontWeight="900" textAnchor="middle" pointerEvents="none" {...halo}>P</text>
    </g>
  );

  // ---------- 模式一：画椭圆 ----------
  const drawEl = mode === 'draw' ? (
    <g>
      {/* 笔尖走过的地方留下轨迹 */}
      {kind !== 'none' && Array.from(trail.current).map((on, i) => (on ? <path key={i} d={trailArc((i / NBIN) * TAU, ((i + 1) / NBIN) * TAU)} fill="none" stroke={BLUE} strokeWidth="5.5" strokeLinecap="round" /> : null))}
      {kind === 'none' ? (
        <g>
          {/* 绳子比钉距短：从 F₁ 拉向 F₂，到不了 */}
          <line x1={X(-c)} y1={CY} x2={X(-c + 2 * a)} y2={CY} stroke={ORANGE} strokeWidth="5.5" strokeLinecap="round" />
          <circle cx={X(-c + 2 * a)} cy={CY} r="4" fill={ORANGE} stroke={INK} strokeWidth="1.5" />
          <line x1={X(-c + 2 * a)} y1={CY} x2={X(c)} y2={CY} stroke={RED} strokeWidth="2.5" strokeDasharray="5 5" />
          <text x={clamp((X(-c + 2 * a) + X(c)) / 2, 90, GW - 90)} y={CY - 14} fontSize="13" fontWeight="700" textAnchor="middle" fill={RED} {...halo}>还差 {n(2 * c - 2 * a)}</text>
        </g>
      ) : (
        <polyline points={`${X(-c)},${CY} ${px},${py} ${X(c)},${CY}`} fill="none" stroke={ORANGE} strokeWidth="4.5" strokeLinejoin="round" strokeLinecap="round" />
      )}
      {pinsEl}
      {kind !== 'none' && sideLabel({ x: -c, y: 0 }, P, `|PF₁| = ${n(r1)}`, ORANGE)}
      {kind !== 'none' && sideLabel(P, { x: c, y: 0 }, `|PF₂| = ${n(r2)}`, ORANGE)}
      {kind !== 'none' && pencilEl}
    </g>
  ) : null;

  // ---------- 模式二：a、b、c 与离心率 ----------
  const dimH = (x1: number, x2: number, y: number, text: string, color: string, ty: number) => (
    <g>
      <line x1={x1} x2={x2} y1={y} y2={y} stroke={color} strokeWidth="2" />
      <line x1={x1} x2={x1} y1={y - 5} y2={y + 5} stroke={color} strokeWidth="2" />
      <line x1={x2} x2={x2} y1={y - 5} y2={y + 5} stroke={color} strokeWidth="2" />
      <text x={(x1 + x2) / 2} y={ty} fontSize="13" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{text}</text>
    </g>
  );
  const dxL = X(-a) - 34; // 短轴的尺寸线在椭圆左侧
  const abcEl = mode === 'abc' ? (
    <g>
      <path d={ellD(a, b)} fill={BLUE} fillOpacity="0.06" stroke={BLUE} strokeWidth="4.5" />
      <line x1={X(-a)} y1={CY} x2={X(a)} y2={CY} stroke={GREEN} strokeWidth="3.5" />
      <line x1={CX} y1={Y(b)} x2={CX} y2={Y(-b)} stroke={VIOLET} strokeWidth="3.5" />
      {c > 0.02 && <line x1={X(-c)} y1={CY} x2={X(c)} y2={CY} stroke={ORANGE} strokeWidth="6.5" strokeLinecap="round" />}
      {/* 直角三角形 O-B₂-F₂：斜边 |B₂F₂| = a，直角边 OB₂ = b、OF₂ = c */}
      {c > 0.02 && (
        <g>
          <polygon points={`${CX},${CY} ${CX},${Y(-b)} ${X(c)},${CY}`} fill={YELLOW} fillOpacity="0.5" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
          <path d={`M${CX} ${CY + 11}h11v-11`} fill="none" stroke={INK} strokeWidth="2" />
          <text x={CX - 9} y={(CY + Y(-b)) / 2 + 5} fontSize="13" fontWeight="700" textAnchor="end" fill={VIOLET} {...halo}>b = {n(b)}</text>
          <text x={X(c / 2)} y={CY - 9} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>c = {n(c)}</text>
          {sideLabel({ x: 0, y: -b }, { x: c, y: 0 }, `a = ${n(a)}`, INK)}
        </g>
      )}
      {/* 三条尺寸线：焦距 2c（上方）、长轴 2a（下方）、短轴 2b（左侧） */}
      {c > 0.02 && dimH(X(-c), X(c), Y(b) - 34, `焦距 2c = ${n(2 * c)}`, ORANGE, Math.max(Y(b) - 41, 13))}
      {dimH(X(-a), X(a), Y(-b) + 44, `长轴 2a = ${n(2 * a)}`, GREEN, Y(-b) + 37)}
      <g>
        <line x1={dxL} x2={dxL} y1={Y(b)} y2={Y(-b)} stroke={VIOLET} strokeWidth="2" />
        <line x1={dxL - 5} x2={dxL + 5} y1={Y(b)} y2={Y(b)} stroke={VIOLET} strokeWidth="2" />
        <line x1={dxL - 5} x2={dxL + 5} y1={Y(-b)} y2={Y(-b)} stroke={VIOLET} strokeWidth="2" />
        <text x={dxL - 9} y={CY} fontSize="13" fontWeight="700" textAnchor="middle" fill={VIOLET} transform={`rotate(-90 ${dxL - 9} ${CY})`} {...halo}>短轴 2b = {n(2 * b)}</text>
      </g>
      {/* 顶点 */}
      {([[-a, 0, 'A₁', 'end', -10, -10], [a, 0, 'A₂', 'start', 10, -10], [0, b, 'B₁', 'start', 10, -5], [0, -b, 'B₂', 'start', 10, 16]] as [number, number, string, 'start' | 'end', number, number][]).map(([vx, vy, t, anc, ox, oy]) => (
        <g key={t}>
          <circle cx={X(vx)} cy={Y(vy)} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x={X(vx) + ox} y={Y(vy) + oy} fontSize="14" fontWeight="900" textAnchor={anc} {...halo}>{t}</text>
        </g>
      ))}
      {pinsEl}
    </g>
  ) : null;


  // ---------- 模式三：焦点三角形 ----------
  const u1 = { x: (-c - P.x) / (r1 || 1), y: -P.y / (r1 || 1) }; // 从 P 指向 F₁ 的单位向量
  const u2 = { x: (c - P.x) / (r2 || 1), y: -P.y / (r2 || 1) }; // 从 P 指向 F₂
  const bl = Math.hypot(u1.x + u2.x, u1.y + u2.y) || 1;
  const ang1 = Math.atan2(-u1.y, u1.x), ang2 = Math.atan2(-u2.y, u2.x); // 屏幕坐标下的方向角
  const fDeg = (fAng * 180) / PI, fMaxDeg = (fMax * 180) / PI;
  // P 点处的切线和外法线（数学坐标）
  let nx = Math.cos(th) / a, ny = Math.sin(th) / b;
  const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  let tx = -a * Math.sin(th), ty = b * Math.cos(th);
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  const angN = Math.atan2(-ny, nx);
  const uA = clamp(ph / 0.45, 0, 1), uB = clamp((ph - 0.45) / 0.45, 0, 1); // 光走到哪了
  const ray = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
    if (l < 16) return null;
    const ux = dx / l, uy = dy / l, hx = x2 - ux * 10, hy = y2 - uy * 10;
    return (
      <g>
        <line x1={x1} y1={y1} x2={hx} y2={hy} stroke={INK} strokeWidth="7" strokeLinecap="round" />
        <line x1={x1} y1={y1} x2={hx} y2={hy} stroke={YELLOW} strokeWidth="4" strokeLinecap="round" />
        <polygon points={`${x2},${y2} ${hx - uy * 7},${hy + ux * 7} ${hx + uy * 7},${hy - ux * 7}`} fill={YELLOW} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      </g>
    );
  };
  const triEl = mode === 'tri' ? (
    <g>
      <path d={ellD(a, b)} fill={BLUE} fillOpacity="0.06" stroke={BLUE} strokeWidth="4.5" />
      <polygon points={`${X(-c)},${CY} ${px},${py} ${X(c)},${CY}`} fill={YELLOW} fillOpacity="0.4" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {/* P 到 x 轴的高：面积 = ½ × 2c × 高 */}
      {Math.abs(P.y) > 0.05 && (
        <g>
          <line x1={px} y1={py} x2={px} y2={CY} stroke={VIOLET} strokeWidth="2" strokeDasharray="5 4" />
          <path d={`M${px - 8} ${CY}v${P.y > 0 ? -8 : 8}h8`} fill="none" stroke={VIOLET} strokeWidth="1.8" />
          <text x={px + (px > 400 ? -9 : 9)} y={(py + CY) / 2 + 5} fontSize="13" fontWeight="700" textAnchor={px > 400 ? 'end' : 'start'} fill={VIOLET} {...halo}>高 {n(Math.abs(P.y))}</text>
        </g>
      )}
      {/* ∠F₁PF₂ */}
      {fAng > 0.05 && (
        <g>
          <path d={arcBetween(px, py, ang1, ang2, 30)} fill="none" stroke={ORANGE} strokeWidth="3" />
          <text x={px + (48 * (u1.x + u2.x)) / bl} y={py - (48 * (u1.y + u2.y)) / bl + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>{n(fDeg, 1)}°</text>
        </g>
      )}
      {/* 光的反射：切线、法线、入射光 F₁→P、反射光 P→F₂、入射角 = 反射角 */}
      {light && (
        <g pointerEvents="none">
          <line x1={px - tx * 66} y1={py + ty * 66} x2={px + tx * 66} y2={py - ty * 66} stroke={VIOLET} strokeWidth="2" strokeDasharray="7 5" />
          <line x1={px - nx * 52} y1={py + ny * 52} x2={px + nx * 52} y2={py - ny * 52} stroke={GRAY} strokeWidth="1.5" strokeDasharray="3 4" />
          {ray(X(-c), CY, X(-c) + (px - X(-c)) * uA, CY + (py - CY) * uA)}
          {uB > 0 && ray(px, py, px + (X(c) - px) * uB, py + (CY - py) * uB)}
          <path d={arcBetween(px, py, angN, ang1, 24)} fill="none" stroke={GREEN} strokeWidth="3" />
          <path d={arcBetween(px, py, angN, ang2, 24)} fill="none" stroke={GREEN} strokeWidth="3" />
          <text x={px + nx * 64} y={py - ny * 64 + 4} fontSize="12" fontWeight="700" textAnchor="middle" fill={GRAY} {...halo}>法线</text>
          <text x={px + tx * 76} y={py - ty * 76 + 4} fontSize="12" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>切线</text>
        </g>
      )}
      {pinsEl}
      {sideLabel({ x: -c, y: 0 }, P, `|PF₁| = ${n(r1)}`, ORANGE)}
      {sideLabel(P, { x: c, y: 0 }, `|PF₂| = ${n(r2)}`, ORANGE)}
      <text x={CX} y={P.y >= 0 ? CY + 41 : CY - 30} fontSize="13" fontWeight="700" textAnchor="middle" {...halo}>|F₁F₂| = 2c = {n(2 * c)}</text>
      <g className="handle" onPointerDown={grabP}>
        <circle cx={px} cy={py} r="24" fill="transparent" />
        <circle cx={px} cy={py} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={px + 25 * Math.cos(th)} y={py - 25 * Math.sin(th) + 5} fontSize="15" fontWeight="900" textAnchor="middle" pointerEvents="none" {...halo}>P</text>
      </g>
    </g>
  ) : null;


  // ---------- 右侧卡片 ----------
  const pct = Math.round((cover / NBIN) * 100);
  const kindRow: Kind[] = ['ellipse', 'segment', 'none'];
  const kindText: Record<Kind, string> = {
    ellipse: `2a > 2c：${n(2 * a)} > ${n(2 * c)}，轨迹是椭圆`,
    segment: `2a = 2c：${n(2 * a)} = ${n(2 * c)}，轨迹退化成线段 F₁F₂`,
    none: `2a < 2c：${n(2 * a)} < ${n(2 * c)}，绳子够不着，没有轨迹`,
  };
  const kindColor: Record<Kind, string> = { ellipse: GREEN, segment: ORANGE, none: RED };
  const side1 = mode === 'draw' ? (
    <g>
      {card(RX, 8, RW, 132, (
        <>
          <text x="12" y="24" fontSize="14" fontWeight="700" fill={BLUE}>椭圆的定义</text>
          <text x="12" y="46" fontSize="13">到两个定点 F₁、F₂ 的距离之和等于常数</text>
          <text x="12" y="66" fontSize="13">2a（且 2a {'>'} |F₁F₂|）的点的轨迹。</text>
          <line x1="8" x2={RW - 8} y1="76" y2="76" stroke={INK} strokeOpacity="0.25" />
          {kind !== 'none' ? (
            <>
              <text x="12" y="96" fontSize="13">|PF₁| = {n(r1)}，|PF₂| = {n(r2)}</text>
              <text x="12" y="118" fontSize="14" fontWeight="700" fill={ORANGE}>|PF₁| + |PF₂| = {n(r1 + r2)} = 2a（绳长）</text>
            </>
          ) : (
            <>
              <text x="12" y="96" fontSize="13">绳长 2a = {n(2 * a)}，钉距 |F₁F₂| = {n(2 * c)}</text>
              <text x="12" y="118" fontSize="14" fontWeight="700" fill={RED}>2a {'<'} |F₁F₂|：没有这样的点</text>
            </>
          )}
        </>
      ))}
      {card(RX, 148, RW, 150, (
        <>
          <text x="12" y="24" fontSize="14" fontWeight="700">绳长 2a 和钉距 2c 的关系</text>
          {kindRow.map((k, i) => (
            <g key={k}>
              {kind === k && <rect x="6" y={34 + i * 34} width={RW - 12} height="30" rx="4" fill={YELLOW} fillOpacity="0.5" stroke={kindColor[k]} strokeWidth="2" />}
              <text x="12" y={54 + i * 34} fontSize="13" fontWeight={kind === k ? 700 : 500} fill={kind === k ? kindColor[k] : GRAY}>{kindText[k]}</text>
            </g>
          ))}
          <text x="12" y="140" fontSize="12" fill={GRAY}>拖钉子改 2c，拖滑块改 2a，三种情况都试试。</text>
        </>
      ), kindColor[kind])}
      {card(RX, 306, RW, 146, (
        <>
          <text x="12" y="24" fontSize="14" fontWeight="700">由 a、c 算出 b、离心率和方程</text>
          {kind !== 'none' ? (
            <>
              <text x="12" y="47" fontSize="13">a = {n(a)}，c = {n(c)}，b = √(a² − c²) = {n(b)}</text>
              <text x="12" y="69" fontSize="13">离心率 e = c/a = {n(c)} ÷ {n(a)} = {n(e, 3)}</text>
              <text x="12" y="91" fontSize="13" fontWeight="700" fill={BLUE}>方程：x²/{n(a * a)} + y²/{n(b * b)} = 1</text>
            </>
          ) : (
            <>
              <text x="12" y="47" fontSize="13">a = {n(a)}，c = {n(c)}</text>
              <text x="12" y="69" fontSize="13" fontWeight="700" fill={RED}>a² − c² = {n(a * a - c * c)} {'<'} 0，b 不存在</text>
              <text x="12" y="91" fontSize="13" fill={GRAY}>连椭圆都没有，谈不上方程。</text>
            </>
          )}
          <text x="12" y="116" fontSize="13">已画出的轨迹：{pct}%</text>
          <rect x="12" y="124" width={RW - 24} height="9" rx="4" fill="#EEEAF3" stroke={INK} strokeWidth="1.5" />
          <rect x="12" y="124" width={((RW - 24) * cover) / NBIN} height="9" rx="4" fill={BLUE} />
        </>
      ))}
    </g>
  ) : null;

  const b2 = Number(fmt(b * b, 2)), c2 = Number(fmt(c * c, 2)), a2 = Number(fmt(a * a, 2));
  const exactEq = Math.abs(b2 + c2 - a2) < 1e-9;
  const eBarW = RW - 24;
  const side2 = mode === 'abc' ? (
    <g>
      {card(RX, 8, RW, 138, (
        <>
          <text x="12" y="24" fontSize="14" fontWeight="700" fill={BLUE}>标准方程（焦点在 x 轴上）</text>
          <text x="12" y="46" fontSize="13" fill={GRAY}>x²/a² + y²/b² = 1</text>
          <text x="12" y="73" fontSize="17" fontWeight="900" fill={BLUE}>x²/{n(a * a)} + y²/{n(b * b)} = 1</text>
          <text x="12" y="97" fontSize="13">a = {n(a)}，b = {n(b)}，c = {n(c)}</text>
          <text x="12" y="119" fontSize="13">长轴 2a = {n(2 * a)}，短轴 2b = {n(2 * b)}，焦距 2c = {n(2 * c)}</text>
        </>
      ))}
      {card(RX, 154, RW, 146, textRows([
        { t: 'a² = b² + c²（直角三角形 O-B₂-F₂）', b: true, s: 14 },
        { t: `斜边 |B₂F₂| = a = ${n(a)}（椭圆上一点到焦点的距离）` },
        { t: `直角边 |OB₂| = b = ${n(b)}，|OF₂| = c = ${n(c)}` },
        { t: `a² = ${n(a2)}，b² + c² = ${n(b2)} + ${n(c2)} = ${n(b2 + c2)}`, b: true },
        { t: `${exactEq ? '=' : '≈'} ${n(a2)} ${exactEq ? '=' : '≈'} ${n(b2 + c2)}：a 永远最大`, c: GREEN, b: true },
        { t: '所以 2a > 2c：绳长一定比钉距长', c: GRAY },
      ], 12, 24, 21))}
      {card(RX, 308, RW, 144, (
        <>
          <text x="12" y="24" fontSize="14" fontWeight="700" fill={ORANGE}>离心率 e = c/a = {n(e, 3)}</text>
          <rect x="12" y="38" width={eBarW} height="10" rx="5" fill="#EEEAF3" stroke={INK} strokeWidth="1.5" />
          <rect x="12" y="38" width={eBarW * clamp(e, 0, 1)} height="10" rx="5" fill={ORANGE} />
          <circle cx={12 + eBarW * clamp(e, 0, 1)} cy="43" r="7" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="66" fontSize="12" fill={GRAY}>0（圆）</text>
          <text x={eBarW + 12} y="66" fontSize="12" fill={GRAY} textAnchor="end">1（很扁）</text>
          <text x="12" y="90" fontSize="13" fontWeight="700" fill={e < 0.05 ? BLUE : e > 0.85 ? RED : INK}>{e < 0.05 ? 'c = 0：两个焦点重合，椭圆是圆' : e > 0.85 ? 'c 接近 a：焦点离得很开，椭圆很扁' : 'c 介于 0 和 a 之间：比圆扁一些'}</text>
          <text x="12" y="112" fontSize="13">e 越接近 0 越圆，越接近 1 越扁。</text>
          <text x="12" y="134" fontSize="12" fill={GRAY}>0 ≤ e {'<'} 1；e = 1 时 b = 0，退化成线段。</text>
        </>
      ))}
    </g>
  ) : null;

  // 面积随 P 的位置变化：S = b·c·|sin θ|，在短轴端点（θ = 90°、270°）最大
  const gx0 = 34, gx1 = RW - 14, gyT = 30, gyB = 92;
  const gxOf = (d: number) => gx0 + (d / 360) * (gx1 - gx0);
  const gyOf = (v: number) => gyB - (v / (b * c * 1.2 || 1)) * (gyB - gyT);
  let areaD = '';
  for (let i = 0; i <= 72; i++) { const d = i * 5; areaD += `${i ? 'L' : 'M'}${gxOf(d).toFixed(1)} ${gyOf(b * c * Math.abs(Math.sin(rad(d)))).toFixed(1)}`; }
  const curDeg = degN(th);
  const side3 = mode === 'tri' ? (
    <g>
      {card(RX, 8, RW, 158, textRows([
        { t: '焦点三角形 △PF₁F₂', b: true, s: 14, c: BLUE },
        { t: `|PF₁| = ${n(r1)}，|PF₂| = ${n(r2)}，|F₁F₂| = 2c = ${n(2 * c)}` },
        { t: `周长 = ${n(r1)} + ${n(r2)} + ${n(2 * c)} = ${n(per)}`, b: true },
        { t: `= 2a + 2c = ${n(2 * a)} + ${n(2 * c)} = ${n(2 * a + 2 * c)}（P 怎么动都不变）`, b: true, c: ORANGE },
        { t: `面积 S = ½ × 2c × 高 = ${n(c)} × ${n(Math.abs(P.y))} = ${n(area)}`, c: VIOLET, b: true },
        { t: `最大面积 b·c = ${n(b)} × ${n(c)} = ${n(b * c)}（P 在短轴端点）`, b: true },
        { t: `∠F₁PF₂ = ${n(fDeg, 1)}°（最大 ${n(fMaxDeg, 1)}°，也在短轴端点）` },
        { t: `P 的位置：θ = ${curDeg}°${onMinor ? '，短轴端点' : ''}`, c: GRAY },
      ], 12, 24, 18))}
      {card(RX, 172, RW, 146, (
        <>
          <text x="12" y="22" fontSize="14" fontWeight="700">周长记录（松手时自动记下）</text>
          {['P 的位置', '|PF₁|', '|PF₂|', '周长'].map((h, i) => <text key={h} x={[12, 108, 164, 222][i]} y="42" fontSize="12" fill={GRAY} textAnchor={i ? 'middle' : 'start'}>{h}</text>)}
          <line x1="8" x2={RW - 8} y1="48" y2="48" stroke={INK} strokeOpacity="0.25" />
          {recs.length === 0 && <text x="12" y="70" fontSize="13" fill={GRAY}>把 P 拖到不同的位置再松手。</text>}
          {recs.map((r, i) => (
            <g key={i}>
              <text x="12" y={68 + i * 19} fontSize="13">θ = {degN(r.t)}°{Math.abs(Math.cos(r.t)) < 1e-9 ? '（短轴端点）' : ''}</text>
              <text x="108" y={68 + i * 19} fontSize="13" textAnchor="middle">{n(r.r1)}</text>
              <text x="164" y={68 + i * 19} fontSize="13" textAnchor="middle">{n(r.r2)}</text>
              <text x="222" y={68 + i * 19} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE}>{n(r.per)}</text>
            </g>
          ))}
          <text x="12" y="138" fontSize="13" fontWeight="700" fill={recs.length >= 3 ? GREEN : GRAY}>{recs.length >= 3 ? `✓ ${recs.length} 个位置的周长都是 ${n(per)}` : `再记 ${3 - recs.length} 个位置，看周长变不变`}</text>
        </>
      ), recs.length >= 3 ? GREEN : INK)}
      {card(RX, 324, RW, 128, (
        <>
          <text x="12" y="22" fontSize="14" fontWeight="700" fill={VIOLET}>面积 S 随 P 的位置变化</text>
          <line x1={gx0} x2={gx1} y1={gyB} y2={gyB} stroke={INK} strokeWidth="1.5" />
          <line x1={gx0} x2={gx1} y1={gyOf(b * c)} y2={gyOf(b * c)} stroke={VIOLET} strokeWidth="1.5" strokeDasharray="4 4" />
          <text x={gx0 - 5} y={gyOf(b * c) + 4} fontSize="11" textAnchor="end" fill={VIOLET}>b·c</text>
          <text x={gx0 - 5} y={gyB + 4} fontSize="11" textAnchor="end" fill={GRAY}>0</text>
          <path d={areaD} fill="none" stroke={VIOLET} strokeWidth="2.5" strokeLinejoin="round" />
          <circle cx={gxOf(curDeg)} cy={gyOf(area)} r="5.5" fill={YELLOW} stroke={INK} strokeWidth="2" />
          {[0, 90, 180, 270, 360].map((d) => <text key={d} x={gxOf(d)} y={gyB + 16} fontSize="11" textAnchor="middle" fill={GRAY}>{d}°</text>)}
          <text x={gxOf(90)} y={gyB + 30} fontSize="11" textAnchor="middle" fill={VIOLET}>短轴端点</text>
          <text x={gxOf(270)} y={gyB + 30} fontSize="11" textAnchor="middle" fill={VIOLET}>短轴端点</text>
        </>
      ))}
    </g>
  ) : null;


  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="椭圆：一根绳两颗钉、a b c 与离心率、焦点三角形">
      <defs><clipPath id="ellipse-clip"><rect x="0" y="0" width={GW} height={H} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <g clipPath="url(#ellipse-clip)">
        {axesEl}
        {drawEl}
        {abcEl}
        {triEl}
      </g>
      {side1}
      {side2}
      {side3}
    </svg>
  );

  // ---------- 老师的讲解 ----------
  let say: React.ReactNode;
  let mood: 'happy' | 'think' | 'wow' | 'oops' = 'happy';
  if (mode === 'draw') {
    if (kind === 'none') {
      say = <>绳子只有 2a = {n(2 * a)}，两颗钉子却相距 2c = {n(2 * c)}：绳子从 F₁ 拉到头还差 {n(2 * c - 2 * a)}，<b>根本够不着 F₂</b>。笔尖 P 没有地方可放，所以没有轨迹。把绳长调到比钉距大（2a {'>'} 2c）再试。</>;
      mood = 'oops';
    } else if (kind === 'segment') {
      say = <>2a = 2c = {n(2 * a)}：绳子刚好拉直成一条线段，笔尖只能在 F₁F₂ 上滑动：|PF₁| + |PF₂| = {n(r1)} + {n(r2)} = {n(r1 + r2)} = 2a 仍然成立，但轨迹只是这条线段。椭圆的定义要求 <b>2a {'>'} |F₁F₂|</b>。把绳子加长一点看看。</>;
      mood = 'think';
    } else if (c < 1e-9) {
      say = <>两颗钉子重合成了一点 O：笔尖绕着它走，到 O 的距离恒为 a = {n(a)}，轨迹是一个<b>圆</b>（e = 0）。把钉子拉开，椭圆就变扁。</>;
      mood = 'wow';
    } else if (cover >= NBIN - 2) {
      say = <>完整的椭圆画出来了：到两颗钉子的距离之和恒为 2a = {n(2 * a)} 的点，正好排成一个椭圆。<b>绳长决定椭圆的大小，钉距决定它有多扁</b>。换一组绳长和钉距再画一次。</>;
      mood = 'wow';
    } else {
      say = <>笔尖 P 只能在这个椭圆上移动：|PF₁| + |PF₂| = {n(r1)} + {n(r2)} = {n(r1 + r2)} = 2a，<b>到两钉的距离之和始终等于绳长</b>。拖着笔尖绕一圈，走过的地方会留下蓝色轨迹（已画出 {pct}%）。也可以拖钉子改变钉距，或拖滑块改变绳长。</>;
    }
  } else if (mode === 'abc') {
    if (e < 0.05) {
      say = <>e = 0：c = 0，两个焦点重合成圆心 O，b = a = {n(a)}，椭圆就是<b>圆</b> x² + y² = {n(a * a)}。这时三角形 O-B₂-F₂ 退化成一条线段。</>;
      mood = 'wow';
    } else if (e >= 0.85) {
      say = <>e = {n(e, 2)}：c = {n(c)} 已经很接近 a = {n(a)}，b = {n(b)} 很小，椭圆被压得很扁。e 越接近 1，焦点离中心越远，椭圆越扁；e 越接近 0，椭圆越接近圆。</>;
      mood = 'wow';
    } else {
      say = <>a = {n(a)}，b = {n(b)}，c = {n(c)}。直角三角形 O-B₂-F₂ 里，斜边 |B₂F₂| = a，两条直角边是 b 和 c：a² = {n(a2)} = {n(b2)} + {n(c2)}。离心率 e = c/a = {n(e, 3)}。拖滑块改变 e，看椭圆从圆变扁。</>;
    }
  } else if (light) {
    say = <>光从 F₁ 射出，在 P 点被椭圆反射，<b>恰好经过另一个焦点 F₂</b>：绿色的两段弧是入射角和反射角，它们相等。原因是椭圆在 P 点的法线平分两条焦半径的夹角。拖动 P 再看看。</>;
    mood = 'wow';
  } else if (onMinor) {
    say = <>P 在短轴端点：面积 S = c × 高 = {n(c)} × {n(b)} = {n(b * c)} = b·c，是<b>最大值</b>（P 离 x 轴最远）；∠F₁PF₂ = {n(fDeg, 1)}° 也是最大。周长仍是 {n(per)}。再把 P 拖到别处松手，记下几个位置的周长。</>;
    mood = 'wow';
  } else if (Math.abs(Math.sin(th)) < 1e-9) {
    say = <>P 在长轴端点：P、F₁、F₂ 三点共线，焦点三角形退化成线段，面积 S = 0，∠F₁PF₂ = 0°。这时 |PF₁| + |PF₂| = {n(r1 + r2)} = 2a 照样成立。</>;
    mood = 'think';
  } else if (recs.length >= 3) {
    say = <>记下了 {recs.length} 个位置：|PF₁|、|PF₂| 一直在变，周长却都是 <b>{n(per)} = 2a + 2c</b>，因为 |PF₁| + |PF₂| = 2a 不变。面积 S = c × 高 则随 P 变：看右下角的图，在 90° 和 270°（短轴端点）最高。</>;
    mood = 'wow';
  } else {
    say = <>周长 = |PF₁| + |PF₂| + |F₁F₂| = {n(r1)} + {n(r2)} + {n(2 * c)} = {n(per)} = 2a + 2c，P 怎么动都不变；面积 S = ½ × 2c × 高 = {n(area)} 随 P 变。拖动 P，找一找面积最大的位置（看右下角的图）。</>;
  }

  const items: [string, React.ReactNode][] = mode === 'draw' ? [
    ['绳长 2a', n(2 * a)],
    ['钉距 2c', n(2 * c)],
    ['|PF₁| + |PF₂|', kind === 'none' ? '没有这样的点' : n(r1 + r2)],
    ['已画出的轨迹', `${pct}%`],
  ] : mode === 'abc' ? [
    ['长轴 2a', n(2 * a)],
    ['短轴 2b', n(2 * b)],
    ['焦距 2c', n(2 * c)],
    ['离心率 e', n(e, 3)],
  ] : [
    ['周长 2a + 2c', n(per)],
    ['面积 S', n(area)],
    ['∠F₁PF₂', `${n(fDeg, 1)}°`],
    ['离心率 e', n(e, 3)],
  ];
  const aMin = Math.ceil((c + 0.25) * 2) / 2; // 焦点三角形模式里，绳长至少比钉距大 0.5

  return (
    <ItemShell
      id="ellipse"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['draw', '画椭圆'], ['abc', 'a、b、c 与离心率'], ['tri', '焦点三角形']]} />
          {mode === 'draw' && (
            <>
              <Slider label="绳长 2a" value={2 * a} min={2} max={2 * A_MAX} step={0.5} format={(v) => n(v)} onChange={setRope} color="var(--orange)" />
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); clearTrail(); }} disabled={cover === 0}>清除轨迹</button>
            </>
          )}
          {mode === 'abc' && <Slider label="离心率 e" value={eIdx} min={0} max={E_STEPS} step={1} format={(i) => n(i / 20, 2)} onChange={setE} color="var(--orange)" />}
          {mode === 'tri' && (
            <>
              {aMin < A_MAX && <Slider label="绳长 2a" value={2 * a} min={2 * aMin} max={2 * A_MAX} step={0.5} format={(v) => n(v)} onChange={setRope} color="var(--orange)" />}
              <button type="button" className={`btn sm ${light ? '' : 'sun'}`} onClick={() => { sfx.tap(); setPh(0); setLight(!light); }}>{light ? '关灯' : '从 F₁ 射出一束光'}</button>
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="已知椭圆 x²/25 + y²/16 = 1。（1）求它的焦距 2c；（2）求离心率 e；（3）过左焦点 F₁ 的直线交椭圆于 A、B 两点，求 △ABF₂ 的周长。"
          fields={[{ label: '（1）2c', answer: 6, tol: 0.01 }, { label: '（2）e', answer: 0.6, tol: 0.01 }, { label: '（3）周长', answer: 20, tol: 0.01 }]}
          hint="a² = 25，b² = 16，c² = a² − b²；e = c/a；F₁ 在线段 AB 上，所以 AB = AF₁ + F₁B，再把 AF₁ + AF₂、BF₁ + BF₂ 分别换成 2a。"
          solution={<p>（1）c² = a² − b² = 25 − 16 = 9，c = 3，焦距 2c = 6。（2）e = c/a = 3/5 = 0.6。（3）由椭圆的定义，|AF₁| + |AF₂| = 2a = 10，|BF₁| + |BF₂| = 2a = 10。F₁ 在线段 AB 上，所以 |AB| = |AF₁| + |F₁B|。△ABF₂ 的周长 = |AB| + |AF₂| + |BF₂| = (|AF₁| + |AF₂|) + (|BF₁| + |BF₂|) = 10 + 10 = 20。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
