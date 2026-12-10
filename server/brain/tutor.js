/**
 * 小理老师：和小问是两个独立的人，独立的页面、独立的对话。
 * 三件事：解题引导（逐级提示，配演示画面）、总结笔记、整理知识点。
 *
 * 决定"学生有没有想明白"的是规则（学生的回答和知识图的重合度、提示等级），
 * 模型只负责说话和挑一个预先写好的演示画面。笔记里写什么由学生真正做到了什么决定。
 */
import { db } from '../db.js'
import { lessons as LESSONS, graphText } from './lessons.js'
import { dueAt, emptyLearner, level, observe, startLevel } from './learner.js'
import { aiEnabled, llmJson, llmRead, render } from './llm.js'
import { clip, leaks, maxChars, overlap, relatedEdges } from './util.js'
import { pickScene, sceneById, scenesFor } from './scenes.js'
import { BuddyError } from './errors.js'
import { readFileSync } from 'node:fs'

const catalog = JSON.parse(readFileSync(new URL('../../shared/catalog.json', import.meta.url), 'utf8'))
const itemOf = Object.fromEntries(catalog.map((c) => [c.id, c]))
const SUBJECT = { math: '数学', physics: '物理', chemistry: '化学', biology: '生物' }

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

const emptySession = () => ({ turns: [], problem: null, related: [], shown: [], streak: 0, got: [], revealed: [], notes: null })

