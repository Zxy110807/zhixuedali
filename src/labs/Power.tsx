import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

type Pt = [number, number];
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Part = 'lamp' | 'pair';
type Fault = 'none' | 'revA' | 'twoLow' | 'open' | 'short';
type Rec = { U: number; I: number; P: number; R: number; slot: 0 | 1 | 2 };
type PairMode = 'series' | 'parallel';
type PairJudge = { lamp: string | null; why: string | null };

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B';
const U0 = 4.5; // 电源：三节干电池串联
const RMAX = 50; // 滑动变阻器「50 Ω 1 A」
const UN = 2.5, IN = 0.3, PN = UN * IN; // 小灯泡的额定电压、额定电流、额定功率
const R0 = 2.5; // 灯丝不发光时的电阻
const K = (UN / IN - R0) / PN; // 灯丝电阻随功率（温度）增大的比例，Ω/W
const RV = 3000; // 电压表内阻
const RIN = 1; // 干电池的内阻（只在电源被短路时起作用）
const TARGETS = [2, 2.5, 3]; // 要测的三个电压
const R40 = (220 * 220) / 40, R100 = (220 * 220) / 100; // 220 V 40 W、220 V 100 W 灯的电阻（按灯丝电阻不变）

/** 灯丝电阻随温度升高而增大。用功率代表温度：R = R0 + K·P，而 P = U²/R，所以 R = (R0 + √(R0² + 4KU²)) / 2。 */
const rLamp = (u: number) => (R0 + Math.sqrt(R0 * R0 + 4 * K * u * u)) / 2;
type Cir = { I: number; Ul: number; Uv: number; P: number; Rl: number };
const OFF: Cir = { I: 0, Ul: 0, Uv: 0, P: 0, Rl: R0 };
/** 算出电路里的电流、灯泡两端电压和功率。 */
function solve(rp: number, fault: Fault, burnt: boolean, closed: boolean): Cir {
  if (!closed) return OFF;
  const R = fault === 'twoLow' ? RMAX : rp;
  if (burnt || fault === 'open') { // 灯泡断路：只有电压表（内阻 3 kΩ）里有极小的电流，它测到的接近电源电压
    const I = U0 / (RV + R);
    return { I, Ul: I * RV, Uv: I * RV, P: 0, Rl: Infinity };
  }
  if (fault === 'short') return { I: U0 / (RIN + R), Ul: 0, Uv: 0, P: 0, Rl: 0 }; // 灯泡被导线短路
  let lo = 0, hi = U0; // 二分法解 U + (U / R灯)·R = U0
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (m + (m / rLamp(m)) * R > U0) hi = m; else lo = m;
  }
  const Ul = (lo + hi) / 2, Rl = rLamp(Ul), I = Ul / Rl;
  return { I, Ul, Uv: Ul, P: Ul * I, Rl };
}
/** 分度值：电流表 0~0.6 A 是 0.02 A、0~3 A 是 0.1 A；电压表 0~3 V 是 0.1 V、0~15 V 是 0.5 V。 */
const divOf = (kind: 'A' | 'V', range: number) => (kind === 'A' ? (range === 0.6 ? 0.02 : 0.1) : range === 3 ? 0.1 : 0.5);
/** 读数：电流表 0.6 A 量程估读到 0.01 A、3 A 量程估读到 0.05 A；电压表估读到 0.1 V。 */
const stepOf = (kind: 'A' | 'V', range: number) => (kind === 'A' ? (range === 0.6 ? 0.01 : 0.05) : 0.1);
const readOf = (v: number, kind: 'A' | 'V', range: number) => Math.round(v / stepOf(kind, range)) * stepOf(kind, range);
const fA = (v: number) => v.toFixed(2), fV = (v: number) => v.toFixed(1), fP = (v: number) => v.toFixed(2);
const near = (u: number, t: number) => Math.abs(u - t) <= 0.06;
const brightWord = (b: number) => (b < 0.03 ? '不亮' : b < 0.3 ? '很暗' : b < 0.88 ? '较暗' : b <= 1.12 ? '正常' : b <= 1.45 ? '较亮' : '过亮');
const mix = (a: string, b: string, t: number) => {
  const k = clamp(t, 0, 1), p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
};
const pathLen = (pts: Pt[]) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
function along(pts: Pt[], d: number): Pt {
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const l = Math.hypot(x1 - x0, y1 - y0);
    if (d <= l) return [x0 + ((x1 - x0) * d) / l, y0 + ((y1 - y0) * d) / l];
    d -= l;
  }
  return pts[pts.length - 1];
}

// 电路图几何：电池正极在右，电流沿顺时针流动：上边 → 电流表 → 右边 → 变阻器 → 下边 → 小灯泡 → 回到负极
const XL = 40, XR = 440, YT = 56, YB = 250, YBAR = 168, YC = 214; // 四角、变阻器金属杆高度、线圈中线
const CB = 250, CA = 410; // 变阻器线圈左端（接入电路）、右端（空着）
const AX = 330, LX = 150, YV = 300; // 电流表圆心、小灯泡圆心、电压表所在高度
const spx = (rp: number) => CB + ((CA - CB) * rp) / RMAX; // 接入阻值 → 滑片横坐标
// 变阻器「一上一下」：金属杆右端接电路，线圈左端 CB 接电路；接入的是滑片到 CB 的那段线圈
const loop = (sx: number): Pt[] => [[118, YT], [XR, YT], [XR, YBAR], [sx, YBAR], [sx, YC], [CB, YC], [CB, YB], [XL, YB], [XL, YT], [60, YT]];
// 接成两个下接线柱：电流从 B 端流过整段线圈
const loopLow: Pt[] = [[118, YT], [XR, YT], [XR, YC], [CA, YC], [CB, YC], [CB, YB], [XL, YB], [XL, YT], [60, YT]];

