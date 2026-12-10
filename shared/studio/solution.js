/**
 * 自由实验室 · 溶液模型（化学、生物实验室共用）。
 * 纯数据 + 纯函数，不依赖浏览器。
 *
 * 容器（烧杯、试管、锥形瓶……）的 state 里，除了热学仿真用的 water（水的质量 g）和 Tw（水温 ℃），还有：
 *   sol        { 物种: mol }   溶解在水里的
 *   solid      { 固体: mol }   没溶的固体（药品、沉淀、结晶）
 *   gas        { 气体: mol }   液面上方收集到的气体
 *   indicator  '' | 'pp'（酚酞）| 'litmus'（石蕊）| 'universal'（广谱指示剂）
 *   ph         算出来的 pH
 *   color      溶液颜色（#rrggbb），外观直接用
 *   bubbling   这一步里冒出的气体（mol），外观画气泡用
 *   turbid     浑浊程度 0~1（悬浮的沉淀），外观画浑浊用
 *   cap        容器容量 mL
 *
 * 约定：质量 g，体积 mL（密度按 1 g/mL 算），物质的量 mol，温度 ℃。
 * 仿真核心（chem.js）每一步按这个顺序处理：器材加液 → 固体溶解/结晶 → 酸碱与碳酸平衡 → 沉淀 → 登记的动力学反应 → 外观。
 */
import { clamp, fin, itemById } from './core.js'

export const C_WATER = 4.186 // J/(g·℃)
export const H_NEUTRAL = 57300 // 中和热 J/mol
export const R_GAS = 8.314 // J/(mol·K)

/** 摩尔质量 g/mol：溶解的物种、固体、气体。 */
export const M = {
  // 离子
  h: 1.008, oh: 17.01, na: 22.99, k: 39.1, cl: 35.45, ca: 40.08, mg: 24.31, zn: 65.38, fe2: 55.85, fe3: 55.85, cu: 63.55,
  ag: 107.87, ba: 137.33, so4: 96.06, no3: 62.0, co3: 60.0, hco3: 61.0, zno2: 97.39, nh4: 18.04, mnO4: 118.94, cr2o7: 215.99, i: 126.9,
  // 分子
  co2: 44.0, h2o2: 34.0, o2: 32.0, h2: 2.016, n2: 28.0, cl2: 70.9, nh3: 17.03, i2: 253.8, starch: 162.14, maltose: 342.3, glucose: 180.16,
  sucrose: 342.3, ethanol: 46.07, starchI2: 416.0, yeast: 1000, catalase: 1000, amylase: 1000,
  // 固体
  caco3: 100.09, cuoh2: 97.56, cuo: 79.55, feoh2: 89.86, feoh3: 106.87, znoh2: 99.4, agcl: 143.32, baso4: 233.39,
  kno3: 101.1, nacl: 58.44, kcl: 74.55, cuso4: 159.61, zn: 65.38, fe: 55.85, cu: 63.55, mg: 24.31, mnO2: 86.94, s: 32.06,
}

/** 溶液里带颜色的物种：[r, g, b, 半饱和浓度 mol/L]（浓度到半饱和时，颜色盖住一半）。 */
const TINT = {
  cu: [63, 143, 232, 0.08], fe2: [207, 232, 200, 0.2], fe3: [232, 200, 79, 0.05], mnO4: [142, 60, 196, 0.004], cr2o7: [240, 138, 36, 0.02],
  i2: [181, 101, 29, 0.005], starchI2: [31, 42, 92, 0.0015], co: [240, 120, 170, 0.05], ni: [120, 200, 140, 0.1],
}
/** 固体的颜色（沉淀层、结晶用）。 */
export const SOLID_COLOR = {
  caco3: '#F4F1EA', cuoh2: '#3F8FE0', cuo: '#26252B', feoh2: '#DDE8D4', feoh3: '#B5651D', znoh2: '#F4F1EA', agcl: '#F4F1EA', baso4: '#F4F1EA',
  kno3: '#F4F8FF', nacl: '#F4F8FF', zn: '#9AA3B5', fe: '#6B6874', cu: '#C97B4A', mg: '#C9CED6', mnO2: '#26252B', s: '#F2D21F',
}
/** 会让液体变浑浊的固体（细小的沉淀）；大颗的药品沉底，不算浑浊。 */
const CLOUDY = new Set(['caco3', 'cuoh2', 'feoh2', 'feoh3', 'znoh2', 'agcl', 'baso4', 's'])

