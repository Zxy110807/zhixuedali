/**
 * 小理老师：实验辅导。
 * 1. 把三间实验室的器材整理成一份清单，连同台面上现有的东西一起交给模型；
 * 2. 模型回一个「搭建步骤」列表，这里一步一步执行：每件器材从空中落到位、导线慢慢拉过去，
 *    同时把这一步的讲解念出来、显示出来；
 * 3. 没有接模型时，按用户说的关键词匹配示例实验，照样一步一步搭。
 */
import { REAGENTS, addReagent, reagentName, room } from '../../shared/studio/chem';
import { attach, itemById, type Env, type Item, type Term } from '../../shared/studio/world';
import { api } from '../lib/api';
import { sfx } from '../lib/sound';
import { speak, stopSpeaking } from '../lib/voice';
import { DEFS, LABS, defsOf, type Lab } from './items';
import { PRESETS, stepsOf, type Plan, type Step } from './presets';
import type { ItemDef, SlotDef } from './types';
import { changed, boundsFor, clear, drag, flyIn, place, poseOf, setEnv, setFocus, termPos, wire, world } from './store';

const LAB_NAME: Record<Lab, string> = { physics: '物理', chemistry: '化学', biology: '生物' };
const ENV_NAME: Record<string, string> = { temp: '室温', humidity: '湿度', hour: '时间', g: '重力加速度', pressure: '大气压', speed: '时间流速' };
const COLORS = ['#2F5BEA', '#FF5B24', '#17A673', '#7B5CFF', '#E2392B', '#FFB020'];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 模型给的初始状态：只留数字、布尔和文字，丢掉 NaN 之类会把仿真带坏的值。 */
function cleanState(state: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(state ?? {})) {
    if (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean' || typeof v === 'string') out[k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ 给模型看的资料 */

/** 一件器材的操作按钮上的字（用一个空壳器材试出来的）。 */
function actionLabels(def: ItemDef): string[] {
  if (!def.actions) return [];
  try {
    const it = { id: 0, type: def.type, x: 0, z: 0, rot: 0, host: null, state: def.init() } as Item;
    return def.actions(it).map((a) => a.label);
  } catch { return []; }
}

/** 三间实验室的器材清单：名字、编号、卡位、接线柱、能点的操作、刚拿出来时的读数。 */
export function catalogText(): string {
  return LABS.map((lab) => {
    const lines = Object.values(defsOf(lab)).map((d) => {
      const slots = (d.slots ?? []).map((s) => `${s.name}（${s.label}：${s.accepts.join('、')}）`).join('；');
      const terms = (d.terminals ?? []).map((t) => t.name).join('、');
      const acts = actionLabels(d).join('、');
      let rows = '';
      try {
        const shell = { id: 0, type: d.type, x: 0, z: 0, rot: 0, host: null, state: d.init() } as Item;
        rows = (d.read?.(shell) ?? []).filter((r): r is [string, string] => typeof r[1] === 'string').slice(0, 3).map(([k, v]) => `${k} ${v}`).join('，');
      } catch { /* 读不出来就不写 */ }
      return `- ${d.name}（${d.type}）：${d.hint}${slots ? ` 卡位：${slots}。` : ''}${terms ? ` 接线柱：${terms}。` : ''}${acts ? ` 操作：${acts}。` : ''}${rows ? ` 刚拿出来时：${rows}。` : ''}`;
    });
    return `## ${LAB_NAME[lab]}实验室（lab = "${lab}"）\n${lines.join('\n')}`;
  }).join('\n\n');
}

/** 台面上现有的器材：x1、x2…… 是它们的编号，模型可以在步骤里直接引用。 */
let benchRefs = new Map<string, Item>();
export function benchText(): string {
  benchRefs = new Map(world.items.map((it, i) => [`x${i + 1}`, it]));
  if (!world.items.length) return '（台面是空的）';
  return world.items.map((it, i) => {
    const def = DEFS[it.type];
    const host = it.host ? itemById(world, it.host.id) : null;
    const rows = (def?.read?.(it) ?? []).filter((r): r is [string, string] => typeof r[1] === 'string').slice(0, 4).map(([k, v]) => `${k} ${v}`).join('，');
    return `- x${i + 1} ${def?.name ?? it.type}（${it.type}）${host ? `，挂在 x${world.items.indexOf(host) + 1} 的 ${it.host?.slot} 卡位上` : `，在台面 (${it.x.toFixed(1)}, ${it.z.toFixed(1)})`}${rows ? `：${rows}` : ''}`;
  }).join('\n');
}

/* ------------------------------------------------------------------ 问模型 */

export type ChartSpec = { kind: 'line' | 'bars'; title: string; series: { ref: string; row: string }[]; seconds?: number };
export type ChartData = {
  kind: 'line' | 'bars'; title: string; x: number[]; xLabel: string;
  series: { name: string; color: string; values: number[] }[];
};
export type Answer = { reply: string; plan: Plan | null; chart: ChartSpec | null; offline: boolean };

type Turn = { who: 'user' | 'xiaoli'; text: string };

/** 问小理老师。用户想搭实验就回一个搭建步骤，想问问题就回一句话，想看图就回一张图表。 */
export async function ask(text: string, history: Turn[]): Promise<Answer> {
  try {
    const r = await api<Answer>('/studio/ask', { body: { text, lab: world.lab, catalog: catalogText(), bench: benchText(), history: history.slice(-8) } });
    if (r.offline) return { ...offlineAnswer(text), offline: true };
    const plan = cleanPlan(r.plan);
    return { reply: r.reply || '好的。', plan: plan && { ...plan, done: plan.done ? cleanDone(plan.done) : undefined }, chart: r.chart ?? null, offline: false };
  } catch (e) {
    console.warn('[小理老师] 没能问到模型：', e);
    return { ...offlineAnswer(text), offline: true };
  }
}

/** 把模型给的步骤整理成能执行的样子：按 op 丢掉用不上的字段，位置和数量都收在合理范围内。 */
function cleanPlan(p: unknown): Plan | null {
  if (!p || typeof p !== 'object') return null;
  const raw = p as Record<string, any>;
  const steps: Step[] = [];
  for (const s of Array.isArray(raw.steps) ? raw.steps : []) {
    if (!s || typeof s !== 'object') continue;
    const say = typeof s.say === 'string' ? s.say.trim() : undefined;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
    const state = s.state && typeof s.state === 'object' ? (s.state as Record<string, unknown>) : undefined;
    if (s.op === 'put' && str(s.ref) && str(s.type)) steps.push({ op: 'put', say, ref: str(s.ref)!, type: str(s.type)!, x: num(s.x), z: num(s.z), state });
    else if (s.op === 'hang' && str(s.ref) && str(s.on) && str(s.slot)) steps.push({ op: 'hang', say, ref: str(s.ref)!, type: str(s.type), state, on: str(s.on)!, slot: str(s.slot)! });
    else if (s.op === 'wire' && Array.isArray(s.from) && Array.isArray(s.to) && str(s.from[0]) && str(s.from[1]) && str(s.to[0]) && str(s.to[1])) {
      steps.push({ op: 'wire', say, from: [str(s.from[0])!, str(s.from[1])!], to: [str(s.to[0])!, str(s.to[1])!] });
    } else if (s.op === 'act' && str(s.ref) && str(s.label)) steps.push({ op: 'act', say, ref: str(s.ref)!, label: str(s.label)! });
    else if (s.op === 'reagent' && str(s.ref) && str(s.id) && num(s.ml)) steps.push({ op: 'reagent', say, ref: str(s.ref)!, id: str(s.id)!, ml: Math.max(0.1, Math.min(250, num(s.ml)!)) });
    else if (s.op === 'env' && s.patch && typeof s.patch === 'object') {
      const patch: Record<string, number> = {};
      for (const k of Object.keys(ENV_NAME)) if (Number.isFinite(Number(s.patch[k]))) patch[k] = Number(s.patch[k]);
      if (Object.keys(patch).length) steps.push({ op: 'env', say, patch });
    } else if (s.op === 'wait' && num(s.seconds)) steps.push({ op: 'wait', say, seconds: Math.max(0.5, Math.min(30, num(s.seconds)!)) });
  }
  if (!steps.length) return null;
  const lab = LABS.includes(raw.lab) ? (raw.lab as Lab) : world.lab;
  return { title: typeof raw.title === 'string' ? raw.title : '实验', lab, steps: steps.slice(0, 40), clear: raw.clear !== false, done: typeof raw.done === 'string' ? raw.done : undefined };
}

/* ------------------------------------------------------------------ 离线 */

/** 离线时按关键词找一个示例实验。 */
export function matchPreset(text: string): { lab: Lab; preset: (typeof PRESETS)[Lab][number] } | null {
  let best: { lab: Lab; preset: (typeof PRESETS)[Lab][number] } | null = null, bs = 0;
  for (const lab of LABS) {
    for (const p of PRESETS[lab]) {
      let s = 0;
      for (const word of p.name.replace(/[：:、，,]/g, ' ').split(/\s+/)) if (word.length >= 2 && text.includes(word)) s += word.length;
      for (const word of ['量热', '冰水', '浮力', '测力计', '单摆', '斜面', '天平', '电功率', '透镜', '中和', '滴定', '氢气', '二氧化碳', '置换', '溶解度', '细胞', '显微镜', '酶', '酵母', '萌发', '光合']) {
        if (p.name.includes(word) && text.includes(word)) s += 4;
      }
      if (s > bs) { bs = s; best = { lab, preset: p }; }
    }
  }
  return best;
}

function offlineAnswer(text: string): Answer {
  const hit = matchPreset(text);
  if (hit) {
    return {
      reply: `好，我们来做「${hit.preset.name}」。我一样一样摆给你看，摆好以后你再动手。`,
      plan: { title: hit.preset.name, lab: hit.lab, steps: stepsOf(hit.preset), clear: true, done: `搭好了。${hit.preset.tip}` },
      chart: null, offline: true,
    };
  }
  const names = PRESETS[world.lab].map((p) => `「${p.name}」`).join('、');
  return { reply: `我现在是离线模式，只能照着示例实验帮你搭。这间实验室可以做：${names}。说一句想做什么，我就开始搭。`, plan: null, chart: null, offline: true };
}

/** 当前实验室的示例实验名字（聊天面板上的快捷按钮用）。 */
export const presetNames = (lab: Lab) => PRESETS[lab].map((p) => p.name);

/* ------------------------------------------------------------------ 搭建 */

export type RunHooks = {
  /** 小理老师说了一句（显示在对话里）。 */
  say: (text: string) => void;
  /** 进度：第几步 / 一共几步。 */
  progress: (i: number, n: number) => void;
  /** 换一间实验室。 */
  lab: (lab: Lab) => void;
};

let abort = false;
let building = false;
export const stopPlan = () => { abort = true; stopSpeaking(); };
export const isBuilding = () => building && !abort;
/** 刚才被叫停了（这一次对话被用户按了「停一下」）。 */
export const aborted = () => abort;

const nameOf = (it: Item | undefined | null) => (it ? DEFS[it.type]?.name ?? it.type : '器材');
/** 步骤里引用的器材：先看这次搭建放上去的，再看台面上原有的。台面被清空或换过实验室后，旧的引用不算数。 */
function resolve(ref: string, refs: Map<string, Item>): Item | undefined {
  const it = refs.get(ref) ?? benchRefs.get(ref) ?? world.items.find((i) => i.type === ref);
  return it && world.items.includes(it) ? it : undefined;
}

/** 器材上的操作按钮：先找一模一样的字，再找包含关系，最后比只剩汉字的部分（模型常把「加 50 g 水」写成「加水」）。 */
const han = (v: string) => v.replace(/[^\u4e00-\u9fa5]/g, '');
const digits = (v: string) => (v.match(/\d+(\.\d+)?/g) ?? []).join(',');
function findAction(it: Item, label: string) {
  const acts = DEFS[it.type]?.actions?.(it) ?? [];
  const near = acts.find((a) => a.label === label) ?? acts.find((a) => a.label.includes(label) || label.includes(a.label));
  if (near) return near;
  const h = han(label);
  if (!h) return undefined;
  // 模型写了数字就必须和按钮上的数字一样（「质量 200 g」不能落到「质量 100 g」上）
  const n = digits(label);
  return acts.find((a) => {
    const ah = han(a.label);
    return ah && (ah === h || ah.includes(h) || h.includes(ah)) && (n === '' || digits(a.label) === n);
  });
}

/** 按量加的操作（「加 50 g 水」「倒掉 50 g」「质量 100 g」）：有没有效果要看读数变没变，差一点点不算。 */
const AMOUNT = /\d+(\.\d+)?\s*(g|克|毫升|ml|mL)/;

/** 按钮上的字跟着状态变：模型说「点燃」而按钮上是「熄灭」，说明已经是点燃的状态了。 */
const ANTONYM: Record<string, string> = { 点燃: '熄灭', 熄灭: '点燃', 打开: '关闭', 关闭: '打开', 闭合: '断开', 断开: '闭合', 开始: '停止', 停止: '开始', 开灯: '关灯', 关灯: '开灯', 打开活塞: '关闭活塞', 关闭活塞: '打开活塞' };

/** 接线柱：先找一模一样的名字，再找包含关系（模型常把「正极」写成「正」）。 */
function findTerminal(it: Item, name: string): string | undefined {
  const list = DEFS[it.type]?.terminals ?? [];
  return list.find((t) => t.name === name)?.name ?? list.find((t) => t.name.includes(name) || name.includes(t.name))?.name;
}

/** 模型写的器材编号：只在对得上唯一一件器材时才替它改（大小写、中文名字、编号里多写了几个字）。 */
function findType(type: string | undefined): string | null {
  const t = (type ?? '').trim().toLowerCase();
  if (!t) return null;
  if (DEFS[type!]) return type!;
  const keys = Object.keys(DEFS);
  const exact = keys.find((k) => k.toLowerCase() === t);
  if (exact) return exact;
  const h = han(t);
  if (h) {
    const named = Object.values(DEFS).filter((d) => { const n = han(d.name); return n && (n === h || n.includes(h) || h.includes(n)); });
    if (named.length === 1) return named[0].type;
  }
  const part = keys.filter((k) => { const kk = k.toLowerCase(); return kk.includes(t) || t.includes(kk); });
  return part.length === 1 ? part[0] : null;
}

/**
 * 试按一下这个按钮，看有没有效果（试完原样恢复）。
 * 「加 50 g 水」按在已经装满的烧杯上就是白按，讲解不能照着说。
 */
function actWouldDo(it: Item, act: { label: string; run: (i: Item) => void }): boolean {
  const snap = world.items.map((i) => ({ i, state: JSON.stringify(i.state), rot: i.rot, host: JSON.stringify(i.host) }));
  const env = JSON.stringify(world.env), wires = JSON.stringify(world.wires), nextId = world.nextId;
  const seen = () => {
    if (AMOUNT.test(act.label)) return world.items.map((i) => { try { return JSON.stringify(DEFS[i.type]?.read?.(i) ?? null); } catch { return ''; } }).join('|');
    return JSON.stringify(world.items) + JSON.stringify(world.env) + JSON.stringify(world.wires) + world.nextId;
  };
  const before = seen();
  try {
    act.run(it);
    return seen() !== before;
  } catch {
    return false;
  } finally {
    for (const s of snap) {
      const st = JSON.parse(s.state);
      for (const k of Object.keys(s.i.state)) if (!(k in st)) delete s.i.state[k];
      Object.assign(s.i.state, st);
      s.i.rot = s.rot;
      s.i.host = JSON.parse(s.host);
    }
    const e = JSON.parse(env);
    for (const k of Object.keys(e)) (world.env as Record<string, number>)[k] = e[k];
    world.wires.length = 0;
    for (const w of JSON.parse(wires)) world.wires.push(w);
    world.items.length = 0;
    for (const s of snap) world.items.push(s.i);
    world.nextId = nextId;
  }
}

type Prepared = { step: Step; fail: string | null; skip: string | null };

/**
 * 这一步实际怎么执行：能修的先修（卡位被占就换一个空位，按钮和接线柱写得含糊就找最像的），
 * 修不了才说做不成；按了也没变化的步骤不算失败，只说一句「不用做」。
 * 讲解是跟着动作一起出来的，所以先查清楚再开口：做不成的步骤不能照着原话念。
 */
function prepare(s: Step, refs: Map<string, Item>): Prepared {
  if (s.op === 'put') {
    const type = findType(s.type);
    return type ? { step: type === s.type ? s : { ...s, type }, fail: null, skip: null } : { step: s, fail: `这间实验室里没有「${s.type}」这种器材`, skip: null };
  }
  if (s.op === 'hang') {
    const host = resolve(s.on, refs);
    if (!host) return { step: s, fail: '要挂上去的那件器材不在台面上', skip: null };
    const it = resolve(s.ref, refs);
    const own = !it && s.type ? findType(s.type) : null;
    if (!it && !own) return { step: s, fail: '要挂的器材不在台面上', skip: null };
    const type = it ? it.type : own!;
    const slots = DEFS[host.type]?.slots ?? [];
    const taken = (name: string) => world.items.some((c) => c !== it && c.host && c.host.id === host.id && c.host.slot === name);
    const usable = (slot: SlotDef) => slot.accepts.includes(type) && (!slot.open || slot.open(host)) && !taken(slot.name);
    const want = slots.find((x) => x.name === s.slot);
    let step: Step = it || !s.type || own === s.type ? s : { ...s, type: own! };
    if (!want || !usable(want)) {
      // 模型给的卡位不行：同一件器材上还有别的空位能挂，就换一个
      const alt = slots.find(usable);
      if (!alt) {
        const why = !want ? `${nameOf(host)}上没有「${s.slot}」这个卡位`
          : !want.accepts.includes(type) ? `${nameOf(host)}的「${want.label}」挂不了${DEFS[type]?.name ?? type}`
          : want.open && !want.open(host) ? `${nameOf(host)}的「${want.label}」现在用不了`
          : `${nameOf(host)}的「${want.label}」已经被占了`;
        return { step, fail: why, skip: null };
      }
      step = { ...step, slot: alt.name, say: undefined };
    }
    if (it) for (let h: Item | null = host; h; h = h.host ? itemById(world, h.host.id) : null) if (h.id === it.id) return { step, fail: '不能把器材挂到它自己身上', skip: null };
    return { step, fail: null, skip: null };
  }
  if (s.op === 'wire') {
    const a = resolve(s.from[0], refs), b = resolve(s.to[0], refs);
    if (!a || !b) return { step: s, fail: '要连线的器材不在台面上', skip: null };
    const ta = findTerminal(a, s.from[1]), tb = findTerminal(b, s.to[1]);
    if (!ta) return { step: s, fail: `${nameOf(a)}上没有「${s.from[1]}」这个接线柱`, skip: null };
    if (!tb) return { step: s, fail: `${nameOf(b)}上没有「${s.to[1]}」这个接线柱`, skip: null };
    const step: Step = { ...s, from: [s.from[0], ta], to: [s.to[0], tb] };
    // 接线柱是猜出来的：原话里说的可能是另一个接线柱，不能照着念
    const exact = ta === s.from[1] && tb === s.to[1];
    const told: Step = exact ? step : { ...step, say: undefined };
    if (a === b && ta === tb) return { step: told, fail: '同一根接线柱不能自己连自己', skip: null };
    const joined = (p: Term, q: Term) => world.wires.some((w) => (w.a.id === p.id && w.a.t === p.t && w.b.id === q.id && w.b.t === q.t) || (w.a.id === q.id && w.a.t === q.t && w.b.id === p.id && w.b.t === p.t));
    if (joined({ id: a.id, t: ta }, { id: b.id, t: tb })) return { step: told, fail: null, skip: '这两处已经连好了' };
    return { step: told, fail: null, skip: null };
  }
  if (s.op === 'act') {
    const it = resolve(s.ref, refs);
    if (!it) return { step: s, fail: '要点的那件器材不在台面上', skip: null };
    const act = findAction(it, s.label);
    if (!act) {
      // 按钮上的字跟着状态变：找不到「点燃」但有「熄灭」，说明已经点着了
      const other = ANTONYM[s.label] ? findAction(it, ANTONYM[s.label]) : undefined;
      if (other) return { step: s, fail: null, skip: `${nameOf(it)}已经是「${s.label}」的状态了` };
      return { step: s, fail: `${nameOf(it)}上没有「${s.label}」这个操作`, skip: null };
    }
    return { step: { ...s, label: act.label }, fail: null, skip: actWouldDo(it, act) ? null : `${nameOf(it)}的「${act.label}」按了也没变化` };
  }
  if (s.op === 'reagent') {
    const it = resolve(s.ref, refs);
    if (!it) return { step: s, fail: '要加试剂的器材不在台面上', skip: null };
    if (!REAGENTS[s.id]) return { step: s, fail: `实验室里没有「${s.id}」这种试剂`, skip: null };
    if (!it.state || typeof it.state.sol !== 'object') return { step: s, fail: `${nameOf(it)}装不了试剂`, skip: null };
    if (room(it.state) < 0.5) return { step: s, fail: null, skip: `${nameOf(it)}已经装满了` };
    return { step: s, fail: null, skip: null };
  }
  return { step: s, fail: null, skip: null };
}

/** 这一步实际用的参数：容器装不下那么多试剂时少加一点，讲解和动作都用实际加的量。 */
function effective(s: Step, refs: Map<string, Item>): Step {
  if (s.op !== 'reagent') return s;
  const it = resolve(s.ref, refs);
  if (!it || !it.state || typeof it.state.sol !== 'object') return s;
  const ml = Math.min(s.ml, Math.max(0, room(it.state)));
  return ml >= s.ml ? s : { ...s, ml: Math.max(0.1, Math.round(ml * 10) / 10) };
}

/** 三间实验室里所有器材的名字：讲解里出现器材名，就拿它来核对台面上有没有这件器材。 */
function itemNames(): string[] {
  const set = new Set<string>();
  for (const lab of LABS) for (const d of Object.values(defsOf(lab))) if (d.name.length >= 2) set.add(d.name);
  return [...set];
}

/** 这个位置放得下吗（和 store 里 place 的判断一样：脚印中心离台面边缘留 0.4，互相不压住）。 */
function fitsAt(type: string, x: number, z: number): boolean {
  const s = DEFS[type]?.size;
  if (!s) return false;
  const b = boundsFor(type);
  if (x < b.x0 - 1e-6 || x > b.x1 + 1e-6 || z < b.z0 - 1e-6 || z > b.z1 + 1e-6) return false;
  return !world.items.some((o) => {
    if (o.host) return false;
    const so = DEFS[o.type].size;
    return Math.abs(x - o.x) < (s[0] + so[0]) / 2 + 0.1 && Math.abs(z - o.z) < (s[2] + so[2]) / 2 + 0.1;
  });
}

/** 讲解里说的方位，和实际放的位置对不对得上。 */
const WHERE: [RegExp, (x: number, z: number) => boolean][] = [
  [/中间|正中|中央|当中/, (x, z) => Math.abs(x) <= 2.6 && Math.abs(z) <= 1.6],
  [/左边|左侧|靠左/, (x) => x <= -0.8],
  [/右边|右侧|靠右/, (x) => x >= 0.8],
  [/前面|前边|靠前/, (x, z) => z >= 0.6],
  [/后面|后边|靠里|靠后/, (x, z) => z <= -0.4],
];

/**
 * 模型写的讲解和这一步实际做的事对不对得上。
 * 对不上就不用它，改用按操作生成的那一句——宁可说得平淡，也不能说错。
 */
function sayMatches(s: Step, refs: Map<string, Item>): boolean {
  const say = s.say?.trim();
  if (!say) return false;
  const present = new Set(world.items.map((i) => DEFS[i.type]?.name ?? i.type));
  const add = (it: Item | undefined) => { if (it) present.add(nameOf(it)); };
  if (s.op === 'put') present.add(DEFS[s.type]?.name ?? s.type);
  else if (s.op === 'hang') { add(resolve(s.ref, refs)); add(resolve(s.on, refs)); if (s.type) present.add(DEFS[s.type]?.name ?? s.type); }
  else if (s.op === 'wire') { add(resolve(s.from[0], refs)); add(resolve(s.to[0], refs)); }
  else if (s.op === 'act' || s.op === 'reagent') add(resolve(s.ref, refs));
  const names = itemNames();
  for (const n of names) {
    if (!say.includes(n) || present.has(n)) continue;
    // 「试管」是「试管架」的一部分：说的是更长的那个名字时，不算提到了它
    if (names.some((m) => m.length > n.length && m.includes(n) && say.includes(m))) continue;
    return false;
  }
  if (s.op === 'put') {
    const said = WHERE.filter(([re]) => re.test(say));
    if (said.length) {
      // 没给位置、或者那个位置放不下（会被挪到别处）：方位说不准
      if (s.x === undefined || s.z === undefined || !fitsAt(s.type, s.x, s.z)) return false;
      if (said.some(([, ok]) => !ok(s.x!, s.z!))) return false;
    }
  }
  const nums = say.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (s.op === 'hang') {
    // 说了卡位名，就得是实际挂的那个卡位（卡位被换掉时不能照着原话念）
    const host = resolve(s.on, refs);
    const slots = DEFS[host?.type ?? '']?.slots ?? [];
    const mine = slots.find((x) => x.name === s.slot)?.label ?? '';
    if (slots.some((x) => x.label !== mine && !mine.includes(x.label) && say.includes(x.label))) return false;
  }
  if (s.op === 'reagent') {
    for (const id of Object.keys(REAGENTS)) if (id !== s.id && say.includes(REAGENTS[id].name)) return false;
    // 说了毫升数，就得是实际加进去的量
    if (nums.length && !nums.some((v) => Math.abs(v - s.ml) < 0.6)) return false;
  }
  if (s.op === 'act') {
    // 说了数字，就得是按钮上真的有的数（「加 100 g 水」配「加 50 g 水」不行）
    const it = resolve(s.ref, refs);
    const label = (it && findAction(it, s.label)?.label) || s.label;
    const on = (label.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    if (nums.length && !nums.some((v) => on.some((x) => Math.abs(x - v) < 0.06))) return false;
  }
  if (s.op === 'wait' && nums.length && nums.every((v) => Math.abs(v - s.seconds) > 0.6)) return false;
  if (s.op === 'env' && nums.length && nums.some((v) => !Object.values(s.patch).some((x) => Math.abs(x - v) < 0.06))) return false;
  return true;
}

/** 步骤没有讲解、或者讲解和实际动作对不上时，按这一步的操作说一句。 */
export function narrate(s: Step, refs: Map<string, Item>): string {
  switch (s.op) {
    case 'put': return `先拿一个${DEFS[s.type]?.name ?? s.type}，放到台面上。`;
    case 'hang': {
      const host = resolve(s.on, refs);
      const slot = host ? DEFS[host.type]?.slots?.find((x) => x.name === s.slot) : undefined;
      const what = resolve(s.ref, refs) ? nameOf(resolve(s.ref, refs)) : DEFS[s.type ?? '']?.name ?? s.type ?? '器材';
      return `把${what}放到${nameOf(host)}的「${slot?.label ?? s.slot}」上。`;
    }
    case 'wire': return `用导线把${nameOf(resolve(s.from[0], refs))}和${nameOf(resolve(s.to[0], refs))}连起来。`;
    case 'act': {
      const it = resolve(s.ref, refs);
      return `点一下「${(it && findAction(it, s.label)?.label) || s.label}」。`;
    }
    case 'reagent': return `往${nameOf(resolve(s.ref, refs))}里加 ${s.ml} 毫升${reagentName(s.id)}。`;
    case 'env': return `把${Object.entries(s.patch).map(([k, v]) => `${ENV_NAME[k] ?? k}调到 ${v}`).join('、')}。`;
    case 'wait': return '等它反应一会儿。';
  }
}

async function perform(s: Step, refs: Map<string, Item>): Promise<void> {
  if (s.op === 'put') {
    const it = place(s.type, s.x ?? null, s.z ?? null, cleanState(s.state));
    if (!it) return;
    refs.set(s.ref, it);
    setFocus(it.id);
    sfx.pop();
    const p = poseOf(it);
    flyIn(it.id, [p.x, p.y + 2.8, p.z - 1.4], 0.8, 0.4, true);
    await sleep(1000);
  } else if (s.op === 'hang') {
    const host = resolve(s.on, refs);
    if (!host) return;
    let it = resolve(s.ref, refs);
    if (!it) {
      if (!s.type) return;
      it = place(s.type, null, null, cleanState(s.state)) ?? undefined;
      if (!it) return;
      refs.set(s.ref, it);
    }
    if (!attach(world, it.id, host.id, s.slot)) return;
    changed();
    setFocus(it.id);
    sfx.tap();
    const p = poseOf(it);
    flyIn(it.id, [p.x, p.y + 2.0, p.z], 0.75, 0.2, true);
    await sleep(950);
  } else if (s.op === 'wire') {
    const a = resolve(s.from[0], refs), b = resolve(s.to[0], refs);
    if (!a || !b) return;
    const from: Term = { id: a.id, t: s.from[1] }, to: Term = { id: b.id, t: s.to[1] };
    const pa = termPos(from.id, from.t), pb = termPos(to.id, to.t);
    if (!pa || !pb) return;
    setFocus(a.id);
    sfx.tap();
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const tick = () => {
        const k = Math.min(1, (performance.now() - t0) / 800);
        drag.wire = { from, x: pa[0] + (pb[0] - pa[0]) * k, y: pa[1] + (pb[1] - pa[1]) * k + Math.sin(Math.PI * k) * 0.35, z: pa[2] + (pb[2] - pa[2]) * k };
        if (k < 1 && !abort) requestAnimationFrame(tick);
        else { drag.wire = null; done(); }
      };
      tick();
    });
    if (abort) return;
    wire(from, to);
    await sleep(300);
  } else if (s.op === 'act') {
    const it = resolve(s.ref, refs);
    const act = it ? findAction(it, s.label) : undefined;
    if (!it || !act) return;
    setFocus(it.id);
    sfx.tap();
    try { act.run(it); } catch (e) { console.warn('[小理老师] 这个操作没做成：', e); }
    await sleep(700);
  } else if (s.op === 'reagent') {
    const it = resolve(s.ref, refs);
    if (!it) return;
    setFocus(it.id);
    addReagent(it.state, s.id, s.ml);
    changed();
    await sleep(600);
  } else if (s.op === 'env') {
    setEnv(s.patch as Partial<Env>);
    await sleep(450);
  } else if (s.op === 'wait') {
    await sleep(s.seconds * 1000);
  }
}

/** 收尾的话里不能有具体读数：实验才刚搭好，模型并不知道示数是多少。 */
function cleanDone(text: string): string {
  return /\d+(\.\d+)?\s*(℃|度|毫升|克|千克|牛|伏|安|欧)/.test(text) ? '搭好了，接下来看着读数的变化。' : text;
}

/**
 * 一步一步把实验搭起来。每一步先查能不能做，再说一句话（显示 + 朗读），同时做这一步的动作，两边都完成再走下一步。
 * 做不成的步骤会照实说一声，不会照着原话念；全部做成才说收尾的话。
 * 返回这次搭建放上去的器材（ref → 器材），画图表时要用。
 */
export async function runPlan(plan: Plan, hooks: RunHooks): Promise<Map<string, Item>> {
  abort = false;
  building = true;
  const refs = new Map<string, Item>();
  const failed: string[] = [];
  /** 说一句并等它念完。 */
  const tell = async (text: string) => { hooks.say(text); await speak(text); };
  try {
    if (plan.lab !== world.lab) {
      await tell(`这个实验要到${LAB_NAME[plan.lab]}实验室做，我们先过去。`);
      if (abort) return refs;
      hooks.lab(plan.lab);
      await sleep(700);
    }
    if (plan.clear !== false) {
      if (world.items.length) await tell('先把台面收拾干净。');
      if (abort) return refs;
      clear();
      await sleep(600);
    }
    for (let i = 0; i < plan.steps.length && !abort; i++) {
      hooks.progress(i + 1, plan.steps.length);
      const p = prepare(plan.steps[i], refs);
      if (p.fail) {
        failed.push(p.fail);
        await tell(`这一步没做成：${p.fail}。`);
        await sleep(300);
        continue;
      }
      if (p.skip) {
        await tell(`这一步不用做：${p.skip}。`);
        await sleep(300);
        continue;
      }
      const s = effective(p.step, refs);
      const text = sayMatches(s, refs) ? s.say!.trim() : narrate(s, refs);
      if (text) hooks.say(text);
      const said = speak(text);
      await perform(s, refs);
      await said;
      await sleep(300);
    }
    setFocus(null);
    if (!abort) {
      if (failed.length) await tell(`有 ${failed.length} 步没做成：${failed.join('；')}。`);
      else if (plan.done) await tell(plan.done);
    }
  } finally {
    building = false;
    setFocus(null);
    drag.wire = null;
  }
  return refs;
}

/* ------------------------------------------------------------------ 图表 */

/** 读数里的数字：「22.0 ℃」→「22.0」，「下滑不了」→ null。 */
function num(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const m = v.replace(/−/g, '-').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** 记一张图表：折线图是连着记一段时间的读数，柱状图是拍一张快照。 */
export async function recordChart(spec: ChartSpec, refs: Map<string, Item>): Promise<ChartData | null> {
  abort = false;
  const series = spec.series.map((s, i) => {
    const it = resolve(s.ref, refs);
    const label = it ? DEFS[it.type]?.name ?? it.type : s.ref;
    return { it, row: s.row, name: `${label} · ${s.row}`, color: COLORS[i % COLORS.length] };
  }).filter((s) => s.it);
  if (!series.length) return null;
  const read = () => series.map((s) => {
    const row = DEFS[s.it!.type]?.read?.(s.it!)?.find((r) => r[0] === s.row);
    return row ? num(row[1]) : null;
  });
  const line = spec.kind === 'line';
  const seconds = line ? Math.max(3, Math.min(60, spec.seconds ?? 10)) : 0;
  const xs: number[] = [];
  const values: number[][] = series.map(() => []);
  const t0 = world.time;
  const take = () => {
    const now = read();
    if (now.every((v) => v === null)) return;
    xs.push(Number((world.time - t0).toFixed(1)));
    now.forEach((v, i) => values[i].push(v ?? Number.NaN));
  };
  take();
  if (line) {
    const end = performance.now() + seconds * 1000;
    while (performance.now() < end && !abort) { await sleep(500); take(); }
  }
  const out = series.map((s, i) => ({ name: s.name, color: s.color, values: values[i] }));
  if (out.every((s) => s.values.every((v) => !Number.isFinite(v)))) return null;
  return { kind: line ? 'line' : 'bars', title: spec.title || '实验图表', x: xs, xLabel: line ? '时间（秒）' : '', series: out };
}
