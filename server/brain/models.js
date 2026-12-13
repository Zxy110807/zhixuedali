/**
 * 小理老师建模：讲概念 → 建模型 → 学生动手试 → 用模型解题 → 可选加入目录。
 *
 * 模型由大模型写成数据，经 shared/modelSpec.js 校验后才保存和展示；校验不通过就把错误交回给模型重写，最多 2 次。
 * 建模要等一会儿（思考强度开到最高），所以分步骤推送进度。
 */
import { randomBytes } from 'node:crypto'
import { db } from '../db.js'
import { lessons as LESSONS, graphText } from './lessons.js'
import { aiEnabled, llmJson, llmStream, render } from './llm.js'
import { clip } from './util.js'
import { BuddyError } from './errors.js'
import { routeProblem } from './tutor.js'
import { validateModel } from '../../shared/modelSpec.js'
import { evaluate } from '../../shared/expr.js'

const SUBJECT = { math: '数学', physics: '物理', chemistry: '化学', biology: '生物' }
const MAX_REPAIRS = 2
const MAX_PER_DAY = { anon: 3, free: 10, pro: 60, school: 60 }
const MAX_PUBLISHED_PER_OWNER = 20

const busy = new Set()
async function locked(id, fn) {
  if (busy.has(id)) throw new BuddyError(409, '上一步还在处理，请稍等')
  busy.add(id)
  try { return await fn() } finally { busy.delete(id) }
}

// ---------- 存取 ----------

const load = (id) => {
  const row = db.prepare('SELECT * FROM ai_models WHERE id = ?').get(id)
  return row ? { ...row, data: JSON.parse(row.data) } : null
}
function save(m) {
  db.prepare(`INSERT INTO ai_models (id, owner, status, question, data, published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, published = excluded.published, updated_at = excluded.updated_at`)
    .run(m.id, m.owner, m.status, m.question, JSON.stringify(m.data), m.published ? 1 : 0, m.created_at, Date.now())
}
const mine = (owner, id) => {
  const m = load(id)
  if (!m || m.owner !== owner) throw new BuddyError(404, '找不到这个模型')
  return m
}
/** 自己的模型，或者别人已加入目录的模型。 */
const viewable = (owner, id) => {
  const m = load(id)
  if (!m || (m.owner !== owner && !m.published)) throw new BuddyError(404, '找不到这个模型')
  return m
}

/** 今天这个人已经建了几个模型。 */
function builtToday(owner) {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  return db.prepare('SELECT COUNT(*) AS n FROM ai_models WHERE owner = ? AND created_at >= ?').get(owner, start.getTime()).n
}

/** 游客登录后，把设备上的模型并入账号。 */
export function adoptModels(deviceOwner, userOwner) {
  if (!deviceOwner || deviceOwner === userOwner) return
  db.prepare('UPDATE ai_models SET owner = ? WHERE owner = ?').run(userOwner, deviceOwner)
}

// ---------- 知识库：相关课的知识图 ----------

/**
 * 小理老师的知识库：平台里 27 课的知识图。按问题找到最相关的一课，把它的知识点、关系和常见错误想法交给模型参考。
 * 没匹配到课时，靠模型自己的知识，提示词里会说明。
 */
async function knowledgeFor(question) {
  const id = await routeProblem(question).catch(() => null)
  if (!id) return { lessonId: null, text: '平台的知识库里没有和这个问题直接对应的课，请凭你自己的学科知识来做，务必保证科学上正确。' }
  const l = LESSONS[id]
  return {
    lessonId: id, subject: l.subject, stage: l.stage,
    text: `平台知识库里最相关的一课是「${l.title}」（${SUBJECT[l.subject]}·${l.stage}）。这一课的知识图可以参考，但模型要贴着学生的问题来做：\n${graphText(l)}`,
  }
}

// ---------- 视图 ----------

/** 发给页面的模型：只含学生能看的东西。 */
export function modelView(m, owner) {
  const d = m.data
  return {
    id: m.id, status: m.status, question: m.question, published: !!m.published, mine: m.owner === owner,
    createdAt: m.created_at, explain: d.explain ?? '', spec: d.spec ?? null, error: d.error ?? null,
    // 对话只给模型的主人看；别人打开目录里的模型，从空白对话开始
    chat: m.owner === owner ? (d.chat ?? []).slice(-40) : [], solved: m.owner === owner && !!d.solved, lessonId: d.lessonId ?? null, progress: d.progress ?? [],
  }
}

export function listMine(owner) {
  return db.prepare('SELECT * FROM ai_models WHERE owner = ? ORDER BY updated_at DESC LIMIT 50').all(owner)
    .map((r) => ({ id: r.id, status: r.status, question: r.question, published: !!r.published, title: JSON.parse(r.data).spec?.title ?? null, updatedAt: r.updated_at }))
}

