import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';
const SOFT = '#6B6874', PAPER = '#FFFDF8', MUTED = '#F4F1EA';

type Mode = 'mem' | 'cond' | 'syn';

/* ---------- 膜电位模型 ---------- */
// 膜内 Na⁺、K⁺ 浓度（mmol/L）；静息时、动作电位峰值时膜对 K⁺ 的相对通透性（以 Na⁺ 为 1）。
// 膜电位按 Goldman 方程算：V = 61.5·lg[(P_K·[K⁺]外 + P_Na·[Na⁺]外)/(P_K·[K⁺]内 + P_Na·[Na⁺]内)]。
// 取这组参数时，正常胞外液（Na⁺ 145、K⁺ 5）下静息电位正好 −70 mV，动作电位峰值正好 +30 mV。
const NA_IN = 15, K_IN = 140, PK_REST = 0.036, PK_PEAK = 0.2324;
const VTH = -55; // 阈电位
const THRESH = 20; // 阈刺激强度
const T0 = -1, T_PEAK = 0.9, T_REP = 2.6, T_END = 5, T_SUB = 4; // 时间（ms）：刺激在 0
const ghk = (naO: number, kO: number, pk: number) => 61.5 * Math.log10((pk * kO + naO) / (pk * K_IN + NA_IN));
const vRestOf = (naO: number, kO: number) => ghk(naO, kO, PK_REST);
const vPeakOf = (naO: number, kO: number) => ghk(naO, kO, PK_PEAK);
const smooth = (u: number) => { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); };
const mv = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v))}`;

/** 一次刺激的参数和它进行到的时间。fired：这次刺激会不会产生动作电位。 */
type Run = { t: number; fired: boolean; stim: number; naO: number; kO: number; ttx: boolean };
type Ph = 'rest' | 'depol' | 'repol' | 'recover' | 'sub' | 'block';

/** 膜电位随时间的变化：阈上刺激是标准的动作电位曲线，阈下刺激（或 Na⁺ 通道被阻断）只有一个被动的小波动。 */
const vAt = (r: Run, t: number) => {
  const vr = vRestOf(r.naO, r.kO);
  if (t <= 0) return vr;
  if (!r.fired) {
    const d = Math.min(0.6 * r.stim, VTH - 0.5 - vr); // 阈下刺激最多把膜电位抬到阈值以下一点
    return vr + d * (t / 0.35) * Math.exp(1 - t / 0.35);
  }
  const vp = vPeakOf(r.naO, r.kO), vm = vr - 8;
  if (t < T_PEAK) return vr + (vp - vr) * smooth(t / T_PEAK);
  if (t < T_REP) return vp + (vm - vp) * smooth((t - T_PEAK) / (T_REP - T_PEAK));
  if (t < T_END) { const u = (t - T_REP) / (T_END - T_REP); return vr - 8 * (1 - u) * (1 - u); }
  return vr;
};
const phaseOf = (r: Run): Ph => {
  if (r.t < 0 || r.t >= (r.fired ? T_END : T_SUB)) return 'rest';
  if (r.ttx) return 'block';
  if (!r.fired) return 'sub';
  return r.t < T_PEAK ? 'depol' : r.t < T_REP ? 'repol' : 'recover';
};
const PH_INFO: Record<Ph, { name: string; color: string; lines: string[]; status: string }> = {
  rest: { name: '静息', color: VIOLET, lines: ['K⁺ 通道开放，K⁺ 外流', '协助扩散：顺浓度梯度，不耗能', '膜外正、膜内负'], status: 'K⁺ 通道开放 · K⁺ 外流 · 协助扩散' },
  depol: { name: '去极化', color: ORANGE, lines: ['Na⁺ 通道开放，Na⁺ 内流', '协助扩散：顺浓度梯度，不耗能', '膜外负、膜内正'], status: 'Na⁺ 通道开放 · Na⁺ 内流 · 协助扩散' },
  repol: { name: '复极化', color: VIOLET, lines: ['Na⁺ 通道关闭，K⁺ 通道开放，K⁺ 外流', '协助扩散：顺浓度梯度，不耗能', '膜电位下降，回到外正内负'], status: 'K⁺ 通道开放 · K⁺ 外流 · 协助扩散' },
  recover: { name: '恢复', color: GREEN, lines: ['钠钾泵：3 个 Na⁺ 排出、2 个 K⁺ 吸收', '主动运输：逆浓度梯度，耗能', '恢复静息时的离子分布'], status: '钠钾泵工作 · 3 Na⁺ 出、2 K⁺ 进 · 主动运输' },
  sub: { name: '阈下反应', color: SOFT, lines: ['Na⁺ 通道只打开一点，少量 Na⁺ 内流', '膜电位小幅升高后又恢复', '没有达到阈值，不产生动作电位'], status: 'Na⁺ 通道只开一点 · 少量 Na⁺ 内流' },
  block: { name: '通道被阻断', color: RED, lines: ['Na⁺ 通道被河豚毒素阻断', 'Na⁺ 不能内流，膜电位只被动升高', '不产生动作电位'], status: 'Na⁺ 通道被河豚毒素阻断 · Na⁺ 不能内流' },
};

/* ---------- 膜上的离子 ---------- */
const NA_CH = 120, K_CH = 250, PUMP = 390, MEM_TOP = 150, MEM_BOT = 182, MEM_MID = 166;
type Ion = { kind: 'Na' | 'K'; home: [number, number]; away?: [number, number] };
// 膜外 Na⁺ 多、K⁺ 少，膜内 K⁺ 多、Na⁺ 少。带 away 的离子会穿过通道到另一侧，再由钠钾泵送回来。
const IONS: Ion[] = [
  { kind: 'Na', home: [72, 126], away: [118, 232] },
  { kind: 'Na', home: [104, 98], away: [96, 262] },
  { kind: 'Na', home: [150, 126], away: [146, 262] },
  { kind: 'Na', home: [318, 98] },
  { kind: 'Na', home: [452, 126] },
  { kind: 'Na', home: [430, 98] },
  { kind: 'Na', home: [452, 262] },
  { kind: 'Na', home: [64, 226] },
  { kind: 'K', home: [222, 226], away: [226, 100] },
  { kind: 'K', home: [280, 226], away: [276, 100] },
  { kind: 'K', home: [64, 256] },
  { kind: 'K', home: [150, 226] },
  { kind: 'K', home: [330, 256] },
  { kind: 'K', home: [452, 226] },
  { kind: 'K', home: [200, 100] },
  { kind: 'K', home: [372, 100] },
];
/** 离子从 from 出发，先到通道口，穿过通道，再到 to。u 从 0 到 1。 */
const pathPos = (from: [number, number], to: [number, number], cx: number, u: number): [number, number] => {
  const my = from[1] < MEM_MID ? 136 : 196, ty = from[1] < MEM_MID ? 196 : 136;
  if (u < 0.3) { const k = smooth(u / 0.3); return [from[0] + (cx - from[0]) * k, from[1] + (my - from[1]) * k]; }
  if (u < 0.7) { const k = (u - 0.3) / 0.4; return [cx, my + (ty - my) * k]; }
  const k = smooth((u - 0.7) / 0.3);
  return [cx + (to[0] - cx) * k, ty + (to[1] - ty) * k];
};
const ionPos = (ion: Ion, ph: Ph, t: number): [number, number] => {
  if (!ion.away || ph === 'rest' || ph === 'sub' || ph === 'block') return ion.home;
  const [home, away] = [ion.home, ion.away];
  if (ion.kind === 'Na') {
    if (ph === 'depol') return pathPos(home, away, NA_CH, t / T_PEAK);
    return pathPos(away, home, PUMP, (t - T_REP) / (T_END - T_REP));
  }
  if (ph === 'repol') return pathPos(home, away, K_CH, (t - T_PEAK) / (T_REP - T_PEAK));
  return pathPos(away, home, PUMP, (t - T_REP) / (T_END - T_REP));
};

/* ---------- 传导与电表 ---------- */
const CM = 92.5, PX = (cm: number) => 40 + cm * CM; // 神经纤维 8 cm 长，画在 x = 40 … 780
const SPEED = 5, BAND = 1; // 传导速度 5 cm/ms（50 m/s），兴奋区宽 1 cm
type Cond = { tau: number; ang: number; av: number; trace: [number, number][]; events: { tau: number; sign: number }[]; prev: number; peak: number };
const condEnd = (xs: number) => (Math.max(xs, 8 - xs) + BAND) / SPEED;
const excited = (x: number, xs: number, tau: number) => {
  const e = 1e-6;
  return (x >= xs - SPEED * tau - BAND - e && x <= xs - SPEED * tau + e) || (x >= xs + SPEED * tau - e && x <= xs + SPEED * tau + BAND + e);
};

/* ---------- 小部件 ---------- */
function Arrow({ x1, y1, x2, y2, color = INK, w = 3, dash }: { x1: number; y1: number; x2: number; y2: number; color?: string; w?: number; dash?: boolean }) {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * 7} y2={y2 - uy * 7} stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={dash ? '5 4' : undefined} />
      <path d={`M${x2} ${y2}l${-ux * 10 - uy * 5.5} ${-uy * 10 + ux * 5.5}l${uy * 11} ${-ux * 11}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}