function load(owner, lessonId) {
  const row = db.prepare('SELECT data FROM tutor WHERE owner = ? AND lesson_id = ?').get(owner, lessonId)
  return row ? { ...emptySession(), ...JSON.parse(row.data) } : emptySession()
}
function save(owner, lessonId, s) {
  db.prepare(`INSERT INTO tutor (owner, lesson_id, data, updated_at) VALUES (?, ?, ?, ?)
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

/** 游客登录后，把设备上的小理老师记录并入账号（账号里已有的那一课不覆盖）。 */
export function adoptTutor(deviceOwner, userOwner) {
  if (!deviceOwner || deviceOwner === userOwner) return
  for (const r of db.prepare('SELECT lesson_id, data, updated_at FROM tutor WHERE owner = ?').all(deviceOwner)) {
    db.prepare('INSERT OR IGNORE INTO tutor (owner, lesson_id, data, updated_at) VALUES (?, ?, ?, ?)').run(userOwner, r.lesson_id, r.data, r.updated_at)
  }
  db.prepare('DELETE FROM tutor WHERE owner = ?').run(deviceOwner)
}

// ---------- 文本 ----------

const toolName = (id) => {
  const c = itemOf[id]
  return c ? `${c.title}（${c.kind === 'lab' ? '虚拟实验' : '解题模型'}）` : '这一课的互动内容'
}
const nodeLabel = (l, id) => l.nodes.find((n) => n.id === id)?.label ?? ''
const edgeTitle = (l, e) => {
  const a = nodeLabel(l, e.from), b = nodeLabel(l, e.to)
  return a === b ? a : `${a} → ${b}`
}
const REL = { defines: '定义', implies: '推理', property: '性质', causes: '原因', sequence: '步骤' }
/**
 * 学生还没自己想出来、也没看到第 4 级提示的知识点，只给一个中性的名字。
 * 节点名连起来（比如"速度相等 → 最大距离"）本身就是答案，所以不能拿来当标题。
 */
const neutralTitle = (e) => `知识点 ${e.id.slice(1)}（${REL[e.rel] ?? '关系'}）`
const sceneHints = (lessonId, edgeId) => scenesFor(lessonId).filter((sc) => sc.edges.includes(edgeId)).map((sc) => ({ id: sc.id, title: sc.title }))
const who = { user: '学生', xiaoli: '小理老师' }
const transcript = (turns) => turns.slice(-10).map((t) => `[${who[t.who]}] ${t.text}`).join('\n') || '（还没有对话）'

function learnerSummary(m, l, now) {
  const text = new Map(l.edges.map((e) => [e.id, e.text]))
  const xs = Object.values(m.mastery)
    .filter((x) => x.key.startsWith(`${l.id}:`))
    .map((x) => ({ x, edge: x.key.slice(x.key.indexOf(':') + 1) }))
    .filter(({ edge }) => text.has(edge))
    .map(({ x, edge }) => {
      const lv = level(x, now)
      return `- ${edge}：${text.get(edge)}：${lv > 0.7 ? '掌握得不错' : lv > 0.4 ? '有点印象' : '还不太会'}${x.asked ? `，问过 ${x.asked} 次` : ''}`
    })
  return xs.length ? xs.join('\n') : '（第一次学这一课，还不了解他）'
}

/** 学生看到的"需要再看看"只写是哪两个知识点之间的关系，不写完整说法，免得提前看到答案。 */
function weakList(m, l, now, s = emptySession()) {
  const earned = new Set([...s.got, ...(s.revealed ?? [])])
  return Object.values(m.mastery)
    .filter((x) => x.key.startsWith(`${l.id}:`))
    .map((x) => ({ x, e: l.edges.find((e) => e.id === x.key.slice(x.key.indexOf(':') + 1)) }))
    .filter(({ x, e }) => e && (level(x, now) < 0.7 || x.wrong > 0))
    .sort((a, b) => level(a.x, now) - level(b.x, now))
    .slice(0, 5)
    .map(({ x, e }) => ({ edge: e.id, title: earned.has(e.id) ? edgeTitle(l, e) : neutralTitle(e), level: level(x, now), asked: x.asked, wrong: x.wrong }))
}

// ---------- 按题找课 ----------

/** 离线：用题目和每一课的关键词、知识点说法算重合度。 */
function guessLessonOffline(problem) {
  const t = problem.toLowerCase()
  let best = null
  for (const l of Object.values(LESSONS)) {
    const c = itemOf[l.id]
    const kw = (c?.keywords ?? []).reduce((s, k) => s + (t.includes(k.toLowerCase()) ? k.length : 0), 0)
    const ov = Math.max(0, ...l.edges.map((e) => overlap(problem, e.text)))
    const score = kw * 2 + ov * 10
    if (score > (best?.score ?? 3)) best = { id: l.id, score }
  }
  return best?.id ?? null
}

/** 判断一道题属于哪一课。模型只能从列表里挑编号；挑错了就回退到规则。 */
export async function routeProblem(problem) {
  const text = clip(problem, 600)
  if (!text) throw new BuddyError(400, '请先把题目发给我')
  let id = null
  if (aiEnabled()) {
    try {
      const list = Object.values(LESSONS).map((l) => `- ${l.id}：${l.title}（${SUBJECT[l.subject]}·${l.stage}）：${l.summary.slice(0, 40)}`).join('\n')
      const out = await llmJson('analyzer', [
        { role: 'system', content: render('tutor-route', { stage: '初高中', lessons: list, problem: text }) },
        { role: 'user', content: '请判断，只输出 JSON。' },
      ], {
        // 结构化输出把课程编号限制在真实存在的这几个里
        schema: { type: 'object', properties: { lesson: { type: ['string', 'null'], enum: [...Object.keys(LESSONS), null] }, related: { type: 'array', items: { type: 'string' } } }, required: ['lesson', 'related'], additionalProperties: false },
      })
      id = LESSONS[out?.lesson] ? out.lesson : null
    } catch (e) {
      console.error('[tutor-route]', e.message)
    }
  }
  if (!id) id = guessLessonOffline(text)
  return id
}

/** 拍照识题：把图片里的题抄成文字，让学生核对后再发。只在配置了看图模型时可用。 */
const FILE_RE = /^data:(image\/(?:png|jpeg|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/

/** 校验上传的附件：只收图片和 PDF（视频在浏览器里抽成几帧图片再上传），限制数量和大小。 */
export function parseFiles(input) {
  const list = Array.isArray(input) ? input : [input]
  if (!list.length || list.length > 8) throw new BuddyError(400, '一次最多传 8 个附件')
  let total = 0
  return list.map((u) => {
    const m = String(u ?? '').match(FILE_RE)
    if (!m) throw new BuddyError(400, '只支持图片、PDF，或者视频里截出来的画面')
    total += m[2].length
    if (total > 14_000_000) throw new BuddyError(413, '附件太大了，PDF 请控制在 10 MB 以内')
    return { kind: m[1] === 'application/pdf' ? 'pdf' : 'image', mediaType: m[1], data: m[2] }
  })
}

const READ_PROBLEM = '把附件里的题目原样抄成文字。公式用纯文本或简单上下标，不要用 LaTeX，不要解题，不要加任何说明。有图示的，用一两句话描述图里和解题有关的信息。如果附件里没有题目，只回答"没有题目"。'

/** 拍照或上传文件识题：图片、PDF，或者视频里抽出来的几帧。只在配置了看图模型时可用。 */
export async function transcribeProblem(input) {
  const files = parseFiles(input)
  const text = clip(await llmRead(files, READ_PROBLEM), 1200)
  if (!text || /^没有题目/.test(text)) throw new BuddyError(422, '没有在图片里看到题目，可以换个角度再拍一张')
  return text
}

// ---------- 对外 ----------

export function tutorView(owner, lessonId) {
  const l = lessonOf(lessonId)
  const now = Date.now()
  const s = load(owner, lessonId)
  const learner = loadLearner(owner, now)
  return {
    lessonId, title: l.title, subject: l.subject, stage: l.stage, tool: toolName(lessonId), ai: aiEnabled(),
    problem: s.problem, turns: s.turns, notes: s.notes, weak: weakList(learner, l, now, s),
    scenes: scenesFor(lessonId).map(({ id, title, kind }) => ({ id, title, kind })),
    gotCount: s.got.length, coreCount: l.edges.filter((e) => e.level === 'core').length,
    starters: l.quiz.filter((q) => q.type === 'choice').slice(0, 3).map((q) => q.q),
  }
}

export const sceneView = (lessonId, id) => {
  const s = sceneById(lessonId, id)
  if (!s) throw new BuddyError(404, '找不到这个演示画面')
  return s
}

export function resetTutor(owner, lessonId) {
  lessonOf(lessonId)
  db.prepare('DELETE FROM tutor WHERE owner = ? AND lesson_id = ?').run(owner, lessonId)
}

/** 换一道题：清掉这道题的对话，但学生已经想出来的知识点、看过的画面和笔记都保留。 */
export function newProblem(owner, lessonId) {
  lessonOf(lessonId)
  const s = load(owner, lessonId)
  save(owner, lessonId, { ...emptySession(), got: s.got, revealed: s.revealed, shown: s.shown, notes: s.notes })
}

/**
 * 离线时小理老师的话。1 到 3 级不提这条知识点的名字和说法：名字连起来就是答案。
 * 提示靠"你的题"、演示画面的标题和平台里的互动内容来指路。
 */
function offlineSolve(l, s, question, lv, related, tool, scene, gotNow) {
  const e = l.edges.find((x) => x.id === related[0]) ?? l.edges[0]
  if (gotNow.length) {
    const said = clip(question, 24)
    const more = related.some((x) => !s.got.includes(x) && !gotNow.includes(x))
    return {
      say: `对，你说的「${said}」抓到点子上了。${more ? '再往下想一步：它和题目要求的结果是怎么连起来的？' : '这一步想通了。回到题目，把已知量代进去算一算；也可以点右边的「总结笔记」。'}`,
      scene: null,
    }
  }
  const first = s.turns.length === 0
  const say = {
    1: first ? '我们一起拆这道题。先不看公式：题目里给了哪些量，要求的又是什么？用你自己的话说说。' : '先别急着要答案。想一想：这道题里，哪个量变了，会影响你要求的结果？说说你的想法。',
    2: scene ? `看一看下面的画面「${scene.title}」，盯着其中变化的那个量。你发现了什么？再回到题目里，找一找对应的条件。` : `回到「${tool}」里动手试一试，盯着和题目有关的那个量，它是怎么变的？`,
    3: `换个角度：回想你在「${tool}」里做过的那一步，哪一步最像这道题？把它和题目里的条件一一对上，说说你的发现。`,
    4: `关键是这一句：${e.text}。你试着用它，把题目里的已知量代进去。`,
  }[lv]
  return { say, scene: null }
}

async function* typeOut(text) {
  for (const ch of text.match(/.{1,4}/gsu) ?? []) {
    await new Promise((r) => setTimeout(r, 16))
    yield ch
  }
}

function sceneMenu(lessonId, shown) {
  return scenesFor(lessonId).map((s) => `- ${s.id}：${s.title}${shown.includes(s.id) ? '（已给他看过）' : ''}`).join('\n')
}

async function modelSolve(l, s, learner, question, lv, related, extra, now) {
  const system = render('tutor-solve', {
    stage: l.stage, subject: SUBJECT[l.subject], title: l.title, graph: graphText(l), learner: learnerSummary(learner, l, now),
    problem: s.problem ?? question, related: related.join('、'), transcript: transcript(s.turns), scenes: sceneMenu(l.id, s.shown),
    question, level: lv, extra, shown: s.shown.join('、') || '无', max_chars: maxChars(l.stage) * 2,
  })
  const out = await llmJson('tutor', [{ role: 'system', content: system }, { role: 'user', content: question }], {
    schema: { type: 'object', properties: { say: { type: 'string' }, scene: { type: ['string', 'null'] } }, required: ['say', 'scene'], additionalProperties: false },
  })
  const say = clip(out?.say, 400)
  if (!say) throw new Error('小理老师没有说话')
  return { say, scene: sceneById(l.id, out?.scene) ? out.scene : null }
}

/**
 * 解题引导：学生发来题目或接着说想法。
 * 提示等级由"他对这几个知识点掌握得怎样"决定，连续追问会升级；低于 4 级时不能把结论整句说出来。
 */
export async function solveTurn(owner, lessonId, text, emit) {
  const l = lessonOf(lessonId)
  await locked(`t|${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = load(owner, lessonId)
    const before = s.turns.length
    const said = clip(text, 1000)
    if (!said) throw new BuddyError(400, '说点什么再发送吧')
    const userTurn = { n: before + 1, who: 'user', text: said, at: now }
    const firstTime = !s.problem
    if (firstTime) s.problem = said
    s.turns.push(userTurn)
    emit({ type: 'user_turn', turn: userTurn })
    try {
      let learner = loadLearner(owner, now)
      s.related = firstTime ? relatedEdges(l, said, null) : relatedEdges(l, `${s.problem} ${said}`, s.related[0] ?? null)
      const keys = s.related.map((e) => `${lessonId}:${e}`)
      const lv = startLevel({ mastery: learner.mastery }, keys, s.streak, now)
      const extra = s.streak >= 3 ? '学生已经连着问了好几次，这次说得具体一点，确保他能接着往下做。' : ''

      // 学生这次的回答和某条知识点的说法很接近：算他自己想出来的，先肯定，再往前推一步。
      const gotNow = s.related.filter((e) => {
        const edge = l.edges.find((x) => x.id === e)
        return edge && !firstTime && overlap(said, edge.text) >= 0.5 && !s.got.includes(e)
      })
      const praise = gotNow.length ? '学生这次说对了，先肯定他说对的那一点，再用一句话把他往下一步推，不要重复结论。' : ''
      const pre = pickScene(lessonId, s.related, s.shown)
      const offlineScene = !gotNow.length && lv >= 2 && pre && !s.shown.includes(pre.id) ? pre : null
      const tool = toolName(lessonId)

      let reply = null
      for (let attempt = 0; attempt < 2 && !reply; attempt++) {
        let r
        if (aiEnabled()) {
          const more = [extra, praise, attempt ? `上一次你把结论说得太直白了，这次只能给第 ${lv} 级的提示。` : ''].filter(Boolean).join('\n')
          try { r = await modelSolve(l, s, learner, said, lv, s.related, more, now) }
          catch (e) { console.error('[tutor]', e.message); r = offlineSolve(l, s, said, lv, s.related, tool, offlineScene, gotNow) }
        } else r = offlineSolve(l, s, said, lv, s.related, tool, offlineScene, gotNow)
        if (lv < 4 && !gotNow.length && leaks(r.say, l, s.related) && attempt === 0) continue
        reply = r
      }
      if (!reply) reply = offlineSolve(l, s, said, lv, s.related, tool, offlineScene, gotNow)

      // 演示画面：模型挑的优先；没挑就用预先选好的。第 1 级只反问，学生刚想通时也不再放画面。
      let scene = reply.scene ? sceneById(lessonId, reply.scene) : offlineScene
      if (gotNow.length) scene = null

      const n = s.turns.length + 1
      emit({ type: 'start', n, hintLevel: lv })
      for await (const d of typeOut(reply.say)) emit({ type: 'delta', text: d })
      const turn = { n, who: 'xiaoli', text: reply.say, at: Date.now(), hintLevel: lv, edges: s.related, ...(scene ? { scene: scene.id } : {}) }
      emit({ type: 'end', turn })
      if (scene) { emit({ type: 'scene', scene }); if (!s.shown.includes(scene.id)) s.shown.push(scene.id) }
      s.turns.push(turn)
      if (lv === 4) for (const e of s.related) if (!s.revealed.includes(e)) s.revealed.push(e)

      const got = gotNow
      for (const e of got) {
        if (!s.got.includes(e)) s.got.push(e)
        learner = observe(learner, `${lessonId}:${e}`, { kind: 'taught_right' }, now)
      }
      if (!got.length) for (const e of s.related) learner = observe(learner, `${lessonId}:${e}`, { kind: 'asked', what: said }, now)
      s.streak = got.length ? 0 : s.streak + 1
      saveLearner(owner, learner)
      emit({ type: 'weak', weak: weakList(learner, l, now, s), got: s.got.length })
      save(owner, lessonId, s)
    } catch (e) {
      s.turns.length = before
      if (firstTime) s.problem = null
      emit({ type: 'error', message: `出错了：${e.message}`, rollback: before + 1 })
    }
  })
}

