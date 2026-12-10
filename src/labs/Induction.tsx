import { useMemo, useReducer, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', DIM = '#6B6874';
// 斜二测投影：x 向右，y 向上，d 垂直纸面向里（画在右上方）
const X0 = 215, Y0 = 205, K = 0.5, M = 0.25;
const HL = 75; // 导体棒 ab 的一半长度（沿 d，垂直纸面）
const XA = -110, XB = 110, ZF = 50, GY = 40, PT = 28, SP = 26; // 磁体尺寸：两极间距 80，极厚 28，磁轭在左侧
const CM = 0.05; // 1 个单位长度 = 0.5 mm = 0.05 cm
const SENS = 40; // 垂直切割速度每 2 cm/s（40 单位/秒）指针偏 1 格：4 cm/s 偏 2 格
const FULL = 5.6; // 指针撞到挡针的位置（格）
const DEG = 8; // 每格对应的角度
const MOVE = 15; // 低于这个速度算静止（单位/秒）
const CUTV = 20; // 垂直切割磁感线的速度分量超过它（1 cm/s，偏转超过半格）才算「切割」
const PUSH = 120; // 「自动」按钮一次最多走 120 个单位（6 cm）
const LIM = { rod: { x0: -98, x1: 150 }, mag: { x0: -65, x1: 100, y: 16, z: 20 } }; // 导体、磁体在台面上的活动范围
const CX = 660, CY = 214, NL = 140; // 电流计转轴与指针长度
const GP = { x: 512, y: 120 }, GM = { x: 512, y: 190 }; // 电流计「+」「−」接线柱
const SWL = { x: 232, y: 392 }, SWR = { x: 400, y: 392 }, BL = 168; // 开关两个接线柱与闸刀长度
const WA = { x: 428, y: 392 }, WB = { x: 428, y: 300 }; // 开关到「−」接线柱的导线拐点
// 21 条磁感线：7 列 × 3 排（后排先画）
const COLS = Array.from({ length: 7 }, (_, i) => -90 + 30 * i);
const ROWS = [36, 0, -36];
const GREY: [string, string, string] = ['#AEB4BF', '#CDD2DA', '#8D93A0'];
const RED3: [string, string, string] = ['#E2392B', '#F27A6B', '#B02418'];
const BLUE3: [string, string, string] = ['#2F5BEA', '#7391F2', '#2142AE'];
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;

type V3 = { x: number; y: number; z: number };
type Axis = 'x' | 'y' | 'z';
type Dir = Axis | 'd'; // d：斜向（x、y 同时有分量）
type Mode = 'rod' | 'mag';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Pole = 1 | -1; // 1：上 N 下 S；-1：上 S 下 N
type Push = { axis: Dir; sign: number; left: number };
type Sess = { closed: boolean; north: Pole; mode: Mode; n: V3; a: V3; pos: number; neg: number; cut: number; vmax: number; idle: number; shake: boolean };
type Row = { mode: Mode; closed: boolean; north: Pole; cut: boolean; axis: Dir; rep: boolean; rs: number; os: number; defl: number; swing: boolean; vmax: number; full: boolean };
type Sim = {
  rod: V3; mag: V3; tRod: V3; tMag: V3; prev: V3; vel: V3; th: number; om: number; drive: number; cutV: number;
  north: Pole; flipP: number; flipDir: number; sw: number; push: Push | null; shake: boolean; shakeX: number; shakeA: number;
  phi: number; phase: number; sess: Sess | null; idle: number;
};
type Cfg = { mode: Mode; closed: boolean; speedPx: number };
type Pt = [number, number];

const proj = (x: number, y: number, z: number) => ({ x: X0 + x + K * z, y: Y0 - y - M * z });
/** 模型坐标 → 画面坐标。k 是磁体对调磁极时竖直方向的压缩系数（1 = 不压）。 */
const pp = (x: number, y: number, z: number, o: V3, k = 1) => proj(x + o.x, y * k + o.y, z + o.z);
const pt = (x: number, y: number, z: number, o: V3, k = 1) => {
  const p = pp(x, y, z, o, k);
  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
};
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const A = hex(a), B = hex(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
};

/** 画一个长方体能看见的三个面：正面、顶面、右侧面 */
const faces = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, o: V3, c: [string, string, string], k = 1) => (
  <g stroke={INK} strokeWidth="2.5" strokeLinejoin="round">
    <polygon points={[pt(x0, y0, z0, o, k), pt(x1, y0, z0, o, k), pt(x1, y1, z0, o, k), pt(x0, y1, z0, o, k)].join(' ')} fill={c[0]} />
    <polygon points={[pt(x0, y1, z0, o, k), pt(x1, y1, z0, o, k), pt(x1, y1, z1, o, k), pt(x0, y1, z1, o, k)].join(' ')} fill={c[1]} />
    <polygon points={[pt(x1, y0, z0, o, k), pt(x1, y0, z1, o, k), pt(x1, y1, z1, o, k), pt(x1, y1, z0, o, k)].join(' ')} fill={c[2]} />
  </g>
);

function Arrow({ x, y, dx, dy, color, dash, halo: hl }: { x: number; y: number; dx: number; dy: number; color: string; dash?: boolean; halo?: boolean }) {
  const L = Math.hypot(dx, dy);
  if (L < 10) return null;
  const ux = dx / L, uy = dy / L, ex = x + dx, ey = y + dy;
  const head = `${ex},${ey} ${ex - ux * 15 - uy * 7},${ey - uy * 15 + ux * 7} ${ex - ux * 15 + uy * 7},${ey - uy * 15 - ux * 7}`;
  return (
    <g stroke={color} fill={color}>
      {hl && <g stroke="#FFFDF8" strokeWidth={8} strokeLinecap="round" strokeLinejoin="round"><line x1={x} y1={y} x2={ex - ux * 8} y2={ey - uy * 8} /><polygon points={head} /></g>}
      <line x1={x} y1={y} x2={ex - ux * 8} y2={ey - uy * 8} strokeWidth="4" strokeLinecap="round" strokeDasharray={dash ? '6 5' : undefined} />
      <polygon stroke="none" points={head} />
    </g>
  );
}

// 导体相对磁体的活动范围（磁体坐标系）：左边是磁轭，上下是两个磁极
const LIMS: Record<Axis, [number, number]> = { x: [-80, 150], y: [-30, 30], z: [-60, 60] };
const BX = 20; // 开始时导体在两极之间的位置
const AMP = 48; // 「来回摇」的振幅
const NEEDLE_W = 22, NEEDLE_Z = 0.85; // 指针的固有频率（1/秒）与阻尼比：有转动惯量，很快稳住
const fieldB = (x: number) => (x <= XB - 6 ? 1 : Math.max(0, (XB + 12 - x) / 18)); // 磁极边缘之外磁场迅速减弱
const lenEff = (z: number) => Math.max(0, Math.min(z + HL, ZF) - Math.max(z - HL, -ZF)) / (2 * ZF); // 导体在磁场里的有效长度比例
const side = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
const sub = (a: V3, b: V3) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: V3, b: V3) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: V3, k: number) => v3(a.x * k, a.y * k, a.z * k);
const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 导体相对磁体在 x 方向能到的范围：既不能碰到磁轭，也不能拖到电流计那里。 */
const rodSpan = (mag: V3): [number, number] => [Math.max(LIMS.x[0], LIM.rod.x0 - mag.x), Math.min(LIMS.x[1], LIM.rod.x1 - mag.x)];
const clampRod = (t: V3, mag: V3) => v3(clamp(t.x, ...rodSpan(mag)), clamp(t.y, ...LIMS.y), clamp(t.z, ...LIMS.z));
/** 磁体能到的范围：台面范围之内，而且导体始终留在两极之间。 */
const magSpan = (rod: V3, axis: Axis): [number, number] => {
  const [lo, hi] = LIMS[axis];
  const lim: [number, number] = axis === 'x' ? [LIM.mag.x0, LIM.mag.x1] : axis === 'y' ? [-LIM.mag.y, LIM.mag.y] : [-LIM.mag.z, LIM.mag.z];
  return [Math.max(lim[0], rod[axis] - hi), Math.min(lim[1], rod[axis] - lo)];
};
const clampMag = (t: V3, rod: V3) => v3(clamp(t.x, ...magSpan(rod, 'x')), clamp(t.y, ...magSpan(rod, 'y')), clamp(t.z, ...magSpan(rod, 'z')));

