import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 酶的活性与酵母菌呼吸：纯函数，直接在 Node 里跑。
// 先加载化学内核，再加载这一组——试剂和反应是登记在化学内核上的。
const { addItem, attach, createWorld, detach, registerStep, stepWorld } = await import('../shared/studio/world.js')
const chem = await import('../shared/studio/chem.js')
const bio = await import('../shared/studio/bio-enzyme.js')
const { REAGENTS, addReagent, gas, mol, newSol, reagentName, stepChem } = chem

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const flask = (w, patch = {}) => addItem(w, 'flask', 0, 0, { water: 0, Tw: 22, ...newSol(250), ...patch })
const tube = (w, patch = {}) => addItem(w, 'tube', 1, 0, { water: 0, Tw: 22, ...newSol(20), ...patch })
const balloon = (w, vol = 0) => addItem(w, 'balloon', 2, 0, { vol })
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const YEAST_PER_ML = 0.01 // 酵母菌液：每毫升 0.01 mol

/** 一支试管：按顺序加试剂（[试剂, 毫升]），并把环境温度设成 T（液体就稳定在 T）。 */
function tubeWith(w, T, ...reagents) {
  const t = tube(w, { Tw: T })
  for (const [id, ml] of reagents) addReagent(t.state, id, ml)
  w.env.temp = T
  return t
}
/** 锥形瓶里配一份溶液：加水、加试剂，环境温度设成 T。 */
function flaskWith(w, T, water, ...reagents) {
  const f = flask(w, { water, Tw: T })
  for (const [id, ml] of reagents) addReagent(f.state, id, ml)
  w.env.temp = T
  return f
}
/** 一段时间里消耗掉的底物（mol/s）——用来比较不同条件下的反应速率。 */
function rateOf(w, t, sp, seconds = 1) {
  const n0 = mol(t.state, sp)
  stepChem(w, seconds)
  return (n0 - mol(t.state, sp)) / seconds
}

test('酶：唾液淀粉酶在 37 ℃ 附近最快，低温很慢，高温几乎不反应', () => {
  const rate = (T) => {
    const w = createWorld('biology')
    const t = tubeWith(w, T, ['water', 8], ['starch', 1], ['amylase', 1])
    return rateOf(w, t, 'starch')
  }
  const r37 = rate(37), r20 = rate(20), r10 = rate(10), r0 = rate(0), r50 = rate(50), r65 = rate(65)
  assert.ok(r37 > 1e-6, `37 ℃ 有明显的水解 ${r37}`)
  assert.ok(r37 > r20 && r20 > r10 && r10 > r0, `温度越低越慢：${[r37, r20, r10, r0].map((v) => v.toExponential(2))}`)
  assert.ok(r37 > r50 && r50 > r65, `高于最适温度也变慢：${[r37, r50, r65].map((v) => v.toExponential(2))}`)
  assert.ok(r10 < 0.1 * r37, `低于 10 ℃ 很慢：${r10 / r37}`)
  assert.ok(r0 < 0.02 * r37 && r65 < 0.02 * r37, `0 ℃、65 ℃ 几乎不反应：${r0 / r37}、${r65 / r37}`)
})

test('酶：65 ℃ 保温后酶变性失活（不可逆），降温也回不来', () => {
  const w = createWorld('biology')
  const t = tubeWith(w, 65, ['water', 8], ['starch', 1], ['amylase', 1])
  const e0 = mol(t.state, 'amylase')
  stepChem(w, 60)
  assert.ok(mol(t.state, 'amylase') < 0.05 * e0, `酶只剩 ${mol(t.state, 'amylase') / e0}`)
  const s0 = mol(t.state, 'starch')
  assert.ok(s0 > 6e-5, `淀粉基本没动 ${s0}`)
  w.env.temp = 37
  t.state.Tw = 37
  stepChem(w, 60)
  assert.ok(mol(t.state, 'starch') > 0.99 * s0, '酶已经没了，降到 37 ℃ 也不再水解')
  // 对照：同样的溶液一直在 37 ℃，淀粉早就水解完了
  const w2 = createWorld('biology')
  const t2 = tubeWith(w2, 37, ['water', 8], ['starch', 1], ['amylase', 1])
  stepChem(w2, 120)
  assert.ok(mol(t2.state, 'starch') < 1e-7 && mol(t2.state, 'maltose') > 3e-5, `37 ℃ 水解完 ${mol(t2.state, 'starch')}`)
})

