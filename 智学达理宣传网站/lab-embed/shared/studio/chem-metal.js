/**
 * 自由实验室 · 化学反应与药品：固体药品、气体检验（木条）、导气管，以及登记进化学内核的慢反应。
 * 纯函数，不依赖浏览器。内核（chem.js）处理容器时，登记的反应在「沉淀」之后、「气体交换」之前被调用，
 * ctx = { w, it, T, V, h }；木条和导气管在 stepChemMetal 里按自己的小步长推进。
 *
 * 反应（速率都随温度变化，反应物用 useSolid / useMol 消耗，不会减成负数）：
 *   锌 + 2H⁺ → Zn²⁺ + H₂↑          铁 + 2H⁺ → Fe²⁺ + H₂↑（比锌慢）        铜和稀盐酸不反应
 *   碳酸钙 + 2H⁺ → Ca²⁺ + CO₂↑ + H₂O
 *   铁 + Cu²⁺ → Fe²⁺ + Cu          锌 + Cu²⁺ → Zn²⁺ + Cu
 *   氢氧化铜 →(80 ℃ 以上) CuO + H₂O
 */
import { clamp, fin, itemById } from './core.js'
import {
  R_GAS, addGas, addMol, addSolid, gas, gasOut, heat, isVessel, kT, mol, posOf, registerReaction, registerSlotOffset, registerSolid, solid, solOf,
  useMol, useSolid, volL,
} from './chem.js'

// ---------- 固体药品：挂到容器的「加入固体」卡位上就倒进去 ----------

/** 固体药品：type → { id: 进容器后的名字, per: 每份的物质的量 mol }。 */
export const SOLID_DEFS = {
  zinc: { id: 'zn', per: 0.0076 }, // 0.5 g 锌粒
  iron: { id: 'fe', per: 0.0089 }, // 0.5 g 铁钉
  copper: { id: 'cu', per: 0.0079 }, // 0.5 g 铜片
  marble: { id: 'caco3', per: 0.005 }, // 0.5 g 大理石
  kno3: { id: 'kno3', per: 0.0495 }, // 5 g 硝酸钾
  nacl: { id: 'nacl', per: 0.0855 }, // 5 g 氯化钠
}
for (const type in SOLID_DEFS) registerSolid(type, { ...SOLID_DEFS[type] })

// 容器口的卡位（和 chem.tsx 里烧杯、试管外观的卡位坐标一致）：挂在口上的器材靠它换算位置
registerSlotOffset('tube', 'mouth', [0.05, 0])
registerSlotOffset('beaker', 'mouth', [0.3, 0])

// ---------- 动力学反应 ----------

/** 固体越多反应越快，快用完时慢下来（0~1）。 */
const surface = (n) => n / (n + 5e-4)

/** 金属 + 2H⁺ → 金属离子 + H₂↑：[金属, 生成的离子, 25 ℃ 的速率常数, 活化能 J/mol, 反应热 J/mol]。速率常数乘以 H⁺ 浓度（mol/L）就是每秒反应的物质的量。 */
const METAL_ACID = [
  ['zn', 'zn', 8e-5, 45000, 153900],
  ['fe', 'fe2', 2e-5, 50000, 89100],
]
function metalAcid(s, { T, V, h }) {
  for (const [metal, ion, k25, Ea, dH] of METAL_ACID) {
    const n = solid(s, metal), cH = mol(s, 'h') / V
    if (!(n > 0) || !(cH > 0)) continue
    const rate = kT(k25, Ea, T) * cH * surface(n)
    const a = useSolid(s, metal, Math.min(rate * h, n, mol(s, 'h') / 2))
    if (!(a > 0)) continue
    useMol(s, 'h', 2 * a)
    addMol(s, ion, a)
    gasOut(s, 'h2', a, h)
    heat(s, a * dH)
  }
}

/**
 * 大理石和盐酸反应过的容器（s.co2keep）：只要还有固体碳酸钙，CO₂ 就先收进 s.co2held，等内核这一步走完再放回气相。
 * 内核里「碳酸钙 + CO₂ → 碳酸氢钙」是瞬时完成的：大理石和盐酸放出的 CO₂ 一溶进水里就会被它吃掉（变成碳酸氢根），
 * 气体攒不起来，大理石也会转眼溶光。收起来之后，大理石和盐酸的反应只由下面这个动力学反应决定；
 * 澄清石灰水那类只有沉淀、没有大理石的容器不受影响。
 */
