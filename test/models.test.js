import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DB_FILE = join(tmpdir(), `zx-models-${process.pid}-${Date.now()}.db`)
delete process.env.AI_API_KEY

const { compile, evaluate, interpolate, ExprError } = await import('../shared/expr.js')
const { validateModel } = await import('../shared/modelSpec.js')
const models = await import('../server/brain/models.js')
const { db } = await import('../server/db.js')

const run = (src, env = {}) => compile(src)(env)

test('表达式：优先级、乘方右结合、负号、比较和逻辑', () => {
  assert.equal(run('1 + 2 * 3'), 7)
  assert.equal(run('2 ^ 3 ^ 2'), 512)
  assert.equal(run('-2 ^ 2'), -4)
  assert.equal(run('(1 + 2) * 3'), 9)
  assert.equal(run('10 % 4'), 2)
  assert.equal(run('3 > 2 && 1 < 0 || !0'), 1)
  assert.equal(run('if(x > 0, 1, -1)', { x: -5 }), -1)
  assert.ok(Math.abs(run('sind(30)') - 0.5) < 1e-12)
  assert.ok(Math.abs(run('sqrt(2*h/g)', { h: 20, g: 10 }) - 2) < 1e-12)
  assert.equal(run('clamp(15, 0, 10)'), 10)
  assert.ok(Math.abs(run('pi') - Math.PI) < 1e-12)
})

test('表达式：不能碰到 JavaScript 的原型和全局对象', () => {
  for (const src of ['constructor', '__proto__', 'toString', 'globalThis', 'process', 'x.constructor', 'this', '[1]', 'a = 1', '"s"', 'f()']) {
    assert.throws(() => compile(src, new Set(['x'])), ExprError, src)
  }
  // 不给名单时，未知名字算出 NaN，而不是拿到原型上的函数
  assert.ok(Number.isNaN(run('constructor')))
  assert.ok(Number.isNaN(run('hasOwnProperty', {})))
  assert.throws(() => compile('1+'.repeat(300) + '1'), ExprError)
  assert.throws(() => compile('max(1)'.replace('max', 'eval')), ExprError)
})

test('表达式：名单里没有的量直接报错', () => {
  assert.throws(() => compile('v0 * t', new Set(['v0'])), /t/)
  assert.doesNotThrow(() => compile('v0 * t', new Set(['v0', 't'])))
})

test('派生量按顺序计算，插值显示数值', () => {
  const env = evaluate({ derived: [{ id: 't', expr: 'sqrt(2*h/g)' }, { id: 'x', expr: 'v0*t' }] }, { h: 20, g: 10, v0: 10 })
  assert.ok(Math.abs(env.t - 2) < 1e-12)
  assert.ok(Math.abs(env.x - 20) < 1e-12)
  assert.equal(interpolate('射程 {x} m', env), '射程 20 m')
})

/** 平抛：一个能通过校验的模型。 */
const good = () => ({
  title: '平抛运动', subject: 'physics', stage: '高中', kind: 'model', concept: '水平匀速、竖直自由落体，用时相同。',
  keywords: ['平抛'],
  params: [
    { id: 'v0', label: '水平初速度', unit: 'm/s', min: 1, max: 30, step: 1, value: 10 },
    { id: 'h', label: '平台高度', unit: 'm', min: 1, max: 80, step: 1, value: 20 },
  ],
  derived: [
    { id: 'g', label: '重力加速度', unit: 'm/s²', expr: '10' },
    { id: 'T', label: '飞行时间', unit: 's', expr: 'sqrt(2*h/g)' },
    { id: 'X', label: '水平射程', unit: 'm', expr: 'v0*T' },
  ],
  readouts: ['T', 'X', 'nope'],
  views: [
    { kind: 'motion', title: '运动回放', tmax: 'T', xmin: 0, xmax: 250, ymin: 0, ymax: 85, ground: true,
      bodies: [{ label: '小球', x: 'v0*t', y: 'h - g*t^2/2', r: 9 }] },
    { kind: 'plot', title: '射程和初速度', xvar: 'u', xmin: 0, xmax: 30, curves: [{ label: '射程', y: 'u*T' }], marks: [{ x: 'v0', y: 'X', label: '现在' }] },
  ],
  checks: [{ text: '把飞行时间调到 3 s 以上', when: 'T >= 3' }],
  problem: { q: '20 m 高、10 m/s 平抛，求时间和射程', fields: [{ label: '时间', answer: 'sqrt(2*20/10)', unit: 's' }, { label: '射程', answer: '10*sqrt(4)', unit: 'm' }], hint: '先竖直后水平', solution: 't = 2 s，x = 20 m' },
  extra: '会被丢掉',
})

test('模型校验：合格的模型通过，清洗掉不认识的字段和量', () => {
  const v = validateModel(good())
  assert.deepEqual(v.errors, [])
  assert.ok(v.ok)
  assert.equal(v.spec.extra, undefined)
  assert.deepEqual(v.spec.readouts, ['T', 'X'])
  assert.equal(v.spec.views[0].bodies[0].r, 9)
})

