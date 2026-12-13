/**
 * 器材登记表：每件器材一个 ItemDef，按类别摆上器材架。
 * 三间实验室（物理 / 化学 / 生物）各有自己的器材表和分类；各组器材放在各自的文件里，
 * 由页面按需加载后用 registerItems(lab, defs) 登记进来——某一组没写完或加载失败，不影响其它组。
 * 这里不 import 任何器材文件：状态仓库要读这张表，器材文件又要用仓库里的 mutate，
 * 两边互相 import 会在热更新时出环。
 */
import type { ItemDef } from '../types';

export type Lab = 'physics' | 'chemistry' | 'biology';
export const LABS: Lab[] = ['physics', 'chemistry', 'biology'];

/** 每间实验室的器材架分类。 */
export const CATS_BY_LAB: Record<Lab, { id: string; name: string }[]> = {
  physics: [
    { id: 'measure', name: '测量' },
    { id: 'mech', name: '力学' },
    { id: 'thermal', name: '热学' },
    { id: 'elec', name: '电学' },
    { id: 'opt', name: '光学' },
  ],
  chemistry: [
    { id: 'apparatus', name: '仪器' },
    { id: 'reagent', name: '试剂' },
    { id: 'measure', name: '测量' },
  ],
  biology: [
    { id: 'apparatus', name: '仪器' },
    { id: 'material', name: '材料' },
    { id: 'measure', name: '测量' },
  ],
};

const BY_LAB: Record<Lab, Record<string, ItemDef>> = { physics: {}, chemistry: {}, biology: {} };

/** 当前实验室的器材表，按 type 索引。切换实验室时内容整体换掉，对象本身不变（大家拿到的都是同一个对象）。 */
export const DEFS: Record<string, ItemDef> = {};
/** 当前实验室的器材架分类。 */
export let CATS: { id: string; name: string }[] = CATS_BY_LAB.physics;
export const CAT_NAME: Record<string, string> = {};

/** 某一间实验室的器材表（不切换当前实验室就能看）。小理老师用它整理器材清单。 */
export const defsOf = (lab: Lab): Record<string, ItemDef> => BY_LAB[lab];

/** 把一组器材登记进某间实验室。同名的会覆盖。 */
export function registerItems(lab: Lab, defs: ItemDef[]) {
  for (const d of defs) BY_LAB[lab][d.type] = d;
}

/** 切换当前实验室的器材表（状态仓库在换台面时调用）。 */
export function useLab(lab: Lab) {
  for (const k of Object.keys(DEFS)) delete DEFS[k];
  Object.assign(DEFS, BY_LAB[lab]);
  CATS = CATS_BY_LAB[lab];
  for (const k of Object.keys(CAT_NAME)) delete CAT_NAME[k];
  for (const c of CATS) CAT_NAME[c.id] = c.name;
}

useLab('physics');
