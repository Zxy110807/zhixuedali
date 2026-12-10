import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 化学反应与药品：固体药品、金属与酸、碳酸盐与酸、置换、氢氧化铜分解、气体检验和导气管。
// 先加载化学内核，再加载这一组（反应在模块加载时登记进内核）。
const { addItem, attach, createWorld, registerStep, stepWorld } = await import('../shared/studio/world.js')
const chem = await import('../shared/studio/chem.js')
const metal = await import('../shared/studio/chem-metal.js')
const { addGas, addReagent, addSolid, gas, mol, newSol, solid, stepChem } = chem
const { DELIVERY_LEN, SOLID_DEFS, stepChemMetal } = metal

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const tube = (w, x = 0, patch = {}, z = 0) => addItem(w, 'tube', x, z, { water: 0, Tw: 22, ...newSol(20), ...patch })
const splint = (w, lit) => addItem(w, 'splint', 0, 0, { lit, pop: 0, popT: 0, outT: 0, rich: false })
const delivery = (w) => addItem(w, 'delivery', 0, 0, { to: 0, flow: 0 })
/** 推进 t 秒：内核和这一组各走每步不超过 2 秒的一步（和世界推进的节奏一样）。 */
const run = (w, t) => {
  for (let left = t; left > 1e-9; left -= 2) {
    const h = Math.min(2, left)
    stepChem(w, h)
    stepChemMetal(w, h)
  }
}
const finite = (s) => [s.ph, s.water, s.Tw, s.turbid, ...Object.values(s.sol ?? {}), ...Object.values(s.solid ?? {}), ...Object.values(s.gas ?? {})].every((v) => typeof v !== 'number' || Number.isFinite(v))
const blue = (hex) => parseInt(hex.slice(5, 7), 16) - parseInt(hex.slice(1, 3), 16) // 蓝减红：越大越蓝

test('化学：锌和盐酸反应产生氢气、消耗 H⁺，反应物不会减成负数', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'hcl', 10) // 10 mmol H⁺
  const z = addItem(w, 'zinc', 0, 0, { mol: 0.0076, used: 0 })
  attach(w, z.id, t.id, 'add')
  run(w, 0.1)
  near(solid(t.state, 'zn') + mol(t.state, 'zn'), 0.0076, 1e-9, '锌粒倒进试管（马上开始反应）')
  assert.equal(z.state.mol, 0)
  near(z.state.used, 0.0076, 1e-9, '记下已加入的量')
  const h0 = mol(t.state, 'h'), zn0 = mol(t.state, 'zn')
  run(w, 20)
  assert.ok(gas(t.state, 'h2') > 1e-4, `氢气 ${gas(t.state, 'h2')}`)
  assert.ok(t.state.bubbling > 1e-6, '冒泡')
  assert.ok(mol(t.state, 'h') < h0 - 1e-3, `H⁺ 被消耗 ${mol(t.state, 'h')}`)
  near(0.0076 - solid(t.state, 'zn'), mol(t.state, 'zn'), 1e-9, '锌守恒：少掉的锌 = Zn²⁺')
  near(h0 - mol(t.state, 'h'), 2 * (mol(t.state, 'zn') - zn0), 1e-9, '每 1 mol 锌消耗 2 mol H⁺')
  run(w, 3000)
  assert.ok(mol(t.state, 'h') >= 0 && mol(t.state, 'h') < 1e-6, `酸耗尽 ${mol(t.state, 'h')}`)
  assert.ok(solid(t.state, 'zn') > 1e-3 && gas(t.state, 'h2') >= 0, '锌粒有剩余（酸不够）')
  near(solid(t.state, 'zn') + mol(t.state, 'zn'), 0.0076, 1e-9)
})

test('化学：升温反应加快；铁和盐酸反应比锌慢', () => {
  const reacted = (id, T) => {
    const w = createWorld('chemistry')
    const t = tube(w, 0, { water: 10, Tw: T })
    addReagent(t.state, 'hcl', 10)
    addSolid(t.state, id, 0.0076)
    run(w, 5)
    return 0.0076 - solid(t.state, id)
  }
  const cold = reacted('zn', 20), hot = reacted('zn', 50), iron = reacted('fe', 20)
  assert.ok(cold > 1e-4, `20 ℃ 反应了 ${cold}`)
  assert.ok(hot > 2.5 * cold, `50 ℃ 反应了 ${hot}，20 ℃ 反应了 ${cold}`)
  assert.ok(iron > 1e-5 && iron < cold * 0.6, `铁 ${iron}，锌 ${cold}`)
})

