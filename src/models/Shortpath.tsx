import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const U = 20, OX = 410, LY = 150; // 1 km 画 20 px；河岸 l 是 y = LY 这条水平线（数学坐标里是 x 轴）
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const X_MAX = 18.5; // P 能到的最远处
const AX_MAX = 17; // A、B 能到的最远处
const Y_MIN = 2, Y_MAX = 5.2; // A、B 离河岸的距离范围（km）
const TOL = 0.2; // P 离最值点不超过 0.2 km（4 px）算「找到了」
const BAND = 26; // 河面画多宽（只是装饰，模式一、二里河岸当作一条直线）
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;

type Pt = { x: number; y: number };
type Mode = 'try' | 'mirror' | 'variant';
type Variant = 'opp' | 'bridge' | 'diff';
type Row = { t: string; c?: string; b?: boolean; o?: number };

const SX = (x: number) => OX + U * x;
const SY = (y: number) => LY - U * y;
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const n2 = (v: number) => fmt(v, 2).replace('-', '−');
const snap = (v: number) => Number(clamp(Math.round(v * 20) / 20, -X_MAX, X_MAX).toFixed(2));
/** 直线 pq 与水平线 y = y0 的交点的横坐标；两线平行时没有交点。 */
const crossX = (p: Pt, q: Pt, y0 = 0): number | null =>
  Math.abs(p.y - q.y) < 1e-9 ? null : p.x + ((p.y - y0) / (p.y - q.y)) * (q.x - p.x);
/** 让 y 离开河面：离河岸至少 Y_MIN，并且留在原来那一侧。 */
const side = (y: number, prev: number) => (Math.abs(y) < Y_MIN ? (prev > 0 ? Y_MIN : -Y_MIN) : clamp(y, -Y_MAX, Y_MAX));

/**
 * 当前问题里最值的答案：最值点 P₀ 的横坐标 x0、最值 best、是不是求最大。
 * 同侧：作 B′，PA + PB ≥ AB′；异侧：直接连 AB。造桥：把 A 平移河宽 d 再连 A′B。|PA − PB| 最大：延长 AB。
 */
const goal = (a: Pt, b: Pt, m: Mode, v: Variant, dw: number) => {
  if (m === 'variant' && v === 'bridge') {
    const Ap = { x: a.x, y: a.y - dw };
    const x0 = crossX(Ap, b, -dw);
    return { x0, best: x0 === null ? Infinity : dist(Ap, b) + dw, max: false, Ap };
  }
  if (m === 'variant' && v === 'diff') return { x0: crossX(a, b), best: dist(a, b), max: true, Ap: null };
  const same = a.y * b.y > 0;
  const Bp = { x: b.x, y: -b.y };
  return { x0: same ? crossX(a, Bp) : crossX(a, b), best: same ? dist(a, Bp) : dist(a, b), max: false, Ap: null };
};

/** 河岸 l 下面那一排点名（P₀、H、P′）：同一个位置上的名字错开，挤不下就排到第二行。 */
const rowTags = (tags: { x: number; t: string; c: string }[]) => {
  const out: { x: number; y: number; t: string; c: string; a: 'start' | 'middle' | 'end' }[] = [];
  const rows: [number, number][][] = [[], []];
  for (const g of tags) {
    const w = g.t.length > 1 ? 22 : 14;
    const cands: [number, number, 'start' | 'middle' | 'end'][] = [
      [g.x - w / 2, g.x + w / 2, 'middle'], [g.x + 10, g.x + 10 + w, 'start'], [g.x - 10 - w, g.x - 10, 'end'],
    ];
    search: for (let r = 0; r < 2; r++) {
      for (const [a, b, an] of cands) {
        if (a < 30 || b > 792 || rows[r].some(([p, q]) => a < q + 3 && b > p - 3)) continue;
        rows[r].push([a, b]);
        out.push({ x: an === 'middle' ? g.x : an === 'start' ? a : b, y: r ? LY + 41 : LY + 21, t: g.t, c: g.c, a: an });
        break search;
      }
    }
  }
  return out;
};