test('酶：pH 影响淀粉酶的活性——最适 pH 6.8 左右，偏酸偏碱都下降', () => {
  const rate = (acid, base) => {
    const w = createWorld('biology')
    const t = tubeWith(w, 37, ['water', 8], ['starch', 1], ['amylase', 1])
    if (acid) addReagent(t.state, 'hcl', acid)
    if (base) addReagent(t.state, 'naoh', base)
    const r = rateOf(w, t, 'starch')
    return { r, ph: t.state.ph }
  }
  const mid = rate(0, 0), acid = rate(0.1, 0), base = rate(0, 0.01)
  near(mid.ph, 7, 0.05, '不加酸碱')
  near(acid.ph, 2, 0.1, '加盐酸')
  near(base.ph, 11, 0.1, '加氢氧化钠')
  assert.ok(mid.r > 1e-6 && acid.r < 0.01 * mid.r && base.r < 0.01 * mid.r, `pH 2 / 7 / 11 的速率：${[acid.r, mid.r, base.r].map((v) => v.toExponential(2))}`)
  // 弱酸里还有活性，只是慢一些
  const mild = rate(0.01, 0)
  near(mild.ph, 3, 0.1, '少量盐酸')
  assert.ok(mild.r < mid.r && mild.r > acid.r, `pH 3 比 pH 2 快、比 pH 7 慢：${mild.r}`)
})

test('酶：37 ℃ 保温后淀粉被水解成麦芽糖，加碘液不变蓝', () => {
  const w = createWorld('biology')
  const t = tubeWith(w, 37, ['water', 4], ['starch', 5], ['amylase', 1])
  const s0 = mol(t.state, 'starch')
  near(s0, (5 * 0.01) / 162.14, 1e-9, '5 mL 淀粉溶液')
  stepChem(w, 180)
  assert.ok(mol(t.state, 'starch') < 0.01 * s0, `淀粉水解完 ${mol(t.state, 'starch')}`)
  near(mol(t.state, 'maltose'), (s0 - mol(t.state, 'starch')) / 2, 1e-9, '2 个葡萄糖单元 → 1 个麦芽糖')
  addReagent(t.state, 'iodine', 2)
  stepChem(w, 2)
  assert.ok(mol(t.state, 'starchI2') < 1e-7, `没有淀粉可结合 ${mol(t.state, 'starchI2')}`)
  const [r, , b] = rgb(t.state.color)
  assert.ok(r > b, `只剩碘液自己的棕黄色 ${t.state.color}`)
})

test('酶：0 ℃ 或 65 ℃ 下淀粉几乎不水解，加碘液变蓝黑', () => {
  for (const T of [0, 65]) {
    const w = createWorld('biology')
    const t = tubeWith(w, T, ['water', 4], ['starch', 5], ['amylase', 1])
    const s0 = mol(t.state, 'starch')
    stepChem(w, 180)
    assert.ok(mol(t.state, 'starch') > 0.8 * s0, `${T} ℃ 淀粉还剩 ${mol(t.state, 'starch') / s0}`)
    addReagent(t.state, 'iodine', 2)
    stepChem(w, 2)
    assert.ok(mol(t.state, 'starchI2') > 1e-4, `${T} ℃ 生成碘-淀粉 ${mol(t.state, 'starchI2')}`)
    const [r, , b] = rgb(t.state.color)
    assert.ok(b > r, `${T} ℃ 溶液变蓝黑 ${t.state.color}`)
  }
})

test('酶：碘液检验淀粉——没有淀粉时不变蓝，淀粉和碘结合成蓝黑色的碘-淀粉', () => {
  const w = createWorld('biology')
  const a = tubeWith(w, 25, ['water', 8], ['iodine', 2])
  const b = tubeWith(w, 25, ['water', 3], ['starch', 5], ['iodine', 2])
  stepChem(w, 2)
  const [ra, , ba] = rgb(a.state.color), [rb, , bb] = rgb(b.state.color)
  assert.ok(ra > ba, `只有碘液：棕黄色 ${a.state.color}`)
  assert.ok(bb > rb, `淀粉 + 碘液：蓝黑色 ${b.state.color}`)
  // 碘液里的 I₂ 有限：2 mL 碘液最多结合 0.2 mmol 淀粉
  near(mol(b.state, 'starchI2'), 2e-4, 1e-9, 'I₂ + 淀粉 → 碘-淀粉')
  near(mol(b.state, 'i2'), 0, 1e-9, 'I₂ 用完')
  assert.ok(mol(b.state, 'starch') > 1e-4, '剩下的淀粉没有碘可结合')
  // 很快：一步里最多结合掉限量试剂的一半，几步就结合完
  const w2 = createWorld('biology')
  const c = tubeWith(w2, 25, ['water', 3], ['starch', 5], ['iodine', 2])
  stepChem(w2, 0.05)
  const one = mol(c.state, 'starchI2')
  assert.ok(one > 0 && one <= 0.5 * 2e-4 + 1e-12, `一步 ${one}`)
  stepChem(w2, 1)
  near(mol(c.state, 'starchI2'), 2e-4, 1e-9, '1 秒内结合完')
})

