import type { Item, World } from './core';

export * from './solution';

/** 登记一种容器（烧杯、试管、锥形瓶……）和它的容量 mL。 */
export function registerVessel(type: string, cap: number): void;
export function isVessel(it: Item): boolean;

/** 滴管里可以装的试剂。 */
export const REAGENT_IDS: string[];
/** 滴定管里可以装的试剂。 */
export const BURETTE_REAGENTS: string[];

export const DROPPER_CAP: number;
export const DROPPER_RATE: number;
export const BURETTE_CAP: number;
export const BURETTE_RATE: number;
export const BURETTE_DROP: number;
/** 滴定管尖嘴相对铁架台原点的位置（夹在 clamp 卡位上）。 */
export const BURETTE_TIP: [number, number, number];
/** 试管架的四个卡位：[名字, x]；试管底部落在 RACK_Y 高度。 */
export const RACK_SLOTS: [string, number][];
export const RACK_Y: number;

/** 登记一种固体药品：id 是它进容器后的名字（容器 solid 里的键），per 是每份的物质的量 mol。 */
export function registerSolid(type: string, def: { id: string; per: number }): void;
/** 登记一种盐的溶解度（g / 100 g 水，随温度变化）。 */
export function registerSolubility(id: string, fn: (T: number) => number): void;
/** 饱和浓度 mol/L。 */
export function saturation(id: string, T: number): number;

/**
 * 登记一个慢反应。fn(s, ctx)：s 是容器的 state（用 solution.js 的 addMol / useSolid / gasOut / heat 等改它），
 * ctx = { w, it, T, V, h }（世界、容器、温度 ℃、体积 L、这一步的秒数）。
 */
export function registerReaction(fn: (s: Record<string, any>, ctx: { w: World; it: Item; T: number; V: number; h: number }) => void): void;

/** 推进 dt 秒（仿真时间）。 */
export function stepChem(w: World, dt: number): void;
