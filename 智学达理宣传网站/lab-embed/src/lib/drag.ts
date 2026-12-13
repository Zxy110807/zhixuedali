import type React from 'react';

/**
 * Starts a drag that follows window-level pointer events. It deliberately avoids
 * setPointerCapture so the synthetic events from the hand-gesture engine work too.
 */
export function startDrag(
  e: React.PointerEvent,
  move: (ev: PointerEvent) => void,
  up?: (ev: PointerEvent) => void,
  abort?: () => void,
) {
  e.preventDefault();
  e.stopPropagation();
  dragFrom(e.nativeEvent, move, up, abort);
}

/** 正在进行的拖拽，各自带着一个「不松手就收掉」的函数。 */
const live = new Set<() => void>();

/**
 * 结束所有正在进行的拖拽，不触发松手。
 * 自由实验室里第二根手指按到屏幕上（开始双指缩放）时用：拖着的器材回到原位，画面不再跟着转。
 */
export function cancelDrags() {
  for (const stop of [...live]) stop();
}

/**
 * Same as startDrag, but starts from a native event (used by the 3D stage).
 * abort：拖拽被取消（手指被系统收走，或被 cancelDrags 收掉）时调用，用来把东西放回原处；
 * 没给的话，pointercancel 仍按松手处理。
 */
export function dragFrom(start: PointerEvent, move: (ev: PointerEvent) => void, up?: (ev: PointerEvent) => void, abort?: () => void) {
  const onMove = (ev: PointerEvent) => move(ev);
  const finish = (ev: PointerEvent | null) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    live.delete(cancel);
    if (ev) up?.(ev);
    else abort?.();
  };
  const onUp = (ev: PointerEvent) => finish(ev);
  const onCancel = (ev: PointerEvent) => finish(abort ? null : ev);
  const cancel = () => finish(null);
  live.add(cancel);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  move(start);
}

/** Converts client coordinates to the SVG's viewBox coordinates. */
export function svgPoint(svg: SVGSVGElement | null, clientX: number, clientY: number) {
  if (!svg) return { x: 0, y: 0 };
  const m = svg.getScreenCTM();
  if (!m) return { x: 0, y: 0 };
  const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
  return { x: p.x, y: p.y };
}

/** 页面被整体转了 90°（手机不让转屏时的兜底）时，屏幕上的横竖和页面自己的横竖是错开的。 */
const pageRotated = () => document.documentElement.classList.contains('force-landscape');

/** 指针在元素里的位置（0..1）和元素自己的宽高；页面转了 90° 时按转回后的方向算。 */
export function localPoint(el: Element, clientX: number, clientY: number) {
  const r = el.getBoundingClientRect();
  if (!pageRotated()) return { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height, w: r.width, h: r.height };
  return { x: (clientY - r.top) / r.height, y: (r.right - clientX) / r.width, w: r.height, h: r.width };
}

/** 拖动时手指在屏幕上移动的量，换算成页面自己方向上的移动量。 */
export function localDelta(dx: number, dy: number) {
  return pageRotated() ? { x: dy, y: -dx } : { x: dx, y: dy };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const round = (v: number, d = 2) => {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
};
/** Formats a number for display, trimming trailing zeros. */
export const fmt = (v: number, d = 2) => {
  if (!Number.isFinite(v)) return '∞';
  return String(round(v, d));
};
