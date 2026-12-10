import type { Item, World } from './core';

/** 目镜放大倍数。 */
export const EYEPIECE: number;
/** 总放大倍数 → 物镜放大倍数。 */
export const OBJECTIVES: Record<number, number>;
/** 能选的放大倍数：100、400。 */
export const MAGS: number[];
/** 显微镜上放载玻片的卡位名。 */
export const STAGE_SLOT: string;

export const SPECIMEN_IDS: string[];
export const SPECIMEN_NAME: Record<string, string>;
export const DEFAULT_SPECIMEN: string;

/** 是不是登记过的标本。 */
export function isSpecimen(id: unknown): boolean;
/** 标本的中文名；不认识的标本返回「没有标本」。 */
export function specimenName(id: unknown): string;

/** 自然光（0~1）：6 点日出、18 点日落，夜里是 0。 */
export function daylight(hour: unknown): number;
/** 反光镜能把多少光送进视野（0.2 弱 / 0.6 中 / 1 强）。 */
export function mirrorGain(light: unknown): number;
/** 视野亮度（0~1）：自然光 + 顶灯，都要靠反光镜。 */
export function fieldBrightness(hour: unknown, light: unknown): number;
/** 对焦（0~1，0.5 最清晰）→ 清晰度（0~1）。 */
export function sharpnessOf(focus: unknown): number;

/** 载物台上那片载玻片（没有就返回 null）。 */
export function slideOn(w: World, it: Item): Item | null;

export function setMag(it: Item, mag: unknown): void;
export function setFocus(it: Item, focus: unknown): void;
export function setLight(w: World, it: Item, light: unknown): void;
export function setSpecimen(it: Item, id: unknown): void;
export function stain(it: Item): void;
export function setCovered(it: Item, on: unknown): void;

/** 推进 dt 秒（仿真时间）。 */
export function stepBioMicroscope(w: World, dt: number): void;
