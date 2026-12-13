import { useEffect, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
type Mode = 'cond' | 'cotton' | 'candle' | 'blast';
const MODES: [Mode, string][] = [['cond', '白磷红磷'], ['cotton', '棉花碎片'], ['candle', '蜡烛灭火'], ['blast', '粉尘爆炸']];

// —— 模式一：80 °C 热水 + 铜片上的白磷、红磷 + 水中的白磷（人教版实验 7-1）——
const IGNITE = { white: 40, red: 240 }; // 着火点 °C
const BEAKER = { x: 250, y: 150, w: 320, h: 250 };
const WATER_Y = 230; // 水面
const COPPER = { x1: 275, x2: 545, y: WATER_Y - 10 };
const WHITE_CU = { x: 340, y: COPPER.y - 14 }; // 铜片上的白磷
const RED_CU = { x: 480, y: COPPER.y - 14 }; // 铜片上的红磷
const WHITE_W = { x: 410, y: 362 }; // 水中的白磷

// —— 模式二：铜片上的棉花（蘸酒精 / 蘸水）和乒乓球碎片、滤纸碎片 ——
const SAMPLE = {
  alc: { name: '棉花（蘸酒精）', ign: 60, color: '#FFFFFF', note: '酒精易燃，着火点低' },
  wat: { name: '棉花（蘸水）', ign: Infinity, color: '#BFE6FF', note: '水不是可燃物' },
  ping: { name: '乒乓球碎片', ign: 180, color: '#F6EFA8', note: '着火点较低' },
  paper: { name: '滤纸碎片', ign: 240, color: '#E9E5DB', note: '着火点较高' },
} as const;
type Sample = keyof typeof SAMPLE;
const SKEYS: Sample[] = ['alc', 'wat', 'ping', 'paper'];
const SX = { alc: 245, wat: 350, ping: 465, paper: 575 };
const CU_TOP = 320; // 酒精灯把铜片加热到的最高温度（示意）

// —— 模式四：面粉粉尘爆炸（人教版实验 7-3）——
const CAN = { x: 330, y: 210, w: 160, h: 190 };

type Talk = { say: React.ReactNode; mood: 'happy' | 'wow' | 'think' | 'oops' };

/** 一簇火苗：k 用来让不同的火苗闪得不一样。 */
function Flame({ x, y, s, k, clock, color = '#FF5B24' }: { x: number; y: number; s: number; k: number; clock: number; color?: string }) {
  const f = 1 + 0.14 * Math.sin(clock * 17 + k * 2) + 0.08 * Math.sin(clock * 29 + k);
  return (
    <g transform={`translate(${x} ${y}) scale(${s} ${s * f})`}>
      <path d="M0 0C-17 -4 -16 -22 -4 -36C-3 -26 3 -28 3 -40C14 -28 17 -10 0 0Z" fill={color} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M0 -2C-8 -4 -8 -14 -1 -22C0 -16 4 -16 5 -10C7 -6 4 -2 0 -2Z" fill="#FFD43B" />
    </g>
  );
}

/** 温度计：0~max，刻度在右边，marks 是左边标出的几个关键温度（着色点）。 */
function Thermo({ x, y, t, max, step, marks = [] }: { x: number; y: number; t: number; max: number; step: number; marks?: { v: number; label: string; color: string }[] }) {
  const span = 238, yOf = (v: number) => 228 - (clamp(v, 0, max) / max) * span;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-9" y="0" width="18" height="238" rx="9" fill="#fff" stroke={INK} strokeWidth="3" />
      <circle cx="0" cy="252" r="17" fill="#E2392B" stroke={INK} strokeWidth="3" />
      <rect x="-5" y={yOf(t)} width="10" height={228 - yOf(t) + 24} fill="#E2392B" />
      {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => (
        <g key={v}>
          <line x1="9" y1={yOf(v)} x2="19" y2={yOf(v)} stroke={INK} strokeWidth="2" />
          <text x="24" y={yOf(v) + 4} fontSize="12" fontWeight="700">{v}</text>
        </g>
      ))}
      {marks.map((m) => (
        <g key={m.label}>
          <line x1="-22" y1={yOf(m.v)} x2="-9" y2={yOf(m.v)} stroke={m.color} strokeWidth="3" />
          <text x="-26" y={yOf(m.v) + 4} fontSize="11" textAnchor="end" fontWeight="700" fill={m.color}>{m.label}</text>
        </g>
      ))}
      <text x="0" y="-12" fontSize="14" fontWeight="900" textAnchor="middle">{fmt(t, 0)} °C</text>
    </g>
  );
}

