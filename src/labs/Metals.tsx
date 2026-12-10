import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const BEAKER = { x: 206, y: 96, w: 196, h: 250 };
const LEVEL = 196; // 液面 y
const HALF = 32; // 金属条半高
const IN_Y = 250; // 金属条在烧杯里的中心 y（完全浸没）
const GAS = { x: 420, y: 96, w: 34, h: 250 };
const GAS_MAX = 400; // 集气管满量程 mL
const OXIDE_DELAY = 2.5; // s：没打磨的金属，溶液要先「吃掉」氧化膜
const VM = 24000; // mL/mol：室温下 1 mol 气体约 24 L
type RGB = [number, number, number];

/** h2：一个金属原子能置换出的 H 原子数（化合价），决定等质量金属放出多少 H₂。 */
const METALS = {
  mg: { name: '镁', sym: 'Mg', color: '#D8DCE3', ar: 24, h2: 2, rate: 60, prate: 0.22, level: '剧烈' },
  al: { name: '铝', sym: 'Al', color: '#C9D1DE', ar: 27, h2: 3, rate: 40, prate: 0.15, level: '很快' },
  zn: { name: '锌', sym: 'Zn', color: '#B9C2D0', ar: 65, h2: 2, rate: 22, prate: 0.13, level: '较快' },
  fe: { name: '铁', sym: 'Fe', color: '#8E96A3', ar: 56, h2: 2, rate: 12, prate: 0.08, level: '缓慢' },
  cu: { name: '铜', sym: 'Cu', color: '#D9814A', ar: 64, h2: 0, rate: 0, prate: 0.1, level: '不反应' },
} as const;
type Metal = keyof typeof METALS;
const ORDER: Metal[] = ['mg', 'al', 'zn', 'fe', 'cu'];
const SOLS = {
  hcl: { name: '稀盐酸', short: '盐酸', color: [227, 243, 250] as RGB },
  cuso4: { name: '硫酸铜溶液', short: '硫酸铜', color: [124, 196, 242] as RGB },
  agno3: { name: '硝酸银溶液', short: '硝酸银', color: [240, 244, 248] as RGB },
} as const;
type Sol = keyof typeof SOLS;
const SOL_KEYS: Sol[] = ['hcl', 'cuso4', 'agno3'];
const GREEN: RGB = [207, 232, 181]; // 亚铁盐溶液：浅绿色
const CLEAR: RGB = [236, 245, 249]; // 镁盐、铝盐、锌盐溶液：无色
const CUBLUE: RGB = [124, 196, 242]; // 铜盐溶液：蓝色
const SOLID = { cu: '#C8643A', ag: '#E6EBF2' } as const; // 析出的铜（红）、银（银白）
const FULL = 'K Ca Na Mg Al Zn Fe Sn Pb (H) Cu Hg Ag Pt Au'.split(' ');
const EQ: Record<string, string> = {
  'mg-hcl': 'Mg + 2HCl = MgCl₂ + H₂↑', 'al-hcl': '2Al + 6HCl = 2AlCl₃ + 3H₂↑', 'zn-hcl': 'Zn + 2HCl = ZnCl₂ + H₂↑',
  'fe-hcl': 'Fe + 2HCl = FeCl₂ + H₂↑', 'cu-hcl': 'Cu + HCl → 不反应',
  'mg-cuso4': 'Mg + CuSO₄ = MgSO₄ + Cu', 'al-cuso4': '2Al + 3CuSO₄ = Al₂(SO₄)₃ + 3Cu', 'zn-cuso4': 'Zn + CuSO₄ = ZnSO₄ + Cu',
  'fe-cuso4': 'Fe + CuSO₄ = FeSO₄ + Cu', 'cu-cuso4': 'Cu + CuSO₄ → 不反应',
  'mg-agno3': 'Mg + 2AgNO₃ = Mg(NO₃)₂ + 2Ag', 'al-agno3': '2Al + 3AgNO₃ = Al(NO₃)₃ + 3Ag', 'zn-agno3': 'Zn + 2AgNO₃ = Zn(NO₃)₂ + 2Ag',
  'fe-agno3': 'Fe + 2AgNO₃ = Fe(NO₃)₂ + 2Ag', 'cu-agno3': 'Cu + 2AgNO₃ = Cu(NO₃)₂ + 2Ag',
};
type Rec = { metal: Metal; sol: Sol; text: string; color: string };
const css = (c: RGB) => `rgb(${c.join(',')})`;
const zero = (): Record<Metal, number> => ({ mg: 0, al: 0, zn: 0, fe: 0, cu: 0 });

/** 等质量金属与足量酸反应，最终能收集到多少 H₂（mL）：n(H₂) = m / Ar × 化合价 ÷ 2。 */
const h2Vol = (m: Metal, mass: number) => (mass / METALS[m].ar) * (METALS[m].h2 / 2) * VM;
/** 金属条质量变大，接触面积也变大，产气速率按质量成正比变快。 */
const h2Rate = (m: Metal, mass: number) => (METALS[m].rate * mass) / 0.2;