/** 指针式电表：弧形刻度、两排量程数字、平滑摆动的指针，下面带一条读数放大镜。 */
function Meter({ x, y, kind, range, v, lid }: { x: number; y: number; kind: 'A' | 'V'; range: number; v: number; lid: string }) {
  const big = kind === 'A' ? 3 : 15, small = kind === 'A' ? 0.6 : 3;
  const cx = 80, cy = 112, r = 74;
  const ang = (frac: number) => ((-50 + frac * 100) * Math.PI) / 180; // 满偏 100°
  const frac = clamp(v / range, -0.1, 1.08);
  const a = ang(frac);
  const over = v > range * 1.001, back = v < -0.002;
  const div = divOf(kind, range), dp = div < 0.05 ? 2 : 1;
  const shown = back ? '反偏！' : over ? '超量程！' : `${readOf(v, kind, range).toFixed(dp)} ${kind}`;
  const vm = clamp(v, 0, range), k0 = Math.round(vm / div), Z = 26; // 放大镜：每格 26 px
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="160" height="160" rx="8" fill="#fff" stroke={INK} strokeWidth="3" />
      <path d={`M${cx + r * Math.sin(ang(0))} ${cy - r * Math.cos(ang(0))}A${r} ${r} 0 0 1 ${cx + r * Math.sin(ang(1))} ${cy - r * Math.cos(ang(1))}`} fill="none" stroke={INK} strokeWidth="2" />
      {Array.from({ length: 31 }, (_, i) => {
        const t = ang(i / 30), l = i % 10 === 0 ? 11 : i % 5 === 0 ? 8 : 5;
        return <line key={i} x1={cx + r * Math.sin(t)} y1={cy - r * Math.cos(t)} x2={cx + (r - l) * Math.sin(t)} y2={cy - (r - l) * Math.cos(t)} stroke={INK} strokeWidth={i % 10 === 0 ? 2 : 1} />;
      })}
      {[0, 1, 2, 3].map((i) => {
        const t = ang(i / 3);
        return (
          <g key={i}>
            <text x={cx + (r + 9) * Math.sin(t)} y={cy - (r + 9) * Math.cos(t) + 2} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight={range === big ? 700 : 400} fill={range === big ? INK : '#9A97A3'}>{fmt((big * i) / 3)}</text>
            <text x={cx + (r - 22) * Math.sin(t)} y={cy - (r - 22) * Math.cos(t) + 4} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight={range === small ? 700 : 400} fill={range === small ? INK : '#9A97A3'}>{fmt((small * i) / 3)}</text>
          </g>
        );
      })}
      <text x="14" y="26" fontSize="20" fontWeight="900">{kind}</text>
      <text x="150" y="22" fontSize="11" textAnchor="end" fill="#6B6874">量程 0~{range} {kind}</text>
      <line x1={cx} y1={cy} x2={cx + (r - 4) * Math.sin(a)} y2={cy - (r - 4) * Math.cos(a)} stroke={over || back ? RED : INK} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="6" fill={YELLOW} stroke={INK} strokeWidth="2" />
      <text x="10" y="150" fontSize="11" fill="#6B6874">分度值 {div} {kind}</text>
      <text x="150" y="150" fontSize="13" textAnchor="end" fontWeight="700" fill={over || back ? RED : INK}>{shown}</text>
      {/* 读数放大镜：把指针附近的刻度放大，红色竖线是指针 */}
      <g transform="translate(0 164)">
        <rect width="160" height="30" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <clipPath id={lid}><rect x="6" y="3" width="148" height="24" /></clipPath>
        <g clipPath={`url(#${lid})`}>
          <rect x="6" y="3" width="148" height="24" fill="#F4F1EA" />
          {Array.from({ length: 9 }, (_, i) => k0 + i - 4).map((k) => {
            const xx = 80 + (k * div - vm) * (Z / div), major = k % 5 === 0;
            return (
              <g key={k}>
                <line x1={xx} y1="3" x2={xx} y2={major ? 13 : 8} stroke={INK} strokeWidth={major ? 2 : 1.2} />
                {k >= 0 && <text x={xx} y="24" fontSize="10" textAnchor="middle" fontFamily="var(--num)" fontWeight={major ? 700 : 400} fill={major ? INK : '#6B6874'}>{(k * div).toFixed(dp)}</text>}
              </g>
            );
          })}
        </g>
        <path d="M80 3v13" stroke={RED} strokeWidth="2.5" />
      </g>
    </g>
  );
}

/** 小灯泡：b 是实际功率与额定功率之比，决定灯丝的亮度和光晕大小。 */
function Bulb({ x, y, r, b, rays, broken }: { x: number; y: number; r: number; b: number; rays: number[]; broken?: boolean }) {
  const k = clamp(b, 0, 2.2), lit = k > 0.02 && !broken;
  const core = broken ? '#E8E6EE' : lit ? mix('#F6B24A', '#FFF8D6', clamp(k, 0, 1)) : '#E8E6EE';
  return (
    <g transform={`translate(${x} ${y})`}>
      {lit && <circle r={r + 8 + 20 * Math.sqrt(k)} fill={YELLOW} opacity={0.14 + 0.18 * Math.min(1, k)} />}
      {lit && rays.map((d) => {
        const t = (d * Math.PI) / 180, r1 = r + 6, r2 = r + 10 + 9 * Math.min(1.6, k);
        return <line key={d} x1={r1 * Math.cos(t)} y1={r1 * Math.sin(t)} x2={r2 * Math.cos(t)} y2={r2 * Math.sin(t)} stroke={YELLOW} strokeWidth="3" strokeLinecap="round" />;
      })}
      <circle r={r} fill={core} stroke={INK} strokeWidth="3" />
      <g transform={`scale(${r / 20})`}>
        <path d="M-8 6V14M8 6V14" stroke={INK} strokeWidth="2" />
        {broken
          ? <path d="M-8 6q2 -8 5 -4M8 6q-2 -8 -5 -4" fill="none" stroke={RED} strokeWidth="2.5" strokeLinecap="round" />
          : <path d="M-8 6q4 -10 8 0q4 -10 8 0" fill="none" stroke={lit ? '#B0461E' : INK} strokeWidth="2.5" strokeLinecap="round" />}
      </g>
    </g>
  );
}
const RAYS4 = [45, 135, 225, 315], RAYS8 = [0, 45, 90, 135, 180, 225, 270, 315];
const WHY: [string, string][] = [['I2R', '电流相同，电阻大的功率大'], ['U2R', '电压相同，电阻小的功率大'], ['rated', '额定功率大的更亮']];
const pair = (mode: PairMode, on: boolean) => {
  if (!on) return { I: 0, I40: 0, I100: 0, U40: 0, U100: 0, P40: 0, P100: 0 };
  if (mode === 'parallel') return { I: 220 / R40 + 220 / R100, I40: 220 / R40, I100: 220 / R100, U40: 220, U100: 220, P40: 40, P100: 100 };
  const I = 220 / (R40 + R100);
  return { I, I40: I, I100: I, U40: I * R40, U100: I * R100, P40: I * I * R40, P100: I * I * R100 };
};

