/**
 * 自由实验室 · 酶的活性与酵母菌呼吸。
 * 化学内核（chem.js / solution.js）已经管好了容器、滴管和外观，这里只往上面登记试剂和反应：
 *   唾液淀粉酶催化淀粉水解、过氧化氢酶（来自酵母菌液）分解过氧化氢、酵母菌无氧呼吸、碘液检验淀粉，
 *   以及套在锥形瓶口的气球——瓶里的气体不逸散（内核认得瓶口上的气球），这里把它搬进气球的体积里。
 * 纯函数，不依赖浏览器：每一步直接改容器的 state；坏数值一律用 fin / clamp 兜住，不抛异常。
 * 约定：质量 g，体积 mL，物质的量 mol，温度 ℃，时间 s。
 */
import { childrenOf, clamp, fin } from './core.js'
import { R_GAS, addMol, gas, gasOut, heat, mol, phOf, registerReagent, registerReaction, useMol } from './chem.js'

/** 气球最多能吹到多少毫升。 */
export const BALLOON_MAX = 500

/* ------------------------------------------------------------------ 试剂（生物实验室的滴管里装的） */

registerReagent('water', { name: '蒸馏水', perMl: {} })
registerReagent('starch', { name: '淀粉溶液', perMl: { starch: 0.01 / 162.14 } }) // 每毫升含 0.01 g 淀粉
registerReagent('iodine', { name: '碘液', perMl: { i2: 1e-4, i: 4e-4 } })
registerReagent('amylase', { name: '唾液淀粉酶', perMl: { amylase: 1e-6 } })
registerReagent('h2o2', { name: '过氧化氢溶液', perMl: { h2o2: 0.003 } })
registerReagent('yeast', { name: '酵母菌液', perMl: { yeast: 0.01 } })
registerReagent('glucose', { name: '葡萄糖溶液', perMl: { glucose: 0.005 } })
registerReagent('sucrose', { name: '蔗糖溶液', perMl: { sucrose: 0.005 } })
registerReagent('nahco3', { name: '碳酸氢钠溶液', perMl: { na: 5e-4, hco3: 5e-4 } })

/** 生物实验室的滴管里可以装的试剂（器材外观上的按钮按这个顺序列）。 */
export const BIO_REAGENT_IDS = ['water', 'starch', 'amylase', 'iodine', 'h2o2', 'yeast', 'glucose', 'sucrose', 'nahco3']

/* ------------------------------------------------------------------ 温度和 pH 对酶活性的影响 */

// 每种酶：最适温度 T0（低温、高温两侧各自的衰减宽度）、最适 pH0、转换数 kcat（每摩尔酶每秒转化的底物）、米氏常数 Km（mol/L）
const AMYLASE = { T0: 37, wLow: 16, wHigh: 12, pH0: 6.8, wPh: 1.6, kcat: 8, Km: 0.005 }
const CATALASE = { T0: 37, wLow: 16, wHigh: 12, pH0: 6.8, wPh: 1.6, kcat: 0.006, Km: 0.02 } // 酶来自酵母菌液
const YEAST = { T0: 32, wLow: 14, wHigh: 11, pH0: 5.5, wPh: 2.2, kcat: 0.003, Km: 0.02 }
// 高温变性：超过 Td 之后每秒失活的比例 = k·(T − Td)²（不可逆）
const ENZYME_DENATURE = { Td: 50, k: 0.004 } // 55 ℃ 半衰期约 7 s，60 ℃ 约 1.7 s，65 ℃ 不到 1 s
const YEAST_DENATURE = { Td: 48, k: 0.006 } // 55 ℃ 约 2.4 s，60 ℃ 不到 1 s
// 放热：按真实反应热的四分之一计入，免得试管里的酵母菌被自己放出的热烫死
const H2O2_HEAT = 98000 / 4 // J/mol H₂O₂
const FERMENT_HEAT = 74000 / 4 // J/mol 葡萄糖
const IODINE_K = 2000 // L/(mol·s)：碘和淀粉结合得很快

/** 温度因子：最适温度处为 1，低温、高温两侧都按高斯型衰减。 */
function tempFactor(T, e) {
  const d = fin(T, e.T0) - e.T0
  const k = d < 0 ? d / e.wLow : d / e.wHigh
  return Math.exp(-k * k)
}

/** pH 因子：最适 pH 处为 1，偏酸偏碱都下降。 */
function phFactor(s, e) {
  const k = (clamp(phOf(s), 0, 14) - e.pH0) / e.wPh
  return Math.exp(-k * k)
}

/** 读一种溶解物种的量（mol），顺手把 state 里的坏值（NaN、Infinity、负数、字符串）改写成 0。 */
function clean(s, sp) {
  const n = mol(s, sp)
  if (s.sol[sp] !== n) s.sol[sp] = n
  return n
}

/** 酶促反应的速率（mol/s）：kcat·n(酶)·[底物]/(Km + [底物])·f(温度)·f(pH)。 */
function enzymeRate(s, ctx, e, enzyme, substrate) {
  const nE = clean(s, enzyme), nS = clean(s, substrate)
  if (nE <= 0 || nS <= 0) return 0
  const f = tempFactor(ctx.T, e) * phFactor(s, e)
  if (f < 1e-9) return 0
  const cS = nS / Math.max(fin(ctx.V, 1e-6), 1e-6)
  return e.kcat * nE * (cS / (e.Km + cS)) * f
}

