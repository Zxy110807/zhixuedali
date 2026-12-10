import type { World } from './core';

/** 固体药品：type → { id: 进容器后的名字, per: 每份的物质的量 mol }。 */
export const SOLID_DEFS: Record<string, { id: string; per: number }>;
/** 导气管水平段的长度（世界单位）。 */
export const DELIVERY_LEN: number;

export function stepChemMetal(w: World, dt: number): void;
