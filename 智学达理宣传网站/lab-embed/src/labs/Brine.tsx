import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', SOFT = '#6B6874', METAL = '#9AA3B5';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

// 粗盐 5.0 g：90% 是 NaCl（可溶），10% 是泥沙（难溶）。10 mL 水在 20 ℃ 最多溶 3.6 g NaCl。
const CRUDE = 5, NACL = 0.9, WATER = 10, CAP = 3.6, SPOON = 0.5;
const WATER0 = 9.4; // 过滤后滤液里的水（少量留在滤纸和残渣上）
const LOSS_FILTER = 0.3; // 滤纸、残渣、烧杯壁吸留的 NaCl
const LOSS_TRANSFER = 0.1; // 蒸发皿、玻璃棒上残留的 NaCl
const LOSS_REFITER = 0.05; // 每多过滤一次多损失的 NaCl
const LOSS_SPILL = 0.05; // 每次倒液体时溅出的 NaCl
const MUD_PASS = 0.15; // 过滤失败时漏进滤液的泥沙

type Err = { tag: string; text: string; dir: 'low' | 'high' };
type Done = { crude: number; product: number; yield: number; errors: Err[] };
type Run = {
  step: number; // 0 溶解 1 过滤 2 蒸发 3 称量与产率
  weighed: boolean; poured: boolean; added: number; dissolved: number; stir: number; weighedLeft: boolean;
  folded: boolean; wet: boolean; rod: 'three' | 'one' | 'none'; beakerOn: boolean; tipOn: boolean;
  level: number; pouredF: number; high: boolean; torn: boolean; spill: number; turbid: number; refilter: number; doneF: boolean;
  heat: boolean; hot: number; water: number; splash: number; stirE: number; overT: number; weighedP: boolean; product: number;
  crudeDissolved: number; errors: Err[];
};
const freshRun = (): Run => ({
  step: 0, weighed: false, poured: false, added: 0, dissolved: 0, stir: 0, weighedLeft: false,
  folded: false, wet: false, rod: 'three', beakerOn: true, tipOn: true,
  level: 0, pouredF: 0, high: false, torn: false, spill: 0, turbid: 0, refilter: 0, doneF: false,
  heat: false, hot: 0, water: WATER0, splash: 0, stirE: 0, overT: 0, weighedP: false, product: 0,
  crudeDissolved: 0, errors: [],
});
const targetOf = (r: Run) => Math.min(r.added * NACL, CAP); // 这杯水里最多能溶的 NaCl
const soluteOf = (r: Run) => Math.max(0, r.dissolved - Math.round(((LOSS_FILTER * r.dissolved) / CAP) * 10) / 10 - r.spill - LOSS_REFITER * r.refilter);
function errorsOf(r: Run): Err[] {
  const e: Err[] = [], target = targetOf(r);
  if (r.dissolved < target - 0.01) e.push({ tag: '溶解不充分', text: `还有 ${fmt(target - r.dissolved, 2)} g NaCl 没溶解就被滤掉`, dir: 'low' });
  if (r.added * NACL > CAP + 0.01) e.push({ tag: '粗盐加多了', text: `溶液已饱和，多加的 ${fmt(r.added * NACL - CAP, 2)} g NaCl 没溶，被一起滤掉`, dir: 'low' });
  if (r.spill > 0.01) e.push({ tag: '过滤时溅出', text: `滤液溅出，损失 ${fmt(r.spill, 2)} g NaCl`, dir: 'low' });
  if (r.turbid > 0.01) e.push({ tag: '滤液浑浊', text: `精盐里混进 ${fmt(r.turbid, 2)} g 泥沙`, dir: 'high' });
  if (r.splash > 0.01) e.push({ tag: '蒸发时飞溅', text: `液滴飞溅，损失 ${fmt(r.splash, 2)} g NaCl`, dir: 'low' });
  if (r.water > 0.05) e.push({ tag: '没蒸干', text: `精盐里还含 ${fmt(r.water, 2)} g 水`, dir: 'high' });
  return e;
}

// ---------- 拓展：沉淀法除去可溶性杂质（Ca²⁺、Mg²⁺、SO₄²⁻），单位 mmol ----------
type Ion = 'Na' | 'Cl' | 'Ca' | 'Mg' | 'SO4' | 'Ba' | 'OH' | 'CO3' | 'H';
type Solid = 'BaSO4' | 'MgOH2' | 'CaCO3' | 'BaCO3';
type P2 = {
  sol: Record<Ion, number>; solid: Record<Solid, number>; order: string[];
  filtered: boolean; acidFirst: boolean; ph: number | null; evap: boolean; ok: boolean | null; why: string[];
  last: { id: string; formed: Solid[]; dissolved: Solid[] } | null;
};
const REAGENTS = [
  { id: 'ba', name: 'BaCl₂', full: '氯化钡', color: '#DCE9FF', x: 44, role: '除 SO₄²⁻' },
  { id: 'naoh', name: 'NaOH', full: '氢氧化钠', color: '#FFE6D8', x: 130, role: '除 Mg²⁺' },
  { id: 'na2co3', name: 'Na₂CO₃', full: '碳酸钠', color: '#E3F5EA', x: 216, role: '除 Ca²⁺、Ba²⁺' },
  { id: 'hcl', name: '盐酸', full: '稀盐酸', color: '#FFF4C7', x: 302, role: '除 OH⁻、CO₃²⁻' },
] as const;
type Reagent = (typeof REAGENTS[number])['id'];
const ADD: Record<Reagent, Partial<Record<Ion, number>>> = { ba: { Ba: 1, Cl: 2 }, naoh: { Na: 1, OH: 1 }, na2co3: { Na: 2, CO3: 1 }, hcl: { H: 1, Cl: 1 } };
const IMPURITY: [Ion, string, string][] = [['Ca', 'Ca²⁺', ORANGE], ['Mg', 'Mg²⁺', VIOLET], ['SO4', 'SO₄²⁻', BLUE], ['Ba', 'Ba²⁺', GREEN], ['OH', 'OH⁻', RED], ['CO3', 'CO₃²⁻', '#8A6D00'], ['H', 'H⁺', INK]];
const SOLID_NAME: [Solid, string][] = [['BaSO4', 'BaSO₄'], ['MgOH2', 'Mg(OH)₂'], ['CaCO3', 'CaCO₃'], ['BaCO3', 'BaCO₃']];
const freshP2 = (): P2 => ({
  sol: { Na: 32, Cl: 34, Ca: 1, Mg: 1, SO4: 1, Ba: 0, OH: 0, CO3: 0, H: 0 },
  solid: { BaSO4: 0, MgOH2: 0, CaCO3: 0, BaCO3: 0 },
  order: [], filtered: false, acidFirst: false, ph: null, evap: false, ok: null, why: [], last: null,
});
/** 把溶液里的离子反应到不再变化：先沉淀，后中和；盐酸还会把 Mg(OH)₂、CaCO₃、BaCO₃ 溶解（BaSO₄ 不溶于盐酸）。 */
function react(p: P2) {
  const a = p.sol, d = p.solid, E = 1e-9;
  for (let guard = 0; guard < 60; guard++) {
    let q: number;
    if ((q = Math.min(a.Ba, a.SO4)) > E) { a.Ba -= q; a.SO4 -= q; d.BaSO4 += q; continue; }
    if ((q = Math.min(a.Ba, a.CO3)) > E) { a.Ba -= q; a.CO3 -= q; d.BaCO3 += q; continue; }
    if ((q = Math.min(a.Mg, a.OH / 2)) > E) { a.Mg -= q; a.OH -= 2 * q; d.MgOH2 += q; continue; }
    if ((q = Math.min(a.Ca, a.CO3)) > E) { a.Ca -= q; a.CO3 -= q; d.CaCO3 += q; continue; }
    if ((q = Math.min(a.H, a.OH)) > E) { a.H -= q; a.OH -= q; continue; }
    if ((q = Math.min(a.H / 2, a.CO3)) > E) { a.H -= 2 * q; a.CO3 -= q; continue; }
    if ((q = Math.min(a.H / 2, d.MgOH2)) > E) { a.H -= 2 * q; d.MgOH2 -= q; a.Mg += q; continue; }
    if ((q = Math.min(a.H / 2, d.CaCO3)) > E) { a.H -= 2 * q; d.CaCO3 -= q; a.Ca += q; continue; }
    if ((q = Math.min(a.H / 2, d.BaCO3)) > E) { a.H -= 2 * q; d.BaCO3 -= q; a.Ba += q; continue; }
    break;
  }
  for (const k of Object.keys(a) as Ion[]) if (Math.abs(a[k]) < 1e-9) a[k] = 0;
  for (const k of Object.keys(d) as Solid[]) if (Math.abs(d[k]) < 1e-9) d[k] = 0;
}
/** 100 mL 溶液的 pH（近似）：H⁺ 或 OH⁻ 过量按浓度算，CO₃²⁻ 按水解算。 */
function pHOf(p: P2) {
  const a = p.sol;
  if (a.H > 1e-6) return -Math.log10(a.H * 0.01);
  if (a.OH > 1e-6) return 14 + Math.log10(a.OH * 0.01);
  if (a.CO3 > 1e-6) return 14 + Math.log10(Math.sqrt(2.1e-4 * a.CO3 * 0.01));
  return 7;
}
const phColor = (ph: number) => (ph < 3 ? '#E2392B' : ph < 5 ? '#FF8A3D' : ph < 6.5 ? '#FFD43B' : ph < 7.5 ? '#7BC86C' : ph < 9.5 ? '#4BA3C3' : ph < 11.5 ? '#3B6FD4' : '#3B2FA8');
const phWord = (ph: number) => (ph < 6.5 ? '酸性' : ph > 7.5 ? '碱性' : '中性');
const solidSum = (p: P2) => p.solid.BaSO4 + p.solid.MgOH2 + p.solid.CaCO3 + p.solid.BaCO3;