const fresh = (): Sim => ({
  rod: v3(BX), mag: v3(), tRod: v3(BX), tMag: v3(), prev: v3(BX), vel: v3(), th: 0, om: 0, drive: 0, cutV: 0,
  north: 1, flipP: 1, flipDir: 0, sw: 1, push: null, shake: false, shakeX: BX, shakeA: AMP, phi: 0, phase: 0, sess: null, idle: 9,
});

/** 一步物理（h 秒）：运动 → 相对速度 → 感应电流 → 指针 → 记下这次运动。 */
function step(s: Sim, c: Cfg, h: number) {
  if (!(h > 0)) return; // 两帧时间戳相同：位移 ÷ 0 会得到 NaN，指针一旦变成 NaN 就再也回不来
  // 1. 谁在动：自动匀速、来回摇，或者手拖着（带一点滞后，速度才连续）
  if (s.push) {
    const p = s.push, o = c.mode === 'rod' ? s.tRod : s.tMag;
    const d = Math.min(p.left, c.speedPx * h);
    if (p.axis === 'd') { o.x += p.sign * d * Math.SQRT1_2; o.y += p.sign * d * Math.SQRT1_2; }
    else o[p.axis] += p.sign * d;
    p.left -= d;
    if (p.left <= 1e-6) s.push = null;
    s.rod = s.tRod; s.mag = s.tMag;
  } else if (s.shake) {
    const o = c.mode === 'rod' ? s.tRod : s.tMag;
    s.phase += (c.speedPx / s.shakeA) * h; // 最大速度 = 设定速度
    o.x = s.shakeX + s.shakeA * Math.sin(s.phase);
    s.rod = s.tRod; s.mag = s.tMag;
  } else {
    const k = 1 - Math.exp(-h * 30);
    s.rod = add(s.rod, scale(sub(s.tRod, s.rod), k));
    s.mag = add(s.mag, scale(sub(s.tMag, s.mag), k));
  }
  // 2. 导体相对磁体的速度
  const r = sub(s.rod, s.mag);
  const v = v3((r.x - s.prev.x) / h, (r.y - s.prev.y) / h, (r.z - s.prev.z) / h);
  s.prev = r; s.vel = v;
  const sp = Math.hypot(v.x, v.y, v.z);
  // 3. 感应：磁感线竖直，只有沿 x 的速度分量在切割；右手定则给出方向（上 N 下 S、向右运动时电流 a → b）
  s.cutV = v.x * fieldB(r.x) * lenEff(r.z);
  s.drive = c.closed ? (s.cutV * s.north) / SENS : 0;
  // 4. 电流计指针：二阶系统，撞到挡针就弹回
  s.om += (NEEDLE_W * NEEDLE_W * (s.drive - s.th) - 2 * NEEDLE_Z * NEEDLE_W * s.om) * h;
  s.th += s.om * h;
  if (!Number.isFinite(s.th) || !Number.isFinite(s.om)) { s.th = 0; s.om = 0; } // 保险：不让 NaN 留在指针状态里
  if (Math.abs(s.th) > FULL) {
    const hard = s.om * Math.sign(s.th) > 3;
    s.th = Math.sign(s.th) * FULL;
    s.om = hard ? -0.3 * s.om : 0;
  }
  // 5. 记下这一次运动
  const moving = sp > MOVE;
  if (moving) {
    if (!s.sess) s.sess = { closed: c.closed, north: s.north, mode: c.mode, n: v3(), a: v3(), pos: 0, neg: 0, cut: 0, vmax: 0, idle: 0, shake: s.shake };
    const ss = s.sess;
    ss.n = add(ss.n, scale(v, h));
    ss.a = add(ss.a, v3(Math.abs(v.x) * h, Math.abs(v.y) * h, Math.abs(v.z) * h));
    ss.cut = Math.max(ss.cut, Math.abs(s.cutV));
    ss.vmax = Math.max(ss.vmax, sp);
    ss.pos = Math.max(ss.pos, s.drive); ss.neg = Math.min(ss.neg, s.drive);
    ss.idle = 0;
  } else if (s.sess) s.sess.idle += h;
  s.idle = moving ? 0 : s.idle + h;
}

const pointerText = (r: { defl: number; swing: boolean }) =>
  r.swing ? '左右摆动' : r.defl === 0 ? '不偏转' : `${r.defl > 0 ? '右' : '左'}偏 ${fmt(Math.abs(r.defl), 1)} 格`;

function rowLabel(r: Row) {
  const who = r.mode === 'rod' ? '导体' : '磁体';
  if (r.axis === 'd') return `${who}斜向`;
  const names = { x: ['向右', '向左', '左右往复'], y: ['向上', '向下', '上下往复'], z: ['向纸内', '向纸外', '前后往复'] }[r.axis];
  return who + (r.rep ? names[2] : names[r.os > 0 ? 0 : 1]);
}

/** 记录表里的结论：哪些「不偏转」的情况试过了，方向、磁极、速度的影响试过了没有 */
function checks(rows: Row[]) {
  const quiet = (r: Row) => r.defl === 0 && !r.swing;
  const open = rows.some((r) => !r.closed && r.cut && quiet(r));
  const vert = rows.some((r) => r.closed && r.axis === 'y' && !r.cut && quiet(r));
  const along = rows.some((r) => r.closed && r.axis === 'z' && !r.cut && quiet(r));
  const good = rows.filter((r) => r.closed && r.cut && r.defl !== 0 && !r.rep && !r.swing && r.axis === 'x');
  const fine = good.filter((r) => !r.full); // 撞到挡针的记录读不出数，不能用来比较大小
  const dir = good.some((a) => good.some((b) => a.north === b.north && a.rs === -b.rs));
  const pole = good.some((a) => good.some((b) => a.rs === b.rs && a.north === -b.north && side(a.defl) === -side(b.defl)));
  const speed = fine.some((a) => fine.some((b) => a.rs === b.rs && a.north === b.north && a.vmax > b.vmax * 1.3 && Math.abs(a.defl) > Math.abs(b.defl) * 1.15));
  return { open, vert, along, two: open && vert && along, dir, pole, speed, three: dir && pole && speed };
}
type Chk = ReturnType<typeof checks>;

