import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 化学仿真内核：溶液模型和反应，纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld, registerStep, stepWorld } = await import('../shared/studio/world.js')
const chem = await import('../shared/studio/chem.js')
const { addMol, addReagent, addSolid, gas, indicatorTint, mol, newSol, registerReaction, registerSolid, saturation, solid, stepChem } = chem

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const beaker = (w, patch = {}) => addItem(w, 'beaker', 0, 0, { water: 0, Tw: 22, ice: 0, boil: false, heated: false, ...newSol(250), ...patch })
const tube = (w, patch = {}) => addItem(w, 'tube', 1, 0, { water: 0, Tw: 22, ...newSol(20), ...patch })
const finite = (s) => [s.ph, s.water, s.Tw, s.turbid].every((v) => Number.isFinite(v))

test('化学：强酸、强碱的 pH', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 90 })
  addReagent(b.state, 'hcl', 10) // 0.1 mol/L
  stepChem(w, 0.1)
  near(b.state.ph, 1, 0.02, '0.1 mol/L 盐酸')

  const w2 = createWorld('chemistry')
  const b2 = beaker(w2, { water: 90 })
  addReagent(b2.state, 'naoh', 10)
  stepChem(w2, 0.1)
  near(b2.state.ph, 13, 0.02, '0.1 mol/L 氢氧化钠')

  const w3 = createWorld('chemistry')
  const b3 = beaker(w3, { water: 100 })
  stepChem(w3, 0.1)
  near(b3.state.ph, 7, 0.01, '纯水')
})

test('化学：酸碱中和放热，恰好中和时 pH = 7', () => {
  const w = createWorld('chemistry')
  const b = beaker(w)
  addReagent(b.state, 'hcl', 10)
  addReagent(b.state, 'naoh', 10)
  stepChem(w, 0.1)
  near(b.state.ph, 7, 0.01, '等物质的量的盐酸和氢氧化钠')
  near(b.state.Tw, 22 + 573 / (20 * 4.186), 0.3, '中和热使温度升高')
  // 酸过量：pH 明显下降；再把碱加回来，又回到中性
  addReagent(b.state, 'hcl', 1)
  stepChem(w, 0.1)
  assert.ok(b.state.ph < 2, `酸过量 pH=${b.state.ph}`)
  addReagent(b.state, 'naoh', 1)
  stepChem(w, 0.1)
  near(b.state.ph, 7, 0.05, '补回等量的碱')
})

test('化学：酚酞在酸里无色、在碱里变红；石蕊酸红碱蓝', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 50 })
  addReagent(b.state, 'pp', 0.5)
  addReagent(b.state, 'hcl', 1)
  stepChem(w, 0.1)
  assert.equal(indicatorTint(b.state), null, '酸里不变色')
  addReagent(b.state, 'naoh', 2)
  stepChem(w, 0.1)
  const t = indicatorTint(b.state)
  assert.ok(t && t.color !== '#F4F8FF' && t.k > 0.3, `碱里变红 ${JSON.stringify(t)}`)

  const w2 = createWorld('chemistry')
  const b2 = beaker(w2, { water: 50 })
  addReagent(b2.state, 'litmus', 0.5)
  addReagent(b2.state, 'hcl', 1)
  stepChem(w2, 0.1)
  const red = indicatorTint(b2.state).color
  addReagent(b2.state, 'naoh', 2)
  stepChem(w2, 0.1)
  const blue = indicatorTint(b2.state).color
  assert.ok(red[1] === 'E' && blue[5] === 'e', `${red} → ${blue}`) // 红 → 蓝
})

test('化学：澄清石灰水通入 CO₂ 先变浑浊，过量后重新澄清', () => {
  const w = createWorld('chemistry')
  const b = beaker(w)
  addReagent(b.state, 'limewater', 50) // 1 mmol Ca²⁺、2 mmol OH⁻
  addMol(b.state, 'co2', 3e-4)
  stepChem(w, 0.5)
  assert.ok(solid(b.state, 'caco3') > 2.5e-4, `生成碳酸钙 ${solid(b.state, 'caco3')}`)
  assert.ok(b.state.turbid > 0.3, `浑浊度 ${b.state.turbid}`)
  addMol(b.state, 'co2', 5e-3)
  stepChem(w, 1)
  assert.ok(solid(b.state, 'caco3') < 1e-6, '过量 CO₂ 把沉淀溶解成碳酸氢钙')
  assert.ok(b.state.turbid < 0.05)
})

