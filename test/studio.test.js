import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室的仿真内核：纯函数，直接在 Node 里跑。
const { addItem, attach, childrenOf, connect, createWorld, detach, itemById, registerStep, removeItem, restore, serialize, stepWorld } = await import('../shared/studio/world.js')
const { boilPoint, equilibrium, stepThermal } = await import('../shared/studio/thermal.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)

test('热学：沸点随大气压降低而降低', () => {
  near(boilPoint(101.325), 100, 0.05, '标准大气压')
  near(boilPoint(60), 85.6, 0.4, '60 kPa')
  assert.ok(boilPoint(30) < boilPoint(60) && boilPoint(60) < boilPoint(101.325))
})

test('热学：酒精灯加热水，升温符合 Q = cmΔt（略小一点，因为散热和蒸发）', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 22 })
  attach(w, beaker.id, burner.id, 'top')
  stepThermal(w, 60)
  const ideal = 22 + (120 * 60) / (200 * 4.186)
  near(beaker.state.Tw, ideal, 0.5, '加热 60 s 的水温')
  assert.ok(beaker.state.heated && !beaker.state.boil)
})

test('热学：没点火时不升温；点燃才升温', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: false })
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 22 })
  attach(w, beaker.id, burner.id, 'top')
  stepThermal(w, 60)
  near(beaker.state.Tw, 22, 0.05, '没点火')
  burner.state.on = true
  stepThermal(w, 60)
  assert.ok(beaker.state.Tw > 29, '点火后升温')
})

test('热学：沸腾时温度停在沸点，水慢慢减少；气压低时沸点低、汽化更快', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 100 })
  attach(w, beaker.id, burner.id, 'top')
  stepThermal(w, 60)
  assert.ok(beaker.state.boil)
  near(beaker.state.Tw, 100, 0.1, '沸腾时的水温')
  const lost = 200 - beaker.state.water
  assert.ok(lost > 1 && lost < 4, `60 s 汽化的水 ${lost} g`)

  const high = createWorld()
  high.env.pressure = 60
  const b2 = addItem(high, 'burner', 0, 0, { on: true })
  const k2 = addItem(high, 'beaker', 0, 0, { water: 200, Tw: 100 })
  attach(high, k2.id, b2.id, 'top')
  stepThermal(high, 60)
  near(k2.state.Tw, 85.65, 0.2, '60 kPa 时的沸点')
  assert.ok(200 - k2.state.water > lost * 2, '低气压下汽化更快')
})

test('热学：热金属块放进冷水，末温符合量热方程', () => {
  const w = createWorld()
  w.env.temp = 20
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 20 })
  const block = addItem(w, 'block', 0, 0, { mat: 'al', m: 100, T: 100 })
  attach(w, block.id, beaker.id, 'in')
  stepThermal(w, 30)
  const ideal = equilibrium(100, 0.9, 100, 200, 4.186, 20)
  near(ideal, 27.77, 0.02, '理论末温')
  near(beaker.state.Tw, ideal, 0.3, '30 s 后的水温')
  near(block.state.T, beaker.state.Tw, 0.1, '金属块和水达到热平衡')
  // 比热容小的铜块放进去，末温更低
  const w2 = createWorld()
  w2.env.temp = 20
  const k2 = addItem(w2, 'beaker', 0, 0, { water: 200, Tw: 20 })
  const cu = addItem(w2, 'block', 0, 0, { mat: 'cu', m: 100, T: 100 })
  attach(w2, cu.id, k2.id, 'in')
  stepThermal(w2, 30)
  assert.ok(k2.state.Tw < beaker.state.Tw - 2, '铜块放热少，水温升得少')
})

test('热学：金属块直接在火上烧会升到几百度；冰在室温下融化', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const block = addItem(w, 'block', 0, 0, { mat: 'al', m: 100, T: 22 })
  attach(w, block.id, burner.id, 'top')
  stepThermal(w, 240)
  assert.ok(block.state.T > 150 && block.state.T < 400, `4 分钟后的金属块温度 ${block.state.T}`)

  const ice = addItem(w, 'ice', 0, 0, { m: 50, T: -5 })
  stepThermal(w, 600)
  assert.ok(ice.state.m < 50, '冰在融化')
  stepThermal(w, 20000)
  assert.ok(ice.state.melted && ice.state.m === 0, '冰最终全部融化')
})

test('热学：温度计插在液体里读液体温度，拿到空气里慢慢回到室温', () => {
  const w = createWorld()
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 50 })
  const th = addItem(w, 'thermometer', 0, 0, { T: 22 })
  attach(w, th.id, beaker.id, 'in')
  stepThermal(w, 20)
  near(th.state.T, beaker.state.Tw, 0.2, '插在 50 ℃ 水里')
  assert.ok(beaker.state.Tw > 49 && beaker.state.Tw < 50, '水在空气里会慢慢散热')
  detach(w, th.id, 2, 0)
  stepThermal(w, 60)
  near(th.state.T, 22, 1.5, '拿到 22 ℃ 的空气里 60 s 后')
})

