import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 生物仿真（种子萌发与光合作用）：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld, registerStep, stepWorld } = await import('../shared/studio/world.js')
const chem = await import('../shared/studio/chem.js')
const bio = await import('../shared/studio/bio-plant.js')
const { addReagent, gas, mol, newSol, stepChem } = chem
const { LAMP_REACH, PETRI_CAP, SEED_FLOOD, SEED_STAGES, SEED_WET, co2Level, dishCount, lampLight, lightAt, photoTemp, seedLook, seedStatus, stepBioPlant, sunLight } = bio

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const petri = (w, patch = {}) => addItem(w, 'petri', 0, 0, { water: 0, Tw: 25, ...newSol(PETRI_CAP), ...patch })
const seed = (w, patch = {}) => addItem(w, 'seed', 1, 0, { stage: 0, water: 0, hours: 0, alive: true, root: 0, shoot: 0, dev: 0, ...patch })
const beaker = (w, patch = {}) => addItem(w, 'beaker', 0, 0, { water: 200, Tw: 25, ice: 0, boil: false, heated: false, ...newSol(250), ...patch })
const elodea = (w, patch = {}) => addItem(w, 'elodea', 0, 0, { o2: 0, co2: 0, rate: 0, ...patch })
const lamp = (w, x, z, patch = {}) => addItem(w, 'lamp', x, z, { on: true, power: 1, ...patch })
const seeded = (w, patch = {}) => {
  if (patch.Tw === undefined) w.env.temp = 25 // 给了皿温就按给的环境温度走
  const d = petri(w, { water: 5, ...patch })
  const s = seed(w)
  attach(w, s.id, d.id, 'seed1')
  return { d, s }
}
const planted = (w, patch = {}) => {
  const b = beaker(w, patch)
  const e = elodea(w)
  attach(w, e.id, b.id, 'plant')
  return { b, e }
}
/** 走一小步（默认 2 秒，和引擎里每一步的上限一样），返回金鱼藻的净光合速率。 */
const tick = (w, dt = 2) => { stepChem(w, dt); stepBioPlant(w, dt); return w.items.find((i) => i.type === 'elodea').state.rate }
/** 推进 hours 小时：每步 10 分钟（chem.js 内部还会再细分）。 */
const run = (w, hours) => { for (let t = 0; t < hours * 3600 - 1e-6; t += 600) { stepChem(w, 600); stepBioPlant(w, 600) } }
const finite = (s) => Object.values(s).every((v) => typeof v !== 'number' || Number.isFinite(v))

test('生物：菜豆种子在最适温度下按阶段萌发（吸水 12 h → 胚根 24 h → 胚轴 48 h → 子叶展开 72 h → 真叶 96 h）', () => {
  const w = createWorld('biology')
  const { d, s } = seeded(w)
  run(w, 1)
  assert.equal(s.state.stage, 1, '一沾水就开始吸水膨胀')
  assert.ok(s.state.water > 0.05 && s.state.water < 0.15, `1 小时吸水量 ${s.state.water}`)
  run(w, 11)
  near(s.state.water, 1, 1e-9, '12 小时吸足水')
  assert.equal(s.state.stage, 1, '吸足水后还要等胚根突破种皮')
  run(w, 12.5)
  assert.equal(s.state.stage, 2, '24 小时后胚根突破种皮')
  assert.ok(s.state.root > 0 && s.state.shoot === 0, `胚根 ${s.state.root} cm`)
  run(w, 24)
  assert.equal(s.state.stage, 3, '48 小时后胚轴伸长')
  assert.ok(s.state.shoot > 0, `胚轴 ${s.state.shoot} cm`)
  assert.ok(seedLook(s.state).lift > 0 && seedLook(s.state).open === 0, '子叶被顶起来，还没张开')
  run(w, 24)
  assert.equal(s.state.stage, 4, '72 小时后子叶展开')
  assert.ok(seedLook(s.state).open > 0)
  run(w, 24)
  assert.equal(s.state.stage, 5, '96 小时后长出真叶')
  assert.ok(seedLook(s.state).leaf > 0)
  near(s.state.hours, 96.5, 0.01, '萌发时数')
  near(s.state.dev, 96.5, 0.01, '最适温度下发育时数 = 萌发时数')
  assert.ok(s.state.root > 4 && s.state.root < 6 && s.state.shoot > 3 && s.state.shoot < 5, `根 ${s.state.root} cm、茎 ${s.state.shoot} cm`)
  assert.equal(SEED_STAGES[s.state.stage], '真叶')
  assert.deepEqual(dishCount(w, d), { seeds: 1, sprouted: 1 })
  assert.ok(d.state.water > 1 && d.state.water < 5, '水膜蒸发、种子吸水后还剩一些')
})

