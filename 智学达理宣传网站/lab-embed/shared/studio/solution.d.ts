import type { Item, World } from './core';

export const C_WATER: number;
export const H_NEUTRAL: number;
export const R_GAS: number;
/** 摩尔质量 g/mol。 */
export const M: Record<string, number>;
/** 固体的颜色（沉淀层、结晶用）。 */
export const SOLID_COLOR: Record<string, string>;
export const SOLUTE_NAME: Record<string, string>;
export const SOLID_NAME: Record<string, string>;
export const GAS_NAME: Record<string, string>;

/** 指示剂给溶液染上的颜色和深浅（没有指示剂或还没变色时返回 null）。 */
export function indicatorTint(s: Record<string, any>): { color: string; k: number } | null;
/** 一份空的溶液状态。cap 是容器容量 mL。 */
export function newSol(cap?: number): Record<string, any>;
/** 容器 state 里补上溶液字段（旧的、没有这些字段的 state 也能用）。返回容器的 state。 */
export function solOf(it: Item): Record<string, any>;
/** 容器里液体的体积（L）。 */
export function volL(s: Record<string, any>): number;
/** 某种溶解物种的物质的量（mol）。 */
export function mol(s: Record<string, any>, sp: string): number;
/** 某种固体的物质的量（mol）。 */
export function solid(s: Record<string, any>, id: string): number;
/** 某种气体的物质的量（mol）。 */
export function gas(s: Record<string, any>, id: string): number;
/** 容器里还能再装多少毫升液体。 */
export function room(s: Record<string, any>): number;

export function addMol(s: Record<string, any>, sp: string, n: number): void;
export function addSolid(s: Record<string, any>, id: string, n: number): void;
export function addGas(s: Record<string, any>, id: string, n: number): void;
/** 反应放出气体：进液面上方，同时记下冒泡量（外观用）。 */
export function gasOut(s: Record<string, any>, id: string, n: number, h: number): void;
/** 消耗掉一些溶解物种（不会减到负数），返回实际消耗的量。 */
export function useMol(s: Record<string, any>, sp: string, n: number): number;
/** 消耗掉一些固体，返回实际消耗的量。 */
export function useSolid(s: Record<string, any>, id: string, n: number): number;
/** 容器里所有东西的总质量 g（算热容用）。 */
export function massOf(s: Record<string, any>): number;
/** 给容器加热 Q 焦耳（放热反应为正）：温度按水的比热容算。 */
export function heat(s: Record<string, any>, J: number): void;
/** 酸碱中和：H+ + OH- → H2O，瞬时完成并放出中和热。返回中和掉的物质的量。 */
export function neutralize(s: Record<string, any>): number;
/** 由 H+、OH- 的量算 pH。 */
export function phOf(s: Record<string, any>): number;
/** 溶液的颜色（#rrggbb）。 */
export function liquidColor(s: Record<string, any>): string;
/** 浑浊程度 0~1。 */
export function turbidity(s: Record<string, any>): number;
/** 算好 pH、颜色、浑浊度（每一步最后调用）。 */
export function updateLook(s: Record<string, any>): void;
/** 溶解的物种列表 [[中文名, mol], ...]，多的在前。 */
export function soluteList(s: Record<string, any>): [string, number][];
export function solidList(s: Record<string, any>): [string, number][];
export function gasList(s: Record<string, any>): [string, number][];

/** 登记一种试剂。def：{ name, perMl: { 物种: mol }, indicator?, density? }。 */
export function registerReagent(id: string, def: { name: string; perMl: Record<string, number>; indicator?: string; density?: number }): void;
export const REAGENTS: Record<string, { name: string; perMl: Record<string, number>; indicator?: string; density?: number }>;
export function reagentName(id: string): string;
/** 往容器里加 v 毫升试剂。 */
export function addReagent(s: Record<string, any>, id: string, v: number): void;
/** 从 src 倒 v 毫升到 dst：水和溶解物按比例过去，固体留在原处。返回实际倒过去的毫升数。 */
export function transfer(dst: Record<string, any>, src: Record<string, any>, v: number): number;

/** 登记某个卡位相对宿主的水平偏移 [dx, dz]（器材外观里的卡位坐标要和这里一致）。 */
export function registerSlotOffset(hostType: string, slot: string, xz: [number, number]): void;
/** 这件器材在台面上的水平位置 [x, z]（挂在别的器材上时跟着宿主走）。 */
export function posOf(w: World, it: Item): [number, number];
/** 速率常数随温度变化：k25 是 25 ℃ 时的值，Ea 是活化能 J/mol。 */
export function kT(k25: number, Ea: number, T: number): number;