test('热学：烧杯有两个卡位，温度计和金属块可以同时放在杯里', () => {
  const w = createWorld()
  w.env.temp = 20
  const beaker = addItem(w, 'beaker', 0, 0, { water: 200, Tw: 20 })
  const th = addItem(w, 'thermometer', 0, 0, { T: 20 })
  const block = addItem(w, 'block', 0, 0, { mat: 'al', m: 100, T: 100 })
  assert.equal(attach(w, th.id, beaker.id, 'in'), true)
  assert.equal(attach(w, block.id, beaker.id, 'in2'), true)
  stepThermal(w, 30)
  assert.ok(beaker.state.Tw > 27, `水温升到 ${beaker.state.Tw}`)
  near(block.state.T, beaker.state.Tw, 0.1, '金属块和水达到热平衡')
  near(th.state.T, beaker.state.Tw, 0.2, '温度计读的是水温')
})

test('世界：仿真按实验室登记；时间流速很快时拆成每步不超过 2 秒', () => {
  const calls = []
  registerStep('biology', (w, dt) => { calls.push(dt); w.time += 0 })
  const bio = createWorld('biology')
  stepWorld(bio, 5)
  assert.deepEqual(calls.map((d) => +d.toFixed(6)), [2, 2, 1], '5 秒拆成 2 + 2 + 1')
  assert.ok(Math.abs(bio.time - 5) < 1e-9)
  calls.length = 0
  const phy = createWorld()
  stepWorld(phy, 5)
  assert.equal(calls.length, 0, '物理实验室不跑生物的仿真')
  stepWorld(phy, 0)
  stepWorld(phy, -1)
  assert.ok(Math.abs(phy.time - 5) < 1e-9, 'dt 不是正数时什么都不做')
  assert.equal(createWorld().lab, 'physics')
  assert.equal(createWorld('chemistry').lab, 'chemistry')
})

test('世界：挂载、移除、连线、存读档', () => {
  const w = createWorld()
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const beaker = addItem(w, 'beaker', 1, 0, { water: 200, Tw: 22 })
  const th = addItem(w, 'thermometer', 2, 0, { T: 22 })
  assert.equal(attach(w, beaker.id, burner.id, 'top'), true)
  assert.equal(attach(w, th.id, beaker.id, 'in'), true)
  assert.equal(attach(w, burner.id, beaker.id, 'in'), false, '不能挂到自己的下属上（防环）')
  assert.equal(attach(w, burner.id, burner.id, 'top'), false, '不能挂到自己身上')
  assert.deepEqual(childrenOf(w, beaker.id).map((c) => c.id), [th.id])

  const bat = addItem(w, 'battery', -3, 0, {}), bulb = addItem(w, 'bulb', -3, 1, {})
  const wire = connect(w, { id: bat.id, t: 'p' }, { id: bulb.id, t: 'a' })
  assert.ok(wire, '连上一根导线')
  assert.equal(connect(w, { id: bulb.id, t: 'a' }, { id: bat.id, t: 'p' }), wire, '同一对接线柱重复连线只算一根')
  assert.equal(connect(w, { id: bat.id, t: 'p' }, { id: bat.id, t: 'p' }), null, '不能自己连自己')

  const data = JSON.parse(JSON.stringify(serialize(w)))
  stepWorld(w, 5)
  assert.ok(w.time > 0)

  const w2 = createWorld()
  assert.equal(restore(w2, data, new Set(['burner', 'beaker', 'thermometer', 'battery', 'bulb'])), true)
  assert.equal(w2.items.length, 5)
  assert.equal(w2.wires.length, 1)
  assert.deepEqual(w2.items.find((i) => i.type === 'thermometer').host, { id: w2.items.find((i) => i.type === 'beaker').id, slot: 'in' })
  assert.equal(w2.env.temp, w.env.temp)

  // 不认识的器材类型、坏掉的数据都丢掉，不会让读档失败
  const w3 = createWorld()
  assert.equal(restore(w3, { items: [{ id: 1, type: 'reactor', x: 0, z: 0 }, { id: 2, type: 'burner', x: 1, z: 1 }, null, { id: 4, type: 'beaker', x: 'x' }] }, new Set(['burner'])), true)
  assert.deepEqual(w3.items.map((i) => i.type), ['burner'])
  assert.equal(restore(w3, { items: 'nope' }, new Set(['burner'])), false)

  removeItem(w, burner.id)
  assert.equal(itemById(w, burner.id), null)
  assert.equal(beaker.host, null, '酒精灯被移除后，烧杯回到台面')
  assert.equal(w.wires.length, 1, '连在电池、灯泡上的导线还在')
  removeItem(w, bat.id)
  assert.equal(w.wires.length, 0, '器材移除时连在它上面的导线一并删掉')
})