test('生物：缺水不萌发；中途干了就停，补上水再接着长', () => {
  const w = createWorld('biology')
  w.env.temp = 25
  const d = petri(w, { water: 0 })
  const s = seed(w)
  attach(w, s.id, d.id, 'seed1')
  run(w, 72)
  assert.deepEqual(s.state, { stage: 0, water: 0, hours: 0, alive: true, root: 0, shoot: 0, dev: 0 }, '没水：干种子不变')
  assert.equal(seedStatus(w, s), 'dry')
  d.state.water = 0.15 // 不到 0.2 g，还是吸不到
  run(w, 24)
  assert.equal(s.state.stage, 0)

  d.state.water = 6
  run(w, 30)
  assert.equal(s.state.stage, 2, '补上水就开始萌发')
  const hours = s.state.hours
  d.state.water = 0 // 晾干
  run(w, 48)
  assert.equal(s.state.hours, hours, '缺水期间萌发时数不走')
  assert.equal(s.state.stage, 2)
  d.state.water = 6
  run(w, 30)
  assert.equal(s.state.stage, 3, '补上水接着长')
})

test('生物：低温不萌发（低于 5 ℃ 种子失活），8 ℃ 能萌发但很慢', () => {
  const w = createWorld('biology')
  const { s } = seeded(w, { Tw: 2 })
  w.env.temp = 2
  run(w, 120)
  assert.equal(s.state.stage, 0)
  assert.equal(s.state.alive, false, '2 ℃：失活')
  assert.equal(s.state.hours, 0)
  assert.equal(seedStatus(w, s), 'dead')

  const w2 = createWorld('biology')
  w2.env.temp = 4
  const cold = seeded(w2, { Tw: 4 }).s
  run(w2, 24)
  assert.equal(cold.state.alive, false, '4 ℃：失活')

  const w3 = createWorld('biology')
  w3.env.temp = 8
  const cool = seeded(w3, { Tw: 8 }).s
  run(w3, 48)
  assert.equal(cool.state.stage, 1, '8 ℃：能萌发，只是慢')
  assert.ok(cool.state.alive && cool.state.dev > 5 && cool.state.dev < 10, `8 ℃ 两天的发育时数 ${cool.state.dev}`)
  assert.ok(cool.state.hours > 47, '萌发时数照常走')
  assert.equal(seedStatus(w3, cool), 'ok')
})

test('生物：高温失活（高于 40 ℃ 种子失活，之后不再变化）', () => {
  const w = createWorld('biology')
  const { d, s } = seeded(w)
  run(w, 30)
  assert.equal(s.state.stage, 2)
  const before = { ...s.state }
  d.state.Tw = 45
  w.env.temp = 45
  run(w, 1)
  assert.equal(s.state.alive, false, '45 ℃：失活')
  run(w, 72)
  assert.deepEqual(s.state, { ...before, alive: false }, '失活后不再变化')

  const w2 = createWorld('biology')
  w2.env.temp = 38
  const hot = seeded(w2, { Tw: 38 }).s
  run(w2, 24)
  assert.ok(hot.state.alive && hot.state.stage >= 1, '38 ℃ 还能萌发')
  assert.ok(hot.state.dev < 10, `38 ℃ 一天只长到 ${hot.state.dev}`)
})