export default function Brine() {
  const svg = useRef<SVGSVGElement>(null);
  const [part, setPart] = useState<'1' | '2'>('1');
  const [, force] = useState(0);
  const run = useRef<Run>(freshRun());
  const runs = useRef<Done[]>([]);
  const good = useRef<Done | null>(null);
  const bad = useRef<Done | null>(null);
  const typed = useRef(false);
  const p2 = useRef<P2>(freshP2());
  const held = useRef<{ id: Reagent; x: number; y: number; sx: number; sy: number; moved: boolean } | null>(null);
  const fx = useRef({ water: 0, salt: 0, mix: 0, balance: 0, reagent: 0, filt: 0, evap: 0, clock: 0 });
  const { tasks, complete } = useTasks('brine', [
    '完成溶解—过滤—蒸发，称出精盐的质量',
    '算出产率，再故意做错一步，看产率偏高还是偏低',
    '拓展：按正确顺序加试剂，除去 Ca²⁺、Mg²⁺、SO₄²⁻，得到精盐',
    '算出练一练里的答案',
  ]);
  const up = (patch: Partial<Run>) => { run.current = { ...run.current, ...patch }; force((n) => n + 1); };
  const redraw = () => force((n) => n + 1);

  // ---------- 第一部分：溶解、过滤、蒸发 ----------
  const weigh = () => { sfx.tap(); fx.current.balance = 1.2; up({ weighed: true }); };
  const pourWater = () => { sfx.pour(0.9); fx.current.water = 1.2; up({ poured: true }); };
  const addSalt = () => {
    const r = run.current;
    if (r.added >= CRUDE - 1e-9) return;
    sfx.pour(0.25); fx.current.salt = 0.7;
    up({ added: Math.min(CRUDE, r.added + SPOON) });
  };
  const stir = () => { sfx.tap(); up({ stir: 3 }); };
  const weighLeft = () => { sfx.ding(); fx.current.balance = 1.2; up({ weighedLeft: true, crudeDissolved: run.current.added }); };
  const fold = () => { sfx.pop(); up({ folded: true }); };
  const wet = () => { sfx.drip(); up({ wet: true }); };
  /** 往漏斗里倒一勺混合物。液面超过滤纸边缘、玻璃棒靠错位置、烧杯口或尖嘴没靠上，都记为错误。 */
  const pourMix = () => {
    const r = run.current;
    if (!r.folded || r.pouredF >= 1) return;
    const lvl = Math.min(1.3, r.level + 0.6);
    sfx.pour(0.6); fx.current.mix = 0.9;
    up({
      pouredF: Math.min(1, r.pouredF + 0.34), level: lvl,
      high: r.high || lvl > 1, torn: r.torn || r.rod !== 'three',
      spill: r.spill + (r.beakerOn ? 0 : LOSS_SPILL) + (r.tipOn ? 0 : LOSS_SPILL),
    });
  };
  const refilter = () => { sfx.pour(0.6); fx.current.mix = 0.9; up({ turbid: 0, refilter: run.current.refilter + 1, level: 0.8 }); };
  const toEvap = () => { sfx.pop(); up({ step: 2 }); };
  const toggleHeat = () => {
    const r = run.current;
    if (r.heat) sfx.tap(); else sfx.whoosh();
    up({ heat: !r.heat, overT: 0 });
  };
  const stirEvap = () => { sfx.tap(); up({ stirE: 3 }); };
  const weighProduct = () => {
    const r = run.current;
    if (r.water >= 5) return;
    const product = Math.max(0, soluteOf(r) - r.splash - LOSS_TRANSFER) + r.water + r.turbid;
    const errors = errorsOf(r);
    const done: Done = { crude: r.crudeDissolved, product, yield: (product / r.crudeDissolved) * 100, errors };
    runs.current = [...runs.current, done].slice(-4);
    if (errors.length) bad.current = done; else good.current = done;
    up({ step: 3, weighedP: true, product, errors, heat: false });
    complete(0);
    if (good.current && bad.current && typed.current) complete(1);
    if (errors.length) sfx.fail(); else sfx.success();
  };
  const redo = () => { sfx.tap(); run.current = freshRun(); redraw(); };
  const switchPart = (v: '1' | '2') => { sfx.pop(); setPart(v); };


  // ---------- 第二部分：沉淀法除杂 ----------
  const pour = (id: Reagent) => {
    const p = p2.current, before = { ...p.solid }, add = ADD[id];
    for (const k of Object.keys(add) as Ion[]) p.sol[k] += add[k] ?? 0;
    p.order.push(REAGENTS.find((x) => x.id === id)!.name);
    react(p);
    const formed = (Object.keys(p.solid) as Solid[]).filter((k) => p.solid[k] > before[k] + 1e-9);
    const dissolved = (Object.keys(p.solid) as Solid[]).filter((k) => p.solid[k] < before[k] - 1e-9);
    if (id === 'hcl' && !p.filtered) p.acidFirst = true;
    p.last = { id, formed, dissolved };
    p.ph = null; p.evap = false; p.ok = null;
    fx.current.reagent = 0.8;
    sfx.pour(0.4);
    if (dissolved.length) sfx.fizz(0.6);
    redraw();
  };
  const filter = () => {
    const p = p2.current;
    if (p.filtered && solidSum(p) < 1e-9) return;
    p.solid = { BaSO4: 0, MgOH2: 0, CaCO3: 0, BaCO3: 0 };
    p.filtered = true; p.ph = null;
    fx.current.filt = 1.2;
    sfx.pour(0.5);
    redraw();
  };
  const testPh = () => { p2.current.ph = pHOf(p2.current); sfx.drip(); redraw(); };
  const evaporate = () => {
    const p = p2.current, s = p.sol, why: string[] = [];
    if (!p.filtered) why.push('还没有过滤：沉淀会和精盐混在一起');
    else if (solidSum(p) > 1e-6) why.push('过滤后又生成了沉淀，要再过滤一次');
    if (s.Ca > 1e-6) why.push(`Ca²⁺ 还剩 ${fmt(s.Ca, 1)} mmol`);
    if (s.Mg > 1e-6) why.push(`Mg²⁺ 还剩 ${fmt(s.Mg, 1)} mmol`);
    if (s.SO4 > 1e-6) why.push(`SO₄²⁻ 还剩 ${fmt(s.SO4, 1)} mmol`);
    if (s.Ba > 1e-6) why.push(`Ba²⁺ 还剩 ${fmt(s.Ba, 1)} mmol`);
    if (s.OH > 1e-6) why.push(`OH⁻ 过量 ${fmt(s.OH, 1)} mmol（碱性），要加盐酸到中性`);
    if (s.CO3 > 1e-6) why.push(`CO₃²⁻ 过量 ${fmt(s.CO3, 1)} mmol（碱性），要加盐酸到中性`);
    if (s.H > 1e-6) why.push(`盐酸过量 ${fmt(s.H, 1)} mmol（酸性）`);
    p.evap = true; p.ok = why.length === 0; p.why = why;
    fx.current.evap = 1.6;
    if (p.ok) { complete(2); sfx.success(); } else sfx.fail();
    redraw();
  };
  const resetP2 = () => { sfx.tap(); p2.current = freshP2(); held.current = null; redraw(); };
  const preset = (list: Reagent[]) => { p2.current = freshP2(); for (const id of list) pour(id); };
  /** 抓住试剂瓶：拖到烧杯上方松手就倒一份（1 mmol）；只点一下也算倒一份。 */
  const grabBottle = (id: Reagent) => (e: React.PointerEvent) => {
    const p = svgPoint(svg.current, e.clientX, e.clientY);
    const h = { id, x: p.x, y: p.y, sx: p.x, sy: p.y, moved: false };
    held.current = h;
    sfx.tap();
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      h.x = q.x; h.y = q.y;
      if (Math.hypot(q.x - h.sx, q.y - h.sy) > 6) h.moved = true;
      redraw();
    }, () => {
      const over = h.x > 110 && h.x < 350 && h.y > 150 && h.y < 340;
      held.current = null;
      if (over || !h.moved) pour(id);
      redraw();
    });
  };

  // ---------- 动画：只在有东西在变时运行 ----------
  const r = run.current, f = fx.current;
  const busy1 = part === '1' && (
    (r.step === 0 && r.poured && ((r.added > 0 && r.dissolved < targetOf(r)) || r.stir > 0))
    || (r.step === 1 && r.level > 0)
    || (r.step === 2 && (r.heat || (r.hot > 0 && r.water > 0)))
  );
  const busy = busy1 || f.water > 0 || f.salt > 0 || f.mix > 0 || f.balance > 0 || f.reagent > 0 || f.filt > 0 || f.evap > 0;
  useRaf(busy, (dt) => {
    const o = fx.current, c = run.current;
    o.clock += dt;
    o.water = Math.max(0, o.water - dt); o.salt = Math.max(0, o.salt - dt); o.mix = Math.max(0, o.mix - dt);
    o.balance = Math.max(0, o.balance - dt); o.reagent = Math.max(0, o.reagent - dt); o.filt = Math.max(0, o.filt - dt); o.evap = Math.max(0, o.evap - dt);
    if (part === '1') {
      if (c.step === 0 && c.poured) {
        const patch: Partial<Run> = {}, tg = targetOf(c);
        if (c.dissolved < tg) patch.dissolved = Math.min(tg, c.dissolved + (c.stir > 0 ? 0.6 : 0.05) * dt);
        if (c.stir > 0) patch.stir = Math.max(0, c.stir - dt);
        if (Object.keys(patch).length) up(patch);
      } else if (c.step === 1 && c.level > 0) {
        const lvl = Math.max(0, c.level - (c.wet ? 0.5 : 0.22) * dt);
        const patch: Partial<Run> = { level: lvl };
        if (lvl === 0 && c.pouredF >= 1 && !c.doneF) {
          patch.doneF = true;
          patch.turbid = c.high || c.torn ? Math.min(c.added * (1 - NACL), MUD_PASS) : 0;
          sfx.ding();
        }
        up(patch);
      } else if (c.step === 2) {
        let { heat, hot, water, splash, stirE, overT } = c;
        if (heat) {
          hot = Math.min(2.5, hot + 2 * dt);
          if (water > 0) {
            water = Math.max(0, water - dt);
            // 溶液变浓后还不搅拌：局部温度过高，液滴飞溅
            if (water < 5 && stirE <= 0) { splash += 0.12 * dt; if (Math.random() < dt * 4) sfx.sizzle(0.25); }
          } else {
            overT += dt;
            if (overT > 1.5) { splash += 0.1 * dt; if (Math.random() < dt * 4) sfx.sizzle(0.25); } // 蒸干后继续加热
          }
        } else if (hot > 0 && water > 0) {
          const d = Math.min(hot, water, 0.8 * dt); // 余热
          water -= d; hot -= d;
        }
        if (stirE > 0) stirE = Math.max(0, stirE - dt);
        up({ heat, hot, water, splash, stirE, overT });
      }
    }
    redraw();
  });

  // ---------- 画面里用到的量 ----------
  const p = p2.current, t = f.clock;
  const left = CRUDE - r.added; // 剩余粗盐
  const pileM = r.added * (1 - NACL) + (r.added * NACL - r.dissolved); // 杯底固体：泥沙 + 没溶的 NaCl
  const onPan = r.weighedLeft ? left : r.weighed ? CRUDE : 0; // 天平左盘里的粗盐
  const balAng = f.balance > 0 ? Math.sin(f.balance * 14) * 0.12 * f.balance : 0;
  const cylP = f.water > 0 ? 1 - f.water / 1.2 : 0; // 倒水进度
  const waterLvl = r.poured ? 34 * (f.water > 0 ? cylP : 1) : 0;
  const steps = part === '1' ? ['溶解', '过滤', '蒸发', '称量 · 产率'] : ['加沉淀剂', '过滤', '加盐酸', '蒸发结晶'];
  const neutral = p.sol.OH + p.sol.CO3 + p.sol.H < 1e-6;
  const stepNow = part === '1' ? r.step : !p.filtered ? 0 : p.evap ? 3 : p.ph !== null || neutral || p.order[p.order.length - 1] === '盐酸' ? 2 : 1;
  const stepper = (
    <g>
      {steps.map((s, i) => {
        const on = i === stepNow, past = i < stepNow;
        return (
          <g key={s}>
            <rect x={14 + i * 131} y="12" width="125" height="24" rx="4" fill={on ? YELLOW : past ? '#E7F5EE' : '#fff'} stroke={INK} strokeWidth="2" />
            <text x={76.5 + i * 131} y="28.5" fontSize="12" textAnchor="middle" fontWeight={on ? 900 : 700} fill={past ? GREEN : INK}>{i + 1} {s}</text>
          </g>
        );
      })}
      <text x="806" y="28" fontSize="12" fontWeight="700" textAnchor="end" fill={SOFT}>{part === '1' ? '第一部分 · 粗盐中难溶性杂质的去除' : '第二部分 · 除去可溶性杂质（拓展）'}</text>
    </g>
  );
  const mark = (n: number, x: number, y: number, ok: boolean) => (
    <g key={n}><circle cx={x} cy={y} r="8.5" fill={ok ? YELLOW : '#FFC9C2'} stroke={INK} strokeWidth="1.5" /><text x={x} y={y + 4} fontSize="11" fontWeight="900" textAnchor="middle">{n}</text></g>
  );
  const tick = (b: boolean) => <tspan fill={b ? GREEN : RED} fontWeight="900">{b ? '✔' : '✘'}</tspan>;
  const rod = (x1: number, y1: number, x2: number, y2: number) => (
    <g><path d={`M${x1} ${y1}L${x2} ${y2}`} stroke={INK} strokeWidth="6.5" strokeLinecap="round" /><path d={`M${x1} ${y1}L${x2} ${y2}`} stroke="#DFF3FF" strokeWidth="3.5" strokeLinecap="round" /></g>
  );

  // ---------- 第一部分 · 步骤 1：溶解 ----------
  const sw = r.stir > 0 ? Math.sin(t * 9) * 24 : 0;
  const pk = clamp(pileM / 1.4, 0.15, 1);
  const step0 = (
    <g>
      {/* 托盘天平 */}
      <rect x="52" y="400" width="120" height="14" rx="3" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x="107" y="306" width="10" height="94" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <g transform={`rotate(${balAng * 57.3} 112 306)`}>
        <path d="M62 306H162" stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <path d="M62 306L44 330M62 306L80 330M162 306L144 330M162 306L180 330" stroke={INK} strokeWidth="1.5" />
        <path d="M40 330Q62 342 84 330Z" fill="#E8E8EE" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M140 330Q162 342 184 330Z" fill="#E8E8EE" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        {onPan > 0 && <path d={`M47 330Q62 ${330 - 26 * (onPan / CRUDE)} 77 330Z`} fill="#EFE8D8" stroke={INK} strokeWidth="2" strokeLinejoin="round" />}
        {onPan > 0 && [55, 62, 69, 59, 66].map((x, i) => <circle key={i} cx={x} cy={328 - (i % 2) * 3 - (onPan / CRUDE) * 4} r="1.3" fill="#9C8463" />)}
        {onPan > 0 && <g><rect x="152" y="318" width="20" height="12" rx="2" fill="#C9CFDA" stroke={INK} strokeWidth="2" /><rect x="158" y="313" width="8" height="5" rx="1" fill="#C9CFDA" stroke={INK} strokeWidth="1.5" /></g>}
        <path d="M112 306V338" stroke={RED} strokeWidth="2.5" strokeLinecap="round" />
      </g>
      <path d="M100 342Q112 350 124 342" fill="none" stroke={INK} strokeWidth="1.5" />
      <text x="62" y="296" fontSize="11" fontWeight="700" textAnchor="middle">{r.weighedLeft ? `剩余 ${fmt(left, 1)} g` : r.weighed ? '粗盐 5.0 g' : '空盘'}</text>
      <text x="162" y="296" fontSize="11" textAnchor="middle" fill={SOFT}>{onPan > 0 ? `砝码 ${fmt(onPan, 1)} g` : ''}</text>
      <text x="112" y="430" fontSize="11" textAnchor="middle" fill={SOFT}>托盘天平（左物右码）</text>
      {/* 量筒：倒水时整体倾斜到烧杯上方 */}
      <g transform={`translate(${cylP * 96} ${-cylP * 10}) rotate(${cylP * 78} 232 236)`}>
        <rect x="212" y="400" width="40" height="8" rx="2" fill={METAL} stroke={INK} strokeWidth="2" />
        <rect x="216" y="214" width="32" height="186" fill="#fff" fillOpacity="0.6" stroke={INK} strokeWidth="2.5" />
        <rect x="218" y={r.poured ? 392 : 238} width="28" height={r.poured ? 6 : 160} fill="#BFE6FF" />
        {!r.poured && <path d="M218 238Q232 243 246 238" fill="none" stroke="#5AA6D8" strokeWidth="2" />}
        {Array.from({ length: 11 }, (_, i) => <line key={i} x1="216" x2={i % 5 === 0 ? 229 : 224} y1={396 - i * 16} y2={396 - i * 16} stroke={INK} strokeWidth="1.5" />)}
        {cylP === 0 && <g fontSize="11" fill={SOFT}><text x="252" y="240">10</text><text x="252" y="320">5</text><text x="252" y="400">0</text><text x="232" y="206" fontWeight="700" fill={INK} textAnchor="middle">量筒</text></g>}
      </g>
      {cylP > 0 && cylP < 1 && <path d={`M${232 + cylP * 96} ${236 - cylP * 10}Q${348 + cylP * 96} ${256 - cylP * 10} 346 ${405 - waterLvl}`} fill="none" stroke="#8CCBF2" strokeWidth="4" strokeLinecap="round" />}
      {/* 烧杯：水、杯底固体、玻璃棒 */}
      <rect x="321" y={405 - waterLvl} width="114" height={waterLvl} fill="#CFE8FA" />
      {waterLvl > 0 && <line x1="321" x2="435" y1={405 - waterLvl} y2={405 - waterLvl} stroke="#5AA6D8" strokeWidth="2" />}
      {pileM > 0.001 && <path d={`M${346 - 14 * pk} 405Q378 ${397 - 22 * pk} ${410 + 14 * pk} 405Z`} fill="#E6DCC6" stroke={INK} strokeWidth="2" strokeLinejoin="round" />}
      {pileM > 0.001 && Array.from({ length: 9 }, (_, i) => <circle key={i} cx={354 + i * 6} cy={402 - (i % 3) * 2.5 - pk * 4} r="1.4" fill={i % 2 ? '#fff' : '#9C8463'} />)}
      <path d="M312 292L318 298V408H438V298L444 292" fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      {rod(352 + sw, 402, 398 + sw * 0.4, 252)}
      {r.stir > 0 && waterLvl > 6 && <path d={`M334 ${405 - waterLvl / 2}q10 -5 20 0q10 5 20 0`} fill="none" stroke="#5AA6D8" strokeWidth="1.5" opacity="0.8" />}
      <text x="378" y="430" fontSize="11" textAnchor="middle" fill={SOFT}>烧杯</text>
      {r.poured && cylP === 0 && <text x="448" y="388" fontSize="11" fontWeight="700">10 mL 水</text>}
      {/* 药匙和落下的粗盐 */}
      {f.salt > 0 && (
        <g transform={`translate(350 ${266 - (f.salt / 0.7) * 14}) rotate(-18)`}>
          <path d="M0 0H46Q58 0 58 7Q58 14 46 14H0Z" fill="#E8E8EE" stroke={INK} strokeWidth="2" />
          <ellipse cx="44" cy="7" rx="10" ry="5" fill="#EFE8D8" stroke={INK} strokeWidth="1.5" />
        </g>
      )}
      {f.salt > 0 && [0, 1, 2].map((i) => <circle key={i} cx={392 + i * 5} cy={288 + (((0.7 - f.salt) * 110 + i * 17) % 84)} r="2" fill="#EFE8D8" stroke={INK} strokeWidth="1" />)}
    </g>
  );
  const rows0: [string, string][] = [
    ['称取的粗盐', r.weighed ? '5.0 g' : '—'],
    ['量取的水', r.poured ? '10 mL' : '—'],
    ['已加入粗盐', `${fmt(r.added, 1)} g`],
    ['已溶解 NaCl', `${fmt(r.dissolved, 2)} g`],
    ['还能再溶 NaCl', r.added > 0 && r.dissolved >= CAP - 0.001 ? '已饱和' : `${fmt(Math.max(0, CAP - r.dissolved), 2)} g`],
    ['杯底固体', `${fmt(pileM, 2)} g`],
    ['剩余粗盐', r.weighedLeft ? `${fmt(left, 1)} g` : '—'],
    ['溶解的粗盐', r.weighedLeft ? `${fmt(r.added, 1)} g` : '—'],
  ];
  const todo0: [string, boolean][] = [['称取 5.0 g 粗盐', r.weighed], ['量取 10 mL 水倒入烧杯', r.poured], ['加盐并搅拌，直到不再溶解', r.weighedLeft && r.dissolved >= targetOf(r) - 0.01 && r.added * NACL >= CAP - 0.01], ['称量剩余粗盐', r.weighedLeft]];
  const panel0 = (
    <g>
      <rect x="546" y="44" width="260" height="406" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="558" y="64" fontSize="13" fontWeight="700">实验记录</text>
      {rows0.map(([k, v], i) => (
        <g key={k}><text x="558" y={90 + i * 24} fontSize="12" fill={SOFT}>{k}</text><text x="794" y={90 + i * 24} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)">{v}</text></g>
      ))}
      <rect x="556" y="280" width="240" height="62" rx="4" fill="#FFF8E1" stroke={INK} strokeWidth="1.5" />
      <text x="564" y="298" fontSize="11">20 ℃ 时 100 g 水最多溶 <tspan fontWeight="700">36.0 g</tspan> NaCl</text>
      <text x="564" y="316" fontSize="11">10 mL 水最多溶 <tspan fontWeight="700">3.6 g</tspan> NaCl</text>
      <text x="564" y="334" fontSize="11">这包粗盐里约 90% 是 NaCl，其余是泥沙</text>
      {todo0.map(([k, ok], i) => <text key={k} x="558" y={366 + i * 20} fontSize="12">{tick(ok)} {k}</text>)}
    </g>
  );

  // ---------- 第一部分 · 步骤 2：过滤 ----------
  const mixCol = '#E6DDC8', filtCol = r.turbid > 0 ? '#CDBE9E' : '#D6ECFA';
  const lv = Math.min(r.level, 1.15), surfY = 208 - lv * 68, hw = ((208 - surfY) / 68) * 44.4; // 液面；level = 1 正好到滤纸边缘
  const rb = r.tipOn ? { x: 246, y: 258 } : { x: 201, y: 290 }; // 承接烧杯的左上角
  const filtLvl = r.pouredF * 46, pouring = f.mix > 0;
  const rodTip: [number, number] = r.rod === 'three' ? [268, 162] : [224, 164];
  const checks1: [string, boolean, string][] = [
    ['一贴：滤纸紧贴漏斗内壁', r.folded && r.wet, !r.folded ? '先把滤纸对折两次放进去' : r.wet ? '已润湿，没有气泡' : '有气泡，过滤变慢'],
    ['二低：滤纸边缘低于漏斗口', r.folded, r.folded ? '滤纸边缘比漏斗口低一点' : '滤纸还没放'],
    ['二低：液面低于滤纸边缘', !r.high, r.high ? '液面高过了边缘，滤液浑浊' : '分次倒，等液面下去再倒'],
    ['三靠：烧杯口紧靠玻璃棒', r.beakerOn, r.beakerOn ? '液体沿玻璃棒流下' : '悬空倒，液体会溅出'],
    ['三靠：玻璃棒下端靠三层滤纸', r.rod === 'three', r.rod === 'three' ? '不会戳破滤纸' : r.rod === 'one' ? '靠在一层处，戳破了滤纸' : '没用玻璃棒，液流冲破滤纸'],
    ['三靠：漏斗尖嘴紧靠烧杯内壁', r.tipOn, r.tipOn ? '滤液沿内壁流下' : '悬空，滤液飞溅'],
  ];
  const step1 = (
    <g>
      {/* 铁架台 */}
      <rect x="40" y="420" width="120" height="12" rx="2" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x="92" y="66" width="8" height="354" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <path d="M100 196H236" stroke={INK} strokeWidth="4" />
      <ellipse cx="246" cy="196" rx="46" ry="7" fill="none" stroke={INK} strokeWidth="3" />
      {/* 承接烧杯和滤液 */}
      <rect x={rb.x + 3} y={rb.y + 162 - filtLvl} width="84" height={filtLvl} fill={filtCol} />
      <path d={`M${rb.x - 5} ${rb.y - 3}L${rb.x} ${rb.y + 6}V${rb.y + 162}H${rb.x + 90}V${rb.y + 6}L${rb.x + 95} ${rb.y - 3}`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      {r.level > 0 && [0, 1].map((i) => <circle key={i} cx={246} cy={264 + ((t * 80 + i * 40) % Math.max(10, rb.y + 160 - filtLvl - 264))} r="2.5" fill={filtCol} stroke={INK} strokeWidth="1" />)}
      {/* 漏斗、滤纸、漏斗里的混合物 */}
      <path d="M196 130H296L251 210V262H241V210Z" fill="#fff" fillOpacity="0.55" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {r.folded && <path d="M201.6 140H290.4L246 208Z" fill="#fff" stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />}
      {r.folded && <path d="M290.4 140L246 208" stroke={INK} strokeWidth="3" strokeLinecap="round" />}
      {r.folded && !r.wet && [[212, 152], [223, 170], [234, 188]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.2" fill="#fff" stroke={BLUE} strokeWidth="1.5" />)}
      {r.level > 0 && <path d={`M246 208L${246 - hw} ${surfY}H${246 + hw}Z`} fill={mixCol} />}
      {r.level > 0 && <line x1={246 - hw} x2={246 + hw} y1={surfY} y2={surfY} stroke={r.level > 1 ? RED : '#8C7B5A'} strokeWidth="2" />}
      {r.torn && <path d="M256 172l7 -5l-3 8l8 -3" fill="none" stroke={RED} strokeWidth="2.2" strokeLinejoin="round" />}
      {/* 盛混合物的烧杯、玻璃棒、液流 */}
      <g transform={`translate(${r.beakerOn ? 0 : -10} ${r.beakerOn ? 0 : -24}) rotate(${pouring ? 46 : 0} 186 84)`}>
        <rect x="113" y={132 - 34 * (1 - r.pouredF)} width="70" height={34 * (1 - r.pouredF)} fill={mixCol} />
        {r.pouredF < 1 && <path d={`M118 148Q148 ${148 - 16 * (1 - r.pouredF)} 178 148Z`} fill="#E6DCC6" stroke={INK} strokeWidth="1.5" />}
        <path d="M106 74L110 80V150H186V80L190 74" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      </g>
      {pouring && (r.beakerOn
        ? <path d={`M188 86L${rodTip[0]} ${rodTip[1]}`} stroke={mixCol} strokeWidth="4" strokeLinecap="round" />
        : <path d="M176 60Q214 66 226 134" fill="none" stroke={mixCol} strokeWidth="4" strokeLinecap="round" />)}
      {r.rod !== 'none' && rod(r.beakerOn ? 188 : 200, r.beakerOn ? 86 : 104, rodTip[0], rodTip[1])}
      {!r.folded && <g><circle cx="430" cy="404" r="18" fill="#fff" stroke={INK} strokeWidth="2" /><path d="M412 404H448M430 386V422" stroke={INK} strokeWidth="1.2" strokeDasharray="3 3" /><text x="430" y="376" fontSize="11" textAnchor="middle" fill={SOFT}>滤纸：对折两次</text></g>}
      <text x="148" y="168" fontSize="11" textAnchor="middle" fill={SOFT}>粗盐和水</text>
      <text x="316" y="150" fontSize="11" fontWeight="700">漏斗</text>
      {r.folded && <text x="316" y="168" fontSize="11" fill={r.torn ? RED : SOFT}>{r.torn ? '滤纸破了' : '滤纸'}</text>}
      <text x={rb.x + 45} y="438" fontSize="11" textAnchor="middle" fill={SOFT}>承接烧杯</text>
      <text x="64" y="438" fontSize="11" textAnchor="middle" fill={SOFT}>铁架台</text>
      {mark(1, 212, 146, r.folded && r.wet)}
      {mark(2, 188, 136, r.folded)}
      {r.level > 0 && mark(3, 246 + hw + 11, surfY, r.level <= 1 && !r.high)}
      {mark(4, 202, 72, r.beakerOn)}
      {r.rod !== 'none' && mark(5, rodTip[0] + 4, rodTip[1] - 14, r.rod === 'three')}
      {mark(6, 228, 266, r.tipOn)}
    </g>
  );
  const panel1 = (
    <g>
      <rect x="546" y="44" width="260" height="406" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="558" y="64" fontSize="13" fontWeight="700">过滤：一贴二低三靠</text>
      {checks1.map(([k, ok, why], i) => (
        <g key={k}>
          <text x="558" y={90 + i * 36} fontSize="12" fontWeight="700">{tick(ok)} {k}</text>
          <text x="570" y={106 + i * 36} fontSize="11" fill={ok ? SOFT : RED}>{why}</text>
        </g>
      ))}
      <line x1="556" x2="796" y1="300" y2="300" stroke={INK} strokeOpacity="0.2" />
      <text x="558" y="322" fontSize="12" fontWeight="700">滤液：{r.doneF ? (r.turbid > 0 ? <tspan fill={RED}>浑浊 {tick(false)}</tspan> : <tspan fill={GREEN}>澄清 {tick(true)}</tspan>) : <tspan fill={SOFT}>还在过滤…</tspan>}</text>
      <text x="558" y="344" fontSize="12" fill={SOFT}>已倒入 {Math.round(r.pouredF * 100)}%　漏斗液面 {Math.round(r.level * 100)}%</text>
      <text x="558" y="364" fontSize="11" fill={SOFT}>液面 100% 就是滤纸边缘，不能超过</text>
      <rect x="556" y="378" width="240" height="60" rx="4" fill="#FFF8E1" stroke={INK} strokeWidth="1.5" />
      <text x="564" y="396" fontSize="11">滤纸破了、液面高过边缘，泥沙都会漏进</text>
      <text x="564" y="414" fontSize="11">滤液。滤液浑浊时要<b>再过滤一次</b>。</text>
      <text x="564" y="430" fontSize="11" fill={SOFT}>过滤后滤纸上是泥沙，滤液是食盐水。</text>
    </g>
  );

  // ---------- 第一部分 · 步骤 3：蒸发 ----------
  const dishLvl = 22 * clamp(r.water / 4, 0, 1);
  const nC = Math.round(34 * clamp((WATER0 - r.water) / WATER0, 0, 1));
  const stirX = r.stirE > 0 ? Math.sin(t * 9) * 26 : 0;
  const fl = 1 + 0.14 * Math.sin(t * 17) + 0.08 * Math.sin(t * 29);
  const splashing = r.heat && ((r.water > 0 && r.water < 5 && r.stirE <= 0) || (r.water <= 0 && r.overT > 1.5));
  const status2 = r.heat
    ? (r.water > 0 ? '加热中：水变成水蒸气，溶液越来越浓' : r.overT > 1.5 ? '已经蒸干还在加热，固体要飞溅了！' : '已经蒸干，快熄灭酒精灯')
    : r.water <= 0 ? '已蒸干，可以转移称量了' : r.hot > 0 ? '停止加热：靠蒸发皿的余热把水蒸干' : '先点燃酒精灯';
  const stat = (x: number, k: string, v: string, col = INK) => (
    <g><rect x={x} y="54" width="156" height="46" rx="5" fill="#fff" stroke={INK} strokeWidth="2" /><text x={x + 10} y="72" fontSize="11" fill={SOFT}>{k}</text><text x={x + 10} y="92" fontSize="15" fontWeight="700" fontFamily="var(--num)" fill={col}>{v}</text></g>
  );
  const step2 = (
    <g>
      {stat(30, '滤液里的 NaCl', `${fmt(soluteOf(r), 2)} g`)}
      {stat(196, '蒸发皿里剩下的水', `${fmt(r.water, 1)} g`, r.water <= 0.05 ? GREEN : INK)}
      {stat(362, '飞溅损失的 NaCl', `${fmt(r.splash, 2)} g`, r.splash > 0.01 ? RED : INK)}
      <text x="274" y="124" fontSize="12" fontWeight="700" textAnchor="middle" fill={splashing ? RED : INK}>{status2}</text>
      {/* 三脚架、石棉网、酒精灯 */}
      <path d="M172 420L196 318M328 420L304 318" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <rect x="176" y="312" width="148" height="7" rx="2" fill={METAL} stroke={INK} strokeWidth="2" />
      <rect x="230" y="362" width="40" height="44" rx="8" fill="#E8F0FF" stroke={INK} strokeWidth="2.5" />
      <rect x="242" y="350" width="16" height="14" rx="2" fill="#C9CFDA" stroke={INK} strokeWidth="2" />
      <rect x="246" y="340" width="8" height="12" fill="#EDEBE3" stroke={INK} strokeWidth="1.5" />
      {r.heat ? (
        <g transform={`translate(250 340) scale(1 ${fl})`}>
          <path d="M0 0C-13 -3 -12 -17 -3 -27C-2 -20 2 -21 2 -30C10 -21 13 -8 0 0Z" fill={ORANGE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
          <path d="M0 -2C-6 -3 -6 -11 -1 -17C0 -12 3 -12 4 -8C5 -5 3 -2 0 -2Z" fill={YELLOW} />
        </g>
      ) : <rect x="238" y="330" width="24" height="12" rx="3" fill={METAL} stroke={INK} strokeWidth="2" />}
      {/* 蒸发皿：液体和析出的固体 */}
      <clipPath id="brine-dish"><path d="M187 283Q187 311 250 311Q313 311 313 283Z" /></clipPath>
      <g clipPath="url(#brine-dish)">
        <rect x="186" y={311 - dishLvl} width="128" height={dishLvl} fill="#D6ECFA" />
        {Array.from({ length: nC }, (_, i) => <rect key={i} x={204 + (i % 12) * 8 + (Math.floor(i / 12) % 2) * 4} y={303 - Math.floor(i / 12) * 6} width="6" height="6" fill="#fff" stroke={INK} strokeWidth="1.1" transform={`rotate(${(i * 29) % 40 - 20} ${207 + (i % 12) * 8} ${306 - Math.floor(i / 12) * 6})`} />)}
      </g>
      <path d="M186 282Q186 312 250 312Q314 312 314 282" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M184 282H316" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      {rod(232 + stirX, 306, 290 + stirX * 0.5, 232)}
      {(r.heat || r.hot > 0.3) && Array.from({ length: 5 }, (_, i) => {
        const u = (t * 0.6 + i / 5) % 1;
        return <circle key={i} cx={210 + i * 20 + Math.sin(t * 2 + i) * 6} cy={274 - u * 58} r={6 + u * 8} fill="#fff" stroke="#C9C5BB" strokeWidth="1.2" opacity={(1 - u) * 0.7} />;
      })}
      {splashing && Array.from({ length: 7 }, (_, i) => {
        const u = (t * 1.6 + i / 7) % 1, a = -2.6 + i * 0.38;
        return <circle key={i} cx={250 + Math.cos(a) * 70 * u} cy={286 + Math.sin(a) * 60 * u + 90 * u * u} r="3" fill="#fff" stroke={RED} strokeWidth="1.5" />;
      })}
      <text x="330" y="290" fontSize="11" fontWeight="700">蒸发皿</text>
      <text x="336" y="320" fontSize="11" fill={SOFT}>石棉网</text>
      <text x="300" y="240" fontSize="11" fill={SOFT}>玻璃棒</text>
      <text x="292" y="392" fontSize="11" fill={SOFT}>酒精灯</text>
      <text x="132" y="392" fontSize="11" fill={SOFT}>三脚架</text>
    </g>
  );
  const panel2a = (
    <g>
      <rect x="546" y="44" width="260" height="406" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="558" y="64" fontSize="13" fontWeight="700">蒸发</text>
      {([['滤液里的 NaCl', `${fmt(soluteOf(r), 2)} g`], ['已析出的固体', `${fmt(Math.max(0, soluteOf(r) - r.splash - LOSS_TRANSFER) * clamp(1 - r.water / WATER0, 0, 1), 2)} g`], ['蒸发皿里剩下的水', `${fmt(r.water, 1)} g`], ['飞溅损失', `${fmt(r.splash, 2)} g`]] as [string, string][]).map(([k, v], i) => (
        <g key={k}><text x="558" y={90 + i * 24} fontSize="12" fill={SOFT}>{k}</text><text x="794" y={90 + i * 24} fontSize="13" fontWeight="700" textAnchor="end" fontFamily="var(--num)" fill={k === '飞溅损失' && r.splash > 0.01 ? RED : INK}>{v}</text></g>
      ))}
      <line x1="556" x2="796" y1="186" y2="186" stroke={INK} strokeOpacity="0.2" />
      <text x="558" y="210" fontSize="12" fontWeight="700">{tick(r.stirE > 0 || !r.heat || r.water >= 5)} 玻璃棒不断搅拌</text>
      <text x="570" y="228" fontSize="11" fill={r.heat && r.water < 5 && r.stirE <= 0 ? RED : SOFT}>{r.heat && r.water < 5 && r.stirE <= 0 ? '没有搅拌，液滴正在飞溅！' : '防止局部温度过高，液滴飞溅'}</text>
      <text x="558" y="256" fontSize="12" fontWeight="700">{tick(!r.heat || r.water > 2.5)} 出现较多固体时停止加热</text>
      <text x="570" y="274" fontSize="11" fill={r.heat && r.water <= 2.5 ? RED : SOFT}>{r.heat && r.water <= 2.5 ? '固体已经很多了，还在加热' : '剩 2.5 g 水左右就该停火'}</text>
      <text x="558" y="302" fontSize="12" fontWeight="700">{tick(r.water <= 0.05)} 利用余热蒸干</text>
      <text x="570" y="320" fontSize="11" fill={SOFT}>{r.water <= 0.05 ? '已经蒸干' : r.hot > 0 && !r.heat ? '余热蒸发中…' : '停火后蒸发皿还是热的'}</text>
      <rect x="556" y="338" width="240" height="100" rx="4" fill="#FFF8E1" stroke={INK} strokeWidth="1.5" />
      <text x="564" y="356" fontSize="11">不搅拌 → 局部温度过高，液滴飞溅，</text>
      <text x="564" y="374" fontSize="11">精盐损失，产率<b>偏低</b>。</text>
      <text x="564" y="394" fontSize="11">没蒸干就称量 → 水也算进精盐的质量，</text>
      <text x="564" y="412" fontSize="11">产率<b>偏高</b>。蒸干后继续加热 → 固体飞溅。</text>
      <text x="564" y="430" fontSize="11" fill={SOFT}>玻璃棒在这里的作用：搅拌，防飞溅。</text>
    </g>
  );
    const [guess, setGuess] = useState(90);
  const [checked, setChecked] = useState<boolean | null>(null);

  // ---------- 第一部分 · 步骤 4：称量与产率 ----------
  const last = runs.current[runs.current.length - 1];
  const panel3 = (
    <g>
      <rect x="546" y="44" width="260" height="406" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="558" y="64" fontSize="13" fontWeight="700">称量 · 产率</text>
      <text x="558" y="86" fontSize="12" fill={SOFT}>产率 = 精盐质量 ÷ 溶解的粗盐质量 × 100%</text>
      {last ? (
        <>
          {([['溶解的粗盐', `${fmt(last.crude, 1)} g`], ['得到的精盐', `${fmt(last.product, 2)} g`], ['产率', `${fmt(last.yield, 1)}%`]] as [string, string][]).map(([k, v], i) => (
            <g key={k} transform={`translate(558 ${112 + i * 26})`}><text fontSize="12" fill={SOFT}>{k}</text><text x="236" fontSize="14" fontWeight="800" textAnchor="end" fontFamily="var(--num)">{v}</text></g>
          ))}
          <text x="558" y="198" fontSize="12" fontWeight="700" fill={last.errors.length ? RED : GREEN}>{last.errors.length ? '这次操作有错误：' : '这次操作规范 ✔'}</text>
          {last.errors.slice(0, 3).map((e, i) => {
            const cut = e.text.indexOf('，');
            return (
              <text key={i} x="558" y={218 + i * 52} fontSize="11.5" fill={SOFT}>
                <tspan x="558" fontWeight="700" fill={INK}>{e.tag}</tspan>
                <tspan x="558" dy="16">{cut > 0 ? e.text.slice(0, cut + 1) : e.text}</tspan>
                {cut > 0 && <tspan x="558" dy="15">{e.text.slice(cut + 1)}</tspan>}
                <tspan x="558" dy="16" fontWeight="700" fill={e.dir === 'low' ? RED : ORANGE}>产率{e.dir === 'low' ? '偏低' : '偏高'}</tspan>
              </text>
            );
          })}
          {last.errors.length > 3 && <text x="558" y="380" fontSize="11.5" fill={SOFT}>……还有 {last.errors.length - 3} 条</text>}
        </>
      ) : <text x="558" y="120" fontSize="12" fill={SOFT}>蒸发到水少于 5 g 后点「称精盐」</text>}
      <line x1="556" x2="796" y1="390" y2="390" stroke={INK} strokeOpacity="0.2" />
      <text x="558" y="410" fontSize="12" fontWeight="700">你算的产率：{guess}%　{checked === null ? '' : checked ? <tspan fill={GREEN}>✔ 算对了</tspan> : <tspan fill={RED}>✗ 再算算</tspan>}</text>
      <text x="558" y="430" fontSize="11.5" fill={SOFT}>用下面的滑块填入，再点「核对产率」。</text>
    </g>
  );

  // ---------- 第二部分画面：试剂瓶拖进烧杯 ----------
  const bottle = (b: (typeof REAGENTS)[number], x: number, y: number, ghost = false) => (
    <g transform={`translate(${x} ${y})`} opacity={ghost ? 0.85 : 1}>
      <rect x="-34" y="-42" width="68" height="84" rx="6" fill={b.color} stroke={INK} strokeWidth="2.5" />
      <rect x="-12" y="-54" width="24" height="14" rx="3" fill={METAL} stroke={INK} strokeWidth="2" />
      <text y="-12" fontSize="14" textAnchor="middle" fontWeight="800">{b.name}</text>
      <text y="6" fontSize="10.5" textAnchor="middle" fill={SOFT}>{b.role}</text>
      <text y="28" fontSize="10.5" textAnchor="middle" fill={SOFT}>{ghost ? '松手倒入' : '拖到烧杯上'}</text>
    </g>
  );
  const part2 = (
    <g>
      <rect x="118" y="196" width="224" height="134" fill={p.evap && p.ok ? '#F4FAFF' : solidSum(p) > 0.01 ? '#EEF2F4' : '#DFF3FF'} />
      {p.evap && p.ok && <path d="M126 330q40 -34 104 -10q50 -20 104 10z" fill="#fff" stroke={INK} strokeWidth="2" />}
      {solidSum(p) > 0.01 && (SOLID_NAME.filter(([k]) => p.solid[k] > 0.01) as [Solid, string][]).map(([k, name], i, arr) => {
        const w = 150 + (i - (arr.length - 1) / 2) * 74;
        return (
          <g key={k}>
            <ellipse cx={w} cy={322} rx={14 + p.solid[k] * 8} ry={5 + p.solid[k] * 4} fill="#fff" stroke={INK} strokeWidth="2" />
            <text x={w} y="352" fontSize="11" textAnchor="middle" fontWeight="700" {...halo}>{name}</text>
          </g>
        );
      })}
      {p.filtered && solidSum(p) < 0.01 && !p.evap && <text x="230" y="268" fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN} {...halo}>已过滤：滤液里只剩可溶离子</text>}
      {IMPURITY.map(([k, label, col], i) => p.sol[k] > 0.01 && Array.from({ length: Math.min(8, Math.ceil(p.sol[k])) }, (_, j) => (
        <circle key={`${k}${j}`} cx={136 + ((i * 53 + j * 71) % 190)} cy={212 + ((i * 37 + j * 59) % 96)} r="5" fill={col} stroke={INK} strokeWidth="1.2" opacity="0.9"><title>{label}</title></circle>
      )))}
      <path d="M110 150V326q0 12 12 12h216q12 0 12 -12V150" fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      {[100, 200, 300].map((ml) => <line key={ml} x1="110" x2="124" y1={330 - ml * 0.44} y2={330 - ml * 0.44} stroke={INK} strokeWidth="1.5" />)}
      <text x="230" y="372" fontSize="12" textAnchor="middle" fontWeight="700">烧杯：含 Ca²⁺、Mg²⁺、SO₄²⁻ 的粗盐溶液</text>
      <text x="230" y="392" fontSize="11.5" textAnchor="middle" fill={SOFT}>把试剂瓶拖到烧杯上（或点一下）就加入 1 mmol</text>
      {REAGENTS.map((b) => (
        <g key={b.id} className="handle" onPointerDown={grabBottle(b.id)}>{bottle(b, b.x + 34, 98)}</g>
      ))}
      {held.current && bottle(REAGENTS.find((b) => b.id === held.current!.id)!, held.current.x, held.current.y, true)}
      <g>
        <rect x="380" y="50" width="426" height="400" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="394" y="72" fontSize="13" fontWeight="700">溶液里的离子（mmol）</text>
        {IMPURITY.map(([k, label, col], i) => {
          const v = p.sol[k];
          return (
            <g key={k} transform={`translate(394 ${92 + i * 25})`}>
              <text fontSize="12" fontWeight="700" fill={col}>{label}</text>
              <rect x="62" y="-11" width="220" height="14" rx="3" fill="#F4F1EA" />
              <rect x="62" y="-11" width={Math.min(220, v * 110)} height="14" rx="3" fill={col} />
              <text x="292" fontSize="12" fontWeight="700" fontFamily="var(--num)" fill={v > 0.01 ? RED : GREEN}>{fmt(v, 1)}</text>
            </g>
          );
        })}
        <line x1="392" x2="794" y1="270" y2="270" stroke={INK} strokeOpacity="0.2" />
        <text x="394" y="290" fontSize="12" fontWeight="700">沉淀：{solidSum(p) > 0.01 ? SOLID_NAME.filter(([k]) => p.solid[k] > 0.01).map(([k, name]) => `${name} ${fmt(p.solid[k], 1)}`).join('，') : p.filtered ? '已滤去' : '无'}</text>
        <text x="394" y="312" fontSize="12" fontWeight="700">加入顺序：{p.order.length ? p.order.join(' → ') : '还没加'}</text>
        {p.ph !== null && <g><rect x="394" y="324" width="90" height="16" rx="2" fill={phColor(p.ph)} stroke={INK} strokeWidth="1.5" /><text x="494" y="337" fontSize="12" fontWeight="700">pH ≈ {fmt(p.ph, 1)}（{phWord(p.ph)}）</text></g>}
        {p.evap && (
          <g>
            <rect x="392" y="352" width="402" height="88" rx="4" fill={p.ok ? '#E7F5EE' : '#FFE9E6'} stroke={INK} strokeWidth="1.5" />
            <text x="404" y="374" fontSize="13" fontWeight="800" fill={p.ok ? GREEN : RED}>{p.ok ? '✔ 除杂成功：蒸发后得到精盐' : '✗ 还有问题：'}</text>
            {!p.ok && p.why.slice(0, 3).map((w, i) => <text key={i} x="404" y={394 + i * 18} fontSize="11.5" fontWeight="700">{w}</text>)}
          </g>
        )}
      </g>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="粗盐提纯：溶解、过滤、蒸发，计算产率">
      <rect width={W} height={H} fill="#FFFDF8" />
      {stepper}
      {part === '1' ? (
        <>
          {r.step === 0 ? step0 : r.step === 1 ? step1 : step2}
          {r.step === 0 ? panel0 : r.step === 1 ? panel1 : r.step === 2 ? panel2a : panel3}
        </>
      ) : part2}
    </svg>
  );

  const say: React.ReactNode = part === '2'
    ? p.evap
      ? p.ok ? <>除杂成功：Ca²⁺、Mg²⁺、SO₄²⁻ 都已除去，过量的试剂也被除去，蒸发后得到精盐。<b>Na₂CO₃ 必须在 BaCl₂ 之后加</b>，盐酸必须等过滤之后再加。</> : <>还有问题：{p.why.join('；')}。改一下加试剂的顺序或补加试剂，再蒸发。</>
      : <>拓展：除去可溶性杂质。BaCl₂ 除 SO₄²⁻，NaOH 除 Mg²⁺，Na₂CO₃ 除 Ca²⁺ 和过量的 Ba²⁺；试剂要适当过量，<b>Na₂CO₃ 必须在 BaCl₂ 之后</b>，盐酸要等<b>过滤之后</b>再加，最后蒸发结晶。</>
    : r.step === 0
      ? <>第一步，<b>溶解</b>：称 {CRUDE.toFixed(1)} g 粗盐，量 {WATER} mL 水，用药匙把粗盐逐渐加进烧杯，并用玻璃棒搅拌（加速溶解），再称剩下的粗盐。</>
      : r.step === 1
        ? <>第二步，<b>过滤</b>：「一贴二低三靠」。滤纸折叠好并用水润湿；玻璃棒下端靠三层滤纸处，烧杯口紧靠玻璃棒，漏斗尖嘴紧靠烧杯内壁；液面要低于滤纸边缘。</>
        : r.step === 2
          ? <>第三步，<b>蒸发</b>：加热时用玻璃棒不断搅拌，防止局部温度过高造成液滴飞溅；出现较多固体时停止加热，利用余热蒸干。</>
          : <>产率 = 精盐质量 ÷ 溶解的粗盐质量 × 100%。用滑块填入你算出的产率并核对；再点「重新实验」故意做错一步，看产率偏高还是偏低。</>;
  const mood: 'happy' | 'think' | 'wow' | 'oops' = part === '2' ? (p.evap ? (p.ok ? 'wow' : 'oops') : 'happy') : r.step === 3 && last ? (last.errors.length ? 'oops' : 'wow') : 'happy';

  return (
    <ItemShell
      id="brine"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={part} onChange={switchPart} options={[['1', '第一部分 · 难溶性杂质'], ['2', '第二部分 · 可溶性杂质（拓展）']]} />
          {part === '1' && r.step === 0 && (
            <>
              <button type="button" className="btn sm" onClick={weigh} disabled={r.weighed}>① 称 {CRUDE.toFixed(1)} g 粗盐</button>
              <button type="button" className="btn sm" onClick={pourWater} disabled={!r.weighed || r.poured}>② 量 {WATER} mL 水</button>
              <button type="button" className="btn sm" onClick={addSalt} disabled={!r.poured || r.weighedLeft}>③ 加一药匙粗盐</button>
              <button type="button" className="btn sm" onClick={stir} disabled={!r.poured}>搅拌</button>
              <button type="button" className="btn sm sun" onClick={weighLeft} disabled={r.weighedLeft || r.dissolved < targetOf(r) - 0.05}>④ 称剩余粗盐</button>
              {r.weighedLeft && <button type="button" className="btn sm sun" onClick={() => { sfx.tap(); up({ step: 1 }); }}>下一步：过滤</button>}
            </>
          )}
          {part === '1' && r.step === 1 && (
            <>
              <button type="button" className="btn sm" onClick={fold} disabled={r.folded}>① 折叠滤纸</button>
              <button type="button" className="btn sm" onClick={wet} disabled={!r.folded || r.wet}>② 用水润湿</button>
              <button type="button" className="btn sm" onClick={pourMix} disabled={!r.folded || r.pouredF >= 1}>③ 倾倒混合物</button>
              <Seg value={r.rod} onChange={(v) => up({ rod: v })} options={[['three', '玻璃棒靠三层滤纸'], ['one', '靠一层滤纸'], ['none', '不靠玻璃棒']]} />
              <Seg value={r.beakerOn ? 'on' : 'off'} onChange={(v) => up({ beakerOn: v === 'on' })} options={[['on', '烧杯口紧靠玻璃棒'], ['off', '烧杯口没靠上']]} />
              <Seg value={r.tipOn ? 'on' : 'off'} onChange={(v) => up({ tipOn: v === 'on' })} options={[['on', '尖嘴紧靠烧杯内壁'], ['off', '尖嘴没靠上']]} />
              {r.turbid > 0 && <button type="button" className="btn sm sun" onClick={refilter}>滤液浑浊：再过滤一次</button>}
              {r.doneF && r.level === 0 && <button type="button" className="btn sm sun" onClick={toEvap}>下一步：蒸发</button>}
            </>
          )}
          {part === '1' && r.step === 2 && (
            <>
              <button type="button" className={`btn sm ${r.heat ? '' : 'sun'}`} onClick={toggleHeat}>{r.heat ? '熄灭酒精灯' : '点燃酒精灯'}</button>
              <button type="button" className="btn sm" onClick={stirEvap}>搅拌</button>
              <button type="button" className="btn sm sun" onClick={weighProduct} disabled={r.water >= 5}>称精盐</button>
            </>
          )}
          {part === '1' && r.step === 3 && (
            <>
              <Slider label="你算出的产率" value={guess} min={0} max={120} step={1} unit="%" onChange={(v) => { setGuess(v); setChecked(null); }} color="var(--green)" />
              <button type="button" className="btn sm sun" onClick={() => { const ok = !!last && Math.abs(last.yield - guess) <= 2; setChecked(ok); typed.current = true; if (ok) { sfx.success(); if (good.current && bad.current) complete(1); } else sfx.fail(); }}>核对产率</button>
              <button type="button" className="btn sm ghost" onClick={redo}>重新实验</button>
            </>
          )}
          {part === '2' && (
            <>
              <button type="button" className="btn sm" onClick={filter}>过滤</button>
              <button type="button" className="btn sm" onClick={testPh}>测 pH</button>
              <button type="button" className="btn sm sun" onClick={evaporate}>蒸发结晶</button>
              <button type="button" className="btn sm" onClick={() => preset(['na2co3', 'ba', 'naoh'])}>试一个错误顺序</button>
              <button type="button" className="btn sm ghost" onClick={resetP2}>重新开始</button>
            </>
          )}
        </>
      }
      readout={
        <Readout items={
          part === '1'
            ? [['粗盐', `${CRUDE.toFixed(1)} g`], ['已加入', `${fmt(r.added, 1)} g`], ['已溶解的 NaCl', `${fmt(r.dissolved, 2)} g`], ['得到的精盐', r.weighedP ? `${fmt(r.product, 2)} g` : '—']]
            : [['Ca²⁺', `${fmt(p.sol.Ca, 1)} mmol`], ['Mg²⁺', `${fmt(p.sol.Mg, 1)} mmol`], ['SO₄²⁻', `${fmt(p.sol.SO4, 1)} mmol`], ['pH', p.ph !== null ? `${fmt(p.ph, 1)}（${phWord(p.ph)}）` : '未测']]
        } />
      }
      side={
        <Problem
          q="称取 5.0 g 粗盐，加入 10 mL 水充分搅拌后还剩 1.4 g 没溶解，过滤、蒸发后得到精盐 3.2 g。（1）溶解的粗盐是多少克？（2）这次精盐的产率是多少 %（保留一位小数）？（3）如果只得到 3.0 g 精盐，产率是多少 %（保留一位小数）？"
          fields={[{ label: '（1）溶解的粗盐', answer: 3.6, unit: 'g' }, { label: '（2）产率', answer: 88.9, unit: '%', tol: 0.1 }, { label: '（3）产率', answer: 83.3, unit: '%', tol: 0.1 }]}
          hint="产率 = 精盐质量 ÷ 溶解的粗盐质量 × 100%。"
          solution={<p>（1）5.0 − 1.4 = 3.6 g。（2）3.2 ÷ 3.6 × 100% = 88.9%。（3）3.0 ÷ 3.6 × 100% = 83.3%。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
