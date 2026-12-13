/**
 * 自由实验室 · 世界推进：每组器材的仿真各占一个文件，这里只负责排队。
 * 三间实验室（物理 / 化学 / 生物）各登记各的仿真：registerStep(lab, fn)。
 * 某一组加载失败，其余照常运行。
 * 顺序：物理 = 热学 → 力学 → 力学二组 → 电路 → 光学；化学 = 热学 → 溶液 → 各组反应；生物 = 热学 → 溶液 → 各组。
 */
import { stepThermal } from './thermal.js'

export * from './core.js'

const steps = { physics: [], chemistry: [], biology: [] }

/** 登记一步仿真（指定它属于哪间实验室）。重复登记同一个函数只算一次。 */
export function registerStep(lab, fn) {
  const list = steps[lab]
  if (list && typeof fn === 'function' && !list.includes(fn)) list.push(fn)
}

/**
 * 推进 dt 秒（仿真时间）。dt 不是正数时什么都不做。
 * 每一步最多 2 秒（各仿真自己保证 2 秒以内的稳定性），时间流速很快时多走几步。
 */
export function stepWorld(w, dt) {
  if (!(dt > 0)) return
  const list = steps[w.lab] ?? steps.physics
  let left = Math.min(dt, 3600)
  while (left > 1e-9) {
    const h = Math.min(left, 2)
    w.time += h
    for (const s of list) s(w, h)
    left -= h
  }
}

registerStep('physics', stepThermal)
registerStep('chemistry', stepThermal)
registerStep('biology', stepThermal)
