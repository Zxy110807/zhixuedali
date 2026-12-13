/** Types and calls for 小理老师: solving with hints, notes, and the knowledge outline. Mirrors server/brain/tutor.js. */
import { api, stream } from './api';
import type { FnSpec, PathSpec } from '../../shared/sceneMath';

export const HINT_LABEL: Record<1 | 2 | 3 | 4, string> = { 1: '反问', 2: '指路', 3: '打比方', 4: '关键一步' };

export type Kind = 'bars' | 'plot' | 'reaction' | 'motion' | 'forces' | 'rays' | 'geometry';

export type Bar = { label: string; v: number; color: string };
export type Curve = { label: string; color: string; fn: FnSpec; clip?: boolean };
export type Species = { c: number; m: [string, number][]; label: string };
export type Body = { label: string; color: string; r?: number; path: PathSpec };

export type Spec = {
  // bars
  unit?: string; max?: number; bars?: Bar[];
  // plot
  x?: [number, number, string]; y?: [number, number, string]; curves?: Curve[];
  vlines?: [number, string][]; hlines?: [number, string][]; marks?: [number, number, string][];
  shade?: { c: number; x0: number; x1: number }[]; note?: string; legend?: 'left' | 'bottom-right' | 'top-right' | 'mid';
  // reaction
  left?: Species[] | [number, number][]; right?: Species[] | [number, number][];
  // motion
  world?: [number, number]; T?: number; strobe?: number; ground?: boolean; decompose?: boolean; field?: boolean;
  bodies?: Body[]; measure?: { a: number; b: number; label: string };
  // forces / rays
  type?: 'incline' | 'float' | 'lever' | 'pyth' | 'unit' | 'seq' | 'cross';
  angle?: number; mass?: number; mu?: number; g?: number;
  rho_obj?: number; rho_liq?: number; color?: string; name?: string;
  f?: number; u?: number; h?: number;
  // geometry
  angles?: number[]; show?: ('sin' | 'cos' | 'tan')[]; a?: number; b?: number; a1?: number; d?: number; n?: number; mode?: 'steps' | 'pairs'; p1?: string; p2?: string;
};

export type Scene = { id: string; kind: Kind; title: string; prompt: string; takeaway: string; edges: string[]; spec: Spec };
export type SceneRef = { id: string; title: string; kind: Kind };

export type TTurn = { n: number; who: 'user' | 'xiaoli'; text: string; at: number; hintLevel?: 1 | 2 | 3 | 4; edges?: string[]; scene?: string };
export type TWeak = { edge: string; title: string; level: number; asked: number; wrong: number };
export type Notes = {
  got: { edge: string; line: string }[]; todo: { edge: string; line: string }[]; traps: string[]; next: string; at: number; problem: string | null;
};
export type TutorData = {
  lessonId: string; title: string; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: string; tool: string; ai: boolean;
  problem: string | null; turns: TTurn[]; notes: Notes | null; weak: TWeak[]; scenes: SceneRef[];
  gotCount: number; coreCount: number; starters: string[];
};
export type OutlineItem = {
  edge: string; level: 'core' | 'minor'; title: string; rel: string; status: 'got' | 'shown' | 'stuck' | 'new';
  mastery: number | null; due: boolean; text: string | null; traps: string[]; scenes: { id: string; title: string }[];
};
export type Outline = { lessonId: string; title: string; summary: string | null; items: OutlineItem[]; tool: string; toolId: string };

export type TutorEvent =
  | { type: 'user_turn'; turn: TTurn }
  | { type: 'start'; n: number; hintLevel: 1 | 2 | 3 | 4 }
  | { type: 'delta'; text: string }
  | { type: 'end'; turn: TTurn }
  | { type: 'scene'; scene: Scene }
  | { type: 'weak'; weak: TWeak[]; got: number }
  | { type: 'notes'; notes: Notes }
  | { type: 'error'; message: string; rollback?: number }
  | { type: 'done' };

type On = (e: TutorEvent) => void;
export const tutor = {
  view: (id: string) => api<TutorData>(`/tutor/${id}`),
  outline: (id: string) => api<Outline>(`/tutor/${id}/outline`),
  scene: (id: string, sid: string) => api<Scene>(`/tutor/${id}/scenes/${sid}`),
  reset: (id: string) => api(`/tutor/${id}`, { method: 'DELETE' }),
  route: (text: string) => api<{ lessonId: string | null; title: string | null }>('/tutor/route', { body: { text } }),
  ocr: (files: string[]) => api<{ text: string }>('/tutor/ocr', { body: { files } }),
  start: (id: string, text: string, on: On) => stream<TutorEvent>(`/tutor/${id}/start`, { text }, on),
  say: (id: string, text: string, on: On) => stream<TutorEvent>(`/tutor/${id}/say`, { text }, on),
  notes: (id: string, on: On) => stream<TutorEvent>(`/tutor/${id}/notes`, {}, on),
};
