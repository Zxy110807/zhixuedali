/**
 * 演示画面用到的纯计算。服务端校验场景时用它，页面画图时也用它，所以公式只写一份。
 * 不依赖任何 Node 或浏览器接口。
 */
import { compile } from './expr.js'

/** 'expr' 曲线和轨迹用的公式，编译一次后缓存。 */
const compiled = new Map()
const formula = (src) => {
  let f = compiled.get(src)
  if (!f) {
    // 写错的公式算出 NaN，由场景校验报告，不让页面或服务崩掉
    try { f = compile(String(src)) } catch { f = () => NaN }
    compiled.set(src, f)
  }
  return f
}

/** 曲线函数：fn 是场景数据里的 { t: 类型, ...参数 }。 */
export function evalFn(fn, x) {
  switch (fn.t) {
    case 'lin': return fn.a * x + (fn.b ?? 0)
    case 'inv': return fn.a / x
    case 'sig': return fn.lo + (fn.hi - fn.lo) / (1 + Math.exp(-fn.k * (x - fn.mid)))
    case 'exp': return fn.b + (fn.a - fn.b) * (1 - Math.exp(-x / fn.c))
    case 'sin': return fn.a * Math.sin((x * Math.PI) / 180)
    case 'cos': return fn.a * Math.cos((x * Math.PI) / 180)
    case 'ramp': return Math.min(fn.a * x, fn.c)
    case 'quad': return fn.a * x * x + fn.b * x + fn.c
    case 'tan': return Math.tan((x * Math.PI) / 180)
    // ---- 生物 ----
    // 种群：J 型 N = N0·e^(rt)；S 型（逻辑斯谛）N = K / (1 + (K/N0 − 1)·e^(−rt))；增长速率 dN/dt = rN(1 − N/K)
    case 'jgrow': return fn.n0 * Math.exp(fn.r * x)
    case 'sgrow': return fn.k / (1 + (fn.k / fn.n0 - 1) * Math.exp(-fn.r * x))
    case 'srate': { const n = fn.k / (1 + (fn.k / fn.n0 - 1) * Math.exp(-fn.r * x)); return (fn.scale ?? 1) * fn.r * n * (1 - n / fn.k) } // scale 只用于放大显示
    // 酶：最适值处活性 100，两侧按高斯曲线下降；超过 dead 之后为 0（高温或过酸过碱失活）
    case 'enz': return x >= (fn.dead ?? Infinity) || x <= (fn.deadLo ?? -Infinity) ? 0 : 100 * Math.exp(-((x - fn.opt) ** 2) / (2 * fn.w * fn.w))
    // 光合作用：净光合 = 总光合 − 呼吸，总光合 = Pmax·I/(I + half)，光照 x，呼吸 resp
    case 'photo': return (fn.pmax * x) / (x + fn.half) - (fn.resp ?? 0)
    // 质壁分离：外界溶液浓度 x，细胞液浓度 cell，原生质体相对体积（100 为不分离，最小 min）
    case 'plasmo': return x <= fn.cell ? 100 : Math.max(fn.min, 100 - ((x - fn.cell) / (fn.max - fn.cell)) * (100 - fn.min))
    case 'freq': {
      // 固定种子的伪随机试验：同一个 seed 永远得到同一串结果，所以画面和结论里写的数字对得上。
      // x 是已做的次数，返回事件发生的频率。
      const n = Math.max(1, Math.floor(x))
      let s = fn.seed >>> 0 || 1, hit = 0
      for (let i = 0; i < n; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0
        if (s / 4294967296 < fn.p) hit++
      }
      return hit / n
    }
    case 'acid': case 'base': {
      // x 是稀释的数量级：浓度变为原来的 10^-x。水自己电离的离子也算进去，所以只会趋近 7。
      const c = Math.pow(10, -(fn.t === 'acid' ? fn.p0 : 14 - fn.p0) - x)
      const ion = (c + Math.sqrt(c * c + 4e-14)) / 2
      return fn.t === 'acid' ? -Math.log10(ion) : 14 + Math.log10(ion)
    }
    case 'titr': {
      // 强酸强碱滴定：x 是已加入碱的体积 (mL)，d 是总体积里碱过量的浓度（不足时为负）。
      const d = (fn.cb * x - fn.ca * fn.va) / (fn.va + x)
      return -Math.log10((-d + Math.sqrt(d * d + 4e-14)) / 2)
    }
    // 通用公式：f 里用 x 表示横坐标，fn 里的其他数字字段可以当参数用，如 { t: 'expr', f: 'k / x', k: 6 }
    case 'expr': return formula(fn.f)({ ...fn, x })
    default: return NaN
  }
}

