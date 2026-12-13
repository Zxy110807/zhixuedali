/**
 * 演示画面：小理老师用来"给你看"的小画面。
 * 场景是一份纯数据（不是代码），分七种：柱状对比、曲线、化学反应的原子数、
 * 运动、受力、光路、几何（勾股定理、单位圆、数列）。前端按数据画，后端在这里校验。
 *
 * 大模型不能凭空编场景：它只能从每一课预先写好的场景里挑一个编号（scenesFor），
 * 这样画面里的数字都是核对过的。
 */
import { lessons, readAll } from './lessons.js'
import { compile } from '../../shared/expr.js'
import { crossState, evalFn, floatState, inclineState, leverState, lensImage, pathAt, pythState, unitState } from '../../shared/sceneMath.js'

export { evalFn, pathAt }

const raw = readAll('scenes')

const KINDS = new Set(['bars', 'plot', 'reaction', 'motion', 'forces', 'rays', 'geometry'])
const FN = new Set(['lin', 'inv', 'sig', 'exp', 'sin', 'cos', 'ramp', 'acid', 'base', 'titr', 'quad', 'freq', 'tan', 'jgrow', 'sgrow', 'srate', 'enz', 'photo', 'plasmo', 'expr'])
const GEO = new Set(['pyth', 'unit', 'seq', 'cross'])
const PATH = new Set(['proj', 'line', 'circle', 'swing', 'expr'])
const FORCES = new Set(['incline', 'float', 'lever'])

const ok = (v) => Number.isFinite(v)

