import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', METAL = '#9AA3B5', SOFT = '#6B6874';
const G = 10; // N/kg
const MU = 0.2; // 木板与小车车轮间的动摩擦因数
const LB = 1; // 长木板长 m
const HMAX = 26; // 垫块最高 cm（平衡点 19.6 cm）
const DT = 0.02; // 打点计时器 50 Hz：每 0.02 s 一个点
const T = 0.1; // 每 5 个点取一个计数点：T = 5 × 0.02 s
const M0 = 0.2, MW = 0.05, NW = 6; // 小车 200 g，每个砝码 50 g，最多 6 个
const m0 = 0.01, mW = 0.01, NK = 8; // 小盘 10 g，每个砝码 10 g，最多 8 个
const S0 = 0.15; // 出发时小车后缘的位置 m
const TRACK = 0.64; // 小车最多能走的距离 m（撞到挡板就停）
const V_PUSH = 0.5; // 轻推小车给的初速度 m/s
const A_TOL = 0.03; // |a| ≤ 0.03 m/s² 算匀速（摩擦力已平衡）
const CLEAR = 0.0015; // 相邻两点间隔 ≥ 1.5 mm 才分得清
const PX = 400, KP = 40; // 画面比例 px/m；力箭头 px/N
const PIV = { x: 410, y: 150 }; // 木板右端上表面（带滑轮的一端，支点）
const BENCH = 160; // 桌面上表面
const PUL = { x: 16, y: -4, r: 11 }; // 定滑轮（板坐标：x 向右，y 向下）
const TP = { x: 8, y: 180, w: 406, h: 158 }; // 纸带放大
const CP = { x: 8, y: 344, w: 406, h: 108 }; // 公式卡
const TB = { x: 500, y: 92, w: 312, h: 158 }; // 记录表
const GR = { x: 500, y: 256, w: 312, h: 196 }; // 图像
const X0 = TP.x + 14, STRIP = 378; // 纸带放大图里出发点的 x、可用宽度

type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Step = 'balance' | 'run' | 'tape' | 'graph';
type Demo = 'mine' | 'nofric' | 'over' | 'heavy';
type Row = { M: number; m: number; F: number; a: number; ok: boolean; bal: boolean; ord: boolean };
type P = { M: number; m: number; h: number; hung: boolean; push: number };
type Sim = { x: number; v: number; t: number; moving: boolean; released: boolean; power: boolean; next: number; dots: number[]; blank: number; done: boolean; ticks: number; sc: number };
type Tape = { j0: number; cp: number[]; read: number[]; xs: number[]; a: number };
type Uni = { n: number; first: number; last: number; a: number; kind: 'dense' | 'even' | 'sparse' | 'few' };
type Grp = { ref: number; rows: Row[]; distinct: number };

const rad = (h: number) => Math.asin(h / 100 / LB);
/** 不挂小盘时小车的加速度：重力沿木板的分力减去滑动摩擦力。tanθ = μ 时为 0。 */
const accel = (h: number) => G * (Math.sin(rad(h)) - MU * Math.cos(rad(h)));
const fN = (v: number) => v.toFixed(2);
const gOf = (kg: number) => String(Math.round(kg * 1000));
/** 固定种子的伪随机数：同一次实验每次读数都相同。 */
const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const fresh = (): Sim => ({ x: 0, v: 0, t: 0, moving: false, released: false, power: false, next: 0, dots: [], blank: 0, done: false, ticks: 0, sc: 12 });

/** 推进一小段仿真时间（内部再分子步长）。小车的加速度恒定，所以直接用匀变速公式。 */
function drive(s: Sim, p: P, dt: number) {
  const n = Math.max(1, Math.ceil(dt / 0.0005)), h = dt / n;
  const ab = accel(p.h);
  const a = p.hung ? (p.m * G + p.M * ab) / (p.M + p.m) : ab;
  for (let i = 0; i < n && !s.done; i++) {
    if (s.moving) {
      if (s.power) {
        while (s.next <= s.t + h) {
          const d = s.next - s.t;
          s.dots.push(s.x + s.v * d + 0.5 * a * d * d);
          s.next += DT;
          s.ticks++;
        }
        s.t += h;
      }
      s.x += s.v * h + 0.5 * a * h * h;
      s.v += a * h;
      if (s.x >= TRACK || (s.v <= 0 && a <= 0)) { s.x = Math.min(s.x, TRACK); s.v = 0; s.moving = false; s.done = true; }
    } else if (s.power) {
      while (s.next <= s.t + h) { s.dots.push(s.x); s.next += DT; s.ticks++; }
      s.t += h;
    }
  }
}

/** 一次完整的仿真（误差演示用）：从静止释放、接通电源，跑完返回纸带上每个点对应的小车位移。 */
function simulate(p: P): number[] {
  const s = fresh();
  s.released = true; s.moving = true; s.power = true; s.v = p.push;
  for (let i = 0; i < 8000 && !s.done; i++) drive(s, p, 0.001);
  return s.dots;
}

/** 处理纸带：舍去开头分不清的点，每 5 个点取一个计数点（1~7），量出 x₁…x₆，用逐差法算 a。 */
function analyse(dots: number[], seed: number): Tape | null {
  let j0 = -1;
  for (let j = 0; j + 1 < dots.length; j++) if (dots[j + 1] - dots[j] >= CLEAR) { j0 = j; break; }
  if (j0 < 0 || j0 + 30 >= dots.length) return null;
  const cp = Array.from({ length: 7 }, (_, k) => dots[j0 + 5 * k]);
  const rnd = rng(seed);
  // 用毫米刻度尺量计数点的位置：估读到 0.01 cm，带 ±0.02 cm 的读数误差
  const read = cp.map((p, k) => (k === 0 ? 0 : Math.round(((p - cp[0]) * 100 + (rnd() * 2 - 1) * 0.02) * 100) / 100));
  const xs = read.slice(1).map((v, k) => Math.round((v - read[k]) * 100) / 100);
  const a = (xs[3] + xs[4] + xs[5] - (xs[0] + xs[1] + xs[2])) / 100 / (9 * T * T);
  return { j0, cp, read, xs, a };
}

/** 平衡摩擦力时看纸带：开头 5 个间隔和结尾 5 个间隔的平均值，以及由点迹算出的加速度。 */
function uniformity(dots: number[]): Uni {
  const n = dots.length;
  if (n < 12) return { n, first: 0, last: 0, a: -9, kind: 'few' };
  const sp = dots.slice(1).map((v, i) => v - dots[i]);
  const avg = (xs: number[]) => xs.reduce((p, c) => p + c, 0) / xs.length;
  const first = avg(sp.slice(0, 5)), last = avg(sp.slice(-5));
  const m = Math.floor((n - 1) / 2);
  const a = (2 * (dots[2 * m] - 2 * dots[m] + dots[0])) / (m * DT) ** 2;
  return { n, first, last, a, kind: a < -A_TOL ? 'dense' : a > A_TOL ? 'sparse' : 'even' };
}

/** 最小二乘拟合直线 y = kx + b。 */
function fit(pts: [number, number][]) {
  const n = pts.length;
  if (n < 2) return null;
  const sx = pts.reduce((p, c) => p + c[0], 0), sy = pts.reduce((p, c) => p + c[1], 0);
  const sxx = pts.reduce((p, c) => p + c[0] * c[0], 0), sxy = pts.reduce((p, c) => p + c[0] * c[1], 0);
  const d = n * sxx - sx * sx;
  if (Math.abs(d) < 1e-12) return null;
  const k = (n * sxy - sx * sy) / d;
  return { k, b: (sy - k * sx) / n };
}

/** 图像只画「控制变量」的那一组：a-F 图取同一个 M，a-1/M 图取同一个 m，取不同的另一组数最多的那个。 */
function groupOf(rows: Row[], mode: 'af' | 'ainv'): Grp {
  const key = (r: Row) => (mode === 'af' ? r.M : r.m);
  const sets = new Map<number, Set<number>>();
  for (const r of rows) {
    if (!sets.has(key(r))) sets.set(key(r), new Set());
    sets.get(key(r))!.add(mode === 'af' ? r.m : r.M);
  }
  let ref = rows.length ? key(rows[rows.length - 1]) : mode === 'af' ? M0 : m0, distinct = -1;
  for (const [k, set] of sets) {
    const last = rows.length ? key(rows[rows.length - 1]) : ref;
    if (set.size > distinct || (set.size === distinct && k === last)) { ref = k; distinct = set.size; }
  }
  return { ref, rows: rows.filter((r) => key(r) === ref), distinct: Math.max(0, distinct) };
}

const STEPS = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 1.5, 2, 2.5, 3, 5];
/** 坐标轴：从一组「好看的」刻度里选，使数据占满画面。 */
function axis(v: number) {
  for (const st of STEPS) {
    const n = Math.ceil((v * 1.08) / st);
    if (n >= 2 && n <= 5) return { max: st * n, step: st, n };
  }
  const max = Math.ceil(v * 1.08);
  return { max, step: max / 4, n: 4 };
}

/** 纸带放大图的显示范围：到第 7 个计数点为止，再留 1.5 cm。返回每厘米多少像素。 */
function tapeScale(a: number, blank: number) {
  if (a <= 0) return 12;
  const t6 = (30.5 + CLEAR / (a * DT * DT)) * DT;
  return clamp(Math.floor(STRIP / (blank * 100 + 0.5 * a * t6 * t6 * 100 + 1.5)), 4, 30);
}

