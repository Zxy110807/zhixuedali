/**
 * 热学仿真：烧杯 / 量筒里的水、酒精灯、金属块、冰块、温度计。
 * 纯函数，不依赖浏览器。每一步都让热量从高温物体流向低温物体（能量守恒）。
 * 约定：质量 g，温度 ℃，时间 s，能量 J。
 *
 * 各器材的 state：
 *   beaker / cylinder  { water, Tw, ice, boil, heated }   水的质量、水温、容器里的冰、是否沸腾、是否被加热
 *   burner             { on }
 *   block              { mat: 'al' | 'cu' | 'fe', m, T }   金属块
 *   ice                { m, T, melted }                    冰块（融化完以后 melted 为 true）
 *   thermometer        { T }                               示数
 * 卡位：容器的 'in'（插在液体里）、酒精灯的 'top'（坐在火焰上）。
 */
import { itemById, childrenOf, clamp, fin } from './core.js'

export const C_WATER = 4.186 // 水的比热容 J/(g·℃)
export const C_ICE = 2.1
export const C_MAT = { al: 0.9, cu: 0.385, fe: 0.46 } // 铝、铜、铁 J/(g·℃)
export const MAT_NAME = { al: '铝', cu: '铜', fe: '铁' }
export const L_VAP = 2260 // 水的汽化潜热 J/g
export const L_FUS = 334 // 冰的熔化潜热 J/g
export const BURNER_W = 120 // 酒精灯加热液体时的有效功率 W（200 g 水从室温到沸腾约 9 分钟）
export const BURNER_EFF = 0.6 // 直接烧金属块时吸收的比例
export const CONTAINER_CAP = { beaker: 250, cylinder: 100 } // 装水上限 g
const LOSS = { beaker: 0.5, cylinder: 0.35 } // 向环境散热的系数 W/K
const K_BLOCK = 25 // 金属块和水之间的换热系数 W/K
const K_ICE = 20 // 冰和周围之间的换热系数 W/K
const EVAP_K = 0.0005 // 20 ℃、干燥空气里水的蒸发速率 g/s
const SIGMA = 5.67e-8
const BLOCK_A = 0.006 // 金属块表面积 m²
const BLOCK_EPS = 0.3
const BLOCK_H = 0.08 // 金属块在空气里的对流散热 W/K
const ICE_H = 0.5

const isContainer = (it) => it.type === 'beaker' || it.type === 'cylinder'
const inContainer = (w, it) => !!it.host && isContainer(itemById(w, it.host.id))
/** 材料的比热容；不认识的材料（或者坏数据）按铝算。 */
const heatCap = (mat) => (Object.prototype.hasOwnProperty.call(C_MAT, mat) ? C_MAT[mat] : C_MAT.al)
/** state 坏了（没有、或者不是对象）就换一个空的。 */
const stateOf = (it) => (it.state && typeof it.state === 'object' ? it.state : (it.state = {}))

/** 水的沸点（℃）随大气压（kPa）变化：101.3 kPa 时 100 ℃，60 kPa 时约 85.6 ℃。 */
export function boilPoint(pKPa) {
  const p = clamp(fin(pKPa, 101), 30, 130)
  return 1 / (1 / 373.15 - (8.314 / 40650) * Math.log(p / 101.325)) - 273.15
}

/** 推进 dt 秒（仿真时间）。内部按不超过 0.05 s 的小步长积分。 */
export function stepThermal(w, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return
  const n = Math.min(400, Math.max(1, Math.ceil(dt / 0.05))), h = dt / n
  for (let k = 0; k < n; k++) sub(w, h)
}