test('酶：过氧化氢酶（来自酵母菌液）分解过氧化氢，放出氧气并冒泡', () => {
  const w = createWorld('biology')
  const t = tubeWith(w, 25, ['water', 5], ['h2o2', 5], ['yeast', 1])
  const p0 = mol(t.state, 'h2o2')
  stepChem(w, 0.05) // 一步：2 H₂O₂ → 2 H₂O + O₂↑
  const used = p0 - mol(t.state, 'h2o2')
  assert.ok(used > 1e-6, `过氧化氢分解 ${used}`)
  near(gas(t.state, 'o2'), used / 2, 0.02 * (used / 2) + 1e-12, '氧气是过氧化氢的一半')
  stepChem(w, 60)
  assert.ok(gas(t.state, 'o2') > 0 && t.state.bubbling > 1e-7, `持续冒泡 ${t.state.bubbling}`)
  assert.ok(p0 - mol(t.state, 'h2o2') > 1e-3, `60 秒分解了 ${p0 - mol(t.state, 'h2o2')}`)
  // 温度同样影响过氧化氢酶
  const rate = (T) => {
    const w2 = createWorld('biology')
    const t2 = tubeWith(w2, T, ['water', 8], ['h2o2', 1], ['yeast', 1])
    return rateOf(w2, t2, 'h2o2')
  }
  const r37 = rate(37), r0 = rate(0), r65 = rate(65)
  assert.ok(r37 > 1e-5 && r0 < 0.05 * r37 && r65 < 0.05 * r37, `0 / 37 / 65 ℃：${[r0, r37, r65].map((v) => v.toExponential(2))}`)
})

test('酶：没有酶（或酵母菌）时不反应', () => {
  const w = createWorld('biology')
  const t = tubeWith(w, 37, ['water', 4], ['starch', 5], ['h2o2', 1], ['glucose', 1], ['sucrose', 1])
  stepChem(w, 120)
  assert.ok(mol(t.state, 'starch') > 3e-4 && mol(t.state, 'h2o2') > 2.9e-3, '底物都还在')
  assert.ok(mol(t.state, 'maltose') < 1e-12 && mol(t.state, 'ethanol') < 1e-12, '没有产物')
  assert.ok(gas(t.state, 'o2') < 1e-12 && gas(t.state, 'co2') < 1e-12, '没有气体')
  // 只有酵母菌、没有糖：也不发酵
  const w2 = createWorld('biology')
  const t2 = tubeWith(w2, 32, ['water', 8], ['yeast', 2])
  stepChem(w2, 60)
  assert.ok(mol(t2.state, 'ethanol') < 1e-12 && gas(t2.state, 'co2') < 1e-12)
})

test('酵母菌：葡萄糖 → 2 乙醇 + 2 CO₂，套上气球就被吹大', () => {
  const w = createWorld('biology')
  const f = flaskWith(w, 25, 50, ['yeast', 5], ['glucose', 5])
  const b = balloon(w)
  attach(w, b.id, f.id, 'mouth')
  const g0 = mol(f.state, 'glucose')
  stepChem(w, 60)
  const used = g0 - mol(f.state, 'glucose')
  assert.ok(used > 1e-3, `葡萄糖消耗 ${used}`)
  near(mol(f.state, 'ethanol'), 2 * used, 1e-9, '1 分子葡萄糖 → 2 分子乙醇')
  const co2 = 2 * used * 24470 // 室温下 1 mol 气体约 24.5 L
  assert.ok(b.state.vol > 100, `气球 ${b.state.vol} mL`)
  near(b.state.vol, co2, 0.05 * co2, '气球的体积 = 放出的 CO₂ 的体积')
  assert.ok(gas(f.state, 'co2') < 1e-9, `瓶里不留气体 ${gas(f.state, 'co2')}`)
  assert.ok(mol(f.state, 'yeast') > 0.99 * 5 * YEAST_PER_ML, '酵母菌是催化剂，不被消耗')
  stepChem(w, 400)
  assert.equal(b.state.vol, bio.BALLOON_MAX, '继续发酵，气球吹到最大')
  assert.ok(mol(f.state, 'glucose') > 0, '葡萄糖还有富余')
})

