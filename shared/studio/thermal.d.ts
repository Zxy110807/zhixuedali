export const C_WATER: number;
export const C_ICE: number;
export const C_MAT: Record<string, number>;
export const MAT_NAME: Record<string, string>;
export const L_VAP: number;
export const L_FUS: number;
export const BURNER_W: number;
export const BURNER_EFF: number;
export const CONTAINER_CAP: Record<string, number>;

export function boilPoint(pKPa: number): number;
export function stepThermal(w: import('./core').World, dt: number): void;
export function equilibrium(m1: number, c1: number, T1: number, m2: number, c2: number, T2: number): number;

/** 往容器里加水（g），不会超过这个容器的上限。返回实际加进去的质量。 */
export function addWater(it: import('./core').Item, grams: number): number;
/** 从容器里倒掉一些水（g）。返回实际倒掉的质量。 */
export function pourWater(it: import('./core').Item, grams: number): number;
/** 倒空容器：水、容器里自己结的冰一起倒掉。 */
export function emptyContainer(it: import('./core').Item): void;
/** 重新冻一块冰：恢复成没融化的初始状态（−5 ℃）。不写质量就是初始的 50 g。 */
export function refreezeIce(it: import('./core').Item, m?: number): void;
