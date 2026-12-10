import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Use an isolated database file before anything imports server/db.js.
process.env.DB_FILE = join(tmpdir(), `zx-test-${process.pid}-${Date.now()}.db`)
delete process.env.AI_API_KEY

const catalog = JSON.parse(readFileSync(new URL('../shared/catalog.json', import.meta.url), 'utf8'))

const { active, answer, emptyBrain, FORGET_AT, pickQuiz, recall, review, seedMisconceptions, sleep, teach, view } = await import('../server/brain/brain.js')
const { emptyLearner, level, observe, startLevel, weakPoints } = await import('../server/brain/learner.js')
const { lessons, lessonProblems } = await import('../server/brain/lessons.js')
const { leaks, parseClaims, relatedEdges, overlap, extractJson } = await import('../server/brain/util.js')
const engine = await import('../server/brain/engine.js')
const tutor = await import('../server/brain/tutor.js')
const { sceneProblems, scenesFor, validateScene } = await import('../server/brain/scenes.js')
const math = await import('../shared/sceneMath.js')

const DAY = 86400000
const T0 = 1_800_000_000_000
const L = lessons.chase

test('所有课的知识图结构全部合法，目录里每一项都有知识图', async () => {
  assert.equal(Object.keys(lessons).length, catalog.length)
  assert.deepEqual(lessonProblems(), [])
})

test('预装的错误理解让小问带着误解开始，并按错误答题', () => {
  const b = seedMisconceptions(emptyBrain(T0), L, T0)
  const wrong = Object.values(b.beliefs)
  assert.equal(wrong.length, 1)
  assert.equal(wrong[0].state, 'wrong')
  const item = L.quiz.find((q) => q.needs.includes(wrong[0].edge) && q.traps[wrong[0].misconception])
  assert.ok(item, '应该存在一道会触发该误解的题')
  const r = answer(b, item, T0)
  assert.equal(r.outcome, 'misconception')
  assert.equal(r.correct, false)
  assert.equal(r.answer, item.traps[wrong[0].misconception])
})

test('讲对会替换错误理解，并报告 wrong→right', () => {
  let b = seedMisconceptions(emptyBrain(T0), L, T0)
  const edge = Object.keys(b.beliefs)[0]
  const r = teach(b, [{ edge, state: 'right' }], { turn: 2, text: '追上要位移相等' }, T0 + 1000)
  assert.deepEqual(r.changed, [{ edge, from: 'wrong', to: 'right' }])
  assert.equal(r.brain.beliefs[edge].state, 'right')
  assert.equal(r.brain.beliefs[edge].evidence.text, '追上要位移相等')
})

test('讲错会把原本对的认识带偏；含糊不会覆盖已有认识', () => {
  let b = teach(emptyBrain(T0), [{ edge: 'e1', state: 'right' }], { turn: 1, text: 'a' }, T0).brain
  const vague = teach(b, [{ edge: 'e1', state: 'vague' }], { turn: 2, text: 'b' }, T0 + 1).brain
  assert.equal(vague.beliefs.e1.state, 'right')
  const wrong = teach(b, [{ edge: 'e1', state: 'wrong', wrongText: '错的说法' }], { turn: 3, text: 'c' }, T0 + 2).brain
  assert.equal(wrong.beliefs.e1.state, 'wrong')
  assert.equal(wrong.beliefs.e1.wrongText, '错的说法')
})

test('遗忘：保持率随时间下降，低于阈值就想不起来；复习让稳定性增长', () => {
  const b = teach(emptyBrain(T0), [{ edge: 'e1', state: 'right' }], { turn: 1, text: 'a' }, T0).brain
  const belief = b.beliefs.e1
  assert.ok(Math.abs(recall(belief, T0) - 1) < 1e-9)
  assert.ok(recall(belief, T0 + 0.5 * DAY) > FORGET_AT)
  assert.ok(recall(belief, T0 + 2 * DAY) < FORGET_AT)
  assert.equal(active(b, T0 + 2 * DAY).length, 0)
  const reviewed = review(belief, T0 + 1 * DAY)
  assert.ok(reviewed.stability > belief.stability)
})