function Card({ x, y, w, h, title, color }: { x: number; y: number; w: number; h: number; title?: string; color?: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {title && <text x={x + 12} y={y + 21} fontSize="13" fontWeight="700" fill={color ?? INK}>{title}</text>}
    </g>
  );
}
const Bolt = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => (
  <path d={`M${x + 3 * s} ${y - 9 * s}L${x - 5 * s} ${y + 1 * s}h${5 * s}l${-2 * s} ${8 * s}l${9 * s} ${-11 * s}h${-5 * s}z`} fill={INK} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
);

/**
 * 兴奋的产生与传导：膜电位（Na⁺ 内流、K⁺ 外流、钠钾泵，全或无）、神经纤维上的双向传导与电流表、突触的单向传递。
 */
export default function Nerve() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('mem');
  // —— 膜电位 ——
  const [stim, setStim] = useState(25);
  const [naO, setNaO] = useState(145);
  const [kO, setKO] = useState(5);
  const [ttx, setTtx] = useState(false);
  const [run, setRun] = useState<Run>({ t: T0, fired: false, stim: 25, naO: 145, kO: 5, ttx: false });
  const [ghost, setGhost] = useState<Run | null>(null);
  const [playing, setPlaying] = useState(false);
  const [log, setLog] = useState<{ stim: number; ttx: boolean; fired: boolean; peak: number }[]>([]);
  const runRef = useRef(run);
  runRef.current = run;
  // —— 传导与电表 ——
  const [xa, setXa] = useState(3.4);
  const [xb, setXb] = useState(5.6);
  const [xs, setXs] = useState(1.6);
  const [cond, setCond] = useState<Cond>({ tau: -1, ang: 0, av: 0, trace: [], events: [], prev: 0, peak: 0 });
  const [firing, setFiring] = useState(false);
  const condRef = useRef(cond);
  condRef.current = cond;
  const cfg = useRef({ xa, xb, xs });
  cfg.current = { xa, xb, xs };
  const seen = useState(() => ({ two: false, zero: false }))[0];
  // —— 突触 ——
  const [dir, setDir] = useState<'pre' | 'post'>('pre');
  const [sp, setSp] = useState(0);
  const [spPlay, setSpPlay] = useState(false);
  const spRef = useRef(0);
  const { tasks, complete } = useTasks('nerve', [
    '给一次阈上刺激，看完动作电位的产生与恢复',
    '改变胞外 Na⁺ 浓度，再给一次刺激，看峰值怎么变',
    '在传导模式里让电表偏转两次，再找到不偏转的刺激位置',
    '算出练一练里的答案',
  ]);

  /* ---------- 膜电位：操作 ---------- */
  const vr = vRestOf(naO, kO), vp = vPeakOf(naO, kO);
  const ph = phaseOf(run);
  const V = vAt(run, run.t);
  const willFire = !ttx && stim >= THRESH;

  const fire = () => {
    if (runRef.current.t > T0) setGhost(runRef.current);
    sfx.zap();
    const next: Run = { t: T0, fired: willFire, stim, naO, kO, ttx };
    runRef.current = next;
    setRun(next);
    setPlaying(true);
  };
  /** 改参数：回到静息状态，上一次的曲线留作虚线对比。 */
  const change = (patch: Partial<Pick<Run, 'stim' | 'naO' | 'kO' | 'ttx'>>) => {
    if (runRef.current.t > T0) setGhost(runRef.current);
    setPlaying(false);
    const next: Run = { ...runRef.current, ...patch, t: T0, fired: false };
    runRef.current = next;
    setRun(next);
  };
  useRaf(playing, (dt) => {
    const r = runRef.current;
    const end = r.fired ? T_END : T_SUB;
    const nt = Math.min(end, r.t + dt * 1.25); // 慢放：1 ms 约 0.8 s
    const before = phaseOf(r);
    const next = { ...r, t: nt };
    runRef.current = next;
    setRun(next);
    const after = phaseOf(next);
    if (after !== before && after !== 'rest') sfx.pop();
    if (nt >= end) {
      setPlaying(false);
      const rest = vRestOf(r.naO, r.kO);
      const peak = r.fired ? vPeakOf(r.naO, r.kO) : rest + Math.min(0.6 * r.stim, VTH - 0.5 - rest);
      setLog((l) => [...l.slice(-3), { stim: r.stim, ttx: r.ttx, fired: r.fired, peak }]);
      if (r.fired) { sfx.ding(); complete(0); if (r.naO !== 145) complete(1); } else sfx.fail();
    }
  });
  const resetMem = () => {
    sfx.tap();
    setPlaying(false);
    setStim(25); setNaO(145); setKO(5); setTtx(false);
    const next: Run = { t: T0, fired: false, stim: 25, naO: 145, kO: 5, ttx: false };
    runRef.current = next;
    setRun(next);
    setGhost(null);
    setLog([]);
  };

  /* ---------- 顶部：现在在讲哪一步 ---------- */
  const strip = (() => {
    const steps = mode === 'mem' ? ['静息', '去极化', '复极化', '恢复'] : mode === 'syn' ? ['电信号', '化学信号', '电信号'] : [];
    const cur = mode === 'mem' ? (ph === 'rest' ? 0 : ph === 'repol' ? 2 : ph === 'recover' ? 3 : 1)
      : mode === 'syn' ? (sp <= 0 ? -1 : sp <= 0.25 ? 0 : sp <= 0.7 ? 1 : 2) : -1;
    const title = mode === 'mem' ? '神经纤维的膜电位' : mode === 'cond' ? '神经纤维：兴奋以局部电流的形式双向传导' : '突触：兴奋在神经元之间的传递';
    let x = 796;
    const chips = steps.map((t, i) => {
      const w = t.length * 13 + 16;
      x -= w;
      const el = (
        <g key={i}>
          <rect x={x} y={14} width={w} height={26} rx="5" fill={i === cur ? INK : '#fff'} stroke={INK} strokeWidth="2" />
          <text x={x + w / 2} y={32} fontSize="13" fontWeight="700" textAnchor="middle" fill={i === cur ? '#fff' : SOFT}>{t}</text>
        </g>
      );
      x -= 22;
      return el;
    });
    return (
      <g>
        <rect x="8" y="6" width="804" height="42" rx="6" fill={MUTED} stroke={INK} strokeWidth="2" />
        <text x="22" y="33" fontSize="14" fontWeight="700">{title}</text>
        {mode === 'cond'
          ? <text x="796" y="32" fontSize="13" fontWeight="700" textAnchor="end" fill={BLUE}>膜外：未兴奋 → 兴奋　　膜内：兴奋 → 未兴奋</text>
          : chips}
      </g>
    );
  })();

  /* ---------- 画面一：膜电位 ---------- */
  const memView = () => {
    const info = PH_INFO[ph];
    const naGap = ph === 'depol' ? 14 : ph === 'sub' ? 8 : 5;
    const kGap = ph === 'repol' ? 14 : ph === 'rest' || ph === 'sub' || ph === 'block' ? 8 : 5;
    const pumpOn = ph === 'recover';
    const cx0 = 66, cx1 = 792, cy0 = 330, cy1 = 424;
    const px = (t: number) => cx0 + ((t - T0) / (T_END - T0)) * (cx1 - cx0);
    const py = (v: number) => cy1 - ((v + 90) / 150) * (cy1 - cy0);
    const curve = (r: Run, t1: number) => {
      let d = '';
      for (let i = 0; i <= 160; i++) {
        const t = T0 + ((t1 - T0) * i) / 160;
        d += `${i ? 'L' : 'M'}${px(t).toFixed(1)} ${py(vAt(r, t)).toFixed(1)}`;
      }
      return d;
    };
    const ghostDiffers = ghost !== null && (ghost.stim !== run.stim || ghost.naO !== run.naO || ghost.kO !== run.kO || ghost.ttx !== run.ttx);
    const bands: [number, number, string, string][] = [[0, T_PEAK, '去极化 Na⁺ 内流', ORANGE], [T_PEAK, T_REP, '复极化 K⁺ 外流', VIOLET], [T_REP, T_END, '恢复 钠钾泵（主动运输）', GREEN]];
    const Channel = (cx: number, gap: number, open: boolean) => (
      <>
        <rect x={cx - gap - 18} y={145} width="18" height="42" rx="7" fill={open ? cx === NA_CH ? BLUE : GREEN : '#C9CEDA'} stroke={INK} strokeWidth="2.5" />
        <rect x={cx + gap} y={145} width="18" height="42" rx="7" fill={open ? cx === NA_CH ? BLUE : GREEN : '#C9CEDA'} stroke={INK} strokeWidth="2.5" />
      </>
    );
    return (
      <g>
        {/* 细胞外液、细胞膜、细胞内液 */}
        <rect x="14" y="60" width="486" height="232" rx="6" fill="#EAF4FF" />
        <rect x="14" y={MEM_BOT} width="486" height="110" fill="#FFF1DC" />
        <rect x="14" y={MEM_TOP} width="486" height={MEM_BOT - MEM_TOP} fill="#FBE7B0" stroke={INK} strokeWidth="2" />
        <line x1="20" x2="494" y1={MEM_TOP} y2={MEM_TOP} stroke="#D9A441" strokeWidth="8" strokeLinecap="round" strokeDasharray="0 11" />
        <line x1="20" x2="494" y1={MEM_BOT} y2={MEM_BOT} stroke="#D9A441" strokeWidth="8" strokeLinecap="round" strokeDasharray="0 11" />
        <rect x="14" y="60" width="486" height="232" rx="6" fill="none" stroke={INK} strokeWidth="2.5" />
        <text x="24" y="76" fontSize="12" fontWeight="700" fill={SOFT}>细胞外液（Na⁺ 多、K⁺ 少）</text>
        <text x="24" y="284" fontSize="12" fontWeight="700" fill={SOFT}>细胞内液（K⁺ 多、Na⁺ 少）</text>
        <text x="494" y="284" fontSize="12" fontWeight="700" textAnchor="end" fill={info.color}>{info.status}</text>
        <text x="494" y="76" fontSize="12" fontWeight="700" textAnchor="end" fill={pumpOn ? GREEN : SOFT}>钠钾泵：3 Na⁺ 出、2 K⁺ 进</text>
        <text x="470" y="171" fontSize="12" fontWeight="700" textAnchor="middle" fill="#8A6D00">细胞膜</text>
        {/* 通道和泵 */}
        {Channel(NA_CH, naGap, ph === 'depol' || ph === 'sub')}
        {Channel(K_CH, kGap, kGap > 5)}
        {ttx && <path d={`M${NA_CH - 8} 158l16 16m0 -16l-16 16`} stroke={RED} strokeWidth="4" strokeLinecap="round" />}
        <rect x={PUMP - 30} y={144} width="60" height="44" rx="14" fill={pumpOn ? GREEN : '#9AA3B5'} stroke={INK} strokeWidth="2.5" />
        <text x={PUMP} y={171} fontSize="14" fontWeight="900" textAnchor="middle" fill="#fff">泵</text>
        {pumpOn && (
          <>
            <Arrow x1={PUMP - 44} y1={206} x2={PUMP - 44} y2={186} color={ORANGE} />
            <Arrow x1={PUMP + 44} y1={186} x2={PUMP + 44} y2={206} color={VIOLET} />
          </>
        )}
        <text x={ph === 'block' ? 76 : 64} y="201" fontSize="12" fontWeight="700" textAnchor="middle" fill={ph === 'block' ? RED : INK}>{ph === 'block' ? 'Na⁺ 通道（被阻断）' : 'Na⁺ 通道'}</text>
        <text x="194" y="201" fontSize="12" fontWeight="700" textAnchor="middle">K⁺ 通道</text>
        <text x="310" y="201" fontSize="12" fontWeight="700" textAnchor="middle">钠钾泵</text>
        {/* 离子 */}
        {IONS.map((ion, i) => {
          const [x, y] = ionPos(ion, ph, run.t);
          return (
            <g key={i}>
              <circle cx={x} cy={y} r="11" fill={ion.kind === 'Na' ? ORANGE : VIOLET} stroke={INK} strokeWidth="1.5" />
              <text x={x} y={y + 4} fontSize="11" fontWeight="900" textAnchor="middle" fill="#fff">{ion.kind === 'Na' ? 'Na⁺' : 'K⁺'}</text>
            </g>
          );
        })}
        {/* 刺激电极：点一下就给一次刺激 */}
        <g className="handle" onPointerDown={fire} style={{ cursor: 'pointer' }}>
          <rect x="8" y="82" width="44" height="72" fill="transparent" />
          <rect x="14" y="100" width="30" height="34" rx="5" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          <Bolt x={29} y={117} />
          <line x1="29" y1="134" x2="29" y2="150" stroke={INK} strokeWidth="3" />
          <text x="29" y="95" fontSize="12" fontWeight="700" textAnchor="middle">刺激</text>
        </g>

        {/* 右：现在发生什么 */}
        <Card x={512} y={60} w={294} h={110} title={`现在：${info.name}`} color={info.color} />
        {info.lines.map((t, i) => <text key={i} x="524" y={104 + i * 20} fontSize="12.5" fontWeight={i === 0 ? 700 : 500}>{t}</text>)}
        <Card x={512} y={178} w={294} h={114} title="全或无 · 刺激记录" />
        {log.length === 0 && <text x="524" y="224" fontSize="12" fill={SOFT}>阈下刺激不产生动作电位；</text>}
        {log.length === 0 && <text x="524" y="242" fontSize="12" fill={SOFT}>阈上刺激产生的动作电位一样大。</text>}
        {log.map((l, i) => (
          <text key={i} x="524" y={224 + i * 18} fontSize="12" fontWeight="700" fill={l.fired ? INK : SOFT}>
            强度 {l.stim}（{l.ttx ? '毒素' : l.stim >= THRESH ? '阈上' : '阈下'}）→ {l.fired ? `峰值 ${mv(l.peak)} mV` : `无动作电位（最高 ${mv(l.peak)}）`}
          </text>
        ))}

        {/* 下：膜电位—时间曲线 */}
        <Card x={14} y={300} w={792} h={152} title="膜电位 / mV" />
        {[-80, -40, 0, 40].map((v) => (
          <g key={v}>
            <line x1={cx0} x2={cx1} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity={v === 0 ? 0.45 : 0.1} strokeDasharray={v === 0 ? '5 4' : undefined} />
            <text x={cx0 - 6} y={py(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v > 0 ? `+${v}` : v < 0 ? `−${-v}` : 0}</text>
          </g>
        ))}
        {[0, 1, 2, 3, 4, 5].map((t) => <text key={t} x={px(t)} y={cy1 + 14} fontSize="11" textAnchor="middle" fill={SOFT}>{t}</text>)}
        <text x={cx0} y={cy1 + 23} fontSize="11" fill={SOFT}>t / ms</text>
        <text x={px(0)} y={cy1 + 23} fontSize="11" fontWeight="700" textAnchor="middle" fill="#8A6D00">刺激</text>
        <path d={`M${cx0} ${cy0}V${cy1}H${cx1}`} fill="none" stroke={INK} strokeWidth="2" />
        <line x1={cx0} x2={cx1} y1={py(VTH)} y2={py(VTH)} stroke={RED} strokeWidth="1.2" strokeDasharray="3 4" />
        <text x={cx0 + 4} y={py(VTH) - 4} fontSize="11" fill={RED}>阈值 −55</text>
        <line x1={cx0} x2={cx1} y1={py(vRestOf(run.naO, run.kO))} y2={py(vRestOf(run.naO, run.kO))} stroke={SOFT} strokeWidth="1.2" strokeDasharray="3 4" />
        <text x={cx1 - 4} y={py(vRestOf(run.naO, run.kO)) - 4} fontSize="11" textAnchor="end" fill={SOFT}>静息 {mv(vRestOf(run.naO, run.kO))}</text>
        {run.fired && run.t >= 0 && bands.map(([a, b, t, c]) => (
          <g key={t}>
            <rect x={px(a)} y={cy0} width={px(b) - px(a)} height={cy1 - cy0} fill={c} fillOpacity="0.1" />
            <text x={(px(a) + px(b)) / 2} y={cy0 - 8} fontSize="11.5" fontWeight="700" textAnchor="middle" fill={c}>{t}</text>
          </g>
        ))}
        {run.fired && run.t >= 0 && <text x={px(-0.5)} y={cy0 - 8} fontSize="11.5" fontWeight="700" textAnchor="middle" fill={VIOLET}>静息</text>}
        {ghostDiffers && ghost && <path d={curve(ghost, T_END)} fill="none" stroke="#9AA3B5" strokeWidth="2.5" strokeDasharray="6 5" strokeLinejoin="round" />}
        {run.t > T0 && <path d={curve(run, run.t)} fill="none" stroke={BLUE} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />}
        {run.fired && run.t > 1.7 && <text x={px(T_PEAK)} y={py(vPeakOf(run.naO, run.kO)) - 8} fontSize="12" fontWeight="700" textAnchor="middle" fill={BLUE}>峰值 {mv(vPeakOf(run.naO, run.kO))}</text>}
        <circle cx={px(run.t)} cy={py(V)} r="5" fill={RED} stroke={INK} strokeWidth="2" />
        <text x={px(run.t) + (run.t > 3.6 ? -9 : 9)} y={py(V) - 9} fontSize="12" fontWeight="900" textAnchor={run.t > 3.6 ? 'end' : 'start'} fill={RED} paintOrder="stroke" stroke="#fff" strokeWidth="4" strokeLinejoin="round">{mv(V)}</text>
        {ghostDiffers && ghost && <text x={cx1 - 6} y={cy0 + 14} fontSize="11" textAnchor="end" fill="#9AA3B5">虚线：上一次（强度 {ghost.stim}，Na⁺ {ghost.naO}，K⁺ {ghost.kO}）</text>}
      </g>
    );
  };

    /* ---------- 传导与电表：操作 ---------- */
  const grabAt = (which: 'a' | 'b' | 's') => (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const cm = (p.x - 40) / CM;
      if (which === 'a') setXa(clamp(Math.round(cm * 10) / 10, 0.4, xb - 0.6));
      else if (which === 'b') setXb(clamp(Math.round(cm * 10) / 10, xa + 0.6, 7.6));
      else setXs(clamp(Math.round(cm * 10) / 10, 0.4, 7.6));
    });
  };
  const startCond = () => {
    sfx.zap();
    condRef.current = { tau: 0, ang: 0, av: 0, trace: [], events: [], prev: 0, peak: 0 };
    setCond(condRef.current);
    setFiring(true);
  };
  const swings = cond.events.filter((e) => e.sign !== 0).length;
  useRaf(firing, (dt) => {
    const c = condRef.current, end = condEnd(xs);
    const tau = c.tau + dt * 0.6; // 慢放：1 ms 约 1.7 秒
    const diff = (excited(xb, xs, tau) ? 1 : 0) - (excited(xa, xs, tau) ? 1 : 0); // B 极兴奋为正
    const target = diff * 30;
    let ang = c.ang, av = c.av;
    for (let i = 0; i < 2; i++) { av += (140 * (target - ang) - 16 * av) * (dt / 2); ang += av * (dt / 2); }
    const sgn = Math.sign(diff);
    const events = sgn !== 0 && sgn !== c.prev ? [...c.events, { tau, sign: sgn }] : c.events;
    const next: Cond = { tau, ang, av, trace: [...c.trace, [tau, ang] as [number, number]].slice(-500), events, prev: sgn, peak: Math.max(c.peak, Math.abs(ang)) };
    condRef.current = next;
    setCond(next);
    if (tau >= end) {
      setFiring(false);
      const two = events.filter((e) => e.sign !== 0).length >= 2;
      const zero = next.peak < 2 && Math.abs(xs - (xa + xb) / 2) < 0.15;
      if (two) { seen.two = true; sfx.ding(); } else if (zero) { seen.zero = true; sfx.pop(); } else sfx.fail();
      if (seen.two && seen.zero) complete(2);
    }
  });

  /* ---------- 画面二：神经纤维上的传导与电流表 ---------- */
  const condView = () => {
    const live = firing && cond.tau >= 0;
    const tEnd = condEnd(xs);
    const gx0 = 60, gx1 = 500, gy = 398;
    const tx = (t: number) => gx0 + (Math.min(t, tEnd) / tEnd) * (gx1 - gx0);
    const ty = (a: number) => gy - clamp(a, -36, 36) * 1.1;
    return (
      <g>
        <rect x="40" y="196" width="740" height="68" fill="#FFF1DC" />
        <line x1="40" x2="780" y1="196" y2="196" stroke="#D9A441" strokeWidth="8" strokeLinecap="round" strokeDasharray="0 11" />
        <line x1="40" x2="780" y1="264" y2="264" stroke="#D9A441" strokeWidth="8" strokeLinecap="round" strokeDasharray="0 11" />
        <text x="46" y="186" fontSize="12" fontWeight="700" fill={SOFT}>膜外</text>
        <text x="46" y="236" fontSize="12" fontWeight="700" fill={SOFT}>膜内</text>
        {live && [-1, 1].map((sgn) => {
          const a = clamp(xs + sgn * SPEED * cond.tau - sgn * BAND, 0, 8), b = clamp(xs + sgn * SPEED * cond.tau, 0, 8);
          const x0 = PX(Math.min(a, b)), x1 = PX(Math.max(a, b));
          if (x1 - x0 < 2) return null;
          return (
            <g key={sgn}>
              <rect x={x0} y="192" width={x1 - x0} height="76" fill={ORANGE} fillOpacity="0.35" />
              {x1 - x0 > 40 && <text x={(x0 + x1) / 2} y="236" fontSize="12" textAnchor="middle" fontWeight="800" fill="#B3470F">兴奋</text>}
              {b < 8 && b > 0 && <><Arrow x1={x1 + sgn * 34} y1={180} x2={x1 + sgn * 4} y2={180} color={BLUE} /><Arrow x1={x1 - sgn * 4} y1={282} x2={x1 + sgn * 34} y2={282} color={VIOLET} /></>}
            </g>
          );
        })}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((cm) => <g key={cm}><line x1={PX(cm)} x2={PX(cm)} y1="264" y2="270" stroke={INK} strokeWidth="1.5" /><text x={PX(cm)} y="284" fontSize="11" textAnchor="middle" fill={SOFT}>{cm}</text></g>)}
        {/* 电流表和两个电极 */}
        <circle cx="410" cy="108" r="44" fill="#fff" stroke={INK} strokeWidth="3" />
        <path d="M380 122A34 34 0 0 1 440 122" fill="none" stroke={INK} strokeWidth="2" />
        <line x1="410" y1="128" x2={410 + 34 * Math.sin((cond.ang * Math.PI) / 180)} y2={128 - 34 * Math.cos((cond.ang * Math.PI) / 180)} stroke={RED} strokeWidth="3" strokeLinecap="round" />
        <circle cx="410" cy="128" r="4" fill={INK} />
        <text x="410" y="60" fontSize="12" textAnchor="middle" fontWeight="800">电流表（两极都在膜外）</text>
        <path d={`M${PX(xa)} 150V128H366`} fill="none" stroke={INK} strokeWidth="2.5" />
        <path d={`M${PX(xb)} 150V128H454`} fill="none" stroke={INK} strokeWidth="2.5" />
        <text x="352" y="122" fontSize="13" fontWeight="900" textAnchor="end">−</text>
        <text x="468" y="122" fontSize="13" fontWeight="900">+</text>
        {(['a', 'b'] as const).map((k) => {
          const x = PX(k === 'a' ? xa : xb);
          return (
            <g key={k} className="handle" onPointerDown={grabAt(k)}>
              <rect x={x - 16} y="140" width="32" height="54" fill="transparent" />
              <rect x={x - 4} y="150" width="8" height="42" rx="3" fill={k === 'a' ? BLUE : GREEN} stroke={INK} strokeWidth="2" />
              <text x={x - 12} y="168" fontSize="12" fontWeight="900" textAnchor="end">{k === 'a' ? 'A' : 'B'}</text>
            </g>
          );
        })}
        <g className="handle" onPointerDown={grabAt('s')}>
          <rect x={PX(xs) - 18} y="268" width="36" height="58" fill="transparent" />
          <rect x={PX(xs) - 13} y="274" width="26" height="30" rx="5" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          <Bolt x={PX(xs)} y={289} />
          <line x1={PX(xs)} y1="274" x2={PX(xs)} y2="264" stroke={INK} strokeWidth="3" />
          <text x={PX(xs)} y="322" fontSize="12" textAnchor="middle" fontWeight="800">刺激</text>
        </g>
        <Card x={14} y={336} w={506} h={116} title="电表指针偏转随时间的变化" />
        <line x1={gx0} x2={gx1} y1={gy} y2={gy} stroke={INK} strokeOpacity="0.3" />
        <text x={gx0 - 6} y={gy + 4} fontSize="11" textAnchor="end" fill={SOFT}>0</text>
        <text x={gx1} y={gy + 22} fontSize="11" textAnchor="end" fill={SOFT}>t / ms</text>
        {cond.trace.length > 1 && <path d={cond.trace.map(([t, a], i) => `${i ? 'L' : 'M'}${tx(t).toFixed(1)} ${ty(a).toFixed(1)}`).join('')} fill="none" stroke={RED} strokeWidth="2.5" strokeLinejoin="round" />}
        {cond.trace.length === 0 && <text x={(gx0 + gx1) / 2} y={gy - 12} fontSize="12" textAnchor="middle" fill={SOFT}>点「给予刺激」，看指针偏转几次</text>}
        <Card x={532} y={336} w={274} h={116} title="为什么偏转两次？" />
        <text x="544" y="376" fontSize="12" fontWeight="700">兴奋先到 A：A 负 B 正 → 偏转</text>
        <text x="544" y="396" fontSize="12" fontWeight="700">再到 B：B 负 A 正 → 反向偏转</text>
        <text x="544" y="418" fontSize="12" fill={SOFT}>刺激点在 A、B 正中间：同时兴奋，</text>
        <text x="544" y="436" fontSize="12" fontWeight="700" fill={seen.zero ? GREEN : SOFT}>指针不偏转{seen.zero ? ' ✔' : ''}</text>
      </g>
    );
  };

  /* ---------- 画面三：突触 ---------- */
  const startSyn = () => {
    if (dir === 'post') { sfx.fail(); return; }
    sfx.zap();
    spRef.current = 0.001;
    setSp(0.001);
    setSpPlay(true);
  };
  useRaf(spPlay, (dt) => {
    const n = spRef.current + dt * 0.22;
    if (n >= 1) { spRef.current = 0; setSp(0); setSpPlay(false); sfx.ding(); return; }
    spRef.current = n;
    setSp(n);
  });
  const synView = () => {
    const k = sp, pre = dir === 'pre';
    const rel = pre ? clamp((k - 0.2) / 0.3, 0, 1) : 0; // 小泡与前膜融合、释放
    const dif = pre ? clamp((k - 0.35) / 0.35, 0, 1) : 0; // 递质扩散
    const post = pre ? clamp((k - 0.65) / 0.3, 0, 1) : 0; // 后膜电位变化
    return (
      <g>
        <path d="M14 150H250Q330 150 352 196Q366 230 352 264Q330 310 250 310H14Z" fill="#FFF1DC" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <text x="30" y="176" fontSize="13" fontWeight="800">突触前神经元（轴突末梢）</text>
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const moved = i < 3 ? rel : 0;
          return (
            <g key={i} transform={`translate(${236 + (i % 3) * 30 + moved * 66} ${206 + Math.floor(i / 3) * 56})`}>
              <circle r="12" fill={moved > 0.9 ? 'none' : '#EAF4FF'} stroke={INK} strokeWidth="2" />
              {moved < 0.9 && [[-4, -3], [4, -2], [0, 4]].map(([dx, dy], j) => <circle key={j} cx={dx} cy={dy} r="2.2" fill={GREEN} />)}
            </g>
          );
        })}
        {dif > 0 && [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => <circle key={i} cx={368 + dif * 44 + (i % 3) * 3} cy={176 + i * 14} r="3" fill={GREEN} />)}
        <path d="M424 150Q410 230 424 310" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
        {[180, 205, 230, 255, 280].map((y) => <path key={y} d={`M424 ${y}l14 -7v14z`} fill={post > 0 ? ORANGE : '#C9CEDA'} stroke={INK} strokeWidth="2" strokeLinejoin="round" />)}
        <path d="M424 150H806V310H424" fill="#EAF4FF" fillOpacity={post > 0 ? 0.95 : 0.45} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <text x="444" y="176" fontSize="13" fontWeight="800">突触后神经元</text>
        <text x="388" y="140" fontSize="12" textAnchor="middle" fontWeight="700" fill={SOFT}>突触间隙</text>
        {pre && k > 0 && k <= 0.25 && <><Arrow x1={60} y1={236} x2={220} y2={236} color={ORANGE} w={5} /><text x="60" y="222" fontSize="12" fontWeight="700" fill={ORANGE}>电信号</text></>}
        {pre && k > 0.25 && k <= 0.7 && <text x="388" y="336" fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN}>化学信号（神经递质）</text>}
        {pre && k > 0.7 && <><Arrow x1={450} y1={236} x2={640} y2={236} color={ORANGE} w={5} /><text x="450" y="222" fontSize="12" fontWeight="700" fill={ORANGE}>电信号</text></>}
        {!pre && <text x="388" y="336" fontSize="13" textAnchor="middle" fontWeight="800" fill={RED}>✘ 递质只由突触前膜释放，不能反向传递</text>}
        <Card x={14} y={352} w={792} h={100} title="突触传递：电信号 → 化学信号 → 电信号" />
        <text x="26" y="392" fontSize="12.5" fontWeight="700">① 兴奋传到突触小体，突触小泡与突触前膜融合，以胞吐方式释放神经递质</text>
        <text x="26" y="412" fontSize="12.5" fontWeight="700">② 递质扩散通过突触间隙，与突触后膜上的受体结合，后膜电位发生变化</text>
        <text x="26" y="434" fontSize="12.5" fontWeight="700" fill={GREEN}>单向传递：只能由突触前膜 → 突触后膜；比在神经纤维上传导慢（突触延搁）</text>
      </g>
    );
  };

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="兴奋的产生、传导与突触传递">
      <rect width={W} height={H} fill={PAPER} />
      {strip}
      {mode === 'mem' ? memView() : mode === 'cond' ? condView() : synView()}
    </svg>
  );
  const say: ReactNode = mode === 'mem'
    ? run.t <= T0
      ? <>静息时 K⁺ 通道开放，K⁺ 外流，膜电位<b>外正内负</b>（{mv(vr)} mV）。点左边的「刺激」或下面的按钮给一次刺激：强度低于阈值（{THRESH}）不产生动作电位，高于阈值产生的动作电位一样大——<b>全或无</b>。</>
      : ph === 'depol'
        ? <><b>Na⁺ 通道打开，Na⁺ 内流</b>（协助扩散），膜电位迅速上升，变成外负内正。</>
        : ph === 'repol'
          ? <><b>K⁺ 通道开放，K⁺ 外流</b>（协助扩散），膜电位下降，恢复外正内负。</>
          : ph === 'recover'
            ? <><b>钠钾泵</b>把 Na⁺ 送回膜外、K⁺ 送回膜内（主动运输），为下一次兴奋做准备。</>
            : ph === 'block'
              ? <>Na⁺ 通道被河豚毒素阻断，Na⁺ 不能内流，<b>不产生动作电位</b>。</>
              : <>刺激太弱（阈下），Na⁺ 内流不够，膜电位达不到阈值，<b>不产生动作电位</b>。</>
    : mode === 'cond'
      ? cond.tau < 0
        ? <>把电极 A、B 和刺激点拖到神经纤维上（0 ~ 8 cm），点「给予刺激」。兴奋从刺激点向两侧<b>双向传导</b>：膜外电流由未兴奋部位流向兴奋部位，膜内相反。</>
        : <>t = {cond.tau.toFixed(2)} ms：兴奋区（橙色）向两侧移动。{swings === 0 ? 'A、B 还没有兴奋。' : `电表已偏转 ${swings} 次。`}传导速度 5 cm/ms（50 m/s）。</>
      : dir === 'pre'
        ? <>兴奋在神经纤维上双向传导，但在突触处只能<b>单向传递</b>：递质只由突触前膜释放，作用于突触后膜。点「刺激」看全过程。</>
        : <>刺激突触后神经元：突触后膜上没有递质小泡，<b>不能反向释放递质</b>，所以兴奋传不到突触前神经元。</>;
  const mood: 'happy' | 'think' | 'wow' | 'oops' = mode === 'mem' ? (ph === 'block' || ph === 'sub' ? 'oops' : ph === 'rest' ? 'happy' : 'wow') : mode === 'cond' ? (swings >= 2 ? 'wow' : 'think') : dir === 'post' ? 'oops' : sp > 0 ? 'think' : 'happy';

  return (
    <ItemShell
      id="nerve"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(m) => { sfx.tap(); setMode(m); }} options={[['mem', '膜电位'], ['cond', '传导与电表'], ['syn', '突触']]} />
          {mode === 'mem' && (
            <>
              <Slider label="刺激强度" value={stim} min={5} max={40} step={1} onChange={(v) => { setStim(v); change({ stim: v }); }} color="var(--orange)" />
              <Slider label="胞外 Na⁺" value={naO} min={60} max={200} step={5} unit="mmol/L" onChange={(v) => { setNaO(v); change({ naO: v }); }} color="var(--orange)" />
              <Slider label="胞外 K⁺" value={kO} min={2} max={12} step={1} unit="mmol/L" onChange={(v) => { setKO(v); change({ kO: v }); }} color="var(--violet)" />
              <button type="button" className={`btn sm ${ttx ? 'is-on' : ''}`} onClick={() => { const v = !ttx; setTtx(v); change({ ttx: v }); }}>{ttx ? '已加河豚毒素' : '加河豚毒素'}</button>
              <button type="button" className="btn sm sun" onClick={fire} disabled={playing}>给予刺激</button>
              <button type="button" className="btn sm ghost" onClick={resetMem}>复位</button>
            </>
          )}
          {mode === 'cond' && (
            <>
              <Slider label="刺激点位置" value={xs} min={0.4} max={7.6} step={0.1} unit="cm" onChange={setXs} color="var(--orange)" />
              <button type="button" className="btn sm sun" onClick={startCond} disabled={firing}>给予刺激</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setXa(3.4); setXb(5.6); setXs(1.6); }}>复位</button>
            </>
          )}
          {mode === 'syn' && (
            <>
              <Seg value={dir} onChange={(d) => { sfx.tap(); setDir(d); spRef.current = 0; setSp(0); setSpPlay(false); }} options={[['pre', '刺激突触前神经元'], ['post', '刺激突触后神经元']]} />
              <button type="button" className="btn sm sun" onClick={startSyn}>刺激</button>
            </>
          )}
        </>
      }
      readout={
        <Readout items={
          mode === 'mem'
            ? [['静息电位', `${mv(vr)} mV`], ['动作电位峰值', ttx ? '无（通道被阻断）' : `${mv(vp)} mV`], ['当前膜电位', `${mv(V)} mV`], ['阶段', PH_INFO[ph].name]]
            : mode === 'cond'
              ? [['刺激点', `${xs.toFixed(1)} cm`], ['A、B 间距', `${Math.abs(xb - xa).toFixed(1)} cm`], ['已偏转', `${swings} 次`], ['最大偏角', `${Math.round(cond.peak)}°`]]
              : [['刺激部位', dir === 'pre' ? '突触前神经元' : '突触后神经元'], ['当前信号', !sp ? '—' : sp <= 0.25 ? '电信号' : sp <= 0.7 ? '化学信号' : '电信号'], ['传递方向', '突触前 → 突触后'], ['反向传递', '不能']]
        } />
      }
      side={
        <Problem
          q="在一条神经纤维上，相距 6 cm 的 A、B 两点先后检测到动作电位，时间差为 1.2 ms。（1）兴奋在神经纤维上的传导速度是多少 m/s？（2）兴奋从刺激点传到 3 cm 外的 C 点需要多少 ms？"
          fields={[{ label: '（1）v', answer: 50, unit: 'm/s' }, { label: '（2）t', answer: 0.6, unit: 'ms' }]}
          hint="（1）v = 距离 ÷ 时间，注意 6 cm = 0.06 m，1.2 ms = 0.0012 s。（2）3 cm = 0.03 m。"
          solution={<p>（1）v = 0.06 m ÷ 0.0012 s = 50 m/s。（2）t = 0.03 m ÷ 50 m/s = 0.0006 s = 0.6 ms。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
