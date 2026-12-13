import test from 'node:test'
import assert from 'node:assert/strict'

// 力学仿真内核：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld, detach } = await import('../shared/studio/world.js')
const { BALL_RHO, SCALE_K, hangingMass, pendulumPeriod, stepMechanics } = await import('../shared/studio/mechanics.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const DEG = Math.PI / 180

const mkPendulum = (w, L, deg, g = 9.8) => {
  w.env.g = g
  const p = addItem(w, 'pendulum', 0, 0, { L, theta: deg * DEG, omega: 0, running: true, period: 0, crossings: 0, lastCross: -1, t: 0 })
  stepMechanics(w, 12)
  return p
}
const mkBall = (w, state = {}) => addItem(w, 'ball', 0, 0, { m: 100, rho: BALL_RHO.fe, V: 100 / BALL_RHO.fe, h: 0, v: 0, t: 0, falling: false, landed: false, inWater: false, buoy: 0, at: 'table', ...state })

test('单摆：10°、L = 25 cm 时实测周期与 2π√(L/g) 相差不到 2%；摆长越长周期越长', () => {
  const w = createWorld()
  const p25 = mkPendulum(w, 25, 10)
  const T25 = pendulumPeriod(25, 9.8)
  assert.ok(p25.state.period > 0, '至少测到一次周期')
  assert.ok(p25.state.crossings >= 2, `数到了 ${p25.state.crossings} 次向上过平衡位置`)
  near(p25.state.period, T25, T25 * 0.02, 'L = 25 cm 的实测周期')
  near(p25.state.period, 1.0, 0.01, '25 cm 摆长约 1 s')

  const p35 = mkPendulum(createWorld(), 35, 10)
  const p15 = mkPendulum(createWorld(), 15, 10)
  assert.ok(p15.state.period < p25.state.period && p25.state.period < p35.state.period, `周期随摆长变大：${p15.state.period} < ${p25.state.period} < ${p35.state.period}`)
  near(p35.state.period, pendulumPeriod(35, 9.8), pendulumPeriod(35, 9.8) * 0.02, 'L = 35 cm')
  near(p15.state.period, pendulumPeriod(15, 9.8), pendulumPeriod(15, 9.8) * 0.02, 'L = 15 cm')
})

test('单摆：月球重力（g = 1.6）下周期变长，约为地球上的 2.5 倍', () => {
  const earth = mkPendulum(createWorld(), 25, 10, 9.8)
  const moon = mkPendulum(createWorld(), 25, 10, 1.6)
  const ratio = moon.state.period / earth.state.period
  assert.ok(ratio > 2.4 && ratio < 2.55, `月球 / 地球周期比 ${ratio}`)
  near(moon.state.period, pendulumPeriod(25, 1.6), pendulumPeriod(25, 1.6) * 0.02, '月球上的实测周期')
})

test('单摆：没在摆的时候不动；停表式的「停」之后角度不再变', () => {
  const w = createWorld()
  const p = addItem(w, 'pendulum', 0, 0, { L: 25, theta: 20 * DEG, omega: 0, running: false, period: 0, crossings: 0, lastCross: -1, t: 0 })
  stepMechanics(w, 3)
  near(p.state.theta, 20 * DEG, 1e-12, '静止时偏角不变')
  assert.equal(p.state.period, 0)
  p.state.running = true
  stepMechanics(w, 1)
  const th = p.state.theta
  p.state.running = false
  stepMechanics(w, 2)
  near(p.state.theta, th, 1e-12, '停住以后偏角不变')
})

test('测力计：挂 100 g 钩码稳定后示数 0.98 N；月球上 0.16 N；两个钩码串联按总质量算', () => {
  const w = createWorld()
  const stand = addItem(w, 'stand', 0, 0, {})
  const sc = addItem(w, 'scale', 0, 0, { F: 0, x: 0, v: 0, zero: 0 })
  const wt = addItem(w, 'weight', 0, 0, { m: 100 })
  attach(w, sc.id, stand.id, 'hook')
  attach(w, wt.id, sc.id, 'hook')
  stepMechanics(w, 6)
  near(sc.state.F, 0.98, 0.01, '地球上的示数')
  near(sc.state.x, 0.98 / SCALE_K, 0.0002, '弹簧伸长 x = F/k')
  assert.equal(hangingMass(w, sc.id), 100)

  w.env.g = 1.6
  stepMechanics(w, 6)
  near(sc.state.F, 0.16, 0.01, '月球上的示数')

  const wt2 = addItem(w, 'weight', 0, 0, { m: 100 })
  attach(w, wt2.id, wt.id, 'below')
  w.env.g = 9.8
  stepMechanics(w, 6)
  assert.equal(hangingMass(w, sc.id), 200)
  near(sc.state.F, 1.96, 0.01, '两个 100 g 串联')
})

test('测力计：示数是阻尼振动着跟过去的；调零以后同样的负载读数为 0', () => {
  const w = createWorld()
  const stand = addItem(w, 'stand', 0, 0, {})
  const sc = addItem(w, 'scale', 0, 0, { F: 0, x: 0, v: 0, zero: 0 })
  const wt = addItem(w, 'weight', 0, 0, { m: 200 })
  attach(w, sc.id, stand.id, 'hook')
  attach(w, wt.id, sc.id, 'hook')
  stepMechanics(w, 0.1)
  assert.ok(sc.state.F > 0.3 && sc.state.F < 1.96, `刚挂上时示数还在往上涨：${sc.state.F}`)
  stepMechanics(w, 6)
  near(sc.state.F, 1.96, 0.01, '稳定后的示数')

  sc.state.zero = -sc.state.F // 调零：把当前示数记成零位
  stepMechanics(w, 6)
  near(sc.state.F, 0, 0.01, '调零后同样的负载')
  near(sc.state.x, 1.96 / SCALE_K, 0.0002, '调零不改变弹簧的伸长')
  detach(w, wt.id, 2, 0) // 取下钩码：指针回到零位以上
  stepMechanics(w, 6)
  near(sc.state.F, -1.96, 0.01, '调零后取下钩码')
})

test('测力计：没挂在铁架台上时示数回到 0', () => {
  const w = createWorld()
  const stand = addItem(w, 'stand', 0, 0, {})
  const sc = addItem(w, 'scale', 0, 0, { F: 0, x: 0, v: 0, zero: 0 })
  const wt = addItem(w, 'weight', 0, 0, { m: 200 })
  attach(w, sc.id, stand.id, 'hook')
  attach(w, wt.id, sc.id, 'hook')
  stepMechanics(w, 6)
  near(sc.state.F, 1.96, 0.01, '挂在铁架台上')
  detach(w, sc.id, 3, 0) // 测力计（连同钩码）从铁架台上拿下来
  stepMechanics(w, 6)
  near(sc.state.F, 0, 0.01, '拿下来以后')
  near(sc.state.x, 0, 0.0002, '弹簧回到原长')

  // 一开始就没挂上去：挂着钩码也不称重
  const w2 = createWorld()
  const sc2 = addItem(w2, 'scale', 0, 0, { F: 0, x: 0, v: 0, zero: 0 })
  const wt2 = addItem(w2, 'weight', 0, 0, { m: 200 })
  attach(w2, wt2.id, sc2.id, 'hook')
  stepMechanics(w2, 6)
  near(sc2.state.F, 0, 0.01, '没挂上铁架台')
})

test('自由落体：从 20 cm 释放，下落时间和落地速度与公式相差不到 2%', () => {
  const w = createWorld()
  const ball = mkBall(w, { h: 20, falling: true })
  stepMechanics(w, 1)
  const t0 = Math.sqrt((2 * 0.2) / 9.8), v0 = Math.sqrt(2 * 9.8 * 0.2)
  near(ball.state.t, t0, t0 * 0.02, '下落时间 √(2h/g)')
  near(ball.state.v, v0, v0 * 0.02, '落地速度 √(2gh)')
  assert.ok(ball.state.landed && !ball.state.falling, '已经落地')
  assert.equal(ball.state.h, 0)

  // 从 50 cm 落下：时间约 0.32 s
  const w3 = createWorld()
  const b3 = mkBall(w3, { h: 50, falling: true })
  stepMechanics(w3, 1)
  near(b3.state.t, Math.sqrt((2 * 0.5) / 9.8), 0.005, '50 cm 的下落时间')
  near(b3.state.v, Math.sqrt(2 * 9.8 * 0.5), 0.02, '50 cm 的落地速度')

  // 月球上落得慢
  const w4 = createWorld()
  w4.env.g = 1.6
  const b4 = mkBall(w4, { h: 20, falling: true })
  stepMechanics(w4, 2)
  near(b4.state.t, Math.sqrt((2 * 0.2) / 1.6), 0.005, '月球上的下落时间')
})

test('小球：夹在铁架台上是 32 cm，释放后落到台面', () => {
  const w = createWorld()
  const stand = addItem(w, 'stand', 0, 0, {})
  const ball = mkBall(w)
  attach(w, ball.id, stand.id, 'clamp')
  stepMechanics(w, 1)
  assert.equal(ball.state.h, 32)
  assert.equal(ball.state.at, 'clamp')
  assert.ok(!ball.state.falling && !ball.state.landed, '夹着不动')

  Object.assign(ball.state, { falling: true, v: 0, t: 0, landed: false }) // 「释放」
  stepMechanics(w, 1)
  const t0 = Math.sqrt((2 * 0.32) / 9.8), v0 = Math.sqrt(2 * 9.8 * 0.32)
  near(ball.state.t, t0, t0 * 0.02, '从 32 cm 落下的时间')
  near(ball.state.v, v0, v0 * 0.02, '落地速度')
  assert.ok(ball.state.landed && ball.state.h === 0)

  // 从夹子上拿下来放到台面上：贴地静止
  detach(w, ball.id, 2, 0)
  stepMechanics(w, 0.5)
  assert.equal(ball.state.at, 'table')
  assert.equal(ball.state.h, 0)
})

test('浮力：100 g 铁球（V = 12.66 cm³）泡在水里浮力 0.124 N；容器没水时为 0', () => {
  const w = createWorld()
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 22, ice: 0 })
  const ball = mkBall(w)
  attach(w, ball.id, beaker.id, 'in')
  stepMechanics(w, 0.5)
  near(ball.state.V, 12.66, 0.01, '体积 V = m/ρ')
  assert.ok(ball.state.inWater, '泡在水里')
  assert.equal(ball.state.h, 0, '沉底')
  near(ball.state.buoy, 0.124, 0.002, '浮力 ρ水·V·g')

  beaker.state.water = 0
  stepMechanics(w, 0.5)
  assert.equal(ball.state.inWater, false)
  assert.equal(ball.state.buoy, 0, '没水就没有浮力')

  // 换成铝球：体积变大，浮力变大
  beaker.state.water = 200
  ball.state.rho = BALL_RHO.al
  stepMechanics(w, 0.5)
  near(ball.state.V, 100 / 2.7, 0.01, '铝球体积')
  near(ball.state.buoy, (1.0 * (100 / 2.7) * 9.8) / 1000, 0.002, '铝球的浮力')
})

