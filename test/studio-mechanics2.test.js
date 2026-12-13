import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 力学二组（斜面小车、天平）的仿真：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld } = await import('../shared/studio/core.js')
const { CART_LEN, balanceSlot, balanceTarget, cartAccel, stepMechanics2 } = await import('../shared/studio/mechanics2.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const rel = (a, b, pct, msg) => assert.ok(Math.abs(a - b) <= Math.abs(b) * pct, `${msg ?? ''} 期望 ${b}（±${pct * 100}%），实际 ${a}`)

const cart = (w, state = {}) => addItem(w, 'cart', 0, 0, { theta: 15, mu: 0.1, m: 200, s: 0, v: 0, t: 0, running: false, done: false, ...state })
/** 释放小车，一直推进到滑到木板底端，返回 state。 */
function slide(w, it) {
  it.state.running = true
  for (let i = 0; i < 2000 && !it.state.done; i++) stepMechanics2(w, 0.02)
  return it.state
}

test('斜面小车：加速度 a = g(sin θ − μcos θ)，下滑时间 √(2s/a)，末速度 √(2as)', () => {
  const w = createWorld()
  const it = cart(w)
  const a = cartAccel(w.env.g, 15, 0.1)
  rel(a, 9.8 * (Math.sin((15 * Math.PI) / 180) - 0.1 * Math.cos((15 * Math.PI) / 180)), 0.01, '理论加速度')

  it.state.running = true
  stepMechanics2(w, 0.5)
  rel(it.state.v, a * 0.5, 0.01, '释放 0.5 s 后的速度 v = a·t')
  rel(it.state.s, 0.5 * a * 0.25 * 100, 0.01, '释放 0.5 s 后的位移 s = ½at²')
  near(it.state.t, 0.5, 1e-9, '时间')
  assert.equal(it.state.done, false)

  const s = slide(w, it)
  assert.ok(s.done, '滑到了木板底端')
  near(s.s, CART_LEN, 1e-9, '下滑距离')
  rel(s.t, Math.sqrt((2 * 0.5) / a), 0.02, '下滑时间')
  rel(s.v, Math.sqrt(2 * a * 0.5), 0.02, '末速度')
  // 滑到底之后不再动
  const t0 = s.t, v0 = s.v
  stepMechanics2(w, 1)
  assert.equal(s.t, t0); assert.equal(s.v, v0); assert.equal(s.s, CART_LEN)
})

test('斜面小车：摩擦太大（θ=5°、μ=0.4）时释放后不动', () => {
  const w = createWorld()
  const it = cart(w, { theta: 5, mu: 0.4 })
  assert.ok(cartAccel(w.env.g, 5, 0.4) <= 0, 'a ≤ 0')
  it.state.running = true
  for (let i = 0; i < 50; i++) stepMechanics2(w, 0.1)
  assert.equal(it.state.s, 0); assert.equal(it.state.v, 0); assert.equal(it.state.t, 0)
  assert.equal(it.state.done, false)
  // 换个大倾角就能滑
  it.state.theta = 30
  const s = slide(w, it)
  assert.ok(s.done && s.s === CART_LEN)
})

test('斜面小车：改变配重不改变加速度和下滑时间', () => {
  const run = (m) => {
    const w = createWorld()
    const it = cart(w, { m })
    stepMechanics2(w, 0.5)
    assert.equal(it.state.s, 0, '没释放时不动')
    return slide(w, it)
  }
  const a = run(100), b = run(300)
  near(a.t, b.t, 1e-9, '下滑时间')
  near(a.v, b.v, 1e-9, '末速度')
  near(cartAccel(9.8, 15, 0.1), cartAccel(9.8, 15, 0.1), 0)
})

test('斜面小车：月球重力（g=1.6）下加速度按比例变小，下滑时间按比例变长', () => {
  const earth = createWorld()
  const moon = createWorld()
  moon.env.g = 1.6
  const aE = cartAccel(earth.env.g, 15, 0.1), aM = cartAccel(moon.env.g, 15, 0.1)
  rel(aM, aE * (1.6 / 9.8), 0.01, '加速度')
  const sE = slide(earth, cart(earth)), sM = slide(moon, cart(moon))
  rel(sM.t, sE.t * Math.sqrt(9.8 / 1.6), 0.02, '下滑时间')
  rel(sM.v, sE.v * Math.sqrt(1.6 / 9.8), 0.02, '末速度')
})

test('天平：两边各 100 g 时停在水平；左 200 g 右 100 g 时左端下沉', () => {
  const w = createWorld()
  const bal = addItem(w, 'balance', 0, 0, { mL: 0, mR: 0, tilt: 0, w: 0, settled: true })
  const l = addItem(w, 'weight', -1, 0, { m: 100 }), r = addItem(w, 'weight', 1, 0, { m: 100 })
  attach(w, l.id, bal.id, 'left'); attach(w, r.id, bal.id, 'right')
  for (let i = 0; i < 60; i++) stepMechanics2(w, 0.1)
  assert.ok(Math.abs(bal.state.tilt) < 0.002, `平衡时 |tilt| = ${Math.abs(bal.state.tilt)}`)
  assert.equal(bal.state.settled, true)
  assert.equal(bal.state.mL, 100); assert.equal(bal.state.mR, 100)

  // 左边加到 200 g：横梁摆过去，最后左端下沉
  l.state.m = 200
  for (let i = 0; i < 100; i++) stepMechanics2(w, 0.1)
  assert.ok(bal.state.tilt > 0.05, `左重时 tilt = ${bal.state.tilt}`)
  near(bal.state.tilt, balanceTarget(200, 100), 0.002, '停在平衡角')
  assert.equal(bal.state.settled, true)
  assert.equal(bal.state.mL, 200)

  // 托盘位置跟着横梁走：左盘比右盘低
  const pl = balanceSlot('left', bal.state.tilt), pr = balanceSlot('right', bal.state.tilt)
  assert.ok(pl[1] < pr[1], '左盘更低')
  near(pr[0], -pl[0], 1e-12, '左右对称')
})

test('天平：改变 g 不影响平衡状态；取走砝码后回到水平', () => {
  const tiltOf = (g) => {
    const w = createWorld()
    w.env.g = g
    const bal = addItem(w, 'balance', 0, 0, { mL: 0, mR: 0, tilt: 0, w: 0, settled: true })
    const l = addItem(w, 'weight', -1, 0, { m: 300 }), r = addItem(w, 'block', 1, 0, { m: 100 })
    attach(w, l.id, bal.id, 'left'); attach(w, r.id, bal.id, 'right')
    for (let i = 0; i < 100; i++) stepMechanics2(w, 0.1)
    return { ...bal.state }
  }
  const earth = tiltOf(9.8), moon = tiltOf(1.6)
  near(moon.tilt, earth.tilt, 1e-12, '月球上的偏角')
  assert.equal(moon.settled, earth.settled)
  assert.ok(earth.tilt > 0.05)

  // 右边换成同样重的冰块：平衡；冰化掉一点就偏回左边
  const w = createWorld()
  const bal = addItem(w, 'balance', 0, 0, { mL: 0, mR: 0, tilt: 0, w: 0, settled: true })
  const l = addItem(w, 'weight', -1, 0, { m: 100 }), r = addItem(w, 'ice', 1, 0, { m: 100 })
  attach(w, l.id, bal.id, 'left'); attach(w, r.id, bal.id, 'right')
  for (let i = 0; i < 60; i++) stepMechanics2(w, 0.1)
  assert.ok(Math.abs(bal.state.tilt) < 0.002 && bal.state.settled)
  r.state.m = 40
  for (let i = 0; i < 100; i++) stepMechanics2(w, 0.1)
  assert.ok(bal.state.tilt > 0.05, `右盘变轻后 tilt = ${bal.state.tilt}`)
})

test('力学二组：坏数据（缺字段、NaN、Infinity、怪 dt）不抛异常，结果都是有限数', () => {
  const w = createWorld()
  const c1 = addItem(w, 'cart', 0, 0, {}) // 缺字段
  const c2 = addItem(w, 'cart', 1, 0, { theta: NaN, mu: NaN, m: NaN, s: NaN, v: NaN, t: NaN, running: true, done: false })
  const c3 = addItem(w, 'cart', 2, 0, { theta: Infinity, mu: -Infinity, m: 'abc', s: -5, v: -1, t: -1, running: true, done: false })
  const b1 = addItem(w, 'balance', 3, 0, {})
  const b2 = addItem(w, 'balance', 4, 0, { mL: NaN, mR: Infinity, tilt: NaN, w: NaN, settled: false })
  const junk = addItem(w, 'weight', 5, 0, null) // 别的组的器材，state 坏了
  attach(w, junk.id, b1.id, 'left')
  const junk2 = addItem(w, 'ice', 6, 0, { m: NaN })
  attach(w, junk2.id, b2.id, 'right')
  w.items.push({ id: 999, type: 'cart', x: 0, z: 0, rot: 0, host: null, state: null })

  for (const dt of [0.02, 2, 5, -1, NaN, Infinity]) stepMechanics2(w, dt)
  stepMechanics2({ items: null }, 0.1)
  stepMechanics2(null, 0.1)
  stepMechanics2(w, 0.1)

  for (const it of w.items) {
    if (!it.state || (it.type !== 'cart' && it.type !== 'balance')) continue // 别的组的器材我们不碰
    for (const k of Object.keys(it.state)) {
      const v = it.state[k]
      if (typeof v === 'number') assert.ok(Number.isFinite(v), `${it.type}.${k} = ${v}`)
    }
  }
  assert.equal(c1.state.theta, 15); assert.equal(c1.state.mu, 0.1); assert.equal(c1.state.m, 200)
  assert.equal(c1.state.s, 0, '没释放的小车不动')
  // c2 / c3 的坏值被兜成默认值（θ=15°、μ=0.1），而且它们是释放着的：照常滑到木板底端
  assert.equal(c2.state.theta, 15); assert.equal(c2.state.mu, 0.1)
  assert.equal(c2.state.s, CART_LEN); assert.equal(c2.state.done, true)
  assert.ok(c3.state.s >= 0 && c3.state.s <= CART_LEN && c3.state.v >= 0)
  assert.equal(b1.state.mL, 0); assert.equal(b1.state.mR, 0)
  assert.ok(Number.isFinite(b2.state.tilt))
  assert.equal(junk.state, null, '别的组的器材 state 不动')
})
