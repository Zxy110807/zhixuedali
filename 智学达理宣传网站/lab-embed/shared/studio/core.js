/**
 * 自由实验室 · 世界状态：物品、导线、环境，以及对它们的增删改。
 * 纯数据 + 纯函数，不依赖浏览器或 React，页面和单元测试共用同一份。
 *
 * 单位约定：1 个世界单位 = 10 cm。台面在 y = 0，x 向右，z 朝向观察者。
 * 物品：{ id, type, x, z, rot, host, state }
 *   host 为 null 表示直接放在台面上；否则是 { id, slot }，表示挂在另一件器材的卡位上（位置由卡位决定）。
 * 导线：{ id, a: { id, t }, b: { id, t } }，t 是器材上接线柱的名字。
 * 三间实验室各有自己的世界（lab），各自的器材、导线和环境。
 */

/** 台面上可以放器材的范围（物品脚印的中心点要落在这个范围内）。 */
export const BENCH = { x0: -5.4, x1: 5.4, z0: -2.4, z1: 2.4 }

export const ENV_DEFAULT = { temp: 22, humidity: 50, hour: 10, g: 9.8, pressure: 101.3, speed: 1 }

/** 新建一个世界。lab 是哪间实验室（物理 / 化学 / 生物），决定跑哪些仿真、登记哪些器材。 */
export const createWorld = (lab = 'physics') => ({ lab, env: { ...ENV_DEFAULT }, items: [], wires: [], time: 0, nextId: 1 })

export const itemById = (w, id) => w.items.find((i) => i.id === id) ?? null
export const childrenOf = (w, id) => w.items.filter((i) => i.host && i.host.id === id)
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
/** 数值保护：不是有限数就退回默认值。 */
export const fin = (v, d = 0) => (Number.isFinite(v) ? v : d)

export function addItem(w, type, x, z, state = {}) {
  const it = { id: w.nextId++, type, x: clamp(fin(x), BENCH.x0, BENCH.x1), z: clamp(fin(z), BENCH.z0, BENCH.z1), rot: 0, host: null, state }
  w.items.push(it)
  return it
}

/** 移除一件器材：挂在它上面的东西放回台面，连在它上面的导线一并删掉。 */
export function removeItem(w, id) {
  const it = itemById(w, id)
  if (!it) return
  let k = 0
  for (const c of childrenOf(w, id)) {
    c.host = null
    c.x = clamp(it.x + 0.9 * Math.cos(k * 2.1), BENCH.x0, BENCH.x1)
    c.z = clamp(it.z + 0.9 * Math.sin(k * 2.1), BENCH.z0, BENCH.z1)
    k++
  }
  w.wires = w.wires.filter((x) => x.a.id !== id && x.b.id !== id)
  w.items = w.items.filter((i) => i.id !== id)
}

/** 挂到另一件器材的卡位上。不允许自己挂自己，也不允许挂到自己的下属上（防环）。 */
export function attach(w, id, hostId, slot) {
  const it = itemById(w, id), host = itemById(w, hostId)
  if (!it || !host || id === hostId) return false
  for (let h = host; h; h = h.host ? itemById(w, h.host.id) : null) if (h.id === id) return false
  it.host = { id: hostId, slot }
  return true
}

export function detach(w, id, x, z) {
  const it = itemById(w, id)
  if (!it) return
  it.host = null
  it.x = clamp(fin(x, it.x), BENCH.x0, BENCH.x1)
  it.z = clamp(fin(z, it.z), BENCH.z0, BENCH.z1)
}

/** 连一根导线；同一对接线柱已经有导线就返回原来那根。 */
export function connect(w, a, b) {
  if (a.id === b.id && a.t === b.t) return null
  const same = (p, q) => (p.id === a.id && p.t === a.t && q.id === b.id && q.t === b.t) || (p.id === b.id && p.t === b.t && q.id === a.id && q.t === a.t)
  const dup = w.wires.find((x) => same(x.a, x.b))
  if (dup) return dup
  const wire = { id: w.nextId++, a: { id: a.id, t: a.t }, b: { id: b.id, t: b.t } }
  w.wires.push(wire)
  return wire
}

export function disconnect(w, wireId) {
  w.wires = w.wires.filter((x) => x.id !== wireId)
}

/** 存盘：只存结构和环境，state 原样带走（温度、开关状态等）。 */
export function serialize(w) {
  return { v: 1, env: { ...w.env }, items: w.items.map((i) => ({ id: i.id, type: i.type, x: i.x, z: i.z, rot: i.rot, host: i.host ? { ...i.host } : null, state: JSON.parse(JSON.stringify(i.state)) })), wires: w.wires.map((x) => ({ id: x.id, a: { ...x.a }, b: { ...x.b } })), nextId: w.nextId }
}

/**
 * 读档。known 是已知器材类型集合；不认识的类型、指向不存在物品的挂载和导线都丢掉。
 * 返回 true 表示读到了有效内容。
 */
export function restore(w, data, known) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) return false
  const items = []
  for (const r of data.items) {
    if (!r || !known.has(r.type) || !Number.isFinite(r.x) || !Number.isFinite(r.z)) continue
    items.push({ id: items.length + 1, type: r.type, x: clamp(r.x, BENCH.x0, BENCH.x1), z: clamp(r.z, BENCH.z0, BENCH.z1), rot: fin(r.rot), host: null, state: r.state && typeof r.state === 'object' ? JSON.parse(JSON.stringify(r.state)) : {} })
  }
  const byOld = new Map(data.items.filter((r) => r && known.has(r.type)).map((r, i) => [r.id, items[i]?.id]))
  for (const r of data.items) {
    const it = r && known.has(r.type) ? items[data.items.indexOf(r)] : null
    const hid = r?.host ? byOld.get(r.host.id) : null
    if (it && hid && hid !== it.id && typeof r.host.slot === 'string') it.host = { id: hid, slot: r.host.slot }
  }
  const wires = []
  for (const x of Array.isArray(data.wires) ? data.wires : []) {
    const a = x?.a ? byOld.get(x.a.id) : null, b = x?.b ? byOld.get(x.b.id) : null
    if (a && b && typeof x.a.t === 'string' && typeof x.b.t === 'string' && !(a === b && x.a.t === x.b.t)) wires.push({ id: wires.length + 1000, a: { id: a, t: x.a.t }, b: { id: b, t: x.b.t } })
  }
  w.items = items
  w.wires = wires
  w.nextId = items.length + wires.length + 1001
  w.time = 0
  const e = data.env && typeof data.env === 'object' ? data.env : {}
  for (const k of Object.keys(ENV_DEFAULT)) if (Number.isFinite(e[k])) w.env[k] = e[k]
  return true
}
