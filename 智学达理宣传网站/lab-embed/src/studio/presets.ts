/**
 * 示例实验：一键在台面上摆好一套器材，用户接着做。
 * 摆的时候只用各器材的初始状态和卡位 / 接线柱名字；某一组器材没加载上时，对应的示例会自动少摆几件，不会报错。
 * 同一个搭建过程也会被记成一步一步的「搭建步骤」（stepsOf），小理老师照着它一步步搭、边搭边讲。
 */
import { addItem, attach, connect, createWorld, type Item, type World } from '../../shared/studio/world';
import { addReagent } from '../../shared/studio/chem';
import { DEFS, type Lab } from './items';

/** 一步搭建：say 是这一步的讲解（没有就由小理老师按操作自己说一句）。 */
export type Step =
  | { op: 'put'; say?: string; ref: string; type: string; x?: number; z?: number; state?: Record<string, unknown> }
  | { op: 'hang'; say?: string; ref: string; type?: string; state?: Record<string, unknown>; on: string; slot: string }
  | { op: 'wire'; say?: string; from: [string, string]; to: [string, string] }
  | { op: 'act'; say?: string; ref: string; label: string }
  | { op: 'reagent'; say?: string; ref: string; id: string; ml: number }
  | { op: 'env'; say?: string; patch: Record<string, number> }
  | { op: 'wait'; say?: string; seconds: number };

export type Plan = { title: string; lab: Lab; steps: Step[]; done?: string; clear?: boolean };
export type Preset = { id: string; name: string; tip: string; build: (w: World) => void };

// ---------- 记录搭建步骤 ----------
let rec: { steps: Step[]; refs: Map<number, string>; n: number } | null = null;
const refOf = (it: Item | null) => (it && rec ? rec.refs.get(it.id) : undefined);

/** 放一件器材（初始状态 + 改动）。器材没登记就返回 null（记录步骤时例外：步骤要完整记下来）。 */
function put(w: World, type: string, x: number, z: number, patch: Record<string, unknown> = {}): Item | null {
  const def = DEFS[type];
  if (!def && !rec) return null;
  const it = addItem(w, type, x, z, { ...(def ? def.init() : {}), ...patch });
  if (rec) {
    const ref = String.fromCharCode(97 + (rec.n++ % 26));
    rec.refs.set(it.id, ref);
    rec.steps.push({ op: 'put', ref, type, x, z, state: patch });
  }
  return it;
}
/** 把器材挂到宿主的卡位上；挂不上就留在台面上。 */
function hang(w: World, it: Item | null, host: Item | null, slot: string) {
  if (it && host) attach(w, it.id, host.id, slot);
  const ref = refOf(it), on = refOf(host);
  if (rec && ref && on) rec.steps.push({ op: 'hang', ref, on, slot });
}
/** 连一根导线。 */
function link(w: World, a: Item | null, ta: string, b: Item | null, tb: string) {
  if (a && b) connect(w, { id: a.id, t: ta }, { id: b.id, t: tb });
  const ra = refOf(a), rb = refOf(b);
  if (rec && ra && rb) rec.steps.push({ op: 'wire', from: [ra, ta], to: [rb, tb] });
}
/** 往容器里加试剂。 */
function dose(it: Item | null, id: string, ml: number) {
  if (!it) return;
  addReagent(it.state, id, ml);
  const ref = refOf(it);
  if (rec && ref) rec.steps.push({ op: 'reagent', ref, id, ml });
}

const stepCache = new Map<string, Step[]>();
/** 一个示例实验的搭建步骤：在空台面上摆一遍并记下每一步。 */
export function stepsOf(p: Preset): Step[] {
  let steps = stepCache.get(p.id);
  if (!steps) {
    const r = { steps: [] as Step[], refs: new Map<number, string>(), n: 0 };
    rec = r;
    try { p.build(createWorld('physics')); } finally { rec = null; }
    steps = r.steps;
    stepCache.set(p.id, steps);
  }
  return steps;
}