/** 已加入目录的 AI 模型：所有人都能在虚拟实验/解题模型里看到。 */
export function listPublished() {
  return db.prepare("SELECT * FROM ai_models WHERE published = 1 AND status = 'ready' ORDER BY updated_at DESC LIMIT 200").all().map((r) => {
    const s = JSON.parse(r.data).spec
    return { id: r.id, kind: s.kind, subject: s.subject, stage: s.stage, title: s.title, concept: s.concept, keywords: s.keywords, ai: true }
  })
}

export function getModel(owner, id) {
  return modelView(viewable(owner, id), owner)
}

// ---------- 建模 ----------

/**
 * 发起一次建模。分三步推送：讲概念（流式）→ 建模型（等待，带进度）→ 校验通过后推送模型。
 * tier 用来限制每天的建模次数。
 */
export async function buildModel(owner, question, tier, emit) {
  if (!aiEnabled()) throw new BuddyError(503, '建模需要接入 AI。现在是离线模式，可以先选择"不用建模"，让小理老师正常指导。')
  const q = clip(question, 800)
  if (!q) throw new BuddyError(400, '请先告诉小理老师你想弄懂的问题')
  const max = MAX_PER_DAY[tier] ?? MAX_PER_DAY.free
  if (builtToday(owner) >= max) throw new BuddyError(429, `今天已经建了 ${max} 个模型，明天再来${tier === 'anon' ? '，或者注册账号' : ''}`)

  const now = Date.now()
  const m = { id: randomBytes(9).toString('base64url'), owner, status: 'building', question: q, data: { chat: [], progress: [] }, published: 0, created_at: now }
  save(m)
  emit({ type: 'created', id: m.id })
  const step = (key, text) => { m.data.progress.push({ key, text, at: Date.now() }); emit({ type: 'step', key, text }); save(m) }

  await locked(`m|${m.id}`, async () => {
    try {
      step('route', '在知识库里找相关的知识')
      const kb = await knowledgeFor(q)
      m.data.lessonId = kb.lessonId
      const subj = SUBJECT[kb.subject] ?? '理科'
      const stage = kb.stage ?? '初高中'

      // 第一步：先把概念讲清楚（流式，学生边等边看）
      step('explain', '先把概念讲清楚')
      let explain = ''
      emit({ type: 'explain_start' })
      for await (const d of llmStream('tutor', [{ role: 'system', content: render('model-explain', { stage, subject: subj, question: q, knowledge: kb.text }) }, { role: 'user', content: q }])) {
        explain += d
        emit({ type: 'explain_delta', text: d })
      }
      m.data.explain = explain.trim()
      save(m)

      // 第二步：建模型。校验不通过就把错误发回去重写。
      let spec = null, errors = []
      for (let attempt = 0; attempt <= MAX_REPAIRS && !spec; attempt++) {
        step(attempt ? `repair${attempt}` : 'build', attempt ? `模型有 ${errors.length} 处问题，正在修改（第 ${attempt} 次）` : '设计参数、公式和画面（这一步要想一会儿）')
        const repair = attempt ? `\n## 上一版没有通过检查，问题如下，请逐条改正后重新输出完整的模型：\n${errors.map((e) => `- ${e}`).join('\n')}` : ''
        let raw
        try {
          raw = await llmJson('tutor', [{ role: 'system', content: render('model-build', { stage, subject: subj, question: q, knowledge: kb.text, repair }) }, { role: 'user', content: '请输出模型的 JSON。' }], { timeoutMs: 420000 })
        } catch (e) {
          errors = [`输出不是合法的 JSON：${e.message}`]
          continue
        }
        step('check', '检查公式：在每个参数的整个范围里都要算得出数')
        const v = validateModel(raw)
        if (v.ok) spec = v.spec
        else { errors = v.errors; console.warn('[model] 校验没通过：', errors.slice(0, 5).join('；')) }
      }
      if (!spec) {
        m.status = 'failed'
        m.data.error = `模型没能通过检查：${errors.slice(0, 3).join('；')}`
        save(m)
        emit({ type: 'failed', message: '这次没能建出一个可靠的模型。可以换个说法再试一次，或者先选择"不用建模"让小理老师直接指导。', detail: errors.slice(0, 5) })
        return
      }
      m.data.spec = spec
      m.status = 'ready'
      step('ready', '模型建好了')
      emit({ type: 'model', spec })
    } catch (e) {
      m.status = 'failed'
      m.data.error = e.message
      save(m)
      emit({ type: 'failed', message: `建模出错了：${e instanceof BuddyError ? e.message : 'AI 服务暂时不可用，请稍后再试'}` })
    }
  })
  return m.id
}

// ---------- 用模型：对话、试一试、解题 ----------

