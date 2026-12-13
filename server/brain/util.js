/** 两段文字的字符二元组重合度（0~1，以较短的一方为分母）。中英文都适用。 */
const norm = (x) => String(x).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
const bigrams = (x) => {
  const s = norm(x)
  const out = new Set()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

export function overlap(a, b) {
  const A = bigrams(a), B = bigrams(b)
  if (!A.size || !B.size) return 0
  let n = 0
  for (const x of A) if (B.has(x)) n++
  return n / Math.min(A.size, B.size)
}

export const clip = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** 从模型输出里取出第一个 JSON 对象（容忍代码围栏和思考标签）。 */
export function extractJson(raw) {
  let s = String(raw).replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) s = fence[1].trim()
  try {
    return JSON.parse(s)
  } catch { /* 继续尝试截取 */ }
  const start = s.indexOf('{')
  if (start < 0) throw new Error('输出里没有 JSON')
  let depth = 0, inStr = false, esc = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return JSON.parse(s.slice(start, i + 1))
  }
  throw new Error('JSON 不完整')
}

/** 只接受知识图里真实存在的关系，引文必须出自学生原话。 */
export function parseClaims(raw, lesson, said) {
  const ids = new Set(lesson.edges.map((e) => e.id))
  const mids = new Set(lesson.misconceptions.map((m) => m.id))
  const out = []
  for (const c of Array.isArray(raw) ? raw : []) {
    const edge = clip(c?.edge, 10)
    const state = c?.state === 'right' || c?.state === 'wrong' || c?.state === 'vague' ? c.state : null
    if (!ids.has(edge) || !state || out.some((x) => x.edge === edge)) continue
    const quote = clip(c.quote, 200)
    if (quote && !norm(said).includes(norm(quote))) continue
    const mis = clip(c.misconception, 10)
    out.push({ edge, state, misconception: mids.has(mis) ? mis : null, wrongText: clip(c.wrong_text, 120) || null })
  }
  return out
}

/** 和问题最相关的关系：小问正在追问的那条优先，其余按字面重合度。 */
export function relatedEdges(lesson, q, focus) {
  const scored = lesson.edges
    .map((e) => ({ id: e.id, s: overlap(q, e.text + (lesson.nodes.find((n) => n.id === e.to)?.label ?? '')) }))
    .sort((a, b) => b.s - a.s)
  const picked = scored.filter((x) => x.s > 0.15).slice(0, 2).map((x) => x.id)
  if (focus && !picked.includes(focus)) picked.unshift(focus)
  return picked.length ? picked.slice(0, 3) : [(lesson.edges.find((e) => e.level === 'core') ?? lesson.edges[0]).id]
}

/** 提示等级低于 4 时，回答里不能整句说出相关关系的结论。 */
export function leaks(text, lesson, edgeIds) {
  const t = norm(text)
  return edgeIds.some((id) => {
    const e = lesson.edges.find((x) => x.id === id)
    if (!e) return false
    const k = norm(e.text)
    return k.length >= 6 && t.includes(k)
  })
}

export const maxChars = (stage) => (stage === '初中' ? 50 : 70)
