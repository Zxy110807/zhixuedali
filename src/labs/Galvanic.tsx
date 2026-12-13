import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';

/** 时间加速：屏幕上 1 s 相当于实验 10 min，这样一两分钟里就能看出金属片溶解。 */
const TL = 600;
const FARADAY = 96500; // C/mol
/** 电池内阻（模型取值）：电流 = 电动势 ÷ 内阻。锌铜电池 0.76 V → 50 mA。 */
const R_INT = 15.2;
const M0 = 1; // 每片金属片 1.0 g
const VM = 22.4; // 标准状况气体摩尔体积 L/mol
const FULL = 0.2; // 电流表满偏 0.2 A，零刻度在中央

type Metal = 'mg' | 'al' | 'zn' | 'fe' | 'cu' | 'ag';
type Elec = 'h2so4' | 'etoh' | 'agno3' | 'naoh';
type Mode = 'steps' | 'explore' | 'micro' | 'bridge';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Pt = [number, number];

/** 金属活动性由强到弱。phi 是标准电极电势（V），只用来估算电流大小。 */
const ORDER: Metal[] = ['mg', 'al', 'zn', 'fe', 'cu', 'ag'];
const METAL: Record<Metal, { name: string; sym: string; color: string; n: number; M: number; phi: number }> = {
  mg: { name: '镁', sym: 'Mg', color: '#D8DCE3', n: 2, M: 24, phi: -2.37 },
  al: { name: '铝', sym: 'Al', color: '#C4CCD8', n: 3, M: 27, phi: -1.66 },
  zn: { name: '锌', sym: 'Zn', color: '#AEB8C6', n: 2, M: 65, phi: -0.76 },
  fe: { name: '铁', sym: 'Fe', color: '#8E96A3', n: 2, M: 56, phi: -0.44 },
  cu: { name: '铜', sym: 'Cu', color: '#D9814A', n: 2, M: 64, phi: 0.34 },
  ag: { name: '银', sym: 'Ag', color: '#E9EDF2', n: 1, M: 108, phi: 0.8 },
};
/** cat / an 是溶液里的阳离子、阴离子；ox 是正极上得电子的粒子。 */
const ELEC: Record<Elec, { name: string; color: string; cat: string; an: string; ox: string }> = {
  h2so4: { name: '稀硫酸', color: '#DFF1FB', cat: 'H⁺', an: 'SO₄²⁻', ox: 'H⁺' },
  etoh: { name: '酒精', color: '#F1EEFF', cat: '', an: '', ox: '' },
  agno3: { name: 'AgNO₃ 溶液', color: '#E8EEF5', cat: 'Ag⁺', an: 'NO₃⁻', ox: 'Ag⁺' },
  naoh: { name: 'NaOH 溶液', color: '#E4F4EA', cat: 'Na⁺', an: 'OH⁻', ox: 'H₂O' },
};
/** 能与该溶液自发反应的金属（也就是能作负极的候选）。 */
const REACT: Record<Elec, Metal[]> = { h2so4: ['mg', 'al', 'zn', 'fe'], agno3: ['mg', 'al', 'zn', 'fe', 'cu'], naoh: ['al'], etoh: [] };
/** 金属与溶液直接反应（不经过导线）的速率，mol/s（实验时间）。 */
const DIRECT: Record<Elec, Partial<Record<Metal, number>>> = {
  h2so4: { mg: 6e-7, al: 4.5e-7, zn: 1.5e-7, fe: 0.5e-7 },
  agno3: { mg: 6e-7, al: 4.5e-7, zn: 3e-7, fe: 2e-7, cu: 1.5e-7 },
  naoh: { al: 3e-7 },
  etoh: {},
};
/** 正极上起氧化剂作用的电对的标准电势（V）：H⁺/H₂、Ag⁺/Ag、H₂O/H₂（碱性）。 */
const CATHODE: Record<Elec, number> = { h2so4: 0, agno3: 0.8, naoh: -0.83, etoh: 0 };
/** Al 在 NaOH 溶液中（AlO₂⁻/Al）的电势。 */
const PHI_AL_NAOH = -2.31;

type Cell = { ok: boolean; neg: Metal | null; pos: Metal | null; E: number; why: string };
const NO_CELL = (why: string): Cell => ({ ok: false, neg: null, pos: null, E: 0, why });
/** 判断一套电极 + 电解质能不能构成原电池、谁是负极。负极 = 能与溶液自发反应的金属里较活泼的那个。 */
function analyze(L: Metal, R: Metal, elec: Elec): Cell {
  if (elec === 'etoh') return NO_CELL('酒精是非电解质，溶液里没有自由移动的离子，不能导电');
  if (L === R) return NO_CELL(`两极都是${METAL[L].name}片，材料相同，没有电势差`);
  const rl = REACT[elec].includes(L), rr = REACT[elec].includes(R);
  if (!rl && !rr) return NO_CELL(`${METAL[L].sym} 和 ${METAL[R].sym} 都不能与${ELEC[elec].name}自发反应，没有自发的氧化还原反应`);
  const neg = rl && (!rr || ORDER.indexOf(L) < ORDER.indexOf(R)) ? L : R;
  const E = CATHODE[elec] - (elec === 'naoh' ? PHI_AL_NAOH : METAL[neg].phi);
  return { ok: true, neg, pos: neg === L ? R : L, E, why: '' };
}
/** 带盐桥的双液原电池 Zn|ZnSO₄‖CuSO₄|Cu，电动势 1.10 V。 */
const DANIELL: Cell = { ok: true, neg: 'zn', pos: 'cu', E: 1.1, why: '' };

const SUP = ['', '', '²', '³'];
const ionOf = (m: Metal) => `${METAL[m].sym}${SUP[METAL[m].n]}⁺`;
const negEq = (m: Metal, elec: Elec) => (elec === 'naoh' ? 'Al + 4OH⁻ − 3e⁻ = AlO₂⁻ + 2H₂O' : `${METAL[m].sym} − ${METAL[m].n}e⁻ = ${ionOf(m)}`);
const posEq = (elec: Elec) => (elec === 'agno3' ? 'Ag⁺ + e⁻ = Ag' : elec === 'naoh' ? '2H₂O + 2e⁻ = H₂↑ + 2OH⁻' : '2H⁺ + 2e⁻ = H₂↑');
/** 总反应式（也是金属与溶液直接反应的方程式）。 */
function totalEq(m: Metal, elec: Elec): string {
  const { sym, n } = METAL[m];
  if (elec === 'naoh') return '2Al + 2NaOH + 2H₂O = 2NaAlO₂ + 3H₂↑';
  if (elec === 'agno3') return n === 2 ? `${sym} + 2AgNO₃ = ${sym}(NO₃)₂ + 2Ag` : `2${sym} + 3AgNO₃ = ${sym}₂(NO₃)₃ + 3Ag`;
  return n === 2 ? `${sym} + H₂SO₄ = ${sym}SO₄ + H₂↑` : `2${sym} + 3H₂SO₄ = ${sym}₂(SO₄)₃ + 3H₂↑`;
}

/** 仿真状态：Q 是通过导线的电量（C）；loss 是各电极直接反应溶解的物质的量；gain 是各电极上析出金属的物质的量。 */
type Sim = { t: number; Q: number; loss: [number, number]; gain: [number, number] };
const fresh = (): Sim => ({ t: 0, Q: 0, loss: [0, 0], gain: [0, 0] });
type Cfg = { metals: [Metal, Metal]; elec: Elec; inSol: [boolean, boolean]; negIdx: number; I: number; depN: number; depM: number; target: number };
/**
 * 推进一步（h 是屏幕上的秒）。闭合回路里电量按电流累计；没有接通时金属与溶液直接反应。
 * 按教材的理想模型：接通后负极的电子全部走导线，不再有直接反应。
 */
function advance(s: Sim, c: Cfg, h: number) {
  const ds = h * TL;
  s.t += h;
  for (let i = 0; i < 2; i++) {
    if (!c.inSol[i]) continue;
    const m = c.metals[i], n = METAL[m].n;
    const room = M0 / METAL[m].M - s.loss[i] - (c.negIdx === i ? s.Q / (n * FARADAY) : 0);
    if (room <= 0) continue;
    if (c.negIdx === i) {
      const dQ = Math.min(c.I * ds, room * n * FARADAY);
      s.Q += dQ;
      if (c.depN > 0) s.gain[1 - i] += dQ / (c.depN * FARADAY);
    } else if (c.negIdx < 0) {
      const d = Math.min((DIRECT[c.elec][m] ?? 0) * ds, room);
      s.loss[i] += d;
      if (c.depN > 0) s.gain[i] += d * n;
    }
  }
}

const pathLen = (pts: Pt[]) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
/** 折线上离起点 d 处的点。 */
function along(pts: Pt[], d: number): Pt {
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const l = Math.hypot(x1 - x0, y1 - y0);
    if (d <= l) return [x0 + ((x1 - x0) * d) / l, y0 + ((y1 - y0) * d) / l];
    d -= l;
  }
  return pts[pts.length - 1];
}
const frac = (v: number) => v - Math.floor(v);
/** 混合两个 #rrggbb 颜色。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}

// ───────── 画面几何：左边装置（x 14–274），中间数据和清单（x 284–474），右边两张卡片（x 484–806） ─────────
const BK = { x: 24, y: 200, w: 250, h: 220 }; // 烧杯
const SURF = 252; // 液面
const EX = [79, 219]; // 两片电极的中心 x
const ELW = 28, ETOP = 160, EBOT = 388;
const AM = { x: 57, y: 12 }; // 电流表左上角（宽 184 高 100）
const WIRE_A: Pt[] = [[79, 160], [79, 132], [103, 132], [103, 112]]; // 左电极 → 左接线柱
const WIRE_B: Pt[] = [[195, 112], [195, 132], [219, 132], [219, 160]]; // 右接线柱 → 右电极
const WIRE_A_LEN = pathLen(WIRE_A), WIRE_LEN = WIRE_A_LEN + pathLen(WIRE_B);
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
// 带盐桥的双液电池
const BB = [{ x: 24, y: 236, w: 190, h: 184 }, { x: 250, y: 236, w: 190, h: 184 }]; // 两个烧杯
const BSURF = 272;
const BEX = [70, 394];
const BAM = { x: 142, y: 12 };
const BWIRE_A: Pt[] = [[70, 200], [70, 170], [188, 170], [188, 112]];
const BWIRE_B: Pt[] = [[280, 112], [280, 170], [394, 170], [394, 200]];
const BRIDGE_D = 'M164 330V206Q164 196 174 196H290Q300 196 300 206V330';
const BRIDGE_PTS: Pt[] = [[164, 320], [164, 200], [300, 200], [300, 320]];
const BWIRE_A_LEN = pathLen(BWIRE_A), BWIRE_LEN = BWIRE_A_LEN + pathLen(BWIRE_B);
const BRIDGE_LEN = pathLen(BRIDGE_PTS);

const STEPS = ['① 只放锌片', '② 只放铜片', '③ 锌、铜不连接', '④ 用导线连接'];
const STEP_NEED = [{ inL: true, inR: false, wire: false }, { inL: false, inR: true, wire: false }, { inL: true, inR: true, wire: false }, { inL: true, inR: true, wire: true }];
const QUICK: { L: Metal; R: Metal; elec: Elec }[] = [
  { L: 'zn', R: 'cu', elec: 'h2so4' }, { L: 'fe', R: 'cu', elec: 'h2so4' }, { L: 'mg', R: 'al', elec: 'h2so4' }, { L: 'mg', R: 'al', elec: 'naoh' },
  { L: 'cu', R: 'ag', elec: 'agno3' }, { L: 'zn', R: 'zn', elec: 'h2so4' }, { L: 'zn', R: 'cu', elec: 'etoh' },
];
const GROUPS: { L: Metal; R: Metal; elec: Elec }[] = [{ L: 'zn', R: 'cu', elec: 'h2so4' }, { L: 'ag', R: 'cu', elec: 'agno3' }, { L: 'mg', R: 'al', elec: 'naoh' }];
const normKey = (L: Metal, R: Metal, elec: Elec) => `${[L, R].sort().join('-')}|${elec}`;
const parseKey = (k: string) => { const [ms, e] = k.split('|'); const [a, b] = ms.split('-'); return analyze(a as Metal, b as Metal, e as Elec); };
/** 方向判定的四个答案（1 = 向右，−1 = 向左）：电子、电流、阳离子、阴离子。 */
const dirOf = (g: { L: Metal; R: Metal; elec: Elec }) => { const s = analyze(g.L, g.R, g.elec).neg === g.L ? 1 : -1; return [s, -s, s, -s]; };
const metalOptions = ORDER.map((m) => [m, METAL[m].sym] as [Metal, string]);
const elecOptions = (['h2so4', 'etoh', 'agno3', 'naoh'] as Elec[]).map((e) => [e, ELEC[e].name] as [Elec, string]);
type Row = { zn: string; cu: string; meter: string };