function stateText(spec, values) {
  const params = Object.fromEntries(spec.params.map((p) => [p.id, Number.isFinite(values?.[p.id]) ? Math.min(p.max, Math.max(p.min, values[p.id])) : p.value]))
  let env
  try { env = evaluate(spec, params) } catch { env = params }
  const f = (v) => (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '—')
  return {
    params: spec.params.map((p) => `- ${p.label}（${p.id}）= ${f(params[p.id])} ${p.unit}，可调范围 ${p.min}~${p.max}`).join('\n'),
    derived: spec.derived.map((d) => `- ${d.label}（${d.id}）= ${f(env[d.id])} ${d.unit}`).join('\n') || '（没有）',
  }
}

/** 别人的对话不存进模型，由页面带上最近几句。 */
const visitorChat = (history) => (Array.isArray(history) ? history : []).slice(-10)
  .filter((t) => t && (t.who === 'user' || t.who === 'xiaoli') && typeof t.text === 'string')
  .map((t) => ({ who: t.who, text: clip(t.text, 800), at: Number(t.at) || Date.now() }))

/**
 * 学生一边调参数一边和小理老师说话。values 是页面上当前的参数取值，done 是已完成的"试一试"序号。
 * 模型的主人的对话存在模型里；别人用目录里的模型时，history 是页面上的对话，不保存。
 */
export async function chatModel(owner, id, say, values, done, emit, history) {
  const m = viewable(owner, id)
  const own = m.owner === owner
  if (!own) m.data.chat = visitorChat(history)
  if (m.status !== 'ready') throw new BuddyError(409, '模型还没建好')
  const text = clip(say, 800)
  if (!text) throw new BuddyError(400, '说点什么再发送吧')
  await locked(`m|${m.id}|${owner}`, async () => {
    const spec = m.data.spec
    const st = stateText(spec, values)
    const doneSet = new Set(Array.isArray(done) ? done : [])
    const turn = { who: 'user', text, at: Date.now() }
    m.data.chat.push(turn)
    emit({ type: 'user_turn', turn })
    const system = render('model-chat', {
      stage: spec.stage, subject: SUBJECT[spec.subject], question: m.question, title: spec.title, concept: spec.concept,
      params: st.params, derived: st.derived,
      checks: spec.checks.map((c, i) => `- ${c.text}：${doneSet.has(i) ? '已完成' : '还没完成'}`).join('\n'),
      problem: spec.problem.q, transcript: m.data.chat.slice(-10).map((t) => `[${t.who === 'user' ? '学生' : '小理老师'}] ${t.text}`).join('\n'), say: text,
    })
    let out = ''
    emit({ type: 'start' })
    try {
      for await (const d of llmStream('tutor', [{ role: 'system', content: system }, { role: 'user', content: text }])) { out += d; emit({ type: 'delta', text: d }) }
    } catch (e) {
      m.data.chat.pop()
      if (own) save(m)
      throw new BuddyError(503, `小理老师暂时没法回答：${e.message}`)
    }
    const reply = { who: 'xiaoli', text: out.trim(), at: Date.now() }
    m.data.chat.push(reply)
    if (own) save(m)
    emit({ type: 'end', turn: reply })
  })
}

/** 核对学生用模型算出的答案。答案在服务端算，学生看不到公式。 */
export function checkAnswer(owner, id, answers) {
  const m = viewable(owner, id)
  if (m.status !== 'ready') throw new BuddyError(409, '模型还没建好')
  const fields = m.data.spec.problem.fields
  const want = fields.map((f) => evaluate({ derived: [{ id: 'a', expr: f.answer }] }, {}).a)
  const got = (Array.isArray(answers) ? answers : []).map((v) => Number(String(v).replace(/[，,\s]/g, '')))
  const ok = fields.map((_, i) => Number.isFinite(got[i]) && Math.abs(got[i] - want[i]) <= Math.max(Math.abs(want[i]) * 0.02, 0.01))
  const all = ok.every(Boolean)
  if (all && !m.data.solved && m.owner === owner) { m.data.solved = true; save(m) }
  return { ok, all, solution: all ? m.data.spec.problem.solution : null }
}

/** 学生决定是否把模型加入虚拟实验/解题模型的目录。 */
export function publishModel(owner, id, on) {
  const m = mine(owner, id)
  if (m.status !== 'ready') throw new BuddyError(409, '模型还没建好')
  if (on && !m.published) {
    const n = db.prepare('SELECT COUNT(*) AS n FROM ai_models WHERE owner = ? AND published = 1').get(owner).n
    if (n >= MAX_PUBLISHED_PER_OWNER) throw new BuddyError(429, `最多可以加入 ${MAX_PUBLISHED_PER_OWNER} 个模型，先撤回一些旧的吧`)
  }
  m.published = on ? 1 : 0
  save(m)
  return { published: !!m.published, kind: m.data.spec.kind }
}

export function deleteModel(owner, id) {
  mine(owner, id)
  db.prepare('DELETE FROM ai_models WHERE id = ?').run(id)
}
