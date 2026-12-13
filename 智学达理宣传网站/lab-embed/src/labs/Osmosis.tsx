import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A', SUB = '#6B6874';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B';

// —— 模型参数 ——
const SAP = 0.2; // 细胞液浓度约 0.2 g/mL（相当于这么浓的蔗糖溶液）
const KW = 90; // 水进出原生质层的快慢：体积变化率 = KW ×（细胞液浓度 − 外界浓度）
const VMIN = 35; // 原生质体最多缩到原来的 35%
const DIE_AT = 48, DIE_AFTER = 8; // 原生质体体积低于 48 并持续 8 s：失水过多，细胞死亡
const KU = 0.006, UMAX = 0.3, CK_REF = 0.4; // KNO₃：细胞主动吸收 K⁺、NO₃⁻，细胞液浓度每秒升高 KU（KNO₃ 浓度按等效蔗糖浓度记）
const WICK_T = 1.2, WICK_RATE = -Math.log(0.4) / WICK_T; // 吸水纸吸 1.2 s，换掉约 60% 的旧溶液
const SEEP = 0.004; // 只滴不吸：溶液只能靠扩散慢慢渗进盖玻片下
const CYT = 0.12; // 细胞质占细胞腔面积的比例，其余是液泡

const SOL = {
  water: { name: '清水', short: '清水', cs: 0, ck: 0, mark: BLUE },
  s3: { name: '0.3 g/mL 蔗糖溶液', short: '蔗糖 0.3', cs: 0.3, ck: 0, mark: VIOLET },
  s5: { name: '0.5 g/mL 蔗糖溶液', short: '蔗糖 0.5', cs: 0.5, ck: 0, mark: RED },
  kno3: { name: 'KNO₃ 溶液', short: 'KNO₃', cs: 0, ck: CK_REF, mark: GREEN },
} as const;
type Sol = keyof typeof SOL;
const solOptions = Object.entries(SOL).map(([k, v]) => [k, v.name] as [Sol, string]);

// 洋葱鳞片叶外表皮：长方形细胞像砖墙一样错开排列；每个细胞的细胞液浓度略有差别（fac），所以分离有先后
const FIELD = { x: 200, y: 268, r: 156 }; // 低倍镜视野
const CW = 112, CH = 40, WALL = 3, IW = CW - 2 * WALL, IH = CH - 2 * WALL; // 细胞长、宽、细胞壁厚、细胞腔
const RMAX = 14; // 原生质体完全分离时的圆角
const ZOOM = 2; // 放大图的倍数
const rnd = (i: number) => { const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
const CELLS = (() => {
  const out: { x: number; y: number; fac: number }[] = [];
  const x0 = FIELD.x - CW / 2, y0 = FIELD.y - CH / 2;
  for (let row = -5; row <= 5; row++) {
    const y = y0 + row * CH, off = row & 1 ? CW / 2 : 0;
    for (let col = -3; col <= 3; col++) {
      const x = x0 + off + col * CW;
      const nx = clamp(FIELD.x, x, x + CW), ny = clamp(FIELD.y, y, y + CH);
      if (Math.hypot(nx - FIELD.x, ny - FIELD.y) >= FIELD.r - 2) continue;
      out.push({ x, y, fac: row === 0 && col === 0 ? 1 : 0.9 + 0.2 * rnd(row * 7 + col * 3 + 11) });
    }
  }
  return out;
})();
const N = CELLS.length;
const CENTER = CELLS.findIndex((c) => c.x === FIELD.x - CW / 2 && c.y === FIELD.y - CH / 2); // 正对视野中心的细胞

const mixArr = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(clamp(v + (b[i] - v) * clamp(t, 0, 1), 0, 255)));
const mixRGB = (a: number[], b: number[], t: number) => `rgb(${mixArr(a, b, t).join(',')})`;
const LIGHT = [181, 139, 216], DEEP = [90, 37, 133], PALE = [214, 200, 224]; // 液泡：浅紫 → 深紫；死细胞色素外渗后的灰白
const LIQ = [234, 246, 255], SUC = [191, 224, 247], KN = [213, 240, 220]; // 清水、浓蔗糖、KNO₃ 溶液的颜色（示意）
const WALL_C = '#D9E8BE', CYTO = [247, 239, 207], CYTO_DEAD = [233, 230, 224], NUC = '#D99A6C';
const liquidColor = (cs: number, ck: number) =>
  `rgb(${LIQ.map((v, i) => Math.round(clamp(v + (SUC[i] - v) * clamp(cs / 0.5, 0, 1) + (KN[i] - v) * clamp(ck / CK_REF, 0, 1), 0, 255))).join(',')})`;
/** 液泡颜色：花青素总量不变，液泡越小浓度越高、颜色越深；vol 是液泡的相对体积，fade 是死亡后色素外渗的程度。 */
const vacColor = (vol: number, fade: number) => mixRGB(mixArr(LIGHT, DEEP, (1 / vol - 1) / 2.5), PALE, fade);

/** 原生质体的形状：细胞腔里的圆角矩形，面积 = 细胞腔面积 × V/100。角隅处先分离，所以圆角按分离程度开方。 */
function proto(V: number) {
  const k = Math.sqrt(clamp((100 - V) / (100 - VMIN), 0, 1));
  const r = RMAX * k, q = 1 - 0.1 * k;
  const a = Math.sqrt(V / 100 + ((4 - Math.PI) * r * r) / (IW * IH));
  return { k, w: (a * IW) / q, h: a * IH * q, r };
}
/** 液泡：原生质体里除去细胞质剩下的部分。 */
function vacuole(V: number, p: { w: number; h: number; r: number }) {
  const vol = Math.max(0.03, V / 100 - CYT), sv = Math.sqrt(vol / (V / 100));
  return { w: p.w * sv, h: p.h * sv, r: Math.max(2.5, p.r * 0.8), vol };
}
/** 圆角矩形在离中线 dy 处的右边缘 x（相对中心）。 */
function edgeX(hw: number, hh: number, r: number, dy: number) {
  const over = Math.abs(dy) - (hh - r);
  return over <= 0 ? hw : hw - r + Math.sqrt(Math.max(0, r * r - over * over));
}

