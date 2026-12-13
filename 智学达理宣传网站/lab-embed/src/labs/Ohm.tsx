import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

type Pt = [number, number];
const W = 820, H = 460;
const U0 = 4.5; // 三节干电池串联
const RMAX = 50; // 滑动变阻器「50 Ω 1 A」
const RS = [5, 10, 15, 20] as const;
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Exp = 'iu' | 'ir';
type Rec = { exp: Exp; R: number; U: number; I: number; ok: boolean };

// 电路图几何：电池正极在右，电流沿顺时针流动：上边 → 电流表 → 右边 → 变阻器 → 下边 → R → 回到负极
const XL = 40, XR = 440, YT = 56, YB = 250, YBAR = 168, YC = 214; // 四角、变阻器金属杆高度、线圈中线
const CB = 250, CA = 410; // 变阻器线圈左端（接入电路）、右端（空着）
const RX1 = 110, RX2 = 190, YV = 300; // 定值电阻两端，电压表所在高度
const AX = 330, VX = (RX1 + RX2) / 2; // 电流表、电压表圆心横坐标
// 变阻器「一上一下」：金属杆右端接电路，线圈左端 CB 接电路；接入的是滑片到 CB 的那段线圈
const spx = (rp: number) => CB + ((CA - CB) * rp) / RMAX; // 接入阻值 → 滑片横坐标
const loop = (sx: number): Pt[] => [[110, YT], [XR, YT], [XR, YBAR], [sx, YBAR], [sx, YC], [CB, YC], [CB, YB], [XL, YB], [XL, YT], [70, YT]];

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

/** 分度值：0~0.6 A 是 0.02 A，0~3 A 是 0.1 A，0~3 V 是 0.1 V，0~15 V 是 0.5 V。 */
const divOf = (kind: 'A' | 'V', range: number) => (kind === 'A' ? (range === 0.6 ? 0.02 : 0.1) : range === 3 ? 0.1 : 0.5);
/** 读数：按指针位置估读到半个分度值。 */
const readOf = (v: number, kind: 'A' | 'V', range: number) => {
  const q = divOf(kind, range) / 2;
  return Math.round(v / q) * q;
};
const f2 = (v: number) => v.toFixed(2);

/** 指针式电表：弧形刻度、两排量程数字、平滑摆动的指针。 */
function Meter({ x, y, kind, range, v, rev }: { x: number; y: number; kind: 'A' | 'V'; range: number; v: number; rev: boolean }) {
  const big = kind === 'A' ? 3 : 15, small = kind === 'A' ? 0.6 : 3;
  const cx = 80, cy = 112, r = 74;
  const ang = (frac: number) => ((-50 + frac * 100) * Math.PI) / 180; // 满偏 100°
  const frac = clamp(v / range, -0.1, 1.08);
  const a = ang(frac);
  const over = v > range * 1.001, back = v < -0.002;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="160" height="160" rx="8" fill="#fff" stroke="#15141A" strokeWidth="3" />
      <path d={`M${cx + r * Math.sin(ang(0))} ${cy - r * Math.cos(ang(0))}A${r} ${r} 0 0 1 ${cx + r * Math.sin(ang(1))} ${cy - r * Math.cos(ang(1))}`} fill="none" stroke="#15141A" strokeWidth="2" />
      {Array.from({ length: 31 }, (_, i) => {
        const t = ang(i / 30), l = i % 10 === 0 ? 11 : i % 5 === 0 ? 8 : 5;
        return <line key={i} x1={cx + r * Math.sin(t)} y1={cy - r * Math.cos(t)} x2={cx + (r - l) * Math.sin(t)} y2={cy - (r - l) * Math.cos(t)} stroke="#15141A" strokeWidth={i % 10 === 0 ? 2 : 1} />;
      })}
      {[0, 1, 2, 3].map((i) => {
        const t = ang(i / 3);
        return (
          <g key={i}>
            <text x={cx + (r + 9) * Math.sin(t)} y={cy - (r + 9) * Math.cos(t) + 2} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight={range === big ? 700 : 400} fill={range === big ? '#15141A' : '#9A97A3'}>{fmt((big * i) / 3)}</text>
            <text x={cx + (r - 22) * Math.sin(t)} y={cy - (r - 22) * Math.cos(t) + 4} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight={range === small ? 700 : 400} fill={range === small ? '#15141A' : '#9A97A3'}>{fmt((small * i) / 3)}</text>
          </g>
        );
      })}
      <text x="14" y="26" fontSize="20" fontWeight="900">{kind}</text>
      <line x1={cx} y1={cy} x2={cx + (r - 4) * Math.sin(a)} y2={cy - (r - 4) * Math.cos(a)} stroke={over || back ? '#E2392B' : '#15141A'} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="6" fill="#FFD43B" stroke="#15141A" strokeWidth="2" />
      <text x="10" y="150" fontSize="12" fill="#6B6874">量程 0~{range} {kind}</text>
      <text x="150" y="150" fontSize="12" textAnchor="end" fontWeight="700" fill={over || back || rev ? '#E2392B' : '#15141A'}>
        {back ? '反偏！' : over ? '超量程！' : `${kind === 'A' && range === 0.6 ? f2(readOf(v, kind, range)) : kind === 'V' && range === 3 ? f2(readOf(v, kind, range)) : fmt(readOf(v, kind, range), 2)} ${kind}`}
      </text>
    </g>
  );
}