export default function Shortpath() {
  const svg = useRef<SVGSVGElement>(null);
  const [A, setA] = useState<Pt>({ x: -8, y: 5 });
  const [B, setB] = useState<Pt>({ x: 6, y: 3 });
  const [px, setPx] = useState(4); // 饮马点 P（造桥时是桥 M）的横坐标
  const [p2, setP2] = useState(-6); // 任取的另一点 P′
  const [mode, setMode] = useState<Mode>('try');
  const [variant, setVariant] = useState<Variant>('opp');
  const [dW, setDW] = useState(1.5); // 造桥时的河宽 d
  const [prog, setProg] = useState(0); // 作对称点进行到第几步（0~4）
  const [building, setBuilding] = useState(false);
  const [shift, setShift] = useState(0); // A 平移到 A′ 的进度（0~1）
  const [shifting, setShifting] = useState(false);
  const [showP2, setShowP2] = useState(false);
  const [trapSym, setTrapSym] = useState(false); // |PA − PB| 最大：套用对称（陷阱）
  const [lineAB, setLineAB] = useState(false); // |PA − PB| 最大：延长 AB
  const [trap, setTrap] = useState<'' | 'foot' | 'mid'>(''); // 试一试里的陷阱
  const [found, setFound] = useState(false);
  const [trace, setTrace] = useState<number[]>([]);
  const traceRef = useRef<number[]>([]);
  const foundRef = useRef(false);
  const wasNear = useRef(false);
  const seen = useState(() => ({ v: new Set<Variant>(), pulled: false }))[0];
  const { tasks, complete } = useTasks('shortpath', [
    '沿河拖动 P，在最低点两侧各描 3 个点以上，找到 PA + PB 最小的位置',
    '作 B 关于 l 的对称点 B′，把 P 拖到 P₀，让折线 A-P-B′ 被拉直',
    '完成一个变式（异侧、造桥选址或 |PA − PB| 最大），把 P 拖到最值点',
    '算出练一练里的答案',
  ]);

  const bridge = mode === 'variant' && variant === 'bridge';
  const diff = mode === 'variant' && variant === 'diff';
  const same = A.y * B.y > 0;
  const Bp = { x: B.x, y: -B.y };
  const P = { x: px, y: 0 };
  const P2 = { x: p2, y: 0 };
  const N = { x: px, y: -dW }; // 桥的另一头
  const g = goal(A, B, mode, variant, dW);
  const x0 = g.x0;
  const PA = dist(P, A), PB = dist(P, B);
  const sum = PA + PB;
  const val = bridge ? PA + dW + dist(N, B) : diff ? Math.abs(PA - PB) : sum; // 画面上要比较的那个量
  const p2sum = dist(P2, A) + dist(P2, Bp);
  const xLo = bridge ? -15 : -X_MAX;
  const inRange = x0 !== null && x0 >= xLo && x0 <= X_MAX;
  const near = inRange && Math.abs(px - x0) <= TOL;
  const op = (s: number) => clamp(prog - s + 1, 0, 1);
  const left = x0 === null ? 0 : trace.filter((v) => v < x0 - 0.3).length;
  const right = x0 === null ? 0 : trace.filter((v) => v > x0 + 0.3).length;
  const straight = mode === 'mirror' && prog >= 4 && same && near;
  const trapX = trap === 'foot' ? A.x : trap === 'mid' ? (A.x + B.x) / 2 : null;
  const traced = trace.map((v) => dist({ x: v, y: 0 }, A) + dist({ x: v, y: 0 }, B));

  /** 试一试：记一个描点；证据够、位置准，就判定找到最低点。 */
  const probe = (x: number) => {
    const t = traceRef.current;
    if (!t.length || Math.abs(t[t.length - 1] - x) >= 0.25) {
      const n = [...t, x].slice(-160);
      traceRef.current = n;
      setTrace(n);
    }
    if (foundRef.current || x0 === null) return;
    const l = traceRef.current.filter((v) => v < x0 - 0.3).length;
    const r = traceRef.current.filter((v) => v > x0 + 0.3).length;
    if (Math.abs(x - x0) <= TOL && l >= 3 && r >= 3) {
      foundRef.current = true;
      setFound(true);
      sfx.success();
      complete(0);
    }
  };
  const moveP = (x0raw: number) => {
    const x = Number(clamp(Math.round(x0raw * 20) / 20, xLo, X_MAX).toFixed(2));
    if (x === px) return;
    setPx(x);
    setTrap('');
    if (mode === 'try') probe(x);
    else if (mode === 'mirror') {
      const hit = prog >= 4 && same && x0 !== null && Math.abs(x - x0) <= TOL;
      if (hit && !wasNear.current) {
        sfx.ding();
        if (!seen.pulled) { seen.pulled = true; complete(1); }
      }
      wasNear.current = hit;
    } else {
      // 变式：P 离开最值点又回到最值点时各响一次；第一次到位时记星
      const hit = x0 !== null && inRange && Math.abs(x - x0) <= TOL;
      if (hit && !wasNear.current) {
        sfx.ding();
        if (!seen.v.has(variant)) { seen.v.add(variant); complete(2); }
      }
      wasNear.current = hit;
    }
  };
  const moveP2 = (x0raw: number) => {
    const x = Number(clamp(Math.round(x0raw * 20) / 20, -X_MAX, X_MAX).toFixed(2));
    if (x !== p2) { setP2(x); sfx.tick((x + X_MAX) / (2 * X_MAX)); }
  };
  const movePt = (which: 'A' | 'B', m: Pt) => {
    const cur = which === 'A' ? A : B;
    const x = clamp(m.x, bridge ? -14 : -AX_MAX, AX_MAX);
    const y = mode !== 'variant' ? side(m.y, cur.y)
      : which === 'A' || diff ? clamp(m.y, Y_MIN, Y_MAX)
        : clamp(m.y, -Y_MAX, -(dW + Y_MIN));
    if (x === cur.x && y === cur.y) return;
    if (which === 'A') setA({ x, y }); else setB({ x, y });
    if (traceRef.current.length) { traceRef.current = []; setTrace([]); }
    foundRef.current = false;
    setFound(false);
    setTrap('');
    wasNear.current = false;
  };
  const grab = (which: 'A' | 'B' | 'P' | 'P2') => (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const m = { x: (p.x - OX) / U, y: (LY - p.y) / U };
      if (which === 'P') moveP(m.x);
      else if (which === 'P2') moveP2(m.x);
      else movePt(which, m);
    });
  };
  const applyVariant = (v: Variant) => {
    setVariant(v);
    setTrapSym(false);
    setLineAB(false);
    setShifting(false);
    setShift(0);
    wasNear.current = false;
    if (v === 'opp') { setA({ x: -7, y: 4 }); setB({ x: 8, y: -3 }); setPx(-3); }
    else if (v === 'bridge') { setA({ x: -6, y: 4 }); setB({ x: 7, y: -4 }); setPx(-4); setDW(1.5); }
    else { setA({ x: -4, y: 5 }); setB({ x: 4, y: 2 }); setPx(0); }
  };
  const switchMode = (m: Mode) => {
    setMode(m);
    setTrap('');
    wasNear.current = false;
    if (m === 'variant') applyVariant(variant);
  };
  const reset = () => {
    sfx.tap();
    setBuilding(false);
    setProg(0);
    setShowP2(false);
    wasNear.current = false;
    if (mode === 'variant') applyVariant(variant);
    else {
      setA({ x: -8, y: 5 }); setB({ x: 6, y: 3 }); setPx(4); setP2(-6);
      traceRef.current = []; setTrace([]);
      foundRef.current = false; setFound(false); setTrap('');
    }
  };
  const setTrapAt = (t: 'foot' | 'mid') => {
    sfx.tap();
    const x = snap(t === 'foot' ? A.x : (A.x + B.x) / 2);
    setTrap(t);
    setPx(x);
    probe(x);
  };
  const build = () => { sfx.whoosh(); setProg(0); setBuilding(true); setShowP2(false); wasNear.current = false; };
  const cycleP2 = () => {
    sfx.tap();
    const c = x0 ?? 0;
    const cands = [-6, 5, -3, 9, -10, 2, 12].map((o) => snap(c + o)).filter((v) => Math.abs(v - px) >= 1.5 && Math.abs(v - c) >= 1);
    setP2(cands.find((v) => Math.abs(v - p2) > 0.5) ?? cands[0] ?? snap(c + 2));
    setShowP2(true);
  };
  const changeDW = (v: number) => {
    setDW(v);
    setShift(0);
    setShifting(false);
    wasNear.current = false;
    if (B.y > -(v + Y_MIN)) setB({ x: B.x, y: -(v + Y_MIN) });
  };
  const startShift = () => { sfx.whoosh(); setShift(0); setShifting(true); };

  // 作对称点：四步，每步 1.3 秒
  useRaf(building, (dt) => {
    setProg((p) => {
      const n = Math.min(4, p + dt / 1.3);
      if (Math.floor(n) > Math.floor(p)) sfx.tick(n / 4);
      if (n >= 4) { setBuilding(false); sfx.ding(); }
      return n;
    });
  });
  // 造桥：把 A 平移一个河宽
  useRaf(shifting, (dt) => {
    setShift((s) => {
      const n = Math.min(1, s + dt / 1.2);
      if (n >= 1) { setShifting(false); sfx.ding(); }
      return n;
    });
  });

  // ———————————————————— 画面 ————————————————————
  const band = bridge ? dW * U : BAND;
  const seg = (p: Pt, q: Pt, c: string, w = 4, dash?: string, o = 1) => (
    <line x1={SX(p.x)} y1={SY(p.y)} x2={SX(q.x)} y2={SY(q.y)} stroke={c} strokeWidth={w} strokeDasharray={dash} strokeLinecap="round" opacity={o} />
  );
  /** 线段上的小标签：字压在线上，用白边隔开；线太短就不写。 */
  const tag = (p: Pt, q: Pt, t: string, c: string, at = 0.5) => {
    if (dist(p, q) * U < (t.length > 5 ? 108 : 58)) return null;
    return <text x={SX(p.x + (q.x - p.x) * at)} y={SY(p.y + (q.y - p.y) * at) + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={c} {...halo} strokeWidth={6}>{t}</text>;
  };
  /** 线段中点处的短横线：表示这两段一样长。 */
  const tick = (p: Pt, q: Pt, c: string) => {
    const x1 = SX(p.x), y1 = SY(p.y), x2 = SX(q.x), y2 = SY(q.y), l = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (-(y2 - y1) / l) * 7, ny = ((x2 - x1) / l) * 7, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    return <line x1={mx - nx} y1={my - ny} x2={mx + nx} y2={my + ny} stroke={c} strokeWidth="2.5" />;
  };
  const arrow = (p: Pt, q: Pt, c: string) => {
    const x1 = SX(p.x), y1 = SY(p.y), x2 = SX(q.x), y2 = SY(q.y), l = Math.hypot(x2 - x1, y2 - y1);
    if (l < 14) return null;
    const ux = (x2 - x1) / l, uy = (y2 - y1) / l;
    return (
      <g>
        <line x1={x1} y1={y1} x2={x2 - ux * 8} y2={y2 - uy * 8} stroke={c} strokeWidth="2.5" strokeDasharray="6 5" />
        <path d={`M${x2} ${y2}l${-ux * 10 - uy * 6} ${-uy * 10 + ux * 6}l${uy * 12} ${-ux * 12}z`} fill={c} />
      </g>
    );
  };
  const dot = (p: Pt, r: number, fill: string, t: string, tc = '#fff', sc = INK, dash = false) => (
    <g>
      <circle cx={SX(p.x)} cy={SY(p.y)} r={r} fill={fill} stroke={sc} strokeWidth="2.5" strokeDasharray={dash ? '4 3' : undefined} />
      {t && <text x={SX(p.x)} y={SY(p.y) + 5} fontSize={t.length > 1 ? 12 : 14} fontWeight="900" textAnchor="middle" fill={tc}>{t}</text>}
    </g>
  );
  const grip = (p: Pt, r: number, which: 'A' | 'B' | 'P' | 'P2') => (
    <circle className="handle" cx={SX(p.x)} cy={SY(p.y)} r={r} fill="transparent" onPointerDown={grab(which)} />
  );

  const river = (
    <g>
      <rect x="0" y={LY} width={W} height={band} fill="#BFE6FF" />
      {Array.from({ length: 12 }, (_, i) => {
        const x = 34 + i * 66, y = LY + (i % 2 ? band - 9 : 10);
        return <path key={i} d={`M${x} ${y}q6 -5 12 0t12 0`} fill="none" stroke="#6FB6EE" strokeWidth="2" strokeLinecap="round" />;
      })}
      <line x1="0" x2={W} y1={LY} y2={LY} stroke={INK} strokeWidth="3" />
      {bridge && <line x1="0" x2={W} y1={LY + band} y2={LY + band} stroke={INK} strokeWidth="3" />}
      <text x={W - 8} y={LY - 8} fontSize="16" fontWeight="700" fontStyle="italic" textAnchor="end" {...halo}>{bridge ? 'l₁' : 'l'}</text>
      {bridge ? (
        <>
          <text x={W - 8} y={LY + band + 18} fontSize="16" fontWeight="700" fontStyle="italic" textAnchor="end" {...halo}>l₂</text>
          <line x1="18" x2="18" y1={LY} y2={LY + band} stroke={BLUE} strokeWidth="2" />
          <path d={`M13 ${LY + 2}h10M13 ${LY + band - 2}h10`} stroke={BLUE} strokeWidth="2" />
          <text x="26" y={LY + band / 2 + 5} fontSize="12" fontWeight="700" fill={BLUE} {...halo} strokeWidth="4">河宽 d = {fmt(dW)}</text>
        </>
      ) : (
        <text x="10" y={LY + band - 8} fontSize="12" fontWeight="700" fill={BLUE} {...halo} strokeWidth="4">河</text>
      )}
    </g>
  );

  // —— 对称：过 B 作垂线、量 BH、翻到对岸得 B′、连 PB′ 和 AB′ ——
  const foot = { x: B.x, y: 0 };
  const labSide = px > B.x ? -1 : 1; // 「BH = …」写在离 P 远的那一侧
  const flip = clamp(prog - 2, 0, 1);
  const ghost = { x: B.x, y: B.y * Math.cos(Math.PI * flip) };
  const construct = mode === 'mirror' && (
    <g>
      <g opacity={op(1)}>
        {seg(B, foot, INK, 2.5, '7 5', 0.75)}
        <path d={`M${SX(B.x) - 9} ${LY}v${B.y > 0 ? -9 : 9}h9`} fill="none" stroke={INK} strokeWidth="2" opacity="0.75" />
        {tick(B, foot, INK)}
      </g>
      <g opacity={op(2)}>
        <text x={SX(B.x) + labSide * 9} y={SY(B.y / 2) + 5} fontSize="13" fontWeight="700" textAnchor={labSide > 0 ? 'start' : 'end'} {...halo}>BH = {n2(Math.abs(B.y))}</text>
      </g>
      <g opacity={op(3)}>
        {seg(foot, Bp, INK, 2.5, '7 5', 0.75)}
        {tick(foot, Bp, INK)}
        <text x={SX(B.x) + labSide * 9} y={SY(B.y / 2) + 5} fontSize="13" fontWeight="700" textAnchor={labSide > 0 ? 'start' : 'end'} {...halo}>HB′ = {n2(Math.abs(B.y))}</text>
        {flip > 0 && flip < 1 && <circle cx={SX(ghost.x)} cy={SY(ghost.y)} r="10" fill={ORANGE} fillOpacity="0.5" stroke={INK} strokeWidth="2" />}
      </g>
      <g opacity={op(4)}>
        {seg(P, Bp, straight ? GREEN : ORANGE, straight ? 5 : 3.5, straight ? undefined : '8 6')}
        {seg(A, Bp, GREEN, straight ? 5 : 3, same ? undefined : '8 6', same ? 1 : 0.7)}
      </g>
    </g>
  );

  const tri2 = mode === 'mirror' && showP2 && prog >= 4 && (
    <g>
      {seg(P2, A, VIOLET, 2.5, '5 5')}
      {seg(P2, Bp, VIOLET, 2.5, '5 5')}
      {tag(P2, A, 'P′A', VIOLET, 0.45)}
      {tag(P2, Bp, 'P′B′', VIOLET, 0.55)}
    </g>
  );

  const mainSegs = bridge ? (
    <g>
      {seg(A, P, BLUE)}
      {seg(N, B, ORANGE)}
      <rect x={SX(px) - 7} y={LY} width="14" height={band} fill="#E3A869" stroke={INK} strokeWidth="2.5" />
      {shift > 0 && g.Ap && arrow(A, { x: A.x, y: A.y - dW * shift + 0.8 }, BLUE)}
      {shift >= 1 && g.Ap && seg(g.Ap, B, GREEN, 3)}
    </g>
  ) : (
    <g>
      {seg(P, A, straight ? GREEN : BLUE, straight ? 5 : 4)}
      {seg(P, B, ORANGE)}
      {mode === 'variant' && variant === 'opp' && seg(A, B, GREEN, 3)}
      {diff && trapSym && seg(P, Bp, ORANGE, 3, '8 6')}
      {diff && trapSym && seg(A, Bp, VIOLET, 3, '8 6')}
      {diff && lineAB && x0 !== null && seg(B, { x: x0, y: 0 }, GREEN, 3, '8 6')}
      {diff && lineAB && seg(A, B, GREEN, 3)}
    </g>
  );

  const tags = bridge ? (
    <g>
      {tag(A, P, `AM = ${n2(PA)}`, BLUE)}
      {tag(N, B, `NB = ${n2(dist(N, B))}`, ORANGE)}
      {shift >= 1 && g.Ap && tag(g.Ap, B, `A′B = ${n2(dist(g.Ap, B))}`, GREEN, 0.3)}
    </g>
  ) : (
    <g>
      {tag(P, A, mode === 'try' ? `PA = ${n2(PA)}` : 'PA', straight ? GREEN : BLUE)}
      {tag(P, B, mode === 'try' ? `PB = ${n2(PB)}` : 'PB', ORANGE)}
      {mode === 'mirror' && prog >= 4 && tag(P, Bp, 'PB′', straight ? GREEN : ORANGE)}
      {mode === 'mirror' && prog >= 4 && tag(A, Bp, 'AB′', GREEN, 0.25)}
      {mode === 'variant' && variant === 'opp' && tag(A, B, `AB = ${n2(g.best)}`, GREEN, 0.3)}
      {diff && lineAB && tag(A, B, `AB = ${n2(g.best)}`, GREEN)}
      {diff && trapSym && tag(A, Bp, `AB′ = ${n2(dist(A, Bp))}`, VIOLET, 0.3)}
    </g>
  );

  const showP0 = x0 !== null && inRange && (mode === 'variant' ? (bridge ? shift >= 1 : diff ? lineAB : true) : mode === 'mirror' && prog >= 4 && same);
  const rowList = [
    ...(showP0 && !bridge ? [{ x: SX(x0), t: 'P₀', c: GREEN }] : []),
    ...(mode === 'mirror' && prog >= 1 ? [{ x: SX(B.x), t: 'H', c: INK }] : []),
    ...(mode === 'mirror' && showP2 && prog >= 4 ? [{ x: SX(p2), t: 'P′', c: VIOLET }] : []),
  ];

  const points = (
    <g>
      {/* 营地 A 的帐篷、目的地 B 的小旗 */}
      <g transform={`translate(${SX(A.x)} ${SY(A.y) - 27})`}>
        <path d="M-13 10L0 -10L13 10Z" fill="#F6D7A7" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M-4 10L0 1L4 10Z" fill={INK} />
        <path d="M0 -10V-17l8 3.5l-8 3.5" fill={BLUE} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      </g>
      <g transform={`translate(${SX(B.x)} ${SY(B.y) - 27})`}>
        <path d="M0 10V-12" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
        <path d="M0 -12l13 5l-13 5z" fill={ORANGE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      </g>
      {mode === 'mirror' && prog >= 3 && dot(Bp, 13, '#fff', 'B′', ORANGE, ORANGE, true)}
      {bridge && shift >= 1 && g.Ap && dot(g.Ap, 13, '#fff', 'A′', BLUE, BLUE, true)}
      {bridge && shift >= 1 && g.Ap && <>{tick(A, P, INK)}{tick(g.Ap, N, INK)}</>}
      {bridge ? (
        <>
          {dot(P, 11, YELLOW, 'M', INK)}
          {dot(N, 10, '#fff', 'N', INK)}
        </>
      ) : (
        <>
          <g transform={`translate(${SX(px)} ${LY - 25})`}>
            <path d="M-9 11V-1Q-9 -9 -2 -10L-1 -15L2 -10Q10 -9 11 -2V3Q11 7 7 7H2L1 11Z" fill="#B9825A" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
            <circle cx="5" cy="-4" r="1.4" fill={INK} />
            <path d="M-9 -1Q-12 3 -9 8" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
          </g>
          {dot(P, 12, YELLOW, 'P', INK)}
        </>
      )}
      {mode === 'mirror' && prog >= 1 && <circle cx={SX(B.x)} cy={LY} r="4" fill="#fff" stroke={INK} strokeWidth="2" />}
      {showP0 && <circle cx={SX(x0)} cy={LY} r="18" fill="none" stroke={GREEN} strokeWidth="3" />}
      {showP0 && bridge && <text x={SX(x0)} y={LY - 26} fontSize="14" fontWeight="900" textAnchor="middle" fill={GREEN} {...halo}>M₀</text>}
      {mode === 'mirror' && showP2 && prog >= 4 && <circle cx={SX(p2)} cy={LY} r="7" fill={VIOLET} stroke={INK} strokeWidth="2" />}
    </g>
  );

  // ———————————————————— 下方：曲线与卡片 ————————————————————
  const CH = { x: 14, y: 308, w: 466, h: 144 };
  const yLo = g.best - 1, yHi = g.best + 7;
  const gx = (u: number) => CH.x + 46 + ((u + X_MAX) / (2 * X_MAX)) * (CH.w - 62);
  const gy = (v: number) => CH.y + CH.h - 28 - ((v - yLo) / (yHi - yLo)) * (CH.h - 58);
  const f = (u: number) => dist({ x: u, y: 0 }, A) + dist({ x: u, y: 0 }, B);
  const curve = (() => {
    let d = '';
    for (let i = 0; i <= 148; i++) {
      const u = -X_MAX + (i / 148) * 2 * X_MAX, v = f(u);
      if (v > yHi) { if (d) break; continue; }
      d += `${d ? 'L' : 'M'}${gx(u).toFixed(1)} ${gy(v).toFixed(1)}`;
    }
    return d;
  })();
  const curV = f(px), curTop = curV > yHi;
  const trapAtBest = trapX !== null && x0 !== null && Math.abs(trapX - x0) <= TOL;
  const chart = mode === 'try' && (
    <g>
      <rect x={CH.x} y={CH.y} width={CH.w} height={CH.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={CH.x + 10} y={CH.y + 17} fontSize="12" fontWeight="700">PA + PB（km）随 P 的位置 x（km）变化：每拖到一个位置描一个点</text>
      {[0, 2, 4, 6].map((k) => {
        const v = Math.ceil(g.best - 1e-9) + k;
        return v <= yHi ? (
          <g key={k}>
            <line x1={gx(-X_MAX)} x2={gx(X_MAX)} y1={gy(v)} y2={gy(v)} stroke={INK} strokeOpacity="0.12" />
            <text x={gx(-X_MAX) - 6} y={gy(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{fmt(v, 0)}</text>
          </g>
        ) : null;
      })}
      <path d={`M${gx(-X_MAX)} ${CH.y + 28}V${gy(yLo)}H${gx(X_MAX)}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[-15, -10, -5, 0, 5, 10, 15].map((v) => <text key={v} x={gx(v)} y={gy(yLo) + 14} fontSize="11" textAnchor="middle" fill="#6B6874">{fmt(v, 0).replace('-', '−')}</text>)}
      <text x={gx(X_MAX)} y={CH.y + CH.h - 3} fontSize="11" textAnchor="end" fill="#6B6874">P 在 l 上的位置 x（km）</text>
      {trace.map((u, i) => { const v = f(u); return v <= yHi ? <circle key={i} cx={gx(u)} cy={gy(v)} r="2.6" fill={BLUE} fillOpacity="0.7" /> : null; })}
      {found && <path d={curve} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
      {trap && trapX !== null && !trapAtBest && f(trapX) <= yHi && (
        <g>
          <circle cx={gx(trapX)} cy={gy(f(trapX))} r="6.5" fill="none" stroke={RED} strokeWidth="2.5" />
          <text x={gx(trapX) + (trapX > 9 ? -9 : 9)} y={gy(f(trapX)) + (trapX > 9 ? 18 : -9)} fontSize="12" fontWeight="700" textAnchor={trapX > 9 ? 'end' : 'start'} fill={RED} {...halo} strokeWidth="4">陷阱</text>
        </g>
      )}
      {x0 !== null && found && (
        <g>
          <circle cx={gx(x0)} cy={gy(g.best)} r="5" fill={GREEN} stroke={INK} strokeWidth="2" />
          <text x={gx(x0) + (x0 > 4 ? -10 : 10)} y={gy(g.best) - 12} fontSize="12" fontWeight="700" textAnchor={x0 > 4 ? 'end' : 'start'} fill={GREEN} {...halo} strokeWidth="4">最低点 x = {n2(x0)}，{n2(g.best)}</text>
        </g>
      )}
      <line x1={gx(px)} x2={gx(px)} y1={gy(Math.min(curV, yHi))} y2={gy(yLo)} stroke={INK} strokeOpacity="0.35" strokeDasharray="4 4" />
      {!curTop && <line x1={gx(-X_MAX)} x2={gx(px)} y1={gy(curV)} y2={gy(curV)} stroke={INK} strokeOpacity="0.35" strokeDasharray="4 4" />}
      <circle cx={gx(px)} cy={gy(Math.min(curV, yHi))} r="5.5" fill={YELLOW} stroke={INK} strokeWidth="2" />
      {!(found && near) && (
        <text x={gx(px) + (px > 9 ? -9 : 9)} y={gy(Math.min(curV, yHi)) - 8} fontSize="12" fontWeight="700" textAnchor={px > 9 ? 'end' : 'start'} {...halo} strokeWidth="4">{n2(curV)}{curTop ? '（已超出图顶）' : ''}</text>
      )}
    </g>
  );

  const card = (x: number, y: number, w: number, h: number, title: string, rows: Row[], stroke = INK) => (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect width={w} height={h} rx="5" fill="#fff" stroke={stroke} strokeWidth="2.5" />
      <text x="12" y="19" fontSize="12" fontWeight="700" fill="#6B6874">{title}</text>
      {rows.map((r, i) => <text key={i} x="12" y={42 + i * 23} fontSize="14" fontWeight={r.b ? 700 : 500} fill={r.c ?? INK} opacity={r.o ?? 1}>{r.t}</text>)}
    </g>
  );

  const steps: Row[] = same ? [
    { t: '① 过 B 作 l 的垂线，垂足 H', o: op(1) },
    { t: `② 量出 BH = ${n2(Math.abs(B.y))}，在垂线上取 B′，使 HB′ = BH`, o: op(2) },
    { t: '③ 连 PB′：l 垂直平分 BB′，所以 PB = PB′', o: op(3) },
    { t: '④ 连 AB′ 交 l 于 P₀：折线被拉直时 PA + PB 最小', o: op(4) },
    { t: '线的颜色：蓝 PA　橙 PB　橙虚线 PB′　绿 AB′', c: '#6B6874', o: op(4) },
  ] : [
    { t: '① 过 B 作 l 的垂线，垂足 H', o: op(1) },
    { t: `② 量出 BH = ${n2(Math.abs(B.y))}，在垂线上取 B′，使 HB′ = BH`, o: op(2) },
    { t: '③ A、B′ 都在 l 的同一侧，线段 AB′ 不经过 l', c: RED, o: op(3) },
    { t: '④ 异侧时直接连 AB：PA + PB ≥ AB，交点处最小', o: op(4) },
    { t: '把 B 拖到 l 的另一侧，回到 A 的同侧再试', c: '#6B6874', o: op(4) },
  ];
  const verify: Row[] = [
    { t: `PA + PB = PA + PB′ = ${n2(PA)} + ${n2(PB)}`, o: op(4) },
    { t: `= ${n2(sum)}　${straight ? '= AB′ ✔ 折线拉直了' : `＞ AB′ = ${n2(g.best)}`}`, c: straight ? GREEN : RED, b: true, o: op(4) },
    { t: showP2 ? `任取 P′：P′A + P′B′ = ${n2(dist(P2, A))} + ${n2(dist(P2, Bp))}` : '点「任取另一点 P′」，看别的点会不会更短', o: op(4) },
    { t: showP2 ? `= ${n2(p2sum)}　${p2sum > g.best + 1e-6 ? '＞' : '='} AB′ = ${n2(g.best)}` : '', c: VIOLET, b: true, o: op(4) },
    { t: same ? 'l 垂直平分 BB′，所以 l 上每一点 PB = PB′' : 'A、B 在异侧：AB′ 不经过 l，对称用不上', c: same ? '#6B6874' : RED, o: op(3) },
  ];
  const tryRows: Row[] = [
    { t: `PA = ${n2(PA)} km`, c: BLUE },
    { t: `PB = ${n2(PB)} km`, c: ORANGE },
    { t: `PA + PB = ${n2(sum)} km`, b: true },
    { t: found && x0 !== null ? `✔ 最低点 x = ${n2(x0)}，最小值 ${n2(g.best)}` : `已描 ${trace.length} 个点：最低点左边 ${left} 个、右边 ${right} 个`, c: found ? GREEN : INK, b: found },
    { t: same ? 'A、B 在 l 的同侧' : 'A、B 在 l 的异侧（线段 AB 直接穿过 l）', c: '#6B6874' },
  ];
  const oppRows: Row[] = [
    { t: '线段 AB 本身就穿过 l' },
    { t: 'P 在 l 上：PA + PB ≥ AB（两点之间线段最短）' },
    { t: 'P₀ 是 AB 与 l 的交点，此时 A、P₀、B 共线' },
    { t: '不用作对称点：B′ 和 A 落在 l 的同一侧' },
    { t: `套用对称得到 AB′ = ${n2(dist(A, Bp))} ＜ AB，却取不到`, c: '#6B6874' },
  ];
  const oppNums: Row[] = [
    { t: `PA = ${n2(PA)}　PB = ${n2(PB)}` },
    { t: `PA + PB = ${n2(sum)} km`, b: true },
    { t: `AB = ${n2(g.best)} km`, c: GREEN },
    { t: near ? '✔ PA + PB = AB，取到最小值' : `PA + PB 比 AB 大 ${n2(sum - g.best)} km`, c: near ? GREEN : RED, b: true },
    { t: '拖动 P 到 AB 与 l 的交点', c: '#6B6874' },
  ];
  const bridgeRows: Row[] = [
    { t: `桥长 MN = d = ${fmt(dW)} km（河宽），省不掉` },
    { t: '把 A 沿垂直河岸方向平移 d 得 A′，则 AM = A′N' },
    { t: 'AM + MN + NB = A′N + d + NB ≥ A′B + d' },
    { t: '所以桥修在 A′B 与对岸 l₂ 的交点处', b: true },
    { t: shift >= 1 ? `A′B + d = ${n2(g.best)} km` : '点「把 A 平移 d」作出 A′', c: shift >= 1 ? GREEN : '#6B6874' },
  ];
  const bridgeNums: Row[] = [
    { t: `AM = ${n2(PA)}　NB = ${n2(dist(N, B))}` },
    { t: `AM + MN + NB = ${n2(val)} km`, b: true },
    { t: shift >= 1 ? `A′B + d = ${n2(g.best)} km` : 'A′ 还没作出来', c: shift >= 1 ? GREEN : '#6B6874' },
    { t: near && shift >= 1 ? '✔ 桥位就是 A′B 与 l₂ 的交点' : `离最短路程还差 ${n2(val - g.best)} km`, c: near && shift >= 1 ? GREEN : RED, b: true },
    { t: '拖动桥 M 沿 l₁ 移动', c: '#6B6874' },
  ];
  const diffRows: Row[] = [
    { t: '在 △PAB 中，|PA − PB| ＜ AB（两边之差小于第三边）' },
    { t: '延长 AB 交 l 于 P₀：P₀ 在 A、B 的外侧' },
    { t: '此时 |P₀A − P₀B| = AB，所以最大值是 AB', b: true },
    { t: trapSym ? `陷阱：|PA − PB| = |PA − PB′| ≤ AB′ = ${n2(dist(A, Bp))}` : '陷阱：套用对称会得到更大的上界 AB′', c: trapSym ? VIOLET : '#6B6874' },
    { t: trapSym ? 'AB′ 与 l 的交点在线段 AB′ 上，A、P、B′ 不共线' : '点「套用对称」看看为什么不对', c: trapSym ? VIOLET : '#6B6874' },
  ];
  const diffNums: Row[] = [
    { t: `PA = ${n2(PA)}　PB = ${n2(PB)}` },
    { t: `|PA − PB| = ${n2(val)} km`, b: true },
    { t: `AB = ${n2(g.best)} km`, c: GREEN },
    { t: x0 === null ? 'AB ∥ l：|PA − PB| 总是小于 AB' : near ? '✔ |PA − PB| = AB，取到最大值' : `离最大值还差 ${n2(g.best - val)} km`, c: near ? GREEN : RED, b: true },
    { t: x0 === null ? 'P 越远越接近 AB，但取不到' : !inRange ? `P₀ 在 x = ${n2(x0)}，跑出画面了` : '拖动 P 到 AB 的延长线与 l 的交点', c: '#6B6874' },
  ];
  const bottom = mode === 'try' ? (
    <g>
      {chart}
      {card(492, 308, 314, 144, '实时数据', tryRows)}
    </g>
  ) : mode === 'mirror' ? (
    <g>
      {card(14, 308, 456, 144, '作图步骤（点「作对称点 B′」一步一步看）', steps)}
      {card(482, 308, 324, 144, '代入验证', verify, straight ? GREEN : INK)}
    </g>
  ) : variant === 'opp' ? (
    <g>
      {card(14, 308, 456, 144, '变式①：A、B 在 l 的异侧', oppRows)}
      {card(482, 308, 324, 144, '实时数据', oppNums, near ? GREEN : INK)}
    </g>
  ) : variant === 'bridge' ? (
    <g>
      {card(14, 308, 456, 144, '变式②：造桥选址（桥 MN 垂直于河岸）', bridgeRows)}
      {card(482, 308, 324, 144, '实时数据', bridgeNums, near && shift >= 1 ? GREEN : INK)}
    </g>
  ) : (
    <g>
      {card(14, 308, 456, 144, '变式③：|PA − PB| 最大（A、B 在 l 的同侧）', diffRows)}
      {card(482, 308, 324, 144, '实时数据', diffNums, near ? GREEN : INK)}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="将军饮马：河边哪一点到 A、B 的距离之和最短">
      <rect width={W} height={H} fill="#FFFDF8" />
      {river}
      {construct}
      {tri2}
      {mainSegs}
      {tags}
      {rowTags(rowList).map((t) => <text key={t.t} x={t.x} y={t.y} fontSize="14" fontWeight="900" textAnchor={t.a} fill={t.c} {...halo}>{t.t}</text>)}
      {points}
      <g>
        {grip(A, 24, 'A')}
        {grip(B, 24, 'B')}
        {grip(P, 24, 'P')}
        {mode === 'mirror' && showP2 && prog >= 4 && grip(P2, 16, 'P2')}
      </g>
      {bottom}
    </svg>
  );

  // ———————————————————— 讲解 ————————————————————
  const lo = traced.length ? Math.min(...traced) : sum, hi = traced.length ? Math.max(...traced) : sum;
  const stepText = ['', '过 B 作 l 的垂线，垂足 H', `量出 B 到 l 的距离 BH = ${n2(Math.abs(B.y))}`, '在垂线上取 B′，使 HB′ = BH：把 B 翻到对岸', '连 PB′ 和 AB′，AB′ 与 l 的交点就是 P₀'][Math.ceil(prog) || 1];
  const say =
    mode === 'try'
      ? found
        ? <>找到了！P 在 x = {n2(x0 ?? 0)} 时，PA + PB = {n2(PA)} + {n2(PB)} = <b>{n2(sum)}</b>，是整条曲线的最低点。{same ? <>它正好是 A 与 B′（B 关于 l 的对称点）的连线与 l 的交点，AB′ = {n2(g.best)}。为什么？切到「对称」看。</> : <>A、B 在 l 的异侧，线段 AB 直接穿过 l，所以最低点在 AB 与 l 的交点。</>}</>
        : near
          ? <>P 已经很接近最低点了（PA + PB = {n2(sum)}）。但要确认它真的是最低点：<b>往左、往右各再拖几个位置</b>，看两边的点是不是都比它高。现在最低点左边 {left} 个点、右边 {right} 个点。</>
          : trap === 'foot'
            ? trapAtBest
              ? <>这次「A 到 l 的垂足」正好落在最低点上，因为 A 与 B′ 的连线恰好垂直于 l。把 A 或 B 挪一挪，垂足就不是最低点了。</>
              : <>把 P 放在 A 到 l 的垂足：PA = {n2(PA)} 最短（垂线段最短），可 PB = {n2(PB)} 比哪儿都长，和是 <b>{n2(sum)}</b>，不是最小。看左边的曲线：最低点在别处。</>
            : trap === 'mid'
              ? trapAtBest
                ? <>这次「AB 中点到 l 的垂足」正好落在最低点上。把 A 或 B 挪一挪，它就不是最低点了。</>
                : <>把 P 放在 AB 中点到 l 的垂足：PA = {n2(PA)}，PB = {n2(PB)}，两段差不多长，和是 <b>{n2(sum)}</b>。但「两段差不多长」不等于「两段之和最小」，最低点在别处。</>
              : trace.length === 0
                ? <>将军要从营地 A 出发，到河边 l 上的 P 点饮马，再去 B。沿河<b>拖动黄点 P</b>：每拖到一个位置，下方就描出一个点（PA + PB 的值）。试试能不能找到最低点。</>
                : <>已经描了 {trace.length} 个点，PA + PB 在 {n2(lo)} 到 {n2(hi)} 之间变化。曲线两边高、中间低，<b>最低点在哪里？</b>继续拖 P 找找看。</>
      : mode === 'mirror'
        ? building
          ? <>第 {Math.ceil(prog) || 1} 步：{stepText}。</>
          : prog < 4
            ? <>A、B 在 l 的{same ? '同侧' : '异侧'}。点「作对称点 B′」：过 B 作 l 的垂线，量出 BH，在对岸取一点 B′，使 HB′ = BH。</>
            : !same
              ? <>现在 A、B 在 l 的异侧：B′ 和 A 落在 l 的同一侧，线段 AB′ <b>不经过 l</b>，对称的办法用不上。异侧时直接连 AB（最小值是 AB = {n2(g.best)}）。把 B 拖回 A 的同一侧再试。</>
              : straight
                ? <>拉直了！P 正好在 AB′ 与 l 的交点 P₀：PA + PB = PA + PB′ = <b>{n2(sum)}</b> = AB′ = <b>{n2(g.best)}</b>。{showP2 ? <>任取 P′：P′A + P′B′ = {n2(p2sum)} {p2sum > g.best + 1e-6 ? '＞' : '='} AB′——三角形两边之和大于第三边，别的点都更长。</> : '再点「任取另一点 P′」，看看别的点会不会更短。'}</>
                : <>B′ 作好了：l 垂直平分 BB′，所以 l 上任一点 P 都有 PB = PB′，于是 PA + PB = PA + PB′。现在 PA + PB′ = {n2(sum)}，而 AB′ = {n2(g.best)}。<b>拖动 P</b>，让折线 A-P-B′ 被拉直（PA + PB′ = AB′）。</>
        : variant === 'opp'
          ? near
            ? <>P 正好在 AB 与 l 的交点：PA + PB = {n2(PA)} + {n2(PB)} = <b>{n2(sum)}</b> = AB。<b>异侧时直接连 AB</b>，线段 AB 本身穿过 l，不需要作对称点。</>
            : <>A、B 在 l 的异侧：线段 AB 本身就穿过 l。P 在 l 上移动时 PA + PB = {n2(sum)}，而 AB = {n2(g.best)}。<b>把 P 拖到 AB 与 l 的交点</b>，看 PA + PB 能不能等于 AB。</>
          : variant === 'bridge'
            ? near && shift >= 1
              ? <>桥修好了：AM = {n2(PA)}，MN = d = {fmt(dW)}，NB = {n2(dist(N, B))}，总路程 <b>{n2(val)}</b> = A′B + d = <b>{n2(g.best)}</b>。因为 AM = A′N，所以 AM + NB = A′N + NB ≥ A′B，桥就修在 A′B 与对岸 l₂ 的交点处。</>
              : shift < 1
                ? <>河有宽度 d = {fmt(dW)} km，桥 MN 必须垂直于河岸，长度就是 d。现在总路程 AM + MN + NB = {n2(val)} km。<b>点「把 A 平移 d」</b>：把 A 沿垂直河岸的方向平移一个河宽到 A′，AM 就等于 A′N。</>
                : <>A′ 作好了：A′N = AM = {n2(PA)}，所以总路程 = A′N + d + NB ≥ A′B + d = {n2(g.best)}。<b>拖动桥 M</b>，让它落在 A′B 与对岸 l₂ 的交点处（现在还差 {n2(val - g.best)} km）。</>
            : near
              ? <>P 在 AB 的延长线与 l 的交点：PA = {n2(PA)}，PB = {n2(PB)}，|PA − PB| = <b>{n2(val)}</b> = AB。<b>两边之差小于第三边</b>，所以这就是最大值。{trapSym ? <>对称点给出的 AB′ = {n2(dist(A, Bp))} 更大，但 A、P、B′ 不共线，取不到。</> : ''}</>
              : x0 === null
                ? <>AB 与 l 平行，没有交点：|PA − PB| = {n2(val)} 总是小于 AB = {n2(g.best)}，P 越远越接近 AB，但取不到。把 A 或 B 拖动一下，让 AB 与 l 相交。</>
                : !inRange
                  ? <>AB 的延长线与 l 的交点在 x = {n2(x0)}，跑出了画面。把 A 或 B 往中间拖一点再试。</>
                  : trapSym
                    ? <>套用对称：|PA − PB| = |PA − PB′| ≤ AB′ = <b>{n2(dist(A, Bp))}</b>。可是 AB′ 与 l 的交点在线段 AB′ 上，A、P、B′ 不共线，两边之差永远小于第三边 AB′，这个上界<b>取不到</b>。真正的最大值是 AB = {n2(g.best)}：点「延长 AB」。</>
                    : lineAB
                      ? <>AB 的延长线与 l 交于 P₀（x = {n2(x0)}）。P₀ 在 A、B 的外侧，所以 |P₀A − P₀B| 正好等于 AB = {n2(g.best)}。<b>把 P 拖到 P₀</b>（现在 |PA − PB| = {n2(val)}）。</>
                      : <>这次要求 |PA − PB| 的<b>最大值</b>：P 在 l 上移动，|PA − PB| = {n2(val)}。它会不会一直变大？先想一想：<b>「两边之差小于第三边」</b>能给你什么提示？</>;
  const mood = mode === 'try'
    ? found ? 'wow' : trap && !trapAtBest ? 'oops' : near ? 'think' : 'happy'
    : mode === 'mirror'
      ? straight ? 'wow' : prog >= 4 && !same ? 'oops' : 'happy'
      : variant === 'diff'
        ? near ? 'wow' : trapSym && !lineAB ? 'oops' : 'think'
        : near && (!bridge || shift >= 1) ? 'wow' : bridge && shift < 1 ? 'think' : 'happy';

  const items: [string, React.ReactNode][] = mode === 'try'
    ? [['PA', `${n2(PA)} km`], ['PB', `${n2(PB)} km`], ['PA + PB', `${n2(sum)} km`], ['已描的点', `${trace.length} 个`]]
    : mode === 'mirror'
      ? [['PA + PB', `${n2(sum)} km`], ['AB′', `${n2(g.best)} km`], ['P′A + P′B′', showP2 && prog >= 4 ? `${n2(p2sum)} km` : '—'], ['折线 A-P-B′', straight ? '已拉直' : '未拉直']]
      : variant === 'opp'
        ? [['PA', `${n2(PA)} km`], ['PB', `${n2(PB)} km`], ['PA + PB', `${n2(sum)} km`], ['AB', `${n2(g.best)} km`]]
        : variant === 'bridge'
          ? [['AM', `${n2(PA)} km`], ['NB', `${n2(dist(N, B))} km`], ['桥 MN', `${fmt(dW)} km`], ['总路程', `${n2(val)} km`]]
          : [['PA', `${n2(PA)} km`], ['PB', `${n2(PB)} km`], ['|PA − PB|', `${n2(val)} km`], ['AB', `${n2(g.best)} km`]];

  return (
    <ItemShell
      id="shortpath"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['try', '试一试'], ['mirror', '对称'], ['variant', '变式']]} />
          {mode === 'try' && (
            <div className="quick">
              <button type="button" onClick={() => setTrapAt('foot')}>陷阱：取 A 的垂足</button>
              <button type="button" onClick={() => setTrapAt('mid')}>陷阱：取 AB 中点的垂足</button>
            </div>
          )}
          {mode === 'mirror' && (
            <>
              <button type="button" className="btn sm sun" onClick={build} disabled={building}>作对称点 B′</button>
              <button type="button" className="btn sm" onClick={cycleP2} disabled={prog < 4}>任取另一点 P′</button>
            </>
          )}
          {mode === 'variant' && (
            <Seg value={variant} onChange={applyVariant} options={[['opp', '异侧'], ['bridge', '造桥选址'], ['diff', '|PA−PB| 最大']]} />
          )}
          {bridge && (
            <>
              <button type="button" className="btn sm sun" onClick={startShift} disabled={shifting}>把 A 平移 d</button>
              <Slider label="河宽 d" value={dW} min={1} max={2.5} step={0.25} unit="km" format={(v) => fmt(v)} onChange={changeDW} color="var(--cobalt)" />
            </>
          )}
          {diff && (
            <div className="quick">
              <button type="button" onClick={() => { sfx.tap(); setTrapSym((v) => !v); }}>{trapSym ? '收起对称点' : '套用对称（陷阱）'}</button>
              <button type="button" onClick={() => { sfx.tap(); setLineAB((v) => !v); }}>{lineAB ? '收起延长线' : '延长 AB'}</button>
            </div>
          )}
          <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="平面直角坐标系中，A(0, 2)、B(6, 4)，点 P 在 x 轴上。（1）PA + PB 最小时，点 P 的横坐标是多少？（2）PA + PB 的最小值是多少（保留两位小数）？"
          fields={[{ label: '（1）P 的横坐标', answer: 2 }, { label: '（2）PA + PB 最小值', answer: 8.49, tol: 0.02 }]}
          hint="作 B 关于 x 轴的对称点 B′(6, −4)。PA + PB = PA + PB′ ≥ AB′，当 P 是线段 AB′ 与 x 轴的交点时取等号。"
          solution={<p>（1）B 关于 x 轴的对称点是 B′(6, −4)。设直线 AB′ 与 x 轴交于 P：从 A(0, 2) 到 B′(6, −4)，纵坐标从 2 变到 0 走了全程的 2 ÷ 6 = 1/3，横坐标也走了全程的 1/3，即 6 × 1/3 = 2，所以 P(2, 0)。（2）PA + PB = PA + PB′ ≥ AB′ = √(6² + 6²) = 6√2 ≈ 8.49。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
