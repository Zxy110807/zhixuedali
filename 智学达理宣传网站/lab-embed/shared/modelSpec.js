/**
 * AI 建立的互动模型：格式定义和校验。
 *
 * 模型是一份数据（不是代码），页面按它画。所有公式都交给 expr.js 计算，
 * 所以 AI 写出来的东西不可能执行代码；校验不通过的模型不会展示，也不会保存。
 *
 * 一个模型：
 *   params    可调的参数（滑块）：{ id, label, unit, min, max, step, value }
 *   derived   由参数算出的量：{ id, label, unit, expr }，可以引用参数和排在前面的派生量
 *   readouts  实时数据面板里显示哪些量：[id]
 *   views     画面，1~3 个：
 *     plot    曲线：x 轴变量 xvar 从 xmin 到 xmax；curves 是 y 关于 xvar（和参数、派生量）的公式；marks 是标出来的点
 *     bars    柱状对比：bars 每根柱子一个公式
 *     motion  运动回放：t 从 0 到 tmax，bodies 每个物体的 x(t)、y(t) 公式；可以画轨迹
 *     scene   示意图：一组图形（线、圆、矩形、箭头、文字），坐标和大小都可以是公式
 *   checks    "试一试"：让学生调参数去验证一个猜想。{ text, when }，when 是条件公式，成立时算完成
 *   problem   用模型解题：{ q, fields: [{ label, answer(公式), unit }], hint, solution }
 */
import { compile, ExprError, RESERVED, varsOf } from './expr.js'

export const KINDS = ['plot', 'bars', 'motion', 'scene']
const SHAPES = ['line', 'circle', 'rect', 'arrow', 'text']
const ID = /^[A-Za-z_][A-Za-z0-9_]{0,23}$/
const COLOR = /^#[0-9a-fA-F]{6}$/
const SUBJECTS = ['math', 'physics', 'chemistry', 'biology']

const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const num = (v) => typeof v === 'number' && Number.isFinite(v)

/** 在参数范围内抽几组取值，用来检查公式在整个可调范围里都算得出数。 */
function samples(params) {
  const out = [Object.fromEntries(params.map((p) => [p.id, p.value]))]
  for (const f of [0, 1, 0.5, 0.25, 0.75]) out.push(Object.fromEntries(params.map((p) => [p.id, p.min + (p.max - p.min) * f])))
  return out
}

/**
 * 校验模型。返回 { ok, errors, spec }：spec 是清洗过的副本（去掉多余字段、补默认值）。
 * 校验包括：结构、编号、公式能解析且只引用存在的量、在参数范围内都算得出有限的数、
 * 画面的坐标范围合理、"试一试"的条件在某组参数下真的能成立、解题答案算得出来。
 */
export function validateModel(raw) {
  try { return validateInner(raw) } catch (e) {
    return { ok: false, errors: [`模型格式不对：${e.message}`], spec: null }
  }
}

