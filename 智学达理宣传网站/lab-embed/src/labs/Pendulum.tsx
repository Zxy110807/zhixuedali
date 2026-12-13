import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874', METAL = '#9AA3B5';
const PX = 205; // 摆长按比例画：每米 205 像素（小球放大画，便于看清）
const PV = { x: 172, y: 40 }; // 悬点：铁夹夹住摆线的地方
const RB = 11; // 画出来的小球半径（像素）
const D_MM = 20; // 游标卡尺测得的小球直径 20.0 mm（游标零线正对主尺 20 mm 刻线）
const R = D_MM / 2000; // 小球半径 0.0100 m
const R_CM = D_MM / 20; // 小球半径 1.00 cm
const VK = Math.round((D_MM % 1) * 10); // 游标上与主尺对齐的是第几条刻线（整毫米时就是零线）
const VHIT = D_MM + VK * 0.9; // 与它对齐的主尺刻线（mm）
const MAX_DEG = 30, SMALL = 5, NMIN = 30;
const DX = 0.003; // 眼睛判断「球到没到标记」的位置误差约 3 mm
const REACT = 0.03; // 手指按表动作本身的随机误差约 0.03 s
const F4PI2 = 4 * Math.PI * Math.PI;
const BALLS = {
  steel: { name: '钢球', ch: '钢', m: 32.9, fill: '#B8C0CF' },
  alu: { name: '铝球', ch: '铝', m: 11.3, fill: '#E8EBF0' },
} as const; // 两个球直径都是 2.00 cm，钢 7.85 g/cm³、铝 2.70 g/cm³
type Ball = keyof typeof BALLS;
const PLANETS = { earth: { name: '地球', g: 9.8 }, moon: { name: '月球', g: 1.6 }, mars: { name: '火星', g: 3.7 }, jupiter: { name: '木星', g: 24.8 } } as const;
type Planet = keyof typeof PLANETS;
type Way = 'ok' | 'noR' | 'top' | 'more';
type Spd = '1' | '5' | '20';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Talk = { text: ReactNode; mood: Mood };

type Sim = {
  phase: 'rest' | 'held' | 'swing' | 'done';
  th: number; om: number; t: number; th0: number; // 摆角、角速度、仿真时间、释放角
  tStart: number | null; t0: number; dir: number; count: number; said: number; sig: number; // 按表时刻（含误差）、真实起点、计数方向、实际全振动次数、嘴里数到几、判断误差
  doneT: number; trace: [number, number][]; lastS: number;
};
const fresh = (): Sim => ({ phase: 'rest', th: 0, om: 0, t: 0, th0: 0, tStart: null, t0: 0, dir: 0, count: 0, said: 0, sig: 0, doneT: 0, trace: [], lastS: -1 });
type Cfg = { g: number; L: number; l: number; N: number; way: Way; speed: number; T0: number; ball: Ball; planet: Planet };
type Result = { t: number; tTrue: number; N: number; count: number; A: number; way: Way; l: number; ball: Ball; planet: Planet; sig: number; recorded: boolean };
type Rec = { l: number; Lrec: number; A: number; N: number; t: number; T: number; g: number; way: Way; ball: Ball; planet: Planet; ok: boolean; why: string };
type Fit = { k: number; b: number; g: number; nL: number };

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const f1 = (v: number) => v.toFixed(1), f2 = (v: number) => v.toFixed(2), f3 = (v: number) => v.toFixed(3);
const cm = (m: number, d = 1) => (m * 100).toFixed(d);
const pct = (a: number, b: number) => `${((Math.abs(a - b) / b) * 100).toFixed(1)}%`;
const ease = (x: number) => 1 - (1 - x) * (1 - x);
const gauss = () => {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
/** 大摆角时的真实周期与 2π√(L/g) 之比：1 / AGM(1, cos(θ/2))。 */
const ratio = (d: number) => {
  let a = 1, b = Math.cos(rad(d) / 2);
  for (let i = 0; i < 12; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  return 1 / a;
};
const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
const niceUp = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)); return (NICE.find((x) => x * p >= v - 1e-9) ?? 10) * p; };
const isNice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v) + 1e-9); return [1, 2, 2.5, 5].includes(Math.round((v / p) * 1000) / 1000); };
const tickStep = (max: number) => [5, 4, 3, 2].map((n) => max / n).find(isNice) ?? max / 2;

/** 四阶龙格-库塔走一小步：θ'' = −(g/L)·sinθ（不做小角度近似，所以大摆角的周期偏大是算出来的）。 */
function rk4(s: Sim, k: number, h: number) {
  const f = (x: number) => -k * Math.sin(x);
  const a1 = s.om, b1 = f(s.th);
  const a2 = s.om + 0.5 * h * b1, b2 = f(s.th + 0.5 * h * a1);
  const a3 = s.om + 0.5 * h * b2, b3 = f(s.th + 0.5 * h * a2);
  const a4 = s.om + h * b3, b4 = f(s.th + h * a3);
  s.th += (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4);
  s.om += (h / 6) * (b1 + 2 * b2 + 2 * b3 + b4);
  s.t += h;
}

/** 球经过参考位置（最低点或最高点）：第一次按下秒表，之后同方向每经过一次数一次，数满 N 就停表。按表时刻带有判断误差。 */
function hit(s: Sim, c: Cfg, tc: number, dir: number, sj: number, A: number): Result | null {
  const sig = Math.hypot(sj, REACT);
  const err = () => clamp(gauss(), -2.5, 2.5) * sig;
  if (s.tStart === null) {
    s.t0 = tc; s.tStart = tc + err(); s.dir = dir; s.count = 0; s.said = c.way === 'more' ? 1 : 0; s.sig = sig;
    sfx.tap();
    return null;
  }
  if (dir !== s.dir) return null;
  s.count++; s.said++;
  if (s.said < c.N) { sfx.tick(0.25 + (0.5 * s.said) / c.N); return null; }
  s.phase = 'done';
  const stop = tc + err();
  return { t: Math.round((stop - s.tStart) * 100) / 100, tTrue: tc - s.t0, N: c.N, count: s.count, A, way: c.way, l: c.l, ball: c.ball, planet: c.planet, sig, recorded: false };
}

/** 最小二乘拟合 T² = kL + b，g = 4π²/k。至少要两个不同的摆长。 */
function fitLine(pts: { L: number; T2: number }[]): Fit | null {
  const nL = new Set(pts.map((p) => p.L.toFixed(4))).size;
  if (nL < 2) return null;
  const mx = pts.reduce((a, p) => a + p.L, 0) / pts.length, my = pts.reduce((a, p) => a + p.T2, 0) / pts.length;
  const sxx = pts.reduce((a, p) => a + (p.L - mx) ** 2, 0), sxy = pts.reduce((a, p) => a + (p.L - mx) * (p.T2 - my), 0);
  const k = sxy / sxx;
  if (!(k > 0)) return null;
  return { k, b: my - k * mx, g: F4PI2 / k, nL };
}