export default function Power() {
  const svg = useRef<SVGSVGElement>(null);
  const [part, setPart] = useState<Part>('lamp');
  // —— 实验一：测小灯泡的电功率 ——
  const [rp, setRp] = useState(20); // 一开始滑片不在最大处，让学生自己发现
  const [closed, setClosed] = useState(false);
  const [rangeA, setRangeA] = useState(0.6);
  const [rangeV, setRangeV] = useState(3);
  const [fault, setFault] = useState<Fault>('none');
  const [burnt, setBurnt] = useState(false); // 电压过高把灯丝烧断了
  const [log, setLog] = useState<Rec[]>([]);
  const [safe, setSafe] = useState(false); // 曾经按「滑片在最大处」的正确步骤闭合过开关
  const [avg, setAvg] = useState(false);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const nA = useRef({ x: 0, v: 0 }), nV = useRef({ x: 0, v: 0 });
  const [phase, setPhase] = useState(0);
  const hot = useRef(0);
  // —— 实验二：两盏灯的串联与并联 ——
  const [pm, setPm] = useState<PairMode>('series');
  const [pc, setPc] = useState(false);
  const [judge, setJudge] = useState<PairJudge>({ lamp: null, why: null });
  const [got, setGot] = useState<Record<PairMode, boolean>>({ series: false, parallel: false });
  const { tasks, complete } = useTasks('power', [
    '把滑片移到阻值最大处再闭合开关，调到额定电压 2.5 V 测出额定功率',
    '测出低于、等于、高于额定电压（2.0、2.5、3.0 V）三组数据，比较亮度',
    '实验二：串联、并联各判断一次哪盏灯更亮，并选出理由',
    '算出练一练里的答案',
  ]);

  const c = solve(rp, fault, burnt, closed);
  const open = burnt || fault === 'open';
  const vA = fault === 'revA' ? -c.I : c.I;
  const readA = readOf(nA.current.x, 'A', rangeA);
  const readV = readOf(nV.current.x, 'V', rangeV);
  const settled = Math.abs(nA.current.x - vA) < 0.003 && Math.abs(nV.current.x - c.Uv) < 0.01 && Math.abs(nA.current.v) < 0.02 && Math.abs(nV.current.v) < 0.05;
  const over = c.I > rangeA || c.Uv > rangeV;
  const bright = c.P / PN;
  const slots = [0, 1, 2].map((s) => [...log].reverse().find((r) => r.slot === s));
  const all3 = slots.every((r): r is Rec => !!r && near(r.U, TARGETS[r.slot]));
  const p = pair(pm, pc);
  const rightLamp = pm === 'series' ? '40' : '100';
  const rightWhy = pm === 'series' ? 'I2R' : 'U2R';

  useRaf(part === 'lamp' && (closed || !settled), (dt) => {
    for (const [n, t] of [[nA.current, vA], [nV.current, c.Uv]] as const) {
      for (let i = 0; i < 4; i++) {
        n.v += (70 * (t - n.x) - 10 * n.v) * (dt / 4);
        n.x += n.v * (dt / 4);
      }
    }
    setPhase((k) => (k + dt * Math.min(c.I, 1) * 260) % 10000);
    // 实际电压超过额定电压的 1.2 倍太多，灯丝很快就会烧断
    if (closed && !burnt && c.Ul > UN * 1.32) {
      hot.current += dt;
      if (hot.current > 1.2) {
        setBurnt(true);
        sfx.zap();
        setNote({ text: <>啪！灯泡两端 {fV(c.Ul)} V 太高，<b>灯丝烧断了</b>。现在电流表几乎无示数、电压表接近电源电压，和「灯泡断路」一样。点「换灯泡」，并记住：闭合开关前滑片要在阻值最大处，调电压时不要超过额定电压的 1.2 倍（3.0 V）。</>, mood: 'oops' });
      }
    } else hot.current = Math.max(0, hot.current - dt);
  });

  const say = (text: React.ReactNode, mood: Mood) => setNote({ text, mood });

  const toggleSwitch = () => {
    sfx.tap();
    if (closed) { setClosed(false); setNote(null); return; }
    setClosed(true);
    if (open) return; // 灯泡断路时滑片在哪里都一样，交给下面的讲解
    if (fault === 'twoLow') { say('开关闭合。变阻器接成了两个下接线柱，整段 50 Ω 线圈都在电路里，所以闭合时电流很小。试试移动滑片，看它还起不起作用。', 'think'); return; }
    if (rp >= RMAX - 0.01) {
      setSafe(true);
      if (slots[1] && near(slots[1].U, 2.5)) complete(0);
      const n = solve(RMAX, 'none', false, true);
      say(<>开关闭合，滑片在阻值最大处（{RMAX} Ω），电流最小：I ≈ {fA(n.I)} A，灯泡两端只有 {fV(n.Ul)} V，电表不会被冲坏。现在慢慢移动滑片，把电压表调到 2.5 V。</>, 'happy');
    } else {
      sfx.fail();
      say(<>注意！闭合开关前滑片没有放在阻值最大处，现在变阻器只接入 {fmt(rp, 2)} Ω，电流一下子就有 {fA(c.I)} A，灯泡两端 {fV(c.Ul)} V。实际实验中可能烧坏电表和灯泡。先断开开关，把滑片移到最右端（{RMAX} Ω）再闭合。</>, 'oops');
    }
  };
  const moveSlider = (v: number) => { setRp(v); setNote(null); };
  const grab = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      moveSlider(Math.round(clamp(((q.x - CB) / (CA - CB)) * RMAX, 0, RMAX) * 20) / 20);
    });
  };
  const pickFault = (f: Fault) => {
    if (f === fault) return;
    setFault(f);
    setNote(null);
    if (closed) { // 连接电路时开关必须断开
      setClosed(false);
      sfx.fail();
      say('改接电路时开关必须断开！已经帮你把开关断开了，接好后再闭合。', 'oops');
    }
  };
  const swapLamp = () => {
    sfx.pop();
    setBurnt(false);
    setClosed(false);
    setRp(RMAX);
    say('换上了一只新的小灯泡（额定电压 2.5 V）。滑片已经放回阻值最大处，闭合开关继续实验。', 'happy');
  };

  const record = () => {
    if (!closed) { say('开关还断开着，电路中没有电流。先闭合开关。', 'think'); return; }
    if (fault === 'revA') { sfx.fail(); say('电流表的正负接线柱接反了，指针向左反偏，读不出数，还可能把指针打弯。把电流表的两根导线对调过来再测。', 'oops'); return; }
    if (open) { sfx.fail(); say(<>灯泡断路了：灯不亮，电流表几乎没有示数，电压表却显示接近电源电压的 {fV(c.Uv)} V。这组数据不能用，先把电路修好。</>, 'oops'); return; }
    if (fault === 'short') { sfx.fail(); say(<>灯泡被导线短路了：电流从导线绕过去，灯不亮，电压表示数为 0，电流表却有示数（{fA(c.I)} A）。这组数据不能用。</>, 'oops'); return; }
    if (fault === 'twoLow') { sfx.fail(); say(<>变阻器接成了两个下接线柱，灯泡两端只有 {fV(c.Uv)} V、功率 {fP(c.P)} W，灯几乎不亮。这是错误接法下测到的数据，不能用。</>, 'oops'); return; }
    if (over) { sfx.fail(); say('有电表超过量程了，指针打到头，读不出准确值，还可能损坏电表。换大量程，或把滑片往阻值大的方向（右）移。', 'oops'); return; }
    if (!settled) { say('指针还在摆动，等它停稳再读数。', 'think'); return; }
    const U = readV, I = readA, P = Math.round(U * I * 100) / 100, R = U / I;
    const slot = (U < 2.25 ? 0 : U <= 2.75 ? 1 : 2) as 0 | 1 | 2;
    const all = [...log, { U, I, P, R, slot }];
    const sl = [0, 1, 2].map((s) => [...all].reverse().find((r) => r.slot === s));
    const small = (rangeA === 3 && readA < 0.6) || (rangeV === 15 && readV < 3);
    const tip = small ? '（这个量程太大，指针偏转小、读数误差大，换小量程更准。）' : '';
    setLog(all);
    setAvg(false);
    sfx.ding();
    if (U > 3.05) {
      sfx.fail();
      say(<>记下了：U = {fV(U)} V，I = {fA(I)} A，P = {fP(P)} W。但电压超过了额定电压的 1.2 倍（3.0 V），灯丝很容易烧断，实际实验不能这样测。</>, 'oops');
    } else if (slot === 1 && near(U, 2.5)) {
      if (safe) complete(0);
      say(<>电压表正好指在额定电压 <b>2.5 V</b>：I = {fA(I)} A，P = UI = 2.5 × {fA(I)} = <b>{fP(P)} W</b>，这就是小灯泡的<b>额定功率</b>，灯正常发光。{tip}</>, 'wow');
    } else {
      say(<>记下第{['①', '②', '③'][slot]}组（{['低于', '等于', '高于'][slot]}额定电压）：U = {fV(U)} V，I = {fA(I)} A，P = UI = {fP(P)} W，灯丝电阻 U/I = {fmt(R, 2)} Ω，灯{brightWord(P / PN)}。{tip}再移动滑片，把电压表调到 {TARGETS.filter((t) => !sl.some((r) => r && r.slot === TARGETS.indexOf(t) && near(r.U, t))).join(' V、') || '别的电压'} 测下一组。</>, 'happy');
    }
    if (sl.every((r): r is Rec => !!r && near(r.U, TARGETS[r.slot]))) {
      complete(1);
      say(<>三组数据齐了：电压 {sl.map((r) => fV(r.U)).join(' → ')} V，功率 {sl.map((r) => fP(r.P)).join(' → ')} W，灯越来越亮——<b>亮度由实际功率决定</b>。灯丝电阻 U/I 也从 {fmt(sl[0].R, 1)} Ω 增大到 {fmt(sl[2].R, 1)} Ω：电压越高，灯丝越热，电阻越大。{safe ? '' : '（闭合开关前滑片没放在最大处，第 1 个任务还要重做。）'}注意：这三组功率<b>不能求平均值</b>。</>, 'wow');
    }
  };
  /** 故意做一次「求平均功率」，看它为什么错。 */
  const showAvg = () => {
    if (!slots.every(Boolean)) { say('先把 2.0 V、2.5 V、3.0 V 三组数据都测出来，再来想「平均功率」。', 'think'); return; }
    sfx.fail();
    setAvg(true);
    const ps = slots.map((r) => r!.P), mean = (ps[0] + ps[1] + ps[2]) / 3;
    const i1 = Math.round(1 / rLamp(1) / 0.01) * 0.01, p1 = Math.round(i1 * 100) / 100; // 反例：1.0 V 那一组
    say(<>三组功率的平均值是 ({ps.map(fP).join(' + ')}) ÷ 3 ≈ {fP(mean)} W，<b>但它不是额定功率</b>！三组数据是在 2.0 V、2.5 V、3.0 V 三种不同电压下测的，灯泡的工作状态不同，功率本来就不一样，平均起来没有意义。额定功率只能用额定电压那一组：2.5 V × {fA(slots[1]!.I)} A = {fP(ps[1])} W。这次平均值恰好约等于 {fP(mean)} W 只是巧合：换成 1.0 V、2.5 V、3.0 V，平均值就是 {fP((p1 + ps[1] + ps[2]) / 3)} W。</>, 'oops');
  };
  // ---------- 实验一：电路图 ----------
  const sx = spx(rp);
  const twoLow = fault === 'twoLow';
  const pts = twoLow ? loopLow : loop(sx);
  const len = pathLen(pts);
  const dots = closed && c.I > 0.01 ? Array.from({ length: Math.floor(len / 34) }, (_, i) => along(pts, (i * 34 + phase) % len)) : [];
  const wire = { fill: 'none', stroke: INK, strokeWidth: 3, strokeLinejoin: 'round' as const };
  const term = (x: number, y: number, t: '+' | '-', dx = 0, dy = -14) => (
    <g><circle cx={x} cy={y} r="3.5" fill="#fff" stroke={INK} strokeWidth="2" /><text x={x + dx} y={y + dy} fontSize="13" textAnchor="middle" fontWeight="900" fill={t === '+' ? RED : INK}>{t}</text></g>
  );
  const coil = Array.from({ length: 17 }, (_, i) => CB + i * ((CA - CB) / 16));
  const rev = fault === 'revA';
  const circuit = (
    <g>
      {/* 主回路导线（开关、电池、电表、小灯泡处留缺口） */}
      <path d={`M60 ${YT}H62M116 ${YT}H160M210 ${YT}H${AX - 18}M${AX + 18} ${YT}H${XR}V${twoLow ? YC : YBAR}H${CA + 8}`} {...wire} />
      <path d={`M${CB} ${YC + 12}V${YB}H180M120 ${YB}H${XL}V${YT}H60`} {...wire} />
      {/* 电流方向：沿导线流动的小圆点（画在元件下面），电流越大流得越快 */}
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" fill={YELLOW} stroke={INK} strokeWidth="1.5" />)}
      {/* 电池组：三节干电池串联，长线是正极，正极在右边 */}
      {[62, 82, 102].map((x) => <g key={x}><line x1={x} y1={YT - 8} x2={x} y2={YT + 8} stroke={INK} strokeWidth="5" /><line x1={x + 14} y1={YT - 20} x2={x + 14} y2={YT + 20} stroke={INK} strokeWidth="3" /></g>)}
      <text x="90" y={YT - 26} fontSize="13" textAnchor="middle" fontWeight="700">电源 {U0} V（3 节干电池）</text>
      <text x="124" y={YT + 34} fontSize="13" textAnchor="middle" fill={RED} fontWeight="900">+</text><text x="54" y={YT + 34} fontSize="13" textAnchor="middle" fontWeight="900">−</text>
      {/* 开关：连接电路时必须断开 */}
      <g className="handle" onClick={toggleSwitch}>
        <rect x="150" y={YT - 44} width="70" height="62" fill="transparent" />
        <circle cx="160" cy={YT} r="4" fill={INK} /><circle cx="210" cy={YT} r="4" fill={INK} />
        <line x1="160" y1={YT} x2={closed ? 210 : 203} y2={closed ? YT : YT - 26} stroke={closed ? GREEN : RED} strokeWidth="4.5" strokeLinecap="round" />
        <text x="185" y={YT + 22} fontSize="12" textAnchor="middle" fill="#6B6874">开关 S（点我）</text>
        {!closed && !safe && <circle cx="185" cy={YT - 8} r="20" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      </g>
      {/* 电流表：串联在电路里，电流从「+」接线柱流入 */}
      <circle cx={AX} cy={YT} r="18" fill="#fff" stroke={rev ? RED : INK} strokeWidth="3" />
      <text x={AX} y={YT + 6} fontSize="17" textAnchor="middle" fontWeight="900">A</text>
      {term(AX - 18, YT, rev ? '-' : '+', -8)}{term(AX + 18, YT, rev ? '+' : '-', 8)}
      {rev && <text x={AX} y={YT - 26} fontSize="12" textAnchor="middle" fill={RED} fontWeight="700">正负接线柱接反</text>}
      {/* 小灯泡 */}
      <Bulb x={LX} y={YB} r={20} b={bright} rays={RAYS4} broken={open} />
      <text x="112" y={YB + 20} fontSize="12" textAnchor="end" fill="#6B6874">小灯泡 {UN} V</text>
      {open && <text x={LX} y={YB - 30} fontSize="12" textAnchor="middle" fill={RED} fontWeight="700">灯丝断了</text>}
      {fault === 'short' && <g><path d={`M120 ${YB}q30 -34 60 0`} fill="none" stroke={RED} strokeWidth="3" strokeLinecap="round" /><text x={LX} y={YB - 30} fontSize="12" textAnchor="middle" fill={RED} fontWeight="700">短路导线</text></g>}
      {/* 电压表：并联在小灯泡两端 */}
      <path d={`M120 ${YB}V${YV}H${LX - 18}M180 ${YB}V${YV}H${LX + 18}`} {...wire} strokeWidth={2.5} />
      <circle cx={LX} cy={YV} r="18" fill="#fff" stroke={INK} strokeWidth="3" />
      <text x={LX} y={YV + 6} fontSize="17" textAnchor="middle" fontWeight="900">V</text>
      {term(LX - 18, YV, '-', -8, 22)}{term(LX + 18, YV, '+', 8, 22)}
      {/* 滑动变阻器：上面金属杆，下面线圈，滑片 P 可拖 */}
      <rect x={CB - 6} y={YC - 12} width={CA - CB + 12} height="24" rx="4" fill="#E9E2D4" stroke={INK} strokeWidth="2.5" />
      {coil.map((x, i) => <line key={i} x1={x} y1={YC - 12} x2={x} y2={YC + 12} stroke="#B07A3C" strokeWidth="2" />)}
      <rect x={CB - 6} y={YC - 12} width={twoLow ? CA - CB + 12 : Math.max(0, sx - CB + 6)} height="24" rx="4" fill={ORANGE} opacity="0.22" />
      <line x1={CB - 6} y1={YBAR} x2={twoLow ? CA : CA + 8} y2={YBAR} stroke="#6B6874" strokeWidth="5" strokeLinecap="round" />
      <circle cx={CB} cy={YC + 12} r="4" fill={INK} />
      <text x={CB - 12} y={YC + 4} fontSize="12" textAnchor="end">A端</text>
      <text x={CA + 12} y={twoLow ? YC - 18 : YC + 4} fontSize="12">B端</text>
      <text x={(CB + CA) / 2} y={YC + 30} fontSize="12" textAnchor="middle" fill={twoLow ? RED : '#B0461E'} fontWeight="700">
        {twoLow ? `整段线圈 ${RMAX} Ω 都接入电路，滑片不起作用` : `接入电路 R滑 = ${fmt(rp, 2)} Ω（橙色那段线圈）`}
      </text>
      <g className="handle" onPointerDown={grab}>
        <rect x={sx - 22} y={YBAR - 22} width="44" height={YC - YBAR + 34} fill="transparent" />
        <path d={`M${sx - 9} ${YBAR - 6}h18v${YC - YBAR - 6}l-9 12l-9 -12z`} fill={BLUE} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <text x={sx} y={YBAR - 12} fontSize="13" textAnchor="middle" fontWeight="900">P</text>
        {!closed && rp < RMAX && !safe && <circle cx={sx} cy={(YBAR + YC) / 2} r="22" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      </g>
      {closed && c.I > 0.01 && <g fill={BLUE}><path d={`M${XR - 6} ${(YT + YBAR) / 2 - 6}l6 12l6 -12z`} /><text x={XR + 10} y={(YT + YBAR) / 2 + 4} fontSize="13" fill={BLUE} fontWeight="700">I</text></g>}
    </g>
  );

  // ---------- 实验一：深色数据卡（灯泡特写 + P = UI） ----------
  const back = closed && rev;
  const uShow = c.Uv > rangeV ? rangeV : readV;
  const iShow = c.I > rangeA ? rangeA : readA;
  const hudP = Math.round(uShow * iShow * 100) / 100;
  const status = !closed
    ? rp >= RMAX - 0.01 ? '开关已断开 ✔ · 滑片在最大处 ✔' : '开关已断开 ✔ · 滑片未到最大处 ✗'
    : rev ? '电流表接反 · 指针反偏'
      : open ? '灯泡断路 · 电压表接近电源电压'
        : fault === 'short' ? '灯泡短路 · 灯不亮'
          : twoLow ? '变阻器接成两个下接线柱'
            : over ? '电表超过量程！'
              : c.Ul > UN * 1.2 + 0.02 ? '电压超过额定电压的 1.2 倍！'
                : `亮度：${brightWord(bright)}`;
  const badState = closed && (rev || open || fault !== 'none' || over || c.Ul > UN * 1.2 + 0.02);
  const hud = (
    <g transform="translate(474 208)">
      <clipPath id="power-hud"><rect width="332" height="114" rx="6" /></clipPath>
      <rect width="332" height="114" rx="6" fill={INK} />
      <g clipPath="url(#power-hud)"><Bulb x={58} y={50} r={24} b={bright} rays={RAYS8} broken={open} /></g>
      <text x="58" y="104" fontSize="11" textAnchor="middle" fill="#fff">{open ? '灯丝断了' : brightWord(bright)}</text>
      <text x="122" y="20" fontSize="11" fill="#fff" opacity="0.7">实际功率 P实 = U × I</text>
      <text x="122" y="42" fontSize="15" fill="#fff" fontFamily="var(--num)">{fV(uShow)} V × {back ? '—' : fA(iShow)} A</text>
      <text x="122" y="68" fontSize="22" fontWeight="700" fill={YELLOW} fontFamily="var(--num)">= {back ? '—' : fP(hudP)} W</text>
      <text x="122" y="87" fontSize="12" fill="#7FE0B5">灯丝电阻 R = U/I = {closed && !open && !back && iShow > 0.005 ? `${fmt(uShow / iShow, 2)} Ω` : '—'}</text>
      <text x="122" y="105" fontSize="11" fill={badState ? '#FF8A80' : !closed && rp < RMAX - 0.01 ? YELLOW : '#7FE0B5'}>{status}</text>
    </g>
  );

  // ---------- 实验一：记录表 ----------
  const TB = { x: 14, y: 330, w: 330, h: 122 };
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 17} fontSize="12" fontWeight="700">记录表 · 额定电压 {UN} V（①低于 ②等于 ③高于）</text>
      {['次数', 'U/V', 'I/A', 'P/W', 'U/I (Ω)', '亮度'].map((h, i) => <text key={i} x={TB.x + 12 + [0, 52, 104, 156, 204, 264][i]} y={TB.y + 36} fontSize="12" fill="#6B6874">{h}</text>)}
      <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 42} y2={TB.y + 42} stroke={INK} strokeOpacity="0.3" />
      {[0, 1, 2].map((s) => {
        const r = slots[s], y = TB.y + 59 + s * 18;
        if (!r) return <g key={s} fontSize="12" fill="#9A97A3"><text x={TB.x + 12} y={y}>{['①', '②', '③'][s]}</text><text x={TB.x + 52} y={y}>—</text><text x={TB.x + 264} y={y}>未记录</text></g>;
        const hot = r.U > 3.05;
        return (
          <g key={s} fontSize="13" fontFamily="var(--num)">
            <text x={TB.x + 12} y={y} fontFamily="inherit">{['①', '②', '③'][s]}</text>
            <text x={TB.x + 52} y={y} fill={hot ? RED : INK} fontWeight={s === 1 ? 700 : 400}>{fV(r.U)}</text>
            <text x={TB.x + 104} y={y}>{fA(r.I)}</text>
            <text x={TB.x + 156} y={y} fontWeight="700">{fP(r.P)}</text>
            <text x={TB.x + 204} y={y}>{fmt(r.R, 1)}</text>
            <text x={TB.x + 264} y={y} fontFamily="inherit" fontSize="12" fill={hot ? RED : INK}>{hot ? '过压' : brightWord(r.P / PN)}</text>
          </g>
        );
      })}
      {avg && slots.every(Boolean) && (
        <g>
          <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 100} y2={TB.y + 100} stroke={INK} strokeOpacity="0.3" />
          <text x={TB.x + 12} y={TB.y + 115} fontSize="12" fill={RED} fontWeight="700">三组平均 ≈ {fP((slots[0]!.P + slots[1]!.P + slots[2]!.P) / 3)} W  ✗ 不能求平均值</text>
        </g>
      )}
    </g>
  );

  // ---------- 实验一：I-U 图像（由记录的数据描点） ----------
  const GR = { x: 354, y: 330, w: 452, h: 122 };
  const gl = GR.x + 40, gr = GR.x + GR.w - 16, gt = GR.y + 28, gb = GR.y + GR.h - 22;
  const xMax = 3.5, yMax = 0.4;
  const gxv = (v: number) => gl + (v / xMax) * (gr - gl);
  const gyv = (v: number) => gb - (Math.min(v, yMax) / yMax) * (gb - gt);
  const curve = Array.from({ length: 36 }, (_, i) => (i * xMax) / 35).map((u, i) => `${i ? 'L' : 'M'}${gxv(u).toFixed(1)} ${gyv(u / rLamp(u)).toFixed(1)}`).join('');
  const ref = slots[1]; // 拿额定电压那一组的电阻画一条「电阻不变」的参考直线
  const plot = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">I-U 图像</text>
      <text x={gr} y={GR.y + 17} fontSize="12" textAnchor="end" fill="#6B6874">纵轴 I/A · 横轴 U/V</text>
      <path d={`M${gl} ${gt}V${gb}H${gr}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 0.1, 0.2, 0.3, 0.4].map((v) => <g key={v}><line x1={gl} x2={gr} y1={gyv(v)} y2={gyv(v)} stroke={INK} strokeOpacity="0.1" /><text x={gl - 5} y={gyv(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v.toFixed(1)}</text></g>)}
      {[0, 1, 2, 3].map((v) => <text key={v} x={gxv(v)} y={gb + 14} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>)}
      {ref && <line x1={gxv(0)} y1={gyv(0)} x2={gxv(Math.min(xMax, yMax * ref.U / ref.I))} y2={gyv(Math.min(yMax, (xMax * ref.I) / ref.U))} stroke="#9A97A3" strokeWidth="2" strokeDasharray="5 3" />}
      {log.length >= 3 && <path d={curve} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
      {log.slice(-12).map((r, i) => <circle key={i} cx={gxv(r.U)} cy={gyv(r.I)} r="4.5" fill={ORANGE} stroke={INK} strokeWidth="1.5" />)}
      {ref && <text x={gxv(2.5) - 8} y={gyv(0.3) - 9} fontSize="12" textAnchor="end" fill={BLUE} fontWeight="700">额定：{fV(ref.U)} V，{fA(ref.I)} A</text>}
      {all3 && <text x={gr - 4} y={gyv(0.315) + 17} fontSize="12" textAnchor="end" fill={BLUE} fontWeight="700">曲线向电压轴弯曲</text>}
      <line x1={gr - 128} y1={gb - 30} x2={gr - 104} y2={gb - 30} stroke={BLUE} strokeWidth="2.5" />
      <text x={gr - 98} y={gb - 26} fontSize="12" fill="#6B6874">灯丝（描点连线）</text>
      <line x1={gr - 128} y1={gb - 14} x2={gr - 104} y2={gb - 14} stroke="#9A97A3" strokeWidth="2" strokeDasharray="5 3" />
      <text x={gr - 98} y={gb - 10} fontSize="12" fill="#6B6874">假设电阻不变</text>
    </g>
  );
  const lampGuide = (): { text: React.ReactNode; mood: Mood } => {
    if (!closed) {
      if (rev) return { text: '电流表的正负接线柱接反了：电流会从「−」接线柱流入。闭合开关看看指针会怎样。', mood: 'think' };
      if (twoLow) return { text: `滑动变阻器接成了两个下接线柱：电流要流过整段 ${RMAX} Ω 的线圈，滑片怎么移都改变不了电阻。闭合开关看看。`, mood: 'think' };
      if (open) return { text: burnt ? '灯丝烧断了，灯泡是断路的。点「换灯泡」换一只新的。' : '灯泡是断路的（灯丝断了）。闭合开关，看看电流表和电压表各显示什么。', mood: 'think' };
      if (fault === 'short') return { text: '灯泡两端被一根导线直接连起来了（短路）。闭合开关，看看灯还亮不亮、电流表有没有示数。', mood: 'think' };
      if (rp < RMAX - 0.01) return { text: <>这一课要测出小灯泡的<b>额定功率</b>：把电压表调到额定电压 2.5 V，读出电流，P = UI。电路已经连好：电流表串联，电压表并联在灯泡两端。<b>闭合开关前</b>，先把滑片 P 拖到阻值最大的一端（最右，{RMAX} Ω），保护电路。</>, mood: 'happy' };
      return { text: '滑片已在阻值最大处。现在点开关 S，闭合电路。', mood: 'happy' };
    }
    if (rev) return { text: '电流表指针向左<b>反偏</b>了：电流从「−」接线柱流入。读不出数，还可能把指针打弯。断开开关，把电流表的两根导线对调。', mood: 'oops' };
    if (open) return { text: <>灯泡断路：电流表几乎没有示数（{fA(c.I)} A），电压表却显示 <b>{fV(c.Uv)} V</b>，接近电源电压 {U0} V——{rangeV === 3 ? '已经超过 0~3 V 量程，换到 0~15 V 量程才能读出来。' : '因为电压表串联在电路里，测到的是电源电压。'}灯不亮，这组数据不能用。</>, mood: 'oops' };
    if (fault === 'short') return { text: <>灯泡短路：电流从导线绕过去，灯不亮，电压表示数为 0，电流表却有示数（{fA(c.I)} A）。{c.I > rangeA ? '电流已经超过电流表量程！' : ''}把短路导线拆掉再测。</>, mood: 'oops' };
    if (twoLow) return { text: <>滑动变阻器接成了两个下接线柱：整段 {RMAX} Ω 线圈都接在电路里，滑片怎么移都没用。电流只有 {fA(c.I)} A，灯泡两端只有 {fV(c.Ul)} V、功率 {fP(c.P)} W，灯几乎不亮。正确接法是「一上一下」。</>, mood: 'oops' };
    if (over) return { text: <>指针打到头了！{c.I > rangeA ? `电流 ${fA(c.I)} A 超过了电流表 0~${rangeA} A 的量程` : `电压 ${fV(c.Uv)} V 超过了电压表 0~${rangeV} V 的量程`}。换大量程，或把滑片往阻值大的方向（右）移。</>, mood: 'oops' };
    if (c.Ul > UN * 1.2 + 0.02) return { text: <>小心！灯泡两端 {fV(c.Ul)} V 已经超过额定电压的 1.2 倍（3.0 V），功率 {fP(c.P)} W，灯丝很快会烧断。快把滑片往阻值大的方向（右）移！</>, mood: 'oops' };
    if (all3) return { text: <>三组数据都测好了：{slots.map((r) => `${fV(r.U)} V、${fP(r.P)} W`).join(' → ')}。拖动滑片还能继续观察；用下方的开关可以切换到实验二。</>, mood: 'wow' };
    return { text: <>拖动滑片 P：向左移，接入的电阻变小，电流变大，灯泡两端电压也变大。现在 U = {fV(uShow)} V，I = {fA(iShow)} A，P = {fP(hudP)} W，灯{brightWord(bright)}。{settled ? '停稳后点「读数并记录」。' : '指针还在摆动……'}要测的三个电压是 2.0 V、2.5 V、3.0 V。</>, mood: 'think' };
  };

  // ---------- 实验二：两盏灯的串联与并联 ----------
  const switchPair = (m: PairMode) => { setPm(m); setJudge({ lamp: null, why: null }); setNote(null); };
  const togglePair = () => { sfx.tap(); setPc(!pc); setJudge({ lamp: null, why: null }); setNote(null); };
  const pickLamp = (v: string) => {
    if (!pc) { say('开关还断开着，两盏灯都不亮。先闭合开关。', 'think'); return; }
    if (v !== rightLamp) {
      sfx.fail();
      setJudge({ lamp: null, why: null });
      say(<>再看看：{pm === 'series' ? '串联' : '并联'}时两盏灯{pm === 'series' ? '电流相同' : '电压相同'}，但电阻不同——40 W 灯 {R40} Ω，100 W 灯 {R100} Ω。{pm === 'series' ? 'P = I²R' : 'P = U²/R'}，谁的实际功率大？</>, 'oops');
      return;
    }
    sfx.ding();
    setJudge({ lamp: v, why: null });
    say(<>对了，<b>{v} W 灯更亮</b>。再想一想为什么：{pm === 'series' ? '串联时两灯电流相同' : '并联时两灯电压相同'}，该用哪个公式比较功率？</>, 'happy');
  };
  const pickWhy = (v: string) => {
    if (!pc) { say('开关还断开着，两盏灯都不亮。先闭合开关。', 'think'); return; }
    if (!judge.lamp) { say('先判断哪盏灯更亮，再选理由。', 'think'); return; }
    if (v !== rightWhy) {
      sfx.fail();
      setJudge({ lamp: judge.lamp, why: null });
      say(v === 'rated'
        ? <>「额定功率大的更亮」是错的：灯的亮度由<b>实际功率</b>决定。这里 {rightLamp} W 灯的实际功率是 {fmt(rightLamp === '40' ? p.P40 : p.P100, 1)} W，{rightLamp === '40' ? '100' : '40'} W 灯只有 {fmt(rightLamp === '40' ? p.P100 : p.P40, 1)} W。</>
        : <>理由不对：{pm === 'series' ? '串联时两灯电流相同，应该用 P = I²R 比较：电阻大的功率大。' : '并联时两灯电压相同，应该用 P = U²/R 比较：电阻小的功率大。'}</>, 'oops');
      return;
    }
    sfx.success();
    const next = { ...got, [pm]: true };
    const both = next.series && next.parallel;
    setGot(next);
    setJudge({ lamp: judge.lamp, why: v });
    if (both) complete(2);
    say(<>{pm === 'series'
      ? <>串联时两灯电流相同（都是 {p.I.toFixed(3)} A），P = I²R：40 W 灯电阻 {R40} Ω 大，实际功率 {fmt(p.P40, 1)} W；100 W 灯电阻 {R100} Ω 小，实际功率只有 {fmt(p.P100, 1)} W。所以 <b>40 W 灯更亮</b>。</>
      : <>并联时两灯电压相同（都是 220 V），P = U²/R：100 W 灯电阻 {R100} Ω 小，实际功率 100 W；40 W 灯电阻 {R40} Ω 大，实际功率 40 W。所以 <b>100 W 灯更亮</b>。</>}
      {both ? ' 两种接法里更亮的灯不一样：<b>灯的亮度由实际功率决定</b>，额定功率大的灯不一定更亮。' : ` 再切到${pm === 'series' ? '并联' : '串联'}试试，看结论还一样吗。`}</>, 'wow');
  };

  const BX2 = 300, BY1 = 110, BY2 = 250;
  const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
  const sP = pair('series', true), pP = pair('parallel', true);
  const pairCircuit = (
    <g>
      {/* 导线：并联比串联多一段（蓝色），把两盏灯并排接在电源两端 */}
      <path d={`M56 136V70H112M168 70H200V${BY1}M200 ${BY2}V290H56V224`} {...wire} />
      <path d={`M200 ${BY1}H${BX2 - 30}M${BX2 + 30} ${BY1}H400V${BY2}H${BX2 + 30}M${BX2 - 30} ${BY2}H200`} {...wire} />
      {pm === 'parallel' && <path d={`M200 ${BY1}V${BY2}`} {...wire} stroke={BLUE} />}
      <rect x="36" y="136" width="40" height="88" rx="6" fill={ORANGE} stroke={INK} strokeWidth="3" />
      <text x="56" y="174" fontSize="14" textAnchor="middle" fill="#fff" fontWeight="700" fontFamily="var(--num)">220 V</text>
      <path d="M46 196q5 -8 10 0t10 0" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <text x="70" y="244" fontSize="12" fill="#6B6874">交流电源</text>
      <g className="handle" onClick={togglePair}>
        <rect x="106" y="30" width="68" height="62" fill="transparent" />
        <circle cx="112" cy="70" r="4" fill={INK} /><circle cx="168" cy="70" r="4" fill={INK} />
        <line x1="112" y1="70" x2={pc ? 168 : 161} y2={pc ? 70 : 44} stroke={pc ? GREEN : RED} strokeWidth="4.5" strokeLinecap="round" />
        <text x="140" y="92" fontSize="12" textAnchor="middle" fill="#6B6874">开关 S（点我）</text>
        {!pc && !got[pm] && <circle cx="140" cy="62" r="20" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      </g>
      <Bulb x={BX2} y={BY1} r={24} b={p.P40 / 40} rays={RAYS8} />
      <Bulb x={BX2} y={BY2} r={24} b={p.P100 / 100} rays={RAYS8} />
      <text x={BX2} y="72" fontSize="13" textAnchor="middle" fontWeight="700" {...halo}>L₁「220 V 40 W」</text>
      <text x={BX2} y="298" fontSize="13" textAnchor="middle" fontWeight="700" {...halo}>L₂「220 V 100 W」</text>
      <text x={BX2} y="154" fontSize="13" textAnchor="middle" fontWeight="700" fill={BLUE} {...halo}>{got[pm] ? `P₁ = ${fmt(p.P40, 1)} W` : 'P₁ = ？'}</text>
      <text x={BX2} y="216" fontSize="13" textAnchor="middle" fontWeight="700" fill={ORANGE} {...halo}>{got[pm] ? `P₂ = ${fmt(p.P100, 1)} W` : 'P₂ = ？'}</text>
      <text x="212" y="184" fontSize="12" fill={pm === 'parallel' ? BLUE : '#6B6874'} fontWeight="700">{pm === 'series' ? '串联：一条路，电流处处相等' : '并联：两条支路，电压都是 220 V'}</text>
    </g>
  );
  const pairCards = (
    <g>
      {/* 两盏灯的实时数据 */}
      <g transform="translate(424 10)">
        <rect width="382" height="170" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">{pm === 'series' ? `串联：电流处处相等（${pc ? p.I.toFixed(3) : '0.000'} A）` : '并联：两灯电压都等于 220 V'}</text>
        {['灯', 'R/Ω', 'U/V', 'I/A', '实际功率 P/W', '亮度'].map((h, i) => <text key={i} x={[12, 70, 132, 194, 256, 340][i]} y="50" fontSize="12" fill="#6B6874">{h}</text>)}
        <line x1="8" x2="374" y1="58" y2="58" stroke={INK} strokeOpacity="0.3" />
        {([['L₁ 40 W', R40, p.U40, p.I40, p.P40, 40, BLUE], ['L₂ 100 W', R100, p.U100, p.I100, p.P100, 100, ORANGE]] as const).map(([name, R, U, I, P, Pr, col], i) => (
          <g key={name} fontSize="13" fontFamily="var(--num)">
            <text x="12" y={84 + i * 28} fontFamily="inherit" fontWeight="700" fill={col}>{name}</text>
            <text x="70" y={84 + i * 28}>{R}</text>
            <text x="132" y={84 + i * 28}>{U.toFixed(1)}</text>
            <text x="194" y={84 + i * 28}>{I.toFixed(3)}</text>
            <text x="256" y={84 + i * 28} fontWeight="700" fill={got[pm] ? INK : '#9A97A3'}>{got[pm] ? P.toFixed(1) : '？'}</text>
            <text x="340" y={84 + i * 28} fontFamily="inherit" fontSize="12">{pc ? brightWord(P / Pr) : '不亮'}</text>
          </g>
        ))}
        <text x="12" y="138" fontSize="12" fill="#6B6874">电阻按灯丝电阻不变计算：R = U额² / P额</text>
        <text x="12" y="157" fontSize="12" fill="#6B6874">40 W 灯：220² ÷ 40 = {R40} Ω；100 W 灯：220² ÷ 100 = {R100} Ω</text>
      </g>
      {/* 为什么：先让学生自己判断，判对以后才把理由和数字显示出来 */}
      <g transform="translate(424 188)">
        <rect width="382" height="118" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">为什么？</text>
        <text x="12" y="47" fontSize="13">{pm === 'series' ? '串联：两灯电流 I 相同，P = I²R' : '并联：两灯电压 U 相同，P = U²/R'}</text>
        {got[pm] ? (
          <>
            <text x="12" y="70" fontSize="13" fill={GREEN} fontWeight="700">{pm === 'series' ? 'R 大的 40 W 灯实际功率大 → 更亮 ✔' : 'R 小的 100 W 灯实际功率大 → 更亮 ✔'}</text>
            <text x="12" y="90" fontSize="12" fill="#6B6874" fontFamily="var(--num)">{pm === 'series' ? `I = 220 ÷ (${R40} + ${R100}) = ${sP.I.toFixed(3)} A` : `P₁ = 220² ÷ ${R40} = ${pP.P40.toFixed(1)} W`}</text>
            <text x="12" y="107" fontSize="12" fill="#6B6874" fontFamily="var(--num)">{pm === 'series' ? `P₁ = ${sP.I.toFixed(3)}² × ${R40} = ${sP.P40.toFixed(1)} W，P₂ = ${sP.I.toFixed(3)}² × ${R100} = ${sP.P100.toFixed(1)} W` : `P₂ = 220² ÷ ${R100} = ${pP.P100.toFixed(1)} W`}</text>
          </>
        ) : <text x="12" y="72" fontSize="13" fill="#6B6874">先在下方判断哪盏灯更亮，再选理由。</text>}
      </g>
      {/* 实际功率对比：判断正确后才显示那一组的数据 */}
      <g transform="translate(424 314)">
        <rect width="382" height="138" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="700">实际功率对比（W）</text>
        {([['parallel', '并联', '40', pP.P40], ['parallel', '并联', '100', pP.P100], ['series', '串联', '40', sP.P40], ['series', '串联', '100', sP.P100]] as const).map(([m, mn, lamp, P], i) => {
          const y = 46 + i * 24, cur = m === pm;
          return (
            <g key={`${m}${lamp}`}>
              <text x="12" y={y} fontSize="12" fill={cur ? INK : '#6B6874'} fontWeight={cur ? 700 : 400}>{mn} · {lamp} W 灯</text>
              <rect x="112" y={y - 11} width="200" height="13" rx="2" fill="#F4F1EA" />
              {got[m] && <rect x="112" y={y - 11} width={Math.max(3, (P / 100) * 200)} height="13" rx="2" fill={lamp === '40' ? BLUE : ORANGE} stroke={INK} strokeWidth="1.5" />}
              <text x="320" y={y} fontSize="12" fontFamily="var(--num)" fontWeight="700" fill={got[m] ? INK : '#9A97A3'}>{got[m] ? P.toFixed(1) : '？'}</text>
            </g>
          );
        })}
      </g>
      <g transform="translate(14 322)">
        <rect width="400" height="130" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">结论</text>
        <text x="12" y="48" fontSize="13" fill={got.parallel ? INK : '#9A97A3'}>并联：{got.parallel ? '电压相同，R 小的功率大 → 100 W 灯更亮' : '还没判断'}</text>
        <text x="12" y="72" fontSize="13" fill={got.series ? INK : '#9A97A3'}>串联：{got.series ? '电流相同，R 大的功率大 → 40 W 灯更亮' : '还没判断'}</text>
        <text x="12" y="98" fontSize="13" fontWeight="700" fill={got.series && got.parallel ? RED : '#9A97A3'}>灯的亮度由实际功率决定，额定功率大的不一定更亮</text>
        <text x="12" y="118" fontSize="11" fill="#6B6874">220 V 是危险电压，这个实验由老师演示，不要自己接。</text>
      </g>
    </g>
  );
  const pairGuide = (): { text: React.ReactNode; mood: Mood } => {
    if (!pc) return { text: <>实验二：把「220 V 40 W」和「220 V 100 W」两盏灯<b>{pm === 'series' ? '串联' : '并联'}</b>接在 220 V 电路里。闭合开关，观察哪盏灯更亮，再说明理由。220 V 是危险电压，实际实验由老师演示。</>, mood: 'happy' };
    if (judge.lamp && judge.why) return { text: pm === 'series'
      ? <>串联时电流相同，P = I²R：40 W 灯电阻大、实际功率 {fmt(p.P40, 1)} W，比 100 W 灯的 {fmt(p.P100, 1)} W 大，所以 40 W 灯更亮。{got.parallel ? '' : '再切到并联试试。'}</>
      : <>并联时电压相同，P = U²/R：100 W 灯电阻小、实际功率 100 W，比 40 W 灯的 40 W 大，所以 100 W 灯更亮。{got.series ? '' : '再切到串联试试。'}</>, mood: 'wow' };
    if (judge.lamp) return { text: `对了，${judge.lamp} W 灯更亮。再在下方选一个理由。`, mood: 'happy' };
    return { text: <>闭合了！{pm === 'series'
      ? `电流处处相等，都是 ${p.I.toFixed(3)} A；40 W 灯分到 ${p.U40.toFixed(1)} V，100 W 灯只分到 ${p.U100.toFixed(1)} V。`
      : `两盏灯两端都是 220 V；40 W 灯的电流 ${p.I40.toFixed(3)} A，100 W 灯的电流 ${p.I100.toFixed(3)} A。`}看两盏灯的亮度：<b>哪盏更亮？为什么？</b></>, mood: 'think' };
  };
  const talk = note ?? (part === 'lamp' ? lampGuide() : pairGuide());
  const stage = part === 'lamp' ? (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="测量小灯泡电功率的电路">
      <rect width={W} height={H} fill="#FFFDF8" />
      {circuit}
      <Meter x={474} y={8} kind="A" range={rangeA} v={nA.current.x} lid="power-lensA" />
      <Meter x={644} y={8} kind="V" range={rangeV} v={nV.current.x} lid="power-lensV" />
      {hud}
      {table}
      {plot}
    </svg>
  ) : (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="220 V 40 W 和 220 V 100 W 两盏灯的串联与并联">
      <rect width={W} height={H} fill="#FFFDF8" />
      {pairCircuit}
      {pairCards}
    </svg>
  );
  const switchPart = (v: Part) => { setPart(v); setNote(null); };

  return (
    <ItemShell
      id="power"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={part} onChange={switchPart} options={[['lamp', '实验一：测小灯泡的电功率'], ['pair', '实验二：两盏灯的串联和并联']]} />
          {part === 'lamp' ? (
            <>
              <button type="button" className={`btn sm ${closed ? '' : 'sun'}`} onClick={toggleSwitch}>{closed ? '断开开关' : '闭合开关'}</button>
              <button type="button" className="btn sm" onClick={record}>读数并记录</button>
              <button type="button" className="btn sm" onClick={showAvg} disabled={!slots.every(Boolean)}>求平均功率？</button>
              {burnt && <button type="button" className="btn sm sun" onClick={swapLamp}>换灯泡</button>}
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setClosed(false); setRp(20); setFault('none'); setBurnt(false); setNote(null); }}>还原</button>
              <Slider label="滑动变阻器接入 R滑" value={rp} min={0} max={RMAX} step={0.05} unit="Ω" format={(v) => fmt(v, 2)} onChange={moveSlider} color="var(--orange)" />
              <Seg value={String(rangeA) as `${number}`} onChange={(v) => setRangeA(Number(v))} options={[['0.6', '0~0.6 A'], ['3', '0~3 A']]} />
              <Seg value={String(rangeV) as `${number}`} onChange={(v) => setRangeV(Number(v))} options={[['3', '0~3 V'], ['15', '0~15 V']]} />
              <Seg value={fault} onChange={pickFault} options={[['none', '正常'], ['revA', '电流表接反'], ['twoLow', '变阻器接两下接线柱'], ['open', '灯泡断路'], ['short', '灯泡短路']]} />
            </>
          ) : (
            <>
              <Seg value={pm} onChange={switchPair} options={[['series', '串联'], ['parallel', '并联']]} />
              <button type="button" className={`btn sm ${pc ? '' : 'sun'}`} onClick={togglePair}>{pc ? '断开开关' : '闭合开关'}</button>
              <div className="quick">
                <button type="button" onClick={() => pickLamp('40')}>40 W 灯更亮</button>
                <button type="button" onClick={() => pickLamp('100')}>100 W 灯更亮</button>
              </div>
              <div className="quick">
                {WHY.map(([k, t]) => <button key={k} type="button" onClick={() => pickWhy(k)}>理由：{t}</button>)}
              </div>
            </>
          )}
        </>
      }
      readout={
        part === 'lamp' ? (
          <Readout items={[
            ['电流表读数 I', back ? '反偏' : c.I > rangeA ? '超量程' : `${fA(readA)} A`],
            ['电压表读数 U', c.Uv > rangeV ? '超量程' : `${fV(readV)} V`],
            ['实际功率 P实', back ? '—' : `${fP(hudP)} W`],
            ['变阻器接入 R滑', `${fmt(twoLow ? RMAX : rp, 2)} Ω`],
          ]} />
        ) : (
          <Readout items={[
            ['40 W 灯的实际功率', got[pm] ? `${fmt(p.P40, 1)} W` : '？'],
            ['100 W 灯的实际功率', got[pm] ? `${fmt(p.P100, 1)} W` : '？'],
            ['两灯电流', `${p.I40.toFixed(3)} / ${p.I100.toFixed(3)} A`],
            ['两灯电压', `${p.U40.toFixed(1)} / ${p.U100.toFixed(1)} V`],
          ]} />
        )
      }
      side={
        <Problem
          q="小灯泡的额定电压是 2.5 V，正常发光时电流为 0.3 A，电源电压 4.5 V。（1）小灯泡的额定功率是多少？（2）正常发光时，滑动变阻器接入电路的电阻是多少？（3）若灯丝电阻不变，灯两端电压为 2 V 时的实际功率是多少？"
          fields={[
            { label: '（1）P额', answer: 0.75, unit: 'W' },
            { label: '（2）R滑', answer: 6.67, unit: 'Ω', tol: 0.15 },
            { label: '（3）P实', answer: 0.48, unit: 'W', tol: 0.02 },
          ]}
          hint="P = UI；串联电路中变阻器两端的电压 = 电源电压 − 灯泡电压，再用 R = U/I；灯丝电阻按正常发光时的 U/I 计算，P = U²/R。"
          solution={<p>（1）P额 = UI = 2.5 V × 0.3 A = 0.75 W。（2）变阻器两端电压 4.5 − 2.5 = 2 V，R滑 = 2 V ÷ 0.3 A ≈ 6.67 Ω。（3）灯丝电阻 R = 2.5 V ÷ 0.3 A ≈ 8.33 Ω，P实 = U²/R = 2² ÷ 8.33 ≈ 0.48 W。实验中测到的会比 0.48 W 大一些（2.0 V 时约 0.58 W），因为 2 V 时灯丝温度低，电阻比 8.33 Ω 小。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
