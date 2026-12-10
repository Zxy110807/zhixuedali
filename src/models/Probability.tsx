import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const PI = Math.PI;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B', GRAY = '#6B6874';
const TAIL = '#E3E0EA'; // 反面 / 白球的浅灰
const HALO = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const MAXF = 2000, MAXT = 6000; // 频率试验台最多 2000 次；「连续正面」最多 6000 次

type Mode = 'freq' | 'two' | 'fair' | 'trap';
type Exp = 'coin' | 'dice' | 'spin' | 'bag';
type Two = 'dice' | 'back' | 'noback';
type Bev = 'rr' | 'rw' | 'ww';
/** 一次试验的全部状态。真实的随机数，所以每次打开页面结果都不一样。 */
type Sim = {
  hist: number[]; hits: number; last: number; recent: number[]; // 频率试验台：每次是否发生（1/0）、发生次数、最近一次的结果、最近 10 次
  coin: number[]; mark: number[]; streak: number; maxStreak: number; pending: boolean; a5n: number; a5h: number; // 连续正面
  t2n: number; t2: number[]; t2last: [number, number] | null; // 两步试验：总次数、各种结果的次数、最近一次
  fn: number; f: number[]; flast: number; // 游戏公平：总次数、甲/乙/平局的次数、最近一次停在哪一份
};
const fresh = (): Sim => ({ hist: [], hits: 0, last: -1, recent: [], coin: [], mark: [], streak: 0, maxStreak: 0, pending: false, a5n: 0, a5h: 0, t2n: 0, t2: Array(12).fill(0), t2last: null, fn: 0, f: [0, 0, 0], flast: -1 });

const EXP: Record<Exp, { name: string; event: string; p: number; frac: string; verb: string }> = {
  coin: { name: '抛硬币', event: '正面', p: 0.5, frac: '1/2', verb: '抛' },
  dice: { name: '掷骰子', event: '掷出 6 点', p: 1 / 6, frac: '1/6', verb: '掷' },
  spin: { name: '转盘', event: '指针停在红色', p: 3 / 8, frac: '3/8', verb: '转' },
  bag: { name: '摸球', event: '摸到红球', p: 3 / 5, frac: '3/5', verb: '摸' },
};
const SECTOR = [RED, RED, RED, YELLOW, YELLOW, BLUE, BLUE, GREEN]; // 8 等分转盘：红 3、黄 2、蓝 2、绿 1
const TWO_NAME = ['红红', '红白', '白红', '白白'];
const BEV: Record<Bev, { name: string; idx: number[] }> = { rr: { name: '两个都是红球', idx: [0] }, rw: { name: '一红一白', idx: [1, 2] }, ww: { name: '两个都是白球', idx: [3] } };
/** 摸球树状图：放回时每个球都可能被摸到两次（25 种），不放回时第二个球少一个（20 种）。 */
const TREE: Record<'back' | 'noback', { n: number; l1: [string, number][]; l2: [string, number][][]; leaf: number[] }> = {
  back: { n: 25, l1: [['红', 3], ['白', 2]], l2: [[['红', 3], ['白', 2]], [['红', 3], ['白', 2]]], leaf: [9, 6, 6, 4] },
  noback: { n: 20, l1: [['红', 3], ['白', 2]], l2: [[['红', 2], ['白', 2]], [['红', 3], ['白', 1]]], leaf: [6, 6, 6, 2] },
};
/** 两步试验里选中的事件的理论概率：符合条件的结果数 ÷ 全部等可能的结果数。 */
const twoP = (two: Two, sum: number, bev: Bev) => {
  if (two === 'dice') {
    let c = 0;
    for (let i = 1; i <= 6; i++) for (let j = 1; j <= 6; j++) if (i + j === sum) c++;
    return { cnt: c, total: 36, p: c / 36 };
  }
  const T = TREE[two], cnt = BEV[bev].idx.reduce((s, i) => s + T.leaf[i], 0);
  return { cnt, total: T.n, p: cnt / T.n };
};