test('浮力：小球挂在烧杯的 in2 卡位上同样算在杯里', () => {
  const w = createWorld()
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 22, ice: 0 })
  const ball = mkBall(w)
  attach(w, ball.id, beaker.id, 'in2')
  stepMechanics(w, 0.5)
  assert.equal(ball.state.at, 'cup', 'in2 也算在杯子里')
  assert.equal(ball.state.h, 0, '沉底')
  assert.ok(ball.state.inWater, '泡在水里')
  near(ball.state.buoy, 0.124, 0.002, '浮力 ρ水·V·g')

  // 从 in2 挪到 in：还是泡在水里
  attach(w, ball.id, beaker.id, 'in')
  stepMechanics(w, 0.5)
  assert.equal(ball.state.at, 'cup')
  near(ball.state.buoy, 0.124, 0.002, '换到 in 以后浮力不变')

  // 挂到别的不认识的卡位上：按台面处理，不会有浮力
  const w2 = createWorld()
  const stand = addItem(w2, 'stand', 0, 0, {})
  const b2 = mkBall(w2)
  attach(w2, b2.id, stand.id, 'hook')
  stepMechanics(w2, 0.5)
  assert.equal(b2.state.at, 'table')
  assert.equal(b2.state.inWater, false)
  assert.equal(b2.state.buoy, 0)
})

