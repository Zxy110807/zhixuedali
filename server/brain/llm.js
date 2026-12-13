import { readFileSync } from 'node:fs'
import { extractJson } from './util.js'

const dir = new URL('../prompts/', import.meta.url)
const cache = new Map()
const load = (name) => {
  if (!cache.has(name)) cache.set(name, readFileSync(new URL(`${name}.md`, dir), 'utf8').replace(/^<!--[\s\S]*?-->\s*/, ''))
  return cache.get(name)
}

/** 填充 {{变量}}。缺变量直接报错，避免把"{{xxx}}"原样发给模型。 */
export function fill(tpl, vars, where = '') {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`提示词变量 ${k} 没有填${where ? `（${where}）` : ''}`)
    return String(vars[k])
  })
}
export const render = (name, vars) => fill(load(name), vars, name)

/** 把按 "## 名字" 分段的文件拆成 { 名字: 内容 }。 */
export function sections(name) {
  const out = {}
  let cur = null
  for (const line of load(name).split('\n')) {
    const m = line.match(/^##\s+(\w+)\s*$/)
    if (m) { cur = m[1]; out[cur] = ''; continue }
    if (cur) out[cur] += `${line}\n`
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim()
  return out
}

// ---------- 配置 ----------
// AI_API_FORMAT=anthropic 走 /v1/messages（默认）；=openai 走 /v1/chat/completions。
const FORMAT = () => ((process.env.AI_API_FORMAT || 'anthropic').toLowerCase() === 'openai' ? 'openai' : 'anthropic')
const BASE_URL = () => {
  const u = (process.env.AI_BASE_URL || (FORMAT() === 'openai' ? 'https://api.openai.com/v1' : 'https://api.anthropic.com')).replace(/\/+$/, '')
  return FORMAT() === 'anthropic' ? u.replace(/\/v1$/, '') : u
}
const API_KEY = () => process.env.AI_API_KEY || ''
const MODEL = (role) => process.env[`AI_MODEL_${role.toUpperCase()}`] || process.env.AI_MODEL || 'claude-opus-5-5-thinking'
/** 思考强度：low / medium / high / xhigh / max，默认最高。 */
const EFFORT = () => process.env.AI_EFFORT || 'max'
/** 单次最多输出多少 token（含思考）。思考开到最高时要留够余量。 */
const MAX_OUT = () => Number(process.env.AI_MAX_TOKENS) || 32000
const SEARCH = () => process.env.AI_WEB_SEARCH !== '0'

export const aiEnabled = () => Boolean(API_KEY())
export const aiInfo = () => ({ format: FORMAT(), model: MODEL('tutor'), effort: EFFORT(), search: SEARCH() })

// ---------- 请求 ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 发请求；限流、服务端错误、网络中断时等一会儿再试一次。 */
async function request(path, body, signal) {
  const headers = FORMAT() === 'anthropic'
    ? { 'content-type': 'application/json', 'x-api-key': API_KEY(), 'anthropic-version': '2023-06-01' }
    : { 'content-type': 'application/json', authorization: `Bearer ${API_KEY()}` }
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch(`${BASE_URL()}${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal })
    } catch (e) {
      if (attempt === 0 && !signal?.aborted) { await sleep(2000); continue }
      throw new Error(`连不上 AI 服务：${e.message}`)
    }
    if (res.ok) return res
    const detail = (await res.text().catch(() => '')).replaceAll(API_KEY() || '\0', '[key]').slice(0, 300)
    if (attempt === 0 && (res.status === 429 || res.status >= 500)) { await sleep(3000); continue }
    const err = new Error(`AI 服务返回 ${res.status} ${detail}`)
    err.status = res.status
    throw err
  }
}

/**
 * 把 OpenAI 风格的消息（role: system / user / assistant）整理成 Anthropic 的格式：
 * system 合并成顶层字段；连续同一角色的消息合并；第一条必须是 user。
 */
function toAnthropic(messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n\n')
  const out = []
  for (const m of messages.filter((x) => x.role !== 'system')) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content
    const last = out[out.length - 1]
    if (last && last.role === m.role) last.content.push(...blocks)
    else out.push({ role: m.role, content: [...blocks] })
  }
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '请开始。' }] })
  return { system, messages: out }
}

function anthropicBody(role, messages, { maxTokens, schema, search, stream, effort }) {
  const { system, messages: msgs } = toAnthropic(messages)
  const body = {
    model: MODEL(role), max_tokens: maxTokens ?? MAX_OUT(), messages: msgs,
    thinking: { type: 'adaptive' },
    output_config: { effort: effort || EFFORT(), ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
  }
  if (system) body.system = system
  if (search && SEARCH()) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }]
  if (stream) body.stream = true
  return body
}

const textOf = (content) => (content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('')
/**
 * 联网搜索时，代理有时停在一个它自己不执行的工具调用上（stop_reason 为 tool_use / pause_turn），正文是空的。
 * 这种情况关掉搜索重问一次，让模型凭自己的知识回答。
 */
const stalled = (stop) => ['tool_use', 'pause_turn'].includes(String(stop).toLowerCase())

/**
 * 调模型拿一段完整的回答。
 * schema：要求按 JSON Schema 输出（结构化输出）；search：允许联网搜索。
 */
export async function llmText(role, messages, { maxTokens, timeoutMs = 240000, schema, search = false, effort } = {}) {
  const signal = AbortSignal.timeout(timeoutMs)
  if (FORMAT() === 'openai') {
    const body = { model: MODEL(role), messages, max_tokens: maxTokens ?? 4000, ...(schema ? { response_format: { type: 'json_object' } } : {}) }
    let res
    try { res = await request('/chat/completions', body, signal) } catch (e) {
      if (!schema || e.status !== 400) throw e
      delete body.response_format
      res = await request('/chat/completions', body, signal)
    }
    return String((await res.json()).choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  }
  let res
  try { res = await request('/v1/messages', anthropicBody(role, messages, { maxTokens, schema, search, effort }), signal) } catch (e) {
    // 有的服务不认结构化输出：去掉格式要求再试，后面靠解析和校验兜底
    if (!schema || e.status !== 400) throw e
    res = await request('/v1/messages', anthropicBody(role, messages, { maxTokens, search, effort }), signal)
  }
  const j = await res.json()
  if (String(j.stop_reason).toLowerCase() === 'max_tokens') throw new Error('回答太长被截断了')
  const text = textOf(j.content).trim()
  if (search && !text && stalled(j.stop_reason)) return llmText(role, messages, { maxTokens, timeoutMs, schema, search: false, effort })
  return text
}

/** 调模型并要求 JSON。传 schema 时用结构化输出；输出仍会再解析一遍，模型不认格式要求也能用。 */
export async function llmJson(role, messages, opts = {}) {
  const text = await llmText(role, messages, opts)
  if (!text) throw new Error('模型返回了空内容')
  return extractJson(text)
}

/**
 * 流式输出，逐段 yield 正文文字。思考内容、联网搜索的过程都不会 yield 出来。
 */
export async function* llmStream(role, messages, { maxTokens, timeoutMs = 240000, search = false } = {}) {
  const signal = AbortSignal.timeout(timeoutMs)
  if (FORMAT() === 'openai') { yield* openaiStream(role, messages, maxTokens, signal); return }
  const res = await request('/v1/messages', anthropicBody(role, messages, { maxTokens, search, stream: true }), signal)
  const decoder = new TextDecoder()
  let buf = '', said = false, stop = ''
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      let d
      try { d = JSON.parse(line.slice(5)) } catch { continue }
      if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta' && d.delta.text) { said = true; yield d.delta.text }
      else if (d.type === 'error') throw new Error(`AI 服务出错：${d.error?.message ?? '未知错误'}`)
      else if (d.type === 'message_delta' && d.delta?.stop_reason) {
        stop = d.delta.stop_reason
        if (String(stop).toLowerCase() === 'max_tokens') throw new Error('回答太长被截断了')
      }
    }
  }
  if (search && !said && stalled(stop)) yield* llmStream(role, messages, { maxTokens, timeoutMs, search: false })
}

async function* openaiStream(role, messages, maxTokens, signal) {
  const res = await request('/chat/completions', { model: MODEL(role), messages, max_tokens: maxTokens ?? 4000, stream: true }, signal)
  const decoder = new TextDecoder()
  let buf = '', pending = '', thinking = null
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') { if (pending && thinking !== true) yield pending; return }
      let d
      try { d = JSON.parse(data).choices?.[0]?.delta?.content } catch { continue }
      if (!d) continue
      // 有的推理模型把思考放在 <think> 标签里，跳过它
      if (thinking === null) {
        pending += d
        const t = pending.trimStart()
        if (t.startsWith('<think>')) thinking = true
        else if ('<think>'.startsWith(t)) continue
        else { thinking = false; const out = pending; pending = ''; yield out }
        continue
      }
      if (thinking) {
        pending += d
        const end = pending.indexOf('</think>')
        if (end >= 0) { thinking = false; const out = pending.slice(end + 8).trimStart(); pending = ''; if (out) yield out }
        continue
      }
      yield d
    }
  }
  if (pending && thinking !== true) yield pending
}

// ---------- 读文件：图片、PDF、视频（抽帧后的图片） ----------

/** 一个附件变成发给模型的内容块。file: { kind: 'image' | 'pdf', mediaType, data(base64) }。 */
export function fileBlock(file) {
  if (FORMAT() === 'openai') {
    if (file.kind !== 'image') throw new Error('当前接口格式不支持 PDF')
    return { type: 'image_url', image_url: { url: `data:${file.mediaType};base64,${file.data}` } }
  }
  return file.kind === 'pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } }
    : { type: 'image', source: { type: 'base64', media_type: file.mediaType, data: file.data } }
}

/** 让模型读附件，按 instruction 写成文字。 */
export async function llmRead(files, instruction, { timeoutMs = 240000 } = {}) {
  const content = [...files.map(fileBlock), { type: 'text', text: instruction }]
  return llmText(process.env.AI_MODEL_VISION ? 'vision' : 'tutor', [{ role: 'user', content }], { timeoutMs })
}