function sub(w, h) {
  const env = w.env && typeof w.env === 'object' ? w.env : {}
  const Tamb = fin(env.temp, 22), rh = clamp(fin(env.humidity, 50), 0, 100) / 100, Tb = boilPoint(env.pressure)
  for (const it of w.items) {
    const s = stateOf(it)
    if (isContainer(it)) {
      const host = it.host ? itemById(w, it.host.id) : null
      const heated = !!host && host.type === 'burner' && !!stateOf(host).on
      let water = Math.max(0, fin(s.water)), ice = Math.max(0, fin(s.ice)), Tw = fin(s.Tw, Tamb)
      let Q = (heated ? BURNER_W : 0) * h - LOSS[it.type] * (Tw - Tamb) * h // 流入水的热量 J
      // 蒸发：温度越高、空气越干，蒸发越快；带走汽化潜热
      const evap = Math.min(water, EVAP_K * (1 - rh) * Math.exp((Tw - 20) / 30) * h)
      water -= evap
      Q -= evap * L_VAP
      // 容器里自己结的冰：先融化
      if (ice > 0 && Tw > 0) {
        const Qi = K_ICE * Tw * h, dm = Math.min(ice, Qi / L_FUS)
        ice -= dm; water += dm; Q -= Qi
      }
      for (const c of childrenOf(w, it.id)) {
        if (!c.host.slot.startsWith('in')) continue // 烧杯有两个卡位 in / in2，温度计和金属块可以同时放在杯里
        const cs = stateOf(c)
        if (c.type === 'block') {
          const m = Math.max(1e-6, fin(cs.m, 100)), cp = heatCap(cs.mat), T = fin(cs.T, Tamb)
          // 一步里最多换到两者温度相等：质量特别小（或步长特别大）时也不会算爆
          const Qb = Math.min(K_BLOCK * h, m * cp) * (T - Tw)
          cs.T = T - Qb / (m * cp)
          Q += Qb
        } else if (c.type === 'ice') {
          const m = Math.max(0, fin(cs.m, 50)), Ti = Math.min(0, fin(cs.T, 0))
          if (cs.melted || m <= 1e-6) { cs.m = 0; cs.T = 0; cs.melted = true } // 化完的冰：保持 0 g、0 ℃
          else {
            const Qi = Math.max(0, K_ICE * (Tw - Ti) * h)
            if (Ti < 0) cs.T = Math.min(0, Ti + Qi / (m * C_ICE))
            else {
              const dm = Math.min(m, Qi / L_FUS)
              cs.T = 0
              cs.m = m - dm; water += dm
              if (cs.m <= 1e-6) { cs.m = 0; cs.melted = true }
            }
            Q -= Qi
          }
        }
      }
      if (water > 1e-6) {
        Tw += Q / (water * C_WATER)
        if (Tw > Tb) { // 达到沸点：多出来的热量全部用来汽化
          water = Math.max(0, water - ((Tw - Tb) * water * C_WATER) / L_VAP)
          Tw = Tb
        } else if (Tw < 0) { // 降到 0 ℃ 以下：结冰
          const dm = Math.min(water, (-Tw * water * C_WATER) / L_FUS)
          water -= dm; ice += dm; Tw = 0
        }
      } else { water = 0; Tw += (Tamb - Tw) * Math.min(1, h * 0.2) } // 空杯慢慢回到室温
      s.water = water; s.ice = ice; s.Tw = Tw
      s.heated = heated
      s.boil = water > 1e-6 && Tw >= Tb - 0.05
    } else if (it.type === 'block' && !inContainer(w, it)) {
      const m = Math.max(1e-6, fin(s.m, 100)), cp = heatCap(s.mat), T = fin(s.T, Tamb)
      const host = it.host ? itemById(w, it.host.id) : null
      const Q = host && host.type === 'burner' && stateOf(host).on ? BURNER_W * BURNER_EFF * h : 0
      const Tk = T + 273.15, Ta = Tamb + 273.15
      const loss = (BLOCK_H * (T - Tamb) + SIGMA * BLOCK_EPS * BLOCK_A * (Tk ** 4 - Ta ** 4)) * h // 对流 + 热辐射
      s.T = clamp(T + (Q - loss) / (m * cp), -60, 800)
    } else if (it.type === 'ice' && !inContainer(w, it)) {
      const m = Math.max(0, fin(s.m, 50)), T = Math.min(0, fin(s.T, 0))
      if (s.melted || m <= 1e-6) { s.m = 0; s.T = 0; s.melted = true } // 化完的冰：保持 0 g、0 ℃
      else {
        const Q = ICE_H * (Tamb - T) * h
        if (Q <= 0) s.T = T // 气温低于冰温：不融化
        else if (T < 0) s.T = Math.min(0, T + Q / (m * C_ICE))
        else {
          s.T = 0
          s.m = m - Q / L_FUS
          if (s.m <= 1e-6) { s.m = 0; s.melted = true }
        }
      }
    } else if (it.type === 'thermometer') {
      let target = Tamb
      const host = it.host ? itemById(w, it.host.id) : null
      if (host && isContainer(host)) target = fin(stateOf(host).Tw, Tamb)
      else if (host && host.type === 'block') target = fin(stateOf(host).T, Tamb)
      else if (host && host.type === 'burner') target = stateOf(host).on ? 320 : Tamb
      const T = fin(s.T, target)
      s.T = T + (target - T) * (1 - Math.exp(-h / 1.5)) // 温度计有热惯性，示数慢慢跟上去
    }
  }
}

/** 量热：质量 m1、比热 c1、温度 T1 的物体和 m2、c2、T2 的物体达到热平衡时的温度（不计散热）。 */
export function equilibrium(m1, c1, T1, m2, c2, T2) {
  return (m1 * c1 * T1 + m2 * c2 * T2) / (m1 * c1 + m2 * c2)
}

/* ------------------------------------------------------------------ 操作（器材上的按钮用） */

/** 往容器里加水（g），不会超过这个容器的上限。返回实际加进去的质量。 */
export function addWater(it, grams) {
  if (!isContainer(it)) return 0
  const s = stateOf(it), cap = CONTAINER_CAP[it.type] ?? CONTAINER_CAP.beaker
  const cur = Math.max(0, fin(s.water)), next = Math.min(cap, cur + Math.max(0, fin(grams)))
  s.water = next
  return next - cur
}

/** 从容器里倒掉一些水（g），倒不出一滴水也没关系。返回实际倒掉的质量。 */
export function pourWater(it, grams) {
  if (!isContainer(it)) return 0
  const s = stateOf(it), cur = Math.max(0, fin(s.water)), next = Math.max(0, cur - Math.max(0, fin(grams)))
  s.water = next
  return cur - next
}

/** 倒空容器：水、容器里自己结的冰一起倒掉（挂在里面的器材不动）。 */
export function emptyContainer(it) {
  if (!isContainer(it)) return
  const s = stateOf(it)
  s.water = 0
  s.ice = 0
}

/** 重新冻一块冰：恢复成没融化的初始状态（−5 ℃）。不写质量就是初始的 50 g。 */
export function refreezeIce(it, m = 50) {
  const s = stateOf(it)
  s.m = Math.max(0, fin(m, 50))
  s.T = -5
  s.melted = false
}