test('生物：吸水膨胀——种子从培养皿里吸水，温度越低吸得越慢；水太多淹没会缺氧', () => {
  const w = createWorld('biology')
  const { d, s } = seeded(w)
  run(w, 6)
  near(s.state.water, 0.5, 1e-6, '25 ℃ 6 小时吸了一半')
  assert.ok(seedLook(s.state).swell > 1.09 && seedLook(s.state).swell < 1.11, '吸水后种子变大')
  assert.ok(d.state.water < 5 && d.state.water > 4.5, `种子吸走一点水、水膜蒸发一点，剩 ${d.state.water}`)

  const rate = (T, hours) => {
    const c = createWorld('biology')
    c.env.temp = T
    const sd = seeded(c, { Tw: T }).s
    run(c, hours)
    return sd.state.water / (hours / 12)
  }
  near(rate(25, 6), 1, 1e-6, '25 ℃：12 小时吸足')
  near(rate(15, 6), 0.5, 1e-6, '15 ℃：慢一半')
  near(rate(10, 6), 0.25, 1e-6, '10 ℃：慢到 1/4')
  near(rate(35, 6), 1 / 3, 1e-6, '35 ℃：慢到 1/3')

  // 水太多：淹没缺氧，不萌发，但不失活
  const w2 = createWorld('biology')
  const flooded = seeded(w2, { water: SEED_FLOOD + 10 })
  run(w2, 72)
  assert.equal(flooded.s.state.stage, 0)
  assert.equal(flooded.s.state.alive, true)
  assert.equal(seedStatus(w2, flooded.s), 'flood')
  assert.ok(flooded.d.state.water <= PETRI_CAP && flooded.d.state.water > SEED_FLOOD, '培养皿装水有上限')
})

test('生物：光合作用只在有光时放氧（正午放氧，夜里只呼吸）', () => {
  const w = createWorld('biology')
  w.env.hour = 12
  const { b, e } = planted(w)
  addReagent(b.state, 'nahco3', 5)
  assert.ok(sunLight(12) > 0.99 && sunLight(0) === 0 && sunLight(6) === 0 && sunLight(18) === 0 && sunLight(23) === 0)
  const noon = tick(w)
  assert.ok(noon > 5e-7, `正午净光合 ${noon} mol/s`)
  assert.ok(e.state.o2 > 0 && e.state.co2 > 0, '累计放出 O₂、吸收 CO₂')
  assert.ok(e.state.rate > 0 && Math.abs(e.state.rate - noon) < 1e-12)
  assert.ok(gas(b.state, 'o2') > 0 && b.state.bubbling > 1e-7, '氧气记到烧杯里，冒泡')
  assert.ok(mol(b.state, 'hco3') < 2.5e-3, '光合作用消耗水里的 HCO₃⁻')
  assert.ok(lightAt(w, e) > 0.99)

  const night = createWorld('biology')
  night.env.hour = 0
  const p = planted(night)
  addReagent(p.b.state, 'nahco3', 5)
  const r = tick(night)
  assert.ok(r < 0, `夜里净光合为负：${r}`)
  assert.ok(p.e.state.o2 < 0 && p.e.state.co2 < 0, '夜里净耗氧、净放出 CO₂')
  assert.equal(p.b.state.bubbling, 0, '夜里不冒泡')
  assert.equal(lightAt(night, p.e), 0)
})

