import test from 'node:test'
import assert from 'node:assert/strict'

// 热学补充器材（金属块 / 冰块 / 量筒）的仿真：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld } = await import('../shared/studio/world.js')
const { C_MAT, C_WATER, CONTAINER_CAP, addWater, emptyContainer, equilibrium, pourWater, refreezeIce, stepThermal } = await import('../shared/studio/thermal.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
/** 推进若干秒。引擎每帧最多推进 2 s，这里也按 2 s 一步走，和页面上一样。 */
const run = (w, seconds) => { for (let t = 0; t < seconds - 1e-9; t += 2) stepThermal(w, Math.min(2, seconds - t)) }
/** 每件器材的 state 里所有数字都必须是有限数。 */
const allFinite = (w) => {
  for (const it of w.items) {
    assert.ok(it.state && typeof it.state === 'object', `${it.type} 的 state 还在`)
    for (const [k, v] of Object.entries(it.state)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `${it.type}.${k} = ${v}`)
  }
}
const newCylinder = (w, state) => addItem(w, 'cylinder', 0, 0, { water: 50, Tw: 22, ice: 0, boil: false, heated: false, ...state })

test('量筒：装满 100 g 以后加不进水；倒掉、倒空都正常', () => {
  const w = createWorld()
  const cyl = newCylinder(w, { water: 50 })
  assert.equal(CONTAINER_CAP.cylinder, 100)
  assert.equal(addWater(cyl, 20), 20, '加 20 g')
  assert.equal(addWater(cyl, 20), 20, '再加 20 g')
  assert.equal(cyl.state.water, 90)
  assert.equal(addWater(cyl, 20), 10, '只剩 10 g 的空位')
  assert.equal(cyl.state.water, 100)
  assert.equal(addWater(cyl, 20), 0, '装满以后加不进去')
  assert.equal(addWater(cyl, 500), 0, '一次加很多也不会超过上限')
  assert.equal(cyl.state.water, 100)

  assert.equal(pourWater(cyl, 20), 20, '倒掉 20 g')
  assert.equal(cyl.state.water, 80)
  assert.equal(pourWater(cyl, 500), 80, '倒得比有的多：全倒掉')
  assert.equal(cyl.state.water, 0)
  assert.equal(pourWater(cyl, 20), 0, '空筒倒不出水')

  cyl.state.ice = 30
  addWater(cyl, 60)
  emptyContainer(cyl)
  assert.equal(cyl.state.water, 0)
  assert.equal(cyl.state.ice, 0, '倒空时容器里结的冰一起倒掉')

  // 烧杯还是 250 g 的上限
  const beaker = addItem(w, 'beaker', 2, 0, { water: 240, Tw: 22 })
  assert.equal(addWater(beaker, 50), 10)
  assert.equal(addWater(beaker, 50), 0)
  assert.equal(beaker.state.water, 250)
})

test('量筒：放在点燃的酒精灯上会升温，没点火时不升温', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: false })
  const cyl = newCylinder(w, { water: 100 })
  attach(w, cyl.id, burner.id, 'top')
  run(w, 60)
  near(cyl.state.Tw, 22, 0.2, '没点火')
  assert.equal(cyl.state.heated, false)

  burner.state.on = true
  run(w, 60)
  const ideal = 22 + (120 * 60) / (100 * C_WATER) // Q = cmΔt，不计散热和蒸发
  near(cyl.state.Tw, ideal, 1.5, '点燃后加热 60 s 的水温')
  assert.ok(cyl.state.Tw > 35, `水温 ${cyl.state.Tw}`)
  assert.equal(cyl.state.heated, true)

  run(w, 600)
  assert.ok(cyl.state.boil, '继续加热会沸腾')
  near(cyl.state.Tw, 100, 0.2, '沸腾时停在沸点')
  assert.ok(cyl.state.water < 100, '沸腾会带走一部分水')
})

test('冰水混合物：冰在融化期间水温保持 0 ℃ 附近，融化后水温才上升；融化的冰变成水', () => {
  const w = createWorld()
  w.env.temp = 22
  const cyl = newCylinder(w, { water: 50, Tw: 20 })
  const ice = addItem(w, 'ice', 0, 0, { m: 50, T: -5, melted: false })
  attach(w, ice.id, cyl.id, 'in')

  run(w, 120)
  const melted = 50 - ice.state.m
  assert.ok(melted > 5 && !ice.state.melted, `冰在融化：还剩 ${ice.state.m} g`)
  near(cyl.state.Tw, 0, 0.5, '冰还没化完时的水温')
  near(cyl.state.water, 50 + melted, 0.2, '融化的冰让水量增加')

  let t = 120
  while (!ice.state.melted && t < 4000) { run(w, 2); t += 2 }
  assert.ok(ice.state.melted && ice.state.m === 0, '冰最终全部融化')
  near(cyl.state.Tw, 0, 0.5, '刚化完时的水温')
  near(cyl.state.water, 100, 0.5, '50 g 冰 + 50 g 水')

  const before = cyl.state.Tw
  run(w, 600)
  assert.ok(cyl.state.Tw > before + 3, `化完以后水温才上升：${before} → ${cyl.state.Tw}`)
})