/** 这个组合会不会反应。铝没打磨时，致密的氧化膜连盐溶液都溶不掉。 */
const reacts = (m: Metal, s: Sol, polished: boolean) => {
  if (m === 'cu') return s === 'agno3';
  if (s === 'hcl') return true;
  return m !== 'al' || polished;
};

/** 反应后的溶液颜色（置换反应进行到 k 成）。 */
function solAfter(m: Metal, s: Sol, k: number): RGB {
  const base = SOLS[s].color;
  if (s === 'hcl') return m === 'fe' ? lerpRgb(base, GREEN, k) : base;
  if (s === 'cuso4') return m === 'fe' ? lerpRgb(base, GREEN, k) : lerpRgb(base, CLEAR, k);
  return m === 'fe' ? lerpRgb(base, GREEN, k) : m === 'cu' ? lerpRgb(base, CUBLUE, k) : base;
}
function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  const k = clamp(t, 0, 1);
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)) as RGB;
}

/** 记录表里那一格写什么。 */
function recOf(m: Metal, s: Sol): Rec {
  if (s === 'hcl') return { metal: m, sol: s, text: METALS[m].level, color: m === 'cu' ? '#6B6874' : '#2F5BEA' };
  if (!reacts(m, s, true)) return { metal: m, sol: s, text: '不反应', color: '#6B6874' };
  return { metal: m, sol: s, text: s === 'cuso4' ? '析出 Cu' : '析出 Ag', color: s === 'cuso4' ? '#C8643A' : '#7A8699' };
}