const PHYSICS: Preset[] = [
  {
    id: 'calorimetry',
    name: '量热：热金属块放进冷水',
    tip: '把酒精灯上烧热的金属块拖进烧杯，看水温升高多少，再用 Q吸 = Q放 算一算对不对。',
    build(w) {
      const burner = put(w, 'burner', -3.2, 0.2, { on: true });
      hang(w, put(w, 'block', -3.2, 0.2, { mat: 'al', m: 100, T: 100 }), burner, 'top');
      const beaker = put(w, 'beaker', 0.6, 0.3, { water: 200, Tw: 20 });
      hang(w, put(w, 'thermometer', 0.6, 0.3), beaker, 'in');
    },
  },
  {
    id: 'ice-water',
    name: '冰水混合物',
    tip: '冰在融化的时候水温停在 0 ℃，化完以后才继续升温。可以再放一块冰进去。',
    build(w) {
      const beaker = put(w, 'beaker', 0, 0.3, { water: 200, Tw: 25 });
      hang(w, put(w, 'ice', 0, 0.3, { m: 50, T: -5, melted: false }), beaker, 'in2');
      hang(w, put(w, 'thermometer', 0, 0.3), beaker, 'in');
    },
  },
  {
    id: 'buoyancy',
    name: '浮力：金属球放进水里',
    tip: '铁球沉到杯底，受到的浮力等于它排开的水重。点小球可以换质量和材料，看浮力怎么变。',
    build(w) {
      const beaker = put(w, 'beaker', 0, 0.3, { water: 200, Tw: 22 });
      hang(w, put(w, 'ball', 0, 0.3, { m: 100, rho: 7.9 }), beaker, 'in2');
    },
  },
  {
    id: 'spring-scale',
    name: '弹簧测力计称重',
    tip: '把重力加速度调到月球（1.6），钩码没变，读数却变小了。再挂一个钩码试试。',
    build(w) {
      const stand = put(w, 'stand', -1.6, 0);
      const scale = put(w, 'scale', -1.6, 0);
      hang(w, scale, stand, 'hook');
      hang(w, put(w, 'weight', -1.6, 0, { m: 100 }), scale, 'hook');
    },
  },
  {
    id: 'pendulum',
    name: '单摆周期',
    tip: '换摆长、拉起不同的角度，看实测周期和公式 2π√(L/g) 差多少。调到月球重力再比一比。',
    build(w) {
      put(w, 'pendulum', 0, 0.1, { L: 25, theta: (20 * Math.PI) / 180, omega: 0, running: true });
      put(w, 'stopwatch', 2.6, 0.6);
    },
  },
  {
    id: 'incline',
    name: '斜面小车',
    tip: '换倾角和摩擦因数，看加速度怎么变；加配重不影响加速度。',
    build(w) {
      put(w, 'cart', 0, 0.1, { theta: 15, mu: 0.1, m: 200, s: 0, v: 0, t: 0, running: false, done: false });
    },
  },
  {
    id: 'balance',
    name: '天平称质量',
    tip: '左右盘各 100 g，天平平衡。点砝码或金属块换质量，看横梁往哪边偏。',
    build(w) {
      const balance = put(w, 'balance', 0, 0);
      hang(w, put(w, 'weight', 0, 0, { m: 100 }), balance, 'left');
      hang(w, put(w, 'block', 0, 0, { mat: 'al', m: 100, T: 22 }), balance, 'right');
    },
  },
  {
    id: 'bulb-power',
    name: '测小灯泡的电功率',
    tip: '闭合开关，读电流表和电压表，用 P = UI 算功率；换电池节数，看灯丝电阻怎么变。',
    build(w) {
      const battery = put(w, 'battery', -3.6, 0.9, { n: 2, E: 3 });
      const sw = put(w, 'switch', -1.3, 0.9, { closed: false });
      const bulb = put(w, 'bulb', 1.0, 0.9);
      const ammeter = put(w, 'ammeter', 3.4, 0.9);
      const voltmeter = put(w, 'voltmeter', 1.0, -1.0);
      link(w, battery, 'p', sw, 'a');
      link(w, sw, 'b', bulb, 'a');
      link(w, bulb, 'b', ammeter, 'a');
      link(w, ammeter, 'b', battery, 'n');
      link(w, voltmeter, 'a', bulb, 'a');
      link(w, voltmeter, 'b', bulb, 'b');
    },
  },
  {
    id: 'lens',
    name: '凸透镜成像',
    tip: '把光屏沿着导轨拖动，直到屏上的像最清晰；再换焦距、把蜡烛移近，看像怎么变。',
    build(w) {
      const bench = put(w, 'bench', 0, 0.1);
      hang(w, put(w, 'candle', 0, 0.1, { h: 3, lit: true }), bench, 'at:-30');
      hang(w, put(w, 'lens', 0, 0.1, { f: 10, blocked: false }), bench, 'at:0');
      hang(w, put(w, 'screen', 0, 0.1), bench, 'at:15');
    },
  },
];

