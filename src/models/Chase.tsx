import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const BLUE = '#2F5BEA', GREEN = '#17A673', ORANGE = '#FF5B24', YELLOW = '#FFD43B', VIOLET = '#7B5CFF';
const X0 = 100, XL = 790; // 路面上最左、最右对应的横坐标
const LANE_A = 94, LANE_B = 40; // 甲（下车道）、乙（上车道）的中心线
const VT = { l: 64, r: 500, t: 220, b: 368 }; // v-t 图的绘图区
const DT = { l: 620, r: 790, t: 220, b: 368 }; // 两车距离随时间变化的图
const halo = { paintOrder: 'stroke', stroke: '#fff', strokeWidth: 4, strokeLinejoin: 'round' } as const;

type Mode = 'accel' | 'crit' | 'meet' | 'brake';
/** 一辆车：起点 x0、初速度 v0（负数表示向左）、加速度 a（负数表示刹车，刹到 0 就停）、晚出发 delay 秒。 */
type Car = { x0: number; v0: number; a: number; delay: number };

const nice = (raw: number) => {
  const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};
const stopAt = (c: Car) => (c.a < 0 ? c.delay + c.v0 / -c.a : Infinity);
const vOf = (c: Car, t: number) => {
  const u = t - c.delay;
  if (u < 0) return 0;
  return c.a < 0 ? Math.max(0, c.v0 + c.a * u) : c.v0 + c.a * u;
};
const xOf = (c: Car, t: number) => {
  const u = t - c.delay;
  if (u < 0) return c.x0;
  const w = c.a < 0 ? Math.min(u, c.v0 / -c.a) : u;
  return c.x0 + c.v0 * w + 0.5 * c.a * w * w;
};
/** f 在 (0, T] 上的前两个变号点（开始时 f ≥ 0）。用二分法，所以对分段二次的位移差也精确。 */
function crossings(f: (t: number) => number, T: number) {
  const out: number[] = [];
  const N = 900;
  let pt = 0, pv = f(0) >= 0;
  for (let i = 1; i <= N && out.length < 2; i++) {
    const t = (T * i) / N, v = f(t) > 0;
    if (v !== pv) {
      let lo = pt, hi = t;
      for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if ((f(m) > 0) === pv) lo = m; else hi = m; }
      out.push((lo + hi) / 2);
    }
    pt = t; pv = v;
  }
  return out;
}
/** f 在 [0, T] 上的最小值和最大值（额外再查几个关键时刻）。 */
function extremes(f: (t: number) => number, T: number, extra: number[]) {
  let lo = f(0), hi = f(0), tLo = 0, tHi = 0;
  const ts = [...Array.from({ length: 601 }, (_, i) => (T * i) / 600), ...extra.filter((e) => e >= 0 && e <= T)];
  for (const s of ts) {
    const v = f(s);
    if (v < lo) { lo = v; tLo = s; }
    if (v > hi) { hi = v; tHi = s; }
  }
  return { lo, hi, tLo, tHi };
}