function holdCO2(s) {
  const n = gas(s, 'co2') + useMol(s, 'co2', mol(s, 'co2'))
  s.gas.co2 = 0
  if (n > 0) s.co2held = fin(s.co2held) + n
}
/** 敞口容器里的气体散到空气里的快慢（秒）：和内核的气体交换用同一个数。 */
const GAS_LOSS = 8
/** 把收起来的 CO₂ 放回气相；这样的容器不归内核的气体交换管，这里按同样的速度让它散到空气里。 */
function releaseCO2(s, h) {
  const n = fin(s.co2held)
  if (n > 0) addGas(s, 'co2', n)
  s.co2held = 0
  if (s.co2keep && solid(s, 'caco3') > 0) s.gas.co2 = gas(s, 'co2') * Math.exp(-h / GAS_LOSS)
}
/** 把容器里坏掉的数值收拾干净：不是有限数的按 0 算，负数归零。 */
function scrub(s) {
  for (const k in s.sol) s.sol[k] = mol(s, k)
  for (const k in s.solid) s.solid[k] = solid(s, k)
  for (const k in s.gas) s.gas[k] = gas(s, k)
}

/** 碳酸钙 + 2H⁺ → Ca²⁺ + CO₂↑ + H₂O。 */
function carbonateAcid(s, { T, V, h }) {
  const n = solid(s, 'caco3')
  if (!(n > 0)) {
    s.co2keep = false
    return
  }
  const cH = mol(s, 'h') / V
  if (cH > 0) {
    const rate = kT(2.5e-4, 30000, T) * cH * surface(n)
    const a = useSolid(s, 'caco3', Math.min(rate * h, n, mol(s, 'h') / 2))
    if (a > 0) {
      useMol(s, 'h', 2 * a)
      addMol(s, 'ca', a)
      gasOut(s, 'co2', a, h)
      heat(s, a * 15200)
      s.co2keep = true
    }
  }
  if (s.co2keep) holdCO2(s)
}

/** 金属置换铜：金属 + Cu²⁺ → 金属离子 + Cu。[金属, 生成的离子, 速率常数, 活化能, 反应热]。 */
const METAL_CU = [
  ['fe', 'fe2', 2e-4, 40000, 153900],
  ['zn', 'zn', 6e-4, 35000, 218700],
]
function displacement(s, { T, V, h }) {
  for (const [metal, ion, k25, Ea, dH] of METAL_CU) {
    const n = solid(s, metal), cu = mol(s, 'cu')
    if (!(n > 0) || !(cu > 0)) continue
    const rate = kT(k25, Ea, T) * (cu / V) * surface(n)
    const a = useSolid(s, metal, Math.min(rate * h, n, cu))
    if (!(a > 0)) continue
    useMol(s, 'cu', a)
    addMol(s, ion, a)
    addSolid(s, 'cu', a)
    heat(s, a * dH)
  }
}

/** 氢氧化铜受热分解：Cu(OH)₂ → CuO（黑色）+ H₂O，80 ℃ 以上开始，越热越快。 */
const CUOH2_T = 80
function cuoh2Heat(s, { T, h }) {
  const n = solid(s, 'cuoh2')
  if (!(n > 0) || !(T > CUOH2_T)) return
  const a = useSolid(s, 'cuoh2', n * (1 - Math.exp(-0.01 * (T - CUOH2_T) * h)))
  addSolid(s, 'cuo', a)
  s.water = Math.max(0, fin(s.water)) + a * 18.0
}

registerReaction(metalAcid)
registerReaction(carbonateAcid)
registerReaction(displacement)
registerReaction(cuoh2Heat)

// ---------- 木条：气体检验 ----------

/** 氢气达到多少（mol）才爆鸣；二氧化碳达到多少（mol）木条熄灭。 */
const POP_MIN = 1e-5
const CO2_MIN = 2e-5
/** 爆鸣 / 熄灭在标签上显示多久（秒）。 */
const SHOW_TIME = 2.5

/** 容器气相里空气带来的氧气（mol）：气相体积 × 21%。 */
function airOxygen(w, s) {
  const head = Math.max(0, fin(s.cap, 250) - Math.max(0, fin(s.water))) / 1000 // L
  const T = clamp(fin(s.Tw, fin(w.env.temp, 22)), -20, 120) + 273.15
  return (0.21 * clamp(fin(w.env.pressure, 101.3), 30, 200) * head) / (R_GAS * T)
}
/** 消耗掉一些气体（不会减到负数），返回实际消耗的量。 */
function useGas(s, id, n) {
  const have = gas(s, id), k = Math.min(have, Math.max(0, fin(n)))
  s.gas[id] = have - k
  return k
}