const ORANGE = '#FF5B24', RED = '#E2392B', GREEN = '#17A673', BLUE = '#2F5BEA', SOFT = '#6B6874';
type Act = 'none' | 'cover' | 'co2' | 'cut' | 'blow';
const OUT_AT: Record<Exclude<Act, 'none'>, number> = { cover: 3, co2: 0.8, cut: 0.3, blow: 0.5 };

/** 燃烧的条件：白磷红磷、棉花碎片、蜡烛灭火、面粉粉尘爆炸（人教版九年级上册第七单元）。 */
export default function Combustion() {
  const [mode, setMode] = useState<Mode>('cond');
  const [clock, setClock] = useState(0);
  const [tw, setTw] = useState(80); // 热水温度
  const [air, setAir] = useState(false); // 往水里通空气
  const [ct, setCt] = useState(20); // 铜片温度
  const [heat, setHeat] = useState(false);
  const [burn, setBurn] = useState<Record<Sample, number>>({ alc: 0, wat: 0, ping: 0, paper: 0 });
  const [act, setAct] = useState<Act>('none');
  const [actT, setActT] = useState(0);
  const [done, setDone] = useState<Partial<Record<Exclude<Act, 'none'>, boolean>>>({});
  const [bStep, setBStep] = useState<0 | 1 | 2 | 3>(0);
  const [bT, setBT] = useState(0);
  const [note, setNote] = useState<Talk | null>(null);
  const { tasks, complete } = useTasks('combustion', [
    '「白磷红磷」：80 ℃ 热水中，铜片上的白磷燃烧、红磷不燃烧；再通入空气，水里的白磷也燃烧',
    '「棉花碎片」：加热铜片，找出哪些能燃烧、谁先燃烧',
    '「蜡烛灭火」：用 3 种不同的方法熄灭蜡烛',
    '算出练一练里的答案',
  ]);

  const whiteCu = tw >= IGNITE.white; // 铜片上的白磷：温度够、有氧气
  const whiteW = tw >= IGNITE.white && air; // 水中的白磷：通入空气才接触得到氧气
  const lit = act === 'none' || actT < OUT_AT[act];
  const burnt = SKEYS.filter((k) => burn[k] > 0.2);

  useRaf(true, (dt) => {
    setClock((c) => c + dt);
    if (mode === 'cotton') {
      if (heat) setCt((t) => Math.min(CU_TOP, t + 30 * dt));
      setBurn((b) => {
        let ch = false;
        const nb = { ...b };
        for (const k of SKEYS) if (nb[k] >= 0 && nb[k] < 6 && ct >= SAMPLE[k].ign) { nb[k] = Math.min(6, nb[k] + dt); ch = true; }
        return ch ? nb : b;
      });
    }
    if (mode === 'candle' && act !== 'none') setActT((t) => t + dt);
    if (mode === 'blast' && (bStep === 1 || bStep === 2)) setBT((t) => t + dt);
  });

  useEffect(() => { if (mode === 'cond' && whiteCu && whiteW) complete(0); }, [mode, whiteCu, whiteW, complete]);
  useEffect(() => { if (mode === 'cotton' && burnt.length >= 3) complete(1); }, [mode, burnt.length, complete]);
  useEffect(() => {
    if (mode !== 'candle' || act === 'none' || lit) return;
    setDone((d) => {
      if (d[act]) return d;
      const nd = { ...d, [act]: true };
      if (Object.keys(nd).length >= 3) complete(2);
      return nd;
    });
  }, [mode, act, lit, complete]);
  useEffect(() => { if (mode === 'blast' && bStep === 1 && bT > 1.2) { setBStep(2); setBT(0); } }, [mode, bStep, bT]);
  useEffect(() => { if (mode === 'blast' && bStep === 2 && bT > 2.2) setBStep(3); }, [mode, bStep, bT]);
  useEffect(() => { if (bStep === 2 && bT === 0) sfx.boom(); }, [bStep, bT]);

  const switchMode = (m: Mode) => { sfx.tap(); setMode(m); setNote(null); };
  const doAct = (a: Exclude<Act, 'none'>) => {
    sfx.tap();
    if (a === 'cut') sfx.zap();
    setAct(a);
    setActT(0);
    setNote(null);
  };
  const relight = () => { sfx.pop(); setAct('none'); setActT(0); setNote(null); };
  const blow = () => {
    if (bStep !== 0) return;
    sfx.whoosh();
    setBStep(1);
    setBT(0);
    setNote(null);
  };

  // ---------- 模式一：白磷、红磷 ----------
  const condStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="热水中的铜片上白磷燃烧、红磷不燃烧">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="30" fontSize="14" fontWeight="800">实验 7-1：热水中的铜片</text>
      <text x="14" y="50" fontSize="12" fill={SOFT}>铜片上放白磷和红磷，水里再放一块白磷</text>
      <rect x={BEAKER.x + 2} y={WATER_Y} width={BEAKER.w - 4} height={BEAKER.y + BEAKER.h - WATER_Y - 2} fill="#CFEFFF" />
      <path d={`M${BEAKER.x} ${BEAKER.y}V${BEAKER.y + BEAKER.h - 10}q0 10 10 10h${BEAKER.w - 20}q10 0 10 -10V${BEAKER.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      <line x1={BEAKER.x + 2} x2={BEAKER.x + BEAKER.w - 2} y1={WATER_Y} y2={WATER_Y} stroke={BLUE} strokeWidth="2" strokeDasharray="6 5" />
      <rect x={COPPER.x1} y={COPPER.y} width={COPPER.x2 - COPPER.x1} height="8" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <circle cx={WHITE_CU.x} cy={WHITE_CU.y} r="9" fill="#FFF6D6" stroke={INK} strokeWidth="2.5" />
      {whiteCu && <Flame x={WHITE_CU.x} y={WHITE_CU.y - 6} s={1.1} k={1} clock={clock} />}
      <circle cx={RED_CU.x} cy={RED_CU.y} r="9" fill="#B02418" stroke={INK} strokeWidth="2.5" />
      <circle cx={WHITE_W.x} cy={WHITE_W.y} r="9" fill="#FFF6D6" stroke={INK} strokeWidth="2.5" />
      {whiteW && <Flame x={WHITE_W.x} y={WHITE_W.y - 6} s={0.9} k={2} clock={clock} />}
      {air && [0, 1, 2, 3, 4].map((i) => {
        const ph = (clock * 0.9 + i / 5) % 1;
        return <circle key={i} cx={WHITE_W.x + 14 * Math.sin(i * 2.1)} cy={WHITE_W.y + 12 - ph * (WHITE_W.y + 12 - WATER_Y - 6)} r={3 + (i % 2)} fill="#fff" stroke={BLUE} strokeWidth="1.5" />;
      })}
      <text x={WHITE_CU.x} y="250" fontSize="12" textAnchor="middle" fontWeight="700">白磷（铜片上）</text>
      <text x={RED_CU.x} y="250" fontSize="12" textAnchor="middle" fontWeight="700">红磷（铜片上）</text>
      <text x={WHITE_W.x} y="390" fontSize="12" textAnchor="middle" fontWeight="700">白磷（水中）</text>
      <Thermo x={700} y={110} t={tw} max={300} step={50} marks={[{ v: IGNITE.white, label: '白磷 40', color: ORANGE }, { v: IGNITE.red, label: '红磷 240', color: RED }]} />
      <g transform="translate(14 76)">
        <rect width="216" height="150" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="22" fontSize="12" fontWeight="800">燃烧要同时满足三个条件</text>
        {([['是可燃物', true], ['温度达到着火点', tw >= IGNITE.white], ['与氧气接触', true]] as [string, boolean][]).map(([t, ok], i) => (
          <g key={t} transform={`translate(10 ${36 + i * 22})`} fontSize="12"><circle cx="7" cy="8" r="6" fill={ok ? GREEN : RED} /><text x="20" y="12" fontWeight="700">{t}</text></g>
        ))}
        <text x="10" y="116" fontSize="12" fill={SOFT}>水中的白磷：温度够，</text>
        <text x="10" y="134" fontSize="12" fontWeight="700" fill={air ? GREEN : RED}>{air ? '通入空气后接触氧气 → 燃烧' : '但接触不到氧气 → 不燃烧'}</text>
      </g>
    </svg>
  );

  // ---------- 模式二：棉花、乒乓球碎片、滤纸碎片 ----------
  const cottonStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="铜片上加热棉花、乒乓球碎片和滤纸碎片">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="30" fontSize="14" fontWeight="800">实验 7-2：铜片上的四种物质</text>
      <text x="14" y="50" fontSize="12" fill={SOFT}>酒精灯给铜片加热，看哪些能燃烧、谁先燃烧</text>
      <rect x="196" y="308" width="428" height="8" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <rect x="210" y="316" width="10" height="90" fill="#9AA3B5" stroke={INK} strokeWidth="2" />
      <rect x="600" y="316" width="10" height="90" fill="#9AA3B5" stroke={INK} strokeWidth="2" />
      <rect x="180" y="406" width="460" height="10" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <path d="M372 406v-34h76v34z" fill="#DDE6F5" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="400" y="362" width="20" height="10" fill="#9AA3B5" stroke={INK} strokeWidth="2" />
      <path d="M410 362v-14" stroke={INK} strokeWidth="3" />
      {heat && <Flame x={410} y={346} s={1.25} k={3} clock={clock} />}
      {SKEYS.map((k, i) => {
        const on = burn[k] > 0 && burn[k] < 6, out = burn[k] >= 6;
        return (
          <g key={k}>
            <ellipse cx={SX[k]} cy={300} rx="24" ry="9" fill={out ? SOFT : SAMPLE[k].color} stroke={INK} strokeWidth="2.5" />
            {on && <Flame x={SX[k]} y={294} s={1} k={i + 4} clock={clock} />}
            <text x={SX[k]} y="334" fontSize="12" textAnchor="middle" fontWeight="700">{SAMPLE[k].name}</text>
            <text x={SX[k]} y="350" fontSize="11" textAnchor="middle" fontWeight="700" fill={out ? RED : on ? ORANGE : SOFT}>{out ? '已烧完' : on ? '燃烧中' : SAMPLE[k].ign === Infinity ? '不能燃烧' : `着火点 ${SAMPLE[k].ign} ℃`}</text>
          </g>
        );
      })}
      <Thermo x={716} y={110} t={ct} max={350} step={50} marks={[{ v: 60, label: '酒精 60', color: ORANGE }, { v: 180, label: '乒乓球 180', color: BLUE }, { v: 240, label: '滤纸 240', color: RED }]} />
      <g transform="translate(14 76)">
        <rect width="166" height="120" rx="5" fill="#15141A" />
        <text x="12" y="24" fontSize="12" fill="#fff" opacity="0.75">铜片温度</text>
        <text x="12" y="58" fontSize="26" fontWeight="800" fontFamily="var(--num)" fill="#FFD43B">{fmt(ct, 0)} ℃</text>
        <text x="12" y="84" fontSize="12" fill="#fff">{heat ? '酒精灯加热中' : '酒精灯已熄灭'}</text>
        <text x="12" y="104" fontSize="12" fill="#fff" opacity="0.75">达到着火点才燃烧</text>
      </g>
    </svg>
  );

  // ---------- 模式三：熄灭蜡烛 ----------
  const candleStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用不同方法熄灭蜡烛">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="30" fontSize="14" fontWeight="800">熄灭蜡烛：不同方法，不同原理</text>
      <line x1="120" x2="700" y1="384" y2="384" stroke={INK} strokeWidth="3" />
      <rect x="396" y="262" width="28" height="122" rx="4" fill="#FFF3D6" stroke={INK} strokeWidth="3" />
      <path d={`M410 262v${act === 'cut' ? -6 : -22}`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      {lit && <Flame x={410} y={act === 'cut' ? 254 : 240} s={1.5} k={5} clock={clock} />}
      {!lit && <path d={`M410 ${act === 'cut' ? 250 : 236}q8 -14 0 -24`} fill="none" stroke="#9A97A3" strokeWidth="2.5" strokeLinecap="round" />}
      {act === 'cover' && <path d="M340 384V190q0 -16 16 -16h108q16 0 16 16V384" fill="#DDEEFF" fillOpacity="0.35" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />}
      {act === 'co2' && (
        <g>
          <g transform="translate(250 150) rotate(62)"><rect x="-34" y="-44" width="68" height="88" rx="6" fill="#DDE6F5" stroke={INK} strokeWidth="3" /><text x="0" y="6" fontSize="14" textAnchor="middle" fontWeight="800">CO₂</text></g>
          {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx={300 + i * 20} cy={372 - (i % 2) * 12} r={16 + i * 2} fill="#C9CFDA" opacity={0.5 - i * 0.05} />)}
        </g>
      )}
      {act === 'cut' && (
        <g transform="translate(446 236)"><path d="M-18 -10L18 10M-18 10L18 -10" stroke={INK} strokeWidth="4" strokeLinecap="round" /><circle cx="-22" cy="-12" r="7" fill="none" stroke={INK} strokeWidth="3" /><circle cx="-22" cy="12" r="7" fill="none" stroke={INK} strokeWidth="3" /></g>
      )}
      {act === 'blow' && [0, 1, 2].map((i) => <path key={i} d={`M${560 - i * 6} ${214 + i * 14}h-90`} stroke={BLUE} strokeWidth="3" strokeLinecap="round" strokeDasharray="14 8" />)}
      <g transform="translate(14 70)">
        <rect width="250" height="196" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="800">灭火原理</text>
        {([['cover', '罩上烧杯', '隔绝氧气（氧气耗尽）'], ['co2', '倒入 CO₂', '隔绝氧气'], ['cut', '剪去烛芯', '清除可燃物'], ['blow', '吹气', '降温到着火点以下']] as [Exclude<Act, 'none'>, string, string][]).map(([k, name, why], i) => (
          <g key={k} transform={`translate(12 ${44 + i * 38})`}>
            <circle cx="8" cy="10" r="8" fill={done[k] ? GREEN : '#E3E0EA'} stroke={INK} strokeWidth="2" />
            <text x="24" y="10" fontSize="13" fontWeight="700">{name}</text>
            <text x="24" y="27" fontSize="12" fill={SOFT}>{why}</text>
          </g>
        ))}
      </g>
      <g transform="translate(530 70)">
        <rect width="276" height="110" rx="5" fill="#15141A" />
        <text x="14" y="28" fontSize="13" fill="#fff">蜡烛状态</text>
        <text x="14" y="62" fontSize="24" fontWeight="800" fill={lit ? '#FFD43B' : '#FF8A80'}>{lit ? '燃烧中' : '已熄灭'}</text>
        <text x="14" y="90" fontSize="12" fill="#fff" opacity="0.85">{act === 'none' ? '选一种方法试试' : act === 'cover' ? (lit ? `烧杯里的氧气还够，${fmt(Math.max(0, 3 - actT), 1)} s 后耗尽` : '烧杯里的氧气耗尽了') : act === 'co2' ? 'CO₂ 密度大，沉在下面，包围了火焰' : act === 'cut' ? '烛芯没了，没有可燃物' : '气流把火焰温度降到着火点以下'}</text>
      </g>
    </svg>
  );

  // ---------- 模式四：面粉粉尘爆炸 ----------
  const blastStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="面粉粉尘爆炸实验">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="30" fontSize="14" fontWeight="800">实验 7-3：面粉粉尘爆炸</text>
      <text x="14" y="50" fontSize="12" fill={SOFT}>罐里放少量面粉和一支燃着的蜡烛，盖好盖子，从导管吹气</text>
      <line x1="120" x2="700" y1="404" y2="404" stroke={INK} strokeWidth="3" />
      <rect x={CAN.x} y={CAN.y} width={CAN.w} height={CAN.h} rx="6" fill="#C9CFDA" stroke={INK} strokeWidth="3" />
      <rect x={CAN.x + 8} y={CAN.y + 8} width={CAN.w - 16} height={CAN.h - 16} fill="#FFFDF8" />
      <rect x={CAN.x - 8} y={CAN.y - 8} width={CAN.w + 16} height="10" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
      <path d={`M180 150H${CAN.x + 40}V${CAN.y + 60}`} fill="none" stroke={INK} strokeWidth="9" strokeLinejoin="round" strokeLinecap="round" />
      <path d={`M180 150H${CAN.x + 40}V${CAN.y + 60}`} fill="none" stroke="#F4F1EA" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
      <rect x="404" y="330" width="12" height="52" fill="#FFF3D6" stroke={INK} strokeWidth="2" />
      {bStep < 2 && <Flame x={410} y={324} s={0.8} k={6} clock={clock} />}
      <path d={`M${CAN.x + 24} ${CAN.y + CAN.h - 10}q30 -26 64 -6q30 -14 48 6z`} fill="#F4E3B0" stroke={INK} strokeWidth="2" />
      {bStep >= 1 && [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
        <circle key={i} cx={CAN.x + 30 + ((i * 37) % 100)} cy={CAN.y + 40 + ((i * 53) % 110) - (bStep === 2 ? Math.min(60, bT * 60) : 0)} r={bStep === 2 ? 9 : 6} fill="#F4E3B0" opacity={bStep === 2 ? Math.max(0, 0.8 - bT * 0.4) : 0.75} />
      ))}
      {bStep === 2 && (
        <g>
          <circle cx={410} cy={CAN.y} r={40 + bT * 70} fill="#FFD43B" opacity={Math.max(0, 0.7 - bT * 0.35)} />
          <Flame x={410} y={CAN.y - 4} s={3.2} k={7} clock={clock} />
          <Flame x={360} y={CAN.y - 2} s={2.2} k={8} clock={clock} />
          <Flame x={462} y={CAN.y - 2} s={2.4} k={9} clock={clock} />
          <text x="410" y="112" fontSize="26" textAnchor="middle" fontWeight="900" fill={RED}>爆炸！</text>
        </g>
      )}
      <g transform="translate(520 80)">
        <rect width="286" height="230" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="800">为什么会爆炸？</text>
        {['面粉是可燃物', '吹气后变成粉尘，和空气充分混合', '遇明火，在罐内有限空间里急速燃烧', '放出大量热，气体急剧膨胀 → 爆炸'].map((t, i) => (
          <g key={t} transform={`translate(12 ${44 + i * 44})`} fontSize="12">
            <circle cx="8" cy="10" r="8" fill={bStep >= 1 && i <= bStep ? GREEN : '#E3E0EA'} stroke={INK} strokeWidth="2" />
            <text x="22" y="10" fontWeight="700">{t}</text>
          </g>
        ))}
      </g>
    </svg>
  );

  const stage = mode === 'cond' ? condStage : mode === 'cotton' ? cottonStage : mode === 'candle' ? candleStage : blastStage;
  const guide: Talk =
    mode === 'cond'
      ? { say: <>铜片放在热水里，<b>白磷的着火点只有 40 ℃，红磷要 240 ℃</b>。80 ℃ 的热水足以让白磷燃烧，却点不着红磷。水里的白磷温度也够，但<b>接触不到氧气</b>，所以不燃烧——点「通入空气」试试。还可以调水温，看温度低于 40 ℃ 时会怎样。</>, mood: 'happy' }
      : mode === 'cotton'
        ? { say: burnt.length === 0
          ? <>铜片上放着四种物质：蘸酒精的棉花、蘸水的棉花、乒乓球碎片、滤纸碎片。点「点燃酒精灯」给铜片加热，观察谁先燃烧、谁不燃烧。</>
          : burnt.length >= 3
            ? <>结果：<b>蘸酒精的棉花最先燃烧</b>（着火点低），然后是乒乓球碎片、滤纸碎片；<b>蘸水的棉花始终不燃烧</b>——水不是可燃物。燃烧不仅需要可燃物，还要温度达到着火点。</>
            : <>已经燃烧的有：{burnt.map((k) => SAMPLE[k].name).join('、')}。继续加热，看温度升到多少时下一个开始燃烧。</>, mood: burnt.length >= 3 ? 'wow' : 'happy' }
        : mode === 'candle'
          ? { say: act === 'none' ? <>蜡烛在燃烧。灭火其实就是<b>破坏燃烧的三个条件之一</b>：选一种方法熄灭蜡烛，再看它破坏的是哪个条件。</> : lit ? <>正在{act === 'cover' ? '罩上烧杯：火焰把烧杯里的氧气慢慢耗尽' : act === 'co2' ? '倒入 CO₂：它密度大，沉在下面，隔绝氧气' : act === 'cut' ? '剪去烛芯：可燃物没了' : '吹气：气流带走热量'}……</> : <>蜡烛熄灭了。{act === 'cover' || act === 'co2' ? '这是<b>隔绝氧气</b>。' : act === 'cut' ? '这是<b>清除可燃物</b>。' : '这是<b>降温到着火点以下</b>。'}点「重新点燃」再换一种方法。</>, mood: lit ? 'happy' : 'wow' }
          : { say: bStep === 0 ? <>面粉本身能燃烧，但堆在一起时只有表面接触空气，燃烧很慢。点「吹气」把面粉吹散成粉尘，看会发生什么。</> : bStep === 1 ? <>面粉被吹散成细小的粉尘，<b>和空气充分混合</b>，遇到蜡烛的火焰……</> : <>轰！<b>粉尘在有限的空间里急速燃烧</b>，放出大量热，气体急剧膨胀，就发生了爆炸。可燃性气体或粉尘与空气混合后遇明火，都可能爆炸——加油站、面粉厂要严禁烟火。</>, mood: bStep >= 2 ? 'wow' : 'think' };
  const talk = note ?? guide;

  return (
    <ItemShell
      id="combustion"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.say}
      controls={
        <>
          <Seg value={mode} onChange={switchMode} options={MODES} />
          {mode === 'cond' && (
            <>
              <Slider label="热水温度" value={tw} min={20} max={100} step={5} unit="℃" onChange={(v) => { setTw(v); setNote(null); }} color="var(--orange)" />
              <button type="button" className={`btn sm ${air ? 'is-on' : 'sun'}`} onClick={() => { air ? sfx.fizz(0.3) : sfx.bubble(); setAir(!air); setNote(null); }}>{air ? '停止通气' : '通入空气'}</button>
            </>
          )}
          {mode === 'cotton' && (
            <>
              <button type="button" className={`btn sm ${heat ? '' : 'sun'}`} onClick={() => { sfx.whoosh(); setHeat(!heat); setNote(null); }}>{heat ? '熄灭酒精灯' : '点燃酒精灯'}</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setHeat(false); setCt(20); setBurn({ alc: 0, wat: 0, ping: 0, paper: 0 }); setNote(null); }}>重新实验</button>
            </>
          )}
          {mode === 'candle' && (
            <>
              {(['cover', 'co2', 'cut', 'blow'] as Exclude<Act, 'none'>[]).map((a) => (
                <button key={a} type="button" className="btn sm" onClick={() => doAct(a)}>{a === 'cover' ? '罩上烧杯' : a === 'co2' ? '倒入 CO₂' : a === 'cut' ? '剪去烛芯' : '吹气'}</button>
              ))}
              <button type="button" className="btn sm sun" onClick={relight}>重新点燃</button>
            </>
          )}
          {mode === 'blast' && (
            <>
              <button type="button" className="btn sm sun" onClick={blow} disabled={bStep !== 0}>吹气</button>
              <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setBStep(0); setBT(0); setNote(null); }}>重新做</button>
            </>
          )}
        </>
      }
      readout={
        <Readout items={
          mode === 'cond' ? [['热水温度', `${tw} ℃`], ['铜片上的白磷', whiteCu ? '燃烧' : '不燃烧'], ['铜片上的红磷', tw >= IGNITE.red ? '燃烧' : '不燃烧'], ['水中的白磷', whiteW ? '燃烧' : '不燃烧']]
            : mode === 'cotton' ? [['铜片温度', `${fmt(ct, 0)} ℃`], ['蘸酒精的棉花', burn.alc >= 6 ? '已烧完' : burn.alc > 0 ? '燃烧中' : '未燃烧'], ['乒乓球碎片', burn.ping >= 6 ? '已烧完' : burn.ping > 0 ? '燃烧中' : '未燃烧'], ['滤纸碎片', burn.paper >= 6 ? '已烧完' : burn.paper > 0 ? '燃烧中' : '未燃烧']]
              : mode === 'candle' ? [['蜡烛', lit ? '燃烧中' : '已熄灭'], ['方法', act === 'none' ? '—' : act === 'cover' ? '罩上烧杯' : act === 'co2' ? '倒入 CO₂' : act === 'cut' ? '剪去烛芯' : '吹气'], ['已试方法', `${Object.keys(done).length} 种`], ['破坏的条件', act === 'none' ? '—' : act === 'cut' ? '可燃物' : act === 'blow' ? '温度' : '氧气']]
                : [['面粉', bStep === 0 ? '堆在罐底' : '分散成粉尘'], ['蜡烛', bStep < 2 ? '燃烧中' : '被爆炸扑灭'], ['罐内', bStep === 2 ? '急速燃烧' : bStep === 3 ? '已爆炸' : '正常'], ['结果', bStep >= 2 ? '爆炸' : '—']]
        } />
      }
      side={
        <Problem
          q="白磷的着火点是 40 ℃，红磷的着火点是 240 ℃。把一块铜片放进 80 ℃ 的热水中，铜片上放一小块白磷和一小块红磷。（1）白磷会燃烧吗？（2）红磷会燃烧吗？（3）如果把热水换成 20 ℃ 的冷水，白磷还会燃烧吗？（会燃烧填 1，不会填 0）"
          fields={[{ label: '（1）白磷', answer: 1 }, { label: '（2）红磷', answer: 0 }, { label: '（3）换成冷水后的白磷', answer: 0 }]}
          hint="燃烧要同时满足：可燃物、温度达到着火点、与氧气接触。铜片在空气里。"
          solution={<p>（1）80 ℃ ≥ 40 ℃，白磷达到着火点，又接触空气，所以燃烧。（2）80 ℃ ＜ 240 ℃，红磷没达到着火点，不燃烧。（3）20 ℃ ＜ 40 ℃，白磷也没达到着火点，不燃烧。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
