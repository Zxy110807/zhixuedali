/**
 * 自由实验室 · 生物仿真：种子萌发与光合作用。
 * 纯函数，不依赖浏览器。时间尺度是「小时」（生物实验室的时间流速最高 1 万倍）：
 * stepBioPlant 收到多少秒都行，内部自己细分成不超过 1 分钟的小步，步长再大也不会算爆。
 *
 * 器材的 state：
 *   petri   { water, Tw, ...溶液字段 }   培养皿里的水膜（质量 g、温度 ℃）。它同时登记成容器，滴管可以往里滴水。
 *   seed    { stage, water, hours, alive, root, shoot, dev }
 *           stage 0 干种子 → 1 吸水膨胀 → 2 胚根突破种皮 → 3 胚轴伸长（弯钩）→ 4 子叶展开 → 5 长出真叶
 *           water 吸水量 0~1；hours 萌发已经历的小时数（缺水、缺氧时不走）
 *           dev 发育时数：按最适温度折算的小时数，阶段只看它（最适条件下 dev = hours）
 *           root / shoot 胚根、胚轴的长度 cm；alive 失活后变成 false，种子不再变化
 *   elodea  { o2, co2, rate }            累计净放出 O₂、净吸收 CO₂（mol），当前净光合速率（mol/s，夜里是负的）
 *   lamp    { on, power }                 台灯开关、亮度 0~1
 * 光合作用登记成 chem.js 的动力学反应：烧杯里插着金鱼藻时，溶液每走一步它就跟着算一步。
 */
import { clamp, fin } from './core.js'
import { gas, gasOut, mol, posOf, registerReaction, registerSlotOffset, registerVessel, useMol, volL } from './chem.js'
import { CONTAINER_CAP } from './thermal.js'

// ---------- 培养皿 ----------

export const PETRI_CAP = 80 // 培养皿最多装多少克水
export const SEED_WET = 0.2 // 水膜至少这么厚（g），种子才吸得到水
export const SEED_FLOOD = 60 // 水超过这么多（g）就把种子淹没了，缺氧
const EVAP_G_H = 0.06 // 敞口培养皿的蒸发 g/h（25 ℃、空气很干时）

// ---------- 种子 ----------

export const T_MIN = 5 // 低于这个温度不萌发
export const T_OPT = 25 // 最适温度
export const T_MAX = 40 // 高于这个温度不萌发
export const IMBIBE_HOURS = 12 // 吸足水要多少小时（最适温度下）
/** 各阶段开始时的发育时数：胚根 24 h → 胚轴 48 h → 子叶展开 72 h → 真叶 96 h。 */
export const STAGE_HOURS = [24, 48, 72, 96]
export const SEED_STAGES = ['干种子', '吸水膨胀', '胚根', '胚轴伸长', '子叶展开', '真叶']
const DEV_MAX = 240 // 发育时数到这里就停：苗长成了
const ROOT_MAX = 6 // 胚根最终长度 cm
const ROOT_TAU = 36 // 胚根长到一半要的发育时数
const SHOOT_MAX = 5 // 胚轴最终长度 cm
const SHOOT_TAU = 30
const SEED_SIP = 0.08 // 一粒种子吸足水要从培养皿里拿走多少克水

// ---------- 光合作用 ----------

/** 最大光合速率 mol/s（光照、温度、CO₂ 都充足时）。 */
export const R_MAX = 1e-6
/** 呼吸速率 mol/s（25 ℃）。 */
export const R_RESP = 5e-8
/** CO₂ 的半饱和浓度 mol/L：水里可用的 CO₂ 到这个浓度时，光合速率是最大速率的一半。 */
export const K_CO2 = 4e-4
/** 空气里不断溶进水的 CO₂ mol/L：没有它，清水里的光合速率会掉到补偿点以下。 */
export const C_AIR = 5e-5
/** 台灯照得到多远（水平距离，世界单位）。 */
export const LAMP_REACH = 4
/** 台灯的三档亮度。 */
export const LAMP_POWER = [0.3, 0.6, 1]

