import test from 'node:test'
import assert from 'node:assert/strict'

// 自由实验室 · 显微镜与标本仿真：纯函数，直接在 Node 里跑。
const { addItem, attach, createWorld, detach, registerStep, stepWorld } = await import('../shared/studio/world.js')
const {
  DEFAULT_SPECIMEN, EYEPIECE, OBJECTIVES, SPECIMEN_IDS, SPECIMEN_NAME, daylight, fieldBrightness, isSpecimen, mirrorGain,
  setCovered, setFocus, setLight, setMag, setSpecimen, sharpnessOf, specimenName, stain, stepBioMicroscope,
} = await import('../shared/studio/bio-microscope.js')

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 期望 ${b}±${tol}，实际 ${a}`)
const scope = (w, patch = {}) => addItem(w, 'microscope', 0, 0, { mag: 100, focus: 0.5, light: 0.5, specimen: '', stained: false, sharpness: 0, bright: 0, ...patch })
const slide = (w, patch = {}) => addItem(w, 'slide', 1, 0, { specimen: 'onion', stained: false, covered: false, ...patch })
const finite = (it) => (it.type === 'slide'
  ? typeof it.state.specimen === 'string' && typeof it.state.stained === 'boolean' && typeof it.state.covered === 'boolean'
  : ['mag', 'focus', 'light', 'sharpness', 'bright'].every((k) => Number.isFinite(it.state[k])))

test('显微镜：对焦在 0.5 时清晰度最高，偏得越多越模糊', () => {
  const w = createWorld('biology')
  const m = scope(w)
  stepBioMicroscope(w, 1)
  assert.equal(m.state.sharpness, 1, '正焦最清晰')

  const seq = [0.5, 0.4, 0.3, 0.2, 0.1, 0].map(sharpnessOf)
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i] < seq[i - 1], `越偏越模糊：${seq.join(' > ')}`)
  assert.equal(sharpnessOf(0), 0)
  assert.equal(sharpnessOf(1), 0)
  assert.equal(sharpnessOf(0.3), sharpnessOf(0.7), '两边对称')
  assert.ok(sharpnessOf(0.48) > 0.99, '细准焦每步 0.02 几乎不影响清晰度')
  assert.ok(sharpnessOf(0.4) < 0.95 && sharpnessOf(0.4) > 0.85, '粗准焦每步 0.1 明显变模糊')

  // 按钮用的 setFocus 马上更新清晰度，不等下一步
  setFocus(m, 0.8)
  assert.equal(m.state.focus, 0.8)
  assert.equal(m.state.sharpness, sharpnessOf(0.8))
  setFocus(m, 0.1 + 0.2)
  assert.equal(m.state.focus, 0.3, '没有浮点尾巴')
  setFocus(m, 1.7)
  assert.equal(m.state.focus, 1, '调过头就停在尽头')
  setFocus(m, -3)
  assert.equal(m.state.focus, 0)
  stepBioMicroscope(w, 2)
  assert.equal(m.state.sharpness, 0)
})

test('显微镜：低倍 100×（目镜 10× · 物镜 10×）、高倍 400×（10× · 40×）', () => {
  const w = createWorld('biology')
  const m = scope(w)
  stepBioMicroscope(w, 1)
  assert.equal(m.state.mag, 100)
  assert.equal(EYEPIECE * OBJECTIVES[m.state.mag], m.state.mag)

  setMag(m, 400)
  stepBioMicroscope(w, 1)
  assert.equal(m.state.mag, 400)
  assert.equal(EYEPIECE * OBJECTIVES[m.state.mag], m.state.mag)

  // 别的倍数（比如存档里带来的 1000）一律回到低倍
  m.state.mag = 1000
  stepBioMicroscope(w, 1)
  assert.equal(m.state.mag, 100)
})

test('载玻片：滴加碘液后染色，显微镜读到的标本和染色跟着载玻片变', () => {
  const w = createWorld('biology')
  const m = scope(w), s = slide(w, { specimen: 'cheek' })
  attach(w, s.id, m.id, 'stage')
  stepBioMicroscope(w, 1)
  assert.equal(m.state.specimen, 'cheek')
  assert.equal(m.state.stained, false)

  stain(s)
  stepBioMicroscope(w, 1)
  assert.equal(s.state.stained, true)
  assert.equal(m.state.stained, true, '显微镜看得到染色')
  assert.equal(specimenName(m.state.specimen), '人的口腔上皮细胞')

  // 换个标本：下一拍显微镜就看到新的标本，染色不变
  setSpecimen(s, 'blood')
  stepBioMicroscope(w, 1)
  assert.equal(m.state.specimen, 'blood')
  assert.equal(m.state.stained, true)
  assert.equal(specimenName(m.state.specimen), '血细胞涂片')

  setCovered(s, true)
  stepBioMicroscope(w, 1)
  assert.equal(s.state.covered, true)
})

test('显微镜：没放载玻片时标本为空；把载玻片从载物台上拿走又变空', () => {
  const w = createWorld('biology')
  const m = scope(w)
  stepBioMicroscope(w, 1)
  assert.equal(m.state.specimen, '')
  assert.equal(m.state.stained, false)
  assert.equal(specimenName(m.state.specimen), '没有标本')

  const s = slide(w, { specimen: 'leaf', stained: true })
  attach(w, s.id, m.id, 'stage')
  stepBioMicroscope(w, 1)
  assert.equal(m.state.specimen, 'leaf')
  assert.equal(m.state.stained, true)

  detach(w, s.id, 3, 0)
  stepBioMicroscope(w, 1)
  assert.equal(m.state.specimen, '')
  assert.equal(m.state.stained, false)
})

test('载玻片：六种标本都能换，不认识的标本退回洋葱', () => {
  const w = createWorld('biology')
  const s = slide(w)
  assert.deepEqual(SPECIMEN_IDS, ['onion', 'cheek', 'leaf', 'yeast', 'blood', 'elodea'])
  for (const id of SPECIMEN_IDS) {
    setSpecimen(s, id)
    stepBioMicroscope(w, 1)
    assert.equal(s.state.specimen, id)
    assert.ok(SPECIMEN_NAME[id].length > 0)
  }
  for (const bad of ['moss', '', null, undefined, 42, '__proto__', 'toString']) {
    setSpecimen(s, bad)
    stepBioMicroscope(w, 1)
    assert.equal(s.state.specimen, DEFAULT_SPECIMEN, String(bad))
  }
  s.state.specimen = 'nope'
  stepBioMicroscope(w, 1)
  assert.equal(s.state.specimen, 'onion')
  assert.equal(isSpecimen('__proto__'), false)
  assert.equal(isSpecimen('onion'), true)
})

test('亮度：夜里自然光为 0，只靠反光镜；反光镜越强越亮', () => {
  for (const h of [0, 1, 3, 5.5, 19, 22, 23.9]) assert.equal(daylight(h), 0, `${h} 点没有自然光`)
  assert.equal(daylight(12), 1, '正午最亮')
  assert.ok(daylight(9) > 0.5 && daylight(15) > 0.5)
  assert.ok(daylight(7) > 0 && daylight(7) < daylight(9))

  // 夜里：亮度 = 反光镜 × 顶灯
  near(fieldBrightness(23, 1), mirrorGain(1) * 0.55, 1e-12, '夜里只剩顶灯')
  near(fieldBrightness(23, 0), mirrorGain(0) * 0.55, 1e-12, '夜里反光镜弱')
  const day = [0, 0.5, 1].map((l) => fieldBrightness(12, l)), night = [0, 0.5, 1].map((l) => fieldBrightness(2, l))
  for (let i = 1; i < 3; i++) {
    assert.ok(day[i] > day[i - 1], '白天反光镜越强越亮')
    assert.ok(night[i] > night[i - 1], '夜里反光镜越强越亮')
  }
  assert.ok(night[2] < day[2] && night[0] < day[0], '夜里比白天暗')

  // 显微镜的亮度跟着环境时间走
  const w = createWorld('biology')
  const m = scope(w, { light: 1 })
  w.env.hour = 12
  stepBioMicroscope(w, 1)
  assert.equal(m.state.bright, 1)
  w.env.hour = 23
  stepBioMicroscope(w, 1)
  near(m.state.bright, 0.55, 1e-12, '夜里没有自然光')
  setLight(w, m, 0)
  assert.equal(m.state.light, 0)
  near(m.state.bright, 0.11, 1e-12, '调弱反光镜马上变暗')
})

test('显微镜：坏数据不抛异常，结果都是有限数', () => {
  const w = createWorld('biology')
  const m = scope(w, { mag: 'x', focus: NaN, light: Infinity })
  const s = slide(w, { specimen: 42, stained: 'yes', covered: null })
  attach(w, s.id, m.id, 'stage')
  const m2 = addItem(w, 'microscope', 2, 0, { mag: 400, focus: -5, light: -3 })
  addItem(w, 'slide', 3, 0, {})
  w.items.push({ id: 99, type: 'microscope', x: 0, z: 0, rot: 0, host: null, state: null })
  stepBioMicroscope(w, 2)
  for (const it of w.items) assert.ok(finite(it), JSON.stringify(it.state))
  assert.equal(m.state.mag, 100)
  assert.equal(m.state.focus, 0.5)
  assert.equal(m.state.light, 0.5)
  assert.equal(s.state.specimen, 'onion')
  assert.equal(s.state.stained, true)
  assert.equal(s.state.covered, false)
  assert.equal(m.state.specimen, 'onion')
  assert.equal(m2.state.focus, 0)
  assert.equal(m2.state.light, 0)

  // 乱来的 dt、缺胳膊少腿的世界
  for (const dt of [NaN, -1, 0, Infinity]) stepBioMicroscope(w, dt)
  stepBioMicroscope(null, 1)
  stepBioMicroscope({}, 1)
  stepBioMicroscope({ items: 'x' }, 1)
  stepBioMicroscope({ items: [null, undefined], env: null }, 1)

  // 坏掉的环境时间
  const w2 = createWorld('biology')
  const m3 = scope(w2)
  w2.env.hour = NaN
  stepBioMicroscope(w2, 1)
  assert.ok(finite(m3))
  assert.ok(finite(m))
})

test('显微镜：和世界推进接起来（生物实验室跑显微镜，其它实验室不受影响）', () => {
  registerStep('biology', stepBioMicroscope)
  const w = createWorld('biology')
  const m = scope(w, { focus: 0.3 }), s = slide(w, { specimen: 'yeast' })
  attach(w, s.id, m.id, 'stage')
  stepWorld(w, 2)
  assert.equal(m.state.specimen, 'yeast')
  assert.equal(m.state.sharpness, sharpnessOf(0.3))
  assert.ok(m.state.bright > 0 && m.state.bright <= 1)

  stain(s)
  setMag(m, 400)
  stepWorld(w, 2)
  assert.equal(m.state.stained, true)
  assert.equal(m.state.mag, 400)

  // 时间流速很快（一步 2 秒连走 1800 步）也稳定
  stepWorld(w, 3600)
  assert.ok(finite(m) && m.state.bright >= 0 && m.state.bright <= 1 && m.state.sharpness >= 0 && m.state.sharpness <= 1)

  const p = createWorld('physics')
  const b = addItem(p, 'beaker', 0, 0, { water: 200, Tw: 22 })
  stepWorld(p, 1)
  assert.equal(b.state.sharpness, undefined, '物理实验室的烧杯没有显微镜字段')
})
