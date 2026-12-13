import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', MUTED = '#6B6874';
const NA = 6.02; // 阿伏伽德罗常数，×10²³ mol⁻¹
const VM = 22.4; // 标准状况（0 ℃、101 kPa）下气体摩尔体积，L/mol
const VM_RT = 24.5; // 常温常压（25 ℃、101 kPa）下气体摩尔体积，L/mol

type El = 'H' | 'C' | 'O' | 'Na' | 'S' | 'Cl' | 'Fe';
const EL_COLOR: Record<El, string> = { H: '#FFFFFF', C: '#3A3843', O: ORANGE, Na: VIOLET, S: YELLOW, Cl: '#5BC98B', Fe: '#9AA3B5' };
const EL_LIGHT = new Set<El>(['C', 'Na']);
const ELECTRONS: Record<El, number> = { H: 1, C: 6, O: 8, Na: 11, S: 16, Cl: 17, Fe: 26 };
const RAD = (e: El) => (e === 'H' ? 0.72 : 1);

type Sub = {
  f: string; name: string; M: number; state: 'gas' | 'liquid' | 'solid'; solute: boolean; ionic?: boolean;
  atoms: [El, number][]; shape: [El, number, number][]; noGas: string; noSol: string;
};
type SubKey = 'H2O' | 'O2' | 'CO2' | 'Fe' | 'NaCl';
const SUBS: Record<SubKey, Sub> = {
  H2O: { f: 'H₂O', name: '水', M: 18, state: 'liquid', solute: false, atoms: [['H', 2], ['O', 1]], shape: [['O', 0, -0.3], ['H', -1.05, 0.55], ['H', 1.05, 0.55]], noGas: '标况下是液体', noSol: '水是溶剂' },
  O2: { f: 'O₂', name: '氧气', M: 32, state: 'gas', solute: false, atoms: [['O', 2]], shape: [['O', -0.85, 0], ['O', 0.85, 0]], noGas: '', noSol: '不配成溶液' },
  CO2: { f: 'CO₂', name: '二氧化碳', M: 44, state: 'gas', solute: false, atoms: [['C', 1], ['O', 2]], shape: [['O', -1.7, 0], ['C', 0, 0], ['O', 1.7, 0]], noGas: '', noSol: '不配成溶液' },
  Fe: { f: 'Fe', name: '铁', M: 56, state: 'solid', solute: false, atoms: [['Fe', 1]], shape: [['Fe', 0, 0]], noGas: '标况下是固体', noSol: '铁不溶于水' },
  NaCl: { f: 'NaCl', name: '氯化钠', M: 58.5, state: 'solid', solute: true, ionic: true, atoms: [['Na', 1], ['Cl', 1]], shape: [['Na', -0.85, 0], ['Cl', 0.85, 0]], noGas: '标况下是固体', noSol: '' },
};

const SOLUTES = {
  NaCl: { f: 'NaCl', name: '氯化钠', M: 58.5 },
  Na2CO3: { f: 'Na₂CO₃', name: '碳酸钠', M: 106 },
  KNO3: { f: 'KNO₃', name: '硝酸钾', M: 101 },
} satisfies Record<string, { f: string; name: string; M: number }>;
type SolKey = keyof typeof SOLUTES;
const FLASKS = [100, 250, 500, 1000]; // 容量瓶规格，mL

// —— 气体摩尔体积的三个陷阱 + 一个例子 ——
type GasCase = { id: string; cond: string; temp: string; f: string; name: string; state: 'gas' | 'liquid' | 'solid'; ok: boolean; vol: string; why: string[]; shape: [El, number, number][] };
const GAS_CASES: GasCase[] = [
  { id: 'o2', cond: '标准状况', temp: '0 ℃ · 101 kPa', f: 'O₂', name: '氧气', state: 'gas', ok: true, vol: '22.4 L', why: ['标况下 O₂ 是气体：', 'V = n × Vₘ = 1 × 22.4', '= 22.4 L。'], shape: SUBS.O2.shape },
  { id: 'h2o', cond: '标准状况', temp: '0 ℃ · 101 kPa', f: 'H₂O', name: '水', state: 'liquid', ok: false, vol: '约 18 mL', why: ['0 ℃ 时水不是气体（冰水', '混合物），1 mol 水只有', '约 18 mL。'], shape: SUBS.H2O.shape },
  { id: 'so3', cond: '标准状况', temp: '0 ℃ · 101 kPa', f: 'SO₃', name: '三氧化硫', state: 'solid', ok: false, vol: '约 40 mL', why: ['SO₃ 熔点 16.8 ℃、', '沸点 44.8 ℃，0 ℃ 时是', '固体，1 mol 只有约 40 mL。'], shape: [['S', 0, 0], ['O', -1.6, 0.95], ['O', 1.6, 0.95], ['O', 0, -1.7]] },
  { id: 'co2', cond: '常温常压', temp: '25 ℃ · 101 kPa', f: 'CO₂', name: '二氧化碳', state: 'gas', ok: false, vol: '约 24.5 L', why: [`常温常压下 Vₘ ≈ ${VM_RT}，`, `V = 1 × ${VM_RT} = ${VM_RT} L，`, `不是 ${VM} L。`], shape: SUBS.CO2.shape },
];

// —— 配制溶液时的误差判断 ——
type Verdict = 'up' | 'down' | 'same';
const VERDICT: Record<Verdict, string> = { up: '偏高', down: '偏低', same: '不变' };
const ERRS: { id: 'down' | 'up' | 'water'; title: string; ans: Verdict; why: string[] }[] = [
  { id: 'down', title: '① 定容时俯视刻度线', ans: 'up', why: ['俯视时实际液面低于刻度线，V 偏小，', 'n 不变，c = n / V 偏高。'] },
  { id: 'up', title: '② 定容时仰视刻度线', ans: 'down', why: ['仰视时实际液面高于刻度线，V 偏大，', 'n 不变，c = n / V 偏低。'] },
  { id: 'water', title: '③ 容量瓶里有少量蒸馏水', ans: 'same', why: ['少量水不改变溶质的 n；最后仍要定容', '到刻度线，V 也不变，c 不变。'] },
];

