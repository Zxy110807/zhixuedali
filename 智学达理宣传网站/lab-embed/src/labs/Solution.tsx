import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
const PAPER = '#FFFDF8', WATER = '#BFE6FF', SOLN = '#DDF1FF', GLASS = '#EAF6FF';
const S = 14;            // 主画面比例：1 cm = 14 px
const D_EYE = 10;        // 眼睛到瓶颈轴线的水平距离 (cm)
const BETA = 2.5e-4;     // 水的体膨胀系数 (1/°C)，20~40 °C 的平均值
const SHAKE_DROP = 0.6;  // 摇匀后液面下降对应的体积 (mL)
const WASH_V = 15;       // 每次洗涤用的蒸馏水 (mL)
const SPILL = 0.02;      // 不用玻璃棒直接倾倒，洒出 2% 的溶液
const RESIDUE = 0.03;    // 转移后烧杯和玻璃棒上残留 3% 的溶质；每洗一次只剩 1/10
const MARK = 44;         // 刻度线到瓶口的距离 (px)
const BENCH = 424, FX = 430, BX = 270, EYE_X = FX - D_EYE * S;
const halo = { paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4, strokeLinejoin: 'round' } as const;

type SizeKey = '100' | '250' | '500';
/** 容量瓶在画面上的尺寸：瓶身半宽 B、瓶颈内半宽 N、全高 Hf（px），规格 V（mL）。 */
const FLASK: Record<SizeKey, { B: number; N: number; Hf: number; V: number }> = {
  100: { B: 34, N: 7, Hf: 196, V: 100 },
  250: { B: 44, N: 9, Hf: 236, V: 250 },
  500: { B: 55, N: 11, Hf: 272, V: 500 },
};
const RECIPES = {
  na2co3: { name: 'Na₂CO₃', M: 106, c: 0.4, need: 250, flask: 250, dH: -26.7, look: '白色粉末' },
  naoh: { name: 'NaOH', M: 40, c: 0.5, need: 100, flask: 100, dH: -44.5, look: '白色固体' },
  nacl: { name: 'NaCl', M: 58.5, c: 0.1, need: 480, flask: 500, dH: 3.9, look: '白色晶体' },
} as const;
type RecipeKey = keyof typeof RECIPES;
type Recipe = (typeof RECIPES)[RecipeKey];
const sizeOf = (v: number) => String(v) as SizeKey;
const recipeOptions = (Object.keys(RECIPES) as RecipeKey[]).map((k) => [k, `${RECIPES[k].name} ${RECIPES[k].need} mL ${RECIPES[k].c} mol/L`] as [RecipeKey, string]);
const sizeOptions: [SizeKey, string][] = [['100', '100 mL'], ['250', '250 mL'], ['500', '500 mL']];
const STEPS = ['准备', '计算', '称量', '溶解', '转移', '洗涤', '定容', '摇匀', '装瓶'];

const rCm = (g: { N: number }) => g.N / S;                          // 瓶颈内半径 (cm)
const area = (g: { N: number }) => Math.PI * rCm(g) ** 2;           // 瓶颈横截面积 (cm²)
const bodyH = (g: { B: number }) => 2 * g.B + 8;                    // 瓶身高度 (px)
const neckLen = (g: { B: number; N: number; Hf: number }) => (g.Hf - MARK - bodyH(g)) / S; // 刻度线以下的瓶颈长度 (cm)
const neckV = (g: { B: number; N: number; Hf: number; V: number }) => area(g) * neckLen(g); // 刻度线以下的瓶颈容积 (mL)
/** 眼睛比刻度线高 e cm（俯视为正）时，实际体积与刻度线的差 (mL)：俯视时实际液面在刻度线以下，差为负。 */
const eyeDV = (g: { N: number }, e: number) => (-Math.PI * rCm(g) ** 3 * e) / (D_EYE - rCm(g));
/** 瓶内液体体积 v (mL) 对应的液面高度：瓶身里按 0.55 次方近似（球形），瓶颈里按圆柱算。返回局部坐标的 y（向上为负）。 */
function levelY(g: { B: number; N: number; Hf: number; V: number }, v: number) {
  const vnb = g.V - neckV(g);
  if (v <= vnb) return -bodyH(g) * Math.pow(clamp(v / vnb, 0, 1), 0.55);
  return -bodyH(g) - ((v - vnb) / area(g)) * S;
}
const flaskPath = (g: { B: number; N: number; Hf: number }) => {
  const nb = -bodyH(g);
  return `M${-g.N} ${-g.Hf}V${nb}C${-g.N} ${nb + 14} ${-g.B} ${nb + 18} ${-g.B} ${-g.B}A${g.B} ${g.B} 0 0 0 ${g.B} ${-g.B}C${g.B} ${nb + 18} ${g.N} ${nb + 14} ${g.N} ${nb}V${-g.Hf}`;
};
/** 托盘天平的砝码盒：找出总质量不超过 m、且余数（游码）不超过 5 g 的最大组合。 */
const WEIGHTS = [100, 50, 20, 20, 10, 5];
function weigh(m: number) {
  let best = 0, bestK = 0;
  for (let k = 0; k < 64; k++) {
    let s = 0;
    for (let i = 0; i < 6; i++) if ((k >> i) & 1) s += WEIGHTS[i];
    if (s <= m + 1e-9 && s > best) { best = s; bestK = k; }
  }
  return { ws: WEIGHTS.filter((_, i) => (bestK >> i) & 1), rider: Math.round((m - best) * 10) / 10 };
}

type Wet = 'dry' | 'water' | 'rinse';
type Bal = 'tray' | 'analytic';
type Verdict = 'high' | 'low' | 'none';
type Run = {
  step: number; size: SizeKey; leak: boolean; wet: Wet; calcV: 'need' | 'flask';
  bal: Bal; m: number; dissolved: boolean; cooled: boolean;
  mode: 'rod' | 'direct'; moved: boolean; washes: number;
  water: number; eye: number; tool: 'pour' | 'dropper'; fixed: boolean; over: number; sucked: boolean;
  shaken: boolean; rewater: boolean; bottled: boolean;
};
type Fresh = { key: string; op: string; sum: string; why: string; verdict: Verdict; stu: boolean };
type Entry = Fresh & { guess: Verdict | null; ok: boolean; tries: number };
type Anim = { kind: 'leak' | 'stir' | 'cool' | 'move' | 'wash' | 'shake' | 'bottle' | 'drop'; t: number; dur: number };

const fresh = (R: Recipe): Run => ({
  step: 0, size: '100', leak: false, wet: 'dry', calcV: R.need === R.flask ? 'flask' : 'need',
  bal: 'tray', m: 0, dissolved: false, cooled: false, mode: 'rod', moved: false, washes: 0,
  water: 0, eye: 0, tool: 'pour', fixed: false, over: 0, sucked: false, shaken: false, rewater: false, bottled: false,
});

/** 由当前操作状态算出所有量：c = n/V，误差只看 n 和 V。 */
function model(run: Run, R: Recipe) {
  const g = FLASK[run.size], Vf = g.V;
  const Vc = run.calcV === 'flask' ? Vf : R.need;                 // 计算时代入的体积 (mL)
  const mCalc = (R.c * Vc * R.M) / 1000;                          // 按代入的体积算出的质量 (g)
  const n0 = run.m / R.M;                                         // 称取的溶质 (mol)
  const spill = run.moved && run.mode === 'direct' ? SPILL : 0;
  const resid = run.moved ? RESIDUE * Math.pow(0.1, run.washes) : 0;
  const n = n0 * (1 - spill) * (1 - resid) * (1 - (run.sucked ? run.over / Vf : 0)) + (run.wet === 'rinse' ? R.c / 1000 : 0);
  const vd = Math.min(0.3 * Vf, 60);                              // 溶解时加的蒸馏水 (mL)
  const dT = run.dissolved ? (-n0 * R.dH * 1000) / ((vd + run.m) * 4.18) : 0; // 溶解后温度升高多少 (°C)
  const warm = run.moved && !run.cooled ? (dT * (vd + run.m)) / Vf : 0;       // 定容时溶液比室温高多少 (°C)
  const V = run.water * (1 - BETA * Math.max(0, warm)) + (run.rewater ? SHAKE_DROP : 0); // 室温下溶液的实际体积 (mL)
  const c = n / (V / 1000);
  return { g, Vf, Vc, mCalc, n0, n, vd, dT, T1: 20 + dT, warm, V, c, err: (c - R.c) / R.c, vstart: vd + WASH_V * run.washes };
}
type Model = ReturnType<typeof model>;

