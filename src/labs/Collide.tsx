import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A', GREY = '#6B6874';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', RED = '#E2392B', YELLOW = '#FFD43B';
const G = 10;
// ---------- 气垫导轨（位置都用米） ----------
const TRACK = 1.6, GL = 0.12, D0 = 0.16, TAU = 0.03; // 导轨长、滑块长、接触时两滑块中心的距离、碰撞持续时间
const GATE = [0.35, 1.25]; // 两个光电门的位置
const XA0 = 0.15, XB_REST = 1.0, XB_HEAD = 1.35; // A 的出发位置；B 静止时的位置；A、B 相向时 B 的出发位置
const END0 = GL / 2, END1 = TRACK - GL / 2; // 滑块中心能到达的两端
const SLOW = 25, TAIL = 9, TEST_T = 2; // 慢放倍率；碰后最多再演示 9 s；调平观察 2 s
const KINDS = { elastic: { name: '弹性圈', e: 1 }, normal: { name: '普通', e: 0.5 }, stick: { name: '尼龙搭扣', e: 0 } } as const;
type Kind = keyof typeof KINDS;
type Who = 'A' | 'B';
type Cfg = { m1: number; m2: number; e: number; v1: number; v2: number; head: boolean; shim: number; d: number };
type Gate = { gate: number; t: number; dt: number; dir: number } | null;
type Pass = { who: Who; gate: number; t: number; ms: number; v: number };
type Meas = { gate: number; ms: number; v: number; rest?: false } | { rest: true; v: number } | null;
type Run = {
  a: number; tc: number; t2: number; T: number;
  xA0: number; xB0: number; vA0: number; vB0: number; m1: number; m2: number;
  vAc: number; vBc: number; v1p: number; v2p: number; xA2: number; sep1: number; Fm: number; I: number;
  passes: Pass[]; A0: Meas; B0: Meas; A1: Meas; B1: Meas;
  p0: number | null; p1: number | null; ek0: number | null; ek1: number | null; why: string;
};
type Rec = { kind: Kind; e: number; m1: number; m2: number; v1: number; v2: number; v1p: number; v2p: number; p0: number; p1: number; ek0: number; ek1: number; ok: boolean; why: string };
type Mood = 'happy' | 'think' | 'wow' | 'oops';

/** 从 x0 出发、初速度 v0、加速度 a 的滑块第一次到达位置 X 的时刻；到不了返回 null。 */
function cross(x0: number, v0: number, a: number, X: number) {
  if (Math.abs(a) < 1e-12) return Math.abs(v0) < 1e-12 ? null : (X - x0) / v0;
  const disc = v0 * v0 - 2 * a * (x0 - X);
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const ts = [(-v0 - sq) / a, (-v0 + sq) / a].filter((x) => x >= -1e-12);
  return ts.length ? Math.min(...ts) : null;
}

/** 遮光片（宽 d）第一次经过某个光电门：哪个门、什么时刻、遮光多久、向哪边。 */
function gatePass(x0: number, v0: number, a: number, d: number): Gate {
  let best: Gate = null;
  for (let gi = 0; gi < GATE.length; gi++) {
    const lo = cross(x0, v0, a, GATE[gi] - d / 2), hi = cross(x0, v0, a, GATE[gi] + d / 2);
    if (lo === null || hi === null) continue;
    const t = Math.min(lo, hi), dt = Math.abs(hi - lo);
    if (t < 0 || !Number.isFinite(dt)) continue;
    if (!best || t < best.t) best = { gate: gi, t, dt, dir: Math.sign(v0 + a * t) };
  }
  return best;
}

/**
 * 一次碰撞的全过程（解析解）：碰前匀变速 → 碰撞（两滑块间弹力等大反向）→ 碰后各自匀变速。
 * 光电门读数 = 遮光片经过光电门的时间，精确到 0.1 ms，所以算出的速度和动量带有读数误差。
 */
function makeRun(c: Cfg): Run {
  const a = -(G * c.shim) / 1000 / TRACK; // 右端垫高 shim 毫米：滑块向低端（左边）加速
  const xB0 = c.head ? XB_HEAD : XB_REST, vB0 = c.head ? -c.v2 : 0;
  const tc = (xB0 - XA0 - D0) / (c.v1 - vB0); // 相对速度不变，所以碰撞时刻与导轨是否倾斜无关
  const vAc = c.v1 + a * tc, vBc = vB0 + a * tc;
  const ub = vBc - vAc, ua = -c.e * ub, mt = c.m1 + c.m2, vcm = (c.m1 * vAc + c.m2 * vBc) / mt;
  const v1p = vcm - (c.m2 / mt) * ua, v2p = vcm + (c.m1 / mt) * ua;
  const sep1 = D0 + (TAU * (ub + ua)) / 2; // 碰撞结束时两滑块中心的距离（粘在一起时比开始略小）
  const xAc = XA0 + c.v1 * tc + 0.5 * a * tc * tc;
  const xA2 = xAc - (c.m2 / mt) * (sep1 - D0), xB2 = xA2 + sep1;
  const d = c.d / 100, t2 = tc + TAU;
  const toPass = (who: Who, p: Gate, base: number, before: number): Pass | null => {
    if (!p || p.t >= before) return null;
    const ms = Math.round(p.dt * 10000) / 10; // 数字计时器读到 0.1 ms
    return { who, gate: p.gate, t: base + p.t, ms, v: (p.dir * d) / (ms / 1000) };
  };
  const pA0 = toPass('A', gatePass(XA0, c.v1, a, d), 0, tc), pB0 = toPass('B', gatePass(xB0, vB0, a, d), 0, tc);
  const moving = (v: number) => Math.abs(v) > 1e-9;
  const pA1 = moving(v1p) ? toPass('A', gatePass(xA2, v1p, a, d), t2, Infinity) : null;
  const pB1 = moving(v2p) ? toPass('B', gatePass(xB2, v2p, a, d), t2, Infinity) : null;
  const passes = [pA0, pB0, pA1, pB1].filter((p): p is Pass => p !== null);
  const endOf = (x2: number, v2: number, p: Pass | null) => {
    if (!moving(v2)) return 0;
    const stop = v2 > 0 ? cross(x2, v2, a, END1) : cross(x2, v2, a, END0);
    const ts = [p?.t, stop].filter((x): x is number => x !== undefined && x !== null && x >= 0);
    return ts.length ? Math.min(...ts) : TAIL;
  };
  const T = t2 + Math.min(TAIL, Math.max(endOf(xA2, v1p, pA1), endOf(xB2, v2p, pB1)));
  const rest = (v: number): Meas => (moving(v) ? null : { rest: true, v: 0 });
  const meas = (p: Pass | null): Meas => (p ? { gate: p.gate, ms: p.ms, v: p.v } : null);
  const A0 = meas(pA0), B0 = meas(pB0) ?? rest(vBc), A1 = meas(pA1) ?? rest(v1p), B1 = meas(pB1) ?? rest(v2p);
  const p0 = A0 && B0 ? c.m1 * A0.v + c.m2 * B0.v : null, p1 = A1 && B1 ? c.m1 * A1.v + c.m2 * B1.v : null;
  const ek0 = A0 && B0 ? 0.5 * c.m1 * A0.v * A0.v + 0.5 * c.m2 * B0.v * B0.v : null;
  const ek1 = A1 && B1 ? 0.5 * c.m1 * A1.v * A1.v + 0.5 * c.m2 * B1.v * B1.v : null;
  const why = c.shim > 0 ? '导轨没调平，滑块受重力沿导轨的分力，合外力不为零'
    : !A0 ? 'A 碰前没有经过光电门 1，碰前速度没测到'
      : !B0 ? 'B 碰前没有经过光电门，碰前速度没测到'
        : !A1 ? 'A 碰后没有经过光电门，碰后速度没测到'
          : !B1 ? 'B 碰后没有经过光电门，碰后速度没测到' : '';
  return {
    a, tc, t2, T, xA0: XA0, xB0, vA0: c.v1, vB0, m1: c.m1, m2: c.m2,
    vAc, vBc, v1p, v2p, xA2, sep1,
    Fm: ((c.m1 * c.m2) / mt) * (ua - ub) * (Math.PI / (2 * TAU)), // 碰撞中弹力的最大值
    I: ((c.m1 * c.m2) / mt) * (ua - ub), // 每个滑块受到的冲量大小
    passes, A0, B0, A1, B1, p0, p1, ek0, ek1, why,
  };
}

