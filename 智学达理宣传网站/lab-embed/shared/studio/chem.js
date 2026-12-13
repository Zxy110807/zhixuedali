/**
 * 自由实验室 · 化学仿真：溶液里的反应，以及往容器里加液体的器材（滴管、滴定管、pH 计）。
 * 溶液模型在 solution.js；这里只管「发生什么反应」和「器材怎么把液体加进去」。
 * 纯函数，不依赖浏览器。容器：烧杯、试管、锥形瓶。
 *
 * 每一步的顺序：器材加液 → 固体溶解/结晶 → 碳酸平衡 → 酸碱中和 → 沉淀 → 登记的动力学反应 → 气体交换 → 外观。
 * 各组器材的慢反应（金属与酸、碳酸盐与酸、置换……）用 registerReaction 登记进来，不用改这个文件。
 */
import { clamp, fin, itemById } from './core.js'
import { BURNER_W, L_VAP, boilPoint } from './thermal.js'
import {
  C_WATER, M, addGas, addMol, addReagent, addSolid, gas, gasOut, heat, massOf, mol, neutralize, posOf, registerReagent, registerSlotOffset,
  room, solid, solOf, updateLook, useMol, volL,
} from './solution.js'

export * from './solution.js'

// ---------- 容器 ----------

const vessels = new Map() // type → 容量 mL
/** 登记一种容器（烧杯、试管、锥形瓶……）和它的容量。 */
export function registerVessel(type, cap) {
  vessels.set(type, cap)
}
export const isVessel = (it) => vessels.has(it.type)

registerVessel('beaker', 250)
registerVessel('tube', 20)
registerVessel('flask', 250)

// ---------- 试剂（滴管、滴定管里装的液体） ----------

const L = 1e-3 // 1 mol/L 的溶液，每毫升含 1e-3 mol
registerReagent('water', { name: '蒸馏水', perMl: {} })
registerReagent('hcl', { name: '稀盐酸', perMl: { h: L, cl: L } })
registerReagent('naoh', { name: '氢氧化钠溶液', perMl: { na: L, oh: L } })
registerReagent('h2so4', { name: '稀硫酸', perMl: { h: L, so4: 0.5 * L } })
registerReagent('limewater', { name: '澄清石灰水', perMl: { ca: 0.02 * L, oh: 0.04 * L } })
registerReagent('cuso4', { name: '硫酸铜溶液', perMl: { cu: 0.5 * L, so4: 0.5 * L } })
registerReagent('nacl', { name: '氯化钠溶液', perMl: { na: L, cl: L } })
registerReagent('nahco3', { name: '碳酸氢钠溶液', perMl: { na: 0.5 * L, hco3: 0.5 * L } })
registerReagent('pp', { name: '酚酞试液', perMl: {}, indicator: 'pp' })
registerReagent('litmus', { name: '紫色石蕊试液', perMl: {}, indicator: 'litmus' })
registerReagent('universal', { name: '广谱 pH 指示剂', perMl: {}, indicator: 'universal' })
/** 滴管里可以装的试剂（器材外观上的按钮按这个顺序列）。 */
export const REAGENT_IDS = ['water', 'hcl', 'naoh', 'h2so4', 'limewater', 'cuso4', 'pp', 'litmus', 'universal']
/** 滴定管里可以装的试剂。 */
export const BURETTE_REAGENTS = ['naoh', 'hcl']

// ---------- 器材的尺寸（外观和仿真共用） ----------

export const DROPPER_CAP = 5 // 滴管容量 mL
export const DROPPER_RATE = 0.5 // 滴管滴液 mL/s
export const BURETTE_CAP = 50 // 滴定管容量 mL
export const BURETTE_RATE = 1 // 打开活塞 mL/s
export const BURETTE_DROP = 0.05 // 逐滴 mL/s
export const BURETTE_TIP = [0.6, 1.7, 0] // 滴定管尖嘴相对铁架台原点的位置（夹在 clamp 卡位上）
/** 试管架的四个卡位：[名字, x]；试管底部落在 RACK_Y 高度。 */
export const RACK_SLOTS = [['t1', -0.45], ['t2', -0.15], ['t3', 0.15], ['t4', 0.45]]
export const RACK_Y = 0.3

