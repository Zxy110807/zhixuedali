/**
 * 课程知识图：每个实验、解题模型对应一课。手写内容在 shared/lessons/<id>.json，
 * 这里补全编号、学段、年级，并校验结构，保证小问的大脑和小测不会指向不存在的东西。
 */
import { readdirSync, readFileSync } from 'node:fs'

const read = (f) => JSON.parse(readFileSync(new URL(`../../shared/${f}`, import.meta.url), 'utf8'))
/** shared/<dir>/ 下每课一个文件：文件名（不含 .json）就是课程 id。 */
export const readAll = (dir) => Object.fromEntries(readdirSync(new URL(`../../shared/${dir}/`, import.meta.url)).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
  try { return [[f.slice(0, -5), read(`${dir}/${f}`)]] } catch (e) {
    // 检查脚本里跳过别人正在写的文件；正式运行时坏文件直接报错
    if (process.env.ZX_TOLERANT === '1') { console.warn(`跳过 shared/${dir}/${f}：${e.message}`); return [] }
    throw new Error(`shared/${dir}/${f} 不是合法的 JSON：${e.message}`)
  }
}))
const catalog = read('catalog.json')
const raw = readAll('lessons')

/** 校验一课的知识图，返回错误列表。空数组表示没问题。 */
export function validateLesson(id, g) {
  const errs = []
  const bad = (m) => errs.push(`${id}: ${m}`)
  const nodes = new Set(g.nodes.map((n) => n.id))
  const edges = new Set(g.edges.map((e) => e.id))
  const mids = new Set(g.misconceptions.map((m) => m.id))
  if (!g.edges.some((e) => e.level === 'core')) bad('没有核心关系')
  for (const e of g.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) bad(`边 ${e.id} 指向不存在的知识点`)
    if (!e.text || e.text.length < 6) bad(`边 ${e.id} 的说法太短`)
  }
  for (const m of g.misconceptions) if (!edges.has(m.edge)) bad(`错误理解 ${m.id} 指向不存在的边 ${m.edge}`)
  if (g.quiz.length < 4) bad('检验题少于 4 道')
  const covered = new Set()
  for (const q of g.quiz) {
    for (const n of q.needs) {
      if (!edges.has(n)) bad(`${q.id} 需要不存在的边 ${n}`)
      covered.add(n)
    }
    if (q.type === 'judge' && !['对', '错'].includes(q.answer)) bad(`${q.id} 判断题答案必须是对或错`)
    if (q.type === 'choice') {
      if (q.options.length < 2) bad(`${q.id} 选项太少`)
      if (!q.options.includes(q.answer)) bad(`${q.id} 答案不在选项里`)
      if (new Set(q.options).size !== q.options.length) bad(`${q.id} 选项重复`)
    }
    for (const [mid, t] of Object.entries(q.traps)) {
      if (!mids.has(mid)) bad(`${q.id} 的陷阱指向不存在的错误理解 ${mid}`)
      if (t === q.answer) bad(`${q.id} 的陷阱答案等于正确答案`)
      if (q.type === 'choice' && !q.options.includes(t)) bad(`${q.id} 的陷阱答案不在选项里`)
      if (q.type === 'judge' && !['对', '错'].includes(t)) bad(`${q.id} 的陷阱答案必须是对或错`)
    }
  }
  for (const e of g.edges.filter((x) => x.level === 'core')) if (!covered.has(e.id)) bad(`核心关系 ${e.id} 没有题目考到`)
  return errs
}

function build(item) {
  const r = raw[item.id]
  if (!r) throw new Error(`缺少课程知识图：${item.id}`)
  const lesson = {
    id: item.id, title: item.title, subject: item.subject, stage: item.stage, chapter: item.chapter,
    summary: r.summary,
    nodes: r.nodes.map((n) => ({ ...n })),
    edges: r.edges.map((e) => ({ ...e })),
    misconceptions: r.misconceptions.map((m) => ({ ...m })),
    quiz: r.quiz.map((q, i) => ({ id: `Q${i + 1}`, options: [], traps: {}, explain: '', ...q })),
  }
  return lesson
}

export const lessons = Object.fromEntries(catalog.filter((c) => raw[c.id]).map((c) => [c.id, build(c)]))

export function lessonProblems() {
  const missing = catalog.filter((c) => !raw[c.id]).map((c) => `${c.id}: 缺少课程知识图（shared/lessons/<id>.json）`)
  return [...missing, ...Object.entries(lessons).flatMap(([id, g]) => validateLesson(id, g))]
}

/** 给小理老师看的整课文本。小问拿不到这个。 */
export function graphText(g) {
  const label = new Map(g.nodes.map((n) => [n.id, n.label]))
  return [
    '知识点：', ...g.nodes.map((n) => `- ${n.id} ${n.label}：${n.text}`),
    '关系：', ...g.edges.map((e) => `- ${e.id}【${label.get(e.from)}→${label.get(e.to)}】${e.text}`),
    '常见错误理解：', ...(g.misconceptions.length ? g.misconceptions.map((m) => `- ${m.id}（关于 ${m.edge}）${m.wrong}`) : ['（无）']),
  ].join('\n')
}