test('生物：光合作用随光照增强而加快；台灯在夜里也能让金鱼藻放氧，离远了就照不到', () => {
  const rates = [0.3, 0.6, 1].map((power) => {
    const w = createWorld('biology')
    w.env.hour = 0
    const { b, e } = planted(w)
    addReagent(b.state, 'nahco3', 5)
    lamp(w, 1.5, -0.2, { power }) // 离金鱼藻 1.2 个单位
    const r = tick(w)
    assert.ok(e.state.o2 > 0, `台灯（亮度 ${power}）照着：放氧`)
    return r
  })
  assert.ok(rates[0] > 0 && rates[0] < rates[1] && rates[1] < rates[2], `弱 < 中 < 强：${rates}`)
  assert.ok(rates[2] > 8e-7)

  // 同一盏灯，离得越近越亮
  const at = (d) => {
    const w = createWorld('biology')
    const { b } = planted(w)
    addReagent(b.state, 'nahco3', 5)
    lamp(w, 0.3 + d, -0.2)
    return lampLight(w, 0.3, -0.2)
  }
  assert.ok(at(0.5) > at(2) && at(2) > at(3.5) && at(3.5) > 0, '越近越亮')
  assert.equal(at(LAMP_REACH), 0, '4 个单位以外照不到')

  // 关灯、或者放远了：夜里还是只呼吸
  const off = createWorld('biology')
  off.env.hour = 0
  const p = planted(off)
  addReagent(p.b.state, 'nahco3', 5)
  lamp(off, 1.5, -0.2, { on: false })
  assert.ok(tick(off) < 0, '灯关着：不放氧')
  const far = createWorld('biology')
  far.env.hour = 0
  const q = planted(far)
  addReagent(q.b.state, 'nahco3', 5)
  lamp(far, 0.3 + 5, -0.2)
  assert.ok(tick(far) < 0, '灯离得远：不放氧')
})

test('生物：CO₂ 浓度影响光合速率——加碳酸氢钠越快，耗尽后回落到清水的水平；低于补偿点净光合为负', () => {
  const rate = (ml) => {
    const w = createWorld('biology')
    w.env.hour = 12
    const { b, e } = planted(w)
    if (ml > 0) addReagent(b.state, 'nahco3', ml)
    return { r: tick(w), w, b, e }
  }
  const plain = rate(0), little = rate(1), more = rate(5)
  assert.ok(plain.r > 0 && plain.r < little.r && little.r < more.r, `清水 ${plain.r} < 1 mL ${little.r} < 5 mL ${more.r}`)
  assert.ok(co2Level(plain.b.state) < co2Level(little.b.state) && co2Level(little.b.state) < co2Level(more.b.state))
  assert.ok(more.r > 5 * plain.r, '加了碳酸氢钠快得多')

  // 碳酸氢钠被光合作用耗尽以后，速率回落到清水的水平
  const { w, b, e } = more
  run(w, 2)
  assert.ok(mol(b.state, 'hco3') < 1e-6, `两小时后 HCO₃⁻ 耗尽：${mol(b.state, 'hco3')}`)
  const after = tick(w)
  near(after, plain.r, 0.1 * plain.r, '耗尽后的速率')

  // 低于补偿点：清晨的弱光下，清水里的 CO₂ 不够抵消呼吸，净光合为负；补一点 CO₂ 就转正
  const dim = createWorld('biology')
  dim.env.hour = 6.5
  const p = planted(dim)
  const weak = tick(dim)
  assert.ok(weak < 0, `弱光 + 清水：净光合为负（${weak}）`)
  assert.ok(p.e.state.rate < 0 && p.e.state.o2 < 0)
  addReagent(p.b.state, 'nahco3', 0.5)
  assert.ok(tick(dim) > 0, '补一点碳酸氢钠：转正')
})