/** 这一轮操作里已经出现的所有「会影响结果」的做法。 */
function derive(run: Run, R: Recipe, M: Model): Fresh[] {
  const { Vf } = M, out: Fresh[] = [];
  const add = (key: string, op: string, sum: string, why: string, verdict: Verdict, stu: boolean) => out.push({ key, op, sum, why, verdict, stu });
  if (run.size !== sizeOf(R.flask)) {
    if (run.calcV === 'flask') add('size', `容量瓶规格选错（${R.need}→${Vf} mL）`, 'n、V 同比例变化 → c 不变', '配出的体积不是题目要求的', 'none', true);
    else add('size', `容量瓶规格选错（${R.need}→${Vf} mL）`, Vf > R.need ? 'V 偏大 → c 偏低' : 'V 偏小 → c 偏高', '按题目体积称量，容量瓶却对不上', Vf > R.need ? 'low' : 'high', true);
  }
  if (run.wet === 'water') add('wet', '容量瓶里原有少量蒸馏水', 'n、V 都不变 → 无影响', '蒸馏水是溶剂，定容后 V 不变', 'none', false);
  if (run.wet === 'rinse') add('wet', '用待配溶液润洗了容量瓶', 'n 偏大 → c 偏高', '瓶壁上的溶液多带了溶质', 'high', true);
  if (run.size === sizeOf(R.flask) && run.calcV === 'need') add('calcV', `按 ${R.need} mL 计算（应按 ${Vf} mL）`, 'n 偏小 → c 偏低', `容量瓶是 ${Vf} mL，应按 ${Vf} mL 算`, 'low', true);
  if (run.step > 2) {
    const d = run.m - M.mCalc, dp = run.bal === 'tray' ? 1 : 3;
    const rounding = run.bal === 'tray' && Math.abs(M.mCalc * 10 - Math.round(M.mCalc * 10)) > 0.01 && Math.abs(run.m - Math.round(M.mCalc * 10) / 10) < 0.05;
    if (rounding) add('mass', `托盘天平只称到 ${fmt(run.m, 1)} g`, 'n 偏小 → c 偏低', `托盘天平精确到 0.1 g，称不准 ${fmt(M.mCalc, 3)} g`, 'low', false);
    else if (Math.abs(d) > (run.bal === 'tray' ? 0.05 : 0.0005)) add('mass', d > 0 ? `称量偏多（多 ${fmt(d, dp)} g）` : `称量偏少（少 ${fmt(-d, dp)} g）`, d > 0 ? 'n 偏大 → c 偏高' : 'n 偏小 → c 偏低', d > 0 ? '多称的溶质使 n 偏大' : '少称的溶质使 n 偏小', d > 0 ? 'high' : 'low', true);
  }
  if (run.step > 3 && !run.cooled && M.warm > 0.5) add('cool', '溶解后没有冷却到室温', 'V 偏小 → c 偏高', '溶液偏热，冷却后体积缩小', 'high', true);
  if (run.step > 4 && run.mode === 'direct') add('pour', '转移时没有用玻璃棒引流', 'n 偏小 → c 偏低', '溶液洒在瓶外，n 偏小', 'low', true);
  if (run.step > 5 && run.washes < 2) add('wash', run.washes === 0 ? '没有洗涤烧杯和玻璃棒' : '只洗涤了 1 次', 'n 偏小 → c 偏低', run.washes === 0 ? '残留的溶质没有转入容量瓶' : '还残留少量溶质，应洗 2～3 次', 'low', true);
  if (run.fixed) {
    if (run.sucked) add('fix', '超过刻度线后用滴管吸出', 'n 偏小 → c 偏低', '吸出的液体里含有溶质', 'low', true);
    else if (run.eye > 0) add('fix', `定容时俯视刻度线（高 ${run.eye} cm）`, 'V 偏小 → c 偏高', '视线向下，实际液面在刻度线以下', 'high', true);
    else if (run.eye < 0) add('fix', `定容时仰视刻度线（低 ${-run.eye} cm）`, 'V 偏大 → c 偏低', '视线向上，实际液面在刻度线以上', 'low', true);
    else if (run.water < Vf - 0.05) add('fix', '液面没到刻度线', 'V 偏小 → c 偏高', '加水不足，V 偏小', 'high', true);
  }
  if (run.rewater) add('rewater', '摇匀后又加水到刻度线', 'V 偏大 → c 偏低', '摇匀后液面下降是正常的', 'low', true);
  return out;
}

