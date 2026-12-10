import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const CX = 222, CY = 240, R = 165;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B';
const GAP = 10; // 三个点之间至少隔 10°，把手不会叠在一起
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;

type P = { x: number; y: number };
type Mode = 'proof' | 'quad';
const rad = (d: number) => (d * Math.PI) / 180;
const norm = (d: number) => ((d % 360) + 360) % 360;
/** 从 a 转到 b 的最短有向角，范围 (-180, 180]。 */
const diff = (a: number, b: number) => { const d = norm(b - a); return d > 180 ? d - 360 : d; };
const dist = (a: number, b: number) => Math.abs(diff(a, b));
const at = (o: P, deg: number, r: number): P => ({ x: o.x + r * Math.cos(rad(deg)), y: o.y - r * Math.sin(rad(deg)) });
const pt = (deg: number, r = R): P => at({ x: CX, y: CY }, deg, r);
/** 从点 p 看向点 q 的方向（数学角，逆时针为正）。 */
const dirTo = (p: P, q: P) => norm((Math.atan2(-(q.y - p.y), q.x - p.x) * 180) / Math.PI);
const f1 = (v: number) => v.toFixed(1);
const n1 = (v: number) => fmt(Math.round(v * 10) / 10, 1);
/** 让角度 v 离开 pts 里每个点至少 gap 度，保持在原来那一侧。 */
const avoid = (v0: number, pts: number[], gap = GAP) => {
  let v = norm(v0);
  for (let k = 0; k < 3; k++) for (const p of pts) if (dist(v, p) < gap) v = norm(p + gap * (diff(p, v) < 0 ? -1 : 1));
  return v;
};
const arcOn = (o: P, start: number, len: number, r: number) => {
  const p1 = at(o, start, r), p2 = at(o, start + len, r);
  return `M${f1(p1.x)} ${f1(p1.y)}A${r} ${r} 0 ${len > 180 ? 1 : 0} 0 ${f1(p2.x)} ${f1(p2.y)}`;
};
const sector = (o: P, start: number, len: number, r: number) => `M${f1(o.x)} ${f1(o.y)}L${arcOn(o, start, len, r).slice(1)}Z`;
/** 以 o 为顶点，两个方向之间较小的那个角：扇形、弧线、平分线方向和大小。 */
const between = (o: P, a1: number, a2: number, r: number) => {
  const d = diff(a1, a2), st = d >= 0 ? a1 : a2, len = Math.abs(d);
  return { sec: sector(o, st, len, r), arc: arcOn(o, st, len, r), mid: st + len / 2, len };
};

type Case = 1 | 2 | 3;
/** a、b、c 是 A、B、C 在圆上的位置角（度，逆时针为正）。 */
const geo = (a: number, b: number, c: number) => {
  const O: P = { x: CX, y: CY }, A = pt(a), B = pt(b), C = pt(c), D = pt(c + 180);
  const ccw = norm(b - a); // 从 A 逆时针走到 B 的弧
  const m = Math.min(ccw, 360 - ccw); // ∠AOB，不超过 180°
  const onCcw = norm(c - a) < ccw; // C 在「A 逆时针到 B」这段弧上
  const arcIn = onCcw ? 360 - ccw : ccw; // ∠ACB 所对的弧（不含 C 的那一段）的度数
  const subStart = onCcw ? b : a; // 所对的弧从这里逆时针走 arcIn 度
  const ang = arcIn / 2; // 圆周角 ∠ACB
  const zone = Math.abs(arcIn - 180) < 1e-6 ? 'diam' : arcIn < 180 ? 'major' : 'minor'; // C 在优弧 / 半圆 / 劣弧上
  const dD = norm(c + 180);
  // 射线 CO 交圆于 D：D 落在所对的弧端点上 → 圆心在角的一边上；落在弧内 → 在角内部；否则在外部
  const inside = norm(dD - subStart) > 1e-6 && norm(dD - subStart) < arcIn - 1e-6;
  const kind: Case = dist(dD, a) < 1e-6 || dist(dD, b) < 1e-6 ? 1 : inside ? 2 : 3;
  const vA = 90 - dist(a, c) / 2, vB = 90 - dist(b, c) / 2; // ∠ACO、∠BCO（等腰三角形的底角）
  const S = dist(dD, a) < 1e-6 ? 'A' : 'B', T = S === 'A' ? 'B' : 'A'; // 情形一：S 在 CO 上
  const N = vA < vB ? 'A' : 'B', F = N === 'A' ? 'B' : 'A'; // 情形三：N 离 CD 近，F 离 CD 远
  return { O, A, B, C, D, a, b, c, dD, ccw, m, onCcw, arcIn, subStart, ang, zone, kind, vA, vB, S, T, N, F };
};
type G = ReturnType<typeof geo>;

