import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { byId, subjectName } from '../lib/catalog';
import { useLandscape } from '../lib/native';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { track } from '../lib/api';
import { Say, type Mood } from './Mascot';
import { Stars } from './ui';

export type Task = { label: string; done: boolean };

/** Remembers which challenges are done for this visit, and reports star changes to the store. */
export function useTasks(itemId: string, labels: string[]) {
  const [done, setDone] = useState<boolean[]>(() => labels.map(() => false));
  const { award } = useApp();
  const count = done.filter(Boolean).length;
  const prev = useRef(0);
  useEffect(() => {
    if (count > prev.current) award(itemId, count);
    prev.current = count;
  }, [count, itemId, award]);
  const complete = (i: number) =>
    setDone((d) => {
      if (d[i]) return d;
      const n = [...d];
      n[i] = true;
      return n;
    });
  return { tasks: labels.map((label, i) => ({ label, done: done[i] })), complete, count };
}

/** 星星提示停留多久（毫秒）；样式表按同一个数安排淡出。 */
const TOAST_MS = 1800;

/** 星星提示：响一下，停留片刻后自己淡出，不挡下面的操作。 */
function Celebrate({ n, total, onClose }: { n: number; total: number; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  // 只在星星数变化时重新计时。实验页面每帧都在重渲染，onClose 每次都是新函数，
  // 放进依赖里定时器会被反复重置：提示不消失，音效也被一遍遍重排。
  useEffect(() => {
    const chime = setTimeout(() => sfx.star(n - 1, n >= total), 140);
    const hide = setTimeout(() => close.current(), TOAST_MS);
    return () => { clearTimeout(chime); clearTimeout(hide); };
  }, [n, total]);
  return (
    <div className="toast-stars" role="status" style={{ '--toast-ms': `${TOAST_MS}ms` } as CSSProperties}>
      <div className="card">
        <Stars n={n} of={total} />
        <h3>{n >= total ? '全部通关！' : `拿到第 ${n} 颗星`}</h3>
        <p className="muted">{n >= total ? '这个模型你已经吃透了' : '继续挑战下一个任务'}</p>
      </div>
    </div>
  );
}

export function ItemShell({
  id, stage, controls, readout, tasks, side, say, mood = 'happy',
}: {
  id: string;
  stage: ReactNode;
  controls?: ReactNode;
  readout?: ReactNode;
  tasks: Task[];
  side?: ReactNode;
  say?: ReactNode;
  mood?: Mood;
}) {
  const item = byId[id];
  const nav = useNavigate();
  const count = tasks.filter((t) => t.done).length;
  const [celebrate, setCelebrate] = useState(0);
  const last = useRef(0);
  const [present, setPresent] = useState(false);
  const [wide, toggleWide] = useLandscape();
  const [ops, setOps] = useState(false); // 横屏时「操作」面板是收起还是列出

  useEffect(() => {
    track('open', id);
    document.title = `${item.title} · 智学达理`;
    return () => { document.title = '智学达理 · 看得见的理科'; };
  }, [id, item.title]);

  useEffect(() => {
    if (count > last.current) setCelebrate(count);
    last.current = count;
  }, [count]);

  useEffect(() => {
    document.body.classList.toggle('present', present);
    return () => document.body.classList.remove('present');
  }, [present]);

  const togglePresent = () => {
    sfx.pop();
    const next = !present;
    setPresent(next);
    if (next) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) void document.exitFullscreen();
  };

  useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) setPresent(false); };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const ask = () => nav(`/tutor/${id}`);

  return (
    <div className="page">
      <div className="item-head">
        <Link to={item.kind === 'lab' ? '/lab' : '/model'} className="btn sm ghost" aria-label="返回">← 返回</Link>
        <span className={`chip ${item.subject}`}>{subjectName(item.subject)} · {item.stage}</span>
        <h1>{item.title}</h1>
        <div className="spacer" />
        <Stars n={count} of={tasks.length} />
        <button type="button" className="btn sm only-mobile" onClick={() => { toggleWide(); sfx.pop(); }}>横屏</button>
        <button type="button" className="btn sm" onClick={togglePresent}>{present ? '退出投屏' : '投屏授课'}</button>
      </div>
      <div className="item">
        <div style={{ display: 'grid', gap: 18 }}>
          <div className={`card stage${wide ? ' wide' : ''}`}>
            {stage}
            {wide && (
              <div className="wide-tools">
                {controls && (
                  <button type="button" className={`btn sm sun${ops ? ' is-on' : ''}`} aria-expanded={ops} onClick={() => { sfx.tap(); setOps((o) => !o); }}>操作</button>
                )}
                <button type="button" className="btn sm" onClick={() => { setOps(false); toggleWide(); sfx.pop(); }}>退出横屏</button>
              </div>
            )}
            {controls && <div className={`stage-bar${wide && ops ? ' open' : ''}`}>{controls}</div>}
          </div>
          {say && <Say mood={mood}>{say}</Say>}
        </div>
        <aside className="side">
          <div className="card concept">
            <h3>一句话模型</h3>
            <p>{item.concept}</p>
          </div>
          {readout && <div className="card"><h3>实时数据</h3>{readout}</div>}
          <div className="card">
            <h3>闯关任务</h3>
            {tasks.map((t, i) => (
              <div key={i} className={`task ${t.done ? 'done' : ''}`}>
                <span className="tick">{t.done ? '✔' : i + 1}</span>
                <span>{t.label}</span>
              </div>
            ))}
          </div>
          {side}
          <Link to={`/buddy/${item.id}`} className="btn sun hide-present">教给小问听：检验你真懂没</Link>
          <button type="button" className="btn grape hide-present" onClick={ask}>还是不懂？请小理老师带你想</button>
        </aside>
      </div>
      {celebrate > 0 && <Celebrate n={celebrate} total={tasks.length} onClose={() => setCelebrate(0)} />}
    </div>
  );
}

