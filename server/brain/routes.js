import { db } from '../db.js'
import { usageFor, bumpUsage } from '../ai.js'
import { aiEnabled } from './llm.js'
import { visionEnabled } from '../ai.js'
import { classWeak, open, overview, quiz, resetStudy, sleepTurn, studyView, teachTurn } from './engine.js'
import { makeNotes, newProblem, outlineView, resetTutor, routeProblem, sceneView, solveTurn, transcribeProblem, tutorView } from './tutor.js'
import { lessons } from './lessons.js'
import { buildModel, chatModel, checkAnswer, deleteModel, getModel, listMine, listPublished, publishModel } from './models.js'

/** 学习搭子每天最多处理的"轮数"。只在接了真实模型时计数，离线模式不花钱。 */
const DAILY_TURNS = { anon: 30, free: 120, pro: 1500, school: 1500 }

function sse(res, run) {
  let started = false
  const emit = (e) => {
    if (!started) {
      started = true
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders()
    }
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`)
  }
  return run(emit).then(
    () => { if (started) { emit({ type: 'done' }); res.end() } else res.json({ ok: true }) },
    (e) => {
      if (!started) return res.status(e.status || 500).json({ error: e.status ? e.message : '服务器开小差了，请稍后再试' })
      emit({ type: 'error', message: e.message })
      emit({ type: 'done' })
      res.end()
    },
  )
}

export function registerBuddyRoutes(api, { requireTeacher, ownerOf: resolveOwner }) {
  const fail = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : '服务器开小差了，请稍后再试' })
  const guard = (fn) => (req, res) => {
    try {
      return fn(req, res)
    } catch (e) {
      fail(res, e)
    }
  }
  /** 取学习者标识。缺设备标识这类错误在这里就变成清楚的 400，而不是 500。 */
  const ownerOf = (req) => resolveOwner(req)

  /** 接了真实模型时按天限制轮数。 */
  const limited = (req, res, owner) => {
    if (!aiEnabled()) return false
    const subject = `b:${owner}`
    const tier = req.user ? req.user.plan : 'anon'
    const max = DAILY_TURNS[tier] ?? DAILY_TURNS.free
    if (usageFor(subject) >= max) {
      res.status(429).json({ error: req.user ? `今天的 ${max} 轮对话已经用完，明天再来，或升级会员。` : `游客每天可以对话 ${max} 轮，注册账号后每天 ${DAILY_TURNS.free} 轮。` })
      return true
    }
    bumpUsage(subject)
    return false
  }

  const text = (req) => (typeof req.body?.text === 'string' ? req.body.text : '')

  api.get('/buddy', guard((req, res) => res.json({ lessons: overview(ownerOf(req)), ai: aiEnabled() })))
  api.get('/buddy/:id', guard((req, res) => res.json(studyView(ownerOf(req), req.params.id))))
  api.delete('/buddy/:id', guard((req, res) => { resetStudy(ownerOf(req), req.params.id); res.json({ ok: true }) }))

  api.post('/buddy/:id/open', guard((req, res) => { const o = ownerOf(req); return sse(res, (emit) => open(o, req.params.id, emit)) }))
  api.post('/buddy/:id/teach', guard((req, res) => {
    const o = ownerOf(req)
    if (!text(req).trim()) return res.status(400).json({ error: '说点什么再发送吧' })
    if (limited(req, res, o)) return
    return sse(res, (emit) => teachTurn(o, req.params.id, text(req), emit))
  }))
  api.post('/buddy/:id/quiz', guard((req, res) => { const o = ownerOf(req); return sse(res, (emit) => quiz(o, req.params.id, emit)) }))
  api.post('/buddy/:id/sleep', guard((req, res) => { const o = ownerOf(req); return sse(res, (emit) => sleepTurn(o, req.params.id, emit)) }))

  // ---------- 小理老师：独立的对话、笔记和知识点整理 ----------
  const solveBody = (req) => (text(req).trim() ? null : '说点什么再发送吧')
  api.get('/tutor/:id', guard((req, res) => res.json(tutorView(ownerOf(req), req.params.id))))
  api.delete('/tutor/:id', guard((req, res) => { resetTutor(ownerOf(req), req.params.id); res.json({ ok: true }) }))
  api.post('/tutor/:id/new', guard((req, res) => { newProblem(ownerOf(req), req.params.id); res.json({ ok: true }) }))
  api.get('/tutor/:id/scenes/:sid', guard((req, res) => res.json(sceneView(req.params.id, req.params.sid))))
  api.get('/tutor/:id/outline', guard((req, res) => res.json(outlineView(ownerOf(req), req.params.id, req.user?.role === 'teacher'))))
  // 发一道题：先判断它属于哪一课（只返回课程编号），再到那一课里开始引导。
  api.post('/tutor/route', guard(async (req, res) => {
    const o = ownerOf(req)
    if (solveBody(req)) return res.status(400).json({ error: '请先把题目发给我' })
    if (limited(req, res, o)) return
    try {
      const id = await routeProblem(text(req))
      res.json({ lessonId: id, title: id ? lessons[id].title : null })
    } catch (e) { fail(res, e) }
  }))
  api.post('/tutor/ocr', guard(async (req, res) => {
    const o = ownerOf(req)
    if (!visionEnabled()) return res.status(400).json({ error: '拍照识题需要接入支持看图的模型，现在可以先把题目打出来。' })
    if (limited(req, res, o)) return
    try { res.json({ text: await transcribeProblem(req.body?.files ?? req.body?.image) }) } catch (e) { fail(res, e) }
  }))
  api.post('/tutor/:id/start', guard((req, res) => {
    const o = ownerOf(req)
    if (solveBody(req)) return res.status(400).json({ error: '请先把题目发给我' })
    if (limited(req, res, o)) return
    return sse(res, async (emit) => { newProblem(o, req.params.id); await solveTurn(o, req.params.id, text(req), emit) })
  }))
  // 接着说自己的想法。
  api.post('/tutor/:id/say', guard((req, res) => {
    const o = ownerOf(req)
    if (solveBody(req)) return res.status(400).json({ error: '说点什么再发送吧' })
    if (limited(req, res, o)) return
    return sse(res, (emit) => solveTurn(o, req.params.id, text(req), emit))
  }))
  api.post('/tutor/:id/notes', guard((req, res) => {
    const o = ownerOf(req)
    if (limited(req, res, o)) return
    return sse(res, (emit) => makeNotes(o, req.params.id, emit))
  }))

  // ---------- 小理老师建模 ----------
  api.get('/models', guard((req, res) => res.json({ mine: listMine(ownerOf(req)), published: listPublished() })))
  api.get('/models/published', (_req, res) => res.json({ models: listPublished() }))
  api.get('/models/:mid', guard((req, res) => res.json(getModel(ownerOf(req), req.params.mid))))
  api.delete('/models/:mid', guard((req, res) => { deleteModel(ownerOf(req), req.params.mid); res.json({ ok: true }) }))
  // 建模要两三分钟：边做边推送进度
  api.post('/models', guard((req, res) => {
    const o = ownerOf(req)
    if (!text(req).trim()) return res.status(400).json({ error: '请先告诉小理老师你想弄懂的问题' })
    if (limited(req, res, o)) return
    req.setTimeout?.(600000)
    return sse(res, (emit) => buildModel(o, text(req), req.user ? req.user.plan : 'anon', emit))
  }))
  api.post('/models/:mid/chat', guard((req, res) => {
    const o = ownerOf(req)
    if (!text(req).trim()) return res.status(400).json({ error: '说点什么再发送吧' })
    if (limited(req, res, o)) return
    return sse(res, (emit) => chatModel(o, req.params.mid, text(req), req.body?.values, req.body?.done, emit, req.body?.history))
  }))
  api.post('/models/:mid/check', guard((req, res) => res.json(checkAnswer(ownerOf(req), req.params.mid, req.body?.answers))))
  api.post('/models/:mid/publish', guard((req, res) => res.json(publishModel(ownerOf(req), req.params.mid, req.body?.on !== false))))

  // 教师看全班共性薄弱点：只给人数和知识点，不给学生的对话。
  api.get('/classes/:id/weak', requireTeacher, (req, res) => {
    const c = db.prepare('SELECT id FROM classes WHERE id = ? AND teacher_id = ?').get(Number(req.params.id), req.user.id)
    if (!c) return res.status(404).json({ error: '班级不存在' })
    const ids = db.prepare('SELECT user_id FROM memberships WHERE class_id = ?').all(c.id).map((r) => r.user_id)
    res.json({ students: ids.length, weak: classWeak(ids) })
  })
}