const KIND_NAME = ['', '圆心在角的一边上', '圆心在角的内部', '圆心在角的外部'];
const KIND_COLOR = ['', YELLOW, GREEN, VIOLET];
type Line = { step: number; t: string; c?: string; b?: boolean };
const deg = (v: number) => `${n1(v)}°`;

/** 三种情形各自的推导，每一行在第 step 步出现。 */
const proofLines = (g: G): Line[] => {
  if (g.kind === 1) {
    const vT = g.T === 'A' ? g.vA : g.vB;
    return [
      { step: 1, t: `C、O、${g.S} 在一条直线上，C${g.S} 是直径。` },
      { step: 2, t: `O${g.T} = OC（半径）→ ∠O${g.T}C = ∠OC${g.T} = ${deg(vT)}`, c: GREEN },
      { step: 3, t: `∠AOB 是 △O${g.T}C 的外角：` },
      { step: 3, t: `∠AOB = ∠O${g.T}C + ∠OC${g.T} = 2∠ACB = ${deg(2 * vT)}`, c: BLUE },
      { step: 4, t: `所以 ∠ACB = ½∠AOB = ${deg(g.ang)}`, b: true, c: ORANGE },
    ];
  }
  if (g.kind === 2) {
    const big = g.arcIn > 180.0001;
    return [
      { step: 1, t: '连 CO 并延长，交圆于 D，CD 在 ∠ACB 内部。' },
      { step: 2, t: `OA = OC → ∠OAC = ∠ACD = ${deg(g.vA)}`, c: GREEN },
      { step: 2, t: `OB = OC → ∠OBC = ∠BCD = ${deg(g.vB)}`, c: VIOLET },
      { step: 3, t: `外角：∠AOD = 2∠ACD = ${deg(2 * g.vA)}`, c: GREEN },
      { step: 3, t: `外角：∠BOD = 2∠BCD = ${deg(2 * g.vB)}`, c: VIOLET },
      { step: 4, t: `相加：∠AOD + ∠BOD = 2∠ACB = ${deg(g.arcIn)}`, b: true, c: BLUE },
      { step: 4, t: big ? `这是优弧所对的角，所以 ∠ACB = ${deg(g.ang)}` : `所以 ∠ACB = ½∠AOB = ${deg(g.ang)}`, b: true, c: ORANGE },
    ];
  }
  const vN = g.N === 'A' ? g.vA : g.vB, vF = g.F === 'A' ? g.vA : g.vB;
  return [
    { step: 1, t: '连 CO 并延长，交圆于 D，CD 在 ∠ACB 外部。' },
    { step: 2, t: `O${g.F} = OC → ∠O${g.F}C = ∠${g.F}CD = ${deg(vF)}`, c: VIOLET },
    { step: 2, t: `O${g.N} = OC → ∠O${g.N}C = ∠${g.N}CD = ${deg(vN)}`, c: GREEN },
    { step: 3, t: `外角：∠${g.F}OD = ${deg(2 * vF)}，∠${g.N}OD = ${deg(2 * vN)}` },
    { step: 4, t: `相减：∠AOB = ∠${g.F}OD − ∠${g.N}OD = ${deg(g.arcIn)}`, b: true, c: BLUE },
    { step: 4, t: `∠ACB = ∠${g.F}CD − ∠${g.N}CD = ½∠AOB = ${deg(g.ang)}`, b: true, c: ORANGE },
  ];
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const angleOf = (ev: PointerEvent, svg: SVGSVGElement | null) => {
  const q = svgPoint(svg, ev.clientX, ev.clientY);
  return norm(Math.round((Math.atan2(-(q.y - CY), q.x - CX) * 180) / Math.PI));
};
/** 线段中点处的短竖线：表示「这几条边相等」（都是半径）。 */
const tick = (p: P, q: P, color: string, n = 1) => {
  const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / l, uy = (q.y - p.y) / l;
  return Array.from({ length: n }, (_, i) => {
    const o = (i - (n - 1) / 2) * 6;
    return <line key={i} x1={mx + ux * o - uy * 7} y1={my + uy * o + ux * 7} x2={mx + ux * o + uy * 7} y2={my + uy * o - ux * 7} stroke={color} strokeWidth="2.5" />;
  });
};

export default function Inscribed() {
  const svg = useRef<SVGSVGElement>(null);
  const [a, setA] = useState(210);
  const [b, setB] = useState(330);
  const [c, setC] = useState(100);
  const [ef, setEf] = useState(0.5); // E 在 C 所对的弧上的位置（0~1），圆内接四边形用
  const [mode, setMode] = useState<Mode>('proof');
  const [prog, setProg] = useState(4); // 证明进行到第几步（0~4，可以是小数，用来逐帧淡入）
  const [proving, setProving] = useState(false);
  const [touring, setTouring] = useState(false);
  const tour = useRef({ left: 0, hold: 0 });
  const seen = useState(() => ({ key: '', kinds: new Set<number>(), zone: '' }))[0];
  const [kindsSeen, setKindsSeen] = useState<number[]>([]);
  const { tasks, complete } = useTasks('inscribed', [
    '固定 A、B，拖动 C 沿优弧移动，让三种情形都出现一次，看 ∠ACB 变不变',
    '拖动 A 或 B，让 AB 成为直径，看圆周角是多少度',
    '把 C 拖到劣弧上，看 ∠ACB 对的是哪一段弧',
    '算出练一练里的答案',
  ]);

  const g = geo(a, b, c);
  const sub = g.zone === 'major' ? '劣弧' : g.zone === 'minor' ? '优弧' : '半圆';
  const eDeg = norm(g.subStart + Math.max(Math.min(GAP, g.arcIn / 2), Math.min(g.arcIn - GAP, ef * g.arcIn)));
  const E = pt(eDeg);

  /**
   * 每次位置变化都记录：固定 A、B 时看到过哪几种情形，有没有到过直径、劣弧。
   * drag = true 表示这次是学生亲手拖出来的；预设按钮、滑块和「走一遍」只是演示，不给星。
   */
  const observe = (na: number, nb: number, nc: number, drag = false) => {
    const q = geo(na, nb, nc), key = `${na}-${nb}`;
    if (seen.key !== key) { seen.key = key; seen.kinds = new Set(); }
    if (q.zone === 'major' && !seen.kinds.has(q.kind)) { seen.kinds.add(q.kind); if (seen.kinds.size > 1) sfx.pop(); }
    setKindsSeen([...seen.kinds]);
    if (drag && seen.kinds.size >= 3) complete(0);
    if (drag && q.zone === 'diam') complete(1);
    if (drag && q.zone === 'minor') complete(2);
    if (q.zone !== seen.zone) { if (q.zone === 'diam') sfx.ding(); seen.zone = q.zone; }
  };
  // A、B 拖到直径附近 4° 内时吸过去；C 拖到「CO 经过 A 或 B」附近 2° 内时吸过去（情形一）
  const placeA = (v: number) => { let n = dist(v, b + 180) <= 4 ? norm(b + 180) : v; n = avoid(n, [b, c]); setA(n); observe(n, b, c, true); };
  const placeB = (v: number) => { let n = dist(v, a + 180) <= 4 ? norm(a + 180) : v; n = avoid(n, [a, c]); setB(n); observe(a, n, c, true); };
  const placeC = (v: number) => {
    let n = v;
    for (const t of [a + 180, b + 180]) if (dist(n, t) <= 2) n = norm(t);
    n = avoid(n, [a, b]); setC(n); observe(a, b, n, true);
  };
  // 一进页面就把当前情形记上，右上角的格子从一开始就打勾
  useEffect(() => { observe(a, b, c); }, []);
  const placeE = (v: number) => setEf(clamp01(norm(v - g.subStart) / g.arcIn));

  const drag = (which: 'a' | 'b' | 'c' | 'e') => (ev: React.PointerEvent) => {
    sfx.tap(); setTouring(false);
    startDrag(ev, (p) => {
      const v = angleOf(p, svg.current);
      if (which === 'a') placeA(v); else if (which === 'b') placeB(v); else if (which === 'c') placeC(v); else placeE(v);
    });
  };

  // 「逐步证明」：四步依次淡入，每步 1.4 秒
  useRaf(proving, (dt) => {
    setProg((p) => {
      const n = Math.min(4, p + dt / 1.4);
      if (Math.floor(n) > Math.floor(p)) sfx.tick(n / 4);
      if (n >= 4) setProving(false);
      return n;
    });
  });
  const startProof = () => { sfx.whoosh(); setTouring(false); setMode('proof'); setProg(0); setProving(true); };

  // 「C 走一遍优弧」：每秒 30°，经过「圆心在角的一边上」的位置时停 1 秒
  const majorStart = g.zone === 'minor' ? g.subStart : g.onCcw ? g.a : g.b;
  const majorLen = g.zone === 'minor' ? g.arcIn : g.onCcw ? g.ccw : 360 - g.ccw;
  useRaf(touring, (dt) => {
    const t = tour.current;
    if (t.hold > 0) { t.hold -= dt; return; }
    t.left -= dt * 30;
    if (t.left <= 35) { setTouring(false); sfx.success(); return; }
    const nc = norm(Math.round(majorStart + t.left));
    if (nc !== c) {
      if (dist(nc, a + 180) < 1e-6 || dist(nc, b + 180) < 1e-6) { t.hold = 1; sfx.ding(); }
      setC(nc); observe(a, b, nc);
    }
  });
  const startTour = () => {
    sfx.tap(); setProving(false); setProg(4);
    const start = majorStart, len = majorLen;
    if (g.zone === 'minor') { setC(norm(start + len - GAP)); observe(a, b, norm(start + len - GAP)); }
    tour.current = { left: len - GAP, hold: 0 };
    setTouring(true);
  };
  const preset = (na: number, nb: number, nc: number) => { sfx.tap(); setTouring(false); setA(na); setB(nb); setC(nc); observe(na, nb, nc); };

  // 圆内接四边形 ACBE：E 在 C 所对的那段弧上
  const insc = (v: number, x0: number, y0: number) => { let arc = norm(y0 - x0); if (norm(v - x0) < arc) arc = 360 - arc; return arc / 2; };
  const angE = insc(eDeg, a, b), angCA = insc(a, c, eDeg), angCB = insc(b, c, eDeg);

  // —— 画图要用的方向 ——
  const { O, A, B, C, D } = g;
  const dCA = dirTo(C, A), dCB = dirTo(C, B), dCO = dirTo(C, O);
  const big = between(C, dCA, dCB, 40);
  const op = (s: number) => (mode === 'proof' ? clamp01(prog - s + 1) : 0);
  const kc = KIND_COLOR[g.kind];
  const lines = proofLines(g);
  const label = (p: P, deg0: number, t: string, color = INK) => {
    const q = at(O, deg0, R + 22);
    return <text x={q.x} y={q.y + 6} fontSize="17" fontWeight="900" textAnchor="middle" fill={color} {...halo}>{t}</text>;
  };
  const angleText = (o: P, dir: number, r: number, t: string, color: string, o2 = 1) => {
    const q = at(o, dir, r);
    return <text x={q.x} y={q.y + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={color} opacity={o2} {...halo}>{t}</text>;
  };

  const cen = between(O, dirTo(O, A), dirTo(O, B), 30); // 圆心角 ∠AOB（≤ 180°）
  const proof = mode === 'proof';
  const vS = (n: string) => (n === 'A' ? g.vA : g.vB);
  const P2 = (n: string) => (n === 'A' ? A : B);
  // 第 2 步：等腰三角形的两个底角；第 3 步：圆心处的外角
  const pieces = g.kind === 1 ? [{ n: g.T, c: GREEN }] : [{ n: 'A', c: GREEN }, { n: 'B', c: VIOLET }].map((p) => g.kind === 3 ? { n: p.n, c: p.n === g.N ? GREEN : VIOLET } : p);

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="圆周角定理">
      <rect width={W} height={H} fill="#FFFDF8" />
      <circle cx={CX} cy={CY} r={R} fill="#F4F7FF" stroke={INK} strokeWidth="3" />
      {/* 所对的弧（不含 C 的那一段）：橙色粗线；另一段：浅蓝 */}
      <path d={arcOn(O, g.subStart + g.arcIn, 360 - g.arcIn, R)} fill="none" stroke={BLUE} strokeOpacity="0.35" strokeWidth="7" />
      <path d={arcOn(O, g.subStart, g.arcIn, R)} fill="none" stroke={ORANGE} strokeWidth="8" strokeLinecap="round" />
      {(() => { let md = g.subStart + g.arcIn / 2; const busy = proof ? g.dD : mode === 'quad' ? eDeg : null; if (busy !== null && dist(md, busy) < 24) md = busy + (diff(busy, md) < 0 ? -24 : 24); const q = at(O, md, R + 30); return <text x={q.x} y={q.y + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill={ORANGE} {...halo}>{g.zone === 'major' ? '劣弧' : g.zone === 'minor' ? '优弧' : '半圆'} {deg(g.arcIn)}</text>; })()}

      {/* 圆心角 */}
      {g.zone !== 'diam' && <path d={cen.sec} fill={BLUE} fillOpacity="0.22" stroke={BLUE} strokeWidth="2" />}
      <line x1={CX} y1={CY} x2={A.x} y2={A.y} stroke={BLUE} strokeWidth="3" />
      <line x1={CX} y1={CY} x2={B.x} y2={B.y} stroke={BLUE} strokeWidth="3" />
      {g.zone !== 'diam' && !(proof && g.kind !== 1 && prog > 2) && angleText(O, cen.mid, 52, `∠AOB ${deg(g.m)}`, BLUE)}

      {/* 圆内接四边形 */}
      {mode === 'quad' && (
        <g>
          <polygon points={`${A.x},${A.y} ${C.x},${C.y} ${B.x},${B.y} ${E.x},${E.y}`} fill={YELLOW} fillOpacity="0.28" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
          {(() => { const w = between(E, dirTo(E, A), dirTo(E, B), 30); return <><path d={w.sec} fill={GREEN} fillOpacity="0.45" stroke={GREEN} strokeWidth="2" />{angleText(E, w.mid, 50, deg(angE), GREEN)}</>; })()}
          {(() => { const w = between(A, dirTo(A, C), dirTo(A, E), 22); return <><path d={w.sec} fill={VIOLET} fillOpacity="0.35" />{angleText(A, w.mid, 40, deg(angCA), VIOLET)}</>; })()}
          {(() => { const w = between(B, dirTo(B, C), dirTo(B, E), 22); return <><path d={w.sec} fill={VIOLET} fillOpacity="0.2" />{angleText(B, w.mid, 40, deg(angCB), VIOLET)}</>; })()}
        </g>
      )}

      {/* 圆周角 ∠ACB */}
      <path d={big.sec} fill={ORANGE} fillOpacity="0.35" stroke={ORANGE} strokeWidth="2" />
      <line x1={C.x} y1={C.y} x2={A.x} y2={A.y} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
      <line x1={C.x} y1={C.y} x2={B.x} y2={B.y} stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
      {g.zone === 'diam' && (() => { const k = 13, u = at(C, dCA, k), v = at(C, dCB, k), w = { x: u.x + v.x - C.x, y: u.y + v.y - C.y }; return <path d={`M${u.x} ${u.y}L${w.x} ${w.y}L${v.x} ${v.y}`} fill="none" stroke={INK} strokeWidth="2.5" />; })()}
      {!(proof && prog > 1.5) && angleText(C, big.mid, big.len < 40 ? 70 : 58, deg(g.ang), ORANGE)}

      {/* 证明辅助线：① 连 CO 并延长到 D */}
      {proof && (
        <g opacity={op(1)}>
          <line x1={C.x} y1={C.y} x2={D.x} y2={D.y} stroke={kc === YELLOW ? '#C99A00' : kc} strokeWidth="3" strokeDasharray="8 6" />
          {tick(C, O, INK)}
        </g>
      )}
      {/* ② 等腰三角形的两个底角相等 */}
      {proof && pieces.map((p) => {
        const Q = P2(p.n), w1 = between(C, dCO, dirTo(C, Q), 28), w2 = between(Q, dirTo(Q, O), dirTo(Q, C), 26);
        return (
          <g key={p.n} opacity={op(2)}>
            <path d={w1.sec} fill={p.c} fillOpacity="0.5" stroke={p.c} strokeWidth="2" />
            <path d={w2.sec} fill={p.c} fillOpacity="0.5" stroke={p.c} strokeWidth="2" />
            {tick(O, Q, INK)}
            {angleText(Q, w2.mid, 44, deg(vS(p.n)), p.c)}
            {angleText(C, w1.mid, 46, deg(vS(p.n)), p.c)}
          </g>
        );
      })}
      {/* ③ 圆心处的外角 = 两个底角之和 = 2 倍 */}
      {proof && g.kind !== 1 && pieces.map((p, i) => {
        const w = between(O, dirTo(O, P2(p.n)), dirTo(O, D), 20 + i * 8);
        return (
          <g key={`x${p.n}`} opacity={op(3)}>
            <path d={w.arc} fill="none" stroke={p.c} strokeWidth="5" strokeLinecap="round" />
            {angleText(O, w.mid, 46 + i * 22, deg(2 * vS(p.n)), p.c)}
          </g>
        );
      })}
      {proof && g.kind === 1 && <path d={cen.arc} fill="none" stroke={GREEN} strokeWidth="5" opacity={op(3)} />}

      {/* 点和名字 */}
      <circle cx={CX} cy={CY} r="5" fill={INK} />
      {(() => { const q = at(O, g.c + 180 + 32, 18); return <text x={q.x} y={q.y + 5} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>O</text>; })()}
      {proof && g.kind !== 1 && <g opacity={op(1)}><circle cx={D.x} cy={D.y} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />{label(D, g.c + 180, 'D')}</g>}
      {mode === 'quad' && <g className="handle" onPointerDown={drag('e')}><circle cx={E.x} cy={E.y} r="22" fill="transparent" /><circle cx={E.x} cy={E.y} r="9" fill={GREEN} stroke={INK} strokeWidth="3" />{label(E, eDeg, 'E', GREEN)}</g>}
      {([['a', A, g.a, 'A'], ['b', B, g.b, 'B']] as const).map(([k, p, d0, t]) => (
        <g key={k} className="handle" onPointerDown={drag(k)}>
          <circle cx={p.x} cy={p.y} r="22" fill="transparent" />
          <circle cx={p.x} cy={p.y} r="9" fill={BLUE} stroke={INK} strokeWidth="3" />
          {label(p, d0, proof && g.kind === 1 && g.S === t ? `${t}(D)` : t, BLUE)}
        </g>
      ))}
      <g className="handle" onPointerDown={drag('c')}>
        <circle cx={C.x} cy={C.y} r="24" fill="transparent" />
        <circle cx={C.x} cy={C.y} r="10" fill={YELLOW} stroke={INK} strokeWidth="3" />
        {label(C, g.c, 'C')}
      </g>

      {/* 右侧：三种情形 + 关系式 + 推导 */}
      <g transform="translate(424 16)" pointerEvents="none">
        {proof && [1, 2, 3].map((k) => {
          const on = g.kind === k;
          return (
            <g key={k} transform={`translate(${(k - 1) * 128} 0)`}>
              <rect width="122" height="34" rx="4" fill={on ? KIND_COLOR[k] : '#fff'} fillOpacity={on ? (k === 1 ? 1 : 0.9) : 1} stroke={INK} strokeWidth={on ? 3 : 1.5} />
              <text x="61" y="22" fontSize="12.5" fontWeight="700" textAnchor="middle" fill={on && k !== 1 ? '#fff' : INK}>{kindsSeen.includes(k) ? '✔ ' : ''}{KIND_NAME[k]}</text>
            </g>
          );
        })}
        <g transform={`translate(0 ${proof ? 46 : 0})`}>
          <rect width="378" height={proof ? 64 : 110} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="25" fontSize="15" fontWeight="700"><tspan fill={ORANGE}>∠ACB = {deg(g.ang)}</tspan>　<tspan fill={BLUE}>∠AOB = {deg(g.m)}</tspan></text>
          <text x="12" y="50" fontSize="14" fontWeight="700" fill={g.zone === 'minor' ? VIOLET : g.zone === 'diam' ? GREEN : INK}>
            {g.zone === 'major' ? `C 在优弧上：∠ACB = ½∠AOB = ${deg(g.m / 2)}` : g.zone === 'diam' ? 'AB 是直径：半圆所对的圆周角 = 90°' : `C 在劣弧上：∠ACB = 180° − ½∠AOB = ${deg(180 - g.m / 2)}`}
          </text>
          {mode === 'quad' && (
            <>
              <text x="12" y="76" fontSize="14" fontWeight="700"><tspan fill={ORANGE}>∠C {deg(g.ang)}</tspan> + <tspan fill={GREEN}>∠E {deg(angE)}</tspan> = {deg(g.ang + angE)}</text>
              <text x="12" y="99" fontSize="14" fontWeight="700"><tspan fill={VIOLET}>∠CAE {deg(angCA)}</tspan> + <tspan fill={VIOLET}>∠CBE {deg(angCB)}</tspan> = {deg(angCA + angCB)}</text>
            </>
          )}
        </g>
        {proof && (
          <g transform="translate(0 122)">
            <rect width="378" height={22 + lines.length * 25} rx="5" fill="#fff" stroke={kc === YELLOW ? '#C99A00' : kc} strokeWidth="3" />
            {lines.map((l, i) => (
              <text key={i} x="12" y={26 + i * 25} fontSize="14" fontWeight={l.b ? 700 : 500} fill={l.c ?? INK} opacity={op(l.step)}>{l.t}</text>
            ))}
          </g>
        )}
        {mode === 'quad' && (
          <g transform="translate(0 124)">
            <rect width="378" height="122" rx="5" fill="#fff" stroke={GREEN} strokeWidth="3" />
            <text x="12" y="27" fontSize="14" fontWeight="700">∠C 对着 E 所在的弧，∠E 对着 C 所在的弧，</text>
            <text x="12" y="52" fontSize="14" fontWeight="700">两段弧合起来是整个圆 360°，</text>
            <text x="12" y="77" fontSize="14" fontWeight="700" fill={GREEN}>所以 ∠C + ∠E = ½ × 360° = 180°。</text>
            <text x="12" y="102" fontSize="14" fontWeight="500">拖动绿点 E 或黄点 C，对角和始终是 180°。</text>
          </g>
        )}
      </g>
    </svg>
  );

  const say =
    touring ? <>C 正沿着优弧走：看橙色的 ∠ACB 读数，<b>一直是 {deg(g.ang)}</b>。右上角的格子会跟着切换：现在是「{KIND_NAME[g.kind]}」。看完自己拖一遍 C，任务才算完成。</>
      : proving && prog < 4 ? <>第 {Math.ceil(prog) || 1} 步：{['', '连 CO 并延长，把角和圆心连起来', '找等腰三角形：OA、OB、OC 都是半径，所以底角相等', '外角等于两个不相邻内角的和，正好是底角的 2 倍', '把两部分加起来（或减掉），得到 ∠ACB = ½∠AOB'][Math.ceil(prog) || 1]}。</>
        : mode === 'quad' ? <>四边形 ACBE 的四个顶点都在圆上。∠C 和 ∠E 对着的两段弧合起来是整个圆，所以 <b>∠C + ∠E = 180°</b>（现在是 {deg(g.ang)} + {deg(angE)}）。另一组对角 ∠CAE + ∠CBE 也是 180°。</>
          : g.zone === 'diam' ? <>A、O、B 在一条直线上，AB 是直径。∠AOB 是平角 180°，所以 ∠ACB = 180° ÷ 2 = <b>90°</b>：半圆（直径）所对的圆周角是直角；反过来，90° 的圆周角所对的弦一定是直径。</>
            : g.zone === 'minor' ? <>C 跑到了劣弧上，∠ACB 张开对着的是<b>不含 C 的优弧</b>（橙色，{deg(g.arcIn)}），不是劣弧。所以 ∠ACB = {deg(g.arcIn)} ÷ 2 = <b>{deg(g.ang)}</b> = 180° − ½∠AOB。同一条弦 AB：顶点在劣弧上的圆周角（{deg(g.ang)}，钝角）比顶点在优弧上的（{deg(180 - g.ang)}，锐角）大，两个角互补。</>
              : kindsSeen.length >= 3 ? <>三种情形都看过了：圆心在角的一边上、内部、外部，结论都是 <b>∠ACB = ½∠AOB = {deg(g.ang)}</b>。同弧所对的圆周角都相等。试试把 C 拖到劣弧上，或者让 AB 变成直径。</>
                : <>拖动黄点 C（或点「C 走一遍优弧」）：∠ACB 和 ∠AOB 对着同一段劣弧，∠ACB 一直是 <b>{deg(g.ang)}</b>，是 ∠AOB 的一半。现在是「{KIND_NAME[g.kind]}」，点「逐步证明」看为什么。</>;
  const mood = g.zone === 'minor' ? 'think' : g.zone === 'diam' || kindsSeen.length >= 3 ? 'wow' : 'happy';

  return (
    <ItemShell
      id="inscribed"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setProving(false); setProg(4); }} options={[['proof', '圆周角定理'], ['quad', '圆内接四边形']]} />
          {proof && <button type="button" className="btn sm sun" onClick={startProof} disabled={proving}>逐步证明</button>}
          <button type="button" className="btn sm" onClick={touring ? () => setTouring(false) : startTour}>{touring ? '暂停' : 'C 走一遍优弧'}</button>
          <Slider label="∠AOB" value={Math.round(g.m)} min={20} max={180} step={2} unit="°" onChange={(v) => { const nb = norm(a + v); const nc = avoid(norm(a + v / 2 + 180), [a, nb]); setB(nb); setC(nc); observe(a, nb, nc); }} color="var(--cobalt)" />
          <div className="quick">
            <button type="button" onClick={() => preset(210, 330, 90)}>C 在优弧</button>
            <button type="button" onClick={() => preset(200, 20, 100)}>AB 是直径</button>
            <button type="button" onClick={() => preset(210, 330, 280)}>C 在劣弧</button>
          </div>
        </>
      }
      readout={
        <Readout items={[
          ['圆周角 ∠ACB', deg(g.ang)],
          ['圆心角 ∠AOB', deg(g.m)],
          ['C 的位置', g.zone === 'major' ? '优弧上' : g.zone === 'minor' ? '劣弧上' : 'AB 是直径'],
          ['∠ACB 对的弧', `${sub} ${deg(g.arcIn)}`],
        ]} />
      }
      side={
        <Problem
          q="⊙O 中，弦 AB 所对的圆心角 ∠AOB = 100°。（1）点 C 在优弧 AB 上，∠ACB 是多少度？（2）点 D 在劣弧 AB 上，∠ADB 是多少度？"
          fields={[{ label: '（1）∠ACB', answer: 50, unit: '°', tol: 0.01 }, { label: '（2）∠ADB', answer: 130, unit: '°', tol: 0.01 }]}
          hint="C 在优弧上时，∠ACB 对着劣弧；D 在劣弧上时，∠ADB 对着优弧（360° − 100°）。也可以用圆内接四边形对角互补。"
          solution={<p>（1）∠ACB = ½∠AOB = 50°。（2）∠ADB 对着优弧，优弧的度数是 360° − 100° = 260°，∠ADB = 130°；或者 ACBD 是圆内接四边形，∠ADB = 180° − 50° = 130°。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