test('化学：铜和稀盐酸不反应', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'hcl', 10)
  addSolid(t.state, 'cu', 0.0079)
  run(w, 120)
  near(solid(t.state, 'cu'), 0.0079, 1e-12, '铜片没少')
  near(mol(t.state, 'h'), 0.01, 1e-12, 'H⁺ 没少')
  assert.equal(gas(t.state, 'h2'), 0, '没有氢气')
  near(t.state.Tw, 22, 0.5, '不放热')
})

test('化学：大理石（碳酸钙）和盐酸反应产生 CO₂', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'hcl', 8) // 8 mmol H⁺：能溶掉 4 mmol 大理石
  addSolid(t.state, 'caco3', 0.005)
  run(w, 5)
  assert.ok(t.state.bubbling > 1e-6, '冒泡')
  assert.ok(gas(t.state, 'co2') > 1e-4, `CO₂ 攒在气相里 ${gas(t.state, 'co2')}`)
  assert.ok(mol(t.state, 'h') < 0.008 - 5e-4, 'H⁺ 被消耗')
  assert.ok(solid(t.state, 'caco3') < 0.005 - 1e-4, '大理石少了一些')
  near(solid(t.state, 'caco3') + mol(t.state, 'ca'), 0.005, 1e-9, '钙守恒')
  near(mol(t.state, 'ca'), 0.005 - solid(t.state, 'caco3'), 1e-9, '少掉的大理石变成 Ca²⁺')
  run(w, 600)
  assert.ok(mol(t.state, 'h') >= 0 && mol(t.state, 'h') < 1e-6, `酸耗尽 ${mol(t.state, 'h')}`)
  near(solid(t.state, 'caco3'), 1e-3, 1e-5, '大理石剩下 1 mmol')
  near(solid(t.state, 'caco3') + mol(t.state, 'ca'), 0.005, 1e-9, '钙守恒')

  // 大理石还在：CO₂ 留在气相里，不会被内核「碳酸钙 + CO₂ → 碳酸氢钙」那条瞬时规则吃掉
  const w2 = createWorld('chemistry')
  const t2 = tube(w2, 0, { water: 5 })
  addReagent(t2.state, 'hcl', 0.5)
  addSolid(t2.state, 'caco3', 5e-3)
  run(w2, 2)
  const left = solid(t2.state, 'caco3')
  addGas(t2.state, 'co2', 1e-3)
  run(w2, 2)
  assert.ok(gas(t2.state, 'co2') > 5e-4, `CO₂ 留在气相里 ${gas(t2.state, 'co2')}`)
  assert.ok(left - solid(t2.state, 'caco3') < 2e-4, `大理石只被盐酸消耗了一点 ${left - solid(t2.state, 'caco3')}`)
  // 大理石溶完：CO₂ 回到内核的模型里，溶进水里
  t2.state.solid.caco3 = 0
  addGas(t2.state, 'co2', 1e-3)
  run(w2, 0.05)
  assert.ok(mol(t2.state, 'co2') > 1e-4, `CO₂ 溶进水里 ${mol(t2.state, 'co2')}`)
})

test('化学：CO₂ 经导气管通入澄清石灰水，石灰水变浑浊', () => {
  const w = createWorld('chemistry')
  const src = tube(w, 0, { water: 5 })
  addReagent(src.state, 'hcl', 0.5) // 0.5 mmol H⁺，能放出 0.25 mmol CO₂
  addSolid(src.state, 'caco3', 0.005)
  const dst = tube(w, DELIVERY_LEN)
  addReagent(dst.state, 'limewater', 10)
  const d = delivery(w)
  attach(w, d.id, src.id, 'mouth')
  run(w, 60)
  assert.equal(d.state.to, dst.id, '导气管的另一头对着装石灰水的试管')
  assert.ok(solid(dst.state, 'caco3') > 1e-4, `生成碳酸钙 ${solid(dst.state, 'caco3')}`)
  assert.ok(dst.state.turbid > 0.3, `浑浊度 ${dst.state.turbid}`)
  assert.ok(gas(src.state, 'co2') < 1e-5, `CO₂ 沿导管流走了 ${gas(src.state, 'co2')}`)
  assert.ok(solid(src.state, 'caco3') > 1e-3, '大理石有剩余（酸不够）')
})

