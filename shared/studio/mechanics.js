/**
 * 力学仿真：单摆、弹簧测力计、钩码、金属小球、停表（铁架台自己不带仿真）。
 * 纯函数，不依赖浏览器：直接改 it.state，坏值用 core 的 fin 兜住，绝不抛异常。
 * 单位：质量 g，长度 cm（h、V）或 m（x、v），力 N，时间 s；1 个世界单位 = 10 cm。
 *
 * 卡位：铁架台 stand 的 hook（挂测力计）/ clamp（夹小球）、测力计 scale 的 hook（挂钩码）、
 *       钩码 weight 的 below（再挂一个钩码）、烧杯 / 量筒的 in（把小球放进去）。
 *
 * 各器材的 state：
 *   pendulum    { L, theta, omega, running, period, crossings, lastCross, t }
 *               摆长 cm、偏角 rad、角速度、是否在摆、实测周期 s、过平衡次数、上次过平衡的时刻、已摆时间
 *   scale       { F, x, v, zero }   示数 N、弹簧伸长 m、弹簧速度 m/s、调零偏移 N
 *   weight      { m }               质量 g
 *   ball        { m, rho, V, h, v, t, falling, landed, inWater, buoy, at }
 *               质量 g、密度 g/cm³、体积 cm³、球底离台面高度 cm、向下速度 m/s、本次下落时间 s、
 *               是否在下落、是否已落地、是否泡在水里、浮力 N、现在放在哪（table / clamp / cup）
 *   stopwatch   { t, running }
 */
import { itemById, childrenOf, clamp, fin } from './core.js'

/* ---------- 几何：器材外观和卡位共用这些数（世界单位） ---------- */
export const STAND_HOOK = [0.6, 1.85, 0] // 测力计挂在铁架台上：它的原点落在这里
export const STAND_CLAMP = [0.6, 3.2, 0] // 小球夹在铁架台上：球底离台面 32 cm
export const SCALE_HOOK_Y = -0.62 // 测力计的挂钩（相对自己的原点）
export const WEIGHT_BELOW_Y = -0.62 // 钩码挂在另一个钩码下面（相对上面那个的原点）
export const SCALE_TOP = 2.0 // 测力计顶环的高度
export const SCALE_BODY = [0.35, 1.88] // 测力计筒身的下沿、上沿
export const SCALE_PTR0 = 0.5 // 指针指 0 N 时的高度
export const SCALE_PTR_SPAN = 1.25 // 0 N 到满量程之间指针走的高度
export const BALL_R = 0.15 // 小球半径（球心在 y = 0.15）

/* ---------- 单摆 ---------- */
export const PENDULUM_LENGTHS = [15, 25, 35] // 摆长 cm
export const PENDULUM_ANGLES = [10, 20, 30] // 拉起的角度 °
export const PENDULUM_PIVOT_Y = 4.1 // 悬点高度
export const PENDULUM_DAMPING = 0.03 // 空气阻力等效的阻尼 1/s
export const PENDULUM_STEP = 0.002 // 积分步长上限 s

/* ---------- 弹簧测力计 ---------- */
export const SCALE_K = 125 // 弹簧劲度系数 N/m（5 N 对应 4 cm）
export const SCALE_F_MAX = 5 // 量程 N
export const SCALE_X_MAX = SCALE_F_MAX / SCALE_K // 弹簧最大伸长 m
export const SCALE_FREQ = 3 // 固有频率 Hz
export const SCALE_ZETA = 0.8 // 阻尼比（接近临界阻尼，指针晃两下就停）
export const SCALE_STEP = 0.005 // 积分步长上限 s

/* ---------- 钩码、小球 ---------- */
export const WEIGHT_MASSES = [50, 100, 200] // g
export const BALL_MASSES = [50, 100, 200] // g
export const BALL_RHO = { fe: 7.9, al: 2.7, cu: 8.9 } // 铁、铝、铜的密度 g/cm³
export const BALL_MAT_NAME = { fe: '铁', al: '铝', cu: '铜' }
export const BALL_CLAMP_H = 32 // 夹在铁架台上时球底的高度 cm
export const BALL_LIFT = [20, 50] // 放在台面上时可以提到的高度 cm
export const RHO_WATER = 1.0 // 水的密度 g/cm³

