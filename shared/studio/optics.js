/**
 * 光学仿真：光具座上的蜡烛、凸透镜、光屏——薄透镜成像 1/f = 1/u + 1/v。
 * 纯函数，不依赖浏览器。直接改 it.state，坏值用 fin() 兜住，不抛异常。
 *
 * 约定：长度用 cm；位置是导轨上的厘米刻度（光具座中心为 0，向右为正）；
 * 高度 y 相对光轴向上；光线端点 [x1, y1, x2, y2] 是光具座局部坐标。
 *
 * 各器材的 state：
 *   bench   { u, v, m, f, kind, imgX, imgH, sharp, rays, ok }  仿真结果（见下）
 *   candle  { h, lit }         火焰顶端到光轴的高度 cm、是否点燃
 *   lens    { f, blocked }     焦距 cm、是否遮光
 *   screen  { show, sharp, h, inverted }  屏上有没有像、清晰度、像高（带符号）、是否倒立
 * 卡位：光具座的 'at:<cm>'（cm = −35, −30, …, 35）。
 *
 * bench.state.rays 是一组线段，每条 [x1, y1, x2, y2]；虚像的反向延长线多带一个 1 作标记
 * （[x1, y1, x2, y2, 1]），外观照着它画成淡色虚线。实像时光线在像点相交。
 */
import { childrenOf, clamp, fin } from './core.js'

export const OPT_RAIL_TOP = 0.6 // 导轨顶面高度（世界单位，1 = 10 cm）
export const OPT_AXIS = 1.5 // 光轴在导轨顶面以上的高度（世界单位）
export const OPT_RAIL_HALF = 40 // 导轨半长 cm
export const OPT_SLOTS = [-35, -30, -25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25, 30, 35] // 卡位 cm
export const OPT_F = [5, 10, 15] // 凸透镜的焦距 cm
export const OPT_H = [2, 3, 4, 6] // 火焰顶端到光轴的高度 cm
export const OPT_SHARP_RANGE = 3 // 光屏离开像的位置多少 cm 以内才接得到像（sharp 从 1 降到 0）
export const OPT_CLEAR = 0.6 // 清晰度不低于它就算「清晰」
export const OPT_MIN_U = 1 // 物距小于 1 cm：物和透镜重合
export const OPT_RAY_BOX = { x: 40, y: 8 } // 光线画在导轨上方这块范围里（cm，y 相对光轴）
export const OPT_RAY_MAX = 5 // 一次最多画几条光线（外观按这个数预建网格）

export const slotName = (cm) => `at:${cm}`

/** 卡位名 'at:<cm>' → 导轨上的厘米位置；不是这种卡位返回 null。 */
export function slotCm(slot) {
  const m = typeof slot === 'string' ? /^at:(-?\d+(?:\.\d+)?)$/.exec(slot) : null
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) ? v : null
}

const stateOf = (it) => (it.state && typeof it.state === 'object' ? it.state : (it.state = {}))
const cmOf = (it) => slotCm(it && it.host ? it.host.slot : null)

/** 把线段裁到 |x| ≤ bx、|y| ≤ by 的框里；整段都在框外（或短到看不见）返回 null。 */
function clipSeg(x0, y0, x1, y1, bx, by) {
  let t0 = 0, t1 = 1
  const dx = x1 - x0, dy = y1 - y0
  const p = [-dx, dx, -dy, dy], q = [x0 + bx, bx - x0, y0 + by, by - y0]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null // 平行于这条边，而且在框外
      continue
    }
    const r = q[i] / p[i]
    if (p[i] < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  const ax = x0 + dx * t0, ay = y0 + dy * t0, cx = x0 + dx * t1, cy = y0 + dy * t1
  if (!Number.isFinite(ax + ay + cx + cy) || Math.hypot(cx - ax, cy - ay) < 0.05) return null
  return [ax, ay, cx, cy]
}

function blankScreen(it) {
  const s = stateOf(it)
  s.show = false; s.sharp = 0; s.h = 0; s.inverted = false
}

