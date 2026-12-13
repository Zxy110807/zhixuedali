import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', SOFT = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const frac = (v: number) => v - Math.floor(v);
const pct = (v: number) => `${fmt(v * 100, 0)}%`;

/** 混合两个颜色（#rrggbb 或 rgb(r,g,b) 都可以）。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : (c.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number));
  const A = p(a), B = p(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',')})`;
}
/** 把一段中文折成几行：每行约 n 个汉字宽（数字、字母算半个），标点不放在行首。 */
function wrap(s: string, n: number) {
  const out: string[] = [];
  let line = '', w = 0;
  for (const ch of s) {
    const cw = /[ -~₀-₉¹²³⁰⁴-⁹·]/.test(ch) ? 0.55 : 1;
    if (w + cw > n && line && !/[，。、；：！？）%]/.test(ch)) { out.push(line); line = ''; w = 0; }
    line += ch;
    w += cw;
  }
  if (line) out.push(line);
  return out;
}

/* ============================ 模型 ============================ */
// 光照曲线：总光合随光照增强先快后慢，到光饱和点（is）时达到最大 p，之后不再增加；净光合 = 总光合 − 呼吸。
// 数值是示意值（mg CO₂/h），用来看趋势；曲线形状取自常见的「光响应曲线」。
const PMAX = 25, ISAT = 100, RESP = 9, LMAX = 160;
type Air = 'normal' | 'rich';
const AIR: Record<Air, { name: string; p: number; is: number }> = { normal: { name: '普通 CO₂', p: PMAX, is: ISAT }, rich: { name: '高 CO₂', p: 35, is: 120 } };
const gross = (L: number, p = PMAX, is = ISAT) => p * (1 - (1 - Math.min(L, is) / is) ** 2);
const net = (L: number, p = PMAX, is = ISAT) => gross(L, p, is) - RESP;
const compOf = (p: number, is: number) => is * (1 - Math.sqrt(1 - RESP / p));
const COMP = compOf(PMAX, ISAT); // = 20

// 一天 24 小时：6 点日出、18 点日落，正午光照最强（200）。光合作用的日累计量用解析式算（已和数值积分核对过）。
const SR = 6, SS = 18, AM = 200, WD = Math.PI / 12;
const lightAt = (h: number) => (h > SR && h < SS ? AM * Math.sin(WD * (h - SR)) : 0);
const A_SAT = Math.asin(ISAT / AM) / WD; // 日出后几小时达到光饱和（= 2 h）
const C1 = (2 * PMAX * AM) / (ISAT * WD), C2 = (PMAX * AM * AM) / (ISAT * ISAT);
const g1 = (u: number) => C1 * (1 - Math.cos(WD * u)) - C2 * (u / 2 - Math.sin(2 * WD * u) / (4 * WD));
const GA = g1(A_SAT);
const DAILY = 2 * GA + PMAX * (SS - SR - 2 * A_SAT); // 一天光合作用吸收的 CO₂ 总量（mg）
/** 从 0 点到 h 点，光合作用累计吸收的 CO₂（mg）。 */
const cum = (h: number) => (h <= SR ? 0 : h <= SR + A_SAT ? g1(h - SR) : h <= SS - A_SAT ? GA + PMAX * (h - SR - A_SAT) : h <= SS ? DAILY - g1(SS - h) : DAILY);
const T_AM = SR + Math.asin(COMP / AM) / WD; // 早晨光合 = 呼吸的时刻（约 6:23）
const T_PM = SS - Math.asin(COMP / AM) / WD; // 傍晚光合 = 呼吸的时刻（约 17:37）
const CO2_0 = 400;
/** h 点时周围空气中的 CO₂ 浓度（示意）：呼吸作用一直放出 CO₂，光合作用只在白天吸收。 */
const co2At = (h: number) => CO2_0 - (cum(h) - RESP * h);
const clock = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

// 金鱼藻：台灯距离 d（cm）→ 光照强度（相对值，与距离的平方成反比）→ 每分钟放出的氧气泡数（示意）。
const lightOf = (d: number) => 100 * (10 / d) ** 2;
const bubbles = (d: number) => Math.max(0, 50 * (1 - Math.exp(-lightOf(d) / 40)) - 2);

// 绿叶在光下制造有机物：叶片里的淀粉量（0~1）。
const DARK_H = 24, DECAY = 5, HOURS = 4;
type Cover = 'both' | 'top' | 'none';
/** 暗处理 dk（0~1，相当于一昼夜）后叶片里剩下的淀粉。 */
const leftOf = (dark: boolean, dk: number) => Math.exp(-(dark ? DARK_H * dk : 0) / DECAY);
/** 光照 h 小时后：见光部分、遮光部分的淀粉。遮上下两面：见不到光；只遮上面：下面漏进约 15% 的光。 */
const starchOf = (s0: number, cover: Cover, h: number) => {
  const exp = 1 - (1 - s0) * Math.exp(-h / 1.5);
  const cov = cover === 'both' ? s0 * Math.exp(-h / DECAY) : cover === 'top' ? 1 - (1 - s0) * Math.exp(-0.15 * h / 1.5) : exp;
  return { exp, cov };
};
const LEAF_GREEN = '#5FBF5A', LEAF_PALE = '#F2EAD0', IODINE = '#E3C26E', STARCH_BLUE = '#27358F', LEAF_D = 'M-90,0C-62,-46 36,-46 90,0C36,46 -62,46 -90,0Z';
const iodineCol = (s: number) => (s > 0.6 ? STARCH_BLUE : s > 0.15 ? '#7C8AD6' : IODINE);
const starchWord = (s: number) => (s > 0.6 ? '变蓝' : s > 0.15 ? '变浅蓝' : '不变蓝');

type Lf = { step: number; dark: boolean; skip: boolean; darkK: number; cover: Cover; sunK: number; cutK: number; bath: boolean; direct: boolean; deco: number; rinseK: number; iodine: number };
const LF0: Lf = { step: 0, dark: false, skip: false, darkK: 0, cover: 'both', sunK: 0, cutK: 0, bath: false, direct: false, deco: 0, rinseK: 0, iodine: 0 };
const busyOf = (s: Lf) => (s.step === 0 && s.dark && s.darkK < 1) || (s.step === 2 && s.sunK < 1) || (s.step === 3 && s.cutK < 1)
  || (s.step === 4 && s.bath && s.deco < 1) || (s.step === 5 && s.rinseK < 1) || (s.step === 6 && s.iodine < 1);
const LEAF_STEPS = ['暗处理', '遮光', '光照', '摘叶去纸', '酒精脱色', '漂洗', '滴碘液', '观察'];
const leafClear = (s: Lf) => s.dark && s.cover === 'both' && !s.direct && s.deco >= 1 && s.rinseK >= 1 && s.iodine >= 1;

/* ============================ 小图形 ============================ */
/** 一片叶：中间一段（虚线之间）是被黑纸片遮住的部分。exp / cov 是见光部分、遮光部分的颜色。 */
function LeafArt({ x, y, s = 1, exp, cov, band = false, paper, id, rot = 0 }: { x: number; y: number; s?: number; exp: string; cov: string; band?: boolean; paper?: Cover; id: string; rot?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s}) rotate(${rot})`}>
      <defs><clipPath id={id}><path d={LEAF_D} /></clipPath></defs>
      <path d="M-90,0L-122,8" stroke="#3E8E41" strokeWidth="5" strokeLinecap="round" />
      <path d={LEAF_D} fill={exp} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <g clipPath={`url(#${id})`}><rect x="-28" y="-50" width="56" height="100" fill={cov} /></g>
      <path d="M-90,0H90M-52,0L-32,-22M-52,0L-32,22M-12,0L12,-26M-12,0L12,26M36,0L54,-18M36,0L54,18" fill="none" stroke={INK} strokeOpacity="0.3" strokeWidth="1.5" />
      {band && <path d="M-28,-31V31M28,-31V31" stroke={INK} strokeWidth="1.5" strokeDasharray="4 3" fill="none" />}
      {paper && paper !== 'none' && (
        <g>
          {paper === 'both' && <rect x="-25" y="-31" width="60" height="72" rx="3" fill="#4A4756" stroke={INK} strokeWidth="2" />}
          <rect x="-30" y="-36" width="60" height="72" rx="3" fill="#15141A" stroke={INK} strokeWidth="2" />
          <rect x="-22" y="-46" width="10" height="24" rx="4" fill="none" stroke="#9AA3B5" strokeWidth="3" />
          <text x="0" y="5" fontSize="13" textAnchor="middle" fill="#fff" fontWeight="700">黑纸片</text>
        </g>
      )}
    </g>
  );
}
/** 盆栽天竺葵。target：圈出要处理的那片叶。 */
function Plant({ x, y, s = 1, dim = 0, target = false }: { x: number; y: number; s?: number; dim?: number; target?: boolean }) {
  const leaves: [number, number, number][] = [[-4, -36, -150], [4, -62, -28], [-4, -88, -160], [4, -110, -22], [0, -128, -90]];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} opacity={1 - dim}>
      <path d="M0,-6C-5,-44 7,-84 0,-130" fill="none" stroke="#3E8E41" strokeWidth="6" strokeLinecap="round" />
      {leaves.map(([lx, ly, r], i) => (
        <g key={i} transform={`translate(${lx} ${ly}) rotate(${r}) scale(0.3)`}>
          <path d={LEAF_D} fill={LEAF_GREEN} stroke={INK} strokeWidth="7" />
          <path d="M-90,0H90" stroke={INK} strokeOpacity="0.35" strokeWidth="4" />
        </g>
      ))}
      {target && <circle cx="4" cy="-62" r="34" fill="none" stroke={ORANGE} strokeWidth="2.5" strokeDasharray="5 4" />}
      <path d="M-38,-8H38L30,50H-30Z" fill="#C9744A" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x="-42" y="-18" width="84" height="14" rx="3" fill="#B5623C" stroke={INK} strokeWidth="3" />
    </g>
  );
}
function Sun({ x, y, r = 20, k = 1 }: { x: number; y: number; r?: number; k?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} opacity={0.3 + 0.7 * k}>
      {Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5; return <line key={i} x1={Math.cos(a) * (r + 5)} y1={Math.sin(a) * (r + 5)} x2={Math.cos(a) * (r + 13)} y2={Math.sin(a) * (r + 13)} stroke={ORANGE} strokeWidth="3" strokeLinecap="round" />; })}
      <circle r={r} fill={YELLOW} stroke={INK} strokeWidth="2.5" />
    </g>
  );
}
/** 一串向上冒的气泡：从 y0 冒到 y1（y0 > y1）。 */
function Bubbles({ x, y0, y1, n, clk, w = 8, r = 3, speed = 0.6 }: { x: number; y0: number; y1: number; n: number; clk: number; w?: number; r?: number; speed?: number }) {
  if (n <= 0) return null;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const f = frac(clk * speed * (0.8 + (i % 3) * 0.15) + i / n);
        return <circle key={i} cx={x + Math.sin(i * 2.3) * w * (0.3 + 0.7 * f) + Math.sin(clk * 3 + i) * 1.2} cy={y0 - (y0 - y1) * f} r={r + (i % 3) * 0.5} fill="#fff" stroke={INK} strokeWidth="1" opacity={0.95 - f * 0.35} />;
      })}
    </g>
  );
}
/** 带箭头的线段，w 是线的粗细。 */
function Arrow({ x1, y1, x2, y2, color, w }: { x1: number; y1: number; x2: number; y2: number; color: string; w: number }) {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * 9} y2={y2 - uy * 9} stroke={color} strokeWidth={w} strokeLinecap="round" />
      <path d={`M${x2},${y2}l${-ux * 13 - uy * 7},${-uy * 13 + ux * 7}l${uy * 14},${-ux * 14}z`} fill={color} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />
    </g>
  );
}