const WATER_RGB = [140, 203, 242]
const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('')
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
function ramp(stops, x) {
  if (x <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [x0, c0] = stops[i - 1], [x1, c1] = stops[i]
      return hex(...mix(rgb(c0), rgb(c1), (x - x0) / (x1 - x0)))
    }
  }
  return stops[stops.length - 1][1]
}

// 指示剂的颜色随 pH 变化：酚酞 8.2 以下无色，石蕊 5~8 之间由红变蓝，广谱指示剂是彩虹色
const PP = [[8.2, '#F4F8FF'], [9.2, '#F7A8D0'], [10.5, '#F0569B'], [14, '#D62F7C']]
const LITMUS = [[4.5, '#E2392B'], [5.5, '#C060C8'], [7.5, '#8E6BD6'], [8.5, '#3F6BE0'], [14, '#2F5BEA']]
const UNIVERSAL = [[0, '#E2392B'], [2, '#F0623A'], [4, '#F5A623'], [5, '#F2D21F'], [6, '#B8D43A'], [7, '#3FAE5A'], [8, '#2FA58C'], [10, '#2F7FE0'], [12, '#5B4FD6'], [14, '#7B3FC4']]

/** 指示剂给溶液染上的颜色和深浅（没有指示剂或还没变色时返回 null）。 */
export function indicatorTint(s) {
  const ph = fin(s.ph, 7)
  if (s.indicator === 'pp') return ph > 8.2 ? { color: ramp(PP, ph), k: clamp((ph - 8.2) / 0.8, 0.15, 1) * 0.9 } : null
  if (s.indicator === 'litmus') return { color: ramp(LITMUS, ph), k: 0.8 }
  if (s.indicator === 'universal') return { color: ramp(UNIVERSAL, ph), k: 0.8 }
  return null
}

/** 一份空的溶液状态。cap 是容器容量 mL。 */
export function newSol(cap = 250) {
  return { sol: {}, solid: {}, gas: {}, indicator: '', ph: 7, color: '#8CCBF2', bubbling: 0, turbid: 0, cap }
}

/** 容器 state 里补上溶液字段（旧的、没有这些字段的 state 也能用）。返回容器的 state。 */
export function solOf(it) {
  const s = it.state
  if (!s.sol || typeof s.sol !== 'object') s.sol = {}
  if (!s.solid || typeof s.solid !== 'object') s.solid = {}
  if (!s.gas || typeof s.gas !== 'object') s.gas = {}
  if (typeof s.indicator !== 'string') s.indicator = ''
  if (!(s.cap > 0)) s.cap = 250
  return s
}

/** 容器里液体的体积（L）。 */
export const volL = (s) => Math.max(1e-6, Math.max(0, fin(s.water)) / 1000)
/** 某种溶解物种的物质的量（mol）。 */
export const mol = (s, sp) => Math.max(0, fin(s.sol[sp]))
/** 某种固体的物质的量（mol）。 */
export const solid = (s, id) => Math.max(0, fin(s.solid[id]))
/** 某种气体的物质的量（mol）。 */
export const gas = (s, id) => Math.max(0, fin(s.gas[id]))
/** 容器里还能再装多少毫升液体。 */
export const room = (s) => Math.max(0, fin(s.cap, 250) - Math.max(0, fin(s.water)))

export function addMol(s, sp, n) {
  if (!(n > 0)) return
  s.sol[sp] = mol(s, sp) + n
}
export function addSolid(s, id, n) {
  if (!(n > 0)) return
  s.solid[id] = solid(s, id) + n
}
export function addGas(s, id, n) {
  if (!(n > 0)) return
  s.gas[id] = gas(s, id) + n
}
/** 反应放出气体：进液面上方，同时记下冒泡量（外观用）。 */
export function gasOut(s, id, n, h) {
  if (!(n > 0)) return
  addGas(s, id, n)
  s.bubbling = fin(s.bubbling) + n / Math.max(h, 1e-6)
}
/** 消耗掉一些溶解物种（不会减到负数），返回实际消耗的量。 */
export function useMol(s, sp, n) {
  const have = mol(s, sp), k = Math.min(have, Math.max(0, n))
  s.sol[sp] = have - k
  return k
}
/** 消耗掉一些固体，返回实际消耗的量。 */
export function useSolid(s, id, n) {
  const have = solid(s, id), k = Math.min(have, Math.max(0, n))
  s.solid[id] = have - k
  return k
}