/** 一次运动停下来（或被记录）时，把它整理成表格里的一行。 */
function rowOf(ss: Sess): Row {
  const ax = ss.a, order = (['x', 'y', 'z'] as Axis[]).sort((p, q) => ax[q] - ax[p]);
  const main = order[0], sec = order[1];
  const diag = ax[sec] > 0.35 * ax[main] && ax[sec] > 12; // 两个方向都有明显位移：斜向
  const net = diag ? side(ss.n.x) : side(ss.n[main]);
  const rep = ss.shake || ax[main] > 1.6 * Math.abs(ss.n[main]) + 8; // 走出去又回来
  const peak = Math.max(ss.pos, -ss.neg), sgn = ss.pos >= -ss.neg ? 1 : -1, full = peak > FULL;
  const defl = peak < 0.5 ? 0 : sgn * (full ? FULL : Math.round(peak * 10) / 10);
  return {
    mode: ss.mode, closed: ss.closed, north: ss.north, cut: ss.cut > CUTV, axis: diag ? 'd' : main, rep,
    rs: net, os: ss.mode === 'rod' ? net : -net, defl, swing: ss.pos > 0.4 && ss.neg < -0.4,
    vmax: Math.round(ss.vmax * CM * 10) / 10, full,
  };
}

/** 相对运动的方向：向右、向右上、向纸内…… */
const dirWord = (v: V3) => {
  const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z), m = Math.max(ax, ay, az, 1e-9);
  const part = (a: number, pos: string, neg: string) => (a > 0.35 * m ? (a > 0 ? pos : neg) : '');
  return '向' + (part(ax, '右', '左') + part(ay, '上', '下') + part(az, '纸内', '纸外') || '前');
};