const DEMOS: Record<Exclude<Demo, 'mine'>, { title: string; M: number; h: number; ms: number[] }> = {
  nofric: { title: '没平衡摩擦力', M: 0.2, h: 0, ms: [0.05, 0.06, 0.07, 0.08, 0.09] },
  over: { title: '平衡过度', M: 0.2, h: 24, ms: [0.01, 0.02, 0.03, 0.04, 0.05] },
  heavy: { title: '钩码太重', M: 0.2, h: 19.6, ms: [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09] },
};
/** 误差演示的数据：和真实实验走同一条路（仿真 → 打点 → 读数 → 逐差法），所以数字都对得上。 */
const demoRows = (k: Exclude<Demo, 'mine'>): [number, number][] => DEMOS[k].ms.map((m, i) => {
  const tp = analyse(simulate({ M: DEMOS[k].M, m, h: DEMOS[k].h, hung: true, push: 0 }), 100 + i);
  return [m * G, tp ? tp.a : (m * G) / (DEMOS[k].M + m)];
});
const DEMO_ROWS: Record<Exclude<Demo, 'mine'>, [number, number][]> = { nofric: demoRows('nofric'), over: demoRows('over'), heavy: demoRows('heavy') };

export default function Newton2() {
  const [step, setStep] = useState<Step>('balance');
  const [h, setH] = useState(12); // 垫块高度 cm：一开始没垫够，让学生自己调
  const [nw, setNw] = useState(4); // 车上砝码个数 → M = 400 g
  const [nk, setNk] = useState(2); // 小盘里砝码个数 → m = 30 g
  const [phase, setPhase] = useState<'idle' | 'run' | 'done'>('idle');
  const [power, setPower] = useState(false);
  const [act, setAct] = useState(false);
  const [markStage, setMarkStage] = useState(0); // 纸带处理到第几步：0 只有点迹，1 标出计数点并量 x，2 逐差法算出 a
  const [judged, setJudged] = useState<boolean | null>(null); // 平衡摩擦力时学生的判断对不对
  const [rows, setRows] = useState<Row[]>([]);
  const [graph, setGraph] = useState<'af' | 'ainv'>('af');
  const [demo, setDemo] = useState<Demo>('mine');
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const [, force] = useState(0);
  const sim = useRef<Sim>(fresh());
  const uni = useRef<Uni | null>(null);
  const tape = useRef<Tape | null>(null);
  const seed = useRef(1);
  const { tasks, complete } = useTasks('newton2', [
    '平衡摩擦力：轻推小车，判断纸带点迹，直到间隔均匀',
    'M 不变，改变小盘里的砝码测 4 组以上 a，得到过原点的 a-F 直线',
    'F 不变，改变车上砝码测 4 组以上 a，得到过原点的 a-1/M 直线',
    '算出练一练里的答案',
  ]);

  const M = M0 + nw * MW, m = m0 + nk * mW, hung = step !== 'balance';
  const th = rad(h), cs = Math.cos(th), sn = Math.sin(th), deg = (th * 180) / Math.PI;
  const F1 = M * G * sn, f = MU * M * G * cs; // 重力沿木板的分力、滑动摩擦力
  const aTrue = hung ? (m * G + M * accel(h)) / (M + m) : accel(h); // 小车真正的加速度
  const Tension = hung ? m * (G - aTrue) : 0; // 运动时细绳的拉力
  const cfg = useRef<P & { step: Step }>({ M, m, h, hung, push: 0, step });
  cfg.current = { M, m, h, hung, push: 0, step };

  const resetRun = () => {
    sim.current = fresh();
    uni.current = null;
    tape.current = null;
    setPhase('idle');
    setPower(false);
    setAct(false);
    setMarkStage(0);
    setJudged(null);
  };
  const finish = () => {
    const s = sim.current;
    uni.current = uniformity(s.dots);
    tape.current = analyse(s.dots, seed.current++);
    setPhase('done');
    setPower(false);
    setAct(false);
    sfx.thud();
  };
  useRaf(act, (dt) => {
    const s = sim.current, t0 = s.ticks;
    drive(s, cfg.current, dt);
    if (s.moving && Math.floor(s.ticks / 5) !== Math.floor(t0 / 5)) sfx.tick(0.5);
    if (s.done) finish();
    force((k) => k + 1);
  });

  /** 步骤①：不挂小盘，接通电源后轻推小车。 */
  const push = () => {
    resetRun();
    const s = sim.current;
    s.released = true; s.moving = true; s.power = true; s.v = V_PUSH;
    s.next = rng(seed.current++)() * DT;
    setNote(null);
    setPhase('run');
    setAct(true);
    sfx.whoosh();
  };
  /** 步骤②：接通 / 断开打点计时器的电源。 */
  const togglePower = () => {
    const s = sim.current;
    sfx.tap();
    if (power) {
      s.power = false;
      setPower(false);
      setAct(s.moving);
      setNote({ text: '电源断开了，打点计时器停止打点。', mood: 'think' });
      return;
    }
    const at = (m * G + M * accel(h)) / (M + m);
    s.power = true; s.t = 0; s.next = rng(seed.current++)() * DT; s.blank = s.x;
    s.sc = tapeScale(at, s.x);
    setPower(true);
    setAct(true);
    sfx.zap();
    setNote(s.x > 0
      ? { text: <>现在才接通电源：小车已经走了 <b>{fmt(s.x * 100, 1)} cm</b>，这一段纸带上<b>没有点迹</b>。正确做法是先接通电源，等打点稳定后再释放小车。</>, mood: 'oops' }
      : { text: <>电源已接通：打点计时器以 50 Hz 打点（每 0.02 s 一个点），纸带上开始出现点迹。等打点稳定后，点「释放小车」。</>, mood: 'happy' });
  };
  /** 步骤②：释放小车。没接通电源就释放，就是一个典型的错误操作。 */
  const release = () => {
    const s = sim.current;
    if (aTrue <= 1e-6) {
      sfx.fail();
      setNote({ text: <>小盘和砝码共 {gOf(m)} g，重 {fN(m * G)} N，拉不动小车：摩擦力 {fN(f)} N 还没被平衡（Mg·sinθ 只有 {fN(F1)} N）。回到步骤 ① 把木板垫高到 19.6 cm 左右。</>, mood: 'oops' });
      return;
    }
    s.released = true; s.moving = true; s.v = 0;
    s.sc = tapeScale(aTrue, 0);
    setPhase('run');
    setAct(true);
    sfx.whoosh();
    setNote(s.power ? null : { text: <>顺序错了！应该<b>先接通电源，再释放小车</b>。现在小车已经在运动，纸带上这一段不会有点迹。可以马上补接通电源，看看会丢掉多少点。</>, mood: 'oops' });
  };
  /** 步骤①：学生判断纸带点迹是越来越密、均匀，还是越来越疏。 */
  const judge = (pick: 'dense' | 'even' | 'sparse') => {
    const u = uni.current;
    if (phase !== 'done' || !u) {
      sfx.fail();
      setNote({ text: '纸带上还没有点迹。先点「轻推小车」，等小车滑完再看。', mood: 'think' });
      return;
    }
    const truth = u.kind === 'few' ? 'dense' : u.kind;
    const gap = u.n >= 12 ? `开头 5 个间隔平均 ${fN(u.first)} cm，结尾 5 个平均 ${fN(u.last)} cm` : `纸带上只有 ${u.n} 个点`;
    setJudged(pick === truth);
    if (pick !== truth) {
      sfx.fail();
      setNote({ text: <>再仔细看：{gap}。点迹其实是「{truth === 'dense' ? '越来越密' : truth === 'even' ? '均匀' : '越来越疏'}」，小车在{truth === 'dense' ? '减速' : truth === 'even' ? '匀速运动' : '加速'}。</>, mood: 'oops' });
      return;
    }
    sfx.ding();
    if (truth === 'even') {
      complete(0);
      setNote({ text: <>判断正确！点迹间隔均匀，小车匀速下滑：Mg·sinθ = {fN(F1)} N ≈ 摩擦力 {fN(f)} N，<b>摩擦力被平衡了</b>。到步骤 ② 挂上小盘，开始测加速度。</>, mood: 'wow' });
    } else if (truth === 'dense') {
      setNote({ text: <>判断正确：点迹越来越密，小车在减速。摩擦力 {fN(f)} N 大于 Mg·sinθ = {fN(F1)} N，<b>垫得不够高</b>，把垫块再垫高一些。</>, mood: 'happy' });
    } else {
      setNote({ text: <>判断正确：点迹越来越疏，小车在加速。Mg·sinθ = {fN(F1)} N 大于摩擦力 {fN(f)} N，<b>垫得太高了</b>，把垫块放低一些。</>, mood: 'happy' });
    }
  };
  /** 步骤③：标出计数点、量 x₁…x₆，再用逐差法算 a。 */
  const mark = () => {
    const s = sim.current;
    if (phase !== 'done') {
      sfx.fail();
      setNote({ text: '还没有纸带。先到步骤 ② 接通电源、释放小车，等小车停下。', mood: 'think' });
      return;
    }
    if (!tape.current) {
      sfx.fail();
      setNote({ text: <>这条纸带不能用：一共只有 {s.dots.length} 个点{s.blank > 0 ? `，而且前 ${fmt(s.blank * 100, 1)} cm 还没有点迹（先释放后接通）` : ''}。每 5 个点取一个计数点、凑够 7 个计数点至少要 31 个分得清的点。点「还原」重测一次。</>, mood: 'oops' });
      return;
    }
    sfx.pop();
    setMarkStage(1);
    setNote({ text: <>已标出 7 个计数点（每 5 个点取一个，T = 5 × 0.02 s = 0.1 s）。舍去了开头 {tape.current.j0} 个分不清的点。量出相邻计数点间的距离：x₁ = {fN(tape.current.xs[0])} cm，…，x₆ = {fN(tape.current.xs[5])} cm。接着点「用逐差法算 a」。</>, mood: 'happy' });
  };
  const calc = () => {
    const tp = tape.current;
    if (!tp || markStage < 1) {
      sfx.fail();
      setNote({ text: '先点「标出计数点」，量出 x₁…x₆ 才能代入公式。', mood: 'think' });
      return;
    }
    sfx.pop();
    setMarkStage(2);
    const err = Math.abs((tp.a - aTrue) / aTrue) * 100;
    setNote({ text: <>逐差法：a = [(x₄ + x₅ + x₆) − (x₁ + x₂ + x₃)] / (9T²) = [({fN(tp.xs[3])} + {fN(tp.xs[4])} + {fN(tp.xs[5])}) − ({fN(tp.xs[0])} + {fN(tp.xs[1])} + {fN(tp.xs[2])})] × 10⁻² / (9 × 0.1²) = <b>{fN(tp.a)} m/s²</b>。模型算出的真实值是 {fN(aTrue)} m/s²，只差 {fmt(err, 1)}%。点「记入表格」。</>, mood: 'wow' });
  };
  const record = () => {
    const tp = tape.current, s = sim.current;
    if (phase !== 'done' || !tp || markStage < 2) {
      sfx.fail();
      setNote({ text: '还没有算出 a。先处理纸带：标出计数点 → 用逐差法算 a → 再记入表格。', mood: 'think' });
      return;
    }
    const bal = Math.abs(accel(h)) <= A_TOL, ord = s.blank === 0;
    const row: Row = { M, m, F: m * G, a: tp.a, ok: bal && ord, bal, ord };
    const dup = rows.some((r) => r.M === M && r.m === m);
    const next = [...rows.filter((r) => !(r.M === M && r.m === m)), row];
    setRows(next);
    sfx.ding();
    const ok = next.filter((r) => r.ok);
    const gA = groupOf(ok, 'af'), gI = groupOf(ok, 'ainv');
    const through = (g: Grp, x: (r: Row) => number) => {
      const ft = fit(g.rows.map((r) => [x(r), r.a] as [number, number]));
      return !!ft && Math.abs(ft.b) <= 0.08 * Math.max(...g.rows.map((r) => r.a));
    };
    if (gA.distinct >= 4 && through(gA, (r) => r.F)) complete(1);
    if (gI.distinct >= 4 && through(gI, (r) => 1 / r.M)) complete(2);
    const warn = !bal ? '注意：这次没有平衡摩擦力（垫高 ' + fmt(h, 1) + ' cm），数据被标成「未平衡」。' : !ord ? '注意：这次是先释放后接通电源，数据被标成「顺序错」。' : '';
    setNote({ text: <>已记入表格：M = {gOf(M)} g，m = {gOf(m)} g，F ≈ mg = {fN(row.F)} N，a = <b>{fN(row.a)} m/s²</b>。{dup ? '（同一组 M、m 的旧数据被替换了。）' : ''}{warn}现在 M = {gOf(M)} g 这一组有 {gA.distinct} 个不同的 m，F = {fN(gI.ref * G)} N 这一组有 {gI.distinct} 个不同的 M。改变 m（或 M）到步骤 ② 再测下一组。</>, mood: row.ok ? 'happy' : 'oops' });
  };
  const go = (v: Step) => {
    sfx.tap();
    if (v === 'balance' || step === 'balance') resetRun();
    setStep(v);
    setNote(null);
  };
  const setPad = (v: number) => { setH(v); resetRun(); };
  const setCarW = (v: number) => { setNw(v); resetRun(); };
  const setPanW = (v: number) => { setNk(v); resetRun(); };
  const pickDemo = (v: Demo) => { setDemo(v); if (v !== 'mine') setGraph('af'); setNote(null); };

  // ---------- 画面几何 ----------
  const s = sim.current, tp = tape.current, u = uni.current;
  const rear = (S0 + s.x - LB) * PX, front = rear + 72, mid = rear + 36; // 小车后缘、前缘、中心（板坐标）
  const wx = (lx: number, ly: number) => PIV.x + lx * cs - ly * sn;
  const wy = (lx: number, ly: number) => PIV.y + lx * sn + ly * cs;
  const pcx = wx(PUL.x, PUL.y), pcy = wy(PUL.x, PUL.y), panX = pcx + PUL.r;
  const panY = hung ? pcy + 4 + s.x * PX : 420; // 小盘挂钩的高度：跟着小车一起下降
  const under = wy(-392, 10), pad = BENCH - under; // 木板左端下表面、垫块高度
  const Tshow = hung ? (s.moving || s.done ? Tension : m * G) : 0; // 没释放时小盘静止，拉力 = mg
  const jit = power ? ((s.ticks % 2) - 0.5) * 1.6 : 0; // 振片在振动
  const n = s.dots.length;

  const arrow = (x: number, y: number, len: number, color: string, key: string) =>
    Math.abs(len) < 3 ? null : (
      <g key={key}>
        <line x1={x} y1={y} x2={x + len - Math.sign(len) * 7} y2={y} stroke={color} strokeWidth="3.5" strokeLinecap="round" />
        <path d={`M${x + len} ${y}l${-Math.sign(len) * 9} -5v10z`} fill={color} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      </g>
    );
  const varrow = (x: number, y: number, len: number, color: string, key: string) =>
    Math.abs(len) < 3 ? null : (
      <g key={key}>
        <line x1={x} y1={y} x2={x} y2={y + len - Math.sign(len) * 7} stroke={color} strokeWidth="3.5" strokeLinecap="round" />
        <path d={`M${x} ${y + len}l-5 ${-Math.sign(len) * 9}h10z`} fill={color} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      </g>
    );

  const board = (
    <g transform={`translate(${PIV.x} ${PIV.y}) rotate(${deg})`}>
      <rect x={-LB * PX} y="0" width={LB * PX} height="10" fill="#E3B77E" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {Array.from({ length: 21 }, (_, i) => <line key={i} x1={-LB * PX + i * 20} y1="0" x2={-LB * PX + i * 20} y2={i % 2 ? 3.5 : 6} stroke="#8A5A36" strokeWidth="1" />)}
      <path d="M-330 7.5h90M-200 8h120M-60 7.5h40" stroke="#8A5A36" strokeWidth="1" opacity="0.5" />
      {/* 打点计时器：底板、线圈、指示灯、电源线 */}
      <rect x={-397} y={-5} width={34} height={5} fill="#6B6874" stroke={INK} strokeWidth="1.5" />
      <rect x={-394} y={-27} width={28} height={22} rx="2" fill="#B9C0CF" stroke={INK} strokeWidth="2" />
      <rect x={-391} y={-23} width={11} height={13} fill="#D9814A" stroke={INK} strokeWidth="1.2" />
      <path d="M-391 -19.5h11M-391 -16.5h11M-391 -13.5h11" stroke={INK} strokeWidth="0.7" />
      <circle cx={-370} cy={-21} r="3" fill={power ? RED : '#55555C'} stroke={INK} strokeWidth="1" />
      <path d="M-397 -3C-412 -3 -414 6 -432 6" fill="none" stroke={INK} strokeWidth="1.5" />
      {/* 纸带：从小车后缘穿过计时器，向左伸出木板；点迹随小车一起向右移动 */}
      <rect x={-470} y={-15} width={rear + 470} height={6} fill="#FFF6DC" stroke={INK} strokeWidth="1.2" />
      {s.dots.map((d, i) => { const x = rear - 26 - d * PX; return x > -470 ? <circle key={i} cx={x} cy={-12} r="1.3" fill={INK} /> : null; })}
      {/* 振片和振针（在纸带上面） */}
      <path d={`M-380 -18L-366 ${-14 + jit}`} stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
      <path d={`M-366 ${-14 + jit}v3`} stroke={RED} strokeWidth="1.6" />
      <text x={-398} y={-33} fontSize="11" fontWeight="700">打点计时器</text>
      <text x={-362} y={-21} fontSize="11" fontWeight="700" fill={SOFT}>纸带</text>
      {/* 小车、车轮、车上砝码 */}
      <rect x={rear} y={-26} width={72} height={21} rx="3" fill="#FFE08A" stroke={INK} strokeWidth="2.5" />
      <circle cx={rear + 15} cy={-4.5} r="4.5" fill="#6B6874" stroke={INK} strokeWidth="1.5" />
      <circle cx={rear + 57} cy={-4.5} r="4.5" fill="#6B6874" stroke={INK} strokeWidth="1.5" />
      {Array.from({ length: nw }, (_, i) => <rect key={i} x={rear + 3 + i * 11} y={-36} width="10" height="10" rx="1.5" fill={METAL} stroke={INK} strokeWidth="1.5" />)}
      <text x={mid} y={-42} fontSize="11" textAnchor="middle" fontWeight="700">M = {gOf(M)} g</text>
      {/* 小车受到的三个力：拉力 T、重力分力 Mg·sinθ（向右），摩擦力 f（向左） */}
      {arrow(mid, -20, Tshow * KP, BLUE, 'T')}
      {arrow(mid, -9, F1 * KP, ORANGE, 'F1')}
      {arrow(mid, -14.5, -f * KP, RED, 'f')}
      {step === 'balance' && s.moving && s.x < 0.06 && arrow(rear - 8, -13, 22, GREEN, 'push')}
    </g>
  );
  const rig = (
    <g>
      <rect x="0" y={BENCH} width="414" height="12" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <path d="M20 166h90M150 166h120M320 166h70" stroke="#8A5A36" strokeWidth="1" opacity="0.5" />
      {pad >= 3 && <rect x="14" y={under} width="36" height={pad} fill="#B07A3C" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />}
      {pad >= 14 && <path d={`M22 ${under + 5}v${pad - 10}M40 ${under + 5}v${pad - 10}`} stroke="#7A4F25" strokeWidth="1" opacity="0.6" />}
      {pad >= 24 && (
        <g stroke={VIOLET} strokeWidth="1.5" fill="none">
          <path d={`M60 ${under}v${pad}M56 ${under}h8M56 ${BENCH}h8`} />
          <text x="66" y={(under + BENCH) / 2 + 4} fontSize="12" fontWeight="700" fill={VIOLET} stroke="none">h = {fmt(h, 1)} cm</text>
        </g>
      )}
      {deg >= 2 && <path d={`M${PIV.x - 64} ${BENCH}A64 64 0 0 1 ${PIV.x - 64 * cs} ${BENCH - 64 * sn}`} fill="none" stroke={VIOLET} strokeWidth="2" />}
      {/* 细绳：从小车前端沿木板到定滑轮，再竖直向下挂小盘 */}
      <path d={`M${wx(front, -14)} ${wy(front, -14)}L${wx(PUL.x, PUL.y - PUL.r)} ${wy(PUL.x, PUL.y - PUL.r)}A${PUL.r} ${PUL.r} 0 0 1 ${panX} ${pcy}V${hung ? panY : pcy + 46}`} fill="none" stroke={INK} strokeWidth="1.5" />
      <path d={`M${PIV.x - 3} ${PIV.y + 4}L${pcx} ${pcy}`} stroke="#6B6874" strokeWidth="4" strokeLinecap="round" />
      <circle cx={pcx} cy={pcy} r={PUL.r} fill="#E8ECF4" stroke={INK} strokeWidth="2.5" />
      {[0, 60, 120].map((a) => {
        const r = ((a + (s.x * PX * 180) / (Math.PI * PUL.r)) * Math.PI) / 180;
        return <line key={a} x1={pcx - 8 * Math.cos(r)} y1={pcy - 8 * Math.sin(r)} x2={pcx + 8 * Math.cos(r)} y2={pcy + 8 * Math.sin(r)} stroke={INK} strokeWidth="1.2" />;
      })}
      <circle cx={pcx} cy={pcy} r="2.5" fill={INK} />
      <text x={pcx + 10} y={pcy - 16} fontSize="11" fontWeight="700">定滑轮</text>
      {/* 小盘和砝码：挂在绳下，随小车前进而下降 */}
      <path d={`M${panX} ${panY}v3M${panX} ${panY + 3}L${panX - 12} ${panY + 12}M${panX} ${panY + 3}L${panX + 12} ${panY + 12}`} fill="none" stroke={INK} strokeWidth="1.3" />
      <path d={`M${panX - 14} ${panY + 12}h28v16a3 3 0 0 1 -3 3h-22a3 3 0 0 1 -3 -3z`} fill="#DDE3EE" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      {Array.from({ length: nk }, (_, i) => <rect key={i} x={panX - 11.5 + (i % 2) * 12} y={panY + 24 - Math.floor(i / 2) * 6} width="11" height="5.5" rx="1" fill="#F4C542" stroke={INK} strokeWidth="1" />)}
      <text x={panX + 18} y={panY + 21} fontSize="11" fontWeight="700">小盘</text>
      <text x={panX + 18} y={panY + 33} fontSize="11" fontWeight="700" fill={hung ? INK : SOFT}>{hung ? `${gOf(m)} g` : '未挂'}</text>
      {varrow(panX, panY, -Tshow * KP, BLUE, 'Tp')}
      {varrow(panX, panY + 31, Math.min(m * G * KP, 452 - (panY + 31)), INK, 'mg')}
    </g>
  );
  const banner = step === 'balance' ? '步骤 ① 平衡摩擦力：不挂小盘，轻推小车' : step === 'run' ? '步骤 ② 挂上小盘：先接通电源，再释放小车' : step === 'tape' ? '步骤 ③ 处理纸带：逐差法求加速度' : '步骤 ④ 画图：a-F 与 a-1/M 图像';
  const hud = (
    <g>
      <rect x={TB.x} y="8" width={TB.w} height="78" rx="6" fill={INK} />
      <text x={TB.x + 12} y="27" fontSize="12" fontWeight="700" fill={YELLOW}>{banner}</text>
      <text x={TB.x + 12} y="49" fontSize="12.5" fill="#FFB199">Mg·sinθ = {fN(F1)} N</text>
      <text x={TB.x + 140} y="49" fontSize="12.5" fill="#FF9C8F">f = μMg·cosθ = {fN(f)} N</text>
      <text x={TB.x + 12} y="71" fontSize="12" fill="#fff" opacity="0.7">运动时</text>
      <text x={TB.x + 56} y="71" fontSize="12.5" fill="#9DB8FF">T = {fN(Tension)} N</text>
      <text x={TB.x + 140} y="71" fontSize="12.5" fill="#fff">合力 {fN(M * aTrue)} N</text>
      <text x={TB.x + 216} y="71" fontSize="12.5" fontWeight="700" fill={YELLOW}>a = {fN(aTrue)} m/s²</text>
    </g>
  );

  // ---------- 纸带放大图 ----------
  const tapeHead = (
    <>
      <rect x={TP.x} y={TP.y} width={TP.w} height={TP.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={TP.x + 10} y={TP.y + 17} fontSize="12" fontWeight="700">纸带（放大）</text>
      <text x={TP.x + TP.w - 10} y={TP.y + 17} fontSize="11" textAnchor="end" fontWeight="700" fill={power ? GREEN : SOFT}>{power ? '● 打点计时器已接通 · 50 Hz' : '○ 打点计时器未接通 · 50 Hz'}</text>
    </>
  );
  const sign = (v: number) => (Math.abs(v) < 0.005 ? '0.00' : fN(v));
  const uColor = !u ? SOFT : u.kind === 'even' ? GREEN : u.kind === 'sparse' ? ORANGE : RED;
  const uText = !u
    ? phase === 'run' ? '小车滑行中，纸带上正在打点…' : '点「轻推小车」，纸带上会出现点迹'
    : u.kind === 'few' ? `只打了 ${u.n} 个点，小车就停了`
      : u.kind === 'dense' ? `越来越密：小车在减速（a = ${fN(u.a)} m/s²）`
        : u.kind === 'even' ? `间隔均匀：小车匀速（a ≈ ${sign(u.a)} m/s²）`
          : `越来越疏：小车在加速（a = ${fN(u.a)} m/s²）`;
  const uHint = !u ? '' : u.kind === 'sparse'
    ? `Mg·sinθ = ${fN(F1)} N ＞ 摩擦力 ${fN(f)} N：垫得太高`
    : u.kind === 'even' ? `Mg·sinθ = ${fN(F1)} N ≈ 摩擦力 ${fN(f)} N：刚好平衡`
      : `Mg·sinθ = ${fN(F1)} N ＜ 摩擦力 ${fN(f)} N：垫得不够高`;
  const t1 = n >= 6 ? (s.dots[5] - s.dots[0]) * 100 : 0, t2 = n >= 12 ? (s.dots[n - 1] - s.dots[n - 6]) * 100 : 0;
  const scA = clamp(Math.floor(170 / Math.max(t1, t2, 1)), 6, 60);
  const stripA = (x0: number, from: number, label: string, avg: number | null) => (
    <g>
      <text x={x0} y={TP.y + 37} fontSize="11" fill={SOFT}>{label}</text>
      <rect x={x0 - 4} y={TP.y + 43} width={184} height={20} fill="#FFF6DC" stroke={INK} strokeWidth="1.5" />
      {s.dots.slice(from, from + 6).map((d, i) => <circle key={i} cx={x0 + (d - s.dots[from]) * 100 * scA} cy={TP.y + 53} r="2.2" fill={INK} />)}
      {avg !== null && <text x={x0} y={TP.y + 81} fontSize="12" fontWeight="700">平均间距 {fN(avg)} cm</text>}
    </g>
  );
  const tapeBalance = (
    <g>
      {tapeHead}
      {stripA(TP.x + 16, 0, '开头 5 个间隔', u && u.n >= 12 ? u.first : null)}
      <path d={`M${TP.x + 200} ${TP.y + 53}h8l-4 -4m4 4l-4 4`} fill="none" stroke={SOFT} strokeWidth="1.5" strokeLinecap="round" />
      {n >= 7 ? stripA(TP.x + 216, n - 6, '结尾 5 个间隔', u && u.n >= 12 ? u.last : null) : <text x={TP.x + 216} y={TP.y + 57} fontSize="11" fill={SOFT}>小车停下后看结尾</text>}
      <text x={TP.x + 12} y={TP.y + 104} fontSize="13" fontWeight="700" fill={uColor}>{uText}</text>
      <text x={TP.x + 12} y={TP.y + 124} fontSize="12" fill={INK}>{uHint}</text>
      <text x={TP.x + 12} y={TP.y + 145} fontSize="12" fontWeight="700" fill={judged === null ? BLUE : judged ? GREEN : RED}>
        {judged === null ? '请判断：点迹越来越密 / 均匀 / 越来越疏（用下方按钮作答）' : judged ? '✔ 判断正确' : '✘ 判断有误，再比一比上面两段的间距'}
      </text>
    </g>
  );

  const sc = s.sc;
  const dx = (d: number) => X0 + d * 100 * sc; // 纸带上「小车位移 d」处的 x
  const narrow = !!tp && Math.min(...tp.xs.map((v, k) => (tp.cp[k + 1] - tp.cp[k]) * 100 * sc)) < 18;
  const bText = phase === 'idle' ? '接通电源并释放小车后，纸带上会出现点迹'
    : phase === 'run' ? `已打 ${n} 个点 · 小车速度 ${fN(s.v)} m/s · 已前进 ${fmt(s.x * 100, 1)} cm`
      : !tp ? `只有 ${n} 个点${s.blank > 0 ? `，前 ${fmt(s.blank * 100, 1)} cm 还没有点迹` : ''}：凑不够 7 个计数点，这条纸带不能用`
        : markStage === 0 ? `共 ${n} 个点。点「标出计数点」：每 5 个点取一个`
          : markStage === 1 ? `x₁…x₆ 已量出（估读到 0.01 cm）。点「用逐差法算 a」`
            : `a = ${fN(tp.a)} m/s²（真实值 ${fN(aTrue)} m/s²）。点「记入表格」`;
  const tapeRun = (
    <g>
      {tapeHead}
      <rect x={TP.x + 8} y={TP.y + 38} width={TP.w - 16} height={22} fill="#FFF6DC" stroke={INK} strokeWidth="1.5" />
      {s.dots.map((d, i) => (d * 100 * sc <= STRIP + 6 ? <circle key={i} cx={dx(d)} cy={TP.y + 49} r="1.7" fill={INK} /> : null))}
      {s.blank * 100 * sc >= 10 && <path d={`M${X0} ${TP.y + 49}H${dx(s.blank)}`} stroke={RED} strokeWidth="1.5" strokeDasharray="4 3" />}
      {s.blank * 100 * sc >= 56 && <text x={(X0 + dx(s.blank)) / 2} y={TP.y + 53} fontSize="11" textAnchor="middle" fontWeight="700" fill={RED}>没有点迹</text>}
      {markStage >= 1 && tp && (
        <g>
          {tp.cp.map((p, k) => (
            <g key={k}>
              <circle cx={dx(p)} cy={TP.y + 49} r="3.6" fill={BLUE} stroke="#fff" strokeWidth="1.2" />
              <text x={dx(p)} y={TP.y + 33} fontSize="11" textAnchor="middle" fontWeight="700" fill={BLUE}>{k + 1}</text>
            </g>
          ))}
          {tp.xs.map((v, k) => {
            const xa = dx(tp.cp[k]), xb = dx(tp.cp[k + 1]);
            return (
              <g key={k}>
                <path d={`M${xa} ${TP.y + 64}v8M${xb} ${TP.y + 64}v8M${xa} ${TP.y + 68}H${xb}`} stroke={ORANGE} strokeWidth="1.3" fill="none" />
                <text x={(xa + xb) / 2} y={TP.y + 85 + (narrow && k % 2 ? 13 : 0)} fontSize="11" textAnchor="middle" fontWeight="700" fill={ORANGE}>x{['₁', '₂', '₃', '₄', '₅', '₆'][k]}</text>
              </g>
            );
          })}
          {tp.xs.map((v, k) => (
            <text key={k} x={TP.x + 14 + k * 61} y={TP.y + 121} fontSize="12" fontWeight="700">
              x{['₁', '₂', '₃', '₄', '₅', '₆'][k]} = <tspan fontFamily="var(--num)" fill={ORANGE}>{fN(v)}</tspan>
            </text>
          ))}
          <text x={TP.x + 384} y={TP.y + 121} fontSize="11" fill={SOFT}>cm</text>
        </g>
      )}
      <text x={TP.x + 12} y={TP.y + 145} fontSize="12" fontWeight="700" fill={!tp && phase === 'done' ? RED : INK}>{bText}</text>
    </g>
  );

  // ---------- 公式卡：每一步显示对应的公式和实时数字 ----------
  const card = (title: string, lines: React.ReactNode[], right?: string) => (
    <g>
      <rect x={CP.x} y={CP.y} width={CP.w} height={CP.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={CP.x + 10} y={CP.y + 18} fontSize="12" fontWeight="700">{title}</text>
      {right && <text x={CP.x + CP.w - 10} y={CP.y + 18} fontSize="11" textAnchor="end" fill={SOFT}>{right}</text>}
      {lines.map((l, i) => <text key={i} x={CP.x + 12} y={CP.y + 40 + i * 19} fontSize="12.5" fill={INK}>{l}</text>)}
    </g>
  );
  const th0 = Math.atan(MU);
  const verdict = F1 < f - 0.03 * M ? <tspan fill={RED} fontWeight="700">垫得不够：合力沿木板向上，小车会减速</tspan>
    : F1 > f + 0.03 * M ? <tspan fill={ORANGE} fontWeight="700">垫得太高：合力沿木板向下，小车会加速</tspan>
      : <tspan fill={GREEN} fontWeight="700">刚好平衡：小车匀速下滑</tspan>;
  const cardBalance = card('平衡摩擦力：让小车匀速下滑', [
    <>条件：Mg·sinθ = μ·Mg·cosθ　⇒　tanθ = μ = {MU}</>,
    <>⇒ θ = {fmt((th0 * 180) / Math.PI, 1)}°，垫高 h = 100·sinθ = {fmt(100 * Math.sin(th0), 1)} cm</>,
    <>现在：Mg·sinθ = {fN(F1)} N，μ·Mg·cosθ = {fN(f)} N，合力 {sign(M * accel(h))} N</>,
    verdict,
  ]);
  const cardRun = card('为什么可以用 F ≈ mg：对小车和小盘分别列方程', [
    <>对小车：T + Mg·sinθ − μMg·cosθ = M·a　　对小盘：mg − T = m·a</>,
    <>⇒ a = (mg + Mg·sinθ − μMg·cosθ) / (M + m)</>,
    <>= ({fN(m * G)} + {fN(F1)} − {fN(f)}) / ({fmt(M, 2)} + {fmt(m, 2)}) = <tspan fontWeight="700" fill={BLUE}>{fN(aTrue)} m/s²</tspan></>,
    <>绳拉力 T = m(g − a) = {fN(Tension)} N ＜ mg = {fN(m * G)} N：m 远小于 M 时才近似相等</>,
  ]);
  const cardTape = card('逐差法求加速度', !tp
    ? [<>还没有可处理的纸带：到步骤 ② 接通电源、释放小车，再到步骤 ③ 处理。</>]
    : [
      <>a = [(x₄ + x₅ + x₆) − (x₁ + x₂ + x₃)] / (9T²)</>,
      markStage >= 2
        ? <>= [({fN(tp.xs[3])} + {fN(tp.xs[4])} + {fN(tp.xs[5])}) − ({fN(tp.xs[0])} + {fN(tp.xs[1])} + {fN(tp.xs[2])})] × 10⁻² / (9 × 0.1²)</>
        : <tspan fill={SOFT}>先标出计数点、量出 x₁…x₆，再代入公式</tspan>,
      markStage >= 2 ? <>= <tspan fontWeight="700" fontSize="15" fill={BLUE}>{fN(tp.a)} m/s²</tspan>　（模型算出的真实值 {fN(aTrue)} m/s²）</> : null,
      markStage >= 2 ? <>逐差法把 6 段位移都用上了，比只用两段更准</> : null,
    ], '每 5 个点取一个计数点：T = 5 × 0.02 s = 0.1 s');

  // ---------- 记录表和图像 ----------
  const xOf = (r: Row) => (graph === 'af' ? r.F : 1 / r.M);
  const grp = groupOf(rows, graph);
  const pts = grp.rows.map((r) => [xOf(r), r.a] as [number, number]);
  const ft = fit(pts);
  const amax = pts.length ? Math.max(...pts.map((p) => p[1])) : 0;
  const origin = !!ft && Math.abs(ft.b) <= 0.08 * amax;
  const sorted = [...pts].sort((p, q) => p[0] - q[0]);
  const bend = sorted.length >= 4 && (() => {
    const n2 = sorted.length, k1 = (sorted[1][1] - sorted[0][1]) / (sorted[1][0] - sorted[0][0]), k2 = (sorted[n2 - 1][1] - sorted[n2 - 2][1]) / (sorted[n2 - 1][0] - sorted[n2 - 2][0]);
    return k1 > 0 && k2 < 0.88 * k1;
  })();
  const bad = grp.rows.filter((r) => !r.ok);
  const demoPts = demo === 'mine' ? [] : DEMO_ROWS[demo];
  const idealK = demo === 'mine' ? (graph === 'af' ? 1 / grp.ref : grp.ref * G) : 1 / DEMOS[demo].M;
  const ax = axis(Math.max(...pts.map((p) => p[0]), ...demoPts.map((p) => p[0]), 0.1));
  const ay = axis(Math.max(...pts.map((p) => p[1]), ...demoPts.map((p) => p[1]), 0.1));
  const demoFit = fit(demoPts);
  const xName = graph === 'af' ? 'F / N' : '1/M (kg⁻¹)';
  const kName = graph === 'af' ? 'kg⁻¹' : 'N';
  const through = (f: { k: number; b: number } | null) => {
    if (!f) return '';
    if (Math.abs(f.b) <= 0.08 * Math.max(amax, ...demoPts.map((p) => p[1]))) return '✔ 过原点';
    return f.b < 0 ? `✘ 不过原点：与横轴交于 ${fmt(-f.b / f.k, 2)}` : `✘ 不过原点：与 a 轴交于 ${fN(f.b)}`;
  };

  const on = (r: Row) => (graph === 'af' ? r.M === grp.ref : r.m === grp.ref);
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 17} fontSize="12" fontWeight="700">实验记录（最近 6 组）</text>
      <text x={TB.x + TB.w - 10} y={TB.y + 17} fontSize="11" textAnchor="end" fill={SOFT}>共 {rows.length} 组 · 亮的是图里那一组</text>
      {['M/g', 'm/g', 'F≈mg/N', 'a/(m·s⁻²)', '标记'].map((t, i) => <text key={t} x={TB.x + [12, 62, 112, 164, 240][i]} y={TB.y + 35} fontSize="11" fill={SOFT}>{t}</text>)}
      <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 41} y2={TB.y + 41} stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <text x={TB.x + 12} y={TB.y + 64} fontSize="12" fill={SOFT}>处理完纸带、算出 a 后记入表格</text>}
      {rows.slice(-6).map((r, i) => (
        <g key={i} fontSize="12" fontFamily="var(--num)" opacity={on(r) ? 1 : 0.45}>
          <text x={TB.x + 12} y={TB.y + 57 + i * 17}>{gOf(r.M)}</text>
          <text x={TB.x + 62} y={TB.y + 57 + i * 17}>{gOf(r.m)}</text>
          <text x={TB.x + 112} y={TB.y + 57 + i * 17}>{fN(r.F)}</text>
          <text x={TB.x + 164} y={TB.y + 57 + i * 17} fontWeight="700" fill={BLUE}>{fN(r.a)}</text>
          <text x={TB.x + 240} y={TB.y + 57 + i * 17} fontFamily="inherit" fontWeight="700" fill={r.ok ? GREEN : RED}>{r.ok ? '✔' : !r.bal ? '未平衡' : '顺序错'}</text>
        </g>
      ))}
    </g>
  );

  const pl = GR.x + 38, pr = GR.x + GR.w - 14, pt = GR.y + 50, pb = GR.y + GR.h - 34;
  const gx = (v: number) => pl + (v / ax.max) * (pr - pl);
  const gy = (v: number) => pb - (clamp(v, 0, ay.max) / ay.max) * (pb - pt);
  const seg = (k: number, b: number, color: string, dash?: string) => {
    const x1 = b < 0 ? -b / k : 0, x2 = Math.min(ax.max, (ay.max - b) / k);
    return x2 > x1 ? <line x1={gx(x1)} y1={gy(k * x1 + b)} x2={gx(x2)} y2={gy(k * x2 + b)} stroke={color} strokeWidth="2" strokeDasharray={dash} /> : null;
  };
  const exact = demo === 'heavy'
    ? Array.from({ length: 31 }, (_, i) => { const x = 0.1 + (0.8 * i) / 30; return `${i ? 'L' : 'M'}${gx(x).toFixed(1)} ${gy(x / (DEMOS.heavy.M + x / G)).toFixed(1)}`; }).join('')
    : '';
  const gVerdict = demo === 'mine' ? (ft ? through(ft) : '') : demoFit ? through(demoFit) : '';
  const graphEl = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">{graph === 'af' ? `a-F 图（M = ${gOf(grp.ref)} g 不变）` : `a-1/M 图（F ≈ ${fN(grp.ref * G)} N 不变）`}</text>
      <text x={GR.x + GR.w - 10} y={GR.y + 17} fontSize="11" textAnchor="end" fontWeight="700" fill={gVerdict.startsWith('✔') ? GREEN : gVerdict ? ORANGE : SOFT}>{gVerdict || '还没有拟合直线'}</text>
      <text x={GR.x + 10} y={GR.y + 35} fontSize="11" fill={INK}>
        {demo === 'mine'
          ? ft ? `拟合：k = ${fmt(ft.k, graph === 'af' ? 2 : 3)} ${kName}（${graph === 'af' ? `1/M = ${fmt(1 / grp.ref, 2)}` : `F = ${fN(grp.ref * G)} N`}），b = ${sign(ft.b)} m/s²` : '记录 2 组以上数据后自动拟合直线'
          : `k = ${fmt(demoFit?.k ?? 0, 2)} kg⁻¹，b = ${sign(demoFit?.b ?? 0)} m/s²　┄ 虚线：理想 a = F/M`}
      </text>
      <text x={GR.x + 8} y={GR.y + 47} fontSize="11" fill={SOFT}>a/(m·s⁻²)</text>
      {Array.from({ length: ay.n + 1 }, (_, i) => {
        const v = i * ay.step;
        return (
          <g key={`y${i}`}>
            <line x1={pl} x2={pr} y1={gy(v)} y2={gy(v)} stroke={INK} strokeOpacity={i ? 0.1 : 1} strokeWidth={i ? 1 : 1.5} />
            <text x={pl - 5} y={gy(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{fmt(v, 2)}</text>
          </g>
        );
      })}
      {Array.from({ length: ax.n + 1 }, (_, i) => {
        const v = i * ax.step;
        return (
          <g key={`x${i}`}>
            <line x1={gx(v)} x2={gx(v)} y1={pt} y2={pb} stroke={INK} strokeOpacity={i ? 0.08 : 1} strokeWidth={i ? 1 : 1.5} />
            <text x={gx(v)} y={pb + 13} fontSize="11" textAnchor="middle" fill={SOFT}>{fmt(v, 2)}</text>
          </g>
        );
      })}
      <text x={pr} y={pb + 27} fontSize="11" textAnchor="end" fill={SOFT}>{xName} →</text>
      {demo !== 'mine' && seg(idealK, 0, SOFT, '5 4')}
      {demo === 'heavy' && <path d={exact} fill="none" stroke={VIOLET} strokeWidth="1.5" opacity="0.7" />}
      {demo !== 'mine' && demoFit && seg(demoFit.k, demoFit.b, VIOLET, '6 4')}
      {ft && seg(ft.k, ft.b, origin ? BLUE : ORANGE)}
      {grp.rows.map((r, i) => <circle key={i} cx={gx(xOf(r))} cy={gy(r.a)} r="4" fill={r.ok ? BLUE : '#fff'} stroke={r.ok ? INK : RED} strokeWidth="1.8" />)}
      {demoPts.map((p, i) => <path key={i} d={`M${gx(p[0])} ${gy(p[1]) - 5}l4.5 8h-9z`} fill={VIOLET} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />)}
      <g fontSize="11">
        <circle cx={pl + 12} cy={pt + 10} r="3.5" fill={BLUE} stroke={INK} strokeWidth="1.2" />
        <text x={pl + 20} y={pt + 14}>我的数据（{graph === 'af' ? `M = ${gOf(grp.ref)} g` : `m = ${gOf(grp.ref)} g`}）</text>
        {demo !== 'mine' && (
          <>
            <path d={`M${pl + 12} ${pt + 20}l4.5 8h-9z`} fill={VIOLET} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />
            <text x={pl + 20} y={pt + 30}>演示：{DEMOS[demo].title}（M = 200 g）</text>
          </>
        )}
      </g>
    </g>
  );

  const D = demo !== 'mine' ? DEMOS[demo] : null;
  const ratio = graph === 'af' ? Math.max(...grp.rows.map((r) => r.m)) / grp.ref : grp.ref / Math.min(...grp.rows.map((r) => r.M));
  const cardGraph = !ft && !D ? card('图像：a-F 与 a-1/M', [<>还没有数据。先按 ①②③ 测出几组 a，再回来看图。</>])
    : D ? card(`误差演示：${D.title}（M = ${gOf(D.M)} g）`, demo === 'nofric'
      ? [
        <>a = (mg − μ·Mg) / (M + m)，摩擦力 μMg = {fN(MU * D.M * G)} N</>,
        <>拉力要先克服 {fN(MU * D.M * G)} N 的摩擦力，小车才开始加速</>,
        <>所以图线不过原点，延长线与 F 轴交于 {fmt(-(demoFit?.b ?? 0) / (demoFit?.k ?? 1), 2)} N</>,
        <>斜率约 {fmt(demoFit?.k ?? 0, 1)} kg⁻¹，接近 1/M = {fmt(1 / D.M, 1)} kg⁻¹：整条图线向右平移了</>,
      ]
      : demo === 'over'
        ? [
          <>Mg·sinθ = {fN(D.M * G * Math.sin(rad(D.h)))} N ＞ μMg·cosθ = {fN(MU * D.M * G * Math.cos(rad(D.h)))} N</>,
          <>即使不挂小盘（F = 0），小车也会以 {fN(accel(D.h))} m/s² 加速下滑</>,
          <>所以图线不过原点，与 a 轴交于 {fN(demoFit?.b ?? 0)} m/s²</>,
          <>平衡摩擦力时不挂小盘，看到纸带点迹均匀就停</>,
        ]
        : [
          <>对小车：T = M·a；对小盘：mg − T = m·a　⇒　T = Mmg/(M + m)</>,
          <>m = 80 g 时：T = 0.2 × 0.8 / 0.28 = {fN((0.2 * 0.8) / 0.28)} N ＜ mg = 0.80 N</>,
          <>把 mg 当成拉力就高估了 F：a = mg/(M + m) ＜ mg/M</>,
          <>图线末端向下弯。所以要求 m ≪ M：钩码质量远小于小车质量</>,
        ])
      : card(graph === 'af' ? 'a-F 图：M 不变时，a 与 F 成正比吗？' : 'a-1/M 图：F 不变时，a 与 M 成反比吗？', [
        <>最小二乘拟合：a = k·{graph === 'af' ? 'F' : '(1/M)'} + b，k = {fmt(ft!.k, graph === 'af' ? 2 : 3)} {kName}，b = {sign(ft!.b)} m/s²</>,
        graph === 'af' ? <>M = {gOf(grp.ref)} g，所以 1/M = {fmt(1 / grp.ref, 2)} kg⁻¹：斜率就是 1/M</> : <>F ≈ mg = {fN(grp.ref * G)} N：斜率就是 F</>,
        origin
          ? <tspan fill={GREEN} fontWeight="700">{graph === 'af' ? '✔ 图线过原点：质量一定时，a 与 F 成正比' : '✔ 图线过原点：F 一定时，a 与 1/M 成正比，即 a 与 M 成反比'}</tspan>
          : ft!.b < 0
            ? <tspan fill={RED} fontWeight="700">✘ 图线与横轴交于 {fmt(-ft!.b / ft!.k, 2)}：拉力要先克服一段摩擦力（没平衡摩擦力）</tspan>
            : <tspan fill={RED} fontWeight="700">✘ 图线与 a 轴交于 {fN(ft!.b)} m/s²：F = 0 时小车也在加速（平衡过度）</tspan>,
        bend
          ? <tspan fill={ORANGE}>图线末端向下弯：m/M 最大 {fmt(ratio * 100, 0)}%，不满足「远小于」</tspan>
          : bad.length ? <tspan fill={RED}>这一组有 {bad.length} 组数据无效（没平衡摩擦力或操作顺序错）</tspan>
            : <>m/M 最大 {fmt(ratio * 100, 0)}%：m 远小于 M，拉力才近似等于 mg</>,
      ]);

  // ---------- 讲解：随每一步、每个状态变化 ----------
  const guide = (): { text: React.ReactNode; mood: Mood } => {
    if (step === 'balance') {
      if (phase === 'run') return { text: <>小车滑出去了，纸带上正在打点（50 Hz，每 0.02 s 一个点）。盯住「纸带（放大）」里<b>开头</b>和<b>结尾</b>两段点迹的间隔。</>, mood: 'think' };
      if (phase === 'done' && u) {
        const gap = u.n >= 12 ? <>开头 5 个间隔平均 {fN(u.first)} cm，结尾 5 个平均 <b>{fN(u.last)} cm</b>。</> : <>小车只滑了 <b>{fmt(s.x * 100, 1)} cm</b> 就停了，纸带上只有 {u.n} 个点。</>;
        const why = u.kind === 'sparse' ? <>Mg·sinθ = {fN(F1)} N 比摩擦力 {fN(f)} N 大，小车在加速：<b>垫得太高了</b>。</>
          : u.kind === 'even' ? <>Mg·sinθ = {fN(F1)} N ≈ 摩擦力 {fN(f)} N，小车匀速：<b>摩擦力被平衡了</b>。</>
            : <>Mg·sinθ = {fN(F1)} N 比摩擦力 {fN(f)} N 小，小车在减速：<b>垫得不够高</b>。</>;
        return { text: <>{gap}{why}先自己判断：点迹是「越来越密」「均匀」还是「越来越疏」？</>, mood: 'think' };
      }
      return { text: <>目标：<b>平衡摩擦力</b>——让小车在木板上匀速下滑，这样以后挂小盘时，摩擦力不会混进拉力里。现在不挂小盘，木板不带滑轮的一端垫高 <b>{fmt(h, 1)} cm</b>（倾角 {fmt(deg, 1)}°）。点「轻推小车」，看纸带上的点迹间隔是否均匀。</>, mood: 'happy' };
    }
    if (step === 'run') {
      if (phase === 'idle') return power
        ? { text: <>电源已接通，打点计时器在纸带上打点（每 0.02 s 一点）。现在点「释放小车」，小车由静止开始加速。</>, mood: 'happy' }
        : { text: <>挂上小盘和砝码（m = {gOf(m)} g），细绳跨过定滑轮拉紧小车（M = {gOf(M)} g）。操作顺序很重要：<b>先点「接通电源」</b>，等打点稳定，<b>再点「释放小车」</b>。</>, mood: 'happy' };
      if (phase === 'run') return { text: <>{s.power ? '' : '电源还没接通，'}小车加速下滑，小盘下降，纸带上每 0.02 s 留下一个点。已经打了 <b>{n}</b> 个点，小车速度 {fN(s.v)} m/s，前进 {fmt(s.x * 100, 1)} cm。相邻点的间隔越来越大，因为小车越走越快。</>, mood: 'happy' };
      if (!tp) return { text: <>小车前进 {fmt(s.x * 100, 1)} cm 后停下，纸带上只有 {n} 个点{s.blank > 0 ? `，而且前 ${fmt(s.blank * 100, 1)} cm 没有点迹（先释放后接通电源）` : ''}。每 5 个点取一个计数点、凑够 7 个计数点至少要 31 个分得清的点。点「还原」，<b>先接通电源再释放小车</b>重测。</>, mood: 'oops' };
      return { text: <>小车前进 {fmt(s.x * 100, 1)} cm 后撞到挡板停下，纸带上共 {n} 个点{s.blank > 0 ? `，但前 ${fmt(s.blank * 100, 1)} cm 没有点迹——先释放后接通电源，丢掉了这一段` : ''}。到步骤 ③ 处理纸带，用逐差法算 a。</>, mood: s.blank > 0 ? 'oops' : 'wow' };
    }
    if (step === 'tape') {
      if (phase !== 'done' || !tp) return { text: <>这一步要把纸带上的点变成加速度 a：每 5 个点取一个计数点，量出相邻计数点间的距离 x₁…x₆，再用逐差法算 a。先到步骤 ② 得到一条纸带。</>, mood: 'think' };
      if (markStage === 0) return { text: <>纸带上共 {n} 个点。开头 {tp.j0} 个点太密（从静止开始，位移很小），按惯例舍去，从第一个分得清的计数点开始，每 5 个点取一个，共 7 个计数点。点「标出计数点」。</>, mood: 'think' };
      if (markStage === 1) return { text: <>相邻计数点间隔 T = 5 × 0.02 s = 0.1 s。用毫米刻度尺量出 x₁ = {fN(tp.xs[0])} cm，x₂ = {fN(tp.xs[1])} cm，…，x₆ = {fN(tp.xs[5])} cm：位移越来越大，小车在加速。点「用逐差法算 a」。</>, mood: 'happy' };
      return { text: <>逐差法：a = [(x₄ + x₅ + x₆) − (x₁ + x₂ + x₃)] / (9T²) = <b>{fN(tp.a)} m/s²</b>，模型算出的真实值是 {fN(aTrue)} m/s²。点「记入表格」，然后改变小盘里的砝码再测下一组。</>, mood: 'wow' };
    }
    if (rows.length === 0) return { text: <>还没有数据。按顺序做：① 平衡摩擦力 → ② 挂小盘、接通电源、释放小车 → ③ 处理纸带、记入表格，然后回来看图像。</>, mood: 'think' };
    if (demo === 'nofric') return { text: <>误差演示：<b>没平衡摩擦力</b>（木板水平，M = 200 g）。拉力要先克服 μMg = {fN(MU * 0.2 * G)} N 的摩擦力，所以 a-F 图线<b>不过原点</b>，延长线与 F 轴交于 {fmt(-(demoFit?.b ?? 0) / (demoFit?.k ?? 1), 2)} N；斜率约 {fmt(demoFit?.k ?? 0, 1)} kg⁻¹，仍接近 1/M = 5 kg⁻¹。</>, mood: 'think' };
    if (demo === 'over') return { text: <>误差演示：<b>平衡过度</b>（垫高 24 cm）。重力沿木板的分力比摩擦力大 {fN(0.2 * G * Math.sin(rad(24)) - MU * 0.2 * G * Math.cos(rad(24)))} N，即使不挂小盘，小车也会加速。所以图线与 a 轴交于 {fN(demoFit?.b ?? 0)} m/s²，<b>不过原点</b>。</>, mood: 'think' };
    if (demo === 'heavy') return { text: <>误差演示：<b>钩码太重</b>（m 到 90 g，M = 200 g）。小盘也在加速，所以绳的拉力 T = Mmg/(M+m) ＜ mg：m = 80 g 时 T = {fN((0.2 * 0.8) / 0.28)} N，只有 mg = 0.80 N 的 {fmt((0.2 / 0.28) * 100, 0)}%。把 mg 当拉力就高估了 F，图线<b>末端向下弯</b>。所以要求 m 远小于 M。</>, mood: 'think' };
    if (grp.distinct < 4) return { text: <>{graph === 'af' ? 'a-F 图要保持 M 不变、改变 m' : 'a-1/M 图要保持 m 不变、改变 M'}，至少测 4 组。现在{graph === 'af' ? ` M = ${gOf(grp.ref)} g` : ` F ≈ ${fN(grp.ref * G)} N`} 这一组只有 <b>{grp.distinct}</b> 个不同的{graph === 'af' ? ' m' : ' M'}。到步骤 ② 改变{graph === 'af' ? '小盘里的砝码' : '车上的砝码'}，再测几组。</>, mood: 'think' };
    if (!origin) return { text: <>这一组图线<b>不过原点</b>：{ft!.b < 0 ? `延长线与横轴交于 ${fmt(-ft!.b / ft!.k, 2)}，说明拉力要先克服一段摩擦力才能让小车加速${bad.length ? `——有 ${bad.length} 组数据没平衡摩擦力` : ''}。` : `与 a 轴交于 ${fN(ft!.b)} m/s²，说明 F = 0 时小车已经在加速${bad.length ? '——摩擦力平衡过度了' : ''}。`}回到步骤 ① 重新平衡摩擦力，再重测。</>, mood: 'oops' };
    if (bend) return { text: <>图线<b>末端向下弯</b>：这一组里 m/M 最大到 {fmt(ratio * 100, 0)}%，不满足「远小于」。真实拉力 T = Mmg/(M+m) 比 mg 小，F 被高估了。减小 m 或增大 M 再测。</>, mood: 'think' };
    return { text: <>{graph === 'af' ? `a-F 图（M = ${gOf(grp.ref)} g 不变，${grp.distinct} 组）` : `a-1/M 图（F ≈ ${fN(grp.ref * G)} N 不变，${grp.distinct} 组）`}：描出的点在一条过原点的直线上，{graph === 'af' ? `斜率 k = ${fmt(ft!.k, 2)} kg⁻¹ ≈ 1/M = ${fmt(1 / grp.ref, 2)} kg⁻¹` : `斜率 k = ${fmt(ft!.k, 3)} N ≈ F = ${fN(grp.ref * G)} N`}。<b>{graph === 'af' ? '质量一定时，a 与 F 成正比' : '合外力一定时，a 与 1/M 成正比，也就是 a 与 M 成反比'}</b>。{graph === 'af' ? '再切到 a-1/M 图，换车上砝码测一组。' : ''}</>, mood: 'wow' };
  };
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done && !note && step === 'graph';
  const talk = note ?? (allDone
    ? { text: <>结论：质量一定时 a 与 F 成正比，合外力一定时 a 与 1/M 成正比（a 与 M 成反比），合起来就是牛顿第二定律 <b>a = F / M</b>。实验要点：先平衡摩擦力；先接通电源再释放小车；钩码质量远小于小车质量；用逐差法处理纸带。</>, mood: 'wow' as Mood }
    : guide());

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="探究加速度与力、质量关系的实验装置">
      <rect width={W} height={H} fill="#FFFDF8" />
      {rig}
      {board}
      {hud}
      {step === 'balance' ? tapeBalance : tapeRun}
      {step === 'balance' ? cardBalance : step === 'run' ? cardRun : step === 'tape' ? cardTape : cardGraph}
      {table}
      {graphEl}
    </svg>
  );

  return (
    <ItemShell
      id="newton2"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={step} onChange={go} options={[['balance', '① 平衡摩擦力'], ['run', '② 挂小盘·测'], ['tape', '③ 处理纸带'], ['graph', '④ 画图·结论']]} />
          {step === 'balance' && (
            <>
              <Slider label="垫块高度 h" value={h} min={0} max={HMAX} step={0.2} unit="cm" format={(v) => fmt(v, 1)} onChange={setPad} color="var(--grape)" />
              <button type="button" className={`btn sm ${phase === 'idle' ? 'sun' : ''}`} onClick={push}>轻推小车</button>
              <div className="quick">
                <button type="button" onClick={() => judge('dense')}>点迹越来越密</button>
                <button type="button" onClick={() => judge('even')}>点迹均匀</button>
                <button type="button" onClick={() => judge('sparse')}>点迹越来越疏</button>
              </div>
            </>
          )}
          {step === 'run' && (
            <>
              <button type="button" className={`btn sm ${power ? '' : 'sun'}`} onClick={togglePower} disabled={phase === 'done'}>{power ? '断开电源' : '接通电源'}</button>
              <button type="button" className={`btn sm ${power && phase === 'idle' ? 'sun' : ''}`} onClick={release} disabled={phase !== 'idle'}>释放小车</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); resetRun(); setNote(null); }}>还原</button>
              <Slider label="车上砝码" value={nw} min={0} max={NW} step={1} unit={`个（M = ${gOf(M)} g）`} onChange={setCarW} color="var(--cobalt)" />
              <Slider label="小盘里砝码" value={nk} min={0} max={NK} step={1} unit={`个（m = ${gOf(m)} g）`} onChange={setPanW} color="var(--orange)" />
            </>
          )}
          {step === 'tape' && (
            <>
              <button type="button" className={`btn sm ${phase === 'done' && markStage === 0 ? 'sun' : ''}`} onClick={mark}>标出计数点</button>
              <button type="button" className={`btn sm ${markStage === 1 ? 'sun' : ''}`} onClick={calc} disabled={markStage !== 1}>用逐差法算 a</button>
              <button type="button" className={`btn sm ${markStage === 2 ? 'sun' : ''}`} onClick={record} disabled={markStage !== 2}>记入表格</button>
            </>
          )}
          {step === 'graph' && (
            <>
              <Seg value={graph} onChange={(v) => { setGraph(v); setNote(null); }} options={[['af', 'a-F 图'], ['ainv', 'a-1/M 图']]} />
              <Seg value={demo} onChange={pickDemo} options={[['mine', '我的数据'], ['nofric', '没平衡摩擦力'], ['over', '平衡过度'], ['heavy', '钩码太重']]} />
            </>
          )}
        </>
      }
      readout={
        <Readout items={[
          ['垫高 h / 倾角 θ', `${fmt(h, 1)} cm / ${fmt(deg, 1)}°`],
          ['拉力 F ≈ mg', hung ? `${fN(m * G)} N` : '未挂小盘'],
          ['a（纸带逐差法）', tp && markStage >= 2 ? `${fN(tp.a)} m/s²` : '—'],
          ['a（模型真实值）', `${fN(aTrue)} m/s²`],
        ]} />
      }
      side={
        <Problem
          q="打点计时器所用电源的频率为 50 Hz，每 5 个点取一个计数点。某次实验纸带上相邻计数点间的距离依次为 x₁ = 2.10 cm、x₂ = 2.50 cm、x₃ = 2.90 cm、x₄ = 3.30 cm、x₅ = 3.70 cm、x₆ = 4.10 cm。（1）相邻计数点间的时间间隔 T 是多少？（2）用逐差法求小车的加速度 a；（3）打第 3 个计数点时小车的速度 v。"
          fields={[{ label: '（1）T', answer: 0.1, unit: 's' }, { label: '（2）a', answer: 0.4, unit: 'm/s²' }, { label: '（3）v', answer: 0.27, unit: 'm/s' }]}
          hint="T = 5 × 0.02 s；逐差法 a = [(x₄ + x₅ + x₆) − (x₁ + x₂ + x₃)] / (9T²)；第 3 个计数点在 x₂ 和 x₃ 之间，v = (x₂ + x₃) / (2T)。"
          solution={<p>（1）T = 5 × 0.02 s = 0.1 s。（2）a = [(3.30 + 3.70 + 4.10) − (2.10 + 2.50 + 2.90)] × 10⁻² / (9 × 0.1²) = (11.10 − 7.50) × 10⁻² / 0.09 = 0.40 m/s²。（3）第 3 个计数点前后的两段是 x₂ 和 x₃，这一点的瞬时速度等于它前后两段的平均速度：v = (x₂ + x₃) / (2T) = (2.50 + 2.90) × 10⁻² / 0.2 = 0.27 m/s。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