export default function Chase() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('accel');
  const [a, setA] = useState(2); // 加速追匀速 / 临界追及：加速那辆车的加速度
  const [v, setV] = useState(10); // 匀速那辆车的速度（刹车追尾里是乙的初速度）
  const [gap, setGap] = useState(0); // 乙领先的距离
  const [v1, setV1] = useState(10); // 相遇：甲的速度
  const [v2, setV2] = useState(20); // 相遇：乙的速度
  const [dist, setDist] = useState(240); // 相遇：两地相距
  const [delay, setDelay] = useState(0); // 相遇：乙晚出发
  const [vp, setVp] = useState(6); // 刹车追尾：甲的初速度
  const [b, setB] = useState(2); // 刹车追尾：乙的减速度
  const [b2, setB2] = useState(0); // 刹车追尾：甲的减速度（0 = 匀速）
  const [t, setT] = useState(0);
  const [play, setPlay] = useState(false);
  const [strobe, setStrobe] = useState(true);
  const snapped = useRef<number | null>(null);
  const seen = useRef({ can: false, cannot: false });
  const { tasks, complete } = useTasks('chase', [
    '把时间停在两车速度相等的时刻（距离最大或最小，不是相遇）',
    '把时间停在两车并排的瞬间（面积相等，或面积之和等于初始距离）',
    '调参数，让结果在「追得上」和「追不上」之间变一次（临界追及或刹车追尾）',
    '算出练一练里的答案',
  ]);

  // ---- 两辆车的运动 ----
  const A: Car = mode === 'accel' ? { x0: 0, v0: 0, a, delay: 0 }
    : mode === 'crit' ? { x0: 0, v0: v, a: 0, delay: 0 }
      : mode === 'meet' ? { x0: 0, v0: v1, a: 0, delay: 0 }
        : { x0: 0, v0: vp, a: -b2, delay: 0 };
  const B: Car = mode === 'accel' ? { x0: gap, v0: v, a: 0, delay: 0 }
    : mode === 'crit' ? { x0: gap, v0: 0, a, delay: 0 }
      : mode === 'meet' ? { x0: dist, v0: -v2, a: 0, delay }
        : { x0: gap, v0: v, a: -b, delay: 0 };
  const dist2 = (s: number) => xOf(B, s) - xOf(A, s); // 乙在甲前方为正
  const tsA = stopAt(A), tsB = stopAt(B);
  // 速度相等的时刻（相遇问题里两车方向相反，永远不会相等）
  const tEq = (() => {
    if (mode === 'accel' || mode === 'crit') return v / a;
    if (mode === 'meet') return null;
    if (b2 === b) return null;
    const s = (vp - v) / (b2 - b);
    return s >= 0 && s <= Math.min(tsA, tsB) ? s : null;
  })();
  const cr = crossings(dist2, 90);
  const base = Math.max(cr[0] ?? 0, tEq ?? 0, 6);
  const tRef = Math.max(base, (cr[1] ?? 0) <= base * 2.5 ? (cr[1] ?? 0) : 0); // 第二次相遇离得不远就画出来
  const stepT = tRef * 1.35 > 40 ? 10 : tRef * 1.35 > 20 ? 5 : 2;
  const TMAX = clamp(Math.ceil((tRef * 1.35) / stepT) * stepT, 8, 60);
  const ex = extremes(dist2, TMAX, [tEq ?? -1, tsA, tsB]);
  const critical = cr.length === 0 && tEq !== null && Math.abs(ex.lo) < 0.05; // 速度相等时刚好追上
  const tMeet = cr[0] ?? (critical ? tEq : null);
  const tMeet2 = cr[1] ?? null; // 临界追及里，前车加速后又会超回来
  const caught = tMeet !== null;
  const tol = TMAX * 0.012;
  const marks = [tEq, tMeet, tMeet2, tsB, tsA].filter((m): m is number => m !== null && m >= 0 && m <= TMAX);

  // 任务 3：只有在同一个模式里调参数、让结果翻转才算数（切换模式、拖时间都不算）
  const sig = [mode, a, v, gap, v1, v2, dist, delay, vp, b, b2].join('|');
  const lastSig = useRef(sig);
  useEffect(() => {
    if (sig === lastSig.current) return;
    const modeChanged = lastSig.current.split('|')[0] !== mode;
    lastSig.current = sig;
    if (modeChanged) return;
    const s = seen.current;
    if (caught) s.can = true; else s.cannot = true;
    if (s.can && s.cannot) complete(2);
  }, [sig, mode, caught, complete]);

  const goto = (raw: number) => {
    let s = clamp(raw, 0, TMAX);
    const hit = marks.find((m) => Math.abs(m - s) < tol);
    if (hit !== undefined) { s = hit; if (snapped.current !== hit) sfx.ding(); }
    snapped.current = hit ?? null;
    if (tEq !== null && s === tEq) complete(0);
    if (tMeet !== null && s === tMeet) complete(1);
    setT(s);
  };
  const scrub = (l: number, r: number) => (e: React.PointerEvent) => {
    setPlay(false);
    startDrag(e, (ev) => goto(((svgPoint(svg.current, ev.clientX, ev.clientY).x - l) / (r - l)) * TMAX));
  };
  const reset = () => { setPlay(false); setT(0); snapped.current = null; };
  const change = (set: (v: number) => void) => (v: number) => { set(v); reset(); };
  const switchMode = (m: Mode) => {
    setMode(m);
    if (m === 'accel') { setA(2); setV(10); setGap(0); }
    else if (m === 'crit') { setA(1.5); setV(9); setGap(30); }
    else if (m === 'meet') { setV1(10); setV2(20); setDist(240); setDelay(0); }
    else { setVp(6); setV(10); setB(2); setB2(0); setGap(14); }
    reset();
  };
  useRaf(play, (dt) => {
    const nt = Math.min(TMAX, t + (dt * TMAX) / 10);
    if (tEq !== null && t < tEq && nt >= tEq) sfx.ding();
    if (tsB <= TMAX && t < tsB && nt >= tsB) sfx.thud();
    if (tMeet !== null && t < tMeet && nt >= tMeet) sfx.success();
    setT(nt);
    if (nt >= TMAX) setPlay(false);
  });
  const pause = () => {
    setPlay(false);
    sfx.tap();
    const near = marks.find((m) => Math.abs(m - t) < tol * 3);
    if (near !== undefined) goto(near);
  };
  // ---- 当前时刻的量 ----
  const xA = xOf(A, t), xB = xOf(B, t), d = dist2(t), vA = vOf(A, t), vB = vOf(B, t);
  const near = (m: number | null) => m !== null && Math.abs(t - m) < 0.02;
  const metNow = tMeet !== null && t >= tMeet - 1e-6;
  const stopA = t >= tsA - 1e-6, stopB = t >= tsB - 1e-6;
  const areaA = xA - A.x0, areaB = xB - B.x0; // 位移（带正负号）
  const sA = Math.abs(areaA), sB = Math.abs(areaB); // 路程
  const between = Math.abs(areaA - areaB); // 两条 v-t 线之间的面积 = 距离的变化量
  const dEq = tEq !== null ? dist2(tEq) : null;

  // ---- 路面上的比例尺：整个过程不变，车不会突然跳位置 ----
  let xLo = 0, xHi = 20;
  for (let i = 0; i <= 200; i++) {
    const s = (TMAX * i) / 200;
    xLo = Math.min(xLo, xOf(A, s), xOf(B, s));
    xHi = Math.max(xHi, xOf(A, s), xOf(B, s));
  }
  const XR = mode === 'meet' ? 726 : XL; // 相遇时乙的车头朝左，车身要占掉右边一段
  const k = (XR - X0) / (xHi - xLo);
  const rx = (x: number) => X0 + (x - xLo) * k;
  const mStep = nice((xHi - xLo) / 6);
  const mTicks: number[] = [];
  for (let m = Math.ceil(xLo / mStep) * mStep; m <= xHi + 1e-9; m += mStep) mTicks.push(Number(m.toFixed(6)));
  const stT = TMAX / 10; // 频闪间隔
  const gx1 = rx(xA), gx2 = rx(xB);
  const ahead = d < -0.05;
  const gapText = t === 0 && Math.abs(d) < 0.05 ? '同时出发' : Math.abs(d) < 0.05 ? (mode === 'meet' ? '并排：相遇了' : '并排：追上了')
    : ahead ? `甲已领先 ${fmt(-d, 1)} m`
      : mode === 'meet' ? `两车相距 ${fmt(d, 1)} m` : `乙在前，相距 ${fmt(d, 1)} m`;
  const gapColor = Math.abs(d) < 0.05 ? GREEN : ahead ? BLUE : ORANGE;

  const descA = mode === 'accel' ? `加速 ${fmt(vA, 1)} m/s`
    : mode === 'crit' ? `匀速 ${fmt(vA, 1)} m/s`
      : mode === 'meet' ? `向右 ${fmt(vA, 1)} m/s`
        : stopA ? '已停下' : b2 > 0 ? `刹车 ${fmt(vA, 1)} m/s` : `匀速 ${fmt(vA, 1)} m/s`;
  const descB = mode === 'accel' ? `匀速 ${fmt(vB, 1)} m/s`
    : mode === 'crit' ? `加速 ${fmt(vB, 1)} m/s`
      : mode === 'meet' ? (t < delay ? '还没出发' : `向左 ${fmt(vB, 1)} m/s`)
        : stopB ? '已停下' : `刹车 ${fmt(vB, 1)} m/s`;
  const speedLines = (v: number, dir: number) => (v > 0.3 && (play || t > 0) ? [8, 18, 28].map((o, i) => (
    <line key={o} x1={-64 * dir - o * dir} y1={-6 + i * 8} x2={-64 * dir - o * dir - clamp(v * 1.6, 6, 26) * dir} y2={-6 + i * 8} stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.5" />
  )) : null);
  const dots = (c: Car, lane: number, color: string) => {
    if (!strobe) return null;
    const out = [];
    for (let i = 0; i * stT <= t + 1e-9; i++) out.push(<circle key={i} cx={rx(xOf(c, i * stT))} cy={lane} r="4" fill={color} stroke={INK} strokeWidth="1.5" />);
    return out;
  };
  const brakingB = mode === 'brake' && vB > 0.01 && t > 0;
  const carB = (
    <g transform={`translate(${gx2}, ${LANE_B}) scale(${mode === 'meet' ? -1 : 1}, 1)`}>
      {speedLines(vB, 1)}
      <rect x="-60" y="-16" width="40" height="30" rx="3" fill={GREEN} stroke={INK} strokeWidth="3" />
      <rect x="-18" y="-8" width="18" height="22" rx="4" fill={GREEN} stroke={INK} strokeWidth="3" />
      <rect x="-9" y="-4" width="7" height="8" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <rect x="-64" y="-8" width="4" height="10" fill={brakingB ? '#FF2D1F' : '#7A1D17'} stroke={INK} strokeWidth="1.5" />
      {brakingB && <circle cx="-66" cy="-3" r="9" fill="#FF2D1F" opacity="0.35" />}
      <circle cx="-48" cy="15" r="5.5" fill={INK} /><circle cx="-8" cy="15" r="5.5" fill={INK} />
    </g>
  );
  const carA = (
    <g transform={`translate(${gx1}, ${LANE_A})`}>
      {speedLines(vA, 1)}
      <rect x="-52" y="-8" width="52" height="22" rx="4" fill={BLUE} stroke={INK} strokeWidth="3" />
      <rect x="-38" y="-18" width="24" height="12" rx="3" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x="-31" y="-24" width="10" height="6" fill={Math.floor(t * 6) % 2 && t > 0 ? ORANGE : BLUE} stroke={INK} strokeWidth="1.5" />
      <circle cx="-38" cy="15" r="5.5" fill={INK} /><circle cx="-12" cy="15" r="5.5" fill={INK} />
    </g>
  );
  const roadPart = (
    <g>
      <rect x="0" y="6" width={W} height="126" fill="#3A3843" />
      <path d={`M0 67H${W}`} stroke="#FFD43B" strokeWidth="3" strokeDasharray="26 18" />
      <line x1={rx(A.x0)} y1="6" x2={rx(A.x0)} y2="132" stroke="#fff" strokeWidth="2" strokeDasharray="4 5" opacity="0.7" />
      <line x1={rx(B.x0)} y1="6" x2={rx(B.x0)} y2="132" stroke="#fff" strokeWidth="2" strokeDasharray="4 5" opacity="0.7" />
      {dots(B, LANE_B, GREEN)}
      {dots(A, LANE_A, BLUE)}
      {carB}
      {carA}
      <text x={clamp(gx2, 78, W - 78)} y="20" fontSize="14" fontWeight="700" textAnchor="middle" fill="#7CE3B4">乙 {descB}</text>
      <text x={clamp(gx1, 78, W - 78)} y="128" fontSize="14" fontWeight="700" textAnchor="middle" fill="#9DB4FF">甲 {descA}</text>
      {near(tMeet) && <ellipse cx={(gx1 + gx2) / 2} cy="67" rx="56" ry="50" fill="none" stroke="#FFD43B" strokeWidth="4" className="hint-ring" />}
      <line x1={X0} y1="132" x2={XR} y2="132" stroke={INK} strokeWidth="2" />
      {mTicks.map((m) => (
        <g key={m}><line x1={rx(m)} y1="132" x2={rx(m)} y2="138" stroke={INK} strokeWidth="2" /><text x={rx(m)} y="151" fontSize="12" textAnchor="middle" fill="#3A3843">{m}</text></g>
      ))}
      <text x={rx(mTicks[mTicks.length - 1]) + 12} y="151" fontSize="12" fill="#3A3843">m</text>
      {Math.abs(gx2 - gx1) > 3 && <line x1={Math.min(gx1, gx2)} y1="161" x2={Math.max(gx1, gx2)} y2="161" stroke={ahead ? BLUE : ORANGE} strokeWidth="4" strokeLinecap="round" />}
      <text x={clamp((gx1 + gx2) / 2, 150, W - 150)} y="176" fontSize="14" fontWeight="700" textAnchor="middle" fill={gapColor}>{gapText}</text>
    </g>
  );
  // ---- v-t 图 ----
  let vLo = 0, vHi = 1;
  for (let i = 0; i <= 200; i++) {
    const s = (TMAX * i) / 200;
    vLo = Math.min(vLo, vOf(A, s), vOf(B, s));
    vHi = Math.max(vHi, vOf(A, s), vOf(B, s));
  }
  const vPad = (vHi - vLo) * 0.12;
  const vTop = vHi + vPad, vBot = vLo < -1e-9 ? vLo - vPad : 0;
  const px = (s: number) => VT.l + (s / TMAX) * (VT.r - VT.l);
  const py = (v: number) => VT.b - ((v - vBot) / (vTop - vBot)) * (VT.b - VT.t);
  /** 0 到 to 之间等分取样，再补上停车、出发这些转折点，折线才是直的。 */
  const times = (to: number) => {
    const out: number[] = [];
    for (let i = 0; i <= 90; i++) out.push((to * i) / 90);
    for (const m of [tsA, tsB, A.delay, B.delay]) if (m > 0 && m < to) out.push(m);
    return out.sort((p, q) => p - q);
  };
  const line = (f: (s: number) => number, to: number) => times(to).map((s, i) => `${i ? 'L' : 'M'}${px(s).toFixed(1)} ${py(f(s)).toFixed(1)}`).join('');
  const area = (f: (s: number) => number, to: number) => `${line(f, to)}L${px(to).toFixed(1)} ${py(0).toFixed(1)}L${px(0).toFixed(1)} ${py(0).toFixed(1)}Z`;
  const betweenPath = (to: number) => {
    const ts = times(to);
    const up = ts.map((s, i) => `${i ? 'L' : 'M'}${px(s).toFixed(1)} ${py(vOf(A, s)).toFixed(1)}`).join('');
    const dn = [...ts].reverse().map((s) => `L${px(s).toFixed(1)} ${py(vOf(B, s)).toFixed(1)}`).join('');
    return `${up}${dn}Z`;
  };
  const vStep = nice((vTop - vBot) / 5);
  const vTicks: number[] = [];
  for (let vv = Math.ceil(vBot / vStep) * vStep; vv <= vTop + 1e-9; vv += vStep) vTicks.push(Number(vv.toFixed(6)));
  const tTicks: number[] = [];
  for (let s = 0; s <= TMAX + 1e-9; s += stepT) tTicks.push(s);
  const vAend = vOf(A, TMAX), vBend = vOf(B, TMAX);
  const endGap = Math.abs(py(vAend) - py(vBend)) < 16 ? 9 : 0;
  const labelTop = (m: number | null, row: number, text: string, color: string) => {
    if (m === null || m > TMAX || m < 0) return null;
    const right = px(m) > VT.l + (VT.r - VT.l) * 0.62;
    return (
      <g key={text}>
        <line x1={px(m)} y1={VT.t} x2={px(m)} y2={VT.b} stroke={color} strokeWidth="2" strokeDasharray="5 4" />
        <text x={px(m) + (right ? -5 : 5)} y={VT.t + 13 + row * 16} fontSize="12" fontWeight="700" fill={color} textAnchor={right ? 'end' : 'start'} style={halo}>{text}</text>
      </g>
    );
  };
  const knob = (x: number, y: number, l: number, r: number, hint = false) => (
    <g style={{ cursor: 'ew-resize' }} onPointerDown={scrub(l, r)}>
      <circle cx={x} cy={y} r="18" fill="transparent" />
      <circle cx={x} cy={y} r="8" fill="#FFD43B" stroke={INK} strokeWidth="2.5" />
      {hint && <circle cx={x} cy={y} r="8" fill="none" stroke={ORANGE} strokeWidth="3" className="hint-ring" />}
    </g>
  );
  const vtPart = (
    <g>
      <text x={VT.l - 30} y="196" fontSize="14" fontWeight="700">{mode === 'meet' ? 'v-t 图（m/s）：面积之和 = 两车路程之和' : 'v-t 图（m/s）：图线下的面积 = 位移'}</text>
      {vTicks.map((vv) => (
        <g key={vv}><line x1={VT.l} y1={py(vv)} x2={VT.r} y2={py(vv)} stroke={INK} strokeOpacity={vv ? 0.1 : 0} /><text x={VT.l - 8} y={py(vv) + 4} fontSize="12" textAnchor="end" fill="#6B6874">{vv}</text></g>
      ))}
      {tTicks.map((s) => (
        <g key={s}><line x1={px(s)} y1={VT.b} x2={px(s)} y2={VT.b + 5} stroke={INK} strokeWidth="2" /><text x={px(s)} y={VT.b + 14} fontSize="12" textAnchor="middle" fill="#6B6874">{s}</text></g>
      ))}
      <path d={area((s) => vOf(A, s), t)} fill={BLUE} opacity="0.28" />
      <path d={area((s) => vOf(B, s), t)} fill={GREEN} opacity="0.28" />
      <path d={betweenPath(t)} fill={YELLOW} opacity="0.55" stroke="#C79A00" strokeWidth="1.5" />
      <path d={line((s) => vOf(B, s), TMAX)} fill="none" stroke={GREEN} strokeWidth="2.5" strokeDasharray="6 5" opacity="0.8" />
      <path d={line((s) => vOf(A, s), TMAX)} fill="none" stroke={BLUE} strokeWidth="2.5" strokeDasharray="6 5" opacity="0.8" />
      <path d={line((s) => vOf(B, s), t)} fill="none" stroke={GREEN} strokeWidth="4" strokeLinejoin="round" />
      <path d={line((s) => vOf(A, s), t)} fill="none" stroke={BLUE} strokeWidth="4" strokeLinejoin="round" />
      <path d={`M${VT.l} ${VT.t - 6}V${VT.b}H${VT.r}`} fill="none" stroke={INK} strokeWidth="2.5" />
      {vBot < 0 && <line x1={VT.l} y1={py(0)} x2={VT.r} y2={py(0)} stroke={INK} strokeWidth="2" strokeDasharray="3 3" />}
      <text x={VT.r + 6} y={VT.b + 4} fontSize="12" fill="#3A3843">t / s</text>
      <text x={VT.r + 10} y={Math.min(VT.b - 8, py(vAend) + 4 - endGap)} fontSize="13" fontWeight="900" fill={BLUE} style={halo}>甲</text>
      <text x={VT.r + 10} y={Math.min(VT.b - 8, py(vBend) + 4 + endGap)} fontSize="13" fontWeight="900" fill={GREEN} style={halo}>乙</text>
      {tEq !== null && tMeet !== null && Math.abs(tEq - tMeet) < 0.02
        ? labelTop(tEq, 0, '临界：速度相等时刚好追上', '#9A7000')
        : labelTop(tEq, 0, 'v 相等', '#9A7000')}
      {labelTop(tMeet, 1, mode === 'meet' ? '相遇' : mode === 'brake' ? '相撞' : '追上', '#E2392B')}
      {labelTop(tMeet2, 2, '乙又超回去', VIOLET)}
      {labelTop(tsB, 3, '乙停下', '#6B6874')}
      {labelTop(tsA, 4, '甲停下', '#6B6874')}
      <line x1={px(t)} y1={VT.t - 10} x2={px(t)} y2={VT.b} stroke={INK} strokeWidth="2" />
      <circle cx={px(t)} cy={py(vB)} r="5.5" fill={GREEN} stroke={INK} strokeWidth="2" />
      <circle cx={px(t)} cy={py(vA)} r="5.5" fill={BLUE} stroke={INK} strokeWidth="2" />
      <text x={px(t) + (px(t) > VT.r - 70 ? -9 : 9)} y={py(vB) - 9} fontSize="12" fontWeight="700" fill="#0E7A55" textAnchor={px(t) > VT.r - 70 ? 'end' : 'start'} style={halo}>{fmt(vB, 1)}</text>
      <text x={px(t) + (px(t) > VT.r - 70 ? -9 : 9)} y={py(vA) + 18} fontSize="12" fontWeight="700" fill="#1F44C4" textAnchor={px(t) > VT.r - 70 ? 'end' : 'start'} style={halo}>{fmt(vA, 1)}</text>
      <rect x={VT.l} y={VT.t - 18} width={VT.r - VT.l} height={VT.b - VT.t + 18} fill="transparent" style={{ cursor: 'ew-resize' }} onPointerDown={scrub(VT.l, VT.r)} />
      {knob(px(t), VT.t - 10, VT.l, VT.r, t === 0 && !play)}
    </g>
  );
  // ---- 两车距离随时间的变化 ----
  const yHi = ex.hi * 1.32 + 0.01, yLo = ex.lo < -0.01 ? ex.lo - 0.12 * (yHi - ex.lo) : 0;
  const qx = (s: number) => DT.l + (s / TMAX) * (DT.r - DT.l);
  const qy = (v: number) => DT.b - ((v - yLo) / (yHi - yLo)) * (DT.b - DT.t);
  const dline = (to: number) => times(to).map((s, i) => `${i ? 'L' : 'M'}${qx(s).toFixed(1)} ${qy(dist2(s)).toFixed(1)}`).join('');
  const dStep = nice((yHi - yLo) / 5);
  const dTicks: number[] = [];
  for (let vv = Math.ceil(yLo / dStep) * dStep; vv <= yHi + 1e-9; vv += dStep) dTicks.push(Number(vv.toFixed(6)));
  const zeroY = qy(0);
  const eqIsMax = tEq !== null && vOf(B, tEq / 2) > vOf(A, tEq / 2);
  const dtPart = (
    <g>
      <text x={DT.l - 30} y="196" fontSize="14" fontWeight="700">两车距离 d（m）</text>
      {dTicks.map((vv) => (
        <g key={vv}><line x1={DT.l} y1={qy(vv)} x2={DT.r} y2={qy(vv)} stroke={INK} strokeOpacity={vv === 0 ? 0 : 0.1} /><text x={DT.l - 8} y={qy(vv) + 4} fontSize="12" textAnchor="end" fill="#6B6874">{vv}</text></g>
      ))}
      {tTicks.filter((_, i) => tTicks.length < 9 || i % 2 === 0).map((s) => (
        <g key={s}><line x1={qx(s)} y1={DT.b} x2={qx(s)} y2={DT.b + 5} stroke={INK} strokeWidth="2" /><text x={qx(s)} y={DT.b + 14} fontSize="12" textAnchor="middle" fill="#6B6874">{s}</text></g>
      ))}
      <path d={`${dline(t)}L${qx(t).toFixed(1)} ${zeroY.toFixed(1)}L${DT.l} ${zeroY.toFixed(1)}Z`} fill={ORANGE} opacity="0.22" clipPath="url(#chase-up)" />
      <path d={`${dline(t)}L${qx(t).toFixed(1)} ${zeroY.toFixed(1)}L${DT.l} ${zeroY.toFixed(1)}Z`} fill={BLUE} opacity="0.22" clipPath="url(#chase-dn)" />
      <path d={dline(TMAX)} fill="none" stroke={INK} strokeOpacity="0.4" strokeWidth="2" strokeDasharray="5 5" />
      <path d={dline(t)} fill="none" stroke={ORANGE} strokeWidth="4" strokeLinejoin="round" />
      <path d={`M${DT.l} ${DT.t - 6}V${DT.b}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <line x1={DT.l} y1={zeroY} x2={DT.r} y2={zeroY} stroke={INK} strokeWidth="2.5" />
      <text x={DT.r + 6} y={DT.b + 4} fontSize="12" fill="#3A3843">t / s</text>
      {tEq !== null && tEq <= TMAX && dEq !== null && Math.abs(dEq) > 0.05 && (
        <g>
          <line x1={qx(tEq)} y1={qy(dEq)} x2={qx(tEq)} y2={zeroY} stroke="#9A7000" strokeWidth="2" strokeDasharray="4 4" />
          <circle cx={qx(tEq)} cy={qy(dEq)} r="5" fill="#FFD43B" stroke={INK} strokeWidth="2" />
          <text x={qx(tEq) + (qx(tEq) > DT.r - 80 ? -9 : 9)} y={qy(dEq) < DT.t + 20 ? qy(dEq) + 18 : qy(dEq) - 9} fontSize="12" fontWeight="700" fill="#9A7000" textAnchor={qx(tEq) > DT.r - 80 ? 'end' : 'start'} style={halo}>{eqIsMax ? '最大' : '最近'} {fmt(Math.abs(dEq), 1)} m</text>
        </g>
      )}
      {tMeet !== null && tMeet <= TMAX && (
        <g>
          <circle cx={qx(tMeet)} cy={zeroY} r="5" fill="#fff" stroke="#E2392B" strokeWidth="2.5" />
          <text x={clamp(qx(tMeet), DT.l + 22, DT.r - 22)} y={zeroY - 10} fontSize="12" fontWeight="700" fill="#E2392B" textAnchor="middle" style={halo}>d = 0</text>
        </g>
      )}
      <line x1={qx(t)} y1={DT.t - 10} x2={qx(t)} y2={DT.b} stroke={INK} strokeWidth="2" />
      <circle cx={qx(t)} cy={qy(d)} r="5.5" fill={ORANGE} stroke={INK} strokeWidth="2" />
      <rect x={DT.l} y={DT.t - 18} width={DT.r - DT.l} height={DT.b - DT.t + 18} fill="transparent" style={{ cursor: 'ew-resize' }} onPointerDown={scrub(DT.l, DT.r)} />
      {knob(qx(t), DT.t - 10, DT.l, DT.r)}
    </g>
  );
  // ---- 底部：面积代入数字 + 判据 ----
  const word = mode === 'meet' ? '路程' : '位移';
  const uA = Math.min(t, tsA), uB = Math.min(t, tsB);
  const formulaA = mode === 'accel' ? `½ × ${fmt(a, 1)} × ${fmt(t, 1)}²`
    : mode === 'crit' ? `${fmt(v, 1)} × ${fmt(t, 1)}`
      : mode === 'meet' ? `${fmt(v1, 1)} × ${fmt(t, 1)}`
        : b2 > 0 ? `${fmt(vp, 1)} × ${fmt(uA, 1)} − ½ × ${fmt(b2, 1)} × ${fmt(uA, 1)}²` : `${fmt(vp, 1)} × ${fmt(t, 1)}`;
  const formulaB = mode === 'accel' ? `${fmt(v, 1)} × ${fmt(t, 1)}`
    : mode === 'crit' ? `½ × ${fmt(a, 1)} × ${fmt(t, 1)}²`
      : mode === 'meet' ? `${fmt(v2, 1)} × ${fmt(Math.max(0, t - delay), 1)}`
        : `${fmt(v, 1)} × ${fmt(uB, 1)} − ½ × ${fmt(b, 1)} × ${fmt(uB, 1)}²`;
  const verdict = mode === 'accel'
    ? `追上的条件：蓝色面积 = 绿色面积${gap ? ` + 领先的 ${gap} m` : ''} → 黄色面积 ${fmt(between, 1)} m，还差 ${fmt(Math.max(0, d), 1)} m`
    : mode === 'crit'
      ? `临界：v² = 2a·Δx → ${v}² = ${fmt(v * v, 1)}，2 × ${fmt(a, 1)} × ${gap} = ${fmt(2 * a * gap, 1)} → ${critical ? '刚好追上' : caught ? `面积够，追得上（t = ${fmt(tMeet!, 2)} s）` : `面积不够，追不上（最小距离 ${fmt(ex.lo, 1)} m）`}`
      : mode === 'meet'
        ? `相遇的条件：两块面积之和 = 初始距离 ${dist} m → 现在还差 ${fmt(Math.max(0, d), 1)} m`
        : tEq !== null && dEq !== null
          ? `速度相等（t = ${fmt(tEq, 2)} s）时相距 ${fmt(Math.abs(dEq), 1)} m → ${caught ? '会撞上' : '撞不上'}`
          : `两车速度不会相等 → ${caught ? `会撞上（t = ${fmt(tMeet!, 2)} s）` : '撞不上'}`;
  const cardPart = (
    <g>
      <rect x="20" y="388" width="780" height="66" rx="5" fill="#fff" stroke={INK} strokeWidth="2" />
      <rect x="32" y="399" width="13" height="13" fill={BLUE} opacity="0.6" stroke={INK} strokeWidth="1.5" />
      <text x="54" y="410" fontSize="13" fontWeight="700">甲{word} = 蓝色面积 = {formulaA} = {fmt(sA, 1)} m</text>
      <rect x="32" y="417" width="13" height="13" fill={GREEN} opacity="0.6" stroke={INK} strokeWidth="1.5" />
      <text x="54" y="428" fontSize="13" fontWeight="700">乙{word} = 绿色面积 = {formulaB} = {fmt(sB, 1)} m</text>
      <rect x="32" y="435" width="13" height="13" fill={YELLOW} opacity="0.85" stroke={INK} strokeWidth="1.5" />
      <text x="54" y="446" fontSize="13" fontWeight="700" fill="#8A6D00">{verdict}</text>
    </g>
  );
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="追及相遇 v-t 图面积模型">
      <defs>
        <clipPath id="chase-up"><rect x={DT.l} y={DT.t - 4} width={DT.r - DT.l} height={Math.max(0, zeroY - DT.t + 4)} /></clipPath>
        <clipPath id="chase-dn"><rect x={DT.l} y={zeroY} width={DT.r - DT.l} height={Math.max(0, DT.b - zeroY + 4)} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {roadPart}
      {vtPart}
      {dtPart}
      {cardPart}
    </svg>
  );
  // ---- 讲解：每一步都用到画面上的实时数字 ----
  const remain = Math.max(0, d);
  const tNaive = mode === 'brake' && b2 === 0 ? ((v - vp) + Math.sqrt((v - vp) ** 2 + 2 * b * gap)) / b : null;
  const say = (() => {
    if (t === 0) {
      if (mode === 'accel') return <>乙在前面以 {v} m/s 匀速行驶，甲同时从静止以 {fmt(a, 1)} m/s² 加速追。<b>追上的条件是位移相等</b>：蓝色面积 = 绿色面积{gap ? ` + 领先的 ${gap} m` : ''}。按「播放」或拖 v-t 图上方的黄色圆点，看黄色区域（两条线之间的面积）怎样先变大再变小。</>;
      if (mode === 'crit') return <>这次乙在前面从静止以 {fmt(a, 1)} m/s² 起步加速，甲在后面以 {v} m/s 匀速追。乙越跑越快，<b>速度相等时两车相距最近</b>，那时黄色三角形面积 = ½ × {v} × {fmt(v / a, 1)} = {fmt((v * v) / (2 * a), 1)} m。面积比初始间距 {gap} m 大就追得上，小就<b>追不上</b>。拖动滑块试试两种情况。</>;
      if (mode === 'meet') return <>甲、乙从相距 {dist} m 的两地相向而行，同时出发（甲 {v1} m/s 向右，乙 {v2} m/s 向左）。<b>相遇的条件是路程之和等于初始距离</b>：蓝色面积 + 绿色面积 = {dist} m。注意乙的图线在时间轴下方——速度方向相反，面积要取绝对值。</>;
      return <>乙以 {v} m/s 行驶后以 {fmt(b, 1)} m/s² 刹车，{fmt(tsB, 1)} s 后停下；甲在它后方 {gap} m 处以 {vp} m/s {b2 > 0 ? `行驶，同时以 ${fmt(b2, 1)} m/s² 刹车` : '匀速追'}。判断会不会撞上：看<b>两车速度相等时</b>的距离。直接套 v₀t − ½bt² 容易出错，因为乙可能已经停下。</>;
    }
    if (near(tEq) && dEq !== null) {
      return <>两条线相交，甲、乙速度都是 <b>{fmt(vA, 1)} m/s</b>，这时两车相距{eqIsMax ? '最远' : '最近'} <b>{fmt(Math.abs(dEq), 1)} m</b>。{Math.abs(dEq) < 0.05 ? '正好是 0 —— 这就是临界：速度相等时刚好追上。' : `还差 ${fmt(Math.abs(dEq), 1)} m 才并排，所以<b>速度相等 ≠ 相遇</b>。`}</>;
    }
    if (near(tMeet) && tMeet !== null) {
      if (mode === 'accel') return <>追上了！t = <b>{fmt(tMeet, 2)} s</b>：½ × {fmt(a, 1)} × t² = {gap ? `${gap} + ` : ''}{v}t，解得 t = {fmt(tMeet, 2)} s。此刻甲的速度已是 {fmt(vA, 1)} m/s，比乙快，追上之后会继续超过去。</>;
      if (mode === 'crit') return <>追上了！t = <b>{fmt(tMeet, 2)} s</b>：{v}t = {gap} + ½ × {fmt(a, 1)} × t²。但乙还在加速，{tMeet2 !== null && tMeet2 <= TMAX ? `到 t = ${fmt(tMeet2, 2)} s 乙又会超回去` : '过一会儿乙又会超回去'}——所以题目问「追上」时指的是第一次。</>;
      if (mode === 'meet') return <>相遇了！t = <b>{fmt(tMeet, 2)} s</b>：{v1}t + {v2}t = {dist}，相遇点离甲的出发地 {fmt(sA, 1)} m、离乙的出发地 {fmt(sB, 1)} m。两车速度并不相等（{fmt(vA, 1)} 和 {fmt(vB, 1)} m/s），<b>相遇只看位置</b>。</>;
      return stopB
        ? <>撞上了，t = <b>{fmt(tMeet, 2)} s</b>。这时乙早在 {fmt(tsB, 1)} s 就停下，停在离甲出发线 {fmt(xOf(B, tsB), 1)} m 处；甲用 {fmt(xOf(B, tsB), 1)} ÷ {vp} = {fmt(tMeet, 2)} s 追到它。千万别再用 v₀t − ½bt²，那条公式在 {fmt(tsB, 1)} s 之后就不成立了。</>
        : <>撞上了，t = <b>{fmt(tMeet, 2)} s</b>。两车速度相等时距离已经小于 0，所以相撞发生在速度相等之前。</>;
    }
    if (metNow) {
      if (mode === 'meet') return <>相遇以后两车擦肩而过，继续前进：距离曲线穿过 0，进入蓝色一侧（甲已领先 {fmt(-d, 1)} m）。</>;
      if (mode === 'crit' && tMeet2 !== null && t >= tMeet2) return <>乙又超回来了：t = {fmt(tMeet2, 2)} s 之后乙比甲快，距离曲线第二次穿过 0。</>;
      return <>追上以后甲跑到前面去了，距离曲线穿过 0，进入蓝色一侧（甲已领先 {fmt(-d, 1)} m）。</>;
    }
    if (mode === 'brake' && stopB) {
      return <>乙已经<b>停下</b>：绿色线落到 0，绿色面积不再增长。甲还在以 {fmt(vA, 1)} m/s 往前，蓝色面积继续涨，还差 {fmt(remain, 1)} m。{tNaive !== null && tMeet !== null && tMeet > tsB ? `小心：直接解 ${gap} + ${v}t − ½×${fmt(b, 1)}×t² = ${vp}t 会得到 ${fmt(tNaive, 2)} s，比 ${fmt(tsB, 1)} s 大，那时乙早停了，答案不对。` : ''}</>;
    }
    if (mode === 'brake' && stopA) return <>甲也停下了，两车都不再运动，距离定格在 {fmt(d, 1)} m —— 撞不上。</>;
    if (mode === 'crit' && !caught && tEq !== null && t > tEq) {
      return <>速度相等之后乙比甲快，距离又<b>变大</b>了，最小距离只有 {fmt(ex.lo, 1)} m。黄色三角形面积 {fmt((v * v) / (2 * a), 1)} m 填不上初始间距 {gap} m，所以永远追不上——这就是「面积不够」。</>;
    }
    if (mode === 'meet') {
      if (t < delay) return <>乙还没出发（晚 {delay} s），只有甲在走：甲已经走了 {fmt(sA, 1)} m，离乙的出发地还有 {fmt(remain, 1)} m。{xA > B.x0 ? '甲已经开过乙的出发地了——乙出发时两车背向而行，<b>不会相遇</b>！' : ''}</>;
      return <>两车都在靠近：蓝色面积 + 绿色面积 = {fmt(sA + sB, 1)} m，还差 {fmt(remain, 1)} m 才相遇。相遇时间只看路程之和，和速度是否相等无关。</>;
    }
    return vA > vB
      ? <>甲比乙快（{fmt(vA, 1)} ＞ {fmt(vB, 1)} m/s），距离在<b>变小</b>，还差 {fmt(remain, 1)} m。继续播放或拖黄色圆点，找到两块面积相等的那一刻。</>
      : <>乙比甲快（{fmt(vB, 1)} ＞ {fmt(vA, 1)} m/s），距离在<b>变大</b>：蓝色面积涨得比绿色慢，两块面积的差在拉开。</>;
  })();
  const mood = near(tMeet) ? 'wow' : metNow ? 'happy' : t === 0 ? 'happy' : 'think';

  return (
    <ItemShell
      id="chase"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['accel', '加速追匀速'], ['crit', '临界追及'], ['meet', '相向相遇'], ['brake', '刹车追尾']]} />
          <button type="button" className="btn sun" onClick={() => { if (t >= TMAX) { setT(0); snapped.current = null; } sfx.pop(); setPlay(true); }} disabled={play}>播放</button>
          <button type="button" className="btn" onClick={pause} disabled={!play}>暂停</button>
          <button type="button" className="btn sm" onClick={reset}>回到起点</button>
          <button type="button" className="btn sm" onClick={() => { sfx.tap(); setStrobe(!strobe); }}>{strobe ? `频闪：每 ${fmt(stT, 1)} s` : '频闪：关'}</button>
          {mode === 'accel' && (
            <>
              <Slider label="甲的加速度 a" value={a} min={1} max={4} step={0.5} unit="m/s²" onChange={change(setA)} color="var(--sky)" />
              <Slider label="乙的速度 v" value={v} min={4} max={16} unit="m/s" onChange={change(setV)} color="var(--mint)" />
              <Slider label="乙领先 Δx" value={gap} min={0} max={40} step={5} unit="m" onChange={change(setGap)} color="var(--tomato)" />
            </>
          )}
          {mode === 'crit' && (
            <>
              <Slider label="乙的加速度 a" value={a} min={1} max={3} step={0.5} unit="m/s²" onChange={change(setA)} color="var(--mint)" />
              <Slider label="甲的速度 v" value={v} min={4} max={16} unit="m/s" onChange={change(setV)} color="var(--sky)" />
              <Slider label="初始间距 Δx" value={gap} min={5} max={60} step={5} unit="m" onChange={change(setGap)} color="var(--tomato)" />
            </>
          )}
          {mode === 'meet' && (
            <>
              <Slider label="甲的速度 v₁" value={v1} min={4} max={16} unit="m/s" onChange={change(setV1)} color="var(--sky)" />
              <Slider label="乙的速度 v₂" value={v2} min={4} max={16} unit="m/s" onChange={change(setV2)} color="var(--mint)" />
              <Slider label="两地相距 d" value={dist} min={40} max={300} step={20} unit="m" onChange={change(setDist)} color="var(--tomato)" />
              <Slider label="乙晚出发" value={delay} min={0} max={4} step={0.5} unit="s" onChange={change(setDelay)} color="var(--grape)" />
            </>
          )}
          {mode === 'brake' && (
            <>
              <Slider label="甲的初速度" value={vp} min={4} max={12} unit="m/s" onChange={change(setVp)} color="var(--sky)" />
              <Slider label="甲的减速度" value={b2} min={0} max={4} step={0.5} unit="m/s²" onChange={change(setB2)} color="var(--sky)" />
              <Slider label="乙的初速度 v" value={v} min={6} max={16} unit="m/s" onChange={change(setV)} color="var(--mint)" />
              <Slider label="乙的减速度" value={b} min={1} max={4} step={0.5} unit="m/s²" onChange={change(setB)} color="var(--mint)" />
              <Slider label="初始间距 Δx" value={gap} min={5} max={60} step={1} unit="m" onChange={change(setGap)} color="var(--tomato)" />
            </>
          )}
        </>
      }
      readout={
        <Readout items={[
          ['时间 t', `${fmt(t, 2)} s`],
          ['两车距离 d', `${fmt(d, 1)} m`],
          ['甲 速度 / 位移', `${fmt(vA, 1)} m/s · ${fmt(sA, 1)} m`],
          ['乙 速度 / 位移', `${fmt(vB, 1)} m/s · ${fmt(sB, 1)} m`],
        ]} />
      }
      side={
        mode === 'crit' ? (
          <Problem
            key="crit"
            q="公交车从静止开始以 1.5 m/s² 的加速度匀加速起步，此时出租车在它后方 30 m 处以 9 m/s 的速度匀速行驶。求：①两车速度相等的时刻；②两车的最小距离，并判断出租车能否追上公交车。"
            fields={[{ label: '① 速度相等时刻', answer: 6, unit: 's' }, { label: '② 最小距离', answer: 3, unit: 'm' }]}
            hint="速度相等时两车相距最近。出租车追近的距离 = 出租车位移 − 公交车位移；它比初始间距小就追不上。"
            solution={<p>① 9 = 1.5t，t = 6 s。② 这时出租车走了 9 × 6 = 54 m，公交车走了 ½ × 1.5 × 6² = 27 m，出租车只追近了 54 − 27 = 27 m，比初始间距 30 m 少 3 m，所以<b>追不上</b>，最小距离是 3 m。临界条件 v² = 2aΔx：81 ＜ 90，面积不够。切到「临界追及」把 a 调到 1.5、v 调到 9、Δx 调到 30 验证。</p>}
            onSolved={() => complete(3)}
          />
        ) : mode === 'meet' ? (
          <Problem
            key="meet"
            q="甲、乙两车分别在相距 240 m 的两地同时出发，相向而行，甲车速度 10 m/s，乙车速度 20 m/s。求：①两车相遇的时间；②相遇点距甲车出发地多远。"
            fields={[{ label: '① 相遇时间', answer: 8, unit: 's' }, { label: '② 距甲出发地', answer: 80, unit: 'm' }]}
            hint="相遇时两车路程之和等于 240 m。"
            solution={<p>① 10t + 20t = 240，t = 8 s。② 甲走了 10 × 8 = 80 m，乙走了 20 × 8 = 160 m，80 + 160 = 240 m，正好走完两地之间的距离。切到「相向相遇」验证。</p>}
            onSolved={() => complete(3)}
          />
        ) : mode === 'brake' ? (
          <Problem
            key="brake"
            q="货车以 10 m/s 行驶，发现前方情况后以 2 m/s² 的加速度刹车直到停下。此时警车在货车后方 14 m 处，以 6 m/s 匀速追赶（货车开始刹车的瞬间计时）。求：①两车最大距离；②警车追上货车所用的时间。"
            fields={[{ label: '① 最大距离', answer: 18, unit: 'm' }, { label: '② 追上时间', answer: 6.5, unit: 's' }]}
            hint="货车 5 s 就停了。先假设追上时货车还在运动，算出的时间如果大于 5 s，就要改用「货车停下后的总位移」来算。"
            solution={<p>① 速度相等：10 − 2t = 6，t = 2 s，距离 = 14 + (10 × 2 − ½ × 2 × 2²) − 6 × 2 = 14 + 16 − 12 = 18 m。② 货车 5 s 停下，滑行 10² ÷ (2 × 2) = 25 m。若按运动公式算，14 + 10t − t² = 6t，得 t ≈ 6.24 s ＞ 5 s，不对。货车实际停在离警车出发线 14 + 25 = 39 m 处，警车用时 39 ÷ 6 = 6.5 s。切到「刹车追尾」，甲 6 m/s、乙 10 m/s 刹车 2 m/s²、间距 14 m 验证。</p>}
            onSolved={() => complete(3)}
          />
        ) : (
          <Problem
            key="accel"
            q="一辆汽车以 10 m/s 匀速行驶，经过路口时，一辆摩托车从静止以 2 m/s² 的加速度同向追赶。求：①追上前两车最大距离；②摩托车追上汽车所用时间。"
            fields={[{ label: '① 最大距离', answer: 25, unit: 'm' }, { label: '② 追上时间', answer: 10, unit: 's' }]}
            hint="速度相等时距离最大；面积（位移）相等时追上。"
            solution={<p>① 速度相等时 t = 10 ÷ 2 = 5 s，距离 = 10 × 5 − ½ × 2 × 5² = 25 m。② ½ × 2 × t² = 10t，t = 10 s。追上时摩托车速度已是 20 m/s。把模型调到 a = 2、v = 10 验证。</p>}
            onSolved={() => complete(3)}
          />
        )
      }
    />
  );
}