export default function Pendulum() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>(fresh());
  const [, force] = useState(0);
  const [l, setL] = useState(0.99); // 摆线长（m）：默认 99.0 cm，加上半径 1.00 cm，摆长正好 100.00 cm（和页面下方练一练是同一组数）
  const [a0, setA0] = useState(4);
  const [N, setN] = useState(30);
  const [ball, setBall] = useState<Ball>('steel');
  const [planet, setPlanet] = useState<Planet>('earth');
  const [way, setWay] = useState<Way>('ok');
  const [speed, setSpeed] = useState<Spd>('5');
  const [act, setAct] = useState(false);
  const [measured, setMeasured] = useState(false);
  const [meas, setMeas] = useState<number | null>(null); // 游标卡尺合拢的动画进度
  const [result, setResult] = useState<Result | null>(null);
  const [log, setLog] = useState<Rec[]>([]);
  const [note, setNote] = useState<Talk | null>(null);
  const { tasks, complete } = useTasks('pendulum', [
    '规范测一组：L = l + d/2，摆角小于 5°，从最低点计时，数 30 次以上',
    '摆长不变，只换一个质量不同的摆球再测，比较两次周期',
    '改变摆长测 4 个以上，用 T²–L 图像的斜率求出 g',
    '算出练一练里的答案',
  ]);

  const g = PLANETS[planet].g;
  const Ltrue = l + R; // 真实摆长：悬点到球心（记录时若选了「忘加半径」则只记线长）
  const T0 = 2 * Math.PI * Math.sqrt(Ltrue / g);
  const cfg = useRef<Cfg>({ g, L: Ltrue, l, N, way, speed: Number(speed), T0, ball, planet });
  cfg.current = { g, L: Ltrue, l, N, way, speed: Number(speed), T0, ball, planet };

  useRaf(act || meas !== null, (dt) => {
    if (meas !== null) {
      const p = meas + dt / 1.3;
      if (p >= 1) { setMeas(null); setMeasured(true); sfx.ding(); } else setMeas(p);
    }
    const s = sim.current, c = cfg.current;
    if (s.phase !== 'swing' && s.phase !== 'done') return;
    const total = dt * c.speed, n = Math.max(1, Math.ceil(total / 0.002)), h = total / n, k = c.g / c.L;
    const A = Math.round(Math.abs(deg(s.th0)));
    let res: Result | null = null;
    for (let i = 0; i < n; i++) {
      const th1 = s.th, om1 = s.om, t1 = s.t;
      rk4(s, k, h);
      if (s.t - s.lastS >= c.T0 / 60) { s.trace.push([s.t, 100 * c.L * Math.sin(s.th)]); s.lastS = s.t; }
      if (s.phase !== 'swing' || t1 < 0.6 * c.T0) continue; // 先让球摆稳再计时
      if (c.way !== 'top') {
        if ((th1 < 0 && s.th >= 0) || (th1 > 0 && s.th <= 0)) {
          const tc = t1 + h * (th1 / (th1 - s.th));
          res = hit(s, c, tc, s.om > 0 ? 1 : -1, DX / Math.max(1e-4, c.L * Math.abs(s.om)), A) ?? res;
        }
      } else if (om1 * s.om < 0) {
        const tc = t1 + h * (om1 / (om1 - s.om));
        res = hit(s, c, tc, s.th > 0 ? 1 : -1, Math.sqrt((2 * DX) / (c.g * Math.max(1e-4, Math.abs(Math.sin(s.th))))), A) ?? res;
      }
    }
    while (s.trace.length && s.trace[0][0] < s.t - 2.5 * c.T0) s.trace.shift();
    if (res) { setResult(res); sfx.ding(); }
    if (s.phase === 'done') {
      s.doneT += dt;
      if (s.doneT > 8) { sim.current = { ...fresh(), trace: s.trace, th0: s.th0 }; setAct(false); } // 停表后过一会儿，用手扶住摆球
    }
    force((x) => x + 1);
  });

  const halt = () => { sim.current = fresh(); setAct(false); force((x) => x + 1); };
  const reset = () => { halt(); setResult(null); setNote(null); };
  const release = (th0: number) => {
    sim.current = { ...fresh(), phase: 'swing', th: th0, th0 };
    setA0(Math.round(Math.abs(deg(th0))));
    setResult(null);
    setNote(null);
    sfx.whoosh();
    setAct(true);
  };
  const grab = (e: React.PointerEvent) => {
    if (meas !== null) return;
    sfx.tap();
    sim.current = { ...fresh(), phase: 'held', th: sim.current.th };
    setAct(false);
    setNote(null);
    startDrag(
      e,
      (ev) => {
        const p = svgPoint(svg.current, ev.clientX, ev.clientY);
        const a = clamp(Math.round(deg(Math.atan2(p.x - PV.x, Math.max(1, p.y - PV.y)))), -MAX_DEG, MAX_DEG);
        sim.current.th = rad(a);
        force((x) => x + 1);
      },
      () => {
        const a = Math.round(deg(sim.current.th));
        if (Math.abs(a) >= 1) release(rad(a));
        else halt();
      },
    );
  };
  const startMeasure = () => {
    if (meas !== null) return;
    sfx.tap();
    halt();
    setNote(null);
    setMeas(0);
  };
  const changeL = (v: number) => { setL(v); reset(); };
  const changeN = (v: number) => { setN(v); reset(); };
  const changeWay = (v: Way) => { setWay(v); if (v === 'more' && N < 2) setN(2); reset(); };
  const changeBall = (v: Ball) => { setBall(v); setMeasured(false); reset(); };
  const changePlanet = (v: Planet) => { setPlanet(v); reset(); };

  // ---------- 数据处理 ----------
  const recsP = log.filter((q) => q.planet === planet);
  const ptsA = recsP.filter((q) => q.ok);
  const ptsB = recsP.filter((q) => q.way === 'noR' && q.A <= SMALL && q.N >= NMIN);
  const fitA = fitLine(ptsA.map((q) => ({ L: q.Lrec, T2: q.T * q.T })));
  const fitB = fitLine(ptsB.map((q) => ({ L: q.Lrec, T2: q.T * q.T })));
  const nLA = new Set(ptsA.map((q) => q.l)).size;

  const record = () => {
    const r = result;
    if (!r || r.recorded) return;
    if (r.way !== 'noR' && !measured) { sfx.fail(); setNote({ mood: 'oops', text: <>还没测小球直径，摆长 L = l + d/2 算不出来。先点「测直径」，再记录这组数据。</> }); return; }
    const gRef = PLANETS[r.planet].g, Lt = r.l + R, Lr = r.way === 'noR' ? r.l : Lt;
    const T = r.t / r.N, gm = (F4PI2 * Lr) / (T * T), T0r = 2 * Math.PI * Math.sqrt(Lt / gRef);
    let ok = true, why = '';
    if (r.A > SMALL) { ok = false; why = `摆角 ${r.A}° 大于 5°，周期偏大`; }
    else if (r.way === 'noR') { ok = false; why = '摆长没有加上小球半径'; }
    else if (r.way === 'top') { ok = false; why = '从最高点开始计时，误差大'; }
    else if (r.way === 'more') { ok = false; why = `多数了 1 次（实际 ${r.count} 次）`; }
    else if (r.N < NMIN) { ok = false; why = `只数了 ${r.N} 次，误差大`; }
    const rec: Rec = { l: r.l, Lrec: Lr, A: r.A, N: r.N, t: r.t, T, g: gm, way: r.way, ball: r.ball, planet: r.planet, ok, why };
    const all = [...log, rec].slice(-40);
    setLog(all);
    setResult({ ...r, recorded: true });
    sfx.tap();
    if (!ok) {
      sfx.fail();
      if (r.A > SMALL) {
        setNote({ mood: 'oops', text: <>摆角 {r.A}°：T = {f3(T)} s，比 2π√(L/g) = {f3(T0r)} s 大 {pct(T, T0r)}，所以 g = {f2(gm)} m/s² 偏小 {pct(gm, gRef)}。摆角越大偏差越大，规范实验要求摆角<b>小于 5°</b>。</> });
      } else if (r.way === 'noR') {
        const fb = fitLine(all.filter((q) => q.way === 'noR' && q.A <= SMALL && q.N >= NMIN && q.planet === r.planet).map((q) => ({ L: q.Lrec, T2: q.T * q.T })));
        setNote(fb
          ? { mood: 'wow', text: <>「忘加半径」已测了 {fb.nL} 个摆长：每组单独算的 g 都偏小（这组 {f2(gm)} m/s²），可它们在 T²–L 图上连成的橙线，斜率 k = {f3(fb.k)} s²/m，g = 4π²/k = <b>{f2(fb.g)} m/s²</b>，照样准！因为 T² = (4π²/g)(l + r)：漏掉 r 只让直线平移、<b>不过原点</b>，斜率不变。</> }
          : { mood: 'oops', text: <>这组只用线长 l = {cm(r.l)} cm 当摆长，少了半径 {R_CM.toFixed(2)} cm，算出 g = {f2(gm)} m/s²，比 {gRef} 小 {pct(gm, gRef)}。用同样的错误做法再换一个摆长测一组，看看 T²–L 图会怎样。</> });
      } else if (r.way === 'top') {
        const v = Math.sqrt(2 * gRef * Lt * (1 - Math.cos(rad(r.A))));
        setNote({ mood: 'oops', text: <>从最高点计时：秒表读数 {f2(r.t)} s，而 {r.count} 个周期的真实时间是 {f2(r.tTrue)} s，差了 {f2(Math.abs(r.t - r.tTrue))} s，g = {f2(gm)} m/s²。最高点附近球几乎不动，「到顶」的时刻看不准；在最低点计时，误差一般只有 ±{f2(Math.hypot(DX / v, REACT))} s。</> });
      } else if (r.way === 'more') {
        setNote({ mood: 'oops', text: <>数到 {r.N} 时实际只完成了 {r.count} 次全振动：T = {f2(r.t)}/{r.N} = {f3(T)} s 偏小，g = {f2(gm)} m/s²，比 {gRef} 大了 {pct(gm, gRef)}——把 {r.count} 次当成 {r.N} 次，g 就大到 ({r.N}/{r.count})² ≈ {((r.N / r.count) ** 2).toFixed(3)} 倍。按下秒表时应数「0」。</> });
      } else {
        setNote({ mood: 'oops', text: <>只数了 {r.N} 次：按表误差约 ±{f2(r.sig * Math.SQRT2)} s 全落在这 {r.N} 个周期上，T 的误差约 ±{f3((r.sig * Math.SQRT2) / r.N)} s，这次 g = {f2(gm)} m/s²。数 30~50 次，误差就被摊到 1/30~1/50。</> });
      }
      return;
    }
    sfx.ding();
    complete(0);
    const twin = all.find((q) => q !== rec && q.ok && q.planet === rec.planet && Math.abs(q.l - rec.l) < 1e-9 && q.ball !== rec.ball);
    if (twin) complete(1);
    const f = fitLine(all.filter((q) => q.ok && q.planet === rec.planet).map((q) => ({ L: q.Lrec, T2: q.T * q.T })));
    if (f && f.nL >= 4 && Math.abs(f.g - gRef) / gRef < 0.02) complete(2);
    if (twin) setNote({ mood: 'wow', text: <>{BALLS[twin.ball].name} {BALLS[twin.ball].m} g：T = {f3(twin.T)} s；{BALLS[rec.ball].name} {BALLS[rec.ball].m} g：T = {f3(T)} s，只差 {pct(T, twin.T)}，在测量误差之内。<b>单摆的周期与摆球质量无关</b>：重的球受的重力大，惯性也大，加速度一样。</> });
    else if (f && f.nL >= 4) setNote({ mood: 'wow', text: <>{f.nL} 个摆长的数据点几乎落在一条过原点的直线上（截距 {f3(f.b)} s²）。斜率 k = {f3(f.k)} s²/m，由 T² = (4π²/g)·L 得 g = 4π²/k = <b>{f2(f.g)} m/s²</b>，和{PLANETS[rec.planet].name}的 {gRef} m/s² 只差 {pct(f.g, gRef)}。</> });
    else if (f) setNote({ mood: 'happy', text: <>记下了第 {all.filter((q) => q.ok).length} 组。已有 {f.nL} 个摆长，T² 随 L 增大而增大，点开始连成直线了。再换几个摆线长测（至少 4 个），直线才可靠。</> });
    else setNote({ mood: 'happy', text: <>记下了：L = {f3(Lr)} m，T = {f3(T)} s，代入 g = 4π²L/T² = <b>{f2(gm)} m/s²</b>（{PLANETS[rec.planet].name}的真实值 {gRef}）。只靠一组数据不可靠，改变摆线长 l 再测几组。</> });
  };

  // ---------- 画面几何 ----------
  const s = sim.current;
  const Lp = Ltrue * PX;
  const held = s.phase === 'held', moving = s.phase === 'swing' || s.phase === 'done', resting = s.phase === 'rest';
  const th = s.th, ad = Math.abs(deg(th));
  const bx = PV.x + Lp * Math.sin(th), by = PV.y + Lp * Math.cos(th);
  const restY = PV.y + Lp;
  const ampA = held ? Math.abs(th) : moving ? Math.abs(s.th0) : rad(a0); // 振幅（弧度）
  const vmax = Math.sqrt(2 * g * Ltrue * (1 - Math.cos(Math.max(ampA, rad(0.5)))));
  const winLow = (2 * DX) / vmax; // 球掠过标记 ±3 mm 用的时间
  const winTop = 2 * Math.sqrt((2 * DX) / (g * Math.sin(Math.max(ampA, rad(0.5))))); // 最高点附近 3 mm 内停留的时间
  const mKg = BALLS[ball].m / 1000;
  const Ep = held || moving ? mKg * g * Ltrue * (1 - Math.cos(th)) : 0;
  const Ek = moving ? 0.5 * mKg * (Ltrue * s.om) ** 2 : 0;
  const Etot = held || moving ? mKg * g * Ltrue * (1 - Math.cos(held ? th : s.th0)) : 0;
  const watch = result ? result.t : s.phase === 'swing' && s.tStart !== null ? Math.max(0, s.t - s.tStart) : 0;
  const said = result ? result.N : s.said;

  const guide = (): Talk => {
    const pn = PLANETS[planet].name;
    if (meas !== null) return { mood: 'think', text: <>游标卡尺的外测量爪慢慢合拢，轻轻夹住小球。读数：先读游标<b>零线左边</b>主尺上的整毫米数，再看游标上第几条刻线和主尺刻线对齐，乘以精度 0.1 mm。</> };
    if (held) {
      const d = Math.round(ad);
      return d > SMALL
        ? { mood: 'oops', text: <>现在拉开了 {d}°，超过 5°！摆角大时回复力不再与位移成正比，单摆不再做简谐运动，周期比 2π√(L/g) 大（{d}° 时约大 {((ratio(d) - 1) * 100).toFixed(2)}%）。想看这个误差就松手；规范实验要拖回绿色扇形里。</> }
        : { mood: 'happy', text: <>摆角 {d}°，在 5° 以内（绿色扇形）。松手后让小球在<b>竖直平面内</b>摆动，不要让它画圈变成圆锥摆。</> };
    }
    if (s.phase === 'swing' && s.tStart === null) return way === 'top'
      ? { mood: 'think', text: <>让球先摆稳。这次等球到<b>最高点</b>时按下秒表……看左下的放大图：两端的频闪点挤在一起，球在最高点附近几乎不动，什么时候「到顶」很难看准。</> }
      : { mood: 'think', text: <>让球先摆一两下，稳定后再计时。等球经过<b>最低点</b>（红色计时标记）时按下秒表，同时数「{way === 'more' ? '1' : '0'}」{way === 'more' ? '——正确的做法应该数「0」' : ''}。</> };
    if (s.phase === 'swing') {
      const tNow = Math.max(0, s.t - (s.tStart ?? 0));
      if (way === 'top') return { mood: 'oops', text: <>已数 {s.said} 次，秒表 {f2(tNow)} s。最高点附近 ±3 mm 内球要停留约 {sec(winTop)} s，按早按晚都有可能；在最低点掠过同样的距离只要 {sec(winLow)} s——判断误差大了约 {(winTop / winLow).toFixed(0)} 倍。</> };
      if (way === 'more') return { mood: 'oops', text: <>嘴里已经数到 {s.said}，可球实际只完成了 <b>{s.count}</b> 次全振动——按表时数「1」，一开始就多数了 1 次。看停表后会算出什么。</> };
      return { mood: 'happy', text: <>已数 <b>{s.said}</b> / {N} 次，秒表 {f2(tNow)} s。球每<b>从同一方向</b>经过标记一次，就完成 1 次全振动。最低点速度最大（约 {f2(vmax)} m/s），掠过标记 ±3 mm 只用 {sec(winLow)} s，所以在这里按表最准。</> };
    }
    if (result && !result.recorded) {
      const r = result, gRef = PLANETS[r.planet].g, Lt = r.l + R, Lr = r.way === 'noR' ? r.l : Lt, T = r.t / r.N, gm = (F4PI2 * Lr) / (T * T);
      const head = <>秒表停在 t = <b>{f2(r.t)} s</b>：T = t/N = {f2(r.t)}/{r.N} = <b>{f3(T)} s</b>，g = 4π²L/T² = 4π² × {f3(Lr)}/{f3(T)}² = <b>{f2(gm)} m/s²</b>。</>;
      if (r.way === 'more') return { mood: 'oops', text: <>{head}比 {gRef} 大了 {pct(gm, gRef)}！按表时就数了「1」，数到 {r.N} 时其实只完成了 {r.count} 次全振动。点「记录这组数据」看它在表里的样子。</> };
      if (r.way === 'top') return { mood: 'oops', text: <>{head}这次读数与 {r.count} 个周期的真实时间 {f2(r.tTrue)} s 差了 {f2(Math.abs(r.t - r.tTrue))} s。点「记录这组数据」。</> };
      if (r.A > SMALL) return { mood: 'oops', text: <>{head}摆角 {r.A}° 时 T 比 2π√(L/g) = {f3(2 * Math.PI * Math.sqrt(Lt / gRef))} s 偏大，g 就偏小了 {pct(gm, gRef)}。点「记录这组数据」。</> };
      if (r.way === 'noR') return { mood: 'think', text: <>{head}这里的 L 只用了线长 {cm(r.l)} cm，少了半径 {R_CM.toFixed(2)} cm，g 比 {gRef} 小 {pct(gm, gRef)}。先记下来，后面看图像会怎样。</> };
      if (r.N < NMIN) return { mood: 'think', text: <>{head}只数了 {r.N} 次，按表误差约 ±{f2(r.sig * Math.SQRT2)} s 全摊在 {r.N} 个周期上。点「记录这组数据」。</> };
      return { mood: 'wow', text: <>{head}和{PLANETS[r.planet].name}的 g = {gRef} m/s² 只差 {pct(gm, gRef)}。点「记录这组数据」把它记进表格。</> };
    }
    const tip = way === 'noR' ? '（错误示范：摆长只记线长 l。）' : way === 'top' ? '（错误示范：等球到最高点时才按表。）' : way === 'more' ? '（错误示范：按下秒表的同时数「1」。）' : '';
    if (!measured && way !== 'noR') return { mood: 'happy', text: <>{tip}目标：用单摆测出{pn}上的重力加速度 g。<b>第一步，测摆长</b>：米尺量得摆线长 l = {cm(l)} cm（悬点到小球上端）。摆长要量到<b>球心</b>，L = l + d/2，所以还要用游标卡尺测小球直径 d——点「测直径」。</> };
    if (log.length === 0) return { mood: 'happy', text: <>{tip}{way === 'noR' ? <>这次故意把摆长记成线长 l = <b>{cm(l)} cm</b>，没加半径。</> : <>摆长 L = l + d/2 = {cm(l)} cm + {R_CM.toFixed(2)} cm = <b>{cm(Ltrue, 2)} cm</b>。</>}第二步：把球拉开<b>不超过 5°</b>（绿色扇形内）松手；球经过最低点时按表并数「0」，数 {N} 次全振动后停表。点「拉开 {a0}° 释放」，或直接拖动小球。</> };
    if (fitA && fitA.nL >= 4) return { mood: 'wow', text: <>{tip}T²–L 图：{ptsA.length} 个有效点几乎在一条直线上，斜率 k = {f3(fitA.k)} s²/m，g = 4π²/k = <b>{f2(fitA.g)} m/s²</b>。{fitB ? <>橙色「忘加半径」直线的斜率 {f3(fitB.k)}、g = {f2(fitB.g)} m/s²，与蓝线平行，只是不过原点（与 L 轴交于 {f1((-fitB.b / fitB.k) * 100)} cm ≈ −r）。</> : '也可以选「摆长忘加半径」测几组，看图线会怎样。'}</> };
    return { mood: 'think', text: <>{tip}表里有 {ptsA.length} 组有效数据，测过 {nLA} 个摆长。{nLA < 4 ? '改变摆线长 l 再测（至少 4 个不同的摆长），T²–L 图才能连成可靠的直线。' : ''}{!tasks[1].done ? '也可以保持 l 不变，换个摆球再测一组。' : ''}</> };
  };
  const summary: Talk | null = tasks[0].done && tasks[1].done && tasks[2].done && !note && resting && (!result || result.recorded) && fitA
    ? { mood: 'wow', text: <>结论：小角度下单摆周期 <b>T = 2π√(L/g)</b>，与摆长的平方根成正比，与摆球质量、振幅无关；T²–L 图是过原点的直线，斜率 k = 4π²/g，本次测得 g = <b>{f2(fitA.g)} m/s²</b>。要点：摆长量到球心，摆角小于 5°，从最低点开始计时，数 30~50 次全振动。</> }
    : null;
  const talk = note ?? summary ?? guide();

  // ---------- 摆的部件 ----------
  const sector = (a: number, r: number) => `M${PV.x} ${PV.y}L${PV.x - r * Math.sin(a)} ${PV.y + r * Math.cos(a)}A${r} ${r} 0 0 0 ${PV.x + r * Math.sin(a)} ${PV.y + r * Math.cos(a)}Z`;
  const ghostA = rad(a0);
  const apparatus = (
    <g>
      {/* 铁架台：竖杆、底座、横杆、十字夹 */}
      <rect x="10" y="12" width="7" height="298" rx="2" fill={METAL} stroke={INK} strokeWidth="2" />
      <rect x="4" y="306" width="34" height="9" rx="2" fill={METAL} stroke={INK} strokeWidth="2" />
      <rect x="12" y="14" width="318" height="10" rx="3" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x="6" y="9" width="15" height="19" rx="2" fill={GREY} stroke={INK} strokeWidth="2" />
      {/* 铁夹：两片夹住摆线上端，悬点固定不动（不能把线缠在横杆上） */}
      <rect x={PV.x - 10} y="22" width="8" height={PV.y - 22} rx="1.5" fill={GREY} stroke={INK} strokeWidth="2" />
      <rect x={PV.x + 2} y="22" width="8" height={PV.y - 22} rx="1.5" fill={GREY} stroke={INK} strokeWidth="2" />
      <text x={PV.x + 16} y="38" fontSize="11" fill={GREY}>铁夹</text>
      {/* 5° 以内：绿色扇形 */}
      <path d={sector(rad(SMALL), Lp)} fill={GREEN} opacity="0.16" />
      <path d={sector(rad(SMALL), Lp)} fill="none" stroke={GREEN} strokeWidth="1.5" strokeDasharray="4 4" />
      {/* 平衡位置与计时标记 */}
      <line x1={PV.x} y1={PV.y} x2={PV.x} y2={restY + RB + 6} stroke={INK} strokeWidth="1.2" strokeDasharray="5 5" opacity="0.45" />
      <path d={`M${PV.x} ${restY + RB + 2}l-5 8h10z`} fill={RED} stroke={INK} strokeWidth="1" />
      <text x={PV.x + 10} y={restY + RB + 11} fontSize="11" fill={RED} fontWeight="700">{way === 'top' ? '平衡位置' : '计时标记（平衡位置）'}</text>
      {way === 'top' && moving && [-1, 1].map((sd) => {
        const a = sd * Math.abs(s.th0);
        return <line key={sd} x1={PV.x + (Lp - 18) * Math.sin(a)} y1={PV.y + (Lp - 18) * Math.cos(a)} x2={PV.x + (Lp + 18) * Math.sin(a)} y2={PV.y + (Lp + 18) * Math.cos(a)} stroke={RED} strokeWidth="2.5" strokeDasharray="4 3" />;
      })}
      {/* 测量：线长 l 到球的上端，摆长 L 到球心 */}
      {resting && (
        <g>
          <g stroke={ORANGE} strokeWidth="2">
            <line x1={PV.x - 20} y1={PV.y} x2={PV.x - 20} y2={restY - RB} />
            <line x1={PV.x - 24} y1={PV.y} x2={PV.x - 16} y2={PV.y} />
            <line x1={PV.x - 24} y1={restY - RB} x2={PV.x - 16} y2={restY - RB} />
          </g>
          <g stroke={BLUE} strokeWidth="2">
            <line x1={PV.x - 34} y1={PV.y} x2={PV.x - 34} y2={restY} />
            <line x1={PV.x - 38} y1={PV.y} x2={PV.x - 30} y2={PV.y} />
            <line x1={PV.x - 38} y1={restY} x2={PV.x - 30} y2={restY} />
            <line x1={PV.x - 30} y1={restY} x2={PV.x - RB} y2={restY} strokeDasharray="3 3" strokeWidth="1.5" />
          </g>
          <text x={PV.x - 15} y={(PV.y + restY - RB) / 2 + 5} fontSize="13" fontWeight="700" fill={ORANGE}>l</text>
          <text x={PV.x - 31} y={(PV.y + restY) / 2 + 5} fontSize="13" fontWeight="700" fill={BLUE}>L</text>
        </g>
      )}
      {/* 释放位置的虚影 */}
      {resting && meas === null && (
        <g opacity="0.5" pointerEvents="none">
          <line x1={PV.x} y1={PV.y} x2={PV.x + (Lp - RB) * Math.sin(ghostA)} y2={PV.y + (Lp - RB) * Math.cos(ghostA)} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
          <circle cx={PV.x + Lp * Math.sin(ghostA)} cy={PV.y + Lp * Math.cos(ghostA)} r={RB} fill="none" stroke={a0 > SMALL ? RED : BLUE} strokeWidth="2" strokeDasharray="4 3" />
        </g>
      )}
      {/* 摆角 */}
      {(held || moving) && ad > 0.4 && (
        <g>
          <path d={`M${PV.x} ${PV.y + 46}A46 46 0 0 ${th > 0 ? 0 : 1} ${PV.x + 46 * Math.sin(th)} ${PV.y + 46 * Math.cos(th)}`} fill="none" stroke={VIOLET} strokeWidth="2.5" />
          <text x={PV.x + 30} y={PV.y + 26} fontSize="13" fontWeight="700" fill={ad > SMALL + 0.05 ? RED : VIOLET}>θ = {held ? Math.round(ad) : f1(ad)}°</text>
        </g>
      )}
      {/* 摆线和小球 */}
      <line x1={PV.x} y1={PV.y} x2={PV.x + (Lp - RB) * Math.sin(th)} y2={PV.y + (Lp - RB) * Math.cos(th)} stroke={INK} strokeWidth="1.8" />
      <circle cx={PV.x} cy={PV.y} r="2.5" fill={INK} />
      <g className="handle" onPointerDown={grab}>
        <circle cx={bx} cy={by} r={RB + 15} fill="transparent" />
        <circle cx={bx} cy={by} r={RB} fill={BALLS[ball].fill} stroke={INK} strokeWidth="2.5" />
        <circle cx={bx - 3.5} cy={by - 3.5} r="2.5" fill="#fff" opacity="0.8" pointerEvents="none" />
        <text x={bx + 1} y={by + 4.5} fontSize="11" textAnchor="middle" fontWeight="700" pointerEvents="none">{BALLS[ball].ch}</text>
        {resting && measured && log.length === 0 && !result && <circle cx={bx} cy={by} r={RB + 6} fill="none" stroke={BLUE} strokeWidth="3" className="hint-ring" />}
      </g>
      {/* 摆长卡片：先量线长，再测直径，摆长 = 线长 + 半径 */}
      <g transform="translate(22 38)">
        <rect width="112" height="82" rx="5" fill="#fff" stroke={INK} strokeWidth="2" />
        <text x="8" y="16" fontSize="11" fill={GREY}>长度</text>
        <text x="104" y="16" fontSize="11" textAnchor="end" fill={GREY}>cm</text>
        <line x1="6" x2="106" y1="22" y2="22" stroke={INK} strokeOpacity="0.25" />
        <text x="8" y="39" fontSize="12" fontWeight="700" fill={ORANGE}>线长 l</text>
        <text x="104" y="39" fontSize="12" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{cm(l)}</text>
        <text x="8" y="57" fontSize="12" fill={GREY}>直径 d</text>
        <text x="104" y="57" fontSize="12" textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={measured ? INK : GREY}>{measured ? (D_MM / 10).toFixed(2) : '未测'}</text>
        <text x="8" y="75" fontSize="12" fontWeight="700" fill={BLUE}>摆长 L</text>
        <text x="104" y="75" fontSize="12" textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={way === 'noR' ? RED : INK}>{way === 'noR' ? cm(l) : measured ? cm(Ltrue, 2) : '?'}</text>
      </g>
    </g>
  );

  // ---------- 左下：游标卡尺 / 最低点放大 ----------
  const BX = { x: 22, y: 322, w: 314, h: 130 };
  const jaw = meas !== null ? 33 - (33 - D_MM) * ease(meas) : measured ? D_MM : 33; // 游标零线对着主尺的读数（mm）
  const BALL_PX = (D_MM * 1.7) / 2; // 小示意图里小球的半径：外测量爪每毫米画 1.7 px
  const SX = BX.x + 98, MM = 15, M0 = 17; // 读数条：主尺 17 mm 在 SX，每毫米 15 px
  const mmX = (v: number) => SX + (v - M0) * MM;
  const caliper = (
    <g>
      <rect x={BX.x} y={BX.y} width={BX.w} height={BX.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={BX.x + 10} y={BX.y + 17} fontSize="12" fontWeight="700">游标卡尺测直径 d（10 分度，精度 0.1 mm）</text>
      {/* 小示意：外测量爪夹住小球 */}
      <g>
        <rect x={BX.x + 8} y={BX.y + 30} width="80" height="7" rx="1.5" fill={METAL} stroke={INK} strokeWidth="1.5" />
        <rect x={BX.x + 8} y={BX.y + 37} width="6" height="52" fill={METAL} stroke={INK} strokeWidth="1.5" />
        <circle cx={BX.x + 14 + BALL_PX} cy={BX.y + 64} r={BALL_PX} fill={BALLS[ball].fill} stroke={INK} strokeWidth="2" />
        <rect x={BX.x + 14 + jaw * 1.7} y={BX.y + 26} width="6" height="63" fill={METAL} stroke={INK} strokeWidth="1.5" />
        <text x={BX.x + 10} y={BX.y + 106} fontSize="11" fill={GREY}>外测量爪</text>
        <text x={BX.x + 10} y={BX.y + 121} fontSize="11" fill={GREY}>夹住小球</text>
      </g>
      {/* 放大的读数条：上面主尺，下面游标 */}
      <clipPath id="pendulum-cal"><rect x={SX - 8} y={BX.y + 24} width={BX.x + BX.w - SX} height="64" /></clipPath>
      <g clipPath="url(#pendulum-cal)">
        <rect x={SX - 8} y={BX.y + 26} width={BX.x + BX.w - SX} height="30" fill="#F4F1EA" stroke={INK} strokeWidth="1.5" />
        {Array.from({ length: 16 }, (_, i) => {
          const v = M0 + i, x = mmX(v), big = v % 10 === 0, mid = v % 5 === 0;
          return (
            <g key={v}>
              <line x1={x} y1={BX.y + 56} x2={x} y2={BX.y + 56 - (big ? 14 : mid ? 10 : 6)} stroke={v === VHIT && measured && meas === null ? RED : INK} strokeWidth={big ? 1.8 : 1.2} />
              {big && <text x={x} y={BX.y + 39} fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{v / 10}</text>}
            </g>
          );
        })}
        <rect x={mmX(jaw) - 8} y={BX.y + 56} width={9.5 * MM + 16} height="30" fill="#E3E8F2" stroke={INK} strokeWidth="1.5" />
        {Array.from({ length: 11 }, (_, i) => {
          const x = mmX(jaw + i * 0.9), hit = i === VK && measured && meas === null;
          return (
            <g key={i}>
              <line x1={x} y1={BX.y + 56} x2={x} y2={BX.y + 56 + (i % 5 === 0 ? 11 : 7)} stroke={hit ? RED : INK} strokeWidth={hit ? 2 : 1.2} />
              {i % 5 === 0 && <text x={x} y={BX.y + 79} fontSize="11" textAnchor="middle" fontFamily="var(--num)">{i}</text>}
            </g>
          );
        })}
      </g>
      <text x={BX.x + BX.w - 8} y={BX.y + 50} fontSize="11" textAnchor="end" fill={GREY}>cm</text>
      {measured && meas === null ? (
        <>
          <text x={SX - 8} y={BX.y + 104} fontSize="12">
            {VK === 0
              ? <>游标<b>零线</b>正对主尺 <tspan fontFamily="var(--num)" fontWeight="700">{Math.floor(D_MM)} mm</tspan> 刻线，小数部分是 0</>
              : <>主尺 <tspan fontFamily="var(--num)" fontWeight="700">{Math.floor(D_MM)} mm</tspan> + 游标第 <tspan fill={RED} fontWeight="700">{VK}</tspan> 格 × 0.1 mm</>}
          </text>
          <text x={SX - 8} y={BX.y + 121} fontSize="12" fontWeight="700" fill={BLUE}>d = {D_MM.toFixed(1)} mm，r = d/2 = {R_CM.toFixed(2)} cm</text>
        </>
      ) : (
        <text x={SX - 8} y={BX.y + 110} fontSize="12" fill={GREY}>{meas !== null ? '合拢中……' : '点下方「测直径」开始测量'}</text>
      )}
    </g>
  );

  const zoomCenter = { x: BX.x + 157, y: BX.y + 96 };
  const Z = clamp(Math.round(118 / (Ltrue * PX * Math.sin(Math.max(ampA, rad(0.5))))), 2, 40);
  const zp = (a: number) => ({ x: zoomCenter.x + Z * PX * Ltrue * Math.sin(a), y: zoomCenter.y - Z * PX * Ltrue * (1 - Math.cos(a)) });
  const aEdge = Math.asin(Math.min(1, 165 / (Z * PX * Ltrue)));
  const zArc = Array.from({ length: 41 }, (_, i) => { const p = zp(-aEdge + (2 * aEdge * i) / 40); return `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`; }).join('');
  const band = Z * PX * DX; // ±3 mm 在放大图里的宽度
  const zb = zp(th);
  const zoom = (
    <g>
      <rect x={BX.x} y={BX.y} width={BX.w} height={BX.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={BX.x + 10} y={BX.y + 17} fontSize="12" fontWeight="700">最低点附近放大 {Z} 倍 · 频闪间隔 T/20</text>
      <clipPath id="pendulum-zoom"><rect x={BX.x + 3} y={BX.y + 22} width={BX.w - 6} height="88" /></clipPath>
      <g clipPath="url(#pendulum-zoom)">
        <path d={zArc} fill="none" stroke={INK} strokeOpacity="0.3" strokeWidth="2" />
        {way !== 'top' && <rect x={zoomCenter.x - band} y={BX.y + 26} width={band * 2} height="82" fill={RED} opacity="0.13" />}
        {way !== 'top' && <line x1={zoomCenter.x} y1={BX.y + 26} x2={zoomCenter.x} y2={BX.y + 108} stroke={RED} strokeWidth="1.5" strokeDasharray="4 3" />}
        {way === 'top' && moving && [-1, 1].map((sd) => { const p = zp(sd * Math.abs(s.th0)); return <rect key={sd} x={p.x - band} y={BX.y + 26} width={band * 2} height="82" fill={RED} opacity="0.16" />; })}
        {moving && Array.from({ length: 11 }, (_, i) => { const p = zp(s.th0 * Math.cos((Math.PI * i) / 10)); return <circle key={i} cx={p.x} cy={p.y} r="4" fill="#fff" stroke={BLUE} strokeWidth="1.8" />; })}
        <circle cx={zb.x} cy={zb.y} r="8" fill={BALLS[ball].fill} stroke={INK} strokeWidth="2.5" />
      </g>
      <text x={BX.x + 10} y={BX.y + 123} fontSize="11" fill={way === 'top' ? RED : GREY}>
        {held ? '松手后看频闪：中间点稀（快），两端点密（慢）'
          : way === 'top' ? `最高点附近 3 mm 内要停留 ${f2(winTop)} s，看不准何时到顶`
            : `最低点 v = ${f2(vmax)} m/s：掠过标记 ±3 mm 只用 ${sec(winLow)} s`}
      </text>
    </g>
  );

  // ---------- 右上：秒表、能量 ----------
  const watchCard = (
    <g transform="translate(344 8)">
      <rect width="216" height="104" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">电子秒表</text>
      <text x="206" y="18" fontSize="11" textAnchor="end" fill={GREY}>
        {result ? '已停表' : s.phase === 'swing' ? (s.tStart === null ? (way === 'top' ? '等球到最高点' : '等球过最低点') : '计时中') : '未开始'}
      </text>
      <rect x="10" y="26" width="196" height="44" rx="4" fill={INK} />
      <text x="108" y="58" fontSize="28" textAnchor="middle" fontFamily="var(--num)" fontWeight="700" fill={result ? '#7CE0B0' : YELLOW}>{f2(watch)}<tspan fontSize="14"> s</tspan></text>
      <text x="10" y="86" fontSize="12">
        已数 <tspan fontFamily="var(--num)" fontWeight="700">{said}</tspan> / {N} 次全振动
        {result && result.way === 'more' && <tspan fill={RED} fontWeight="700">（实际 {result.count} 次）</tspan>}
      </text>
      <rect x="10" y="92" width="196" height="6" rx="3" fill="#EEE" stroke={INK} strokeWidth="1" />
      <rect x="10" y="92" width={196 * Math.min(1, said / N)} height="6" rx="3" fill={BLUE} />
    </g>
  );
  const fmtE = (v: number) => (v * 1000 >= 10 ? f1(v * 1000) : f2(v * 1000));
  const energyCard = (
    <g transform="translate(568 8)">
      <rect width="244" height="104" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">能量（m = {BALLS[ball].m} g，最低点为零势能）</text>
      {([['动能', Ek, ORANGE], ['势能', Ep, BLUE], ['机械能', Ek + Ep, GREEN]] as [string, number, string][]).map(([k, v, c], i) => (
        <g key={k} transform={`translate(0 ${36 + i * 19})`}>
          <text x="10" y="4" fontSize="12">{k}</text>
          <rect x="56" y="-7" width="120" height="12" rx="2" fill="#F4F1EA" stroke={INK} strokeWidth="1" />
          <rect x="56" y="-7" width={Etot > 0 ? 120 * clamp(v / Etot, 0, 1) : 0} height="12" rx="2" fill={c} />
          <text x="236" y="4" fontSize="12" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{fmtE(v)} mJ</text>
        </g>
      ))}
      <text x="10" y="96" fontSize="11" fill={GREY}>{moving ? `v = ${f2(Ltrue * Math.abs(s.om))} m/s · 过最低点时动能最大` : '释放后动能、势能互相转化，总量不变'}</text>
    </g>
  );

  // ---------- x–t 图像 ----------
  const XT = { x: 344, y: 120, w: 468, h: 112 };
  const xl = XT.x + 40, xr = XT.x + XT.w - 12, yt = XT.y + 30, yb = XT.y + XT.h - 18, ym = (yt + yb) / 2;
  const win = 2.5 * T0;
  const tEnd = s.trace.length ? s.trace[s.trace.length - 1][0] : 0;
  const tBeg = Math.max(0, tEnd - win);
  const xtX = (t: number) => xl + ((t - tBeg) / win) * (xr - xl);
  const ampCm = 100 * Ltrue * Math.sin(Math.max(ampA, rad(0.5)));
  const yMax = niceUp(ampCm * 1.15);
  const xtY = (x: number) => ym - (clamp(x, -yMax, yMax) / yMax) * ((yb - yt) / 2);
  const tr = s.trace;
  const th0Now = s.th0;
  const ideal = tr.length > 1 ? Array.from({ length: 121 }, (_, i) => { const t = tBeg + ((tEnd - tBeg) * i) / 120; return `${i ? 'L' : 'M'}${xtX(t).toFixed(1)} ${xtY(100 * Ltrue * Math.sin(th0Now * Math.cos((2 * Math.PI * t) / T0))).toFixed(1)}`; }).join('') : '';
  const ups: number[] = [];
  for (let i = 1; i < tr.length; i++) if (tr[i - 1][1] < 0 && tr[i][1] >= 0) ups.push(tr[i - 1][0] + ((tr[i][0] - tr[i - 1][0]) * -tr[i - 1][1]) / (tr[i][1] - tr[i - 1][1]));
  const lastUps = ups.filter((t) => t >= tBeg).slice(-2);
  const tStep = [0.5, 1, 2, 5, 10, 20].find((v) => win / v <= 6) ?? 20;
  const tTicks: number[] = [];
  for (let v = Math.ceil(tBeg / tStep) * tStep; v <= tBeg + win + 1e-9; v += tStep) tTicks.push(v);
  const xtCard = (
    <g>
      <rect x={XT.x} y={XT.y} width={XT.w} height={XT.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={XT.x + 10} y={XT.y + 18} fontSize="12" fontWeight="700">x–t 图像（x：偏离平衡位置的水平位移）</text>
      <text x={XT.x + XT.w - 10} y={XT.y + 18} fontSize="11" textAnchor="end" fill={GREY}>实线：实测　虚线：按 T₀ 的简谐运动</text>
      <line x1={xl} y1={yt - 4} x2={xl} y2={yb} stroke={INK} strokeWidth="1.5" />
      <line x1={xl} y1={ym} x2={xr} y2={ym} stroke={INK} strokeWidth="1.5" />
      <text x={xl - 5} y={yt + 4} fontSize="11" textAnchor="end" fill={GREY} fontFamily="var(--num)">{fmtCm(yMax)}</text>
      <text x={xl - 5} y={ym + 4} fontSize="11" textAnchor="end" fill={GREY}>0</text>
      <text x={xl - 5} y={yb + 4} fontSize="11" textAnchor="end" fill={GREY} fontFamily="var(--num)">−{fmtCm(yMax)}</text>
      <text x={xl + 4} y={yt + 2} fontSize="11" fill={GREY}>x/cm</text>
      {tTicks.map((v) => <text key={v} x={xtX(v)} y={yb + 13} fontSize="11" textAnchor="middle" fill={GREY} fontFamily="var(--num)">{Math.round(v * 10) / 10}</text>)}
      <text x={xr} y={ym - 4} fontSize="11" textAnchor="end" fill={GREY}>t/s</text>
      {tr.length < 2 && <text x={(xl + xr) / 2} y={ym - 10} fontSize="12" textAnchor="middle" fill={GREY}>释放摆球后，这里画出 x 随时间 t 的变化</text>}
      {ideal && <path d={ideal} fill="none" stroke={GREY} strokeWidth="1.5" strokeDasharray="5 4" />}
      {tr.length > 1 && <path d={tr.map(([t, x], i) => `${i ? 'L' : 'M'}${xtX(t).toFixed(1)} ${xtY(x).toFixed(1)}`).join('')} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
      {lastUps.length === 2 && (
        <g>
          <path d={`M${xtX(lastUps[0])} ${yt + 2}v6M${xtX(lastUps[0])} ${yt + 5}H${xtX(lastUps[1])}M${xtX(lastUps[1])} ${yt + 2}v6`} stroke={VIOLET} strokeWidth="2" fill="none" />
          <text x={(xtX(lastUps[0]) + xtX(lastUps[1])) / 2} y={yt} fontSize="11" textAnchor="middle" fill={VIOLET} fontWeight="700">T ≈ {f3(lastUps[1] - lastUps[0])} s</text>
        </g>
      )}
    </g>
  );

  // ---------- 记录表 ----------
  const TB = { x: 344, y: 240, w: 260, h: 212 };
  const cols = [10, 56, 82, 104, 148, 192, 226];
  const rows = log.slice(-8);
  const lastRec = log[log.length - 1];
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 18} fontSize="12" fontWeight="700">数据记录（共 {log.length} 组，有效 {log.filter((q) => q.ok).length} 组）</text>
      {['L/m', 'θ/°', 'N', 't/s', 'T/s', 'g', ''].map((h, i) => <text key={i} x={TB.x + cols[i]} y={TB.y + 37} fontSize="11" fill={GREY}>{h}</text>)}
      <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 43} y2={TB.y + 43} stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <text x={TB.x + 12} y={TB.y + 66} fontSize="12" fill={GREY}>停表后点「记录这组数据」</text>}
      {rows.map((q, i) => {
        const c = q.ok ? INK : q.way === 'noR' && q.A <= SMALL && q.N >= NMIN ? ORANGE : RED;
        return (
          <g key={i} fontSize="12" fontFamily="var(--num)" fill={c} opacity={q.ok || c === ORANGE ? 1 : 0.8}>
            <text x={TB.x + cols[0]} y={TB.y + 60 + i * 17}>{q.Lrec.toFixed(4)}</text>
            <text x={TB.x + cols[1]} y={TB.y + 60 + i * 17}>{q.A}</text>
            <text x={TB.x + cols[2]} y={TB.y + 60 + i * 17}>{q.N}</text>
            <text x={TB.x + cols[3]} y={TB.y + 60 + i * 17}>{f2(q.t)}</text>
            <text x={TB.x + cols[4]} y={TB.y + 60 + i * 17} fontWeight="700">{f3(q.T)}</text>
            <text x={TB.x + cols[5]} y={TB.y + 60 + i * 17}>{f2(q.g)}</text>
            <text x={TB.x + cols[6]} y={TB.y + 60 + i * 17} fontFamily="var(--body)" fontSize="11" fontWeight="700" fill={q.ok ? GREEN : c}>{q.ok ? '有效' : c === ORANGE ? 'L偏小' : '无效'}</text>
          </g>
        );
      })}
      {lastRec && !lastRec.ok && <text x={TB.x + 10} y={TB.y + TB.h - 8} fontSize="11" fill={lastRec.way === 'noR' ? ORANGE : RED}>最后一组：{lastRec.why}</text>}
    </g>
  );

  // ---------- T²–L 图像 ----------
  const GR = { x: 612, y: 240, w: 200, h: 212 };
  const gl = GR.x + 34, gr = GR.x + GR.w - 10, gt = GR.y + 30, gb = GR.y + 156;
  const LMAX = 1.3;
  const t2max = niceUp(((F4PI2 * LMAX) / g) * 1.02);
  const t2step = tickStep(t2max);
  const gxp = (L: number) => gl + (L / LMAX) * (gr - gl);
  const gyp = (t2: number) => gb - (t2 / t2max) * (gb - gt);
  const fitPath = (f: Fit) => `M${gxp(0)} ${gyp(f.b)}L${gxp(LMAX)} ${gyp(f.k * LMAX + f.b)}`;
  const t2ticks = Array.from({ length: Math.round(t2max / t2step) + 1 }, (_, i) => i * t2step);
  const graph = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 18} fontSize="12" fontWeight="700">T²–L 图像（{PLANETS[planet].name}）</text>
      <clipPath id="pendulum-gr"><rect x={gl} y={gt - 4} width={gr - gl} height={gb - gt + 4} /></clipPath>
      {t2ticks.map((v) => <g key={v}><line x1={gl} x2={gr} y1={gyp(v)} y2={gyp(v)} stroke={INK} strokeOpacity={v ? 0.08 : 0} /><text x={gl - 4} y={gyp(v) + 4} fontSize="11" textAnchor="end" fill={GREY} fontFamily="var(--num)">{Math.round(v * 100) / 100}</text></g>)}
      {[0, 0.5, 1].map((v) => <text key={v} x={gxp(v)} y={gb + 13} fontSize="11" textAnchor="middle" fill={GREY} fontFamily="var(--num)">{v}</text>)}
      <path d={`M${gl} ${gt - 6}V${gb}H${gr}`} fill="none" stroke={INK} strokeWidth="1.5" />
      <text x={gl + 4} y={gt + 4} fontSize="11" fill={GREY}>T²/s²</text>
      <text x={gr} y={gb - 5} fontSize="11" textAnchor="end" fill={GREY}>L/m</text>
      <g clipPath="url(#pendulum-gr)">
        {fitA && <path d={fitPath(fitA)} stroke={BLUE} strokeWidth="2" strokeDasharray="6 4" />}
        {fitB && <path d={fitPath(fitB)} stroke={ORANGE} strokeWidth="2" strokeDasharray="6 4" />}
      </g>
      {recsP.filter((q) => !q.ok && !ptsB.includes(q)).map((q, i) => <circle key={`x${i}`} cx={gxp(q.Lrec)} cy={gyp(Math.min(t2max, q.T * q.T))} r="3.5" fill="#fff" stroke={RED} strokeWidth="1.8" />)}
      {ptsB.map((q, i) => <circle key={`b${i}`} cx={gxp(q.Lrec)} cy={gyp(q.T * q.T)} r="4" fill={ORANGE} stroke={INK} strokeWidth="1.2" />)}
      {ptsA.map((q, i) => <circle key={`a${i}`} cx={gxp(q.Lrec)} cy={gyp(q.T * q.T)} r="4" fill={BLUE} stroke={INK} strokeWidth="1.2" />)}
      {fitA ? <text x={GR.x + 10} y={GR.y + 186} fontSize="11" fill={BLUE} fontWeight="700">斜率 {f3(fitA.k)} → g = {f2(fitA.g)}</text>
        : <text x={GR.x + 10} y={GR.y + 186} fontSize="11" fill={GREY}>有效数据测够 2 个摆长后连线</text>}
      {fitB ? <text x={GR.x + 10} y={GR.y + 203} fontSize="11" fill={ORANGE} fontWeight="700">橙线 g = {f2(fitB.g)}，交 L 轴 {f1((-fitB.b / fitB.k) * 100)} cm</text>
        : <text x={GR.x + 10} y={GR.y + 203} fontSize="11" fill={GREY}>g = 4π²/k（k 为斜率）</text>}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用单摆测量重力加速度">
      <rect width={W} height={H} fill="#FFFDF8" />
      {apparatus}
      {resting ? caliper : zoom}
      {watchCard}
      {energyCard}
      {xtCard}
      {table}
      {graph}
    </svg>
  );

  return (
    <ItemShell
      id="pendulum"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          {moving
            ? <button type="button" className="btn sm" onClick={() => { sfx.tap(); halt(); }}>■ 扶住摆球</button>
            : <button type="button" className="btn sm sun" onClick={() => release(rad(a0))} disabled={meas !== null || held}>▶ 拉开 {a0}° 释放</button>}
          <button type="button" className="btn sm" onClick={startMeasure} disabled={meas !== null || held}>测直径</button>
          <button type="button" className="btn sm" onClick={record} disabled={!result || result.recorded}>记录这组数据</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setLog([]); setNote(null); }} disabled={log.length === 0}>清空记录</button>
          <Seg value={way} onChange={changeWay} options={[['ok', '规范操作'], ['noR', '摆长忘加半径'], ['top', '从最高点计时'], ['more', '按表时数「1」']]} />
          <Seg value={ball} onChange={changeBall} options={[['steel', `钢球 ${Math.round(BALLS.steel.m)} g`], ['alu', `铝球 ${Math.round(BALLS.alu.m)} g`]]} />
          <Seg value={planet} onChange={changePlanet} options={[['earth', '地球'], ['moon', '月球'], ['mars', '火星'], ['jupiter', '木星']]} />
          <Seg value={speed} onChange={setSpeed} options={[['1', '1×'], ['5', '5×'], ['20', '20×']]} />
          <Slider label="摆线长 l（米尺）" value={l} min={0.3} max={1.2} step={0.01} unit="m" format={(v) => v.toFixed(2)} onChange={changeL} color="var(--orange)" />
          <Slider label="释放摆角 θ" value={a0} min={1} max={MAX_DEG} step={1} unit="°" onChange={setA0} color="var(--grape)" />
          <Slider label="数全振动次数 N" value={N} min={way === 'more' ? 2 : 1} max={50} step={1} unit="次" onChange={changeN} color="var(--green)" />
        </>
      }
      readout={
        <Readout items={[
          ['摆长 L', way === 'noR' ? `${cm(l)} cm（漏了 r）` : measured ? `${cm(Ltrue, 2)} cm` : '先测直径'],
          ['秒表读数 t', `${f2(watch)} s`],
          ['周期 T = t/N', result ? `${f3(result.t / result.N)} s` : '—'],
          ['图像法求 g', fitA ? `${f2(fitA.g)} m/s²` : '—'],
        ]} />
      }
      side={
        <Problem
          q="用单摆测重力加速度：米尺量得摆线长 l = 99.00 cm，游标卡尺测得摆球直径 d = 2.00 cm，摆球完成 50 次全振动用时 100.0 s（π² 取 9.87）。（1）求 g；（2）若误把摆线长当作摆长，算出的 g′ 是多少？（3）改变摆线长测多组数据，以摆线长 l 为横轴、T² 为纵轴作图，图线的斜率 k 是多少？"
          fields={[
            { label: '（1）g', answer: 9.87, unit: 'm/s²', tol: 0.02 },
            { label: '（2）g′', answer: 9.77, unit: 'm/s²', tol: 0.02 },
            { label: '（3）k', answer: 4, unit: 's²/m', tol: 0.03 },
          ]}
          hint="摆长 L = l + d/2，周期 T = t/n，g = 4π²L/T²。由 T² = (4π²/g)·(l + d/2) 看：T² 与 l 的图线斜率只由 g 决定。"
          solution={<p>（1）L = 99.00 cm + 1.00 cm = 1.000 m，T = 100.0 s ÷ 50 = 2.000 s，g = 4π²L/T² = 4 × 9.87 × 1.000 ÷ 2.000² = <b>9.87 m/s²</b>。（2）把 l = 0.990 m 当摆长：g′ = 4 × 9.87 × 0.990 ÷ 4.000 ≈ <b>9.77 m/s²</b>，偏小。（3）T² = (4π²/g)·l + (4π²/g)·(d/2)，斜率 k = 4π²/g = 4 × 9.87 ÷ 9.87 = <b>4.00 s²/m</b>，与有没有加半径无关，图线只是不过原点（与 l 轴交于 −1.00 cm）。所以用图像斜率求 g，不受「忘加半径」的影响。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

const fmtCm = (v: number) => String(Math.round(v * 100) / 100);
/** 很短的时间保留三位小数，避免显示成 0.00 s。 */
const sec = (v: number) => (v < 0.01 ? v.toFixed(3) : f2(v));