test('酵母菌：最适 30~35 ℃，超过 55 ℃ 失活；蔗糖也能发酵', () => {
  const rate = (T) => {
    const w = createWorld('biology')
    const t = tubeWith(w, T, ['water', 8], ['glucose', 1], ['yeast', 1])
    return rateOf(w, t, 'glucose')
  }
  const r32 = rate(32), r20 = rate(20), r0 = rate(0), r45 = rate(45), r60 = rate(60)
  assert.ok(r32 > 1e-6 && r32 > r20 && r20 > r0, `越接近最适温度越快：${[r0, r20, r32].map((v) => v.toExponential(2))}`)
  assert.ok(r32 > r45 && r45 > r60, `高于最适温度变慢：${[r32, r45, r60].map((v) => v.toExponential(2))}`)
  assert.ok(r60 < 0.02 * r32, `60 ℃ 几乎不发酵 ${r60 / r32}`)
  // 60 ℃ 保温后酵母菌失活
  const w = createWorld('biology')
  const t = tubeWith(w, 60, ['water', 8], ['glucose', 1], ['yeast', 1])
  stepChem(w, 60)
  assert.ok(mol(t.state, 'yeast') < 0.05 * YEAST_PER_ML, `酵母菌只剩 ${mol(t.state, 'yeast') / YEAST_PER_ML}`)
  // 蔗糖：同样生成 2 乙醇 + 2 CO₂（套上气球，CO₂ 全部进气球，体积对得上）
  const w2 = createWorld('biology')
  const f2 = flaskWith(w2, 32, 50, ['sucrose', 5], ['yeast', 5])
  const b2 = balloon(w2)
  attach(w2, b2.id, f2.id, 'mouth')
  const s0 = mol(f2.state, 'sucrose')
  stepChem(w2, 60)
  const used = s0 - mol(f2.state, 'sucrose')
  assert.ok(used > 1e-3, `蔗糖消耗 ${used}`)
  near(mol(f2.state, 'ethanol'), 2 * used, 1e-9, '蔗糖 → 2 乙醇')
  const co2 = 2 * used * 25040 // 32 ℃ 下 1 mol 气体约 25 L
  near(b2.state.vol, co2, 0.05 * co2, '蔗糖 → 2 CO₂')
})

test('气球：套在瓶口时气体不逸散；不套气球时照常散掉', () => {
  const run = (withBalloon) => {
    const w = createWorld('biology')
    const f = flaskWith(w, 25, 50, ['yeast', 5], ['glucose', 5])
    if (withBalloon) attach(w, balloon(w).id, f.id, 'mouth')
    stepChem(w, 60)
    return { gas: gas(f.state, 'co2'), used: 0.025 - mol(f.state, 'glucose'), vol: withBalloon ? w.items.find((i) => i.type === 'balloon').state.vol : 0 }
  }
  const open = run(false), sealed = run(true)
  near(open.used, sealed.used, 0.05 * open.used, '同样的反应')
  assert.ok(open.gas > 1e-4 && open.gas < 0.5 * 2 * open.used, `敞口：产生的 CO₂ 大多散掉了，瓶里只剩 ${open.gas}`)
  assert.ok(sealed.gas < 1e-9 && sealed.vol > 50, `套气球：瓶里没有气体，气球 ${sealed.vol} mL`)
  // 气球里已经有气时接着往里吹；放气后从零开始
  const w = createWorld('biology')
  const f = flaskWith(w, 25, 50, ['yeast', 5], ['glucose', 5])
  const b = balloon(w, 100)
  attach(w, b.id, f.id, 'mouth')
  stepChem(w, 30)
  const v1 = b.state.vol
  assert.ok(v1 > 150, `接着吹大 ${v1}`)
  b.state.vol = 0
  stepChem(w, 30)
  near(b.state.vol, v1 - 100, 20, '放气后重新吹')
  // 取下气球：瓶里的气体照常逸散，气球里的气不动
  detach(w, b.id, 3, 0)
  const v2 = b.state.vol
  stepChem(w, 30)
  assert.ok(gas(f.state, 'co2') > 0 && b.state.vol === v2, '取下气球后瓶里的气体散到空气里')
})

