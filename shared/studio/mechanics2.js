/**
 * 力学二组仿真：斜面小车、天平。
 * 纯函数，不依赖浏览器：直接改 it.state，遇到坏值一律用 fin() 兜住，绝不抛异常、绝不出现 NaN / Infinity。
 *
 * 单位：长度 cm（世界单位 1 = 10 cm），时间 s，速度 m/s，加速度 m/s²，质量 g，倾角 度，横梁转角 弧度。
 *
 * 各器材的 state：
 *   cart     { theta, mu, m, s, v, t, running, done }
 *            theta 倾角（度）、mu 摩擦因数、m 小车质量（g）、s 从木板顶端下滑的距离（cm，0–50）、
 *            v 速度（m/s）、t 本次下滑时间（s）、running 是否已释放、done 是否已滑到木板底端
 *   balance  { mL, mR, tilt, w, settled }
 *            mL / mR 左右盘上的总质量（g）、tilt 横梁转角（弧度，正值表示左端下沉）、w 角速度（rad/s）、settled 是否已停稳
 * 卡位：天平的两个托盘 'left' / 'right'，位置跟着 tilt 走（balanceSlot）。
 */
import { childrenOf, clamp, fin } from './core.js'

export const CART_THETAS = [5, 10, 15, 20, 30] // 倾角（度）
export const CART_MUS = [0.05, 0.1, 0.2, 0.4] // 摩擦因数
export const CART_MASSES = [100, 200, 300] // 小车质量（g）
export const CART_LEN = 50 // 木板长 cm，也是小车下滑距离的上限
export const CART_DEFAULTS = { theta: 15, mu: 0.1, m: 200 }

export const BALANCE_ARM = 1.6 // 力臂（世界单位）
export const BALANCE_PIVOT_Y = 1.6 // 支点高度（世界单位）
export const BALANCE_HANG = 0.9 // 托盘挂在梁端下方多远（世界单位）
export const BALANCE_MAX_TILT = 0.14 // 横梁最大偏角（弧度，约 8°）
export const BALANCE_OMEGA = 4 // 横梁振动角频率 rad/s
export const BALANCE_ZETA = 0.35 // 阻尼比
export const BALANCE_SETTLE = 0.002 // 停稳判据：角度、角速度都小于它
/** 能放到天平托盘上的东西（别的组的器材，这里只按类型名和 state.m 读）。 */
export const BALANCE_ACCEPTS = ['weight', 'block', 'ice']

/** 斜面上的加速度 a = g·(sin θ − μ·cos θ)，单位 m/s²。θ 用度；质量不影响加速度。 */
export function cartAccel(g, thetaDeg, mu) {
  const th = (fin(thetaDeg, CART_DEFAULTS.theta) * Math.PI) / 180
  return clamp(fin(g, 9.8), 0, 50) * (Math.sin(th) - fin(mu, CART_DEFAULTS.mu) * Math.cos(th))
}

/** 天平的平衡角：质量差 100 g 时接近最大偏角，差得再多也不会翻。 */
export function balanceTarget(mL, mR) {
  return BALANCE_MAX_TILT * Math.tanh((fin(mL) - fin(mR)) / 100)
}

/**
 * 天平托盘（卡位）相对器材原点的坐标。side 是 'left' 或 'right'，tilt 是横梁转角（弧度，正值左端下沉）。
 * 支点在 (0, 1.6, 0)，力臂 1.6，托盘挂在梁端下方 0.9 处。
 */
export function balanceSlot(side, tilt) {
  const p = fin(tilt), c = Math.cos(p), s = Math.sin(p)
  const y = BALANCE_PIVOT_Y - BALANCE_HANG
  return side === 'left' ? [-BALANCE_ARM * c, y - BALANCE_ARM * s, 0] : [BALANCE_ARM * c, y + BALANCE_ARM * s, 0]
}

/** 推进 dt 秒（仿真时间）。dt 最大按 2 s 算，内部再细分步长保证稳定。 */
export function stepMechanics2(w, dt) {
  if (!w || !Array.isArray(w.items) || !(dt > 0)) return
  const h = Math.min(fin(dt), 2)
  const g = clamp(fin(w.env?.g, 9.8), 0, 50)
  for (const it of w.items) {
    if (!it || !it.state) continue
    if (it.type === 'cart') stepCart(it, h, g)
    else if (it.type === 'balance') stepBalance(w, it, h)
  }
}

/** 斜面小车：匀加速下滑。加速度恒定，所以每个小步里用解析式积分，滑到木板底端时解出精确的到位时间。 */
function stepCart(it, dt, g) {
  const s = it.state
  s.theta = fin(s.theta, CART_DEFAULTS.theta)
  s.mu = fin(s.mu, CART_DEFAULTS.mu)
  s.m = Math.max(0, fin(s.m, CART_DEFAULTS.m))
  s.s = clamp(fin(s.s), 0, CART_LEN)
  s.v = Math.max(0, fin(s.v))
  s.t = Math.max(0, fin(s.t))
  s.running = !!s.running
  s.done = !!s.done
  const a = cartAccel(g, s.theta, s.mu)
  if (!s.running || s.done || a <= 0) return // 没释放、已经到底、或者摩擦太大：不动
  const n = Math.max(1, Math.ceil(dt / 0.01)), h = dt / n
  for (let k = 0; k < n; k++) {
    const v0 = s.v, rest = (CART_LEN - s.s) / 100 // 还要走多远（m）
    const s1 = s.s + (v0 * h + 0.5 * a * h * h) * 100
    if (s1 < CART_LEN) { s.t += h; s.v = v0 + a * h; s.s = s1; continue }
    // 这一步里滑到了底端：解 v0·τ + ½·a·τ² = rest，得到精确的到位时间
    const tau = rest <= 0 ? 0 : (-v0 + Math.sqrt(v0 * v0 + 2 * a * rest)) / a
    s.t += tau; s.v = v0 + a * tau; s.s = CART_LEN
    s.done = true; s.running = false
    return
  }
}

/** 天平：先数出两边的质量，再让横梁按阻尼振动跟到平衡角。 */
function stepBalance(w, it, dt) {
  const s = it.state
  let mL = 0, mR = 0
  for (const c of childrenOf(w, it.id)) {
    if (!c || !c.host || !c.state || !BALANCE_ACCEPTS.includes(c.type)) continue
    const m = Math.max(0, fin(c.state.m))
    if (c.host.slot === 'left') mL += m
    else if (c.host.slot === 'right') mR += m
  }
  s.mL = mL; s.mR = mR
  const phi0 = balanceTarget(mL, mR)
  let tilt = fin(s.tilt), wv = fin(s.w)
  s.settled = Math.abs(tilt - phi0) < BALANCE_SETTLE && Math.abs(wv) < BALANCE_SETTLE
  if (s.settled) { s.tilt = phi0; s.w = 0; return } // 停稳了就直接停在平衡角上，不再抖动
  const n = Math.max(1, Math.ceil(dt / 0.005)), h = dt / n
  for (let k = 0; k < n; k++) {
    wv += (BALANCE_OMEGA * BALANCE_OMEGA * (phi0 - tilt) - 2 * BALANCE_ZETA * BALANCE_OMEGA * wv) * h
    tilt += wv * h
  }
  s.tilt = clamp(fin(tilt, phi0), -0.5, 0.5)
  s.w = fin(wv)
  s.settled = Math.abs(s.tilt - phi0) < BALANCE_SETTLE && Math.abs(s.w) < BALANCE_SETTLE
}
