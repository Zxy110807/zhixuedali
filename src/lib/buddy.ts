/** Types and calls for the learning-buddy feature (小问 + 小理老师). Mirrors server/brain/engine.js. */
import { api, stream } from './api';

export type BeliefState = 'right' | 'wrong' | 'vague';
export type BeliefView = { edge: string; state: BeliefState; recall: number; fading: boolean; label: string };

export type Turn = {
  n: number; who: 'user' | 'xiaowen'; text: string; at: number;
  mood?: 'idle' | 'listening' | 'thinking' | 'curious' | 'confused' | 'aha' | 'happy' | 'sleepy';
  action?: string; edges?: string[];
};
export type QuizResult = {
  item: string; q: string; type: 'choice' | 'judge' | 'short'; options: string[]; answer: string; correct: boolean;
  outcome: 'correct' | 'misconception' | 'unsure' | 'dont_know'; rightAnswer: string; explain: string; because: string;
  quotes: { turn: number; text: string }[];
};
export type QuizRecord = { at: number; score: number; results: QuizResult[] };

export type StudyData = {
  lessonId: string; title: string; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: string; tool: string; ai: boolean;
  nodes: { id: string; label: string; kind: string; level: 'core' | 'minor' }[];
  edges: { id: string; from: string; to: string; rel: string; level: 'core' | 'minor' }[];
  brain: BeliefView[]; turns: Turn[]; quizzes: QuizRecord[]; progress: number; sleeps: number;
};
export type LessonRow = {
  id: string; title: string; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: string;
  started: boolean; progress: number; quizBest: number | null; due: boolean;
};

export type BuddyEvent =
  | { type: 'user_turn'; turn: Turn }
  | { type: 'start'; who: 'xiaowen'; n: number; mood?: Turn['mood'] }
  | { type: 'delta'; text: string }
  | { type: 'end'; turn: Turn }
  | { type: 'brain'; brain: BeliefView[]; changed: { edge: string; from: BeliefState | null; to: BeliefState }[]; progress: number }
  | { type: 'error'; message: string; rollback?: number }
  | { type: 'done' };

export const buddy = {
  list: () => api<{ lessons: LessonRow[]; ai: boolean }>('/buddy'),
  study: (id: string) => api<StudyData>(`/buddy/${id}`),
  reset: (id: string) => api(`/buddy/${id}`, { method: 'DELETE' }),
  open: (id: string, on: (e: BuddyEvent) => void) => stream<BuddyEvent>(`/buddy/${id}/open`, {}, on),
  teach: (id: string, text: string, on: (e: BuddyEvent) => void) => stream<BuddyEvent>(`/buddy/${id}/teach`, { text }, on),
  quiz: (id: string, on: (e: BuddyEvent) => void) => stream<BuddyEvent>(`/buddy/${id}/quiz`, {}, on),
  sleep: (id: string, on: (e: BuddyEvent) => void) => stream<BuddyEvent>(`/buddy/${id}/sleep`, {}, on),
};