// ───────── 小部件 ─────────
const IONS: Record<string, { color: string; w: number }> = {
  'H⁺': { color: '#FFFFFF', w: 24 }, 'Ag⁺': { color: '#EEF1F5', w: 32 }, 'Na⁺': { color: '#FFFFFF', w: 32 }, 'Cu²⁺': { color: '#8CCBF2', w: 36 },
  'H₂O': { color: '#FFFFFF', w: 32 }, 'SO₄²⁻': { color: '#D5F0DE', w: 44 }, 'NO₃⁻': { color: '#D5F0DE', w: 40 }, 'OH⁻': { color: '#D5F0DE', w: 32 },
  'K⁺': { color: '#CFE0FF', w: 24 }, 'Cl⁻': { color: '#D5F0DE', w: 26 }, 'Mg²⁺': { color: '#CFE0FF', w: 36 }, 'Al³⁺': { color: '#CFE0FF', w: 34 },
  'Zn²⁺': { color: '#CFE0FF', w: 36 }, 'Fe²⁺': { color: '#D5F0DE', w: 34 }, 'AlO₂⁻': { color: '#CFE0FF', w: 42 },
};
/** 离子小胶囊。 */
function Pill({ x, y, label, o = 1 }: { x: number; y: number; label: string; o?: number }) {
  const ion = IONS[label] ?? { color: '#fff', w: 34 };
  return (
    <g opacity={o}>
      <rect x={x - ion.w / 2} y={y - 9} width={ion.w} height="18" rx="9" fill={ion.color} stroke={INK} strokeWidth="1.5" />
      <text x={x} y={y + 4} fontSize="11" textAnchor="middle" fontWeight="700">{label}</text>
    </g>
  );
}
/** SVG 里的小按钮。 */
function Btn({ x, y, w, h = 24, label, on, onClick, tone = INK }: { x: number; y: number; w: number; h?: number; label: string; on: boolean; onClick: () => void; tone?: string }) {
  return (
    <g className="handle" onClick={onClick} role="button" aria-label={label}>
      <rect x={x} y={y} width={w} height={h} rx="4" fill={on ? tone : '#fff'} stroke={INK} strokeWidth="2" />
      <text x={x + w / 2} y={y + h / 2 + 4.5} fontSize="12" fontWeight="700" textAnchor="middle" fill={on ? '#fff' : INK}>{label}</text>
    </g>
  );
}

