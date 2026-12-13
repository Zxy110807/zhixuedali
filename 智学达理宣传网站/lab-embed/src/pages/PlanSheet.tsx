import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { profileApi, TIER_NAME, type PlanItem, type PlanQuestion } from '../lib/profile';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { Say } from '../components/Mascot';
import { Spinner } from '../components/ui';
import { LETTERS, QuestionView } from '../components/QuestionView';
import sheetCss from '../sheet.css?raw';
import '../sheet.css';

type Row = { it: PlanItem; qs: PlanQuestion[]; from: number };

const dayLabel = (day: number | null) => (day ? `第 ${day} 天` : '随时做');

/** 题目按整张练习单连续编号，参考答案用同一个号。 */
function buildRows(items: PlanItem[]): Row[] {
  let n = 1;
  return items.map((it) => {
    const qs = it.detail.questions ?? [];
    const from = n;
    n += qs.length;
    return { it, qs, from };
  });
}

/** 参考答案：选择题写选项字母，排序题写「A → C → B」。 */
const answerText = (q: PlanQuestion, answer: string) => {
  if (q.type === 'choice') {
    const k = q.options.indexOf(answer);
    return k >= 0 ? `${LETTERS[k]}. ${answer}` : answer;
  }
  if (q.type === 'order') {
    const letters = answer.split(' → ').map((t) => LETTERS[q.options.indexOf(t)]);
    return letters.every(Boolean) ? letters.join(' → ') : answer;
  }
  return answer;
};

/** 屏幕、打印、下载用的是同一个组件。 */
function Sheet({ items, nickname, showAnswers }: { items: PlanItem[]; nickname: string; showAnswers: boolean }) {
  const rows = buildRows(items);
  const days = new Map<number | null, Row[]>();
  for (const r of rows) {
    const k = r.it.day ?? null;
    days.set(k, [...(days.get(k) ?? []), r]);
  }
  const order = [...days.entries()].sort((a, b) => (a[0] ?? 999) - (b[0] ?? 999));
  const total = rows.reduce((n, r) => n + r.qs.length, 0);
  const dayCount = order.filter(([d]) => d !== null).length;

  return (
    <article className="sheet">
      <header className="sheet-head">
        <h1>期末复习练习单</h1>
        <div className="sheet-meta">
          <span>姓名：{nickname || '____________'}</span>
          <span>日期：____ 年 __ 月 __ 日</span>
          <span>共 {total} 道题{dayCount > 0 ? ` · ${dayCount} 天` : ''}</span>
        </div>
      </header>

      {order.map(([day, list]) => (
        <section key={String(day)}>
          <h2>{dayLabel(day)}</h2>
          {list.map((r) => (
            <div key={r.it.id} className="sheet-item">
              <div className="sheet-item-head">
                <b>{r.it.title}</b>
                {r.it.detail.tier && <span className="sheet-tag">{TIER_NAME[r.it.detail.tier]}</span>}
                {r.it.detail.review && <span className="sheet-tag">复习</span>}
                {r.it.source === 'user' && <span className="sheet-tag">自己安排</span>}
              </div>
              {r.it.detail.note && <p className="sheet-note">{r.it.detail.note}</p>}
              {r.qs.length > 0 && (
                <ol className="sheet-qs" start={r.from}>
                  {r.qs.map((q, i) => (
                    <li key={i}><QuestionView q={q} /></li>
                  ))}
                </ol>
              )}
            </div>
          ))}
        </section>
      ))}

      {total > 0 && (
        <section className="sheet-answers" hidden={!showAnswers}>
          <h2>参考答案</h2>
          {rows.filter((r) => r.qs.length > 0).map((r) => (
            <div key={r.it.id} className="sheet-ans-item">
              <b>{dayLabel(r.it.day)} · {r.it.title}</b>
              <ol start={r.from}>
                {r.qs.map((q, i) => (
                  <li key={i}><b>{answerText(q, r.it.detail.answers?.[i] ?? '')}</b>{r.it.detail.explains?.[i] ?? ''}</li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      )}
    </article>
  );
}

export default function PlanSheet() {
  const { user } = useApp();
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [err, setErr] = useState('');
  const [show, setShow] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => { profileApi.plan().then((r) => setItems(r.items)).catch((e) => setErr(e.message)); }, []);

  const nickname = user?.nickname ?? '';

  /** 下载：把屏幕上这张练习单原样存成一个网页文件，参考答案一并带上（打印时自动另起一页）。 */
  const download = () => {
    const el = sheet.current;
    if (!el) return;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach((n) => n.removeAttribute('hidden'));
    const html = `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>期末复习练习单</title><style>${sheetCss}</style></head><body>${copy.innerHTML}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = '期末复习练习单.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    sfx.success();
  };

  return (
    <div className="page">
      <div className="sheet-tools no-print">
        <Link to="/me" className="btn sm ghost">返回我的主页</Link>
        <span className="spacer" />
        <button type="button" className="btn sm" onClick={() => { sfx.tap(); setShow((s) => !s); }}>{show ? '收起参考答案' : '看参考答案'}</button>
        <button type="button" className="btn sm" disabled={!items || items.length === 0} onClick={download}>下载练习单</button>
        <button type="button" className="btn sm sun" disabled={!items || items.length === 0} onClick={() => window.print()}>打印</button>
      </div>

      {err && <p className="error-text">{err}</p>}
      {!items && !err && <Spinner />}
      {items && items.length === 0 && (
        <Say>
          还没有复习计划。<Link to="/me" className="me-link">回到我的主页</Link>，让小理老师排一份，或者自己加一条。
        </Say>
      )}
      {items && items.length > 0 && (
        <div ref={sheet}>
          <Sheet items={items} nickname={nickname} showAnswers={show} />
        </div>
      )}
    </div>
  );
}
