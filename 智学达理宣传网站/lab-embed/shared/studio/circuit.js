/**
 * 自由实验室 · 电学仿真：电池组、小灯泡、开关、滑动变阻器、定值电阻、电流表、电压表。
 * 纯函数，不依赖浏览器：直接改 world 里各器材的 state。
 *
 * 做法：节点电压法。
 *   节点 = 用导线短接在一起的接线柱（并查集）。
 *   每件器材在内部贡献支路：
 *     电池    理想电压源 + 串联内阻（多一个内部节点），所以电池并联也不会让矩阵奇异；
 *     电阻类  一条电导支路（定值电阻、电流表 0.01 Ω、电压表 10 MΩ、开关 1e-4 / 1e12 Ω）；
 *     变阻器  a–c、c–b 两段；
 *     小灯泡  电阻随电压变（非线性），以上一次的电阻为初值迭代，带阻尼，最多 20 次。
 *   只对「含电池」的连通块求解：取块里第一个电池的负极做参考节点，
 *   列改进节点方程（节点电压 + 电压源电流），列主元高斯消元。
 *   没有电池的连通块里所有量都是 0（没有电源就没有电流），不求解。
 *
 * 写回 state：U（主接线柱之间的电压，带符号）、I（电流，带符号：电池以放电为正，其余以 a→b 为正）、P（功率）。
 * 约定：电压 V、电流 A、电阻 Ω、功率 W。电路是准静态的，dt 只用来满足接口，不影响结果。
 */
import { clamp, fin } from './core.js'

/* ------------------------------------------------------------------ 常量 */

export const BATTERY_E = 1.5 // 一节干电池的电动势 V
export const BATTERY_R = 0.3 // 电池组内阻 Ω
export const SHORT_I = 3 // 放电电流超过它就算短路 A
export const AMMETER_R = 0.01 // 电流表内阻 Ω
export const VOLTMETER_R = 1e7 // 电压表内阻 Ω
export const SWITCH_R_CLOSED = 1e-4 // 闭合的开关 Ω
export const SWITCH_R_OPEN = 1e12 // 断开的开关 Ω
export const RHEOSTAT_RMAX = [10, 20, 50] // 滑动变阻器的总阻值 Ω
export const RESISTOR_R = [5, 10, 20, 50] // 定值电阻的阻值 Ω
export const BULB_RATED = { U: 2.5, I: 0.3, P: 0.75 } // 小灯泡额定值
export const BULB_RCOLD = 1.5 // 灯丝冷态电阻 Ω
export const BULB_RHOT = 9 // 灯丝热态电阻上限 Ω
export const AMMETER_RANGE = { min: -0.6, max: 3 } // 电流表量程 A
export const VOLTMETER_RANGE = { min: -1, max: 15 } // 电压表量程 V
/** 每种器材的接线柱名字（器材外观里的 terminals 必须和这里一致）。 */
export const TERMINALS = {
  battery: ['p', 'n'],
  bulb: ['a', 'b'],
  switch: ['a', 'b'],
  rheostat: ['a', 'b', 'c'],
  resistor: ['a', 'b'],
  ammeter: ['a', 'b'],
  voltmeter: ['a', 'b'],
}

const RATED_R = BULB_RATED.U / BULB_RATED.I // 额定状态下的灯丝电阻 8.33 Ω
/** tanh 的拐点电压：取成让 2.5 V 时电阻正好是额定电阻。 */
export const BULB_U0 = BULB_RATED.U / Math.atanh((RATED_R - BULB_RCOLD) / (BULB_RHOT - BULB_RCOLD))

const R_MIN = 1e-4 // 支路电阻下限 Ω（滑片推到头时那一段电阻为 0）
const GMIN = 1e-12 // 每个节点对地漏一点电，矩阵就不会奇异
const DAMP = 0.7 // 小灯泡电阻迭代的阻尼
const MAX_ITER = 20