function validateInner(raw) {
  const errors = []
  const bad = (m) => { if (errors.length < 30) errors.push(m) }
  const m = raw && typeof raw === 'object' ? raw : {}

  if (!str(m.title, 60)) bad('标题缺失或太长（最多 60 字）')
  if (!SUBJECTS.includes(m.subject)) bad('科目必须是 math、physics、chemistry、biology 之一')
  if (!['初中', '高中'].includes(m.stage)) bad('学段必须是初中或高中')
  if (!['lab', 'model'].includes(m.kind)) bad('类型必须是 lab（虚拟实验）或 model（解题模型）')
  if (!str(m.concept, 600)) bad('缺少一句话概念说明（最多 600 字）')

  const params = Array.isArray(m.params) ? m.params : []
  const derived = Array.isArray(m.derived) ? m.derived : []
  if (params.length < 1 || params.length > 6) bad('可调参数要有 1 到 6 个')
  if (derived.length > 12) bad('派生量最多 12 个')
  const ids = new Set()
  const takeId = (id, where) => {
    if (!ID.test(String(id))) { bad(`${where} 的编号「${id}」不合法：只能用字母、数字、下划线，且以字母开头`); return false }
    if (RESERVED.has(id)) { bad(`${where} 的编号「${id}」和内置函数重名`); return false }
    if (ids.has(id)) { bad(`编号「${id}」重复了`); return false }
    ids.add(id); return true
  }
  for (const p of params) {
    if (!takeId(p.id, '参数')) continue
    if (!str(p.label, 40)) bad(`参数 ${p.id} 缺少名称，或名称超过 40 字`)
    if (![p.min, p.max, p.step, p.value].every(num)) { bad(`参数 ${p.id} 的 min、max、step、value 都要是数`); continue }
    if (!(p.min < p.max)) bad(`参数 ${p.id} 的 min 要小于 max`)
    if (!(p.step > 0) || (p.max - p.min) / p.step > 2000) bad(`参数 ${p.id} 的步长不合理`)
    if (p.value < p.min || p.value > p.max) bad(`参数 ${p.id} 的初始值不在范围内`)
  }
  const known = new Set(params.map((p) => p.id))
  const fns = {}
  const comp = (src, names, where) => {
    try { return compile(String(src ?? ''), names) } catch (e) { bad(`${where}：${e instanceof ExprError ? e.message : '公式写错了'}（${String(src).slice(0, 40)}）`); return null }
  }
  for (const d of derived) {
    if (!takeId(d.id, '派生量')) continue
    if (!str(d.label, 40)) bad(`派生量 ${d.id} 缺少名称，或名称超过 40 字`)
    const f = comp(d.expr, new Set(known), `派生量 ${d.id}`)
    if (f) fns[d.id] = f
    known.add(d.id) // 后面的派生量可以引用前面的
  }

  // 所有派生量都编译成功、参数都合法时才往下算；否则后面的检查没意义，只报前面的错
  const derivedOk = () => derived.every((d) => typeof fns[d.id] === 'function') && params.every((p) => [p.min, p.max, p.step, p.value].every(num))
  // 在参数范围内抽样计算，所有派生量都要算得出有限的数
  const envs = []
  if (!errors.length && derivedOk()) {
    for (const s of samples(params)) {
      const env = { ...s }
      for (const d of derived) env[d.id] = fns[d.id](env)
      envs.push(env)
    }
    for (const d of derived) {
      const badAt = envs.find((e) => !Number.isFinite(e[d.id]))
      if (badAt) bad(`派生量 ${d.id} 在参数为 ${params.map((p) => `${p.id}=${+badAt[p.id].toFixed(3)}`).join('、')} 时算不出数（可能除以 0 或开负数的平方根），请收窄参数范围或改公式`)
    }
  }

  const readouts = (Array.isArray(m.readouts) ? m.readouts : []).filter((id) => known.has(id)).slice(0, 6)
  if (!readouts.length) bad('实时数据面板至少显示 1 个量')

  // 画面
  const views = Array.isArray(m.views) ? m.views : []
  if (views.length < 1 || views.length > 3) bad('画面要有 1 到 3 个')
  const finiteOver = (f, extraName, lo, hi, where) => {
    if (!f || !envs.length) return
    for (const env of envs) for (let i = 0; i <= 24; i++) {
      const v = f(extraName ? { ...env, [extraName]: lo + ((hi - lo) * i) / 24 } : env)
      if (!Number.isFinite(v)) { bad(`${where} 在取值范围里有算不出数的地方`); return }
    }
  }
  views.forEach((v, vi) => {
    const where = `第 ${vi + 1} 个画面`
    if (!KINDS.includes(v?.kind)) { bad(`${where} 的类型必须是 ${KINDS.join('、')} 之一`); return }
    if (!str(v.title, 50)) bad(`${where} 缺少标题，或标题超过 50 字`)
    if (v.kind === 'plot') {
      const xv = String(v.xvar ?? 'x')
      if (!ID.test(xv) || known.has(xv)) bad(`${where} 的横轴变量名「${xv}」不合法，不能和参数重名`)
      const xs = [v.xmin, v.xmax]
      if (!xs.every(num) || !(v.xmin < v.xmax)) bad(`${where} 的横轴范围不对`)
      if (v.ymin !== undefined && v.ymax !== undefined && !(num(v.ymin) && num(v.ymax) && v.ymin < v.ymax)) bad(`${where} 的纵轴范围不对`)
      const names = new Set([...known, xv])
      const curves = Array.isArray(v.curves) ? v.curves : []
      if (curves.length < 1 || curves.length > 4) bad(`${where} 要有 1 到 4 条曲线`)
      for (const c of curves) { if (!str(c.label, 40)) bad(`${where} 的曲线缺少名称，或名称超过 40 字`); const f = comp(c.y, names, `${where} 的曲线「${c.label}」`); if (num(v.xmin) && num(v.xmax)) finiteOver(f, xv, v.xmin, v.xmax, `${where} 的曲线「${c.label}」`) }
      for (const mk of (Array.isArray(v.marks) ? v.marks : []).slice(0, 4)) { comp(mk.x, known, `${where} 的标注点 x`); comp(mk.y, known, `${where} 的标注点 y`) }
    }
    if (v.kind === 'bars') {
      const bars = Array.isArray(v.bars) ? v.bars : []
      if (bars.length < 1 || bars.length > 6) bad(`${where} 要有 1 到 6 根柱子`)
      for (const b of bars) { if (!str(b.label, 30)) bad(`${where} 的柱子缺少名称，或名称超过 30 字`); finiteOver(comp(b.value, known, `${where} 的柱子「${b.label}」`), null, 0, 0, `${where} 的柱子「${b.label}」`) }
    }
    if (v.kind === 'motion') {
      const tmax = comp(v.tmax, known, `${where} 的 tmax`)
      const bodies = Array.isArray(v.bodies) ? v.bodies : []
      if (bodies.length < 1 || bodies.length > 4) bad(`${where} 要有 1 到 4 个运动的物体`)
      if (![v.xmin, v.xmax, v.ymin, v.ymax].every(num) || !(v.xmin < v.xmax && v.ymin < v.ymax)) bad(`${where} 的画面范围（xmin、xmax、ymin、ymax）不对`)
      const names = new Set([...known, 't'])
      for (const b of bodies) {
        if (!str(b.label, 30)) bad(`${where} 的物体缺少名称，或名称超过 30 字`)
        const fx = comp(b.x, names, `${where} 的物体「${b.label}」x`), fy = comp(b.y, names, `${where} 的物体「${b.label}」y`)
        if (tmax && fx && fy && envs.length) {
          const T = tmax(envs[0])
          if (!(T > 0 && T <= 600)) bad(`${where} 的 tmax 要在 0 到 600 之间，现在是 ${T}`)
          else { finiteOver(fx, 't', 0, T, `${where} 的物体「${b.label}」x`); finiteOver(fy, 't', 0, T, `${where} 的物体「${b.label}」y`) }
        }
      }
    }
    if (v.kind === 'scene') {
      if (![v.xmin, v.xmax, v.ymin, v.ymax].every(num) || !(v.xmin < v.xmax && v.ymin < v.ymax)) bad(`${where} 的画面范围（xmin、xmax、ymin、ymax）不对`)
      const shapes = Array.isArray(v.shapes) ? v.shapes : []
      if (shapes.length < 1 || shapes.length > 40) bad(`${where} 要有 1 到 40 个图形`)
      for (const sh of shapes) {
        if (!SHAPES.includes(sh?.type)) { bad(`${where} 的图形类型必须是 ${SHAPES.join('、')} 之一`); continue }
        for (const k of ['x', 'y', 'x2', 'y2', 'r', 'w', 'h']) if (sh[k] !== undefined) finiteOver(comp(sh[k], known, `${where} 的图形 ${k}`), null, 0, 0, `${where} 的图形 ${k}`)
        if (sh.type === 'text' && !str(sh.text, 60)) bad(`${where} 的文字图形缺少内容，或超过 60 字`)
        if (sh.color !== undefined && !COLOR.test(sh.color)) bad(`${where} 的颜色要写成 #RRGGBB`)
      }
    }
  })

  // 试一试：条件要在某组参数下能成立，否则学生怎么调都完成不了
  const checks = (Array.isArray(m.checks) ? m.checks : []).slice(0, 4)
  if (checks.length < 1) bad('至少要有 1 个"试一试"任务')
  for (const c of checks) {
    if (!str(c.text, 120)) bad(`"试一试"任务缺少说明，或说明超过 120 字（现在 ${String(c.text ?? '').length} 字）`)
    const f = comp(c.when, known, `"试一试"「${String(c.text).slice(0, 12)}」的条件`)
    if (f && derivedOk() && params.every((p) => [p.min, p.max, p.step].every(num))) {
      const reachable = gridSearch(params, derived, fns, f)
      if (!reachable) bad(`"试一试"「${String(c.text).slice(0, 12)}」的条件在参数范围里怎么调都成立不了`)
    }
  }

  // 用模型解题
  const pr = m.problem ?? {}
  if (!str(pr.q, 800)) bad('缺少"用模型解题"的题目，或题目超过 800 字')
  const fields = Array.isArray(pr.fields) ? pr.fields : []
  if (fields.length < 1 || fields.length > 3) bad('解题要有 1 到 3 个填空')
  for (const f of fields) {
    if (!str(f.label, 40)) bad(`解题填空缺少名称，或名称超过 40 字（现在 ${String(f.label ?? '').length} 字）`)
    const ans = comp(f.answer, new Set(), `解题填空「${f.label}」的答案`)
    if (ans && !Number.isFinite(ans({}))) bad(`解题填空「${f.label}」的答案算不出数`)
  }
  if (!str(pr.solution, 1500)) bad('缺少解题过程，或过程超过 1500 字')

  return { ok: errors.length === 0, errors, spec: errors.length ? null : clean(m, readouts, checks, fields) }
}