/** t 时刻某个滑块的中心位置、速度，以及它受到的弹力（只在碰撞过程中不为 0）。 */
function at(r: Run, who: Who, t: number) {
  const isA = who === 'A', mt = r.m1 + r.m2;
  if (t < r.tc) {
    const x0 = isA ? r.xA0 : r.xB0, v0 = isA ? r.vA0 : r.vB0;
    return { x: x0 + v0 * t + 0.5 * r.a * t * t, v: v0 + r.a * t, F: 0 };
  }
  const ub = r.vBc - r.vAc, ua = r.v2p - r.v1p, vcm = (r.m1 * r.vAc + r.m2 * r.vBc) / mt;
  if (t <= r.t2) {
    const s = (t - r.tc) / TAU;
    const u = ub + ((ua - ub) * (1 - Math.cos(Math.PI * s))) / 2; // 相对速度从相向平滑变到分离
    const sep = D0 + TAU * (ub * s + ((ua - ub) * (s - Math.sin(Math.PI * s) / Math.PI)) / 2);
    const xA = r.xA0 + r.vA0 * r.tc + 0.5 * r.a * r.tc * r.tc + vcm * TAU * s - (r.m2 / mt) * (sep - D0);
    return { x: isA ? xA : xA + sep, v: isA ? vcm - (r.m2 / mt) * u : vcm + (r.m1 / mt) * u, F: r.Fm * Math.sin(Math.PI * s) };
  }
  const x2 = isA ? r.xA2 : r.xA2 + r.sep1, v2 = isA ? r.v1p : r.v2p, tt = t - r.t2;
  const x = x2 + v2 * tt + 0.5 * r.a * tt * tt;
  if (x >= END1) return { x: END1, v: 0, F: 0 }; // 撞到导轨两端的挡板，停下
  if (x <= END0) return { x: END0, v: 0, F: 0 };
  return { x, v: v2 + r.a * tt, F: 0 };
}

const n1 = (v: number) => fmt(v, 1), n2 = (v: number) => fmt(v, 2), n3 = (v: number) => fmt(v, 3), n4 = (v: number) => fmt(v, 4);
const sign = (v: number) => (v < 0 ? '−' : ''); // 负号用真正的减号
const sv = (v: number, k = 3) => sign(v) + fmt(Math.abs(v), k); // 带符号的速度
const KNAME: Record<Kind, string> = { elastic: '弹性', normal: '非弹性', stick: '完全非弹性' };
/** 动量是否守恒（读数误差范围内）：相差不超过 2%，也不超过 0.002 kg·m/s。 */
const pOk = (r: { p0: number; p1: number }) => Math.abs(r.p0 - r.p1) <= Math.max(0.02 * Math.abs(r.p0), 0.002);
// ---------- 斜槽 + 平抛（位置用像素，每米 RS 像素；O 是槽口正下方） ----------
const RS = 240, FLOOR = 172, TABLE = 76, OX = 300, BR = 4, HH = 0.4, UC = 0.9707; // 桌面高 0.4 m；UC 是两球相碰时入射球在斜槽上的位置

