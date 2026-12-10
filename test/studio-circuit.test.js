import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室的电学仿真：纯函数，直接在 Node 里跑。
const { addItem, connect, createWorld } = await import('../shared/studio/world.js')
const { BULB_RATED, bulbR, stepCircuit } = await import('../shared/studio/circuit.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const add = (w, type, state = {}) => addItem(w, type, 0, 0, state)
const link = (w, a, at, b, bt) => {
  const wire = connect(w, { id: a.id, t: at }, { id: b.id, t: bt })
  assert.ok(wire, `连不上 ${a.type}.${at} → ${b.type}.${bt}`)
  return wire
}
/** 两节电池（E = 3 V，r = 0.3 Ω）。 */
const battery = (w, n = 2) => add(w, 'battery', { n, E: 1.5 * n, r: 0.3 })

test('电学：欧姆定律——2 节电池接 10 Ω 定值电阻', () => {
  const w = createWorld()
  const bat = battery(w), res = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', res, 'a')
  link(w, bat, 'n', res, 'b')
  stepCircuit(w, 0.016)
  const I = 3 / 10.3
  near(res.state.I, I, I * 0.01, '电流 I = E / (R + r)')
  near(res.state.U, res.state.I * 10, 1e-6, '电阻两端电压 = I·R')
  near(bat.state.I, I, I * 0.01, '电池放电电流')
  near(bat.state.U, 3 - I * 0.3, 0.01, '电池端电压 = E − I·r')
  near(res.state.P, I * I * 10, 1e-4, '电阻功率')
  assert.equal(bat.state.short, false)
})

test('电学：串联——电流处处相等，两电阻电压之和等于电源端电压', () => {
  const w = createWorld()
  const bat = battery(w), r1 = add(w, 'resistor', { R: 10 }), r2 = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', r1, 'a')
  link(w, r1, 'b', r2, 'a')
  link(w, r2, 'b', bat, 'n')
  stepCircuit(w, 0.016)
  const I = 3 / 20.3
  near(r1.state.I, I, I * 0.01, 'R1 电流')
  near(r2.state.I, I, I * 0.01, 'R2 电流')
  near(r1.state.I, r2.state.I, 1e-9, '串联电流处处相等')
  near(r1.state.U + r2.state.U, bat.state.U, 1e-6, '两电阻电压之和 = 电源端电压')
})

test('电学：并联——两端电压相等，干路电流等于两支路之和', () => {
  const w = createWorld()
  const bat = battery(w), r1 = add(w, 'resistor', { R: 10 }), r2 = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', r1, 'a')
  link(w, bat, 'p', r2, 'a')
  link(w, r1, 'b', bat, 'n')
  link(w, r2, 'b', bat, 'n')
  stepCircuit(w, 0.016)
  const I = 3 / 5.3
  near(r1.state.U, r2.state.U, 1e-9, '并联两端电压相等')
  near(r1.state.U, I * 5, 0.01, '并联电压 = I·(R/2)')
  near(bat.state.I, r1.state.I + r2.state.I, 1e-9, '干路电流 = 两支路之和')
  near(bat.state.I, I, I * 0.01, '干路电流 I = E / (R/2 + r)')
})

test('电学：开关断开时没有电流，闭合后有电流', () => {
  const w = createWorld()
  const bat = battery(w), sw = add(w, 'switch', { closed: false }), res = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', sw, 'a')
  link(w, sw, 'b', res, 'a')
  link(w, res, 'b', bat, 'n')
  stepCircuit(w, 0.016)
  assert.ok(Math.abs(res.state.I) < 1e-9, `断开时电流应为 0，实际 ${res.state.I}`)
  assert.ok(Math.abs(bat.state.I) < 1e-9, '断开时电池电流为 0')
  near(sw.state.U, bat.state.U, 1e-6, '断开的开关两端是电源电压')

  sw.state.closed = true
  stepCircuit(w, 0.016)
  const I = 3 / 10.3
  near(res.state.I, I, I * 0.01, '闭合后有电流')
  near(sw.state.U, 0, 1e-3, '闭合的开关两端电压几乎为 0')
})

test('电学：电流表串联读出电流，电压表并联读出电压', () => {
  const w = createWorld()
  const bat = battery(w), am = add(w, 'ammeter'), res = add(w, 'resistor', { R: 10 }), vm = add(w, 'voltmeter')
  link(w, bat, 'p', am, 'a')
  link(w, am, 'b', res, 'a')
  link(w, res, 'b', bat, 'n')
  link(w, vm, 'a', res, 'a')
  link(w, vm, 'b', res, 'b')
  stepCircuit(w, 0.016)
  near(am.state.I, res.state.I + vm.state.I, 1e-9, '电流表读数 = 电阻电流 + 电压表分走的那一点点电流')
  near(am.state.I, 3 / 10.31, 0.01, '电流表读数')
  near(vm.state.U, res.state.I * 10, 1e-6, '电压表读数 = I·R')
  near(vm.state.U, res.state.U, 1e-9, '电压表读数 = 电阻两端电压')
  assert.ok(Math.abs(vm.state.I) < 1e-5, `电压表几乎不分流，实际 ${vm.state.I}`)
})

test('电学：滑动变阻器——限流接法下滑片移动电流改变', () => {
  const w = createWorld()
  const bat = battery(w), rh = add(w, 'rheostat', { p: 0.2, Rmax: 20 }), res = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', rh, 'a')
  link(w, rh, 'c', res, 'a') // 限流：只用 a–c 段
  link(w, res, 'b', bat, 'n')
  stepCircuit(w, 0.016)
  near(rh.state.R, 4, 1e-9, 'a–c 段阻值 = p·Rmax')
  near(res.state.I, 3 / (4 + 10 + 0.3), 0.01, 'p = 0.2 时的电流')
  const I1 = res.state.I

  rh.state.p = 0.8
  stepCircuit(w, 0.016)
  near(rh.state.R, 16, 1e-9, '滑片右移后 a–c 段阻值')
  near(res.state.I, 3 / (16 + 10 + 0.3), 0.01, 'p = 0.8 时的电流')
  assert.ok(res.state.I < I1 * 0.7, '接入电阻变大，电流变小')
})

test('电学：滑动变阻器——分压接法时 c–b 段电压随滑片变化', () => {
  const w = createWorld()
  const bat = battery(w), rh = add(w, 'rheostat', { p: 0.5, Rmax: 20 }), load = add(w, 'resistor', { R: 10 })
  link(w, bat, 'p', rh, 'a')
  link(w, bat, 'n', rh, 'b')
  link(w, rh, 'c', load, 'a') // 分压：a、b 接电源，负载接在 c–b 之间
  link(w, load, 'b', rh, 'b')
  stepCircuit(w, 0.016)
  const U1 = load.state.U
  // p = 0.5：a–c = 10 Ω，c–b = 10 Ω 与负载 10 Ω 并联成 5 Ω
  near(U1, (3 / (10 + 5 + 0.3)) * 5, 0.01, 'p = 0.5 时 c–b 段电压')

  rh.state.p = 0.2
  stepCircuit(w, 0.016)
  const U2 = load.state.U
  // p = 0.2：a–c = 4 Ω，c–b = 16 Ω 与负载 10 Ω 并联成 160/26 ≈ 6.15 Ω
  near(U2, (3 / (4 + 160 / 26 + 0.3)) * (160 / 26), 0.01, 'p = 0.2 时 c–b 段电压')
  assert.ok(Math.abs(U2 - U1) > 0.5, `滑片移动后分压改变：${U1} → ${U2}`)

  rh.state.p = 0.8
  stepCircuit(w, 0.016)
  assert.ok(load.state.U < U1, '滑片靠近 b 端，c–b 段电压变小')
})

test('电学：短路——导线直接连电池正负极，或只串一只电流表', () => {
  const w = createWorld()
  const bat = battery(w)
  link(w, bat, 'p', bat, 'n')
  stepCircuit(w, 0.016)
  near(bat.state.I, 3 / 0.3, 0.05, '短路电流 = E / r')
  assert.equal(bat.state.short, true, '导线短接：短路')

  const w2 = createWorld()
  const bat2 = battery(w2, 1), am = add(w2, 'ammeter')
  link(w2, bat2, 'p', am, 'a')
  link(w2, am, 'b', bat2, 'n')
  stepCircuit(w2, 0.016)
  assert.equal(bat2.state.short, true, '只串电流表：短路')
  assert.ok(am.state.I > 3, '电流表读数超过 3 A')
})

test('电学：电池内阻——接的电阻越小，端电压越低', () => {
  const w = createWorld()
  const bat = battery(w), res = add(w, 'resistor', { R: 50 })
  link(w, bat, 'p', res, 'a')
  link(w, bat, 'n', res, 'b')
  stepCircuit(w, 0.016)
  const U50 = bat.state.U
  res.state.R = 5
  stepCircuit(w, 0.016)
  const U5 = bat.state.U
  near(U50, (3 * 50) / 50.3, 0.01, '接 50 Ω 时的端电压')
  near(U5, (3 * 5) / 5.3, 0.01, '接 5 Ω 时的端电压')
  assert.ok(U5 < U50 - 0.1, `电阻越小端电压越低：${U50} → ${U5}`)
  assert.ok(U5 < 3, '端电压小于电动势')
})

test('电学：小灯泡——两端 2.5 V 时电流 0.30 A、功率 0.75 W；电压降低时电阻变小', () => {
  near(bulbR(2.5), BULB_RATED.U / BULB_RATED.I, 1e-9, '2.5 V 时的灯丝电阻')
  // 用一个内阻极小的 2.5 V 电源，让灯泡两端正好是额定电压
  const w = createWorld()
  const bat = add(w, 'battery', { n: 2, E: 2.5, r: 1e-4 }), bulb = add(w, 'bulb', {})
  link(w, bat, 'p', bulb, 'a')
  link(w, bat, 'n', bulb, 'b')
  stepCircuit(w, 0.016)
  near(bulb.state.U, 2.5, 2.5 * 0.02, '灯泡两端电压')
  near(bulb.state.I, 0.3, 0.3 * 0.02, '额定电流')
  near(bulb.state.P, 0.75, 0.75 * 0.02, '额定功率')
  near(bulb.state.bright, 1, 0.02, '额定亮度 100%')
  const Rhot = bulb.state.R

  // 电源降到 1.2 V：灯丝没那么热，电阻变小
  const w2 = createWorld()
  const bat2 = add(w2, 'battery', { n: 1, E: 1.2, r: 1e-4 }), bulb2 = add(w2, 'bulb', {})
  link(w2, bat2, 'p', bulb2, 'a')
  link(w2, bat2, 'n', bulb2, 'b')
  stepCircuit(w2, 0.016)
  assert.ok(bulb2.state.R < Rhot - 1, `电压降低时电阻变小：${Rhot} → ${bulb2.state.R}`)
  assert.ok(bulb2.state.bright < 1, '电压降低时变暗')
  // 反复求解结果稳定（迭代收敛）：U、I、R 始终自洽
  for (let i = 0; i < 5; i++) stepCircuit(w2, 0.016)
  near(bulb2.state.I, bulb2.state.U / bulb2.state.R, 1e-9, '多次求解后仍然自洽')
})

test('电学：没有任何导线时没有电流，各器材读数为 0', () => {
  const w = createWorld()
  const items = [battery(w), add(w, 'bulb'), add(w, 'switch'), add(w, 'rheostat'), add(w, 'resistor', { R: 10 }), add(w, 'ammeter'), add(w, 'voltmeter')]
  stepCircuit(w, 0.016)
  for (const it of items) {
    assert.equal(it.state.I, 0, `${it.type} 没有电流`)
    if (it.type !== 'battery') assert.equal(it.state.U, 0, `${it.type} 电压为 0`)
    else near(it.state.U, 3, 1e-9, '电池开路时端电压等于电动势')
  }
  assert.equal(items[1].state.bright, 0, '灯泡不亮')
  // 没有电池的电路同样没有电流
  const w2 = createWorld()
  const r1 = add(w2, 'resistor', { R: 10 }), r2 = add(w2, 'resistor', { R: 10 })
  link(w2, r1, 'a', r2, 'a')
  link(w2, r1, 'b', r2, 'b')
  stepCircuit(w2, 0.016)
  assert.equal(r1.state.I, 0)
  assert.equal(r2.state.U, 0)
})

test('电学：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld()
  const bat = add(w, 'battery', { n: 'abc', E: NaN, r: Infinity })
  const bulb = add(w, 'bulb', { R: 'x', U: NaN })
  const res = add(w, 'resistor', { R: -5 })
  const rh = add(w, 'rheostat', { p: NaN, Rmax: -1 })
  const sw = add(w, 'switch', { closed: 'yes' })
  const am = add(w, 'ammeter', { I: NaN })
  add(w, 'voltmeter', null)
  add(w, 'beaker', { water: 100 }) // 别的组的器材：不参与电路
  link(w, bat, 'p', bulb, 'a')
  link(w, bulb, 'b', res, 'a')
  link(w, res, 'b', rh, 'a')
  link(w, rh, 'c', sw, 'a')
  link(w, sw, 'b', am, 'a')
  link(w, am, 'b', bat, 'n')
  // 指向不存在的东西的导线、坏掉的导线
  w.wires.push({ id: 9001, a: { id: 999, t: 'a' }, b: { id: bat.id, t: 'p' } })
  w.wires.push({ id: 9002, a: { id: bat.id, t: 'zzz' }, b: { id: bulb.id, t: 'b' } })
  w.wires.push(null)
  assert.doesNotThrow(() => stepCircuit(w, 0.016))
  for (const it of w.items) {
    if (!it.state || typeof it.state !== 'object') continue // state 为空的器材不参与电路
    for (const k of ['U', 'I', 'P', 'R', 'E', 'r', 'n', 'p', 'Rmax', 'bright']) {
      const v = it.state[k]
      if (v === undefined || typeof v === 'boolean') continue
      assert.ok(Number.isFinite(v), `${it.type}.${k} = ${v} 不是有限数`)
    }
  }
  assert.equal(bat.state.n, 1, '节数兜回 1')
  assert.ok(res.state.R > 0, '负阻值兜成正数')
  assert.doesNotThrow(() => stepCircuit(null, 0.016))
  assert.doesNotThrow(() => stepCircuit({ items: 'nope', wires: 3 }, 0.016))
  assert.doesNotThrow(() => stepCircuit({ items: [], wires: [] }, 0.016))
})