/** 在参数空间里粗搜一遍，看条件能不能成立。每个参数取 9 个值，组合太多时随机抽。 */
function gridSearch(params, derived, fns, cond) {
  const axes = params.map((p) => Array.from({ length: 9 }, (_, i) => p.min + ((p.max - p.min) * i) / 8).concat([p.value]))
  const total = axes.reduce((n, a) => n * a.length, 1)
  const tryEnv = (vals) => {
    const env = Object.fromEntries(params.map((p, i) => [p.id, vals[i]]))
    for (const d of derived) env[d.id] = fns[d.id](env)
    return !!cond(env)
  }
  if (total <= 20000) {
    const idx = params.map(() => 0)
    for (let n = 0; n < total; n++) {
      if (tryEnv(idx.map((k, i) => axes[i][k]))) return true
      for (let i = 0; i < idx.length; i++) { idx[i]++; if (idx[i] < axes[i].length) break; idx[i] = 0 }
    }
    return false
  }
  let seed = 7
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
  for (let n = 0; n < 20000; n++) if (tryEnv(params.map((p) => p.min + (p.max - p.min) * rnd()))) return true
  return false
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))
const s = (v, max) => String(v ?? '').trim().slice(0, max)

/** 只留下认识的字段，统一成字符串公式，免得把模型输出里多余的东西存下来。 */
function clean(m, readouts, checks, fields) {
  return {
    title: s(m.title, 60), subject: m.subject, stage: m.stage, kind: m.kind, concept: s(m.concept, 600),
    keywords: (Array.isArray(m.keywords) ? m.keywords : []).map((k) => s(k, 12)).filter(Boolean).slice(0, 8),
    params: m.params.map((p) => ({ id: p.id, label: s(p.label, 40), unit: s(p.unit, 10), min: p.min, max: p.max, step: p.step, value: p.value })),
    derived: (m.derived ?? []).map((d) => ({ id: d.id, label: s(d.label, 40), unit: s(d.unit, 10), expr: String(d.expr) })),
    readouts,
    views: m.views.map((v) => {
      const base = { kind: v.kind, title: s(v.title, 50), note: s(v.note, 80) }
      if (v.kind === 'plot') return { ...base, xvar: String(v.xvar ?? 'x'), xlabel: s(v.xlabel, 20), ylabel: s(v.ylabel, 20), ...pick(v, ['xmin', 'xmax', 'ymin', 'ymax']), curves: v.curves.map((c) => ({ label: s(c.label, 40), y: String(c.y), color: COLOR.test(c.color) ? c.color : undefined })), marks: (v.marks ?? []).slice(0, 4).map((k) => ({ x: String(k.x), y: String(k.y), label: s(k.label, 20) })) }
      if (v.kind === 'bars') return { ...base, unit: s(v.unit, 10), bars: v.bars.map((b) => ({ label: s(b.label, 30), value: String(b.value), color: COLOR.test(b.color) ? b.color : undefined })) }
      if (v.kind === 'motion') return { ...base, tmax: String(v.tmax), trail: v.trail !== false, ground: !!v.ground, ...pick(v, ['xmin', 'xmax', 'ymin', 'ymax']), bodies: v.bodies.map((b) => ({ label: s(b.label, 30), x: String(b.x), y: String(b.y), r: num(b.r) ? Math.min(Math.max(b.r, 4), 30) : 10, color: COLOR.test(b.color) ? b.color : undefined })) }
      return { ...base, ...pick(v, ['xmin', 'xmax', 'ymin', 'ymax']), shapes: v.shapes.map((sh) => ({ type: sh.type, ...Object.fromEntries(['x', 'y', 'x2', 'y2', 'r', 'w', 'h'].filter((k) => sh[k] !== undefined).map((k) => [k, String(sh[k])])), text: sh.type === 'text' ? s(sh.text, 60) : undefined, color: COLOR.test(sh.color) ? sh.color : undefined, fill: !!sh.fill })) }
    }),
    checks: checks.map((c) => ({ text: s(c.text, 120), when: String(c.when) })),
    problem: { q: s(m.problem.q, 800), fields: fields.map((f) => ({ label: s(f.label, 40), answer: String(f.answer), unit: s(f.unit, 10) })), hint: s(m.problem.hint, 400), solution: s(m.problem.solution, 1500) },
  }
}

/** 从公式里收集出用到了哪些变量（给提示词示例和调试用）。 */
export const usedVars = (src) => [...varsOf(src)]
