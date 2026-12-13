import type { PlanQuestion } from '../lib/profile';

export const LETTERS = 'ABCDEFGH';

/** 题干：填空题里的 ____ 画成一条横线。 */
export function QuestionText({ q }: { q: string }) {
  const parts = q.split(/____/);
  return (
    <>
      {parts.map((t, i) => (
        <span key={i}>
          {t}
          {i < parts.length - 1 && <span className="q-blank" aria-label="空格" />}
        </span>
      ))}
    </>
  );
}

/** 只读的题目：题干加作答的位置。个人主页的复习计划和可打印的练习单共用。 */
export function QuestionView({ q }: { q: PlanQuestion }) {
  const opts = q.options ?? [];
  return (
    <div className="q-view">
      <p className="q-text"><QuestionText q={q.q} /></p>
      {q.type === 'judge' && <p className="q-opts">（　　）</p>}
      {q.type === 'choice' && <p className="q-opts">{opts.map((o, k) => `${LETTERS[k]}. ${o}`).join('　　')}</p>}
      {q.type === 'order' && (
        <ol className="q-order">
          {opts.map((o, k) => <li key={k}><span className="q-box" aria-hidden="true" />{LETTERS[k]}. {o}</li>)}
        </ol>
      )}
      {q.type === 'numeric' && <p className="q-opts">答：<span className="q-line" /> {q.unit ?? ''}</p>}
      {q.type === 'reason' && <p className="q-write">写在这里：<span className="q-lines" aria-hidden="true" /></p>}
    </div>
  );
}
