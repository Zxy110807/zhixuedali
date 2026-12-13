/** 小理老师和学生一起建的互动模型。和 server/brain/models.js 对应。 */
import { api, stream } from './api';
import type { ModelSpec } from '../../shared/modelSpec';

export type { ModelSpec };
export type ModelTurn = { who: 'user' | 'xiaoli'; text: string; at: number };
export type ModelData = {
  id: string; status: 'building' | 'ready' | 'failed'; question: string; published: boolean; mine: boolean; createdAt: number;
  explain: string; spec: ModelSpec | null; error: string | null; chat: ModelTurn[]; solved: boolean; lessonId: string | null;
  progress: { key: string; text: string; at: number }[];
};
export type ModelRow = { id: string; status: string; question: string; published: boolean; title: string | null; updatedAt: number };
export type PublishedRow = { id: string; kind: 'lab' | 'model'; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: string; title: string; concept: string; keywords: string[]; ai: true };

export type BuildEvent =
  | { type: 'created'; id: string }
  | { type: 'step'; key: string; text: string }
  | { type: 'explain_start' }
  | { type: 'explain_delta'; text: string }
  | { type: 'model'; spec: ModelSpec }
  | { type: 'failed'; message: string; detail?: string[] }
  | { type: 'error'; message: string }
  | { type: 'done' };
export type ChatEvent =
  | { type: 'user_turn'; turn: ModelTurn }
  | { type: 'start' }
  | { type: 'delta'; text: string }
  | { type: 'end'; turn: ModelTurn }
  | { type: 'error'; message: string }
  | { type: 'done' };

export const models = {
  list: () => api<{ mine: ModelRow[]; published: PublishedRow[] }>('/models'),
  published: () => api<{ models: PublishedRow[] }>('/models/published'),
  get: (id: string) => api<ModelData>(`/models/${id}`),
  remove: (id: string) => api(`/models/${id}`, { method: 'DELETE' }),
  build: (text: string, on: (e: BuildEvent) => void, signal?: AbortSignal) => stream<BuildEvent>('/models', { text }, on, signal),
  /** history 只在用别人加入目录的模型时带上：这种对话不存在服务端。 */
  chat: (id: string, text: string, values: Record<string, number>, done: number[], on: (e: ChatEvent) => void, history?: ModelTurn[]) =>
    stream<ChatEvent>(`/models/${id}/chat`, { text, values, done, history }, on),
  check: (id: string, answers: string[]) => api<{ ok: boolean[]; all: boolean; solution: string | null }>(`/models/${id}/check`, { body: { answers } }),
  publish: (id: string, on: boolean) => api<{ published: boolean; kind: 'lab' | 'model' }>(`/models/${id}/publish`, { body: { on } }),
};