export default function Induction() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>(fresh());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [mode, setMode] = useState<Mode>('rod');
  const [northUp, setNorthUp] = useState(true);
  const [closed, setClosed] = useState(true);
  const [dragAxis, setDragAxis] = useState<'xy' | 'z'>('xy');
  const [speed, setSpeed] = useState(8); // cm/s，给「自动」按钮用
  const [shaking, setShaking] = useState(false);
  const [held, setHeld] = useState(false);
  const [going, setGoing] = useState(''); // 正在进行的自动运动：'x1'、'y-1'、'd1'、'shake'，空串表示没有
  const [act, setAct] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState<{ mood: Mood; text: React.ReactNode } | null>({
    mood: 'happy',
    text: <>器材都摆好了：蹄形磁体（上 N 下 S，竖直向下的磁感线画在两极之间）、导体棒 ab、灵敏电流计和开关，连成一个闭合电路。今天要弄清：<b>什么时候电路里才会有电流？</b>先抓住导体棒，在两极之间左右拖一拖，看指针动不动。</>,
  });
  const { tasks, complete } = useTasks('induction', ['闭合开关，拖动导体棒左右切割磁感线，让指针偏转', '找出三种不偏转的情况：断开开关、上下运动、前后运动', '探究影响：改变运动方向、对调磁极、改变速度，指针偏转都跟着变', '算出练一练里的答案']);
  const chk = useMemo(() => checks(rows), [rows]);
  const speedPx = speed / CM;
  const cfg = useRef<Cfg>({ mode, closed, speedPx });
  cfg.current = { mode, closed, speedPx };
  const flags = useRef({ t0: false, touched: false, clack: 0 });
  const who = mode === 'rod' ? '导体' : '磁体';

  useRaf(act, (dt) => {
    const s = sim.current, c = cfg.current;
    const had = !!s.push, flipping = s.flipDir !== 0;
    const n = Math.max(1, Math.round(dt * 600)), h = dt / n;
    for (let i = 0; i < n; i++) step(s, c, h);
    // 开关闸刀、磁极翻转、电流小点的动画
    s.sw += ((c.closed ? 1 : 0) - s.sw) * Math.min(1, dt * 20);
    if (s.flipDir) {
      s.flipP = clamp(s.flipP + s.flipDir * dt * 4.5, 0, 1);
      if (s.flipP === 0) { s.north = (s.north === 1 ? -1 : 1) as Pole; s.flipDir = 1; }
      else if (s.flipP === 1) s.flipDir = 0;
    }
    s.phi = (s.phi + s.drive * 16 * dt + 30000) % 30000;
    if (Math.abs(s.th) >= FULL && Math.abs(s.om) > 3) {
      const now = performance.now();
      if (now - flags.current.clack > 300) { flags.current.clack = now; sfx.thud(); }
    }
    // 第一次让指针偏转：完成第一个任务
    if (!flags.current.t0 && c.closed && Math.abs(s.drive) > 1) {
      flags.current.t0 = true;
      complete(0);
      sfx.ding();
      setNote({ mood: 'wow', text: <>指针偏转了！{who}以 {fmt(Math.hypot(s.vel.x, s.vel.y, s.vel.z) * CM, 1)} cm/s 相对磁体{dirWord(s.vel)}运动，切割磁感线，电路里产生了<b>感应电流</b>：导体中电流方向 {s.drive > 0 ? 'a → b' : 'b → a'}，指针{pointerText({ defl: s.th, swing: false })}。点「记录这次」把它记下来。</> });
    }
    if (had && !s.push) {
      setGoing('');
      const r = s.sess ? rowOf(s.sess) : null;
      setNote({ mood: 'happy', text: r ? <>这次运动结束了：{rowLabel(r)}，速度最大 {fmt(r.vmax, 1)} cm/s，指针{r.full ? '撞到挡针' : pointerText(r)}。点「记录这次」把它记进表格。</> : '这次运动太短了，没法记录。' });
    }
    if (flipping && !s.flipDir) setNote({ mood: 'think', text: <>磁极对调了：现在{s.north === 1 ? '上 N 下 S，磁感线竖直向下' : '上 S 下 N，磁感线竖直向上'}。再让{who}按原来的方向运动，看指针往哪边偏。</> });
    redraw();
    // 都停稳了就停掉动画循环
    const still = !held && !s.push && !s.shake && !s.flipDir && Math.abs(s.th) < 0.004 && Math.abs(s.om) < 0.03
      && Math.abs(s.sw - (c.closed ? 1 : 0)) < 0.002 && dist(s.rod, s.tRod) < 0.05 && dist(s.mag, s.tMag) < 0.05;
    if (still) setAct(false);
  });

  const stop = () => {
    const s = sim.current;
    s.push = null;
    if (s.shake) { s.shake = false; setShaking(false); }
    setGoing('');
  };

  /** 往某个方向还能走多远（单位长度）。 */
  const roomOf = (axis: Dir, sign: number) => {
    const s = sim.current, o = mode === 'rod' ? s.tRod : s.tMag;
    const one = (a: Axis) => {
      const [lo, hi] = mode === 'rod' ? (a === 'x' ? rodSpan(s.mag) : LIMS[a]) : magSpan(s.rod, a);
      return sign > 0 ? hi - o[a] : o[a] - lo;
    };
    return axis === 'd' ? Math.min(one('x'), one('y')) * Math.SQRT2 : one(axis);
  };

  /** 「自动」按钮：让导体（或磁体）以设定速度沿某个方向匀速走一段。 */
  const go = (axis: Dir, sign: number) => {
    const key = `${axis}${sign}`, s = sim.current;
    if (going === key) { sfx.tap(); stop(); setNote(null); return; }
    let room = roomOf(axis, sign);
    if (axis === 'd' && room < 20) { sign = -1; room = roomOf('d', -1); } // 斜向上方没地方了，就往斜下方走
    if (room < 12) {
      sfx.fail();
      setNote({ mood: 'think', text: <>这一侧已经到头了，没法再往这边运动。先点「回中间」放回原位，再试。</> });
      return;
    }
    stop();
    s.rod = s.tRod; s.mag = s.tMag; s.prev = sub(s.rod, s.mag);
    s.push = { axis, sign, left: Math.min(room, PUSH) };
    setGoing(key);
    setAct(true);
    sfx.whoosh();
    const word = axis === 'd' ? '沿 45° 斜向' : ({ x: ['向左', '向右'], y: ['向下', '向上'], z: ['向纸外', '向纸内'] } as Record<Axis, [string, string]>)[axis][sign > 0 ? 1 : 0];
    setNote({ mood: 'happy', text: <>让{who}以 <b>{speed} cm/s</b> {word}匀速运动，盯住电流计的指针。停下来以后点「记录这次」。</> });
  };

  const toggleShake = () => {
    const s = sim.current;
    if (shaking) { sfx.tap(); stop(); setNote(null); return; }
    stop();
    const [lo, hi] = mode === 'rod' ? rodSpan(s.mag) : magSpan(s.rod, 'x');
    const amp = Math.min(AMP, (hi - lo) / 2);
    const o = mode === 'rod' ? s.tRod : s.tMag;
    s.shakeA = amp;
    s.shakeX = clamp(o.x, lo + amp, hi - amp);
    o.x = s.shakeX;
    s.rod = s.tRod; s.mag = s.tMag; s.prev = sub(s.rod, s.mag);
    s.phase = 0; s.shake = true; s.sess = null;
    setShaking(true); setGoing('shake'); setAct(true);
    sfx.whoosh();
    setNote({ mood: 'happy', text: <>来回摇{who}：以 {speed} cm/s 的最大速度左右往复。指针会怎样？停下来以后点「记录这次」。</> });
  };

  const recenter = () => {
    const s = sim.current;
    stop();
    s.rod = s.tRod = v3(BX); s.mag = s.tMag = v3(); s.prev = v3(BX); s.vel = v3(); s.sess = null;
    sfx.pop();
    setAct(true);
    setNote({ mood: 'happy', text: '导体放回两极之间，磁体放回原位。' });
  };

  const flip = () => {
    const s = sim.current;
    if (s.flipDir) return;
    sfx.tap();
    s.flipDir = -1;
    setNorthUp((u) => !u);
    setAct(true);
  };

  const toggleSwitch = () => {
    sfx.tap();
    const next = !closed;
    setClosed(next);
    setAct(true);
    setNote(next
      ? { mood: 'happy', text: <>开关<b>闭合</b>，电路接通。导体不动时没有电流，指针指零；让导体切割磁感线试试。</> }
      : { mood: 'think', text: <>开关<b>断开</b>了，电路不通。再让{who}切割磁感线：导体两端会有感应电压，但电路里没有电流，指针不偏转。</> });
  };

  /** 手拖导体（或磁体）。「拖：左右上下」在 xy 平面里拖，「拖：前后」沿导体棒的方向拖。 */
  const grab = (e: React.PointerEvent, what: Mode) => {
    if (what !== mode) return;
    const s = sim.current;
    sfx.tap();
    stop();
    flags.current.touched = true;
    s.sess = null;
    setHeld(true); setAct(true); setNote(null);
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const o0 = what === 'rod' ? { ...s.tRod } : { ...s.tMag };
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const dx = p.x - p0.x, dy = p.y - p0.y;
      const t = dragAxis === 'xy' ? v3(o0.x + dx, o0.y - dy, o0.z) : v3(o0.x, o0.y, o0.z + (0.5 * dx - 0.25 * dy) / 0.3125);
      if (what === 'rod') s.tRod = clampRod(t, s.mag); else s.tMag = clampMag(t, s.rod);
    }, () => {
      setHeld(false);
      const r = s.sess ? rowOf(s.sess) : null;
      if (r) setNote({ mood: 'happy', text: <>这次运动：{rowLabel(r)}，速度最大 {fmt(r.vmax, 1)} cm/s，指针{r.full ? '撞到挡针' : pointerText(r)}。点「记录这次」把它记进表格。</> });
    });
  };

  /** 记下最近一次运动，并说出它说明了什么。 */
  const record = () => {
    const s = sim.current, ss = s.sess;
    if (s.push || s.shake || held) { sfx.fail(); setNote({ mood: 'think', text: '这次运动还没结束，等它停下来再记。' }); return; }
    if (!ss) { sfx.fail(); setNote({ mood: 'think', text: '还没有可记的一次运动。先拖动导体（或磁体），或者点下面的「向右」等按钮让它动起来。' }); return; }
    const row = rowOf(ss), all = [...rows, row], c = checks(all);
    setRows(all);
    s.sess = null;
    if (c.two) complete(1);
    if (c.three) complete(2);
    if ((!chk.two && c.two) || (!chk.three && c.three)) sfx.success(); else sfx.pop();
    setNote(verdict(row, all, c, chk));
  };

  const verdict = (row: Row, all: Row[], c: Chk, was: Chk): { mood: Mood; text: React.ReactNode } => {
    const v = fmt(row.vmax, 1), lr = (d: number) => (d > 0 ? '右' : '左');
    const miss1 = ([!c.open && '断开开关', !c.vert && '上下运动', !c.along && '前后运动'] as (string | false)[]).filter(Boolean).join('、');
    const miss2 = ([!c.dir && '运动方向', !c.pole && '磁极方向', !c.speed && '运动快慢'] as (string | false)[]).filter(Boolean).join('、');
    const tail1 = c.two ? (was.two ? null : <b>三种不偏转的情况都找到了！</b>) : <>三种不偏转还差：{miss1}。</>;
    const tail2 = c.three ? (was.three ? null : <b>三个影响都验证了！</b>) : <>三个影响还差：{miss2}。</>;
    const good = (r: Row) => r.closed && r.cut && r.defl !== 0 && !r.rep && !r.swing && r.axis === 'x';
    if (row.defl === 0 && !row.swing) {
      const wow = !was.two && c.two;
      if (!row.closed && row.cut) return { mood: wow ? 'wow' : 'happy', text: <>记下了：开关<b>断开</b>，{rowLabel(row)}，速度 {v} cm/s，切割磁感线，指针<b>不偏转</b>。导体两端有感应电压，但电路不通，没有电流。{tail1}</> };
      if (!row.closed) return { mood: 'think', text: <>记下了：开关断开，而且这次运动没有切割磁感线，指针不偏转。要说明「断开开关时不偏转」，得让{row.mode === 'rod' ? '导体' : '磁体'}做一次和开关闭合时一样的切割运动，再比较。{tail1}</> };
      if (row.axis === 'y') return { mood: wow ? 'wow' : 'happy', text: <>记下了：{rowLabel(row)}，速度 {v} cm/s——这是<b>沿着磁感线</b>的方向，没有切割磁感线，指针不偏转。{tail1}</> };
      if (row.axis === 'z') return { mood: wow ? 'wow' : 'happy', text: <>记下了：{rowLabel(row)}，速度 {v} cm/s——这是<b>沿着导体自身长度</b>的方向，没有切割磁感线，指针不偏转。{tail1}</> };
      if (row.axis === 'x') return { mood: 'think', text: <>记下了：{rowLabel(row)}，但导体已经移到磁极边缘之外，那里几乎没有磁场，没有切割磁感线，指针不偏转。{tail1}</> };
      return { mood: 'think', text: <>记下了：{rowLabel(row)}，但水平方向的分量太小，没有切割磁感线，指针不偏转。{tail1}</> };
    }
    if (row.full) return { mood: 'oops', text: <>指针<b>撞到挡针</b>了（超过 {FULL} 格），读不出数：{rowLabel(row)}，速度 {v} cm/s，电流太大。这次记录不能用来比较大小。把「自动运动速度」调小一点再试，或者慢慢拖。</> };
    if (row.swing) return { mood: 'wow', text: <>记下了：{rowLabel(row)}，指针<b>左右摆动</b>。运动方向一变，感应电流的方向就跟着变，电流是<b>交变电流</b>——发电机发出来的就是这种电流。</> };
    if (row.axis === 'd') return { mood: 'wow', text: <>记下了：{rowLabel(row)}，速度 {v} cm/s，指针{pointerText(row)}。斜着运动时，只有<b>垂直磁感线的速度分量</b>（{fmt(Math.abs(row.defl) * 2, 1)} cm/s）在切割磁感线。</> };
    const prev = all.slice(0, -1).filter((r) => good(r) && r.mode === row.mode);
    const opp = prev.find((r) => r.north === row.north && r.rs === -row.rs);
    const pol = prev.find((r) => r.rs === row.rs && r.north === -row.north);
    const both = prev.find((r) => r.rs === -row.rs && r.north === -row.north);
    const fast = prev.find((r) => r.north === row.north && r.rs === row.rs && !r.full
      && (r.vmax > row.vmax * 1.3 ? Math.abs(r.defl) > Math.abs(row.defl) * 1.15 : row.vmax > r.vmax * 1.3 && Math.abs(row.defl) > Math.abs(r.defl) * 1.15));
    const dirT = opp && <>和上一次（{rowLabel(opp)}，{pointerText(opp)}）相比，运动方向反了，指针也从{lr(opp.defl)}偏变成{lr(row.defl)}偏：<b>运动方向反向，感应电流的方向就反向</b>。</>;
    const poleT = pol && <>和上一次（{rowLabel(pol)}，{pointerText(pol)}）相比，磁极对调了（磁场方向反向），指针也从{lr(pol.defl)}偏变成{lr(row.defl)}偏：<b>磁场方向反向，感应电流的方向也反向</b>。</>;
    const speedT = fast && <>速度从 {fmt(fast.vmax, 1)} cm/s 变成 {v} cm/s（{fmt(row.vmax / fast.vmax, 2)} 倍），指针从 {fmt(Math.abs(fast.defl), 1)} 格变成 {fmt(Math.abs(row.defl), 1)} 格（{fmt(Math.abs(row.defl / fast.defl), 2)} 倍）：<b>切割得越快，感应电流越大</b>。</>;
    const bothT = both && <>和上一次（{rowLabel(both)}，{pointerText(both)}）相比，运动方向和磁极都反了，指针却同样{lr(row.defl)}偏：<b>两个同时反向，感应电流的方向不变</b>。</>;
    const fresh = [!was.dir && c.dir && dirT, !was.pole && c.pole && poleT, !was.speed && c.speed && speedT].find(Boolean);
    const talk = fresh ?? speedT ?? dirT ?? poleT ?? bothT ?? <>{rowLabel(row)}，{row.north === 1 ? '上 N 下 S' : '上 S 下 N'}，速度 {v} cm/s，指针{pointerText(row)}，导体中的电流方向 {row.defl > 0 ? 'a → b' : 'b → a'}。</>;
    return { mood: fresh || (!was.three && c.three) ? 'wow' : 'happy', text: <>{talk}{tail2}</> };
  };

  // ---------- 画面 ----------
  const s = sim.current;
  const rel = sub(s.rod, s.mag);
  const ky = Math.abs(2 * s.flipP - 1); // 对调磁极的动画：磁体绕水平轴翻过来
  const vCm = Math.hypot(s.vel.x, s.vel.y, s.vel.z) * CM, vPerp = Math.abs(s.cutV) * CM;
  const moving = s.idle < 0.12;
  const pegged = Math.abs(s.th) >= FULL - 0.005;
  const reading = pegged ? '撞到挡针！' : Math.abs(s.th) < 0.05 ? '不偏转' : `${s.th > 0 ? '右' : '左'}偏 ${fmt(Math.abs(s.th), 1)} 格`;
  const flow = Math.abs(s.drive) > 0.05; // 电路里有电流
  const A = pp(0, 0, -HL, s.rod), B = pp(0, 0, HL, s.rod); // 导体棒 a 端（靠近读者）、b 端（在磁体后面）
  const ap: Pt = [A.x, A.y], bp: Pt = [B.x, B.y];
  const rodLen = Math.hypot(B.x - A.x, B.y - A.y);
  const ux = (B.x - A.x) / rodLen, uy = (B.y - A.y) / rodLen;
  const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
  const sg = s.drive > 0 ? 1 : -1; // 电流方向：+1 是 a → b

  // 磁感线：导体正经过的那条变橙色；这一次运动里已经扫过的变成浅橙色
  const x0 = rel.x - (s.sess ? s.sess.n.x : 0);
  const sweeping = !!s.sess && s.sess.cut > CUTV && Math.abs(rel.x - x0) > 1;
  const fieldRow = (zf: number) => COLS.map((xf) => {
    const p0 = pp(xf, GY, zf, s.mag, ky), p1 = pp(xf, -GY, zf, s.mag, ky);
    const inSpan = zf >= rel.z - HL && zf <= rel.z + HL;
    const near = inSpan ? clamp(1 - Math.abs(xf - rel.x) / 13, 0, 1) : 0;
    const past = inSpan && sweeping && xf > Math.min(x0, rel.x) && xf < Math.max(x0, rel.x);
    const col = near > 0 ? mix(VIOLET, ORANGE, near) : past ? '#FF9E7A' : VIOLET;
    const cx = (p0.x + p1.x) / 2, cy = (p0.y + p1.y) / 2, dn = s.north; // 上 N 下 S 时箭头朝下
    return (
      <g key={`${zf}:${xf}`} stroke={col} fill={col} opacity={near > 0 || past ? 1 : 0.5}>
        <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} strokeWidth={1.6 + 2 * near + (past ? 0.6 : 0)} strokeLinecap="round" />
        <polygon stroke="none" points={`${cx},${cy + 6 * dn} ${cx - 4.5},${cy - 5 * dn} ${cx + 4.5},${cy - 5 * dn}`} />
      </g>
    );
  });

  const rodDots = flow ? [0, 1, 2, 3].map((k) => (k / 4 + s.phi / rodLen) % 1) : [];
  const rodLayer = (
    <g className={mode === 'rod' ? 'handle' : undefined} onPointerDown={(e) => grab(e, 'rod')}>
      <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke="transparent" strokeWidth="34" strokeLinecap="round" />
      <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={INK} strokeWidth="12" strokeLinecap="round" />
      <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke="#C6CCD8" strokeWidth="7" strokeLinecap="round" />
      <line x1={A.x - 1} y1={A.y - 1.6} x2={B.x - 1} y2={B.y - 1.6} stroke="#F2F4F8" strokeWidth="2" strokeLinecap="round" />
      {rodDots.map((u, i) => <circle key={i} cx={A.x + (B.x - A.x) * u} cy={A.y + (B.y - A.y) * u} r="4" fill={YELLOW} stroke={INK} strokeWidth="1.5" />)}
      {flow && <Arrow x={mx + uy * 19 - ux * 17 * sg} y={my - ux * 19 - uy * 17 * sg} dx={ux * 34 * sg} dy={uy * 34 * sg} color={YELLOW} halo />}
      {flow && <text x={mx + uy * 36} y={my - ux * 36 + 5} fontSize="13" fontWeight="900" textAnchor="middle" {...halo}>I</text>}
      <text x={A.x - 12} y={A.y + 12} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>a</text>
      <text x={B.x - 9} y={B.y - 11} fontSize="15" fontWeight="900" textAnchor="middle" {...halo}>b</text>
      {!flags.current.touched && mode === 'rod' && <circle cx={mx} cy={my} r="20" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" pointerEvents="none" />}
    </g>
  );

  // 导线：b →「+」接线柱；a → 开关 →「−」接线柱。电流从 a 流向 b 时从「+」流入，指针右偏
  const wire = { fill: 'none', stroke: INK, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const P = (p: { x: number; y: number }): Pt => [p.x, p.y];
  const segs: Pt[][] = [[bp, P(GP)], [P(GM), P(WB), P(WA), P(SWR), P(SWL)], [P(SWL), ap]];
  const segLen = segs.map((p) => p.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0));
  const gap = Math.hypot(GP.x - GM.x, GP.y - GM.y);
  const total = rodLen + segLen[0] + gap + segLen[1] + segLen[2];
  const along = (p: Pt[], d: number): Pt => {
    for (let i = 1; i < p.length; i++) {
      const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      if (d <= l) return [p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * d) / l, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * d) / l];
      d -= l;
    }
    return p[p.length - 1];
  };
  const wireDots = flow ? Array.from({ length: Math.floor(total / 26) }, (_, k) => (k * 26 + s.phi) % total).flatMap((q): { p: Pt; seg: number }[] => {
    if (q < rodLen) return []; // 导体棒上的小点另外画
    let d = q - rodLen;
    if (d < segLen[0]) return [{ p: along(segs[0], d), seg: 0 }];
    d -= segLen[0] + gap; // 电流计内部不画
    if (d < 0) return [];
    if (d < segLen[1]) return [{ p: along(segs[1], d), seg: 1 }];
    d -= segLen[1];
    return d < segLen[2] ? [{ p: along(segs[2], d), seg: 2 }] : [];
  }) : [];
  const dot = (d: { p: Pt; seg: number }, i: number) => <circle key={i} cx={d.p[0]} cy={d.p[1]} r="4" fill={YELLOW} stroke={INK} strokeWidth="1.5" />;

  const pn = pp(13, GY + PT / 2, -ZF, s.mag, ky), ps = pp(13, -(GY + PT / 2), -ZF, s.mag, ky);
  const poleText = (n: Pole, p: { x: number; y: number }) => (
    <g key={n} className="handle" onClick={flip}>
      <rect x={p.x - 30} y={p.y - 13} width="60" height="26" fill="transparent" />
      <text x={p.x} y={p.y + 6} fontSize="17" fontWeight="900" textAnchor="middle" fill="#fff" stroke={INK} strokeWidth="3" strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>{n === 1 ? 'N' : 'S'}</text>
    </g>
  );
  const magHandle = mode === 'mag' && (
    <polygon className="handle" onPointerDown={(e) => grab(e, 'mag')} fill="transparent"
      points={[pt(XA, -GY - PT, -ZF, s.mag, ky), pt(XB, -GY - PT, -ZF, s.mag, ky), pt(XB, -GY, -ZF, s.mag, ky), pt(XA + SP, -GY, -ZF, s.mag, ky), pt(XA + SP, GY, -ZF, s.mag, ky), pt(XB, GY, -ZF, s.mag, ky), pt(XB, GY + PT, -ZF, s.mag, ky), pt(XA, GY + PT, -ZF, s.mag, ky)].join(' ')} />
  );

  // 导体相对磁体的速度矢量（蓝色）；有上下/前后分量时，再画出切割磁感线的分量（虚线）
  const VS = 6; // 每 cm/s 画 6 px
  const vdx = (s.vel.x + K * s.vel.z) * CM * VS, vdy = (-s.vel.y - M * s.vel.z) * CM * VS;
  const vSide = Math.hypot(s.vel.y, s.vel.z) > 0.3 * Math.abs(s.vel.x);
  const velArrow = vCm > 1.7 && (
    <g pointerEvents="none">
      {vSide && <Arrow x={mx} y={my} dx={s.vel.x * CM * VS} dy={0} color={BLUE} dash halo />}
      {vSide && <text x={mx + s.vel.x * CM * VS} y={my + 20} fontSize="12" fontWeight="700" textAnchor="middle" fill={BLUE} {...halo}>切割分量 {fmt(vPerp, 1)}</text>}
      <Arrow x={mx} y={my} dx={vdx} dy={vdy} color={BLUE} halo />
      <text x={mx + vdx + (vdx >= 0 ? 8 : -8)} y={my + vdy - 8} fontSize="13" fontWeight="700" textAnchor={vdx >= 0 ? 'start' : 'end'} fill={BLUE} {...halo}>v = {fmt(vCm, 1)} cm/s</text>
    </g>
  );

  const ang = ((1 - s.sw) * 30 * Math.PI) / 180;
  const blade = { x: SWL.x + BL * Math.cos(ang), y: SWL.y - BL * Math.sin(ang) };
  const switchLayer = (
    <g className="handle" onClick={toggleSwitch}>
      <rect x={SWL.x - 26} y={SWL.y - 100} width={SWR.x - SWL.x + 52} height="128" fill="transparent" />
      <rect x={SWL.x - 16} y={SWL.y - 9} width={SWR.x - SWL.x + 32} height="24" rx="5" fill="#E9E2D4" stroke={INK} strokeWidth="2.5" />
      <circle cx={SWL.x} cy={SWL.y} r="6" fill="#fff" stroke={INK} strokeWidth={2.5} />
      <circle cx={SWR.x} cy={SWL.y} r="6" fill="#fff" stroke={INK} strokeWidth={2.5} />
      <line x1={SWL.x} y1={SWL.y} x2={blade.x} y2={blade.y} stroke={closed ? GREEN : RED} strokeWidth="5" strokeLinecap="round" />
      <circle cx={blade.x} cy={blade.y} r="6.5" fill={INK} />
      <text x={(SWL.x + SWR.x) / 2} y={SWL.y + 38} fontSize="13" textAnchor="middle" fontWeight="700" fill={closed ? GREEN : RED}>开关 S（点我）· {closed ? '闭合' : '断开'}</text>
    </g>
  );

  // 灵敏电流计：0 在中间的表盘，指针有惯性，撞到挡针就弹回
  const R = NL + 6;
  const pol = (d: number, r: number): Pt => [CX + r * Math.sin((d * DEG * Math.PI) / 180), CY - r * Math.cos((d * DEG * Math.PI) / 180)];
  const tip = pol(s.th, NL), e0 = pol(-FULL, R), e1 = pol(FULL, R);
  const meter = (
    <g>
      <rect x={526} y={36} width={280} height={264} rx={10} fill="#fff" stroke={INK} strokeWidth={3} />
      <path d={`M${e0[0]} ${e0[1]}A${R} ${R} 0 0 1 ${e1[0]} ${e1[1]}`} fill="none" stroke={INK} strokeWidth={2} />
      {Array.from({ length: 21 }, (_, i) => i / 2 - 5).map((d) => {
        const big = Number.isInteger(d), a = pol(d, R), b = pol(d, R - (big ? 12 : 7));
        return <line key={d} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={INK} strokeWidth={big ? 2 : 1.2} />;
      })}
      {[-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((d) => {
        const p = pol(d, R + 13);
        return <text key={d} x={p[0]} y={p[1] + 4} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight="700" fill={d === 0 ? RED : INK}>{Math.abs(d)}</text>;
      })}
      {[-1, 1].map((g) => { const p = pol(g * FULL, NL + 3); return <circle key={g} cx={p[0]} cy={p[1]} r="4" fill={INK} />; })}
      <text x={538} y={122} fontSize="16" fontWeight="900" textAnchor="middle" fill={DIM}>−</text>
      <text x={782} y={122} fontSize="16" fontWeight="900" textAnchor="middle" fill={RED}>+</text>
      <line x1={CX} y1={CY} x2={tip[0]} y2={tip[1]} stroke={pegged ? RED : INK} strokeWidth={3} strokeLinecap="round" />
      <circle cx={CX} cy={CY} r="7" fill={YELLOW} stroke={INK} strokeWidth={2.5} />
      <text x={CX} y={CY + 42} fontSize="15" fontWeight="700" textAnchor="middle" fill={pegged ? RED : INK}>{reading}</text>
      <text x={CX} y={CY + 64} fontSize="12" textAnchor="middle" fill={DIM}>灵敏电流计 G · 0 在中间</text>
      {([[GP, '+', RED], [GM, '−', INK]] as [{ x: number; y: number }, string, string][]).map(([p, t, c]) => (
        <g key={t}>
          <line x1={p.x + 7} y1={p.y} x2={526} y2={p.y} stroke={INK} strokeWidth={3} />
          <circle cx={p.x} cy={p.y} r="7" fill="#fff" stroke={INK} strokeWidth={2.5} />
          <text x={p.x} y={p.y - 12} fontSize="15" fontWeight="900" textAnchor="middle" fill={c}>{t}</text>
        </g>
      ))}
    </g>
  );

  const num = (v: string, c: string) => <tspan x="116" fontFamily="var(--num)" fontSize="16" fontWeight="700" fill={c}>{v}</tspan>;
  const hud = (
    <g transform="translate(14 10)">
      <rect width="232" height="92" rx="6" fill={INK} />
      <text x="12" y="21" fontSize="12" fill="#fff" opacity="0.75">{northUp ? '上 N 下 S' : '上 S 下 N'} · 开关{closed ? '闭合' : '断开'} · {mode === 'rod' ? '动导体' : '动磁体'}</text>
      <text x="12" y="44" fontSize="13" fill="#fff">相对速度 v{num(`${fmt(vCm, 1)} cm/s`, '#7FA4FF')}</text>
      <text x="12" y="64" fontSize="13" fill="#fff">切割磁感线分量{num(`${fmt(vPerp, 1)} cm/s`, '#FF9E7A')}</text>
      <text x="12" y="84" fontSize="13" fill="#fff">指针{num(reading, '#FFD43B')}</text>
    </g>
  );
  const legend = (
    <g transform="translate(262 10)">
      <rect width="236" height="92" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <g stroke={VIOLET} fill={VIOLET} opacity="0.6"><line x1="16" y1="12" x2="16" y2="26" strokeWidth="1.6" /><polygon points="16,28 12,21 20,21" /></g>
      <text x="32" y="24" fontSize="12">磁感线：从 N 极指向 S 极</text>
      <line x1="9" y1="42" x2="23" y2="42" stroke={ORANGE} strokeWidth="3.6" strokeLinecap="round" />
      <text x="32" y="46" fontSize="12">正在被导体切割的磁感线</text>
      <circle cx="16" cy="62" r="4" fill={YELLOW} stroke={INK} strokeWidth="1.5" />
      <text x="32" y="66" fontSize="12">导体中的感应电流（流动方向）</text>
      <path d="M8 82h14m-5 -4l5 4l-5 4" fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <text x="32" y="86" fontSize="12">相对速度 v（虚线：切割分量）</text>
    </g>
  );

  const chip = (ok: boolean, label: string, x: number, y: number) => (
    <g key={label} transform={`translate(${x} ${y})`}>
      <circle cx="6" cy="-4" r="5.5" fill={ok ? GREEN : '#fff'} stroke={ok ? GREEN : '#B9B6C2'} strokeWidth="1.5" />
      {ok && <path d="M3.2 -4l2 2l3.4 -4" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
      <text x="16" y="0" fontSize="12" fontWeight={ok ? 700 : 400} fill={ok ? INK : DIM}>{label}</text>
    </g>
  );
  const n1 = [chk.open, chk.vert, chk.along].filter(Boolean).length, n2 = [chk.dir, chk.pole, chk.speed].filter(Boolean).length;
  const concl = (
    <g transform="translate(14 312)">
      <rect width="190" height="140" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">结论进度</text>
      <text x="180" y="18" fontSize="12" textAnchor="end" fill={DIM} fontFamily="var(--num)">{n1 + n2}/6</text>
      <line x1="8" x2="182" y1="25" y2="25" stroke={INK} strokeOpacity="0.3" />
      <text x="10" y="42" fontSize="11" fill={DIM}>三种不偏转</text>
      <text x="102" y="42" fontSize="11" fill={DIM}>三个影响</text>
      {chip(chk.open, '断开开关', 10, 61)}{chip(chk.vert, '上下运动', 10, 81)}{chip(chk.along, '前后运动', 10, 101)}
      {chip(chk.dir, '运动方向', 102, 61)}{chip(chk.pole, '磁极方向', 102, 81)}{chip(chk.speed, '运动快慢', 102, 101)}
      <text x="10" y="126" fontSize="11" fill={n1 + n2 === 6 ? GREEN : DIM} fontWeight={n1 + n2 === 6 ? 700 : 400}>{n1 + n2 === 6 ? '六条结论都有证据了' : `不偏转 ${n1}/3 · 影响 ${n2}/3`}</text>
    </g>
  );

  const cols = [12, 110, 152, 206, 272];
  const table = (
    <g transform="translate(452 312)">
      <rect width="354" height="140" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">实验记录（最近 5 次，共 {rows.length} 次）</text>
      {['怎么动', '开关', '磁极', '速度', '指针'].map((h, i) => <text key={h} x={cols[i]} y="36" fontSize="11" fill={DIM}>{h}</text>)}
      <line x1="8" x2="346" y1="42" y2="42" stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <text x="12" y="66" fontSize="12" fill={DIM}>动一次，再点「记录这次」，数据会出现在这里</text>}
      {rows.slice(-5).map((r, i) => {
        const quiet = r.defl === 0 && !r.swing;
        return (
          <g key={i} fontSize="12" opacity={quiet ? 0.8 : 1}>
            <text x={cols[0]} y={58 + i * 17}>{rowLabel(r)}</text>
            <text x={cols[1]} y={58 + i * 17} fill={r.closed ? INK : RED} fontWeight={r.closed ? 400 : 700}>{r.closed ? '闭合' : '断开'}</text>
            <text x={cols[2]} y={58 + i * 17}>{r.north === 1 ? '上N下S' : '上S下N'}</text>
            <text x={cols[3]} y={58 + i * 17} fontFamily="var(--num)">{fmt(r.vmax, 1)} cm/s</text>
            <text x={cols[4]} y={58 + i * 17} fontWeight="700" fill={r.full ? RED : quiet ? DIM : r.swing ? VIOLET : INK}>{r.full ? '撞挡针' : pointerText(r)}</text>
          </g>
        );
      })}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="电磁感应实验：导体或磁体运动时，灵敏电流计的指针是否偏转">
      <rect width={W} height={H} fill="#FFFDF8" />
      {hud}
      {legend}
      {/* b 端的导线在磁体后面 */}
      <path d={`M${B.x} ${B.y}L${GP.x} ${GP.y}`} {...wire} />
      {wireDots.filter((d) => d.seg === 0).map(dot)}
      {faces(XA, XA + SP, -GY - PT, GY + PT, -ZF, ZF, s.mag, GREY, ky)}
      {faces(XA + SP, XB, -GY - PT, -GY, -ZF, ZF, s.mag, s.north === 1 ? BLUE3 : RED3, ky)}
      {ROWS.filter((z) => z >= rel.z).map(fieldRow)}
      {rodLayer}
      {ROWS.filter((z) => z < rel.z).map(fieldRow)}
      {faces(XA + SP, XB, GY, GY + PT, -ZF, ZF, s.mag, s.north === 1 ? RED3 : BLUE3, ky)}
      {mode === 'rod' && poleText(s.north, pn)}
      {mode === 'rod' && poleText((-s.north) as Pole, ps)}
      {magHandle}
      {velArrow}
      {/* a 端的导线和开关在磁体前面 */}
      <path d={`M${A.x} ${A.y}L${SWL.x} ${SWL.y}`} {...wire} />
      <path d={`M${SWR.x} ${SWR.y}H${WA.x}V${WB.y}L${GM.x} ${GM.y}`} {...wire} />
      {wireDots.filter((d) => d.seg > 0).map(dot)}
      {switchLayer}
      {meter}
      {concl}
      {table}
    </svg>
  );

  // ---------- 讲解 ----------
  const guide = (): { mood: Mood; text: React.ReactNode } => {
    const v = s.vel, cut = Math.abs(s.cutV) > CUTV;
    if (moving && pegged) return { mood: 'oops', text: <>拖得太快，指针<b>撞到挡针</b>了！偏转超过 {FULL} 格就读不出数。慢一点拖，或者把「自动运动速度」调小，用下面的按钮让它匀速运动。</> };
    if (moving && cut && !closed) return { mood: 'think', text: <>{who}正在切割磁感线（切割分量 {fmt(vPerp, 1)} cm/s），但开关是<b>断开</b>的：导体两端有感应电压，电路不通，没有电流，指针不偏转。</> };
    if (moving && cut) return { mood: 'wow', text: <>{who}正以 <b>{fmt(vCm, 1)} cm/s</b> 相对磁体{dirWord(v)}运动，切割磁感线的分量是 {fmt(vPerp, 1)} cm/s，指针<b>{reading}</b>，导体中的电流方向是 {s.drive > 0 ? 'a → b' : 'b → a'}。</> };
    if (moving) {
      const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
      if (ax > 0.5 * Math.hypot(ay, az) && fieldB(rel.x) * lenEff(rel.z) < 0.05) return { mood: 'think', text: <>导体已经移到磁极边缘之外，那里几乎没有磁场：{who}在动，但没有切割磁感线，指针不偏转。</> };
      if (ay >= az) return { mood: 'think', text: <>{who}在<b>上下</b>运动——这是沿着磁感线的方向，没有切割磁感线，指针不偏转。</> };
      return { mood: 'think', text: <>{who}在<b>前后</b>运动——这是沿着导体自身长度的方向，没有切割磁感线，指针不偏转。</> };
    }
    if (held) return { mood: 'think', text: <>手还抓着{who}：左右拖是切割磁感线，上下拖是沿着磁感线。也可以把「拖：左右上下」换成「拖：前后」，沿导体棒的方向拖。</> };
    if (!tasks[0].done) return { mood: 'happy', text: <>抓住导体棒，在两极之间<b>左右拖一拖</b>，看电流计的指针动不动。{closed ? '' : '开关现在是断开的，先点开关把它闭合。'}</> };
    if (!tasks[1].done) {
      const miss = ([!chk.open && '断开开关', !chk.vert && '上下运动', !chk.along && '前后运动'] as (string | false)[]).filter(Boolean).join('、');
      return { mood: 'think', text: <>指针偏转，说明电路里有感应电流。接下来找出三种<b>不偏转</b>的情况，每试一次就点「记录这次」：还差 <b>{miss}</b>。提示：点开关断开后再拖；把导体上下拖；把「拖：左右上下」换成「拖：前后」再拖。</> };
    }
    if (!tasks[2].done) {
      const miss = ([!chk.dir && '运动方向', !chk.pole && '磁极方向', !chk.speed && '运动快慢'] as (string | false)[]).filter(Boolean).join('、');
      return { mood: 'think', text: <>三种不偏转都找到了。现在用下面的按钮让{who}匀速运动（手拖太快会撞挡针），研究<b>感应电流的方向和大小</b>：还差 <b>{miss}</b>。向右、向左各一次看方向；对调磁极后再做一次；把速度调大或调小再做一次。每次都点「记录这次」。</> };
    }
    return { mood: 'wow', text: <>结论：<b>闭合电路的一部分导体在磁场中做切割磁感线运动时，电路中就产生感应电流</b>。感应电流的方向跟导体的运动方向、磁场方向有关：一个反向，电流就反向；两个同时反向，方向不变。切割得越快，电流越大。这就是电磁感应——发电机就是利用它，把<b>机械能转化为电能</b>。</> };
  };
  const talk = note ?? guide();

  return (
    <ItemShell
      id="induction"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { sfx.tap(); stop(); setMode(v); setNote(null); }} options={[['rod', '动导体'], ['mag', '动磁体']]} />
          <Seg value={dragAxis} onChange={(v) => { sfx.tap(); setDragAxis(v); }} options={[['xy', '拖：左右上下'], ['z', '拖：前后']]} />
          <button type="button" className={`btn sm ${closed ? '' : 'sun'}`} onClick={toggleSwitch}>{closed ? '断开开关' : '闭合开关'}</button>
          <button type="button" className="btn sm" onClick={flip}>对调磁极</button>
          <Slider label="自动运动速度" value={speed} min={2} max={10} step={1} unit="cm/s" onChange={setSpeed} color="var(--orange)" />
          <div className="quick">
            {([['x', 1, '向右'], ['x', -1, '向左'], ['y', 1, '向上'], ['y', -1, '向下'], ['z', 1, '向纸内'], ['z', -1, '向纸外'], ['d', 1, '斜向 45°']] as [Dir, number, string][]).map(([axis, sign, label]) => (
              <button key={`${axis}${sign}`} type="button" style={going === `${axis}${sign}` ? { background: 'var(--yellow)' } : undefined} onClick={() => go(axis, sign)}>{label}</button>
            ))}
            <button type="button" style={shaking ? { background: 'var(--yellow)' } : undefined} onClick={toggleShake}>来回摇</button>
            <button type="button" onClick={recenter}>回中间</button>
          </div>
          <button type="button" className="btn sm sun" onClick={record}>记录这次</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setGoing(''); setShaking(false); setClosed(true); setNorthUp(true); setRows([]); setNote(null); sim.current = fresh(); setAct(true); }}>还原</button>
        </>
      }
      readout={
        <Readout items={[
          ['相对速度 v', `${fmt(vCm, 1)} cm/s`],
          ['切割磁感线的分量', `${fmt(vPerp, 1)} cm/s`],
          ['指针偏转', reading],
          ['导体中的电流', flow ? (s.drive > 0 ? 'a → b' : 'b → a') : '无'],
        ]} />
      }
      side={
        <Problem
          q="灵敏电流计的偏转格数与导体切割磁感线的速度成正比。导体以 4 cm/s 向右切割磁感线时，指针向右偏 2 格。（1）导体以 10 cm/s 向右切割磁感线，指针偏几格？（2）对调磁极后，让导体以 6 cm/s 向左切割磁感线，指针偏几格？（右偏记正，左偏记负）"
          fields={[{ label: '（1）偏转', answer: 5, unit: '格' }, { label: '（2）偏转（右偏为正）', answer: 3, unit: '格' }]}
          hint="偏转格数与切割速度成正比：速度是 4 cm/s 的几倍，偏转就是 2 格的几倍。运动方向反向，感应电流反向；磁极对调（磁场方向反向），感应电流也反向。"
          solution={<p>（1）10 cm/s 是 4 cm/s 的 2.5 倍，偏转也是 2.5 倍：2 × 2.5 = 5 格，向右偏。（2）6 cm/s 是 4 cm/s 的 1.5 倍，偏转 2 × 1.5 = 3 格。运动方向由向右改为向左，感应电流反向；磁极对调，磁场方向也反向，感应电流又反向一次。两次反向互相抵消，方向不变，仍然向右偏，记为 +3。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