const isCup = (h) => !!h && (h.type === 'beaker' || h.type === 'cylinder')

/** 单摆周期公式 T = 2π√(L/g)：L 用 cm，g 用 m/s²，返回 s。 */
export function pendulumPeriod(Lcm, g) {
  const L = clamp(fin(Lcm, 25), 1, 500) / 100, G = clamp(fin(g, 9.8), 0.01, 100)
  return 2 * Math.PI * Math.sqrt(L / G)
}

/** 挂在某件器材下面的钩码：直接挂着的那个在前，再往下串着的排在后面。 */
export function weightsBelow(w, id) {
  const out = []
  for (const c of childrenOf(w, id)) if (c.type === 'weight') out.push(c, ...weightsBelow(w, c.id))
  return out
}

/** 挂在某件器材下面的钩码总质量（g）：直接挂着的那个 + 它下面再串着的。 */
export function hangingMass(w, id) {
  let m = 0
  for (const c of weightsBelow(w, id)) m += Math.max(0, fin(c.state.m, 50))
  return m
}

/** 小球现在放在哪：台面 table / 铁架台的夹子 clamp / 容器里 cup（in、in2 都算）。 */
export function ballMount(w, it) {
  const h = it.host ? itemById(w, it.host.id) : null
  if (!h) return 'table'
  const slot = typeof it.host.slot === 'string' ? it.host.slot : ''
  if (h.type === 'stand' && slot === 'clamp') return 'clamp'
  if (isCup(h) && slot.startsWith('in')) return 'cup'
  return 'table'
}

/** 推进 dt 秒（仿真时间）。dt 不是正数时什么都不做。 */
export function stepMechanics(w, dt) {
  if (!w || !Array.isArray(w.items) || !(dt > 0)) return
  const g = clamp(fin(w.env?.g, 9.8), 0.05, 50)
  for (const it of w.items) {
    if (!it.state || typeof it.state !== 'object') it.state = {}
    if (it.type === 'pendulum') stepPendulum(it, dt, g)
    else if (it.type === 'scale') stepScale(w, it, dt, g)
    else if (it.type === 'ball') stepBall(w, it, dt, g)
    else if (it.type === 'stopwatch') stepStopwatch(it, dt)
    else if (it.type === 'weight') it.state.m = clamp(fin(it.state.m, 50), 1, 10000)
  }
}

/* ------------------------------------------------------------------ 单摆 */

/**
 * θ'' = −(g / L)·sin θ − 0.03·ω，四阶龙格–库塔法积分，步长不超过 2 ms。
 * 周期取相邻两次「向上过平衡位置」（θ 从负变正）的时间差，过零时刻在步内线性插值。
 */
function stepPendulum(it, dt, g) {
  const s = it.state
  const L = clamp(fin(s.L, 25), 5, 100), Lm = L / 100
  let th = clamp(fin(s.theta, 0), -3.2, 3.2), om = clamp(fin(s.omega, 0), -50, 50), t = Math.max(0, fin(s.t, 0))
  s.L = L
  if (s.running) {
    const w2 = g / Lm, c = PENDULUM_DAMPING
    const n = Math.min(1000, Math.max(1, Math.ceil(dt / PENDULUM_STEP))), h = dt / n
    for (let k = 0; k < n; k++) {
      const prev = th
      const k1 = om, a1 = -w2 * Math.sin(th) - c * om
      const o2 = om + 0.5 * h * a1, k2 = o2, a2 = -w2 * Math.sin(th + 0.5 * h * k1) - c * o2
      const o3 = om + 0.5 * h * a2, k3 = o3, a3 = -w2 * Math.sin(th + 0.5 * h * k2) - c * o3
      const o4 = om + h * a3, k4 = o4, a4 = -w2 * Math.sin(th + h * k3) - c * o4
      th += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4)
      om += (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4)
      t += h
      if (prev < 0 && th >= 0) { // 向上过平衡位置
        const tc = t - (h * th) / (th - prev)
        const last = fin(s.lastCross, -1)
        if (last >= 0 && tc > last) s.period = clamp(tc - last, 0, 60)
        s.lastCross = tc
        s.crossings = Math.max(0, Math.round(fin(s.crossings, 0))) + 1
      }
    }
    th = clamp(th, -3.2, 3.2)
    if (Math.abs(th) < 1e-4 && Math.abs(om) < 1e-4) { th = 0; om = 0; s.running = false } // 摆停了
  }
  s.theta = th
  s.omega = om
  s.t = t
  s.period = Math.max(0, fin(s.period, 0))
  s.lastCross = fin(s.lastCross, -1)
  s.crossings = Math.max(0, Math.round(fin(s.crossings, 0)))
}

