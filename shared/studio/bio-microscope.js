/**
 * 自由实验室 · 显微镜与标本仿真。
 * 纯函数，不依赖浏览器：每一步直接改 it.state。没有任何随时间累积的量，所以 dt 多大都稳定。
 *
 * 显微镜的 state：
 *   mag       总放大倍数：100（目镜 10× · 物镜 10×）或 400（目镜 10× · 物镜 40×）
 *   focus     对焦 0~1，0.5 最清晰
 *   light     反光镜：0 弱 / 0.5 中 / 1 强
 *   specimen  载物台上那片载玻片的标本；没有载玻片时是空串
 *   stained   载玻片有没有用碘液染过色
 *   sharpness 清晰度 0~1，由对焦误差算出
 *   bright    视野亮度 0~1，由环境时间和反光镜算出：夜里没有自然光，全靠反光镜把顶灯的光送进镜头
 * 载玻片的 state：{ specimen, stained, covered }
 * 卡位：显微镜的 'stage'（载物台）只收载玻片。
 */
import { childrenOf, clamp, fin } from './core.js'

export const EYEPIECE = 10 // 目镜放大倍数
/** 总放大倍数 → 物镜放大倍数。 */
export const OBJECTIVES = { 100: 10, 400: 40 }
export const MAGS = [100, 400]
export const STAGE_SLOT = 'stage'

export const SPECIMEN_IDS = ['onion', 'cheek', 'leaf', 'yeast', 'blood', 'elodea']
export const SPECIMEN_NAME = {
  onion: '洋葱鳞片叶表皮',
  cheek: '人的口腔上皮细胞',
  leaf: '叶片横切',
  yeast: '酵母菌',
  blood: '血细胞涂片',
  elodea: '金鱼藻叶片细胞',
}
export const DEFAULT_SPECIMEN = 'onion'

const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)
/** 是不是登记过的标本（坏数据、'__proto__' 之类的都算不是）。 */
export const isSpecimen = (id) => has(SPECIMEN_NAME, id)
/** 标本的中文名；不认识的标本返回「没有标本」。 */
export const specimenName = (id) => (isSpecimen(id) ? SPECIMEN_NAME[id] : '没有标本')

/** state 坏了（没有、或者不是对象）就换一个空的。 */
const stateOf = (it) => (it.state && typeof it.state === 'object' ? it.state : (it.state = {}))

/** 自然光（0~1）：6 点日出、18 点日落，夜里是 0，正午最亮。 */
export function daylight(hour) {
  const h = ((fin(hour, 12) % 24) + 24) % 24
  return clamp(Math.sin(((h - 6) / 12) * Math.PI), 0, 1)
}

/** 反光镜能把多少光送进视野：弱 0.2 / 中 0.6 / 强 1。 */
export function mirrorGain(light) {
  return 0.2 + 0.8 * clamp(fin(light, 0.5), 0, 1)
}

/**
 * 视野亮度（0~1）：反光镜反射的光 = 窗外的自然光 + 实验室顶灯。
 * 白天自然光占大头；夜里自然光为 0，只剩顶灯，所以夜里更要靠反光镜。
 */
export function fieldBrightness(hour, light) {
  const day = daylight(hour)
  const lamp = 0.55 * (1 - 0.5 * day) // 顶灯白天被天光盖过，夜里是唯一的光源
  return clamp(mirrorGain(light) * (0.92 * day + lamp), 0, 1)
}

/** 对焦 → 清晰度（0~1）：focus = 0.5 时最清晰，偏得越多越模糊。 */
export function sharpnessOf(focus) {
  const err = Math.abs(clamp(fin(focus, 0.5), 0, 1) - 0.5) * 2 // 0（正焦）~ 1（偏到底）
  return clamp(1 - Math.pow(err, 1.6), 0, 1)
}

/** 载物台上那片载玻片（没有就返回 null）。 */
export function slideOn(w, it) {
  for (const c of childrenOf(w, it.id)) if (c.type === 'slide' && c.host && c.host.slot === STAGE_SLOT) return c
  return null
}

/* ------------------------------------------------------------------ 操作（器材上的按钮用） */

/** 换物镜：低倍 100× 或高倍 400×。 */
export function setMag(it, mag) {
  stateOf(it).mag = mag === 400 ? 400 : 100
}

/** 转动准焦螺旋：镜筒升到哪（0~1），清晰度马上跟着变。 */
export function setFocus(it, focus) {
  const s = stateOf(it)
  s.focus = Math.round(clamp(fin(focus, 0.5), 0, 1) * 100) / 100
  s.sharpness = sharpnessOf(s.focus)
}

/** 调反光镜（0 弱 / 0.5 中 / 1 强）：亮度按现在的时间马上重算。 */
export function setLight(w, it, light) {
  const s = stateOf(it)
  s.light = clamp(fin(light, 0.5), 0, 1)
  s.bright = fieldBrightness(w && w.env ? w.env.hour : 12, s.light)
}

/** 换载玻片上的标本。 */
export function setSpecimen(it, id) {
  stateOf(it).specimen = isSpecimen(id) ? id : DEFAULT_SPECIMEN
}

/** 滴加碘液染色。 */
export function stain(it) {
  stateOf(it).stained = true
}

/** 盖上（或揭下）盖玻片。 */
export function setCovered(it, on) {
  stateOf(it).covered = !!on
}

/* ------------------------------------------------------------------ 每一步 */

/** 推进 dt 秒（仿真时间）。 */
export function stepBioMicroscope(w, dt) {
  if (!w || !Array.isArray(w.items) || !(dt > 0) || !Number.isFinite(dt)) return
  const hour = w.env && typeof w.env === 'object' ? w.env.hour : 12
  // 先把载玻片收拾干净，显微镜才读得到对的标本
  for (const it of w.items) {
    if (!it || it.type !== 'slide') continue
    const s = stateOf(it)
    if (!isSpecimen(s.specimen)) s.specimen = DEFAULT_SPECIMEN
    s.stained = !!s.stained
    s.covered = !!s.covered
  }
  for (const it of w.items) {
    if (!it || it.type !== 'microscope') continue
    const s = stateOf(it)
    const slide = slideOn(w, it)
    s.mag = s.mag === 400 ? 400 : 100
    s.focus = clamp(fin(s.focus, 0.5), 0, 1)
    s.light = clamp(fin(s.light, 0.5), 0, 1)
    s.specimen = slide ? slide.state.specimen : ''
    s.stained = slide ? !!slide.state.stained : false
    s.sharpness = sharpnessOf(s.focus)
    s.bright = fieldBrightness(hour, s.light)
  }
}