const CHEMISTRY: Preset[] = [
  {
    id: 'neutralization',
    name: '酸碱中和与指示剂',
    tip: '滴管里是稀盐酸，已经挂在烧杯上。点「设置」可以换试剂：先滴几滴酚酞再滴氢氧化钠，看颜色和 pH 怎么变。',
    build(w) {
      const beaker = put(w, 'beaker', 0, 0.4, { water: 50 });
      hang(w, put(w, 'dropper', 0, 0.4, { reagent: 'hcl', ml: 5 }), beaker, 'drop');
      hang(w, put(w, 'phmeter', 0, 0.4), beaker, 'in2');
      hang(w, put(w, 'thermometer', 0, 0.4), beaker, 'in');
    },
  },
  {
    id: 'titration',
    name: '酸碱滴定',
    tip: '滴定管里是氢氧化钠溶液，烧杯里是加了酚酞的盐酸。点「设置」选中滴定管，打开活塞；接近终点时改用「逐滴」，溶液由无色变粉红。',
    build(w) {
      const stand = put(w, 'stand', -2.2, 0);
      hang(w, put(w, 'burette', -2.2, 0, { reagent: 'naoh', ml: 50, open: false, drop: false, used: 0 }), stand, 'clamp');
      const beaker = put(w, 'beaker', -1.6, 0, { water: 50 });
      dose(beaker, 'hcl', 10);
      dose(beaker, 'pp', 0.5);
      hang(w, put(w, 'phmeter', -1.6, 0), beaker, 'in2');
      hang(w, put(w, 'thermometer', -1.6, 0), beaker, 'in');
    },
  },
  {
    id: 'hydrogen',
    name: '氢气的制取与检验',
    tip: '试管里是锌粒，滴管里的稀盐酸一滴完就反应放出氢气。把台面上的木条点燃，再拖到试管口，会听到爆鸣。',
    build(w) {
      const rack = put(w, 'rack', -1.6, 0.3);
      const tube = put(w, 'tube', -1.6, 0.3);
      hang(w, tube, rack, 't2');
      hang(w, put(w, 'zinc', -1.6, 0.3), tube, 'add');
      hang(w, put(w, 'dropper', -1.6, 0.3, { reagent: 'hcl', ml: 5 }), tube, 'drop');
      put(w, 'splint', 0.6, 0.6);
    },
  },
  {
    id: 'carbon-dioxide',
    name: '二氧化碳的制取与检验',
    tip: '大理石和稀盐酸反应放出二氧化碳，经导气管通进右边试管的澄清石灰水：先变浑浊（生成碳酸钙），继续通气又变澄清。点导气管的「转向 90°」可以换方向。',
    build(w) {
      const rackA = put(w, 'rack', -1.4, 0.3);
      const src = put(w, 'tube', -1.4, 0.3);
      hang(w, src, rackA, 't2');
      hang(w, put(w, 'marble', -1.4, 0.3), src, 'add');
      hang(w, put(w, 'dropper', -1.4, 0.3, { reagent: 'hcl', ml: 5 }), src, 'drop');
      // 导气管另一头在管口正右方 20 cm 处：右边试管架的 t2 卡位正好在那里
      const rackB = put(w, 'rack', 0.65, 0.3);
      const dst = put(w, 'tube', 0.65, 0.3);
      dose(dst, 'limewater', 10);
      hang(w, dst, rackB, 't2');
      hang(w, put(w, 'delivery', -1.4, 0.3), src, 'mouth');
    },
  },
  {
    id: 'displacement',
    name: '金属活动性：铁置换铜',
    tip: '铁钉放进硫酸铜溶液：溶液的蓝色慢慢变浅，杯底析出红色的铜（Fe + Cu²⁺ → Fe²⁺ + Cu）。把铁钉换成锌粒或铜片再试试。',
    build(w) {
      const beaker = put(w, 'beaker', 0, 0.4, { water: 100 });
      dose(beaker, 'cuso4', 10);
      hang(w, put(w, 'iron', 0, 0.4), beaker, 'add');
    },
  },
  {
    id: 'solubility',
    name: '溶解度与结晶',
    tip: '烧杯里有 100 g 水和 50 g 硝酸钾：22 ℃ 时只能溶掉约 35 g。点燃酒精灯加热到 60 ℃ 左右，全部溶解；再把烧杯从酒精灯上拿下来放凉，会析出结晶。',
    build(w) {
      const burner = put(w, 'burner', -1.4, 0.4);
      const beaker = put(w, 'beaker', -1.4, 0.4, { water: 100 });
      hang(w, beaker, burner, 'top');
      hang(w, put(w, 'thermometer', -1.4, 0.4), beaker, 'in');
      hang(w, put(w, 'kno3', -1.4, 0.4, { mol: 0.495, used: 0 }), beaker, 'add');
    },
  },
];
const BIOLOGY: Preset[] = [
  {
    id: 'microscope',
    name: '观察植物细胞',
    tip: '点「设置」选中显微镜，用粗准焦螺旋对焦，再换高倍；点载玻片可以换标本、滴加碘液染色。',
    build(w) {
      const scope = put(w, 'microscope', 0, 0.2);
      hang(w, put(w, 'slide', 0, 0.2), scope, 'stage');
    },
  },
  {
    id: 'enzyme',
    name: '酶的活性',
    tip: '滴管里是淀粉溶液。先滴几滴进试管，再点「设置」把滴管换成唾液淀粉酶，最后换成碘液：淀粉被水解掉就不变蓝；把室温调到 60 ℃ 以上，酶会失活。',
    build(w) {
      const rack = put(w, 'rack', 0, 0.3);
      const tube = put(w, 'tube', 0, 0.3);
      hang(w, tube, rack, 't2');
      hang(w, put(w, 'dropper', 0, 0.3, { reagent: 'starch', ml: 5 }), tube, 'drop');
    },
  },
  {
    id: 'yeast',
    name: '酵母菌呼吸',
    tip: '先滴几滴葡萄糖溶液，再把滴管换成酵母菌液。瓶口的气球会被放出的二氧化碳吹大；室温调到 30 ℃ 左右最快。',
    build(w) {
      const flask = put(w, 'flask', 0, 0.4);
      hang(w, put(w, 'balloon', 0, 0.4), flask, 'mouth');
      hang(w, put(w, 'dropper', 0, 0.4, { reagent: 'glucose', ml: 5 }), flask, 'drop');
    },
  },
  {
    id: 'germination',
    name: '种子萌发',
    tip: '培养皿里有 10 g 水和六粒菜豆种子。把「设置 → 时间流速」调到 1000×，看种子吸水、胚根突破种皮、长出子叶和真叶；室温低于 5 ℃ 或高于 40 ℃，种子会失活。',
    build(w) {
      const dish = put(w, 'petri', 0, 0.4, { water: 10, Tw: 22 });
      for (let i = 1; i <= 6; i++) hang(w, put(w, 'seed', 0, 0.4), dish, `seed${i}`);
    },
  },
  {
    id: 'photosynthesis',
    name: '光合作用',
    tip: '金鱼藻在台灯下进行光合作用，冒出氧气泡；滴管里的碳酸氢钠溶液滴进去补充 CO₂，光合会加快。关掉台灯、把时间调到夜里，就只剩呼吸作用了。',
    build(w) {
      const beaker = put(w, 'beaker', -0.8, 0.4, { water: 150 });
      hang(w, put(w, 'elodea', -0.8, 0.4), beaker, 'plant');
      put(w, 'lamp', 1.8, 0.4, { on: true, power: 1 });
      hang(w, put(w, 'dropper', -0.8, 0.4, { reagent: 'nahco3', ml: 5 }), beaker, 'drop');
    },
  },
];

/** 每间实验室的示例实验。 */
export const PRESETS: Record<Lab, Preset[]> = { physics: PHYSICS, chemistry: CHEMISTRY, biology: BIOLOGY };