test('化学：燃着的木条伸进有氢气的试管口 → 爆鸣', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'hcl', 5) // 5 mmol H⁺，液面上留一半空气
  addSolid(t.state, 'zn', 0.0076)
  run(w, 20)
  const h2 = gas(t.state, 'h2')
  assert.ok(h2 > 1e-4, `氢气 ${h2}`)
  const s = splint(w, true)
  attach(w, s.id, t.id, 'mouth')
  run(w, 0.1)
  assert.equal(s.state.pop, 1, '爆鸣一次')
  assert.equal(s.state.lit, false, '木条被震灭')
  assert.ok(s.state.popT > 0, '标签显示「爆鸣！」')
  assert.ok(gas(t.state, 'h2') < h2 * 0.8, '氢气被消耗')
  assert.equal(gas(t.state, 'o2'), 0, '氧气也消耗掉')
  // 装满水的试管里没有空气：点着了也不爆
  const w3 = createWorld('chemistry')
  const t3 = tube(w3, 0, { water: 10 })
  addReagent(t3.state, 'hcl', 10)
  addSolid(t3.state, 'zn', 0.0076)
  run(w3, 20)
  const s3 = splint(w3, true)
  attach(w3, s3.id, t3.id, 'mouth')
  run(w3, 0.1)
  assert.equal(s3.state.pop, 0, '没有氧气：不爆鸣')
  assert.equal(s3.state.lit, true)
  run(w, 5)
  assert.equal(s.state.pop, 1, '不会每一步都爆')
  assert.equal(s.state.popT, 0, '标签消失')

  // 没点着的木条不会爆
  const w2 = createWorld('chemistry')
  const t2 = tube(w2, 0, { water: 10 })
  addReagent(t2.state, 'hcl', 5)
  addSolid(t2.state, 'zn', 0.0076)
  run(w2, 20)
  const s2 = splint(w2, false)
  attach(w2, s2.id, t2.id, 'mouth')
  run(w2, 2)
  assert.equal(s2.state.pop, 0)
  assert.ok(gas(t2.state, 'h2') > 1e-4, '氢气还在')
})

test('化学：二氧化碳使燃着的木条熄灭；空气里不会灭', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 5 })
  addReagent(t.state, 'hcl', 2)
  addSolid(t.state, 'caco3', 0.005)
  run(w, 3)
  assert.ok(gas(t.state, 'co2') > 2e-5, `CO₂ ${gas(t.state, 'co2')}`)
  const s = splint(w, true)
  attach(w, s.id, t.id, 'mouth')
  run(w, 0.1)
  assert.equal(s.state.lit, false, '木条熄灭')
  assert.equal(s.state.pop, 0, '不是爆鸣')
  assert.ok(s.state.outT > 0, '标签显示「熄灭了」')

  const w2 = createWorld('chemistry')
  const t2 = tube(w2, 0, { water: 5 })
  const s2 = splint(w2, true)
  attach(w2, s2.id, t2.id, 'mouth')
  run(w2, 5)
  assert.equal(s2.state.lit, true, '空气里照常燃烧')
  assert.ok(gas(t2.state, 'o2') > 1e-5, '气相里有空气里的氧气')
  assert.equal(s2.state.rich, false)
})

test('化学：铁置换硫酸铜——析出铜，Cu²⁺ 减少，溶液蓝色变浅', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 5 })
  addReagent(t.state, 'cuso4', 5) // 2.5 mmol Cu²⁺
  addSolid(t.state, 'fe', 0.0089)
  stepChem(w, 0.1)
  const before = t.state.color
  run(w, 120)
  assert.ok(solid(t.state, 'cu') > 1e-3, `析出铜 ${solid(t.state, 'cu')}`)
  assert.ok(mol(t.state, 'cu') < 1e-3, `Cu²⁺ 减少到 ${mol(t.state, 'cu')}`)
  assert.ok(mol(t.state, 'fe2') > 1e-3, `生成 Fe²⁺ ${mol(t.state, 'fe2')}`)
  near(solid(t.state, 'cu') + mol(t.state, 'cu'), 2.5e-3, 1e-9, '铜守恒')
  near(solid(t.state, 'fe') + mol(t.state, 'fe2'), 0.0089, 1e-9, '铁守恒')
  assert.ok(blue(t.state.color) < blue(before) - 20, `蓝色变浅 ${before} → ${t.state.color}`)
})

