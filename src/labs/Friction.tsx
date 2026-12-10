import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const KS = 36; // 弹簧劲度 N/m：示数 5 N 时弹簧伸长约 13.9 cm
const L0 = 0.2; // 测力计不受力时弹簧的长度（m），只用来算伸长
const TRACK = 0.2; // 常规装置：木块在板上最多移动 20 cm，到头就停
const RUN = 0.2; // 改进装置：木板最多被拉出 20 cm，到头就停
const DAMP = 5; // 测力计内部阻尼 N·s/m，让指针摆动后很快稳定
const RATIO = 1.15; // 最大静摩擦力 = 1.15 倍滑动摩擦力
const BASE = 2, WEIGHT = 1; // 木块重 2 N（200 g），每个砝码 1 N（100 g），g 取 10 N/kg
const ZERO_OFF = 0.3; // 没调零时指针停在 0.3 N
const X0B = 0.11; // 改进装置里木块的起点（m），给弹簧伸长留出位置
const FMAX = 5; // 弹簧测力计的量程
const SURF = {
  wood: { name: '木板', mu: 0.3, color: '#E3B77E' },
  cloth: { name: '棉布', mu: 0.5, color: '#9CC3EE' },
  towel: { name: '毛巾', mu: 0.7, color: '#F4A9BC' },
} as const;
type Surf = keyof typeof SURF;
type Rig = 'block' | 'board'; // 拉木块（常规）/ 拉木板（改进装置）
type Pull = 'auto' | 'manual' | 'jerky' | 'tilt';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Rec = { surf: Surf; G: number; flat: boolean; F: number; ok: boolean; why: string; rig: Rig };
const TILT = (30 * Math.PI) / 180;

type Sim = {
  xa: number; vb: number; // 木块的位置、速度
  hand: number; vh: number; // 手（测力计外壳）的位置、速度
  boardX: number; vboard: number; // 木板的位置、速度（改进装置里向左为负）
  stuck: boolean; // 木块和木板之间有没有相对滑动
  t: number; slipT: number | null; peak: number;
  F: number; f: number; Fx: number; N: number; // 测力计的拉力、木块受到的摩擦力、拉力水平分力、压力
  hist: { t: number; r: number; stuck: boolean }[]; // 最近 0.7 s 的指针示数
  acc: number; // 采样累加器，保证每 1/60 s 采一次
  trace: [number, number][];
};
const fresh = (x0: number): Sim => ({
  xa: x0, vb: 0, hand: x0, vh: 0, boardX: 0, vboard: 0, stuck: true, t: 0, slipT: null, peak: 0,
  F: 0, f: 0, Fx: 0, N: 0, hist: [], acc: 0, trace: [],
});
type P = {
  mu: number; G: number; th: number;
  vHand: number; // 自动拉：手的速度
  xHand: number | null; // 手动拖动：手的目标位置
  rate: number;
  vBoard: number; // 木板速度（向左为负）
};

/** 一小步物理：手通过弹簧拉木块；木块和木板之间可能是静摩擦，也可能是滑动摩擦。 */
function step(s: Sim, p: P, h: number) {
  const cs = Math.cos(p.th), sn = Math.sin(p.th), m = p.G / 10;
  if (p.xHand !== null) {
    const want = clamp((p.xHand - s.hand) / Math.max(h, 1 / 240), -0.25, 0.25);
    s.vh += (want - s.vh) * Math.min(1, 40 * h);
  } else s.vh += (p.vHand - s.vh) * Math.min(1, p.rate * h);
  s.hand += s.vh * h;
  s.vboard += (p.vBoard - s.vboard) * Math.min(1, 40 * h);
  s.boardX += s.vboard * h;

  const ext = (L0 * cs + s.hand - s.xa) / cs - L0; // 弹簧伸长（沿弹簧方向）
  const Fs = KS * Math.max(0, ext); // 胡克定律：弹簧拉力 = 劲度 × 伸长
  const Fp = Math.max(0, Fs + (ext > 0 ? DAMP * ((s.vh - s.vb) / cs) : 0));
  const Fx = Fp * cs, N = Math.max(0, p.G - Fp * sn);
  const vrel = s.vb - s.vboard; // 木块相对木板的速度，向右为正
  if (s.stuck && (Fx > p.mu * RATIO * N || Math.abs(s.vboard) > 1e-4)) {
    s.stuck = false;
    if (s.slipT === null) s.slipT = s.t;
  }
  if (s.stuck) {
    s.vb = s.vboard; // 没有相对滑动：木块跟着木板一起动
    s.f = Math.abs(Fx); // 静摩擦力 = 拉力（二力平衡）
  } else {
    const dir = vrel >= 0 ? 1 : -1;
    const fk = -p.mu * N * dir; // 滑动摩擦力，方向与相对运动相反
    s.vb += ((Fx + fk) / m) * h;
    if ((s.vb - s.vboard) * dir <= 0) { s.vb = s.vboard; s.stuck = true; }
    s.f = p.mu * N;
  }
  s.xa += s.vb * h;
  if (s.slipT === null) s.peak = Math.max(s.peak, Fp);
  s.F = Fp; // 测力计的示数 = 它实际传给木块的拉力
  s.Fx = Fx;
  s.N = N;
  s.t += h;
}

/** 示数是否已稳定：最近 0.7 s 内一直在滑动，而且指针示数变化不超过 0.08 N。 */
function isSteady(s: Sim) {
  if (s.slipT === null || s.t - s.slipT < 0.7 || s.hist.length < 20) return false;
  const rs = s.hist.map((x) => x.r);
  return !s.hist.some((x) => x.stuck) && Math.max(...rs) - Math.min(...rs) < 0.08;
}

const X0 = 60, Y0 = 250, BL = 150; // 木块左缘起点、板面高度、木块长 15 cm
const SV = 1000; // 画面比例：1 m = 1000 px（1 cm = 10 px）
const PN = SV / KS; // 测力计刻度：1 N 对应弹簧伸长 1/36 m ≈ 27.8 px
const KP = 40; // 力的箭头：每牛 40 px
const STR = 24, ROD = 16, HOUSE = 172, P0 = 150; // 细绳长、挂钩杆露出长度、外壳长、零刻度在外壳里的位置
const HANDX = X0 + BL + STR + ROD + HOUSE + 22; // 手在画面上的横坐标 = 444 + 手的位置 × 1000
const surfOptions = Object.entries(SURF).map(([k, v]) => [k, v.name] as [Surf, string]);
const r1 = (v: number) => Math.round(v * 10) / 10; // 估读到 0.1 N
const fN = (v: number) => v.toFixed(1);

