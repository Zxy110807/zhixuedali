import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { buddy, type BeliefView, type BuddyEvent, type LessonRow, type QuizRecord, type StudyData, type Turn } from '../lib/buddy';
import { byId, itemPath, SUBJECTS, subjectName } from '../lib/catalog';
import { sfx } from '../lib/sound';
import { Xiaoli, Xiaowen, XMOOD_LABEL, type XMood } from '../components/Buddies';
import { BrainMap } from '../components/BrainMap';
import { Spinner } from '../components/ui';

/** 学习搭子的两个页面：教小问、问小理老师。两个页面互相独立，对话也各是各的。 */
export function BuddyTabs({ lessonId }: { lessonId?: string }) {
  return (
    <nav className="buddy-tabs" aria-label="学习搭子">
      <NavLink to={lessonId ? `/buddy/${lessonId}` : '/buddy'} end className={({ isActive }) => `bt xw ${isActive ? 'on' : ''}`} onClick={() => sfx.tap()}>
        <Xiaowen size={34} mood="curious" /><span><b>小问</b><small>你教他，检验自己</small></span>
      </NavLink>
      <NavLink to={lessonId ? `/tutor/${lessonId}` : '/tutor'} end className={({ isActive }) => `bt xl ${isActive ? 'on' : ''}`} onClick={() => sfx.tap()}>
        <Xiaoli size={34} /><span><b>小理老师</b><small>解题、笔记、整理知识点</small></span>
      </NavLink>
    </nav>
  );
}

/* ---------------- 选课页 ---------------- */