/** 小理老师开场：按题目匹配课程后，引导学生开始。 */
export async function startProblem(owner, problem, emit) {
  const id = await routeProblem(problem)
  if (!id) throw new BuddyError(422, '没有找到和这道题对应的课。可以试着说得具体一点，比如写出"追及""浮力""配平"这样的关键词。')
  emit({ type: 'routed', lessonId: id, title: LESSONS[id].title })
  newProblem(owner, id)
  await solveTurn(owner, id, problem, emit)
  return id
}

// ---------- 总结笔记 ----------

const LINE = { type: 'object', properties: { edge: { type: 'string' }, line: { type: 'string' } }, required: ['edge', 'line'], additionalProperties: false }
const NOTES_SCHEMA = {
  type: 'object',
  properties: { got: { type: 'array', items: LINE }, todo: { type: 'array', items: LINE }, traps: { type: 'array', items: { type: 'string' } }, next: { type: 'string' } },
  required: ['got', 'todo', 'traps', 'next'], additionalProperties: false,
}

/** 离线笔记：学生想出来的写成一句；还没弄懂的只写提醒，不写答案。 */
function offlineNotes(l, s, learner, now) {
  const text = new Map(l.edges.map((e) => [e.id, e.text]))
  const asked = new Set(s.turns.filter((t) => t.who === 'xiaoli').flatMap((t) => t.edges ?? []))
  const todoIds = [...asked].filter((e) => !s.got.includes(e) && text.has(e))
  const traps = [...new Set(l.misconceptions.filter((m) => [...s.got, ...todoIds].includes(m.edge)).map((m) => `不是「${m.wrong}」，要再想一想为什么`))].slice(0, 2)
  const hardest = weakList(learner, l, now)[0]
  return {
    got: s.got.filter((e) => text.has(e)).map((e) => ({ edge: e, line: text.get(e) })),
    todo: todoIds.map((e) => ({ edge: e, line: `「${edgeTitle(l, l.edges.find((x) => x.id === e))}」这一条还没完全弄懂，可以回到「${toolName(l.id)}」再试一试` })),
    traps,
    next: hardest ? `先把「${hardest.title}」再练一遍，然后回到题目重做。` : '这一课的核心知识点都过了一遍，可以去让小问考考你。',
  }
}