/** 推进 dt 秒。光具座每步都重算一遍成像结果，写进 bench.state 和光屏的 state。 */
export function stepOptics(w, dt) {
  if (!w || !Array.isArray(w.items) || !(dt > 0)) return
  const onBench = new Set()
  for (const it of w.items) if (it && it.type === 'bench') solveBench(w, it, onBench)
  for (const it of w.items) if (it && it.type === 'screen' && !onBench.has(it.id)) blankScreen(it)
}

function solveBench(w, bench, onBench) {
  const s = stateOf(bench)
  let candle = null, lens = null, screen = null
  for (const c of childrenOf(w, bench.id)) {
    if (!c || cmOf(c) === null) continue
    if (c.type === 'candle') { if (!candle) candle = c }
    else if (c.type === 'lens') { if (!lens) lens = c }
    else if (c.type === 'screen') { if (!screen) screen = c }
  }
  if (screen) onBench.add(screen.id)

  const out = { u: 0, v: 0, m: 0, f: 0, kind: 'nolens', imgX: 0, imgH: 0, sharp: 0, rays: [], ok: false }
  const xL = lens ? cmOf(lens) : 0
  const f = lens ? clamp(fin(stateOf(lens).f, 10), 1, 100) : 0
  out.f = f
  if (!lens) out.kind = 'nolens'
  else if (!candle || !stateOf(candle).lit || stateOf(lens).blocked) out.kind = 'noobject'
  else {
    const xO = cmOf(candle), u = Math.abs(xO - xL)
    if (u < OPT_MIN_U) out.kind = 'none'
    else {
      const h = clamp(fin(stateOf(candle).h, 3), 0.5, 20) // 火焰顶端到光轴的高度
      const side = xO < xL ? 1 : -1 // 蜡烛在透镜左侧时，光向右走
      const dv = u - f
      const rays = []
      const add = (x0, y0, x1, y1, ghost) => {
        const g = clipSeg(x0, y0, x1, y1, OPT_RAY_BOX.x, OPT_RAY_BOX.y)
        if (g) rays.push(ghost ? [g[0], g[1], g[2], g[3], 1] : g)
      }
      const FAR = 200 // 往远处延长再裁到框里
      if (Math.abs(dv) < 1e-6) {
        // 物距正好等于焦距：出射光平行，不成像（光线还是画出来）
        out.kind = 'none'
        add(xO, h, xL, h)
        add(xL, h, xL + side * f * FAR, h - h * FAR)
        add(xO, h, xO + side * u * FAR, h - h * FAR)
      } else {
        const v = (f * u) / dv // u > f 时为正（实像），u < f 时为负（虚像）
        const m = -v / u // 负号表示倒立
        const imgX = xL + side * v
        const imgH = m * h
        const real = v > 0
        out.u = u; out.v = v; out.m = m; out.imgX = imgX; out.imgH = imgH
        out.kind = real ? 'real' : 'virtual'
        out.ok = true
        add(xO, h, xL, h) // 平行于主光轴 → 过透镜 → 过焦点
        if (real) {
          add(xL, h, imgX, imgH)
          add(xO, h, imgX, imgH) // 过光心
          if (u > 2 * f) { // 过物方焦点 → 过透镜 → 平行于主光轴
            add(xO, h, xL, imgH)
            add(xL, imgH, imgX, imgH)
          }
        } else {
          add(xL, h, xL + side * f * FAR, h - h * FAR)
          add(xO, h, xO + side * u * FAR, h - h * FAR)
          add(xL, h, imgX, imgH, true) // 反向延长线：过透镜的那条
          add(xO, h, imgX, imgH, true) // 反向延长线：过光心的那条
        }
      }
      out.rays = rays
    }
  }

  if (screen) {
    const xs = cmOf(screen)
    const sharp = out.kind === 'real' ? clamp(1 - Math.abs(xs - out.imgX) / OPT_SHARP_RANGE, 0, 1) : 0
    const show = sharp > 0
    const ss = stateOf(screen)
    ss.show = show; ss.sharp = sharp; ss.h = show ? out.imgH : 0; ss.inverted = show && out.imgH < 0
    out.sharp = sharp
  }
  Object.assign(s, out)
}