/** 水平箭头：从 (x, y) 出发，长度 len（负数向左），箭头尖随长度缩放。 */
function HArrow({ x, y, len, color, w = 4 }: { x: number; y: number; len: number; color: string; w?: number }) {
  const s = Math.sign(len) || 1, a = Math.abs(len), hl = Math.min(11, a * 0.6), hw = hl * 0.6;
  return (
    <g>
      <line x1={x} y1={y} x2={x + s * (a - hl + 1)} y2={y} stroke={color} strokeWidth={w} strokeLinecap="round" />
      <path d={`M${x + s * a} ${y}L${x + s * (a - hl)} ${y - hw}L${x + s * (a - hl)} ${y + hw}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

export default function Collide() {
  const [app, setApp] = useState<'track' | 'ramp'>('track');
  const [kind, setKind] = useState<Kind>('elastic');
  const [e, setE] = useState(0.5);
  const [head, setHead] = useState(false);
  const [m1, setM1] = useState(0.2);
  const [m2, setM2] = useState(0.1);
  const [v1, setV1] = useState(0.6);
  const [v2, setV2] = useState(0.4);
  const [shim, setShim] = useState(0);
  const [d, setD] = useState(1);
  const [slow, setSlow] = useState(true);
  const [noSign, setNoSign] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'level' | 'run' | 'done'>('idle');
  const [tested, setTested] = useState<number | null>(null);
  const [log, setLog] = useState<Rec[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const [, force] = useState(0);
  const clock = useRef(0);
  const { tasks, complete } = useTasks('collide', [
    '调平气垫导轨（放上滑块不推，它静止不动），再做一次碰撞并记录数据',
    '分别做弹性碰撞和完全非弹性碰撞，验证碰撞前后总动量相等',
    '三种碰撞都做一遍，点出动能损失最大的那一次',
    '算出练一练里的答案',
  ]);

  const c: Cfg = { m1, m2, e: kind === 'normal' ? e : KINDS[kind].e, v1, v2, head, shim, d };
  const R = makeRun(c);
  const t = clock.current;
  const started = phase === 'run' || phase === 'done';
  const leveled = tested === 0 && shim === 0;
  const T = phase === 'level' ? TEST_T : R.T;

  const reset = () => { clock.current = 0; setPhase('idle'); setNote(null); force((k) => k + 1); };
  const launch = () => {
    sfx.pop();
    setNote(null);
    if (phase === 'run') { clock.current = R.T; setPhase('done'); sfx.ding(); } // 正在播放时再点一次：直接跳到结束
    else { clock.current = 0; setPhase('run'); }
    force((k) => k + 1);
  };
  const testLevel = () => { sfx.tap(); clock.current = 0; setPhase('level'); setNote(null); force((k) => k + 1); };

  useRaf(phase === 'run' || phase === 'level', (dt) => {
    const cur = clock.current;
    const k = phase === 'run' && slow && cur > R.tc - 0.06 && cur < R.t2 + 0.06 ? 1 / SLOW : 1; // 碰撞前后慢放
    const n = Math.min(T, cur + dt * k);
    if (phase === 'run') {
      for (const p of R.passes) if (p.t > cur && p.t <= n) sfx.tick(0.3 + p.gate * 0.4);
      if (cur < R.tc && n >= R.tc) sfx.thud();
    }
    clock.current = n;
    if (n >= T) {
      if (phase === 'level') {
        const moved = Math.abs(0.5 * R.a * TEST_T * TEST_T);
        if (moved < 0.01) {
          setTested(shim);
          sfx.ding();
          setNote({ text: <>把滑块放在导轨上不推它，2 s 后位置只变了 {n1(moved * 100)} cm：<b>静止不动，导轨已调平</b>。现在选好碰撞类型和质量，点「推 A」做碰撞。</>, mood: 'wow' });
        } else {
          setTested(null);
          sfx.fail();
          setNote({ text: <>滑块自己向左滑了 {n1(moved * 100)} cm：<b>导轨没调平</b>。把「垫高」调到 0 再检验一次。没调平时滑块受重力沿导轨的分力，碰撞前后总动量不相等。</>, mood: 'oops' });
        }
        setPhase('idle');
      } else { setPhase('done'); sfx.ding(); }
    }
    force((x) => x + 1);
  });

  /** 把这次碰撞的数据记进表格；数据不全或导轨没调平时判为无效并说明原因。 */
  const record = () => {
    if (phase !== 'done') { setNote({ text: '先点「推 A」做一次碰撞，等两个滑块都测完速度再记录。', mood: 'think' }); return; }
    const rec: Rec = {
      kind, e: c.e, m1, m2, v1: R.A0?.v ?? NaN, v2: R.B0?.v ?? NaN, v1p: R.A1?.v ?? NaN, v2p: R.B1?.v ?? NaN,
      p0: R.p0 ?? NaN, p1: R.p1 ?? NaN, ek0: R.ek0 ?? NaN, ek1: R.ek1 ?? NaN, ok: !R.why, why: R.why,
    };
    const all = [...log, rec];
    setLog(all);
    if (!rec.ok) { sfx.fail(); setNote({ text: <>这次数据无效：{R.why}。把导轨调平（垫高调到 0 并检验）后重做。</>, mood: 'oops' }); return; }
    sfx.ding();
    const good = all.filter((r) => r.ok && pOk(r));
    if (leveled && good.length) complete(0);
    const has = (k: Kind) => good.some((r) => r.kind === k);
    if (has('elastic') && has('stick')) complete(1);
    const loss = rec.ek0 - rec.ek1;
    const kinds = new Set(good.map((r) => r.kind)).size;
    setNote({
      text: kinds >= 3
        ? <>记下了：{KNAME[kind]}碰撞，碰前总动量 {n4(rec.p0)} kg·m/s，碰后 {n4(rec.p1)} kg·m/s；动能{' '}
          {Math.abs(loss) < 0.02 * rec.ek0 ? '守恒' : `损失 ${n4(loss)} J（${Math.round((loss / rec.ek0) * 100)}%）`}。三种碰撞都做过了，在左边的表格里点出<b>动能损失最大</b>的那一次。</>
        : has('elastic') && has('stick')
          ? <>记下了：{KNAME[kind]}碰撞，动量守恒，动能{Math.abs(loss) < 0.02 * rec.ek0 ? '守恒' : `损失 ${n4(loss)} J`}。再做一次「普通」碰撞，三种就能比较了。</>
          : <>记下了：{KNAME[kind]}碰撞，碰前总动量 {n4(rec.p0)} kg·m/s，碰后 {n4(rec.p1)} kg·m/s，<b>相等</b>（读数误差）。换一种碰撞类型（弹性圈 / 普通 / 尼龙搭扣）再做一次。</>,
      mood: 'happy',
    });
  };
  /** 点表格里的一行：选出动能损失最大的一次。 */
  const pick = (i: number) => {
    sfx.tap();
    setPicked(i);
    const good = log.filter((r) => r.ok), kinds = new Set(good.map((r) => r.kind));
    if (kinds.size < 3) { setNote({ text: `现在只记录了 ${kinds.size} 种碰撞。把弹性圈、普通、尼龙搭扣三种都做一遍并记录，再来比较。`, mood: 'think' }); return; }
    const best = Math.max(...good.map((r) => r.ek0 - r.ek1)), r = log[i];
    if (r.ok && r.ek0 - r.ek1 >= best - 1e-9) {
      complete(2);
      sfx.success();
      setNote({ text: <>选对了：{KNAME[r.kind]}碰撞的动能损失最大，{n4(r.ek0 - r.ek1)} J（碰前 {n4(r.ek0)} J → 碰后 {n4(r.ek1)} J）。<b>三种碰撞的动量都守恒，但只有弹性碰撞的动能守恒</b>；碰后粘在一起时动能损失最大。</>, mood: 'wow' });
    } else {
      sfx.fail();
      setNote({ text: <>这一次的动能损失是 {n4(r.ek0 - r.ek1)} J，不是最大的。质量和初速度相同时，碰后粘在一起（完全非弹性碰撞）动能损失最大。</>, mood: 'oops' });
    }
  };

  // ---------- 气垫导轨画面 ----------
  const X0 = 50, PX = 450, TY = 124, dPx = Math.max(4, d * 4.5);
  const sx = (x: number) => X0 + x * PX;
  const tilt = (Math.atan((shim * 2) / 720) * 180) / Math.PI; // 画面上把垫高放大 2 倍
  const xB0 = c.head ? XB_HEAD : XB_REST;
  const pA = phase === 'level' ? { x: 0.8 + 0.5 * R.a * t * t, v: R.a * t, F: 0 } : started ? at(R, 'A', t) : { x: XA0, v: c.v1, F: 0 };
  const pB = started ? at(R, 'B', t) : { x: xB0, v: c.head ? -c.v2 : 0, F: 0 };
  const touching = started && t >= R.tc && t <= R.t2;
  const Fn = touching ? pA.F : 0;
  const lastAt = (gi: number) => {
    let out: Pass | null = null;
    if (started) for (const p of R.passes) if (p.gate === gi && p.t <= t) out = p;
    return out;
  };
  const g1 = lastAt(0), g2 = lastAt(1);
  const arrow = (v: number) => (Math.abs(v) < 0.02 ? 0 : Math.sign(v) * clamp(Math.abs(v) * 70, 12, 96));
  const kF = R.Fm > 0 ? Math.min(14, 90 / R.Fm) : 0;
  const dir = (v: number) => (Math.abs(v) < 0.005 ? '静止' : v > 0 ? `${sv(Math.abs(v))} m/s →` : `← ${sv(Math.abs(v))} m/s`);
  const status = phase === 'level' ? `调平检验：把滑块放在导轨上，不推它……${TEST_T} s 内移动了 ${n1(Math.abs(pA.x - 0.8) * 100)} cm`
    : phase === 'idle' ? `A：${dir(c.v1)}${c.head ? `　B：${dir(-c.v2)}` : '　B：静止'}`
      : touching ? `碰撞中：A 受向左的弹力 F = ${n1(Fn)} N，B 受向右的弹力 F = ${n1(Fn)} N（等大反向）`
        : t < R.tc ? `碰前：A ${dir(pA.v)}　B ${dir(pB.v)}`
          : `碰后：A ${dir(pA.v)}　B ${dir(pB.v)}${phase === 'done' ? '（都测完了，可以记录）' : ''}`;
  const glider = (who: Who, x: number) => {
    const cx = sx(x), m = who === 'A' ? m1 : m2, inner = who === 'A' ? 1 : -1, ex = cx + inner * 27;
    const wH = 4 + (m - 0.1) * 30;
    return (
      <g>
        <rect x={cx - 24} y={TY - 20 - wH} width="19" height={wH} fill="#9AA3B5" stroke={INK} strokeWidth="2" />
        <rect x={cx - 27} y={TY - 20} width="54" height="20" rx="3" fill={who === 'A' ? BLUE : ORANGE} stroke={INK} strokeWidth="2.5" />
        <rect x={cx - dPx / 2} y={TY - 38} width={dPx} height="18" fill={INK} />
        <text x={cx} y={TY - 6} fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">{who} {n2(m)}kg</text>
        {kind === 'elastic' && <circle cx={ex + inner * 4} cy={TY - 10} r="5" fill={YELLOW} stroke={INK} strokeWidth="2" />}
        {kind === 'stick' && <rect x={inner > 0 ? ex : ex - 6} y={TY - 17} width="6" height="14" fill="#F06292" stroke={INK} strokeWidth="2" />}
        {kind === 'normal' && <rect x={inner > 0 ? ex : ex - 4} y={TY - 16} width="4" height="12" fill="#9AA3B5" stroke={INK} strokeWidth="2" />}
      </g>
    );
  };
  const gateCard = (gi: number, p: Pass | null) => {
    const gx = sx(GATE[gi]);
    return (
      <g>
        <rect x={gx - 62} y="10" width="124" height="52" rx="5" fill={INK} />
        <text x={gx} y="25" fontSize="11" fill="#fff" opacity="0.75" textAnchor="middle">光电门 {gi + 1}{p ? ` · 滑块 ${p.who}` : ''}</text>
        <text x={gx} y="42" fontSize="14" fontWeight="700" fill={p ? YELLOW : '#fff'} textAnchor="middle" fontFamily="var(--num)">{p ? `Δt = ${n1(p.ms)} ms` : 'Δt = — ms'}</text>
        <text x={gx} y="56" fontSize="11" fill="#fff" textAnchor="middle">{p ? `v = ${sv(p.v)} m/s ${p.v > 0 ? '→' : '←'}` : '等待遮光'}</text>
      </g>
    );
  };
  const trackScene = (
    <g>
      <rect x="8" y="8" width="804" height="168" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x="14" y="14" width="124" height="48" rx="5" fill={INK} />
      <text x="24" y="32" fontSize="12" fontWeight="700" fill="#fff">正方向：向右 →</text>
      <text x="24" y="52" fontSize="12" fontWeight="700" fill={leveled ? '#7CE3B4' : shim > 0 ? '#FF8A80' : YELLOW}>{leveled ? '✔ 导轨已调平' : shim > 0 ? '✗ 导轨没调平' : '？ 调平还没检验'}</text>
      {gateCard(0, g1)}
      {gateCard(1, g2)}
      <rect x="676" y="14" width="130" height="48" rx="5" fill="#fff" stroke={INK} strokeWidth="2" />
      <text x="741" y="32" fontSize="12" fontWeight="700" textAnchor="middle">遮光片 d = {n2(d)} cm</text>
      <text x="741" y="52" fontSize="12" fontWeight="700" fill={BLUE} textAnchor="middle">{KINDS[kind].name} e = {n2(c.e)}</text>
      <rect x="30" y="150" width="760" height="6" fill="#E9E4D8" />
      <line x1="30" x2="790" y1="150" y2="150" stroke={INK} strokeWidth="2.5" />
      {shim > 0 && <rect x="734" y={150 - shim * 2} width="36" height={shim * 2} fill={YELLOW} stroke={INK} strokeWidth="2" />}
      <text x="752" y="168" fontSize="11" fill={GREY} textAnchor="middle">垫高 {shim} mm</text>
      <g transform={`rotate(${-tilt} ${X0 + 20} 150)`}>
        <rect x="60" y="138" width="20" height="12" fill="#6B6874" stroke={INK} strokeWidth="2" />
        <rect x="740" y="138" width="20" height="12" fill="#6B6874" stroke={INK} strokeWidth="2" />
        <rect x="50" y={TY} width="720" height="14" fill="#C9CEDA" stroke={INK} strokeWidth="2.5" />
        {Array.from({ length: 48 }, (_, i) => <circle key={i} cx={58 + i * 15} cy={TY + 7} r="1.5" fill={GREY} />)}
        {Array.from({ length: 17 }, (_, i) => <line key={i} x1={sx(i * 0.1)} x2={sx(i * 0.1)} y1={TY} y2={TY + 5} stroke={INK} strokeWidth="1.5" />)}
        {[0, 1].map((gi) => <rect key={gi} x={sx(GATE[gi]) - 4} y="70" width="8" height={TY - 70} fill="#8A8F9E" stroke={INK} strokeWidth="2" />)}
        {phase !== 'level' && glider('B', pB.x)}
        {glider('A', pA.x)}
        {[0, 1].map((gi) => {
          const gx = sx(GATE[gi]);
          const on = Math.abs(pA.x - GATE[gi]) <= d / 200 || (phase !== 'level' && Math.abs(pB.x - GATE[gi]) <= d / 200);
          return (
            <g key={gi}>
              <rect x={gx - 18} y="64" width="36" height="8" rx="2" fill={INK} />
              <rect x={gx - 3} y="72" width="6" height={TY - 72} fill="#3A3843" />
              <circle cx={gx} cy={TY - 30} r="4.5" fill={on ? RED : GREEN} stroke={INK} strokeWidth="1.5" />
            </g>
          );
        })}
        {arrow(pA.v) !== 0 && <HArrow x={sx(pA.x)} y={TY - 44} len={arrow(pA.v)} color="#1F44C4" w={3.5} />}
        {phase !== 'level' && arrow(pB.v) !== 0 && <HArrow x={sx(pB.x)} y={TY - 44} len={arrow(pB.v)} color="#B23A0E" w={3.5} />}
        {touching && Fn > 0 && <HArrow x={sx((pA.x + pB.x) / 2) - 3} y={TY - 53} len={-Math.max(14, Fn * kF)} color={RED} w={5} />}
        {touching && Fn > 0 && <HArrow x={sx((pA.x + pB.x) / 2) + 3} y={TY - 53} len={Math.max(14, Fn * kF)} color={RED} w={5} />}
      </g>
      <text x="18" y="170" fontSize="12" fontWeight="700" fill={touching ? RED : INK}>{status}</text>
    </g>
  );

  // ---------- 右下：这次碰撞的速度、动量、动能 ----------
  const full = phase === 'done' && R.p0 !== null && R.p1 !== null && R.ek0 !== null && R.ek1 !== null && !!R.A0 && !!R.B0 && !!R.A1 && !!R.B1;
  const vrow = (label: string, m: Meas, y: number) => (
    <g key={label}>
      <text x="540" y={y} fontSize="13" fontWeight="700">
        {label} = <tspan fontFamily="var(--num)" fontSize="15" fill={!m ? GREY : m.v < 0 ? RED : BLUE}>{m ? sv(m.v) : '—'}</tspan> m/s
      </text>
      <text x="802" y={y} fontSize="11" fill={m ? GREY : RED} textAnchor="end">{!m ? '没测到' : m.rest ? '静止，没经过光电门' : `光电门 ${m.gate + 1} · Δt = ${n1(m.ms)} ms`}</text>
    </g>
  );
  const lines: { t: string; c?: string; b?: boolean }[] = [];
  if (full) {
    const { p0, p1, ek0, ek1 } = R as { p0: number; p1: number; ek0: number; ek1: number };
    const loss = ek0 - ek1, rel = Math.abs(p1 - p0) / Math.max(Math.abs(p0), 1e-9);
    const ekKeep = Math.abs(loss) < 0.02 * ek0;
    lines.push({ t: `p前 = ${n2(m1)}×${sv(R.A0!.v)} + ${n2(m2)}×${sv(R.B0!.v)} = ${n4(p0)} kg·m/s` });
    lines.push({ t: `p后 = ${n2(m1)}×${sv(R.A1!.v)} + ${n2(m2)}×${sv(R.B1!.v)} = ${n4(p1)} kg·m/s` });
    lines.push({ t: pOk({ p0, p1 }) ? `总动量相等 ✔（相差 ${n1(rel * 100)}%）` : `总动量不相等 ✗（相差 ${n1(rel * 100)}%）`, c: pOk({ p0, p1 }) ? GREEN : RED, b: true });
    lines.push({ t: `Ek前 = ${n4(ek0)} J　Ek后 = ${n4(ek1)} J` });
    lines.push({ t: ekKeep ? '动能也守恒 ✔（弹性碰撞）' : `动能损失 ${n4(loss)} J（${Math.round((loss / ek0) * 100)}%）`, c: ekKeep ? GREEN : ORANGE, b: true });
    lines.push({ t: `冲量：I₁ = ${sv(-R.I, 3)} N·s，I₂ = ${sv(R.I, 3).replace('−', '+')} N·s` });
    const neg = [R.A0, R.B0, R.A1, R.B1].some((m) => m && m.v < 0);
    if (noSign && neg) {
      const wrong = m1 * Math.abs(R.A1!.v) + m2 * Math.abs(R.B1!.v);
      lines.push({ t: '✗ 不记方向（速度都当正）：', c: RED, b: true });
      lines.push({ t: `p后 = ${n4(wrong)} kg·m/s ≠ p前 ${n4(p0)}`, c: RED, b: true });
    } else if (!ekKeep) {
      const vk = Math.sqrt((2 * ek0) / (m1 + m2)), pk = (m1 + m2) * vk; // 如果碰后动能也不变，共同速度要达到 vk
      lines.push({ t: `若动能也守恒，共同速度要 ${n3(vk)} m/s，` });
      lines.push({ t: `总动量就变成 ${n3(pk)} ≠ ${n4(p0)} ✗`, c: RED });
    }
  } else if (phase === 'done') {
    lines.push({ t: c.shim > 0 ? '导轨没调平：滑块受重力沿导轨的分力，' : '有滑块没有经过光电门，速度没测到，', c: RED, b: true });
    lines.push({ t: c.shim > 0 ? '合外力不为零，碰撞前后总动量不相等。' : '这次数据不能用。' });
  } else if (started) {
    lines.push({ t: '滑块每经过一次光电门，计时器记下遮光时间 Δt，' });
    lines.push({ t: `v = d/Δt，d = ${n2(d)} cm；向右为正，负号别丢` });
  } else {
    lines.push({ t: '① 调平：垫高调到 0，点「放上滑块检验」', b: true });
    lines.push({ t: '② 选碰撞类型、滑块质量和初速度' });
    lines.push({ t: '③ 点「推 A」，读两个光电门的 Δt' });
    lines.push({ t: '④ v = d/Δt，向右为正，负号别丢' });
    lines.push({ t: '⑤ 点「记录」，比较三种碰撞的动能' });
  }
  const detail = (
    <g>
      <rect x="528" y="184" width="284" height="268" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="540" y="204" fontSize="13" fontWeight="700">{phase === 'idle' ? '实验步骤' : '这次碰撞（向右为正）'}</text>
      <line x1="538" x2="802" y1="211" y2="211" stroke={INK} strokeOpacity="0.25" />
      {phase === 'idle' ? lines.map((s, i) => <text key={i} x="540" y={236 + i * 24} fontSize="12" fontWeight={s.b ? 700 : 500} fill={s.c ?? INK}>{s.t}</text>)
        : <>
          {vrow('v₁（A 碰前）', R.A0, 231)}
          {vrow('v₂（B 碰前）', R.B0, 252)}
          {vrow('v₁′（A 碰后）', R.A1, 273)}
          {vrow('v₂′（B 碰后）', R.B1, 294)}
          <line x1="538" x2="802" y1="303" y2="303" stroke={INK} strokeOpacity="0.25" />
          {lines.map((s, i) => <text key={i} x="540" y={321 + i * 17.5} fontSize="12" fontWeight={s.b ? 700 : 500} fill={s.c ?? INK}>{s.t}</text>)}
        </>}
    </g>
  );

  // ---------- 左下：实验记录表 + 三种碰撞的动能损失 ----------
  const CX = [18, 90, 134, 178, 224, 272, 326, 380, 440]; // 各列的横坐标
  const HEADS = ['碰撞类型', 'v₁', 'v₂', 'v₁′', 'v₂′', 'p前', 'p后', '动能损失', '判定'];
  const good = log.map((r, i) => ({ r, i })).filter((x) => x.r.ok);
  const bars = (Object.keys(KINDS) as Kind[]).flatMap((k) => { const hit = good.filter((x) => x.r.kind === k).pop(); return hit ? [hit] : []; });
  const table = (
    <g>
      <rect x="8" y="184" width="512" height="268" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="18" y="204" fontSize="13" fontWeight="700">实验记录（共 {log.length} 次，有效 {good.length} 次）</text>
      <text x="510" y="204" fontSize="11" fill={GREY} textAnchor="end">速度单位 m/s，动量单位 kg·m/s</text>
      {HEADS.map((h, i) => <text key={h} x={CX[i]} y="224" fontSize="11" fill={GREY}>{h}</text>)}
      <line x1="16" x2="512" y1="230" y2="230" stroke={INK} strokeOpacity="0.3" />
      {!log.length && <text x="18" y="256" fontSize="12" fill={GREY}>碰撞做完后点「记录」，数据会填进这里</text>}
      {log.slice(-6).map((r, j) => {
        const i = log.length - Math.min(6, log.length) + j, y = 247 + j * 19;
        const cells = [KNAME[r.kind], sv(r.v1), sv(r.v2), sv(r.v1p), sv(r.v2p), n4(r.p0), n4(r.p1), r.ok ? `${Math.max(0, Math.round(((r.ek0 - r.ek1) / r.ek0) * 100))}%` : '—', r.ok ? '有效' : '无效'];
        return (
          <g key={i} onClick={() => pick(i)} style={{ cursor: 'pointer' }} opacity={r.ok ? 1 : 0.6}>
            <rect x="12" y={y - 13} width="504" height="18" fill={picked === i ? YELLOW : 'transparent'} fillOpacity="0.45" />
            {cells.map((s, k) => <text key={k} x={CX[k]} y={y} fontSize="12" fontWeight={k === 0 || k === 8 ? 700 : 500} fontFamily={k > 0 && k < 8 ? 'var(--num)' : undefined} fill={k === 8 ? (r.ok ? GREEN : RED) : k >= 1 && k <= 4 && s.startsWith('−') ? RED : INK}>{s}</text>)}
          </g>
        );
      })}
      <line x1="16" x2="512" y1="356" y2="356" stroke={INK} strokeOpacity="0.3" />
      <text x="18" y="374" fontSize="12" fontWeight="700">三种碰撞的动能损失（点一行或一条杠，选出损失最大的）</text>
      {!bars.length && <text x="18" y="398" fontSize="12" fill={GREY}>还没有有效记录</text>}
      {bars.map(({ r, i }, j) => {
        const y = 394 + j * 20, w = Math.max(4, (Math.max(0, r.ek0 - r.ek1) / r.ek0) * 300);
        return (
          <g key={r.kind} onClick={() => pick(i)} style={{ cursor: 'pointer' }}>
            <rect x="12" y={y - 13} width="504" height="18" fill={picked === i ? YELLOW : 'transparent'} fillOpacity="0.45" />
            <text x="18" y={y} fontSize="12" fontWeight="700">{KNAME[r.kind]}</text>
            <rect x="80" y={y - 10} width={w} height="12" fill={{ elastic: GREEN, normal: ORANGE, stick: RED }[r.kind]} stroke={INK} strokeWidth="1.5" />
            <text x={86 + w} y={y} fontSize="12" fontFamily="var(--num)">{n4(r.ek0 - r.ek1)} J（{Math.max(0, Math.round(((r.ek0 - r.ek1) / r.ek0) * 100))}%）</text>
          </g>
        );
      })}
    </g>
  );

  // ---------- 斜槽 + 平抛（教材里验证动量守恒的另一种方案） ----------
  const [rh, setRh] = useState(0.15);
  const [rRun, setRRun] = useState<0 | 1 | 2 | 3 | 4>(0); // 0 没做；1 正在做第一次；2 第一次做完；3 正在做第二次；4 两次都做完
  const [marks, setMarks] = useState<{ P?: number; M?: number; N?: number }>({});
  const rClock = useRef(0);
  const v0r = Math.sqrt(2 * G * rh), tfr = Math.sqrt((2 * HH) / G), u0r = 1 - 2 * Math.sqrt(rh); // 入射球到槽口的速度、飞行时间、释放点
  const rampAt = (u: number) => { const v = 1 - u; return { x: 120 + 260 * u - 80 * u * u, y: 72 - 60 * v * v }; }; // 小球球心沿斜槽的位置
  const lenR = (() => {
    let s = 0, p = rampAt(u0r);
    for (let i = 1; i <= 24; i++) { const q = rampAt(u0r + ((1 - u0r) * i) / 24); s += Math.hypot(q.x - p.x, q.y - p.y); p = q; }
    return s;
  })();
  const t1r = (2 * lenR) / v0r, tcr = t1r * Math.sqrt((UC - u0r) / (1 - u0r)); // 滚到槽口的时刻；碰到被碰球的时刻
  const v1r = ((m1 - e * m2) / (m1 + m2)) * v0r, v2r = (m1 * (1 + e) / (m1 + m2)) * v0r; // 碰后两球的速度
  const rT = rRun === 1 ? t1r + tfr + 0.4 : tcr + tfr + 0.4;
  const rt = rClock.current;
  const rGo = (k: 1 | 3) => { sfx.pop(); rClock.current = 0; setRRun(k); setNote(null); force((x) => x + 1); };
  const rReset = () => { rClock.current = 0; setRRun(0); setMarks({}); setNote(null); force((x) => x + 1); };
  useRaf(rRun === 1 || rRun === 3, (dt) => {
    const cur = rClock.current, n = Math.min(rT, cur + dt), tLand = (rRun === 1 ? t1r : tcr) + tfr;
    rClock.current = n;
    if (cur < tLand && n >= tLand) sfx.thud();
    if (n >= rT) {
      if (rRun === 1) { setMarks((m) => ({ ...m, P: v0r * tfr * 100 })); setRRun(2); }
      else { setMarks((m) => ({ ...m, M: (v1r * tfr - BR / RS) * 100, N: (v2r * tfr + BR / RS) * 100 })); setRRun(4); }
    }
    force((x) => x + 1);
  });
  /** 第 k 次放球时，两个小球在 tt 时刻的位置。 */
  const rBall = (k: 1 | 3, tt: number) => {
    const tEnd = k === 1 ? t1r : tcr, v = k === 1 ? v0r : v1r, x0 = k === 1 ? OX : OX - BR;
    let b1 = rampAt(u0r + (1 - u0r) * (tt / t1r) ** 2);
    if (tt > tEnd) {
      if (v < 0) b1 = { x: x0 + v * Math.min(tt - tEnd, 0.5) * RS, y: 72 }; // 入射球被弹回，在桌面上向左滚
      else { const tau = Math.min(tt - tEnd, tfr); b1 = { x: x0 + v * tau * RS, y: 72 + 0.5 * G * tau * tau * RS }; }
    }
    let b2: { x: number; y: number } | null = null;
    if (k === 3) {
      const tau = Math.max(0, Math.min(tt - tcr, tfr));
      b2 = { x: OX + BR + v2r * tau * RS, y: 72 + 0.5 * G * tau * tau * RS };
    }
    return { b1, b2 };
  };
  const kNow = rRun === 1 || rRun === 2 ? 1 : 3;
  const { b1, b2 } = rRun === 0 ? { b1: rampAt(u0r), b2: null } : rBall(kNow, rt);
  const arc = (x0: number, v: number) => `M${x0} 72Q${x0 + (v * tfr * RS) / 2} 72 ${x0 + v * tfr * RS} ${FLOOR - BR}`;
  const rel = rampAt(u0r);
  const spots: [string, number][] = [['O', OX], ...(marks.M !== undefined ? [['M', OX - BR + v1r * tfr * RS] as [string, number]] : []), ...(marks.P !== undefined ? [['P', OX + v0r * tfr * RS] as [string, number]] : []), ...(marks.N !== undefined ? [['N', OX + BR + v2r * tfr * RS] as [string, number]] : [])];
  spots.sort((p, q) => p[1] - q[1]);
  const labels = spots.map(([s, x], i) => ({ s, x: i && x - spots[i - 1][1] < 15 ? spots[i - 1][1] + 15 : x, tx: x }));
  const m1OP = m1 * (marks.P ?? 0), m1OM = m1 * (marks.M ?? 0) + m2 * (marks.N ?? 0);
  const rampScene = (
    <g>
      <rect x="8" y="8" width="804" height="190" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="18" y="28" fontSize="13" fontWeight="700">斜槽 + 平抛：m₁·OP = m₁·OM + m₂·ON</text>
      <text x="18" y="47" fontSize="12" fill={GREY}>① 不放被碰球：入射球落在 P　② 放上被碰球：入射球落在 M，被碰球落在 N　③ 比较 m₁·OP 和 m₁·OM + m₂·ON</text>
      <rect x="240" y={FLOOR - 6} width="560" height="8" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <line x1="40" x2="800" y1={FLOOR} y2={FLOOR} stroke={INK} strokeWidth="2.5" />
      <rect x="80" y="84" width="12" height={FLOOR - 84} fill="#C98B5A" stroke={INK} strokeWidth="2" />
      <rect x="262" y="84" width="12" height={FLOOR - 84} fill="#C98B5A" stroke={INK} strokeWidth="2" />
      <rect x="60" y={TABLE} width="246" height="8" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <path d="M120 16Q250 76 300 76" fill="none" stroke="#8A5A36" strokeWidth="6" strokeLinecap="round" />
      <path d={`M120 16V${TABLE}`} stroke="#8A5A36" strokeWidth="5" strokeLinecap="round" />
      <line x1={OX} x2={OX} y1={TABLE} y2={FLOOR} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
      <path d={`M${rel.x - 10} ${rel.y}h20`} stroke={BLUE} strokeWidth="2.5" />
      <text x={rel.x - 14} y={rel.y + 44} fontSize="12" fontWeight="700" fill={BLUE} textAnchor="end">释放点 h = {n2(rh)} m</text>
      {marks.P !== undefined && <path d={arc(OX, v0r)} fill="none" stroke={BLUE} strokeWidth="1.5" strokeDasharray="5 5" opacity="0.7" />}
      {marks.M !== undefined && v1r > 0 && <path d={arc(OX - BR, v1r)} fill="none" stroke={BLUE} strokeWidth="1.5" strokeDasharray="5 5" opacity="0.7" />}
      {marks.N !== undefined && <path d={arc(OX + BR, v2r)} fill="none" stroke={ORANGE} strokeWidth="1.5" strokeDasharray="5 5" opacity="0.7" />}
      {spots.map(([s, x]) => <line key={s} x1={x} x2={x} y1={FLOOR - 8} y2={FLOOR + 4} stroke={{ O: INK, M: BLUE, P: BLUE, N: ORANGE }[s as 'O']} strokeWidth="3" />)}
      {labels.map((l) => <text key={l.s} x={l.x} y="192" fontSize="13" fontWeight="700" textAnchor="middle" fill={{ O: INK, M: BLUE, P: BLUE, N: ORANGE }[l.s as 'O']}>{l.s}</text>)}
      {b2 && <circle cx={b2.x} cy={b2.y} r={BR} fill={ORANGE} stroke={INK} strokeWidth="2" />}
      <circle cx={b1.x} cy={b1.y} r={BR} fill={BLUE} stroke={INK} strokeWidth="2" />
      <text x="790" y={TABLE - 8} fontSize="12" fill={GREY} textAnchor="end">桌面高 H = 0.40 m，飞行时间 t = √(2H/g) = {n3(tfr)} s</text>
      {rRun >= 2 && <text x="790" y={TABLE + 12} fontSize="12" fontWeight="700" textAnchor="end" fill={BLUE}>OP = {n1(marks.P ?? 0)} cm</text>}
      {rRun === 4 && <text x="790" y={TABLE + 32} fontSize="12" fontWeight="700" textAnchor="end" fill={BLUE}>OM = {n1(marks.M ?? 0)} cm</text>}
      {rRun === 4 && <text x="790" y={TABLE + 52} fontSize="12" fontWeight="700" textAnchor="end" fill={ORANGE}>ON = {n1(marks.N ?? 0)} cm</text>}
    </g>
  );
  const rampCards = (
    <g>
      <rect x="8" y="206" width="512" height="246" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="18" y="226" fontSize="13" fontWeight="700">落点数据（长度单位 cm）</text>
      <line x1="16" x2="512" y1="233" y2="233" stroke={INK} strokeOpacity="0.25" />
      <text x="18" y="254" fontSize="12">OP = <tspan fontFamily="var(--num)" fontSize="14" fontWeight="700" fill={marks.P === undefined ? GREY : INK}>{marks.P === undefined ? '—' : n1(marks.P)}</tspan> cm　（两次入射球都从 {n2(rh)} m 高处滚下，v₀ 相同）</text>
      <text x="18" y="276" fontSize="12">OM = <tspan fontFamily="var(--num)" fontSize="14" fontWeight="700" fill={marks.M === undefined ? GREY : BLUE}>{marks.M === undefined ? '—' : n1(marks.M)}</tspan> cm，ON = <tspan fontFamily="var(--num)" fontSize="14" fontWeight="700" fill={marks.N === undefined ? GREY : ORANGE}>{marks.N === undefined ? '—' : n1(marks.N)}</tspan> cm</text>
      <line x1="16" x2="512" y1="286" y2="286" stroke={INK} strokeOpacity="0.25" />
      <text x="18" y="307" fontSize="12">m₁·OP = {n2(m1)} × {n1(marks.P ?? 0)} = <tspan fontFamily="var(--num)" fontSize="14" fontWeight="700">{n3(m1OP)}</tspan></text>
      <text x="18" y="329" fontSize="12">m₁·OM + m₂·ON = {n2(m1)}×{n1(marks.M ?? 0)} + {n2(m2)}×{n1(marks.N ?? 0)} = <tspan fontFamily="var(--num)" fontSize="14" fontWeight="700">{n3(m1OM)}</tspan></text>
      {rRun === 4 && m1 > m2 && <text x="18" y="352" fontSize="12" fontWeight="700" fill={Math.abs(m1OP - m1OM) < 0.04 * m1OP ? GREEN : RED}>两边相差 {n1((Math.abs(m1OP - m1OM) / m1OP) * 100)}%：{Math.abs(m1OP - m1OM) < 0.04 * m1OP ? '在误差范围内相等，验证了动量守恒 ✔' : '相差太大，检查一下操作'}</text>}
      {rRun === 4 && m1 <= m2 && <text x="18" y="352" fontSize="12" fontWeight="700" fill={RED}>✗ 入射球质量不大于被碰球：入射球被弹回，落在 O 的左侧，实验做不成</text>}
      <text x="18" y="378" fontSize="12" fontWeight="700">注意：入射球质量必须大于被碰球（m₁ &gt; m₂），两球半径相同。</text>
      <text x="18" y="398" fontSize="12" fill={GREY}>小球有大小：被碰球的球心比入射球靠前 2r，所以量出的 OM 偏小、ON 偏大，</text>
      <text x="18" y="416" fontSize="12" fill={GREY}>实测值会有百分之几的偏差。{kind === 'stick' ? '这次是尼龙搭扣：两球粘在一起，M、N 重合。' : kind === 'normal' ? `这次是普通碰撞（e = ${n1(e)}），M、N 都在 O 的右侧。` : '这次是弹性碰撞。'}</text>
      <text x="18" y="440" fontSize="12" fill={GREY}>这套装置不用测速度：射程和速度成正比，用刻度尺量落点距离就行。</text>
      <rect x="528" y="206" width="284" height="246" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="540" y="226" fontSize="13" fontWeight="700">为什么射程能代替速度</text>
      <line x1="538" x2="802" y1="233" y2="233" stroke={INK} strokeOpacity="0.25" />
      {['小球从槽口水平飞出，下落高度 H 相同，', '所以飞行时间 t = √(2H/g) 相同。', '水平射程 x = v·t，射程之比就是速度之比：', 'OP ∝ v₀，OM ∝ v₁′，ON ∝ v₂′。', '动量守恒 m₁v₀ = m₁v₁′ + m₂v₂′', '两边同乘 t：m₁·OP = m₁·OM + m₂·ON。'].map((s, i) => (
        <text key={i} x="540" y={256 + i * 22} fontSize="12" fontWeight={i >= 4 ? 700 : 500} fill={i >= 4 ? BLUE : INK}>{s}</text>
      ))}
      <line x1="538" x2="802" y1="384" y2="384" stroke={INK} strokeOpacity="0.25" />
      <text x="540" y="404" fontSize="12">入射球到槽口的速度 v₀ = √(2gh) = {n2(v0r)} m/s</text>
      <text x="540" y="424" fontSize="12">碰后 v₁′ = {sv(v1r, 2)} m/s，v₂′ = {sv(v2r, 2)} m/s</text>
      <text x="540" y="444" fontSize="12" fill={GREY}>（两次的 v₀ 相同，所以 OP 只测一次）</text>
    </g>
  );

    const set = <T,>(f: (v: T) => void) => (v: T) => { f(v); reset(); };
  const loss = R.ek0 != null && R.ek1 != null ? R.ek0 - R.ek1 : null;
  const rampSay: React.ReactNode = rRun === 0
    ? <>斜槽方案：入射球从斜槽上滚下，从槽口水平飞出做平抛。点「① 不放被碰球」，再点「② 放上被碰球」，看两次落点。</>
    : rRun === 1 ? <>第一次：不放被碰球，入射球从槽口水平飞出，落在 <b>P</b> 点。OP 就是入射球碰前速度的「代表」。</>
      : rRun === 2 ? <>P 点已标出（OP = {n1(marks.P ?? 0)} cm）。现在放上被碰球，点「② 放上被碰球」。</>
        : rRun === 3 ? <>第二次：入射球撞上被碰球后，入射球落在 <b>M</b>，被碰球落在 <b>N</b>。</>
          : <>两次落点都测到了：m₁·OP = {n2(m1)}×{n1(marks.P ?? 0)} = <b>{n4(m1OP)}</b>，m₁·OM + m₂·ON = {n2(m1)}×{n1(marks.M ?? 0)} + {n2(m2)}×{n1(marks.N ?? 0)} = <b>{n4(m1OM)}</b>，{Math.abs(m1OP - m1OM) < 0.02 * Math.max(m1OP, 1e-9) ? '相等 ✔：碰撞前后总动量守恒' : '有偏差，检查读数'}。平抛高度相同，射程和速度成正比，所以射程可以代替速度。</>;
  const say: React.ReactNode = note ? note.text : app === 'ramp' ? rampSay : phase === 'idle' ? <>气垫导轨实验：先点「检验调平」——把滑块放在导轨上不推它，看它是否静止。再选碰撞类型（弹性圈 / 普通 / 尼龙搭扣）和质量，点「推 A」做碰撞，测完点「记录」。</> : status;
  const mood: Mood = note?.mood ?? (app === 'track' && phase === 'done' ? 'wow' : 'happy');

  return (
    <ItemShell
      id="collide"
      stage={
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="验证动量守恒：气垫导轨上的碰撞，或斜槽平抛">
          <rect width={W} height={H} fill="#FFFDF8" />
          {app === 'track' ? <>{trackScene}{table}{detail}</> : <>{rampScene}{rampCards}</>}
        </svg>
      }
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={app} onChange={(v) => { sfx.tap(); setApp(v); setNote(null); }} options={[['track', '气垫导轨'], ['ramp', '斜槽 + 平抛']]} />
          {app === 'track' ? (
            <>
              <Seg value={kind} onChange={set(setKind)} options={[['elastic', '弹性圈'], ['normal', '普通'], ['stick', '尼龙搭扣']]} />
              {kind === 'normal' && <Slider label="恢复系数 e" value={e} min={0.1} max={0.9} step={0.1} onChange={set(setE)} color="var(--orange)" />}
              <Seg value={head ? 'head' : 'rest'} onChange={set((v: string) => setHead(v === 'head'))} options={[['rest', 'B 静止'], ['head', 'A、B 相向']]} />
              <Slider label="A 的质量 m₁" value={m1} min={0.1} max={0.4} step={0.05} unit="kg" onChange={set(setM1)} color="var(--cobalt)" />
              <Slider label="B 的质量 m₂" value={m2} min={0.1} max={0.4} step={0.05} unit="kg" onChange={set(setM2)} color="var(--orange)" />
              <Slider label="A 的初速度 v₁" value={v1} min={0.3} max={0.8} step={0.1} unit="m/s" onChange={set(setV1)} color="var(--cobalt)" />
              {head && <Slider label="B 的初速度 v₂" value={v2} min={0.1} max={0.6} step={0.1} unit="m/s" onChange={set(setV2)} color="var(--orange)" />}
              <Slider label="导轨垫高" value={shim} min={0} max={3} step={1} unit="mm" onChange={set(setShim)} color="var(--ink)" />
              <Slider label="遮光片宽度 d" value={d} min={0.5} max={2} step={0.5} unit="cm" onChange={set(setD)} color="var(--ink)" />
              <Seg value={slow ? 'slow' : 'fast'} onChange={set((v: string) => setSlow(v === 'slow'))} options={[['slow', '碰撞慢放'], ['fast', '常速']]} />
              <Seg value={noSign ? 'no' : 'yes'} onChange={set((v: string) => setNoSign(v === 'no'))} options={[['yes', '记方向'], ['no', '不记方向']]} />
              <button type="button" className="btn sm" onClick={testLevel}>检验调平</button>
              <button type="button" className="btn sm sun" onClick={launch}>{phase === 'run' ? '跳到结束' : '推 A'}</button>
              <button type="button" className="btn sm" onClick={record} disabled={phase !== 'done'}>记录</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>还原</button>
            </>
          ) : (
            <>
              <Slider label="释放高度 h" value={rh} min={0.05} max={0.2} step={0.05} unit="m" onChange={(v) => { setRh(v); rReset(); }} color="var(--cobalt)" />
              <button type="button" className={`btn sm ${rRun === 0 || rRun === 2 ? 'sun' : ''}`} onClick={() => rGo(1)}>① 不放被碰球</button>
              <button type="button" className={`btn sm ${rRun === 2 ? 'sun' : ''}`} onClick={() => rGo(3)} disabled={rRun !== 2 && rRun !== 4}>② 放上被碰球</button>
              <button type="button" className="btn sm ghost" onClick={rReset}>重做</button>
            </>
          )}
        </>
      }
      readout={
        <Readout items={
          app === 'track'
            ? [['碰撞类型', KNAME[kind]], ['碰前总动量', R.p0 != null ? `${n4(R.p0)} kg·m/s` : '—'], ['碰后总动量', R.p1 != null ? `${n4(R.p1)} kg·m/s` : '—'], ['动能损失', loss !== null ? `${n4(loss)} J` : '—']]
            : [['OP', marks.P !== undefined ? `${n1(marks.P)} cm` : '—'], ['OM', marks.M !== undefined ? `${n1(marks.M)} cm` : '—'], ['ON', marks.N !== undefined ? `${n1(marks.N)} cm` : '—'], ['m₁·OP', rRun === 4 ? n4(m1OP) : '—']]
        } />
      }
      side={
        <Problem
          q="气垫导轨上，滑块 A（0.2 kg）以 0.6 m/s 向右撞上静止的滑块 B（0.1 kg），碰后两滑块粘在一起。（1）碰后共同速度是多少 m/s？（2）碰撞中损失的动能是多少 J？"
          fields={[{ label: '（1）v', answer: 0.4, unit: 'm/s' }, { label: '（2）ΔEk', answer: 0.012, unit: 'J', tol: 0.0005 }]}
          hint="（1）动量守恒：m₁v₁ = (m₁ + m₂)v。（2）ΔEk = ½m₁v₁² − ½(m₁ + m₂)v²。"
          solution={<p>（1）v = 0.2 × 0.6 ÷ (0.2 + 0.1) = 0.4 m/s。（2）碰前动能 ½ × 0.2 × 0.6² = 0.036 J，碰后 ½ × 0.3 × 0.4² = 0.024 J，损失 0.012 J。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