test('停表：计时的时候走，停止以后不再变', () => {
  const w = createWorld()
  const sw = addItem(w, 'stopwatch', 0, 0, { t: 0, running: false })
  stepMechanics(w, 2)
  assert.equal(sw.state.t, 0, '没开始就不走')
  sw.state.running = true
  stepMechanics(w, 3)
  near(sw.state.t, 3, 1e-9, '计时 3 s')
  stepMechanics(w, 0.5)
  near(sw.state.t, 3.5, 1e-9)
  sw.state.running = false
  stepMechanics(w, 5)
  near(sw.state.t, 3.5, 1e-9, '停止后不变')
  sw.state.t = 0
  stepMechanics(w, 1)
  assert.equal(sw.state.t, 0)
})

test('坏数据：state 缺字段、NaN、Infinity 都不抛异常，结果全是有限数', () => {
  const w = createWorld()
  const items = [
    addItem(w, 'pendulum', 0, 0, {}),
    addItem(w, 'pendulum', 1, 0, { L: NaN, theta: NaN, omega: Infinity, running: true, period: NaN, crossings: NaN, lastCross: NaN, t: NaN }),
    addItem(w, 'scale', 2, 0, { F: NaN, x: NaN, v: Infinity, zero: NaN }),
    addItem(w, 'scale', 3, 0, { F: 'abc', x: -1e9, v: 1e300, zero: null }),
    addItem(w, 'weight', 4, 0, { m: NaN }),
    addItem(w, 'weight', 5, 0, {}),
    addItem(w, 'ball', 6, 0, { m: NaN, rho: NaN, V: NaN, h: NaN, v: NaN, t: NaN, falling: true, landed: 'yes', inWater: 1, buoy: NaN }),
    addItem(w, 'ball', 7, 0, { h: Infinity, v: -Infinity, t: -5, falling: true, at: 'clamp' }),
    addItem(w, 'stopwatch', 8, 0, { t: NaN, running: true }),
    addItem(w, 'stopwatch', 9, 0, { t: -Infinity, running: 1 }),
    addItem(w, 'stand', 10, 0, {}),
  ]
  const stand = items[items.length - 1]
  attach(w, items[2].id, stand.id, 'hook') // 测力计挂在铁架台上
  attach(w, items[4].id, items[2].id, 'hook')
  assert.doesNotThrow(() => stepMechanics(w, 2))
  assert.doesNotThrow(() => stepMechanics(w, 0.016))
  for (const it of items) {
    for (const [k, v] of Object.entries(it.state)) {
      if (typeof v === 'number') assert.ok(Number.isFinite(v), `${it.type}.${k} = ${v}`)
    }
  }
  assert.ok(items[2].state.F > 0, '挂着钩码的测力计仍然能读数')
  assert.doesNotThrow(() => stepMechanics(w, NaN))
  assert.doesNotThrow(() => stepMechanics(w, -1))
  assert.doesNotThrow(() => stepMechanics(null, 1))
})
