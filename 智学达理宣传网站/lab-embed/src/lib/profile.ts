/** 个人主页的数据类型和接口。镜像 server/profile.js。 */
import { api, deviceId } from './api';
import type { Grade, Subject } from './catalog';

export type Tier = 'weak' | 'normal' | 'strong';
export type BeliefState = 'right' | 'wrong' | 'vague';
export type StepType = 'judge' | 'choice' | 'fill' | 'numeric' | 'order' | 'reason';

export type Point = {
  key: string;
  lessonId: string;
  lesson: string;
  subject: Subject;
  grade: Grade;
  kind: 'lab' | 'model';
  path: string;
  edge: string;
  text: string;
  tier: Tier;
  reasons: string[];
  due: boolean;
  /** 小理老师记的掌握度，0-1 */
  p: number;
  asked: number;
  wrong: number;
  belief: BeliefState | null;
  /** 小问还记着的错误理解 */
  wrongText: string | null;
  /** 上次求助小理老师时卡在哪 */
  stuck: string | null;
  practice: { passed: boolean; verified: boolean };
};

export type SubjectStat = { subject: Subject; name: string; strong: number; normal: number; weak: number; total: number; mastery: number };

export type ProfileStats = { points: number; strong: number; normal: number; weak: number; due: number; passed: number; verified: number; lessons: number };

export type ProfileData = { stats: ProfileStats; subjects: SubjectStat[]; points: Point[]; avatar: { updatedAt: number } | null };

/** 配套的模型或实验：path 是页面路径，text 是怎么用它验证这道题。 */
export type ModelTip = { path: string; text: string };

export type Answered = {
  value: string;
  correct: boolean;
  tries: number;
  at: number;
  feedback?: string;
  gradedBy?: 'ai' | 'rule' | 'self';
};

export type Step = {
  id: string;
  type: StepType;
  /** 1 辨析 → 5 说理；课程自带的旧题没有这个 */
  level: number | null;
  goal: string;
  q: string;
  options: string[];
  /** 填空题有几个空 */
  blanks: number;
  /** 计算题的单位 */
  unit: string;
  hints: string[];
  model: ModelTip | null;
  source: string;
  answered: Answered | null;
  /** 说理题试满三次后，参考答案才发过来 */
  answer?: string;
  explain?: string;
};

/** 强项拓展里的挑战题：带答案，学生自己对照。 */
export type Exercise = {
  id: string;
  type: StepType;
  q: string;
  options: string[];
  blanks: number;
  unit: string;
  hints: string[];
  model: ModelTip | null;
  source: string;
  answer: string;
  explain: string;
};

export type ExtensionItem = {
  id: string;
  title: string;
  grade: Grade;
  chapter: string;
  kind: 'lab' | 'model';
  path: string;
  /** 和这条强项的关系 */
  why: string;
  /** 延伸知识点 */
  points: { title: string; text: string }[];
  model: ModelTip;
  exercises: Exercise[];
};
export type Extension = { curated: boolean; items: ExtensionItem[] };

export type PointDetail = { point: Point; banked: boolean; steps: Step[]; passed: boolean; verified: boolean; extension: Extension | null };

export type AnswerResult = {
  correct: boolean;
  answer: string;
  explain: string;
  feedback: string;
  gradedBy: 'ai' | 'rule' | 'self' | null;
  /** offline：没连模型；quota：今天的次数用完；error：模型没判成 */
  note: 'offline' | 'quota' | 'error' | null;
  canSelfCheck: boolean;
  passed: boolean;
  steps: Step[];
};

export type PlanQuestion = {
  q: string;
  type: StepType;
  level?: number | null;
  goal?: string;
  options: string[];
  blanks?: number;
  unit?: string;
  hints?: string[];
  model?: ModelTip | null;
  source?: string;
};
export type PlanDetail = {
  lessonId?: string;
  edge?: string;
  tier?: Tier;
  path?: string;
  review?: boolean;
  banked?: boolean;
  questions?: PlanQuestion[];
  answers?: string[];
  explains?: string[];
  note?: string;
};

export type PlanItem = { id: number; source: 'tutor' | 'user'; title: string; detail: PlanDetail; day: number | null; createdAt: number };

export const TIER_NAME: Record<Tier, string> = { weak: '薄弱项', normal: '一般项', strong: '强项' };

export const profileApi = {
  get: () => api<ProfileData>('/profile'),
  point: (lessonId: string, edge: string) => api<PointDetail>(`/profile/points/${lessonId}/${edge}`),
  answer: (lessonId: string, edge: string, stepId: string, value: string) =>
    api<AnswerResult>(`/profile/points/${lessonId}/${edge}/answer`, { body: { stepId, value } }),
  /** 说理题试满三次后，对照参考答案自己确认 */
  self: (lessonId: string, edge: string, stepId: string) =>
    api<AnswerResult>(`/profile/points/${lessonId}/${edge}/self`, { body: { stepId } }),
  verify: (lessonId: string, edge: string) =>
    api<{ verified: boolean; message?: string; verifiedAt?: number }>('/profile/verify', { body: { lessonId, edge } }),
  plan: () => api<{ items: PlanItem[] }>('/profile/plan'),
  buildPlan: (days: number, perDay: number) => api<{ items: PlanItem[] }>('/profile/plan', { body: { days, perDay } }),
  addItem: (title: string, note: string, day: number | null) =>
    api<{ item: PlanItem }>('/profile/plan/items', { body: { title, note, day } }),
  removeItem: (id: number) => api<{ ok: true }>(`/profile/plan/items/${id}`, { method: 'DELETE' }),
  saveAvatar: (mime: string, data: string) => api<{ ok: true }>('/profile/avatar', { body: { mime, data } }),
  removeAvatar: () => api<{ ok: true }>('/profile/avatar', { method: 'DELETE' }),
};

/** 头像要带设备标识才能取，所以不能直接写 <img src>。 */
export async function avatarUrl(): Promise<string | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}api/profile/avatar`, {
    headers: { 'X-Device-Id': deviceId() },
    credentials: 'same-origin',
  });
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('这张图片打不开，换一张试试')); };
    img.src = url;
  });
}

/** 把用户选的照片缩成 256 像素以内的 JPG，再交给服务器（服务器只收 150 KB 以内的图）。 */
export async function shrinkImage(file: File, max = 256): Promise<{ mime: string; data: string }> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('头像只支持 JPG、PNG 或 WebP 图片');
  const img = await loadImage(file);
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持处理图片');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const url = canvas.toDataURL('image/jpeg', 0.86);
  return { mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
}
