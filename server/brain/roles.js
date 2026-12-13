/**
 * 两个角色：分析器（判断学生教了小问什么）和小问。小理老师在 tutor.js，是独立的对话。
 * 有 AI 密钥时调大模型；没有时用规则跑通同样的流程，界面会标明"离线模式"。
 * 小问的提示词里只有他自己的大脑，拿不到知识图和标准答案。
 */
import { aiEnabled, llmJson, llmStream, render, sections, fill } from './llm.js'
import { graphText } from './lessons.js'
import { maxChars, overlap } from './util.js'

/** 把对话拼成模型的多轮消息：我方说的是 assistant，其他人说的都写成带名字的 user 消息。 */
function chat(system, turns, me, task) {
  const name = { user: '同学', xiaowen: '小问' }
  const msgs = [{ role: 'system', content: system }]
  for (const t of turns.slice(-12)) {
    const role = t.who === me ? 'assistant' : 'user'
    const content = role === 'assistant' ? t.text : `${name[t.who]}：${t.text}`
    const last = msgs[msgs.length - 1]
    if (last.role === role && typeof last.content === 'string') last.content += `\n${content}`
    else msgs.push({ role, content })
  }
  const last = msgs[msgs.length - 1]
  if (last.role === 'user') last.content += `\n\n【任务】${task}`
  else msgs.push({ role: 'user', content: `【任务】${task}` })
  return msgs
}

// ---------- 离线规则 ----------

const NEG = /(不|没|无|非|错)/
/** 用关系两端的节点名称称呼一条知识，比截取原句通顺。 */
const topicOf = (lesson, edge) => {
  const label = (id) => lesson.nodes.find((n) => n.id === id)?.label
  const a = label(edge.from), b = label(edge.to)
  return a && b && a !== b ? `「${a}」和「${b}」` : `「${a ?? b ?? lesson.title}」`
}

/**
 * 小问的追问。只用他脑子里已有的东西：如果他对这条知识抱着错误想法，就把错误想法说出来问；
 * 否则问一个不透露答案的泛泛问题，按轮次换着问，免得每次都一样。
 */
function naiveQuestion(ctx, gap, quote) {
  const before = ctx.taughtWrong?.[gap.id]
  if (before && ctx.states[gap.id] === 'wrong') return `你之前跟我说「${before.slice(0, 18)}」，这个还对吗？`
  const q = quote ? `你说的「${quote.slice(0, 14)}」` : '你刚才讲的'
  const asks = [
    `嗯，${q}我记下了。还有别的规律吗？`,
    `${q}我有点懂了。那做题的时候要怎么用呢？举个例子行吗？`,
    `${q}我记住了，这一课还有什么要注意的吗？`,
    `那如果条件变一变呢？${q}还成立吗？`,
  ]
  return asks[ctx.turn % asks.length]
}

