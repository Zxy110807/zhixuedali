import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 470, INK = '#15141A';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', RED = '#E2392B', GREEN = '#17A673';
const BIG = 99; // 电源被短路时用来表示「极大」的电流
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

type Mode = 'series' | 'parallel';
type Fault = 'none' | 'open' | 'short';

/** 根据电路状态算出各处电流和电压。电压表内阻看成无穷大，电流表内阻看成 0。 */
function solve(mode: Mode, fault: Fault, closed: boolean, U: number, R1: number, R2: number) {
  const z = { I: 0, I1: 0, I2: 0, U1: 0, U2: 0, Rt: Infinity, Vm: 0, srcShort: false };
  if (mode === 'series') {
    if (fault === 'open') return { ...z, Vm: closed ? U : 0, Rt: Infinity }; // 电压表串进电路，示数接近电源电压
    const Rt = fault === 'short' ? R1 : R1 + R2;
    if (!closed) return { ...z, Rt };
    const I = U / Rt;
    const U2 = fault === 'short' ? 0 : I * R2;
    return { ...z, I, I1: I, I2: fault === 'short' ? 0 : I, U1: I * R1, U2, Rt, Vm: U2 };
  }
  if (fault === 'short') return { ...z, Rt: 0, srcShort: closed, I: closed ? BIG : 0 }; // 电源被导线直接连通
  const Rt = fault === 'open' ? R1 : (R1 * R2) / (R1 + R2);
  if (!closed) return { ...z, Rt };
  const I1 = U / R1, I2 = fault === 'open' ? 0 : U / R2;
  return { ...z, I: I1 + I2, I1, I2, U1: U, U2: fault === 'open' ? 0 : U, Rt, Vm: U };
}