// —— 排版和数字格式 ——
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n: number) => String(n).replace('-', '⁻').replace(/\d/g, (d) => SUP[Number(d)]);
/** 粒子数：v 是以 10²³ 为单位的数（n × 6.02），写成 a×10ᵇ。 */
const sciN = (v: number) => {
  if (v <= 0) return '0';
  let e = Math.floor(Math.log10(v) + 1e-9), m = v / Math.pow(10, e);
  if (m >= 9.995) { m /= 10; e += 1; }
  return `${fmt(m, 3)}×10${sup(e + 23)}`;
};
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

type Q = 'm' | 'N' | 'V' | 'c';
const HUB = { x: 255, y: 250 }, D0 = 66, D1 = 150, NMAX = 10, CMAX = 2;
const SPOKE: Record<Q, { dx: number; dy: number; title: string; color: string; box: [number, number] }> = {
  m: { dx: -0.82, dy: -0.572, title: '质量 m', color: BLUE, box: [84, 108] },
  N: { dx: 0.82, dy: -0.572, title: '粒子数 N', color: VIOLET, box: [426, 108] },
  V: { dx: -0.82, dy: 0.572, title: '气体体积 V', color: ORANGE, box: [84, 392] },
  c: { dx: 0.82, dy: 0.572, title: '溶液浓度 c', color: GREEN, box: [426, 392] },
};
const QS: Q[] = ['m', 'N', 'V', 'c'];
/** 沿辐条走 d 像素后的位置。 */
const along = (q: Q, d: number): [number, number] => [HUB.x + SPOKE[q].dx * d, HUB.y + SPOKE[q].dy * d];
/** 箭头：尖端在 (x, y)，朝 (ux, uy) 方向。 */
const arrowHead = (x: number, y: number, ux: number, uy: number, color: string) => (
  <path d={`M${x} ${y}L${x - ux * 13 - uy * 7} ${y - uy * 13 + ux * 7}L${x - ux * 13 + uy * 7} ${y - uy * 13 - ux * 7}Z`} fill={color} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
);
/** 一个分子的示意：原子按 shape 摆放，s 是重原子的半径。 */
function molecule(f: string, x: number, y: number, s: number, key: string) {
  const sh = (GAS_CASES.find((g) => g.f === f)?.shape ?? SUBS[Object.keys(SUBS).find((k) => SUBS[k as SubKey].f === f) as SubKey]?.shape ?? []) as [El, number, number][];
  return (
    <g key={key}>
      {sh.map(([e, dx, dy], i) => (
        <g key={i}>
          <circle cx={x + dx * s} cy={y + dy * s} r={RAD(e) * s} fill={EL_COLOR[e]} stroke={INK} strokeWidth="1.5" />
          {s >= 7 && <text x={x + dx * s} y={y + dy * s + 3.5} fontSize="10" fontWeight="900" textAnchor="middle" fill={EL_LIGHT.has(e) ? '#fff' : INK}>{e}</text>}
        </g>
      ))}
    </g>
  );
}

const atomsText = (s: Sub) => s.atoms.map(([e, k]) => `${k} 个 ${e}`).join(' + ');
const atomTotal = (s: Sub) => s.atoms.reduce((a, [, k]) => a + k, 0);
const electronTotal = (s: Sub) => s.atoms.reduce((a, [e, k]) => a + ELECTRONS[e] * k, 0);

type Mode = 'net' | 'gas' | 'sol';