/** 一句话拆成短句，逐句和每条知识比对；一句话里可以同时讲到几条知识。 */
function offlineAnalyze(ctx) {
  const g = ctx.lesson
  const said = ctx.latest
  const clauses = said.split(/[。！？!?；;\n]/).flatMap((c) => (c.length > 28 ? c.split(/[，,]/) : [c])).map((c) => c.trim()).filter((c) => c.length >= 4)
  const best = new Map() // edge id -> { o, clause }
  const wrongSaid = new Map() // edge id -> { m, clause }
  for (const clause of clauses) {
    // 先看这句话是不是在重复一个常见的错误想法。否定词不一致说明学生是在反驳它，不算。
    const mis = g.misconceptions.map((m) => ({ m, o: overlap(clause, m.wrong) })).sort((a, b) => b.o - a.o)[0]
    const edgeBest = Math.max(0, ...g.edges.map((e) => overlap(clause, e.text)))
    if (mis && mis.o >= 0.55 && mis.o > edgeBest && NEG.test(clause) === NEG.test(mis.m.wrong)) {
      if (!wrongSaid.has(mis.m.edge)) wrongSaid.set(mis.m.edge, { m: mis.m, clause })
      continue
    }
    const scored = g.edges.map((e) => ({ e, o: overlap(clause, e.text) })).filter((x) => x.o >= 0.4)
    if (!scored.length) continue
    const top = Math.max(...scored.map((x) => x.o))
    const close = scored.filter((x) => x.o >= top - 0.05)
    // 几条分数相同时，先算还没学会的、编号靠前的那一条。
    close.sort((x, y) => (ctx.states[x.e.id] === 'right') - (ctx.states[y.e.id] === 'right') || x.e.id.localeCompare(y.e.id, 'en', { numeric: true }))
    const { e, o } = close[0]
    if (!best.has(e.id) || best.get(e.id).o < o) best.set(e.id, { o, clause })
  }
  const wrongClaims = [...wrongSaid]
    .filter(([id]) => !best.has(id))
    .map(([id, { m, clause }]) => ({ edge: id, state: 'wrong', misconception: m.id, wrong_text: clause.slice(0, 60), quote: clause.slice(0, 40) }))
  const claims = wrongClaims.concat([...best].map(([id, { o, clause }]) => {
    const e = g.edges.find((x) => x.id === id)
    const m = g.misconceptions.find((x) => x.edge === id)
    const wrong = o >= 0.5 && NEG.test(clause) !== NEG.test(e.text)
    return {
      edge: id, state: wrong ? 'wrong' : o >= 0.45 ? 'right' : 'vague',
      misconception: wrong && m ? m.id : null, wrong_text: wrong ? clause.slice(0, 60) : null, quote: clause.slice(0, 40),
    }
  }))
  const fixed = claims.find((c) => c.state === 'right' && ctx.states[c.edge] === 'wrong')
  const covered = new Set([...Object.entries(ctx.states).filter(([, v]) => v === 'right').map(([k]) => k), ...claims.filter((c) => c.state === 'right').map((c) => c.edge)])
  const open = g.edges.filter((e) => e.level === 'core' && !covered.has(e.id))
  const gap = open[(ctx.turn ?? 0) % Math.max(open.length, 1)]
  const vague = claims.find((c) => c.state === 'vague')
  if (fixed) return { claims, next: 'aha', focus: fixed.edge, confusion: '' }
  // 讲到了薄弱点却没讲透：着重追问这一条
  const weakIds = new Set((ctx.weak ?? []).map((w) => w.edge))
  const shaky = claims.find((c) => c.state !== 'right' && weakIds.has(c.edge))
  if (shaky) {
    const q = shaky.quote ? `「${shaky.quote.slice(0, 16)}」` : '这一点'
    const asks = [`你说${q}，为什么呀？能讲讲道理吗？`, `${q}我还是有点糊涂，能举个例子吗？`, `那换个情况，${q}还成立吗？`]
    return { claims, next: 'probe', focus: shaky.edge, confusion: asks[ctx.turn % asks.length] }
  }
  const unconvinced = claims.find((c) => c.state === 'vague' && ctx.states[c.edge] === 'wrong')
  if (unconvinced) return { claims, next: 'doubt', focus: unconvinced.edge, confusion: `你为什么这么说呀？我一直以为${g.misconceptions.find((m) => m.edge === unconvinced.edge)?.wrong ?? '不是这样'}……` }
  if (vague) {
    const e = g.edges.find((x) => x.id === vague.edge)
    return { claims, next: 'ask_vague', focus: vague.edge, confusion: `你说到了${topicOf(g, e)}，能再说具体一点吗？` }
  }
  if (!clauses.length) return { claims, next: 'ack', focus: null, confusion: '' }
  if (!claims.length) return { claims, next: gap ? 'ask_gap' : 'off_topic', focus: gap?.id ?? null, confusion: gap ? naiveQuestion(ctx, gap, '') : '' }
  if (!gap) return { claims, next: 'ready', focus: null, confusion: '' }
  return { claims, next: 'ask_gap', focus: gap.id, confusion: naiveQuestion(ctx, gap, claims[0]?.quote ?? '') }
}

const XW = {
  greet: ['嗨！今天要学「{title}」，我有点搞不懂，你能教教我吗？', '你好呀！「{title}」这课我看了半天没看懂，你给我讲讲？'],
  ack: ['嗯嗯，然后呢？', '哦哦，我在听，你接着说～', '这样啊，那后面呢？'],
  aha: ['哦——原来是这样！我之前一直以为{old_wrong}。', '啊我懂了！我原来想错了，还以为{old_wrong}。'],
  ask_vague: ['{confusion}'], ask_gap: ['{confusion}'], doubt: ['诶？这和你之前跟我说的不太一样……{confusion}'], probe: ['{confusion}'],
  ready: ['我好像都听懂了！要不你出几道题考考我？'],
  off_topic: ['哈哈，这个跟「{title}」有关系吗？我们接着说这课吧～'],
  quiz: ['我选「{answer}」。{reason}', '嗯……我觉得是「{answer}」，因为{reason}'],
  after_sleep: ['早呀！我睡了一觉，{remembered}我还记得{forgot}'],
}

