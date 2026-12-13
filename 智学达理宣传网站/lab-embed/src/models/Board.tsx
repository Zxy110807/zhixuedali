import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A', GREY = '#6B6874';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', RED = '#E2392B', YELLOW = '#FFD43B';
const halo = { paintOrder: 'stroke', stroke: '#fff', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const G = 10, LB = 0.4; // g 取 10 N/kg；滑块长 0.4 m，所以可滑距离 = 板长 − 0.4 m
const TAIL = 4; // 一起运动时演示 4 s
const nice = (raw: number) => {
  const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};

/** 情境：1 拉力作用在木板上；2 拉力作用在滑块上；3 滑块以初速度 v0 滑上静止的木板（无拉力）。 */
type Sc = 1 | 2 | 3;
type Par = { sc: Sc; M: number; m: number; mu1: number; mu2: number; F: number; v0: number; L: number };
type Kind = 'rest' | 'together' | 'slip';
type Ph = { t0: number; t1: number; aB: number; am: number; vB0: number; vm0: number; rel0: number; f1: number; f2: number; kind: Kind };
type Sol = { ph: Ph[]; T: number; D: number; tCo: number | null; relCo: number; tFall: number | null; side: -1 | 0 | 1 };
type Now = { ph: Ph; vB: number; vm: number; rel: number; xB: number; xm: number };

/**
 * 已知滑块和木板的速度，求各自的加速度、摩擦力。
 * f1：滑块受到的摩擦力（向右为正）；f2：木板受到地面的摩擦力。
 * 摩擦力的方向只看相对运动（或相对运动趋势）：滑块相对木板向前滑，滑块受向后的摩擦力、木板受向前的摩擦力。
 */
function accel(p: Par, vB: number, vm: number) {
  const { M, m, mu1, mu2, sc } = p;
  const Fb = sc === 1 ? p.F : 0, Fm = sc === 2 ? p.F : 0, F = Fb + Fm;
  const g1 = mu1 * m * G, g2 = mu2 * (M + m) * G; // 滑块与木板间的最大静摩擦力；木板与地面间的最大静摩擦力
  const u = vm - vB;
  if (vB <= 0) {
    if (u === 0) {
      if (Fm <= g1 + 1e-9 && F <= g2 + 1e-9) return { aB: 0, am: 0, f1: -Fm, f2: -F, kind: 'rest' as Kind };
      if (F <= g2 + 1e-9) return { aB: 0, am: (Fm - g1) / m, f1: -g1, f2: -(Fb + g1), kind: 'slip' as Kind };
      const a = (F - g2) / (M + m), need = m * a - Fm; // 假设一起动：整体法求 a共，再隔离滑块求需要的静摩擦力
      if (Math.abs(need) <= g1 + 1e-9) return { aB: a, am: a, f1: need, f2: -g2, kind: 'together' as Kind };
      const f1 = Math.sign(need) * g1;
      return { aB: Math.max(0, Fb - f1 - g2) / M, am: (f1 + Fm) / m, f1, f2: -g2, kind: 'slip' as Kind };
    }
    const f1 = -Math.sign(u) * g1, net = Fb - f1; // 滑块在木板上滑，木板受到的反作用力是 −f1
    if (Math.abs(net) <= g2 + 1e-9) return { aB: 0, am: (f1 + Fm) / m, f1, f2: -net, kind: 'slip' as Kind };
    const f2 = -Math.sign(net) * g2;
    return { aB: (net + f2) / M, am: (f1 + Fm) / m, f1, f2, kind: 'slip' as Kind };
  }
  const f2 = -g2; // 木板在动：地面给滑动摩擦力
  if (u === 0) {
    const a = (F - g2) / (M + m), need = m * a - Fm;
    if (Math.abs(need) <= g1 + 1e-9) return { aB: a, am: a, f1: need, f2, kind: 'together' as Kind };
    const f1 = Math.sign(need) * g1;
    return { aB: (Fb - f1 + f2) / M, am: (f1 + Fm) / m, f1, f2, kind: 'slip' as Kind };
  }
  const f1 = -Math.sign(u) * g1;
  return { aB: (Fb - f1 + f2) / M, am: (f1 + Fm) / m, f1, f2, kind: 'slip' as Kind };
}

/** rel + u0·t + ½·ar·t² = target 的最小正根；到不了返回 Infinity。 */
function reach(rel: number, u0: number, ar: number, target: number) {
  const c = rel - target;
  if (Math.abs(ar) < 1e-12) return Math.abs(u0) < 1e-12 ? Infinity : -c / u0;
  const disc = u0 * u0 - 2 * ar * c;
  if (disc < 0) return Infinity;
  const sq = Math.sqrt(disc);
  const ts = [(-u0 - sq) / ar, (-u0 + sq) / ar].filter((x) => x > 1e-9);
  return ts.length ? Math.min(...ts) : Infinity;
}

/** 把整个过程分成若干段匀变速运动（解析解），所以任意时刻的位置、速度都能精确算出来。 */
function solve(p: Par): Sol {
  const D = p.L - LB;
  const ph: Ph[] = [];
  let t = 0, vB = 0, vm = p.sc === 3 ? p.v0 : 0, rel = 0;
  let tCo: number | null = null, relCo = 0, tFall: number | null = null, T = TAIL, stop: number | null = null, side: -1 | 0 | 1 = 0;
  for (let k = 0; k < 40; k++) {
    const a = accel(p, vB, vm);
    if (a.kind === 'rest') { T = t; break; }
    const u0 = vm - vB, ar = a.am - a.aB;
    let t1 = stop ?? TAIL, ev = 'none';
    if (u0 !== 0 && ar !== 0 && Math.sign(u0) !== Math.sign(ar)) { const tc = -u0 / ar; if (t + tc < t1 - 1e-9) { t1 = t + tc; ev = 'co'; } }
    const rR = reach(rel, u0, ar, D), rL = reach(rel, u0, ar, -D);
    if (t + rR < t1 - 1e-9) { t1 = t + rR; ev = 'fallR'; }
    if (t + rL < t1 - 1e-9) { t1 = t + rL; ev = 'fallL'; }
    if (vB > 0 && a.aB < 0) { const ts = -vB / a.aB; if (t + ts < t1 - 1e-9) { t1 = t + ts; ev = 'bstop'; } }
    if (vm > 0 && a.am < 0) { const ts = -vm / a.am; if (t + ts < t1 - 1e-9) { t1 = t + ts; ev = 'mstop'; } }
    ph.push({ t0: t, t1, aB: a.aB, am: a.am, vB0: vB, vm0: vm, rel0: rel, f1: a.f1, f2: a.f2, kind: a.kind });
    const h = t1 - t;
    vB += a.aB * h; vm += a.am * h; rel += u0 * h + 0.5 * ar * h * h; t = t1;
    if (ev === 'co') { vm = vB; if (tCo === null) { tCo = t; relCo = rel; stop = Math.min(TAIL, t + 1.2); } }
    else if (ev === 'fallR' || ev === 'fallL') { tFall = t; T = t; side = ev === 'fallR' ? 1 : -1; break; }
    else if (ev === 'bstop') vB = 0;
    else if (ev === 'mstop') vm = 0;
    if (t >= (stop ?? TAIL) - 1e-9) { T = t; break; }
  }
  return { ph, T, D, tCo, relCo, tFall, side };
}

/** t 时刻的状态。 */
function at(s: Sol, t: number): Now | null {
  if (!s.ph.length) return null;
  const ph = s.ph.find((q) => t < q.t1) ?? s.ph[s.ph.length - 1];
  const h = clamp(t, ph.t0, ph.t1) - ph.t0;
  const vB = ph.vB0 + ph.aB * h, vm = ph.vm0 + ph.am * h;
  const xB = ph.vB0 * h + 0.5 * ph.aB * h * h, rel = ph.rel0 + (ph.vm0 - ph.vB0) * h + 0.5 * (ph.am - ph.aB) * h * h;
  return { ph, vB, vm, rel, xB, xm: xB + rel };
}

const n1 = (v: number) => fmt(v, 1), n2 = (v: number) => fmt(v, 2);

/** 水平方向的力：从 (x, y) 出发，长度 len（负数表示向左）。箭头尖随长度缩放，很短的力也看得清。 */
function Arrow({ x, y, len, color, dash, w = 4 }: { x: number; y: number; len: number; color: string; dash?: boolean; w?: number }) {
  const s = Math.sign(len) || 1, a = Math.abs(len), hl = Math.min(11, a * 0.6), hw = hl * 0.6;
  return (
    <g>
      <line x1={x} y1={y} x2={x + s * (a - hl + 1)} y2={y} stroke={color} strokeWidth={w} strokeDasharray={dash ? '5 4' : undefined} strokeLinecap="round" />
      <path d={`M${x + s * a} ${y}L${x + s * (a - hl)} ${y - hw}L${x + s * (a - hl)} ${y + hw}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

export default function Board() {
  const svg = useRef<SVGSVGElement>(null);
  const [sc, setSc] = useState<Sc>(1);
  const [M, setBoard] = useState(2);
  const [m, setM] = useState(1);
  const [mu1, setMu1] = useState(0.2);
  const [mu2, setMu2] = useState(0);
  const [L, setL] = useState(2);
  const [F, setF] = useState(3);
  const [v0, setV0] = useState(3);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [wrong, setWrong] = useState<0 | 1 | 2 | 3>(0);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' } | null>(null);
  const tRef = useRef(0);
  const { tasks, complete } = useTasks('board', [
    '情境①：拉力较小时播放一次，看到两者一起加速',
    '情境①：把拉力调到超过临界值，播放到滑块滑落',
    '情境③：调初速度，让滑块共速时刚好不滑离木板',
    '算出练一练里的答案',
  ]);

  const g1 = mu1 * m * G, g2 = mu2 * (M + m) * G;
  // 临界拉力：拉力在木板上 F0 = μ1mg(M + m)/m + μ2(M + m)g = (μ1 + μ2)(M + m)g；拉力在滑块上 F0 = [μ1mg(M + m) − μ2(M + m)mg]/M
  const F0 = sc === 1 ? (g1 * (M + m)) / m + g2 : Math.max(0, (g1 * (M + m) - m * g2) / M);
  const Fmax = clamp(Math.ceil((2 * F0) / 5) * 5, 10, 120);
  const Fc = Math.min(F, Fmax);
  const par: Par = { sc, M, m, mu1, mu2, F: Fc, v0, L };
  const S = solve(par);
  const now = at(S, t);
  const first = S.ph[0];
  const kind = now?.ph.kind ?? 'rest';
  const slipLen = S.tFall !== null ? S.D : Math.abs(S.relCo);
  const Q = g1 * slipLen;

  const setTime = (v: number) => { tRef.current = v; setT(v); };
  const reset = () => { setPlaying(false); setTime(0); setNote(null); };
  const finish = () => {
    if (sc === 1 && kind === 'together' && (first?.aB ?? 0) > 0) complete(0);
    if (sc === 1 && S.tFall !== null) complete(1);
    if (sc === 3 && S.tCo !== null && S.tFall === null && Math.abs(S.relCo) >= 0.9 * S.D) complete(2);
  };
  const play = () => {
    sfx.pop();
    setNote(null);
    if (t >= S.T - 1e-9) setTime(0);
    setPlaying(true);
  };
  useRaf(playing, (dt) => {
    const c = tRef.current, n = Math.min(S.T, c + dt);
    if (S.tCo !== null && c < S.tCo && n >= S.tCo) sfx.ding();
    if (S.tFall !== null && c < S.tFall && n >= S.tFall) sfx.thud();
    setTime(n);
    if (n >= S.T) { setPlaying(false); finish(); }
  });
  const scrub = (e: React.PointerEvent) => {
    setPlaying(false);
    startDrag(e, (ev) => setTime(clamp(((svgPoint(svg.current, ev.clientX, ev.clientY).x - VT.l) / (VT.r - VT.l)) * tMax, 0, S.T)));
  };
  const pickWrong = (k: 1 | 2 | 3) => {
    sfx.tap();
    setWrong(wrong === k ? 0 : k);
    setNote(null);
    if (k === 2 && sc !== 3) { setSc(3); reset(); }
  };

  // ---------- 解题过程：先假设一起动，再隔离检验 ----------
  const aTog = (Fc - g2) / (M + m); // 假设一起动：整体法求共同加速度
  const need = sc === 1 ? m * aTog : M * aTog + g2; // 隔离：需要的静摩擦力
  const steps: { t: string; c?: string; b?: boolean }[] = [];
  if (sc === 3) {
    const aB = first?.aB ?? 0;
    steps.push({ t: '① 滑块相对木板向前滑 → 滑动摩擦力', b: true });
    steps.push({ t: `f = μ₁mg = ${fmt(mu1)}×${m}×10 = ${n2(g1)} N（滑块向后、木板向前）` });
    steps.push({ t: `② a滑 = μ₁g = ${n2(mu1 * G)} m/s²（减速）` });
    steps.push({ t: aB > 0 ? `a木 = (μ₁mg − μ₂(M+m)g)/M = ${n2(aB)} m/s²` : 'a木 = 0（木板被地面的摩擦力稳住）' });
    if (S.tCo !== null) {
      steps.push({ t: `③ 共速：t = v₀/(μ₁g + a木) = ${n2(S.tCo)} s，Δx = ${n2(Math.abs(S.relCo))} m` });
      steps.push({ t: Math.abs(S.relCo) < S.D ? `Δx ＜ 可滑距离 ${n2(S.D)} m：滑块留在木板上 ✔` : `Δx ≥ 可滑距离 ${n2(S.D)} m：滑块滑落`, c: Math.abs(S.relCo) < S.D ? GREEN : RED, b: true });
    } else {
      steps.push({ t: `③ 还没共速，t = ${n2(S.tFall ?? 0)} s 时滑块就到了木板右端` });
      steps.push({ t: `Δx = ${n2(S.D)} m ≥ 可滑距离 ${n2(S.D)} m：滑落`, c: RED, b: true });
    }
  } else {
    const k0 = first?.kind ?? 'rest';
    steps.push({ t: `① 假设一起动：a共 = ${g2 > 0 ? `(${n2(Fc)} − ${n2(g2)})` : n2(Fc)}/(${M}+${m}) = ${n2(aTog)} m/s²`, b: true });
    if (k0 === 'rest') {
      steps.push({ t: sc === 1 ? `② 地面最大静摩擦力 μ₂(M+m)g = ${n2(g2)} N` : `② 滑块最大静摩擦 μ₁mg = ${n2(g1)} N，地面最大静摩擦 ${n2(g2)} N` });
      steps.push({ t: sc === 1 ? `F = ${n2(Fc)} N ≤ ${n2(g2)} N → 木板不动，滑块也不动` : `F = ${n2(Fc)} N 拉不动滑块，木板也被地面稳住`, c: GREY, b: true });
    } else {
      steps.push({ t: sc === 1 ? `② 隔离滑块：需要 f = m·a共 = ${m}×${n2(aTog)} = ${n2(need)} N` : `② 隔离木板：需要 f = M·a共${g2 > 0 ? ` + f地 = ${M}×${n2(aTog)} + ${n2(g2)}` : ` = ${M}×${n2(aTog)}`} = ${n2(need)} N` });
      steps.push({ t: `③ 最大静摩擦力 μ₁mg = ${fmt(mu1)}×${m}×10 = ${n2(g1)} N` });
      if (k0 === 'together') {
        steps.push({ t: `${n2(need)} N ≤ ${n2(g1)} N → 一起动 ✔`, c: GREEN, b: true });
        steps.push({ t: `④ a = ${n2(aTog)} m/s²，静摩擦力 ${n2(need)} N` });
        steps.push({ t: sc === 1 ? '摩擦力向前：带着滑块一起加速' : '滑块受向后的摩擦力，木板受向前的', c: GREY });
      } else {
        const aB = first.aB, am = first.am;
        steps.push({ t: `${n2(need)} N > ${n2(g1)} N → 相对滑动`, c: RED, b: true });
        steps.push({ t: sc === 1 ? `④ a滑 = μ₁g = ${n2(am)} m/s²（摩擦力向前）` : `④ a滑 = (F − μ₁mg)/m = ${n2(am)} m/s²` });
        steps.push({ t: aB > 0 ? (sc === 1 ? `a木 = (F − μ₁mg${g2 > 0 ? ' − f地' : ''})/M = ${n2(aB)} m/s²` : `a木 = (μ₁mg${g2 > 0 ? ' − f地' : ''})/M = ${n2(aB)} m/s²`) : 'a木 = 0（木板被地面的摩擦力稳住）' });
      }
    }
  }
  const card = (
    <g>
      <rect x="528" y="8" width="284" height="210" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="540" y="28" fontSize="13" fontWeight="700">解题过程：先假设一起动，再隔离检验</text>
      <line x1="538" x2="802" y1="36" y2="36" stroke={INK} strokeOpacity="0.25" />
      {steps.map((s, i) => <text key={i} x="540" y={56 + i * 21} fontSize="12" fontWeight={s.b ? 700 : 500} fill={s.c ?? INK}>{s.t}</text>)}
      <rect x="538" y="184" width="264" height="26" rx="4" fill={INK} />
      <text x="670" y="202" fontSize="12" fontWeight="700" fill="#fff" textAnchor="middle">
        {sc === 3 ? `摩擦生热 Q = μ₁mg·Δx相对 = ${n2(g1)}×${n2(slipLen)} = ${n2(Q)} J` : `临界拉力 F₀ = ${n2(F0)} N（现在 F = ${n2(Fc)} N）`}
      </text>
    </g>
  );

  // ---------- 画面几何（镜头跟着木板走，地面刻度向后移动） ----------
  const SM = 80, GY = 176, BH = 24, BL = 32, BHT = 26;
  const BW = L * SM, BX = 259 - BW / 2, blockTop = GY - BH - BHT;
  const kF = Math.min(4, 96 / Math.max(Fc, g1, 1)); // 力的箭头：最长的不超过 96 px
  const rel = now?.rel ?? 0, xB = now?.xB ?? 0, vm = now?.vm ?? (sc === 3 ? v0 : 0), vB = now?.vB ?? 0;
  const off = (sc === 1 ? L - LB : 0) + rel; // 滑块左缘离木板左端的距离
  const blockX = BX + off * SM, bcx = blockX + BL / 2;
  const gcx = BX + (sc === 1 ? L - LB : 0) * SM + BL / 2; // 滑块出发时中心的位置
  const fallen = S.tFall !== null && t >= S.tFall - 1e-9;
  const f1 = now?.ph.f1 ?? 0, am = now?.ph.am ?? 0, aB = now?.ph.aB ?? 0;
  const len = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.sign(v) * Math.max(14, Math.abs(v) * kF));
  const fLen = len(f1), Farrow = len(Fc);
  const fy = sc === 1 ? GY - BH / 2 : blockTop - 8, fx = sc === 1 ? BX + BW : blockX + BL; // 拉力的高度和起点
  const title = sc === 1 ? '情境① 拉力 F 作用在木板上' : sc === 2 ? '情境② 拉力 F 作用在滑块上' : '情境③ 滑块以 v₀ 滑上静止的木板';
  const verdict: [string, string] = sc === 3 && S.tCo !== null && t >= S.tCo ? ['共速后一起运动 ✔', GREEN] : kind === 'together' ? ['一起动 ✔', GREEN] : kind === 'slip' ? ['相对滑动', RED] : ['都静止', GREY];
  const k0 = Math.floor((xB - 2.7) / 0.5);
  const ticks: number[] = [];
  for (let k = k0; k <= k0 + 17; k++) { const x = BX + (k * 0.5 - xB) * SM; if (x >= 12 && x <= 514) ticks.push(x); }
  // 「按运动方向判断摩擦力」的错误箭头：摩擦力被画成与运动方向相反
  const wB = wrong === 1 ? (Math.abs(vm) > 1e-9 ? -Math.sign(vm) : Math.abs(am) > 1e-9 ? -Math.sign(am) : 0) : 0;
  const wM = wrong === 1 && Math.abs(vB) > 1e-9 ? -Math.sign(vB) : 0;
  const scene = (
    <g>
      <rect x="8" y="8" width="510" height="210" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="18" y="27" fontSize="13" fontWeight="700">{title}</text>
      <text x="508" y="27" fontSize="13" fontWeight="700" fill={verdict[1]} textAnchor="end">{verdict[0]}</text>
      <text x="18" y="45" fontSize="12" fill={BLUE}>滑块 v₁ = {n2(vm)} m/s · a₁ = {n2(am)} m/s²</text>
      <text x="258" y="45" fontSize="12" fill="#B23A0E">木板 v₂ = {n2(vB)} m/s · a₂ = {n2(aB)} m/s²</text>
      {wrong === 1 && <text x="18" y="62" fontSize="12" fontWeight="700" fill={RED}>✗ 错误做法：按运动方向判断摩擦力（红色虚线）</text>}
      {wrong === 2 && <text x="18" y="62" fontSize="12" fontWeight="700" fill={RED}>✗ 错误做法：共速后还沿用原来的加速度（v-t 图红色虚线）</text>}
      {wrong === 3 && <text x="18" y="62" fontSize="12" fontWeight="700" fill={RED}>✗ 错误做法：摩擦生热用滑块的对地位移（见 v-t 图下方）</text>}
      <rect x="9" y={GY} width="508" height="8" fill="#E9E4D8" />
      {ticks.map((x) => <line key={x} x1={x} x2={x} y1={GY} y2={GY + 8} stroke={INK} strokeWidth="1.5" opacity="0.5" />)}
      <line x1="9" x2="517" y1={GY} y2={GY} stroke={INK} strokeWidth="2.5" />
      <rect x={BX} y={GY - BH} width={BW} height={BH} rx="2" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <path d={`M${BX + 10} ${GY - 8}h${Math.max(0, BW - 60)}M${BX + 30} ${GY - 14}h${Math.max(0, BW - 80)}`} stroke="#8A5A36" strokeWidth="1.2" opacity="0.6" />
      <text x={BX + BW / 2} y={GY - 3} fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">{BW >= 110 ? `木板 M = ${M} kg` : 'M'}</text>
      <rect x={gcx - BL / 2} y={blockTop} width={BL} height={BHT} fill="none" stroke={GREY} strokeWidth="1.5" strokeDasharray="4 3" />
      <g transform={fallen ? `translate(${S.side * 8} 10) rotate(${S.side * 26} ${S.side > 0 ? blockX + BL : blockX} ${GY - BH})` : undefined}>
        <rect x={blockX} y={blockTop} width={BL} height={BHT} rx="2" fill={BLUE} stroke={INK} strokeWidth="2.5" />
        <text x={bcx} y={blockTop + 13} fontSize="12" fontWeight="700" fill="#fff" textAnchor="middle">m</text>
        {fLen !== 0 && <Arrow x={bcx} y={blockTop + BHT - 2} len={fLen} color={RED} />}
        {wB !== 0 && wB !== Math.sign(f1) && <Arrow x={bcx} y={blockTop + BHT - 7} len={len(wB * g1)} color={RED} dash w={3} />}
      </g>
      {fLen !== 0 && <Arrow x={bcx} y={GY - BH + 4} len={-fLen} color={RED} />}
      {wM !== 0 && wM !== -Math.sign(f1) && <Arrow x={bcx} y={GY - BH + 9} len={len(wM * g1)} color={RED} dash w={3} />}
      <text x={sc === 2 ? bcx + 8 : bcx} y={blockTop - 4} fontSize="12" fontWeight="700" fill={fLen === 0 ? GREY : RED} textAnchor={sc === 2 ? 'end' : 'middle'}>
        {fLen === 0 ? 'f = 0' : kind === 'slip' ? `f = ${n2(Math.abs(f1))} N` : `f静 = ${n2(Math.abs(f1))} N`}
      </text>
      {Farrow !== 0 && sc !== 3 && (
        <g>
          <Arrow x={fx} y={fy} len={Farrow} color={GREEN} w={5} />
          {sc === 1
            ? <text x={fx + 8} y={fy - 7} fontSize="12" fontWeight="700" fill={GREEN}>F = {n2(Fc)} N</text>
            : <text x={fx + Farrow / 2} y={fy - 10} fontSize="12" fontWeight="700" fill={GREEN} textAnchor="middle">F = {n2(Fc)} N</text>}
        </g>
      )}
      {Math.abs(bcx - gcx) > 8 && (
        <g stroke={INK} strokeWidth="2">
          <line x1={gcx} x2={bcx} y1={197} y2={197} />
          <line x1={gcx} x2={gcx} y1={192} y2={202} /><line x1={bcx} x2={bcx} y1={192} y2={202} />
        </g>
      )}
      <text x={clamp((gcx + bcx) / 2, 70, 450)} y={213} fontSize="12" fontWeight="700" textAnchor="middle">
        相对位移 Δx = {n2(Math.abs(rel))} m{fallen ? '（滑落）' : ''}
      </text>
    </g>
  );

  // ---------- v-t 图：两条线之间的面积就是相对位移 ----------
  const VT = { l: 46, r: 500, t: 258, b: 396 };
  const tMax = S.T <= 1 ? 1 : S.T <= 2 ? 2 : S.T <= 4 ? 4 : 6;
  let vTop = 0.5;
  for (const q of S.ph) vTop = Math.max(vTop, Math.abs(q.vB0 + q.aB * (q.t1 - q.t0)), Math.abs(q.vm0 + q.am * (q.t1 - q.t0)));
  const vMax = nice(vTop * 1.05);
  const px = (s: number) => VT.l + (s / tMax) * (VT.r - VT.l);
  const py = (v: number) => VT.b - (clamp(v, 0, vMax) / vMax) * (VT.b - VT.t);
  const line = (block: boolean): [number, number][] => {
    const out: [number, number][] = [];
    S.ph.forEach((q, i) => {
      const v0 = block ? q.vB0 : q.vm0, a = block ? q.aB : q.am;
      if (i === 0) out.push([q.t0, v0]);
      out.push([q.t1, v0 + a * (q.t1 - q.t0)]);
    });
    return out;
  };
  const cut = (pts: [number, number][], to: number): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][0] <= to) { out.push(pts[i]); continue; }
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
      if (t1 > t0) out.push([to, v0 + ((v1 - v0) * (to - t0)) / (t1 - t0)]);
      break;
    }
    return out;
  };
  const path = (pts: [number, number][]) => pts.map(([s, v], i) => `${i ? 'L' : 'M'}${px(s).toFixed(1)} ${py(v).toFixed(1)}`).join('');
  const lB = line(true), lm = line(false), cB = cut(lB, t), cm = cut(lm, t);
  const shade = cm.length > 1 && cB.length > 1 ? `${path(cm)}L${cB.slice().reverse().map(([s, v]) => `${px(s).toFixed(1)} ${py(v).toFixed(1)}`).join('L')}Z` : '';
  const vCo = S.tCo !== null ? (at(S, S.tCo)?.vm ?? 0) : 0;
  const ghostB: [number, number][] = wrong === 2 && S.tCo !== null ? [[S.tCo, vCo], [Math.min(tMax, S.tCo + vCo / (mu1 * G)), Math.max(0, vCo - mu1 * G * (Math.min(tMax, S.tCo + vCo / (mu1 * G)) - S.tCo))]] : [];
  const ghostM: [number, number][] = wrong === 2 && S.tCo !== null ? [[S.tCo, vCo], [tMax, vCo + (first?.aB ?? 0) * (tMax - S.tCo)]] : [];
  const graph = (
    <g>
      <rect x="8" y="228" width="510" height="224" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="18" y="248" fontSize="13" fontWeight="700">v-t 图：两条线之间的面积 = 相对位移</text>
      <line x1="372" x2="394" y1="244" y2="244" stroke={ORANGE} strokeWidth="3.5" strokeLinecap="round" />
      <text x="399" y="248" fontSize="12" fill="#B23A0E">木板 M</text>
      <line x1="448" x2="470" y1="244" y2="244" stroke={BLUE} strokeWidth="3.5" strokeLinecap="round" />
      <text x="475" y="248" fontSize="12" fill={BLUE}>滑块 m</text>
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={`v${i}`}>
          <line x1={VT.l} x2={VT.r} y1={py((vMax * i) / 4)} y2={py((vMax * i) / 4)} stroke={INK} strokeOpacity={i ? 0.1 : 0} />
          <text x={VT.l - 6} y={py((vMax * i) / 4) + 4} fontSize="11" textAnchor="end" fill={GREY}>{fmt((vMax * i) / 4, 1)}</text>
        </g>
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={`t${i}`}>
          <line x1={px((tMax * i) / 4)} x2={px((tMax * i) / 4)} y1={VT.b} y2={VT.b + 5} stroke={INK} strokeWidth="2" />
          <text x={px((tMax * i) / 4)} y={VT.b + 17} fontSize="11" textAnchor="middle" fill={GREY}>{fmt((tMax * i) / 4, 2)}</text>
        </g>
      ))}
      <path d={`M${VT.l} ${VT.t - 6}V${VT.b}H${VT.r}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <text x={VT.r + 4} y={VT.b + 4} fontSize="11" fill={GREY}>t/s</text>
      <text x="12" y={VT.t - 6} fontSize="11" fill={GREY}>v/(m·s⁻¹)</text>
      {shade && <path d={shade} fill={YELLOW} opacity="0.6" />}
      {lB.length > 1 && <path d={path(lB)} fill="none" stroke={ORANGE} strokeWidth="2" strokeDasharray="6 5" opacity="0.55" />}
      {lm.length > 1 && <path d={path(lm)} fill="none" stroke={BLUE} strokeWidth="2" strokeDasharray="6 5" opacity="0.55" />}
      {cB.length > 1 && <path d={path(cB)} fill="none" stroke={ORANGE} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />}
      {cm.length > 1 && <path d={path(cm)} fill="none" stroke={BLUE} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />}
      {ghostB.length > 1 && <path d={path(ghostB)} fill="none" stroke={RED} strokeWidth="2.5" strokeDasharray="5 4" />}
      {ghostM.length > 1 && <path d={path(ghostM)} fill="none" stroke={RED} strokeWidth="2.5" strokeDasharray="5 4" />}
      {!S.ph.length && <text x={(VT.l + VT.r) / 2} y={(VT.t + VT.b) / 2} fontSize="13" fill={GREY} textAnchor="middle">两者都静止，没有速度图线</text>}
      {S.tCo !== null && px(S.tCo) < VT.r - 70 && (
        <g>
          <line x1={px(S.tCo)} x2={px(S.tCo)} y1={VT.t} y2={VT.b} stroke="#9A7000" strokeWidth="2" strokeDasharray="5 4" />
          <circle cx={px(S.tCo)} cy={py(vCo)} r="5" fill="#fff" stroke="#9A7000" strokeWidth="2.5" />
          <text x={px(S.tCo) + 6} y={VT.t + 13} fontSize="12" fontWeight="700" fill="#9A7000" style={halo}>共速 t = {n2(S.tCo)} s</text>
        </g>
      )}
      {S.tFall !== null && px(S.tFall) < VT.r - 40 && (
        <g>
          <line x1={px(S.tFall)} x2={px(S.tFall)} y1={VT.t} y2={VT.b} stroke={RED} strokeWidth="2" strokeDasharray="5 4" />
          <text x={px(S.tFall) + 6} y={VT.b - 8} fontSize="12" fontWeight="700" fill={RED} style={halo}>滑落</text>
        </g>
      )}
      {S.ph.length > 0 && (
        <g>
          <line x1={px(t)} x2={px(t)} y1={VT.t - 6} y2={VT.b} stroke={INK} strokeWidth="2" />
          <circle cx={px(t)} cy={py(vB)} r="5.5" fill={ORANGE} stroke={INK} strokeWidth="2" />
          <circle cx={px(t)} cy={py(vm)} r="5.5" fill={BLUE} stroke={INK} strokeWidth="2" />
          {t === 0 && !playing && <circle cx={px(0)} cy={py(0)} r="9" fill="none" stroke={ORANGE} strokeWidth="3" className="hint-ring" />}
        </g>
      )}
      <rect x={VT.l} y={VT.t - 6} width={VT.r - VT.l} height={VT.b - VT.t + 6} fill="transparent" style={{ cursor: 'ew-resize' }} onPointerDown={scrub} />
      <text x="18" y="431" fontSize="12" fontWeight="700">
        {Math.abs(rel) < 1e-6 ? '两条线重合：没有相对位移，摩擦生热 Q = 0' : `面积 = 相对位移 Δx = ${n2(Math.abs(rel))} m；摩擦生热 Q = μ₁mg·Δx = ${n2(g1)}×${n2(Math.abs(rel))} = ${n2(g1 * Math.abs(rel))} J`}
      </text>
      {wrong === 3 && <text x="18" y="447" fontSize="12" fontWeight="700" fill={RED}>✗ 用滑块的对地位移 x₁ = {n2(now?.xm ?? 0)} m：Q′ = μ₁mg·x₁ = {n2(g1 * (now?.xm ?? 0))} J</text>}
    </g>
  );

  // ---------- 受力图：两个物体分开画，摩擦力方向按相对运动（趋势）判断 ----------
  const fs = Math.sign(f1), fOn = sc === 2;
  const VArrow = ({ x, y1, y2, color }: { x: number; y1: number; y2: number; color: string }) => {
    const s = y2 < y1 ? -1 : 1, hl = Math.min(10, Math.abs(y2 - y1) * 0.6);
    return (
      <g>
        <line x1={x} y1={y1} x2={x} y2={y2 - s * (hl - 1)} stroke={color} strokeWidth="4" strokeLinecap="round" />
        <path d={`M${x} ${y2}L${x - hl * 0.6} ${y2 - s * hl}L${x + hl * 0.6} ${y2 - s * hl}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
      </g>
    );
  };
  const why = sc === 1 ? (kind === 'slip' ? '滑块相对木板向后滑 → f 向前' : '滑块相对木板有向后滑的趋势 → f 向前')
    : sc === 2 ? (kind === 'slip' ? '滑块相对木板向前滑 → f 向后' : '滑块相对木板有向前滑的趋势 → f 向后')
      : kind === 'slip' ? '滑块相对木板向前滑 → f 向后' : '共速后没有相对运动趋势 → f = 0';
  const fbd = (
    <g>
      <rect x="528" y="228" width="284" height="224" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="540" y="248" fontSize="13" fontWeight="700">受力图：摩擦力方向看相对运动</text>
      <line x1="538" x2="802" y1="256" y2="256" stroke={INK} strokeOpacity="0.25" />
      <text x="540" y="275" fontSize="12" fontWeight="700">滑块 m</text>
      <rect x="572" y="296" width="44" height="24" fill={BLUE} stroke={INK} strokeWidth="2.5" />
      <VArrow x={594} y1={296} y2={270} color={GREEN} /><text x="601" y="281" fontSize="12" fontWeight="700" fill={GREEN}>N</text>
      <VArrow x={594} y1={320} y2={346} color={INK} /><text x="601" y="345" fontSize="12" fontWeight="700">G</text>
      {fs !== 0 && <Arrow x={fs > 0 ? 616 : 572} y={308} len={fs * 26} color={RED} />}
      {fs !== 0 && <text x={fs > 0 ? 645 : 540} y="312" fontSize="12" fontWeight="700" fill={RED} textAnchor={fs > 0 ? 'start' : 'end'}>f</text>}
      {fOn && Fc > 0 && <Arrow x={616} y={302} len={34} color={GREEN} w={5} />}
      {fOn && Fc > 0 && <text x="634" y="295" fontSize="12" fontWeight="700" fill={GREEN} textAnchor="middle">F</text>}
      <text x="704" y="275" fontSize="12" fontWeight="700">木板 M</text>
      <rect x="704" y="299" width="80" height="14" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <VArrow x={768} y1={299} y2={272} color={GREEN} /><text x="775" y="281" fontSize="12" fontWeight="700" fill={GREEN}>N₂</text>
      <VArrow x={744} y1={313} y2={342} color={INK} /><text x="750" y="341" fontSize="12" fontWeight="700">Mg</text>
      <VArrow x={724} y1={313} y2={333} color={BLUE} /><text x="718" y="341" fontSize="12" fontWeight="700" fill={BLUE} textAnchor="end">N₁</text>
      {fs !== 0 && <Arrow x={fs > 0 ? 704 : 784} y={306} len={-fs * 24} color={RED} />}
      {fs !== 0 && <text x={fs > 0 ? 678 : 800} y="300" fontSize="12" fontWeight="700" fill={RED} textAnchor={fs > 0 ? 'end' : 'middle'}>f′</text>}
      {!fOn && Fc > 0 && <Arrow x={784} y={306} len={24} color={GREEN} w={5} />}
      {!fOn && Fc > 0 && <text x="796" y="295" fontSize="12" fontWeight="700" fill={GREEN} textAnchor="middle">F</text>}
      {g2 > 0 && vB > 0 && <Arrow x={760} y={348} len={-24} color={GREY} w={3} />}
      {g2 > 0 && vB > 0 && <text x="764" y="352" fontSize="11" fontWeight="700" fill={GREY}>f地</text>}
      <line x1="538" x2="802" y1="360" y2="360" stroke={INK} strokeOpacity="0.25" />
      <text x="540" y="378" fontSize="12" fontWeight="700" fill={fs === 0 ? GREY : RED}>
        f = f′ = {n2(Math.abs(f1))} N{kind === 'slip' ? '（滑动摩擦力）' : fs === 0 ? '（没有相对运动趋势）' : '（静摩擦力）'}
      </text>
      <text x="540" y="396" fontSize="12">N = N₁ = mg = {n2(m * G)} N；N₂ = (M+m)g = {n2((M + m) * G)} N</text>
      <text x="540" y="414" fontSize="12" fontWeight="700" fill={BLUE}>{why}</text>
      <text x="540" y="432" fontSize="12" fill={GREY}>{g2 > 0 ? `地面粗糙：f地 = μ₂(M+m)g = ${n2(g2)} N` : '地面光滑：木板不受地面的摩擦力'}</text>
      {wrong === 1 && <text x="540" y="448" fontSize="12" fontWeight="700" fill={RED}>✗ 摩擦力阻碍的是相对运动，不是运动</text>}
    </g>
  );

  // ---------- 讲解：每一步都用画面上的实时数字说明 ----------
  const co = S.tCo !== null && t >= S.tCo - 1e-9;
  const done = t >= S.T - 1e-9 && S.ph.length > 0;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const guide = (): { text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' } => {
    if (wrong === 1) {
      const onB = wB !== 0 && wB !== Math.sign(f1), onM = wM !== 0 && wM !== -Math.sign(f1);
      if (!onB && !onM) return { text: <>这一步里「按运动方向判断」碰巧和实际方向一样，红色虚线和红色实线重合了。换个状态看：情境①里滑块向前运动，摩擦力也向前；情境③里木板向前运动，摩擦力也向前。</>, mood: 'think' };
      return { text: <>红色虚线把摩擦力画成和{onB ? '滑块' : '木板'}的运动方向相反，这是错的。摩擦力阻碍的是<b>相对运动</b>，不是运动：{why}。所以实际方向是红色实线那一侧。</>, mood: 'oops' };
    }
    if (wrong === 2) {
      if (!co) return { text: <>先点「开始」播放到共速，再看 v-t 图上的红色虚线：如果共速后还沿用原来的加速度，两条线会怎样？</>, mood: 'think' };
      return { text: <>共速以后摩擦力已经变成 {n2(Math.abs(f1))} N，不能再沿用原来的加速度（滑块 −μ₁g = −{n2(mu1 * G)} m/s²，木板 {n2(first.aB)} m/s²）。红色虚线是沿用原加速度的结果：滑块会减速到停下，木板继续加速，两条线重新分开——和实际「{g2 > 0 ? '一起减速' : '一起匀速'}」不符。</>, mood: 'oops' };
    }
    if (wrong === 3) {
      return { text: <>摩擦生热 Q = μ₁mg·Δx，用的是<b>相对位移</b> {n2(Math.abs(rel))} m，不是滑块对地的位移 {n2(now?.xm ?? 0)} m。对地位移里包含木板带着滑块一起走的那段路，那段路上没有相对滑动，不生热。{same(rel, 0) ? `现在没有相对滑动，Q = 0；按对地位移算会得到 ${n2(g1 * (now?.xm ?? 0))} J。` : `按对地位移算会多出 ${n2(g1 * Math.abs((now?.xm ?? 0) - Math.abs(rel)))} J。`}</>, mood: 'oops' };
    }
    if (!S.ph.length) {
      if (sc === 1) return { text: <>F = {n2(Fc)} N 不够大：地面的最大静摩擦力 μ₂(M+m)g = {n2(g2)} N，木板和滑块都静止。加大拉力，或者把「地面 μ₂」调到 0。</>, mood: 'think' };
      return { text: <>F = {n2(Fc)} N：{same(Fc, 0) ? '没有拉力，两个物体都静止' : `滑块被木板给的静摩擦力 ${n2(Fc)} N 拉住（没超过最大静摩擦力 ${n2(g1)} N），木板又被地面的静摩擦力稳住`}。加大拉力试试。</>, mood: 'think' };
    }
    if (t === 0) {
      if (sc === 3) return { text: <>情境③：滑块以 v₀ = {n1(v0)} m/s 滑上静止的木板。滑块相对木板向前滑，受向后的滑动摩擦力 μ₁mg = {n2(g1)} N，减速；木板受向前的摩擦力（反作用力），{aB > 0 ? `加速，a₂ = ${n2(aB)} m/s²` : '但被地面的摩擦力稳住不动'}。点「开始」，看它们什么时候共速。</>, mood: 'happy' };
      if (kind === 'together') {
        return { text: <>情境{sc === 1 ? '①：拉力 F = ' + n2(Fc) + ' N 作用在木板上' : '②：拉力 F = ' + n2(Fc) + ' N 作用在滑块上'}。<b>先假设一起动</b>：整体法 a共 = {n2(aTog)} m/s²；再隔离{sc === 1 ? '滑块，它只能靠摩擦力加速，需要 f = m·a共' : '木板，它只能靠摩擦力加速，需要 f = M·a共'} = {n2(need)} N，没有超过最大静摩擦力 {n2(g1)} N，所以<b>一起加速</b>。{sc === 2 ? '注意摩擦力方向：滑块想相对木板向前滑，木板给它的摩擦力向后。' : ''}点「开始」，看 v-t 图上两条线是不是重合。</>, mood: 'happy' };
      }
      return { text: <>情境{sc === 1 ? '①' : '②'}：F = {n2(Fc)} N。先假设一起动：a共 = {n2(aTog)} m/s²，需要的静摩擦力 f = {n2(need)} N，超过了最大静摩擦力 {n2(g1)} N，假设不成立：<b>相对滑动</b>。{sc === 1 ? `滑块只靠摩擦力加速，a₁ = μ₁g = ${n2(am)} m/s²` : `滑块 a₁ = (F − μ₁mg)/m = ${n2(am)} m/s²`}，木板 a₂ = {n2(aB)} m/s²。点「开始」，看两条线怎样分开。</>, mood: 'think' };
    }
    if (done) {
      if (S.tFall !== null) return { text: <>滑块从木板{S.side > 0 ? '右' : '左'}端滑落了：相对位移 Δx = {n2(S.D)} m 达到了可滑距离 L − l = {n2(S.D)} m。摩擦生热 Q = μ₁mg·Δx = {n2(g1)}×{n2(S.D)} = {n2(Q)} J。{sc === 1 ? `把拉力调到临界值 F₀ = ${n2(F0)} N 以下，再试一次。` : sc === 2 ? '把拉力调小，再试一次。' : '把初速度调小，让滑块在共速前滑不到边缘。'}</>, mood: 'wow' };
      if (sc === 3) return { text: <>共速时间 t = {n2(S.tCo ?? 0)} s，共速时相对位移 Δx = {n2(Math.abs(S.relCo))} m，可滑距离 L − l = {n2(S.D)} m：{Math.abs(S.relCo) >= 0.9 * S.D ? '滑块刚好停在木板右端附近，<b>没有滑落</b> ✔' : `滑块离木板右端还有 ${n2(S.D - Math.abs(S.relCo))} m`}。摩擦生热 Q = μ₁mg·Δx = {n2(Q)} J。</>, mood: 'wow' };
      return { text: <>{TAIL} s 内两者一直一起加速，v-t 图上两条线完全重合：没有相对位移，也就没有摩擦生热。{sc === 1 ? `临界拉力 F₀ = ${n2(F0)} N，现在 F = ${n2(Fc)} N。点「F = 1.5F₀」，看超过临界值会怎样。` : `把拉力调到超过 F₀ = ${n2(F0)} N，看木板能不能跟上滑块。`}</>, mood: 'wow' };
    }
    if (sc === 3 && co) return { text: <>共速了！t = {n2(S.tCo ?? 0)} s，两者速度都是 {n2(vm)} m/s，Δx = {n2(Math.abs(rel))} m。共速后没有相对运动趋势，摩擦力变成 {n2(Math.abs(f1))} N，{g2 > 0 ? '两者一起减速' : '两者一起匀速运动'}，v-t 图上两条线合成一条。</>, mood: 'wow' };
    if (kind === 'slip') return { text: <>相对滑动中：滑块 v₁ = {n2(vm)} m/s，木板 v₂ = {n2(vB)} m/s，{sc === 1 ? '木板比滑块快，滑块相对木板向后滑' : '滑块比木板快，滑块相对木板向前滑'}。黄色面积 = 相对位移 Δx = {n2(Math.abs(rel))} m，滑块离木板边缘还有 {n2(Math.max(0, S.D - Math.abs(rel)))} m。</>, mood: 'think' };
    return { text: <>一起加速：a = {n2(aB)} m/s²，v = {n2(vB)} m/s。v-t 图上两条线重合，说明没有相对位移。摩擦力是静摩擦力 {n2(Math.abs(f1))} N，不是 μ₁mg = {n2(g1)} N。</>, mood: 'happy' };
  };
  const talk = note ?? guide();
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="板块模型：木板和滑块的相对滑动">
      <rect width={W} height={H} fill="#FFFDF8" />
      {scene}
      {card}
      {graph}
      {fbd}
    </svg>
  );
  const pickF = (v: number, text: React.ReactNode) => { sfx.tap(); setF(v); reset(); setNote({ text, mood: 'think' }); };
  const half = Math.round(F0 * 2) / 2;

  return (
    <ItemShell
      id="board"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={String(sc)} onChange={(v) => { setSc(Number(v) as Sc); reset(); }} options={[['1', '① 拉木板'], ['2', '② 拉滑块'], ['3', '③ 滑上木板']]} />
          <button type="button" className={`btn sm ${playing ? '' : 'sun'}`} onClick={() => { if (playing) { sfx.tap(); setPlaying(false); } else play(); }}>
            {playing ? '暂停' : done ? '再放一次' : '▶ 开始'}
          </button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>还原</button>
          {sc !== 3 ? (
            <>
              <Slider label="拉力 F" value={Fc} min={0} max={Fmax} step={0.5} unit="N" format={(v) => n2(v)} onChange={(v) => { setF(v); reset(); }} color="var(--green)" />
              {F0 > 0 && (
                <div className="quick">
                  <button type="button" onClick={() => pickF(half, <>F = {n2(half)} N，只有临界值 F₀ = {n2(F0)} N 的一半左右：需要的静摩擦力 {n2(sc === 1 ? m * (half - g2) / (M + m) : M * (half - g2) / (M + m) + g2)} N，远小于最大静摩擦力 {n2(g1)} N，肯定一起动。</>)}>F = ½F₀</button>
                  <button type="button" onClick={() => pickF(F0, <>F 正好等于临界值 F₀ = {n2(F0)} N：需要的静摩擦力刚好等于最大静摩擦力 {n2(g1)} N，滑块<b>刚好不滑</b>。播放看看。</>)}>F = F₀（临界）</button>
                  <button type="button" onClick={() => pickF(Math.min(Fmax, Math.ceil(F0 * 3) / 2), <>F = {n2(Math.min(Fmax, Math.ceil(F0 * 3) / 2))} N，超过了临界值 {n2(F0)} N：静摩擦力不够，滑块和木板<b>相对滑动</b>。</>)}>F = 1.5F₀</button>
                </div>
              )}
            </>
          ) : (
            <Slider label="初速度 v₀" value={v0} min={1} max={6} step={0.1} unit="m/s" format={(v) => n1(v)} onChange={(v) => { setV0(v); reset(); }} color="var(--cobalt)" />
          )}
          <Slider label="木板质量 M" value={M} min={1} max={4} step={0.5} unit="kg" onChange={(v) => { setBoard(v); reset(); }} color="var(--orange)" />
          <Slider label="滑块质量 m" value={m} min={0.5} max={3} step={0.5} unit="kg" onChange={(v) => { setM(v); reset(); }} color="var(--cobalt)" />
          <Slider label="滑块与木板 μ₁" value={mu1} min={0.1} max={0.6} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => { setMu1(v); reset(); }} color="var(--tomato)" />
          <Slider label="地面 μ₂" value={mu2} min={0} max={0.3} step={0.1} format={(v) => v.toFixed(1)} onChange={(v) => { setMu2(v); reset(); }} color="var(--grape)" />
          <Slider label="板长 L" value={L} min={1} max={4} step={0.5} unit="m" onChange={(v) => { setL(v); reset(); }} color="var(--ink)" />
          <div className="quick">
            <button type="button" onClick={() => pickWrong(1)}>错误①：摩擦力按运动方向判</button>
            <button type="button" onClick={() => pickWrong(2)}>错误②：共速后还用原加速度</button>
            <button type="button" onClick={() => pickWrong(3)}>错误③：生热用对地位移</button>
          </div>
        </>
      }
      readout={
        <Readout items={[
          ['滑块加速度 a₁', `${n2(am)} m/s²`],
          ['木板加速度 a₂', `${n2(aB)} m/s²`],
          ['相对位移 Δx', `${n2(Math.abs(rel))} m`],
          ['摩擦生热 Q', `${n2(g1 * Math.abs(rel))} J`],
        ]} />
      }
      side={
        <Problem
          q="光滑水平面上，木板 M = 2 kg，滑块 m = 1 kg，滑块与木板间的动摩擦因数 μ = 0.2，g 取 10 m/s²。水平拉力 F 作用在木板上。（1）F = 3 N 时，木板和滑块的共同加速度是多大？（2）两者不发生相对滑动的最大拉力是多少？（3）F = 10 N 时，木板的加速度是多大？"
          fields={[{ label: '（1）a共', answer: 1, unit: 'm/s²' }, { label: '（2）F₀', answer: 6, unit: 'N' }, { label: '（3）a木', answer: 4, unit: 'm/s²' }]}
          hint="先假设一起动，用整体法求 a共 = F/(M+m)，再隔离滑块：它靠摩擦力加速，需要的摩擦力 m·a共 不能超过 μmg。超过就相对滑动，木板和滑块分别用牛顿第二定律。"
          solution={<p>（1）a共 = F/(M+m) = 3/(2+1) = 1 m/s²。隔离滑块：需要的静摩擦力 f = m·a共 = 1 N ≤ μmg = 2 N，所以一起加速，a = 1 m/s²。（2）刚好不滑：m·F₀/(M+m) = μmg，F₀ = μ(M+m)g = 0.2×3×10 = 6 N。（3）F = 10 N ＞ 6 N，相对滑动。滑块 a₁ = μmg/m = μg = 2 m/s²；木板 a₂ = (F − μmg)/M = (10 − 2)/2 = 4 m/s²。切到情境①，把 M、m、μ₁ 调成 2、1、0.2 验证。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