test('模型校验：各种坏模型都被拦下，并说清哪里不对', () => {
  const cases = [
    [(m) => { m.derived[1].expr = 'sqrt(2*h/g - 3)' }, /算不出数/],
    [(m) => { m.derived[2].expr = 'v0 * Tt' }, /派生量 X/],
    [(m) => { m.params[1].id = 'sin' }, /内置函数/],
    [(m) => { m.params[1].id = 'v0' }, /重复/],
    [(m) => { m.params[0].value = 99 }, /初始值/],
    [(m) => { m.checks[0].when = 'T > 100' }, /成立不了/],
    [(m) => { m.views[0].tmax = '1000' }, /tmax/],
    [(m) => { m.views[1].curves[0].y = '1/(u-0)' }, /曲线/],
    [(m) => { m.problem.fields[0].answer = 'v0*2' }, /答案/],
    [(m) => { m.problem.fields[0].answer = 'sqrt(-1)' }, /算不出数/],
    [(m) => { m.subject = 'history' }, /科目/],
    [(m) => { m.views = [] }, /画面/],
    [(m) => { m.derived[0].expr = 'constructor' }, /派生量 g/],
  ]
  for (const [mutate, re] of cases) {
    const m = good(); mutate(m)
    const v = validateModel(m)
    assert.equal(v.ok, false, String(re))
    assert.equal(v.spec, null)
    assert.ok(v.errors.some((e) => re.test(e)), `${re} 不在 ${v.errors.join('；')}`)
  }
})

test('模型校验：乱七八糟的输入不会抛错', () => {
  for (const raw of [null, 42, 'x', [], { params: 'x' }, { params: [{ id: 'a' }], derived: [{ id: 'b', expr: {} }] }, { views: [null, { kind: 'motion', bodies: [null] }] }]) {
    const v = validateModel(raw)
    assert.equal(v.ok, false)
    assert.ok(v.errors.length > 0)
  }
})

/** 直接放一个建好的模型进数据库，测试离线也能用的部分。 */
function seed(owner, published = 0) {
  const id = `t${Math.random().toString(36).slice(2, 10)}`
  const spec = validateModel(good()).spec
  db.prepare('INSERT INTO ai_models (id, owner, status, question, data, published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, owner, 'ready', '平抛', JSON.stringify({ spec, explain: '讲解', chat: [{ who: 'user', text: '私下的话', at: 1 }], progress: [] }), published, Date.now(), Date.now())
  return id
}

test('建模需要 AI：离线时给出 503 和替代办法', async () => {
  await assert.rejects(models.buildModel('d:a', '平抛', 'anon', () => {}), (e) => e.status === 503 && /不用建模/.test(e.message))
})

test('核对答案：在服务端算，允许 2% 误差', () => {
  const id = seed('d:owner')
  assert.deepEqual(models.checkAnswer('d:owner', id, ['2', '20']).ok, [true, true])
  assert.deepEqual(models.checkAnswer('d:owner', id, ['2.03', '25']).ok, [true, false])
  assert.equal(models.checkAnswer('d:owner', id, ['1', '20']).solution, null)
  assert.match(models.checkAnswer('d:owner', id, ['2', '20']).solution, /x = 20 m/)
})

test('加入目录和撤回：只有主人能改；别人只能用已加入的，看不到主人的对话', () => {
  const id = seed('d:owner')
  assert.throws(() => models.getModel('d:other', id), (e) => e.status === 404)
  assert.throws(() => models.publishModel('d:other', id, true), (e) => e.status === 404)
  assert.equal(models.listPublished().some((r) => r.id === id), false)

  assert.equal(models.publishModel('d:owner', id, true).published, true)
  const row = models.listPublished().find((r) => r.id === id)
  assert.equal(row.kind, 'model')
  assert.equal(row.title, '平抛运动')

  const seen = models.getModel('d:other', id)
  assert.equal(seen.mine, false)
  assert.deepEqual(seen.chat, [])
  assert.equal(models.getModel('d:owner', id).chat.length, 1)
  assert.ok(models.checkAnswer('d:other', id, ['2', '20']).all)
  assert.throws(() => models.publishModel('d:other', id, false), (e) => e.status === 404)
  assert.throws(() => models.deleteModel('d:other', id), (e) => e.status === 404)

  assert.equal(models.publishModel('d:owner', id, false).published, false)
  assert.throws(() => models.getModel('d:other', id), (e) => e.status === 404)
})

test('游客登录后，模型归到账号下', () => {
  const id = seed('d:guest')
  models.adoptModels('d:guest', 'u:7')
  assert.equal(models.getModel('u:7', id).mine, true)
  assert.throws(() => models.getModel('d:guest', id), (e) => e.status === 404)
})