registerSlotOffset('burner', 'top', [0, 0])
registerSlotOffset('stand', 'clamp', [BURETTE_TIP[0], BURETTE_TIP[2]])
for (const [name, x] of RACK_SLOTS) registerSlotOffset('rack', name, [x, 0])

// ---------- 固体药品：挂到容器的 add 卡位上就掉进去 ----------

const solids = {}
/** 登记一种固体药品：id 是它进容器后的名字（容器 solid 里的键），per 是每份的物质的量 mol。 */
export function registerSolid(type, def) {
  solids[type] = def
}
function dropSolid(w, it) {
  const def = solids[it.type]
  if (!def) return
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || it.host.slot !== 'add' || !isVessel(host)) return
  const n = Math.max(0, fin(it.state.mol))
  if (n <= 0) return
  addSolid(solOf(host), def.id, n)
  it.state.mol = 0
  it.state.used = fin(it.state.used) + n
}

// ---------- 溶解与结晶 ----------

/** 盐溶进水里变成的离子。 */
const SALTS = { kno3: ['k', 'no3'], nacl: ['na', 'cl'], kcl: ['k', 'cl'], cuso4: ['cu', 'so4'] }
/** 溶解度：每 100 g 水能溶多少克，随温度变化。没登记的盐不限量（一直溶）。 */
const SOLUBILITY = {
  kno3: (T) => 13.3 + 0.71 * T + 0.0125 * T * T,
  nacl: (T) => 35.7 + 0.035 * T,
  kcl: (T) => 28.0 + 0.28 * T,
}
/** 登记一种盐的溶解度（g / 100 g 水）。 */
export function registerSolubility(id, fn) {
  SOLUBILITY[id] = fn
}
/** 饱和浓度 mol/L。 */
export function saturation(id, T) {
  const f = SOLUBILITY[id]
  return f ? (Math.max(0, f(clamp(fin(T, 25), -5, 100))) * 10) / (M[id] ?? 100) : Infinity
}
function dissolve(s, T, h) {
  const V = volL(s)
  for (const id in s.solid) {
    const n = solid(s, id)
    const ions = SALTS[id]
    if (!ions) continue // 不溶的固体（金属、碳酸盐……）由具体的反应处理
    const f = SOLUBILITY[id]
    const cur = f ? Math.min(mol(s, ions[0]), mol(s, ions[1])) : 0 // 已经溶了多少
    const sat = f ? saturation(id, T) * V : Infinity
    if (cur < sat - 1e-12) {
      if (n <= 0) continue
      // 溶解：温度越高越快
      const x = Math.min(n, sat - cur, Math.max(0.01, 0.003 * (fin(T, 25) + 10)) * h)
      s.solid[id] = n - x
      for (const sp of ions) addMol(s, sp, x)
    } else if (cur > sat + 1e-12) {
      // 过饱和：析出结晶
      const out = Math.min(cur - sat, (cur - sat) * Math.min(1, h / 2) + 1e-4 * h)
      s.solid[id] = n + out
      for (const sp of ions) useMol(s, sp, out)
    }
  }
}

// ---------- 酸碱、碳酸平衡、沉淀（瞬时完成） ----------

/** 碳酸平衡：CO₂ 溶于水后和 OH⁻、H⁺ 的反应。 */
function carbonate(s) {
  let n = Math.min(mol(s, 'co2'), mol(s, 'oh')) // CO₂ + OH⁻ → HCO₃⁻
  if (n > 0) { s.sol.co2 = mol(s, 'co2') - n; s.sol.oh = mol(s, 'oh') - n; addMol(s, 'hco3', n) }
  n = Math.min(mol(s, 'hco3'), mol(s, 'oh')) // HCO₃⁻ + OH⁻ → CO₃²⁻ + H₂O
  if (n > 0) { s.sol.hco3 = mol(s, 'hco3') - n; s.sol.oh = mol(s, 'oh') - n; addMol(s, 'co3', n) }
  n = Math.min(mol(s, 'h'), mol(s, 'hco3')) // H⁺ + HCO₃⁻ → CO₂ + H₂O
  if (n > 0) { s.sol.h = mol(s, 'h') - n; s.sol.hco3 = mol(s, 'hco3') - n; addMol(s, 'co2', n) }
  n = Math.min(mol(s, 'h'), mol(s, 'co3')) // H⁺ + CO₃²⁻ → HCO₃⁻
  if (n > 0) { s.sol.h = mol(s, 'h') - n; s.sol.co3 = mol(s, 'co3') - n; addMol(s, 'hco3', n) }
}