/** 金鱼藻插在烧杯的 plant 卡位上：[dx, dz]（和 items/chem.tsx 里烧杯的卡位一致）。 */
export const PLANT_SLOT_XZ = [0.3, -0.2]
/** 金鱼藻茎的高度（世界单位）。 */
export const ELODEA_H = 0.75
const PLANT_SLOT_Y = 0.1

registerVessel('petri', PETRI_CAP)
registerSlotOffset('beaker', 'plant', PLANT_SLOT_XZ)

const stateOf = (it) => (it.state && typeof it.state === 'object' ? it.state : (it.state = {}))
/** 按 id 找器材（core.js 的 itemById 遇到列表里的空项会抛异常，这里自己找）。 */
function findItem(w, id) {
  for (const it of w.items) if (it && it.id === id) return it
  return null
}
const hostOf = (w, it) => (it && it.host && typeof it.host === 'object' ? findItem(w, it.host.id) : null)
const envOf = (w) => (w.env && typeof w.env === 'object' ? w.env : {})

/** 烧杯里的水面高度（相对烧杯底，世界单位）：和烧杯外观里液面的算法一样。 */
export function beakerSurface(water) {
  return 0.05 + 1.1 * Math.min(1.12, Math.max(0, fin(water)) / CONTAINER_CAP.beaker)
}

// ---------- 光照 ----------

/** 自然光：6 点日出、18 点日落，正午最强，夜里为 0。 */
export function sunLight(hour) {
  const h = ((fin(hour, 12) % 24) + 24) % 24
  if (h <= 6 || h >= 18) return 0
  return Math.sin(((h - 6) / 12) * Math.PI)
}

/** 附近所有开着的台灯照到 (x, z) 的光：亮度 × 距离衰减，离得越近越亮。 */
export function lampLight(w, x, z) {
  if (!w || !Array.isArray(w.items)) return 0
  let L = 0
  for (const it of w.items) {
    if (!it || it.type !== 'lamp' || !it.state || !it.state.on) continue
    const d = Math.hypot(fin(it.x) - fin(x), fin(it.z) - fin(z))
    if (d >= LAMP_REACH) continue
    const k = 1 - (d / LAMP_REACH) ** 2
    L += clamp(fin(it.state.power), 0, 1) * k
  }
  return L
}

/** 照到这件器材上的总光照（自然光 + 台灯）：0 = 漆黑，1 = 正午的太阳。 */
export function lightAt(w, it) {
  if (!w || !it) return 0
  const [x, z] = posOf(w, it)
  return sunLight(envOf(w).hour) + lampLight(w, x, z)
}

/** 光照系数：光越强光合越快，强到一定程度就饱和。 */
export function lightFactor(L) {
  const l = Math.max(0, fin(L))
  return Math.min(1, (1.4 * l) / (l + 0.4))
}

// ---------- 温度 ----------

/** 种子萌发的温度系数：25 ℃ 时为 1，5 ℃ 和 40 ℃ 时为 0，中间按比例。 */
export function tempFactor(T) {
  const t = fin(T, T_OPT)
  if (t <= T_MIN || t >= T_MAX) return 0
  return t <= T_OPT ? (t - T_MIN) / (T_OPT - T_MIN) : (T_MAX - t) / (T_MAX - T_OPT)
}

/** 光合作用的温度系数：最适 25 ℃，越偏离越慢，5 ℃ 以下、41 ℃ 以上为 0。 */
export function photoTemp(T) {
  const d = (fin(T, T_OPT) - T_OPT) / 16
  return clamp(1 - d * d, 0, 1)
}

/** 呼吸作用的温度系数：温度每升高 10 ℃ 呼吸加快一倍。 */
export function respFactor(T) {
  return clamp(2 ** ((clamp(fin(T, T_OPT), 0, 45) - T_OPT) / 10), 0.25, 4)
}

/** 水里金鱼藻能利用的 CO₂ 浓度 mol/L：溶解的 CO₂ + HCO₃⁻，再加上空气溶进来的那一点。 */
export function co2Level(s) {
  if (!s || typeof s !== 'object') return C_AIR
  return (mol(s, 'co2') + mol(s, 'hco3')) / volL(s) + C_AIR
}

// ---------- 培养皿 ----------

