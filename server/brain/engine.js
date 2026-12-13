/**
 * 学习搭子引擎：学生把一课教给"小问"，卡住了问"小理老师"，教完让小问做题检验。
 * 小问记得什么、答对答错全由 brain.js 的规则决定；模型只负责把话说出来。
 */
import { db } from '../db.js'
import { lessons as LESSONS } from './lessons.js'
import { active, answer, emptyBrain, pickQuiz, sleep as sleepBrain, teach, view } from './brain.js'
import { dueAt, emptyLearner, level, observe, weakPoints } from './learner.js'
import { roles } from './roles.js'
import { aiEnabled } from './llm.js'
import { clip, parseClaims } from './util.js'
import { adoptTutor } from './tutor.js'
import { adoptModels } from './models.js'
import { BuddyError } from './errors.js'
import { readFileSync } from 'node:fs'

const catalog = JSON.parse(readFileSync(new URL('../../shared/catalog.json', import.meta.url), 'utf8'))
const itemOf = Object.fromEntries(catalog.map((c) => [c.id, c]))

const MOOD = { greet: 'happy', ack: 'listening', aha: 'aha', ask_vague: 'confused', ask_gap: 'curious', doubt: 'confused', probe: 'curious', ready: 'happy', off_topic: 'curious' }
const ACTIONS = ['ack', 'aha', 'ask_vague', 'ask_gap', 'doubt', 'probe', 'ready', 'off_topic']

export { BuddyError }

const busy = new Set()
async function locked(id, fn) {
  if (busy.has(id)) throw new BuddyError(409, '上一步还在处理，请稍等')
  busy.add(id)
  try { return await fn() } finally { busy.delete(id) }
}

const lessonOf = (id) => {
  const l = LESSONS[id]
  if (!l) throw new BuddyError(404, '找不到这一课')
  return l
}

// ---------- 存取 ----------