test('量筒里的热金属块：末温符合量热方程（容差 0.5 ℃）', () => {
  const w = createWorld()
  w.env.temp = 20
  const cyl = newCylinder(w, { water: 100, Tw: 20 })
  const al = addItem(w, 'block', 0, 0, { mat: 'al', m: 50, T: 100 })
  attach(w, al.id, cyl.id, 'in')
  run(w, 20)
  const ideal = equilibrium(50, C_MAT.al, 100, 100, C_WATER, 20)
  near(ideal, 27.77, 0.02, '理论末温')
  near(cyl.state.Tw, ideal, 0.5, '量筒的水温')
  near(al.state.T, cyl.state.Tw, 0.2, '金属块和水达到热平衡')

  // 比热容小的铜块放进去，末温更低
  const w2 = createWorld()
  w2.env.temp = 20
  const cyl2 = newCylinder(w2, { water: 100, Tw: 20 })
  const cu = addItem(w2, 'block', 0, 0, { mat: 'cu', m: 50, T: 100 })
  attach(w2, cu.id, cyl2.id, 'in')
  run(w2, 20)
  near(cyl2.state.Tw, equilibrium(50, C_MAT.cu, 100, 100, C_WATER, 20), 0.5, '铜块对应的末温')
  assert.ok(cyl2.state.Tw < cyl.state.Tw - 2, '铜块放热少，水温升得少')
})

test('温度计插在量筒里读的是量筒的水温', () => {
  const w = createWorld()
  const cyl = newCylinder(w, { water: 50, Tw: 45 })
  const th = addItem(w, 'thermometer', 0, 0, { T: 22 })
  attach(w, th.id, cyl.id, 'in')
  run(w, 20)
  near(th.state.T, cyl.state.Tw, 0.2, '插在 45 ℃ 的水里')
  assert.ok(cyl.state.Tw < 45 && cyl.state.Tw > 44, '水在空气里会慢慢散热')

  // 量筒里放的是金属块时，温度计读金属块的温度
  const w2 = createWorld()
  const blk = addItem(w2, 'block', 0, 0, { mat: 'fe', m: 200, T: 60 })
  const th2 = addItem(w2, 'thermometer', 0, 0, { T: 22 })
  attach(w2, th2.id, blk.id, 'in')
  run(w2, 30)
  near(th2.state.T, blk.state.T, 0.5, '插在金属块上')
})

test('冰块放在台面上：室温下融化，室温低于 0 ℃ 时不融化；重新冻一块恢复初始状态', () => {
  const w = createWorld()
  w.env.temp = 22
  const ice = addItem(w, 'ice', 0, 0, { m: 50, T: -5, melted: false })
  run(w, 60)
  near(ice.state.T, 0, 0.01, '冰先升到 0 ℃')
  assert.ok(!ice.state.melted && ice.state.m > 0, '到了 0 ℃ 才开始融化')
  run(w, 600)
  assert.ok(ice.state.m < 50 && !ice.state.melted, `冰在融化：还剩 ${ice.state.m} g`)

  const cold = createWorld()
  cold.env.temp = -8
  const ice2 = addItem(cold, 'ice', 0, 0, { m: 50, T: -5, melted: false })
  run(cold, 600)
  assert.equal(ice2.state.m, 50, '室温低于 0 ℃：不融化')
  assert.equal(ice2.state.melted, false)
  assert.equal(ice2.state.T, -5, '温度也不变')

  // 重新冻一块：恢复初始状态
  refreezeIce(ice)
  assert.deepEqual(ice.state, { m: 50, T: -5, melted: false })
  refreezeIce(ice, 100)
  assert.deepEqual(ice.state, { m: 100, T: -5, melted: false })
  run(w, 20000)
  assert.ok(ice.state.melted && ice.state.m === 0, '冰最终全部融化')
})

test('坏数据（缺字段、NaN、负质量、怪材料名）不抛异常，结果都是有限数', () => {
  const w = createWorld()
  w.env.temp = 22
  const cyl = newCylinder(w, { water: 50, Tw: 30, ice: NaN }) // 缺 boil / heated，ice 是 NaN
  const blk = addItem(w, 'block', 0, 0, { mat: 'constructor', m: -20, T: NaN }) // 怪材料名 + 负质量
  const ice = addItem(w, 'ice', 0, 0, { m: NaN, T: Infinity, melted: false })
  const th = addItem(w, 'thermometer', 0, 0, {})
  attach(w, blk.id, cyl.id, 'in')
  attach(w, ice.id, cyl.id, 'in')
  attach(w, th.id, cyl.id, 'in')

  const cyl2 = newCylinder(w, { water: -50, Tw: NaN, ice: -5 }) // 负的水量
  const burner = addItem(w, 'burner', 3, 0, { on: true })
  const hot = addItem(w, 'block', 3, 0, { mat: 'cu', m: 100, T: 500 })
  attach(w, hot.id, burner.id, 'top')
  attach(w, cyl2.id, burner.id, 'top')

  const ghost = addItem(w, 'block', -3, 0, {}) // 整个 state 都不见了
  ghost.state = undefined
  const ghostIce = addItem(w, 'ice', -3, 1, { m: 50, T: -5, melted: false })
  ghostIce.state = null

  assert.doesNotThrow(() => run(w, 120))
  allFinite(w)
  assert.ok(cyl.state.water >= 0 && cyl2.state.water >= 0, '水量不会被算成负数')
  near(th.state.T, cyl.state.Tw, 0.5, '温度计读到的还是量筒里的水温')
  assert.equal(cyl2.state.heated, true, '量筒照常被加热')

  // 再来一轮：把 state 整个换成字符串
  ghost.state = '坏了'
  assert.doesNotThrow(() => run(w, 30))
  allFinite(w)
})