export default function Solution() {
  const svg = useRef<SVGSVGElement>(null);
  const [rk, setRk] = useState<RecipeKey>('na2co3');
  const R = RECIPES[rk];
  const [run, setRun] = useState<Run>(() => fresh(RECIPES.na2co3));
  const [entries, setEntries] = useState<Entry[]>([]);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const [pending, setPending] = useState(false); // 加水超过刻度线，等学生决定怎么办
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const animRef = useRef<Anim | null>(null);
  const sigRef = useRef('');
  const [, force] = useState(0);
  const { tasks, complete } = useTasks('solution', [
    '按正确步骤配好一瓶溶液：每一步都做对，浓度误差 < 1%',
    '故意做两种错误操作：一种让 c 偏高、一种让 c 偏低，并判断正确',
    '找出一种「看起来不规范、其实不影响浓度」的操作，判断为「无影响」',
    '算出练一练里的答案',
  ]);

  const M = model(run, R);
  const g = M.g, Vf = M.Vf;
  const markY = BENCH - (g.Hf - MARK), mouthY = BENCH - g.Hf;
  const mMin = run.bal === 'tray' ? 0 : Math.max(0, M.mCalc - 0.2);
  const mMax = run.bal === 'tray' ? Math.ceil((M.mCalc * 1.6) / 5) * 5 : M.mCalc + 0.2;
  const mStep = run.bal === 'tray' ? 0.1 : 0.001;
  const wMin = run.tool === 'pour' ? M.vstart : Math.min(run.water, Vf - 5);
  const wMax = run.tool === 'pour' ? Vf + 2 : Math.max(Vf + 1.5, run.water);
  const wStep = run.tool === 'pour' ? 1 : 0.05;

  // 每次操作状态变化，都把这一轮出现的做法记进误差分析表（同一个做法只留最新一条）
  useEffect(() => {
    const list = derive(run, R, model(run, R));
    const sig = list.map((e) => `${e.key}|${e.op}|${e.sum}|${e.why}|${e.verdict}|${e.stu}`).join(';');
    if (sig === sigRef.current) return;
    sigRef.current = sig;
    setEntries((old) => {
      const next = [...old];
      for (const e of list) {
        const i = next.findIndex((x) => x.key === e.key);
        if (i < 0) next.push({ ...e, guess: null, ok: false, tries: 0 });
        else next[i] = { ...e, guess: next[i].guess, ok: next[i].ok, tries: next[i].tries };
      }
      return next;
    });
    setPage(99);
  }, [run, R]);
  useEffect(() => {
    if (entries.some((e) => e.ok && e.verdict === 'high') && entries.some((e) => e.ok && e.verdict === 'low')) complete(1);
    if (entries.some((e) => e.ok && e.verdict === 'none')) complete(2);
  }, [entries, complete]);

  // —— 动画：每种操作一小段，播完才真正改变状态 ——
  const finish = (kind: Anim['kind']) => {
    setBusy(false);
    if (kind === 'leak') { setRun((r) => ({ ...r, leak: true })); sfx.ding(); }
    else if (kind === 'stir') { setRun((r) => ({ ...r, dissolved: true })); sfx.pop(); }
    else if (kind === 'cool') { setRun((r) => ({ ...r, cooled: true, step: 4 })); sfx.pop(); }
    else if (kind === 'move') { setRun((r) => ({ ...r, moved: true, water: model(r, R).vd })); sfx.pop(); }
    else if (kind === 'wash') { setRun((r) => ({ ...r, washes: Math.min(3, r.washes + 1), water: r.water + WASH_V })); sfx.pop(); }
    else if (kind === 'shake') { setRun((r) => ({ ...r, shaken: true })); sfx.pop(); }
    else if (kind === 'bottle') {
      const done = { ...run, bottled: true }, m2 = model(done, R), bad = derive(done, R, m2).filter((e) => e.stu);
      setRun(done);
      if (!bad.length && Math.abs(m2.err) < 0.01) {
        complete(0);
        setNote({ text: <>配好了！{m2.Vf} mL {R.name} 溶液，c = <b>{fmt(m2.c, 4)} mol/L</b>，和目标 {fmt(R.c, 1)} mol/L 只差 {fmt(Math.abs(m2.err) * 100, 2)} %。每一步都按规范做，n 和 V 都没有偏差。</>, mood: 'wow' });
      } else {
        setNote({ text: <>这瓶溶液 c = <b>{fmt(m2.c, 4)} mol/L</b>，比目标{describeErr(m2.err)}。原因：{bad.map((e) => e.op).join('；') || '托盘天平的精度不够'}。点「重新开始」，按正确步骤再做一遍。</>, mood: 'oops' });
      }
    }
  };
  useRaf(busy, (dt) => {
    const a = animRef.current;
    if (!a) return;
    a.t += dt;
    if (a.t >= a.dur) { animRef.current = null; finish(a.kind); }
    force((k) => k + 1);
  });
  const start = (kind: Anim['kind'], dur: number) => { animRef.current = { kind, t: 0, dur }; setBusy(true); };

  // —— 操作 ——
  const go = (step: number) => { sfx.tap(); setNote(null); setRun((r) => ({ ...r, step })); };
  const reset = () => { sfx.tap(); setNote(null); setPending(false); setRun(fresh(R)); };
  const pickRecipe = (k: RecipeKey) => { sfx.tap(); setNote(null); setPending(false); setRk(k); setRun(fresh(RECIPES[k])); };
  const setBal = (b: Bal) => {
    sfx.tap();
    setRun((r) => ({ ...r, bal: b, m: b === 'tray' ? Math.round(r.m * 10) / 10 : clamp(Math.round(r.m * 1000) / 1000, Math.max(0, M.mCalc - 0.2), M.mCalc + 0.2) }));
  };
  const judge = (key: string, v: Verdict) => {
    const e = entries.find((x) => x.key === key);
    if (!e || e.ok) return;
    const ok = v === e.verdict;
    setEntries((list) => list.map((x) => (x.key === key ? { ...x, guess: v, ok, tries: x.tries + 1 } : x)));
    if (ok) { sfx.ding(); setNote({ text: <>判断正确：<b>{e.op}</b> → {e.sum}。{e.why}。</>, mood: 'wow' }); }
    else { sfx.fail(); setNote({ text: <>再想想：<b>{e.op}</b>。c = n/V，先看它改变了 n 还是 V。{e.tries >= 1 ? `提示：${e.why}。` : ''}</>, mood: 'oops' }); }
  };
  const grabEye = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const v = clamp(Math.round((markY - p.y) / S / 2) * 2, -10, 10);
      setRun((r) => (r.eye === v ? r : { ...r, eye: v }));
    });
  };
  const drop = () => {
    sfx.drip();
    setRun((r) => ({ ...r, water: Math.min(Vf + 1.5, Math.round((r.water + 0.05) * 100) / 100) }));
    if (!busy) start('drop', 0.35);
  };
  const finalize = () => {
    const vapp = Vf + eyeDV(g, run.eye);
    if (run.water > Vf + 0.05 && run.water > vapp + 0.05) {
      sfx.fail();
      setPending(true);
      setNote({ text: <>加水超过刻度线了，多出 <b>{fmt(run.water - Vf, 2)} mL</b>！只能倒掉重新配制；如果用滴管吸出来，吸出的液体里含有溶质，n 偏小，c 会偏低。</>, mood: 'oops' });
      return;
    }
    sfx.ding();
    setNote(null);
    setRun((r) => ({ ...r, fixed: true, step: 7 }));
  };
  const suck = () => {
    sfx.drip();
    setPending(false);
    setRun((r) => ({ ...r, water: Vf, over: r.water - Vf, sucked: true, fixed: true, step: 7 }));
  };

  // —— 画面上此刻显示的量：动画进行中，在起点和终点之间插值 ——
  const a = animRef.current;
  const p = a ? clamp(a.t / a.dur, 0, 1) : 1;
  const ease = (u: number) => u * u * (3 - 2 * u);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  let temp = run.dissolved ? (run.cooled ? 20 : M.T1) : 20;
  let solid = run.dissolved ? 0 : 1;                                                        // 烧杯里还没溶解的固体
  let beakerV = run.dissolved ? (run.moved ? 0.5 : M.vd) : 0;
  let flaskV = run.step >= 6 ? run.water - (run.shaken && !run.rewater ? SHAKE_DROP : 0) : run.moved ? M.vstart : 0;
  let poseU = 0, pouring = false, leakU = 0;                                                // 烧杯拿到瓶口上方的程度；是否正在倒
  let flAngle = 0, flX = FX, flY = BENCH, stopper = run.step === 7 || run.step === 8;
  let bottleV = 0, labelOn = run.bottled;
  if (run.bottled && a?.kind !== 'bottle') { flX = 290; flaskV = 1; bottleV = run.water; }
  if (a?.kind === 'stir') { temp = 20 + M.dT * ease(p); solid = 1 - p; beakerV = M.vd * clamp(p * 3, 0, 1); }
  else if (a?.kind === 'cool') temp = M.T1 - M.dT * ease(p);
  else if (a?.kind === 'move') {
    poseU = p < 0.25 ? ease(p / 0.25) : p > 0.85 ? 1 - ease((p - 0.85) / 0.15) : 1;
    const q = clamp((p - 0.25) / 0.6, 0, 1);
    beakerV = M.vd - (M.vd - 0.5) * q; flaskV = M.vd * q; pouring = q > 0 && q < 1;
  } else if (a?.kind === 'wash') {
    poseU = p < 0.2 ? ease(p / 0.2) : p > 0.85 ? 1 - ease((p - 0.85) / 0.15) : 1;
    const q1 = clamp(p / 0.35, 0, 1), q2 = clamp((p - 0.4) / 0.45, 0, 1);
    beakerV = 0.5 + (WASH_V - 0.5) * q1 - (WASH_V - 0.5) * q2; flaskV = M.vstart + WASH_V * q2; pouring = q2 > 0 && q2 < 1;
  } else if (a?.kind === 'leak') { leakU = p < 0.3 ? ease(p / 0.3) : p > 0.7 ? 1 - ease((p - 0.7) / 0.3) : 1; flAngle = 180 * leakU; flaskV = Vf + 4; stopper = true; }
  else if (a?.kind === 'shake') flAngle = 90 * (1 - Math.cos(6 * Math.PI * p));
  else if (a?.kind === 'bottle') {
    const px = 460 - (g.Hf / 2) * Math.sin(rad(70)), py = 250 + (g.Hf / 2) * (1 + Math.cos(rad(70)));
    const u = p < 0.3 ? ease(p / 0.3) : 1, w = p > 0.85 ? ease((p - 0.85) / 0.15) : 0, q = clamp((p - 0.3) / 0.55, 0, 1);
    flX = (FX + (px - FX) * u) * (1 - w) + 290 * w;
    flY = (BENCH + (py - BENCH) * u) * (1 - w) + BENCH * w;
    flAngle = 70 * u * (1 - w);
    flaskV = run.water - (run.water - 1) * q; bottleV = run.water * q; pouring = q > 0 && q < 1; labelOn = p > 0.9;
  }
  if (a?.kind === 'leak' || a?.kind === 'shake') flY = BENCH - 8; // 拿在手里：绕瓶身中点翻转

  // —— 容量瓶 ——
  const flask = (v: number) => {
    const ly = Math.max(-g.Hf + 3, levelY(g, v)), inNeck = v > g.V - neckV(g);
    const surf = flY - g.Hf / 2 + (ly + g.Hf / 2) * Math.cos(rad(flAngle));
    const tf = `translate(${flX} ${flY}) rotate(${flAngle} 0 ${-g.Hf / 2})`;
    return (
      <g>
        <clipPath id="solution-world"><rect x="0" y={surf} width={W} height={H - surf + 10} /></clipPath>
        <clipPath id="solution-flask"><path d={flaskPath(g)} /></clipPath>
        {v > 0.05 && (
          <g clipPath="url(#solution-world)">
            <g transform={tf} clipPath="url(#solution-flask)">
              <rect x={-g.B - 2} y={ly - (inNeck ? 2.5 : 0)} width={2 * g.B + 4} height={-ly + 12} fill={run.step === 0 ? WATER : SOLN} />
            </g>
          </g>
        )}
        <g transform={tf}>
          {v > 0.05 && inNeck && flAngle === 0 && <path d={`M${-g.N} ${ly - 2.5}Q0 ${ly + 2.5} ${g.N} ${ly - 2.5}Z`} fill={PAPER} />}
          <path d={flaskPath(g)} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <path d={`M${-g.N - 9} ${-(g.Hf - MARK)}h9`} stroke={INK} strokeWidth="2.5" />
          <path d={`M${-g.N} ${-(g.Hf - MARK)}H${g.N}`} stroke={INK} strokeWidth="1.2" strokeDasharray="3 3" />
          {stopper && <rect x={-g.N - 4} y={-g.Hf - 12} width={2 * g.N + 8} height="16" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />}
        </g>
        {flAngle === 0 && <text x={flX + g.B + 8} y={BENCH - 8} fontSize="12" fontWeight="700" fill={GREY}>{Vf} mL</text>}
      </g>
    );
  };

  // —— 烧杯：溶解时在实验台上，转移和洗涤时拿到瓶口上方倾斜 ——
  const lipOf = (deg: number) => ({ x: 42 * Math.cos(rad(deg)) + 84 * Math.sin(rad(deg)), y: 42 * Math.sin(rad(deg)) - 84 * Math.cos(rad(deg)) });
  const pourA = run.mode === 'direct' ? 80 : 70, lp = lipOf(pourA);
  const lipX = run.mode === 'direct' ? FX - 6 : FX - g.N - 2, lipY = run.mode === 'direct' ? mouthY - 16 : mouthY - 4;
  const bkX = BX + (lipX - lp.x - BX) * poseU, bkY = BENCH + (lipY - lp.y - BENCH) * poseU, bkA = pourA * poseU;
  const lowY = bkY + 38 * Math.sin(rad(bkA)), highY = bkY - 38 * Math.sin(rad(bkA)) - 84 * Math.cos(rad(bkA));
  const bSurf = lowY - (lowY - highY) * Math.pow(clamp(beakerV / 80, 0, 1), 0.9);
  const beaker = (
    <g>
      <clipPath id="solution-world2"><rect x="0" y={bSurf} width={W} height={H - bSurf + 10} /></clipPath>
      {beakerV > 0.05 && (
        <g clipPath="url(#solution-world2)">
          <g transform={`translate(${bkX} ${bkY}) rotate(${bkA})`}><rect x={-36} y={-82} width={72} height={80} fill={SOLN} /></g>
        </g>
      )}
      <g transform={`translate(${bkX} ${bkY}) rotate(${bkA})`}>
        {solid > 0.02 && <path d={`M${-18 * Math.sqrt(solid) - 3} -2Q0 ${-22 * Math.sqrt(solid) - 2} ${18 * Math.sqrt(solid) + 3} -2Z`} fill="#fff" stroke={INK} strokeWidth="2" strokeLinejoin="round" />}
        <path d="M-38 -84V-4Q-38 0 -34 0H34Q38 0 38 -4V-84l5 -4" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        <path d="M-30 -62h8M-30 -42h8M-30 -22h8" stroke={INK} strokeWidth="1.5" />
      </g>
    </g>
  );
  // 玻璃棒：溶解时在烧杯里搅拌；转移时从烧杯嘴伸到刻度线以下的瓶颈内壁
  const rodTip = { x: FX - g.N + 3, y: markY + 34 };
  const rodTop = { x: lipX - (rodTip.x - lipX) * 0.45, y: lipY - (rodTip.y - lipY) * 0.45 };
  const stir = a?.kind === 'stir' ? 9 * Math.sin(a.t * 11) : 0;
  const rod = poseU < 0.5 ? (
    <path d={`M${BX + 22} ${BENCH - 118}L${BX - 10} ${BENCH - 5}`} transform={`rotate(${stir} ${BX + 22} ${BENCH - 118})`} stroke={INK} strokeWidth="7.5" strokeLinecap="round" fill="none" />
  ) : run.mode === 'rod' ? (
    <path d={`M${rodTop.x} ${rodTop.y}L${rodTip.x} ${rodTip.y}`} stroke={INK} strokeWidth="7.5" strokeLinecap="round" fill="none" />
  ) : null;
  const rodIn = <g fill="none" strokeLinecap="round" strokeLinejoin="round"><g stroke={INK} strokeWidth="7.5">{rod}</g><g stroke="#CFEFFF" strokeWidth="4">{rod}</g></g>;
  const stream = pouring && (run.mode === 'rod' ? (
    <path d={`M${lipX} ${lipY}L${rodTip.x} ${rodTip.y}V${BENCH + levelY(g, flaskV) + 2}`} fill="none" stroke={WATER} strokeWidth="3.5" strokeLinecap="round" />
  ) : (
    <g>
      <path d={`M${lipX} ${lipY}L${FX - 3} ${mouthY + 4}V${BENCH + levelY(g, flaskV) + 2}`} fill="none" stroke={WATER} strokeWidth="4" strokeLinecap="round" />
      {[0, 1, 2, 3].map((i) => { const u = (p * 3 + i / 4) % 1; return <circle key={i} cx={FX + 26 + i * 7} cy={mouthY + 14 + u * (BENCH - mouthY - 16)} r="3" fill={WATER} stroke={INK} strokeWidth="1.2" />; })}
      <ellipse cx={FX + 42} cy={BENCH - 1} rx="22" ry="3" fill={WATER} />
      <text x={FX + 50} y={mouthY + 70} fontSize="12" fontWeight="700" fill={RED} {...halo}>洒出！</text>
    </g>
  ));
  const thermometer = (
    <g transform={`translate(338 ${BENCH})`}>
      <rect x={-4.5} y={-120} width={9} height={106} rx="4.5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <circle cx={0} cy={-10} r="8" fill={RED} stroke={INK} strokeWidth="2.5" />
      <rect x={-2.2} y={-14 - clamp(temp, 0, 50) * 2} width={4.4} height={clamp(temp, 0, 50) * 2} fill={RED} />
      {[0, 10, 20, 30, 40, 50].map((v) => <g key={v}><path d={`M5 ${-14 - v * 2}h6`} stroke={INK} strokeWidth="1.5" />{v % 20 === 0 && <text x={14} y={-10 - v * 2} fontSize="11" fill={GREY}>{v}</text>}</g>)}
      <text x={0} y={-128} fontSize="13" textAnchor="middle" fontWeight="700" fontFamily="var(--num)" fill={temp > 20.5 ? RED : BLUE}>{fmt(temp, 1)} °C</text>
    </g>
  );
  const heat = temp > 20.5 && run.step === 3 && [-22, 0, 22].map((dx) => <path key={dx} d={`M${BX + dx} ${BENCH - 92}q5 -6 0 -12q-5 -6 0 -12`} fill="none" stroke={RED} strokeWidth="2.5" strokeLinecap="round" opacity={clamp((temp - 20) / 6, 0.2, 1)} />);

  // —— 试剂瓶（准备、计算两步摆着） ——
  const reagent = (
    <g transform={`translate(${BX} ${BENCH})`}>
      <path d="M-16 -92V-74Q-30 -70 -30 -58V-6Q-30 0 -24 0H24Q30 0 30 -6V-58Q30 -70 16 -74V-92" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M-26 -2Q0 -34 26 -2Z" fill="#fff" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <rect x={-19} y={-104} width={38} height={14} rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <rect x={-27} y={-60} width={54} height={26} rx="2" fill="#fff" stroke={INK} strokeWidth="2" />
      <text x={0} y={-43} fontSize="12" textAnchor="middle" fontWeight="700">{R.name}</text>
      <text x={0} y={-112} fontSize="11" textAnchor="middle" fill={GREY}>{R.look}</text>
    </g>
  );

  // —— 天平：托盘天平（左物右码 + 游码）或分析天平 ——
  const balance = (() => {
    const m = run.m;
    if (run.bal === 'analytic') {
      return (
        <g transform={`translate(373 ${BENCH})`}>
          <rect x={-100} y={-44} width={200} height={44} rx="5" fill="#8C94A6" stroke={INK} strokeWidth="3" />
          <rect x={-88} y={-132} width={176} height={88} rx="4" fill={GLASS} fillOpacity="0.75" stroke={INK} strokeWidth="3" />
          <path d="M-58 -62h116M0 -62v10" stroke={INK} strokeWidth="3" />
          <rect x={-26} y={-70} width={52} height={8} rx="2" fill="#C9CFDA" stroke={INK} strokeWidth="2" />
          {m > 0.0005 && <ellipse cx={0} cy={-74} rx={6 + Math.sqrt(m) * 3.4} ry={2.5 + Math.sqrt(m) * 1.3} fill="#fff" stroke={INK} strokeWidth="2" />}
          <rect x={-62} y={-34} width={124} height={24} rx="3" fill={INK} />
          <text x={0} y={-16} fontSize="17" textAnchor="middle" fontFamily="var(--num)" fontWeight="700" fill="#7CFFB2">{fmt(m, 3)} g</text>
          <text x={0} y={-142} fontSize="12" textAnchor="middle" fontWeight="700" fill={GREY}>分析天平 · 精确到 0.001 g</text>
        </g>
      );
    }
    const w = weigh(m);
    const ww = (v: number) => (v >= 100 ? 24 : v >= 50 ? 20 : v >= 20 ? 16 : v >= 10 ? 13 : 10), wh = (v: number) => (v >= 100 ? 28 : v >= 50 ? 24 : v >= 20 ? 19 : v >= 10 ? 15 : 12);
    const tot = w.ws.reduce((s, v) => s + ww(v) + 3, 0) - 3;
    let acc = 0;
    return (
      <g transform={`translate(373 ${BENCH})`}>
        <rect x={-132} y={-30} width={264} height={30} rx="5" fill="#8C94A6" stroke={INK} strokeWidth="3" />
        <rect x={-9} y={-118} width={18} height={88} fill="#C9CFDA" stroke={INK} strokeWidth="3" />
        <rect x={-132} y={-128} width={264} height={11} rx="3" fill="#E3A869" stroke={INK} strokeWidth="3" />
        {[0, 1, 2, 3, 4, 5].map((v) => <g key={v}><path d={`M${16 + v * 20} -128v6`} stroke={INK} strokeWidth="1.5" /><text x={16 + v * 20} y={-133} fontSize="11" textAnchor="middle" fill={GREY}>{v}</text></g>)}
        <rect x={16 + w.rider * 20 - 4} y={-137} width={8} height={15} rx="2" fill={VIOLET} stroke={INK} strokeWidth="2" />
        <path d="M0 -128v-24M-14 -154h28" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
        <path d="M-100 -117L-148 -74M-100 -117L-52 -74" stroke={INK} strokeWidth="1.5" />
        <path d="M-152 -74Q-100 -56 -48 -74Z" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M-134 -76h68l-8 -6h-52z" fill="#fff" stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
        {m > 0.05 && <ellipse cx={-100} cy={-80} rx={8 + Math.sqrt(m) * 3.2} ry={3 + Math.sqrt(m) * 1.1} fill="#fff" stroke={INK} strokeWidth="2" />}
        <path d="M100 -117L52 -74M100 -117L148 -74" stroke={INK} strokeWidth="1.5" />
        <path d="M48 -74Q100 -56 152 -74Z" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        {w.ws.map((v, i) => {
          const cx = 100 - tot / 2 + acc + ww(v) / 2;
          acc += ww(v) + 3;
          return <g key={i}><rect x={cx - ww(v) / 2} y={-74 - wh(v)} width={ww(v)} height={wh(v)} rx="2" fill="#9AA3B5" stroke={INK} strokeWidth="2" /><text x={cx} y={-74 - wh(v) / 2 + 4} fontSize="11" textAnchor="middle" fontWeight="700" fill="#fff">{v}</text></g>;
        })}
        <text x={0} y={-198} fontSize="12" textAnchor="middle" fontWeight="700" fill={GREY}>托盘天平 · 精确到 0.1 g</text>
        <rect x={-122} y={-188} width={244} height={28} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={0} y={-169} fontSize="13" textAnchor="middle">砝码 <tspan fontFamily="var(--num)" fontWeight="700">{w.ws.join(' + ') || 0}</tspan> g + 游码 <tspan fontFamily="var(--num)" fontWeight="700">{fmt(w.rider, 1)}</tspan> g = <tspan fontFamily="var(--num)" fontWeight="700" fontSize="15" fill={BLUE}>{fmt(m, 1)}</tspan> g</text>
      </g>
    );
  })();

  // —— 定容：倾倒加水，或改用胶头滴管 ——
  const addWater = (() => {
    if (run.step !== 6) return null;
    const ty = mouthY - 14;
    if (run.tool === 'dropper') {
      const fall = a?.kind === 'drop' ? p : 1;
      return (
        <g>
          <g transform={`translate(${FX} ${ty})`}>
            <path d="M-3.5 -44H3.5V-6L1.2 0H-1.2L-3.5 -6Z" fill={GLASS} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
            <path d="M-6 -44V-52H6V-44" fill="none" stroke={INK} strokeWidth="2.5" />
            <ellipse cx={0} cy={-66} rx={10} ry={15} fill={ORANGE} stroke={INK} strokeWidth="2.5" />
          </g>
          {fall < 1 && <circle cx={FX} cy={ty + 6 + fall * 16} r="3" fill={WATER} stroke={INK} strokeWidth="1.2" />}
          <text x={FX + 20} y={ty - 44} fontSize="12" fontWeight="700" fill={GREY} {...halo}>胶头滴管</text>
        </g>
      );
    }
    const l2 = lipOf(75), bx = FX - 8 - l2.x, by = mouthY - 12 - l2.y;
    return (
      <g>
        <g transform={`translate(${bx} ${by}) rotate(75)`}>
          <rect x={-36} y={-82} width={72} height={80} fill={WATER} fillOpacity="0.6" />
          <path d="M-38 -84V-4Q-38 0 -34 0H34Q38 0 38 -4V-84l5 -4" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        </g>
        <path d={`M${FX - 8} ${mouthY - 12}L${FX - 2} ${mouthY + 6}V${BENCH + levelY(g, flaskV) + 2}`} fill="none" stroke={WATER} strokeWidth="3.5" strokeLinecap="round" />
        <text x={bx - 34} y={by - 60} fontSize="12" fontWeight="700" fill={GREY} {...halo}>倾倒加水</text>
      </g>
    );
  })();

  // —— 可拖动的眼睛：从眼睛穿过刻度线画一条视线 ——
  const eyeY = markY - run.eye * S;
  const eyeUI = run.step === 6 && !run.fixed && (
    <g>
      <path d={`M${EYE_X} ${markY - 140}V${markY + 140}`} stroke={INK} strokeOpacity="0.25" strokeWidth="2" strokeDasharray="4 4" />
      {[-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10].map((e) => <path key={e} d={`M${EYE_X - 5} ${markY - e * S}h10`} stroke={INK} strokeWidth={e === 0 ? 2.5 : 1.2} />)}
      <text x={EYE_X - 12} y={markY - 146} fontSize="11" textAnchor="end" fontWeight="700" fill={ORANGE}>俯视</text>
      <text x={EYE_X - 12} y={markY + 154} fontSize="11" textAnchor="end" fontWeight="700" fill={BLUE}>仰视</text>
      <path d={`M${EYE_X + 12} ${eyeY}L${FX - g.N} ${markY}L${FX} ${markY + (run.eye * S * g.N) / (D_EYE * S - g.N)}`} fill="none" stroke={ORANGE} strokeWidth="2" strokeDasharray="6 4" />
      <g className="handle" onPointerDown={grabEye} role="button" aria-label="拖动眼睛的高度">
        <circle cx={EYE_X} cy={eyeY} r="26" fill="transparent" />
        <path d={`M${EYE_X - 14} ${eyeY}Q${EYE_X} ${eyeY - 11} ${EYE_X + 14} ${eyeY}Q${EYE_X} ${eyeY + 11} ${EYE_X - 14} ${eyeY}Z`} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={EYE_X} cy={eyeY} r="4.5" fill={INK} />
      </g>
      <text x={EYE_X} y={eyeY - 20} fontSize="11" textAnchor="middle" fontWeight="700" {...halo}>{run.eye === 0 ? '平视' : run.eye > 0 ? `俯视 ${run.eye} cm` : `仰视 ${-run.eye} cm`}</text>
    </g>
  );

  // —— 装瓶：细口瓶 + 标签 ——
  const bottle = run.step === 8 && (
    <g>
      {pouring && <path d={`M460 252V${BENCH - 108}`} stroke={WATER} strokeWidth="4" strokeLinecap="round" />}
      <g transform={`translate(460 ${BENCH})`}>
        {bottleV > 0.5 && <rect x={-32} y={-2 - 70 * clamp(bottleV / run.water, 0, 1)} width={64} height={70 * clamp(bottleV / run.water, 0, 1)} fill={SOLN} />}
        <path d="M-11 -104V-84Q-34 -80 -34 -60V-6Q-34 0 -28 0H28Q34 0 34 -6V-60Q34 -80 11 -84V-104" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        {labelOn && <rect x={-14} y={-116} width={28} height={13} rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />}
        {labelOn && (
          <g>
            <rect x={-31} y={-60} width={62} height={36} rx="2" fill="#fff" stroke={INK} strokeWidth="2" />
            <text x={0} y={-45} fontSize="11" textAnchor="middle" fontWeight="700">{R.name} 溶液</text>
            <text x={0} y={-30} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)" fill={BLUE}>{fmt(R.c, 1)} mol/L</text>
          </g>
        )}
      </g>
    </g>
  );

  const center = (
    <g>
      <text x={198} y={26} fontSize="14" fontWeight="900">任务：配制 {R.need} mL {fmt(R.c, 1)} mol/L 的 {R.name} 溶液</text>
      <rect x={198} y={BENCH} width={350} height={16} rx="3" fill="#E9DCC4" stroke={INK} strokeWidth="2.5" />
      {run.step <= 1 && reagent}
      {run.step === 2 && balance}
      {run.step >= 3 && run.step <= 5 && beaker}
      {run.step !== 2 && flask(flaskV)}
      {run.step >= 3 && run.step <= 5 && <>{rodIn}{stream}</>}
      {run.step === 3 && <>{thermometer}{heat}</>}
      {addWater}
      {eyeUI}
      {bottle}
      {run.step === 0 && leakU > 0.6 && <g><circle cx={FX} cy={BENCH - 8} r="24" fill="none" stroke={GREEN} strokeWidth="3" /><text x={FX + 34} y={BENCH - 22} fontSize="13" fontWeight="700" fill={GREEN} {...halo}>瓶塞处无水渗出 ✔</text></g>}
    </g>
  );

  // —— 左栏：步骤、计算、数据 ——
  const stepsCard = (
    <g>
      <rect x={8} y={8} width={182} height={96} rx={5} fill="#fff" stroke={INK} strokeWidth={2.5} />
      {STEPS.map((t, i) => {
        const col = i < 5 ? 0 : 1, row = i < 5 ? i : i - 5, x = 16 + col * 90, y = 24 + row * 17;
        const done = i < run.step, cur = i === run.step;
        return (
          <g key={t}>
            <rect x={x} y={y - 10} width={13} height={13} rx={3} fill={done ? GREEN : cur ? YELLOW : '#fff'} stroke={INK} strokeWidth="1.8" />
            {done ? <path d={`M${x + 3} ${y - 3.5}l2.5 2.5l4.5 -5`} fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" /> : <text x={x + 6.5} y={y} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">{i + 1}</text>}
            <text x={x + 19} y={y + 1} fontSize="13" fontWeight={cur ? 900 : 500} fill={done ? GREY : INK}>{t}</text>
          </g>
        );
      })}
    </g>
  );
  const calcCard = (
    <g>
      <rect x={8} y={112} width={182} height={94} rx={5} fill="#fff" stroke={INK} strokeWidth={2.5} />
      <text x={18} y={131} fontSize="13" fontWeight="700">计算 m = c·V·M</text>
      <text x={182} y={131} fontSize="11" textAnchor="end" fill={GREY}>mol/L·L·g/mol</text>
      <text x={18} y={152} fontSize="13">= {fmt(R.c, 1)} × {fmt(M.Vc / 1000, 3)} × {R.M}</text>
      <text x={18} y={174} fontSize="16" fontWeight="700" fill={BLUE} fontFamily="var(--num)">= {fmt(M.mCalc, 3)} g</text>
      <text x={18} y={195} fontSize="12" fill={GREY}>n = c·V = {fmt((R.c * M.Vc) / 1000, 4)} mol</text>
    </g>
  );
  const gMax = Math.max(0.01, Math.abs(M.err) * 1.2), gx = 99 + clamp(M.err / gMax, -1, 1) * 62;
  const dataRows: [string, string, string][] = [
    ['称取质量 m', `${fmt(run.m, run.bal === 'tray' ? 1 : 3)} g`, INK],
    ['溶质 n', `${fmt(M.n, 4)} mol`, INK],
    ['溶液温度', `${fmt(temp, 1)} °C`, temp > 20.5 ? RED : INK],
    ['瓶内体积 V', `${fmt(flaskV, 2)} mL`, INK],
    ['实际浓度 c', run.fixed ? `${fmt(M.c, 4)} mol/L` : '—', INK],
    ['与目标相比', run.fixed ? `${M.err > 0 ? '+' : ''}${fmt(M.err * 100, 2)} %` : '—', !run.fixed ? GREY : Math.abs(M.err) < 0.0005 ? GREEN : M.err > 0 ? ORANGE : BLUE],
  ];
  const dataCard = (
    <g>
      <rect x={8} y={214} width={182} height={238} rx={5} fill="#fff" stroke={INK} strokeWidth={2.5} />
      <text x={18} y={233} fontSize="13" fontWeight="700">实时数据</text>
      {dataRows.map(([k, v, c], i) => <g key={k}><text x={18} y={256 + i * 21} fontSize="12" fill={GREY}>{k}</text><text x={182} y={256 + i * 21} fontSize="13" textAnchor="end" fontWeight="700" fontFamily="var(--num)" fill={c}>{v}</text></g>)}
      <line x1={18} x2={182} y1={380} y2={380} stroke={INK} strokeOpacity="0.15" />
      <text x={18} y={398} fontSize="12" fontWeight="700">c 的偏差</text>
      <path d="M37 420H161" stroke={INK} strokeWidth="2.5" />
      <path d="M99 412V428" stroke={INK} strokeWidth="2" />
      <text x={37} y={442} fontSize="11" fontWeight="700" fill={BLUE}>偏低</text>
      <text x={161} y={442} fontSize="11" textAnchor="end" fontWeight="700" fill={ORANGE}>偏高</text>
      <text x={99} y={442} fontSize="11" textAnchor="middle" fill={GREY}>0</text>
      {run.fixed && <path d={`M${gx} 410l7 12h-14z`} fill={Math.abs(M.err) < 0.0005 ? GREEN : M.err > 0 ? ORANGE : BLUE} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />}
    </g>
  );

  // —— 右栏：误差分析表 + 放大镜（或本步要点） ——
  const PER = 4, pages = Math.max(1, Math.ceil(entries.length / PER)), pg = clamp(page, 0, pages - 1);
  const shown = entries.slice(pg * PER, pg * PER + PER);
  const table = (
    <g>
      <rect x={556} y={8} width={256} height={242} rx={5} fill="#fff" stroke={INK} strokeWidth={2.5} />
      <text x={566} y={27} fontSize="13" fontWeight="700">误差分析表</text>
      <text x={752} y={27} fontSize="11" textAnchor="end" fill={GREY}>共 {entries.length} 条</text>
      {pages > 1 && ([[-1, 760], [1, 784]] as [number, number][]).map(([d, x]) => (
        <g key={d} className="handle" onClick={() => { sfx.tap(); setPage(clamp(pg + d, 0, pages - 1)); }} role="button" aria-label={d < 0 ? '上一页' : '下一页'}>
          <rect x={x} y={14} width={20} height={18} rx={3} fill="#fff" stroke={INK} strokeWidth="1.8" />
          <path d={d < 0 ? `M${x + 13} 19l-5 4l5 4z` : `M${x + 7} 19l5 4l-5 4z`} fill={INK} />
        </g>
      ))}
      {entries.length === 0 && <><text x={566} y={62} fontSize="12" fill={GREY}>做了会影响结果的操作，</text><text x={566} y={80} fontSize="12" fill={GREY}>这里会自动记下来。</text></>}
      {shown.map((e, i) => {
        const y = 38 + i * 51;
        return (
          <g key={e.key}>
            <line x1={564} x2={804} y1={y} y2={y} stroke={INK} strokeOpacity="0.15" />
            <text x={566} y={y + 17} fontSize="12" fontWeight="700">{e.op}</text>
            {e.ok ? (
              <>
                <text x={566} y={y + 33} fontSize="12" fontWeight="700" fill={e.verdict === 'high' ? ORANGE : e.verdict === 'low' ? BLUE : GREEN}>{e.sum} ✔</text>
                <text x={566} y={y + 47} fontSize="11" fill={GREY}>{e.why}</text>
              </>
            ) : (
              <>
                <text x={566} y={y + 36} fontSize="11" fill={GREY}>{e.guess ? '不对，再想想' : '对 c 的影响？'}</text>
                {(['high', 'low', 'none'] as Verdict[]).map((v, j) => (
                  <g key={v} className="handle" onClick={() => judge(e.key, v)} role="button" aria-label={`${e.op}：${['偏高', '偏低', '无影响'][j]}`}>
                    <rect x={640 + j * 55} y={y + 23} width={51} height={19} rx={4} fill={e.guess === v ? RED : '#fff'} stroke={INK} strokeWidth="1.8" />
                    <text x={665.5 + j * 55} y={y + 37} fontSize="11" textAnchor="middle" fontWeight="700" fill={e.guess === v ? '#fff' : INK}>{['偏高', '偏低', '无影响'][j]}</text>
                  </g>
                ))}
              </>
            )}
          </g>
        );
      })}
    </g>
  );

  // 放大镜：把刻度线附近放大 5 倍，画出实际液面、视线和它在轴线上的交点
  const Z = 5, cx = 690, my = 352, hw = g.N * Z;
  const dh = ((flaskV - Vf) / area(g)) * S * Z;                 // 实际液面比刻度线高多少 px（负 = 低）
  const vapp = Vf + eyeDV(g, run.eye), app = ((vapp - Vf) / area(g)) * S * Z; // 视线与轴线的交点比刻度线高多少 px
  const ex = cx - D_EYE * S * Z, ey = my - run.eye * S * Z, slope = (my - ey) / (cx - hw - ex);
  const yAt = (x: number) => my + slope * (x - (cx - hw));
  const tangent = Math.abs(run.water - vapp) <= 0.05;
  const eyeOn = run.step === 6 && !run.fixed;
  const lensText: [string, string] = run.step === 7
    ? run.rewater ? ['又加了水：液面回到刻度线，但 V 偏大', RED] : run.shaken ? ['摇匀后液面低于刻度线：正常，别再加水', GREEN] : ['先摇匀，再看液面', GREY]
    : tangent ? ['✔ 视线与凹液面最低处相切', GREEN]
      : [run.water < vapp ? `液面比视线低 ${fmt(Math.abs(run.water - vapp) / area(g), 2)} cm，继续加水` : `液面比视线高 ${fmt(Math.abs(run.water - vapp) / area(g), 2)} cm`, ORANGE];
  const lens = (run.step === 6 || run.step === 7) && (
    <g>
      <rect x={556} y={258} width={256} height={194} rx={6} fill="#fff" stroke={INK} strokeWidth={2.5} />
      <text x={566} y={277} fontSize="12" fontWeight="700">放大镜：刻度线附近（放大 {Z} 倍）</text>
      <clipPath id="solution-lens"><rect x={560} y={284} width={248} height={146} /></clipPath>
      <g clipPath="url(#solution-lens)">
        <rect x={560} y={284} width={248} height={146} fill="#F4F1EA" />
        <rect x={cx - hw} y={my - dh - 12} width={2 * hw} height={200} fill={WATER} />
        <path d={`M${cx - hw} ${my - dh - 12}Q${cx} ${my - dh + 12} ${cx + hw} ${my - dh - 12}Z`} fill="#F4F1EA" />
        <path d={`M${cx - hw} 284V430M${cx + hw} 284V430`} stroke={INK} strokeWidth="4" />
        <path d={`M${cx - hw - 12} ${my}h12`} stroke={INK} strokeWidth="3.5" />
        <path d={`M${cx - hw} ${my}H${cx + hw}`} stroke={INK} strokeWidth="1.2" strokeDasharray="4 4" />
        {eyeOn && <path d={`M562 ${yAt(562)}L${cx + hw} ${yAt(cx + hw)}`} stroke={ORANGE} strokeWidth="2.5" strokeDasharray="7 5" />}
        {eyeOn && <circle cx={cx} cy={my + app} r="5" fill="none" stroke={ORANGE} strokeWidth="2.5" />}
      </g>
      <text x={cx - hw - 16} y={my + 4} fontSize="11" textAnchor="end" fontWeight="700" {...halo}>刻度线</text>
      <text x={cx + hw + 8} y={clamp(my - dh + 4, 298, 426)} fontSize="11" fontWeight="700" fill={BLUE} {...halo}>凹液面</text>
      {eyeOn && <text x={566} y={yAt(566) > my ? 424 : 300} fontSize="11" fontWeight="700" fill={ORANGE} {...halo}>视线</text>}
      <text x={566} y={446} fontSize="12" fontWeight="700" fill={lensText[1]}>{lensText[0]}</text>
    </g>
  );
  const w = weigh(run.m);
  const hudLines: string[] = run.step === 0
    ? [`容量瓶：${Vf} mL${run.size === sizeOf(R.flask) ? ' ✔ 和要配的体积一致' : R.need < Vf ? `（题目只要 ${R.need} mL）` : `（装不下 ${R.need} mL）`}`, run.leak ? '漏水检查：✔ 不漏水' : '漏水检查：还没做', `瓶内：${run.wet === 'dry' ? '烘干' : run.wet === 'water' ? '少量蒸馏水' : '待配溶液润洗过'}`, '容量瓶只有一个刻度线']
    : run.step === 1
      ? [`c = ${fmt(R.c, 1)} mol/L`, `V = ${fmt(M.Vc / 1000, 3)} L（${M.Vc} mL）`, `M = ${R.M} g/mol`, `m = c·V·M = ${fmt(M.mCalc, 3)} g`]
      : run.step === 2
        ? run.bal === 'tray' ? [`砝码 ${w.ws.join(' + ') || 0} g`, `游码 ${fmt(w.rider, 1)} g`, `读数 ${fmt(run.m, 1)} g`, `需要 ${fmt(M.mCalc, 3)} g`] : [`读数 ${fmt(run.m, 3)} g`, `需要 ${fmt(M.mCalc, 3)} g`, '精确到 0.001 g', '左物右码']
        : run.step === 3
          ? ['室温 20 °C', `溶解后 ${fmt(temp, 1)} °C`, R.dH < 0 ? `放热：升高 ${fmt(M.dT, 1)} °C` : `吸热：降低 ${fmt(-M.dT, 1)} °C`, run.cooled ? '已冷却到室温 ✔' : '冷却到室温再转移']
          : run.step === 4
            ? [`烧杯里 ${fmt(beakerV, 1)} mL`, `容量瓶里 ${fmt(flaskV, 1)} mL`, run.mode === 'rod' ? '玻璃棒下端在刻度线以下 ✔' : '直接倾倒：溶液洒出 ✘', '洗涤液也要全部转入']
            : run.step === 5
              ? [`已洗涤 ${run.washes} 次（应 2～3 次）`, `容量瓶里 ${fmt(flaskV, 1)} mL`, `烧杯里残留溶质 ${fmt(100 * RESIDUE * Math.pow(0.1, run.washes), 2)} %`, run.washes >= 2 ? '洗涤液全部转入 ✔' : '洗涤液要全部转入容量瓶']
              : [`标签：${R.name} 溶液 ${fmt(R.c, 1)} mol/L`, `c = ${fmt(M.c, 4)} mol/L（目标 ${fmt(R.c, 1)}）`, `误差 ${fmt(M.err * 100, 2)} %`, '容量瓶不能长期存放溶液'];
  const hud = run.step !== 6 && run.step !== 7 && (
    <g>
      <rect x={556} y={258} width={256} height={194} rx={6} fill={INK} />
      <text x={568} y={281} fontSize="13" fontWeight="700" fill="#fff">第 {run.step + 1} 步 · {STEPS[run.step]}</text>
      <line x1={568} x2={800} y1={292} y2={292} stroke="#fff" strokeOpacity="0.25" />
      {hudLines.map((l, i) => <text key={i} x={568} y={318 + i * 27} fontSize="13" fill="#fff">{l}</text>)}
    </g>
  );

  // —— 讲解：每一步、每个状态都有话说 ——
  const guide = (): { text: React.ReactNode; mood: Mood } => {
    const gap = Vf - run.water, gapCm = gap / area(g);
    const d = run.m - M.mCalc, near = Math.abs(d) <= (run.bal === 'tray' ? 0.05 : 0.0005);
    const eyeTxt = run.eye === 0 ? '眼睛和刻度线相平（平视）' : run.eye > 0 ? `眼睛比刻度线高 ${run.eye} cm（俯视）` : `眼睛比刻度线低 ${-run.eye} cm（仰视）`;
    switch (run.step) {
      case 0:
        if (!run.leak) return { text: <>先选容量瓶：要配 <b>{R.need} mL</b> 的溶液，容量瓶的规格要和所配体积一致{R.need !== R.flask ? `——没有 ${R.need} mL 的规格，要选 ${R.flask} mL 的` : ''}。使用前还要<b>检查是否漏水</b>：装水、盖紧瓶塞、倒置，看瓶塞处有没有水渗出。</>, mood: 'think' };
        return { text: <>不漏水 ✔。容量瓶用蒸馏水洗净后，瓶里留有少量蒸馏水也没关系：{run.wet === 'water' ? '你选了「瓶内有少量蒸馏水」，等会儿在误差分析表里判断它对浓度有没有影响。' : run.wet === 'rinse' ? '但<b>不能用待配溶液润洗</b>，那会多带溶质。' : '你选了烘干。'}可以进入计算了。</>, mood: 'happy' };
      case 1:
        return { text: <>m = c·V·M = {fmt(R.c, 1)} mol/L × {fmt(M.Vc / 1000, 3)} L × {R.M} g/mol = <b>{fmt(M.mCalc, 3)} g</b>。{R.need !== R.flask ? `题目要配 ${R.need} mL，但容量瓶是 ${Vf} mL 的，没有 ${R.need} mL 的规格，所以要按 ${Vf} mL 计算，多出的 ${Vf - R.need} mL 不用。` : `n = c·V = ${fmt((R.c * Vf) / 1000, 4)} mol。`}</>, mood: 'happy' };
      case 2:
        if (near) return { text: <>读数 <b>{fmt(run.m, run.bal === 'tray' ? 1 : 3)} g</b>，正好是需要的 {fmt(M.mCalc, 3)} g。{run.bal === 'tray' && Math.abs(M.mCalc * 10 - Math.round(M.mCalc * 10)) > 0.01 ? `不过托盘天平只精确到 0.1 g，${fmt(M.mCalc, 3)} g 只能称到 ${fmt(Math.round(M.mCalc * 10) / 10, 1)} g；想配准可以换分析天平。` : ''}</>, mood: 'wow' };
        return { text: <>用{run.bal === 'tray' ? '托盘天平（左物右码，精确到 0.1 g）' : '分析天平（精确到 0.001 g）'}称取 {fmt(M.mCalc, 3)} g {R.name}。现在读数 {fmt(run.m, run.bal === 'tray' ? 1 : 3)} g，{d > 0 ? `多了 ${fmt(d, 3)} g` : `还差 ${fmt(-d, 3)} g`}。</>, mood: 'think' };
      case 3:
        if (!run.dissolved) return { text: <>把称好的 {fmt(run.m, 1)} g {R.name} 放进烧杯，加约 {M.vd} mL 蒸馏水，用玻璃棒搅拌溶解。{R.dH < 0 ? '这个过程<b>放热</b>，注意温度。' : 'NaCl 溶解时温度变化很小。'}</>, mood: 'happy' };
        if (!run.cooled) return { text: <>溶解完了：溶液温度 <b>{fmt(M.T1, 1)} °C</b>（室温 20 °C）。{M.dT > 1 ? `溶解时放热，温度升高了 ${fmt(M.dT, 1)} °C。趁热转移并定容，冷却后体积缩小，V 偏小，c 会偏高——所以要<b>冷却到室温</b>再转移。` : '温度和室温差不多，可以直接转移。'}</>, mood: M.dT > 1 ? 'think' : 'happy' };
        return { text: <>已冷却到 20 °C ✔，可以转移到容量瓶了。</>, mood: 'happy' };
      case 4:
        if (!run.moved) return { text: <>把烧杯里的溶液沿<b>玻璃棒</b>转入容量瓶：玻璃棒下端靠在<b>刻度线以下</b>的瓶颈内壁。{run.mode === 'direct' ? '你选了直接倾倒——这样会有一部分溶液洒在瓶外。' : ''}</>, mood: run.mode === 'direct' ? 'oops' : 'happy' };
        return { text: <>已转入 {fmt(M.vd, 1)} mL 溶液。{run.mode === 'direct' ? '没有用玻璃棒引流，有溶液洒在瓶外，<b>n 偏小</b>。' : '玻璃棒下端在刻度线以下 ✔。'}烧杯和玻璃棒上还沾着少量溶质，下一步要洗涤。</>, mood: run.mode === 'direct' ? 'oops' : 'wow' };
      case 5:
        return { text: <>用蒸馏水洗涤烧杯和玻璃棒 <b>2～3 次</b>，每次的洗涤液都要全部转入容量瓶。已洗涤 <b>{run.washes} 次</b>，烧杯里还残留 {fmt(100 * RESIDUE * Math.pow(0.1, run.washes), 2)} % 的溶质。{run.washes >= 2 ? '够了，可以定容。' : run.washes === 1 ? '只洗 1 次还不够。' : '不洗涤的话，残留的溶质没转入容量瓶，n 偏小，c 偏低。'}</>, mood: run.washes >= 2 ? 'wow' : 'think' };
      case 6:
        if (pending) return { text: <>加水超过刻度线了，多出 <b>{fmt(run.water - Vf, 2)} mL</b>。只能倒掉重新配制；如果用滴管吸出来，吸出的液体里含有溶质，n 偏小，c 会偏低。</>, mood: 'oops' };
        if (run.water <= Vf - neckV(g)) return { text: <>加水：先直接倾倒。现在瓶内 {fmt(run.water, 1)} mL，液面还在瓶身里，离刻度线还有 {fmt(gap, 1)} mL。</>, mood: 'happy' };
        if (gapCm > 2.2) return { text: <>液面进入瓶颈了：离刻度线还有 <b>{fmt(gapCm, 1)} cm</b>（约 {fmt(gap, 1)} mL）。继续加水。</>, mood: 'happy' };
        if (gapCm > 0.8) return { text: <>离刻度线 <b>{fmt(gapCm, 1)} cm</b>（约 {fmt(gap, 1)} mL）——该<b>改用胶头滴管</b>了！滴到凹液面最低处与刻度线相切。</>, mood: 'wow' };
        if (tangent) return { text: <>{eyeTxt}，视线与凹液面最低处<b>相切</b> ✔。{run.eye === 0 ? '可以点「定容完成」。' : run.eye > 0 ? `不过俯视时视线向下穿过刻度线，实际液面在刻度线以下 ${fmt((Vf - run.water) / area(g), 2)} cm，V 偏小 ${fmt(Vf - run.water, 2)} mL，c 会偏高。` : `不过仰视时视线向上穿过刻度线，实际液面在刻度线以上 ${fmt((run.water - Vf) / area(g), 2)} cm，V 偏大 ${fmt(run.water - Vf, 2)} mL，c 会偏低。`}</>, mood: run.eye === 0 ? 'wow' : 'oops' };
        return { text: <>{eyeTxt}。凹液面最低处和视线还差 <b>{fmt(Math.abs(run.water - vapp) / area(g), 2)} cm</b>：{run.water < vapp ? '继续加水' : '水太多了'}。{run.eye !== 0 ? '看放大镜：把凹液面最低处调到视线与瓶颈轴线的交点（橙色圆圈）。' : '把眼睛拖到和刻度线一样高，平视。'}</>, mood: 'think' };
      case 7:
        if (!run.shaken) return { text: <>盖好瓶塞，把容量瓶反复上下颠倒摇匀，让溶液混合均匀。</>, mood: 'happy' };
        if (run.rewater) return { text: <>摇匀后液面低于刻度线是正常的：一部分液体沾在瓶塞和瓶颈上。你又加了水，<b>V 偏大 {SHAKE_DROP} mL，c 偏低</b>。</>, mood: 'oops' };
        return { text: <>摇匀后液面比刻度线低 {fmt(SHAKE_DROP / area(g), 2)} cm（约 {SHAKE_DROP} mL）——这是<b>正常现象</b>：一部分液体沾在瓶塞和瓶颈上，n 和 V 都没变，<b>不要再加水</b>。</>, mood: 'think' };
      default:
        if (!run.bottled) return { text: <>把配好的溶液装入细口瓶，贴上标签（名称、浓度）。<b>容量瓶不能长期存放溶液</b>。</>, mood: 'happy' };
        return { text: <>配得 {Vf} mL {R.name} 溶液，c = <b>{fmt(M.c, 4)} mol/L</b>（目标 {fmt(R.c, 1)} mol/L），{describeErr(M.err)}。想再试别的做法，点「重新开始」。</>, mood: Math.abs(M.err) < 0.01 ? 'wow' : 'oops' };
    }
  };
  const talk = note ?? guide();

  const controls = (
    <>
      <Seg value={rk} onChange={pickRecipe} options={recipeOptions} />
      {run.step === 0 && (
        <>
          <Seg value={run.size} onChange={(v) => { sfx.tap(); setRun((r) => ({ ...r, size: v })); }} options={sizeOptions} />
          <button type="button" className={`btn sm ${run.leak ? '' : 'sun'}`} onClick={() => { sfx.splash(); start('leak', 2.4); }} disabled={busy || run.leak}>{run.leak ? '不漏水 ✔' : '检查是否漏水'}</button>
          <Seg value={run.wet} onChange={(v) => { sfx.tap(); setRun((r) => ({ ...r, wet: v })); }} options={[['dry', '瓶内烘干'], ['water', '瓶内有少量蒸馏水'], ['rinse', '用待配溶液润洗']]} />
          <button type="button" className="btn sm sun" onClick={() => go(1)} disabled={!run.leak || busy}>下一步：计算</button>
        </>
      )}
      {run.step === 1 && (
        <>
          {R.need !== R.flask && <Seg value={run.calcV} onChange={(v) => { sfx.tap(); setRun((r) => ({ ...r, calcV: v })); }} options={[['need', `按 ${R.need} mL 算`], ['flask', `按 ${R.flask} mL 算`]]} />}
          <button type="button" className="btn sm sun" onClick={() => go(2)}>下一步：称量</button>
        </>
      )}
      {run.step === 2 && (
        <>
          <Seg value={run.bal} onChange={setBal} options={[['tray', '托盘天平 0.1 g'], ['analytic', '分析天平 0.001 g']]} />
          <Slider label="称取质量 m" value={run.m} min={mMin} max={mMax} step={mStep} unit="g" format={(v) => fmt(v, run.bal === 'tray' ? 1 : 3)} onChange={(v) => setRun((r) => ({ ...r, m: v }))} color="var(--cobalt)" />
          <button type="button" className="btn sm sun" onClick={() => go(3)} disabled={run.m <= 0}>下一步：溶解</button>
        </>
      )}
      {run.step === 3 && (
        <>
          <button type="button" className={`btn sm ${run.dissolved ? '' : 'sun'}`} onClick={() => { sfx.pour(0.6); start('stir', 2.2); }} disabled={busy || run.dissolved}>加蒸馏水，搅拌溶解</button>
          <button type="button" className="btn sm sun" onClick={() => { sfx.whoosh(); start('cool', 1.8); }} disabled={busy || !run.dissolved}>冷却到室温，再转移</button>
          <button type="button" className="btn sm" onClick={() => go(4)} disabled={busy || !run.dissolved}>不冷却，直接转移</button>
        </>
      )}
      {run.step === 4 && (
        <>
          <Seg value={run.mode} onChange={(v) => { sfx.tap(); setRun((r) => ({ ...r, mode: v })); }} options={[['rod', '用玻璃棒引流'], ['direct', '直接倾倒']]} />
          <button type="button" className={`btn sm ${run.moved ? '' : 'sun'}`} onClick={() => { sfx.pour(0.8); start('move', 2.6); }} disabled={busy || run.moved}>转移</button>
          <button type="button" className="btn sm sun" onClick={() => go(5)} disabled={busy || !run.moved}>下一步：洗涤</button>
        </>
      )}
      {run.step === 5 && (
        <>
          <button type="button" className={`btn sm ${run.washes >= 2 ? '' : 'sun'}`} onClick={() => { sfx.pour(0.6); start('wash', 2.4); }} disabled={busy || run.washes >= 3}>洗涤一次并转入（已洗 {run.washes} 次）</button>
          <button type="button" className="btn sm sun" onClick={() => go(6)} disabled={busy}>下一步：定容</button>
        </>
      )}
      {run.step === 6 && !pending && (
        <>
          <Seg value={run.tool} onChange={(v) => { sfx.tap(); setRun((r) => ({ ...r, tool: v })); }} options={[['pour', '倾倒加水'], ['dropper', '胶头滴管']]} />
          <Slider label="瓶内体积 V" value={run.water} min={wMin} max={wMax} step={wStep} unit="mL" format={(v) => fmt(v, 2)} onChange={(v) => setRun((r) => ({ ...r, water: v }))} color="var(--cobalt)" />
          {run.tool === 'dropper' && <button type="button" className="btn sm sun" onClick={drop}>滴一滴（+0.05 mL）</button>}
          <Slider label="眼睛高度" value={run.eye} min={-10} max={10} step={2} format={(v) => (v === 0 ? '平视' : v > 0 ? `俯视 ${v} cm` : `仰视 ${-v} cm`)} onChange={(v) => setRun((r) => ({ ...r, eye: v }))} color="var(--orange)" />
          <button type="button" className="btn sm sun" onClick={finalize}>定容完成</button>
        </>
      )}
      {run.step === 6 && pending && (
        <>
          <button type="button" className="btn sm" onClick={suck}>用滴管吸出多余的水</button>
          <button type="button" className="btn sm sun" onClick={reset}>倒掉，重新配制</button>
        </>
      )}
      {run.step === 7 && (
        <>
          <button type="button" className={`btn sm ${run.shaken ? '' : 'sun'}`} onClick={() => { sfx.splash(); start('shake', 2.4); }} disabled={busy || run.shaken}>盖塞，上下颠倒摇匀</button>
          <button type="button" className="btn sm" onClick={() => { sfx.pour(0.3); setRun((r) => ({ ...r, rewater: true })); }} disabled={busy || !run.shaken || run.rewater}>再加水到刻度线</button>
          <button type="button" className="btn sm sun" onClick={() => go(8)} disabled={busy || !run.shaken}>不加了，下一步：装瓶</button>
        </>
      )}
      {run.step === 8 && <button type="button" className={`btn sm ${run.bottled ? '' : 'sun'}`} onClick={() => { sfx.pour(0.8); start('bottle', 2.8); }} disabled={busy || run.bottled}>装瓶，贴标签</button>}
      <button type="button" className="btn sm ghost" onClick={reset}>重新开始</button>
      {entries.length > 0 && <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); sigRef.current = ' '; setEntries([]); }}>清空误差表</button>}
    </>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="配制一定物质的量浓度的溶液：容量瓶、烧杯、玻璃棒、胶头滴管">
      <rect width={W} height={H} fill={PAPER} />
      {stepsCard}
      {calcCard}
      {dataCard}
      {center}
      {table}
      {lens}
      {hud}
    </svg>
  );

  return (
    <ItemShell
      id="solution"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={controls}
      readout={
        <Readout items={[
          ['称取质量 m', `${fmt(run.m, run.bal === 'tray' ? 1 : 3)} g`],
          ['溶质 n', `${fmt(M.n, 4)} mol`],
          ['溶液温度', `${fmt(temp, 1)} °C`],
          ['实际浓度 c', run.fixed ? `${fmt(M.c, 4)} mol/L` : '—'],
        ]} />
      }
      side={
        <Problem
          q="配制 250 mL 0.4 mol/L 的 Na₂CO₃ 溶液。（1）需要 Na₂CO₃ 的物质的量；（2）需要 Na₂CO₃ 固体的质量；（3）从配好的溶液中取出 50 mL，其中 Na⁺ 的物质的量是多少？"
          fields={[{ label: '（1）n(Na₂CO₃)', answer: 0.1, unit: 'mol', tol: 0.005 }, { label: '（2）m(Na₂CO₃)', answer: 10.6, unit: 'g', tol: 0.05 }, { label: '（3）n(Na⁺)', answer: 0.04, unit: 'mol', tol: 0.005 }]}
          hint="n = c·V；m = n·M（Na₂CO₃ 的摩尔质量是 106 g/mol）；Na₂CO₃ = 2Na⁺ + CO₃²⁻，取出的 50 mL 浓度不变。"
          solution={<p>（1）n = c·V = 0.4 mol/L × 0.250 L = 0.1 mol。（2）m = n·M = 0.1 mol × 106 g/mol = 10.6 g。（3）取出的 50 mL 浓度不变：n(Na₂CO₃) = 0.4 × 0.050 = 0.02 mol，每个 Na₂CO₃ 电离出 2 个 Na⁺，所以 n(Na⁺) = 0.02 × 2 = 0.04 mol。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}

function describeErr(e: number) {
  return Math.abs(e) < 0.0005 ? '和目标正好一致' : e > 0 ? `偏高 ${fmt(e * 100, 2)} %` : `偏低 ${fmt(-e * 100, 2)} %`;
}