export default function Circuit() {
  const [mode, setMode] = useState<Mode>('series');
  const [fault, setFault] = useState<Fault>('none');
  const [U, setU] = useState(6);
  const [R1, setR1] = useState(10);
  const [R2, setR2] = useState(20);
  const [closed, setClosed] = useState(true);
  const [last, setLast] = useState<'start' | 'switch' | 'r2up' | 'r2' | 'fault' | 'mode'>('start');
  const seenOpen = useRef({ series: false, parallel: false });
  const { tasks, complete } = useTasks('circuit', ['串联中把 R₂ 调大：电流表示数变小，两盏灯一起变暗', '切到并联再调 R₂：A₁ 示数和灯 1 亮度都不变', '让灯 2 断路，分别在串联和并联里看灯 1 怎样', '算出练一练里的答案']);
  const series = mode === 'series';
  const r = solve(mode, fault, closed, U, R1, R2);
  // 电表读数和灯泡电流
  const meterA = r.I, meterA1 = r.I1, meterV = r.Vm;
  const meterA2 = series ? r.I : r.srcShort ? BIG : r.I2; // 并联短路时 A₂ 就在短路的那条支路上
  const L1 = r.srcShort ? 0 : r.I1;
  const L2 = fault === 'none' ? r.I2 : 0;
  const P1 = L1 * L1 * R1, P2 = L2 * L2 * R2;
  const headT = r.srcShort ? 0.3 : U; // 水管一侧的水位差：电源被短路时水泵撑不住，水位差几乎没了

  // 指针先摆过去再稳定：显示值以一阶滞后追赶真实值
  const [disp, setDisp] = useState({ A: meterA, A1: meterA1, A2: meterA2, V: meterV, head: headT });
  const [flow, setFlow] = useState({ main: 0, b1: 0, b2: 0, b2w: 0, w1: 0, w2: 0, by: 0 });
  const settled = Math.abs(disp.A - Math.min(meterA, 4)) < 0.002 && Math.abs(disp.A1 - meterA1) < 0.002 && Math.abs(disp.A2 - Math.min(meterA2, 4)) < 0.002 && Math.abs(disp.V - meterV) < 0.01 && Math.abs(disp.head - headT) < 0.01;
  useRaf(closed || !settled, (dt) => {
    const k = 1 - Math.exp(-dt * 5);
    setDisp((d) => ({
      A: d.A + (Math.min(meterA, 4) - d.A) * k,
      A1: d.A1 + (meterA1 - d.A1) * k,
      A2: d.A2 + (Math.min(meterA2, 4) - d.A2) * k,
      V: d.V + (meterV - d.V) * k,
      head: d.head + (headT - d.head) * (1 - Math.exp(-dt * 2)),
    }));
    const sp = (i: number) => Math.min(i, 6) * 60; // 水流快慢（像素/秒）与电流成正比
    const mainI = r.I;
    const byI = fault === 'short' ? (series ? r.I : r.srcShort ? BIG : 0) : 0;
    setFlow((f) => ({
      main: f.main + dt * sp(mainI),
      b1: f.b1 + dt * sp(L1),
      b2: f.b2 + dt * sp(L2),
      b2w: f.b2w + dt * sp(series ? mainI : L2 + byI),
      by: f.by + dt * sp(byI),
      w1: (f.w1 + dt * Math.min(L1, 3) * 300) % 360,
      w2: (f.w2 + dt * Math.min(L2, 3) * 300) % 360,
    }));
  });

  const noteOpen = (m: Mode, ft: Fault, c: boolean) => {
    if (ft === 'open' && c) seenOpen.current[m] = true;
    if (seenOpen.current.series && seenOpen.current.parallel) complete(2);
  };
  const toggleSwitch = () => {
    sfx.tap();
    const c = !closed;
    setClosed(c);
    setLast('switch');
    if (c && mode === 'parallel' && fault === 'short') sfx.zap();
    noteOpen(mode, fault, c);
  };
  const changeMode = (m: Mode) => {
    setMode(m);
    setLast('mode');
    if (m === 'parallel' && fault === 'short' && closed) sfx.zap();
    noteOpen(m, fault, closed);
  };
  const changeFault = (ft: Fault) => {
    setFault(ft);
    setLast('fault');
    if (ft === 'short' && closed) sfx.zap();
    noteOpen(mode, ft, closed);
  };
  const changeR2 = (v: number) => {
    if (closed && fault === 'none') {
      if (series && v > R2) complete(0);
      if (!series) complete(1);
    }
    setLast(series && v > R2 ? 'r2up' : 'r2');
    setR2(v);
  };
  // ---- 电路一侧 ----
  const o = (v: number) => v % 20;
  const on = (i: number) => i > 0.0005;
  const L2Y = series ? 225 : 200; // 灯 2 的位置
  const v1 = L2Y - 60, v2 = L2Y + 60; // 电压表两根表笔接在灯 2 两端
  const s1 = L2Y - 36, s2 = L2Y + 36; // 短路导线接在灯 2 两端
  const fmtA = (v: number) => (v >= BIG - 1 ? '极大' : `${fmt(v, 2)} A`);
  const circuitWires = series ? (
    <g>
      <Wire d={`M50 360V90H330V${s1}`} off={o(flow.main)} on={on(r.I)} />
      <Wire d={`M330 ${s1}V${s2}`} off={o(flow.b2)} on={on(L2)} />
      <Wire d={`M330 ${s2}V360H50`} off={o(flow.main)} on={on(r.I)} />
      {fault === 'short' && <Wire d={`M330 ${s1}H296V${s2}H330`} off={o(flow.by)} on={on(r.I)} color={RED} w={3.5} />}
    </g>
  ) : (
    <g>
      <Wire d="M50 360V90H200" off={o(flow.main)} on={on(r.I)} color={r.srcShort ? RED : BLUE} />
      <Wire d="M200 360H50" off={o(flow.main)} on={on(r.I)} color={r.srcShort ? RED : BLUE} />
      <Wire d="M200 90V360" off={o(flow.b1)} on={on(L1)} />
      <Wire d={`M200 90H330V${s1}`} off={o(flow.b2w)} on={on(L2) || r.srcShort} color={r.srcShort ? RED : BLUE} />
      <Wire d={`M330 ${s2}V360H200`} off={o(flow.b2w)} on={on(L2) || r.srcShort} color={r.srcShort ? RED : BLUE} />
      <Wire d={`M330 ${s1}V${s2}`} off={o(flow.b2)} on={on(L2)} />
      {fault === 'short' && <Wire d={`M330 ${s1}H296V${s2}H330`} off={o(flow.by)} on={r.srcShort} color={RED} w={3.5} />}
    </g>
  );
  const circuit = (
    <g>
      {circuitWires}
      {/* 电压表并联在灯 2 两端：几乎没有电流流过它 */}
      <path d={`M330 ${v1}H392V${L2Y - 20}M392 ${L2Y + 20}V${v2}H330`} fill="none" stroke="#7B5CFF" strokeWidth="2.5" strokeDasharray="5 4" />
      <Meter x={392} y={L2Y} kind="V" value={disp.V} range={15} />
      <text x={392} y={L2Y + 84} fontSize="13" fontWeight="700" textAnchor="middle" fill="#7B5CFF" style={halo}>{fmt(disp.V, 2)} V</text>
      {/* 电源 */}
      <g transform="translate(50, 225)">
        <rect x="-20" y="-42" width="40" height="84" rx="6" fill={r.srcShort ? RED : ORANGE} stroke={INK} strokeWidth="3" className={r.srcShort ? 'hint-ring' : undefined} />
        <text y="-24" fontSize="13" textAnchor="middle" fill="#fff" fontWeight="900">+</text>
        <text y="6" fontSize="14" textAnchor="middle" fill="#fff" fontWeight="700">{U} V</text>
        <text y="34" fontSize="13" textAnchor="middle" fill="#fff" fontWeight="900">−</text>
      </g>
      {r.srcShort && <text x="76" y="232" fontSize="13" fontWeight="900" fill={RED} style={halo}>电源短路！</text>}
      {/* 开关 */}
      <g className="handle" onClick={toggleSwitch} transform="translate(112, 360)">
        <rect x="-26" y="-34" width="70" height="52" fill="#FFFDF8" />
        <circle cx="-14" r="5" fill={INK} /><circle cx="30" r="5" fill={INK} />
        <line x1="-14" y1="0" x2={closed ? 30 : 24} y2={closed ? 0 : -24} stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <text x="8" y="34" fontSize="12" textAnchor="middle">开关 S（点我）</text>
      </g>
      {/* 电流表 */}
      <Meter x={120} y={90} kind="A" value={disp.A} range={3} />
      <text x={120} y={58} fontSize="13" fontWeight="700" textAnchor="middle" fill="#B3261E" style={halo}>{fmtA(meterA)}</text>
      {!series && (
        <>
          <Meter x={200} y={300} kind="A" sub="₁" value={disp.A1} range={3} />
          <text x={174} y={304} fontSize="13" fontWeight="700" textAnchor="end" fill="#B3261E" style={halo}>{fmtA(meterA1)}</text>
          <Meter x={330} y={300} kind="A" sub="₂" value={disp.A2} range={3} />
          <text x={304} y={304} fontSize="13" fontWeight="700" textAnchor="end" fill="#B3261E" style={halo}>{fmtA(meterA2)}</text>
        </>
      )}
      {/* 灯 */}
      <Bulb x={series ? 220 : 200} y={series ? 90 : 200} p={P1} />
      <text x={series ? 220 : 172} y={series ? 58 : 196} fontSize="13" textAnchor={series ? 'middle' : 'end'} style={halo}>灯1 {R1} Ω</text>
      <Bulb x={330} y={L2Y} p={P2} broken={fault === 'open'} />
      <text x={290} y={L2Y + 4} fontSize="13" textAnchor="end" style={halo}>灯2 {R2} Ω</text>
      {fault === 'open' && <text x={290} y={L2Y + 22} fontSize="12" fontWeight="700" textAnchor="end" fill={RED} style={halo}>灯丝断了</text>}
      {fault === 'short' && <text x={290} y={L2Y + 22} fontSize="12" fontWeight="700" textAnchor="end" fill={RED} style={halo}>被导线短路</text>}
    </g>
  );
  // ---- 水管一侧：形状和电路一样。水越蓝 = 水压越高（对应电位），管越细 = 电阻越大，水车转速 = 电流 ----
  const pHigh = disp.head;
  const pMid = !closed ? U : fault === 'open' ? U : r.U2; // 串联时灯 1 和灯 2 之间那一段
  const pLowLoop = closed ? 0 : U; // 阀门关上后，整个外管路都和水泵出口一样高压
  const wR = (rr: number) => clamp(120 / rr, 3, 16);
  const WIDE = 18;
  const b2On = on(L2) || (fault === 'short' && on(r.I));
  const water = series ? (
    <g>
      <Pipe d="M470 200V90H580" w={WIDE} p={pHigh} off={flow.main} on={on(r.I)} />
      <Pipe d="M580 90H700" w={wR(R1)} p={(pHigh + pMid) / 2} off={flow.main} on={on(r.I)} />
      <Pipe d="M700 90H790V160" w={WIDE} p={pMid} off={flow.main} on={on(r.I)} />
      <Pipe d="M790 160V290" w={wR(R2)} p={(pMid + pLowLoop) / 2} off={flow.b2} on={on(L2)} blocked={fault === 'open'} />
      {fault === 'short' && <Pipe d="M790 150H752V300H790" w={WIDE} p={pMid / 2} off={flow.by} on={on(r.I)} />}
      <Pipe d="M790 290V360H560" w={WIDE} p={pLowLoop} off={flow.main} on={on(r.I)} />
      <Pipe d="M560 360H470V250" w={WIDE} p={0} off={flow.main} on={on(r.I)} />
      <Wheel x={640} y={90} angle={flow.w1} />
      <Wheel x={790} y={225} angle={flow.w2} />
      <text x={640} y={62} fontSize="12" textAnchor="middle" style={halo}>细管 R₁ + 水车 1</text>
      <text x={770} y={232} fontSize="12" textAnchor="end" style={halo}>{fault === 'short' ? '' : 'R₂ + 水车 2'}</text>
    </g>
  ) : (
    <g>
      <Pipe d="M470 200V90H790V160" w={WIDE} p={pHigh} off={flow.b2w} on={b2On || on(L1)} />
      <Pipe d="M640 90V160" w={WIDE} p={pHigh} off={flow.b1} on={on(L1)} />
      <Pipe d="M640 160V290" w={wR(R1)} p={(pHigh + pLowLoop) / 2} off={flow.b1} on={on(L1)} />
      <Pipe d="M790 160V290" w={wR(R2)} p={(pHigh + pLowLoop) / 2} off={flow.b2} on={on(L2)} blocked={fault === 'open'} />
      {fault === 'short' && <Pipe d="M790 150H752V300H790" w={WIDE} p={pHigh / 2} off={flow.by} on={r.srcShort} />}
      <Pipe d="M640 290V360" w={WIDE} p={pLowLoop} off={flow.b1} on={on(L1)} />
      <Pipe d="M790 290V360H560" w={WIDE} p={pLowLoop} off={flow.b2w} on={b2On || on(L1)} />
      <Pipe d="M560 360H470V250" w={WIDE} p={0} off={flow.main} on={on(r.I)} />
      <Wheel x={640} y={225} angle={flow.w1} />
      <Wheel x={790} y={225} angle={flow.w2} />
      <text x={624} y={232} fontSize="12" textAnchor="end" style={halo}>R₁ + 水车 1</text>
      <text x={772} y={318} fontSize="12" textAnchor="end" style={halo}>{fault === 'short' ? '' : 'R₂ + 水车 2'}</text>
    </g>
  );
  const pipes = (
    <g>
      {water}
      {fault === 'open' && <text x={772} y={series ? 252 : 252} fontSize="12" fontWeight="700" textAnchor="end" fill={RED} style={halo}>堵住了</text>}
      {fault === 'short' && <text x={744} y={232} fontSize="12" fontWeight="700" textAnchor="end" fill={RED} style={halo}>旁边一根粗管</text>}
      {/* 水泵 = 电源 */}
      <g transform="translate(470, 225)">
        <circle r="26" fill={pc(pHigh)} stroke={r.srcShort ? RED : INK} strokeWidth="3" />
        <g transform={`rotate(${(flow.main * 2) % 360})`}>
          {[0, 120, 240].map((a) => <path key={a} d="M0 0L0 -20" stroke={INK} strokeWidth="4" strokeLinecap="round" transform={`rotate(${a})`} />)}
        </g>
        <path d="M-6 -36L0 -44L6 -36" fill="none" stroke={INK} strokeWidth="2.5" />
      </g>
      <text x={486} y={300} fontSize="12" style={halo}>水泵 = 电源</text>
      <text x={486} y={316} fontSize="12" style={halo}>压差 ≈ {fmt(pHigh, 1)} V</text>
      {/* 阀门 = 开关 */}
      <g className="handle" onClick={toggleSwitch}>
        <rect x="546" y="340" width="28" height="40" fill="transparent" />
        <rect x="552" y={closed ? 350 : 344} width="16" height={closed ? 20 : 32} rx="3" fill={closed ? GREEN : RED} stroke={INK} strokeWidth="2.5" />
      </g>
      <text x={560} y={398} fontSize="12" textAnchor="middle" style={halo}>阀门 = 开关（{closed ? '开着' : '关了'}）</text>
      <rect x="600" y="410" width="80" height="12" fill="url(#cir-p)" stroke={INK} strokeWidth="1.5" />
      <text x="594" y="420" fontSize="12" textAnchor="end">水压低</text>
      <text x="686" y="420" fontSize="12">水压高（电位高）</text>
      <text x="470" y="446" fontSize="12" fill="#3A3843">管子越细 = 电阻越大；水车转得越快 = 电流越大</text>
    </g>
  );
  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="电路与水管类比">
      <defs>
        <linearGradient id="cir-p"><stop offset="0" stopColor={pc(0)} /><stop offset="1" stopColor={pc(12)} /></linearGradient>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <line x1="432" y1="20" x2="432" y2={H - 20} stroke={INK} strokeWidth="2" strokeDasharray="6 8" opacity="0.3" />
      <text x="216" y="30" fontSize="17" textAnchor="middle" fontWeight="900">电路（{series ? '串联' : '并联'}）</text>
      <text x="630" y="30" fontSize="17" textAnchor="middle" fontWeight="900">对应的水管</text>
      {circuit}
      {pipes}
      <g transform="translate(20, 400)">
        <rect width="400" height="58" rx="6" fill="#fff" stroke={INK} strokeWidth="2" />
        <text x="12" y="22" fontSize="13">灯1：I₁ = <tspan fontWeight="700">{fmt(L1, 2)} A</tspan>，U₁ = <tspan fontWeight="700">{fmt(r.srcShort ? 0 : r.U1, 2)} V</tspan>，P₁ = <tspan fontWeight="700">{fmt(P1, 2)} W</tspan></text>
        <text x="12" y="44" fontSize="13">灯2：I₂ = <tspan fontWeight="700">{fmt(L2, 2)} A</tspan>，U₂ = <tspan fontWeight="700">{fmt(fault === 'none' ? r.U2 : 0, 2)} V</tspan>，P₂ = <tspan fontWeight="700">{fmt(P2, 2)} W</tspan></text>
      </g>
    </svg>
  );
  const say = r.srcShort
    ? <>危险！并联时把灯 2 短路，等于用一根导线把电源正负极直接连起来：电流<b>极大</b>，两盏灯都不亮，电源和导线会发热烧坏。水管里就像水泵旁边开了一根超粗的管子，水全从那里冲走，水泵的压差撑不住。实际电路中绝对不允许这样接。</>
    : !closed
      ? <>开关断开，电路里没有电流，两盏灯都灭了。水管里阀门关上，水车停转；关上的阀门两边水压差最大，就像断开的开关两端有电压。</>
      : fault === 'open'
        ? (series
          ? <>串联时灯 2 断路：只有一条路，断了一处就全停，两盏灯都灭，电流表示数 0。但电压表示数接近电源电压 {U} V，因为它经过灯 1 接到了电源两端。检查串联电路故障时，「电流为 0、电压表有示数」说明电压表并联的那一段断了。</>
          : <>并联时灯 2 断路，只断了自己那条支路：A₂ 示数变 0，灯 1 照样亮，A₁ 还是 {fmt(r.I1, 2)} A，干路电流减小为 {fmt(r.I, 2)} A。各支路互不影响。</>)
        : fault === 'short'
          ? <>串联时把灯 2 短路：电流从旁边的导线走，灯 2 熄灭，它两端电压（电压表示数）为 0。总电阻只剩 R₁ = {R1} Ω，电流变大为 {fmt(r.I, 2)} A，灯 1 变得更亮。</>
          : last === 'r2up' && series
            ? <>R₂ 变大，总电阻变大，电流变小为 {fmt(r.I, 3)} A：两盏灯一起变暗，两个水车一起变慢。同时 R₂ 分到的电压变多（{fmt(r.U2, 2)} V）：串联分压，电阻越大分得越多。</>
            : last === 'r2' && !series
              ? <>并联时调 R₂，只改变灯 2 这条支路的电流（I₂ = {fmt(r.I2, 2)} A）；灯 1 两端仍是电源电压 {U} V，A₁ 一直是 {fmt(r.I1, 2)} A。干路电流 I = I₁ + I₂ = {fmt(r.I, 2)} A。</>
              : series
                ? <>串联只有一条路，电流处处相等，都是 {fmt(r.I, 3)} A。电压按电阻分：U₁ : U₂ = {fmt(r.U1, 2)} : {fmt(r.U2, 2)} = R₁ : R₂。右边的水先流过细管 R₁ 再流过 R₂，两个水车转得一样快。试试把 R₂ 调大。</>
                : <>并联有两条路：每条支路两端电压都等于电源电压 {U} V，电流按 I = U/R 分配：I₁ = {fmt(r.I1, 2)} A，I₂ = {fmt(r.I2, 2)} A，干路 I = {fmt(r.I, 2)} A。总电阻 {fmt(r.Rt, 2)} Ω 比任何一条支路的电阻都小。</>;

  return (
    <ItemShell
      id="circuit"
      stage={stage}
      tasks={tasks}
      mood={r.srcShort ? 'oops' : fault !== 'none' ? 'think' : 'happy'}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={changeMode} options={[['series', '串联'], ['parallel', '并联']]} />
          <Seg value={fault} onChange={changeFault} options={[['none', '正常'], ['open', '灯2断路'], ['short', '灯2短路']]} />
          <button type="button" className="btn sm" onClick={toggleSwitch}>{closed ? '断开开关' : '闭合开关'}</button>
          <Slider label="电压 U" value={U} min={2} max={12} unit="V" onChange={(v) => { setU(v); setLast('start'); }} color="var(--tomato)" />
          <Slider label="R₁" value={R1} min={5} max={40} step={5} unit="Ω" onChange={(v) => { setR1(v); setLast('start'); }} color="var(--sun)" />
          <Slider label="R₂" value={R2} min={5} max={40} step={5} unit="Ω" onChange={changeR2} color="var(--grape)" />
        </>
      }
      readout={
        <Readout items={[
          ['总电阻', r.srcShort ? '≈ 0 Ω' : Number.isFinite(r.Rt) ? `${fmt(r.Rt, 2)} Ω` : '断路'],
          ['干路电流 I', fmtA(meterA)],
          ['I₁ / I₂', `${fmt(L1, 2)} / ${fmt(L2, 2)} A`],
          ['电压表示数', `${fmt(meterV, 2)} V`],
        ]} />
      }
      side={
        <Problem
          q="把 R₁ = 10 Ω 和 R₂ = 20 Ω 串联在 6 V 电源上，求电路中的电流和 R₂ 两端的电压。"
          fields={[{ label: 'I', answer: 0.2, unit: 'A' }, { label: 'U₂', answer: 4, unit: 'V' }]}
          hint="串联总电阻 R = R₁ + R₂，电流处处相等。"
          solution={<p>R = 30 Ω，I = 6/30 = 0.2 A，U₂ = 0.2 × 20 = 4 V。串联分压：电阻越大分到的电压越多，就像越细的管子两端水压差越大。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

const pc = (p: number) => {
  const k = clamp(p / 12, 0, 1);
  const c = (a: number, b: number) => Math.round(a + (b - a) * k);
  return `rgb(${c(232, 46)}, ${c(246, 127)}, ${c(255, 214)})`;
};

/** 一段水管：外面黑边，里面按水压上色，再叠一条随电流移动的虚线表示水流。 */
function Pipe({ d, w, p, off, on, blocked }: { d: string; w: number; p: number; off: number; on: boolean; blocked?: boolean }) {
  return (
    <g fill="none" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth={w + 5} />
      <path d={d} stroke={pc(p)} strokeWidth={w} />
      {on && !blocked && <path d={d} stroke="#0B3F96" strokeWidth={Math.min(3, w * 0.5)} strokeDasharray="6 14" strokeDashoffset={-(off % 20)} strokeLinecap="round" opacity="0.7" />}
      {blocked && <path d={d} stroke={RED} strokeWidth={w + 5} strokeDasharray="10 200" strokeDashoffset="-60" />}
    </g>
  );
}

const glow = (p: number) => clamp(Math.sqrt(p / 7.2), 0, 1);

/** 一段导线；on 时在上面画移动的蓝色虚线表示电流，off 是相位（像素）。 */
function Wire({ d, off, on, color = BLUE, w = 3 }: { d: string; off: number; on: boolean; color?: string; w?: number }) {
  return (
    <g fill="none" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth={w} />
      {on && <path d={d} stroke={color} strokeWidth={w} strokeDasharray="8 12" strokeDashoffset={-off} strokeLinecap="round" />}
    </g>
  );
}

function Bulb({ x, y, p, broken }: { x: number; y: number; p: number; broken?: boolean }) {
  const g = broken ? 0 : glow(p);
  return (
    <g transform={`translate(${x}, ${y})`}>
      {g > 0.02 && <circle r={24 + g * 22} fill="#FFD43B" opacity={g * 0.4} />}
      <circle r="20" fill={g > 0.02 ? `rgb(255, ${Math.round(215 + 35 * g)}, ${Math.round(120 + 110 * g)})` : '#E8E6EE'} stroke={INK} strokeWidth="3" />
      {broken
        ? <path d="M-9 4q3-10 6-3M9 4q-3-10-6-3" fill="none" stroke={INK} strokeWidth="2.5" />
        : <path d="M-9 4q4-12 9 0t9 0" fill="none" stroke={INK} strokeWidth="2.5" />}
      <path d="M-14-14L14 14M14-14L-14 14" stroke={INK} strokeWidth="1.5" opacity="0.35" />
    </g>
  );
}

/** 指针式电表：指针按 value / range 偏转；超过量程时指针打到头。 */
function Meter({ x, y, kind, value, range, sub }: { x: number; y: number; kind: 'A' | 'V'; value: number; range: number; sub?: string }) {
  const over = value > range * 1.02;
  const a = ((clamp(value / range, 0, 1.08) - 0.5) * 100 * Math.PI) / 180;
  return (
    <g transform={`translate(${x}, ${y})`}>
      <circle r="20" fill="#fff" stroke={over ? RED : INK} strokeWidth="3" />
      <path d="M-13.8 -6.4A15 15 0 0 1 13.8 -6.4" fill="none" stroke={INK} strokeWidth="1.5" />
      <line x1="0" y1="4" x2={Math.sin(a) * 15} y2={4 - Math.cos(a) * 15} stroke={over ? RED : '#E2392B'} strokeWidth="2.5" strokeLinecap="round" />
      <circle cy="4" r="2.5" fill={INK} />
      <text y="17" fontSize="12" fontWeight="900" textAnchor="middle">{kind}{sub}</text>
    </g>
  );
}

/** 水车：转速和流过它的电流成正比。 */
function Wheel({ x, y, angle }: { x: number; y: number; angle: number }) {
  return (
    <g transform={`translate(${x}, ${y}) rotate(${angle})`}>
      <circle r="15" fill="#FFD43B" stroke={INK} strokeWidth="3" />
      {[0, 60, 120].map((a) => <line key={a} x1="-13" y1="0" x2="13" y2="0" stroke={INK} strokeWidth="3" transform={`rotate(${a})`} />)}
    </g>
  );
}