test('化学：硫酸铜和氢氧化钠生成蓝色沉淀；氢氧化锌溶于过量氢氧化钠', () => {
  const w = createWorld('chemistry')
  const b = beaker(w)
  addReagent(b.state, 'cuso4', 10) // 5 mmol Cu²⁺
  addReagent(b.state, 'naoh', 5) // 5 mmol OH⁻
  stepChem(w, 0.1)
  near(solid(b.state, 'cuoh2'), 2.5e-3, 1e-6, 'Cu²⁺ + 2OH⁻ → Cu(OH)₂↓')
  near(mol(b.state, 'cu'), 2.5e-3, 1e-6, '剩下一半 Cu²⁺')
  assert.ok(b.state.color.startsWith('#') && b.state.color !== '#8CCBF2', `溶液带蓝色 ${b.state.color}`)
  addReagent(b.state, 'naoh', 10)
  stepChem(w, 0.1)
  near(solid(b.state, 'cuoh2'), 5e-3, 1e-6, '碱加够后铜离子全部沉淀')
  assert.ok(mol(b.state, 'cu') < 1e-9)

  const w2 = createWorld('chemistry')
  const b2 = beaker(w2, { water: 50 })
  addMol(b2.state, 'zn', 1e-3)
  addReagent(b2.state, 'naoh', 1.5)
  stepChem(w2, 0.1)
  near(solid(b2.state, 'znoh2'), 0.75e-3, 1e-6, '氢氧化锌沉淀')
  addReagent(b2.state, 'naoh', 2)
  stepChem(w2, 0.1)
  assert.ok(solid(b2.state, 'znoh2') < 1e-9 && mol(b2.state, 'zno2') > 0.9e-3, '溶于过量氢氧化钠')
})

test('化学：硝酸钾的溶解度随温度变化——加热溶解、冷却结晶；氯化钠几乎不变', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 100, Tw: 20 })
  addSolid(b.state, 'kno3', 50 / 101.1) // 50 g 硝酸钾
  stepChem(w, 600)
  const sat20 = saturation('kno3', 20) * 0.1 // 100 g 水里能溶多少 mol
  near(mol(b.state, 'k'), sat20, 0.003, '20 ℃ 时溶到饱和')
  assert.ok(solid(b.state, 'kno3') > 0.15, '剩下的没溶')
  b.state.Tw = 60
  stepChem(w, 600)
  assert.ok(solid(b.state, 'kno3') < 1e-6, '60 ℃ 时 50 g 全溶')
  b.state.Tw = 20
  stepChem(w, 600)
  near(mol(b.state, 'k'), sat20, 0.004, '冷却后析出结晶')
  assert.ok(solid(b.state, 'kno3') > 0.15)
  assert.ok(saturation('kno3', 60) > 3 * saturation('kno3', 20), '硝酸钾的溶解度随温度变化很大')
  assert.ok(Math.abs(saturation('nacl', 80) / saturation('nacl', 20) - 1) < 0.1, '氯化钠的溶解度几乎不变')
})

test('化学：滴管挂在烧杯上，液体一滴一滴加进去', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 100 })
  const d = addItem(w, 'dropper', 0, 0, { reagent: 'hcl', ml: 5, dripping: false })
  attach(w, d.id, b.id, 'drop')
  stepChem(w, 2)
  near(d.state.ml, 4, 0.01, '2 秒滴 1 mL')
  near(b.state.water, 101, 0.01)
  assert.ok(b.state.ph < 2.5 && d.state.dripping, `pH=${b.state.ph}`)
  stepChem(w, 10)
  assert.equal(d.state.ml, 0, '滴完')
  // 烧杯满了就滴不进去
  const w2 = createWorld('chemistry')
  const b2 = beaker(w2, { water: 250 })
  const d2 = addItem(w2, 'dropper', 0, 0, { reagent: 'water', ml: 5, dripping: false })
  attach(w2, d2.id, b2.id, 'drop')
  stepChem(w2, 5)
  assert.equal(d2.state.ml, 5)
})

test('化学：滴定管夹在铁架台上，滴进正下方的烧杯', () => {
  const w = createWorld('chemistry')
  const stand = addItem(w, 'stand', 0, 0, {})
  const bu = addItem(w, 'burette', 0, 0, { reagent: 'naoh', ml: 50, open: true, drop: false, used: 0, dripping: false })
  attach(w, bu.id, stand.id, 'clamp')
  const b = beaker(w, { water: 50 })
  b.x = 0.6
  stepChem(w, 5)
  near(bu.state.ml, 45, 0.01, '开活塞 5 秒放 5 mL')
  near(b.state.water, 55, 0.01)
  bu.state.open = false
  bu.state.drop = true
  stepChem(w, 10)
  near(bu.state.ml, 44.5, 0.01, '逐滴 10 秒 0.5 mL')
  near(bu.state.used, 5.5, 0.01)
})