test('试剂：九种试剂都登记上了；滴管挂在锥形瓶口能把试剂滴进去', () => {
  assert.equal(bio.BIO_REAGENT_IDS.length, 9)
  const names = bio.BIO_REAGENT_IDS.map((id) => reagentName(id))
  assert.deepEqual(names, ['蒸馏水', '淀粉溶液', '唾液淀粉酶', '碘液', '过氧化氢溶液', '酵母菌液', '葡萄糖溶液', '蔗糖溶液', '碳酸氢钠溶液'])
  near(REAGENTS.starch.perMl.starch * 162.14, 0.01, 1e-9, '淀粉溶液每毫升含 0.01 g 淀粉')
  near(REAGENTS.iodine.perMl.i2, 1e-4, 1e-12)
  near(REAGENTS.amylase.perMl.amylase, 1e-6, 1e-12)
  near(REAGENTS.h2o2.perMl.h2o2, 0.003, 1e-12)
  near(REAGENTS.yeast.perMl.yeast, YEAST_PER_ML, 1e-12)
  near(REAGENTS.glucose.perMl.glucose, 0.005, 1e-12)
  near(REAGENTS.sucrose.perMl.sucrose, 0.005, 1e-12)
  near(REAGENTS.nahco3.perMl.hco3, 5e-4, 1e-12)

  const w = createWorld('biology')
  const f = flask(w, { water: 40 })
  const d = addItem(w, 'dropper', 0, 0, { reagent: 'starch', ml: 5, dripping: false })
  attach(w, d.id, f.id, 'drop')
  stepChem(w, 4)
  near(d.state.ml, 3, 0.01, '4 秒滴 2 mL')
  near(f.state.water, 42, 0.01)
  near(mol(f.state, 'starch'), (2 * 0.01) / 162.14, 1e-9, '滴进去的淀粉')
})

test('酶：和世界推进接起来（生物实验室跑热学 + 溶液 + 这一组）', () => {
  registerStep('biology', stepChem)
  registerStep('biology', bio.stepBioEnzyme)
  const w = createWorld('biology')
  const f = flaskWith(w, 25, 50, ['yeast', 5], ['glucose', 5])
  const b = balloon(w)
  attach(w, b.id, f.id, 'mouth')
  stepWorld(w, 120)
  assert.ok(b.state.vol > 100, `气球 ${b.state.vol} mL`)
  assert.ok(mol(f.state, 'ethanol') > 1e-3)
  // 物理实验室不受影响
  const p = createWorld()
  const k = addItem(p, 'beaker', 0, 0, { water: 200, Tw: 22 })
  stepWorld(p, 1)
  assert.equal(k.state.sol, undefined)
})

test('酶：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld('biology')
  const f = addItem(w, 'flask', 0, 0, { water: NaN, Tw: 'x', sol: null, solid: 3, gas: 'nope' })
  const b = addItem(w, 'balloon', 1, 0, { vol: NaN })
  attach(w, b.id, f.id, 'mouth')
  addItem(w, 'tube', 2, 0, { water: 5, Tw: Infinity, sol: { starch: 'x', amylase: Infinity, yeast: -1, h2o2: NaN }, gas: { co2: NaN, o2: 'x' } })
  addItem(w, 'dropper', 3, 0, { reagent: 'nope', ml: -1, dripping: false })
  addItem(w, 'balloon', 4, 0, { vol: 'big' })
  addItem(w, 'balloon', 5, 0, null)
  assert.doesNotThrow(() => {
    stepChem(w, 2)
    bio.stepBioEnzyme(w, 2)
    bio.stepBioEnzyme(w, 0)
    bio.stepBioEnzyme(w, NaN)
    bio.stepBioEnzyme(null, 1)
  })
  // 内核算出来的量、这一组会碰的物种都必须是有限数（坏值被收拾成 0）
  const mine = ['starch', 'amylase', 'yeast', 'h2o2', 'glucose', 'sucrose', 'maltose', 'ethanol', 'starchI2', 'i2']
  for (const it of w.items) {
    const s = it.state ?? {}
    for (const k of ['water', 'Tw', 'ph', 'turbid', 'bubbling', 'vol', 'ml']) if (typeof s[k] === 'number') assert.ok(Number.isFinite(s[k]), `${it.type}.${k} = ${s[k]}`)
    for (const sp of mine) if (sp in (s.sol ?? {})) assert.ok(Number.isFinite(s.sol[sp]), `${it.type}.sol.${sp} = ${s.sol[sp]}`)
  }
  assert.ok(f.state.water >= 0 && f.state.ph >= 0 && f.state.ph <= 14)
  assert.equal(b.state.vol, 0)
  assert.equal(mol(w.items[2].state, 'amylase'), 0, 'Infinity 当 0 算')
})
