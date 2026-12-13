import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室的光学仿真：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld } = await import('../shared/studio/world.js')
const { OPT_F, OPT_RAY_BOX, OPT_SLOTS, slotName, stepOptics } = await import('../shared/studio/optics.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const NUM = ['u', 'v', 'm', 'f', 'imgX', 'imgH', 'sharp']
const finite = (s, where = '') => NUM.forEach((k) => assert.ok(Number.isFinite(s[k]), `${where}${k} 应为有限数，实际 ${s[k]}`))
const segOk = (g) => Array.isArray(g) && g.length >= 4 && g.length <= 5 && g.slice(0, 4).every(Number.isFinite)

/** 搭一套光具座：candle / lens / screen 是导轨上的厘米位置，null 表示不放。 */
function lab({ candle = null, lens = null, screen = null, h = 3, lit = true, f = 10, blocked = false } = {}) {
  const w = createWorld()
  const bench = addItem(w, 'bench', 0, 0, {})
  const put = (type, cm, state) => {
    const it = addItem(w, type, 0, 0, state)
    attach(w, it.id, bench.id, slotName(cm))
    return it
  }
  const c = candle === null ? null : put('candle', candle, { h, lit })
  const l = lens === null ? null : put('lens', lens, { f, blocked })
  const s = screen === null ? null : put('screen', screen, {})
  stepOptics(w, 0.1)
  return { w, bench, candle: c, lens: l, screen: s, state: bench.state }
}

test('光学：1/f = 1/u + 1/v，蜡烛在透镜左侧时实像在右侧', () => {
  const a = lab({ candle: -30, lens: 0 })
  near(a.state.u, 30, 1e-9, '物距')
  near(a.state.v, 15, 1e-9, 'u = 30 cm、f = 10 cm 的像距')
  near(a.state.m, -0.5, 1e-9, '放大率（负号表示倒立）')
  assert.equal(a.state.kind, 'real')
  assert.equal(a.state.ok, true)
  near(a.state.imgX, 15, 1e-9, '像在导轨上的位置')
  near(a.state.imgH, -1.5, 1e-9, '像高（倒立）')

  const b = lab({ candle: -20, lens: 0 })
  near(b.state.v, 20, 1e-9, 'u = 2f：像距等于物距')
  near(b.state.m, -1, 1e-9, 'u = 2f：等大倒立')
  near(b.state.imgH, -3, 1e-9, '像高等于物高')

  const c = lab({ candle: -15, lens: 0 })
  near(c.state.v, 30, 1e-9, 'u = 15 cm、f = 10 cm 的像距')
  near(c.state.m, -2, 1e-9, 'f < u < 2f：倒立放大')
  near(c.state.imgX, 30, 1e-9, '像的位置')
})

test('光学：u < f 时成虚像（像距为负，和蜡烛在透镜同一侧，正立放大）', () => {
  const a = lab({ candle: -6, lens: 0, f: 10 })
  assert.equal(a.state.kind, 'virtual')
  assert.ok(a.state.v < 0, `像距应为负，实际 ${a.state.v}`)
  near(a.state.v, -15, 1e-9, 'u = 6 cm、f = 10 cm 的像距')
  near(a.state.m, 2.5, 1e-9, '正立放大')
  assert.ok(a.state.imgX < 0 && a.state.imgX < -6, '虚像和蜡烛在透镜同一侧，而且在蜡烛后面')
  assert.ok(a.state.imgH > 0, '虚像正立')
})

test('光学：蜡烛在透镜右侧时，像的位置左右镜像', () => {
  const a = lab({ candle: 30, lens: 0 })
  near(a.state.v, 15, 1e-9, '像距')
  near(a.state.imgX, -15, 1e-9, '像在透镜左侧 15 cm')
  near(a.state.m, -0.5, 1e-9, '放大率')
  // 蜡烛在 +30、透镜在 +5：物距 25，像在 5 − 16.67
  const b = lab({ candle: 30, lens: 5 })
  near(b.state.u, 25, 1e-9, '物距')
  near(b.state.imgX, 5 - (10 * 25) / 15, 1e-9, '像的位置')
})

test('光学：光屏放在像的位置最清晰，偏离越远越糊；虚像接不到', () => {
  const on = lab({ candle: -30, lens: 0, screen: 15 })
  near(on.state.sharp, 1, 1e-9, '光屏在像的位置')
  assert.equal(on.screen.state.show, true)
  near(on.screen.state.sharp, 1, 1e-9, '光屏状态里的清晰度')
  near(on.screen.state.h, -1.5, 1e-9, '光屏上的像高')
  assert.equal(on.screen.state.inverted, true)

  const off = lab({ candle: -30, lens: 0, screen: 16.5 })
  near(off.state.sharp, 0.5, 0.01, '偏离 1.5 cm')
  assert.equal(off.screen.state.show, true)

  const far = lab({ candle: -30, lens: 0, screen: 20 })
  assert.equal(far.state.sharp, 0, '偏离 5 cm 接不到像')
  assert.equal(far.screen.state.show, false)
  assert.equal(far.screen.state.h, 0)

  const virt = lab({ candle: -6, lens: 0, f: 10, screen: 15 })
  assert.equal(virt.state.sharp, 0, '虚像时光屏上接不到像')
  assert.equal(virt.screen.state.show, false)

  // 两侧对称：偏左 1.5 cm 同样是一半清晰
  near(lab({ candle: -30, lens: 0, screen: 13.5 }).state.sharp, 0.5, 0.01, '偏左 1.5 cm')
})

test('光学：遮光、没点蜡烛、没放透镜、物距太近时不成像，量都是有限数', () => {
  const blocked = lab({ candle: -30, lens: 0, blocked: true })
  assert.equal(blocked.state.kind, 'noobject')
  assert.equal(blocked.state.ok, false)
  finite(blocked.state, '遮光：')
  assert.deepEqual(blocked.state.rays, [])

  const unlit = lab({ candle: -30, lens: 0, lit: false })
  assert.equal(unlit.state.kind, 'noobject')
  finite(unlit.state, '没点燃：')
  assert.equal(unlit.state.sharp, 0)

  const noLens = lab({ candle: -30, screen: 15 })
  assert.equal(noLens.state.kind, 'nolens')
  finite(noLens.state, '没放透镜：')
  assert.equal(noLens.state.ok, false)

  const noCandle = lab({ lens: 0, screen: 15 })
  assert.equal(noCandle.state.kind, 'noobject')
  finite(noCandle.state, '没放蜡烛：')

  const same = lab({ candle: 0, lens: 0 })
  assert.equal(same.state.kind, 'none')
  finite(same.state, '物距为 0：')

  // 物距正好等于焦距：出射光平行，不成像，但不会出现 Infinity
  const atF = lab({ candle: -10, lens: 0, f: 10 })
  assert.equal(atF.state.kind, 'none')
  finite(atF.state, 'u = f：')
  assert.ok(atF.state.rays.length > 0 && atF.state.rays.every(segOk), 'u = f 时仍然画出光线')
})

test('光学：三条特殊光线在像点相交；虚像时在透镜另一侧反向延长', () => {
  const a = lab({ candle: -30, lens: 0, h: 3 })
  const [xO, h, xL, imgX, imgH] = [-30, 3, 0, 15, -1.5]
  assert.equal(a.state.rays.length, 5, 'u > 2f：平行、过光心、过焦点三条光线共 5 段')
  a.state.rays.forEach((g, i) => {
    assert.ok(segOk(g), `第 ${i} 段应是 [x1, y1, x2, y2]`)
    assert.equal(g.length, 4, '实像的光线不带虚线标记')
    assert.ok(Math.abs(g[0]) <= OPT_RAY_BOX.x + 1e-9 && Math.abs(g[2]) <= OPT_RAY_BOX.x + 1e-9 && Math.abs(g[1]) <= OPT_RAY_BOX.y + 1e-9 && Math.abs(g[3]) <= OPT_RAY_BOX.y + 1e-9, '光线在导轨上方')
  })
  const close = (p, q) => Math.abs(p - q) <= 1e-9
  const same = (g, x, y) => (close(g[0], x) && close(g[1], y)) || (close(g[2], x) && close(g[3], y))
  assert.ok(same(a.state.rays[0], xO, h) && same(a.state.rays[0], xL, h), '平行于主光轴的那段')
  assert.ok(same(a.state.rays[1], xL, h) && same(a.state.rays[1], imgX, imgH), '过焦点的那段')
  assert.ok(same(a.state.rays[2], xO, h) && same(a.state.rays[2], imgX, imgH), '过光心的那条')
  assert.ok(same(a.state.rays[3], xO, h) && same(a.state.rays[3], xL, imgH), '过物方焦点的那段')
  assert.ok(same(a.state.rays[4], xL, imgH) && same(a.state.rays[4], imgX, imgH), '平行于主光轴出射的那段')
  // 三条出射光线都交于像点
  assert.ok([1, 2, 4].every((i) => same(a.state.rays[i], imgX, imgH)), '三条光线在像点相交')

  // u ≤ 2f 时不画过焦点的那条
  assert.equal(lab({ candle: -15, lens: 0 }).state.rays.length, 3)

  const v = lab({ candle: -6, lens: 0, f: 10, h: 3 })
  assert.equal(v.state.rays.length, 5, '虚像：3 段实光线 + 2 段反向延长线')
  const ghost = v.state.rays.filter((g) => g.length === 5 && g[4] === 1)
  assert.equal(ghost.length, 2)
  ghost.forEach((g) => assert.ok(same(g, v.state.imgX, v.state.imgH), '反向延长线过虚像点'))
  assert.ok(v.state.rays.slice(0, 3).every((g) => g.length === 4), '实光线不带虚线标记')
})

test('光学：光屏没挂在光具座上时接不到像', () => {
  const w = createWorld()
  const bench = addItem(w, 'bench', 0, 0, {})
  const candle = addItem(w, 'candle', 0, 0, { h: 3, lit: true })
  const lens = addItem(w, 'lens', 0, 0, { f: 10, blocked: false })
  const loose = addItem(w, 'screen', 3, 1, { show: true, sharp: 1, h: -2, inverted: true })
  attach(w, candle.id, bench.id, slotName(-30))
  attach(w, lens.id, bench.id, slotName(0))
  stepOptics(w, 0.1)
  assert.equal(loose.state.show, false)
  assert.equal(loose.state.sharp, 0)
  assert.equal(loose.state.h, 0)
  assert.equal(loose.state.inverted, false)
})

test('光学：坏数据（state 缺字段、NaN、Infinity、怪卡位）不抛异常', () => {
  const w = createWorld()
  const bench = addItem(w, 'bench', 0, 0, null)
  const candle = addItem(w, 'candle', 0, 0, { lit: true }) // 没有 h：按默认 3 cm 算
  const lens = addItem(w, 'lens', 0, 0, { f: NaN, blocked: undefined })
  const screen = addItem(w, 'screen', 0, 0, null)
  const stray = addItem(w, 'candle', 0, 0, { h: Infinity, lit: true })
  attach(w, candle.id, bench.id, 'at:-30')
  attach(w, lens.id, bench.id, 'at:0')
  attach(w, screen.id, bench.id, 'at:15')
  attach(w, stray.id, bench.id, 'at:abc') // 不是卡位名：当作没放
  assert.doesNotThrow(() => stepOptics(w, 0.1))
  finite(bench.state, '坏数据：')
  assert.equal(bench.state.kind, 'real')
  assert.ok(bench.state.rays.every(segOk))
  // state 整个是空的：没点蜡烛，不成像，但照样不抛异常
  candle.state = {}
  assert.doesNotThrow(() => stepOptics(w, 0.1))
  finite(bench.state, '空 state：')
  assert.equal(bench.state.kind, 'noobject')

  // 焦距是 Infinity / 负数 / 0：夹到合理范围里再算
  for (const f of [Infinity, -5, 0, 'x', null]) {
    lens.state.f = f
    assert.doesNotThrow(() => stepOptics(w, 0.1), `f = ${String(f)}`)
    finite(bench.state, `f = ${String(f)}：`)
  }
  // 火焰高度是 NaN / 负数
  for (const h of [NaN, -3, 1e9]) {
    candle.state.h = h
    lens.state.f = 10
    assert.doesNotThrow(() => stepOptics(w, 0.1), `h = ${String(h)}`)
    finite(bench.state, `h = ${String(h)}：`)
    assert.ok(bench.state.rays.every(segOk))
  }
  // dt 不是正数：什么都不做
  assert.doesNotThrow(() => { stepOptics(w, 0); stepOptics(w, -1); stepOptics(w, NaN); stepOptics(null, 1) })
  // 空世界、只有光具座
  assert.doesNotThrow(() => stepOptics(createWorld(), 1))
  const lone = createWorld()
  addItem(lone, 'bench', 0, 0, {})
  assert.doesNotThrow(() => stepOptics(lone, 1))
  assert.equal(lone.items[0].state.kind, 'nolens')
})

test('光学：任意卡位组合、任意焦距和物高都算得出有限数', () => {
  let n = 0
  for (const f of OPT_F) {
    for (const h of [2, 3, 4, 6]) {
      for (const xO of OPT_SLOTS) {
        for (const xL of OPT_SLOTS) {
          const a = lab({ candle: xO, lens: xL, f, h, screen: 15 })
          finite(a.state, `f=${f} h=${h} 蜡烛${xO} 透镜${xL}：`)
          assert.ok(Array.isArray(a.state.rays) && a.state.rays.length <= 5 && a.state.rays.every(segOk))
          assert.ok(['real', 'virtual', 'none'].includes(a.state.kind))
          n++
        }
      }
    }
  }
  assert.ok(n > 1000)
})