export default function Ohm() {
  const svg = useRef<SVGSVGElement>(null);
  const [exp, setExp] = useState<Exp>('iu');
  const [R, setR] = useState<number>(10);
  const [rp, setRp] = useState(20); // 一开始滑片不在最大处，让学生自己发现
  const [closed, setClosed] = useState(false);
  const [rangeA, setRangeA] = useState(0.6);
  const [rangeV, setRangeV] = useState(3);
  const [revV, setRevV] = useState(false);
  const [log, setLog] = useState<Rec[]>([]);
  const [target, setTarget] = useState<number | null>(null); // 实验二要保持的电压
  const [swapped, setSwapped] = useState(false); // 实验二：刚换过电阻、还没调滑片
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const [graph, setGraph] = useState<'r' | 'inv'>('inv');
  const nA = useRef({ x: 0, v: 0 }), nV = useRef({ x: 0, v: 0 });
  const [phase, setPhase] = useState(0);
  const { tasks, complete } = useTasks('ohm', ['把滑片移到阻值最大处，再闭合开关', '实验一：R 不变，调滑片记录 4 组以上 (U, I)，画出 I-U 图像', '实验二：换 5、10、15、20 Ω，每次把电压调回原值再读电流', '算出练一练里的答案']);

  const I = closed ? U0 / (R + rp) : 0;
  const UR = I * R;
  const vA = I, vV = revV ? -UR : UR;
  const readA = readOf(nA.current.x, 'A', rangeA);
  const readV = readOf(nV.current.x, 'V', rangeV);
  const settled = Math.abs(nA.current.x - vA) < 0.003 && Math.abs(nV.current.x - vV) < 0.01 && Math.abs(nA.current.v) < 0.02 && Math.abs(nV.current.v) < 0.05;

  useRaf(true, (dt) => {
    for (const [n, t] of [[nA.current, vA], [nV.current, vV]] as const) {
      for (let i = 0; i < 4; i++) {
        n.v += (70 * (t - n.x) - 10 * n.v) * (dt / 4);
        n.x += n.v * (dt / 4);
      }
    }
    setPhase((p) => (p + dt * I * 260) % 10000);
  });

  const say = (text: React.ReactNode, mood: Mood) => setNote({ text, mood });

  const toggleSwitch = () => {
    sfx.tap();
    if (closed) { setClosed(false); setNote(null); return; }
    setClosed(true);
    if (rp >= RMAX - 0.01) {
      complete(0);
      say(<>开关闭合，滑片在阻值最大处（{RMAX} Ω），电流最小：I = {U0} V ÷ ({R} + {RMAX}) Ω ≈ {f2(U0 / (R + RMAX))} A，电表不会被冲坏。现在慢慢移动滑片。</>, 'happy');
    } else {
      sfx.fail();
      say(<>注意！闭合开关前滑片没有放在阻值最大处，现在变阻器只接入 {fmt(rp, 1)} Ω，电流一下子就有 {f2(U0 / (R + rp))} A。实际实验中可能烧坏电表。先断开开关，把滑片移到最右端（{RMAX} Ω）再闭合。</>, 'oops');
    }
  };

  const moveSlider = (v: number) => {
    setRp(v);
    if (swapped) setSwapped(false);
    if (note && closed) setNote(null);
  };
  const grab = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      moveSlider(Math.round(clamp(((p.x - CB) / (CA - CB)) * RMAX, 0, RMAX) * 4) / 4);
    });
  };

  const pickR = (v: number) => {
    if (v === R) return;
    setR(v);
    if (exp === 'ir' && target !== null) {
      setSwapped(true);
      const Unew = closed ? (U0 * v) / (v + rp) : 0;
      say(<>换上了 {v} Ω 的电阻。{closed ? <>看电压表：示数从 {f2(target)} V 变成了 <b>{f2(Unew)} V</b>。</> : null}串联电路中电阻{v > R ? '变大，分到的电压变多' : '变小，分到的电压变少'}。要控制电压不变，就得{v > R ? '把滑片向阻值大的一端（右）移' : '把滑片向阻值小的一端（左）移'}，让电压表回到 {f2(target)} V 再读电流。</>, 'think');
    } else setNote(null);
  };

  const record = () => {
    if (!closed) { say('开关还断开着，电路中没有电流。先闭合开关。', 'think'); return; }
    if (revV) { sfx.fail(); say('电压表的正负接线柱接反了，指针向左反偏，读不出数，还可能损坏电表。把两根导线对调过来再测。', 'oops'); return; }
    if (vA > rangeA || vV > rangeV) { sfx.fail(); say('有电表超过量程了，指针打到头，读不出准确值，还可能损坏电表。换大量程，或把滑片往阻值大的方向移。', 'oops'); return; }
    if (!settled) { say('指针还在摆动，等它停稳再读数。', 'think'); return; }
    const rec: Rec = { exp, R, U: readV, I: readA, ok: true };
    const small = (rangeA === 3 && readA < 0.6) || (rangeV === 15 && readV < 3);
    if (exp === 'ir' && target !== null && Math.abs(readV - target) > 0.06) {
      rec.ok = false;
      sfx.fail();
      setLog([...log, rec]);
      say(<>这组数据不能用！电压表是 {f2(readV)} V，不是原来的 {f2(target)} V。{swapped ? '换电阻后没有调节滑片，' : ''}电压变了，就分不清电流的变化是电阻引起的还是电压引起的，没有控制变量。移动滑片让电压回到 {f2(target)} V 再读。</>, 'oops');
      return;
    }
    if (exp === 'ir' && target === null) {
      const lo = (U0 * 20) / (20 + RMAX), hi = Math.min(rangeV, 0.6 * 5);
      if (readV < lo || readV > hi) {
        say(<>先想一想这个电压能不能「保持」：换上 20 Ω 时变阻器全部接入，它最少也要分到 {f2(lo)} V；换上 5 Ω 时电流 = U ÷ 5 Ω 不能超过 0.6 A，U 最多 {f2(hi)} V。请把 {R} Ω 电阻两端的电压调到 {f2(lo)}~{f2(hi)} V 之间（例如 2 V）再开始。</>, 'think');
        return;
      }
    }
    sfx.ding();
    const all = [...log, rec];
    setLog(all);
    if (exp === 'iu') {
      const iu = all.filter((r) => r.exp === 'iu' && r.R === R && r.ok);
      const us = new Set(iu.map((r) => r.U.toFixed(2)));
      if (us.size >= 4) { complete(1); say(<>{us.size} 组数据描出的点都在一条过原点的直线上，U/I 都约等于 {R} Ω：电阻一定时，电流与电压成正比。切换到「实验二」研究电流与电阻的关系。</>, 'wow'); }
      else say(<>记下：U = {f2(readV)} V，I = {f2(readA)} A，U/I = {fmt(readV / readA, 1)} Ω。{small ? '这个量程太大，指针偏转小、读数误差大，换小量程更准。' : ''}再移动滑片测下一组（已有 {us.size} 种电压）。</>, 'happy');
      return;
    }
    if (target === null) {
      setTarget(readV);
      say(<>第一组：R = {R} Ω，U = {f2(readV)} V，I = {f2(readA)} A。之后每换一个电阻，都要先调滑片，让电压表回到 <b>{f2(readV)} V</b>，再读电流。</>, 'happy');
      return;
    }
    const ir = all.filter((r) => r.exp === 'ir' && r.ok && Math.abs(r.U - target) <= 0.06);
    const rs = new Set(ir.map((r) => r.R));
    if (rs.size >= 4) { complete(2); say(<>四个电阻都在 {f2(target)} V 下测完：I × R 都约等于 {f2(target)} V。电阻变为 2 倍，电流变为一半：电压一定时，电流与电阻成反比，I = U/R。</>, 'wow'); }
    else say(<>R = {R} Ω 时 I = {f2(readA)} A，I × R = {f2(readA * R)} V。已完成 {rs.size} 个电阻，换下一个继续。</>, 'happy');
  };

  // ---------- 电路图 ----------
  const sx = spx(rp);
  const pts = loop(sx);
  const len = pathLen(pts);
  const dots = closed && I > 0.001 ? Array.from({ length: Math.floor(len / 34) }, (_, i) => along(pts, (i * 34 + phase) % len)) : [];
  const wire = { fill: 'none', stroke: '#15141A', strokeWidth: 3, strokeLinejoin: 'round' as const };
  const term = (x: number, y: number, t: '+' | '-', dx = 0, dy = -14) => (
    <g><circle cx={x} cy={y} r="3.5" fill="#fff" stroke="#15141A" strokeWidth="2" /><text x={x + dx} y={y + dy} fontSize="13" textAnchor="middle" fontWeight="900" fill={t === '+' ? '#E2392B' : '#15141A'}>{t}</text></g>
  );
  const coil = Array.from({ length: 17 }, (_, i) => CB + i * ((CA - CB) / 16));
  const circuit = (
    <g>
      {/* 主回路导线（开关、电池、电表处留缺口） */}
      <path d={`M110 ${YT}H160M210 ${YT}H${AX - 18}M${AX + 18} ${YT}H${XR}V${YBAR}H${CA + 8}`} {...wire} />
      <path d={`M${CB} ${YC + 12}V${YB}H${RX2}M${RX1} ${YB}H${XL}V${YT}H70`} {...wire} />
      {/* 电流方向：沿导线流动的小圆点（画在元件下面），电流越大流得越快 */}
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" fill="#FFD43B" stroke="#15141A" strokeWidth="1.5" />)}
      {/* 电池组：长线为正极，正极在右边 */}
      {[70, 96].map((x) => <g key={x}><line x1={x} y1={YT - 8} x2={x} y2={YT + 8} stroke="#15141A" strokeWidth="5" /><line x1={x + 14} y1={YT - 20} x2={x + 14} y2={YT + 20} stroke="#15141A" strokeWidth="3" /></g>)}
      <text x="90" y={YT - 26} fontSize="13" textAnchor="middle" fontWeight="700">电源 {U0} V</text>
      <text x="116" y={YT + 34} fontSize="13" textAnchor="middle" fill="#E2392B" fontWeight="900">+</text><text x="64" y={YT + 34} fontSize="13" textAnchor="middle" fontWeight="900">−</text>
      {/* 开关 */}
      <g className="handle" onClick={toggleSwitch}>
        <rect x="150" y={YT - 44} width="70" height="62" fill="transparent" />
        <circle cx="160" cy={YT} r="4" fill="#15141A" /><circle cx="210" cy={YT} r="4" fill="#15141A" />
        <line x1="160" y1={YT} x2={closed ? 210 : 203} y2={closed ? YT : YT - 26} stroke={closed ? '#17A673' : '#E2392B'} strokeWidth="4.5" strokeLinecap="round" />
        <text x="185" y={YT + 22} fontSize="12" textAnchor="middle" fill="#6B6874">开关 S（点我）</text>
        {!closed && <circle cx="185" cy={YT - 8} r="20" fill="none" stroke="#2F5BEA" strokeWidth="2.5" className="hint-ring" />}
      </g>
      {/* 电流表：串联 */}
      <circle cx={AX} cy={YT} r="18" fill="#fff" stroke="#15141A" strokeWidth="3" />
      <text x={AX} y={YT + 6} fontSize="17" textAnchor="middle" fontWeight="900">A</text>
      {term(AX - 18, YT, '+', -8)}{term(AX + 18, YT, '-', 8)}
      {/* 定值电阻 R */}
      <rect x={RX1} y={YB - 11} width={RX2 - RX1} height="22" fill="#FFD43B" stroke="#15141A" strokeWidth="3" />
      <text x={(RX1 + RX2) / 2} y={YB + 5} fontSize="13" textAnchor="middle" fontWeight="700">R = {R} Ω</text>
      {/* 电压表：并联在 R 两端；接反时导线交叉 */}
      <path d={revV ? `M${RX2} ${YB}V${YB + 22}L${VX - 18} ${YV}M${RX1} ${YB}V${YB + 22}L${VX + 18} ${YV}` : `M${RX1} ${YB}V${YV}H${VX - 18}M${RX2} ${YB}V${YV}H${VX + 18}`} {...wire} strokeWidth={2.5} stroke={revV ? '#E2392B' : '#15141A'} />
      <circle cx={RX1} cy={YB} r="4" fill="#15141A" /><circle cx={RX2} cy={YB} r="4" fill="#15141A" />
      <circle cx={VX} cy={YV} r="18" fill="#fff" stroke="#15141A" strokeWidth="3" />
      <text x={VX} y={YV + 6} fontSize="17" textAnchor="middle" fontWeight="900">V</text>
      {term(VX - 18, YV, '-', -8, 22)}{term(VX + 18, YV, '+', 8, 22)}
      {/* 滑动变阻器：上面金属杆，下面线圈，滑片 P 可拖 */}
      <rect x={CB - 6} y={YC - 12} width={CA - CB + 12} height="24" rx="4" fill="#E9E2D4" stroke="#15141A" strokeWidth="2.5" />
      {coil.map((x, i) => <line key={i} x1={x} y1={YC - 12} x2={x} y2={YC + 12} stroke="#B07A3C" strokeWidth="2" />)}
      <rect x={CB - 6} y={YC - 12} width={Math.max(0, sx - CB + 6)} height="24" rx="4" fill="#FF5B24" opacity="0.22" />
      <line x1={CB - 6} y1={YBAR} x2={CA + 8} y2={YBAR} stroke="#6B6874" strokeWidth="5" strokeLinecap="round" />
      <circle cx={CB} cy={YC + 12} r="4" fill="#15141A" />
      <text x={CB - 12} y={YC + 4} fontSize="12" textAnchor="end">A端</text>
      <text x={CA + 12} y={YC + 4} fontSize="12">B端</text>
      <text x={(CB + CA) / 2} y={YC + 30} fontSize="12" textAnchor="middle" fill="#B0461E" fontWeight="700">接入电路 R滑 = {fmt(rp, 1)} Ω（橙色那段线圈）</text>
      <g className="handle" onPointerDown={grab}>
        <rect x={sx - 22} y={YBAR - 22} width="44" height={YC - YBAR + 34} fill="transparent" />
        <path d={`M${sx - 9} ${YBAR - 6}h18v${YC - YBAR - 6}l-9 12l-9 -12z`} fill="#2F5BEA" stroke="#15141A" strokeWidth="2.5" strokeLinejoin="round" />
        <text x={sx} y={YBAR - 12} fontSize="13" textAnchor="middle" fontWeight="900">P</text>
        {!closed && rp < RMAX && <circle cx={sx} cy={(YBAR + YC) / 2} r="22" fill="none" stroke="#2F5BEA" strokeWidth="2.5" className="hint-ring" />}
      </g>
      {closed && I > 0.001 && (
        <g fill="#2F5BEA">
          <path d={`M${XR - 6} ${(YT + YBAR) / 2 - 6}l6 12l6 -12z`} />
          <path d={`M${(XL + RX1) / 2 + 6} ${YB - 6}l-12 6l12 6z`} />
          <text x={XR + 10} y={(YT + YBAR) / 2 + 4} fontSize="13" fill="#2F5BEA" fontWeight="700">I</text>
        </g>
      )}
    </g>
  );

  // ---------- 数据表和图像 ----------
  const rows = log.filter((r) => r.exp === exp).slice(-6);
  const good = log.filter((r) => r.exp === exp && r.ok);
  const TB = { x: 14, y: 330, w: 300, h: 122 };
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 17} fontSize="12" fontWeight="700">{exp === 'iu' ? `实验一记录（R = ${R} Ω）` : `实验二记录（保持 U = ${target === null ? '?' : f2(target)} V）`}</text>
      {['R/Ω', 'U/V', 'I/A', exp === 'iu' ? 'U/I (Ω)' : 'I·R (V)', ''].map((h, i) => <text key={i} x={TB.x + 12 + i * 58} y={TB.y + 34} fontSize="12" fill="#6B6874">{h}</text>)}
      {rows.length === 0 && <text x={TB.x + 12} y={TB.y + 58} fontSize="12" fill="#6B6874">指针停稳后点「读数并记录」</text>}
      {rows.map((r, i) => (
        <g key={i} fontSize="12" fontFamily="var(--num)" opacity={r.ok ? 1 : 0.65}>
          {[String(r.R), f2(r.U), f2(r.I), r.I > 0 ? (exp === 'iu' ? fmt(r.U / r.I, 1) : f2(r.I * r.R)) : '—'].map((c, j) => <text key={j} x={TB.x + 12 + j * 58} y={TB.y + 50 + i * 12.5}>{c}</text>)}
          <text x={TB.x + 244} y={TB.y + 50 + i * 12.5} fill={r.ok ? '#17A673' : '#E2392B'} fontWeight="700" fontFamily="inherit">{r.ok ? '✓' : '✗ 电压没控制'}</text>
        </g>
      ))}
    </g>
  );

  // 图像：实验一 I-U；实验二 I-R 或 I-1/R
  const GR = { x: 324, y: 330, w: 482, h: 122 };
  const gl = GR.x + 40, gr = GR.x + GR.w - 16, gt = GR.y + 26, gb = GR.y + GR.h - 22;
  const inv = exp === 'ir' && graph === 'inv';
  const xMax = exp === 'iu' ? 4.5 : inv ? 0.25 : 25, yMax = 0.6;
  const gxv = (v: number) => gl + (v / xMax) * (gr - gl);
  const gyv = (v: number) => gb - (Math.min(v, yMax) / yMax) * (gb - gt);
  const xOf = (r: Rec) => (exp === 'iu' ? r.U : inv ? 1 / r.R : r.R);
  const xTicks = exp === 'iu' ? [0, 1, 2, 3, 4] : inv ? [0, 0.05, 0.1, 0.15, 0.2, 0.25] : [0, 5, 10, 15, 20, 25];
  const fitK = good.length ? good.reduce((a, r) => a + xOf(r) * r.I, 0) / good.reduce((a, r) => a + xOf(r) * xOf(r), 0) : 0;
  const curve = exp === 'ir' && !inv && target !== null && good.length >= 2
    ? Array.from({ length: 41 }, (_, i) => 4 + (i * 21) / 40).map((x, i) => `${i ? 'L' : 'M'}${gxv(x).toFixed(1)} ${gyv(target / x).toFixed(1)}`).join('')
    : null;
  const plot = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">{exp === 'iu' ? 'I-U 图像' : inv ? 'I-1/R 图像' : 'I-R 图像'}</text>
      <path d={`M${gl} ${gt}V${gb}H${gr}`} fill="none" stroke="#15141A" strokeWidth="1.5" />
      {[0, 0.2, 0.4, 0.6].map((v) => <g key={v}><line x1={gl} x2={gr} y1={gyv(v)} y2={gyv(v)} stroke="#15141A" strokeOpacity="0.1" /><text x={gl - 5} y={gyv(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text></g>)}
      {xTicks.map((v) => <text key={v} x={gxv(v)} y={gb + 14} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>)}
      <text x={gr} y={GR.y + 17} fontSize="12" textAnchor="end" fill="#6B6874">纵轴 I/A · 横轴 {exp === 'iu' ? 'U/V' : inv ? '1/R (Ω⁻¹)' : 'R/Ω'}</text>
      {exp === 'iu' && good.length >= 2 && <line x1={gxv(0)} y1={gyv(0)} x2={gxv(Math.min(xMax, yMax / fitK))} y2={gyv(Math.min(yMax, xMax * fitK))} stroke="#2F5BEA" strokeWidth="2" strokeDasharray="6 4" />}
      {inv && good.length >= 2 && <line x1={gxv(0)} y1={gyv(0)} x2={gxv(Math.min(xMax, yMax / fitK))} y2={gyv(Math.min(yMax, xMax * fitK))} stroke="#2F5BEA" strokeWidth="2" strokeDasharray="6 4" />}
      {curve && <path d={curve} fill="none" stroke="#2F5BEA" strokeWidth="2" strokeDasharray="6 4" />}
      {log.filter((r) => r.exp === exp).map((r, i) => <circle key={i} cx={gxv(xOf(r))} cy={gyv(r.I)} r="4.5" fill={r.ok ? '#FF5B24' : '#fff'} stroke={r.ok ? '#15141A' : '#E2392B'} strokeWidth="2" />)}
    </g>
  );

  const guide = (): { text: React.ReactNode; mood: Mood } => {
    if (!closed && rp < RMAX) return { text: <>这一课探究电流 I 与电压 U、电阻 R 的关系。电路已经连好：电流表串联，电压表并联在 R 两端。<b>闭合开关前</b>，先把滑片 P 拖到阻值最大的一端（最右，{RMAX} Ω），保护电路。</>, mood: 'happy' };
    if (!closed) return { text: '滑片已在阻值最大处。现在点开关 S，闭合电路。', mood: 'happy' };
    if (vA > rangeA || vV > rangeV) return { text: <>指针打到头了！{vA > rangeA ? `电流 ${f2(vA)} A 超过了电流表 0~${rangeA} A 的量程` : `电压 ${f2(vV)} V 超过了电压表 0~${rangeV} V 的量程`}。换大量程，或把滑片往阻值大的方向（右）移。</>, mood: 'oops' };
    if (revV) return { text: '电压表指针向左反偏：电流从负接线柱流进去了。电压表要让电流从「+」接线柱流入、「−」流出。', mood: 'oops' };
    if (exp === 'ir' && target !== null && swapped) return { text: <>换了电阻还没调滑片！现在电压表是 {f2(readV)} V，不是 {f2(target)} V。如果直接读电流，就同时改变了电阻和电压，没控制变量。</>, mood: 'oops' };
    if (exp === 'ir' && target !== null) return { text: Math.abs(readV - target) <= 0.05 ? <>电压表回到了 {f2(target)} V，R = {R} Ω，I = {f2(readA)} A。可以记录了。</> : <>拖动滑片，让电压表回到 <b>{f2(target)} V</b>（现在 {f2(readV)} V）。要让 R 的电压变{readV > target ? '小，就把变阻器阻值调大（向右）' : '大，就把变阻器阻值调小（向左）'}。</>, mood: 'think' };
    if (exp === 'ir') return { text: <>实验二：先选一个电阻，把它两端的电压调到某个值（例如 2 V），记录第一组。之后换 5、10、15、20 Ω，每次都调回这个电压。</>, mood: 'happy' };
    return { text: <>拖动滑片 P：向左移，接入的电阻变小，电流变大，R 两端电压也变大。注意看两个指针一起摆动。现在 U = {f2(readV)} V，I = {f2(readA)} A。停稳后点「读数并记录」。</>, mood: 'think' };
  };
  const done = tasks[1].done && tasks[2].done;
  const talk = note ?? (done && !swapped ? { text: <>结论：电阻一定时，I 与 U 成正比（I-U 图像过原点）；电压一定时，I 与 R 成反比（I-1/R 图像过原点）。合起来就是欧姆定律 I = U/R。</>, mood: 'wow' as Mood } : guide());

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="探究电流与电压、电阻关系的电路">
      <rect width={W} height={H} fill="#FFFDF8" />
      {circuit}
      <Meter x={474} y={10} kind="A" range={rangeA} v={nA.current.x} rev={false} />
      <Meter x={644} y={10} kind="V" range={rangeV} v={nV.current.x} rev={revV} />
      <g transform="translate(474 180)">
        <rect width="332" height="140" rx="6" fill="#15141A" />
        <text x="12" y="22" fontSize="12" fill="#fff" opacity="0.75">{exp === 'iu' ? '实验一：R 不变，改变 U' : '实验二：U 不变，改变 R'}</text>
        <text x="12" y="50" fontSize="14" fill="#fff">I = U / (R + R滑) = {U0} / ({R} + {fmt(rp, 1)})</text>
        <text x="12" y="78" fontSize="14" fill="#fff">= <tspan fontFamily="var(--num)" fontSize="20" fill="#FFD43B" fontWeight="700">{closed ? f2(I) : '0.00'} A</tspan></text>
        <text x="12" y="106" fontSize="14" fill="#fff">U_R = I × R = <tspan fontFamily="var(--num)" fontSize="20" fill="#7FE0B5" fontWeight="700">{closed ? f2(UR) : '0.00'} V</tspan></text>
        <text x="12" y="130" fontSize="12" fill="#fff" opacity="0.75">变阻器分到 {closed ? f2(U0 - UR) : '0.00'} V · 串联分压：U_R + U滑 = {U0} V</text>
      </g>
      {table}
      {plot}
    </svg>
  );

  const switchExp = (v: Exp) => {
    setExp(v);
    setSwapped(false);
    setNote(v === 'ir' && target === null ? { text: <>实验二：先选一个电阻，把它两端电压调到一个合适的值（例如 2 V）并记录。之后每换一个电阻，都要调滑片让电压表回到这个值。</>, mood: 'happy' } : null);
  };

  return (
    <ItemShell
      id="ohm"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={exp} onChange={switchExp} options={[['iu', '实验一：I 与 U'], ['ir', '实验二：I 与 R']]} />
          <button type="button" className={`btn sm ${closed ? '' : 'sun'}`} onClick={toggleSwitch}>{closed ? '断开开关' : '闭合开关'}</button>
          <button type="button" className="btn sm" onClick={record}>读数并记录</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setLog((l) => l.filter((r) => r.exp !== exp)); if (exp === 'ir') setTarget(null); setNote(null); }}>清空本实验数据</button>
          <Slider label="滑动变阻器接入 R滑" value={rp} min={0} max={RMAX} step={0.25} unit="Ω" format={(v) => fmt(v, 2)} onChange={moveSlider} color="var(--orange)" />
          <Seg value={String(R) as `${number}`} onChange={(v) => pickR(Number(v))} options={RS.map((r) => [String(r) as `${number}`, `${r} Ω`])} />
          <Seg value={String(rangeA) as `${number}`} onChange={(v) => setRangeA(Number(v))} options={[['0.6', '0~0.6 A'], ['3', '0~3 A']]} />
          <Seg value={String(rangeV) as `${number}`} onChange={(v) => setRangeV(Number(v))} options={[['3', '0~3 V'], ['15', '0~15 V']]} />
          <Seg value={revV ? 'rev' : 'ok'} onChange={(v) => setRevV(v === 'rev')} options={[['ok', '电压表正接'], ['rev', '电压表接反']]} />
          {exp === 'ir' && <Seg value={graph} onChange={setGraph} options={[['inv', '画 I-1/R'], ['r', '画 I-R']]} />}
        </>
      }
      readout={
        <Readout items={[
          ['电流表读数 I', `${f2(readA)} A`],
          ['电压表读数 U', `${f2(readV)} V`],
          ['定值电阻 R', `${R} Ω`],
          ['变阻器接入', `${fmt(rp, 1)} Ω`],
        ]} />
      }
      side={
        <Problem
          q={`电源电压 ${U0} V。5 Ω 电阻两端电压为 2 V 时，变阻器接入多少欧？把 5 Ω 换成 10 Ω 后，要使电压表仍为 2 V，变阻器应接入多少欧？`}
          fields={[{ label: '5 Ω 时 R滑', answer: 6.25, unit: 'Ω' }, { label: '10 Ω 时 R滑', answer: 12.5, unit: 'Ω' }]}
          hint="串联电路电流处处相等：I = U_R / R，变阻器两端电压 = 电源电压 − U_R。"
          solution={<p>5 Ω 时 I = 2 ÷ 5 = 0.4 A，变阻器分压 4.5 − 2 = 2.5 V，R滑 = 2.5 ÷ 0.4 = 6.25 Ω。10 Ω 时 I = 2 ÷ 10 = 0.2 A，R滑 = 2.5 ÷ 0.2 = 12.5 Ω。定值电阻变大，变阻器也要按比例调大。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
