export const OPT_RAIL_TOP: number;
export const OPT_AXIS: number;
export const OPT_RAIL_HALF: number;
export const OPT_SLOTS: number[];
export const OPT_F: number[];
export const OPT_H: number[];
export const OPT_SHARP_RANGE: number;
export const OPT_CLEAR: number;
export const OPT_MIN_U: number;
export const OPT_RAY_BOX: { x: number; y: number };
export const OPT_RAY_MAX: number;

/** 一段光线 [x1, y1, x2, y2]（cm，光具座局部坐标）；虚像的反向延长线多带一个 1。 */
export type RaySeg = [number, number, number, number, number?];

export function slotName(cm: number): string;
export function slotCm(slot: unknown): number | null;
export function stepOptics(w: import("./core").World, dt: number): void;