/* ------------------------------------------------------------------ 弹簧测力计 */

/**
 * 挂在下面的总质量 m（g）→ 目标力 F0 = m·g/1000；没挂在铁架台上时不称重（F0 = 0）。
 * 弹簧按阻尼振动跟过去：x'' = ω0²(x0 − x) − 2ζω0·x'，半隐式欧拉，步长不超过 5 ms。
 * 示数 F = k·x + zero；调零只挪零位，不改变弹簧的伸长。
 */
function stepScale(w, it, dt, g) {
  const s = it.state
  const host = it.host ? itemById(w, it.host.id) : null
  const m = host ? hangingMass(w, it.id) : 0
  const x0 = Math.min((m * g) / 1000 / SCALE_K, SCALE_X_MAX)
  let x = clamp(fin(s.x, 0), -0.02, SCALE_X_MAX + 0.02), v = clamp(fin(s.v, 0), -10, 10)
  const zero = fin(s.zero, 0)
  const n = Math.min(400, Math.max(1, Math.ceil(dt / SCALE_STEP))), h = dt / n
  const w0 = 2 * Math.PI * SCALE_FREQ, c = 2 * SCALE_ZETA * w0
  for (let k = 0; k < n; k++) {
    v += (w0 * w0 * (x0 - x) - c * v) * h
    x += v * h
    x = clamp(x, -0.02, SCALE_X_MAX)
    v = clamp(v, -10, 10)
  }
  s.x = x
  s.v = v
  s.zero = zero
  s.F = SCALE_K * x + zero
}

/* ------------------------------------------------------------------ 金属小球 */

const REST = { h: 0, v: 0, t: 0, falling: false, landed: false }

/**
 * 自由落体：v += g·dt，h −= v·dt·100（不含空气阻力）。
 * 每一步里用解析式 h − (v·τ + ½gτ²) = 0 求落地时刻，所以下落时间和落地速度都是精确值。
 * 泡在装水的容器里时受浮力 F浮 = ρ水·V·g/1000。
 */
function stepBall(w, it, dt, g) {
  const s = it.state
  const m = clamp(fin(s.m, 100), 1, 10000), rho = clamp(fin(s.rho, BALL_RHO.fe), 0.2, 30), V = m / rho
  const host = it.host ? itemById(w, it.host.id) : null
  const mount = ballMount(w, it)
  if (mount !== s.at) { // 刚被挪到别处：重新摆好
    s.at = mount
    if (mount === 'clamp') Object.assign(s, REST, { h: BALL_CLAMP_H })
    else if (mount === 'cup') Object.assign(s, REST)
    else if (s.falling || fin(s.h, 0) > 0) Object.assign(s, REST) // 从夹子上拿下来放到台面上
  }
  let h = Math.max(0, fin(s.h, 0)), v = Math.max(0, fin(s.v, 0)), t = Math.max(0, fin(s.t, 0))
  if (s.falling) {
    const tau = (Math.sqrt(v * v + (2 * g * h) / 100) - v) / g // 还要多久落地
    if (tau <= dt) { t += tau; v += g * tau; h = 0; s.falling = false; s.landed = true }
    else { t += dt; h -= (v * dt + 0.5 * g * dt * dt) * 100; v += g * dt }
  }
  const inWater = mount === 'cup' && !!host && Math.max(0, fin(host.state.water, 0)) > 0
  s.m = m
  s.rho = rho
  s.V = V
  s.h = Math.max(0, h)
  s.v = v
  s.t = t
  s.inWater = inWater
  s.buoy = inWater ? (RHO_WATER * V * g) / 1000 : 0
}

/* ------------------------------------------------------------------ 停表 */

function stepStopwatch(it, dt) {
  const s = it.state
  const t = Math.max(0, fin(s.t, 0))
  s.t = s.running ? t + dt : t
  s.running = !!s.running
}
