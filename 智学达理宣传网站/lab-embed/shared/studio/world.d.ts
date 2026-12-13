export * from './core';
import type { Lab, World } from './core';

/** 登记一步仿真（每组器材的仿真文件各自导出一个 stepXxx），指定它属于哪间实验室。 */
export function registerStep(lab: Lab, fn: (w: World, dt: number) => void): void;
/** 推进 dt 秒（仿真时间）。dt 不是正数时什么都不做。 */
export function stepWorld(w: World, dt: number): void;