export function validateScene(lessonId, lesson, s) {
  const errs = []
  const bad = (m) => errs.push(`${lessonId}/${s.id ?? '?'}: ${m}`)
  const edges = new Set(lesson.edges.map((e) => e.id))
  if (!s.id || !s.title || !s.prompt || !s.takeaway) bad('缺少 id、标题、引导问题或结论')
  if (!KINDS.has(s.kind)) bad(`未知画面类型 ${s.kind}`)
  if (!Array.isArray(s.edges) || !s.edges.length) bad('没有对应的知识点')
  for (const e of s.edges ?? []) if (!edges.has(e)) bad(`对应的知识点 ${e} 不存在`)
  const sp = s.spec ?? {}
  if (s.kind === 'bars') {
    if (!sp.bars?.length || !ok(sp.max)) bad('柱状图缺数据')
    for (const b of sp.bars ?? []) if (!ok(b.v) || b.v < 0 || b.v > sp.max) bad(`柱 ${b.label} 的数值超出范围`)
  }
  if (s.kind === 'plot') {
    if (!sp.curves?.length || sp.x?.length !== 3 || sp.y?.length !== 3) bad('曲线图缺坐标或曲线')
    for (const c of sp.curves ?? []) {
      if (!FN.has(c.fn?.t)) { bad(`未知曲线 ${c.fn?.t}`); continue }
      if (c.fn.t === 'expr') { try { compile(String(c.fn.f), new Set(['x', ...Object.keys(c.fn).filter((k) => k !== 't' && k !== 'f')])) } catch (e) { bad(`曲线 ${c.label} 的公式写错了：${e.message}`); continue } }
      for (let i = 0; i <= 20; i++) {
        const x = sp.x[0] + ((sp.x[1] - sp.x[0]) * i) / 20
        const y = evalFn(c.fn, x)
        if (!ok(y)) bad(`曲线 ${c.label} 在 x=${x} 处无意义`)
        else if (y < sp.y[0] - 1e-6 || (y > sp.y[1] + 1e-6 && !c.clip)) bad(`曲线 ${c.label} 在 x=${x} 处 y=${y.toFixed(2)} 超出纵轴范围`)
      }
    }
    for (const [x, y, t] of sp.marks ?? []) {
      const c = sp.curves.find((cv) => ok(evalFn(cv.fn, x)) && Math.abs(evalFn(cv.fn, x) - y) < Math.max(0.03 * Math.abs(y), 0.02))
      if (!c) bad(`标注点「${t}」(${x}, ${y}) 不在任何曲线上`)
    }
  }
  if (s.kind === 'reaction') {
    const count = (side) => {
      const m = {}
      for (const sp2 of side) for (const [a, n] of sp2.m) m[a] = (m[a] ?? 0) + sp2.c * n
      return m
    }
    const l = count(sp.left ?? []), r = count(sp.right ?? [])
    const atoms = [...new Set([...Object.keys(l), ...Object.keys(r)])]
    if (!atoms.length) bad('反应缺少物质')
    const balanced = atoms.every((a) => l[a] === r[a])
    if (/还没配平/.test(s.title) === balanced) bad(`标题说${balanced ? '没配平' : '配平了'}，但原子数${balanced ? '相等' : '不相等'}`)
  }
  if (s.kind === 'motion') {
    if (!sp.bodies?.length || !sp.world || !ok(sp.T)) bad('运动画面缺物体或时间')
    for (const b of sp.bodies ?? []) {
      if (!PATH.has(b.path?.t)) bad(`未知轨迹 ${b.path?.t}`)
      else if (b.path.t === 'expr' && !['x', 'y'].every((k) => { try { compile(String(b.path[k]), new Set(['t', ...Object.keys(b.path).filter((n) => !['t', 'x', 'y'].includes(n))])); return true } catch (e) { bad(`${b.label} 的轨迹公式 ${k} 写错了：${e.message}`); return false } })) { /* 已报错 */ }
      else {
        for (let i = 0; i <= 20; i++) {
          const p = pathAt(b.path, (sp.T * i) / 20)
          if (!ok(p.x) || !ok(p.y)) bad(`${b.label} 在 t=${(sp.T * i) / 20} 的位置无意义`)
          else if (p.x < -0.5 || p.x > sp.world[0] + 0.5 || p.y < -0.5 || p.y > sp.world[1] + 0.5) { bad(`${b.label} 在 t=${(sp.T * i / 20).toFixed(1)} 时跑出了画面 (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`); break }
        }
      }
    }
  }
  if (s.kind === 'forces') {
    if (!FORCES.has(sp.type)) bad(`未知受力画面 ${sp.type}`)
    // 结论里写的数字必须和这份数据算出来的一致，免得画面和文字对不上。
    const nums = (txt) => [...String(txt).matchAll(/(\d+(?:\.\d+)?)\s*N/g)].map((m) => Number(m[1]))
    const has = (x) => nums(s.takeaway).some((n) => Math.abs(n - x) < 0.06 * Math.max(1, x))
    if (sp.type === 'incline') {
      const r = inclineState(sp.angle, sp.mass, sp.mu, sp.g)
      for (const x of [r.down, r.perp, r.fmax]) if (!has(x)) bad(`结论里缺少或写错了 ${x.toFixed(1)} N`)
      if (r.slides !== /下滑/.test(s.takeaway) && /不会|滑不动|静止/.test(s.takeaway) === r.slides) bad('结论说的运动状态和计算不一致')
    }
    if (sp.type === 'float') {
      const r = floatState(sp.rho_obj, sp.rho_liq)
      for (const x of [r.G, r.F]) if (!has(x)) bad(`结论里缺少或写错了 ${x.toFixed(1)} N`)
    }
    if (sp.type === 'lever') {
      const r = leverState(sp.left, sp.right)
      if (!r.balanced) bad(`杠杆没有平衡：左 ${r.L}，右 ${r.R}`)
    }
  }
  if (s.kind === 'geometry') {
    if (!GEO.has(sp.type)) bad(`未知几何画面 ${sp.type}`)
    const nums = (txt) => [...String(txt).matchAll(/(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]))
    const has = (x) => nums(s.takeaway).some((n) => Math.abs(n - x) < 0.011 * Math.max(1, Math.abs(x)))
    if (sp.type === 'pyth') {
      const r = pythState(sp.a, sp.b)
      for (const x of [r.a2, r.b2, r.c2]) if (!has(x)) bad(`结论里缺少或写错了 ${x}`)
      if (r.integer && !has(r.c)) bad(`结论里缺少斜边 ${r.c}`)
    }
    if (sp.type === 'unit') {
      for (const a of sp.angles ?? []) {
        const u = unitState(a)
        if (!(sp.show ?? []).every((k) => k === 'tan' ? u.tan !== null : true)) bad(`${a}° 的 tan 不存在，不能显示`)
      }
      if (!sp.angles?.length) bad('单位圆缺少角度')
    }
    if (sp.type === 'cross') {
      if (!/^[Aa]{2}$/.test(sp.p1 ?? '') || !/^[Aa]{2}$/.test(sp.p2 ?? '')) bad('亲本基因型要写成 AA、Aa 或 aa')
      else {
        const c = crossState(sp.p1, sp.p2)
        const ratio = c.rec === 0 ? null : c.dom / c.rec
        if (ratio !== null && Number.isInteger(ratio) && !has(ratio)) bad(`结论里缺少显隐比 ${c.dom}:${c.rec} 中的 ${ratio}`)
      }
    }
    if (sp.type === 'seq') {
      const { a1, d, n } = sp
      if (!ok(a1) || !ok(d) || !(n >= 3)) bad('数列缺少首项、公差或项数')
      else {
        const sum = (n * (2 * a1 + (n - 1) * d)) / 2
        if (!has(sum)) bad(`结论里缺少或写错了前 ${n} 项的和 ${sum}`)
      }
    }
  }
  if (s.kind === 'rays') {
    if (!(sp.f > 0) || !(sp.u > 0) || !(sp.h > 0)) bad('光路缺焦距、物距或物高')
    if (sp.u === sp.f) bad('物距等于焦距，不成像')
    else {
      const r = lensImage(sp.f, sp.u, sp.h)
      const want = r.real ? (r.scale > 1 ? '放大' : '缩小') : '虚像'
      if (!new RegExp(want).test(s.takeaway)) bad(`光路算出来是「${want}」，结论里没有写`)
    }
  }
  return errs
}