/** 小灯泡的电阻（Ω）随两端电压（V）变化：冷态 1.5 Ω，2.5 V 时正好 8.33 Ω（0.3 A、0.75 W），再高就趋于 9 Ω。 */
export function bulbR(u) {
  return BULB_RCOLD + (BULB_RHOT - BULB_RCOLD) * Math.tanh(Math.abs(fin(u)) / BULB_U0)
}

/* ------------------------------------------------------------------ 小工具 */

/** 写回 state 前的数值保护：不是有限数就回 0；小于 1 nA / 1 nV 的数值（矩阵里对地漏电的痕迹）直接当 0。 */
const num = (v) => {
  const x = clamp(fin(v, 0), -1e9, 1e9)
  return Math.abs(x) < 1e-9 ? 0 : x
}

/** 并查集（数组版，带路径压缩）。 */
function makeUF(n) {
  const p = new Int32Array(n)
  for (let i = 0; i < n; i++) p[i] = i
  const find = (i) => {
    let r = i
    while (p[r] !== r) r = p[r]
    while (p[i] !== r) { const t = p[i]; p[i] = r; i = t }
    return r
  }
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) p[rb] = ra }
  return { find, union }
}

/** 列主元高斯消元。奇异或出现非有限数时返回 null。 */
function gauss(A, b, n) {
  for (let c = 0; c < n; c++) {
    let p = c, best = Math.abs(A[c][c])
    for (let r = c + 1; r < n; r++) {
      const v = Math.abs(A[r][c])
      if (v > best) { best = v; p = r }
    }
    if (!(best > 0) || !Number.isFinite(best)) return null
    if (p !== c) { const t = A[c]; A[c] = A[p]; A[p] = t; const s = b[c]; b[c] = b[p]; b[p] = s }
    const d = A[c][c]
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d
      if (f === 0) continue
      const row = A[r], top = A[c]
      for (let k = c; k < n; k++) row[k] -= f * top[k]
      b[r] -= f * b[c]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    const row = A[r]
    for (let k = r + 1; k < n; k++) s -= row[k] * x[k]
    const d = row[r]
    if (d === 0 || !Number.isFinite(d)) return null
    x[r] = s / d
    if (!Number.isFinite(x[r])) return null
  }
  return x
}

/* ------------------------------------------------------------------ 器材的内部支路 */

/** 读出这件器材参与求解的参数（坏值都用 fin 兜住）。 */
function readElem(it) {
  const s = it.state
  switch (it.type) {
    case 'battery': {
      const n = clamp(Math.round(fin(s.n, 1)), 1, 4)
      // state 里给了 E / r 就用 state 的（测试可以改成别的电源），否则按节数算
      return { n, E: clamp(fin(s.E, BATTERY_E * n), 0, 24), r: clamp(fin(s.r, BATTERY_R), R_MIN, 50) }
    }
    case 'bulb':
      return { R: clamp(fin(s.R, RATED_R), BULB_RCOLD, BULB_RHOT) } // 上一次的电阻作为迭代初值
    case 'switch':
      return { R: s.closed ? SWITCH_R_CLOSED : SWITCH_R_OPEN }
    case 'resistor':
      return { R: clamp(fin(s.R, 10), 1e-3, 1e6) }
    case 'ammeter':
      return { R: AMMETER_R }
    case 'voltmeter':
      return { R: VOLTMETER_R }
    case 'rheostat': {
      const p = clamp(fin(s.p, 0.5), 0, 1), Rmax = clamp(fin(s.Rmax, 20), 1, 200)
      return { p, Rmax, R: Math.max(p * Rmax, R_MIN), R2: Math.max((1 - p) * Rmax, R_MIN) }
    }
    default:
      return null
  }
}

/* ------------------------------------------------------------------ 求解 */