/** 一个细胞：细胞壁（较厚、全透性）、细胞腔（壁和原生质层之间充满外界溶液）、原生质层、液泡、细胞核。s 是放大倍数。 */
function Cell({ x, y, s, V, dead, deadT, liquid }: { x: number; y: number; s: number; V: number; dead: boolean; deadT: number; liquid: string }) {
  const p = proto(V), v = vacuole(V, p), fade = dead ? clamp(deadT / 6, 0, 1) : 0;
  const w = CW * s, h = CH * s, cx = w / 2, cy = h / 2, dy = p.h * s * 0.3;
  const pw = p.w * s, ph = p.h * s, pr = p.r * s, vw = v.w * s, vh = v.h * s, big = s > 1;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={w} height={h} rx={2 * s} fill={WALL_C} stroke={INK} strokeWidth={big ? 2.5 : 2} />
      <rect x={WALL * s} y={WALL * s} width={IW * s} height={IH * s} fill={liquid} />
      <rect x={cx - pw / 2} y={cy - ph / 2} width={pw} height={ph} rx={pr} fill={mixRGB(CYTO, CYTO_DEAD, fade)} stroke={dead ? '#8A8894' : INK} strokeWidth={big ? 2.5 : 1.5} />
      <rect x={cx - vw / 2} y={cy - vh / 2} width={vw} height={vh} rx={v.r * s} fill={vacColor(v.vol, fade)} stroke={dead ? '#A9A2B5' : '#6B3FA0'} strokeWidth={big ? 1.8 : 1} />
      <ellipse cx={cx + edgeX(pw / 2, ph / 2, pr, dy) - 7 * s} cy={cy + dy} rx={5 * s} ry={3.4 * s} fill={NUC} stroke={INK} strokeWidth={big ? 1.8 : 1} />
    </g>
  );
}

type Sim = {
  mk: number; // 0 还没制片，(0,1) 制片动画中，1 装片做好
  drop: Sol | null; dropT: number; dripT: number; // 滴在盖玻片一侧、还没被吸走的溶液；滴下的时刻；滴落动画计时
  wick: number; wicks: number; lastSol: Sol | null; lastWickEnd: number; // 吸水纸还要吸多久；引流次数；最近引流的溶液；最近一次引流结束的时刻
  cs: number; ck: number; // 盖玻片下蔗糖、KNO₃ 的浓度（g/mL，KNO₃ 按等效蔗糖浓度记）
  u: number[]; V: number[]; // 每个细胞主动吸收 KNO₃ 后细胞液浓度升高了多少；原生质体的相对体积
  dead: boolean[]; deadT: number[]; stress: number[]; died: number; deadAt: number; // 死亡、死后经过的时间、失水过多的累计时间；失水过多而死的细胞数、第一个死亡的时刻
  t: number; lastS: number; step: number; avg: number; minV: number; settled: boolean;
  t0sep: number; sepT: number; sepT3: number; // 开始引流高浓度溶液的时刻、到明显分离所用的时间；0.3 g/mL 蔗糖上一次分离用时
  hist: [number, number][]; marks: [number, string, string][]; markSol: Sol | null;
  sep: boolean; s3Sep: boolean; waterWicks: number; done: boolean[];
};
const fresh = (boiled: boolean, mk: number): Sim => ({
  mk, drop: null, dropT: 0, dripT: 9, wick: 0, wicks: 0, lastSol: null, lastWickEnd: 0, cs: 0, ck: 0,
  u: CELLS.map(() => 0), V: CELLS.map(() => 100), dead: CELLS.map(() => boiled), deadT: CELLS.map(() => (boiled ? 99 : 0)), stress: CELLS.map(() => 0), died: 0, deadAt: -1,
  t: 0, lastS: 0, step: 0.25, avg: 100, minV: 100, settled: true, t0sep: -1, sepT: -1, sepT3: 0, hist: [[0, 100]], marks: [], markSol: null,
  sep: false, s3Sep: false, waterWicks: 0, done: [false, false, false],
});

const STEPS = ['制片', '观察', '滴蔗糖', '分离', '滴清水', '复原'];
const STEP_TITLE = ['', '制作临时装片', '低倍镜下观察', '引流法滴蔗糖溶液', '观察质壁分离', '引流法滴清水', '观察质壁分离复原'];