export function BuddyHome() {
  const [rows, setRows] = useState<LessonRow[] | null>(null);
  const [ai, setAi] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    buddy.list().then((r) => { setRows(r.lessons); setAi(r.ai); }).catch((e) => setErr(e.message));
  }, []);
  const due = rows?.filter((r) => r.due) ?? [];

  return (
    <div className="page">
      <BuddyTabs />
      <div className="page-head"><h1>一起学习</h1><span className="eyebrow">Learn together</span></div>
      <div className="buddy-intro">
        <a href="#lessons" className="card cast cast-link">
          <Xiaowen mood="curious" size={96} />
          <div>
            <h3>小问 · 你的同学</h3>
            <p className="muted">脑子里只有你教给的东西，还带着这个年级常见的错误想法。你讲对了他会恍然大悟，讲错了他会被带偏，隔几天还会忘。</p>
          </div>
        </a>
        <Link to="/tutor" className="card cast cast-link">
          <Xiaoli mood="happy" size={96} />
          <div>
            <h3>小理老师 · 学霸搭子</h3>
            <p className="muted">发一道题给他：只给提示不给答案，配演示画面，帮你总结笔记、整理知识点。点这里进入。</p>
          </div>
        </Link>
      </div>
      <p className="muted mode-note">{ai ? '已接入 AI 大脑：小问会用自己的话回应。' : '当前是离线模式：用规则代替大模型，流程完整但回答较机械。配置 AI_API_KEY 后自动升级。'}</p>
      {err && <p className="error-text">{err}</p>}
      {!rows && !err && <Spinner />}
      {due.length > 0 && <div className="due-banner">该复习了：{due.map((d) => d.title).join('、')}。小问快把这几课忘了。</div>}
      <div id="lessons" className="lessons-head"><h2>选一课，教给小问</h2><span className="muted">想找小理老师解题、做笔记，点上面的「小理老师」</span></div>
      {rows && SUBJECTS.map((s) => (
        <section key={s} style={{ marginBottom: 28 }}>
          <div className="section-title"><h2>{subjectName(s)}</h2></div>
          <div className="lesson-grid">
            {rows.filter((r) => r.subject === s).map((r) => (
              <Link key={r.id} to={`/buddy/${r.id}`} className="card lesson-card" onClick={() => sfx.pop()}>
                <div className="lesson-meta">
                  <span className={`chip ${r.subject}`}>{r.stage}</span>
                  {r.due && <span className="chip sun">该复习</span>}
                  {r.quizBest !== null && <span className="chip mint">小测 {r.quizBest} 分</span>}
                </div>
                <h3>{r.title}</h3>
                <div className="bar"><i style={{ width: `${Math.round(r.progress * 100)}%` }} /></div>
                <span className="muted" style={{ fontSize: 13 }}>{r.started ? `小问已学会 ${Math.round(r.progress * 100)}%` : '还没开始教'}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------------- 学习页 ---------------- */

const ACTION_HINT: Record<string, string> = {
  aha: '小问被你讲通了', ask_vague: '小问觉得你讲得有点含糊', ask_gap: '小问想听下一个知识点', doubt: '小问有点不信',
  ready: '小问觉得学得差不多了，可以考考他', off_topic: '小问觉得跑题了', ack: '',
};

export default function BuddyStudy() {
  const { id = '' } = useParams();
  const [study, setStudy] = useState<StudyData | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [brain, setBrain] = useState<BeliefView[]>([]);
  const [progress, setProgress] = useState(0);
  const [quizzes, setQuizzes] = useState<QuizRecord[]>([]);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [talking, setTalking] = useState(false);
  const [err, setErr] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  const apply = useCallback((e: BuddyEvent) => {
    switch (e.type) {
      case 'user_turn': setTurns((t) => [...t, e.turn]); break;
      case 'start': setTalking(true); setTurns((t) => [...t, { n: e.n, who: 'xiaowen', text: '', at: Date.now(), mood: e.mood }]); break;
      case 'delta': setTurns((t) => (t.length ? [...t.slice(0, -1), { ...t[t.length - 1], text: t[t.length - 1].text + e.text }] : t)); break;
      case 'end': setTalking(false); setTurns((t) => t.map((x) => (x.n === e.turn.n && x.who === e.turn.who ? e.turn : x))); sfx.pop(); break;
      case 'brain':
        setBrain(e.brain); setProgress(e.progress);
        setChanged(new Set(e.changed.map((c) => c.edge)));
        setTimeout(() => setChanged(new Set()), 2200);
        if (e.changed.some((c) => c.to === 'right')) sfx.ding();
        if (e.changed.some((c) => c.to === 'wrong')) sfx.fail();
        break;
      case 'error': setTalking(false); setErr(e.message); if (e.rollback) setTurns((t) => t.filter((x) => x.n < e.rollback!)); break;
      default: break;
    }
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e) { setErr(e instanceof ApiError ? e.message : '网络开小差了，请再试一次'); setTalking(false); } finally { setBusy(false); }
  }, []);

  const reload = useCallback(async () => {
    const d = await buddy.study(id);
    setStudy(d); setTurns(d.turns); setBrain(d.brain); setProgress(d.progress); setQuizzes(d.quizzes);
    return d;
  }, [id]);

  useEffect(() => {
    started.current = false;
    reload().then((d) => {
      if (started.current) return;
      started.current = true;
      if (!d.turns.length) void run(() => buddy.open(id, apply));
    }).catch((e) => setErr(e.message));
  }, [id, reload, run, apply]);

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [turns, quizzes]);

  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    void run(() => buddy.teach(id, t, apply));
  };
  const quiz = () => run(async () => { await buddy.quiz(id, apply); const d = await reload(); setQuizzes(d.quizzes); });
  const sleep = () => run(() => buddy.sleep(id, apply));
  const reset = async () => {
    if (!confirm('让小问忘光这一课，从头开始教吗？学习记录会被清空。')) return;
    await buddy.reset(id); started.current = false;
    const d = await reload(); started.current = true;
    if (!d.turns.length) void run(() => buddy.open(id, apply));
  };

  const last = [...turns].reverse().find((t) => t.who === 'xiaowen');
  const mood: XMood = busy && !talking ? 'thinking' : last?.mood ?? 'idle';
  const item = study ? byId[study.lessonId] : null;
  const hint = last?.action ? ACTION_HINT[last.action] : '';
  const taught = useMemo(() => turns.filter((t) => t.who === 'user').length, [turns]);

  if (!study) return <div className="page" style={{ display: 'grid', placeItems: 'center', minHeight: 300 }}>{err ? <p className="error-text">{err}</p> : <Spinner />}</div>;

  return (
    <div className="page">
      <BuddyTabs lessonId={id} />
      <div className="item-head">
        <Link to="/buddy" className="btn sm ghost">← 选课</Link>
        <span className={`chip ${study.subject}`}>{subjectName(study.subject)} · {study.stage}</span>
        <h1>{study.title}</h1>
        <div className="spacer" />
        {item && <Link to={itemPath(item)} className="btn sm sun">打开{item.kind === 'lab' ? '实验' : '模型'}看看</Link>}
      </div>

      <div className="buddy-layout">
        <div className="card bchat">
          <div className="bchat-log" ref={log} aria-live="polite">
            {turns.length === 0 && !busy && <p className="muted" style={{ padding: 16 }}>小问正在入座……</p>}
            {turns.map((t) => <Bubble key={`${t.n}-${t.who}`} t={t} streaming={talking && t === turns[turns.length - 1]} />)}
            {quizzes.length > 0 && <QuizPanel record={quizzes[quizzes.length - 1]} />}
          </div>
          {err && <p className="error-text" style={{ padding: '0 14px' }}>{err}</p>}
          <div className="composer">
            <textarea
              className="input" rows={2} value={text} maxLength={1000} disabled={busy}
              placeholder="用自己的话讲给小问听，比如：先说说这一课的第一个知识点……"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            />
            <button type="button" className="btn tomato" disabled={busy || !text.trim()} onClick={send}>{busy ? '…' : '讲给小问'}</button>
          </div>
        </div>

        <aside className="buddy-side">
          <div className="card cast-stage">
            <Xiaowen mood={mood} talking={talking} size={150} />
            <div className="mood-tag">{XMOOD_LABEL[mood]}</div>
            {hint && <p className="muted" style={{ fontSize: 13, textAlign: 'center' }}>{hint}</p>}
          </div>

          <div className="card brain-card">
            <h3>小问的大脑</h3>
            <BrainMap study={study} brain={brain} changed={changed} />
            <div className="bar" aria-label={`学会 ${Math.round(progress * 100)}%`}><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <p className="muted" style={{ fontSize: 13 }}>核心知识已学会 {Math.round(progress * 100)}% · 你讲了 {taught} 句{study.sleeps ? ` · 睡了 ${study.sleeps} 觉` : ''}</p>
            {brain.some((b) => b.fading) && <p className="fade-note">有的知识快被忘记了，变暗的点需要再讲一遍。</p>}
            <ul className="belief-list">
              {brain.slice().sort((a, b) => a.edge.localeCompare(b.edge, 'en', { numeric: true })).map((b) => (
                <li key={b.edge} className={`${b.state} ${b.fading ? 'fading' : ''}`}><b>{b.edge.toUpperCase()}</b>{b.label}</li>
              ))}
              {brain.length === 0 && <li className="none">空空如也，等你来教</li>}
            </ul>
          </div>

          <div className="card" style={{ display: 'grid', gap: 10 }}>
            <button type="button" className="btn mint" disabled={busy} onClick={quiz}>考考小问（3 题）</button>
            <button type="button" className="btn" disabled={busy} onClick={sleep}>让小问睡一觉</button>
            <p className="muted" style={{ fontSize: 12 }}>睡一觉后，白天讲过的会记得更牢，没复习的会变模糊。</p>
          </div>

          <button type="button" className="btn sm ghost" onClick={() => void reset().catch((e) => setErr(e.message))}>重新开始这一课</button>
          <Link to={`/tutor/${id}`} className="btn sm sky">卡住了？去问小理老师</Link>
        </aside>
      </div>
    </div>
  );
}

function Bubble({ t, streaming }: { t: Turn; streaming: boolean }) {
  if (t.who === 'user') return <div className="bmsg me"><div className="bubble-b">{t.text}</div></div>;
  return (
    <div className="bmsg from-xw">
      <div className="avatar-b"><Xiaowen mood={t.mood ?? 'idle'} talking={streaming} size={46} /></div>
      <div className="bubble-b">
        <span className="who">小问</span>
        {t.text || <span className="dots"><i /><i /><i /></span>}
      </div>
    </div>
  );
}

const OUTCOME: Record<string, string> = { correct: '答对了', misconception: '被错误想法带偏了', unsure: '只有模糊印象，猜错了', dont_know: '没人教过，不会' };

function QuizPanel({ record }: { record: QuizRecord }) {
  return (
    <div className="quiz-panel card">
      <div className="quiz-head"><h3>小问的小测成绩：{record.score} 分</h3><span className="muted">小问只凭你教的内容答题，答错的地方就是没讲清的地方</span></div>
      {record.results.map((r) => (
        <div key={r.item} className={`quiz-item ${r.correct ? 'ok' : 'no'}`}>
          <p className="q">{r.q}</p>
          {r.options.length > 0 && r.type === 'choice' && <p className="muted" style={{ fontSize: 13 }}>{r.options.join(' / ')}</p>}
          <p><b>小问答：</b>{r.answer || '不会'}　<span className={`tag ${r.correct ? 'ok' : 'no'}`}>{OUTCOME[r.outcome]}</span></p>
          <p className="muted" style={{ fontSize: 13 }}>{r.because}</p>
          {r.quotes.length > 0 && <p className="quote">依据你的原话：{r.quotes.map((q) => `「${q.text}」`).join('')}</p>}
          {!r.correct && <p style={{ fontSize: 13 }}><b>正确答案：</b>{r.rightAnswer}。{r.explain}</p>}
        </div>
      ))}
    </div>
  );
}
