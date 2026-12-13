export const CART_THETAS: number[];
export const CART_MUS: number[];
export const CART_MASSES: number[];
export const CART_LEN: number;
export const CART_DEFAULTS: { theta: number; mu: number; m: number };

export const BALANCE_ARM: number;
export const BALANCE_PIVOT_Y: number;
export const BALANCE_HANG: number;
export const BALANCE_MAX_TILT: number;
export const BALANCE_OMEGA: number;
export const BALANCE_ZETA: number;
export const BALANCE_SETTLE: number;
export const BALANCE_ACCEPTS: string[];

/** 斜面上的加速度 a = g·(sin θ − μ·cos θ)（m/s²），θ 用度。 */
export function cartAccel(g: number, thetaDeg: number, mu: number): number;
/** 天平的平衡角（弧度，正值表示左端下沉）。 */
export function balanceTarget(mL: number, mR: number): number;
/** 天平托盘（卡位）相对器材原点的坐标。 */
export function balanceSlot(side: 'left' | 'right', tilt: number): [number, number, number];
export function stepMechanics2(w: import('./core').World, dt: number): void;