test('化学：氢氧化铜受热（80 ℃ 以上）分解成黑色的氧化铜和水', () => {
  const w = createWorld('chemistry')
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'cuso4', 2) // 1 mmol Cu²⁺
  addReagent(t.state, 'naoh', 2) // 2 mmol OH⁻
  attach(w, t.id, burner.id, 'top')
  run(w, 30)
  near(solid(t.state, 'cuoh2'), 1e-3, 1e-9, '蓝色氢氧化铜沉淀')
  assert.ok(t.state.Tw < 80, `还没到 80 ℃：${t.state.Tw}`)
  assert.ok(solid(t.state, 'cuo') < 1e-12, '80 ℃ 以下不分解')
  run(w, 240)
  assert.ok(t.state.Tw > 80, `加热到 ${t.state.Tw} ℃`)
  assert.ok(solid(t.state, 'cuoh2') < 1e-6, `氢氧化铜分解完 ${solid(t.state, 'cuoh2')}`)
  near(solid(t.state, 'cuo'), 1e-3, 1e-9, '全部变成氧化铜')
})

test('化学：六种固体药品都登记上了，挂到容器上就倒进去', () => {
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 5 })
  const want = { zinc: ['zn', 0.0076], iron: ['fe', 0.0089], copper: ['cu', 0.0079], marble: ['caco3', 0.005], kno3: ['kno3', 0.0495], nacl: ['nacl', 0.0855] }
  for (const type in want) {
    const [id, per] = want[type]
    assert.deepEqual(SOLID_DEFS[type], { id, per }, type)
    const s = addItem(w, type, 0, 0, { mol: per, used: 0 })
    attach(w, s.id, t.id, 'add')
    stepChem(w, 0.1)
    assert.equal(s.state.mol, 0, `${type} 倒进去了`)
    near(s.state.used, per, 1e-12)
  }
  near(solid(t.state, 'zn'), 0.0076, 1e-9, '锌粒在试管里')
  near(solid(t.state, 'fe'), 0.0089, 1e-9, '铁钉在试管里')
  near(solid(t.state, 'cu'), 0.0079, 1e-9, '铜片在试管里')
  near(solid(t.state, 'caco3'), 0.005, 1e-9, '大理石在试管里')
  near(solid(t.state, 'kno3') + mol(t.state, 'k'), 0.0495, 1e-9, '硝酸钾在试管里（一部分已经溶了）')
  near(solid(t.state, 'nacl') + mol(t.state, 'na'), 0.0855, 1e-9, '氯化钠在试管里（一部分已经溶了）')
  // 硝酸钾、氯化钠能溶进水里，5 g 水溶不完 5 g
  run(w, 60)
  assert.ok(mol(t.state, 'k') > 0.01 && solid(t.state, 'kno3') > 0.02, '硝酸钾：溶一部分')
  assert.ok(mol(t.state, 'na') > 0.02 && solid(t.state, 'nacl') > 0.04, '氯化钠：溶一部分')
})