export default function Mole() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('net');
  const [subKey, setSubKey] = useState<SubKey>('H2O');
  const [known, setKnown] = useState<Q>('m');
  const [n, setN] = useState(1); // mol，0.1 一档（质量、粒子数、气体体积作已知时）
  const [c, setC] = useState(0.1); // mol/L（溶液浓度作已知时）
  const [vaq, setVaq] = useState(1); // L，溶液体积
  const [gasAns, setGasAns] = useState<Record<string, 'yes' | 'no'>>({ o2: 'yes' });
  const [solKey, setSolKey] = useState<SolKey>('NaCl');
  const [vfl, setVfl] = useState(250); // 容量瓶规格，mL
  const [csol, setCsol] = useState(0.1); // 要配的浓度，mol/L
  const [errAns, setErrAns] = useState<Record<string, Verdict>>({});
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const seen = useRef({ m36: false, n2: false });
  const { tasks, complete } = useTasks('mole', [
    '「换算」：选质量作已知，把 m 调到 36 g 读出 n；再选粒子数作已知，把 N 调到 1.204×10²⁴，看 n 是不是还是 2 mol',
    '「气体」：判断 3 种情况下 1 mol 物质的体积能不能用 22.4 L/mol 算，全部答对',
    '「溶液」：判断俯视、仰视、瓶内有水对所配溶液浓度的影响，全部答对',
    '算出练一练里的答案',
  ]);

  // ---------- 换算网络：所有量都由 n 算出来 ----------
  const S = SUBS[subKey];
  const nn = known === 'c' ? c * vaq : n;
  const m = nn * S.M, N = nn * NA, V = nn * VM, cc = nn / vaq;
  const enabled: Record<Q, boolean> = { m: true, N: true, V: S.state === 'gas', c: S.solute };
  const frac: Record<Q, number> = { m: nn / NMAX, N: nn / NMAX, V: nn / NMAX, c: clamp((known === 'c' ? c : cc) / CMAX, 0, 1) };
  const valText: Record<Q, string> = {
    m: `${fmt(m, 1)} g`,
    N: `${sciN(N)} 个`,
    V: enabled.V ? `${fmt(V, 1)} L` : `✘ ${S.noGas}`,
    c: enabled.c ? `${fmt(cc, 3)} mol/L` : `✘ ${S.noSol}`,
  };
  const nStr = fmt(nn, 3);
  const knownName: Record<Q, string> = { m: `质量 m = ${fmt(m, 1)} g`, N: `粒子数 N = ${sciN(N)} 个`, V: `气体体积 V = ${fmt(V, 1)} L`, c: `浓度 c = ${fmt(c, 2)} mol/L` };

  // 任务一：同一个 n（2 mol 水）分别从质量、粒子数两条路得到
  const checkSeen = (q: Q, nv: number, k: SubKey) => {
    if (q === 'm' && k === 'H2O' && Math.abs(nv * 18 - 36) < 1e-6) seen.current.m36 = true;
    if (q === 'N' && Math.abs(nv - 2) < 1e-9) seen.current.n2 = true;
    if (seen.current.m36 && seen.current.n2) complete(0);
  };
  const putN = (v: number) => {
    const nv = clamp(Math.round(v * 10) / 10, 0, NMAX);
    setN(nv);
    checkSeen(known, nv, subKey);
  };
  const putC = (v: number) => setC(clamp(Math.round(v * 20) / 20, 0.05, CMAX));
  const choose = (q: Q) => {
    if (!enabled[q]) {
      sfx.fail();
      setNote({ text: q === 'V' ? <>{S.f} {S.noGas}，不是气体，<b>不能用 22.4 L/mol</b> 换算体积。换一种气体（比如 O₂）试试。</> : <>{S.f}：{S.noSol}，这里不算它的物质的量浓度。换 NaCl 试试。</>, mood: 'oops' });
      return;
    }
    if (q === known) return;
    sfx.tap();
    if (q === 'c') putC(nn / vaq);
    else {
      const nv = known === 'c' ? clamp(Math.round(nn * 10) / 10, 0, NMAX) : n;
      if (known === 'c') setN(nv);
      checkSeen(q, nv, subKey);
    }
    setKnown(q);
    setNote(null);
  };
  const grab = (q: Q) => (e: React.PointerEvent) => {
    if (q !== known) { choose(q); return; }
    sfx.tap();
    let last = -1;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const d = (p.x - HUB.x) * SPOKE[q].dx + (p.y - HUB.y) * SPOKE[q].dy;
      const f = clamp((d - D0) / (D1 - D0), 0, 1);
      const v = q === 'c' ? Math.round(f * CMAX * 20) / 20 : Math.round(f * NMAX * 10) / 10;
      if (v === last) return;
      last = v;
      sfx.tick(f);
      if (q === 'c') putC(v); else putN(v);
    });
  };
  const changeSub = (k: SubKey) => {
    sfx.tap();
    setSubKey(k);
    setNote(null);
    if ((known === 'V' && SUBS[k].state !== 'gas') || (known === 'c' && !SUBS[k].solute)) setKnown('m');
  };

  // ---------- 气体 ----------
  const gasRight = (id: string) => gasAns[id] === (GAS_CASES.find((g) => g.id === id)?.ok ? 'yes' : 'no');
  const gasDone = GAS_CASES.slice(1).every((g) => gasRight(g.id));
  const answerGas = (id: string, v: 'yes' | 'no') => {
    const g = GAS_CASES.find((x) => x.id === id)!;
    const right = (v === 'yes') === g.ok;
    setGasAns({ ...gasAns, [id]: v });
    setNote(null);
    if (right) { sfx.ding(); if (GAS_CASES.slice(1).every((x) => (x.id === id ? true : gasRight(x.id)))) { sfx.success(); complete(1); } }
    else sfx.fail();
  };

  // ---------- 溶液 ----------
  const sol = SOLUTES[solKey];
  const vL = vfl / 1000;
  const nSol = csol * vL, mSol = nSol * sol.M;
  const errRight = (id: string) => errAns[id] === ERRS.find((x) => x.id === id)?.ans;
  const errDone = ERRS.every((x) => errRight(x.id));
  const answerErr = (id: string, v: Verdict) => {
    const right = v === ERRS.find((x) => x.id === id)?.ans;
    setErrAns({ ...errAns, [id]: v });
    setNote(null);
    if (right) { sfx.ding(); if (ERRS.every((x) => (x.id === id ? true : errRight(x.id)))) { sfx.success(); complete(2); } }
    else sfx.fail();
  };
  const view = (errAns.down ? 'down' : errAns.up ? 'up' : errAns.water ? 'water' : 'level') as 'down' | 'up' | 'water' | 'level';

  // ---------- 讲解 ----------
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
  const outs = () => {
    const parts: ReactNode[] = [];
    if (known !== 'm') parts.push(<>m = n × M = {nStr} × {S.M} = <b>{fmt(m, 1)} g</b></>);
    if (known !== 'N') parts.push(<>N = n × Nₐ = {nStr} × 6.02×10²³ = <b>{sciN(N)} 个</b></>);
    if (enabled.V && known !== 'V') parts.push(<>V = n × Vₘ = {nStr} × 22.4 = <b>{fmt(V, 1)} L</b>（标准状况）</>);
    if (enabled.c && known !== 'c') parts.push(<>c = n / V(aq) = {nStr} ÷ {fmt(vaq, 2)} = <b>{fmt(cc, 3)} mol/L</b></>);
    return parts.map((p, i) => <span key={i}>{i ? '；' : ''}{p}</span>);
  };
  const talk = ((): { text: ReactNode; mood: Mood } => {
    if (note) return note;
    if (mode === 'gas') {
      if (gasDone) return { text: <>全部答对！<b>22.4 L/mol 只适用于标准状况（0 ℃、101 kPa）下的气体</b>。标况下 H₂O 是液体、SO₃ 是固体，1 mol 只占几十毫升；常温常压（25 ℃、101 kPa）下气体摩尔体积约 <b>24.5 L/mol</b>。看到「标准状况」和「气体」两个条件才能用 22.4。</>, mood: 'wow' };
      const k = GAS_CASES.slice(1).filter((g) => gasRight(g.id)).length;
      const wrong = GAS_CASES.slice(1).find((g) => gasAns[g.id] && !gasRight(g.id));
      if (wrong) return { text: <>{wrong.f}（{wrong.cond}）答错了：{wrong.why}记住 <b>22.4 L/mol 的前提是标准状况下的气体</b>。</>, mood: 'oops' };
      return { text: <>气体摩尔体积 Vₘ = 22.4 L/mol 的前提是<b>标准状况下的气体</b>。先看例题 O₂，再逐张卡片判断：1 mol 这种物质的体积能不能用 22.4 L 来算？已答对 {k} / 3。</>, mood: 'think' };
    }
    if (mode === 'sol') {
      const calc = <>配制 <b>{vfl} mL {fmt(csol, 2)} mol/L</b> 的{sol.name}溶液：n = c × V(aq) = {fmt(csol, 2)} × {fmt(vL, 2)} = <b>{fmt(nSol, 4)} mol</b>；m = n × M = {fmt(nSol, 4)} × {sol.M} = <b>{fmt(mSol, 4)} g</b>，要称取 {fmt(mSol, 2)} g。</>;
      if (errDone) return { text: <>{calc} 误差分析只看 n 和 V：<b>n 偏大或 V 偏小 → c 偏高；n 偏小或 V 偏大 → c 偏低；n、V 都不变 → c 不变</b>。</>, mood: 'wow' };
      const wrong = ERRS.find((x) => errAns[x.id] && !errRight(x.id));
      if (wrong) return { text: <>{wrong.title.slice(2)}：你选了「{VERDICT[errAns[wrong.id]]}」，不对。{wrong.why}</>, mood: 'oops' };
      return { text: <>{calc} 右边三道判断题：这些操作会让所配溶液的浓度偏高、偏低，还是不变？先想 n 和 V 怎么变。</>, mood: 'think' };
    }
    if (nn === 0) return { text: <>滑块拖到 0：n = 0 mol，m、N、V、c 也都是 0。0 mol 就是没有这种粒子。往右拖，看看它们怎么一起变。</>, mood: 'think' };
    const head: Record<Q, ReactNode> = {
      m: <>已知质量 m = {fmt(m, 1)} g，摩尔质量 M({S.f}) = {S.M} g/mol。① n = m / M = {fmt(m, 1)} ÷ {S.M} = <b>{nStr} mol</b>。</>,
      N: <>已知粒子数 N = {sciN(N)} 个。① n = N / Nₐ = {sciN(N)} ÷ (6.02×10²³) = <b>{nStr} mol</b>。</>,
      V: <>已知标准状况下气体体积 V = {fmt(V, 1)} L。① n = V / Vₘ = {fmt(V, 1)} ÷ 22.4 = <b>{nStr} mol</b>。</>,
      c: <>已知浓度 c = {fmt(c, 2)} mol/L、体积 V(aq) = {fmt(vaq, 2)} L。① n = c × V(aq) = {fmt(c, 2)} × {fmt(vaq, 2)} = <b>{nStr} mol</b>。</>,
    };
    const tail = allDone
      ? <> 总结：<b>n 是中心</b>——n = m/M = N/Nₐ = V/Vₘ = c·V(aq)；Vₘ = 22.4 L/mol 只用于标准状况下的气体。</>
      : <> 右下角：1 个 {S.f} 含 {atomsText(S)}，所以 {nStr} mol {S.f} 含 {S.atoms.map(([e, k]) => `${fmt(nn * k, 3)} mol ${e}`).join('、')}。</>;
    const onTarget = known === 'm' && subKey === 'H2O' && Math.abs(m - 36) < 1e-6;
    return { text: <>{head[known]} ② 再由 n 换算：{outs()}。{tail}</>, mood: onTarget ? 'wow' : 'happy' };
  })();

  // ---------- 换算网络画面 ----------
  const path: { t: string; s: string }[] = [];
  if (known === 'm') path.push({ t: '① n = m / M', s: `= ${fmt(m, 1)} g ÷ ${S.M} g/mol = ${nStr} mol` });
  else if (known === 'N') path.push({ t: '① n = N / Nₐ', s: `= ${sciN(N)} ÷ 6.02×10²³ = ${nStr} mol` });
  else if (known === 'V') path.push({ t: '① n = V / Vₘ', s: `= ${fmt(V, 1)} L ÷ 22.4 L/mol = ${nStr} mol` });
  else path.push({ t: '① n = c × V(aq)', s: `= ${fmt(c, 2)} mol/L × ${fmt(vaq, 2)} L = ${nStr} mol` });
  let stepNo = 1;
  const addStep = (t: string, s: string) => path.push({ t: `${'①②③④'[stepNo++]} ${t}`, s });
  if (known !== 'm') addStep('m = n × M', `= ${nStr} mol × ${S.M} g/mol = ${fmt(m, 1)} g`);
  if (known !== 'N') addStep('N = n × Nₐ', `= ${nStr} mol × 6.02×10²³ = ${sciN(N)} 个`);
  if (enabled.V && known !== 'V') addStep('V = n × Vₘ', `= ${nStr} mol × 22.4 L/mol = ${fmt(V, 1)} L`);
  if (enabled.c && known !== 'c') addStep('c = n / V(aq)', `= ${nStr} mol ÷ ${fmt(vaq, 2)} L = ${fmt(cc, 3)} mol/L`);

  const unitWord = S.ionic ? '离子' : '原子';
  const compRows: [string, string, string][] = S.atoms.map(([e, k]) => [S.ionic ? `${e}${e === 'Na' ? '⁺' : '⁻'}` : `${e} ${unitWord}`, `${nStr} × ${k} = ${fmt(nn * k, 3)} mol`, EL_COLOR[e]]);
  if (S.atoms.length > 1) compRows.push([`${unitWord}总数`, `${nStr} × ${atomTotal(S)} = ${fmt(nn * atomTotal(S), 3)} mol`, '#C9C6D1']);
  compRows.push(['电子', `${nStr} × ${electronTotal(S)} = ${fmt(nn * electronTotal(S), 3)} mol`, '#BFE6FF']);

  const netStage = (
    <g>
      <text x="14" y="22" fontSize="13" fontWeight="700" fill={MUTED}>以 n 为中心：n = m / M = N / Nₐ = V / Vₘ = c × V(aq)<tspan dx="10" fontWeight="500">点数值牌换「已知」，拖黄色滑块改数值</tspan></text>
      <text x={HUB.x} y={HUB.y - 52} fontSize="12" textAnchor="middle" fill={MUTED}>物质的量</text>
      {QS.map((q) => {
        const sp = SPOKE[q], on = enabled[q], sel = known === q;
        const color = on ? sp.color : '#C9C6D1';
        const [x0, y0] = along(q, 44), [x1, y1] = along(q, 196);
        const [hx, hy] = along(q, D0 + frac[q] * (D1 - D0));
        const [mx, my] = along(q, 108);
        const lx = mx - Math.sign(sp.dx) * 0.572 * 34, ly = my + Math.sign(sp.dy) * 0.82 * 34;
        const factor = q === 'm' ? (sel ? '÷ M' : '× M') : q === 'N' ? (sel ? '÷ Nₐ' : '× Nₐ') : q === 'V' ? (sel ? '÷ Vₘ' : '× Vₘ') : sel ? '× V(aq)' : '÷ V(aq)';
        const [ax, ay] = sel ? along(q, 50) : along(q, 158);
        const ux = sel ? -sp.dx : sp.dx, uy = sel ? -sp.dy : sp.dy;
        return (
          <g key={q}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={color} strokeWidth={sel ? 5 : 3.5} strokeDasharray={on ? undefined : '6 6'} strokeLinecap="round" />
            {on && arrowHead(ax, ay, ux, uy, color)}
            {on && <text x={lx} y={ly + 5} fontSize="14" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{factor}</text>}
            <g className="handle" onPointerDown={() => choose(q)}>
              <rect x={sp.box[0] - 70} y={sp.box[1] - 25} width="140" height="50" rx="6" fill={sel ? YELLOW : on ? '#fff' : '#F4F1EA'} stroke={on ? INK : '#C9C6D1'} strokeWidth={sel ? 3 : 2} />
              <text x={sp.box[0]} y={sp.box[1] - 7} fontSize="12" fontWeight="700" textAnchor="middle" fill={on ? MUTED : '#A9A6B3'}>{sp.title}{sel ? '（已知）' : ''}</text>
              <text x={sp.box[0]} y={sp.box[1] + 14} fontSize={on ? 16 : 13} fontWeight="900" textAnchor="middle" fill={on ? INK : '#A9A6B3'} fontFamily={on ? 'var(--num)' : undefined}>{valText[q]}</text>
            </g>
            {on && (
              <g className="handle" onPointerDown={grab(q)}>
                <circle cx={hx} cy={hy} r="22" fill="transparent" />
                {sel && <circle cx={hx} cy={hy} r="17" fill="none" stroke={ORANGE} strokeWidth="3" className="hint-ring" />}
                <circle cx={hx} cy={hy} r="11" fill={sel ? YELLOW : '#fff'} stroke={INK} strokeWidth="2.5" />
              </g>
            )}
          </g>
        );
      })}
      <circle cx={HUB.x} cy={HUB.y} r="40" fill={INK} />
      <text x={HUB.x} y={HUB.y - 2} fontSize="26" fontWeight="900" textAnchor="middle" fill="#fff" fontStyle="italic">n</text>
      <text x={HUB.x} y={HUB.y + 19} fontSize="15" fontWeight="700" textAnchor="middle" fill={YELLOW} fontFamily="var(--num)">{nStr} mol</text>

      {/* 计算路径：每一步都代入当前数字 */}
      <g transform="translate(512 36)">
        <rect width="298" height="200" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="14" fontWeight="700">计算路径<tspan dx="8" fontSize="12" fontWeight="500" fill={MUTED}>已知：{knownName[known]}</tspan></text>
        {path.map((p, i) => (
          <g key={i} transform={`translate(12 ${46 + i * 40})`}>
            <text fontSize="14" fontWeight="700" fill={i === 0 ? BLUE : INK}>{p.t}</text>
            <text y="19" fontSize="13" fontFamily="var(--num)">{p.s}</text>
          </g>
        ))}
      </g>

      {/* 微观组成：1 个粒子里有什么，n mol 里就有多少 mol */}
      <g transform="translate(512 246)">
        <rect width="298" height="206" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="14" fontWeight="700">微观组成<tspan dx="8" fontSize="12" fontWeight="500" fill={MUTED}>1 个 {S.f} {S.ionic ? '化学式单位' : S.atoms.length === 1 ? '原子' : '分子'}</tspan></text>
        {molecule(S.f, 258, 32, 8, 'icon')}
        <text x="12" y="58" fontSize="13">{atomsText(S)}，共 {atomTotal(S)} 个{unitWord}、{electronTotal(S)} 个电子</text>
        <line x1="12" x2="286" y1="70" y2="70" stroke={INK} strokeOpacity="0.2" />
        <text x="12" y="92" fontSize="13" fontWeight="700">{nStr} mol {S.f} 含有：</text>
        {compRows.map(([label, calc, color], i) => (
          <g key={label} transform={`translate(12 ${114 + i * 24})`}>
            <circle cx="7" cy="-4" r="6" fill={color} stroke={INK} strokeWidth="1.5" />
            <text x="20" y="0" fontSize="13" fontWeight="700">{label}</text>
            <text x="104" y="0" fontSize="13" fontFamily="var(--num)">{calc}</text>
          </g>
        ))}
      </g>
    </g>
  );

  // ---------- 气体画面 ----------
  const stateWord = { gas: '气体', liquid: '液体', solid: '固体' };
  const gasPicture = (g: GasCase) => {
    // 气体：分子散开；液体：分子挤在底部；固体：排成整齐的晶格
    const pts = g.state === 'gas' ? [[24, 24], [72, 18], [122, 30], [154, 22], [42, 56], [92, 50], [136, 62], [22, 80], [66, 84], [112, 82]]
      : g.state === 'liquid' ? [[24, 64], [50, 68], [76, 62], [102, 68], [128, 64], [152, 70], [36, 82], [62, 84], [88, 80], [114, 84], [140, 82]]
        : [[30, 30], [62, 30], [94, 30], [126, 30], [46, 52], [78, 52], [110, 52], [142, 52], [30, 74], [62, 74], [94, 74], [126, 74]];
    return (
      <g>
        {g.state === 'liquid' && <path d="M11 58q9 -4 18 0t18 0t18 0t18 0t18 0t18 0t18 0t18 0t18 0V177H11Z" fill="#BFE6FF" opacity="0.7" />}
        {pts.map(([x, y], i) => molecule(g.f, x, y, 5.5, `${g.id}${i}`))}
      </g>
    );
  };
  const gasRightN = GAS_CASES.slice(1).filter((g) => gasRight(g.id)).length;
  const gasStage = (
    <g>
      <text x="14" y="22" fontSize="13" fontWeight="700" fill={MUTED}>气体摩尔体积 Vₘ = 22.4 L/mol：只适用于标准状况（0 ℃、101 kPa）下的气体</text>
      {GAS_CASES.map((g, i) => {
        const ans = gasAns[g.id], answered = !!ans, right = answered && gasRight(g.id), eg = i === 0;
        return (
          <g key={g.id} transform={`translate(${10 + i * 201} 60)`}>
            <rect width="195" height="312" rx="6" fill="#fff" stroke={right ? GREEN : answered ? RED : INK} strokeWidth="2.5" />
            <rect x="10" y="10" width="175" height="36" rx="4" fill={g.cond === '标准状况' ? '#E8F0FF' : '#FFF1D6'} stroke={INK} strokeWidth="1.5" />
            <text x="97" y="26" fontSize="13" fontWeight="700" textAnchor="middle">{g.cond}</text>
            <text x="97" y="41" fontSize="11" textAnchor="middle" fill={MUTED}>{g.temp}</text>
            {eg && <g><rect x="148" y="2" width="44" height="20" rx="10" fill={INK} /><text x="170" y="16" fontSize="11" fontWeight="700" textAnchor="middle" fill="#fff">例题</text></g>}
            <text x="62" y="73" fontSize="24" fontWeight="900" textAnchor="middle">{g.f}</text>
            <text x="132" y="71" fontSize="14" fontWeight="700" textAnchor="middle" fill={MUTED}>{g.name}</text>
            <rect x="10" y="82" width="175" height="96" rx="4" fill="#F4F1EA" stroke={INK} strokeWidth="1.5" strokeDasharray={answered ? undefined : '5 4'} />
            {answered ? <g transform="translate(10 82)">{gasPicture(g)}</g> : (<><text x="97" y="134" fontSize="40" fontWeight="900" textAnchor="middle" fill="#C9C6D1">?</text><text x="97" y="160" fontSize="12" textAnchor="middle" fill={MUTED}>先想：这时它是气体吗？</text></>)}
            <text x="97" y="196" fontSize="13" fontWeight="700" textAnchor="middle" fill={answered ? INK : '#C9C6D1'}>状态：{answered ? stateWord[g.state] : '？'}</text>
            <text x="97" y="214" fontSize="12" textAnchor="middle">1 mol 的体积能用 22.4 L 算吗？</text>
            {(['yes', 'no'] as const).map((v, k) => {
              const picked = ans === v, ok = picked && right;
              return (
                <g key={v} className={eg ? '' : 'handle'} onPointerDown={() => { if (!eg) answerGas(g.id, v); }}>
                  <rect x={10 + k * 91} y="222" width="84" height="28" rx="5" fill={picked ? (ok ? GREEN : RED) : '#fff'} stroke={INK} strokeWidth="2" />
                  <text x={52 + k * 91} y="241" fontSize="13" fontWeight="700" textAnchor="middle" fill={picked ? '#fff' : INK}>{v === 'yes' ? '能用 22.4' : '不能用'}</text>
                </g>
              );
            })}
            {answered && (
              <g>
                <text x="97" y="266" fontSize="12" fontWeight="700" textAnchor="middle" fill={right ? GREEN : RED}>{right ? '✔ 答对了' : '✘ 答错了'}</text>
                {g.why.map((t, k) => <text key={k} x="10" y={282 + k * 13} fontSize="11">{t}</text>)}
              </g>
            )}
          </g>
        );
      })}
      <g transform="translate(10 384)">
        <rect width="800" height="68" rx="6" fill={INK} />
        {gasDone ? (
          <>
            <text x="14" y="27" fontSize="14" fontWeight="700" fill={YELLOW}>结论：22.4 L/mol 是标准状况（0 ℃、101 kPa）下 1 mol 气体所占的体积</text>
            <text x="14" y="51" fontSize="13" fill="#fff">标况下 H₂O（液体）、SO₃（固体）不能用；常温常压下 Vₘ ≈ {VM_RT} L/mol。两个条件缺一不可。</text>
          </>
        ) : (
          <>
            <text x="14" y="27" fontSize="14" fontWeight="700" fill={YELLOW}>判断规则：V = n × Vₘ，只有「标准状况」+「气体」同时满足才能用 22.4 L/mol</text>
            <text x="14" y="51" fontSize="13" fill="#fff">先看例题 O₂，再判断右边三张卡片：已答对 {gasRightN} / 3。答错不要紧，卡片会告诉你那时它是什么状态。</text>
          </>
        )}
      </g>
    </g>
  );

  // ---------- 溶液画面 ----------
  const eyeY = view === 'down' ? 56 : view === 'up' ? 144 : 100;
  const slope = (100 - eyeY) / 60; // 视线每向右 1 像素下降多少
  const menY = 100 + slope * 20; // 视线与瓶颈中线相交处：实际液面
  const solStage = (
    <g>
      <text x="14" y="22" fontSize="13" fontWeight="700" fill={MUTED}>配制一定物质的量浓度的溶液：c = n / V(aq)，n = c × V(aq)，m = n × M</text>
      <rect x="108" y="68" width="44" height="16" rx="3" fill="#C9CFDB" stroke={INK} strokeWidth="2.5" />
      <path d="M114 84V241.8A88 88 0 1 0 146 241.8V84" fill="#fff" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M116 118V241.8A86 86 0 1 0 144 241.8V118Z" fill="#BFE6FF" />
      <line x1="106" x2="154" y1="118" y2="118" stroke={INK} strokeWidth="2.5" />
      <line x1="82" x2="104" y1="118" y2="118" stroke={INK} strokeWidth="1.5" />
      <text x="60" y="122" fontSize="12" fontWeight="700" textAnchor="middle">刻度线</text>
      <text x="130" y="330" fontSize="16" fontWeight="900" textAnchor="middle">{vfl} mL</text>
      <text x="130" y="350" fontSize="12" textAnchor="middle" fill={MUTED}>20 ℃</text>
      <text x="130" y="446" fontSize="12" textAnchor="middle" fill={MUTED}>容量瓶只有一个刻度线</text>

      <g transform="translate(250 60)">
        <rect width="216" height="190" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="14" fontWeight="700">计算 · {sol.name} {sol.f}</text>
        <text x="12" y="44" fontSize="13">浓度 c = <tspan fontFamily="var(--num)" fontWeight="700">{fmt(csol, 2)}</tspan> mol/L</text>
        <text x="12" y="62" fontSize="13">体积 V = <tspan fontFamily="var(--num)" fontWeight="700">{vfl}</tspan> mL = <tspan fontFamily="var(--num)" fontWeight="700">{fmt(vL, 2)}</tspan> L</text>
        <text x="12" y="88" fontSize="14" fontWeight="700" fill={BLUE}>① n = c × V(aq)</text>
        <text x="12" y="106" fontSize="13" fontFamily="var(--num)">= {fmt(csol, 2)} × {fmt(vL, 2)} = {fmt(nSol, 4)} mol</text>
        <text x="12" y="130" fontSize="14" fontWeight="700" fill={BLUE}>② m = n × M</text>
        <text x="12" y="148" fontSize="13" fontFamily="var(--num)">= {fmt(nSol, 4)} mol × {sol.M} = {fmt(mSol, 4)} g</text>
        <text x="12" y="174" fontSize="14" fontWeight="900" fill={GREEN}>称取 {sol.f} 固体 {fmt(mSol, 2)} g</text>
      </g>

      {/* 情景图：定容时视线、刻度线、实际液面的关系 */}
      <g transform="translate(250 262)">
        <rect width="216" height="190" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="700">情景图 · {view === 'down' ? '俯视' : view === 'up' ? '仰视' : view === 'water' ? '瓶内有少量水' : '平视（正确）'}</text>
        <line x1="100" y1="38" x2="100" y2="150" stroke={INK} strokeWidth="3" />
        <line x1="140" y1="38" x2="140" y2="150" stroke={INK} strokeWidth="3" />
        <rect x="102" y={menY} width="36" height={150 - menY} fill="#BFE6FF" />
        <path d={`M102 ${menY}q9 4 18 0q9 -4 18 0`} fill="none" stroke={BLUE} strokeWidth="2" />
        <line x1="84" x2="156" y1="100" y2="100" stroke={INK} strokeWidth="2" />
        <text x="160" y="104" fontSize="11" fontWeight="700">刻度线</text>
        {Math.abs(menY - 100) > 1 && <text x="160" y={menY + 4} fontSize="11" fontWeight="700" fill={RED}>实际液面</text>}
        <line x1="54" y1={eyeY} x2="140" y2={100 + slope * 40} stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" />
        <g transform={`translate(40 ${eyeY})`}>
          <path d="M-14 0q14 -12 28 0q-14 12 -28 0z" fill="#fff" stroke={INK} strokeWidth="2" />
          <circle r="4" fill={INK} />
        </g>
        <text x="40" y={eyeY - 13} fontSize="11" textAnchor="middle" fill={MUTED}>眼睛</text>
        <text x="108" y="172" fontSize="11" textAnchor="middle" fill={MUTED}>{view === 'down' ? '视线向下斜，液面在刻度线下' : view === 'up' ? '视线向上斜，液面在刻度线上' : view === 'water' ? '少量水不影响 n，定容后 V 不变' : '视线与刻度线、液面齐平'}</text>
      </g>

      <g transform="translate(482 60)">
        <rect width="328" height="392" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="14" fontWeight="700">误差判断<tspan dx="8" fontSize="12" fontWeight="500" fill={MUTED}>这些操作对所配溶液浓度的影响</tspan></text>
        {ERRS.map((e, i) => {
          const ans = errAns[e.id], answered = !!ans, right = answered && errRight(e.id);
          return (
            <g key={e.id} transform={`translate(10 ${40 + i * 116})`}>
              <rect width="308" height="108" rx="5" fill="#F4F1EA" stroke={answered ? (right ? GREEN : RED) : INK} strokeWidth="2" />
              <text x="10" y="22" fontSize="13" fontWeight="700">{e.title}</text>
              {(['up', 'down', 'same'] as Verdict[]).map((v, k) => {
                const picked = ans === v, ok = picked && right;
                return (
                  <g key={v} className="handle" onPointerDown={() => answerErr(e.id, v)}>
                    <rect x={10 + k * 72} y="30" width="64" height="26" rx="5" fill={picked ? (ok ? GREEN : RED) : '#fff'} stroke={INK} strokeWidth="2" />
                    <text x={42 + k * 72} y="48" fontSize="13" fontWeight="700" textAnchor="middle" fill={picked ? '#fff' : INK}>{VERDICT[v]}</text>
                  </g>
                );
              })}
              {answered ? (
                <>
                  <text x="226" y="48" fontSize="12" fontWeight="700" fill={right ? GREEN : RED}>{right ? '✔ 答对了' : `✘ 应为${VERDICT[e.ans]}`}</text>
                  {e.why.map((t, k) => <text key={k} x="10" y={74 + k * 14} fontSize="11.5">{t}</text>)}
                </>
              ) : (
                <text x="10" y="78" fontSize="12" fill={MUTED}>想一想：n 和 V 怎么变？</text>
              )}
            </g>
          );
        })}
      </g>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="物质的量：换算网络、气体摩尔体积和溶液配制">
      <rect width={W} height={H} fill="#FFFDF8" />
      {mode === 'net' && netStage}
      {mode === 'gas' && gasStage}
      {mode === 'sol' && solStage}
    </svg>
  );
  const lastGas = [...GAS_CASES].reverse().find((g) => gasAns[g.id]);
  const items: [string, ReactNode][] = mode === 'gas'
    ? [['气体摩尔体积 Vₘ', '22.4 L/mol'], ['1 mol 的体积', lastGas ? lastGas.vol : '—'], [`${lastGas?.f ?? ''} 的状态`, lastGas ? stateWord[lastGas.state] : '—'], ['答对', `${gasRightN} / 3`]]
    : mode === 'sol'
      ? [['浓度 c', `${fmt(csol, 2)} mol/L`], ['溶液体积 V', `${vfl} mL`], ['溶质的量 n', `${fmt(nSol, 4)} mol`], ['需称取 m', `${fmt(mSol, 2)} g`]]
      : [['物质的量 n', `${nStr} mol`], ['质量 m', `${fmt(m, 1)} g`], ['粒子数 N', `${sciN(N)} 个`], enabled.V ? ['气体体积 V', `${fmt(V, 1)} L`] : enabled.c ? ['溶液浓度 c', `${fmt(cc, 3)} mol/L`] : ['摩尔质量 M', `${S.M} g/mol`]];

  return (
    <ItemShell
      id="mole"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setNote(null); }} options={[['net', '换算'], ['gas', '气体'], ['sol', '溶液']]} />
          {mode === 'net' && (
            <>
              <Seg value={subKey} onChange={changeSub} options={(Object.keys(SUBS) as SubKey[]).map((k) => [k, SUBS[k].f])} />
              {known === 'c'
                ? <Slider label="浓度 c" value={c} min={0.05} max={CMAX} step={0.05} unit="mol/L" format={(v) => fmt(v, 2)} onChange={putC} color="var(--green)" />
                : <Slider label={known === 'm' ? '质量 m' : known === 'N' ? '粒子数 N' : '气体体积 V'} value={n} min={0} max={NMAX} step={0.1} unit={known === 'm' ? 'g' : known === 'N' ? '个' : 'L'} format={(v) => (known === 'm' ? fmt(v * S.M, 1) : known === 'N' ? sciN(v * NA) : fmt(v * VM, 1))} onChange={putN} color="var(--sun)" />}
              {enabled.c && <Slider label="溶液体积 V(aq)" value={vaq} min={0.25} max={2} step={0.25} unit="L" format={(v) => fmt(v, 2)} onChange={(v) => { setVaq(v); setNote(null); }} color="var(--green)" />}
            </>
          )}
          {mode === 'gas' && <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setGasAns({ o2: 'yes' }); setNote(null); }}>重新判断</button>}
          {mode === 'sol' && (
            <>
              <Seg value={solKey} onChange={(k) => { sfx.tap(); setSolKey(k); }} options={(Object.keys(SOLUTES) as SolKey[]).map((k) => [k, SOLUTES[k].f])} />
              <Slider label="要配的浓度 c" value={csol} min={0.05} max={1} step={0.05} unit="mol/L" format={(v) => fmt(v, 2)} onChange={(v) => { setCsol(v); setNote(null); }} color="var(--green)" />
              <Seg value={String(vfl)} onChange={(v) => { setVfl(Number(v)); setNote(null); }} options={FLASKS.map((v) => [String(v), `${v} mL`] as [string, string])} />
            </>
          )}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="标准状况下有 11.2 L CO₂ 气体。（1）它的物质的量是多少？（2）质量是多少？（3）若把它配成 500 mL 溶液，物质的量浓度是多少？（相对原子质量 C-12 O-16）"
          fields={[{ label: '（1）n', answer: 0.5, unit: 'mol' }, { label: '（2）m', answer: 22, unit: 'g' }, { label: '（3）c', answer: 1, unit: 'mol/L' }]}
          hint="标准状况下气体：n = V / Vₘ，Vₘ = 22.4 L/mol；m = n × M，CO₂ 的摩尔质量是 44 g/mol；c = n / V(aq)，500 mL = 0.5 L。"
          solution={<p>（1）n = V / Vₘ = 11.2 L ÷ 22.4 L/mol = 0.5 mol。（2）m = n × M = 0.5 mol × 44 g/mol = 22 g。（3）c = n / V(aq) = 0.5 mol ÷ 0.5 L = 1 mol/L。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}