test('睡眠巩固：当天学过且还记得的更牢，没学的不受影响', () => {
  let b = teach(emptyBrain(T0), [{ edge: 'e1', state: 'right' }], { turn: 1, text: 'a' }, T0).brain
  const before = b.beliefs.e1.stability
  const r = sleep(b, T0 + 3600_000, 10)
  assert.ok(r.consolidated.includes('e1'))
  assert.ok(r.brain.beliefs.e1.stability > before)
  assert.equal(r.brain.sleeps, 1)
})

test('只凭所学答题：教过答对，没教过说不会，模糊印象会猜错', () => {
  const item = L.quiz.find((q) => q.needs.length === 1 && q.type !== 'short')
  const e = item.needs[0]
  const taught = teach(emptyBrain(T0), [{ edge: e, state: 'right' }], { turn: 1, text: '原话' }, T0).brain
  const ok = answer(taught, item, T0)
  assert.equal(ok.correct, true)
  assert.equal(ok.basedOn[0].evidence.text, '原话')
  assert.equal(answer(emptyBrain(T0), item, T0).outcome, 'dont_know')
  const vague = teach(emptyBrain(T0), [{ edge: e, state: 'vague' }], { turn: 1, text: 'x' }, T0).brain
  const v = answer(vague, item, T0)
  assert.equal(v.outcome, 'unsure')
  assert.equal(v.correct, false)
  assert.notEqual(v.answer, item.answer)
  const forgotten = answer(taught, item, T0 + 5 * DAY)
  assert.equal(forgotten.outcome, 'dont_know')
})

test('挑小测题优先考教过的关系', () => {
  const b = teach(emptyBrain(T0), [{ edge: 'e3', state: 'right' }], { turn: 1, text: 'a' }, T0).brain
  const first = pickQuiz(b, L, 1)[0]
  assert.ok(first.needs.includes('e3'))
})

test('界面快照：错误理解显示小问自己的说法', () => {
  const b = seedMisconceptions(emptyBrain(T0), L, T0)
  const v = view(b, L, T0)
  assert.equal(v[0].state, 'wrong')
  assert.equal(v[0].label, L.misconceptions.find((m) => m.edge === v[0].edge).wrong)
})

test('知识追踪：做对提高、讲错和求助降低，越不会提示越直接', () => {
  let m = emptyLearner(T0)
  const key = 'chase:e1'
  m = observe(m, key, { kind: 'taught_right' }, T0)
  const up = m.mastery[key].p
  assert.ok(up > 0.3)
  m = observe(m, key, { kind: 'taught_wrong', what: '错' }, T0)
  m = observe(m, key, { kind: 'asked', what: '卡住了' }, T0)
  assert.ok(m.mastery[key].p < up)
  assert.equal(m.mastery[key].asked, 1)
  assert.equal(m.mastery[key].wrong, 1)
  assert.equal(startLevel(emptyLearner(T0), ['chase:e1'], 0, T0), 1)
  assert.equal(startLevel(m, [key], 0, T0), 2)
  assert.equal(startLevel(m, [key], 5, T0), 4)
  const weak = weakPoints(m, L, T0)
  assert.equal(weak[0].edge, 'e1')
})

test('分析结果校验：丢掉不存在的关系和不是原话的引文', () => {
  const said = '追上的条件是位移相等'
  const claims = parseClaims([
    { edge: 'e2', state: 'right', quote: '位移相等' },
    { edge: 'e99', state: 'right', quote: '位移相等' },
    { edge: 'e1', state: 'right', quote: '这句话学生没说过' },
    { edge: 'e2', state: 'right', quote: '位移相等' },
    { edge: 'e3', state: 'maybe' },
  ], L, said)
  assert.deepEqual(claims.map((c) => c.edge), ['e2'])
})

test('防泄题：低等级提示里整句说出结论会被识别', () => {
  const e2 = L.edges.find((e) => e.id === 'e2')
  assert.equal(leaks(`你想想：${e2.text}，对吧？`, L, ['e2']), true)
  assert.equal(leaks('想想追上的时候两车的位置有什么关系？', L, ['e2']), false)
})