/** 生成笔记。模型只能改写措辞：写哪些知识点由学生做到了什么决定，不接受模型多写。 */
export async function makeNotes(owner, lessonId, emit) {
  const l = lessonOf(lessonId)
  await locked(`t|${owner}|${lessonId}`, async () => {
    const now = Date.now()
    const s = load(owner, lessonId)
    if (!s.turns.some((t) => t.who === 'xiaoli')) throw new BuddyError(409, '还没有聊过这一课，先发一道题给小理老师吧')
    const learner = loadLearner(owner, now)
    let notes = offlineNotes(l, s, learner, now)
    if (aiEnabled()) {
      try {
        const out = await llmJson('tutor', [
          {
            role: 'system',
            content: render('tutor-notes', {
              stage: l.stage, subject: SUBJECT[l.subject], title: l.title, graph: graphText(l), transcript: transcript(s.turns),
              learner: learnerSummary(learner, l, now), got: s.got.join('、') || '（还没有）', open: notes.todo.map((x) => x.edge).join('、') || '（没有）',
            }),
          },
          { role: 'user', content: '请整理笔记，只输出 JSON。' },
        ], { schema: NOTES_SCHEMA })
        const pick = (list, allowed) => (Array.isArray(list) ? list : []).filter((x) => allowed.has(x?.edge) && clip(x.line, 80)).map((x) => ({ edge: x.edge, line: clip(x.line, 80) }))
        const got = pick(out?.got, new Set(s.got))
        const todo = pick(out?.todo, new Set(notes.todo.map((x) => x.edge)))
        // 每个知识点最多一条，模型漏写的用规则版本补上；写进"弄懂了"的知识点，一定是学生自己做到的
        const merge = (mine, base) => [...base.map((b) => mine.find((m) => m.edge === b.edge) ?? b)]
        notes = {
          got: merge(got, notes.got), todo: merge(todo, notes.todo),
          traps: (Array.isArray(out?.traps) ? out.traps : []).map((t) => clip(t, 80)).filter(Boolean).slice(0, 2).concat(notes.traps).slice(0, 2),
          next: clip(out?.next, 80) || notes.next,
        }
      } catch (e) {
        console.error('[tutor-notes]', e.message)
      }
    }
    s.notes = { ...notes, at: now, problem: s.problem }
    save(owner, lessonId, s)
    emit({ type: 'notes', notes: s.notes })
  })
}

