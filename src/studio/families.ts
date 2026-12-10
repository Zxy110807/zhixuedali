/**
 * 各组器材和仿真的加载清单。每一项按需加载：某一组没写完或加载失败，其它组照常。
 * 顺序就是登记顺序：同一间实验室里，后登记的同名器材会覆盖先登记的；仿真的执行顺序也按这个来。
 */
import { stepChem } from '../../shared/studio/chem';
import type { World } from '../../shared/studio/world';
import type { ItemDef } from './types';
import type { Lab } from './items';

export type Family = { lab: Lab; step?: (w: World, dt: number) => void; items: ItemDef[] };

/** 借用物理实验室的器材时，换成这间实验室的分类。 */
const inCat = (cat: string) => (d: ItemDef): ItemDef => ({ ...d, cat });

export const FAMILIES: (() => Promise<Family>)[] = [
  // ---- 物理 ----
  () => import('./items/thermal').then((m) => ({ lab: 'physics', items: m.thermalItems })),
  () => import('./items/thermal2').then((m) => ({ lab: 'physics', items: m.thermal2Items })),
  () => import('../../shared/studio/mechanics').then((s) => import('./items/mechanics').then((m) => ({ lab: 'physics', step: s.stepMechanics, items: m.mechanicsItems }))),
  () => import('../../shared/studio/mechanics2').then((s) => import('./items/mechanics2').then((m) => ({ lab: 'physics', step: s.stepMechanics2, items: m.mechanics2Items }))),
  () => import('../../shared/studio/circuit').then((s) => import('./items/electric').then((m) => ({ lab: 'physics', step: s.stepCircuit, items: m.electricItems }))),
  () => import('../../shared/studio/optics').then((s) => import('./items/optics').then((m) => ({ lab: 'physics', step: s.stepOptics, items: m.opticsItems }))),
  // ---- 化学 ----
  () => import('./items/thermal').then((m) => ({ lab: 'chemistry', items: [inCat('apparatus')(m.burner), inCat('measure')(m.thermometer)] })),
  () => import('./items/thermal2').then((m) => ({ lab: 'chemistry', items: [inCat('apparatus')(m.cylinder)] })),
  () => import('./items/chem').then((m) => ({ lab: 'chemistry', step: stepChem, items: m.chemItems })),
  () => import('../../shared/studio/chem-metal').then((s) => import('./items/chem-metal').then((m) => ({ lab: 'chemistry', step: s.stepChemMetal, items: m.chemMetalItems }))),
  // ---- 生物 ----
  () => import('./items/thermal').then((m) => ({ lab: 'biology', items: [inCat('apparatus')(m.burner), inCat('measure')(m.thermometer)] })),
  () => import('./items/chem').then((m) => ({ lab: 'biology', step: stepChem, items: [m.beaker, m.tube, m.rack] })),
  () => import('../../shared/studio/bio-microscope').then((s) => import('./items/bio-microscope').then((m) => ({ lab: 'biology', step: s.stepBioMicroscope, items: m.bioMicroscopeItems }))),
  () => import('../../shared/studio/bio-enzyme').then((s) => import('./items/bio-enzyme').then((m) => ({ lab: 'biology', step: s.stepBioEnzyme, items: m.bioEnzymeItems }))),
  () => import('../../shared/studio/bio-plant').then((s) => import('./items/bio-plant').then((m) => ({ lab: 'biology', step: s.stepBioPlant, items: m.bioPlantItems }))),
];