/** 金属活动性：打磨 → 放进稀盐酸比气泡 → 放进盐溶液看置换 → 逐步填出活动性顺序。 */
export default function Metals() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef({ clock: 0, gas: 0, prog: 0 });
  const vols = useRef<Record<Metal, number>>(zero());
  const [, force] = useState(0);
  const [sol, setSol] = useState<Sol>('hcl');
  const [mass, setMass] = useState(0.2);
  const [inBeaker, setInBeaker] = useState<Metal | null>(null);
  const [drag, setDrag] = useState<{ metal: Metal; x: number; y: number } | null>(null);
  const [polished, setPolished] = useState(false);
  const [film, setFilm] = useState(1); // 货架上金属条氧化膜的浓淡，打磨后慢慢变亮
  const [recs, setRecs] = useState<Rec[]>([]);
  const { tasks, complete } = useTasks('metals', [
    '用砂纸打磨金属条，把镁条放进稀盐酸，看到气泡',
    '五种金属都放进稀盐酸，按气泡快慢排出 Mg > Al > Zn > Fe，铜不反应',
    '把铁放进硫酸铜溶液，再把铜放进硝酸银溶液，各看到现象',
    '算出练一练里的答案',
  ]);

  const metal = inBeaker;
  const s = sim.current;
  const has = (k: string) => recs.some((r) => `${r.metal}-${r.sol}` === k);
  const blocked = !!metal && !reacts(metal, sol, polished);
  const delay = !!metal && !polished && metal !== 'cu' && !blocked ? OXIDE_DELAY : 0;
  const filming = delay > 0 && s.clock < OXIDE_DELAY; // 溶液还在和氧化膜作用
  const eff = Math.max(0, s.clock - delay); // 金属本身开始反应后的时间
  const ramp = clamp(eff / 1.2, 0, 1); // 气泡逐渐变多，不是一下子冒出来
  const gasRate = metal && sol === 'hcl' && !blocked ? h2Rate(metal, mass) : 0;
  const gasTarget = metal && sol === 'hcl' ? h2Vol(metal, mass) : 0;
  const plating = !!metal && sol !== 'hcl' && !blocked;
  const noReact = !!metal && blocked;
  const filmBlocked = noReact && metal === 'al' && sol !== 'hcl'; // 铝的致密氧化膜把金属挡住了
  const finished = !!metal && (noReact ? s.clock >= 4.2 : sol === 'hcl' ? gasTarget <= 0 || s.gas >= gasTarget - 0.05 : s.prog >= 1);
  const active = !!metal && !finished;
  const addRec = (r: Rec) => setRecs((rs) => {
    const i = rs.findIndex((x) => x.metal === r.metal && x.sol === r.sol);
    if (i < 0) return [...rs, r];
    if (rs[i].text === r.text) return rs;
    const n = [...rs];
    n[i] = r;
    return n;
  });

  useRaf(active, (dt) => {
    const m = metal as Metal;
    const c = sim.current;
    c.clock += dt;
    if (sol === 'hcl' && !blocked && eff > 0 && gasTarget > 0) {
      c.gas = Math.min(gasTarget, c.gas + gasRate * ramp * dt);
      vols.current[m] = Math.max(vols.current[m], c.gas);
      if (Math.random() < dt * gasRate * 0.35) sfx.bubble();
    }
    if (plating && eff > 0) c.prog = clamp(c.prog + METALS[m].prate * dt, 0, 1);
    // 该记什么：盐酸看气泡快慢，盐溶液看有没有析出固体；铝打磨后要能把「不反应」改成「析出 Cu」
    const want: Rec | null = sol === 'hcl'
      ? (m === 'cu' ? (c.clock >= 4 ? recOf(m, sol) : null) : eff >= 3.6 || c.gas >= gasTarget - 0.05 ? recOf(m, sol) : null)
      : blocked ? (c.clock >= 4 ? { metal: m, sol, text: '不反应', color: '#6B6874' } : null)
        : c.prog >= 0.3 ? recOf(m, sol) : null;
    const cur = recs.find((x) => x.metal === m && x.sol === sol);
    if (want && (!cur || cur.text !== want.text)) addRec(want);
    if (polished && m === 'mg' && sol === 'hcl' && c.gas > 3) complete(0);
    force((k) => k + 1);
  });
  useRaf(polished && film > 0, (dt) => setFilm((f) => Math.max(0, f - dt * 1.4)));
  const hclDone = ORDER.every((k) => has(`${k}-hcl`));
  useEffect(() => { if (hclDone) complete(1); }, [hclDone, complete]);
  useEffect(() => { if (has('fe-cuso4') && has('cu-agno3')) complete(2); });

  const put = (m: Metal) => {
    sim.current = { clock: 0, gas: 0, prog: 0 };
    vols.current[m] = 0;
    setInBeaker(m);
    sfx.splash();
  };
  const take = () => {
    sim.current = { clock: 0, gas: 0, prog: 0 };
    setInBeaker(null);
    sfx.pop();
  };
  /** 打磨的是货架上的金属条；烧杯里的先取出，避免计时突变。 */
  const polish = () => {
    if (inBeaker) take();
    setPolished(true);
    sfx.whoosh();
  };
  const reset = () => {
    sim.current = { clock: 0, gas: 0, prog: 0 };
    vols.current = zero();
    setInBeaker(null);
    setPolished(false);
    setFilm(1);
    setRecs([]);
    setSol('hcl');
    setMass(0.2);
  };
  const grab = (m: Metal) => (e: React.PointerEvent) => {
    if (inBeaker === m) return;
    sfx.tap();
    startDrag(
      e,
      (ev) => {
        const p = svgPoint(svg.current, ev.clientX, ev.clientY);
        setDrag({ metal: m, x: p.x, y: p.y });
      },
      (ev) => {
        const p = svgPoint(svg.current, ev.clientX, ev.clientY);
        setDrag(null);
        if (p.x > BEAKER.x - 24 && p.x < BEAKER.x + BEAKER.w + 24 && p.y > BEAKER.y - 80 && p.y < BEAKER.y + BEAKER.h) put(m);
      },
    );
  };

  // 溶液颜色：盐酸里的铁慢慢变浅绿；硫酸铜蓝色变浅；硝酸银里铜生成蓝色的铜盐
  const liquid = solAfter(metal ?? 'cu', sol, sol === 'hcl' ? eff / 14 : s.prog);
  const bubbles = Math.round((gasRate / 3) * ramp) + (metal === 'al' && plating && eff > 0 ? 3 : 0);
  const key = metal ? `${metal}-${sol}` : '';
  const others = ORDER.filter((k) => k !== metal && has(`${k}-hcl`));

  /** 现象一句话（画面上方第二行，最多 34 个字）。 */
  const phenom = ((): string => {
    if (!metal) return polished ? '金属条已打磨光亮，可以拖进烧杯了' : '金属条表面发暗：有一层氧化膜';
    if (filmBlocked) return `${METALS[metal].name}的氧化膜致密，盐溶液溶解不了它`;
    if (filming) return '氧化膜先和溶液作用，暂时看不到金属的反应';
    if (sol === 'hcl') {
      if (metal === 'cu') return '没有气泡：铜排在氢的后面';
      const tail = metal === 'fe' ? '溶液慢慢变成浅绿色' : '溶液仍是无色';
      return finished ? `反应完了，集气管停在 ${Math.round(s.gas)} mL；${tail}` : `冒出气泡，${METALS[metal].level}；${tail}`;
    }
    if (noReact) return '没有变化：同一种金属不能互相置换';
    const solid = sol === 'cuso4' ? '红色固体（铜）' : '银白色固体（银）';
    const tail = metal === 'fe' ? '溶液变浅绿' : metal === 'cu' ? '溶液变蓝' : sol === 'cuso4' ? '蓝色变浅' : '溶液仍是无色';
    const bubble = metal === 'al' ? '，还有少量气泡' : '';
    return `${finished ? '反应完了' : '正在反应'}：表面析出${solid}${bubble}，${tail}`;
  })();

  const say = ((): { mood: 'happy' | 'think' | 'wow' | 'oops'; node: React.ReactNode } => {
    if (!metal) {
      if (recs.length === 0 && !polished) return { mood: 'happy', node: <>目标：比较五种金属的活动性。先看金属条表面——放久了会有一层<b>氧化膜</b>，它会挡住反应。点「用砂纸打磨金属条」把表面磨亮，再把金属拖进<b>稀盐酸</b>，比一比谁冒气泡快。</> };
      if (recs.length === 0) return { mood: 'happy', node: <>打磨好了，表面光亮。现在把金属条<b>拖进烧杯</b>（稀盐酸）。观察气泡的快慢，右边会自动记下来。</> };
      if (!hclDone) return { mood: 'think', node: <>已经记了 {recs.length} 组。稀盐酸这一栏还差 {ORDER.filter((k) => !has(`${k}-hcl`)).map((k) => METALS[k].sym).join('、')}，五种都试一遍才能比出快慢。</> };
      if (!has('fe-cuso4')) return { mood: 'think', node: <>稀盐酸里的顺序出来了：<b>Mg &gt; Al &gt; Zn &gt; Fe</b>，铜不反应，所以铜排在氢的后面。换成<b>硫酸铜溶液</b>，把铁放进去，看铁和铜谁更活泼。</> };
      if (!has('cu-agno3')) return { mood: 'think', node: <>铁把硫酸铜里的铜置换出来了，说明 <b>Fe &gt; Cu</b>。再换成<b>硝酸银溶液</b>，把铜放进去，看铜和银谁更活泼。</> };
      return { mood: 'wow', node: <>三种溶液都试过了：稀盐酸里 Mg &gt; Al &gt; Zn &gt; Fe &gt; (H) &gt; Cu；铁能置换出铜，铜能置换出银，所以 <b>Fe &gt; Cu &gt; Ag</b>。这就是金属活动性顺序：越靠前越容易失去电子，越活泼。</> };
    }
    const nm = METALS[metal].name;
    if (filmBlocked) return { mood: 'oops', node: <><b>铝条一点变化也没有！</b>不是铝不如铜活泼，而是铝表面那层<b>致密的氧化膜</b>（Al₂O₃）硫酸铜、硝酸银溶液都溶解不了，金属铝碰不到溶液。点「用砂纸打磨金属条」磨掉氧化膜再放进去。（盐酸能溶解氧化膜，所以铝在稀盐酸里不需要先打磨也会慢慢开始反应。）</> };
    if (filming) return { mood: 'think', node: <>{nm}没打磨，表面的氧化膜先和溶液作用，所以一开始<b>看不到金属的反应</b>。实验前要用砂纸把金属表面打磨光亮——这是最常见的错误操作。</> };
    if (sol === 'hcl') {
      if (metal === 'cu') return { mood: 'think', node: <>铜片在稀盐酸里<b>什么也没发生</b>：铜排在氢的后面，置换不出酸里的氢。所以铜不能和稀盐酸、稀硫酸反应制氢气。</> };
      const more = others.filter((k) => ORDER.indexOf(k) < ORDER.indexOf(metal) && h2Vol(k, mass) < h2Vol(metal, mass));
      const cmp = others.length ? `别的金属：${others.map((k) => `${METALS[k].sym} ${Math.round(h2Vol(k, mass))} mL`).join('、')}。` : '';
      const eq = <> {EQ[key]}。</>;
      if (finished) return { mood: 'wow', node: <>{nm}反应完了，H₂ 停在 <b>{Math.round(s.gas)} mL</b>（{mass} g {METALS[metal].sym}，化合价 {METALS[metal].h2}，相对原子质量 {METALS[metal].ar}）。{cmp}{more.length ? <>注意：{more.map((k) => METALS[k].sym).join('、')} 比{nm}活泼，生成的 H₂ 反而<b>少</b>——H₂ 的多少由「化合价 ÷ 相对原子质量」决定，不是越活泼越多。</> : null}</> };
      return { mood: 'wow', node: <>{eff < 1.5 ? '气泡开始冒出来了。' : <>{nm}冒气泡：<b>{METALS[metal].level}</b>（{Math.round(gasRate)} mL/s）。</>}{eq}{metal === 'fe' ? '溶液慢慢变成浅绿色，是亚铁盐 FeCl₂，不是黄色的铁盐。' : '溶液仍是无色。'}同样条件下气泡越快，金属越活泼。{cmp}</> };
    }
    if (noReact) return { mood: 'think', node: <>铜放进硫酸铜溶液没有变化：同一种金属，谁也置换不出谁。要比较两种金属的活动性，必须用<b>其中一种金属的单质和另一种金属的盐溶液</b>。</> };
    const solid = sol === 'cuso4' ? '红色的铜' : '银白色的银';
    const tail = metal === 'fe' ? '溶液由蓝色慢慢变成浅绿色（生成了亚铁盐）。' : metal === 'cu' ? '溶液由无色慢慢变成蓝色（生成了硝酸铜）。' : sol === 'cuso4' ? '溶液的蓝色逐渐变浅（生成的盐溶液无色）。' : '溶液仍是无色。';
    const alNote = metal === 'al' ? '同时有少量气泡：铝太活泼，先和溶液里的水反应放出 H₂，生成的 Al(OH)₃ 又和 Cu²⁺、Ag⁺ 继续反应，所以现象比别的金属特殊。' : '';
    const who = sol === 'cuso4' ? '铜' : '银';
    return { mood: 'wow', node: <>{s.prog < 0.3 ? `${nm}表面开始出现${solid}。` : `${nm}表面覆盖了一层${solid}。`}{tail}{alNote}{EQ[key]}。{nm}把{who}置换出来，说明<b>{METALS[metal].sym} &gt; {sol === 'cuso4' ? 'Cu' : 'Ag'}</b>。</> };
  })();

  const strip = (m: Metal, x: number, y: number, oxide: number, covered = 0, solid: 'cu' | 'ag' | null = null) => {
    const top = Math.max(LEVEL - y, -HALF); // 液面以下的部分才被析出的固体覆盖
    return (
      <g transform={`translate(${x} ${y})`}>
        <rect x="-13" y={-HALF} width="26" height={HALF * 2} rx="3" fill={METALS[m].color} stroke={INK} strokeWidth="3" />
        {m !== 'cu' && oxide > 0 && (
          <g opacity={0.55 * oxide} pointerEvents="none">
            <rect x="-11" y={-HALF + 2} width="22" height={HALF * 2 - 4} rx="2" fill="#5E5547" />
            {[-20, -6, 8, 20].map((dy, i) => <circle key={i} cx={i % 2 ? 5 : -5} cy={dy} r="2.6" fill="#2E2A24" />)}
          </g>
        )}
        {oxide < 0.5 && <rect x="-8" y={-HALF + 5} width="4" height={HALF * 2 - 10} rx="2" fill="#fff" opacity="0.55" pointerEvents="none" />}
        {covered > 0 && solid && <rect x="-11" y={top + 1} width="22" height={Math.max(0, HALF - top - 3)} rx="2" fill={SOLID[solid]} opacity={0.25 + 0.75 * covered} stroke={INK} strokeWidth="1" />}
      </g>
    );
  };
  const sx = BEAKER.x + BEAKER.w / 2;
  const SLOTS = [{ x: 62, y: 128 }, { x: 150, y: 128 }, { x: 62, y: 214 }, { x: 150, y: 214 }, { x: 106, y: 300 }];
  const tested = (k: Metal) => recs.some((r) => r.metal === k);
  const gasH = (s.gas / GAS_MAX) * GAS.h;
  const solidKind = sol === 'cuso4' ? 'cu' : 'ag';

  const rack = (
    <g>
      <rect x="16" y="62" width="178" height="322" rx="6" fill="#fff" stroke={INK} strokeWidth="3" />
      <text x="105" y="86" fontSize="14" textAnchor="middle" fontWeight="700">金属条（拖进烧杯）</text>
      {ORDER.map((k, i) => {
        const { x, y } = SLOTS[i];
        const hidden = inBeaker === k || drag?.metal === k;
        return (
          <g key={k} className="handle" onPointerDown={grab(k)} opacity={hidden ? 0.25 : 1}>
            <rect x={x - 32} y={y - HALF - 6} width="64" height={HALF * 2 + 34} fill="transparent" />
            {strip(k, x, y, polished ? film : 1)}
            <text x={x} y={y + HALF + 16} fontSize="13" textAnchor="middle" fontWeight="700">{METALS[k].name} {METALS[k].sym}</text>
          </g>
        );
      })}
      <text x="105" y="374" fontSize="12" textAnchor="middle" fill={polished ? '#17A673' : '#6B6874'}>{polished ? '已用砂纸打磨：表面光亮' : '没打磨：氧化膜让反应推迟'}</text>
    </g>
  );

  const beaker = (
    <g>
      <rect x={BEAKER.x + 3} y={LEVEL} width={BEAKER.w - 6} height={BEAKER.y + BEAKER.h - LEVEL - 3} fill={css(liquid)} />
      <path d={`M${BEAKER.x} ${BEAKER.y}V${BEAKER.y + BEAKER.h}H${BEAKER.x + BEAKER.w}V${BEAKER.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <line x1={BEAKER.x + 4} x2={BEAKER.x + 20} y1={LEVEL + 30 + i * 40} y2={LEVEL + 30 + i * 40} stroke={INK} strokeWidth="2" opacity="0.45" />
          <text x={BEAKER.x + 24} y={LEVEL + 34 + i * 40} fontSize="11" fill="#3A3843">{100 * (i + 1)}{i === 2 ? ' mL' : ''}</text>
        </g>
      ))}
      <text x={sx} y={BEAKER.y + BEAKER.h + 22} fontSize="14" textAnchor="middle" fontWeight="700">{SOLS[sol].name}</text>
      {!metal && !drag && <text x={sx} y={BEAKER.y + 56} fontSize="14" textAnchor="middle" fill="#6B6874">把金属拖到这里</text>}
      {metal && (
        <>
          {strip(metal, sx, IN_Y, metal === 'cu' ? 0 : polished ? film : clamp(1 - s.clock / OXIDE_DELAY, 0, 1), plating ? s.prog : 0, solidKind)}
          {Array.from({ length: bubbles }, (_, i) => {
            const t = (eff * (0.5 + gasRate * 0.02) + i / Math.max(1, bubbles)) % 1;
            const bx = sx + Math.sin(i * 7.3) * 34 + Math.sin(eff * 3 + i) * 3;
            const by = IN_Y + HALF - 4 - t * (IN_Y + HALF - 4 - LEVEL + 6);
            return <circle key={i} cx={bx} cy={by} r={2.4 + (i % 3)} fill="#fff" stroke={INK} strokeWidth="1.5" opacity="0.9" />;
          })}
          {(gasRate > 0 || (metal === 'al' && plating)) && ramp > 0.3 && <text x={sx + 62} y={LEVEL - 12} fontSize="14" textAnchor="middle" fontWeight="700" fill="#2F5BEA">H₂ ↑</text>}
        </>
      )}
      {drag && <g pointerEvents="none">{strip(drag.metal, drag.x, drag.y, polished ? film : 1)}</g>}
    </g>
  );

  /** 向下排空气法：H₂ 比空气轻，从上口进，把空气从下口赶出去，所以刻度从上往下读。 */
  const gasTube = (
    <g>
      <path d={`M${BEAKER.x + BEAKER.w - 12} ${LEVEL - 22}V${BEAKER.y - 14}H${GAS.x + GAS.w / 2}V${GAS.y + 8}`} fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" />
      <path d={`M${BEAKER.x + BEAKER.w - 12} ${LEVEL - 22}V${BEAKER.y - 14}H${GAS.x + GAS.w / 2}V${GAS.y + 8}`} fill="none" stroke="#F4FBFF" strokeWidth="2.4" strokeLinejoin="round" />
      <rect x={GAS.x + 2} y={GAS.y + 2} width={GAS.w - 4} height={GAS.h - 2} fill="#EEF3F7" />
      <rect x={GAS.x + 2} y={GAS.y + 2} width={GAS.w - 4} height={gasH} fill="#2F5BEA" opacity={sol === 'hcl' ? 0.55 : 0.15} />
      <path d={`M${GAS.x} ${GAS.y + GAS.h}V${GAS.y + 8}Q${GAS.x} ${GAS.y} ${GAS.x + 8} ${GAS.y}H${GAS.x + GAS.w - 8}Q${GAS.x + GAS.w} ${GAS.y} ${GAS.x + GAS.w} ${GAS.y + 8}V${GAS.y + GAS.h}`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {[0, 100, 200, 300, 400].map((v) => (
        <g key={v}>
          <line x1={GAS.x + GAS.w} x2={GAS.x + GAS.w + 6} y1={GAS.y + (v / GAS_MAX) * GAS.h} y2={GAS.y + (v / GAS_MAX) * GAS.h} stroke={INK} strokeWidth="2" />
          <text x={GAS.x + GAS.w + 9} y={GAS.y + (v / GAS_MAX) * GAS.h + 4} fontSize="11" fill="#3A3843">{v}</text>
        </g>
      ))}
      <text x={GAS.x + GAS.w / 2} y={GAS.y + GAS.h + 22} fontSize="12" textAnchor="middle" fontWeight="700" fill={sol === 'hcl' ? '#2F5BEA' : '#6B6874'}>{sol === 'hcl' ? 'H₂ 体积 / mL' : '本实验不产气'}</text>
    </g>
  );

  const MX = 486, MW = 318;
  const COLX = [MX + 70, MX + 152, MX + 234];
  const recOfKey = (k: Metal, so: Sol) => recs.find((r) => r.metal === k && r.sol === so);
  const hclOrder = ORDER.filter((k) => has(`${k}-hcl`));
  const matrix = (
    <g>
      <rect x={MX} y="62" width={MW} height="190" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={MX + 12} y="82" fontSize="13" fontWeight="700">实验记录（自动记录）</text>
      <text x={MX + MW - 12} y="82" fontSize="11" textAnchor="end" fill="#6B6874">已记 {recs.length} / 15 组</text>
      {SOL_KEYS.map((so, i) => <text key={so} x={COLX[i] + 39} y="106" fontSize="12" textAnchor="middle" fontWeight="700" fill={so === sol ? '#2F5BEA' : '#3A3843'}>{SOLS[so].short}</text>)}
      <line x1={MX + 8} x2={MX + MW - 8} y1="112" y2="112" stroke={INK} strokeOpacity="0.3" />
      {ORDER.map((k, r) => (
        <g key={k}>
          <text x={MX + 14} y={130 + r * 20} fontSize="13" fontWeight="700">{METALS[k].sym}</text>
          {SOL_KEYS.map((so, i) => {
            const rec = recOfKey(k, so);
            return (
              <g key={so}>
                <rect x={COLX[i]} y={117 + r * 20} width="78" height="18" rx="3" fill={rec ? '#F4F8FF' : '#F4F1EA'} stroke={rec ? INK : '#C9C5BB'} strokeWidth="1.5" strokeDasharray={rec ? undefined : '3 3'} />
                <text x={COLX[i] + 39} y={130 + r * 20} fontSize="11.5" textAnchor="middle" fontWeight="700" fill={rec ? rec.color : '#A9A6B0'}>{rec ? rec.text : '？'}</text>
              </g>
            );
          })}
        </g>
      ))}
      <text x={MX + 12} y="230" fontSize="12" fill="#3A3843">{hclOrder.length ? `稀盐酸：${hclOrder.map((k) => METALS[k].sym).join(' > ')}${has('cu-hcl') ? '（Cu 不反应）' : ''}` : '稀盐酸：金属放进去约 4 秒后记一行'}</text>
      <text x={MX + 12} y="247" fontSize="12" fill="#3A3843">
        {has('fe-cuso4') ? 'CuSO₄：Fe > Cu' : 'CuSO₄：谁置换出铜？'}
        {'　　'}
        {has('cu-agno3') ? 'AgNO₃：Cu > Ag' : 'AgNO₃：谁置换出银？'}
      </text>
    </g>
  );

  const CB = { y: 262, h: 122, base: 366, top: 308 };
  const chart = (
    <g>
      <rect x={MX} y={CB.y} width={MW} height={CB.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {sol === 'hcl' ? (
        <>
          <text x={MX + 12} y={CB.y + 18} fontSize="12.5" fontWeight="700">等质量金属 + 足量稀盐酸：最终 H₂ 体积</text>
          <text x={MX + 12} y={CB.y + 34} fontSize="11" fill="#6B6874">各 {mass} g · 深色 = 已经收集到的部分</text>
          <line x1={MX + 12} x2={MX + MW - 12} y1={CB.base} y2={CB.base} stroke={INK} strokeWidth="2" />
          {ORDER.map((k, i) => {
            const x = MX + 16 + i * 58, v = h2Vol(k, mass), got = vols.current[k];
            const full = (v / GAS_MAX) * (CB.base - CB.top), part = (got / GAS_MAX) * (CB.base - CB.top);
            return (
              <g key={k}>
                <rect x={x} y={CB.base - full} width="38" height={full} fill="#DDE7FF" stroke={INK} strokeWidth="2" />
                {part > 0.5 && <rect x={x + 2} y={CB.base - part} width="34" height={part} fill="#2F5BEA" />}
                <text x={x + 19} y={CB.base - full - 4} fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{v > 0 ? Math.round(v) : 0}</text>
                <text x={x + 19} y={CB.base + 13} fontSize="12" textAnchor="middle" fontWeight="700">{METALS[k].sym}</text>
              </g>
            );
          })}
        </>
      ) : (
        <>
          <text x={MX + 12} y={CB.y + 18} fontSize="12.5" fontWeight="700">置换反应：溶液颜色怎么变</text>
          <text x={MX + 12} y={CB.y + 34} fontSize="11" fill="#6B6874">{SOLS[sol].name} → 反应后的溶液</text>
          {ORDER.filter((k) => has(`${k}-${sol}`)).length === 0 && <text x={MX + MW / 2} y={CB.y + 76} fontSize="12" textAnchor="middle" fill="#6B6874">把金属放进溶液，反应后这里记下颜色变化</text>}
          {ORDER.map((k, r) => {
            const rec = recOfKey(k, sol);
            if (!rec) return null;
            const y = CB.y + 46 + r * 16, ok = rec.text !== '不反应';
            return (
              <g key={k}>
                <text x={MX + 14} y={y + 10} fontSize="12" fontWeight="700">{METALS[k].sym}</text>
                <rect x={MX + 52} y={y} width="26" height="12" rx="2" fill={css(SOLS[sol].color)} stroke={INK} strokeWidth="1.5" />
                <text x={MX + 86} y={y + 10} fontSize="11" textAnchor="middle" fill="#6B6874">→</text>
                <rect x={MX + 96} y={y} width="26" height="12" rx="2" fill={css(ok ? solAfter(k, sol, 1) : SOLS[sol].color)} stroke={INK} strokeWidth="1.5" />
                <text x={MX + 132} y={y + 10} fontSize="11.5" fontWeight="700" fill={rec.color}>{rec.text}</text>
              </g>
            );
          })}
        </>
      )}
    </g>
  );

  const chips = (
    <g>
      <rect x="16" y="394" width="788" height="56" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="26" y="412" fontSize="12.5" fontWeight="700">金属活动性顺序</text>
      <text x="26" y="430" fontSize="11" fill="#6B6874">强 ←→ 弱</text>
      {FULL.map((sym, i) => {
        const k = sym.toLowerCase() as Metal;
        const mine = sym === '(H)' ? has('cu-hcl') : tested(k);
        const fill = sym === '(H)' ? '#FFFFFF' : mine ? METALS[k].color : '#F4F1EA';
        return (
          <g key={sym} transform={`translate(${150 + i * 43} 400)`}>
            <rect width="38" height="26" rx="4" fill={fill} stroke={INK} strokeWidth="2" strokeDasharray={sym === '(H)' ? '4 3' : undefined} />
            <text x="19" y="18" fontSize="13" textAnchor="middle" fontWeight="900" fill={mine || sym === '(H)' ? INK : '#A9A6B0'}>{sym}</text>
          </g>
        );
      })}
      <text x="150" y="444" fontSize="11" fill="#6B6874">彩色 = 你亲手做过实验的金属；(H) 是氢，排在它前面的金属能置换出酸里的氢，排在后面的不能</text>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="金属活动性实验">
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="16" y="28" fontSize="16" fontWeight="900" fill={INK}>{metal ? EQ[key] : '把金属条拖进烧杯，观察现象'}</text>
      <text x="16" y="50" fontSize="13" fill="#3A3843">{phenom}</text>
      {rack}
      {beaker}
      {gasTube}
      {matrix}
      {chart}
      {chips}
    </svg>
  );
  return (
    <ItemShell
      id="metals"
      stage={stage}
      tasks={tasks}
      mood={say.mood}
      say={say.node}
      controls={
        <>
          <button type="button" className={`btn sm ${polished ? '' : 'sun'}`} onClick={polish} disabled={polished}>{polished ? '已打磨' : '用砂纸打磨金属条'}</button>
          <Seg value={sol} onChange={(v) => { if (inBeaker) take(); setSol(v); }} options={[['hcl', '稀盐酸'], ['cuso4', '硫酸铜溶液'], ['agno3', '硝酸银溶液']]} />
          <button type="button" className="btn sm" onClick={take} disabled={!inBeaker}>取出金属</button>
          <Slider label="每根金属条的质量" value={mass} min={0.1} max={0.3} step={0.05} unit="g" format={(v) => fmt(v, 2)} color="var(--grape)"
            onChange={(v) => { setMass(v); if (inBeaker) take(); vols.current = zero(); }} />
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>重做实验</button>
        </>
      }
      readout={
        <Readout items={[
          ['金属', metal ? `${METALS[metal].name} ${METALS[metal].sym}` : '—'],
          ['溶液', SOLS[sol].name],
          ['现象', !metal ? '—' : filming ? '氧化膜阶段' : filmBlocked ? '被氧化膜挡住' : noReact ? '不反应' : sol === 'hcl' ? `${METALS[metal].level}冒泡` : '析出固体'],
          ['反应时间', metal ? `${fmt(s.clock, 0)} s` : '—'],
          ['H₂ 体积', sol === 'hcl' && metal ? `${Math.round(s.gas)} / ${Math.round(gasTarget)} mL` : '—'],
          ['已试组合', `${recs.length} / 15`],
        ]} />
      }
      side={
        <Problem
          q="8.4 g 镁和 8.4 g 铁分别与足量稀盐酸完全反应（相对原子质量 Mg 24，Fe 56，H 1）。（1）镁生成氢气多少克？（2）铁生成氢气多少克？"
          fields={[{ label: '（1）镁生成 H₂', answer: 0.7, unit: 'g' }, { label: '（2）铁生成 H₂', answer: 0.3, unit: 'g' }]}
          hint="写方程式，按质量比算：Mg + 2HCl = MgCl₂ + H₂↑ 里 24 g Mg 生成 2 g H₂；Fe + 2HCl = FeCl₂ + H₂↑ 里 56 g Fe 生成 2 g H₂。"
          solution={<p>（1）24 g 镁生成 2 g H₂，8.4 g 镁生成 8.4 × 2 ÷ 24 = <b>0.7 g</b>。（2）56 g 铁生成 2 g H₂，8.4 g 铁生成 8.4 × 2 ÷ 56 = <b>0.3 g</b>。镁比铁活泼，生成的氢气也多；但如果取等质量、等物质的量，两者生成的 H₂ 就一样多——氢气多少看的是「化合价 ÷ 相对原子质量」，不是看谁更活泼。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
