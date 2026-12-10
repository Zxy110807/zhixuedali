import type { Item, World } from './core';

/* 几何：器材外观和卡位共用这些数（世界单位，1 = 10 cm） */
export const STAND_HOOK: [number, number, number];
export const STAND_CLAMP: [number, number, number];
export const SCALE_HOOK_Y: number;
export const WEIGHT_BELOW_Y: number;
export const SCALE_TOP: number;
export const SCALE_BODY: [number, number];
export const SCALE_PTR0: number;
export const SCALE_PTR_SPAN: number;
export const BALL_R: number;

/* 单摆 */
export const PENDULUM_LENGTHS: number[];
export const PENDULUM_ANGLES: number[];
export const PENDULUM_PIVOT_Y: number;
export const PENDULUM_DAMPING: number;
export const PENDULUM_STEP: number;

/* 弹簧测力计 */
export const SCALE_K: number;
export const SCALE_F_MAX: number;
export const SCALE_X_MAX: number;
export const SCALE_FREQ: number;
export const SCALE_ZETA: number;
export const SCALE_STEP: number;

/* 钩码、小球 */
export const WEIGHT_MASSES: number[];
export const BALL_MASSES: number[];
export const BALL_RHO: Record<string, number>;
export const BALL_MAT_NAME: Record<string, string>;
export const BALL_CLAMP_H: number;
export const BALL_LIFT: number[];
export const RHO_WATER: number;

/** 单摆周期公式 T = 2π√(L/g)：L 用 cm，g 用 m/s²，返回 s。 */
export function pendulumPeriod(Lcm: number, g: number): number;
/** 挂在某件器材下面的钩码（直接挂着的在前，往下串着的排在后面）。 */
export function weightsBelow(w: World, id: number): Item[];
/** 挂在某件器材下面的钩码总质量（g）。 */
export function hangingMass(w: World, id: number): number;
/** 小球现在放在哪：台面 / 铁架台的夹子 / 容器里（in、in2 都算）。 */
export function ballMount(w: World, it: Item): 'table' | 'clamp' | 'cup';
/** 推进 dt 秒（仿真时间）。 */
export function stepMechanics(w: World, dt: number): void;