export type Field = { label: string; answer: number; unit?: string; tol?: number };

/** A numeric practice problem. Calls onSolved when every field is right. */
export function Problem({ q, fields, hint, solution, onSolved }: { q: ReactNode; fields: Field[]; hint: ReactNode; solution: ReactNode; onSolved: () => void }) {
  const [vals, setVals] = useState<string[]>(() => fields.map(() => ''));
  const [checked, setChecked] = useState<(boolean | null)[]>(() => fields.map(() => null));
  const [tries, setTries] = useState(0);
  const [showSol, setShowSol] = useState(false);
  const check = () => {
    const res = fields.map((f, i) => {
      const v = Number(vals[i].replace(/[，,\s]/g, ''));
      const tol = f.tol ?? Math.max(Math.abs(f.answer) * 0.02, 0.01);
      return vals[i].trim() !== '' && Number.isFinite(v) && Math.abs(v - f.answer) <= tol;
    });
    setChecked(res);
    setTries((t) => t + 1);
    if (res.every(Boolean)) {
      sfx.success();
      onSolved();
    } else sfx.fail();
  };
  const solved = checked.every((c) => c === true);
  return (
    <div className="card problem">
      <h3>练一练</h3>
      <p className="q">{q}</p>
      {fields.map((f, i) => (
        <div key={i} className={`answer-row ${checked[i] === true ? 'ok' : checked[i] === false ? 'bad' : ''}`}>
          <label htmlFor={`ans-${i}`}>{f.label} =</label>
          <input id={`ans-${i}`} className="input" inputMode="decimal" value={vals[i]} style={{ width: 110 }}
            onChange={(e) => setVals((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => e.key === 'Enter' && check()} />
          {f.unit && <span className="unit">{f.unit}</span>}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
        <button type="button" className="btn sm sun" onClick={check} disabled={solved}>{solved ? '答对了' : '核对答案'}</button>
        {tries > 0 && !solved && <button type="button" className="btn sm" onClick={() => setShowSol((s) => !s)}>{showSol ? '收起' : '看解析'}</button>}
      </div>
      {tries > 0 && !solved && !showSol && <p className="muted" style={{ marginTop: 10, fontSize: 14 }}>提示：{hint}</p>}
      {(showSol || solved) && <div style={{ marginTop: 10, fontSize: 15 }}>{solution}</div>}
    </div>
  );
}