/** 沉淀反应：[阳离子, 阴离子, 阴离子前面的系数, 沉淀]。 */
const PRECIPITATES = [
  ['ca', 'co3', 1, 'caco3'],
  ['cu', 'oh', 2, 'cuoh2'],
  ['fe2', 'oh', 2, 'feoh2'],
  ['fe3', 'oh', 3, 'feoh3'],
  ['zn', 'oh', 2, 'znoh2'],
  ['ag', 'cl', 1, 'agcl'],
  ['ba', 'so4', 1, 'baso4'],
]
function precipitate(s) {
  for (const [cat, an, k, id] of PRECIPITATES) {
    const n = Math.min(mol(s, cat), mol(s, an) / k)
    if (n > 1e-10) {
      s.sol[cat] = mol(s, cat) - n
      s.sol[an] = mol(s, an) - n * k
      addSolid(s, id, n)
    }
  }
  // 氢氧化锌是两性的：溶于过量的氢氧化钠
  const z = solid(s, 'znoh2'), oh = mol(s, 'oh')
  if (z > 0 && oh > 0) {
    const n = Math.min(z, oh)
    s.solid.znoh2 = z - n
    s.sol.oh = oh - n
    addMol(s, 'zno2', n)
  }
  // 过量 CO₂：碳酸钙重新溶解成可溶的碳酸氢钙（澄清石灰水通 CO₂ 先变浑浊、再变澄清）
  const cc = solid(s, 'caco3'), co2 = mol(s, 'co2')
  if (cc > 0 && co2 > 0) {
    const n = Math.min(cc, co2)
    s.solid.caco3 = cc - n
    s.sol.co2 = co2 - n
    addMol(s, 'ca', n)
    addMol(s, 'hco3', 2 * n)
  }
}

// ---------- 气体 ----------

/** CO₂ 溶进水里 / 从水里逸出；敞口容器里的气体慢慢散到空气里（瓶口套着气球时气体留在瓶里）。 */
function gasExchange(w, it, s, h) {
  const V = volL(s)
  const n = gas(s, 'co2')
  // 液面上 CO₂ 越多，溶得越多（25 ℃、纯 CO₂ 气氛下约 0.033 mol/L）
  const target = 0.033 * V * (n / (n + 2e-4))
  const cur = mol(s, 'co2')
  if (cur < target) {
    const x = Math.min(target - cur, 0.02 * h)
    addMol(s, 'co2', x)
    s.gas.co2 = Math.max(0, n - x)
  } else if (cur > target) {
    const x = Math.min(cur - target, 0.02 * h)
    s.sol.co2 = cur - x
    addGas(s, 'co2', x)
  }
  const sealed = w.items.some((c) => c.host && c.host.id === it.id && c.host.slot === 'mouth' && c.type === 'balloon')
  if (sealed) return
  for (const id in s.gas) {
    const g = gas(s, id)
    if (g > 0) s.gas[id] = g * Math.exp(-h / 8)
  }
}

// ---------- 动力学反应（各组器材登记） ----------

const reactions = []
/**
 * 登记一个慢反应。fn(s, ctx)：s 是容器的 state（用 solution.js 的 addMol / useSolid / gasOut / heat 等改它），
 * ctx = { w, it, T, V, h }（世界、容器、温度 ℃、体积 L、这一步的秒数）。
 */
export function registerReaction(fn) {
  if (typeof fn === 'function' && !reactions.includes(fn)) reactions.push(fn)
}

// ---------- 容器的一步 ----------

/** 试管、锥形瓶不在热学仿真里：它们在酒精灯上受热、平时向环境散热、水开了会蒸发。 */
function vesselHeat(w, it, s, h) {
  const Tamb = fin(w.env.temp, 22)
  const T = fin(s.Tw, Tamb)
  const host = it.host ? itemById(w, it.host.id) : null
  const onFire = !!host && host.type === 'burner' && !!host.state.on
  const m = Math.max(1, massOf(s))
  let Tw = T + ((onFire ? BURNER_W * 0.5 : 0) * h - 0.3 * (T - Tamb) * h) / (m * C_WATER)
  let water = Math.max(0, fin(s.water))
  const Tb = boilPoint(w.env.pressure)
  s.boil = false
  if (water > 0.05 && Tw > Tb) {
    water = Math.max(0, water - ((Tw - Tb) * m * C_WATER) / L_VAP)
    Tw = Tb
    s.boil = true
  }
  s.water = water
  s.Tw = Tw
}