test('化学：pH 计读的是溶液的 pH；固体药品挂到容器上就掉进去', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 90 })
  addReagent(b.state, 'hcl', 10)
  const p = addItem(w, 'phmeter', 0, 0, { ph: 7 })
  attach(w, p.id, b.id, 'in')
  stepChem(w, 3)
  near(p.state.ph, 1, 0.05, 'pH 计示数')

  registerSolid('zinc', { id: 'zn', per: 0.0076 })
  const w2 = createWorld('chemistry')
  const b2 = beaker(w2, { water: 50 })
  const z = addItem(w2, 'zinc', 0, 0, { mol: 0.0076, used: 0 })
  attach(w2, z.id, b2.id, 'add')
  stepChem(w2, 0.1)
  near(solid(b2.state, 'zn'), 0.0076, 1e-9, '锌粒掉进烧杯')
  assert.equal(z.state.mol, 0)
})

test('化学：气体在敞口容器里慢慢散掉，CO₂ 会溶进水里；登记的反应会被调用', () => {
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 100 })
  addSolid(b.state, 'caco3', 1e-9) // 有固体才会跑溶液那一步
  chem.addGas(b.state, 'h2', 1e-3)
  stepChem(w, 8)
  assert.ok(gas(b.state, 'h2') < 1e-3 * 0.4 && gas(b.state, 'h2') > 0, `氢气剩 ${gas(b.state, 'h2')}`)
  addSolid(b.state, 'caco3', 1e-9)
  chem.addGas(b.state, 'co2', 2e-3)
  stepChem(w, 2)
  assert.ok(mol(b.state, 'co2') > 1e-3, `溶进水里的 CO₂ ${mol(b.state, 'co2')}`)

  let calls = 0
  const fn = (s, ctx) => { calls++; assert.ok(ctx.h > 0 && ctx.V > 0 && Number.isFinite(ctx.T)) }
  registerReaction(fn)
  stepChem(w, 0.2)
  assert.ok(calls > 0)
})

test('化学：试管在酒精灯上加热，水会烧开', () => {
  const w = createWorld('chemistry')
  const burner = addItem(w, 'burner', 0, 0, { on: true })
  const t = tube(w, { water: 10 })
  attach(w, t.id, burner.id, 'top')
  stepChem(w, 120)
  assert.ok(t.state.Tw > 99 && t.state.boil, `Tw=${t.state.Tw}`)
  assert.ok(t.state.water < 9.6 && t.state.water > 6, `水少了 ${t.state.water}`)
  burner.state.on = false
  stepChem(w, 600)
  near(t.state.Tw, 22, 1, '熄火后慢慢回到室温')
})

test('化学：和世界推进接起来（化学实验室跑热学 + 化学，物理实验室不受影响）', () => {
  registerStep('chemistry', stepChem)
  const w = createWorld('chemistry')
  const b = beaker(w, { water: 100 })
  const d = addItem(w, 'dropper', 0, 0, { reagent: 'naoh', ml: 5, dripping: false })
  attach(w, d.id, b.id, 'drop')
  stepWorld(w, 2)
  near(d.state.ml, 4, 0.01)
  assert.ok(b.state.ph > 11)

  const p = createWorld()
  const k = addItem(p, 'beaker', 0, 0, { water: 200, Tw: 22 })
  stepWorld(p, 1)
  assert.equal(k.state.sol, undefined, '物理实验室的烧杯没有溶液字段')
})

test('化学：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld('chemistry')
  const b = addItem(w, 'beaker', 0, 0, { water: NaN, Tw: 'x' })
  addItem(w, 'tube', 1, 0, {})
  addItem(w, 'dropper', 2, 0, { reagent: 'nope', ml: -1 })
  addItem(w, 'burette', 3, 0, { reagent: 'naoh', ml: NaN, open: true })
  addItem(w, 'phmeter', 4, 0, {})
  stepChem(w, 2)
  assert.ok(finite(b.state), JSON.stringify(b.state))
  for (const it of w.items) assert.ok(Number.isFinite(it.state.ph ?? 0))
})