/** 容器里所有东西的总质量 g（算热容用）。 */
export function massOf(s) {
  let m = Math.max(0, fin(s.water))
  for (const k in s.sol) m += Math.max(0, fin(s.sol[k])) * (M[k] ?? 0)
  for (const k in s.solid) m += Math.max(0, fin(s.solid[k])) * (M[k] ?? 0)
  return m
}
/** 给容器加热 Q 焦耳（放热反应为正）：温度按水的比热容算。 */
export function heat(s, J) {
  if (!(J > 0)) return
  s.Tw = fin(s.Tw, 22) + J / (Math.max(1, massOf(s)) * C_WATER)
}

/** 酸碱中和：H+ + OH- → H2O，瞬时完成并放出中和热。返回中和掉的物质的量。 */
export function neutralize(s) {
  const n = Math.min(mol(s, 'h'), mol(s, 'oh'))
  if (n > 0) {
    s.sol.h = mol(s, 'h') - n
    s.sol.oh = mol(s, 'oh') - n
    heat(s, n * H_NEUTRAL)
  }
  return n
}

/** 由 H+、OH- 的量算 pH（强酸强碱模型；水很少时按中性算）。 */
export function phOf(s) {
  if (!(fin(s.water) > 0.5)) return 7
  const net = mol(s, 'h') - mol(s, 'oh')
  if (Math.abs(net) < 1e-12) return 7
  const c = Math.abs(net) / volL(s)
  return clamp(net > 0 ? -Math.log10(c) : 14 + Math.log10(c), 0, 14)
}

/** 溶液的颜色：有色的离子、指示剂、浑浊的沉淀都会影响它。 */
export function liquidColor(s) {
  let c = WATER_RGB
  const V = volL(s)
  for (const sp in s.sol) {
    const t = TINT[sp]
    if (!t) continue
    const k = 1 - Math.exp(-mol(s, sp) / V / t[3])
    if (k > 0.01) c = mix(c, t, k)
  }
  const ind = indicatorTint(s)
  if (ind) c = mix(c, rgb(ind.color), ind.k)
  const cloudy = turbidity(s)
  if (cloudy > 0.01) c = mix(c, [244, 241, 234], cloudy * 0.7)
  return hex(...c)
}

/** 浑浊程度 0~1：悬浮的沉淀越多、水越少越浑。 */
export function turbidity(s) {
  let n = 0
  for (const id in s.solid) if (CLOUDY.has(id)) n += solid(s, id)
  if (n <= 0) return 0
  return clamp(1 - Math.exp(-n / (volL(s) * 0.004)), 0, 1)
}

/** 算好 pH、颜色、浑浊度（每一步最后调用）。 */
export function updateLook(s) {
  s.ph = phOf(s)
  s.color = liquidColor(s)
  s.turbid = turbidity(s)
}