/** 解一个连通块：返回「节点 id → 电压」的函数，解不出来返回 null。 */
function solveBlock(branches, ref) {
  // 未知量：非参考节点的电压（含每个电池的内部节点）、每个电池的电压源电流
  const uidx = new Map()
  let n = 0
  for (const b of branches) {
    for (const k of b.nodes) if (k !== ref && !uidx.has(k)) uidx.set(k, n++)
  }
  const m = branches.filter((b) => b.bat).length, size = n + m
  const A = []
  for (let i = 0; i < size; i++) A.push(new Array(size).fill(0))
  const rhs = new Array(size).fill(0)
  const G = (x, y, g) => {
    const i = uidx.get(x), j = uidx.get(y)
    if (i !== undefined) A[i][i] += g
    if (j !== undefined) A[j][j] += g
    if (i !== undefined && j !== undefined) { A[i][j] -= g; A[j][i] -= g }
  }
  for (let i = 0; i < n; i++) A[i][i] += GMIN
  let k = 0
  for (const b of branches) {
    if (b.bat) {
      const mi = uidx.get(b.m), si = n + k, j = uidx.get(b.n)
      G(b.p, b.m, 1 / b.r) // 内阻接在正极端子和内部节点之间
      // 理想电压源：正极在内部节点，负极在电池的负极端子；电流未知量从内部节点流向负极端子
      A[mi][si] += 1
      if (j !== undefined) A[j][si] -= 1
      A[si][mi] += 1
      if (j !== undefined) A[si][j] -= 1
      rhs[si] = b.E
      k++
    } else G(b.a, b.b, 1 / b.R)
  }
  const x = gauss(A, rhs, size)
  if (!x) return null
  return (node) => (node === ref ? 0 : x[uidx.get(node)])
}

/** 解整个电路，返回 Map(器材 → { U, I, P, R })。解不出来的器材不在 Map 里（写回时按 0 处理）。 */
function solve(w, items) {
  // 1) 接线柱编号
  const index = new Map()
  let T = 0
  for (const it of items) for (const t of TERMINALS[it.type]) index.set(it.id + ':' + t, T++)

  // 2) 导线把接线柱并成节点
  const uf1 = makeUF(T)
  for (const x of w.wires) {
    if (!x || !x.a || !x.b) continue
    const i = index.get(x.a.id + ':' + x.a.t), j = index.get(x.b.id + ':' + x.b.t)
    if (i !== undefined && j !== undefined) uf1.union(i, j)
  }

  // 3) 每件器材的支路（a、b、p、n、m 都是节点 id；电池的内部节点排在所有接线柱之后）
  const branches = []
  let B = 0
  for (const it of items) {
    const e = readElem(it)
    if (!e) continue
    const node = (name) => uf1.find(index.get(it.id + ':' + name))
    if (it.type === 'battery') {
      const p = node('p'), n = node('n'), m = T + B++
      branches.push({ it, bat: true, p, n, m, E: e.E, r: e.r, nodes: [p, n, m] })
    } else if (it.type === 'rheostat') {
      const a = node('a'), b = node('b'), c = node('c')
      branches.push({ it, a, b: c, R: e.R, main: true, nodes: [a, c] }) // a–c 段：主支路
      branches.push({ it, a: c, b, R: e.R2, main: false, nodes: [c, b] }) // c–b 段
    } else {
      const a = node('a'), b = node('b')
      branches.push({ it, a, b, R: e.R, main: true, nodes: [a, b] })
    }
  }

  // 4) 支路把节点并成连通块
  const uf2 = makeUF(T + B)
  for (const b of branches) {
    if (b.bat) { uf2.union(b.p, b.n); uf2.union(b.p, b.m) }
    else uf2.union(b.a, b.b)
  }

  // 5) 逐块求解
  const blocks = new Map()
  for (const b of branches) {
    const root = uf2.find(b.bat ? b.p : b.a)
    let blk = blocks.get(root)
    if (!blk) { blk = { branches: [], ref: -1 }; blocks.set(root, blk) }
    blk.branches.push(b)
    if (b.bat && blk.ref < 0) blk.ref = b.n // 第一个电池的负极做参考节点
  }

  const out = new Map()
  for (const blk of blocks.values()) {
    if (blk.ref < 0) continue // 没有电池：没有电源就没有电流，保持 0
    const bulbs = blk.branches.filter((b) => b.it.type === 'bulb')
    let V = null
    for (let k = 0; k < MAX_ITER; k++) {
      V = solveBlock(blk.branches, blk.ref)
      if (!V || !bulbs.length) break
      let worst = 0
      for (const b of bulbs) {
        b.next = bulbR(V(b.a) - V(b.b))
        worst = Math.max(worst, Math.abs(b.next - b.R) / b.R)
      }
      if (worst < 1e-7 || k === MAX_ITER - 1) break // 收敛了；不收敛就用最后一次的结果
      for (const b of bulbs) b.R += DAMP * (b.next - b.R)
    }
    if (!V) continue // 矩阵奇异：这一块全部回 0
    for (const b of blk.branches) {
      if (b.bat) {
        const U = V(b.p) - V(b.n), I = (V(b.m) - V(b.p)) / b.r // 放电为正
        out.set(b.it, { U, I, P: U * I })
      } else {
        const U = V(b.a) - V(b.b), I = U / b.R
        const prev = out.get(b.it)
        if (!b.main && prev) { prev.P += U * I; continue } // 变阻器：功率取两段之和
        const rec = { U, I, P: U * I }
        if (b.it.type === 'bulb') rec.R = b.R // 灯泡的电阻是量出来的（随电压变），其它器材的 R 是设定值
        out.set(b.it, rec)
      }
    }
  }
  return out
}