type Mode = 'leaf' | 'algae' | 'curve' | 'day';
type Row = { d: number; n: number };

export default function Photosynthesis() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('leaf');
  const { tasks, complete } = useTasks('photosynthesis', [
    '绿叶在光下制造有机物：按正确步骤做完，见光部分变蓝、遮光部分不变蓝',
    '金鱼藻：换 3 种台灯距离，各数一次气泡并记录',
    '光照曲线：拖动黄点，找到光补偿点和光饱和点',
    '算出练一练里的答案',
  ]);
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const [, force] = useState(0);

  // ===== 绿叶在光下制造有机物 =====
  const [lf, setLf] = useState<Lf>(LF0);
  const [tried, setTried] = useState<string[]>([]);
  const up = (p: Partial<Lf>) => setLf((o) => ({ ...o, ...p }));
  const mark = (k: string) => setTried((t) => (t.includes(k) ? t : [...t, k]));
  const busy = busyOf(lf);

  // ===== 金鱼藻 =====
  const [dist, setDist] = useState(30);
  const [lampOn, setLampOn] = useState(true);
  const [log, setLog] = useState<Row[]>([]);
  const alg = useRef({ count: 0, clk: 0, done: false });

  // ===== 光照曲线 =====
  const [light, setLight] = useState(0);
  const [air, setAir] = useState<Air>('normal');
  const [seen, setSeen] = useState({ comp: false, sat: false });

  // ===== 一天 24 小时 =====
  const [hour, setHour] = useState(12);

  /* ---------------- 绿叶实验 ---------------- */
  const doDark = (dark: boolean) => { sfx.tap(); setNote(null); if (!dark) mark('nodark'); up({ dark, darkK: 0, skip: !dark }); };
  const toShade = () => { sfx.pop(); setNote(null); up({ step: 1 }); };
  const toSun = () => { sfx.whoosh(); setNote(null); if (lf.cover !== 'both') mark(lf.cover); up({ step: 2, sunK: 0 }); };
  const pick = () => { sfx.tap(); setNote(null); up({ step: 3, cutK: 0 }); };
  const toBath = (direct: boolean) => { sfx.tap(); setNote(null); if (direct) mark('direct'); up({ step: 4, direct, deco: 0, bath: true }); };
  const skipDeco = () => { sfx.tap(); setNote(null); mark('nodeco'); up({ step: 6, deco: 0, rinseK: 1, iodine: 0 }); };
  const rinse = () => { sfx.splash(); setNote(null); up({ step: 5, rinseK: 0 }); };
  const iodine = () => { sfx.drip(); setNote(null); up({ step: 6, iodine: 0 }); };
  const observe = () => { sfx.tap(); setNote(null); up({ step: 7 }); };
  const resetLeaf = () => { sfx.pop(); setLf(LF0); setNote(null); };
  useEffect(() => {
    if (lf.step !== 7) return;
    if (leafClear(lf)) { complete(0); sfx.success(); } else sfx.fail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lf.step]);

  /* ---------------- 金鱼藻 ---------------- */
  const rate = lampOn ? bubbles(dist) : 0;
  const restart = () => { alg.current.count = 0; alg.current.done = false; };
  const changeDist = (d: number) => {
    const v = clamp(Math.round(d), 10, 60);
    if (v === dist) return;
    setDist(v);
    restart();
    setNote(null);
  };
  const toggleLamp = () => { sfx.tap(); setLampOn((v) => !v); restart(); setNote(null); };
  const record = () => {
    if (!lampOn || !alg.current.done) { sfx.fail(); setNote({ text: lampOn ? '还没数满 1 分钟：等这一分钟数完再记录。' : '灯是关的，没有气泡可数。先开灯。', mood: 'think' }); return; }
    const n = Math.round(bubbles(dist));
    const prev = [...log].sort((p, q) => Math.abs(p.d - dist) - Math.abs(q.d - dist))[0];
    const all = [...log.filter((r) => r.d !== dist), { d: dist, n }].sort((p, q) => p.d - q.d).slice(-5);
    setLog(all);
    sfx.ding();
    if (new Set(all.map((r) => r.d)).size >= 3) complete(1);
    if (prev) {
      const closer = dist < prev.d;
      setNote({ text: <>台灯从 {prev.d} cm 移到 {dist} cm，1 分钟的气泡数从 {prev.n} 个变成 <b>{n} 个</b>。{closer ? '灯越近，光照越强，气泡越多。' : '灯越远，光照越弱，气泡越少。'}{Math.abs(dist - prev.d) <= 5 ? '（移动得不多，差别也不大；靠近到 10~15 cm 后再靠近，增加得越来越少。）' : ''}</>, mood: 'wow' });
    } else setNote({ text: <>记下了：台灯距离 {dist} cm，1 分钟数到 <b>{n} 个</b>气泡。再换几个距离（拖动台灯或用滑块），每种距离数满 1 分钟后记录。</>, mood: 'happy' });
  };

  /* ---------------- 光照曲线 ---------------- */
  const ac = AIR[air];
  const compNow = compOf(ac.p, ac.is);
  const gNow = gross(light, ac.p, ac.is), nNow = gNow - RESP;
  const setL = (v: number) => {
    const nv = clamp(Math.round(v), 0, LMAX);
    setLight(nv);
    const c = Math.abs(nv - compNow) <= 2, s = nv >= ac.is - 2;
    if ((c && !seen.comp) || (s && !seen.sat)) {
      const n = { comp: seen.comp || c, sat: seen.sat || s };
      setSeen(n);
      sfx.ding();
      if (n.comp && n.sat) complete(2);
    }
  };

  /* ---------------- 动画 ---------------- */
  useRaf((mode === 'leaf' && busy) || (mode === 'algae' && lampOn), (dt) => {
    if (mode === 'algae') {
      const a = alg.current;
      a.clk += dt;
      if (!a.done) { a.count += (rate * dt) / 6; if (a.count >= rate) { a.count = rate; a.done = true; sfx.ding(); } }
      if (rate > 0 && Math.random() < dt * Math.min(5, rate * 0.12)) sfx.bubble();
      force((k) => k + 1);
      return;
    }
    setLf((o) => {
      const n = { ...o };
      if (o.step === 0 && o.dark) n.darkK = Math.min(1, o.darkK + dt / 2.6);
      if (o.step === 2) n.sunK = Math.min(1, o.sunK + dt / 3);
      if (o.step === 3) n.cutK = Math.min(1, o.cutK + dt / 1);
      if (o.step === 4) n.deco = Math.min(1, o.deco + dt / (o.direct ? 2.8 : 3.6));
      if (o.step === 5) n.rinseK = Math.min(1, o.rinseK + dt / 1.3);
      if (o.step === 6) n.iodine = Math.min(1, o.iodine + dt / 1.6);
      return n;
    });
    if (lf.step === 4 && lf.bath && Math.random() < dt * 5) sfx.bubble();
    if (lf.step === 4 && lf.direct && lf.deco < 1) sfx.sizzle(0.3);
  });

  // 叶片颜色：脱色程度 dec、碘液染色程度 iodineK
  const s0 = leftOf(lf.dark, lf.darkK);
  const st = starchOf(s0, lf.cover, HOURS * lf.sunK);
  const dec = lf.direct ? Math.min(lf.deco, 0.12) : lf.deco;
  const leafBase = mix(LEAF_GREEN, LEAF_PALE, dec);
  const iodineK = lf.step >= 6 ? lf.iodine : 0;
  const colOf = (s: number) => (iodineK <= 0 ? leafBase : dec < 0.5 ? mix(LEAF_GREEN, '#1F5A46', clamp(s * 1.2, 0, 1) * iodineK * 0.8) : mix(leafBase, iodineCol(s), iodineK));
  const expCol = colOf(st.exp), covCol = colOf(st.cov);
  const leafy = (x: number, y: number, s: number, paper?: Cover, band = false, id = 'photo-leaf') => <LeafArt x={x} y={y} s={s} exp={expCol} cov={covCol} paper={paper} band={band} id={id} />;
  const clockArc = (cx: number, cy: number, r: number, k: number) => {
    const a = k * Math.PI * 2;
    return k >= 1 ? <circle cx={cx} cy={cy} r={r} fill="none" stroke={VIOLET} strokeWidth="7" /> : <path d={`M${cx},${cy - r}A${r},${r} 0 ${a > Math.PI ? 1 : 0} 1 ${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`} fill="none" stroke={VIOLET} strokeWidth="7" strokeLinecap="round" />;
  };

  /* ======================= 画面：绿叶在光下制造有机物 ======================= */
  const HEAD: [string, string][] = [
    ['把盆栽天竺葵放到黑暗处一昼夜', '没有光，光合作用停止，叶片里原有的淀粉被呼吸作用消耗或运走'],
    ['用黑纸片把一片叶的中间一段遮住', '遮住的部分见不到光，其余部分正常见光，形成对照'],
    ['把盆栽放到阳光下照射几小时', '见光部分进行光合作用制造淀粉，遮光部分不能'],
    ['摘下这片叶，去掉黑纸片', '准备检测叶片里有没有淀粉'],
    ['把叶片放入盛有酒精的小烧杯，隔水加热', '叶绿素溶于酒精：叶片变成黄白色，酒精变成绿色'],
    ['把叶片放入清水中漂洗', '洗去残留的酒精，染色才明显'],
    ['在叶片上滴加碘液', '淀粉遇碘变蓝：哪一部分变蓝，哪一部分就有淀粉'],
    ['观察叶片颜色的变化', '比较见光部分和遮光部分'],
  ];
  const PURPOSE = [
    '让叶片里原有的淀粉运走或被呼吸作用消耗掉，排除原有淀粉对实验的干扰。',
    '同一片叶上，一部分见光、一部分不见光，其余条件都相同，形成对照。',
    '光是光合作用的能量来源：只有见光部分能进行光合作用，制造淀粉。',
    '叶片上被遮住的那一段用虚线标出，方便和见光部分比较。',
    '叶绿素溶于酒精而不溶于水。隔水加热使酒精温热，叶绿素溶出；直接加热酒精会着火！',
    '洗去叶片上的酒精，否则酒精会把碘液冲淡，染色不明显。',
    '淀粉遇碘变蓝，这是检验淀粉的方法。',
    '见光部分变蓝，说明有淀粉；遮光部分不变蓝，说明没有淀粉。',
  ];
  const TIPS = [
    '点「暗处理一昼夜」看淀粉的变化，也可以故意「不暗处理」看看后果。',
    '正确的做法是上下两面都遮住：只遮一面，下面会漏光。',
    '光照几小时就够了，植物才能制造出足够多的淀粉。',
    '黑纸片取下后，叶片上被遮住的部分用虚线标出。',
    '酒精的沸点约 78 ℃，水的沸点 100 ℃：隔水加热时酒精不会着火。',
    '漂洗一下再染色，颜色变化才看得清。',
    '碘液要滴在见光部分和遮光部分上。',
    '点「重新做」可以再试别的做法。',
  ];
  const WRONG: Record<string, string> = {
    nodark: '没暗处理：遮光部分还留着约 45% 的淀粉，滴碘液后也会变蓝。',
    top: '只遮上面：下面漏光，遮光部分也制造了部分淀粉。',
    none: '没有遮光：整片叶都见光，没有对照。',
    direct: '直接加热酒精：酒精着火，很快挥发完，叶片来不及脱色。',
    nodeco: '没脱色：叶片是绿色的，蓝色被绿色盖住，看不出变化。',
  };
  const stepper = (
    <g>
      {LEAF_STEPS.map((t, i) => (
        <g key={t}>
          <rect x={12 + i * 67} y="10" width="63" height="24" rx="4" fill={i === lf.step ? YELLOW : i < lf.step ? '#E7F5EE' : '#fff'} stroke={INK} strokeWidth="2" />
          <text x={43.5 + i * 67} y="26.5" fontSize="11" textAnchor="middle" fontWeight={i === lf.step ? 900 : 700} fill={i < lf.step ? GREEN : INK}>{i + 1} {t}</text>
        </g>
      ))}
    </g>
  );
  const head = (
    <g>
      <text x="20" y="66" fontSize="15" fontWeight="900">{lf.step + 1}. {HEAD[lf.step][0]}</text>
      <text x="20" y="86" fontSize="12" fill="#3A3843">{HEAD[lf.step][1]}</text>
    </g>
  );
  const k4 = lf.deco;
  const flame = (x: number, y: number, k: number, s = 1) => <path d={`M${x},${y}q-${9 * s},-${14 * s + 4 * Math.sin(k * 40)} 0,-${28 * s + 6 * Math.sin(k * 40)}q${9 * s},${14 * s + 4 * Math.sin(k * 40)} 0,${28 * s + 6 * Math.sin(k * 40)}z`} fill={ORANGE} stroke={INK} strokeWidth="1.5" />;
  const scene0 = (
    <g>
      {lf.dark && <rect x="46" y="112" width="218" height="312" rx="10" fill="#2A2833" />}
      {lf.dark && <path d="M222,138a15,15 0 1 0 13,22a12,12 0 1 1 -13,-22z" fill="#FFD43B" />}
      <Plant x={155} y={352} s={1.25} dim={lf.dark ? 0.45 : 0} />
      {lf.dark && <rect x="46" y="112" width="218" height="312" rx="10" fill="none" stroke={INK} strokeWidth="3" strokeDasharray="8 6" />}
      {lf.dark ? <text x="140" y="146" fontSize="14" textAnchor="middle" fill="#fff" fontWeight="700">黑暗处</text> : <Sun x={236} y={142} r={16} />}
      <circle cx="410" cy="262" r="62" fill="#fff" stroke={INK} strokeWidth="3" />
      {clockArc(410, 262, 50, lf.dark ? lf.darkK : 0)}
      {[0, 6, 12, 18].map((h) => <line key={h} x1={410 + 44 * Math.sin((h / 24) * Math.PI * 2)} y1={262 - 44 * Math.cos((h / 24) * Math.PI * 2)} x2={410 + 54 * Math.sin((h / 24) * Math.PI * 2)} y2={262 - 54 * Math.cos((h / 24) * Math.PI * 2)} stroke={INK} strokeWidth="2" />)}
      <line x1="410" y1="262" x2={410 + 36 * Math.sin((lf.dark ? lf.darkK : 0) * Math.PI * 2)} y2={262 - 36 * Math.cos((lf.dark ? lf.darkK : 0) * Math.PI * 2)} stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <circle cx="410" cy="262" r="5" fill={INK} />
      <text x="410" y="350" fontSize="14" textAnchor="middle" fontWeight="700">{lf.dark ? `已暗处理 ${fmt(lf.darkK * 24, 0)} h / 24 h` : '还没有暗处理'}</text>
      <text x="410" y="372" fontSize="12" textAnchor="middle" fill={SOFT}>{lf.dark ? '叶片里原有的淀粉越来越少' : '叶片里现在有 100% 的淀粉'}</text>
    </g>
  );
  const scene1 = (
    <g>
      <Plant x={150} y={372} s={1.25} target />
      <path d="M188,292L292,252" stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" />
      {leafy(392, 236, 1.2, lf.cover)}
      {lf.cover === 'top' && <g><path d="M392,296v30" stroke={YELLOW} strokeWidth="5" /><path d="M383,320l9,12l9,-12z" fill={YELLOW} stroke={INK} strokeWidth="1.5" /><text x="404" y="324" fontSize="12" fontWeight="700" fill="#8A6D00">下面漏光！</text></g>}
      {lf.cover === 'none' && <text x="392" y="318" fontSize="13" textAnchor="middle" fontWeight="700" fill={RED}>没有遮光：没有对照</text>}
      <text x="392" y="362" fontSize="12" textAnchor="middle" fill={SOFT}>{lf.cover === 'both' ? '黑纸片把上下两面都遮住' : lf.cover === 'top' ? '只遮了上面一面' : '整片叶都见光'}</text>
    </g>
  );
  const scene2 = (
    <g>
      <Sun x={490} y={128} r={20} k={lf.sunK} />
      {Array.from({ length: 5 }, (_, i) => <line key={i} x1={470 - i * 3} y1={150 + i * 14} x2={318 + i * 4} y2={206 + i * 22} stroke={YELLOW} strokeWidth="3" strokeDasharray="6 8" opacity={0.25 + 0.5 * lf.sunK} />)}
      <Plant x={150} y={372} s={1.25} target />
      {leafy(392, 236, 1.2, lf.cover)}
      <rect x="292" y="326" width="200" height="12" rx="4" fill="#EEE" stroke={INK} strokeWidth="2" />
      <rect x="292" y="326" width={200 * lf.sunK} height="12" rx="4" fill={YELLOW} stroke={INK} strokeWidth="2" />
      <text x="392" y="360" fontSize="13" textAnchor="middle" fontWeight="700">已光照 {fmt(lf.sunK * HOURS, 1)} h / {HOURS} h</text>
    </g>
  );
  const scene3 = (
    <g>
      <Plant x={150} y={372} s={1.25} />
      {lf.cutK < 0.5 ? leafy(392, 236, 1.2, lf.cover) : leafy(392, 236, 1.2, undefined, true)}
      {lf.cutK < 1 && <g opacity={1 - lf.cutK * 2} transform={`translate(${392 + lf.cutK * 70} ${236 + lf.cutK * 100})`}><rect x="-36" y="-43" width="72" height="86" rx="3" fill="#15141A" stroke={INK} strokeWidth="2" /><text x="0" y="5" fontSize="13" textAnchor="middle" fill="#fff" fontWeight="700">黑纸片</text></g>}
      {lf.cutK >= 1 && <g><rect x="336" y="330" width="72" height="50" rx="3" fill="#15141A" stroke={INK} strokeWidth="2" /><text x="372" y="360" fontSize="12" textAnchor="middle" fill="#fff" fontWeight="700">黑纸片</text><text x="372" y="398" fontSize="12" textAnchor="middle" fill={SOFT}>已取下</text></g>}
      {lf.cutK < 1 && <g transform="translate(238 246) rotate(-18)"><circle cx="-10" cy="-7" r="8" fill="none" stroke={RED} strokeWidth="3.5" /><circle cx="-10" cy="7" r="8" fill="none" stroke={RED} strokeWidth="3.5" /><path d="M-3,-1L28,-5M-3,1L28,5" stroke="#8E96A3" strokeWidth="4" strokeLinecap="round" /></g>}
      {lf.cutK >= 1 && <text x="392" y="166" fontSize="13" textAnchor="middle" fontWeight="700">虚线之间：原来被黑纸片遮住的部分</text>}
    </g>
  );
  const scene4 = (
    <g>
      <rect x="118" y="424" width="250" height="10" rx="3" fill="#8E96A3" stroke={INK} strokeWidth="2.5" />
      <rect x="126" y="176" width="8" height="250" fill="#8E96A3" stroke={INK} strokeWidth="2.5" />
      <rect x="126" y="346" width="218" height="6" fill="#8E96A3" stroke={INK} strokeWidth="2" />
      <rect x="150" y="338" width="190" height="8" rx="2" fill="#EDEBE3" stroke={INK} strokeWidth="2" />
      <path d="M214,424L222,392H268L276,424Z" fill="#CFE8FA" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="240" y="380" width="10" height="12" fill="#8E96A3" stroke={INK} strokeWidth="2" />
      {k4 < 1 && flame(245, 380, k4)}
      {!lf.direct && (
        <g>
          <rect x="172" y="212" width="146" height="126" fill="#D4EEFF" opacity="0.9" />
          <Bubbles x={192} y0={334} y1={220} n={k4 < 1 ? 5 : 0} clk={k4 * 12} w={14} r={2.4} />
          <Bubbles x={300} y0={334} y1={220} n={k4 < 1 ? 4 : 0} clk={k4 * 12 + 0.5} w={14} r={2.4} />
          <path d="M170,196V338H320V196" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <text x="176" y="330" fontSize="12" fontWeight="700" fill={BLUE}>水</text>
        </g>
      )}
      {(() => {
        const top = lf.direct ? 196 : 232, lvl = 262 + (lf.direct ? 58 * k4 : 0);
        return (
          <g>
            <rect x="203" y={lvl} width="84" height={336 - lvl} fill={mix('#F4F8FF', '#7FBF5A', dec)} />
            {leafy(245, 302, 0.36, undefined, false, 'photo-leaf4')}
            <path d={`M201,${top}V336H289V${top}`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            {lf.direct && <Bubbles x={245} y0={lvl} y1={top + 4} n={k4 < 1 ? 6 : 0} clk={k4 * 10} w={50} r={2.6} speed={1.4} />}
          </g>
        );
      })()}
      {lf.direct && k4 < 1 && <path d={`M218,196q-12,-${22 + 8 * Math.sin(k4 * 50)} 8,-${44 + 10 * Math.sin(k4 * 50)}q6,16 16,-${34 + 10 * Math.sin(k4 * 37)}q8,18 16,0q8,-${20 + 8 * Math.sin(k4 * 43)} 12,${34 + 10 * Math.sin(k4 * 50)}q18,-${22 + 8 * Math.sin(k4 * 50)} 6,${44 + 10 * Math.sin(k4 * 50)}z`} fill={ORANGE} stroke={INK} strokeWidth="2" />}
      {lf.direct && <text x="300" y="150" fontSize="14" fontWeight="900" fill={RED}>酒精着火了！非常危险</text>}
      {!lf.direct && <text x="245" y="150" fontSize="13" textAnchor="middle" fontWeight="700" fill={SOFT}>隔水加热：水浴约 100 ℃，酒精约 78 ℃ 沸腾</text>}
      <text x="340" y="226" fontSize="12" fontWeight="700" fill={BLUE}>{lf.direct ? '没有水浴：酒精直接受热' : '大烧杯：水（隔水加热）'}</text>
      <text x="340" y="254" fontSize="12" fontWeight="700" fill={GREEN}>小烧杯：酒精</text>
      <text x="340" y="282" fontSize="12" fontWeight="700">叶片：{dec > 0.9 ? '黄白色（叶绿素已溶出）' : dec > 0.05 ? '绿色变浅…' : '绿色'}</text>
      <text x="340" y="310" fontSize="12" fontWeight="700">酒精：{dec > 0.5 ? '绿色（溶有叶绿素）' : lf.direct && k4 > 0.6 ? '快烧干了' : '无色'}</text>
      <text x="340" y="338" fontSize="12" fill={SOFT}>{lf.direct ? '酒精挥发完，叶片还是绿的' : '叶绿素溶于酒精，不溶于水'}</text>
    </g>
  );
  const scene5 = (
    <g>
      <ellipse cx="270" cy="322" rx="172" ry="46" fill="#fff" stroke={INK} strokeWidth="3" />
      <ellipse cx="270" cy="314" rx="158" ry="36" fill="#D4EEFF" />
      {leafy(270 + Math.sin(lf.rinseK * 30) * 8 * (1 - lf.rinseK), 310, 1.15, undefined, true)}
      <text x="270" y="404" fontSize="13" textAnchor="middle" fontWeight="700">清水漂洗：洗去叶片上残留的酒精</text>
    </g>
  );
  const scene6 = (
    <g>
      <rect x="92" y="250" width="356" height="122" rx="14" fill="#fff" stroke={INK} strokeWidth="3" />
      {leafy(270, 308, 1.3, undefined, true)}
      {(() => {
        const x = 220 + 100 * (lf.iodine < 0.5 ? lf.iodine * 2 : 2 - lf.iodine * 2);
        return (
          <g>
            <g transform={`translate(${x} 150)`}>
              <rect x="-4" y="0" width="8" height="46" fill="#fff" stroke={INK} strokeWidth="2" />
              <rect x="-3" y="24" width="6" height="20" fill={IODINE} />
              <ellipse cx="0" cy="-10" rx="10" ry="12" fill={RED} stroke={INK} strokeWidth="2" />
            </g>
            {lf.iodine < 0.8 && <circle cx={x} cy={200 + ((lf.iodine * 3) % 1) * 96} r="4.5" fill={IODINE} stroke={INK} strokeWidth="1" />}
          </g>
        );
      })()}
      <text x="270" y="410" fontSize="13" textAnchor="middle" fontWeight="700">碘液滴在叶片上：淀粉遇碘变蓝</text>
    </g>
  );
  const verdict = (s: number) => (dec < 0.5 ? '绿色盖住，看不出' : starchWord(s));
  const scene7 = (
    <g>
      <rect x="92" y="196" width="356" height="136" rx="14" fill="#fff" stroke={INK} strokeWidth="3" />
      {leafy(270, 262, 1.3, undefined, true)}
      <path d="M150,166L186,236" stroke={INK} strokeWidth="1.5" />
      <text x="20" y="142" fontSize="13" fontWeight="700">见光部分：<tspan fill={dec < 0.5 ? RED : st.exp > 0.15 ? STARCH_BLUE : '#8A6D00'}>{verdict(st.exp)}</tspan></text>
      <text x="20" y="160" fontSize="12" fill={SOFT}>{dec < 0.5 ? '叶片没有脱色' : st.exp > 0.15 ? `有淀粉（${pct(st.exp)}）` : '没有淀粉'}</text>
      <path d="M270,300V338" stroke={INK} strokeWidth="1.5" />
      <text x="270" y="358" fontSize="13" textAnchor="middle" fontWeight="700">遮光部分：<tspan fill={dec < 0.5 ? RED : st.cov > 0.15 ? STARCH_BLUE : '#8A6D00'}>{verdict(st.cov)}</tspan></text>
      <text x="270" y="378" fontSize="12" textAnchor="middle" fill={SOFT}>{dec < 0.5 ? '叶片没有脱色' : st.cov > 0.15 ? `有淀粉（${pct(st.cov)}）` : '没有淀粉'}</text>
    </g>
  );
  const leafScenes = [scene0, scene1, scene2, scene3, scene4, scene5, scene6, scene7];
  const problems = lf.step === 7 && !leafClear(lf)
    ? [['nodark', !lf.dark], ['top', lf.cover === 'top'], ['none', lf.cover === 'none'], ['direct', lf.direct], ['nodeco', dec < 0.5]].filter(([, on]) => on).map(([k]) => k as string)
    : [];
  const bottomLines = lf.step === 7
    ? leafClear(lf)
      ? wrap('光是绿色植物进行光合作用不可缺少的条件；光合作用的产物有淀粉（有机物）。', 17)
      : problems.flatMap((k) => wrap(`✖ ${WRONG[k]}`, 17))
    : tried.length ? wrap(`✖ ${WRONG[tried[tried.length - 1]]}`, 17) : wrap(TIPS[lf.step], 17);
  const leafCard = (
    <g transform="translate(556 46)">
      <rect width="252" height="406" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="22" fontSize="13" fontWeight="900">叶片里的淀粉（模型算出的量）</text>
      <text x="12" y="46" fontSize="12" fontWeight="700">见光部分</text>
      <rect x="12" y="52" width="176" height="12" rx="3" fill="#EEE" stroke={INK} strokeWidth="1.5" />
      <rect x="12" y="52" width={176 * st.exp} height="12" rx="3" fill={YELLOW} stroke={INK} strokeWidth="1.5" />
      <text x="240" y="63" fontSize="14" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{pct(st.exp)}</text>
      <text x="12" y="88" fontSize="12" fontWeight="700">遮光部分</text>
      <rect x="12" y="94" width="176" height="12" rx="3" fill="#EEE" stroke={INK} strokeWidth="1.5" />
      <rect x="12" y="94" width={176 * st.cov} height="12" rx="3" fill={YELLOW} stroke={INK} strokeWidth="1.5" />
      <text x="240" y="105" fontSize="14" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{pct(st.cov)}</text>
      <line x1="10" x2="242" y1="120" y2="120" stroke={INK} strokeOpacity="0.2" />
      <text x="12" y="142" fontSize="13" fontWeight="900">这一步为什么</text>
      {wrap(PURPOSE[lf.step], 17).map((l, i) => <text key={i} x="12" y={162 + i * 17} fontSize="12">{l}</text>)}
      <line x1="10" x2="242" y1="246" y2="246" stroke={INK} strokeOpacity="0.2" />
      <text x="12" y="268" fontSize="13" fontWeight="900" fill={lf.step === 7 ? (leafClear(lf) ? GREEN : RED) : tried.length ? RED : BLUE}>{lf.step === 7 ? (leafClear(lf) ? '结论' : `这次实验有 ${problems.length} 处问题`) : tried.length ? `试过的错误做法（${tried.length} 种）` : '小提示'}</text>
      {bottomLines.slice(0, 6).map((l, i) => <text key={i} x="12" y={288 + i * 16} fontSize="12" fill={lf.step === 7 && leafClear(lf) ? INK : tried.length || (lf.step === 7 && problems.length) ? RED : '#3A3843'} fontWeight={lf.step === 7 && leafClear(lf) ? 700 : 400}>{l}</text>)}
      {tried.length > 0 && <text x="12" y="396" fontSize="11" fill={SOFT}>点「重新做」可以清除错误记录</text>}
    </g>
  );

  /* ======================= 画面：金鱼藻 ======================= */
  const PX0 = 100, KX = 4, DMIN = 10, DMAX = 45;
  const a = alg.current;
  const bulbX = PX0 + dist * KX, baseX = bulbX + 58;
  const Lnow = lightOf(dist);
  const nb = lampOn ? Math.round(clamp(rate * 0.42, 0, 18)) : 0;
  const dragLamp = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => { const p = svgPoint(svg.current, ev.clientX, ev.clientY); changeDist((p.x - 58 - PX0) / KX); });
  };
  const algaeScene = (
    <g>
      <text x="20" y="66" fontSize="15" fontWeight="900">金鱼藻在光下放出氧气</text>
      <text x="20" y="86" fontSize="12" fill="#3A3843">改变台灯到金鱼藻的距离，数一数 1 分钟冒出多少个气泡</text>
      <rect x="14" y="400" width="344" height="14" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      {Array.from({ length: 10 }, (_, i) => i * 5).map((cm) => (
        <g key={cm}>
          <line x1={PX0 + cm * KX} x2={PX0 + cm * KX} y1="414" y2={cm % 10 ? 419 : 425} stroke={INK} strokeWidth="1.5" />
          {cm % 10 === 0 && <text x={PX0 + cm * KX} y="439" fontSize="11" textAnchor="middle" fill={SOFT}>{cm === 0 ? '0' : `${cm} cm`}</text>}
        </g>
      ))}
      <rect x="64" y="226" width="72" height="172" fill="#D4EEFF" />
      <path d="M100,396V300" stroke="#2E7D32" strokeWidth="4" strokeLinecap="round" />
      {[378, 354, 330, 306].map((y, i) => <path key={y} d={`M100,${y}l-24,-${6 + i * 2}M100,${y}l-22,7M100,${y}l24,-${6 + i * 2}M100,${y}l22,7M100,${y}l-12,-15M100,${y}l12,-15`} stroke="#3E9B4A" strokeWidth="3" strokeLinecap="round" />)}
      <Bubbles x={100} y0={298} y1={236} n={nb} clk={a.clk} w={14} r={2.4} speed={0.5 + rate / 50} />
      <path d="M62,180V392Q62,400 70,400H130Q138,400 138,392V180" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <text x="100" y="170" fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN}>金鱼藻</text>
      {lampOn && <path d={`M${bulbX},296L138,196V396Z`} fill={YELLOW} opacity={clamp(Lnow / 100, 0.14, 1) * 0.45} />}
      <g className="handle" onPointerDown={dragLamp}>
        <rect x={baseX - 60} y="250" width="90" height="150" fill="transparent" />
        <rect x={baseX - 24} y="392" width="48" height="8" rx="3" fill="#8E96A3" stroke={INK} strokeWidth="2.5" />
        <rect x={baseX - 3} y="300" width="6" height="92" fill="#8E96A3" stroke={INK} strokeWidth="2" />
        <path d={`M${baseX - 30},288L${baseX - 58},276V316L${baseX - 30},304Z`} fill={ORANGE} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={bulbX} cy="296" r="9" fill={lampOn ? YELLOW : '#B8B6C0'} stroke={INK} strokeWidth="2" />
        <text x={baseX + 10} y="352" fontSize="12" fontWeight="700">台灯</text>
        <text x={baseX + 10} y="368" fontSize="11" fill={SOFT}>可拖动</text>
      </g>
      {!lampOn && <text x="100" y="210" fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>关灯：没有气泡</text>}
      <g transform="translate(186 98)">
        <rect width="166" height="76" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="20" fontSize="12" fill={SOFT}>这一分钟数到</text>
        <text x="10" y="46" fontSize="12">个气泡</text>
        <text x="156" y="48" fontSize="28" textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{lampOn ? (a.done ? Math.round(rate) : Math.floor(a.count)) : 0}</text>
        <rect x="10" y="54" width="146" height="8" rx="3" fill="#EEE" stroke={INK} strokeWidth="1.5" />
        <rect x="10" y="54" width={146 * (lampOn ? (a.done ? 1 : a.count / Math.max(rate, 0.01)) : 0)} height="8" rx="3" fill={GREEN} />
        <text x="10" y="71" fontSize="11" fill={a.done ? GREEN : SOFT} fontWeight={a.done ? 700 : 400}>{!lampOn ? '灯是关的' : a.done ? '已数满 1 分钟，可以记录' : '计数中…'}</text>
      </g>
    </g>
  );
  const AG = { x: 372, y: 212, w: 434, h: 240 };
  const ax = (v: number) => AG.x + 46 + (v / 100) * (AG.w - 66);
  const ay = (v: number) => AG.y + AG.h - 42 - (v / 50) * (AG.h - 78);
  const bubL = (v: number) => Math.max(0, 50 * (1 - Math.exp(-v / 40)) - 2);
  const algTable = (
    <g transform="translate(372 46)">
      <rect width="434" height="156" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="12" y="21" fontSize="13" fontWeight="900">实验记录（共 {log.length} 组）</text>
      <text x="422" y="21" fontSize="11" textAnchor="end" fill={SOFT}>气泡是光合作用放出的氧气（O₂）</text>
      {['台灯距离', '光照强度（相对值）', '1 分钟的气泡数'].map((t, i) => <text key={t} x={[12, 150, 320][i]} y="42" fontSize="12" fill={SOFT}>{t}</text>)}
      <line x1="8" x2="426" y1="48" y2="48" stroke={INK} strokeOpacity="0.25" />
      {log.length === 0 && <text x="12" y="76" fontSize="12" fill={SOFT}>数满 1 分钟后点「记录这组数据」</text>}
      {log.slice(-5).map((r, i) => (
        <g key={r.d} transform={`translate(0 ${68 + i * 19})`} fontSize="13">
          <text x="12" fontWeight="700">{r.d} cm</text>
          <text x="150" fontFamily="var(--num)">{fmt(lightOf(r.d), 0)}</text>
          <text x="320" fontFamily="var(--num)" fontWeight="700" fill={BLUE}>{r.n} 个</text>
        </g>
      ))}
    </g>
  );
  const algChart = (
    <g>
      <rect x={AG.x} y={AG.y} width={AG.w} height={AG.h} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={AG.x + 12} y={AG.y + 20} fontSize="13" fontWeight="900">气泡数（个/分）随光照强度的变化</text>
      <text x={AG.x + AG.w - 12} y={AG.y + 20} fontSize="11" textAnchor="end" fill={SOFT}>只改变距离，水、金鱼藻、台灯都不变</text>
      <path d={`M${ax(0)},${AG.y + 32}V${ay(0)}H${ax(100)}`} fill="none" stroke={INK} strokeWidth="2" />
      {[0, 10, 20, 30, 40, 50].map((v) => <text key={v} x={ax(0) - 6} y={ay(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
      {[0, 25, 50, 75, 100].map((v) => <text key={v} x={ax(v)} y={ay(0) + 15} fontSize="11" textAnchor="middle" fill={SOFT}>{v}</text>)}
      <text x={ax(50)} y={ay(0) + 31} fontSize="12" textAnchor="middle" fill={SOFT}>光照强度（相对值）</text>
      {(() => { let d = ''; for (let i = 0; i <= 100; i++) { const v = 4.9 + (95.1 * i) / 100; d += `${i ? 'L' : 'M'}${ax(v).toFixed(1)} ${ay(bubL(v)).toFixed(1)}`; } return <path d={d} fill="none" stroke="#B8B6C0" strokeWidth="2.5" strokeDasharray="6 5" />; })()}
      {log.map((r) => <circle key={r.d} cx={ax(lightOf(r.d))} cy={ay(r.n)} r="5" fill={GREEN} stroke={INK} strokeWidth="2" />)}
      <circle cx={ax(Lnow)} cy={ay(lampOn ? rate : 0)} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x={ax(Lnow) + (Lnow > 60 ? -10 : 10)} y={ay(lampOn ? rate : 0) - 10} fontSize="12" fontWeight="700" textAnchor={Lnow > 60 ? 'end' : 'start'} {...halo}>{dist} cm：{fmt(rate, 0)} 个/分</text>
      {log.length >= 3 && <text x={ax(52)} y={ay(12)} fontSize="12" fontWeight="700" fill={GREEN} {...halo}>光照越强，气泡越多</text>}
    </g>
  );

    /* ======================= 画面：光照曲线 ======================= */
  const PL = { x: 62, y: 50, w: 468, h: 300 };
  const Y0 = -12, Y1 = 40;
  const px = (v: number) => PL.x + (v / LMAX) * PL.w;
  const py = (v: number) => PL.y + PL.h - ((v - Y0) / (Y1 - Y0)) * PL.h;
  const curveOf = (f: (v: number) => number) => {
    let d = '';
    for (let i = 0; i <= 200; i++) { const v = (LMAX * i) / 200; d += `${i ? 'L' : 'M'}${px(v).toFixed(1)} ${py(f(v)).toFixed(1)}`; }
    return d;
  };
  const dragCurve = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => { const p = svgPoint(svg.current, ev.clientX, ev.clientY); setL(((p.x - PL.x) / PL.w) * LMAX); });
  };
  const curveScene = (
    <g>
      <text x={PL.x} y="30" fontSize="14" fontWeight="900">净光合（CO₂ 吸收量）随光照强度的变化</text>
      <g className="handle" onPointerDown={dragCurve}>
        <rect x={PL.x - 10} y={PL.y} width={PL.w + 20} height={PL.h + 40} fill="transparent" />
        <rect x={PL.x} y={PL.y} width={PL.w} height={PL.h} fill="#fff" stroke={INK} strokeWidth="2.5" />
        <rect x={px(0)} y={py(0)} width={px(compNow) - px(0)} height={PL.y + PL.h - py(0)} fill="#FDE1DD" />
        <rect x={px(ac.is)} y={PL.y} width={px(LMAX) - px(ac.is)} height={PL.h} fill="#FFF6D6" />
        {[-10, 10, 20, 30, 40].map((v) => <line key={v} x1={PL.x} x2={PL.x + PL.w} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity="0.08" />)}
        <line x1={PL.x} x2={PL.x + PL.w} y1={py(0)} y2={py(0)} stroke={INK} strokeOpacity="0.7" strokeWidth="2" />
        {[0, 40, 80, 120, 160].map((v) => <text key={v} x={px(v)} y={PL.y + PL.h + 16} fontSize="11" textAnchor="middle" fill={SOFT}>{v}</text>)}
        {[-10, 0, 10, 20, 30, 40].map((v) => <text key={v} x={PL.x - 6} y={py(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
        <text x={PL.x + PL.w / 2} y={PL.y + PL.h + 34} fontSize="12" textAnchor="middle" fill={SOFT}>光照强度（相对值）</text>
        <text x="18" y={PL.y + PL.h / 2} fontSize="12" textAnchor="middle" fill={SOFT} transform={`rotate(-90 18 ${PL.y + PL.h / 2})`}>CO₂ / (mg·h⁻¹)</text>
        <path d={curveOf((v) => gross(v, ac.p, ac.is))} fill="none" stroke={BLUE} strokeWidth="3" strokeDasharray="7 5" />
        {air === 'rich' && <path d={curveOf((v) => net(v))} fill="none" stroke={GREEN} strokeWidth="2.5" strokeDasharray="5 5" opacity="0.5" />}
        <path d={curveOf((v) => net(v, ac.p, ac.is))} fill="none" stroke={GREEN} strokeWidth="4.5" strokeLinejoin="round" />
        <path d={`M${px(156)},${py(0) + 3}V${py(-RESP) - 3}M${px(153)},${py(0) + 3}h6M${px(153)},${py(-RESP) - 3}h6`} stroke={ORANGE} strokeWidth="3" />
        <text x={px(151)} y={py(-RESP / 2) + 4} fontSize="12" textAnchor="end" fontWeight="700" fill={ORANGE}>呼吸 {RESP}</text>
        <text x={px(40)} y={py(ac.p) + 4} fontSize="12" fontWeight="700" fill={BLUE} {...halo}>总光合（虚线）</text>
        <text x={px(62)} y={py(7)} fontSize="12" fontWeight="700" fill={GREEN} {...halo}>净光合（实线）</text>
        <text x={px(40)} y={py(-6)} fontSize="12" fontWeight="700" fill={RED} {...halo}>光照太弱：消耗有机物</text>
        <circle cx={px(compNow)} cy={py(0)} r="5.5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={px(compNow) + 9} y={py(0) + 17} fontSize="12" fontWeight="700" {...halo}>光补偿点 {fmt(compNow, 0)}</text>
        <circle cx={px(ac.is)} cy={py(ac.p - RESP)} r="5.5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={px(ac.is)} y={py(ac.p) - 8} fontSize="12" textAnchor="middle" fontWeight="700" {...halo}>光饱和点 {ac.is}</text>
        <line x1={PL.x} x2={px(light)} y1={py(nNow)} y2={py(nNow)} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
        <line x1={px(light)} x2={px(light)} y1={py(nNow)} y2={PL.y + PL.h} stroke={INK} strokeWidth="1.5" strokeDasharray="4 4" />
        <circle cx={px(light)} cy={py(nNow)} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
        <text x={px(light) + (light > 120 ? -12 : 12)} y={py(nNow) - 12} fontSize="13" fontWeight="700" textAnchor={light > 120 ? 'end' : 'start'} pointerEvents="none" {...halo}>光照 {light}</text>
      </g>
    </g>
  );
  const curveCard = (
    <g>
      <rect x="552" y="46" width="256" height="196" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <Sun x={680} y={78} r={15} k={clamp(light / 100, 0, 1)} />
      <path d="M680,78L626,150H736Z" fill={YELLOW} opacity={0.08 + 0.3 * clamp(light / 100, 0, 1)} />
      <g transform="translate(684 164)">
        <path d="M-70,0Q0,-52 70,0Q0,52 -70,0Z" fill="#7CCB6B" stroke={INK} strokeWidth="3" />
        <path d="M-70,0H70M-36,0L-20,-22M-36,0L-20,22M0,0L16,-26M0,0L16,26M34,0L46,-16M34,0L46,16" stroke={INK} strokeOpacity="0.35" strokeWidth="1.5" fill="none" />
      </g>
      {nNow > 0.05 && <Arrow x1={566} y1={128} x2={616} y2={146} color={BLUE} w={2 + nNow / 6} />}
      {nNow > 0.05 && <text x="562" y="120" fontSize="12" fontWeight="700" fill={BLUE}>吸收 CO₂</text>}
      {nNow < -0.05 && <Arrow x1={616} y1={146} x2={566} y2={128} color={ORANGE} w={2 - nNow / 5} />}
      {nNow < -0.05 && <text x="562" y="120" fontSize="12" fontWeight="700" fill={ORANGE}>放出 CO₂</text>}
      {gNow > 0.5 && <Arrow x1={752} y1={146} x2={798} y2={128} color={GREEN} w={2 + gNow / 8} />}
      {gNow > 0.5 && <text x="798" y="120" fontSize="12" textAnchor="end" fontWeight="700" fill={GREEN}>放出 O₂</text>}
      <text x="680" y="228" fontSize="13" textAnchor="middle" fontWeight="900" fill={nNow > 0.05 ? GREEN : nNow < -0.05 ? RED : INK}>{nNow > 0.05 ? '光合 > 呼吸：积累有机物' : nNow < -0.05 ? '光合 < 呼吸：消耗有机物' : '光合 = 呼吸：有机物不增不减'}</text>
      <g transform="translate(552 250)">
        <rect width="256" height="104" rx="6" fill={INK} />
        <text x="12" y="24" fontSize="12" fill="#D9D6E0">光照强度</text>
        <text x="244" y="24" fontSize="14" textAnchor="end" fill="#FFD43B" fontFamily="var(--num)" fontWeight="700">{light}</text>
        <text x="12" y="46" fontSize="12" fill="#D9D6E0">光合作用（总光合）</text>
        <text x="244" y="46" fontSize="14" textAnchor="end" fill="#9FE3C8" fontFamily="var(--num)" fontWeight="700">{fmt(gNow, 1)} mg/h</text>
        <text x="12" y="68" fontSize="12" fill="#D9D6E0">呼吸作用</text>
        <text x="244" y="68" fontSize="14" textAnchor="end" fill="#FF8A80" fontFamily="var(--num)" fontWeight="700">{RESP} mg/h</text>
        <text x="12" y="92" fontSize="12" fill="#fff" fontWeight="700">净光合 = 总光合 − 呼吸</text>
        <text x="244" y="92" fontSize="16" textAnchor="end" fill="#fff" fontFamily="var(--num)" fontWeight="700">{nNow < 0 ? '−' : ''}{fmt(Math.abs(nNow), 1)} mg/h</text>
      </g>
      <g transform="translate(552 362)">
        <rect width="256" height="90" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <rect x="10" y="10" width="34" height="17" rx="3" fill={VIOLET} />
        <text x="27" y="23" fontSize="11" textAnchor="middle" fill="#fff" fontWeight="700">拓展</text>
        {wrap('光补偿点：光合 = 呼吸，净光合为 0。光饱和点：光照再强，光合作用也不再增强；此时提高 CO₂ 浓度还能再提高。', 18).map((l, i) => <text key={i} x="12" y={46 + i * 16} fontSize="12">{l}</text>)}
      </g>
    </g>
  );

    /* ======================= 画面：一天 24 小时 ======================= */
  const DL = { x: 62, w: 468 };
  const P1 = { y: 62, h: 134 }, P2 = { y: 226, h: 138 };
  const dx = (h: number) => DL.x + (h / 24) * DL.w;
  const d1 = (v: number) => P1.y + P1.h - (v / 30) * P1.h;
  const d2 = (v: number) => P2.y + P2.h - ((v - 270) / 210) * P2.h;
  const gAt = (h: number) => gross(lightAt(h));
  const night = hour <= SR || hour >= SS;
  const netDay = gAt(hour) - RESP;
  const dragDay = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => { const p = svgPoint(svg.current, ev.clientX, ev.clientY); setHour(clamp(Math.round(((p.x - DL.x) / DL.w) * 240) / 10, 0, 24)); });
  };
  const pathOf = (f: (h: number) => number) => {
    let d = '';
    for (let i = 0; i <= 240; i++) { const h = (24 * i) / 240; d += `${i ? 'L' : 'M'}${dx(h).toFixed(1)} ${f(h).toFixed(1)}`; }
    return d;
  };
  const dayScene = (
    <g>
      <text x={DL.x} y="22" fontSize="14" fontWeight="900">一天 24 小时：光合作用和呼吸作用</text>
      <g className="handle" onPointerDown={dragDay}>
        <rect x={DL.x - 10} y={P1.y - 14} width={DL.w + 20} height={P2.y + P2.h - P1.y + 44} fill="transparent" />
        {[P1, P2].map((p, i) => (
          <g key={i}>
            <rect x={DL.x} y={p.y} width={DL.w} height={p.h} fill="#fff" stroke={INK} strokeWidth="2.5" />
            <rect x={dx(0)} y={p.y + 1} width={dx(SR) - dx(0)} height={p.h - 2} fill="#DDE3F5" opacity="0.7" />
            <rect x={dx(SS)} y={p.y + 1} width={dx(24) - dx(SS)} height={p.h - 2} fill="#DDE3F5" opacity="0.7" />
          </g>
        ))}
        {[6, 12, 18].map((h) => <line key={h} x1={dx(h)} x2={dx(h)} y1={P1.y} y2={P2.y + P2.h} stroke={INK} strokeOpacity="0.18" strokeDasharray="3 4" />)}
        <path d={`${pathOf((h) => d1((lightAt(h) / AM) * 30))}L${dx(24)},${d1(0)}L${dx(0)},${d1(0)}Z`} fill={YELLOW} opacity="0.45" />
        <line x1={DL.x} x2={DL.x + DL.w} y1={d1(RESP)} y2={d1(RESP)} stroke={ORANGE} strokeWidth="3" strokeDasharray="7 5" />
        <path d={pathOf((h) => d1(gAt(h)))} fill="none" stroke={GREEN} strokeWidth="4" strokeLinejoin="round" />
        {[0, 10, 20, 30].map((v) => <text key={v} x={DL.x - 6} y={d1(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
        <text x={DL.x + 8} y={d1(0) - 6} fontSize="11" fill={SOFT}>强度 / (mg·h⁻¹)</text>
        <text x={dx(21)} y={d1(27)} fontSize="12" textAnchor="middle" fill={SOFT}>夜</text>
        <text x={dx(3)} y={d1(27)} fontSize="12" textAnchor="middle" fill={SOFT}>夜</text>
        <text x={dx(12)} y={d1(28)} fontSize="12" textAnchor="middle" fontWeight="700" fill="#8A6D00" {...halo}>光照强度</text>
        <text x={dx(12)} y={d1(RESP) + 16} fontSize="12" textAnchor="middle" fontWeight="700" fill={ORANGE} {...halo}>呼吸作用 {RESP}（昼夜都进行）</text>
        <text x={dx(9.6)} y={d1(25) + 18} fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN} {...halo}>光合作用</text>
        <path d={pathOf((h) => d2(co2At(h)))} fill="none" stroke={BLUE} strokeWidth="4" strokeLinejoin="round" />
        {[300, 350, 400, 450].map((v) => <text key={v} x={DL.x - 6} y={d2(v) + 4} fontSize="11" textAnchor="end" fill={SOFT}>{v}</text>)}
        <text x={DL.x + 8} y={P2.y + 15} fontSize="11" fill={SOFT}>CO₂ 浓度（示意）</text>
        {[0, 6, 12, 18, 24].map((h) => <text key={h} x={dx(h)} y={P2.y + P2.h + 16} fontSize="11" textAnchor="middle" fill={SOFT}>{h} 时</text>)}
        <circle cx={dx(T_AM)} cy={d2(co2At(T_AM))} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={dx(T_AM) + 26} y={d2(co2At(T_AM)) - 4} fontSize="12" fontWeight="700" {...halo}>最高 {clock(T_AM)}</text>
        <circle cx={dx(T_PM)} cy={d2(co2At(T_PM))} r="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={dx(T_PM) + 6} y={d2(co2At(T_PM)) - 30} fontSize="12" fontWeight="700" {...halo}>最低 {clock(T_PM)}</text>
        <line x1={dx(hour)} x2={dx(hour)} y1={P1.y} y2={P2.y + P2.h} stroke={INK} strokeWidth="2" />
        <circle cx={dx(hour)} cy={d1(gAt(hour))} r="7" fill={GREEN} stroke={INK} strokeWidth="2.5" />
        <circle cx={dx(hour)} cy={d1(RESP)} r="5" fill={ORANGE} stroke={INK} strokeWidth="2" />
        <circle cx={dx(hour)} cy={d2(co2At(hour))} r="7" fill={BLUE} stroke={INK} strokeWidth="2.5" />
        <rect x={clamp(dx(hour) - 26, DL.x, DL.x + DL.w - 52)} y={P1.y - 22} width="52" height="19" rx="4" fill={INK} />
        <text x={clamp(dx(hour), DL.x + 26, DL.x + DL.w - 26)} y={P1.y - 8} fontSize="12" textAnchor="middle" fill="#FFD43B" fontFamily="var(--num)" fontWeight="700">{clock(hour)}</text>
      </g>
      <text x={DL.x + DL.w / 2} y={P2.y + P2.h + 34} fontSize="12" textAnchor="middle" fill={SOFT}>拖动竖线改变时间</text>
    </g>
  );
  const sunU = clamp((hour - SR) / (SS - SR), 0, 1);
  const moonU = hour >= SS ? (hour - SS) / 12 : (hour + 6) / 12;
  const dayCard = (
    <g>
      <rect x="552" y="46" width="256" height="160" rx="6" fill={night ? '#2A2833' : '#EAF6FF'} stroke={INK} strokeWidth="2.5" />
      {!night && <Sun x={610 + 140 * sunU} y={140 - 76 * Math.sin(Math.PI * sunU)} r={13} k={clamp(lightAt(hour) / AM, 0, 1)} />}
      {night && <path d={`M${606 + 140 * moonU},${134 - 70 * Math.sin(Math.PI * moonU)}a12,12 0 1 0 10,17a9,9 0 1 1 -10,-17z`} fill="#FFD43B" />}
      <Plant x={680} y={184} s={0.4} dim={night ? 0.35 : 0} />
      {netDay > 0.05 && <Arrow x1={584} y1={172} x2={630} y2={184} color={BLUE} w={2 + netDay / 6} />}
      {netDay > 0.05 && <text x="562" y="198" fontSize="11" fontWeight="700" fill={BLUE}>吸收 CO₂</text>}
      {netDay < -0.05 && <Arrow x1={630} y1={184} x2={584} y2={172} color={ORANGE} w={2 - netDay / 5} />}
      {netDay < -0.05 && <text x="562" y="198" fontSize="11" fontWeight="700" fill={night ? '#FF8A80' : ORANGE}>放出 CO₂</text>}
      {gAt(hour) > 0.5 && <Arrow x1={730} y1={184} x2={776} y2={172} color={GREEN} w={2 + gAt(hour) / 8} />}
      {gAt(hour) > 0.5 && <text x="798" y="198" fontSize="11" textAnchor="end" fontWeight="700" fill={GREEN}>放出 O₂</text>}
      <g transform="translate(552 214)">
        <rect width="256" height="150" rx="6" fill={INK} />
        {([['时间', clock(hour), '#FFD43B'], ['光照强度', fmt(lightAt(hour), 0), '#FFD43B'], ['光合作用', `${fmt(gAt(hour), 1)} mg/h`, '#9FE3C8'], ['呼吸作用', `${RESP} mg/h`, '#FF8A80'], ['净光合', `${netDay < 0 ? '−' : ''}${fmt(Math.abs(netDay), 1)} mg/h`, '#fff'], ['累计有机物（以 CO₂ 计）', `${cum(hour) - RESP * hour < 0 ? '−' : ''}${fmt(Math.abs(cum(hour) - RESP * hour), 0)} mg`, '#fff']] as [string, string, string][]).map(([k, v, c], i) => (
          <g key={k} transform={`translate(12 ${24 + i * 22})`}>
            <text fontSize="12" fill="#D9D6E0">{k}</text>
            <text x="232" fontSize="14" textAnchor="end" fill={c} fontFamily="var(--num)" fontWeight="700">{v}</text>
          </g>
        ))}
      </g>
      <g transform="translate(552 372)">
        <rect width="256" height="80" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <rect x="10" y="9" width="34" height="17" rx="3" fill={VIOLET} />
        <text x="27" y="22" fontSize="11" textAnchor="middle" fill="#fff" fontWeight="700">拓展</text>
        {wrap(`一天中 CO₂ 浓度最高在 ${clock(T_AM)}（光合 = 呼吸），最低在 ${clock(T_PM)}。`, 18).map((l, i) => <text key={i} x="12" y={44 + i * 16} fontSize="12">{l}</text>)}
      </g>
    </g>
  );

  /* ======================= 讲解 ======================= */
  let say: ReactNode = null;
  let mood: Mood = 'happy';
  if (mode === 'leaf') {
    if (lf.step === 0) {
      if (!lf.dark) say = <>实验目的：验证<b>绿叶在光下制造有机物（淀粉）</b>，并证明<b>光是光合作用不可缺少的条件</b>。第一步：把盆栽天竺葵放到黑暗处一昼夜（暗处理）。为什么要暗处理？看右边「叶片里的淀粉」的变化。</>;
      else if (lf.darkK < 1) { mood = 'think'; say = <>暗处理中：没有光，<b>光合作用停止</b>，但<b>呼吸作用仍在进行</b>，叶片里原有的淀粉被消耗或运走（还剩 {pct(s0)}）。</>; }
      else { mood = 'wow'; say = <>暗处理完成：叶片里原有的淀粉只剩约 {pct(s0)}，几乎没有了。这样后面检测到的淀粉，才是光下新制造的。点「下一步：遮光」。</>; }
    } else if (lf.step === 1) {
      mood = lf.cover === 'both' ? 'happy' : 'oops';
      say = lf.cover === 'both' ? <>用黑纸片把一片叶的中间一段<b>上下两面都遮住</b>，其余部分正常见光。同一片叶上形成对照：遮光部分（对照组）和见光部分（实验组）。点「放到光下照射」。</>
        : lf.cover === 'top' ? <>只遮了上面一面：叶片下面还漏光，遮光部分也会进行光合作用。可以继续做，看看结果有什么不同。</>
          : <>没有遮光：整片叶都见光，<b>没有对照</b>，做完了也不能说明光是必需条件。可以继续做看看。</>;
    } else if (lf.step === 2) {
      mood = lf.sunK < 1 ? 'think' : 'wow';
      say = lf.sunK < 1 ? <>光照中：见光部分进行光合作用，淀粉增加到 {pct(st.exp)}；遮光部分{lf.cover === 'both' ? '见不到光，淀粉没有增加' : lf.cover === 'top' ? '下面漏光，淀粉也增加了一些' : '同样见光，淀粉也增加'}（{pct(st.cov)}）。</>
        : <>光照 {HOURS} 小时后：见光部分淀粉 {pct(st.exp)}，遮光部分 {pct(st.cov)}。现在摘下叶片，去掉黑纸片。</>;
    } else if (lf.step === 3) {
      say = lf.cutK < 1 ? <>摘下叶片，去掉黑纸片……</> : <>黑纸片取下来了，虚线之间就是原来被遮住的部分。下面检测淀粉：先<b>脱色</b>，把叶片变成黄白色。</>;
    } else if (lf.step === 4) {
      if (lf.direct) { mood = 'oops'; say = lf.deco < 1 ? <>危险！<b>酒精直接加热会着火燃烧</b>，酒精很快挥发完，叶片来不及脱色。正确做法是<b>隔水加热</b>：大烧杯里装水，小烧杯里装酒精和叶片。</> : <>酒精烧起来了，叶片还是绿色的，没有脱色。可以继续做下去看后果，也可以点「重新做」改用隔水加热。</>; }
      else if (!lf.bath) say = <>把叶片放入盛有酒精的小烧杯，<b>隔水加热</b>。叶绿素能溶于酒精而不溶于水，所以叶片会变成黄白色，酒精变成绿色。也可以故意「直接加热酒精」看看后果。</>;
      else if (lf.deco < 1) { mood = 'think'; say = <>隔水加热中：水浴约 100 ℃，酒精约 78 ℃ 沸腾。叶绿素不断溶进酒精，叶片逐渐变成黄白色，酒精变绿（脱色 {pct(dec)}）。</>; }
      else { mood = 'wow'; say = <>脱色完成：叶片变成了<b>黄白色</b>，酒精变成了<b>绿色</b>（溶有叶绿素）。下一步用清水漂洗。</>; }
    } else if (lf.step === 5) {
      say = lf.rinseK < 1 ? <>清水漂洗：洗去叶片上残留的酒精。</> : <>漂洗好了。为什么要漂洗？酒精会把碘液冲淡，染色就不明显了。现在滴加碘液。</>;
    } else if (lf.step === 6) {
      mood = 'think';
      say = lf.iodine < 1 ? <>滴加碘液……<b>淀粉遇碘变蓝</b>。</> : <>碘液滴好了。点「观察结果」，比较见光部分和遮光部分的颜色。</>;
    } else if (leafClear(lf)) {
      mood = 'wow';
      say = <>实验成功！<b>见光部分变蓝</b>（有淀粉，{pct(st.exp)}），<b>遮光部分不变蓝</b>（没有淀粉，{pct(st.cov)}）。结论：<b>光是绿色植物进行光合作用不可缺少的条件</b>；<b>光合作用的产物有淀粉（有机物）</b>。</>;
    } else {
      mood = 'oops';
      say = <>这次实验有 {problems.length} 处问题：{problems.map((k) => WRONG[k].split('：')[0]).join('；')}。结果不能说明问题，点「重新做」，按正确方法再来一次。</>;
    }
  } else if (mode === 'algae') {
    if (!lampOn) { mood = 'think'; say = <>关灯了：没有光，<b>光合作用停止</b>，金鱼藻不再放出氧气，所以没有气泡。但<b>呼吸作用仍在进行</b>（消耗氧气、放出 CO₂）。开灯再数一次。</>; }
    else if (log.length >= 3) { mood = 'wow'; say = <>记录了 {log.length} 组：{log.map((r) => `${r.d} cm → ${r.n} 个`).join('，')}。台灯越近，光照越强，1 分钟的气泡越多——<b>在一定范围内，光照越强，光合作用越强</b>。但靠近到 10~15 cm 后再靠近，气泡增加得很少。</>; }
    else say = <>气泡是金鱼藻光合作用放出的<b>氧气</b>。拖动台灯或用滑块改变距离，数满 1 分钟后点「记录这组数据」。现在距离 {dist} cm，光照强度（相对值）{fmt(Lnow, 0)}，1 分钟约 {fmt(rate, 0)} 个气泡。已记录 {log.length} 组，还要再记 {Math.max(0, 3 - log.length)} 组。</>;
  } else if (mode === 'curve') {
    if (light === 0) { mood = 'think'; say = <>光照为 0：<b>光合作用停止</b>，但<b>呼吸作用仍在进行</b>，植物放出 CO₂（净光合 −{RESP} mg/h），消耗有机物。向右拖动黄点，增强光照。</>; }
    else if (Math.abs(light - compNow) <= 2) { mood = 'wow'; say = <>光照 {light}，这是<b>光补偿点</b>（{fmt(compNow, 0)}）：光合作用吸收的 CO₂ 正好等于呼吸作用放出的 CO₂（都是 {RESP} mg/h），<b>有机物不增也不减</b>。{seen.sat ? '' : '继续增强光照，找到曲线变平的地方（光饱和点）。'}</>; }
    else if (light >= ac.is - 2) { mood = 'wow'; say = <>光照 {light}，已达到<b>光饱和点</b>（{ac.is}）：曲线变平了，再增强光照，光合作用也不再增加（总光合 {fmt(gNow, 0)} mg/h，净光合 {fmt(nNow, 0)} mg/h）。{air === 'normal' ? '试试把 CO₂ 调高（拓展）。' : '高 CO₂ 下光合作用更强：光饱和后，CO₂ 浓度成了限制因素。'}{seen.comp ? '' : '再把光照调弱，找到净光合为 0 的光补偿点。'}</>; }
    else if (light < compNow) { mood = 'think'; say = <>光照 {light} 低于光补偿点：光合作用 {fmt(gNow, 1)} mg/h 小于呼吸作用 {RESP} mg/h，净光合 <b>−{fmt(-nNow, 1)}</b> mg/h，植物在<b>消耗有机物</b>。</>; }
    else say = <>光照 {light} 高于光补偿点：光合作用 {fmt(gNow, 1)} mg/h 大于呼吸作用 {RESP} mg/h，净光合 <b>{fmt(nNow, 1)}</b> mg/h，植物在<b>积累有机物</b>。光照增强，光合作用先快后慢地增强。</>;
  } else {
    const c = co2At(hour);
    if (night) { mood = 'think'; say = <>{clock(hour)}，没有光：<b>光合作用停止</b>，<b>呼吸作用仍在进行</b>（放出 CO₂ {RESP} mg/h）。空气中的 CO₂ 浓度在升高（现在 {fmt(c, 0)}）。植物一整夜都在消耗有机物。</>; }
    else if (Math.abs(netDay) < 0.3) { mood = 'wow'; say = <>{clock(hour)}：光合作用和呼吸作用一样强（{fmt(gAt(hour), 1)} mg/h），净光合为 0，CO₂ 浓度{hour < 12 ? '升到最高' : '降到最低'}（{fmt(c, 0)}）。</>; }
    else if (netDay > 0) say = <>{clock(hour)}，光照强度 {fmt(lightAt(hour), 0)}：光合作用 {fmt(gAt(hour), 1)} mg/h 大于呼吸作用 {RESP} mg/h，植物吸收 CO₂、放出 O₂、<b>积累有机物</b>。空气中的 CO₂ 浓度在下降（现在 {fmt(c, 0)}）。</>;
    else { mood = 'think'; say = <>{clock(hour)}，光照很弱：光合作用 {fmt(gAt(hour), 1)} mg/h 小于呼吸作用 {RESP} mg/h，植物还在<b>消耗有机物</b>，CO₂ 浓度还在升高（现在 {fmt(c, 0)}）。</>; }
  }
  if (note) { say = note.text; mood = note.mood; }

  /* ======================= 组装 ======================= */
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="绿色植物的光合作用与呼吸作用">
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'leaf' && <>{stepper}{head}{leafScenes[lf.step]}{leafCard}</>}
      {mode === 'algae' && <>{algaeScene}{algTable}{algChart}</>}
      {mode === 'curve' && <>{curveScene}{curveCard}</>}
      {mode === 'day' && <>{dayScene}{dayCard}</>}
    </svg>
  );
  const controls = (
    <>
      <Seg value={mode} onChange={(m) => { setMode(m); setNote(null); }} options={[['leaf', '绿叶实验'], ['algae', '金鱼藻'], ['curve', '光照曲线'], ['day', '一天 24 小时']]} />
      {mode === 'leaf' && (
        <>
          {lf.step === 0 && !lf.dark && !lf.skip && <><button type="button" className="btn sm sun" onClick={() => doDark(true)}>暗处理一昼夜</button><button type="button" className="btn sm" onClick={() => doDark(false)}>不暗处理，直接做</button></>}
          {lf.step === 0 && (lf.dark || lf.skip) && <button type="button" className="btn sm sun" disabled={lf.dark && lf.darkK < 1} onClick={toShade}>下一步：遮光</button>}
          {lf.step === 1 && (
            <>
              <Seg value={lf.cover} onChange={(v) => { sfx.tap(); up({ cover: v }); }} options={[['both', '遮上下两面'], ['top', '只遮上面'], ['none', '不遮光']]} />
              <button type="button" className="btn sm sun" onClick={toSun}>放到光下照射</button>
            </>
          )}
          {lf.step === 2 && <button type="button" className="btn sm sun" disabled={lf.sunK < 1} onClick={pick}>摘下叶片，去掉黑纸片</button>}
          {lf.step === 3 && <button type="button" className="btn sm sun" disabled={lf.cutK < 1} onClick={() => { sfx.tap(); up({ step: 4, deco: 0, bath: false }); }}>下一步：酒精脱色</button>}
          {lf.step === 4 && !lf.bath && (
            <>
              <button type="button" className="btn sm sun" onClick={() => toBath(false)}>隔水加热脱色</button>
              <button type="button" className="btn sm tomato" onClick={() => toBath(true)}>直接加热酒精（危险）</button>
              <button type="button" className="btn sm ghost" onClick={skipDeco}>不脱色，直接滴碘液</button>
            </>
          )}
          {lf.step === 4 && lf.bath && <button type="button" className="btn sm sun" disabled={lf.deco < 1} onClick={rinse}>清水漂洗</button>}
          {lf.step === 5 && <button type="button" className="btn sm sun" disabled={lf.rinseK < 1} onClick={iodine}>滴加碘液</button>}
          {lf.step === 6 && <button type="button" className="btn sm sun" disabled={lf.iodine < 1} onClick={observe}>观察结果</button>}
          <button type="button" className="btn sm ghost" onClick={resetLeaf}>重新做</button>
        </>
      )}
      {mode === 'algae' && (
        <>
          <Slider label="台灯距离" value={dist} min={DMIN} max={DMAX} step={1} unit="cm" onChange={changeDist} color="var(--orange)" />
          <div className="quick">{[10, 20, 30, 45].map((d) => <button key={d} type="button" onClick={() => { sfx.tap(); changeDist(d); }}>{d} cm</button>)}</div>
          <button type="button" className="btn sm sun" onClick={record} disabled={!lampOn || !a.done}>记录这组数据</button>
          <button type="button" className={`btn sm ${lampOn ? '' : 'tomato'}`} onClick={toggleLamp}>{lampOn ? '关灯' : '开灯'}</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setLog([]); restart(); setNote(null); }}>清空记录</button>
        </>
      )}
      {mode === 'curve' && (
        <>
          <Slider label="光照强度" value={light} min={0} max={LMAX} step={1} onChange={setL} color="var(--yellow)" />
          <div className="quick">{[0, 40, 80, 120, 160].map((v) => <button key={v} type="button" onClick={() => { sfx.tap(); setL(v); }}>光照 {v}</button>)}</div>
          <Seg value={air} onChange={setAir} options={[['normal', '普通 CO₂'], ['rich', '高 CO₂（拓展）']]} />
        </>
      )}
      {mode === 'day' && (
        <>
          <Slider label="时间" value={hour} min={0} max={24} step={0.1} unit="时" format={(v) => clock(v)} onChange={setHour} color="var(--cobalt)" />
          <div className="quick">{[3, 6, 9, 12, 15, 18, 21].map((h) => <button key={h} type="button" onClick={() => { sfx.tap(); setHour(h); }}>{clock(h)}</button>)}</div>
          <button type="button" className="btn sm sun" onClick={() => { sfx.tap(); setHour(T_AM); }}>CO₂ 最高</button>
          <button type="button" className="btn sm" onClick={() => { sfx.tap(); setHour(T_PM); }}>CO₂ 最低</button>
        </>
      )}
    </>
  );
  const readout: [string, ReactNode][] =
    mode === 'leaf'
      ? [['当前步骤', `${lf.step + 1}. ${LEAF_STEPS[lf.step]}`], ['见光部分淀粉', pct(st.exp)], ['遮光部分淀粉', pct(st.cov)], ['做错试过', `${tried.length} 种`]]
      : mode === 'algae'
        ? [['台灯距离', `${dist} cm`], ['光照强度', fmt(Lnow, 0)], ['气泡数', `${fmt(rate, 0)} 个/分`], ['已记录', `${log.length} 组`]]
        : mode === 'curve'
          ? [['光照强度', light], ['光合作用', `${fmt(gNow, 1)} mg/h`], ['呼吸作用', `${RESP} mg/h`], ['净光合', `${nNow < 0 ? '−' : ''}${fmt(Math.abs(nNow), 1)} mg/h`]]
          : [['时间', clock(hour)], ['光合作用', `${fmt(gAt(hour), 1)} mg/h`], ['呼吸作用', `${RESP} mg/h`], ['CO₂ 浓度', fmt(co2At(hour), 0)]];

  return (
    <ItemShell
      id="photosynthesis"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={controls}
      readout={<Readout items={readout} />}
      side={
        <Problem
          q="某绿色植物在适宜光照下，测得每小时从外界吸收 CO₂ 16 mg，同时呼吸作用每小时放出 CO₂ 9 mg。（1）该植物每小时光合作用实际吸收 CO₂ 多少 mg？（2）在黑暗条件下，该植物每小时放出 CO₂ 多少 mg？（3）若白天光照 12 h、黑夜 12 h，且白天光合作用强度不变，一昼夜植物净吸收 CO₂ 多少 mg？"
          fields={[{ label: '（1）', answer: 25, unit: 'mg' }, { label: '（2）', answer: 9, unit: 'mg' }, { label: '（3）', answer: 84, unit: 'mg' }]}
          hint="从外界吸收的是净光合：实际光合 = 净光合 + 呼吸。呼吸作用昼夜都进行。"
          solution={<p>（1）实际光合 = 16 + 9 = 25 mg。（2）黑暗中光合作用停止，只进行呼吸作用，放出 CO₂ 9 mg。（3）白天 12 h 光合作用吸收 25 × 12 = 300 mg；一昼夜 24 h 呼吸作用放出 9 × 24 = 216 mg；净吸收 300 − 216 = 84 mg。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