/** 溶解的物种列表（给读数面板用）：[[中文名, mol], ...]，多的在前。 */
export function soluteList(s) {
  const NAME = SOLUTE_NAME
  return Object.keys(s.sol)
    .filter((k) => mol(s, k) > 1e-9)
    .sort((a, b) => mol(s, b) - mol(s, a))
    .map((k) => [NAME[k] ?? k, mol(s, k)])
}
/** 固体列表：[[中文名, mol], ...]。 */
export function solidList(s) {
  return Object.keys(s.solid)
    .filter((k) => solid(s, k) > 1e-9)
    .sort((a, b) => solid(s, b) - solid(s, a))
    .map((k) => [SOLID_NAME[k] ?? k, solid(s, k)])
}
/** 气体列表：[[中文名, mol], ...]。 */
export function gasList(s) {
  return Object.keys(s.gas)
    .filter((k) => gas(s, k) > 1e-9)
    .sort((a, b) => gas(s, b) - gas(s, a))
    .map((k) => [GAS_NAME[k] ?? k, gas(s, k)])
}
export const SOLUTE_NAME = {
  h: 'H⁺', oh: 'OH⁻', na: 'Na⁺', k: 'K⁺', cl: 'Cl⁻', ca: 'Ca²⁺', mg: 'Mg²⁺', zn: 'Zn²⁺', fe2: 'Fe²⁺', fe3: 'Fe³⁺', cu: 'Cu²⁺',
  ag: 'Ag⁺', ba: 'Ba²⁺', so4: 'SO₄²⁻', no3: 'NO₃⁻', co3: 'CO₃²⁻', hco3: 'HCO₃⁻', zno2: 'ZnO₂²⁻', nh4: 'NH₄⁺', i: 'I⁻',
  co2: 'CO₂', h2o2: 'H₂O₂', i2: 'I₂', starch: '淀粉', maltose: '麦芽糖', glucose: '葡萄糖', sucrose: '蔗糖', ethanol: '乙醇', starchI2: '碘-淀粉', yeast: '酵母菌',
}
export const SOLID_NAME = {
  caco3: '碳酸钙', cuoh2: '氢氧化铜', cuo: '氧化铜', feoh2: '氢氧化亚铁', feoh3: '氢氧化铁', znoh2: '氢氧化锌', agcl: '氯化银', baso4: '硫酸钡',
  kno3: '硝酸钾', nacl: '氯化钠', kcl: '氯化钾', cuso4: '硫酸铜', zn: '锌', fe: '铁', cu: '铜', mg: '镁', mnO2: '二氧化锰', s: '硫',
}
export const GAS_NAME = { h2: '氢气', co2: '二氧化碳', o2: '氧气', n2: '氮气', cl2: '氯气', nh3: '氨气' }

// ---------- 试剂（滴管、滴定管里装的液体） ----------

const reagents = {}
/**
 * 登记一种试剂。def：{ name, perMl: { 物种: mol }, indicator?, density? }
 * 例如 1 mol/L 的盐酸：perMl = { h: 1e-3, cl: 1e-3 }。
 */
export function registerReagent(id, def) {
  reagents[id] = def
}
export const REAGENTS = reagents
export const reagentName = (id) => reagents[id]?.name ?? id
/** 往容器里加 v 毫升试剂。 */
export function addReagent(s, id, v) {
  const r = reagents[id]
  if (!r || !(v > 0)) return
  for (const sp in r.perMl) addMol(s, sp, r.perMl[sp] * v)
  if (r.indicator) s.indicator = r.indicator
  s.water = Math.max(0, fin(s.water)) + v * (r.density ?? 1)
}

// ---------- 容器之间倒液体 ----------

/** 从 src 倒 v 毫升到 dst：水和溶解物按比例过去，固体留在原处（倾倒时沉淀不跟着走）。 */
export function transfer(dst, src, v) {
  const have = Math.max(0, fin(src.water))
  const k = have > 0 ? clamp(v, 0, Math.min(have, room(dst))) / have : 0
  if (k <= 0) return 0
  for (const sp in src.sol) {
    const n = mol(src, sp) * k
    src.sol[sp] = mol(src, sp) - n
    addMol(dst, sp, n)
  }
  src.water = have * (1 - k)
  dst.water = Math.max(0, fin(dst.water)) + have * k
  if (src.indicator && k > 0.5) dst.indicator = src.indicator
  return have * k
}

// ---------- 位置（仿真里有几处要靠位置判断「谁在谁下面 / 旁边」） ----------

const slotXZ = {}
/** 登记某个卡位相对宿主的水平偏移 [dx, dz]（器材外观里的卡位坐标要和这里一致）。 */
export function registerSlotOffset(hostType, slot, xz) {
  slotXZ[`${hostType}:${slot}`] = xz
}
/** 这件器材在台面上的水平位置 [x, z]（挂在别的器材上时跟着宿主走）。 */
export function posOf(w, it) {
  if (!it.host) return [fin(it.x), fin(it.z)]
  const host = itemById(w, it.host.id)
  const off = host ? slotXZ[`${host.type}:${it.host.slot}`] : null
  if (!host || !off) return [fin(it.x), fin(it.z)]
  const [hx, hz] = posOf(w, host)
  return [hx + off[0], hz + off[1]]
}

// ---------- 动力学反应的公共工具 ----------

/** 速率常数随温度变化：k25 是 25 ℃ 时的值，Ea 是活化能 J/mol。 */
export function kT(k25, Ea, T) {
  return k25 * Math.exp((-Ea / R_GAS) * (1 / (fin(T, 25) + 273.15) - 1 / 298.15))
}