const scenes = Object.fromEntries(Object.entries(raw).map(([lid, list]) => [lid, list]))

export const sceneProblems = () => {
  const errs = []
  for (const l of Object.values(lessons)) {
    const list = scenes[l.id] ?? []
    if (!list.length) errs.push(`${l.id}: 这一课没有演示画面`)
    const ids = new Set()
    for (const s of list) {
      if (ids.has(s.id)) errs.push(`${l.id}: 画面编号 ${s.id} 重复`)
      ids.add(s.id)
      errs.push(...validateScene(l.id, l, s))
    }
    const covered = new Set(list.flatMap((s) => s.edges ?? []))
    for (const e of l.edges.filter((x) => x.level === 'core')) if (!covered.has(e.id)) errs.push(`${l.id}: 核心知识点 ${e.id} 没有任何演示画面讲到`)
  }
  for (const id of Object.keys(scenes)) if (!lessons[id]) errs.push(`${id}: 演示画面对应的课不存在`)
  return errs
}

export const scenesFor = (lessonId) => scenes[lessonId] ?? []
export const sceneById = (lessonId, id) => scenesFor(lessonId).find((s) => s.id === id) ?? null

/** 选一个最贴近学生问题的画面：按对应知识点的相关度，其次按学生还不会的程度。 */
export function pickScene(lessonId, edgeIds, shown = []) {
  const list = scenesFor(lessonId)
  const score = (s) => s.edges.filter((e) => edgeIds.includes(e)).length * 10 - (shown.includes(s.id) ? 5 : 0)
  return [...list].sort((a, b) => score(b) - score(a))[0] ?? null
}