export default function Friction() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>(fresh(0));
  const needle = useRef({ x: ZERO_OFF, v: 0 });
  const handTarget = useRef(0);
  const [, force] = useState(0);
  const [surf, setSurf] = useState<Surf>('wood');
  const [nw, setNw] = useState(0);
  const [flat, setFlat] = useState(true);
  const [rig, setRig] = useState<Rig>('block');
  const [pull, setPull] = useState<Pull>('auto');
  const [zeroed, setZeroed] = useState(false);
  const [speed, setSpeed] = useState(0.05);
  const [pulling, setPulling] = useState(false);
  const [act, setAct] = useState(false);
  const [log, setLog] = useState<Rec[]>([]);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const { tasks, complete } = useTasks('friction', [
    '先把测力计竖直调零，再水平匀速拉木块，记录一次有效示数',
    '同一接触面上改变压力，记录 3 种压力下的有效示数',
    '压力不变：换一种接触面、侧放各测一次，再用「拉木板」改进装置测一次',
    '算出练一练里的答案',
  ]);

  const G = BASE + nw * WEIGHT;
  const mu = SURF[surf].mu;
  const cfg = useRef({ mu, G, pull, rig, speed, pulling, zeroed });
  cfg.current = { mu, G, pull, rig, speed, pulling, zeroed };

  useRaf(act, (dt) => {
    const s = sim.current, c = cfg.current, nd = needle.current;
    const had = s.slipT !== null;
    const n = Math.max(1, Math.round(dt * 600)), h = dt / n;
    const th = c.rig === 'block' && c.pull === 'tilt' ? TILT : 0;
    const jerky = Math.floor(s.t / 0.6) % 2 ? 2.6 : 0.2;
    for (let i = 0; i < n; i++) {
      let vHand = 0, xHand: number | null = null, vBoard = 0;
      if (c.rig === 'board') {
        if (c.pulling) vBoard = -(c.pull === 'jerky' ? jerky : 1) * c.speed;
      } else if (c.pull === 'manual') {
        if (c.pulling) xHand = handTarget.current;
      } else if (c.pulling) vHand = c.pull === 'jerky' ? jerky * c.speed : c.speed;
      step(s, { mu: c.mu, G: c.G, th, vHand, xHand, rate: c.pull === 'jerky' ? 20 : 10, vBoard }, h);
      s.acc += h;
    }
    const ns = Math.floor(s.acc * 60 + 1e-9);
    s.acc -= ns / 60;
    const tgt = Math.min(FMAX + 0.3, s.F + (c.zeroed ? 0 : ZERO_OFF)); // 没调零时指针整体偏一个固定值
    for (let i = 0; i < 2; i++) {
      nd.v += (120 * (tgt - nd.x) - 16 * nd.v) * (dt / 2);
      nd.x += nd.v * (dt / 2);
    }
    for (let i = 0; i < ns; i++) {
      s.hist.push({ t: s.t, r: nd.x, stuck: s.stuck });
      if (s.trace.length < 1500) s.trace.push([s.t, nd.x]);
    }
    while (s.hist.length && s.hist[0].t < s.t - 0.7) s.hist.shift();
    if (!had && s.slipT !== null) sfx.tap();
    const end = c.rig === 'board' ? -s.boardX >= RUN : s.xa >= TRACK;
    if (c.pulling && end) {
      setPulling(false);
      setNote({ text: c.rig === 'board' ? '木板已经拉到头了。点「还原」把木板推回原位，再做下一次。' : '木块已经拉到木板尽头了。点「还原」回到起点再做下一次。', mood: 'think' });
    }
    if (!c.pulling && s.stuck && Math.abs(s.vh) < 0.002 && Math.abs(s.vboard) < 0.002 && Math.abs(tgt - nd.x) < 0.01 && Math.abs(nd.v) < 0.05) setAct(false);
    force((k) => k + 1);
  });

  const reset = (rigNow: Rig, zeroNow: boolean) => {
    sim.current = fresh(rigNow === 'board' ? X0B : 0);
    needle.current = { x: zeroNow ? 0 : ZERO_OFF, v: 0 };
    handTarget.current = sim.current.hand;
    setPulling(false);
    setAct(false);
    setNote(null);
    force((k) => k + 1);
  };
  const pickSurf = (v: Surf) => { sfx.tap(); setSurf(v); reset(rig, zeroed); };
  const pickFlat = (v: string) => { sfx.tap(); setFlat(v === 'flat'); reset(rig, zeroed); };
  const pickPull = (v: Pull) => { sfx.tap(); setPull(v); reset(rig, zeroed); };
  const pickRig = (v: Rig) => {
    sfx.tap();
    setRig(v);
    if (v === 'board' && (pull === 'manual' || pull === 'tilt')) setPull('auto');
    reset(v, zeroed);
  };
  const doZero = () => {
    sfx.ding();
    setZeroed(true);
    setAct(true); // 让指针动起来
    setNote({ text: <>调零完成：把测力计<b>竖直</b>提起，指针指在 0 刻度线上了（挂钩和指针本身有重力，所以要在竖直方向调零）。现在沿水平方向匀速拉木块。</>, mood: 'happy' });
  };
  const manual = rig === 'block' && pull === 'manual';
  const toggle = () => {
    if (pulling) { setPulling(false); setNote(null); return; }
    const s = sim.current;
    if (rig === 'board' ? -s.boardX >= RUN : s.xa >= TRACK * 0.9) reset(rig, zeroed);
    sfx.whoosh();
    setNote(null);
    setPulling(true);
    setAct(true);
  };
  const grab = (e: React.PointerEvent) => {
    if (!manual) return;
    sfx.tap();
    setNote(null);
    setPulling(true);
    setAct(true);
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      handTarget.current = clamp((p.x - HANDX) / SV, -0.02, 0.34);
    }, () => setPulling(false));
  };

  const s = sim.current, nd = needle.current;
  const th = rig === 'block' && pull === 'tilt' ? TILT : 0;
  const steady = isSteady(s);
  const sliding = !s.stuck;
  const phase: 'idle' | 'static' | 'start' | 'steady' | 'stopped' =
    !pulling && s.slipT !== null ? 'stopped'
      : s.slipT !== null ? (steady ? 'steady' : 'start')
        : s.F > 0.03 || s.t > 0.05 ? 'static' : 'idle';
  const fHold = r1(nd.x);
  const over = fHold > FMAX + 0.02;
  const good = log.filter((r) => r.ok);

  const record = () => {
    if (phase === 'idle') { setNote({ text: '还没有拉动。先点「▶ 开始拉」（或拖动测力计），示数稳定后再记。', mood: 'think' }); return; }
    let ok = true, why = '';
    if (!zeroed) { ok = false; why = `测力计没调零：指针本身就停在 ${fN(ZERO_OFF)} N，示数比真实摩擦力大 ${fN(ZERO_OFF)} N`; }
    else if (rig === 'board') {
      if (!pulling) { ok = false; why = '木板已经停下，木块和木板之间没有相对滑动，这时的摩擦力是静摩擦力'; }
      else if (!steady) { ok = false; why = '木板才刚开始滑动，示数还没稳定'; }
    } else if (pull === 'tilt') { ok = false; why = '拉力斜向上，只有水平分力和摩擦力平衡，示数比摩擦力大'; }
    else if (pull === 'jerky') { ok = false; why = '拉得忽快忽慢，木块不是匀速运动，拉力和摩擦力不相等，示数一直在跳'; }
    else if (!pulling) { ok = false; why = '手已经停下，木块在减速或已静止，示数不等于滑动摩擦力'; }
    else if (s.slipT === null || s.stuck) { ok = false; why = '木块没有在滑动：这时的示数等于静摩擦力，不是滑动摩擦力'; }
    else if (!steady) { ok = false; why = '示数还没稳定，木块还在加速，拉力比摩擦力大'; }
    else if (over) { ok = false; why = `示数超过了测力计 0~${FMAX} N 的量程`; }
    const rec: Rec = { surf, G, flat, F: fHold, ok, why, rig };
    const all = [...log, rec];
    setLog(all);
    sfx.tap();
    if (!ok) {
      sfx.fail();
      setNote({ text: <>这一次记录无效：{why}。示数记成 {fN(rec.F)} N，实际摩擦力是 <b>{fN(s.f)} N</b>。{!zeroed ? '先点「竖直调零」。' : rig === 'board' ? '重新拉木板，等示数稳定。' : '重新还原，沿水平方向匀速拉。'}</>, mood: 'oops' });
      return;
    }
    complete(0);
    const bySurf = (u: Surf) => new Set(good.filter((r) => r.surf === u).map((r) => r.G)).size;
    if ((['wood', 'cloth', 'towel'] as Surf[]).some((u) => bySurf(u) >= 3)) complete(1);
    const twoSurf = good.some((a) => good.some((b) => a.G === b.G && a.surf !== b.surf));
    const twoPose = good.some((a) => good.some((b) => a.surf === b.surf && a.G === b.G && a.flat !== b.flat));
    const someBoard = good.some((r) => r.rig === 'board');
    if (twoSurf && twoPose && someBoard) complete(2);
    sfx.ding();
    const key = (r: Rec) => `${r.surf}|${r.G}|${r.flat}`;
    const mine = good.filter((r) => key(r) === key(rec));
    const prev = good.slice(0, -1).reverse();
    if (mine.length >= 3) {
      const avg = mine.reduce((a, r) => a + r.F, 0) / mine.length;
      setNote({ text: <>同一条件（{SURF[surf].name}、压力 {G} N、{flat ? '平放' : '侧放'}）测了 {mine.length} 次：{mine.map((r) => fN(r.F)).join('、')} N，平均值 <b>{fN(avg)} N</b>。多次测量取平均值可以减小误差。</>, mood: 'wow' });
      return;
    }
    const same = prev.find((r) => r.surf === surf && r.G === G && r.flat !== flat);
    const other = prev.find((r) => r.surf === surf && r.flat === flat && r.G !== G);
    const sur = prev.find((r) => r.G === G && r.surf !== surf);
    const again = mine.length === 2 ? '同一条件再测 1 次就能取平均值。' : '同一条件再测 2 次取平均值，可以减小误差。';
    if (same) setNote({ text: <>{flat ? '平放' : '侧放'}和{same.flat ? '平放' : '侧放'}，接触面积不同，示数都是 <b>{fN(rec.F)} N</b>。滑动摩擦力与接触面积无关。{again}</>, mood: 'wow' });
    else if (other) setNote({ text: <>压力从 {other.G} N 变成 {G} N，示数从 {fN(other.F)} N 变成 {fN(rec.F)} N，比值 f / F压 = {(rec.F / G).toFixed(2)}（上一次 {(other.F / other.G).toFixed(2)}）几乎不变：f 与 F压 成正比。{again}</>, mood: 'wow' });
    else if (sur) setNote({ text: <>压力同为 {G} N：{SURF[sur.surf].name} {fN(sur.F)} N，{SURF[surf].name} {fN(rec.F)} N。{rec.F > sur.F ? '更粗糙的表面，摩擦力更大。' : '这张表面更光滑，摩擦力更小。'}{again}</>, mood: 'wow' });
    else if (rec.rig === 'board') setNote({ text: <>改进装置：木板在动，木块相对地面静止，示数 <b>{fN(rec.F)} N</b> 就是滑动摩擦力，而且不用匀速拉木板。{again}</>, mood: 'wow' });
    else setNote({ text: <>记下了：{SURF[surf].name}、压力 {G} N、{flat ? '平放' : '侧放'}，f = <b>{fN(rec.F)} N</b>。接着改变压力、换接触面、侧放，或者试试「拉木板」改进装置。{again}</>, mood: 'happy' });
  };

  // ---------- 画面几何 ----------
  const hb = flat ? 50 : 100; // 平放 15×10×5 cm，侧放时 5 cm 那面朝下，高 10 cm
  const bx = X0 + s.xa * SV, cy = Y0 - hb / 2;
  const ax = bx + BL, ay = cy; // 细绳系在木块右侧面中点
  const e = Math.max(0, nd.x) * PN; // 弹簧伸长（画面）
  const deg = (th * 180) / Math.PI;
  const Fpull = Math.max(0, nd.x);
  const showF = s.F > 0.02 || s.t > 0.05;
  const fric = s.f;
  const recent = s.hist.map((x) => x.r);
  const lo = recent.length ? Math.min(...recent) : 0, hi = recent.length ? Math.max(...recent) : 0;
  const bo = rig === 'board' ? s.boardX * SV : 0; // 改进装置里木板向左移出的像素

  const guide = (): { text: React.ReactNode; mood: Mood } => {
    const f = fN(Fpull), fr = fN(fric);
    if (phase === 'idle') {
      if (!zeroed) return { text: <>先检查器材：<b>测力计的指针没有指在零刻度线上</b>，现在停在 {fN(ZERO_OFF)} N。使用前要在<b>竖直方向</b>调零（挂钩和指针本身有重力），点「竖直调零」把它归零，否则每个示数都会带一个固定的偏差。</>, mood: 'think' };
      if (rig === 'board') return { text: <>改进装置：测力计拿稳不动，木块被它拉住；改为<b>向左拉木板</b>。木块相对木板滑动，但相对地面始终静止——二力平衡仍然成立，所以示数就等于滑动摩擦力，而且<b>不需要匀速</b>。点「▶ 开始拉」。</>, mood: 'happy' };
      return { text: <>目标：测出木块受到的<b>滑动摩擦力</b>。摩擦力看不见，只能借助二力平衡：沿<b>水平方向匀速</b>拉动木块，拉力 = 摩擦力。选好接触面和砝码，点「▶ 开始拉」，盯住测力计的指针。</>, mood: 'happy' };
    }
    if (!zeroed) return { text: <>没调零就拉：指针本来就停在 {fN(ZERO_OFF)} N，所以示数 {f} N 比真实摩擦力 {fr} N 大 {fN(ZERO_OFF)} N。这样记下的数据描在 f-F压 图上，图像不会过原点。点「竖直调零」后重新测。</>, mood: 'oops' };
    if (phase === 'stopped') {
      if (rig === 'board') return { text: <>木板停下了。木块始终没动，弹簧的拉力也没变，示数仍是 {f} N。点「还原」把木板推回原位，再做下一次。</>, mood: 'think' };
      return { text: <>手停了，木块在摩擦力作用下减速，最后停下。这时示数 {f} N 已经不是滑动摩擦力了（停下后是静摩擦力）。点「还原」回到起点，重新匀速拉。</>, mood: 'think' };
    }
    if (rig === 'board') {
      if (phase === 'steady') return { text: <>木板在滑动，木块相对地面<b>静止</b>：拉力和滑动摩擦力是一对平衡力，示数稳定在 <b>{f} N</b>，就是滑动摩擦力。木板拉得快、慢、忽快忽慢，示数都不变——所以改进装置<b>不需要匀速</b>。现在记录。</>, mood: 'wow' };
      return { text: <>木板动起来了，木块被摩擦力拖着向左，弹簧被拉长，示数上升到 {f} N。等指针稳住（弹簧拉力 = 摩擦力）再记录。</>, mood: 'think' };
    }
    if (pull === 'tilt') return { text: <>斜向上 30° 拉：示数 F = {f} N，但和摩擦力平衡的只是水平分力 F·cos30° ≈ {fN(s.Fx)} N；向上的分力还让压力减小到 {fN(s.N)} N。示数 ≠ 摩擦力（{fr} N），这样测是错的。测力计要<b>和木板平行</b>。</>, mood: 'oops' };
    if (phase === 'static') return { text: <>木块还没动！示数 {f} N。没动说明受力平衡，木块受到的<b>静摩擦力也是 {fr} N</b>，它随拉力一起增大。注意看：示数增大到多少时，木块才开始滑？</>, mood: 'think' };
    if (pull === 'jerky' && s.slipT !== null) return { text: <>拉得忽快忽慢，指针在 {fN(lo)}~{fN(hi)} N 之间跳。木块一会儿加速一会儿减速，拉力和摩擦力不平衡，读不出准确值。滑动摩擦力其实一直是 {fN(mu * G)} N，没变。</>, mood: 'oops' };
    if (phase === 'steady') return { text: <>示数稳定在 <b>{f} N</b>，木块做匀速直线运动：拉力和滑动摩擦力是一对平衡力，所以 f = {f} N。现在把这组数据记下来（读数时视线要正对指针）。</>, mood: 'wow' };
    return { text: <>木块被拉动了！刚才示数最大到 <b>{fN(s.peak)} N</b>，这接近最大静摩擦力。滑动后摩擦力变小，木块先加速，示数还在变。等指针稳住，才是匀速。</>, mood: 'think' };
  };
  const summary = tasks[0].done && tasks[1].done && tasks[2].done && !note && phase === 'idle'
    ? { text: <>结论：滑动摩擦力 f 与压力 F压 成正比（f = μF压），接触面越粗糙 f 越大；与接触面积、拉动快慢无关。测量的关键是<b>水平、匀速</b>拉动，测力计要先<b>调零</b>，同一条件多测几次取平均值。</>, mood: 'wow' as Mood }
    : null;
  const talk = note ?? summary ?? guide();

  // 测力计（局部坐标：x 轴沿拉力方向，原点在木块上的系绳点）
  const hx = STR + ROD + e; // 外壳左端
  const px = STR + ROD + P0; // 指针（随挂钩一起被拉出）
  const coil = (x1: number, x2: number) => {
    const n = 10, d = (x2 - x1) / (n * 2);
    let p = `M${x1} 0`;
    for (let i = 0; i < n * 2; i++) p += `L${x1 + d * (i + 1)} ${i % 2 ? -6 : 6}`;
    return p + `L${x2} 0`;
  };
  const scale = (
    <g transform={`translate(${ax} ${ay}) rotate(${-deg})`}>
      <line x1="0" y1="0" x2={STR} y2="0" stroke="#15141A" strokeWidth="2" />
      <path d={`M${STR} 0h${ROD + P0}`} stroke="#6B6874" strokeWidth="3" />
      <path d={`M${STR + 6} -6a6 6 0 1 0 0 12`} fill="none" stroke="#15141A" strokeWidth="2.5" />
      <rect x={hx} y="-17" width={HOUSE} height="34" rx="5" fill="#FFFFFF" stroke="#15141A" strokeWidth="2.5" />
      <rect x={hx + 6} y="-11" width={HOUSE - 18} height="22" fill="#F4F1EA" stroke="#15141A" strokeWidth="1.2" />
      <path d={coil(px + 3, hx + HOUSE - 14)} fill="none" stroke="#9AA3B5" strokeWidth="2" />
      {Array.from({ length: 51 }, (_, i) => {
        const x = hx + P0 - i * PN / 10, big = i % 10 === 0, mid = i % 5 === 0;
        return <line key={i} x1={x} y1={-11} x2={x} y2={-11 + (big ? 9 : mid ? 6 : 3.5)} stroke="#15141A" strokeWidth={big ? 1.6 : 1} />;
      })}
      {[0, 1, 2, 3, 4, 5].map((v) => (
        <text key={v} x={hx + P0 - v * PN} y="11" fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{v}</text>
      ))}
      <path d={`M${px} -12l-4 -7h8z`} fill="#E2392B" stroke="#15141A" strokeWidth="1.2" />
      <line x1={px} y1="-11" x2={px} y2="2" stroke="#E2392B" strokeWidth="2" />
      <text x={hx + HOUSE - 6} y="-21" fontSize="12" textAnchor="end" fill="#6B6874">N</text>
      <circle cx={hx + HOUSE + 9} cy="0" r="8" fill="none" stroke="#15141A" strokeWidth="3" />
      <g className={manual ? 'handle' : undefined} onPointerDown={manual ? grab : undefined} transform={`translate(${hx + HOUSE + 22} 0)`}>
        {manual && <rect x="-22" y="-24" width="44" height="48" fill="transparent" />}
        <rect x="-6" y="-14" width="30" height="28" rx="12" fill="#F6C9A0" stroke="#15141A" strokeWidth="2.5" />
        <path d="M2 -14v28M10 -14v28" stroke="#15141A" strokeWidth="1.2" opacity="0.5" />
        {manual && !pulling && <circle cx="8" cy="0" r="22" fill="none" stroke="#2F5BEA" strokeWidth="2.5" className="hint-ring" />}
      </g>
      {rig === 'board' && (
        <g transform={`translate(${hx + HOUSE + 22} -36)`}>
          <rect x="-22" y="0" width="44" height="17" rx="3" fill="#FFD43B" stroke="#15141A" strokeWidth="1.5" />
          <text y="12.5" fontSize="11" textAnchor="middle" fontWeight="700">固定</text>
        </g>
      )}
    </g>
  );

  const sc = SURF[surf];
  const tex = Array.from({ length: 39 }, (_, i) => 24 + i * 20);
  const board = (
    <g>
      {rig === 'board' && <rect x="0" y={Y0 + 14} width={W} height="22" fill="#E9E2D4" stroke="#15141A" strokeWidth="2.5" />}
      <g transform={`translate(${bo} 0)`}>
        <rect x="14" y={Y0 + 14} width="792" height="22" fill="#C98B5A" stroke="#15141A" strokeWidth="2.5" />
        <rect x="14" y={Y0} width="792" height="14" fill={sc.color} stroke="#15141A" strokeWidth="2.5" />
        {surf === 'wood' && <path d={`M30 ${Y0 + 7}h120M200 ${Y0 + 5}h160M420 ${Y0 + 8}h140M610 ${Y0 + 6}h180`} stroke="#8A5A36" strokeWidth="1.2" opacity="0.6" />}
        {surf === 'cloth' && tex.map((x) => <path key={x} d={`M${x} ${Y0 + 2}l8 10M${x + 8} ${Y0 + 2}l-8 10`} stroke="#2F5BEA" strokeWidth="0.9" opacity="0.45" />)}
        {surf === 'towel' && tex.map((x) => <path key={x} d={`M${x} ${Y0 + 12}q4 -14 8 0q4 -14 8 0`} fill="none" stroke="#B0436A" strokeWidth="1.2" opacity="0.6" />)}
        {[0, 5, 10, 15, 20].map((c) => (
          <g key={c}><line x1={X0 + c * 10} y1={Y0 + 14} x2={X0 + c * 10} y2={Y0 + 21} stroke="#fff" strokeWidth="1.5" /><text x={X0 + c * 10} y={Y0 + 32} fontSize="11" textAnchor="middle" fill="#fff">{c}</text></g>
        ))}
        <text x={X0 + 214} y={Y0 + 32} fontSize="11" fill="#fff">cm</text>
        <text x="798" y={Y0 + 31} fontSize="12" textAnchor="end" fill="#fff" fontWeight="700">水平长木板{surf === 'wood' ? '' : ` · 铺${sc.name}`}</text>
      </g>
      {rig === 'board' && (
        <g>
          <path d={`M70 ${Y0 - 12}h-44m11 -7l-11 7l11 7`} fill="none" stroke="#15141A" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <text x="46" y={Y0 - 22} fontSize="12" textAnchor="middle" fontWeight="700">拉木板</text>
        </g>
      )}
    </g>
  );
  const block = (
    <g>
      <rect x={bx} y={Y0 - hb} width={BL} height={hb} rx="3" fill="#E8B96B" stroke="#15141A" strokeWidth="3" />
      <path d={`M${bx + 10} ${Y0 - hb + 12}h${BL - 40}M${bx + 24} ${Y0 - 12}h${BL - 50}`} stroke="#A9773C" strokeWidth="1.5" opacity="0.7" />
      <text x={bx + BL / 2} y={Y0 - hb / 2 + 5} fontSize="13" textAnchor="middle" fontWeight="700">木块{flat ? '平放' : '侧放'}</text>
      {Array.from({ length: nw }, (_, i) => (
        <g key={i} transform={`translate(${bx + BL / 2} ${Y0 - hb - 16 - i * 17})`}>
          <rect x="-20" y="0" width="40" height="16" rx="3" fill="#9AA3B5" stroke="#15141A" strokeWidth="2.5" />
          <text y="12.5" fontSize="11" textAnchor="middle" fontWeight="700">100 g</text>
        </g>
      ))}
      {showF && fric > 0.02 && (
        <g>
          <line x1={bx + BL - 8} y1={Y0 + 3} x2={bx + BL - 8 - fric * KP + 8} y2={Y0 + 3} stroke="#E2392B" strokeWidth="5" />
          <path d={`M${bx + BL - 8 - fric * KP} ${Y0 + 3}l10 -7v14z`} fill="#E2392B" stroke="#15141A" strokeWidth="1.5" />
        </g>
      )}
    </g>
  );

  // 拉力箭头：与细绳平行，画在测力计上方，长度 = F × KP
  const pullArrow = showF && Fpull > 0.02 && (
    <g transform={`translate(${ax} ${ay}) rotate(${-deg})`}>
      <line x1="0" y1="-36" x2={Fpull * KP - 8} y2="-36" stroke="#2F5BEA" strokeWidth="5" />
      <path d={`M${Fpull * KP} -36l-10 -7v14z`} fill="#2F5BEA" stroke="#15141A" strokeWidth="1.5" />
    </g>
  );
  const fTip = bx + BL - 8 - fric * KP;

  // 放大镜：把指针附近的刻度放大 3 倍
  const MZ = 84; // 放大后每牛 84 px
  const status = !zeroed ? `未调零 · 示数偏大 ${fN(ZERO_OFF)} N`
    : over ? `超过量程 ${FMAX} N！`
      : phase === 'idle' ? '未拉动'
        : phase === 'static' ? '木块静止 · 静摩擦'
          : phase === 'steady' ? (rig === 'board' ? '木板滑动 · 示数稳定' : '匀速 · 示数稳定')
            : phase === 'stopped' ? '已停手'
              : sliding ? '滑动中 · 示数在变' : '木块停住了';
  const lens = (
    <g transform="translate(14 10)">
      <rect width="240" height="86" rx="6" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x="10" y="18" fontSize="11" fontWeight="700">读数放大镜（分度值 0.1 N · 视线正对指针）</text>
      <clipPath id="friction-lens"><rect x="8" y="24" width="224" height="34" /></clipPath>
      <g clipPath="url(#friction-lens)">
        <rect x="8" y="24" width="224" height="34" fill="#F4F1EA" />
        {Array.from({ length: 51 }, (_, i) => {
          const x = 120 + (i / 10 - Fpull) * MZ, big = i % 10 === 0, mid = i % 5 === 0;
          return (
            <g key={i}>
              <line x1={x} y1="24" x2={x} y2={24 + (big ? 16 : mid ? 11 : 7)} stroke="#15141A" strokeWidth={big ? 2 : 1.2} />
              {big && <text x={x} y="54" fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{i / 10}</text>}
            </g>
          );
        })}
      </g>
      <path d="M120 24v26" stroke="#E2392B" strokeWidth="2.5" />
      <path d="M114 24h12l-6 7z" fill="#E2392B" />
      <text x="10" y="78" fontSize="13">示数 <tspan fontFamily="var(--num)" fontWeight="700" fontSize="16" fill="#2F5BEA">{fN(Fpull)} N</tspan></text>
      <text x="230" y="78" fontSize="12" textAnchor="end" fill={!zeroed || over ? '#E2392B' : phase === 'steady' ? '#17A673' : '#6B6874'} fontWeight="700">{status}</text>
    </g>
  );

  // F-t 曲线：指针示数随时间的变化（纵轴和测力计量程一致，0~5 N）
  const CT = { x: 14, y: 312, w: 258, h: 140 };
  const tMax = Math.max(6, Math.ceil(s.t));
  const fy = (v: number) => CT.y + CT.h - 22 - (v / FMAX) * (CT.h - 50);
  const tx = (t: number) => CT.x + 30 + (t / tMax) * (CT.w - 42);
  const tr = s.trace.filter((_, i) => i % 3 === 0 || i === s.trace.length - 1);
  const slipX = tx(s.slipT ?? 0);
  const peakY = fy(Math.min(FMAX, s.peak));
  const chartFT = (
    <g>
      <rect x={CT.x} y={CT.y} width={CT.w} height={CT.h} rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x={CT.x + 10} y={CT.y + 17} fontSize="12" fontWeight="700">示数随时间变化</text>
      <path d={`M${tx(0)} ${CT.y + 24}V${fy(0)}H${CT.x + CT.w - 8}`} fill="none" stroke="#15141A" strokeWidth="1.5" />
      {[0, 1, 2, 3, 4, 5].map((v) => <text key={v} x={tx(0) - 5} y={fy(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text>)}
      <text x={CT.x + CT.w - 8} y={CT.y + CT.h - 6} fontSize="12" textAnchor="end" fill="#6B6874">t（共 {tMax} s）</text>
      <text x={tx(0) + 4} y={CT.y + 34} fontSize="11" fill="#6B6874">F/N</text>
      {tr.length > 1 && <path d={tr.map(([t, v], i) => `${i ? 'L' : 'M'}${tx(t).toFixed(1)} ${fy(clamp(v, 0, FMAX)).toFixed(1)}`).join('')} fill="none" stroke="#2F5BEA" strokeWidth="2.5" strokeLinejoin="round" />}
      {s.slipT !== null && rig === 'block' && s.peak > 0.05 && (
        <g>
          <circle cx={slipX} cy={peakY} r="4" fill="#FFD43B" stroke="#15141A" strokeWidth="1.5" />
          <text x={slipX + (slipX > CT.x + CT.w - 96 ? -7 : 7)} y={peakY - 6} fontSize="12" textAnchor={slipX > CT.x + CT.w - 96 ? 'end' : 'start'}>开始滑动 {fN(s.peak)} N</text>
        </g>
      )}
      {s.slipT !== null && rig === 'board' && (
        <g>
          <line x1={slipX} x2={slipX} y1={CT.y + 24} y2={fy(0)} stroke="#FFD43B" strokeWidth="2" strokeDasharray="4 4" />
          <text x={slipX + (slipX > CT.x + CT.w - 96 ? -6 : 6)} y={CT.y + 47} fontSize="12" textAnchor={slipX > CT.x + CT.w - 96 ? 'end' : 'start'} fill="#B0461E">木板开始滑动</text>
        </g>
      )}
      {steady && <g><line x1={tx(0)} x2={CT.x + CT.w - 8} y1={fy(s.F)} y2={fy(s.F)} stroke="#17A673" strokeDasharray="4 4" strokeWidth="1.5" /><text x={CT.x + CT.w - 10} y={fy(s.F) - 6} fontSize="12" textAnchor="end" fill="#17A673" fontWeight="700">稳定 {fN(s.F)} N</text></g>}
    </g>
  );

  // 数据记录表（同一条件测多次时给出平均值）
  const TB = { x: 282, y: 312, w: 276, h: 140 };
  const COLS = [0, 38, 72, 108, 152, 200];
  const rows = log.slice(-5);
  const avgOf = (r: Rec) => {
    const g = good.filter((q) => q.surf === r.surf && q.G === r.G && q.flat === r.flat);
    return g.length >= 2 ? g.reduce((a, q) => a + q.F, 0) / g.length : null;
  };
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 17} fontSize="12" fontWeight="700">实验记录（共 {log.length} 次，有效 {good.length} 次）</text>
      {['接触面', '压力', '放法', '示数', '平均', '判定'].map((h, i) => <text key={i} x={TB.x + 12 + COLS[i]} y={TB.y + 36} fontSize="11" fill="#6B6874">{h}</text>)}
      <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 42} y2={TB.y + 42} stroke="#15141A" strokeOpacity="0.3" />
      {rows.length === 0 && <text x={TB.x + 12} y={TB.y + 66} fontSize="12" fill="#6B6874">示数稳定后点「记下这组数据」</text>}
      {rows.map((r, i) => {
        const avg = avgOf(r);
        return (
          <g key={i} fontSize="12" opacity={r.ok ? 1 : 0.6}>
            {[SURF[r.surf].name, `${r.G} N`, r.flat ? '平放' : '侧放', `${fN(r.F)} N`].map((c, j) => <text key={j} x={TB.x + 12 + COLS[j]} y={TB.y + 60 + i * 18} fontFamily={j ? 'var(--num)' : undefined}>{c}</text>)}
            <text x={TB.x + 12 + COLS[4]} y={TB.y + 60 + i * 18} fontFamily="var(--num)" fontWeight="700" fill="#2F5BEA">{avg === null ? '—' : `${fN(avg)} N`}</text>
            <text x={TB.x + 12 + COLS[5]} y={TB.y + 60 + i * 18} fill={r.ok ? '#17A673' : '#E2392B'} fontWeight="700">{r.ok ? '有效' : '无效'}</text>
          </g>
        );
      })}
    </g>
  );

  // f-F压 图：有效记录描点并过原点连线，无效记录用空心红点标出来
  const GR = { x: 568, y: 312, w: 238, h: 140 };
  const gx = (v: number) => GR.x + 34 + (v / 6) * (GR.w - 48);
  const gy = (v: number) => GR.y + GR.h - 22 - (v / 4.5) * (GR.h - 44);
  const SURFC = { wood: '#17A673', cloth: '#2F5BEA', towel: '#E2392B' } as const;
  const graph = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">f-F压 图像</text>
      {(['towel', 'cloth', 'wood'] as Surf[]).map((u, i) => (
        <g key={u} transform={`translate(${GR.x + GR.w - 44 - i * 41} ${GR.y + 13})`}>
          <circle cx="4" cy="0" r="4" fill={SURFC[u]} stroke="#15141A" strokeWidth="1.2" />
          <text x="11" y="4" fontSize="11">{SURF[u].name}</text>
        </g>
      ))}
      <path d={`M${gx(0)} ${GR.y + 24}V${gy(0)}H${GR.x + GR.w - 8}`} fill="none" stroke="#15141A" strokeWidth="1.5" />
      {[0, 2, 4, 6].map((v) => <text key={v} x={gx(v)} y={gy(0) + 13} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>)}
      {[0, 1, 2, 3, 4].map((v) => <text key={v} x={gx(0) - 5} y={gy(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text>)}
      <text x={gx(0) + 5} y={GR.y + 36} fontSize="11" fill="#6B6874">f/N</text>
      <text x={GR.x + GR.w - 10} y={gy(0) - 5} fontSize="11" textAnchor="end" fill="#6B6874">F压/N</text>
      {(Object.keys(SURF) as Surf[]).map((u) => {
        const pts = good.filter((r) => r.surf === u);
        const gs = new Set(pts.map((r) => r.G));
        const k = pts.length ? pts.reduce((a, r) => a + r.F * r.G, 0) / pts.reduce((a, r) => a + r.G * r.G, 0) : 0;
        return (
          <g key={u}>
            {gs.size >= 2 && <line x1={gx(0)} y1={gy(0)} x2={gx(Math.min(6, 4.5 / k))} y2={gy(Math.min(4.5, 6 * k))} stroke={SURFC[u]} strokeWidth="2" strokeDasharray="5 3" />}
            {pts.map((r, i) => <circle key={i} cx={gx(r.G)} cy={gy(r.F)} r="4" fill={SURFC[u]} stroke="#15141A" strokeWidth="1.5" />)}
          </g>
        );
      })}
      {log.filter((r) => !r.ok).map((r, i) => (
        <g key={`bad${i}`}>
          <circle cx={gx(r.G)} cy={gy(Math.min(4.5, r.F))} r="4" fill="#fff" stroke="#E2392B" strokeWidth="2" />
          <path d={`M${gx(r.G) - 2.5} ${gy(Math.min(4.5, r.F)) - 2.5}l5 5m0 -5l-5 5`} stroke="#E2392B" strokeWidth="1.5" />
        </g>
      ))}
    </g>
  );

  const cos = Math.cos(th), sin = Math.sin(th);
  const tipX = ax + Fpull * KP * cos, tipY = ay - Fpull * KP * sin;
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用弹簧测力计拉木块测滑动摩擦力">
      <rect width={W} height={H} fill="#FFFDF8" />
      {lens}
      <g transform="translate(264 10)">
        <rect width="240" height="86" rx="6" fill="#15141A" />
        <text x="12" y="22" fontSize="12" fill="#fff" opacity="0.75">{sc.name} · 压力 F压 = {G} N · {flat ? '平放' : '侧放'}</text>
        <text x="12" y="48" fontSize="13" fill="#fff">示数 F <tspan fontFamily="var(--num)" fontSize="18" fill="#7FA4FF" fontWeight="700">{fN(Fpull)} N</tspan></text>
        <text x="128" y="48" fontSize="13" fill="#fff">摩擦力 f <tspan fontFamily="var(--num)" fontSize="18" fill="#FF8A80" fontWeight="700">{showF ? fN(fric) : '0.0'} N</tspan></text>
        <text x="12" y="74" fontSize="12" fill="#FFD43B">{rig === 'board' ? `拉木板 · 速度 ${Math.round(speed * 100)} cm/s` : pull === 'tilt' ? '斜向上 30° 拉（错误做法）' : pull === 'jerky' ? '忽快忽慢地拉（错误做法）' : pull === 'manual' ? '手动拖动测力计' : `水平拉 · 手的速度 ${Math.round(speed * 100)} cm/s`}</text>
      </g>
      {board}
      {block}
      {showF && fric > 0.02 && <text x={Math.max(20, fTip)} y={Y0 + 54} fontSize="13" fill="#E2392B" fontWeight="700">{sliding ? '滑动' : '静'}摩擦力 f = {fN(fric)} N</text>}
      {scale}
      {pullArrow}
      {th > 0 && showF && Fpull > 0.05 && (
        <g stroke="#2F5BEA" strokeWidth="2" strokeDasharray="5 4" fill="none" opacity="0.8">
          <line x1={ax} y1={ay} x2={tipX} y2={ay} />
          <line x1={tipX} y1={ay} x2={tipX} y2={tipY} />
        </g>
      )}
      {th > 0 && showF && Fpull > 0.05 && <text x={tipX + 6} y={ay + 16} fontSize="12" fill="#2F5BEA">水平分力 {fN(s.Fx)} N</text>}
      {showF && Fpull > 0.02 && th === 0 && <text x={ax + 4} y={ay - 48} fontSize="13" fill="#2F5BEA" fontWeight="700">拉力 F = {fN(Fpull)} N</text>}
      {phase === 'idle' && <text x={bx + BL / 2} y={Y0 + 54} fontSize="13" textAnchor="middle" fill="#6B6874">{manual ? '拖动测力计的手' : '用下方黄色按钮操作'}</text>}
      {chartFT}
      {table}
      {graph}
    </svg>
  );

  const pullOptions: [Pull, string][] = rig === 'board'
    ? [['auto', '匀速拉木板'], ['jerky', '忽快忽慢拉木板']]
    : [['auto', '水平匀速拉'], ['manual', '手动拖动'], ['jerky', '忽快忽慢'], ['tilt', '斜着拉']];

  return (
    <ItemShell
      id="friction"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          {manual ? <span className="muted" style={{ fontSize: 13 }}>手动模式：按住测力计右边的手向右拖</span> : <button type="button" className={`btn sm ${pulling ? '' : 'sun'}`} onClick={toggle}>{pulling ? '■ 停手' : rig === 'board' ? '▶ 拉木板' : '▶ 开始拉'}</button>}
          <button type="button" className="btn sm" onClick={record} disabled={phase === 'idle'}>记下这组数据</button>
          <button type="button" className={`btn sm ${zeroed ? '' : 'sun'}`} onClick={doZero} disabled={zeroed}>{zeroed ? '✔ 已调零' : '竖直调零'}</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(rig, zeroed); }}>还原</button>
          <Seg value={surf} onChange={pickSurf} options={surfOptions} />
          <Seg value={flat ? 'flat' : 'side'} onChange={pickFlat} options={[['flat', '平放'], ['side', '侧放']]} />
          <Slider label="砝码" value={nw} min={0} max={3} step={1} unit={`个（压力 ${G} N）`} onChange={(v) => { setNw(v); reset(rig, zeroed); }} color="var(--grape)" />
          <Seg value={rig} onChange={pickRig} options={[['block', '拉木块（常规）'], ['board', '拉木板（改进）']]} />
          <Seg value={pull} onChange={pickPull} options={pullOptions} />
          {!manual && <Slider label={rig === 'board' ? '木板速度' : '拉动速度'} value={speed} min={0.02} max={0.1} step={0.01} unit="m/s" format={(v) => fmt(v)} onChange={(v) => { setSpeed(v); }} color="var(--orange)" />}
        </>
      }
      readout={
        <Readout items={[
          ['测力计示数 F', `${fN(Fpull)} N`],
          ['摩擦力 f', `${showF ? fN(fric) : '0.0'} N`],
          ['压力 F压', `${fN(th > 0 && showF ? s.N : G)} N`],
          ['摩擦力类型', phase === 'idle' ? '—' : sliding ? '滑动摩擦' : '静摩擦'],
        ]} />
      }
      side={
        <Problem
          q="木块重 4 N，在棉布上被水平匀速拉动时测力计示数为 2.0 N。（1）在木块上再放 2 N 的砝码，仍在棉布上水平匀速拉动，示数是多少？（2）把木块侧放（不加砝码），示数又是多少？（3）若测力计使用前没有调零，指针静止时指在 0.2 N，则（1）中的示数会是多少？"
          fields={[{ label: '（1）F', answer: 3, unit: 'N' }, { label: '（2）F', answer: 2, unit: 'N' }, { label: '（3）F', answer: 3.2, unit: 'N' }]}
          hint="接触面不变时，滑动摩擦力与压力成正比；它与接触面积大小无关；没调零的测力计，每个示数都会偏大同一个值。"
          solution={<p>（1）压力从 4 N 变为 6 N，是原来的 1.5 倍，摩擦力也变为 1.5 倍：2.0 × 1.5 = 3.0 N，匀速时示数 3.0 N。（2）侧放只改变接触面积，压力和粗糙程度不变，示数仍是 2.0 N。（3）测力计没调零，每个示数都大 0.2 N，所以读数是 3.0 + 0.2 = 3.2 N，真正的滑动摩擦力仍是 3.0 N。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