test('相关关系：按字面重合度找，找不到就退到核心关系', () => {
  assert.equal(relatedEdges(L, '速度相等的时候距离最大吗', null)[0] !== undefined, true)
  assert.ok(relatedEdges(L, 'zzzzzz', null).length >= 1)
  assert.equal(relatedEdges(L, 'zzzzzz', 'e4')[0], 'e4')
  assert.ok(overlap('位移相等', '追上的条件是位移相等') > 0.9)
})

test('从带围栏或思考标签的输出里取出 JSON', () => {
  assert.deepEqual(extractJson('<think>嗯</think>```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(extractJson('结果：{"a":{"b":"}"}} 完'), { a: { b: '}' } })
  assert.throws(() => extractJson('没有'))
})

// ---------- 离线模式下跑通完整流程 ----------

const collect = async (fn) => {
  const ev = []
  await fn((e) => ev.push(e))
  return ev
}

test('离线：学生重复常见错误想法时，小问被带偏；再讲对时恍然大悟', async () => {
  const owner = 'd:test-misconception'
  const id = 'buoyancy'
  await collect((emit) => engine.open(owner, id, emit))
  const m = lessons[id].misconceptions.find((x) => x.id === 'm2') // 越重的物体越容易沉下去
  const t1 = await collect((emit) => engine.teachTurn(owner, id, m.wrong, emit))
  const changed = t1.find((e) => e.type === 'brain').changed
  assert.ok(changed.some((c) => c.edge === m.edge && c.to === 'wrong'), '重复错误想法应写进小问的大脑')
  const right = lessons[id].edges.find((e) => e.id === m.edge).text
  const t2 = await collect((emit) => engine.teachTurn(owner, id, right, emit))
  assert.ok(t2.find((e) => e.type === 'brain').changed.some((c) => c.edge === m.edge && c.from === 'wrong' && c.to === 'right'))
  assert.equal(t2.filter((e) => e.type === 'end').pop().turn.action, 'aha')
})

test('离线完整流程：空白大脑开场 → 教对一条 → 小测 → 睡觉 → 记录并入账号', async () => {
  const owner = 'd:test-device'
  const lessonId = 'chase'
  const open = await collect((emit) => engine.open(owner, lessonId, emit))
  assert.equal(open.find((e) => e.type === 'end').turn.who, 'xiaowen')
  const start = engine.studyView(owner, lessonId)
  assert.equal(start.brain.length, 0, '小问一开始是一张白纸，不预装任何想法')
  assert.equal(start.turns.length, 1)

  // 学生教对一条，小问记住
  const e3 = lessons[lessonId].edges.find((e) => e.id === 'e3')
  const t1 = await collect((emit) => engine.teachTurn(owner, lessonId, e3.text, emit))
  const brainEv = t1.find((e) => e.type === 'brain')
  assert.ok(brainEv.changed.some((c) => c.edge === 'e3' && c.to === 'right'), '教对的知识点应写进大脑')

  // 小测：答对的有证据，没教过的说不会
  const q = await collect((emit) => engine.quiz(owner, lessonId, emit))
  assert.equal(q.filter((e) => e.type === 'end').length, 3)
  const view = engine.studyView(owner, lessonId)
  assert.equal(view.quizzes.length, 1)
  assert.ok(view.quizzes[0].results.some((r) => !r.correct), '只教了一条，其余题应该答不上来')
  assert.ok(view.quizzes[0].results.every((r) => r.because))

  // 睡觉
  const sl = await collect((emit) => engine.sleepTurn(owner, lessonId, emit))
  assert.equal(sl.find((e) => e.type === 'end').turn.mood, 'sleepy')
  assert.equal(engine.studyView(owner, lessonId).sleeps, 1)

  // 同一时间重复提交会被拒绝
  const slow = engine.teachTurn(owner, lessonId, '再讲一点', () => {})
  await assert.rejects(engine.teachTurn(owner, lessonId, '问', () => {}), /还在处理/)
  await slow

  // 游客记录并入账号
  engine.adoptGuest(owner, 'u:7')
  assert.equal(engine.studyView(owner, lessonId).turns.length, 0, '设备上的记录已被清走，回到全新状态')
  assert.ok(engine.studyView('u:7', lessonId).turns.length > 5)
  assert.ok(engine.overview('u:7').find((x) => x.id === lessonId).started)
})

test('全班共性薄弱点：汇总学生的知识追踪，不含对话内容', async () => {
  for (const id of [101, 102, 103]) await collect((emit) => tutor.solveTurn(`u:${id}`, 'circuit', '串联电路里电流是怎么走的', emit))
  const weak = engine.classWeak([101, 102, 103])
  assert.ok(weak.length >= 1)
  assert.equal(weak[0].students, 3)
  assert.ok(!('turns' in weak[0]))
})

test('未知的课返回 404', () => {
  assert.throws(() => engine.studyView('x', 'nope'), (e) => e.status === 404)
})


test('学生看到的薄弱点不含完整说法，避免从中读到答案', async () => {
  const owner = 'd:no-leak-device'
  const ev = await collect((emit) => tutor.solveTurn(owner, 'circuit', '串联电路里电流是怎么走的', emit))
  const weak = ev.filter((e) => e.type === 'weak').pop().weak
  assert.ok(weak.length >= 1)
  for (const w of weak) {
    assert.ok(w.title)
    assert.ok(!('text' in w), '薄弱点不应带完整说法')
    for (const e of lessons.circuit.edges) assert.ok(!JSON.stringify(w).includes(e.text), '不应包含任何一条关系的完整说法')
  }
})

test('演示画面：每一课都有，数据合法，结论里的数字和计算一致', () => {
  assert.deepEqual(sceneProblems(), [])
  for (const id of Object.keys(lessons)) assert.ok(scenesFor(id).length >= 1, `${id} 没有演示画面`)
})

test('画面计算：浮沉、斜面、杠杆、透镜、酸稀释、滴定', () => {
  const f = math.floatState(0.6, 1)
  assert.equal(f.G, 6)
  assert.equal(f.F, 6)
  assert.equal(f.floats, true)
  assert.equal(math.floatState(7.9, 1).floats, false)
  assert.equal(math.inclineState(37, 2, 0.5).slides, true)
  assert.equal(math.inclineState(20, 2, 0.5).slides, false)
  assert.equal(math.leverState([[2, 3]], [[1, 6]]).balanced, true)
  const far = math.lensImage(10, 25, 4), near = math.lensImage(10, 6, 4)
  assert.ok(far.real && far.scale < 1 && far.inverted)
  assert.ok(!near.real && near.scale > 1)
  // 酸稀释再多也不会过 7；碱不会低于 7
  const acid = math.evalFn({ t: 'acid', p0: 6 }, 8)
  assert.ok(acid < 7.01 && acid > 6.99)
  assert.ok(math.evalFn({ t: 'base', p0: 11 }, 8) > 6.99)
  // 滴定：恰好中和时 pH = 7，终点前后各差一滴就大幅变化
  const t = { t: 'titr', ca: 0.1, va: 25, cb: 0.1 }
  assert.ok(Math.abs(math.evalFn(t, 25) - 7) < 0.01)
  assert.ok(math.evalFn(t, 25.05) - math.evalFn(t, 24.95) > 4)
})

test('小理老师：按题目找到对应的课（离线用关键词和知识点说法）', async () => {
  assert.equal(await tutor.routeProblem('汽车以 10 m/s 匀速行驶，摩托车从静止以 2 m/s² 追赶，什么时候距离最大？'), 'chase')
  assert.equal(await tutor.routeProblem('木块漂浮在水面上，为什么浮力等于重力？'), 'buoyancy')
  assert.equal(await tutor.routeProblem('为什么稀释浓硫酸要把酸倒进水里？'), 'dilution')
  assert.equal(await tutor.routeProblem('今天中午吃什么'), null)
  await assert.rejects(tutor.routeProblem('  '), (e) => e.status === 400)
})

test('小理老师：独立对话，连续追问逐级升到第 4 级，低级别不泄题，并配演示画面', async () => {
  const owner = 'd:tutor-1'
  const ev0 = await collect((emit) => tutor.startProblem(owner, '汽车以 10 m/s 匀速行驶，摩托车从静止以 2 m/s² 追赶，什么时候距离最大？', emit))
  assert.equal(ev0.find((e) => e.type === 'routed').lessonId, 'chase')
  const levels = [ev0.filter((e) => e.type === 'end').pop().turn.hintLevel]
  let sawScene = ev0.some((e) => e.type === 'scene')
  for (let i = 0; i < 4; i++) {
    const ev = await collect((emit) => tutor.solveTurn(owner, 'chase', '我还是不会，不知道从哪里想', emit))
    const end = ev.filter((e) => e.type === 'end').pop().turn
    levels.push(end.hintLevel)
    if (end.hintLevel < 4) assert.equal(leaks(end.text, lessons.chase, end.edges), false, `第 ${end.hintLevel} 级提示不能泄露结论`)
    sawScene ||= ev.some((e) => e.type === 'scene')
  }
  assert.ok(levels.every((x, i) => i === 0 || x >= levels[i - 1]), `提示等级应不降低：${levels}`)
  assert.equal(levels.at(-1), 4)
  assert.ok(sawScene, '追问几次后应当配上演示画面')
  const v = tutor.tutorView(owner, 'chase')
  assert.equal(v.turns.filter((t) => t.who === 'user').length, 5)
  assert.ok(v.turns.every((t) => t.who !== 'xiaowen'), '小理老师的对话里不应出现小问')
  assert.equal(engine.studyView(owner, 'chase').turns.length, 0, '小问那边的对话不受影响')
})

test('小理老师：学生自己说对了就记为想出来；笔记只写他真正做到的，没弄懂的不写答案', async () => {
  const owner = 'd:tutor-2'
  await collect((emit) => tutor.startProblem(owner, '汽车匀速行驶，摩托车从静止加速追赶，什么时候距离最大？', emit))
  const e3 = lessons.chase.edges.find((e) => e.id === 'e3').text
  const ev = await collect((emit) => tutor.solveTurn(owner, 'chase', e3, emit))
  assert.ok(ev.find((e) => e.type === 'weak').got >= 1, '学生说出了知识点，应记为自己想出来的')
  const notes = (await collect((emit) => tutor.makeNotes(owner, 'chase', emit))).find((e) => e.type === 'notes').notes
  assert.ok(notes.got.some((x) => x.edge === 'e3'))
  assert.ok(notes.got.every((x) => x.edge === 'e3'), '只有学生自己讲对的知识点才能写进"弄懂了"')
  for (const t of notes.todo) {
    assert.ok(!lessons.chase.edges.some((e) => t.line.includes(e.text)), '还没弄懂的条目不能把完整说法写出来')
  }
  await assert.rejects(tutor.makeNotes('d:nobody', 'chase', () => {}), (e) => e.status === 409)
})

test('知识点整理：没弄懂的只给标题，想出来后才显示完整说法；老师可看全部', async () => {
  const owner = 'd:tutor-3'
  const o0 = tutor.outlineView(owner, 'circuit')
  assert.ok(o0.items.every((x) => x.text === null && x.title), '新学生看不到任何完整说法')
  assert.equal(o0.summary, null)
  assert.ok(tutor.outlineView(owner, 'circuit', true).items.every((x) => x.text), '老师可以看全部')
  const e2 = lessons.circuit.edges.find((e) => e.id === 'e2').text
  await collect((emit) => tutor.startProblem(owner, '串联电路里电流是怎么走的', emit))
  await collect((emit) => tutor.solveTurn(owner, 'circuit', e2, emit))
  const o1 = tutor.outlineView(owner, 'circuit')
  assert.equal(o1.items.find((x) => x.edge === 'e2').status, 'got')
  assert.equal(o1.items.find((x) => x.edge === 'e2').text, e2)
  assert.ok(o1.items.filter((x) => x.status !== 'got' && x.status !== 'shown').every((x) => x.text === null))
})

test('小理老师的记录游客登录后并入账号', async () => {
  const owner = 'd:tutor-4'
  await collect((emit) => tutor.startProblem(owner, '为什么稀释浓硫酸要把酸倒进水里？', emit))
  engine.adoptGuest(owner, 'u:99')
  assert.equal(tutor.tutorView(owner, 'dilution').turns.length, 0)
  assert.ok(tutor.tutorView('u:99', 'dilution').turns.length >= 2)
})

test('目录里每一项都标了年级，并且和学段一致', () => {
  const junior = ['初一', '初二', '初三'], senior = ['高一', '高二', '高三']
  for (const c of catalog) assert.ok((c.stage === '初中' ? junior : senior).includes(c.grade), `${c.id} 的年级「${c.grade}」和学段「${c.stage}」对不上`)
})

test('数学：目录里标为 math 的每一课都有知识图和至少 3 个演示画面', () => {
  const ids = catalog.filter((c) => c.subject === 'math').map((c) => c.id)
  assert.ok(ids.length >= 6)
  for (const id of ids) {
    assert.ok(lessons[id], `${id} 缺知识图`)
    assert.equal(lessons[id].subject, 'math')
    assert.ok(scenesFor(id).length >= 3, `${id} 的演示画面少于 3 个`)
  }
})

test('数学计算：二次函数、勾股、单位圆、概率试验', () => {
  assert.equal(math.evalFn({ t: 'quad', a: 1, b: -4, c: 3 }, 2), -1)
  assert.equal(math.pythState(3, 4).c, 5)
  assert.equal(math.pythState(3, 4).integer, true)
  assert.equal(math.pythState(1, 1).integer, false)
  const u = math.unitState(150)
  assert.ok(Math.abs(u.sin - 0.5) < 1e-9 && Math.abs(u.cos + Math.sqrt(3) / 2) < 1e-9)
  assert.equal(u.quadrant, 2)
  assert.equal(math.unitState(90).tan, null)
  assert.equal(math.unitState(90).cos, 0)
  // 同一个 seed 永远得到同一串结果，所以画面和结论里写的数字对得上
  const f = { t: 'freq', p: 0.5, seed: 43 }
  assert.equal(math.evalFn(f, 5), math.evalFn(f, 5))
  assert.equal(math.evalFn(f, 5), 1)
  assert.ok(Math.abs(math.evalFn(f, 200) - 0.5) < 0.05)
})

test('数学：结论里写错数字会被校验器抓到', () => {
  const lesson = lessons.pythagoras
  const bad = { id: 'x', kind: 'geometry', title: 't', edges: ['e1'], prompt: 'p', takeaway: '面积是 9 和 16，合起来 26', spec: { type: 'pyth', a: 3, b: 4 } }
  assert.ok(validateScene('pythagoras', lesson, bad).length > 0)
})

test('生物：目录里标为 biology 的每一课都有知识图和至少 3 个演示画面', () => {
  const ids = catalog.filter((c) => c.subject === 'biology').map((c) => c.id)
  assert.ok(ids.length >= 5)
  for (const id of ids) {
    assert.ok(lessons[id], `${id} 缺知识图`)
    assert.equal(lessons[id].subject, 'biology')
    assert.ok(scenesFor(id).length >= 3, `${id} 的演示画面少于 3 个`)
  }
})

test('生物计算：分离定律、种群、酶、光合作用、质壁分离', () => {
  const c = math.crossState('Aa', 'Aa')
  assert.deepEqual([c.AA, c.Aa, c.aa, c.dom, c.rec], [1, 2, 1, 3, 1])
  const t = math.crossState('Aa', 'aa')
  assert.deepEqual([t.dom, t.rec], [2, 2])
  // S 型增长：K/2 时增长速率最大，最终稳定在 K
  const S = { t: 'sgrow', k: 500, n0: 10, r: 0.5 }, R = { t: 'srate', k: 500, n0: 10, r: 0.5 }
  const tPeak = Math.log(500 / 10 - 1) / 0.5
  assert.ok(Math.abs(math.evalFn(S, tPeak) - 250) < 0.01)
  assert.ok(math.evalFn(R, tPeak) > math.evalFn(R, tPeak - 1) && math.evalFn(R, tPeak) > math.evalFn(R, tPeak + 1))
  assert.ok(Math.abs(math.evalFn(S, 60) - 500) < 0.01)
  // 酶：最适温度活性 100，超过失活温度为 0
  const enz = { t: 'enz', opt: 37, w: 11, dead: 60 }
  assert.equal(math.evalFn(enz, 37), 100)
  assert.equal(math.evalFn(enz, 61), 0)
  // 光合作用：光照 0 时只有呼吸；光补偿点处净光合为 0
  const P = { t: 'photo', pmax: 30, half: 200, resp: 6 }
  assert.equal(math.evalFn(P, 0), -6)
  assert.ok(Math.abs(math.evalFn(P, math.photoPoints(30, 200, 6).comp)) < 1e-9)
  // 质壁分离：外界浓度不大于细胞液时不失水
  const O = { t: 'plasmo', cell: 0.2, max: 0.5, min: 40 }
  assert.equal(math.evalFn(O, 0.1), 100)
  assert.ok(math.evalFn(O, 0.5) < math.evalFn(O, 0.3))
})

test('生物：棋盘结论写错显隐比会被校验器抓到', () => {
  const bad = { id: 'x', kind: 'geometry', title: 't', edges: ['e3'], prompt: 'p', takeaway: '显性 2 格、隐性 2 格，显 : 隐 = 2 : 2', spec: { type: 'cross', p1: 'Aa', p2: 'Aa' } }
  assert.ok(validateScene('mendel', lessons.mendel, bad).length > 0)
})

test('小问：学生在讲错过的知识点上又只说结论时，着重追问这一点', async () => {
  const owner = 'd:test-probe'
  const id = 'buoyancy'
  await collect((emit) => engine.open(owner, id, emit))
  const m = lessons[id].misconceptions.find((x) => x.id === 'm2') // 越重的物体越容易沉下去（e4）
  await collect((emit) => engine.teachTurn(owner, id, m.wrong, emit)) // 先讲错一次：e4 成为薄弱点
  // 再提到 e4，但只给了个含糊的说法
  const ev = await collect((emit) => engine.teachTurn(owner, id, '密度小的上浮，密度大的下沉', emit))
  const turn = ev.filter((e) => e.type === 'end').pop().turn
  assert.equal(turn.action, 'probe', `应当追问薄弱点，实际是 ${turn.action}`)
  assert.ok(turn.text.length > 0)
})

test('演示画面：通用公式曲线和轨迹能算、能校验，写错的公式会被抓到', () => {
  assert.equal(math.evalFn({ t: 'expr', f: 'k / x', k: 6 }, 2), 3)
  assert.equal(math.evalFn({ t: 'expr', f: 'if(x > 0, sqrt(x), 0)' }, 9), 3)
  assert.deepEqual(math.pathAt({ t: 'expr', x: '2 + 3*t', y: '5 - 5*t^2', v: 0 }, 1), { x: 5, y: 0 })
  const lesson = lessons.lever
  const scene = (curve) => ({ id: 'x', kind: 'plot', title: 't', edges: ['e3'], prompt: 'p', takeaway: 'k', spec: { x: [1, 6, 'x'], y: [0, 7, 'y'], curves: [{ label: 'c', color: '#2F5BEA', fn: curve }], marks: [[2, 3, 'm']] } })
  assert.deepEqual(validateScene('lever', lesson, scene({ t: 'expr', f: 'k / x', k: 6 })), [])
  assert.ok(validateScene('lever', lesson, scene({ t: 'expr', f: 'k / (x -', k: 6 })).length > 0, '语法错误')
  assert.ok(validateScene('lever', lesson, scene({ t: 'expr', f: 'k / y', k: 6 })).length > 0, '用了没有的变量')
  assert.ok(validateScene('lever', lesson, scene({ t: 'expr', f: 'constructor' })).length > 0, '原型上的名字')
  assert.ok(validateScene('lever', lesson, scene({ t: 'expr', f: '10 * x', k: 6 })).length > 0, '超出纵轴范围')
})

test('每课的知识图和画面各自一个文件，文件名就是课程 id', async () => {
  const { readdirSync } = await import('node:fs')
  const ids = catalog.map((c) => c.id).sort()
  for (const dir of ['lessons', 'scenes']) {
    const files = readdirSync(new URL(`../shared/${dir}/`, import.meta.url)).map((f) => f.replace(/\.json$/, '')).sort()
    assert.deepEqual(files, ids, `shared/${dir}/ 和目录条目不一一对应`)
  }
})
