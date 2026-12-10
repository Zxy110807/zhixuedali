/**
 * 小理老师心里的学生：简化的贝叶斯知识追踪 + 记忆保持率。
 * 它决定小理从第几级提示开始，也用来标出薄弱点和复习时间。
 */
import { recall } from './brain.js'

const DAY = 86400000
const PRIOR = 0.3
const SLIP = 0.1
const GUESS = 0.2
const LEARN = 0.15

export const emptyLearner = (now) => ({ mastery: {}, updatedAt: now })

const get = (m, key, now) => m.mastery[key] ?? { key, p: PRIOR, asked: 0, wrong: 0, stability: 1, reviewedAt: now, lastStuck: null }

/**
 * 观察到一次表现，按"会的人做对的概率 / 不会的人蒙对的概率"更新掌握概率。
 * kind: taught_right | taught_wrong | taught_vague | asked | quiz(correct)
 */
export function observe(m, key, o, now) {
  const cur = get(m, key, now)
  let p = cur.p
  const correct = o.kind === 'taught_right' || (o.kind === 'quiz' && o.correct)
  const wrong = o.kind === 'taught_wrong' || (o.kind === 'quiz' && !o.correct)
  if (correct) p = (p * (1 - SLIP)) / (p * (1 - SLIP) + (1 - p) * GUESS)
  else if (wrong) p = (p * SLIP) / (p * SLIP + (1 - p) * (1 - GUESS))
  else if (o.kind === 'taught_vague') p *= 0.85
  else if (o.kind === 'asked') p *= 0.7
  p = p + (1 - p) * LEARN
  const r = recall(cur, now)
  const next = {
    ...cur, key, p: Math.min(0.99, Math.max(0.01, p)),
    asked: cur.asked + (o.kind === 'asked' ? 1 : 0),
    wrong: cur.wrong + (wrong ? 1 : 0),
    stability: correct ? Math.min(cur.stability * (1.3 + 1.5 * (1 - r)), 365) : wrong ? Math.max(0.5, cur.stability * 0.5) : cur.stability,
    reviewedAt: now,
    lastStuck: o.kind === 'asked' || o.kind === 'taught_wrong' ? String(o.what ?? '').slice(0, 120) : cur.lastStuck,
  }
  return { mastery: { ...m.mastery, [key]: next }, updatedAt: now }
}

/** 现在的掌握程度：掌握概率乘以记忆保持率。 */
export const level = (ms, now) => ms.p * recall(ms, now)

/**
 * 小理从第几级提示开始：越不会，提示越直接；连着问得越多，也越往下走一级。
 * 给刚好够你自己想出来的那一点帮助。
 */
export function startLevel(m, keys, askedThisTurn, now) {
  const seen = keys.map((k) => m.mastery[k]).filter(Boolean)
  const lv = seen.length ? Math.min(...seen.map((x) => level(x, now))) : 1
  const base = lv >= 0.5 ? 1 : 2
  return Math.min(4, base + askedThisTurn)
}

/** 薄弱点：按"讲错次数 + 求助次数 + 掌握低"排序。 */
export function weakPoints(m, lesson, now, n = 5) {
  const text = new Map(lesson.edges.map((e) => [e.id, e.text]))
  return Object.values(m.mastery)
    .map((ms) => ({ ms, edge: ms.key.slice(ms.key.indexOf(':') + 1) }))
    .filter(({ ms, edge }) => ms.key.startsWith(`${lesson.id}:`) && text.has(edge))
    .map(({ ms, edge }) => ({ edge, text: text.get(edge), level: level(ms, now), asked: ms.asked, wrong: ms.wrong, lastStuck: ms.lastStuck }))
    .filter((w) => w.level < 0.7 || w.wrong > 0)
    .sort((a, b) => a.level - b.level || b.wrong - a.wrong)
    .slice(0, n)
}

/** 什么时候该复习：保持率降到 0.7 时。返回毫秒时间戳。 */
export const dueAt = (ms) => ms.reviewedAt + -Math.log(0.7) * ms.stability * DAY