function loadStudy(owner, lessonId, now) {
  const row = db.prepare('SELECT data FROM studies WHERE owner = ? AND lesson_id = ?').get(owner, lessonId)
  if (row) return JSON.parse(row.data)
  const l = lessonOf(lessonId)
  // 小问是一张白纸：不预装任何想法，脑子里只有学生教给他的东西（包括学生教错的）
  return { turns: [], brain: emptyBrain(now), terms: [], quizzes: [] }
}
function saveStudy(owner, lessonId, s) {
  db.prepare(`INSERT INTO studies (owner, lesson_id, data, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(owner, lesson_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
    .run(owner, lessonId, JSON.stringify(s), Date.now())
}
function loadLearner(owner, now) {
  const row = db.prepare('SELECT data FROM learners WHERE owner = ?').get(owner)
  return row ? JSON.parse(row.data) : emptyLearner(now)
}
function saveLearner(owner, m) {
  db.prepare(`INSERT INTO learners (owner, data, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(owner) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
    .run(owner, JSON.stringify(m), Date.now())
}

/** 游客登录或注册后，把设备上的学习记录并入账号（账号里已有的那一课不覆盖）。 */
export function adoptGuest(deviceOwner, userOwner) {
  if (!deviceOwner || deviceOwner === userOwner) return
  const rows = db.prepare('SELECT lesson_id, data, updated_at FROM studies WHERE owner = ?').all(deviceOwner)
  for (const r of rows) {
    db.prepare('INSERT OR IGNORE INTO studies (owner, lesson_id, data, updated_at) VALUES (?, ?, ?, ?)').run(userOwner, r.lesson_id, r.data, r.updated_at)
  }
  const g = db.prepare('SELECT data FROM learners WHERE owner = ?').get(deviceOwner)
  if (g) {
    const mine = loadLearner(userOwner, Date.now())
    const theirs = JSON.parse(g.data)
    saveLearner(userOwner, { mastery: { ...theirs.mastery, ...mine.mastery }, updatedAt: Date.now() })
  }
  adoptTutor(deviceOwner, userOwner)
  adoptModels(deviceOwner, userOwner)
  db.prepare('DELETE FROM studies WHERE owner = ?').run(deviceOwner)
  db.prepare('DELETE FROM learners WHERE owner = ?').run(deviceOwner)
}

// ---------- 文本 ----------

const progressOf = (brain, lesson, now) => {
  const core = lesson.edges.filter((e) => e.level === 'core')
  const ok = active(brain, now).filter((b) => b.state === 'right' && core.some((e) => e.id === b.edge)).length
  return core.length ? Math.round((ok / core.length) * 100) / 100 : 0
}

/** 小问能看到的自己：只有他记得的那些话，错的也照样写。 */
function beliefsText(brain, lesson, now) {
  const text = new Map(lesson.edges.map((e) => [e.id, e.text]))
  const xs = active(brain, now).map((b) =>
    b.state === 'right' ? `- ${text.get(b.edge)}`
      : b.state === 'wrong' ? `- ${b.wrongText ?? '（理解错了）'}`
        : `- 好像听说过：${text.get(b.edge)?.slice(0, 8)}……，但说不清`)
  return xs.length ? xs.join('\n') : '（还什么都不懂）'
}
const statesOf = (brain, now) => Object.fromEntries(active(brain, now).map((b) => [b.edge, b.state]))
const brainForStaff = (brain, now) => Object.entries(statesOf(brain, now)).map(([k, v]) => `${k}：${v}`).join('；') || '（空）'
const transcript = (turns) =>
  turns.slice(-10).map((t) => `#${t.n} [${t.who === 'user' ? (t.to === 'xiaoli' ? '学生问小理老师' : '学生') : t.who === 'xiaoli' ? '小理老师' : '小问'}] ${t.text}`).join('\n') || '（还没有对话）'

function localLearner(learner, lessonId) {
  const prefix = `${lessonId}:`
  return { updatedAt: learner.updatedAt, mastery: Object.fromEntries(Object.entries(learner.mastery).filter(([k]) => k.startsWith(prefix))) }
}
/**
 * 这个学生在这一课上的薄弱点：讲错过、卡住过、或者掌握概率低。
 * 只给编号和次数，提示词里用它决定小问追问哪里，不把知识图的答案交给小问。
 */
function weakFocus(learner, l, now) {
  return weakPoints(localLearner(learner, l.id), l, now, 3).map((w) => ({ edge: w.edge, wrong: w.wrong, asked: w.asked, level: Math.round(w.level * 100) / 100 }))
}

const toolName = (id) => {
  const c = itemOf[id]
  return c ? `${c.title}（${c.kind === 'lab' ? '虚拟实验' : '解题模型'}）` : '这一课的互动内容'
}

// ---------- 说话 ----------

async function say(who, s, emit, it, extra) {
  const n = s.turns.length + 1
  emit({ type: 'start', who, n, mood: extra.mood, hintLevel: extra.hintLevel })
  let text = ''
  for await (const d of it) {
    text += d
    emit({ type: 'delta', text: d })
  }
  text = text.trim().replace(/^(小问|小理老师)\s*[:：]\s*/, '').replace(/^["“「]([\s\S]*)["”」]$/, '$1').slice(0, 500)
  if (!text) throw new Error(`${who === 'xiaoli' ? '小理老师' : '小问'}没有说话`)
  const turn = { n, who, text, at: Date.now(), ...extra }
  emit({ type: 'end', turn })
  return turn
}

async function xiaowenSays(s, l, emit, action, vars, extra = {}) {
  const now = Date.now()
  const mood = action === 'quiz' ? 'thinking' : action === 'after_sleep' ? 'sleepy' : MOOD[action]
  const it = roles.xiaowen({ stage: l.stage, title: l.title, beliefs: beliefsText(s.brain, l, now), terms: s.terms, turns: s.turns, action, vars })
  const turn = await say('xiaowen', s, emit, it, { mood, action: action === 'quiz' || action === 'after_sleep' ? undefined : action, ...extra })
  s.turns.push(turn)
  return turn
}

// ---------- 对外 ----------

export function studyView(owner, lessonId) {
  const l = lessonOf(lessonId)
  const now = Date.now()
  const s = loadStudy(owner, lessonId, now)
  return {
    lessonId, title: l.title, subject: l.subject, stage: l.stage, tool: toolName(lessonId), ai: aiEnabled(),
    nodes: l.nodes.map(({ id, label, kind, level: lv }) => ({ id, label, kind, level: lv })),
    edges: l.edges.map(({ id, from, to, rel, level: lv }) => ({ id, from, to, rel, level: lv })),
    brain: view(s.brain, l, now), turns: s.turns, quizzes: s.quizzes,
    progress: progressOf(s.brain, l, now), sleeps: s.brain.sleeps,
  }
}

/** 所有课的概览：进度、是否该复习。 */
export function overview(owner) {
  const now = Date.now()
  const learner = loadLearner(owner, now)
  const rows = new Map(db.prepare('SELECT lesson_id, data FROM studies WHERE owner = ?').all(owner).map((r) => [r.lesson_id, JSON.parse(r.data)]))
  return Object.values(LESSONS).map((l) => {
    const s = rows.get(l.id)
    const mastery = Object.values(localLearner(learner, l.id).mastery)
    return {
      id: l.id, title: l.title, subject: l.subject, stage: l.stage,
      started: !!s, progress: s ? progressOf(s.brain, l, now) : 0,
      quizBest: s?.quizzes.length ? Math.max(...s.quizzes.map((q) => q.score)) : null,
      due: mastery.some((m) => dueAt(m) < now),
    }
  })
}

export async function open(owner, lessonId, emit) {
  const l = lessonOf(lessonId)
  await locked(`${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = loadStudy(owner, lessonId, now)
    emit({ type: 'brain', brain: view(s.brain, l, now), changed: [], progress: progressOf(s.brain, l, now) })
    if (s.turns.length) return
    await xiaowenSays(s, l, emit, 'greet', { opening: '' })
    saveStudy(owner, lessonId, s)
  })
}

/** 学生给小问讲一句。 */
export async function teachTurn(owner, lessonId, text, emit) {
  const l = lessonOf(lessonId)
  await locked(`${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = loadStudy(owner, lessonId, now)
    const before = s.turns.length
    const userTurn = { n: before + 1, who: 'user', to: 'xiaowen', text: clip(text, 1000), at: now }
    s.turns.push(userTurn)
    emit({ type: 'user_turn', turn: userTurn })
    try {
      const weak = weakFocus(loadLearner(owner, now), l, now)
      const out = await roles.analyze({
        lesson: l, brain: brainForStaff(s.brain, now), states: statesOf(s.brain, now),
        transcript: transcript(s.turns), latest: userTurn.text, turn: userTurn.n, weak,
        taughtWrong: Object.fromEntries(Object.values(s.brain.beliefs).filter((b) => b.state === 'wrong' && b.wrongText).map((b) => [b.edge, b.wrongText])),
      })
      const claims = parseClaims(out.claims, l, userTurn.text)
      const prevWrong = Object.values(s.brain.beliefs).filter((b) => b.state === 'wrong')
      const r = teach(s.brain, claims, { turn: userTurn.n, text: userTurn.text }, now)
      s.brain = r.brain
      s.terms = [...new Set([...s.terms, ...(Array.isArray(out.new_terms) ? out.new_terms : []).map((x) => clip(x, 20)).filter(Boolean)])].slice(-40)
      userTurn.edges = claims.map((c) => c.edge)
      let learner = loadLearner(owner, now)
      for (const c of claims) {
        const o = c.state === 'right' ? { kind: 'taught_right' } : c.state === 'wrong' ? { kind: 'taught_wrong', what: userTurn.text } : { kind: 'taught_vague' }
        learner = observe(learner, `${lessonId}:${c.edge}`, o, now)
      }
      saveLearner(owner, learner)
      emit({ type: 'brain', brain: view(s.brain, l, now), changed: r.changed, progress: progressOf(s.brain, l, now) })

      let action = ACTIONS.find((a) => a === out.next) ?? 'ack'
      // 学生在一个薄弱的知识点上只讲了个结论（含糊或讲错），小问就着重追问这一条
      const shaky = claims.find((c) => (c.state === 'vague' || c.state === 'wrong') && weak.some((w) => w.edge === c.edge))
      if (shaky && action !== 'aha' && action !== 'probe') action = 'probe'
      const fixed = r.changed.find((c) => c.from === 'wrong' && c.to === 'right')
      if (fixed) action = 'aha'
      else if (action === 'aha') action = 'ack'
      const oldWrong = fixed ? prevWrong.find((b) => b.edge === fixed.edge)?.wrongText ?? '' : ''
      await xiaowenSays(s, l, emit, action, { confusion: clip(out.confusion, 200) || '这里我还没太懂，能再说说吗？', old_wrong: oldWrong })
      saveStudy(owner, lessonId, s)
    } catch (e) {
      s.turns.length = before
      emit({ type: 'error', message: `出错了：${e.message}`, rollback: before + 1 })
    }
  })
}

/** 小测：小问凭自己的大脑答题，结果由规则判定，再让小问把答案说出来。 */
export async function quiz(owner, lessonId, emit) {
  const l = lessonOf(lessonId)
  await locked(`${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = loadStudy(owner, lessonId, now)
    const items = pickQuiz(s.brain, l, 3)
    if (!items.length) throw new BuddyError(409, '这一课还没有题目')
    const edgeText = new Map(l.edges.map((e) => [e.id, e.text]))
    let learner = loadLearner(owner, now)
    const results = []
    for (const item of items) {
      const r = answer(s.brain, item, now)
      const mis = l.misconceptions.find((m) => m.id === r.wrongBy)
      const wrongText = mis?.wrong ?? s.brain.beliefs[r.wrongBy ?? '']?.wrongText ?? '……'
      const needs = item.needs.map((e) => edgeText.get(e))
      const because = r.correct ? `小问记得：${needs.join('；')}`
        : r.outcome === 'misconception' ? `小问还以为"${wrongText}"`
          : r.outcome === 'unsure' ? `这些小问只有模糊印象：${r.missing.map((e) => edgeText.get(e)).join('；')}`
            : `这些还没教给小问，或者他忘了：${r.missing.map((e) => edgeText.get(e)).join('；')}`
      const reason = r.correct ? `我记得${needs.join('，')}`
        : r.outcome === 'misconception' ? `我觉得${wrongText}`
          : r.outcome === 'unsure' ? '这个我只记得个大概，不太确定' : '这个好像没人教过我'
      await xiaowenSays(s, l, emit, 'quiz', { question: item.q, options: item.options.length ? `选项：${item.options.join(' / ')}` : '', answer: r.answer || '不会', reason })
      results.push({
        item: item.id, q: item.q, type: item.type, options: item.options, answer: r.answer, correct: r.correct, outcome: r.outcome,
        rightAnswer: item.answer, explain: item.explain, because, quotes: r.basedOn.map((b) => b.evidence).filter(Boolean),
      })
      for (const e of item.needs) learner = observe(learner, `${lessonId}:${e}`, { kind: 'quiz', correct: r.correct }, now)
    }
    s.quizzes.push({ at: now, results, score: Math.round((results.filter((x) => x.correct).length / results.length) * 100) })
    saveLearner(owner, learner)
    saveStudy(owner, lessonId, s)
  })
}

/** 让小问睡一觉：巩固今天学的，时间往后推，第二天再来。 */
export async function sleepTurn(owner, lessonId, emit) {
  const l = lessonOf(lessonId)
  await locked(`${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = loadStudy(owner, lessonId, now)
    const r = sleepBrain(s.brain, now, 16)
    s.brain = r.brain
    const text = new Map(l.edges.map((e) => [e.id, e.text]))
    const remembered = active(s.brain, now).filter((b) => b.state === 'right').map((b) => text.get(b.edge)).slice(0, 2).join('、')
    const forgot = r.faded.map((e) => text.get(e)).slice(0, 2).join('、')
    emit({ type: 'brain', brain: view(s.brain, l, now), changed: [], progress: progressOf(s.brain, l, now) })
    const forgotLine = forgot ? `，可是${forgot}有点忘了……` : '，一点都没忘！'
    await xiaowenSays(s, l, emit, 'after_sleep', { remembered: remembered || '一点点', forgot: aiEnabled() ? forgot || '没什么' : forgotLine })
    saveStudy(owner, lessonId, s)
  })
}

export function resetStudy(owner, lessonId) {
  lessonOf(lessonId)
  db.prepare('DELETE FROM studies WHERE owner = ? AND lesson_id = ?').run(owner, lessonId)
}

/**
 * 全班共性薄弱点：把班里每个学生的知识追踪汇总，按"有多少人在这条关系上掌握不好"排序。
 * 只返回数量和知识点说法，不包含学生的对话内容。
 */
export function classWeak(studentIds) {
  const now = Date.now()
  const agg = new Map()
  for (const id of studentIds) {
    const learner = loadLearner(`u:${id}`, now)
    for (const ms of Object.values(learner.mastery)) {
      const [lessonId, edge] = [ms.key.slice(0, ms.key.indexOf(':')), ms.key.slice(ms.key.indexOf(':') + 1)]
      const l = LESSONS[lessonId]
      const e = l?.edges.find((x) => x.id === edge)
      if (!e) continue
      if (level(ms, now) >= 0.5 && ms.wrong === 0) continue
      const k = ms.key
      const cur = agg.get(k) ?? { lessonId, lesson: l.title, edge, text: e.text, students: 0, asked: 0, wrong: 0 }
      cur.students++
      cur.asked += ms.asked
      cur.wrong += ms.wrong
      agg.set(k, cur)
    }
  }
  return [...agg.values()].sort((a, b) => b.students - a.students || b.wrong - a.wrong).slice(0, 8)
}