async function* typeOut(text, delay = 18) {
  for (const ch of text.match(/.{1,4}/gsu) ?? []) {
    if (delay) await new Promise((r) => setTimeout(r, delay))
    yield ch
  }
}

function offlineXiaowen(ctx) {
  const list = XW[ctx.action] ?? XW.ack
  let t = list[(ctx.turns.length + ctx.action.length) % list.length]
  t = t.replace(/\{(\w+)\}/g, (_, k) => (k === 'title' ? ctx.title : ctx.vars[k] ?? ''))
  if (ctx.action === 'quiz' && (!ctx.vars.answer || ctx.vars.answer === '不会')) t = `这题我不会……${ctx.vars.reason ?? ''}`
  return typeOut(t)
}

/** 分析器的输出格式。用结构化输出时模型必须按这个来，解析后还会再校验一遍。 */
const ANALYZE_SCHEMA = {
  type: 'object',
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          edge: { type: 'string' }, state: { type: 'string', enum: ['right', 'wrong', 'vague'] },
          misconception: { type: ['string', 'null'] }, wrong_text: { type: ['string', 'null'] }, quote: { type: 'string' },
        },
        required: ['edge', 'state', 'misconception', 'wrong_text', 'quote'], additionalProperties: false,
      },
    },
    new_terms: { type: 'array', items: { type: 'string' } },
    next: { type: 'string', enum: ['ack', 'aha', 'ask_vague', 'ask_gap', 'probe', 'doubt', 'ready', 'off_topic'] },
    focus: { type: ['string', 'null'] },
    confusion: { type: 'string' },
  },
  required: ['claims', 'new_terms', 'next', 'focus', 'confusion'], additionalProperties: false,
}

// ---------- 对外接口 ----------

export const roles = {
  /** 分析学生这句话教给了小问什么。 */
  async analyze(ctx) {
    if (!aiEnabled()) return offlineAnalyze(ctx)
    const g = ctx.lesson
    try {
      const weak = ctx.weak?.length ? ctx.weak.map((w) => `${w.edge}：wrong=${w.wrong} asked=${w.asked} level=${w.level}`).join('；') : '（还没有，这是他第一次学这一课）'
      return await llmJson('analyzer', [
        { role: 'system', content: render('analyze', { stage: g.stage, title: g.title, graph: graphText(g), brain: ctx.brain, weak, transcript: ctx.transcript, latest: ctx.latest, turn: ctx.turn }) },
        { role: 'user', content: '请分析，只输出 JSON。' },
      ], { schema: ANALYZE_SCHEMA, maxTokens: 16000 })
    } catch (e) {
      console.error('[analyzer]', e.message)
      return offlineAnalyze(ctx)
    }
  },

  /** 小问说话。 */
  xiaowen(ctx) {
    if (!aiEnabled()) return offlineXiaowen(ctx)
    const system = render('xiaowen', { stage: ctx.stage, title: ctx.title, beliefs: ctx.beliefs, terms: ctx.terms.join('、') || '（还没有）', max_chars: maxChars(ctx.stage) })
    const sec = sections('xiaowen-actions')
    const task = fill(sec[ctx.action] ?? sec.ack, { title: ctx.title, ...ctx.vars }, `xiaowen-actions/${ctx.action}`)
    return guard(llmStream('student', chat(system, ctx.turns, 'xiaowen', task), { maxTokens: 16000 }), () => offlineXiaowen(ctx))
  },
}

/** 模型调用中途出错时，没输出过任何内容就换成离线句子；已经输出过一部分就把错误抛出去。 */
async function* guard(it, fallback) {
  let started = false
  try {
    for await (const d of it) { started = true; yield d }
  } catch (e) {
    console.error('[ai]', e.message)
    if (started) throw e
    yield* fallback()
  }
}