function stepDish(it, s, hours, Tamb, rh) {
  s.cap = PETRI_CAP // 容量跟着器材走（chem.js 的 solOf 会把缺的容量默认成 250 mL）
  const T = fin(s.Tw, Tamb)
  // 水膜蒸发：空气越干、温度越高越快
  const evap = EVAP_G_H * (1 - rh) * Math.exp((T - 20) / 25) * hours
  s.water = Math.max(0, Math.max(0, fin(s.water)) - evap)
}

/** 培养皿里有几粒种子、其中几粒已经发芽（胚根突破种皮）。 */
export function dishCount(w, it) {
  let seeds = 0, sprouted = 0
  if (!w || !Array.isArray(w.items) || !it) return { seeds, sprouted }
  for (const c of w.items) {
    if (!c || c.type !== 'seed' || !c.host || c.host.id !== it.id) continue
    seeds++
    if (clamp(Math.round(fin(stateOf(c).stage)), 0, 5) >= 2) sprouted++
  }
  return { seeds, sprouted }
}

// ---------- 种子 ----------

function stepSeed(w, it, s, hours, Tamb) {
  s.alive = s.alive !== false
  s.stage = clamp(Math.round(fin(s.stage)), 0, 5)
  s.water = clamp(fin(s.water), 0, 1)
  s.hours = Math.max(0, fin(s.hours))
  s.dev = clamp(fin(s.dev, s.hours), 0, DEV_MAX)
  s.root = Math.max(0, fin(s.root))
  s.shoot = Math.max(0, fin(s.shoot))
  if (!s.alive) return
  const dish = hostOf(w, it)
  if (!dish || dish.type !== 'petri' || typeof it.host.slot !== 'string' || !it.host.slot.startsWith('seed')) return // 不在培养皿里：不萌发
  const ds = stateOf(dish)
  const wet = Math.max(0, fin(ds.water))
  if (wet < SEED_WET || wet > SEED_FLOOD) return // 缺水，或者被水淹没缺氧：先停着
  const T = fin(ds.Tw, Tamb)
  if (T < T_MIN || T > T_MAX) { s.alive = false; return } // 温度不合适：种子失活
  const before = s.water
  s.hours += hours
  s.dev = Math.min(DEV_MAX, s.dev + hours * tempFactor(T))
  const dev = s.dev
  s.water = clamp(dev / IMBIBE_HOURS, 0, 1)
  s.stage = dev <= 0 ? 0 : dev < STAGE_HOURS[0] ? 1 : dev < STAGE_HOURS[1] ? 2 : dev < STAGE_HOURS[2] ? 3 : dev < STAGE_HOURS[3] ? 4 : 5
  s.root = ROOT_MAX * (1 - Math.exp(-Math.max(0, dev - STAGE_HOURS[0]) / ROOT_TAU))
  s.shoot = SHOOT_MAX * (1 - Math.exp(-Math.max(0, dev - STAGE_HOURS[1]) / SHOOT_TAU))
  ds.water = Math.max(0, wet - (s.water - before) * SEED_SIP) // 种子吸水，水膜变薄一点
}

/**
 * 种子现在的处境：'ok' 正在萌发；'out' 不在培养皿里；'dry' 缺水；'flood' 被淹没缺氧；'dead' 已失活。
 */
export function seedStatus(w, it) {
  const s = stateOf(it)
  if (s.alive === false) return 'dead'
  const dish = hostOf(w, it)
  if (!dish || dish.type !== 'petri') return 'out'
  const wet = Math.max(0, fin(stateOf(dish).water))
  if (wet < SEED_WET) return 'dry'
  if (wet > SEED_FLOOD) return 'flood'
  return 'ok'
}

/**
 * 种子外观用的连续量（每帧读一次）：吸水的膨胀、胚根和胚轴的长度（cm）、
 * 子叶被顶起来的程度、钩伸直的程度、子叶张开的程度、真叶长出的程度（0~1）。
 */