/** 燃着的木条伸到容器口：氢气 → 爆鸣；二氧化碳 → 熄灭；氧气多 → 烧得更旺（状态不变）。 */
function testGas(w, it, h) {
  const st = it.state
  st.pop = fin(st.pop)
  st.popT = Math.max(0, fin(st.popT) - h)
  st.outT = Math.max(0, fin(st.outT) - h)
  st.rich = false
  if (!st.lit) return
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || it.host.slot !== 'mouth' || !isVessel(host)) return
  const s = solOf(host)
  const air = airOxygen(w, s)
  if (gas(s, 'o2') < air) addGas(s, 'o2', air - gas(s, 'o2')) // 管口敞开着：气相里有空气里的氧气
  st.rich = gas(s, 'o2') > air * 1.5
  if (gas(s, 'h2') >= POP_MIN) {
    // 爆鸣：2H₂ + O₂ → 2H₂O，氢气和氧气一起消耗掉；木条被震灭
    const a = useGas(s, 'h2', Math.min(gas(s, 'h2'), 2 * gas(s, 'o2')))
    useGas(s, 'o2', a / 2)
    if (a > 0) {
      st.pop = fin(st.pop) + 1
      st.popT = SHOW_TIME
      st.lit = false
    }
  } else if (gas(s, 'co2') >= CO2_MIN) {
    st.lit = false
    st.outT = SHOW_TIME
  }
}

// ---------- 导气管：把产气容器里的气体引到另一头 ----------

/** 导气管水平段的长度（世界单位）：管口离另一头 2 格（约 20 cm）。 */
export const DELIVERY_LEN = 2
/** 另一头离容器多远以内算接上了。 */
const DELIVERY_REACH = 0.8
/** 气体沿导管流走的快慢（每秒流走的比例）：比气体自己从敞口散掉快得多。 */
const DELIVERY_RATE = 4
/** 常压下 CO₂ 在水里的溶解度（mol/L），和内核的气体交换用同一个数。 */
const CO2_SOL = 0.033

function deliver(w, it, h) {
  const st = it.state
  st.flow = 0
  const host = it.host ? itemById(w, it.host.id) : null
  if (!host || it.host.slot !== 'mouth' || !isVessel(host)) {
    st.to = 0
    return
  }
  const src = solOf(host)
  // 另一头的位置：管口的位置加上自己的朝向（it.rot）决定的水平段
  const [x, z] = posOf(w, it)
  const rot = fin(it.rot)
  const ox = x + DELIVERY_LEN * Math.cos(rot), oz = z - DELIVERY_LEN * Math.sin(rot)
  let dst = null, best = DELIVERY_REACH
  for (const c of w.items) {
    if (!isVessel(c) || c === host) continue
    const [cx, cz] = posOf(w, c)
    const d = Math.hypot(cx - ox, cz - oz)
    if (d < best) {
      best = d
      dst = c
    }
  }
  st.to = dst ? dst.id : 0
  const k = 1 - Math.exp(-DELIVERY_RATE * h)
  let moved = 0, bubbled = 0
  for (const id in src.gas) {
    const n = gas(src, id)
    if (!(n > 0)) continue
    const out = n * k
    src.gas[id] = n - out
    moved += out
    if (!dst) continue // 另一头没对着容器：气体直接散到空气里
    const d = solOf(dst)
    if (id !== 'co2' || (d.co2keep && solid(d, 'caco3') > 0)) {
      addGas(d, id, out) // 其它气体进那头的气相；那头有大理石在反应时 CO₂ 也只进气相（见 holdCO2）
      continue
    }
    // CO₂ 先溶进那头的水里（不超过水能溶的量），溶不下的进那头的气相
    const a = Math.min(out, Math.max(0, CO2_SOL * volL(d) - mol(d, 'co2')))
    addMol(d, 'co2', a)
    addGas(d, 'co2', out - a)
    bubbled += a
  }
  st.flow = moved / h
  if (bubbled > 0) dst.bubbling = fin(dst.bubbling) + bubbled / h // 气体从水里冒出来：外观画气泡
}

/** 推进 dt 秒（仿真时间）。木条和导气管按不超过 0.05 s 的小步长走。 */
export function stepChemMetal(w, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return
  for (const it of w.items) {
    if (isVessel(it)) scrub(solOf(it))
    else if (SOLID_DEFS[it.type]) {
      it.state.mol = Math.max(0, fin(it.state.mol))
      it.state.used = Math.max(0, fin(it.state.used))
    }
  }
  const n = Math.min(400, Math.max(1, Math.ceil(dt / 0.05))), h = dt / n
  for (let k = 0; k < n; k++) {
    for (const it of w.items) {
      if (it.type === 'splint') testGas(w, it, h)
      else if (it.type === 'delivery') deliver(w, it, h)
      else if (isVessel(it)) releaseCO2(solOf(it), h)
    }
  }
}