/** 电流表：零刻度在中央的弧形表盘，指针平滑摆动。frac 是偏转比例（−1…1），接线柱在下方左右两侧。 */
function Ammeter({ x, y, frac: f, on }: { x: number; y: number; frac: number; on: boolean }) {
  const cx = 92, cy = 92, r = 66;
  const ang = (v: number) => (v * 50 * Math.PI) / 180;
  const a = ang(clamp(f, -1.06, 1.06));
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="184" height="100" rx="8" fill="#fff" stroke={INK} strokeWidth="3" />
      <g opacity={on ? 1 : 0.45}>
        <path d={`M${cx + r * Math.sin(ang(-1))} ${cy - r * Math.cos(ang(-1))}A${r} ${r} 0 0 1 ${cx + r * Math.sin(ang(1))} ${cy - r * Math.cos(ang(1))}`} fill="none" stroke={INK} strokeWidth="2" />
        {Array.from({ length: 9 }, (_, i) => {
          const t = ang(i / 4 - 1), big = i % 2 === 0, l = big ? 10 : 6;
          return <line key={i} x1={cx + r * Math.sin(t)} y1={cy - r * Math.cos(t)} x2={cx + (r - l) * Math.sin(t)} y2={cy - (r - l) * Math.cos(t)} stroke={INK} strokeWidth={big ? 2 : 1.2} />;
        })}
        {[-2, -1, 0, 1, 2].map((v) => {
          const t = ang(v / 2);
          return <text key={v} x={cx + (r + 11) * Math.sin(t)} y={cy - (r + 11) * Math.cos(t) + 4} fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{v === 0 ? '0' : fmt(Math.abs(v) / 10, 1)}</text>;
        })}
        <line x1={cx} y1={cy} x2={cx + (r - 4) * Math.sin(a)} y2={cy - (r - 4) * Math.cos(a)} stroke={RED} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="5" fill={YELLOW} stroke={INK} strokeWidth="2" />
      </g>
      <text x="8" y="14" fontSize="11" fill={GREY}>零刻度居中</text>
      <text x="8" y="93" fontSize="11" fontWeight="900">电流表 / A</text>
      <text x="176" y="93" fontSize="12" textAnchor="end" fontWeight="700" fontFamily="var(--num)" fill={on ? INK : GREY}>{on ? `${fmt(Math.abs(f) * FULL * 1000, 0)} mA` : '—'}</text>
      {[46, 138].map((tx) => <circle key={tx} cx={tx} cy="100" r="5" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" />)}
    </g>
  );
}

// ───────── 微观视角：把电极表面放大，看电子和离子怎么走 ─────────
type MicroProps = {
  L: Metal; R: Metal; elec: Elec; bridge: boolean; inSol: [boolean, boolean];
  closed: boolean; negSide: 0 | 1; direct: [boolean, boolean]; dep: 'ag' | 'cu' | null;
  clock: number; hide: boolean; hideText: string;
  arrows?: (1 | -1 | 0)[]; marks?: number[]; onArrow?: (i: number) => void;
};
const MW = 322, MH = 228, WIRE_Y = 46, SLAB_T = 64, SOL_T = 96, SOL_B = 190, SW = 36, SX = [48, 274];
const ROW_Y = [110, 133, 156, 179];
const EV = [0, 2]; // 发生电极反应的两行；另外两行给移向负极的阴离子
const ARROW_AT: [number, number][] = [[110, 30], [212, 30], [110, 70], [212, 70]]; // 电子、电流、阳离子、阴离子
const MB_D = 'M140 176V92Q140 80 152 80H170Q182 80 182 92V176'; // 微观图里的盐桥
const MB_PTS: Pt[] = [[140, 168], [140, 92], [182, 92], [182, 168]];

function Micro(p: MicroProps) {
  const { L, R, elec, bridge, inSol, closed, negSide, direct, dep, clock, hide } = p;
  const metals: [Metal, Metal] = [L, R];
  const ox = bridge ? 'Cu²⁺' : ELEC[elec].ox;
  const face = (i: number) => SX[i] + (i === 0 ? SW / 2 : -SW / 2); // 电极朝向溶液的那一面
  const inx = (i: number) => (i === 0 ? 1 : -1); // 朝溶液内部的方向
  const metalIon = (i: number) => (elec === 'naoh' ? 'AlO₂⁻' : ionOf(metals[i]));
  const reach = bridge ? 30 : 72;
  const show = !hide;
  const wireD = `M${SX[0]} ${SLAB_T}V${WIRE_Y}H${SX[1]}V${SLAB_T}`;
  const ep: Pt[] = negSide === 0 ? [[SX[0], SLAB_T], [SX[0], WIRE_Y], [SX[1], WIRE_Y], [SX[1], SLAB_T]] : [[SX[1], SLAB_T], [SX[1], WIRE_Y], [SX[0], WIRE_Y], [SX[0], SLAB_T]];
  const el = pathLen(ep);
  const h2 = (f: number, d: number, y: number, q: number) => (
    <g opacity={1 - q * 0.7}>
      <circle cx={f + d * (9 + q * 10)} cy={y - q * (y - SOL_T - 8)} r="5.5" fill="#fff" stroke={INK} strokeWidth="1.5" />
      <circle cx={f + d * (16 + q * 10)} cy={y - q * (y - SOL_T - 8) + 3} r="5.5" fill="#fff" stroke={INK} strokeWidth="1.5" />
    </g>
  );
  const lump = (f: number, d: number, y: number, q: number) => <circle cx={f + d * 5} cy={y} r={3 + Math.min(1, q * 2) * 5} fill={dep === 'cu' ? '#D9814A' : '#EEF1F5'} stroke={INK} strokeWidth="1.5" />;

  // 负极：金属原子失去电子变成离子进入溶液，电子沿电极上行到导线
  const oxEvents = (i: number) => EV.map((k) => {
    const ph = frac(clock * 0.5 + k / 2);
    const y = ROW_Y[k], f = face(i), d = inx(i);
    if (ph < 0.3) {
      const q = ph / 0.3;
      return (
        <g key={k}>
          <circle cx={f + d * 9} cy={y} r="9" fill={METAL[metals[i]].color} stroke={INK} strokeWidth="1.5" />
          <circle cx={f + d * 9} cy={y} r={10 + q * 8} fill="none" stroke={YELLOW} strokeWidth="2.5" opacity={1 - q} />
          {[-3, 3].map((dx) => <circle key={dx} cx={f - d * 6 + dx} cy={y - q * (y - SLAB_T - 8)} r="3.5" fill={YELLOW} stroke={INK} strokeWidth="1" />)}
        </g>
      );
    }
    const q = (ph - 0.3) / 0.7;
    return <Pill key={k} x={f + d * (20 + q * (bridge ? 18 : 46))} y={y} label={metalIon(i)} o={1 - q * 0.9} />;
  });
  // 正极：阳离子移到电极表面得到电子，变成气体（或析出金属）
  const redEvents = (i: number) => EV.map((k) => {
    const ph = frac(clock * 0.5 + k / 2 + 0.25);
    const y = ROW_Y[k], f = face(i), d = inx(i);
    if (ph < 0.45) return <Pill key={k} x={f + d * (reach - (ph / 0.45) * (reach - 18))} y={y} label={ox} />;
    const q = (ph - 0.45) / 0.55;
    if (dep) return <g key={k}>{lump(f, d, y, q)}</g>;
    return <g key={k}>{h2(f, d, y, q)}{elec === 'naoh' && <Pill x={f + d * (34 + q * 30)} y={y} label="OH⁻" o={1 - q} />}</g>;
  });
  // 阴离子移向负极
  const anionEvents = () => [1, 3].map((k) => {
    const ph = frac(clock * 0.22 + k / 5);
    return <Pill key={k} x={negSide === 0 ? 190 - ph * 96 : 132 + ph * 96} y={ROW_Y[k]} label={ELEC[elec].an} o={Math.min(1, Math.sin(ph * Math.PI) * 4)} />;
  });
  // 没有导线时：阳离子在金属表面直接得到电子（电子不经过导线）
  const dirEvents = (i: number) => EV.map((k) => {
    const ph = frac(clock * 0.45 + k / 2 + i * 0.21);
    const y = ROW_Y[k], f = face(i), d = inx(i);
    if (ph < 0.4) return <Pill key={k} x={f + d * (72 - (ph / 0.4) * 54)} y={y} label={ox} />;
    if (ph < 0.55) {
      const q = (ph - 0.4) / 0.15;
      return (
        <g key={k}>
          <circle cx={f + d * 9} cy={y} r="9" fill={METAL[metals[i]].color} stroke={INK} strokeWidth="1.5" />
          <circle cx={f + d * 10} cy={y} r={6 + q * 9} fill={YELLOW} stroke={INK} strokeWidth="1.5" opacity={1 - q * 0.6} />
        </g>
      );
    }
    const q = (ph - 0.55) / 0.45;
    return <g key={k}><Pill x={f + d * (20 + q * 46)} y={y} label={metalIon(i)} o={1 - q * 0.9} />{dep ? lump(f, d, y, q) : h2(f, d, y, q)}</g>;
  });

  const caps: [string, string] = (() => {
    if (bridge && !closed) return ['盐桥拔出了：两烧杯之间没有离子通道', '电路断开，没有电流'];
    if (closed) {
      const side = negSide === 0 ? ['左', '右'] : ['右', '左'];
      return [`负极（${side[0]}）：${negEq(metals[negSide], elec)}`, `正极（${side[1]}）：${bridge ? 'Cu²⁺ + 2e⁻ = Cu' : posEq(elec)}`];
    }
    const d: 0 | 1 | -1 = direct[0] ? 0 : direct[1] ? 1 : -1;
    if (d !== -1) return [`直接反应：${totalEq(metals[d], elec)}`, elec === 'agno3' ? '置换出的 Ag 直接长在金属片上，电子没有经过导线' : '电子没有经过导线，化学能 → 热能'];
    if (!inSol[0] && !inSol[1]) return ['还没有放入金属片', '把金属片放入溶液再观察'];
    return ['没有发生反应', elec === 'etoh' ? '酒精是非电解质：没有自由移动的离子' : `${METAL[L].sym}、${METAL[R].sym} 与${ELEC[elec].name}都不反应`];
  })();
  // 方向判定用的箭头：点一下切换方向；核对后显示正确方向和颜色
  const arrow = (i: number, label: string) => {
    const [x, y] = ARROW_AT[i];
    const pick = p.arrows?.[i] ?? 0, mark = p.marks?.[i] ?? 0;
    const c = mark === 1 ? GREEN : mark === -1 ? RED : pick === 0 ? GREY : INK;
    return (
      <g key={i} className="handle" onClick={() => p.onArrow?.(i)} role="button" aria-label={`${label}的方向`}>
        <rect x={x - 44} y={y - 11} width="88" height="22" rx="11" fill="#fff" fillOpacity="0.95" stroke={c} strokeWidth="1.5" strokeDasharray={pick === 0 ? '4 3' : undefined} />
        <text x={x - 37} y={y + 4} fontSize="11" fontWeight="700" fill={c}>{label}</text>
        {pick === 0
          ? <text x={x + 18} y={y + 4} fontSize="11" textAnchor="middle" fill={GREY}>← ? →</text>
          : <path d={pick === 1 ? `M${x - 4} ${y}H${x + 24}M${x + 36} ${y}l-11 -5v10z` : `M${x + 36} ${y}H${x + 8}M${x - 4} ${y}l11 -5v10z`} fill={c} stroke={c} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
      </g>
    );
  };

  return (
    <g transform="translate(484 222)">
      <rect width={MW} height={MH} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="17" fontSize="12" fontWeight="900">微观视角</text>
      <text x={MW - 10} y="17" fontSize="12" textAnchor="end" fontWeight="700" fill={closed ? GREEN : direct[0] || direct[1] ? ORANGE : GREY}>{closed ? '有电流' : direct[0] || direct[1] ? '直接反应' : '无反应'}</text>
      {bridge ? (
        <>
          <rect x="12" y={SOL_T} width="146" height={SOL_B - SOL_T} fill="#EAF3FA" />
          <rect x="164" y={SOL_T} width="146" height={SOL_B - SOL_T} fill="#8CCBF2" />
        </>
      ) : <rect x="12" y={SOL_T} width="296" height={SOL_B - SOL_T} fill={ELEC[elec].color} />}
      <line x1="12" x2="310" y1={SOL_T} y2={SOL_T} stroke="#5AA6D8" strokeWidth="2" />
      <path d={wireD} fill="none" stroke={INK} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />
      <path d={wireD} fill="none" stroke="#EDE9DF" strokeWidth="2" />
      {show && closed && Array.from({ length: 10 }, (_, k) => {
        const [x, y] = along(ep, frac(k / 10 + clock * 0.3) * el);
        return <circle key={k} cx={x} cy={y} r="5" fill={YELLOW} stroke={INK} strokeWidth="1.5" />;
      })}
      {[0, 1].map((i) => (
        <g key={i}>
          <rect x={SX[i] - SW / 2} y={SLAB_T} width={SW} height={SOL_B - SLAB_T} fill={METAL[metals[i]].color} stroke={INK} strokeWidth="2.5" />
          <text x={SX[i]} y={SLAB_T + 16} fontSize="13" textAnchor="middle" fontWeight="900">{METAL[metals[i]].sym}</text>
        </g>
      ))}
      {bridge && (
        <g opacity={closed ? 1 : 0.35}>
          <path d={MB_D} fill="none" stroke={INK} strokeWidth="30" strokeLinecap="round" />
          <path d={MB_D} fill="none" stroke="#F7F4EC" strokeWidth="25" strokeLinecap="round" />
          {show && closed && ([['K⁺', 1], ['Cl⁻', -1]] as const).map(([label, d]) => [0, 1, 2].map((k) => {
            const [x, y] = along(MB_PTS, frac(k / 3 + clock * 0.25 * d + (d < 0 ? 0.17 : 0)) * pathLen(MB_PTS));
            return <Pill key={`${label}${k}`} x={x} y={y} label={label} />;
          }))}
        </g>
      )}
      {show && closed && <>{oxEvents(negSide)}{redEvents(1 - negSide)}{!bridge && anionEvents()}</>}
      {show && !closed && [0, 1].map((i) => direct[i] && dirEvents(i))}
      {show && !closed && !bridge && (direct[0] || direct[1]) && <text x="161" y="80" fontSize="12" textAnchor="middle" fontWeight="700" fill={ORANGE}>{direct[0] ? '← 直接反应' : '直接反应 →'}</text>}
      {hide && <text x="161" y="146" fontSize="12" textAnchor="middle" fill={GREY}>{p.hideText}</text>}
      {p.arrows && ['e⁻', '电流', ELEC[elec].cat, ELEC[elec].an].map((label, i) => arrow(i, label))}
      {show && (
        <>
          <text x="10" y="207" fontSize="12" fontWeight="700">{caps[0]}</text>
          <text x="10" y="223" fontSize="12" fill={GREY}>{caps[1]}</text>
        </>
      )}
    </g>
  );
}

// ───────── 主组件 ─────────
export default function Galvanic() {
  const [mode, setMode] = useState<Mode>('steps');
  const [step, setStep] = useState(0);
  const [rows, setRows] = useState<(Row | null)[]>([null, null, null, null]);
  const [inL, setInL] = useState(false);
  const [inR, setInR] = useState(false);
  const [wire, setWire] = useState(false);
  const [L, setL] = useState<Metal>('zn');
  const [R, setR] = useState<Metal>('cu');
  const [elec, setElec] = useState<Elec>('h2so4');
  const [judged, setJudged] = useState<Record<string, boolean>>({});
  const [good, setGood] = useState<string[]>([]);
  const [ans, setAns] = useState<{ ok: boolean | null; neg: 'L' | 'R' | 'none' | null }>({ ok: null, neg: null });
  const [verdict, setVerdict] = useState<{ right: boolean; msg: string } | null>(null);
  const [group, setGroup] = useState(0);
  const [picks, setPicks] = useState<(1 | -1 | 0)[]>([0, 0, 0, 0]);
  const [marks, setMarks] = useState<number[]>([0, 0, 0, 0]);
  const [checked, setChecked] = useState(false);
  const [solved, setSolved] = useState<number[]>([]);
  const [bridge, setBridge] = useState(true);
  const [clock, setClock] = useState(0);
  const [since, setSince] = useState(0);
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const sim = useRef<Sim>(fresh());
  const nd = useRef({ x: 0, v: 0 });
  const flow = useRef(0);
  const { tasks, complete } = useTasks('galvanic', [
    '对照实验：按顺序做完 ①～④ 并记录现象，得到能产生电流的装置',
    '换 3 组电极或电解质并判断正负极（含 Mg-Al/NaOH，还要判断一组不能构成原电池的）',
    '方向判定：判断对 2 组原电池的电子、电流和离子移动方向',
    '算出练一练里的答案',
  ]);

  // —— 当前这套装置（由模式决定）——
  const g = GROUPS[group];
  const isBridge = mode === 'bridge';
  const metals: [Metal, Metal] = mode === 'steps' || isBridge ? ['zn', 'cu'] : mode === 'explore' ? [L, R] : [g.L, g.R];
  const sol: Elec = mode === 'steps' || isBridge ? 'h2so4' : mode === 'explore' ? elec : g.elec;
  const inSol: [boolean, boolean] = mode === 'steps' ? [inL, inR] : [true, true];
  const key = `${L}|${R}|${elec}`;
  const judgedNow = mode === 'explore' && !!judged[key];
  const run = mode === 'steps' || isBridge ? true : mode === 'explore' ? judgedNow : checked; // 判定之前装置不工作
  const effWire = mode === 'steps' || mode === 'explore' ? wire : isBridge ? bridge : true;
  const hide = !run;
  const cell = isBridge ? DANIELL : analyze(metals[0], metals[1], sol);
  const closed = cell.ok && effWire && inSol[0] && inSol[1] && run;
  const negIdx: 0 | 1 | -1 = closed ? (cell.neg === metals[0] ? 0 : 1) : -1;
  const depN = isBridge ? 2 : sol === 'agno3' ? 1 : 0; // 正极每析出 1 个金属原子得到的电子数（0 = 不析出金属）
  const depM = isBridge ? 64 : sol === 'agno3' ? 108 : 0;
  const depSym = isBridge ? 'Cu' : 'Ag';
  const s = sim.current;
  const cellLoss = (i: 0 | 1) => (closed && i === negIdx ? s.Q / (METAL[metals[i]].n * FARADAY) : 0);
  const mass = ([0, 1] as const).map((i) => Math.max(0, M0 - (s.loss[i] + cellLoss(i)) * METAL[metals[i]].M) + s.gain[i] * depM);
  const alive = closed && negIdx !== -1 && mass[negIdx] > 1e-6;
  const I = alive ? cell.E / R_INT : 0;
  const dir = cell.pos === metals[0] ? 1 : -1; // 电流经电流表从左接线柱流向右接线柱为正；指针向电流流入的接线柱一侧偏
  const nE = s.Q / FARADAY;
  const makesGas = sol === 'h2so4' || sol === 'naoh';
  const cellGas = makesGas ? s.Q / (2 * FARADAY) : 0;
  const directOn = ([0, 1] as const).map((i) => run && !isBridge && inSol[i] && !closed && mass[i] > 1e-6 && (DIRECT[sol][metals[i]] ?? 0) > 0) as [boolean, boolean];
  const directGas = (i: number) => (makesGas ? (s.loss[i] * METAL[metals[i]].n) / 2 : 0);
  const bub = ([0, 1] as const).map((i) => {
    if (!makesGas) return 0;
    if (alive && i !== negIdx) return clamp(I / 0.05, 0.3, 1.2);
    return directOn[i] ? clamp((DIRECT[sol][metals[i]] ?? 0) / 6e-7, 0, 1.2) : 0;
  }) as [number, number];
  const cfg: Cfg = { metals, elec: isBridge ? 'etoh' : sol, inSol, negIdx: alive ? negIdx : -1, I, depN, depM, target: closed ? (-dir * I) / FULL : 0 };
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const reacting = alive || directOn[0] || directOn[1];
  const act = run && (inSol[0] || inSol[1]) && (reacting || Math.abs(nd.current.x - cfg.target) > 0.003 || Math.abs(nd.current.v) > 0.03 || clock - since < 2.2);

  useRaf(act, (dt) => {
    const c = cfgRef.current, st = sim.current;
    const n = Math.max(1, Math.round(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) advance(st, c, h);
    flow.current += dt * (40 + c.I * 300) * (c.negIdx === 0 ? 1 : -1);
    for (let i = 0; i < 4; i++) {
      nd.current.v += (70 * (c.target - nd.current.x) - 10 * nd.current.v) * (dt / 4);
      nd.current.x += nd.current.v * (dt / 4);
    }
    const gas = bub[0] + bub[1];
    if (gas > 0 && Math.random() < dt * gas * 4) sfx.bubble();
    setClock((k) => k + dt);
  });

  const resetRun = () => { sim.current = fresh(); flow.current = 0; };
  const flash = (text: ReactNode, mood: Mood) => setNote({ text, mood });

  const switchMode = (m: Mode) => {
    sfx.tap();
    setMode(m); setNote(null); resetRun();
    if (m === 'steps') {
      const k = rows.findIndex((r) => !r);
      setStep(k < 0 ? 3 : k); setInL(false); setInR(false); setWire(false);
    } else if (m === 'explore') {
      setWire(true); setAns({ ok: null, neg: null }); setVerdict(null);
    } else if (m === 'micro') {
      setPicks([0, 0, 0, 0]); setMarks([0, 0, 0, 0]); setChecked(false);
    } else setBridge(true);
  };

  // —— 对照实验 ——
  const put = (i: 0 | 1) => {
    if (mode !== 'steps') return;
    sfx.splash();
    if (i === 0) setInL((v) => !v); else setInR((v) => !v);
    setSince(clock); setNote(null);
  };
  const toggleWire = () => { sfx.tap(); setWire((v) => !v); setSince(clock); setNote(null); };
  const obs: [string, string, string] = [
    inSol[0] ? (closed || bub[0] === 0 ? (closed ? '逐渐溶解' : '无气泡') : '有气泡') : '—',
    inSol[1] ? (bub[1] > 0 ? '大量气泡' : '无气泡') : '—',
    effWire ? (I > 0 ? `偏转 ${fmt(I * 1000, 0)} mA` : '不偏转') : '未接入',
  ];
  const record = () => {
    if (rows[step]) { flash('这一步已经记录过了。点「下一步」，或者「重做这一步」重新观察。', 'think'); return; }
    const need = STEP_NEED[step];
    const miss = !inL && need.inL ? '锌片还没放入' : !inR && need.inR ? '铜片还没放入' : need.wire && !wire ? '导线还没接上，电路没有接通' : '';
    if (miss) { sfx.fail(); flash(`这一步还不能记录：${miss}。按要求做好再点「记录现象」。`, 'oops'); return; }
    if (clock - since < 1.5) { sfx.tap(); flash('反应刚开始，再观察一小会儿（约 2 秒）再记录。', 'think'); return; }
    if (step === 3 && !alive) { sfx.fail(); flash('锌片已经用完了，电流消失。点「重做这一步」换一片新的锌片。', 'oops'); return; }
    setRows((r) => r.map((x, i) => (i === step ? { zn: obs[0], cu: obs[1], meter: obs[2] } : x)));
    sfx.ding();
    setNote(null);
    if (step === 3) complete(0);
  };
  const next = () => {
    if (!rows[step] || step >= 3) return;
    sfx.pop();
    setStep(step + 1); setInL(false); setInR(false); setWire(false); resetRun(); setSince(clock); setNote(null);
  };
  const redo = () => {
    sfx.tap();
    setInL(false); setInR(false); setWire(false); resetRun(); setSince(clock); setNote(null);
    setRows((r) => r.map((x, i) => (i === step ? null : x)));
  };

  // —— 换电极、换电解质 ——
  const choose = <T,>(set: (v: T) => void) => (v: T) => {
    sfx.tap();
    set(v); resetRun(); setWire(true); setAns({ ok: null, neg: null }); setVerdict(null); setNote(null);
  };
  const quick = (q: { L: Metal; R: Metal; elec: Elec }) => { choose(setL)(q.L); setR(q.R); setElec(q.elec); };
  const answer = (ok: boolean | null, neg: 'L' | 'R' | 'none' | null) => { if (judgedNow) return; sfx.tap(); setAns({ ok, neg }); setNote(null); };
  const submit = () => {
    if (judgedNow) return;
    const c = analyze(L, R, elec);
    if (ans.ok === null) { sfx.fail(); flash('先回答第一个问题：这套装置能构成原电池吗？', 'think'); return; }
    if (ans.ok && ans.neg === null) { sfx.fail(); flash('既然能构成原电池，再选出哪个电极是负极。', 'think'); return; }
    const right = ans.ok === c.ok && (!c.ok || ans.neg === (c.neg === L ? 'L' : 'R'));
    const msg = c.ok ? `${METAL[c.neg!].sym} 作负极，${METAL[c.pos!].sym} 作正极` : '不能构成原电池';
    setJudged((j) => ({ ...j, [key]: true }));
    setVerdict({ right, msg: `${right ? '✔ 正确' : '✘ 正确答案'}：${msg}` });
    setSince(clock); setNote(null);
    if (!right) { sfx.fail(); return; }
    sfx.ding();
    const nk = normKey(L, R, elec);
    const list = good.includes(nk) ? good : [...good, nk];
    setGood(list);
    if (list.length >= 3 && list.includes('al-mg|naoh') && list.some((k) => !parseKey(k).ok)) complete(1);
  };

  // —— 方向判定 ——
  const setPick = (i: number, v: 1 | -1) => {
    if (checked) return;
    sfx.tap();
    setPicks((p) => p.map((x, k) => (k === i ? v : x)));
    setNote(null);
  };
  const check = () => {
    if (checked) return;
    if (picks.some((p) => p === 0)) { sfx.fail(); flash('四个方向都选好，再点「核对」。', 'think'); return; }
    const m = picks.map((p, i) => (p === dirOf(g)[i] ? 1 : -1));
    setMarks(m); setChecked(true); setNote(null); resetRun(); setSince(clock);
    if (!m.every((x) => x === 1)) { sfx.fail(); return; }
    sfx.ding();
    const list = solved.includes(group) ? solved : [...solved, group];
    setSolved(list);
    if (list.length >= 2) complete(2);
  };
  const retry = () => { sfx.tap(); setPicks([0, 0, 0, 0]); setMarks([0, 0, 0, 0]); setChecked(false); resetRun(); setNote(null); };
  const chooseGroup = (k: number) => { sfx.tap(); setGroup(k); setPicks([0, 0, 0, 0]); setMarks([0, 0, 0, 0]); setChecked(false); resetRun(); setNote(null); };

  // —— 盐桥 ——
  const toggleBridge = () => { sfx.tap(); setBridge((v) => !v); setSince(clock); setNote(null); };
  const refill = () => { sfx.pop(); resetRun(); setSince(clock); setNote(null); };

  // —— 讲解：每一步、每个状态都说清楚现在发生了什么、为什么 ——
  const talkSteps = (): { text: ReactNode; mood: Mood } => {
    const done = !!rows[step];
    if (step === 0) {
      if (!inL) return { mood: 'happy', text: <>第 ① 步：<b>只放锌片</b>。把打磨过的锌片插入稀硫酸（点「放入锌片」），仔细看它表面有没有气泡。</> };
      if (!done) return { mood: 'wow', text: <>锌片表面冒出气泡：Zn + H₂SO₄ = ZnSO₄ + H₂↑。这是锌与稀硫酸<b>直接反应</b>：电子在锌片表面直接交给 H⁺，<b>没有经过导线</b>，化学能变成了热能（溶液微微发热）。已有 {fmt(s.loss[0] * METAL.zn.M, 3)} g 锌溶解，产生 {fmt(s.loss[0] * VM * 1000, 1)} mL H₂。观察后点「记录现象」。</> };
      return { mood: 'happy', text: <>第 ① 步记下了：只放锌片，锌片上有气泡，电流表未接入。点「下一步」做第 ② 步。</> };
    }
    if (step === 1) {
      if (!inR) return { mood: 'think', text: <>第 ② 步：<b>只放铜片</b>。铜在金属活动性顺序里排在氢的后面。先预测：铜片插入稀硫酸会有气泡吗？</> };
      if (!done) return { mood: 'wow', text: <>铜片表面<b>没有气泡</b>：铜不能置换出稀硫酸里的氢，Cu 与稀硫酸不反应。所以这一组什么现象也没有，电流表指针不动。点「记录现象」。</> };
      return { mood: 'happy', text: <>第 ② 步记下了：只放铜片，无气泡。点「下一步」做第 ③ 步。</> };
    }
    if (step === 2) {
      if (!inL || !inR) return { mood: 'happy', text: <>第 ③ 步：把锌片和铜片<b>同时</b>插入稀硫酸，但<b>不用导线连接</b>。两片都放进去再观察。</> };
      if (!done) return { mood: 'think', text: <>只有锌片在冒泡，铜片上没有。两片金属之间没有导线相连，H⁺ 只能在锌片表面得到电子，铜片上没有电子来源，所以不冒泡。此时没有电流。点「记录现象」。</> };
      return { mood: 'happy', text: <>第 ③ 步记下了：两片都放入但不连接，只有锌片有气泡。点「下一步」做最关键的第 ④ 步。</> };
    }
    if (!inL || !inR) return { mood: 'happy', text: <>第 ④ 步：把<b>新的</b>锌片和铜片插入稀硫酸，再用导线把它们和电流表连起来。先预测：气泡会出现在哪片金属上？电流表指针会怎样？</> };
    if (!wire) return { mood: 'think', text: <>两片金属都放好了，但导线还没接上：现在只有锌片在冒泡，和第 ③ 步一样。点「接上导线」，看气泡和指针怎么变。</> };
    if (!done) return { mood: 'wow', text: <>接通后现象变了：<b>铜片上冒出大量气泡</b>，锌片上的气泡消失、锌片逐渐溶解，电流表指针向{cfg.target > 0 ? '右' : '左'}偏转，示数 {fmt(I * 1000, 0)} mA。电子从锌片经导线流向铜片，H⁺ 在铜片上得到电子生成 H₂：化学能变成了<b>电能</b>。已转移电子 {fmt(nE * 1000, 2)} mmol，铜片上产生 H₂ {fmt(cellGas * VM * 1000, 1)} mL，锌片减少 {fmt(M0 - mass[0], 3)} g。（真实实验里锌片上还会有少量气泡，这里按教材的理想模型处理。）观察后点「记录现象」。</> };
    return { mood: 'wow', text: <>四步对照完成！只有第 ④ 步（导线连接、形成闭合回路）产生了电流。<b>构成原电池的条件</b>：两极材料不同、有电解质溶液、形成闭合回路、能自发进行氧化还原反应。接下来去「换电极·电解质」，看看换别的金属和溶液会怎样。</> };
  };
  const talkExplore = (): { text: ReactNode; mood: Mood } => {
    const c = analyze(L, R, elec);
    const neg = c.neg!, pos = c.pos!;
    const live = `已转移电子 ${fmt(nE * 1000, 2)} mmol，负极减少 ${fmt(M0 - mass[negIdx], 3)} g，${depN ? `正极析出 ${depSym} ${fmt(s.gain[1 - negIdx] * depM, 3)} g` : `正极产生 H₂ ${fmt(cellGas * VM * 1000, 1)} mL`}`;
    const trap = elec === 'naoh' && (L === 'mg' || R === 'mg') && (L === 'al' || R === 'al') ? '注意：<b>不是越活泼的金属就一定作负极</b>，要看谁能与电解质溶液自发反应——Mg 不与 NaOH 溶液反应，Al 能。' : '';
    const posNote = c.ok && REACT[elec].includes(pos) && elec !== 'naoh' ? `（${METAL[pos].sym} 本身也能与${ELEC[elec].name}反应，但正极上主要是 H⁺ 得电子。）` : '';
    if (!judgedNow) return { mood: 'think', text: <>现在：左 {METAL[L].name}片、右 {METAL[R].name}片，溶液是{ELEC[elec].name}，导线已接好。<b>先预测</b>：这套装置能构成原电池吗？如果能，哪片金属作负极？在右边卡片里选好，再点「提交判断」。在你提交之前，装置不会开始反应。</> };
    if (!wire) return { mood: 'think', text: <>导线一断开，电流表指针就回到零：没有闭合回路，电子走不通，{c.ok ? `${METAL[pos].sym}片上的气泡也停了。` : '反应仍然不发生。'}构成原电池必须有<b>闭合回路</b>。把导线接上继续观察。</> };
    if (verdict && !verdict.right) {
      return { mood: 'oops', text: <>这次判断有误。{c.ok
        ? <>正确答案是「能」：{METAL[neg].sym} 能与{ELEC[elec].name}自发反应，且比 {METAL[pos].sym} 活泼，所以作<b>负极</b>；负极 {negEq(neg, elec)}，正极 {posEq(elec)}。现在电流 {fmt(I * 1000, 0)} mA。{trap}</>
        : <>正确答案是「不能」：{c.why}。{DIRECT[elec][L] || DIRECT[elec][R] ? '不过金属片仍会和溶液直接反应（没有电流）。' : ''}</>} 换一组再判断。</> };
    }
    if (c.ok) {
      return { mood: 'wow', text: <>判断正确！{METAL[neg].name}（{neg === L ? '左' : '右'}）作<b>负极</b>：{negEq(neg, elec)}；{METAL[pos].name}作<b>正极</b>：{posEq(elec)}。电子从{neg === L ? '左' : '右'}边经导线流向另一边，电流方向相反，电流表指针向{cfg.target > 0 ? '右' : '左'}偏转 {fmt(I * 1000, 0)} mA。总反应：{totalEq(neg, elec)}。{live}。{trap}{posNote}可以断开导线试试，或者换一组。</> };
    }
    const direct = DIRECT[elec][L] || DIRECT[elec][R];
    return { mood: 'wow', text: <>判断正确：<b>不能构成原电池</b>。{c.why}。{direct ? `但金属片会与溶液直接反应：${totalEq(DIRECT[elec][L] ? L : R, elec)}，电子没有经过导线，所以电流表指针不动。` : '所以什么现象也没有，电流表指针不动。'}已经判断对 {good.length} 组。</> };
  };
  const talkMicro = (): { text: ReactNode; mood: Mood } => {
    const c = analyze(g.L, g.R, g.elec);
    const neg = c.neg!, pos = c.pos!, negLeft = neg === g.L;
    const whyNeg = REACT[g.elec].includes(g.L) && neg === g.R
      ? `${METAL[g.L].sym} 虽然更活泼，但不与${ELEC[g.elec].name}反应；${METAL[neg].sym} 能与它反应，所以 ${METAL[neg].sym} 作负极`
      : `${METAL[neg].sym} 能与${ELEC[g.elec].name}自发反应，且比 ${METAL[pos].sym} 活泼，所以作负极`;
    if (!checked) return { mood: 'think', text: <>第 {group + 1} 组：左 {METAL[g.L].name}片、右 {METAL[g.R].name}片，{ELEC[g.elec].name}。先想清楚<b>哪个电极是负极</b>，再选电子、电流、阳离子、阴离子的移动方向，然后点「核对」。</> };
    const n = marks.filter((m) => m === 1).length;
    if (n < 4) return { mood: 'oops', text: <>对了 {n} 个，错了 {4 - n} 个。{whyNeg}（在{negLeft ? '左' : '右'}边）。电子从负极经导线流向正极，电流方向与电子相反；阳离子移向正极，阴离子移向负极。点「重选」再试一次。</> };
    return { mood: 'wow', text: <>4 个方向全对！{whyNeg}（在{negLeft ? '左' : '右'}边）。电子从负极经导线流向正极，电流方向相反；阳离子移向正极，阴离子移向负极。<b>电子不下水，离子不上岸</b>。{solved.length >= 2 ? '这颗星拿到了，可以再换一组挑战。' : '再判断对 1 组就能拿到这颗星。'}</> };
  };
  const talkBridge = (): { text: ReactNode; mood: Mood } => {
    if (!bridge) return { mood: 'think', text: <>盐桥一拔出，电流表指针就回到零：两个烧杯之间没有离子通道，电路断了。盐桥的作用正是<b>沟通两个半电池</b>，让离子定向移动。把盐桥插回去。</> };
    if (!alive) return { mood: 'think', text: <>锌片已经在 ZnSO₄ 溶液里完全溶解了，电流消失。点「换新的金属片」再做一次。</> };
    return { mood: 'wow', text: <>双液原电池 Zn|ZnSO₄‖CuSO₄|Cu：负极（左）Zn − 2e⁻ = Zn²⁺，正极（右）Cu²⁺ + 2e⁻ = Cu，电子经导线从锌流向铜，电流 {fmt(I * 1000, 0)} mA。盐桥里 <b>K⁺ 移向正极区</b>（CuSO₄ 溶液），<b>Cl⁻ 移向负极区</b>（ZnSO₄ 溶液），保持两侧溶液电中性。已转移电子 {fmt(nE * 1000, 2)} mmol，锌片减少 {fmt(M0 - mass[0], 3)} g，铜片上析出铜 {fmt(s.gain[1] * 64, 3)} g。试试「拔出盐桥」。</> };
  };
  const talk = note ?? (mode === 'steps' ? talkSteps() : mode === 'explore' ? talkExplore() : mode === 'micro' ? talkMicro() : talkBridge());

  // —— 画面上的小标签、颜色、实时数据 ——
  const solColor = (() => {
    for (const i of [0, 1] as const) {
      const k = s.loss[i] + cellLoss(i);
      if (k <= 0) continue;
      if (metals[i] === 'cu') return mix(ELEC[sol].color, '#7FC4F0', k / 0.01); // Cu²⁺ 让溶液变蓝
      if (metals[i] === 'fe') return mix(ELEC[sol].color, '#CFE8B8', k / 0.01); // Fe²⁺ 让溶液变浅绿
    }
    return ELEC[sol].color;
  })();
  const electrodeTag = (i: number) => {
    const m = metals[i];
    if (!inSol[i]) return '';
    if (closed && i === negIdx) return `${METAL[m].sym} −${fmt(M0 - mass[i], 3)} g`;
    if (closed) return depN ? `析出 ${depSym} ${fmt(s.gain[i] * depM, 3)} g` : `H₂ ${fmt(cellGas * VM * 1000, 1)} mL`;
    if (s.loss[i] > 0) return `${METAL[m].sym} −${fmt(s.loss[i] * METAL[m].M, 3)} g`;
    return `${METAL[m].sym} ${fmt(mass[i], 3)} g`;
  };
  const lostG = closed ? M0 - mass[negIdx] : s.loss[0] * METAL[metals[0]].M + s.loss[1] * METAL[metals[1]].M;
  const gainG = s.gain[1 - Math.max(negIdx, 0)] * depM;
  const directGasSum = directGas(0) + directGas(1);
  const hud: [string, string, string][] = [
    ['电流表示数', `${fmt(I * 1000, 0)} mA`, I > 0 ? '#7FA4FF' : '#B8B6C0'],
    ['累计转移电子', `${fmt(nE * 1000, 2)} mmol`, YELLOW],
    [closed ? '负极质量减少' : '直接反应减重', `${fmt(lostG, 3)} g`, '#FF8A80'],
    depN ? [`正极析出 ${depSym}`, `${fmt(gainG, 3)} g`, GREEN] : ['正极产生 H₂', `${fmt(cellGas * VM * 1000, 1)} mL`, GREEN],
  ];
  const need = STEP_NEED[step];
  const expect = !inL && need.inL ? 'L' : !inR && need.inR ? 'R' : need.wire && !wire ? 'W' : rows[step] ? 'N' : 'R'; // 下一步该点哪个按钮

  // —— 左边：单液原电池的实验装置 ——
  const wireD = `M${WIRE_A.map((p) => p.join(' ')).join('L')}M${WIRE_B.map((p) => p.join(' ')).join('L')}`;
  const electrode = (i: number) => {
    const m = metals[i], x = EX[i];
    const w = ELW * clamp(mass[i] / M0, 0, 1); // 浸在溶液里的部分随溶解变窄
    const gw = ELW * clamp((s.gain[i] * depM) / M0, 0, 0.5); // 析出的金属让电极变粗
    if (!inSol[i]) return (
      <g key={i} className="handle" onClick={() => put(i as 0 | 1)} role="button" aria-label={`放入${METAL[m].name}片`}>
        <rect x={x - ELW / 2} y={ETOP} width={ELW} height={EBOT - ETOP} fill="#fff" fillOpacity="0.6" stroke={GREY} strokeWidth="2" strokeDasharray="6 5" />
        <text x={x} y={ETOP + 22} fontSize="13" textAnchor="middle" fontWeight="900" fill={GREY}>{METAL[m].sym}</text>
      </g>
    );
    return (
      <g key={i}>
        {gw > 0.5 && <rect x={x - w / 2 - gw / 2} y={SURF + 6} width={w + gw} height={EBOT - SURF - 10} rx="2" fill={depSym === 'Cu' ? '#D9814A' : '#EEF1F5'} stroke={INK} strokeWidth="2" />}
        <rect x={x - ELW / 2} y={ETOP} width={ELW} height={SURF - ETOP} fill={METAL[m].color} stroke={INK} strokeWidth="2.5" />
        {w > 0.6 && <rect x={x - w / 2} y={SURF - 1} width={w} height={EBOT - SURF + 1} fill={METAL[m].color} stroke={INK} strokeWidth="2.5" />}
        <text x={x} y={ETOP + 22} fontSize="13" textAnchor="middle" fontWeight="900">{METAL[m].sym}</text>
      </g>
    );
  };
  const bubbles = (i: number) => {
    const n = Math.round(bub[i] * 12);
    if (n <= 0) return null;
    const w = ELW * clamp(mass[i] / M0, 0.1, 1);
    return (
      <g key={i}>
        {Array.from({ length: n }, (_, j) => {
          const p = frac(clock * (0.55 + 0.12 * (j % 3)) + j / n + i * 0.37);
          const y0 = SURF + 14 + ((j * 41) % (EBOT - SURF - 26));
          const side = j % 2 ? 1 : -1;
          return <circle key={j} cx={EX[i] + side * (w / 2 + 4 + Math.sin(clock * 3 + j) * 2)} cy={y0 - p * (y0 - SURF - 3)} r={2 + (j % 3) * 0.9} fill="#fff" stroke={INK} strokeWidth="1.2" opacity={1 - p * 0.45} />;
        })}
      </g>
    );
  };
  const macro = () => (
    <g>
      <Ammeter x={AM.x} y={AM.y} frac={nd.current.x} on={effWire} />
      {effWire && (
        <g>
          <path d={wireD} fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <path d={wireD} fill="none" stroke="#E8E4DA" strokeWidth="2" />
          {EX.map((x, i) => <rect key={i} x={x - 9} y={ETOP - 7} width="18" height="12" rx="3" fill={i === 0 ? RED : INK} stroke={INK} strokeWidth="2" />)}
          {closed && Array.from({ length: 6 }, (_, j) => {
            const d = frac(j / 6 + flow.current / WIRE_LEN) * WIRE_LEN;
            const [x, y] = along(d < WIRE_A_LEN ? WIRE_A : WIRE_B, d < WIRE_A_LEN ? d : d - WIRE_A_LEN);
            return <circle key={j} cx={x} cy={y} r="4.5" fill={YELLOW} stroke={INK} strokeWidth="1.3" />;
          })}
        </g>
      )}
      {closed ? (
        <g>
          <path d="M116 121H182" stroke={BLUE} strokeWidth="3" strokeLinecap="round" />
          <path d={dir > 0 ? 'M186 121l-10 -5v10z' : 'M112 121l10 -5v10z'} fill={BLUE} stroke={BLUE} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="135" y="113" width="28" height="16" rx="3" fill="#fff" />
          <text x="149" y="125" fontSize="11" textAnchor="middle" fontWeight="700" fill={BLUE}>电流</text>
          <path d="M116 146H182" stroke="#8A6D00" strokeWidth="3" strokeLinecap="round" />
          <path d={dir > 0 ? 'M112 146l10 -5v10z' : 'M186 146l-10 -5v10z'} fill={YELLOW} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="137" y="138" width="24" height="16" rx="3" fill="#fff" />
          <text x="149" y="150" fontSize="11" textAnchor="middle" fontWeight="700" fill="#8A6D00">e⁻</text>
        </g>
      ) : run && <text x="149" y="148" fontSize="12" textAnchor="middle" fontWeight="700" fill={GREY}>{effWire ? '没有电流' : '导线未接'}</text>}
      <rect x={BK.x + 3} y={SURF} width={BK.w - 6} height={BK.y + BK.h - SURF - 3} fill={solColor} />
      <line x1={BK.x + 3} y1={SURF} x2={BK.x + BK.w - 3} y2={SURF} stroke="#5AA6D8" strokeWidth="2.5" />
      {closed && [0, 1, 2].map((j) => {
        const p = frac(clock * 0.25 + j / 3);
        const y = 278 + j * 38;
        const xc = negIdx === 0 ? 150 + p * 96 : 246 - p * 96; // 阳离子移向正极
        const xa = negIdx === 0 ? 246 - p * 110 : 40 + p * 110; // 阴离子移向负极
        return (
          <g key={j}>
            <circle cx={xc} cy={y} r="6" fill="#CFE0FF" stroke={INK} strokeWidth="1.2" />
            <path d={`M${xc - 3.5} ${y}h7M${xc} ${y - 3.5}v7`} stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
            <circle cx={xa} cy={y + 17} r="6" fill="#D5F0DE" stroke={INK} strokeWidth="1.2" />
            <path d={`M${xa - 3.5} ${y + 17}h7`} stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
          </g>
        );
      })}
      {[0, 1].map(electrode)}
      {bubbles(0)}{bubbles(1)}
      <path d={`M${BK.x} ${BK.y}V${BK.y + BK.h}H${BK.x + BK.w}V${BK.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      {closed && [0, 1].map((i) => {
        const neg = i === negIdx, tx = i === 0 ? EX[i] - ELW / 2 - 44 : EX[i] + ELW / 2 + 4;
        return (
          <g key={i}>
            <rect x={tx} y={ETOP + 8} width="40" height="20" rx="4" fill={neg ? RED : BLUE} stroke={INK} strokeWidth="2" />
            <text x={tx + 20} y={ETOP + 22} fontSize="12" textAnchor="middle" fontWeight="700" fill="#fff">{neg ? '负极' : '正极'}</text>
          </g>
        );
      })}
      {[0, 1].map((i) => inSol[i] && <text key={i} x={EX[i]} y="412" fontSize="12" textAnchor="middle" fontWeight="700" {...halo}>{electrodeTag(i)}</text>)}
      <g transform="translate(24 438)">
        <text x="0" y="4" fontSize="12" fontWeight="700">溶液：{ELEC[sol].name}</text>
        <circle cx="124" cy="0" r="4.5" fill={YELLOW} stroke={INK} strokeWidth="1.3" />
        <text x="133" y="4" fontSize="11">电子 e⁻（只在导线里）</text>
        <circle cx="262" cy="0" r="6" fill="#CFE0FF" stroke={INK} strokeWidth="1.2" />
        <path d="M258.5 0h7M262 -3.5v7" stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
        <text x="272" y="4" fontSize="11">阳离子</text>
        <circle cx="326" cy="0" r="6" fill="#D5F0DE" stroke={INK} strokeWidth="1.2" />
        <path d="M322.5 0h7" stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
        <text x="336" y="4" fontSize="11">阴离子（只在溶液里）</text>
      </g>
    </g>
  );

  // —— 拓展：带盐桥的双液原电池 ——
  const bridgeMacro = () => {
    const bWire = `M${BWIRE_A.map((p) => p.join(' ')).join('L')}M${BWIRE_B.map((p) => p.join(' ')).join('L')}`;
    const zw = ELW * clamp(mass[0] / M0, 0, 1);
    const cw = ELW * clamp((mass[1] + s.gain[1] * 64) / M0, 0, 1.6);
    return (
      <g>
        <text x="20" y="34" fontSize="14" fontWeight="900">双液原电池</text>
        <text x="20" y="54" fontSize="12" fill={GREY}>带盐桥</text>
        <Ammeter x={BAM.x} y={BAM.y} frac={nd.current.x} on={bridge} />
        <g transform="translate(340 12)">
          <rect width="134" height="100" rx="6" fill={INK} />
          {[['电流', hud[0][1], hud[0][2]], ['转移电子', hud[1][1], hud[1][2]], ['Zn 减重', hud[2][1], hud[2][2]], ['析出 Cu', hud[3][1], hud[3][2]]].map(([k, v, c], i) => (
            <g key={k} transform={`translate(10 ${21 + i * 22})`}>
              <text fontSize="11" fill="#fff" opacity="0.75">{k}</text>
              <text x="114" textAnchor="end" fontSize="12" fontFamily="var(--num)" fontWeight="700" fill={c}>{v}</text>
            </g>
          ))}
        </g>
        <path d={bWire} fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d={bWire} fill="none" stroke="#E8E4DA" strokeWidth="2" />
        {BEX.map((x, i) => <rect key={i} x={x - 9} y={193} width="18" height="12" rx="3" fill={i === 0 ? RED : INK} stroke={INK} strokeWidth="2" />)}
        {bridge && Array.from({ length: 12 }, (_, j) => {
          const d = frac(j / 12 + flow.current / BWIRE_LEN) * BWIRE_LEN;
          const [x, y] = along(d < BWIRE_A_LEN ? BWIRE_A : BWIRE_B, d < BWIRE_A_LEN ? d : d - BWIRE_A_LEN);
          return <circle key={j} cx={x} cy={y} r="4.5" fill={YELLOW} stroke={INK} strokeWidth="1.3" />;
        })}
        {BB.map((b, i) => (
          <g key={i}>
            <rect x={b.x + 3} y={BSURF} width={b.w - 6} height={b.y + b.h - BSURF - 3} fill={i === 0 ? '#EAF3FA' : mix('#8CCBF2', '#D9EEF9', clamp(s.gain[1] / 0.02, 0, 1))} />
            <line x1={b.x + 3} y1={BSURF} x2={b.x + b.w - 3} y2={BSURF} stroke="#5AA6D8" strokeWidth="2.5" />
          </g>
        ))}
        {bridge ? (
          <g>
            <path d={BRIDGE_D} fill="none" stroke={INK} strokeWidth="30" strokeLinecap="round" />
            <path d={BRIDGE_D} fill="none" stroke="#F7F4EC" strokeWidth="25" strokeLinecap="round" />
            {([['K⁺', 1], ['Cl⁻', -1]] as const).map(([label, d]) => [0, 1, 2].map((k) => {
              const [x, y] = along(BRIDGE_PTS, frac(k / 3 + clock * 0.22 * d + (d < 0 ? 0.17 : 0)) * BRIDGE_LEN);
              return <Pill key={`${label}${k}`} x={x} y={y} label={label} />;
            }))}
          </g>
        ) : <path d={BRIDGE_D} fill="none" stroke={GREY} strokeWidth="2.5" strokeDasharray="6 5" />}
        <text x="232" y="186" fontSize="12" textAnchor="middle" fontWeight="700" fill={bridge ? INK : RED}>{bridge ? '盐桥（KCl）' : '盐桥已拔出'}</text>
        {bridge && [0, 1].map((k) => {
          const p = frac(clock * 0.4 + k / 2), q = frac(clock * 0.4 + k / 2 + 0.5);
          return (
            <g key={k}>
              <Pill x={104 + p * 22} y={300 + k * 44} label="Zn²⁺" o={1 - p * 0.9} />
              <Pill x={334 + q * 26} y={300 + k * 44} label="Cu²⁺" o={1 - q * 0.9} />
            </g>
          );
        })}
        {[0, 1].map((i) => {
          const w = i === 0 ? zw : cw;
          return (
            <g key={i}>
              <rect x={BEX[i] - ELW / 2} y={200} width={ELW} height={BSURF - 200} fill={METAL[metals[i]].color} stroke={INK} strokeWidth="2.5" />
              {w > 0.6 && <rect x={BEX[i] - w / 2} y={BSURF - 1} width={w} height={385 - BSURF} fill={METAL[metals[i]].color} stroke={INK} strokeWidth="2.5" />}
              <text x={BEX[i]} y={222} fontSize="13" textAnchor="middle" fontWeight="900">{METAL[metals[i]].sym}</text>
            </g>
          );
        })}
        {BB.map((b, i) => <path key={i} d={`M${b.x} ${b.y}V${b.y + b.h}H${b.x + b.w}V${b.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />)}
        <text x={BEX[0]} y="412" fontSize="12" textAnchor="middle" fontWeight="700" {...halo}>Zn −{fmt(M0 - mass[0], 3)} g</text>
        <text x={BEX[1]} y="412" fontSize="12" textAnchor="middle" fontWeight="700" {...halo}>Cu +{fmt(s.gain[1] * 64, 3)} g</text>
        <text x="119" y="440" fontSize="12" textAnchor="middle" fontWeight="700">ZnSO₄ 溶液</text>
        <text x="232" y="440" fontSize="12" textAnchor="middle" fill={GREY}>Zn | ZnSO₄ ‖ CuSO₄ | Cu</text>
        <text x="345" y="440" fontSize="12" textAnchor="middle" fontWeight="700">CuSO₄ 溶液</text>
      </g>
    );
  };

  // —— 中间：实时数据 + 清单 ——
  const mid = () => (
    <g>
      <g transform="translate(284 12)">
        <rect width="190" height="100" rx="6" fill={INK} />
        {hud.map(([k, v, c], i) => (
          <g key={k} transform={`translate(12 ${21 + i * 21})`}>
            <text fontSize="12" fill="#fff" opacity="0.75">{k}</text>
            <text x="166" textAnchor="end" fontSize="13" fontFamily="var(--num)" fontWeight="700" fill={c}>{v}</text>
          </g>
        ))}
      </g>
      <g transform="translate(284 120)">
        <rect width="190" height="300" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {mode === 'steps' && (
          <>
            <text x="10" y="20" fontSize="13" fontWeight="900">对照实验（每步换新片）</text>
            {STEPS.map((t, i) => {
              const done = !!rows[i], cur = i === step;
              return (
                <g key={i} transform={`translate(8 ${32 + i * 56})`} opacity={cur || done ? 1 : 0.45}>
                  <rect width="174" height="50" rx="5" fill={cur ? '#FFF4C2' : '#F6F4EE'} stroke={cur ? INK : 'none'} strokeWidth="2" />
                  <circle cx="18" cy="25" r="11" fill={done ? GREEN : '#fff'} stroke={INK} strokeWidth="2" />
                  <text x="18" y="29.5" fontSize="12" textAnchor="middle" fontWeight="900" fill={done ? '#fff' : INK}>{done ? '✔' : i + 1}</text>
                  <text x="36" y="21" fontSize="13" fontWeight="700">{t}</text>
                  <text x="36" y="40" fontSize="11" fill={GREY}>{done ? '已记录' : cur ? '进行中' : '待做'}</text>
                </g>
              );
            })}
            <text x="10" y="276" fontSize="11" fill={GREY}>每一步都用新的金属片和溶液，</text>
            <text x="10" y="292" fontSize="11" fill={GREY}>只改变一个条件，才能对照。</text>
          </>
        )}
        {mode === 'explore' && (
          <>
            <text x="10" y="20" fontSize="13" fontWeight="900">快捷组合（点一下就换）</text>
            {QUICK.map((q, i) => {
              const on = q.L === L && q.R === R && q.elec === elec;
              const ok = good.includes(normKey(q.L, q.R, q.elec));
              return (
                <g key={i} className="handle" onClick={() => quick(q)} role="button" aria-label={`${METAL[q.L].sym}-${METAL[q.R].sym} ${ELEC[q.elec].name}`} transform={`translate(8 ${30 + i * 37})`}>
                  <rect width="174" height="32" rx="5" fill={on ? '#FFF4C2' : '#F6F4EE'} stroke={on ? INK : 'none'} strokeWidth="2" />
                  <text x="10" y="21" fontSize="12" fontWeight="700">{`${METAL[q.L].sym}-${METAL[q.R].sym} / ${ELEC[q.elec].name}`}</text>
                  <text x="164" y="21" fontSize="12" textAnchor="end" fontWeight="900" fill={ok ? GREEN : '#C9C6CF'}>{ok ? '✔' : '○'}</text>
                </g>
              );
            })}
          </>
        )}
        {mode === 'micro' && (
          <>
            <text x="10" y="20" fontSize="13" fontWeight="900">三组原电池</text>
            {GROUPS.map((gg, i) => {
              const on = i === group, ok = solved.includes(i);
              return (
                <g key={i} className="handle" onClick={() => chooseGroup(i)} role="button" aria-label={`第 ${i + 1} 组`} transform={`translate(8 ${32 + i * 84})`}>
                  <rect width="174" height="76" rx="5" fill={on ? '#FFF4C2' : '#F6F4EE'} stroke={on ? INK : 'none'} strokeWidth="2" />
                  <text x="10" y="21" fontSize="13" fontWeight="900">{`第 ${i + 1} 组`}</text>
                  <text x="164" y="21" fontSize="12" textAnchor="end" fontWeight="700" fill={ok ? GREEN : '#C9C6CF'}>{ok ? '✔ 已判对' : '未判'}</text>
                  <text x="10" y="44" fontSize="12">左：{METAL[gg.L].name}片　右：{METAL[gg.R].name}片</text>
                  <text x="10" y="64" fontSize="12" fill={GREY}>{ELEC[gg.elec].name}</text>
                </g>
              );
            })}
            <text x="10" y="291" fontSize="11" fill={GREY}>判断对 2 组就能拿到这颗星</text>
          </>
        )}
      </g>
    </g>
  );

  // —— 右上：记录表 / 判断卡 / 方向判定卡 / 盐桥说明 ——
  const cardA = () => (
    <g transform="translate(484 12)">
      <rect width="322" height="202" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {mode === 'steps' && (
        <>
          <text x="10" y="20" fontSize="13" fontWeight="900">实验记录表</text>
          <text x="312" y="20" fontSize="12" textAnchor="end" fill={GREY}>{`第 ${step + 1} 步 / 共 4 步`}</text>
          {['步骤', '锌片', '铜片', '电流表'].map((h, i) => <text key={h} x={[10, 112, 178, 244][i]} y="40" fontSize="12" fill={GREY}>{h}</text>)}
          <line x1="8" x2="314" y1="47" y2="47" stroke={INK} strokeOpacity="0.3" />
          {STEPS.map((t, i) => {
            const r = rows[i];
            return (
              <g key={i} transform={`translate(0 ${52 + i * 30})`}>
                {i === step && <rect x="6" y="0" width="310" height="28" rx="4" fill="#FFF4C2" />}
                <text x="10" y="19" fontSize="12" fontWeight={i === step ? 900 : 500}>{t}</text>
                {r
                  ? [r.zn, r.cu, r.meter].map((c, j) => <text key={j} x={[112, 178, 244][j]} y="19" fontSize="12" fontWeight="700" fill={c === '—' ? GREY : INK}>{c}</text>)
                  : <text x="112" y="19" fontSize="12" fill="#B8B6C0">{i === step ? '（观察后记录）' : '（未做）'}</text>}
              </g>
            );
          })}
          <line x1="8" x2="314" y1="174" y2="174" stroke={INK} strokeOpacity="0.3" />
          <text x="10" y="193" fontSize="12" fontWeight={rows[3] ? 700 : 400} fill={rows[3] ? GREEN : GREY}>{rows[3] ? '结论：只有 ④ 导线接通时才有电流，构成原电池。' : '把四步的现象都记下来，再比较。'}</text>
        </>
      )}
      {mode === 'explore' && (
        <>
          <text x="10" y="20" fontSize="13" fontWeight="900">先判断，再接通观察</text>
          <text x="10" y="41" fontSize="12" fill={GREY}>{`左：${METAL[L].name}片　右：${METAL[R].name}片　溶液：${ELEC[elec].name}`}</text>
          <text x="10" y="64" fontSize="13" fontWeight="700">① 这套装置能构成原电池（产生电流）吗？</text>
          <Btn x={10} y={72} w={70} label="能" on={ans.ok === true} onClick={() => answer(true, ans.neg === 'none' ? null : ans.neg)} tone={GREEN} />
          <Btn x={90} y={72} w={70} label="不能" on={ans.ok === false} onClick={() => answer(false, null)} tone={RED} />
          <text x="10" y="118" fontSize="13" fontWeight="700">② 哪个电极是负极？</text>
          <Btn x={10} y={126} w={78} label={`左：${METAL[L].sym}`} on={ans.neg === 'L'} onClick={() => answer(ans.ok ?? true, 'L')} tone={ORANGE} />
          <Btn x={96} y={126} w={78} label={`右：${METAL[R].sym}`} on={ans.neg === 'R'} onClick={() => answer(ans.ok ?? true, 'R')} tone={ORANGE} />
          <Btn x={182} y={126} w={84} label="没有负极" on={ans.neg === 'none'} onClick={() => answer(ans.ok ?? false, 'none')} tone={GREY} />
          <Btn x={10} y={162} w={96} h={28} label={judgedNow ? '已提交' : '提交判断'} on onClick={submit} tone={judgedNow ? GREY : INK} />
          {verdict && <text x="116" y="181" fontSize="12" fontWeight="700" fill={verdict.right ? GREEN : RED}>{verdict.msg}</text>}
        </>
      )}
      {mode === 'micro' && (
        <>
          <text x="10" y="20" fontSize="13" fontWeight="900">方向判定</text>
          <text x="312" y="20" fontSize="12" textAnchor="end" fill={GREY}>{`第 ${group + 1} 组 / 共 ${GROUPS.length} 组`}</text>
          {[`① 电子 e⁻ 在导线里`, `② 电流在导线里`, `③ 阳离子 ${ELEC[g.elec].cat} 在溶液里`, `④ 阴离子 ${ELEC[g.elec].an} 在溶液里`].map((lab, i) => (
            <g key={i} transform={`translate(0 ${30 + i * 30})`}>
              <text x="10" y="19" fontSize="12" fontWeight="700">{lab}</text>
              <Btn x={186} y={2} w={46} h={22} label="←" on={picks[i] === -1} onClick={() => setPick(i, -1)} tone={BLUE} />
              <Btn x={238} y={2} w={46} h={22} label="→" on={picks[i] === 1} onClick={() => setPick(i, 1)} tone={BLUE} />
              {checked && <text x="298" y="18" fontSize="13" fontWeight="900" fill={marks[i] === 1 ? GREEN : RED}>{marks[i] === 1 ? '✔' : '✘'}</text>}
            </g>
          ))}
          <Btn x={10} y={158} w={84} h={28} label={checked ? '已核对' : '核对'} on onClick={check} tone={checked ? GREY : INK} />
          {checked && <Btn x={102} y={158} w={84} h={28} label="重选" on={false} onClick={retry} />}
          <text x="10" y="197" fontSize="11" fill={GREY}>{checked ? `本组 ${marks.filter((m) => m === 1).length} / 4 正确。右下图里的箭头是正确方向。` : '← 向左，→ 向右；也可以直接点右下图里的箭头。'}</text>
        </>
      )}
      {isBridge && (
        <>
          <text x="10" y="20" fontSize="13" fontWeight="900">盐桥：两个半电池之间的离子通道</text>
          <text x="10" y="44" fontSize="12">负极（左）：Zn − 2e⁻ = Zn²⁺</text>
          <text x="10" y="64" fontSize="12">正极（右）：Cu²⁺ + 2e⁻ = Cu</text>
          <text x="10" y="88" fontSize="12" fontWeight="700" fill={BLUE}>盐桥里：K⁺ 移向正极区，Cl⁻ 移向负极区</text>
          <text x="10" y="112" fontSize="12">① 沟通两个半电池，离子定向移动形成回路</text>
          <text x="10" y="132" fontSize="12">② 保持两侧溶液电中性</text>
          <text x="10" y="152" fontSize="12">③ 隔开 Zn²⁺ 和 Cu²⁺，避免 Cu²⁺ 直接与 Zn 反应</text>
          <line x1="8" x2="314" y1="164" y2="164" stroke={INK} strokeOpacity="0.3" />
          <text x="10" y="182" fontSize="12" fill={GREY}>单液电池：H⁺ 能在锌片表面直接得电子，</text>
          <text x="10" y="197" fontSize="12" fill={GREY}>一部分化学能变成热能，效率低。</text>
        </>
      )}
    </g>
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="原电池实验：金属片插入电解质溶液并用导线连接电流表">
      <rect width={W} height={H} fill="#FFFDF8" />
      {isBridge ? bridgeMacro() : <>{macro()}{mid()}</>}
      {cardA()}
      <Micro
        L={metals[0]} R={metals[1]} elec={sol} bridge={isBridge} inSol={inSol}
        closed={alive} negSide={negIdx === 1 ? 1 : 0} direct={directOn}
        dep={isBridge ? 'cu' : sol === 'agno3' ? 'ag' : null} clock={clock} hide={hide}
        hideText={mode === 'explore' ? '先完成上面的判断，再看微观解释' : '选好四个方向并核对后，再看微观动画'}
        arrows={mode === 'micro' ? (checked ? (dirOf(g) as (1 | -1)[]) : picks) : undefined}
        marks={mode === 'micro' ? marks : undefined}
        onArrow={mode === 'micro' ? (i) => setPick(i, picks[i] === 1 ? -1 : 1) : undefined}
      />
    </svg>
  );

  const controls = (
    <>
      <Seg value={mode} onChange={switchMode} options={[['steps', '① 对照实验'], ['explore', '② 换电极·电解质'], ['micro', '③ 方向判定'], ['bridge', '拓展：盐桥']]} />
      {mode === 'steps' && (
        <>
          <button type="button" className={`btn sm ${expect === 'L' ? 'sun' : ''}`} onClick={() => put(0)} disabled={step === 1}>{inL ? '取出锌片' : '放入锌片'}</button>
          <button type="button" className={`btn sm ${expect === 'R' ? 'sun' : ''}`} onClick={() => put(1)} disabled={step === 0}>{inR ? '取出铜片' : '放入铜片'}</button>
          <button type="button" className={`btn sm ${expect === 'W' ? 'sun' : ''}`} onClick={toggleWire} disabled={step < 3}>{wire ? '断开导线' : '接上导线（连电流表）'}</button>
          <button type="button" className={`btn sm ${expect === 'R' ? 'sun' : ''}`} onClick={record}>记录现象</button>
          <button type="button" className={`btn sm ${expect === 'N' ? 'sun' : ''}`} onClick={next} disabled={!rows[step] || step >= 3}>下一步 →</button>
          <button type="button" className="btn sm ghost" onClick={redo}>重做这一步</button>
        </>
      )}
      {mode === 'explore' && (
        <>
          <Seg value={L} onChange={choose(setL)} options={metalOptions} />
          <Seg value={R} onChange={choose(setR)} options={metalOptions} />
          <Seg value={elec} onChange={choose(setElec)} options={elecOptions} />
          <button type="button" className={`btn sm ${wire ? '' : 'sun'}`} onClick={toggleWire} disabled={!judgedNow}>{wire ? '断开导线' : '接上导线'}</button>
          <button type="button" className="btn sm ghost" onClick={refill}>换新的金属片</button>
        </>
      )}
      {mode === 'micro' && (
        <>
          <button type="button" className="btn sm sun" onClick={check} disabled={checked}>核对</button>
          <button type="button" className="btn sm" onClick={retry} disabled={!checked}>重选</button>
          <button type="button" className="btn sm" onClick={() => chooseGroup((group + 1) % GROUPS.length)}>换一组（{group + 1}/{GROUPS.length}）</button>
        </>
      )}
      {isBridge && (
        <>
          <button type="button" className={`btn sm ${bridge ? '' : 'sun'}`} onClick={toggleBridge}>{bridge ? '拔出盐桥' : '插入盐桥'}</button>
          <button type="button" className="btn sm ghost" onClick={refill}>换新的金属片</button>
        </>
      )}
    </>
  );

  const readout = (
    <Readout items={[
      ['电流表示数', `${fmt(I * 1000, 0)} mA`],
      ['累计转移电子', `${fmt(nE * 1000, 2)} mmol`],
      [closed ? '负极质量减少' : '直接反应减重', `${fmt(lostG, 3)} g`],
      depN ? [`正极析出 ${depSym}`, `${fmt(gainG, 3)} g`] : [closed ? '正极产生 H₂' : '直接反应产生 H₂', `${fmt((closed ? cellGas : directGasSum) * VM * 1000, 1)} mL`],
    ]} />
  );

  // 构成条件清单：判断之前不显示，免得泄露答案
  const conds: [string, boolean, string][] = [
    ['两极材料不同', metals[0] !== metals[1], metals[0] !== metals[1] ? `${METAL[metals[0]].sym} 与 ${METAL[metals[1]].sym} 活动性不同` : '两片金属相同'],
    ['电解质溶液', sol !== 'etoh', sol !== 'etoh' ? ELEC[sol].name : '酒精是非电解质'],
    ['形成闭合回路', effWire, effWire ? (isBridge ? '导线、盐桥都已接通' : '导线已接通') : isBridge ? '盐桥被拔出' : '导线断开'],
    ['能自发氧化还原', cell.ok, cell.ok ? `${METAL[cell.neg!].sym} 能与溶液自发反应` : cell.why],
  ];
  const showConds = isBridge || (mode === 'micro' ? checked : mode === 'explore' ? judgedNow : !!rows[3]);

  const side = (
    <>
      {showConds && (
        <div className="card" style={{ padding: 12 }}>
          <h3>构成原电池的四个条件</h3>
          <div className="table-wrap">
            <table className="table" style={{ fontSize: 13 }}>
              <tbody>
                {conds.map(([name, ok, why]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td style={{ color: ok ? '#17A673' : '#E2392B', fontWeight: 900 }}>{ok ? '✔' : '✘'}</td>
                    <td>{why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>{conds.every((c) => c[1]) ? '四个条件都满足：构成原电池，有电流。' : '缺任何一个条件都没有电流。'}</p>
        </div>
      )}
      {isBridge && (
        <div className="card" style={{ padding: 12 }}>
          <h3>单液电池和双液电池</h3>
          <div className="table-wrap">
            <table className="table" style={{ fontSize: 13 }}>
              <thead><tr><th></th><th>单液（Zn、Cu 在稀硫酸里）</th><th>双液（带盐桥）</th></tr></thead>
              <tbody>
                <tr><td>负极</td><td>Zn − 2e⁻ = Zn²⁺</td><td>Zn − 2e⁻ = Zn²⁺</td></tr>
                <tr><td>正极</td><td>2H⁺ + 2e⁻ = H₂↑</td><td>Cu²⁺ + 2e⁻ = Cu</td></tr>
                <tr><td>离子移动</td><td>H⁺ 移向正极，SO₄²⁻ 移向负极</td><td>K⁺ 移向正极区，Cl⁻ 移向负极区</td></tr>
                <tr><td>能量转化</td><td>化学能 → 电能 + 热能（效率低）</td><td>化学能 → 电能（效率高）</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Problem
        q="锌片、铜片和稀硫酸构成的原电池工作一段时间后，锌片质量减少 6.5 g。（1）导线中通过电子的物质的量是多少？（2）铜片上产生的 H₂ 在标准状况下的体积是多少？"
        fields={[{ label: '（1）n(e⁻)', answer: 0.2, unit: 'mol' }, { label: '（2）V(H₂)', answer: 2.24, unit: 'L' }]}
        hint="负极：Zn − 2e⁻ = Zn²⁺；正极：2H⁺ + 2e⁻ = H₂↑。先求 n(Zn) = 6.5 g ÷ 65 g/mol。"
        solution={<p>（1）n(Zn) = 6.5 ÷ 65 = 0.1 mol。负极 Zn − 2e⁻ = Zn²⁺，每 1 mol Zn 失去 2 mol 电子，所以导线中通过电子 0.1 × 2 = 0.2 mol。（2）正极 2H⁺ + 2e⁻ = H₂↑，2 mol 电子生成 1 mol H₂，n(H₂) = 0.2 ÷ 2 = 0.1 mol，标准状况体积 = 0.1 × 22.4 = 2.24 L。（通过导线的电量 Q = 0.2 mol × 96500 C/mol = 19300 C。）</p>}
        onSolved={() => complete(3)}
      />
    </>
  );

  return (
    <ItemShell id="galvanic" stage={stage} controls={controls} tasks={tasks} say={talk.text} mood={talk.mood} readout={readout} side={side} />
  );
}