// ---------- 整理知识点 ----------

/**
 * 这一课的知识点整理。没弄懂的知识点只显示标题，不显示完整说法：
 * 否则点开"整理"就等于把答案摊开，逐级提示就白设了。老师账号可以看全部。
 */
export function outlineView(owner, lessonId, isTeacher = false) {
  const l = lessonOf(lessonId)
  const now = Date.now()
  const s = load(owner, lessonId)
  const learner = loadLearner(owner, now)
  const revealed = new Set([...s.got, ...(s.revealed ?? [])])
  const ms = (e) => learner.mastery[`${lessonId}:${e}`]
  return {
    lessonId, title: l.title, summary: isTeacher || revealed.size >= l.edges.filter((e) => e.level === 'core').length ? l.summary : null,
    items: l.edges.map((e) => {
      const m = ms(e.id)
      const lv = m ? level(m, now) : null
      const open = isTeacher || revealed.has(e.id)
      return {
        edge: e.id, level: e.level, title: open ? edgeTitle(l, e) : neutralTitle(e), rel: e.rel,
        status: s.got.includes(e.id) ? 'got' : revealed.has(e.id) ? 'shown' : m && m.asked ? 'stuck' : 'new',
        mastery: lv === null ? null : Math.round(lv * 100) / 100, due: m ? dueAt(m) < now : false,
        text: open ? e.text : null,
        traps: open ? l.misconceptions.filter((x) => x.edge === e.id).map((x) => x.wrong) : [],
        scenes: sceneHints(lessonId, e.id),
      }
    }),
    tool: toolName(lessonId), toolId: lessonId,
  }
}