const stateOf = (it) => (it.state && typeof it.state === 'object' ? it.state : (it.state = {}))

/* ------------------------------------------------------------------ 反应 */

/** 高温失活：酶和酵母菌的量随时间减少（不可逆，降温也回不来）。 */
function heatInactivation(s, ctx) {
  if (!s || !s.sol) return
  const h = Math.max(0, fin(ctx.h))
  for (const [sp, d] of [['amylase', ENZYME_DENATURE], ['yeast', YEAST_DENATURE]]) {
    const n = clean(s, sp)
    if (n <= 0 || !(ctx.T > d.Td)) continue
    useMol(s, sp, n * (1 - Math.exp(-d.k * (ctx.T - d.Td) * (ctx.T - d.Td) * h)))
  }
}

/** 唾液淀粉酶催化淀粉水解：2 个葡萄糖单元 → 1 个麦芽糖。 */
function amylaseStarch(s, ctx) {
  if (!s || !s.sol) return
  const x = Math.min(mol(s, 'starch'), enzymeRate(s, ctx, AMYLASE, 'amylase', 'starch') * Math.max(0, fin(ctx.h)))
  if (x <= 0) return
  useMol(s, 'starch', x)
  addMol(s, 'maltose', x / 2)
}

/** 过氧化氢酶（酵母菌液里带来的）催化 2 H₂O₂ → 2 H₂O + O₂↑。 */
function catalaseH2O2(s, ctx) {
  if (!s || !s.sol) return
  const x = Math.min(mol(s, 'h2o2'), enzymeRate(s, ctx, CATALASE, 'yeast', 'h2o2') * Math.max(0, fin(ctx.h)))
  if (x <= 0) return
  useMol(s, 'h2o2', x)
  gasOut(s, 'o2', x / 2, ctx.h)
  heat(s, x * H2O2_HEAT)
}

/** 酵母菌无氧呼吸：葡萄糖（或蔗糖）→ 2 乙醇 + 2 CO₂↑。 */
function yeastFerment(s, ctx) {
  if (!s || !s.sol) return
  for (const sp of ['glucose', 'sucrose']) {
    const x = Math.min(mol(s, sp), enzymeRate(s, ctx, YEAST, 'yeast', sp) * Math.max(0, fin(ctx.h)))
    if (x <= 0) continue
    useMol(s, sp, x)
    addMol(s, 'ethanol', 2 * x)
    gasOut(s, 'co2', 2 * x, ctx.h)
    heat(s, x * FERMENT_HEAT)
  }
}

/** 碘液检验淀粉：I₂ + 淀粉 → 碘-淀粉（蓝黑色，颜色由内核的 liquidColor 算）。 */
function iodineStarch(s, ctx) {
  if (!s || !s.sol) return
  const n1 = clean(s, 'i2'), n2 = clean(s, 'starch')
  if (n1 <= 0 || n2 <= 0) return
  const lim = Math.min(n1, n2)
  // 二级反应；一步里最多结合掉限量试剂的一半，步长再大也不会算爆
  const x = Math.min(lim, ((IODINE_K * n1 * n2) / Math.max(fin(ctx.V, 1e-6), 1e-6)) * Math.max(0, fin(ctx.h)), 0.5 * lim)
  if (x <= 0) return
  useMol(s, 'i2', x)
  useMol(s, 'starch', x)
  addMol(s, 'starchI2', x)
}

/**
 * 气球：套在容器口上时，瓶里的气体不逸散（内核已经认得瓶口上的气球），全部搬进气球的体积里。
 * 登记在最后——这一步里其它反应放出的气体也要进气球。
 */
function balloonCollect(s, ctx) {
  if (!s || !s.gas) return
  const w = ctx.w
  if (!w || !Array.isArray(w.items)) return
  const b = childrenOf(w, ctx.it.id).find((c) => c.type === 'balloon' && c.host && c.host.slot === 'mouth')
  if (!b) return
  let n = 0
  for (const id in s.gas) {
    n += gas(s, id)
    s.gas[id] = 0
  }
  if (n <= 0) return
  // 理想气体：n mol 在瓶内温度、大气压下占多少毫升（室温下 1 mol 约 24 L）
  const Vm = ((R_GAS * (fin(ctx.T, 25) + 273.15)) / clamp(fin(w.env && w.env.pressure, 101.3), 30, 130)) * 1000
  const bs = stateOf(b)
  bs.vol = clamp(fin(bs.vol) + n * Vm, 0, BALLOON_MAX)
}

registerReaction(heatInactivation)
registerReaction(amylaseStarch)
registerReaction(catalaseH2O2)
registerReaction(yeastFerment)
registerReaction(iodineStarch)
registerReaction(balloonCollect)

/** 推进 dt 秒（仿真时间）。反应都挂在化学内核上，这里只收拾气球的数值。 */
export function stepBioEnzyme(w, dt) {
  if (!(dt > 0) || !Number.isFinite(dt) || !w || !Array.isArray(w.items)) return
  for (const it of w.items) {
    if (it.type !== 'balloon') continue
    stateOf(it).vol = clamp(fin(it.state.vol), 0, BALLOON_MAX)
  }
}