function vessel(w, it, h) {
  const s = solOf(it)
  if (!(s.cap > 0)) s.cap = vessels.get(it.type) ?? 250
  s.water = Math.max(0, fin(s.water)) // 坏数据先收拾干净
  s.Tw = fin(s.Tw, fin(w.env.temp, 22))
  if (it.type !== 'beaker' && it.type !== 'cylinder') vesselHeat(w, it, s, h)
  s.bubbling = 0
  if (!(fin(s.water) > 0.05) && !Object.keys(s.solid).length) {
    s.sol = {}
    s.gas = {}
    s.boil = false
    updateLook(s)
    return
  }
  const T = fin(s.Tw, fin(w.env.temp, 22)), V = volL(s)
  dissolve(s, T, h)
  carbonate(s)
  neutralize(s)
  precipitate(s)
  for (const r of reactions) r(s, { w, it, T, V, h })
  gasExchange(w, it, s, h)
  updateLook(s)
}

// ---------- 器材 ----------

/** 滴管：挂在容器的 drop 卡位上时，里面的液体一滴一滴加进去。 */
function dripDropper(w, it, dt) {
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || it.host.slot !== 'drop' || !isVessel(host)) {
    it.state.dripping = false
    return
  }
  const s = solOf(host)
  const v = Math.min(Math.max(0, fin(it.state.ml)), DROPPER_RATE * dt, room(s))
  if (v > 0) {
    addReagent(s, it.state.reagent, v)
    it.state.ml = fin(it.state.ml) - v
  }
  it.state.dripping = v > 0
}

/** 滴定管：夹在铁架台上，液体滴进正下方的容器。 */
function dripBurette(w, it, dt) {
  const d = it.state
  d.dripping = false
  if (!d.open && !d.drop) return
  const [x, z] = posOf(w, it)
  let below = null, bd = 0.6
  for (const c of w.items) {
    if (!isVessel(c) || c === it) continue
    const [cx, cz] = posOf(w, c)
    const dist = Math.hypot(cx - x, cz - z)
    if (dist < bd) { bd = dist; below = c }
  }
  if (!below) return
  const s = solOf(below)
  const v = Math.min(Math.max(0, fin(d.ml)), (d.open ? BURETTE_RATE : BURETTE_DROP) * dt, room(s))
  if (v > 0) {
    addReagent(s, d.reagent, v)
    d.ml = fin(d.ml) - v
    d.used = fin(d.used) + v
    d.dripping = true
  }
}

/** pH 计：插在容器里，读数慢慢跟上溶液的 pH。 */
function readPh(w, it, dt) {
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || !isVessel(host)) return
  const target = fin(solOf(host).ph, 7)
  const cur = fin(it.state.ph, target)
  it.state.ph = cur + (target - cur) * (1 - Math.exp(-dt / 0.4))
}

/** 温度计插在试管、锥形瓶里：读的是容器里的水温（热学仿真只管烧杯和量筒）。 */
function readTemp(w, it, dt) {
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || (host.type !== 'tube' && host.type !== 'flask')) return
  const target = fin(host.state.Tw, fin(w.env.temp, 22))
  const cur = fin(it.state.T, target)
  it.state.T = cur + (target - cur) * (1 - Math.exp(-dt / 1.5))
}

/** 推进 dt 秒（仿真时间）。 */
export function stepChem(w, dt) {
  if (!(dt > 0)) return
  const n = Math.min(400, Math.max(1, Math.ceil(dt / 0.05))), h = dt / n
  for (let k = 0; k < n; k++) {
    // 器材先加液、读数，再让容器反应（pH 计要读到这一步反应后的 pH）
    for (const it of w.items) {
      if (it.type === 'dropper') dripDropper(w, it, h)
      else if (it.type === 'burette') dripBurette(w, it, h)
      else if (it.type === 'phmeter') readPh(w, it, h)
      else if (it.type === 'thermometer') readTemp(w, it, h)
      else if (solids[it.type]) dropSolid(w, it)
    }
    for (const it of w.items) {
      if (vessels.has(it.type)) vessel(w, it, h)
    }
  }
}
