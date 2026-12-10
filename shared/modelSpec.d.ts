export const KINDS: string[];
export type Param = { id: string; label: string; unit: string; min: number; max: number; step: number; value: number };
export type Derived = { id: string; label: string; unit: string; expr: string };
export type PlotView = { kind: 'plot'; title: string; note: string; xvar: string; xlabel: string; ylabel: string; xmin: number; xmax: number; ymin?: number; ymax?: number; curves: { label: string; y: string; color?: string }[]; marks: { x: string; y: string; label: string }[] };
export type BarsView = { kind: 'bars'; title: string; note: string; unit: string; bars: { label: string; value: string; color?: string }[] };
export type MotionView = { kind: 'motion'; title: string; note: string; tmax: string; trail: boolean; ground: boolean; xmin: number; xmax: number; ymin: number; ymax: number; bodies: { label: string; x: string; y: string; r: number; color?: string }[] };
export type SceneShape = { type: 'line' | 'circle' | 'rect' | 'arrow' | 'text'; x?: string; y?: string; x2?: string; y2?: string; r?: string; w?: string; h?: string; text?: string; color?: string; fill: boolean };
export type SceneView = { kind: 'scene'; title: string; note: string; xmin: number; xmax: number; ymin: number; ymax: number; shapes: SceneShape[] };
export type View = PlotView | BarsView | MotionView | SceneView;
export type ModelSpec = {
  title: string; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: '初中' | '高中'; kind: 'lab' | 'model'; concept: string; keywords: string[];
  params: Param[]; derived: Derived[]; readouts: string[]; views: View[];
  checks: { text: string; when: string }[];
  problem: { q: string; fields: { label: string; answer: string; unit: string }[]; hint: string; solution: string };
};
export function validateModel(raw: unknown): { ok: boolean; errors: string[]; spec: ModelSpec | null };
export function usedVars(src: string): string[];
