import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, G = 10, INK = '#15141A';
const PIVOT = { x: 96, y: 400 };
const K = 2.4; // 所有力箭头共用的比例尺：每牛顿 2.4 px
const PXM = 80; // 每米 80 px：物块按真实的 v、a 下滑
const RX = 560; // 右栏的左边
const CH = { l: 606, r: 800, t: 198, b: 282 }; // 右栏的图
const ORANGE = '#FF5B24', BLUE = '#2F5BEA', GREEN = '#17A673', PURPLE = '#7B5CFF', RED = '#E2392B', YELLOW = '#FFD43B', GREY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#fff', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const ease = (x: number) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };
const slideLen = (th: number) => Math.min(370 / Math.cos(th), 345 / Math.sin(th)); // 斜面长度随倾角变化，顶端始终留在画面里
const START = 90, STOP = 150, UP = 60, HALF = 34; // 物块宽 68 px：出发时离斜面顶端 90 px，最下停在离底端 150 px 的挡板处，向上最多 60 px
const f1 = (v: number) => v.toFixed(1), f2 = (v: number) => v.toFixed(2);
const nice = (raw: number) => {
  const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
};

type Pt = { x: number; y: number };
const add = (p: Pt, v: Pt, k = 1): Pt => ({ x: p.x + v.x * k, y: p.y + v.y * k });
const lerp = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** 带箭头的线段，箭头头部随长度缩放，短箭头也看得清。 */
function Arrow({ from, to, color, w = 5, dash }: { from: Pt; to: Pt; color: string; w?: number; dash?: boolean }) {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
  if (len < 3) return null;
  const ux = dx / len, uy = dy / len, hl = Math.min(15, len * 0.6), hw = hl * 0.55;
  const bx = to.x - ux * hl, by = to.y - uy * hl;
  return (
    <g>
      <line x1={from.x} y1={from.y} x2={bx + ux * 2} y2={by + uy * 2} stroke={color} strokeWidth={w} strokeDasharray={dash ? '7 6' : undefined} />
      <path d={`M${to.x} ${to.y}L${bx - uy * hw} ${by + ux * hw}L${bx + uy * hw} ${by - ux * hw}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

type Mode = 'base' | 'push';
type Push = 'along' | 'horiz';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Talk = { text: ReactNode; mood: Mood };
type Touched = 'none' | 'angle' | 'mass' | 'mu' | 'force';

/**
 * 斜面受力模型。物块受重力、支持力、摩擦力，可再加一个外力（沿斜面向上推 / 水平向右推）。
 * 摩擦力的方向和大小完全由「沿斜面方向的合力」和最大静摩擦力决定：
 *   D = F∥ − mg·sinθ（沿斜面向上为正），
 *   |D| ≤ μN → 静止，静摩擦力大小 = |D|，方向与 D 相反；
 *   D > μN → 上滑；D < −μN → 下滑；滑动时 f = μN，方向与运动方向相反。
 */
export default function Incline() {
  const svg = useRef<SVGSVGElement>(null);
  const [deg, setDeg] = useState(20); // 初始倾角离临界角 26.6° 远一些，要学生自己找临界角
  const [m, setM] = useState(2);
  const [mu, setMu] = useState(0.5);
  const [mode, setMode] = useState<Mode>('base');
  const [push, setPush] = useState<Push>('along');
  const [F, setF] = useState(0);
  const [dp, setDp] = useState(0); // 重力分解动画的进度 0~1
  const [dpPlay, setDpPlay] = useState(false);
  const [lifting, setLifting] = useState(false); // 正在慢慢抬起斜面
  const [returning, setReturning] = useState(false); // 正在把物块放回顶端
  const [touched, setTouched] = useState<Touched>('none');
  const [, force] = useState(0);
  // s：离出发点的距离（下滑为正，米）；v：沿斜面向下的速度；at：顶在哪个挡板上（1 上、−1 下）
  const sim = useRef({ s: 0, v: 0, at: 0 });
  const seen = useRef({ nearStatic: false, fUp: false, fDown: false });
  const { tasks, complete } = useTasks('incline', [
    '改变倾角：先让物块静止在临界角以内，再加大到刚好开始下滑',
    '点「分解演示」，看完重力怎样分成沿斜面和垂直斜面两个分力',
    '在「加外力」里从小到大改变推力，让摩擦力的方向改变一次',
    '算出练一练里的答案',
  ]);

  // ---------- 物理量：全部由当前参数算出 ----------
  const th = (deg * Math.PI) / 180, sinT = Math.sin(th), cosT = Math.cos(th);
  const Gf = m * G;
  const along = Gf * sinT; // 沿斜面向下的分力
  const perp = Gf * cosT; // 垂直斜面向里的分力
  const Fpar = mode === 'push' ? (push === 'along' ? F : F * cosT) : 0; // 推力沿斜面向上的分力
  const Fperp = mode === 'push' && push === 'horiz' ? F * sinT : 0; // 水平推力垂直斜面向里的分力
  const N = perp + Fperp;
  const fMax = mu * N; // 最大静摩擦力（高中阶段认为它等于滑动摩擦力 μN）
  const D = Fpar - along; // 沿斜面向上为正、还没算摩擦的力
  const critical = (Math.atan(mu) * 180) / Math.PI; // 不加外力时的临界角 tanθ = μ
  const L = slideLen(th);
  const r0 = L - START; // 出发点到斜面底端的距离（px）
  const sMin = -UP / PXM, sMax = (r0 - STOP) / PXM;
  const sm = sim.current;
  const dir: 1 | -1 | 0 = sm.v < -1e-4 ? 1 : sm.v > 1e-4 ? -1 : D > fMax ? 1 : D < -fMax ? -1 : 0; // 1 上滑，−1 下滑
  const fSign = dir === 0 ? -D : dir === 1 ? -fMax : fMax; // 摩擦力沿斜面的方向（向上为正）
  const f = Math.abs(fSign);
  const blocked = (sm.at === 1 && dir === 1) || (sm.at === -1 && dir === -1); // 被挡板顶住，动不了
  const Fnet = D + fSign; // 沿斜面向上的合力
  const a = blocked || dir === 0 ? 0 : Fnet / m; // 沿斜面向上的加速度
  const moving = dir !== 0 && !blocked;
  const aMag = Math.abs(a);
  const aWord = a > 1e-9 ? '向上' : a < -1e-9 ? '向下' : '';
  const ph = useRef({ aS: 0, sMin: 0, sMax: 1, deg: 25 });
  ph.current = { aS: -a, sMin, sMax, deg };

  // ---------- 动画：抬起斜面、物块滑动、放回顶端 ----------
  useRaf(lifting || moving || returning, (dt) => {
    const p = ph.current, s = sim.current;
    if (lifting) {
      const nd = Math.min(60, p.deg + dt * 5);
      setDeg(nd);
      setTouched('angle');
      if (nd >= 60) setLifting(false);
    }
    if (returning) {
      s.s = Math.max(0, s.s - dt * 4);
      s.v = 0;
      s.at = 0;
      if (s.s === 0) setReturning(false);
    } else if (moving) {
      const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
      for (let i = 0; i < n; i++) {
        s.v += p.aS * h;
        s.s += s.v * h;
        if (s.s <= p.sMin) { s.s = p.sMin; if (s.at !== 1) sfx.thud(); s.at = 1; s.v = 0; }
        else if (s.s >= p.sMax) { s.s = p.sMax; if (s.at !== -1) sfx.thud(); s.at = -1; s.v = 0; if (lifting) setLifting(false); }
        else s.at = 0;
      }
    }
    force((x) => x + 1);
  });

  // 重力分解的分步动画
  useRaf(dpPlay, (dt) => {
    const n = Math.min(1, dp + dt / 4.5);
    setDp(n);
    if (n >= 1) { setDpPlay(false); complete(1); sfx.success(); }
  });

  // ---------- 任务判定 ----------
  const nearCrit = mode === 'base' && dir === 0 && sm.s === 0 && deg < critical && critical - deg <= 5; // 静止在临界角以内
  useEffect(() => { if (nearCrit) seen.current.nearStatic = true; }, [nearCrit]);
  const justSlid = moving && dir === -1 && mode === 'base' && deg > critical && deg - critical <= 5 && seen.current.nearStatic;
  useEffect(() => { if (justSlid) complete(0); }, [justSlid, complete]);
  const fDir = mode === 'push' && dir === 0 && Math.abs(fSign) > 0.05 ? (fSign > 0 ? 1 : -1) : 0; // 加外力时静摩擦力的方向
  useEffect(() => {
    if (fDir === 1) seen.current.fUp = true;
    if (fDir === -1) seen.current.fDown = true;
    if (seen.current.fUp && seen.current.fDown) complete(2);
  }, [fDir, complete]);

  // ---------- 操作 ----------
  const setAngle = (d: number) => {
    const nd = clamp(Math.round(d), 5, 60);
    setLifting(false);
    setTouched('angle');
    if (nd !== Math.round(deg)) setDeg(nd);
  };
  const toggleLift = () => {
    sfx.tap();
    if (lifting) { setLifting(false); return; }
    if (sim.current.at === -1) sim.current = { s: 0, v: 0, at: 0 }; // 物块在挡板处就先放回顶端
    if (deg >= 60) setDeg(5);
    setLifting(true);
  };
  const release = () => { sfx.tap(); setLifting(false); setReturning(true); };
  const toggleDecomp = () => {
    sfx.pop();
    if (dpPlay) { setDpPlay(false); return; }
    if (dp > 0) { setDp(0); return; }
    setDp(0);
    setDpPlay(true);
  };
  const onTop = (e: React.PointerEvent) =>
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      setAngle((Math.atan2(PIVOT.y - p.y, p.x - PIVOT.x) * 180) / Math.PI);
    });

  // ---------- 画面几何 ----------
  const up = { x: cosT, y: -sinT }; // 沿斜面向上（屏幕坐标）
  const dn = { x: -cosT, y: sinT }; // 沿斜面向下
  const n = { x: -sinT, y: -cosT }; // 垂直斜面向外
  const top = add(PIVOT, up, L);
  const rNow = r0 - sm.s * PXM;
  const contact = add(PIVOT, up, rNow);
  const C = add(contact, n, 24); // 物块中心，所有力都从这里画（共点力）
  const Gt = add(C, { x: 0, y: 1 }, Gf * K);
  const Ap = add(C, dn, along * K); // mg·sinθ 的箭头尖
  const Pp = add(C, n, -perp * K); // mg·cosθ 的箭头尖
  const Nt = add(C, n, N * K);
  const Ft = add(C, up, fSign * K);
  const label = (tip: Pt, dir: Pt, text: string, color: string, dy = 0) => (
    <text x={tip.x + dir.x * 12} y={tip.y + dir.y * 12 + 5 + dy} fontSize="14" fontWeight="700" fill={color}
      textAnchor={dir.x > 0.3 ? 'start' : dir.x < -0.3 ? 'end' : 'middle'} style={halo}>{text}</text>
  );
  const peg = (r: number) => { // 斜面上的挡板
    const p = add(PIVOT, up, r);
    return <path d={`M${add(p, n, 16).x} ${add(p, n, 16).y}L${add(p, up, 8).x} ${add(p, up, 8).y}L${add(p, dn, 8).x} ${add(p, dn, 8).y}Z`} fill={INK} />;
  };
  // 分解动画分四步：画两条轴 → 从 G 的尖作平行线 → 长出两个分力 → 标出夹角 θ
  const k = dpPlay ? dp : 1;
  const k1 = ease(k / 0.22), k2 = ease((k - 0.22) / 0.3), k3 = ease((k - 0.52) / 0.3), k4 = ease((k - 0.82) / 0.18);
  const others = dpPlay ? 0.25 : 1;
  const arcR = 30;
  const arcEnd = add(C, { x: sinT, y: cosT }, arcR); // 垂直分力方向上
  const decomp = (
    <g>
      {/* 第 1 步：沿斜面、垂直斜面两条轴 */}
      <line x1={add(C, up, -150 * k1).x} y1={add(C, up, -150 * k1).y} x2={add(C, up, 110 * k1).x} y2={add(C, up, 110 * k1).y} stroke="#9A7000" strokeWidth="1.5" strokeDasharray="3 4" />
      <line x1={add(C, n, -150 * k1).x} y1={add(C, n, -150 * k1).y} x2={add(C, n, 70 * k1).x} y2={add(C, n, 70 * k1).y} stroke="#9A7000" strokeWidth="1.5" strokeDasharray="3 4" />
      {/* 第 2 步：从 G 的尖作两条轴的垂线（两束光），得到矩形 */}
      {k2 > 0 && (
        <g stroke="#E0A800" strokeWidth="2.5" strokeDasharray="5 5">
          <line x1={Gt.x} y1={Gt.y} x2={lerp(Gt, Ap, k2).x} y2={lerp(Gt, Ap, k2).y} />
          <line x1={Gt.x} y1={Gt.y} x2={lerp(Gt, Pp, k2).x} y2={lerp(Gt, Pp, k2).y} />
        </g>
      )}
      {k2 >= 1 && <rect x={Ap.x - 6} y={Ap.y - 6} width="12" height="12" fill="none" stroke="#9A7000" strokeWidth="2" transform={`rotate(${-deg} ${Ap.x} ${Ap.y})`} />}
      {/* 第 3 步：两个影子就是分力 */}
      {k3 > 0 && <Arrow from={C} to={lerp(C, Ap, k3)} color={ORANGE} dash />}
      {k3 > 0 && <Arrow from={C} to={lerp(C, Pp, k3)} color={BLUE} dash />}
      {k3 >= 1 && label(Ap, dn, `mg·sinθ = ${f1(along)} N`, ORANGE)}
      {k3 >= 1 && label(Pp, { x: 1, y: 0.2 }, `mg·cosθ = ${f1(perp)} N`, BLUE, 6)}
      {/* 第 4 步：G 与垂直分力的夹角就是 θ */}
      {k4 > 0 && (
        <g opacity={k4}>
          <path d={`M${C.x} ${C.y + arcR}A${arcR} ${arcR} 0 0 0 ${arcEnd.x} ${arcEnd.y}`} fill="none" stroke={INK} strokeWidth="2" />
          <text x={C.x + Math.sin(th / 2) * (arcR + 12)} y={C.y + Math.cos(th / 2) * (arcR + 12) + 5} fontSize="13" fontWeight="700" textAnchor="middle" style={halo}>θ</text>
        </g>
      )}
    </g>
  );

  // ---------- 右栏：数值表 ----------
  const sliding = dir !== 0 && !blocked;
  const rows: [string, string, string][] = mode === 'base' ? [
    ['重力 G = mg', `${f1(Gf)} N`, INK],
    ['沿斜面分力 mg·sinθ', `${f1(along)} N`, ORANGE],
    ['垂直分力 mg·cosθ', `${f1(perp)} N`, BLUE],
    ['支持力 N', `${f1(N)} N`, GREEN],
    ['最大静摩擦 μN', `${f1(fMax)} N`, PURPLE],
    [sliding ? '滑动摩擦力 f' : '静摩擦力 f', `${f1(f)} N`, PURPLE],
    ['合力 / 加速度', sliding ? `${f1(Math.abs(Fnet))} N · ${f2(aMag)} m/s²` : '0 · 0', RED],
  ] : [
    ['重力 G = mg', `${f1(Gf)} N`, INK],
    ['下滑分力 mg·sinθ', `${f1(along)} N`, ORANGE],
    [push === 'along' ? '推力沿斜面 F' : '推力沿斜面 F·cosθ', `${f1(Fpar)} N`, RED],
    ['支持力 N', `${f1(N)} N`, GREEN],
    ['最大静摩擦 μN', `${f1(fMax)} N`, PURPLE],
    [f < 0.05 ? '摩擦力 f' : `摩擦力 f（沿斜面${fSign > 0 ? '向上' : '向下'}）`, `${f1(f)} N`, PURPLE],
    ['合力 / 加速度', sliding ? `${f1(Math.abs(Fnet))} N · ${f2(aMag)} m/s²` : '0 · 0', RED],
  ];
  const tick = (v: number) => String(Math.round(v * 10) / 10);
  const chartFrame = (title: string, hi: number, cy: (v: number) => number, xt: number[], xl: string) => (
    <g>
      <text x={RX} y="186" fontSize="13" fontWeight="700">{title}</text>
      {[0, hi / 2, hi].map((v) => (
        <g key={v}><line x1={CH.l} x2={CH.r} y1={cy(v)} y2={cy(v)} stroke={INK} strokeOpacity={v ? 0.1 : 0} /><text x={CH.l - 6} y={cy(v) + 4} fontSize="12" textAnchor="end" fill={GREY}>{tick(v)}</text></g>
      ))}
      {xt.map((d) => <text key={d} x={CH.l + (d / xt[xt.length - 1]) * (CH.r - CH.l)} y={CH.b + 15} fontSize="12" textAnchor="middle" fill={GREY}>{d}{xl}</text>)}
      <path d={`M${CH.l} ${CH.t - 4}V${CH.b}H${CH.r}`} fill="none" stroke={INK} strokeWidth="2.5" />
    </g>
  );
  // 摩擦力随倾角变化：先沿 mg·sinθ 增大，过了临界角改走 μmg·cosθ 变小（突变点）
  const fOf = (d: number) => { const r = (d * Math.PI) / 180; return Math.min(Gf * Math.sin(r), mu * Gf * Math.cos(r)); };
  const fHi = nice(Gf);
  const cx = (d: number) => CH.l + (d / 90) * (CH.r - CH.l);
  const cy = (v: number) => CH.b - (clamp(v, 0, fHi) / fHi) * (CH.b - CH.t);
  const curve = (fn: (d: number) => number) => Array.from({ length: 91 }, (_, i) => `${i ? 'L' : 'M'}${cx(i).toFixed(1)} ${cy(fn(i)).toFixed(1)}`).join('');
  const baseChart = (
    <g>
      {chartFrame('摩擦力 f 随倾角 θ 的变化', fHi, cy, [0, 30, 60, 90], '°')}
      <path d={curve((d) => Gf * Math.sin((d * Math.PI) / 180))} fill="none" stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" />
      <path d={curve((d) => mu * Gf * Math.cos((d * Math.PI) / 180))} fill="none" stroke={BLUE} strokeWidth="2" strokeDasharray="5 4" />
      <path d={curve(fOf)} fill="none" stroke={PURPLE} strokeWidth="4" strokeLinejoin="round" />
      <line x1={cx(critical)} y1={CH.t - 2} x2={cx(critical)} y2={CH.b} stroke={PURPLE} strokeWidth="1.5" strokeDasharray="3 3" />
      <text x={cx(critical) + 4} y={CH.t + 8} fontSize="12" fill={PURPLE} fontWeight="700">临界角</text>
      <circle cx={cx(critical)} cy={cy(Gf * Math.sin((critical * Math.PI) / 180))} r="4.5" fill="#fff" stroke={PURPLE} strokeWidth="2" />
      <circle cx={cx(deg)} cy={cy(f)} r="6" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={CH.r} y={CH.t + 2} fontSize="12" textAnchor="end" fill={ORANGE} style={halo}>mg·sinθ</text>
      <text x={CH.r} y={cy(mu * Gf * Math.cos(1.5)) - 8} fontSize="12" textAnchor="end" fill={BLUE} style={halo}>μmg·cosθ</text>
      <text x={RX} y={CH.b + 31} fontSize="12" fill="#3A3843">紫线：静摩擦随倾角增大；</text>
      <text x={RX} y={CH.b + 46} fontSize="12" fill="#3A3843">过临界角 {f1(critical)}° 后改走 μmg·cosθ，变小。</text>
    </g>
  );
  // 加外力时：摩擦力随推力的变化。推力从 0 增大，摩擦力先沿斜面向上、逐渐变小到 0，再改为沿斜面向下、逐渐变大
  const fOfF = (x: number) => {
    const fp = push === 'along' ? x : x * cosT, nn = perp + (push === 'horiz' ? x * sinT : 0);
    return Math.min(Math.abs(fp - along), mu * nn);
  };
  const fHi2 = nice(Math.max(fOfF(0), fOfF(30)) * 1.05);
  const cy2 = (v: number) => CH.b - (clamp(v, 0, fHi2) / fHi2) * (CH.b - CH.t);
  const F0 = push === 'along' ? along : along / cosT; // 摩擦力为零时的推力
  const pushChart = (
    <g>
      {chartFrame('摩擦力 f 随推力 F 的变化', fHi2, cy2, [0, 10, 20, 30], '')}
      <path d={Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${(CH.l + (i / 60) * (CH.r - CH.l)).toFixed(1)} ${cy2(fOfF(i / 2)).toFixed(1)}`).join('')} fill="none" stroke={PURPLE} strokeWidth="4" strokeLinejoin="round" />
      {F0 < 30 && <line x1={CH.l + (F0 / 30) * (CH.r - CH.l)} y1={CH.t + 18} x2={CH.l + (F0 / 30) * (CH.r - CH.l)} y2={CH.b} stroke={PURPLE} strokeWidth="1.5" strokeDasharray="3 3" />}
      <circle cx={CH.l + (F / 30) * (CH.r - CH.l)} cy={cy2(f)} r="6" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={RX} y={CH.b + 31} fontSize="12" fill="#3A3843">推力 F = {f1(F0)} N 时摩擦力为 0；</text>
      <text x={RX} y={CH.b + 46} fontSize="12" fill="#3A3843">小于它 f 沿斜面向上，大于它改为向下。</text>
    </g>
  );
  // 牛顿第二定律：把当前数字代进去
  const eqLine = mode === 'base'
    ? `${f1(Gf)} × ${sinT.toFixed(2)} − ${f1(f)} = ${m} × a`
    : `${f1(Fpar)} − ${f1(along)} ${fSign >= 0 ? '+' : '−'} ${f1(f)} = ${m} × a`;
  const verdict = sliding ? `a = ${f2(aMag)} m/s²，沿斜面${aWord}`
    : blocked ? '被挡板顶住：a = 0' : '合力为 0：静止';
  const perpLine = mode === 'push' && push === 'horiz'
    ? `垂直斜面：N = mg·cosθ + F·sinθ = ${f1(N)} N`
    : `垂直斜面：N = mg·cosθ = ${f1(N)} N`;
  const newton = (
    <g>
      <rect x={RX} y="336" width={W - RX - 8} height="120" rx="6" fill={INK} />
      <text x={RX + 12} y="356" fontSize="12" fill="#fff" opacity="0.75">牛顿第二定律（沿斜面向上为正）</text>
      <text x={RX + 12} y="380" fontSize="13" fill="#fff">{mode === 'base' ? 'mg·sinθ − f = ma' : 'F∥ − mg·sinθ + f∥ = ma'}</text>
      <text x={RX + 12} y="404" fontSize="14" fill={YELLOW} fontFamily="var(--num)" fontWeight="700">{eqLine}</text>
      <text x={RX + 12} y="428" fontSize="13" fill="#fff" fontWeight="700">{verdict}</text>
      <text x={RX + 12} y="450" fontSize="12" fill="#fff" opacity="0.75">{perpLine}</text>
    </g>
  );
  const rightTable = (
    <g>
      <rect x={RX} y="8" width={W - RX - 8} height="162" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {rows.map(([name, v, c], i) => (
        <g key={name}>
          <text x={RX + 12} y={32 + i * 22} fontSize="13" fill="#3A3843">{name}</text>
          <text x={W - 20} y={32 + i * 22} fontSize="14" fontWeight="700" textAnchor="end" fill={c}>{v}</text>
        </g>
      ))}
    </g>
  );
  // 摩擦力只标符号（数值在图例和右栏的表里），这样几支箭头挤在一起时文字也不会打架
  const sym = (p: Pt, d: Pt, t: string, color: string, off: Pt = { x: 0, y: 0 }) => (
    <text x={p.x + d.x * 11 + off.x} y={p.y + d.y * 11 + off.y + 5} fontSize="14" fontWeight="900" fill={color} textAnchor="middle" style={halo}>{t}</text>
  );
  const fMark = fSign > 0 ? add(C, up, HALF + 10) : add(C, dn, HALF + 10);
  const Fs = push === 'along' ? add(C, up, HALF) : C; // 沿斜面推：作用在物块右侧面上；水平推：作用在中心
  const Fp = push === 'along' ? add(Fs, up, F * K) : add(C, { x: F * K, y: 0 });
  const crit = (critical * Math.PI) / 180;
  const ghost = add(PIVOT, { x: Math.cos(crit), y: -Math.sin(crit) }, 120);
  const ghostTag = add(PIVOT, { x: Math.cos(crit), y: -Math.sin(crit) }, 138);
  const showGhost = mode === 'base' && !moving && sm.s < 0.3 && Math.abs(deg - critical) > 0.6;
  const vTip = add(add(C, dn, 52), n, 44);
  const status = sm.at === -1 && dir === -1 ? { text: '物块已滑到下端的挡板处', color: GREY }
    : sm.at === 1 && dir === 1 ? { text: '物块被推到了上端的挡板处', color: GREY }
    : moving && dir === -1 ? { text: `下滑：${mode === 'push' ? `mg·sinθ − F∥ = ${f1(-D)}` : `mg·sinθ ${f1(along)}`} N > μN ${f1(fMax)} N，a = ${f2(aMag)} m/s²`, color: RED }
    : moving && dir === 1 ? { text: `上滑：F∥ − mg·sinθ = ${f1(D)} N > μN ${f1(fMax)} N，a = ${f2(aMag)} m/s²`, color: RED }
    : f < 0.05 ? { text: '静止：沿斜面的两个力正好平衡，摩擦力为 0', color: GREEN }
    : { text: `静止：摩擦力 ${f1(f)} N（沿斜面${fSign > 0 ? '向上' : '向下'}）≤ 最大静摩擦 ${f1(fMax)} N`, color: GREEN };
  const chip = (x: number, c: string, t: string) => (
    <g>
      <rect x={x} y="438" width="16" height="7" rx="2" fill={c} stroke={INK} strokeWidth="1.2" />
      <text x={x + 22} y="446" fontSize="13" fontWeight="700">{t}</text>
    </g>
  );
  const sx = mode === 'push' ? 452 : 356;
  const legend = (
    <g>
      {chip(14, INK, `G = mg = ${f1(Gf)} N`)}
      {chip(150, GREEN, `N = ${f1(N)} N`)}
      {chip(256, PURPLE, `f = ${f1(f)} N`)}
      {mode === 'push' && chip(356, RED, `F = ${F} N`)}
      <line x1={sx} y1="442" x2={sx + 10 * K} y2="442" stroke={INK} strokeWidth="4" />
      <path d={`M${sx} 436v12M${sx + 10 * K} 436v12`} stroke={INK} strokeWidth="2" />
      <text x={sx + 10 * K + 6} y="446" fontSize="12" fill="#3A3843">10 N</text>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="斜面受力分析">
      <rect width={W} height={H} fill="#FFFDF8" />
      {/* 斜面和地面 */}
      <path d={`M${PIVOT.x} ${PIVOT.y}L${top.x} ${top.y}L${top.x} ${PIVOT.y}z`} fill="#F6D7A7" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x="0" y={PIVOT.y} width={RX - 14} height={H - PIVOT.y} fill="#B9D98A" stroke={INK} strokeWidth="3" />
      <path d={`M${PIVOT.x + 64} ${PIVOT.y}A64 64 0 0 0 ${PIVOT.x + 64 * cosT} ${PIVOT.y - 64 * sinT}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <text x={PIVOT.x + 78 * Math.cos(th / 2) + 4} y={PIVOT.y - 78 * Math.sin(th / 2) + 5} fontSize="14" fontWeight="700">θ</text>
      <text x={top.x - 10} y={PIVOT.y - 12} fontSize="15" fontWeight="700" textAnchor="end">倾角 θ = {Math.round(deg)}°</text>
      {peg(r0 - HALF - UP)}
      {peg(STOP + HALF)}
      {/* 临界角 tanθ = μ：物块静止时画出来 */}
      {showGhost && (
        <g>
          <line x1={PIVOT.x} y1={PIVOT.y} x2={ghost.x} y2={ghost.y} stroke={PURPLE} strokeWidth="2.5" strokeDasharray="8 6" opacity="0.8" />
          <text x={ghostTag.x + 6} y={ghostTag.y + 4} fontSize="12" fontWeight="700" fill={PURPLE} style={halo}>θc</text>
        </g>
      )}
      {/* 物块 */}
      <g transform={`translate(${C.x}, ${C.y}) rotate(${-deg})`}>
        <rect x="-34" y="-24" width="68" height="48" rx="4" fill="#F06292" fillOpacity="0.85" stroke={INK} strokeWidth="3" />
        <text x="-30" y="-8" fontSize="12" fontWeight="700">{m} kg</text>
      </g>
      {moving && <text x={vTip.x} y={vTip.y} fontSize="13" fontWeight="700" fill={RED} textAnchor="end" style={halo}>v = {f2(Math.abs(sm.v))} m/s</text>}
      {/* 力：实线是真实受力；虚线是重力的两个分力 */}
      <g opacity={others}>
        <Arrow from={C} to={Nt} color={GREEN} />
        {sym(add(C, n, Math.max(N * K, 24)), n, 'N', GREEN)}
        {f > 0.05 && <Arrow from={C} to={Ft} color={PURPLE} />}
        {f > 0.05 && sym(fMark, fSign > 0 ? up : dn, 'f', PURPLE, { x: n.x * 12, y: n.y * 12 })}
        {mode === 'push' && F > 0.05 && <Arrow from={Fs} to={Fp} color={RED} />}
        {mode === 'push' && F > 0.05 && sym(Fp, push === 'along' ? up : { x: 1, y: 0 }, 'F', RED, push === 'along' ? { x: -n.x * 12, y: -n.y * 12 } : { x: 0, y: 0 })}
      </g>
      <Arrow from={C} to={Gt} color={INK} />
      {sym(add(C, { x: 0, y: 1 }, Math.max(Gf * K, 26)), { x: 0, y: 1 }, 'G', INK)}
      {(dp > 0 || dpPlay) && decomp}
      {/* 拖动顶端改倾角 */}
      <g className="handle" onPointerDown={onTop}>
        <circle cx={top.x} cy={top.y} r="26" fill="transparent" />
        <circle cx={top.x} cy={top.y} r="13" fill={YELLOW} stroke={INK} strokeWidth="3" />
        {touched === 'none' && <circle cx={top.x} cy={top.y} r="13" fill="none" stroke={ORANGE} strokeWidth="3" className="hint-ring" />}
      </g>
      <text x="16" y="28" fontSize="15" fontWeight="700" fill={status.color}>{status.text}</text>
      {legend}
      {rightTable}
      {mode === 'base' ? baseChart : pushChart}
      {newton}
    </svg>
  );
  // ---------- 讲解：随每一步、每个状态变化 ----------
  const guide = (): Talk => {
    if (dpPlay) {
      if (k < 0.22) return { mood: 'think', text: <>第 1 步：沿斜面和垂直斜面画两条坐标轴（棕色虚线）。</> };
      if (k < 0.52) return { mood: 'think', text: <>第 2 步：从重力 G 的箭头尖，分别向两条轴作垂线（黄色虚线），就像两束光把 G 的「影子」投到两条轴上。</> };
      if (k < 0.82) return { mood: 'wow', text: <>第 3 步：两个影子就是分力：沿斜面向下 <b style={{ color: ORANGE }}>mg·sinθ = {f1(along)} N</b>，垂直斜面向里 <b style={{ color: BLUE }}>mg·cosθ = {f1(perp)} N</b>。G 是这个矩形的对角线。</> };
      return { mood: 'wow', text: <>第 4 步：G 和垂直斜面的分力之间的夹角正好等于斜面倾角 θ，所以对边（沿斜面）是 sinθ、邻边是 cosθ。θ = {Math.round(deg)}° 时两个分力是 {f1(along)} N 和 {f1(perp)} N。</> };
    }
    if (lifting) return { mood: 'think', text: <>斜面正在慢慢抬起（每秒 5°）。盯住右边的紫线：静摩擦力一直等于 mg·sinθ，随倾角增大而增大；到临界角 {f1(critical)}°（tanθ = μ = {f2(mu)}）时物块开始下滑，摩擦力突然改走 μmg·cosθ，反而变小。</> };
    if (mode === 'push') {
      const cmp = push === 'along' ? `F = ${F} N` : `F·cosθ = ${f1(Fpar)} N`;
      const press = push === 'horiz' ? `水平推力还把物块压紧在斜面上：N = mg·cosθ + F·sinθ = ${f1(perp)} + ${f1(Fperp)} = ${f1(N)} N，最大静摩擦变成 ${f1(fMax)} N。` : '';
      if (sm.at === 1 && dir === 1) return { mood: 'wow', text: <>物块被推到了上端的挡板处。{press}点「放回顶端」可以再试。</> };
      if (sm.at === -1 && dir === -1) return { mood: 'happy', text: <>物块滑到了下端的挡板处。减小推力或增大倾角，看它会不会再动起来。</> };
      if (moving && dir === 1) return { mood: 'wow', text: <>上滑了！沿斜面向上：{cmp} − mg·sinθ {f1(along)} N − 滑动摩擦 {f1(fMax)} N = {f1(Fnet)} N，所以 a = {f2(aMag)} m/s²，方向沿斜面向上。注意摩擦力这时<b>沿斜面向下</b>，和运动方向相反。</> };
      if (moving && dir === -1) return { mood: 'wow', text: <>下滑了！沿斜面向下：mg·sinθ {f1(along)} N − {cmp} − 滑动摩擦 {f1(fMax)} N = {f1(Fnet)} N，所以 a = {f2(aMag)} m/s²，方向沿斜面向下。摩擦力<b>沿斜面向上</b>。</> };
      if (f < 0.05) return { mood: 'wow', text: <>正好平衡：{cmp} = mg·sinθ = {f1(along)} N，两个力互相抵消，摩擦力为 0。再把推力加大一点，摩擦力就要反过来沿斜面向下了。</> };
      if (fSign > 0) return { mood: 'think', text: <>{cmp} 小于 mg·sinθ = {f1(along)} N，物块仍有下滑的趋势，所以摩擦力<b>沿斜面向上</b>，大小 = {f1(along)} − {f1(Fpar)} = {f1(f)} N。推力越大，这个摩擦力越小，直到 0。{press}</> };
      return { mood: 'think', text: <>{cmp} 大于 mg·sinθ = {f1(along)} N，物块有上滑的趋势，所以摩擦力<b>沿斜面向下</b>，大小 = {f1(Fpar)} − {f1(along)} = {f1(f)} N。推力再大，摩擦力也变大，到 μN = {f1(fMax)} N 时物块开始上滑。{press}</> };
    }
    if (sm.at === -1 && dir === -1) return { mood: 'happy', text: <>物块滑到了斜面下端的挡板处。下滑时它受的是<b>滑动摩擦力</b> μmg·cosθ = {f1(fMax)} N，合力 {f1(Fnet)} N，a = g(sinθ − μcosθ) = {f2(G * (sinT - mu * cosT))} m/s²。点「放回顶端」，再把倾角调回临界角以内看看。</> };
    if (moving) return { mood: 'wow', text: <>过了临界角 {f1(critical)}°：mg·sinθ（{f1(along)} N）超过最大静摩擦（{f1(fMax)} N），物块加速下滑，a = g(sinθ − μcosθ) = {f2(aMag)} m/s²。摩擦力变成滑动摩擦 μN = {f1(fMax)} N，比刚才的静摩擦小。</> };
    if (nearCrit) return { mood: 'think', text: <>快到临界角了！mg·sinθ = {f1(along)} N，最大静摩擦 = {f1(fMax)} N，只差 {f2(fMax - along)} N。再加大 1° 试试。</> };
    if (touched === 'mass') return { mood: 'think', text: <>质量变了，所有力按同一比例变大或变小，但临界角 {f1(critical)}° 没变：tanθ = μ 里没有 m。倾角小于临界角时，物体再重也不会滑——这叫<b>自锁</b>。</> };
    if (touched === 'mu') return { mood: 'think', text: <>μ 越大，最大静摩擦越大，临界角越大：tanθ = μ = {f2(mu)}，θ = {f1(critical)}°。</> };
    if (touched === 'angle') return { mood: 'think', text: <>静止时摩擦力<b>不是</b> μN，而是正好等于 mg·sinθ = {f1(along)} N（静摩擦会「看情况」变大）。倾角越大它越大，直到碰到最大值 μmg·cosθ = {f1(fMax)} N。看右边紫线的左段。</> };
    return { mood: 'happy', text: <>物块静止在斜面上。点「分解演示」看重力 G 怎样分成沿斜面和垂直斜面两个分力，再拖动顶端的黄点（或点「慢慢抬起斜面」），看物块什么时候开始滑。</> };
  };
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
  const summary: Talk | null = allDone && !dpPlay && !lifting && !moving
    ? { mood: 'wow', text: <>结论：重力沿斜面分力 mg·sinθ、垂直斜面分力 mg·cosθ。倾角增大，静摩擦力跟着增大；到临界角 tanθ = μ 时物块下滑，摩擦力变成 μmg·cosθ 并随倾角减小，下滑加速度 a = g(sinθ − μcosθ)。加上外力后，摩擦力的方向由沿斜面方向的合力决定，可能反向。</> }
    : null;
  const talk = summary ?? guide();

  return (
    <ItemShell
      id="incline"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setDp(0); setDpPlay(false); setLifting(false); }} options={[['base', '只受重力'], ['push', '加外力']]} />
          {mode === 'push' && <Seg value={push} onChange={(v) => setPush(v)} options={[['along', '沿斜面向上推'], ['horiz', '水平向右推']]} />}
          <button type="button" className={`btn sm ${dp > 0 ? 'is-on sun' : 'sun'}`} onClick={toggleDecomp} disabled={moving}>{dpPlay ? '分解中…' : dp > 0 ? '收起分解' : '分解演示'}</button>
          <button type="button" className="btn sm" onClick={toggleLift}>{lifting ? '■ 停止抬起' : '▶ 慢慢抬起斜面'}</button>
          <button type="button" className="btn sm" onClick={release} disabled={sm.s === 0 || returning}>放回顶端</button>
          <Slider label="倾角 θ" value={Math.round(deg)} min={5} max={60} unit="°" onChange={setAngle} color="var(--sun)" />
          <Slider label="质量 m" value={m} min={0.5} max={2} step={0.5} unit="kg" onChange={(x) => { setM(x); setTouched('mass'); }} color="var(--pink)" />
          <Slider label="动摩擦因数 μ" value={mu} min={0.1} max={0.9} step={0.05} onChange={(x) => { setMu(x); setTouched('mu'); }} color="var(--grape)" format={(x) => x.toFixed(2)} />
          {mode === 'push' && <Slider label={`推力 F（${push === 'along' ? '沿斜面向上' : '水平向右'}）`} value={F} min={0} max={30} step={1} unit="N" onChange={(x) => { setF(x); setTouched('force'); }} color="var(--tomato)" />}
        </>
      }
      readout={
        <Readout items={mode === 'base' ? [
          ['沿斜面分力', `${f1(along)} N`],
          ['最大静摩擦', `${f1(fMax)} N`],
          ['临界角', `${f1(critical)}°`],
          ['加速度', moving ? `${f2(aMag)} m/s²（${aWord}）` : '0'],
        ] : [
          ['摩擦力 f', `${f1(f)} N（${f < 0.05 ? '为 0' : fSign > 0 ? '向上' : '向下'}）`],
          ['支持力 N', `${f1(N)} N`],
          ['合力', moving ? `${f1(Fnet)} N` : '0'],
          ['加速度', moving ? `${f2(aMag)} m/s²（${aWord}）` : '0'],
        ]} />
      }
      side={
        <Problem
          q="质量 1 kg 的物块放在倾角 37° 的固定斜面上，物块与斜面间的动摩擦因数 μ = 0.5，g 取 10 m/s²（sin37° = 0.6，cos37° = 0.8）。（1）沿斜面向上施加 F = 12 N 的推力，求物块的加速度大小；（2）若推力改为水平向右，要使物块恰好不沿斜面上滑，推力至少多大？"
          fields={[{ label: '（1）a', answer: 2, unit: 'm/s²' }, { label: '（2）F', answer: 20, unit: 'N' }]}
          hint="（1）支持力 N = mg·cosθ，滑动摩擦力 f = μN；沿斜面向上为正：F − mg·sinθ − f = ma。（2）水平推力要分解：沿斜面 F·cosθ，压紧斜面 F·sinθ，所以 N = mg·cosθ + F·sinθ；恰好不上滑时 F·cosθ − mg·sinθ = μN。"
          solution={<p>（1）N = 1 × 10 × 0.8 = 8 N，f = μN = 4 N；沿斜面：F − mg·sinθ − f = 12 − 6 − 4 = 2 N，所以 a = 2 ÷ 1 = <b>2 m/s²</b>，方向沿斜面向上。（2）N = 8 + 0.6F；恰好不上滑：F·cosθ − mg·sinθ = μN，即 0.8F − 6 = 0.5 × (8 + 0.6F) = 4 + 0.3F，解得 0.5F = 10，<b>F = 20 N</b>。在模型里把质量调到 1 kg、倾角 37°、μ = 0.5，选「水平向右推」，推力加到 20 N 就能看到物块刚好要上滑。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
