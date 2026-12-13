import type { World } from './core';

/** 气球最多能吹到多少毫升。 */
export const BALLOON_MAX: number;
/** 生物实验室的滴管里可以装的试剂（器材外观上的按钮按这个顺序列）。 */
export const BIO_REAGENT_IDS: string[];

/** 推进 dt 秒（仿真时间）。 */
export function stepBioEnzyme(w: World, dt: number): void;
