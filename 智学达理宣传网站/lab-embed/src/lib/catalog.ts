import raw from '../../shared/catalog.json';

export type Subject = 'math' | 'physics' | 'chemistry' | 'biology';
export type Grade = '初一' | '初二' | '初三' | '高一' | '高二' | '高三';
export type CatalogItem = {
  id: string;
  kind: 'lab' | 'model';
  subject: Subject;
  stage: '初中' | '高中';
  /** 年级按教材模块对应：七/八/九年级 → 初一/初二/初三；必修一、二 → 高一；选择性必修一、二 → 高二；选择性必修三 → 高三。 */
  grade: Grade;
  chapter: string;
  title: string;
  tagline: string;
  concept: string;
  keywords: string[];
};

export const catalog = raw as CatalogItem[];
export const byId: Record<string, CatalogItem> = Object.fromEntries(catalog.map((c) => [c.id, c]));
export const SUBJECTS: Subject[] = ['math', 'physics', 'chemistry', 'biology'];
export const GRADES: Grade[] = ['初一', '初二', '初三', '高一', '高二', '高三'];
export const STAGE_GRADES: Record<'初中' | '高中', Grade[]> = { 初中: ['初一', '初二', '初三'], 高中: ['高一', '高二', '高三'] };
export const subjectName = (s: Subject) => ({ math: '数学', physics: '物理', chemistry: '化学', biology: '生物' })[s];
export const itemPath = (c: CatalogItem) => `/${c.kind}/${c.id}`;
