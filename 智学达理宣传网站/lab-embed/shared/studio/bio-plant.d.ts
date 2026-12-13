import type { Item, World } from './core';

export function stepBioPlant(w: World, dt: number): void;

// 培养皿
export const PETRI_CAP: number;
/** 水膜至少这么厚（g），种子才吸得到水。 */
export const SEED_WET: number;
/** 水超过这么多（g）就把种子淹没了，缺氧。 */
export const SEED_FLOOD: number;
export function dishCount(w: World, it: Item): { seeds: number; sprouted: number };

// 种子
export const T_MIN: number;
export const T_OPT: number;
export const T_MAX: number;
export const IMBIBE_HOURS: number;
/** 各阶段开始时的发育时数：胚根 24 h → 胚轴 48 h → 子叶展开 72 h → 真叶 96 h。 */
export const STAGE_HOURS: number[];
export const SEED_STAGES: string[];
export function tempFactor(T: number): number;
/** 种子现在的处境：'ok' | 'out' | 'dry' | 'flood' | 'dead'。 */
export function seedStatus(w: World, it: Item): 'ok' | 'out' | 'dry' | 'flood' | 'dead';
/** 种子外观用的连续量：swell 膨胀、root / shoot 胚根和胚轴长度 cm、lift 子叶被顶起、open 子叶张开、leaf 真叶（0~1）。 */
export function seedLook(s: Record<string, any>): { swell: number; root: number; shoot: number; lift: number; open: number; leaf: number };

// 光合作用
export const R_MAX: number;
export const R_RESP: number;
export const K_CO2: number;
export const C_AIR: number;
export const LAMP_REACH: number;
export const LAMP_POWER: number[];
/** 金鱼藻插在烧杯的 plant 卡位上：[dx, dz]。 */
export const PLANT_SLOT_XZ: [number, number];
/** 金鱼藻茎的高度（世界单位）。 */
export const ELODEA_H: number;
/** 烧杯里的水面高度（相对烧杯底，世界单位）。 */
export function beakerSurface(water: number): number;
/** 自然光：6 点日出、18 点日落，正午最强，夜里为 0。 */
export function sunLight(hour: number): number;
/** 附近所有开着的台灯照到 (x, z) 的光。 */
export function lampLight(w: World, x: number, z: number): number;
/** 照到这件器材上的总光照（自然光 + 台灯）。 */
export function lightAt(w: World, it: Item): number;
export function lightFactor(L: number): number;
export function photoTemp(T: number): number;
export function respFactor(T: number): number;
/** 水里金鱼藻能利用的 CO₂ 浓度 mol/L。 */
export function co2Level(s: Record<string, any>): number;