/** 运动画面里一个物体在 t 时刻的位置（x 向右，y 向上）。 */
export function pathAt(p, t) {
  switch (p.t) {
    case 'proj': { const tt = Math.min(t, Math.sqrt((2 * p.y0) / p.g)); return { x: p.x0 + p.vx * tt, y: p.y0 - 0.5 * p.g * tt * tt } } // 落地后停在原地
    case 'line': return { x: p.x0 + p.v * t + 0.5 * p.a * t * t, y: p.y0 }
    case 'circle': { const a = (2 * Math.PI * t) / p.T; return { x: p.cx + p.r * Math.sin(a), y: p.cy + p.r * (1 - Math.cos(a)) - p.r } }
    case 'swing': {
      const w = Math.sqrt(p.g / p.L), th = ((p.amp * Math.PI) / 180) * Math.cos(w * t)
      return { x: p.px + p.len * Math.sin(th), y: p.py - p.len * Math.cos(th) }
    }
    // 通用公式：x、y 是关于 t 的公式，如 { t: 'expr', x: '2 + 3*t', y: '5 - 5*t^2' }
    case 'expr': { const env = { ...p, t }; return { x: formula(p.x)(env), y: formula(p.y)(env) } }
    default: return { x: NaN, y: NaN }
  }
}

/** 凸透镜成像：物距 u、焦距 f、物高 h。v < 0 表示虚像（和物体在透镜同一侧）；ih < 0 表示倒立。 */
export function lensImage(f, u, h) {
  const v = (u * f) / (u - f)
  return { v, ih: (-h * v) / u, real: v > 0, inverted: v > 0, scale: Math.abs(v / u) }
}

/** 浮沉：边长 10 cm 的正方体（V = 1000 cm³）。密度单位 g/cm³，返回牛。 */
export function floatState(rhoObj, rhoLiq, g = 10) {
  const V = 1e-3
  const G = rhoObj * 1000 * V * g
  const frac = Math.min(1, rhoObj / rhoLiq)
  const F = rhoLiq * 1000 * g * V * frac
  return { G, F, frac, N: Math.max(0, G - F), floats: rhoObj < rhoLiq }
}

/** 斜面上的物块。 */
export function inclineState(angle, mass, mu, g = 10) {
  const th = (angle * Math.PI) / 180
  const W = mass * g
  const down = W * Math.sin(th), perp = W * Math.cos(th), fmax = mu * perp
  const slides = down > fmax
  return { W, down, perp, fmax, slides, f: slides ? fmax : down, a: slides ? g * (Math.sin(th) - mu * Math.cos(th)) : 0 }
}

/** 杠杆：left / right 是 [钩码数, 格数] 的列表。 */
export function leverState(left, right) {
  const sum = (xs) => xs.reduce((s, [n, c]) => s + n * c, 0)
  const L = sum(left), R = sum(right)
  return { L, R, balanced: L === R }
}

/** 勾股定理：两条直角边 a、b。 */
export function pythState(a, b) {
  const c2 = a * a + b * b
  return { a2: a * a, b2: b * b, c2, c: Math.sqrt(c2), integer: Number.isInteger(Math.sqrt(c2)) }
}

/** 单位圆上角 deg（度）对应的点。 */
export function unitState(deg) {
  const r = (deg * Math.PI) / 180
  const sin = Math.sin(r), cos = Math.cos(r)
  const near0 = (v) => (Math.abs(v) < 1e-9 ? 0 : v)
  return { sin: near0(sin), cos: near0(cos), tan: Math.abs(cos) < 1e-9 ? null : sin / cos, quadrant: ((Math.floor((((deg % 360) + 360) % 360) / 90) % 4) + 1) }
}

/** 光合作用的光补偿点（净光合为 0 的光照）和光饱和点（总光合达到 95% Pmax 的光照）。 */
export function photoPoints(pmax, half, resp) {
  return { comp: (resp * half) / (pmax - resp), sat: 19 * half }
}

/** 一对等位基因的杂交：p1、p2 是亲本基因型，如 'Aa'。返回配子、棋盘格和比例。 */
export function crossState(p1, p2) {
  const g1 = [p1[0], p1[1]], g2 = [p2[0], p2[1]]
  const norm = (a, b) => (a === a.toUpperCase() ? a + b : b === b.toUpperCase() ? b + a : a + b)
  const grid = g1.map((a) => g2.map((b) => norm(a, b)))
  const flat = grid.flat()
  const count = (t) => flat.filter((x) => x === t).length
  const dom = flat.filter((x) => x[0] === x[0].toUpperCase()).length
  return { g1, g2, grid, AA: count('AA'), Aa: count('Aa'), aa: count('aa'), dom, rec: 4 - dom }
}