const n2 = (v: number, d = 3) => fmt(v, d).replace('-', '−');
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));
/** 最简分数：frac(6, 36) = "1/6"。 */
const frac = (a: number, b: number) => { const g = (x: number, y: number): number => (y ? g(y, x % y) : x); const d = g(a, b); return b / d === 1 ? String(a / d) : `${a / d}/${b / d}`; };
const sector = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p = (a: number) => [cx + r * Math.cos((a * PI) / 180), cy - r * Math.sin((a * PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${cx} ${cy}L${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 0 0 ${x1.toFixed(1)} ${y1.toFixed(1)}Z`;
};
/** 骰子：face 为 0 时是空白的（还没掷）。 */
const Die = ({ face, size = 92, x = 0, y = 0, rot = 0 }: { face: number; size?: number; x?: number; y?: number; rot?: number }) => {
  const P: Record<number, [number, number][]> = {
    1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  };
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={size * 0.16} fill="#fff" stroke={INK} strokeWidth="3" />
      <g transform={`scale(${size / 92})`}>{(P[face] ?? []).map(([a, b], i) => <circle key={i} cx={a * 26} cy={b * 26} r="7" fill={INK} />)}</g>
    </g>
  );
};
/** 转盘指针：指向 ang 度（逆时针，从 x 轴正方向量起）。 */
const Pointer = ({ cx, cy, r, ang }: { cx: number; cy: number; r: number; ang: number }) => {
  const t = (ang * PI) / 180, ux = Math.cos(t), uy = -Math.sin(t), x = cx + r * ux, y = cy + r * uy;
  return (
    <g>
      <line x1={cx} y1={cy} x2={x - ux * 14} y2={y - uy * 14} stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <path d={`M${x} ${y}L${x - ux * 20 - uy * 9} ${y - uy * 20 + ux * 9}L${x - ux * 20 + uy * 9} ${y - uy * 20 - ux * 9}Z`} fill={INK} />
      <circle cx={cx} cy={cy} r="8" fill="#fff" stroke={INK} strokeWidth="3" />
    </g>
  );
};
const ballFill = (red: boolean) => (red ? RED : '#fff');
const BAG_BALLS: [number, number, number][] = [[128, 152, 1], [150, 158, 1], [172, 152, 0], [138, 130, 0], [162, 130, 1]]; // 袋里的 3 红 2 白
export default function Probability() {
  const sim = useRef<Sim>(fresh());
  const anim = useRef({ u: 0, on: false, dur: 0.4, from: 0, to: 30 }); // 器材的小动画（硬币翻转、指针转动……）
  const frames = useRef(0);
  const [, force] = useState(0);
  const [mode, setMode] = useState<Mode>('freq');
  const [exp, setExp] = useState<Exp>('coin');
  const [two, setTwo] = useState<Two>('dice');
  const [sum, setSum] = useState(7);
  const [bev, setBev] = useState<Bev>('rr');
  const [nr, setNr] = useState(3); // 转盘上红色（甲赢）的份数
  const [nb, setNb] = useState(5); // 蓝色（乙赢）的份数
  const [need, setNeed] = useState(5); // 「连续几次正面之后」
  const [auto, setAuto] = useState(false);
  const [run, setRun] = useState(false);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' } | null>(null);
  const seen = useState(() => ({ early: false, twoPicked: false, twoBase: 0 }))[0];
  const { tasks, complete } = useTasks('probability', [
    '「频率试验台」：先做 10 次看频率偏多远，再连续做到 1000 次',
    '「两步试验」：换一个事件（如点数和为 9），做 200 次看频率是否靠近理论概率',
    '「游戏公平吗」：把转盘调成红、蓝一样多，再转 200 次验证',
    '算出练一练里的答案',
  ]);
  const redraw = () => force((k) => k + 1);
  const s = sim.current, a = anim.current;
  const ny = 8 - nr - nb; // 黄色（平局）的份数

  /** 让器材动一下（做 1 次时用）。 */
  const kick = (dur: number) => { a.u = 0; a.on = true; a.dur = dur; a.from = a.to; setRun(true); };

  /** 频率试验台：做 times 次试验，每次用真实的随机数决定结果。 */
  const flip = (times: number) => {
    const p = EXP[exp].p;
    for (let i = 0; i < times && s.hist.length < MAXF; i++) {
      const hit = Math.random() < p ? 1 : 0;
      s.hits += hit;
      s.hist.push(hit);
      // 掷骰子时顺便记下点数，转盘时记下停在哪一份（没发生时在剩下的结果里等可能地取）
      s.last = exp === 'dice' ? (hit ? 6 : 1 + Math.floor(Math.random() * 5)) : exp === 'spin' ? (hit ? Math.floor(Math.random() * 3) : 3 + Math.floor(Math.random() * 5)) : hit;
      if (exp === 'spin') a.to = (s.last + Math.random()) * 45;
      s.recent.push(s.last);
      if (s.recent.length > 10) s.recent.shift();
    }
    const n = s.hist.length;
    if (n >= 5 && n <= 20) seen.early = true;
    if (n >= 1000 && seen.early) complete(0);
  };
  /** 连续正面：每出现一次「连续 need 次正面」，就把紧接着的下一次记为一个样本。 */
  const tossCoin = (times: number) => {
    for (let i = 0; i < times && s.coin.length < MAXT; i++) {
      const hit = Math.random() < 0.5 ? 1 : 0, was = s.pending;
      s.coin.push(hit);
      s.mark.push(was ? 2 : 0);
      if (was) { s.a5n++; s.a5h += hit; s.pending = false; }
      if (hit) {
        s.streak++;
        if (s.streak > s.maxStreak) s.maxStreak = s.streak;
        if (s.streak === need) { s.pending = true; for (let k = 1; k <= need; k++) s.mark[s.mark.length - k] = 1; }
      } else s.streak = 0;
    }
  };
  /** 两步试验：两枚骰子，或者从 3 红 2 白里摸两个球（放回 / 不放回）。 */
  const doTwo = (times: number) => {
    const bag = [1, 1, 1, 0, 0];
    for (let i = 0; i < times; i++) {
      if (two === 'dice') {
        const d1 = 1 + Math.floor(Math.random() * 6), d2 = 1 + Math.floor(Math.random() * 6);
        s.t2[d1 + d2 - 2]++;
        s.t2last = [d1, d2];
      } else {
        const i1 = Math.floor(Math.random() * 5), first = bag[i1];
        const j = Math.floor(Math.random() * (two === 'back' ? 5 : 4)), second = bag[two === 'back' || j < i1 ? j : j + 1];
        s.t2[first ? (second ? 0 : 1) : second ? 2 : 3]++;
        s.t2last = [first, second];
      }
      s.t2n++;
    }
    if (seen.twoPicked && s.t2n - seen.twoBase >= 200) complete(1);
  };
  /** 游戏公平：转 times 次转盘。 */
  const spinFair = (times: number) => {
    for (let i = 0; i < times; i++) {
      const k = Math.floor(Math.random() * 8);
      s.f[k < nr ? 0 : k < nr + nb ? 1 : 2]++;
      s.fn++;
      s.flast = k;
      a.to = (k + Math.random()) * 45;
    }
    if (nr === nb && nr >= 1 && s.fn >= 200) complete(2);
  };
  const step = (times: number) => (mode === 'freq' ? flip(times) : mode === 'two' ? doTwo(times) : mode === 'fair' ? spinFair(times) : tossCoin(times));
  const DUR = exp === 'spin' || mode === 'fair' ? 0.7 : 0.4;

  const press = (times: number) => {
    sfx.tap();
    setAuto(false);
    step(times);
    if (times === 1) kick(DUR);
    redraw();
  };
  const toggleAuto = () => {
    sfx.tap();
    if (auto) { setAuto(false); return; }
    setAuto(true);
    a.u = 0; a.on = true; a.dur = 0.25;
    setRun(true);
  };
  const clear = (m: Mode = mode) => {
    if (m === 'freq') { s.hist = []; s.hits = 0; s.last = -1; s.recent = []; seen.early = false; }
    else if (m === 'two') { s.t2n = 0; s.t2 = Array(two === 'dice' ? 12 : 4).fill(0); s.t2last = null; seen.twoPicked = false; seen.twoBase = 0; }
    else if (m === 'fair') { s.fn = 0; s.f = [0, 0, 0]; s.flast = -1; }
    else { s.coin = []; s.mark = []; s.streak = 0; s.maxStreak = 0; s.pending = false; s.a5n = 0; s.a5h = 0; }
    setAuto(false);
    a.on = false;
    redraw();
  };
  const switchMode = (m: Mode) => { setAuto(false); a.on = false; setMode(m); };
  /** 换一个事件：之前的试验结果还能用，但「做 200 次」要从这里重新数。 */
  const pickEvent = (next: () => void, isDefault: boolean) => {
    sfx.tap();
    next();
    seen.twoBase = s.t2n;
    seen.twoPicked = !isDefault;
    redraw();
  };
  const setRed = (v: number) => { setNr(v); if (v + nb > 8) setNb(8 - v); clear('fair'); };
  const setBlue = (v: number) => { setNb(v); if (nr + v > 8) setNr(8 - v); clear('fair'); };

  useRaf(run, (dt) => {
    if (a.on) {
      a.u += dt / a.dur;
      if (a.u >= 1) { if (auto) a.u %= 1; else a.on = false; }
    }
    if (auto) {
      step(Math.max(1, Math.round(dt * 120)));
      if (++frames.current % 8 === 0) sfx.tick();
      if ((mode === 'freq' && s.hist.length >= MAXF) || (mode === 'trap' && s.coin.length >= MAXT)) { setAuto(false); sfx.ding(); }
    }
    if (!auto && !a.on) setRun(false);
    redraw();
  });
  // ---------- 画面 ----------
  const E = EXP[exp];
  const n = s.hist.length, freq = n ? s.hits / n : 0;
  const u = a.on ? ease(Math.min(1, a.u)) : 1;
  /** 频率试验台：n 次试验里「发生」的频率随次数的变化。 */
  const freqChart = (x: number, y: number, w: number, h: number, p: number, label: string) => {
    const N = Math.max(50, Math.ceil(n / 50) * 50);
    const X = (k: number) => x + 44 + (k / N) * (w - 62);
    const Y = (v: number) => y + h - 28 - v * (h - 62);
    const pts: string[] = [];
    let c = 0;
    const stride = Math.max(1, Math.ceil(n / 400));
    for (let i = 0; i < n; i++) {
      c += s.hist[i];
      if (i % stride === 0 || i === n - 1) pts.push(`${pts.length ? 'L' : 'M'}${X(i + 1).toFixed(1)} ${Y(c / (i + 1)).toFixed(1)}`);
    }
    return (
      <g>
        <rect x={x} y={y} width={w} height={h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={x + 10} y={y + 17} fontSize="12" fontWeight="700">频率随次数的变化（{label}）</text>
        {[0, 0.25, 0.5, 0.75, 1].map((v) => <g key={v}><line x1={X(0)} x2={X(N)} y1={Y(v)} y2={Y(v)} stroke={INK} strokeOpacity="0.1" /><text x={X(0) - 6} y={Y(v) + 4} fontSize="11" textAnchor="end" fill={GRAY}>{v}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={X(N * f)} y={Y(0) + 15} fontSize="11" textAnchor="middle" fill={GRAY}>{Math.round(N * f)}</text>)}
        <path d={`M${X(0)} ${y + 30}V${Y(0)}H${X(N)}`} fill="none" stroke={INK} strokeWidth="1.5" />
        <line x1={X(0)} x2={X(N)} y1={Y(p)} y2={Y(p)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="7 5" />
        <text x={X(N) - 4} y={Y(p) - 6} fontSize="12" textAnchor="end" fontWeight="700" fill={GREEN} {...HALO}>理论概率 {label} = {n2(p)}</text>
        {pts.length > 1 && <path d={pts.join('')} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
        {n === 0 && <text x={x + w / 2} y={y + h / 2 + 12} fontSize="12" textAnchor="middle" fill={GRAY}>点「做 1 次」开始，次数越多，频率越靠近理论概率</text>}
      </g>
    );
  };
  const wheel = (cx: number, cy: number, r: number, cols: string[], ang: number) => (
    <g>
      {cols.map((c, k) => <path key={k} d={sector(cx, cy, r, k * 45, (k + 1) * 45)} fill={c} stroke={INK} strokeWidth="2" />)}
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={INK} strokeWidth="3" />
      <Pointer cx={cx} cy={cy} r={r - 6} ang={ang} />
    </g>
  );
  const apparatus = (
    <g>
      {exp === 'coin' && (
        <g transform="translate(160 170)">
          <ellipse cx="0" cy="0" rx={62 * Math.abs(Math.cos(a.on ? a.u * 2 * PI : 0)) + 6} ry="62" fill={s.last === 1 ? YELLOW : TAIL} stroke={INK} strokeWidth="3" />
          <text y="14" fontSize="34" fontWeight="900" textAnchor="middle" fill={s.last === 1 ? INK : GRAY} opacity={a.on ? 0.35 : 1}>{s.last === 1 ? '正' : s.last === 0 ? '反' : '？'}</text>
        </g>
      )}
      {exp === 'dice' && <Die face={s.last} x={160} y={170} rot={a.on ? u * 360 : 0} />}
      {exp === 'spin' && wheel(160, 170, 96, SECTOR, a.on ? a.from + (a.to - a.from) * u : a.to)}
      {exp === 'bag' && (
        <g>
          <path d="M100 120q60 -26 120 0q26 70 10 130q-8 22 -70 22q-62 0 -70 -22q-16 -60 10 -130z" fill="#E9D9B8" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <path d="M112 116h96" stroke={INK} strokeWidth="5" strokeLinecap="round" />
          {BAG_BALLS.map(([bx, by, red], i) => <circle key={i} cx={bx} cy={by} r="13" fill={ballFill(!!red)} stroke={INK} strokeWidth="2.5" />)}
          <text x="160" y="306" fontSize="13" textAnchor="middle" fontWeight="700">袋里：3 红 2 白</text>
          <circle cx="262" cy="150" r="20" fill={ballFill(s.last === 1)} stroke={INK} strokeWidth="3" />
          <text x="262" y="190" fontSize="12" textAnchor="middle" fill={GRAY}>{s.last < 0 ? '还没摸' : s.last === 1 ? '摸到红球' : '摸到白球'}</text>
        </g>
      )}
      <text x="160" y="42" fontSize="14" textAnchor="middle" fontWeight="800">{E.name}：{E.event}</text>
      <text x="160" y="62" fontSize="12" textAnchor="middle" fill={GRAY}>理论概率 {E.frac} ≈ {n2(E.p)}</text>
    </g>
  );
  const freqStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="频率试验台：次数越多，频率越接近概率">
      <rect width={W} height={H} fill="#FFFDF8" />
      {apparatus}
      {freqChart(320, 14, 486, 250, E.p, E.frac)}
      <g transform="translate(14 330)">
        <rect width="792" height="116" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="12" fontWeight="700">最近 10 次的结果</text>
        {s.recent.length === 0 && <text x="120" y="22" fontSize="12" fill={GRAY}>还没有做试验</text>}
        {s.recent.map((v, i) => (
          <g key={i} transform={`translate(${130 + i * 34} 17)`}>
            <circle r="11" fill={exp === 'spin' ? SECTOR[v] : v ? RED : TAIL} stroke={INK} strokeWidth="2" />
            {exp === 'dice' && <text y="4" fontSize="12" textAnchor="middle" fontWeight="800">{v}</text>}
          </g>
        ))}
        {[['次数 n', String(n)], ['发生次数', String(s.hits)], ['频率', n ? n2(freq) : '—'], ['理论概率', `${E.frac} ≈ ${n2(E.p)}`], ['频率 − 概率', n ? n2(freq - E.p) : '—']].map(([k, v], i) => (
          <g key={k} transform={`translate(${12 + i * 156} 50)`}>
            <rect width="146" height="52" rx="4" fill={i === 4 ? '#15141A' : '#F4F1EA'} />
            <text x="10" y="19" fontSize="12" fill={i === 4 ? '#fff' : GRAY} opacity={i === 4 ? 0.75 : 1}>{k}</text>
            <text x="10" y="41" fontSize="17" fontWeight="800" fontFamily="var(--num)" fill={i === 4 ? '#FFD43B' : INK}>{v}</text>
          </g>
        ))}
      </g>
    </svg>
  );

  // —— 两步试验 ——
  const tp = twoP(two, sum, bev);
  const T = two === 'dice' ? null : TREE[two];
  const labels = two === 'dice' ? Array.from({ length: 11 }, (_, i) => String(i + 2)) : TWO_NAME;
  const hitIdx = two === 'dice' ? [sum - 2] : BEV[bev].idx;
  const twoStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="两步试验：列举所有等可能的结果，再数一数">
      <rect width={W} height={H} fill="#FFFDF8" />
      {two === 'dice' ? (
        <g transform="translate(14 14)">
          <rect width="330" height="330" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="22" fontSize="13" fontWeight="700">36 种等可能的结果（第一枚 × 第二枚）</text>
          {Array.from({ length: 6 }, (_, i) => <text key={`h${i}`} x={58 + i * 44} y="46" fontSize="12" textAnchor="middle" fill={GRAY}>{i + 1}</text>)}
          {Array.from({ length: 6 }, (_, i) => <text key={`v${i}`} x="24" y={76 + i * 44} fontSize="12" textAnchor="middle" fill={GRAY}>{i + 1}</text>)}
          {Array.from({ length: 36 }, (_, k) => {
            const i = Math.floor(k / 6), j = k % 6, on = i + j + 2 === sum;
            return (
              <g key={k} transform={`translate(${40 + j * 44} ${54 + i * 44})`}>
                <rect width="38" height="38" rx="4" fill={on ? YELLOW : '#F4F1EA'} stroke={on ? INK : '#C9C6D2'} strokeWidth={on ? 2.5 : 1.2} />
                <text x="19" y="25" fontSize="14" textAnchor="middle" fontWeight={on ? 900 : 500} fontFamily="var(--num)">{i + j + 2}</text>
              </g>
            );
          })}
        </g>
      ) : (
        <g transform="translate(14 14)">
          <rect width="330" height="330" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x="12" y="22" fontSize="13" fontWeight="700">{two === 'back' ? '放回：25 种等可能的结果' : '不放回：20 种等可能的结果'}</text>
          <text x="96" y="64" fontSize="12" textAnchor="middle" fill={GRAY}>第一次</text>
          <text x="196" y="64" fontSize="12" textAnchor="middle" fill={GRAY}>第二次</text>
          <text x="278" y="64" fontSize="12" textAnchor="middle" fill={GRAY}>结果</text>
          <circle cx="34" cy="200" r="17" fill="#E9D9B8" stroke={INK} strokeWidth="2.5" />
          <text x="34" y="234" fontSize="12" textAnchor="middle" fontWeight="700">袋</text>
          {T!.l1.map(([c1, n1], a1) => {
            const y1 = a1 ? 263 : 139;
            return (
              <g key={a1}>
                <line x1="51" y1="200" x2="105" y2={y1} stroke={INK} strokeWidth="2" />
                <circle cx="120" cy={y1} r="15" fill={ballFill(c1 === '红')} stroke={INK} strokeWidth="2.5" />
                <text x="120" y={y1 + 30} fontSize="12" textAnchor="middle" fontWeight="700">{c1} × {n1}</text>
                {T!.l2[a1].map(([c2, m2], a2) => {
                  const leaf = a1 * 2 + a2, on = hitIdx.includes(leaf), yy = 108 + leaf * 62;
                  return (
                    <g key={a2}>
                      <line x1="135" y1={y1} x2="181" y2={yy} stroke={INK} strokeWidth="2" />
                      <circle cx="196" cy={yy} r="15" fill={ballFill(c2 === '红')} stroke={INK} strokeWidth="2.5" />
                      <text x="196" y={yy - 21} fontSize="12" textAnchor="middle" fontWeight="700">{c2} × {m2}</text>
                      <rect x="232" y={yy - 17} width="86" height="34" rx="4" fill={on ? YELLOW : '#F4F1EA'} stroke={on ? INK : '#C9C6D2'} strokeWidth={on ? 2.5 : 1.2} />
                      <text x="275" y={yy + 5} fontSize="13" textAnchor="middle" fontWeight={on ? 900 : 500}>{TWO_NAME[leaf]} × {T!.leaf[leaf]}</text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>
      )}
      <g transform="translate(360 14)">
        <rect width="446" height="330" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="700">{two === 'dice' ? `点数和为 ${sum}` : BEV[bev].name}：{tp.cnt} / {tp.total} = {frac(tp.cnt, tp.total)} ≈ {n2(tp.p)}</text>
        {(() => {
          const tot = s.t2n || 1, bw = Math.min(30, (446 - 70) / labels.length - 6);
          const mx = Math.max(0.2, ...labels.map((_, i) => s.t2[i] / tot), tp.p) * 1.15;
          return (
            <g>
              <line x1="44" x2="430" y1="262" y2="262" stroke={INK} strokeWidth="1.5" />
              <text x="44" y="299" fontSize="12" fill={GRAY}>各种结果的频率（{s.t2n} 次）</text>
              {labels.map((lb, i) => {
                const v = s.t2[i] / tot, on = hitIdx.includes(i);
                return (
                  <g key={lb}>
                    <rect x={50 + i * ((446 - 70) / labels.length)} y={262 - (v / mx) * 196} width={bw} height={(v / mx) * 196} fill={on ? ORANGE : '#C9CFDA'} stroke={INK} strokeWidth="1.5" />
                    <text x={50 + i * ((446 - 70) / labels.length) + bw / 2} y="278" fontSize="11" textAnchor="middle" fontWeight={on ? 800 : 500}>{lb}</text>
                  </g>
                );
              })}
              <line x1="44" x2="430" y1={262 - (tp.p / mx) * 196} y2={262 - (tp.p / mx) * 196} stroke={GREEN} strokeWidth="2" strokeDasharray="6 5" />
              <text x="430" y={262 - (tp.p / mx) * 196 - 6} fontSize="12" textAnchor="end" fontWeight="700" fill={GREEN}>理论概率 {n2(tp.p)}</text>
            </g>
          );
        })()}
        <text x="12" y="319" fontSize="12" fill={GRAY}>橙色：事件包含的结果；绿色虚线：事件的理论概率</text>
      </g>
      <g transform="translate(14 356)">
        <rect width="792" height="90" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {[['做了', `${s.t2n} 次`], ['事件发生', `${hitIdx.reduce((a, i) => a + s.t2[i], 0)} 次`], ['事件频率', s.t2n ? n2(hitIdx.reduce((a, i) => a + s.t2[i], 0) / s.t2n) : '—'], ['理论概率', n2(tp.p)], ['频率 − 概率', s.t2n ? n2(hitIdx.reduce((a, i) => a + s.t2[i], 0) / s.t2n - tp.p) : '—']].map(([k, v], i) => (
          <g key={k} transform={`translate(${12 + i * 156} 16)`}>
            <rect width="146" height="58" rx="4" fill={i === 4 ? '#15141A' : '#F4F1EA'} />
            <text x="10" y="20" fontSize="12" fill={i === 4 ? '#fff' : GRAY} opacity={i === 4 ? 0.75 : 1}>{k}</text>
            <text x="10" y="44" fontSize="17" fontWeight="800" fontFamily="var(--num)" fill={i === 4 ? '#FFD43B' : INK}>{v}</text>
          </g>
        ))}
      </g>
    </svg>
  );

  // —— 游戏公平吗 ——
  const fcols = Array.from({ length: 8 }, (_, k) => (k < nr ? RED : k < nr + nb ? BLUE : YELLOW));
  const fairNow = nr === nb && nr >= 1;
  const fairStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="转盘游戏：红蓝一样多才公平">
      <rect width={W} height={H} fill="#FFFDF8" />
      {wheel(170, 190, 130, fcols, a.on ? a.from + (a.to - a.from) * u : a.to)}
      <text x="170" y="356" fontSize="13" textAnchor="middle" fontWeight="700">红 {nr} 份 · 蓝 {nb} 份 · 黄 {ny} 份</text>
      <text x="170" y="378" fontSize="12" textAnchor="middle" fill={GRAY}>甲赢：指针停在红色；乙赢：停在蓝色；黄色平局</text>
      <g transform="translate(340 14)">
        <rect width="466" height="330" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">转了 {s.fn} 次</text>
        {(['甲赢（红）', '乙赢（蓝）', '平局（黄）'] as const).map((name, i) => {
          const p = [nr, nb, ny][i] / 8, v = s.fn ? s.f[i] / s.fn : 0, col = [RED, BLUE, YELLOW][i];
          return (
            <g key={name} transform={`translate(16 ${52 + i * 88})`}>
              <text x="0" y="16" fontSize="13" fontWeight="700">{name}</text>
              <text x="434" y="16" fontSize="13" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{s.f[i]} 次 · 频率 {s.fn ? n2(v) : '—'} · 理论 {frac([nr, nb, ny][i], 8)} ≈ {n2(p)}</text>
              <rect x="0" y="28" width="434" height="22" rx="3" fill="#F4F1EA" />
              <rect x="0" y="28" width={434 * v} height="22" rx="3" fill={col} stroke={INK} strokeWidth="1.5" />
              <line x1={434 * p} x2={434 * p} y1="24" y2="54" stroke={INK} strokeWidth="3" />
            </g>
          );
        })}
        <text x="12" y="316" fontSize="13" fontWeight="800" fill={fairNow ? GREEN : RED}>{fairNow ? '红蓝一样多：双方获胜的概率相同，游戏公平' : `红 ${nr} 份、蓝 ${nb} 份：${nr > nb ? '甲' : '乙'}获胜的概率大，游戏不公平`}</text>
      </g>
      <g transform="translate(14 396)">
        <rect width="792" height="50" rx="5" fill="#15141A" />
        <text x="14" y="31" fontSize="14" fill="#fff">公平的条件：<tspan fontWeight="800" fill="#FFD43B">P(甲赢) = P(乙赢)</tspan>，也就是红、蓝份数相等。{s.fn >= 200 ? `已转 ${s.fn} 次，${fairNow ? '甲乙频率接近，可以验证这一点。' : '把红、蓝调成一样多再转 200 次。'}` : '调好红、蓝份数后转 200 次验证。'}</text>
      </g>
    </svg>
  );

  // —— 连续正面之后 ——
  const show = s.coin.slice(-64), off = s.coin.length - show.length;
  const a5f = s.a5n ? s.a5h / s.a5n : 0;
  const trapStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="连续正面之后，下一次出现正面的频率">
      <rect width={W} height={H} fill="#FFFDF8" />
      <g transform="translate(14 14)">
        <rect width="792" height="196" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="700">抛硬币序列（最近 {show.length} 次，共 {s.coin.length} 次）</text>
        <text x="780" y="22" fontSize="12" textAnchor="end" fill={GRAY}>黄色：连续 {need} 次正面　红圈：紧接着的下一次</text>
        {show.length === 0 && <text x="396" y="110" fontSize="13" textAnchor="middle" fill={GRAY}>点「做 1 次」开始抛</text>}
        {show.map((v, i) => {
          const m = s.mark[off + i], x = 30 + (i % 32) * 23.6, y = 52 + Math.floor(i / 32) * 66;
          return (
            <g key={off + i} transform={`translate(${x} ${y})`}>
              <circle r="9" fill={v ? YELLOW : TAIL} stroke={INK} strokeWidth="2" />
              <text y="4" fontSize="11" textAnchor="middle" fontWeight="800">{v ? '正' : '反'}</text>
              {m === 1 && <circle r="11" fill="none" stroke="#F59F00" strokeWidth="2.5" />}
              {m === 2 && <circle r="13" fill="none" stroke={RED} strokeWidth="3" />}
            </g>
          );
        })}
      </g>
      <g transform="translate(14 222)">
        <rect width="792" height="224" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">「连续 {need} 次正面」之后的那一次，出现正面的频率</text>
        {[['样本数', String(s.a5n)], ['其中正面', String(s.a5h)], ['频率', s.a5n ? n2(a5f) : '—'], ['理论概率', '1/2 = 0.5'], ['频率 − 0.5', s.a5n ? n2(a5f - 0.5) : '—']].map(([k, v], i) => (
          <g key={k} transform={`translate(${12 + i * 156} 40)`}>
            <rect width="146" height="58" rx="4" fill={i === 4 ? '#15141A' : '#F4F1EA'} />
            <text x="10" y="20" fontSize="12" fill={i === 4 ? '#fff' : GRAY} opacity={i === 4 ? 0.75 : 1}>{k}</text>
            <text x="10" y="44" fontSize="17" fontWeight="800" fontFamily="var(--num)" fill={i === 4 ? '#FFD43B' : INK}>{v}</text>
          </g>
        ))}
        {(() => {
          const N = Math.max(50, Math.ceil(s.a5n / 50) * 50), X = (k: number) => 56 + (k / N) * 700, Y = (v: number) => 196 - v * 66;
          const pts: string[] = [];
          let c = 0, k = 0;
          const stride = Math.max(1, Math.ceil(s.a5n / 300));
          for (let j = 0; j < s.coin.length; j++) {
            if (s.mark[j] !== 2) continue;
            k++; c += s.coin[j];
            if (k % stride === 0 || k === s.a5n) pts.push(`${pts.length ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(c / k).toFixed(1)}`);
          }
          return (
            <g>
              <line x1={X(0)} x2={X(N)} y1={Y(0.5)} y2={Y(0.5)} stroke={GREEN} strokeWidth="2" strokeDasharray="7 5" />
              <text x={X(N)} y={Y(0.5) - 5} fontSize="12" textAnchor="end" fontWeight="700" fill={GREEN}>0.5</text>
              <text x="56" y="216" fontSize="12" fill={GRAY}>样本越多，红圈里的正面频率越靠近 0.5：硬币没有记忆。</text>
              <text x="780" y="216" fontSize="12" textAnchor="end" fill={GRAY}>最长连续正面：{s.maxStreak} 次</text>
              {pts.length > 0 && <path d={pts.join('')} fill="none" stroke={BLUE} strokeWidth="2.5" />}
            </g>
          );
        })()}
      </g>
    </svg>
  );

  const stage = mode === 'freq' ? freqStage : mode === 'two' ? twoStage : mode === 'fair' ? fairStage : trapStage;
  const say: React.ReactNode = note ? note.text : (
    mode === 'freq'
      ? n === 0 ? <>选一种试验，点「做 1 次」开始。<b>少量几次时频率会大幅波动</b>，做到几百上千次才会稳定在理论概率 {E.frac} 附近。</>
        : n < 50 ? <>做了 {n} 次，{E.event}的频率是 <b>{n2(freq)}</b>，理论概率是 {n2(E.p)}。次数少时差这么多很正常，继续做。</>
          : <>做了 {n} 次，频率 <b>{n2(freq)}</b>，理论概率 {n2(E.p)}，相差 {n2(Math.abs(freq - E.p))}。次数越多，频率越稳定在概率附近——这就是用频率估计概率。</>
      : mode === 'two'
        ? two === 'dice' ? <>两枚骰子的点数和：先把 36 种等可能的结果列出来（左图），再数出和为 {sum} 的有 {tp.cnt} 种，所以概率是 {tp.cnt}/36 = {frac(tp.cnt, 36)}。做 200 次，看频率是否靠近它。</>
          : <>从 3 红 2 白里{two === 'back' ? '放回' : '不放回'}摸两个球：{T!.n} 种等可能的结果（左图）。{BEV[bev].name}有 {tp.cnt} 种，概率 {tp.cnt}/{T!.n} = {frac(tp.cnt, T!.n)}。{two === 'back' ? '放回时第二次和第一次的可能性一样多；' : '不放回时第二次少了一个球，'}</>
        : mode === 'fair'
          ? <>转盘分成 8 份。游戏公平的条件是<b>双方获胜的概率相等</b>。把红、蓝调成一样多，再转 200 次验证。</>
          : <>「连续 {need} 次正面之后，下一次更可能是反面」——是这样吗？每出现一次连续 {need} 次正面，就把紧接着的那一次记为一个样本（红圈），看这些样本里正面的频率。</>
  );
  const mood: 'happy' | 'think' | 'wow' | 'oops' = note?.mood ?? (mode === 'freq' && n >= 50 ? 'wow' : 'happy');

  return (
    <ItemShell
      id="probability"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={[['freq', '频率试验台'], ['two', '两步试验'], ['fair', '游戏公平吗'], ['trap', '连续正面之后']]} />
          {mode === 'freq' && <Seg value={exp} onChange={(v) => { sfx.tap(); setExp(v); clear('freq'); }} options={[['coin', '抛硬币'], ['dice', '掷骰子'], ['spin', '转盘'], ['bag', '摸球']]} />}
          {mode === 'two' && <Seg value={two} onChange={(v) => { sfx.tap(); setTwo(v); s.t2n = 0; s.t2 = Array(v === 'dice' ? 12 : 4).fill(0); s.t2last = null; seen.twoPicked = false; seen.twoBase = 0; redraw(); }} options={[['dice', '两枚骰子'], ['back', '放回摸球'], ['noback', '不放回摸球']]} />}
          {mode === 'two' && two === 'dice' && <Slider label="点数和为" value={sum} min={2} max={12} step={1} onChange={(v) => pickEvent(() => setSum(v), v === 7)} color="var(--orange)" />}
          {mode === 'two' && two !== 'dice' && <Seg value={bev} onChange={(v) => pickEvent(() => setBev(v), false)} options={[['rr', '两个红球'], ['rw', '一红一白'], ['ww', '两个白球']]} />}
          {mode === 'fair' && <Slider label="红色份数（甲）" value={nr} min={0} max={8} step={1} unit="份" onChange={setRed} color="var(--red)" />}
          {mode === 'fair' && <Slider label="蓝色份数（乙）" value={nb} min={0} max={8} step={1} unit="份" onChange={setBlue} color="var(--cobalt)" />}
          {mode === 'trap' && <Slider label="连续几次正面" value={need} min={2} max={8} step={1} unit="次" onChange={(v) => { setNeed(v); clear('trap'); }} color="var(--orange)" />}
          {mode !== 'fair' && mode !== 'two' && <button type="button" className="btn sm sun" onClick={() => press(1)}>做 1 次</button>}
          <button type="button" className="btn sm" onClick={() => press(10)}>做 10 次</button>
          <button type="button" className="btn sm" onClick={() => press(100)}>做 100 次</button>
          {mode !== 'two' && mode !== 'fair' && <button type="button" className={`btn sm ${auto ? 'is-on' : ''}`} onClick={toggleAuto}>{auto ? '暂停' : '连续做'}</button>}
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); clear(); setNote(null); }}>清空</button>
        </>
      }
      readout={
        <Readout items={
          mode === 'freq' ? [['试验', E.name], ['次数 n', String(n)], ['频率', n ? n2(freq) : '—'], ['理论概率', n2(E.p)]]
            : mode === 'two' ? [['试验', two === 'dice' ? '两枚骰子' : two === 'back' ? '放回摸球' : '不放回摸球'], ['次数', String(s.t2n)], ['事件频率', s.t2n ? n2(hitIdx.reduce((a, i) => a + s.t2[i], 0) / s.t2n) : '—'], ['理论概率', n2(tp.p)]]
              : mode === 'fair' ? [['红 : 蓝 : 黄', `${nr} : ${nb} : ${ny}`], ['转的次数', String(s.fn)], ['甲的频率', s.fn ? n2(s.f[0] / s.fn) : '—'], ['乙的频率', s.fn ? n2(s.f[1] / s.fn) : '—']]
                : [['抛的次数', String(s.coin.length)], ['样本数', String(s.a5n)], ['样本里正面的频率', s.a5n ? n2(a5f) : '—'], ['最长连续正面', `${s.maxStreak} 次`]]
        } />
      }
      side={
        <Problem
          q="同时掷两枚质地均匀的骰子。（1）点数和为 9 的概率是多少？（2）点数和大于 9 的概率是多少？（3）两枚骰子的点数都是偶数的概率是多少？（都写成小数，保留三位）"
          fields={[{ label: '（1）P(和为 9)', answer: 0.111, tol: 0.002 }, { label: '（2）P(和 > 9)', answer: 0.167, tol: 0.002 }, { label: '（3）P(都是偶数)', answer: 0.25, tol: 0.002 }]}
          hint="把 36 种等可能的结果列成 6×6 的表，再数一数符合条件的有几种。"
          solution={<p>（1）和为 9：(3,6)(4,5)(5,4)(6,3)，共 4 种，P = 4/36 = 1/9 ≈ 0.111。（2）和大于 9：和为 10、11、12 分别有 3、2、1 种，共 6 种，P = 6/36 = 1/6 ≈ 0.167。（3）每枚骰子有 3 个偶数点，3 × 3 = 9 种，P = 9/36 = 1/4 = 0.25。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