export function seedLook(s) {
  const dev = clamp(fin(s?.dev, fin(s?.hours)), 0, DEV_MAX)
  return {
    swell: 1 + 0.2 * clamp(fin(s?.water), 0, 1),
    root: Math.max(0, fin(s?.root)),
    shoot: Math.max(0, fin(s?.shoot)),
    lift: clamp((dev - STAGE_HOURS[1]) / 16, 0, 1),
    open: clamp((dev - STAGE_HOURS[2]) / 12, 0, 1),
    leaf: clamp((dev - STAGE_HOURS[3]) / 24, 0, 1),
  }
}

// ---------- 金鱼藻：光合作用和呼吸作用 ----------

function photosynth(w, el, s, h, T) {
  const e = stateOf(el)
  // 只有泡在水里的那部分茎叶在进行
  const under = clamp((beakerSurface(s.water) - PLANT_SLOT_Y) / ELODEA_H, 0, 1)
  const light = lightAt(w, el)
  const C = co2Level(s)
  const gross = R_MAX * under * lightFactor(light) * photoTemp(T) * (C / (C + K_CO2)) // mol/s
  const resp = R_RESP * under * respFactor(T) // mol/s
  // 光合作用从水里取 CO₂：先取溶解的 CO₂，再取 HCO₃⁻；水里不够的算空气补给的
  const want = gross * h
  const fromWater = Math.min(mol(s, 'co2') + mol(s, 'hco3'), want)
  const tookCo2 = useMol(s, 'co2', fromWater)
  useMol(s, 'hco3', fromWater - tookCo2)
  // 呼吸作用：消耗 O₂、放出 CO₂。放出的 CO₂ 不记进溶液：chem.js 的气体交换会把液面上方的 CO₂ 按平衡浓度
  // 溶进水里，而呼吸放出的那一点点会被它放大成很大一笔，凭空给植物补上用不完的 CO₂。
  const r = resp * h
  s.gas.o2 = Math.max(0, gas(s, 'o2') - r)
  // 净放出的 O₂ 记到烧杯里（冒泡），累计量和当前速率记在金鱼藻上
  const net = want - r
  if (net > 0) gasOut(s, 'o2', net, h)
  e.o2 = fin(e.o2) + net
  e.co2 = fin(e.co2) + net
  e.rate = net / h
}

registerReaction((s, ctx) => {
  const { w, it, h } = ctx
  if (!w || !Array.isArray(w.items) || !(h > 0)) return
  for (const c of w.items) {
    if (c && c.type === 'elodea' && c.host && c.host.id === it.id && c.host.slot === 'plant') photosynth(w, c, s, h, ctx.T)
  }
})

/** 金鱼藻没泡在水里时（不在烧杯里、或者烧杯是空的）：不进行光合作用，读数归零。 */
function settleElodea(w, it, s) {
  const host = hostOf(w, it)
  const wet = !!host && host.type === 'beaker' && it.host.slot === 'plant' && fin(stateOf(host).water) > 0.05
  s.o2 = fin(s.o2)
  s.co2 = fin(s.co2)
  s.rate = wet ? fin(s.rate) : 0
}

// ---------- 一步 ----------

const SUB_S = 60 // 小步最长 60 秒
const MAX_SUB = 2000

function sub(w, h) {
  const env = envOf(w)
  const Tamb = fin(env.temp, 22), rh = clamp(fin(env.humidity, 50), 0, 100) / 100
  const hours = h / 3600
  for (const it of w.items) if (it && it.type === 'petri') stepDish(it, stateOf(it), hours, Tamb, rh)
  for (const it of w.items) if (it && it.type === 'seed') stepSeed(w, it, stateOf(it), hours, Tamb)
  for (const it of w.items) if (it && it.type === 'elodea') settleElodea(w, it, stateOf(it))
  for (const it of w.items) {
    if (!it || it.type !== 'lamp') continue
    const s = stateOf(it)
    s.on = !!s.on
    s.power = clamp(fin(s.power, 0.6), 0, 1)
  }
}

/** 推进 dt 秒（仿真时间）。 */
export function stepBioPlant(w, dt) {
  if (!w || !Array.isArray(w.items) || !(dt > 0) || !Number.isFinite(dt)) return
  const n = Math.min(MAX_SUB, Math.max(1, Math.ceil(dt / SUB_S))), h = dt / n
  for (let k = 0; k < n; k++) sub(w, h)
}