/** 质壁分离与复原：制片 → 低倍镜观察 → 引流法滴蔗糖 → 观察分离 → 引流法滴清水 → 观察复原。 */
export default function Osmosis() {
  const sim = useRef<Sim>(fresh(false, 0));
  const [, setTick] = useState(0);
  const [act, setAct] = useState(true);
  const [cell, setCell] = useState<'live' | 'boiled'>('live');
  const [pending, setPending] = useState<Sol>('s3'); // 选好、准备滴的溶液
  const { tasks, complete } = useTasks('osmosis', [
    '用引流法滴 0.3 g/mL 蔗糖溶液，看到质壁分离',
    '再用引流法滴清水，看到质壁分离复原',
    '换 0.5 g/mL 蔗糖溶液：分离更快，但细胞失水过多死亡，滴清水不能复原',
    '算出练一练里的答案',
  ]);

  const S = sim.current;
  const bump = () => setTick((n) => (n + 1) % 1e6);

  useRaf(act, (dt) => {
    const T = sim.current;
    if (T.mk > 0 && T.mk < 1) { T.mk = Math.min(1, T.mk + dt / 1.6); if (T.mk >= 1) sfx.ding(); }
    T.dripT += dt;
    const n = Math.max(1, Math.round(dt * 200)), h = dt / n; // 分子步长，浓度和体积都稳定
    let moved = 0, died = 0;
    for (let k = 0; k < n; k++) {
      T.t += h;
      // 引流：吸水纸吸的时候，滴在一侧的溶液流过盖玻片下，旧溶液被吸走；只滴不吸时只能慢慢渗
      const d = T.drop;
      if (d) {
        const k1 = 1 - Math.exp(-(T.wick > 0 ? WICK_RATE : SEEP) * h);
        T.cs += (SOL[d].cs - T.cs) * k1;
        T.ck += (SOL[d].ck - T.ck) * k1;
        if (T.wick > 0) {
          T.wick -= h;
          if (T.wick <= 1e-9) { T.wick = 0; T.lastWickEnd = T.t; T.drop = null; }
        }
      }
      const cOut = T.cs + T.ck;
      for (let i = 0; i < N; i++) {
        if (T.dead[i]) { T.deadT[i] += h; continue; } // 死细胞：原生质层失去选择透过性，不再失水也不再吸水
        // KNO₃：活细胞主动吸收 K⁺ 和 NO₃⁻，细胞液浓度慢慢变大，超过外界后细胞又吸水，最后会自动复原
        const sap = SAP * CELLS[i].fac + T.u[i];
        if (T.ck > 0.02 && (sap * 100) / T.V[i] < cOut + 0.03) T.u[i] = Math.min(UMAX, T.u[i] + h * KU * (T.ck / CK_REF));
        const nv = clamp(T.V[i] + KW * (((SAP * CELLS[i].fac + T.u[i]) * 100) / T.V[i] - cOut) * h, VMIN, 100);
        moved = Math.max(moved, Math.abs(nv - T.V[i]));
        T.V[i] = nv;
        // 失水过多：原生质体缩得太小、太久，细胞死亡
        T.stress[i] = nv < DIE_AT ? T.stress[i] + h : Math.max(0, T.stress[i] - h * 0.5);
        if (T.stress[i] > DIE_AFTER) { T.dead[i] = true; T.deadT[i] = 0; T.stress[i] = 0; died++; }
      }
    }
    T.died += died;
    if (died && T.deadAt < 0) { T.deadAt = T.t; T.marks.push([T.t, '死亡', RED]); sfx.fail(); }
    let sum = 0;
    for (let i = 0; i < N; i++) sum += T.V[i];
    T.avg = sum / N;
    const cv = T.V[CENTER];
    T.minV = Math.min(T.minV, cv); // 这一轮引流里原生质体缩到多小
    if (cv <= 92) {
      T.sep = true;
      if (T.sepT < 0 && T.t0sep >= 0) { T.sepT = T.t - T.t0sep; if (T.lastSol === 's3') T.sepT3 = T.sepT; }
    }
    if (cv >= 99.9 && T.sepT >= 0) T.t0sep = -1; // 复原之后，这一轮分离的计时才结束
    if (T.t - T.lastS > T.step) {
      T.lastS = T.t;
      T.hist.push([T.t, T.avg]);
      if (T.hist.length > 480) { T.hist = T.hist.filter((_, i) => i % 2 === 0); T.step *= 2; } // 跑得久了，旧数据隔一个留一个
    }
    // 什么时候可以停掉动画：没有正在滴/吸的溶液，体积不再变，KNO₃ 不再吸收，没有细胞在失水过多的危险区，死细胞的色素不再外渗
    const fading = T.deadT.some((v, i) => T.dead[i] && v < 7);
    const uptake = T.ck > 0.02 && T.u.some((v, i) => !T.dead[i] && ((SAP * CELLS[i].fac + v) * 100) / T.V[i] < T.cs + T.ck + 0.03);
    const danger = T.stress.some((v, i) => !T.dead[i] && v > 0);
    const busy = (T.mk > 0 && T.mk < 1) || T.dripT < 0.5 || T.wick > 0 || T.drop !== null || moved > 1e-3 || fading || uptake || danger;
    T.settled = !busy;
    if (!busy) setAct(false);
    // 任务：真的做到了才给星
    if (!T.dead[CENTER] && !T.done[0] && T.lastSol === 's3' && cv <= 92) { T.done[0] = true; T.s3Sep = true; sfx.ding(); complete(0); }
    if (!T.dead[CENTER] && T.s3Sep && !T.done[1] && T.lastSol === 'water' && cv >= 97) { T.done[1] = true; sfx.pop(); complete(1); }
    if (!T.done[2] && T.died >= N / 2 && T.waterWicks >= 2 && T.t - T.lastWickEnd > 3) { T.done[2] = true; sfx.pop(); complete(2); }
    bump();
  });

  const make = () => {
    const T = sim.current;
    if (T.mk > 0) return;
    sfx.pop();
    T.mk = 0.001;
    setAct(true);
    bump();
  };
  const dropNow = () => {
    const T = sim.current;
    if (T.mk < 1 || T.wick > 0) return;
    sfx.drip();
    T.drop = pending; T.dropT = T.t; T.dripT = 0;
    setAct(true);
    bump();
  };
  const wickNow = () => {
    const T = sim.current;
    if (T.mk < 1 || !T.drop || T.wick > 0) return;
    const d = T.drop;
    sfx.whoosh();
    T.wick = WICK_T; T.wicks++; T.lastSol = d; T.minV = T.V[CENTER];
    if (T.t0sep < 0 && T.V[CENTER] >= 99.9 && d !== 'water') { T.t0sep = T.t; T.sepT = -1; } // 从第一次引流高浓度溶液起计时
    if (T.markSol !== d) { T.markSol = d; T.marks.push([T.t, `滴 ${SOL[d].short}`, SOL[d].mark]); }
    if (d === 'water' && T.died >= N / 2) T.waterWicks++;
    setAct(true);
    bump();
  };
  const changeCell = (v: 'live' | 'boiled') => {
    sfx.pop();
    setCell(v);
    sim.current = fresh(v === 'boiled', 1);
    bump();
  };
  const reset = () => {
    sfx.tap();
    sim.current = fresh(cell === 'boiled', 1);
    bump();
  };

  // —— 派生量 ——
  const cv = S.V[CENTER];
  const dead = S.dead[CENTER];
  const cin = dead ? 0 : ((SAP + S.u[CENTER]) * 100) / cv; // 中央细胞的细胞液浓度（加上主动吸收的 KNO₃）
  const cOut = S.cs + S.ck; // 盖玻片下的外界溶液浓度
  const liquid = liquidColor(S.cs, S.ck);
  const stepNo = S.mk < 1 ? 1 : S.wicks === 0 ? 2 : !S.sep ? 3 : cv >= 97 ? 6 : S.lastSol === 'water' ? 5 : 4;
  const zv = vacuole(cv, proto(cv));
  const tone = clamp((1 / zv.vol - 1) / 2.5, 0, 1);
  const toneName = dead ? '灰白' : tone < 0.2 ? '浅紫' : tone < 0.6 ? '较深' : '很深';
  const cmp = cOut > cin + 0.005 ? '＞' : cOut < cin - 0.005 ? '＜' : '≈';
  const dir = cOut > cin + 0.005 ? (cv <= VMIN + 0.5 ? '已失水到最小' : '细胞失水') : cOut < cin - 0.005 ? (cv >= 99.9 ? '细胞已吸足水' : '细胞吸水') : '水分进出平衡';
  const cmpText = S.mk < 1 ? '盖玻片下是清水，细胞还没有开始观察' : dead ? '死细胞：原生质层失去选择透过性，不再失水或吸水' : `外界溶液 ${fmt(cOut, 2)} g/mL ${cmp} 细胞液 ${fmt(cin, 2)} g/mL → ${dir}`;

  // —— 低倍镜视野 ——
  const field = (
    <g>
      {S.mk < 1 && <circle cx={FIELD.x} cy={FIELD.y} r={FIELD.r} fill="#2B2A31" />}
      <g clipPath="url(#osmosis-field)" opacity={S.mk < 1 ? clamp((S.mk - 0.35) / 0.65, 0, 1) : 1}>
        <rect x={FIELD.x - FIELD.r} y={FIELD.y - FIELD.r} width={FIELD.r * 2} height={FIELD.r * 2} fill={liquid} />
        {CELLS.map((c, i) => <Cell key={i} x={c.x} y={c.y} s={1} V={S.V[i]} dead={S.dead[i]} deadT={S.deadT[i]} liquid={liquid} />)}
      </g>
      <rect x={FIELD.x - CW / 2 - 3} y={FIELD.y - CH / 2 - 3} width={CW + 6} height={CH + 6} rx="5" fill="none" stroke={ORANGE} strokeWidth="1.8" strokeDasharray="5 4" opacity={S.mk >= 1 ? 1 : 0} />
      <circle cx={FIELD.x} cy={FIELD.y} r={FIELD.r} fill="none" stroke={INK} strokeWidth="5" />
      <circle cx={FIELD.x} cy={FIELD.y} r={FIELD.r + 5.5} fill="none" stroke="#9AA3B5" strokeWidth="3" />
      {S.mk === 0 && <text x={FIELD.x} y={FIELD.y + 5} fontSize="15" textAnchor="middle" fill="#fff" fontWeight="700">先制作临时装片</text>}
      <text x="46" y="128" fontSize="12" fill={SUB}>低倍镜视野</text>
      <text x="356" y="420" fontSize="12" textAnchor="end" fill={SUB}>物镜 10×</text>
      <text x={FIELD.x} y="446" fontSize="12" textAnchor="middle" fill={SUB}>各细胞的细胞液浓度略有差别，所以分离有先后、快慢不同</text>
    </g>
  );

  // —— 引流法示意（俯视）：滴管在盖玻片一侧，吸水纸在另一侧，溶液从一侧流向另一侧 ——
  const wp = S.wick > 0 ? 1 - S.wick / WICK_T : 0; // 这次引流进行到哪儿了
  const paper = S.wick > 0 ? wp : S.drop ? 0 : S.wicks > 0 ? 1 : 0; // 吸水纸打湿了多少
  const dropC = S.drop ? liquidColor(SOL[S.drop].cs, SOL[S.drop].ck) : liquid;
  const drip = clamp(S.dripT / 0.35, 0, 1);
  const statusA = S.mk < 1 ? (S.mk === 0 ? '装片还没做：先在载玻片上滴清水、放表皮、盖盖玻片' : '正在制作临时装片…')
    : S.wick > 0 ? `吸水纸正在吸（还剩 ${fmt(S.wick, 1)} s），已换掉约 ${Math.round((1 - Math.exp(-WICK_RATE * (WICK_T - S.wick))) * 100)}% 的旧溶液`
      : S.drop ? `已滴 ${SOL[S.drop].name}，还没吸：溶液换不过来`
        : S.wicks > 0 ? `已引流 ${S.wicks} 次，盖玻片下浓度 ${fmt(cOut, 2)} g/mL` : '引流法：每吸 1.2 s 换掉约 60% 的旧溶液';
  const cardA = (
    <g>
      <rect x="414" y="8" width="396" height="136" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="424" y="26" fontSize="12" fontWeight="700">引流法（俯视）：盖玻片一侧滴溶液，另一侧用吸水纸吸</text>
      <rect x="452" y="58" width="326" height="44" rx="3" fill="#DCEFFB" stroke={INK} strokeWidth="2" />
      <ellipse cx="615" cy="80" rx={S.mk > 0 ? 46 : 12} ry={S.mk > 0 ? 13 : 5} fill={liquid} stroke="#9CC3EE" strokeWidth="1" />
      <rect x="514" y="65" width="202" height="30" fill={liquid} />
      {S.wick > 0 && <rect x="514" y="65" width={202 * wp} fill={dropC} />}
      <rect x="572" y="76" width="86" height="8" rx="2" fill="#B58AD6" stroke="#6B3FA0" strokeWidth="1" opacity={clamp(S.mk * 3, 0, 1)} />
      <rect x="512" y={63 - 7 * (1 - S.mk)} width="206" height="34" rx="2" fill="#fff" fillOpacity="0.22" stroke={INK} strokeWidth="1.8" opacity={0.35 + 0.65 * S.mk} />
      <path d="M530 90H704" stroke={BLUE} strokeWidth="2.5" strokeDasharray="7 5" strokeDashoffset={S.wick > 0 ? -S.t * 60 : 0} fill="none" opacity={S.wick > 0 ? 1 : 0.3} />
      <path d="M712 90l-9 -5v10z" fill={BLUE} opacity={S.wick > 0 ? 1 : 0.3} />
      {S.drop && <ellipse cx="513" cy="81" rx={(4 + 4 * drip) * (1 - wp)} ry={8 + 4 * drip} fill={dropC} stroke={INK} strokeWidth="1.2" />}
      {S.drop && S.dripT < 0.35 && <circle cx="513" cy={79 + 2 * drip} r={2 + 2.5 * drip} fill={dropC} stroke={INK} strokeWidth="1" />}
      <g transform="translate(513 80) rotate(-58)">
        <path d="M-3.5 -46V-9L0 0L3.5 -9V-46Z" fill="#fff" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M-2 -30V-10L0 -3L2 -10V-30Z" fill={dropC} />
        <ellipse cx="0" cy="-54" rx="7.5" ry="10" fill={ORANGE} stroke={INK} strokeWidth="1.8" />
      </g>
      <rect x="719" y="59" width="30" height="42" fill="#fff" stroke={INK} strokeWidth="1.8" />
      {paper > 0 && <rect x="719.9" y="59.9" width={29.2 * paper} height="40.2" fill="#BFE0F7" />}
      {Array.from({ length: 5 }, (_, i) => <path key={i} d={`M${724 + i * 6} 61V99`} stroke={INK} strokeOpacity="0.25" strokeWidth="1" />)}
      <text x="424" y="47" fontSize="11" fill={SUB}>滴管</text>
      <text x="456" y="118" fontSize="11" fill={SUB}>载玻片</text>
      <text x="615" y="118" fontSize="11" textAnchor="middle" fill={SUB}>盖玻片（下面是洋葱外表皮）</text>
      <text x="738" y="118" fontSize="11" textAnchor="middle" fill={SUB}>吸水纸</text>
      <text x="424" y="136" fontSize="12" fontWeight="700" fill={S.drop && S.wick <= 0 && S.drop !== 'water' ? RED : INK}>{statusA}</text>
    </g>
  );

  // —— 中央细胞的放大图：标出细胞壁、原生质层、液泡、细胞核，以及细胞壁和原生质层之间的间隙 ——
  const ZX = 426, ZY = 196, zs = ZOOM;
  const zcx = ZX + (CW * zs) / 2, zcy = ZY + (CH * zs) / 2;
  const zp = proto(cv);
  const zpw = zp.w * zs, zph = zp.h * zs, zpr = zp.r * zs, zvw = zv.w * zs, zvh = zv.h * zs, zvr = zv.r * zs;
  const zdy = zph * 0.3, gapY = (IH * zs - zph) / 2, hasGap = gapY >= 2.5;
  const ptWall = { x: ZX + CW * zs - (WALL * zs) / 2, y: ZY + 9 };
  const ptProto = { x: zcx + edgeX(zpw / 2, zph / 2, zpr, -zph * 0.3), y: zcy - zph * 0.3 };
  const ptVac = { x: zcx + edgeX(zvw / 2, zvh / 2, zvr, -zvh * 0.1), y: zcy - zvh * 0.1 };
  const ptNuc = { x: zcx + edgeX(zpw / 2, zph / 2, zpr, zdy) - 7 * zs, y: zcy + zdy };
  const ptGap = { x: zcx + zpw / 2 - zpr * 0.3, y: ZY + (CH - WALL) * zs - gapY / 2 };
  const LAB: [string, { x: number; y: number } | null, string][] = [
    ['细胞壁（全透性）', ptWall, '#5E7A34'],
    [dead ? '原生质层（已无选择透过性）' : '原生质层（选择透过性）', ptProto, INK],
    [dead ? '液泡（色素已外渗）' : '液泡（紫色细胞液）', ptVac, '#6B3FA0'],
    ['细胞核', ptNuc, '#8A5A36'],
    [hasGap ? '间隙里是外界溶液' : '细胞壁与原生质层紧贴', hasGap ? ptGap : null, BLUE],
  ];
  const cardB = (
    <g>
      <rect x="414" y="152" width="396" height="150" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="424" y="170" fontSize="12" fontWeight="700">中央细胞（橙色虚线框）的放大图</text>
      <Cell x={ZX} y={ZY} s={zs} V={cv} dead={dead} deadT={S.deadT[CENTER]} liquid={liquid} />
      {LAB.map(([t, p, c], i) => {
        const ly = 204 + i * 18;
        return (
          <g key={t}>
            {p && <path d={`M${p.x.toFixed(1)} ${p.y.toFixed(1)}L658 ${ly - 4}`} stroke={c} strokeWidth="1" fill="none" />}
            {p && <circle cx={p.x} cy={p.y} r="2.2" fill={c} />}
            <text x="662" y={ly} fontSize="12" fontWeight={i === 1 || i === 4 ? 700 : 500} fill={c}>{t}</text>
          </g>
        );
      })}
      {dead
        ? <text x="426" y="294" fontSize="12" fill={RED} fontWeight="700">死细胞：原生质层失去选择透过性，体积不再变化</text>
        : <text x="426" y="294" fontSize="12">细胞液 <tspan fontFamily="var(--num)" fontWeight="700">{fmt(cin, 2)}</tspan> g/mL　原生质体体积 <tspan fontFamily="var(--num)" fontWeight="700">{fmt(cv, 0)}</tspan>　液泡 <tspan fontFamily="var(--num)" fontWeight="700">{fmt(zv.vol * 100, 0)}</tspan></text>}
    </g>
  );

  // —— 原生质体平均体积随时间变化的曲线 ——
  const C0 = { x: 452, y: 350, w: 346, h: 78 }; // 绘图区
  const t1 = Math.max(60, Math.ceil(S.t / 10) * 10);
  const gx = (t: number) => C0.x + (t / t1) * C0.w;
  const gy = (v: number) => C0.y + C0.h - (clamp(v, 0, 120) / 120) * C0.h;
  const curve = S.hist.map(([t, v], i) => `${i ? 'L' : 'M'}${gx(t).toFixed(1)} ${gy(v).toFixed(1)}`).join('') + `L${gx(S.t).toFixed(1)} ${gy(S.avg).toFixed(1)}`;
  let lastX = -1e9;
  const marks = S.marks.filter((m) => m[0] <= t1).map(([t, txt, c]) => {
    const x = gx(t), w = txt.length * 7 + 8, cx = clamp(x, C0.x + w / 2, C0.x + C0.w - w / 2);
    const show = cx - w / 2 >= lastX + 3; // 离上一个标注太近就只画虚线
    if (show) lastX = cx + w / 2;
    return { x, cx, txt, c, show };
  });
  const cardC = (
    <g>
      <rect x="414" y="310" width="396" height="142" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="424" y="327" fontSize="12" fontWeight="700">原生质体平均体积随时间变化</text>
      <path d="M640 323h16" stroke={SUB} strokeWidth="1.5" strokeDasharray="4 3" />
      <text x="660" y="327" fontSize="11" fill={SUB}>100 不分离</text>
      <path d="M722 323h16" stroke={RED} strokeWidth="1.5" strokeDasharray="4 3" />
      <text x="742" y="327" fontSize="11" fill={RED}>48 死亡线</text>
      {marks.map((m, i) => (
        <g key={i}>
          <path d={`M${m.x.toFixed(1)} 347V${C0.y + C0.h}`} stroke={m.c} strokeWidth="1.2" strokeDasharray="3 3" />
          {m.show && <text x={m.cx} y="343" fontSize="11" textAnchor="middle" fill={m.c} fontWeight="700">{m.txt}</text>}
        </g>
      ))}
      <path d={`M${C0.x} ${C0.y}V${C0.y + C0.h}H${C0.x + C0.w}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 50, 100].map((v) => <text key={v} x={C0.x - 5} y={gy(v) + 4} fontSize="11" textAnchor="end" fill={SUB}>{v}</text>)}
      <path d={`M${C0.x} ${gy(100)}H${C0.x + C0.w}`} stroke={SUB} strokeWidth="1.2" strokeDasharray="4 3" />
      <path d={`M${C0.x} ${gy(DIE_AT)}H${C0.x + C0.w}`} stroke={RED} strokeWidth="1.2" strokeDasharray="4 3" />
      <path d={curve} fill="none" stroke={VIOLET} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {[0, 1, 2, 3, 4].map((i) => <text key={i} x={gx((t1 * i) / 4)} y={C0.y + C0.h + 14} fontSize="11" textAnchor={i === 4 ? 'end' : i === 0 ? 'start' : 'middle'} fill={SUB}>{i === 4 ? `${fmt(t1, 0)} s` : fmt((t1 * i) / 4, 0)}</text>)}
    </g>
  );

  // —— 实验步骤 ——
  const stepCard = (
    <g>
      <rect x="10" y="8" width="390" height="90" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="22" y="30" fontSize="14" fontWeight="900">步骤 {stepNo}/6</text>
      <text x="98" y="30" fontSize="14" fontWeight="700" fill={BLUE}>{STEP_TITLE[stepNo]}</text>
      {STEPS.map((t, i) => {
        const on = i + 1 === stepNo, past = i + 1 < stepNo;
        return (
          <g key={t}>
            <rect x={16 + i * 64} y="42" width="58" height="24" rx="4" fill={on ? YELLOW : past ? '#DDF3E8' : '#F4F1EA'} stroke={on ? INK : past ? GREEN : '#C9C6D0'} strokeWidth={on ? 2.5 : 1.5} />
            <text x={45 + i * 64} y="58" fontSize="11" textAnchor="middle" fontWeight={on ? 700 : 500} fill={past ? GREEN : INK}>{i + 1} {t}</text>
          </g>
        );
      })}
      <text x="22" y="88" fontSize="12" fill={dead ? RED : INK} fontWeight={dead ? 700 : 500}>{cmpText}</text>
    </g>
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="洋葱表皮细胞的质壁分离与复原实验">
      <defs><clipPath id="osmosis-field"><circle cx={FIELD.x} cy={FIELD.y} r={FIELD.r - 2.5} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {stepCard}
      {field}
      {cardA}
      {cardB}
      {cardC}
    </svg>
  );

  // —— 讲解：随每一步、每个状态变化，用画面上的实时数字说明正在发生什么、为什么 ——
  const talk = (): { text: ReactNode; mood: Mood } => {
    const kno = S.ck > 0.02; // 盖玻片下有 KNO₃
    const wickPct = Math.round((1 - Math.exp(-WICK_RATE * (WICK_T - S.wick))) * 100);
    const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
    if (S.mk === 0) return { mood: 'happy', text: <>实验从一张<b>临时装片</b>开始：在洁净的载玻片中央滴一滴清水，用镊子撕取洋葱鳞片叶的<b>外表皮</b>（不要带叶肉），在水滴中展平，盖上盖玻片。点下方的黄色按钮。</> };
    if (S.mk < 1) return { mood: 'think', text: <>正在制片：把外表皮展平在清水里，再盖上盖玻片。注意不要有气泡，否则会影响观察。</> };
    if (cell === 'boiled') return { mood: 'think', text: <>这是<b>煮熟的</b>洋葱表皮：细胞已经死了，原生质层失去选择透过性，花青素外渗，液泡变成灰白色。{S.wicks === 0 ? '选一种溶液滴进去试试，它会不会质壁分离？' : <>已经引流 {S.wicks} 次，盖玻片下浓度 {fmt(cOut, 2)} g/mL，原生质体体积仍是 <b>{fmt(cv, 0)}</b>——<b>不发生质壁分离</b>。这组对照说明：质壁分离需要活细胞。</>}</> };
    if (S.wicks === 0 && !S.drop) return { mood: 'happy', text: <>装片做好了。在<b>低倍镜</b>下观察：细胞像砖墙一样排列，<b>紫色的大液泡占满细胞</b>，原生质层紧贴细胞壁，原生质体体积 100%。此时盖玻片下是清水（0 g/mL），细胞液浓度约 <b>{fmt(cin, 2)} g/mL</b>。选一种溶液，用引流法滴进去。</> };
    if (S.wick > 0) return { mood: 'think', text: <>吸水纸正在吸（还剩 {fmt(S.wick, 1)} s）：溶液从滴管一侧流向吸水纸一侧，盖玻片下的旧溶液被换掉约 {wickPct}%。现在盖玻片下浓度 {fmt(cOut, 2)} g/mL。</> };
    if (S.drop) {
      if (S.drop === 'water') return { mood: 'think', text: <>清水滴在盖玻片一侧了，但还没有用吸水纸吸。盖玻片下还是清水，细胞不会发生质壁分离。点「另一侧用吸水纸吸」把清水引过去。</> };
      const dt = S.t - S.dropT;
      return { mood: dt > 3 && cOut < SAP * 0.8 ? 'oops' : 'think', text: <>只滴不吸：{SOL[S.drop].name}还停在盖玻片边上，只能靠扩散慢慢渗进盖玻片下。{dt > 3 ? <>已经过去 {fmt(dt, 0)} s，盖玻片下浓度才升到 {fmt(cOut, 2)} g/mL，{cOut < SAP ? '仍低于' : '才接近'}细胞液浓度 {fmt(cin, 2)} g/mL，{cv > 97 ? '看不出质壁分离' : '细胞才开始失水'}。</> : null}<b>要从另一侧用吸水纸把旧溶液吸走</b>，新溶液才会流过盖玻片下。</> };
    }
    if (allDone && S.settled && cv >= 97) return { mood: 'wow', text: <>总结：只有<b>活的、有大液泡的成熟植物细胞</b>才能发生质壁分离。<b>外因</b>：外界溶液浓度 ＞ 细胞液浓度，细胞失水；<b>内因</b>：原生质层的伸缩性 ＞ 细胞壁的伸缩性。滴清水能复原，说明细胞是活的。</> };
    // KNO₃：没有滴清水，细胞自己复原
    if (S.lastSol === 'kno3' && S.u[CENTER] > 0.02 && cv > S.minV + 1.5) {
      const why = <>KNO₃ 溶液里的 K⁺ 和 NO₃⁻ 被细胞<b>主动吸收</b>进细胞液，细胞液浓度升到 {fmt(cin, 2)} g/mL，{cmp === '＜' ? '超过了' : '接近并超过'}外界的 {fmt(cOut, 2)} g/mL，细胞又吸水。<b>蔗糖分子不能被细胞吸收</b>，所以蔗糖溶液里不会自动复原。</>;
      return cv >= 97
        ? { mood: 'wow', text: <>自动复原了！没有滴清水，细胞自己恢复原状（原生质体体积 {fmt(cv, 0)}%）。{why}</> }
        : { mood: 'think', text: <>奇怪吗？没有滴清水，原生质体却从 {fmt(S.minV, 0)}% 涨到了 {fmt(cv, 0)}%。{why}</> };
    }
    if (cv >= 97) {
      if (S.sep && S.lastSol === 'water') return { mood: 'wow', text: <>质壁分离复原：原生质体回到 <b>{fmt(cv, 0)}%</b>，原生质层重新紧贴细胞壁，液泡又占满细胞。<b>内因</b>：原生质层的伸缩性比细胞壁大；<b>外因</b>：外界溶液浓度大于细胞液浓度。还可以换 0.5 g/mL 蔗糖或 KNO₃ 溶液试试。{S.died > 0 ? `（不过有 ${S.died}/${N} 个细胞已经失水过多死亡，这部分没有复原。）` : ''}</> };
      if (S.lastSol === 'water') return { mood: 'think', text: <>清水：外界 0 g/mL ＜ 细胞液 {fmt(cin, 2)} g/mL，细胞已经吸足了水，原生质层紧贴细胞壁，体积保持 100%，不会发生质壁分离。</> };
      const name = S.lastSol ? SOL[S.lastSol].name : '清水';
      if (cOut < cin - 0.005) return { mood: 'think', text: <>引流完成：盖玻片下是 {name}，浓度 {fmt(cOut, 2)} g/mL ＜ 细胞液 {fmt(cin, 2)} g/mL，细胞不会失水，不会发生质壁分离。{S.u[CENTER] > 0.02 ? '这是因为细胞刚才主动吸收了 K⁺ 和 NO₃⁻，细胞液变浓了。' : '引流一次只换掉约 60% 的旧溶液，再引流一次试试。'}</> };
      return { mood: 'think', text: <>引流完成：盖玻片下是 {name}，浓度 {fmt(cOut, 2)} g/mL ＞ 细胞液 {fmt(cin, 2)} g/mL，细胞开始失水。{kno ? 'KNO₃ 溶液的浓度按与它渗透压相等的蔗糖溶液浓度来记（0.40 g/mL）。' : ''}</> };
    }
    if (cv > 92) return { mood: 'think', text: <>细胞正在失水：外界 {fmt(cOut, 2)} g/mL {cmp} 细胞液 {fmt(cin, 2)} g/mL，原生质体体积 {fmt(cv, 0)}%。看放大图：<b>角隅处先分开</b>，原生质层的边角先变圆，细胞壁几乎不动。{kno ? 'KNO₃ 溶液的浓度按与它渗透压相等的蔗糖溶液浓度来记（0.40 g/mL）。' : ''}</> };
    if (dead) {
      return S.lastSol === 'water'
        ? { mood: 'oops', text: <>滴清水也救不回来：{S.died}/{N} 个细胞已经死亡，原生质体停在 {fmt(cv, 0)}% 不再变化。死细胞的原生质层没有选择透过性，水分子进出不再受控制——这说明<b>质壁分离复原必须是活细胞</b>。做质壁分离实验要用适宜浓度的溶液（0.3 g/mL 蔗糖）。</> }
        : { mood: 'oops', text: <>细胞失水过多：原生质体缩到 {fmt(cv, 0)}%，低于 {DIE_AT}% 并持续了 {DIE_AFTER} s，<b>{S.died}/{N} 个细胞已经死亡</b>（原生质层失去选择透过性，花青素外渗）。现在用引流法滴清水试试——它们还能复原吗？</> };
    }
    const diedNote = S.died > 0 ? <>（另有 {S.died}/{N} 个细胞失水过多已经死亡，不会再复原。）</> : null; // 中央细胞还活着，但别的细胞已经死了
    if (S.lastSol === 'water') return { mood: 'think', text: <>引流清水：外界浓度降到 {fmt(cOut, 2)} g/mL ＜ 细胞液 {fmt(cin, 2)} g/mL，细胞吸水，原生质体从 {fmt(S.minV, 0)}% 恢复到 {fmt(cv, 0)}%，液泡变大、颜色变浅。{diedNote}</> };
    if (S.lastSol === 's5') return { mood: cv < DIE_AT + 4 ? 'oops' : 'wow', text: <>0.5 g/mL 蔗糖：外界 {fmt(cOut, 2)} g/mL {cmp} 细胞液 {fmt(cin, 2)} g/mL，{cmp === '≈' ? '水分进出达到平衡' : '细胞失水'}，原生质体只有 <b>{fmt(cv, 0)}%</b>，液泡很小、颜色{toneName}，从开始引流到明显分离只用了 {fmt(S.sepT, 1)} s{S.sepT3 > 0 ? `（0.3 g/mL 用了 ${fmt(S.sepT3, 1)} s）` : ''}，比 0.3 g/mL 快得多。但太浓了：体积低于 {DIE_AT}% 持续 {DIE_AFTER} s，细胞就会失水过多而死亡。{diedNote}</> };
    return { mood: 'wow', text: <>质壁分离：外界 {fmt(cOut, 2)} g/mL {cmp} 细胞液 {fmt(cin, 2)} g/mL，{cmp === '≈' ? '水分进出达到平衡' : '细胞失水'}，原生质体体积 <b>{fmt(cv, 0)}%</b>，液泡变小、颜色变深，细胞壁和原生质层之间充满外界溶液。看放大图：细胞壁几乎没变，<b>收缩的是原生质层</b>。{S.sepT >= 0 && S.lastSol === 's3' ? `从开始引流到明显分离用了 ${fmt(S.sepT, 1)} s。` : ''}{S.settled && S.lastSol === 's3' ? `引流 ${S.wicks} 次后浓度是 ${fmt(cOut, 2)} g/mL，还不到 0.30，所以体积停在 ${fmt(cv, 0)}% 左右；再多引流几次会更接近 67%。` : ''}{diedNote}</> };
  };
  const say = talk();

  const items: [string, ReactNode][] = [
    [S.ck > 0.02 ? '外界溶液浓度（等效）' : '外界溶液浓度', `${fmt(cOut, 2)} g/mL`],
    ['细胞液浓度', dead ? '—' : `${fmt(cin, 2)} g/mL`],
    ['原生质体相对体积', `${fmt(cv, 1)}%`],
    ['液泡颜色', <span key="tone"><i style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 3, marginRight: 6, verticalAlign: 'middle', border: `2px solid ${INK}`, background: vacColor(zv.vol, dead ? clamp(S.deadT[CENTER] / 6, 0, 1) : 0) }} />{toneName}</span>],
    ['已引流次数', `${S.wicks} 次`],
    ['细胞状态', cell === 'boiled' ? '死·煮熟' : dead ? '死·失水过多' : '活'],
  ];

  return (
    <ItemShell
      id="osmosis"
      stage={stage}
      tasks={tasks}
      mood={say.mood}
      say={say.text}
      controls={
        <>
          {S.mk < 1 ? (
            <button type="button" className="btn sm sun" onClick={make} disabled={S.mk > 0}>{S.mk > 0 ? '正在制片…' : '制作临时装片'}</button>
          ) : (
            <>
              <button type="button" className={`btn sm ${S.drop ? '' : 'sun'}`} onClick={dropNow} disabled={S.wick > 0}>在一侧滴{SOL[pending].short}</button>
              <button type="button" className={`btn sm ${S.drop && S.wick <= 0 ? 'sun' : ''}`} onClick={wickNow} disabled={!S.drop || S.wick > 0}>{S.wick > 0 ? `吸水纸吸… ${fmt(S.wick, 1)} s` : '另一侧用吸水纸吸'}</button>
              <button type="button" className="btn sm ghost" onClick={reset}>换一张装片</button>
            </>
          )}
          <Seg value={pending} onChange={(v) => { sfx.tap(); setPending(v); }} options={solOptions} />
          <Seg value={cell} onChange={changeCell} options={[['live', '活细胞'], ['boiled', '煮熟的细胞']]} />
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="把同一洋葱鳞片叶外表皮分别放入 0.15、0.20、0.25、0.30 g/mL 的蔗糖溶液中，只有在 0.25 和 0.30 g/mL 中观察到质壁分离。（1）这种细胞的细胞液浓度介于哪两个数值之间？（2）若细胞液浓度恰为 0.20 g/mL，把细胞放入 0.30 g/mL 蔗糖溶液中直到水分进出平衡，原生质体的体积是原来的百分之几？"
          fields={[{ label: '（1）下限', answer: 0.2, unit: 'g/mL' }, { label: '（1）上限', answer: 0.25, unit: 'g/mL' }, { label: '（2）体积', answer: 66.7, unit: '%' }]}
          hint="0.20 g/mL 中不分离，说明细胞液浓度不低于 0.20 g/mL；0.25 g/mL 中分离，说明细胞液浓度低于 0.25 g/mL。平衡时细胞液浓度等于外界浓度，细胞液里溶质的量不变，体积与浓度成反比。"
          solution={<p>（1）0.20 g/mL 中不发生质壁分离，说明细胞液浓度 ≥ 0.20 g/mL；0.25 g/mL 中发生质壁分离，说明细胞液浓度 ＜ 0.25 g/mL。所以介于 0.20 和 0.25 g/mL 之间。（2）水分进出平衡时，细胞液浓度等于外界浓度 0.30 g/mL。细胞液里溶质的量不变，体积与浓度成反比：V = 0.20 ÷ 0.30 × 100% ≈ 66.7%。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