test('生物：光合作用有最适温度（25 ℃ 最快，偏离越远越慢），夜里净耗氧', () => {
  const rate = (T) => {
    const w = createWorld('biology')
    w.env.hour = 12
    const { b } = planted(w, { Tw: T })
    addReagent(b.state, 'nahco3', 5)
    return tick(w)
  }
  const r25 = rate(25), r15 = rate(15), r35 = rate(35), r10 = rate(10)
  assert.ok(r25 > r15 && r25 > r35 && r15 > r10 && r35 > r10, `10 ℃ ${r10} < 15 ℃ ${r15} < 25 ℃ ${r25}；35 ℃ ${r35}`)
  assert.ok(r15 > 0.4 * r25 && r35 > 0.4 * r25)
  assert.equal(photoTemp(45), 0, '45 ℃：光合作用停止')
  assert.ok(rate(45) < 0, '45 ℃：只剩呼吸，净耗氧')

  // 夜里：没有光，净效应是耗氧
  const w = createWorld('biology')
  w.env.hour = 23
  const { b, e } = planted(w)
  addReagent(b.state, 'nahco3', 5)
  const o2 = e.state.o2
  run(w, 1)
  assert.ok(e.state.rate < 0, `夜里净光合 ${e.state.rate}`)
  assert.ok(e.state.o2 < o2 && e.state.co2 < 0, '一小时耗掉一些 O₂、放出 CO₂')
  assert.ok(gas(b.state, 'o2') < 1e-7 && b.state.bubbling === 0, '烧杯里没有氧气冒出来')
  assert.ok(mol(b.state, 'co2') < 1e-9, '呼吸放出的 CO₂ 不进溶液（不留给光合作用）')
})

test('生物：培养皿是容器——滴管挂上来滴水，水膜变厚；种子吸走的水从培养皿里扣', () => {
  const w = createWorld('biology')
  w.env.temp = 25
  const d = petri(w, { water: 0 })
  const dropper = addItem(w, 'dropper', 0, 0, { reagent: 'water', ml: 5, dripping: false })
  attach(w, dropper.id, d.id, 'drop')
  stepChem(w, 2)
  stepBioPlant(w, 2)
  near(d.state.water, 1, 0.01, '2 秒滴 1 g 水')
  near(dropper.state.ml, 4, 1e-9)
  // 装满就滴不进去了
  d.state.water = PETRI_CAP
  stepChem(w, 5)
  near(dropper.state.ml, 4, 1e-9)
  assert.equal(d.state.water, PETRI_CAP)
  assert.equal(d.state.cap, PETRI_CAP)

  dropper.state.ml = 0 // 滴管空了，免得它接着往里滴
  d.state.water = 6 // 倒掉大半，留一层水膜
  w.env.humidity = 100 // 空气湿透：水膜不蒸发，差值全是种子吸走的
  const s = seed(w)
  attach(w, s.id, d.id, 'seed3')
  const before = d.state.water
  run(w, 12)
  near(before - d.state.water, 0.08, 0.02, '一粒种子吸走约 0.08 g 水')
  assert.ok(s.state.water > 0.99)
})

test('生物：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld('biology')
  w.env.temp = NaN
  w.env.hour = 'x'
  w.env.humidity = Infinity
  const d = addItem(w, 'petri', 0, 0, { water: NaN, Tw: 'x' })
  addItem(w, 'seed', 1, 0, { stage: 'a', water: Infinity, hours: NaN, alive: 'no', root: -5, shoot: null, dev: NaN })
  addItem(w, 'seed', 1, 0, null)
  addItem(w, 'elodea', 2, 0, { o2: NaN, co2: 'x', rate: Infinity })
  addItem(w, 'beaker', 3, 0, { water: 100, Tw: NaN, ...newSol(250) })
  addItem(w, 'lamp', 4, 0, { on: 'yes', power: NaN })
  const dropper = addItem(w, 'dropper', 0, 0, { reagent: 'water', ml: NaN })
  attach(w, dropper.id, d.id, 'drop')
  w.items.push({ id: 999, type: 'seed', x: 0, z: 0, rot: 0, host: { id: 12345, slot: 'seed1' }, state: undefined })
  w.items.push({ id: 1000, type: 'elodea', x: 0, z: 0, rot: 0, host: { id: 999, slot: 'plant' }, state: { o2: NaN } })
  w.items.push(null)
  assert.doesNotThrow(() => stepBioPlant(w, 2), '列表里混进空项也不抛异常')
  w.items.pop()

  assert.doesNotThrow(() => {
    stepChem(w, 2)
    stepBioPlant(w, 2)
    stepBioPlant(w, 1e9) // 步长再大也不炸
    stepBioPlant(w, NaN)
    stepBioPlant(w, -1)
    stepBioPlant(w, 0)
    stepBioPlant(null, 2)
    stepBioPlant({}, 2)
  })
  // 滴管是另一组写的（ml 是 NaN 时 chem.js 不改它），这里只查自己这几件
  for (const it of w.items) if (it && it.type !== 'dropper') assert.ok(finite(it.state), `${it.type} ${JSON.stringify(it.state)}`)
  assert.ok(d.state.water >= 0 && d.state.water <= PETRI_CAP)
  const lampState = w.items.find((i) => i.type === 'lamp').state
  assert.equal(lampState.on, true)
  assert.ok(lampState.power >= 0 && lampState.power <= 1)
  assert.equal(SEED_WET < SEED_FLOOD, true)
})