/* ------------------------------------------------------------------ 写回 state */

function write(it, r) {
  const s = it.state
  const U = num(r?.U), I = num(r?.I), P = num(r?.P)
  switch (it.type) {
    case 'battery': {
      const n = clamp(Math.round(fin(s.n, 1)), 1, 4)
      s.n = n
      s.E = clamp(fin(s.E, BATTERY_E * n), 0, 24)
      s.r = clamp(fin(s.r, BATTERY_R), R_MIN, 50)
      s.U = U
      s.I = I
      s.P = P
      s.short = !!r && I > SHORT_I
      break
    }
    case 'bulb':
      s.U = U
      s.I = I
      s.P = P
      s.R = r ? clamp(fin(r.R, RATED_R), BULB_RCOLD, BULB_RHOT) : BULB_RCOLD // 没通电时是冷态电阻
      s.bright = clamp(P / BULB_RATED.P, 0, 1.5)
      break
    case 'rheostat': {
      const p = clamp(fin(s.p, 0.5), 0, 1), Rmax = clamp(fin(s.Rmax, 20), 1, 200)
      s.p = p
      s.Rmax = Rmax
      s.R = p * Rmax // a–c 段阻值
      s.U = U
      s.I = I
      s.P = P
      break
    }
    case 'resistor':
      s.R = clamp(fin(s.R, 10), 1e-3, 1e6)
      s.U = U
      s.I = I
      s.P = P
      break
    default: // switch / ammeter / voltmeter
      s.U = U
      s.I = I
      s.P = P
  }
}

/** 推进电路（准静态：dt 不影响结果，只为和其他仿真保持同一个接口）。 */
export function stepCircuit(w, dt) {
  if (!w || !Array.isArray(w.items) || !Array.isArray(w.wires)) return
  const items = w.items.filter((it) => it && typeof it === 'object' && it.state && typeof it.state === 'object' && TERMINALS[it.type])
  if (!items.length) return
  let res = null
  try { res = solve(w, items) } catch { res = null } // 兜底：出任何意外都回 0，绝不抛异常
  for (const it of items) write(it, res ? res.get(it) : null)
}