test('化学：导气管把气体引进另一头的容器；朝向决定另一头在哪', () => {
  const w = createWorld('chemistry')
  const src = tube(w, 0, { water: 10 })
  addReagent(src.state, 'hcl', 10)
  addSolid(src.state, 'zn', 0.0076)
  const right = tube(w, DELIVERY_LEN, { water: 5 }) // 右边 2 格
  const back = tube(w, 0.05, { water: 5 }, -DELIVERY_LEN) // 后边 2 格
  const d = delivery(w)
  attach(w, d.id, src.id, 'mouth')
  d.rot = Math.PI / 2 // 转向后：另一头在后面
  run(w, 10)
  assert.equal(d.state.to, back.id)
  assert.ok(gas(back.state, 'h2') > 1e-4, `氢气进了后面的试管 ${gas(back.state, 'h2')}`)
  assert.equal(gas(right.state, 'h2'), 0, '右边的试管没有')
  d.rot = 0 // 转回来：另一头在右边
  run(w, 10)
  assert.equal(d.state.to, right.id)
  assert.ok(gas(right.state, 'h2') > 1e-4, `氢气进了右边的试管 ${gas(right.state, 'h2')}`)
  d.rot = Math.PI // 另一头对着左边：那边没有容器
  run(w, 10)
  assert.equal(d.state.to, 0, '没接上')
  assert.ok(gas(src.state, 'h2') < 5e-5, '气体顺着导管散到空气里')

  // 插在烧杯口上：另一头在杯口卡位往外 2 格
  const w2 = createWorld('chemistry')
  const b = addItem(w2, 'beaker', 0, 0, { water: 50, Tw: 22, ice: 0, boil: false, heated: false, ...newSol(250) })
  addReagent(b.state, 'hcl', 10)
  addSolid(b.state, 'zn', 0.0076)
  const t2 = tube(w2, 0.3 + DELIVERY_LEN, { water: 10 })
  const d2 = delivery(w2)
  attach(w2, d2.id, b.id, 'mouth')
  run(w2, 10)
  assert.equal(d2.state.to, t2.id, '对着烧杯口外 2 格的试管')
  assert.ok(gas(t2.state, 'h2') > 2e-5, `氢气进了那支试管 ${gas(t2.state, 'h2')}`)
})

test('化学：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld('chemistry')
  w.env.pressure = NaN
  const t = addItem(w, 'tube', 0, 0, { water: NaN, Tw: 'x', sol: null, solid: 'bad', gas: 7 })
  const s = addItem(w, 'splint', 1, 0, { lit: 'yes', pop: NaN, popT: Infinity, outT: -3 })
  attach(w, s.id, t.id, 'mouth')
  const d = addItem(w, 'delivery', 2, 0, { to: 'x', flow: NaN })
  d.rot = NaN
  attach(w, d.id, t.id, 'mouth')
  addItem(w, 'zinc', 3, 0, { mol: NaN, used: undefined })
  addItem(w, 'delivery', 4, 0, {})
  d.host = { id: 999, slot: 'mouth' } // 宿主不存在
  const bad = addItem(w, 'tube', 5, 0, {
    water: 10, Tw: 22, sol: { h: NaN, cu: Infinity }, solid: { zn: NaN, caco3: Infinity, cu: 'x', cuoh2: -1 }, gas: { h2: 1e-3, o2: Infinity, co2: 'x' },
  })
  const s2 = addItem(w, 'splint', 6, 0, { lit: true })
  attach(w, s2.id, bad.id, 'mouth')
  const z2 = addItem(w, 'marble', 7, 0, { mol: Infinity, used: NaN })
  attach(w, z2.id, bad.id, 'add')
  run(w, 4)
  for (const it of w.items) assert.ok(finite(it.state), `${it.type} ${JSON.stringify(it.state)}`)
  for (const it of w.items) {
    for (const k in it.state) if (typeof it.state[k] === 'number') assert.ok(Number.isFinite(it.state[k]), `${it.type}.${k} = ${it.state[k]}`)
  }
  assert.equal(s.state.pop, 0, '坏掉的 pop 计数收拾成数字')
  assert.equal(s2.state.pop, 1, '有氢气：爆鸣一次')
  assert.ok(gas(bad.state, 'h2') < 1e-4 && gas(bad.state, 'o2') > 0, '氢气烧掉，剩下氧气')
  stepChemMetal(w, NaN)
  stepChemMetal(w, -1)
  stepChemMetal(w, Infinity)
})

test('化学：和世界推进接起来（化学实验室里内核和这一组一起跑，物理实验室不受影响）', () => {
  registerStep('chemistry', stepChem)
  registerStep('chemistry', stepChemMetal)
  const w = createWorld('chemistry')
  const t = tube(w, 0, { water: 10 })
  addReagent(t.state, 'hcl', 10)
  const z = addItem(w, 'zinc', 0, 0, { mol: 0.0076, used: 0 })
  attach(w, z.id, t.id, 'add')
  stepWorld(w, 10)
  assert.ok(gas(t.state, 'h2') > 1e-4, `氢气 ${gas(t.state, 'h2')}`)
  assert.ok(solid(t.state, 'zn') < 0.0076)

  const p = createWorld()
  const k = addItem(p, 'zinc', 0, 0, { mol: 0.0076, used: 0 })
  stepWorld(p, 1)
  assert.equal(k.state.mol, 0.0076, '物理实验室里没有这一组的仿真')
})