test('生物：大步长（2 秒 × 1 万倍 ≈ 5.6 小时）和小步长的结果一致', () => {
  const build = () => {
    const w = createWorld('biology')
    w.env.temp = 25
    const d = petri(w, { water: 6 })
    const a = seed(w), b = seed(w)
    attach(w, a.id, d.id, 'seed1')
    attach(w, b.id, d.id, 'seed6')
    return { w, d, a, b }
  }
  const small = build(), big = build()
  for (let i = 0; i < 90000; i++) stepBioPlant(small.w, 2) // 50 小时，每步 2 秒
  for (let i = 0; i < 9; i++) stepBioPlant(big.w, 20000) // 50 小时，每步 5.6 小时
  for (const k of ['stage', 'water', 'root', 'shoot', 'dev']) {
    near(big.a.state[k], small.a.state[k], 0.02, `种子的 ${k}`)
    near(big.b.state[k], big.a.state[k], 1e-9, `两粒种子长成一样：${k}`)
  }
  near(big.d.state.water, small.d.state.water, 0.01, '培养皿的水量')
  assert.equal(small.a.state.stage, 3)

  // 乱序的大步长：先走一大步，再走很多小步
  const mixed = build()
  stepBioPlant(mixed.w, 1e6)
  stepBioPlant(mixed.w, 0.01)
  assert.equal(mixed.a.state.stage, 5)
  assert.ok(mixed.a.state.root <= 6 && mixed.a.state.shoot <= 5 && mixed.a.state.dev <= 240, '长成后不再变长')
  assert.ok(finite(mixed.a.state) && finite(mixed.d.state))
})

test('生物：和世界推进接起来（生物实验室里种子萌发、金鱼藻放氧；物理实验室不受影响）', () => {
  registerStep('biology', stepChem)
  registerStep('biology', stepBioPlant)
  const w = createWorld('biology')
  w.env.temp = 25
  w.env.hour = 12
  const { d, s } = seeded(w)
  const { e } = planted(w)
  for (let i = 0; i < 1800; i++) stepWorld(w, 2) // 1 小时
  assert.equal(s.state.stage, 1, '种子在吸水')
  assert.ok(s.state.hours > 0.99 && s.state.hours < 1.01, `萌发时数 ${s.state.hours}`)
  assert.ok(e.state.o2 > 0, '金鱼藻在放氧')
  assert.ok(seedStatus(w, s) === 'ok' && dishCount(w, d).seeds === 1)

  const p = createWorld()
  const k = addItem(p, 'seed', 0, 0, { stage: 0, water: 0, hours: 0, alive: true, root: 0, shoot: 0 })
  stepWorld(p, 3600)
  assert.equal(k.state.hours, 0, '物理实验室里的种子不变')
})
