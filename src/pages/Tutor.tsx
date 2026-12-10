import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { byId, itemPath, SUBJECTS, subjectName } from '../lib/catalog';
import { HINT_LABEL, tutor, type Notes, type Outline, type Scene, type TutorData, type TutorEvent, type TTurn, type TWeak } from '../lib/tutor';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { Xiaoli } from '../components/Buddies';
import { SceneView } from '../components/SceneView';
import { Spinner } from '../components/ui';
import { BuddyTabs } from './Buddy';

async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

const readAsDataUrl = (f: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

/** 视频不直接上传：在浏览器里均匀抽 4 帧，压成图片再交给小理老师看。 */
async function videoFrames(file: File, n = 4): Promise<string[]> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.src = url;
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('视频打不开')); });
    const out: string[] = [];
    const scale = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
    for (let i = 0; i < n; i++) {
      v.currentTime = (v.duration * (i + 0.5)) / n;
      await new Promise<void>((res) => { v.onseeked = () => res(); });
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
      out.push(c.toDataURL('image/jpeg', 0.8));
    }
    return out;
  } finally { URL.revokeObjectURL(url); }
}

/* ---------------- 入口：发一道题，或者选一课 ---------------- */

export function TutorHome() {
  const nav = useNavigate();
  const { config } = useApp();
  const [lessons, setLessons] = useState<{ id: string; title: string; subject: 'math' | 'physics' | 'chemistry' | 'biology'; stage: string }[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [build, setBuild] = useState(false);
  useEffect(() => { import('../lib/catalog').then((m) => setLessons(m.catalog.map(({ id, title, subject, stage }) => ({ id, title, subject, stage })))); }, []);

  const go = async (problem: string) => {
    const t = problem.trim();
    if (!t || busy) return;
    // 选了建模：去建模页，先讲概念、再建模型
    if (build) { nav('/model-studio/new', { state: { question: t } }); return; }
    setBusy(true); setErr('');
    try {
      const r = await tutor.route(t);
      if (!r.lessonId) { setErr('没有找到和这道题对应的课。可以说得具体一点，比如写出"追及""浮力""配平""滴定"这样的关键词，或者在下面直接选一课。'); return; }
      nav(`/tutor/${r.lessonId}`, { state: { problem: t } });
    } catch (e) { setErr(e instanceof ApiError ? e.message : '网络开小差了，请再试一次'); } finally { setBusy(false); }
  };
  const photo = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr('');
    try {
      let files: string[];
      if (/^image\//.test(f.type)) files = [await shrinkImage(f)];
      else if (f.type === 'application/pdf') { if (f.size > 10_000_000) throw new Error('PDF 请控制在 10 MB 以内'); files = [await readAsDataUrl(f)]; }
      else if (/^video\//.test(f.type)) files = await videoFrames(f);
      else throw new Error('只支持图片、PDF 和视频');
      setText((await tutor.ocr(files)).text);
    } catch (e) { setErr(e instanceof ApiError || e instanceof Error ? (e as Error).message : '文件读取失败'); } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <BuddyTabs />
      <div className="tutor-hero card">
        <Xiaoli mood="happy" size={110} />
        <div className="tutor-hero-main">
          <h1>小理老师</h1>
          <p className="muted">把题发给我。我不会直接给答案：先找到这道题背后的知识，再一步步问你、给你看演示画面，最后帮你总结笔记、整理知识点。</p>
          <div className="tutor-ask">
            <textarea className="input" rows={3} value={text} maxLength={600} disabled={busy} placeholder="输入题目或问题，Enter 发送，Shift+Enter 换行"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(text); } }} />
            <div className="tutor-ask-actions">
              <label className={`build-toggle ${build ? 'on' : ''}`} title={config?.ai ? '' : '建模需要接入 AI'}>
                <input type="checkbox" checked={build} disabled={!config?.ai} onChange={(e) => setBuild(e.target.checked)} />
                <span><b>帮我建立模型</b><small>先讲清概念，再做一个能动手调的模型，用它解题（要等两三分钟）</small></span>
              </label>
              <div className="spacer" />
              {config?.vision && (
                <>
                  <label className="btn sun only-mobile" title="直接用手机摄像头拍题目">
                    <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void photo(e.target.files?.[0]); e.target.value = ''; }} />拍照搜题
                  </label>
                  <label className="btn" title="拍照或上传题目：图片、PDF、视频都可以">
                    <input type="file" accept="image/*,application/pdf,video/*" hidden onChange={(e) => { void photo(e.target.files?.[0]); e.target.value = ''; }} />
                    <span className="only-mobile">从相册或文件选</span>
                    <span className="hide-desktop">上传题目</span>
                  </label>
                </>
              )}
              <button type="button" className="btn grape" disabled={busy || !text.trim()} onClick={() => void go(text)}>{busy ? '…' : build ? '开始建模' : '发给小理老师'}</button>
            </div>
          </div>
          {err && <p className="error-text">{err}</p>}
          <p className="muted" style={{ fontSize: 13 }}>{config?.ai ? '已接入 AI：小理老师会用自己的话引导你。' : '当前是离线模式：用规则按你的题找到对应的课，引导和画面都是预先准备好的。配置 AI_API_KEY 后自动升级。'}</p>
        </div>
      </div>
      <div className="section-title" style={{ marginTop: 28 }}><h2>或者直接选一课</h2></div>
      {SUBJECTS.map((s) => (
        <section key={s} style={{ marginBottom: 18 }}>
          <h3 style={{ marginBottom: 8 }}>{subjectName(s)}</h3>
          <div className="pick-row">
            {lessons.filter((l) => l.subject === s).map((l) => <Link key={l.id} to={`/tutor/${l.id}`} className="pick" onClick={() => sfx.pop()}>{l.title}<small>{l.stage}</small></Link>)}
          </div>
        </section>
      ))}
      <TeacherTools />
    </div>
  );
}

/* ---------------- 教师工具：备课、变式题（原来在独立页面里） ---------------- */

function TeacherTools() {
  const { user } = useApp();
  const [mode, setMode] = useState<'teacher' | 'variant'>('teacher');
  const [input, setInput] = useState('');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  if (user?.role !== 'teacher') return null;
  const run = async () => {
    if (!input.trim() || busy) return;
    setBusy(true); setErr(''); setOut('');
    const c = new AbortController(); ctrl.current = c;
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/ai/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, messages: [{ role: 'user', content: input }] }), signal: c.signal });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || '暂时不可用');
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '', acc = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const evs = buf.split('\n\n'); buf = evs.pop() || '';
        for (const ev of evs) { if (!ev.startsWith('data:')) continue; const d = JSON.parse(ev.slice(5)); if (d.t) { acc += d.t; setOut(acc); } }
      }
      sfx.ding();
    } catch (e) { if ((e as Error).name !== 'AbortError') setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card teacher-tools">
      <h2>教师工具</h2>
      <div className="seg" role="radiogroup">
        <button type="button" className={mode === 'teacher' ? 'on' : ''} onClick={() => setMode('teacher')}>备课：生成教学设计</button>
        <button type="button" className={mode === 'variant' ? 'on' : ''} onClick={() => setMode('variant')}>变式：一题出三题</button>
      </div>
      <textarea className="input" rows={3} value={input} onChange={(e) => setInput(e.target.value)} placeholder={mode === 'teacher' ? '例如：高一物理 追及相遇问题 一课时' : '把原题贴在这里，出三道变式题。'} />
      <div><button type="button" className="btn grape" disabled={busy || !input.trim()} onClick={() => void run()}>{busy ? '生成中…' : '生成'}</button></div>
      {err && <p className="error-text">{err}</p>}
      {out && <div className="tutor-md">{renderMd(out)}</div>}
    </section>
  );
}

/** 很小的 Markdown：标题、加粗、列表、段落，[[id]] 变成打开实验或模型的按钮。不渲染任何原始 HTML。 */
function renderMd(md: string) {
  const inline = (t: string, k: string): React.ReactNode[] => {
    const parts: React.ReactNode[] = [];
    const re = /\*\*(.+?)\*\*|`([^`]+)`|\[\[([a-z]+)\]\]/g;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = re.exec(t))) {
      if (m.index > last) parts.push(t.slice(last, m.index));
      if (m[1]) parts.push(<b key={`${k}b${i++}`}>{m[1]}</b>);
      else if (m[2]) parts.push(<code key={`${k}c${i++}`}>{m[2]}</code>);
      else { const c = byId[m[3]]; parts.push(c ? <Link key={`${k}l${i++}`} to={itemPath(c)} className="model-link">▶ {c.title}</Link> : m[0]); }
      last = re.lastIndex;
    }
    if (last < t.length) parts.push(t.slice(last));
    return parts;
  };
  const out: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = (k: number) => { if (!list) return; const Tag = list.ordered ? 'ol' : 'ul'; out.push(<Tag key={`ls${k}`}>{list.items.map((it, j) => <li key={j}>{inline(it, `li${k}-${j}`)}</li>)}</Tag>); list = null; };
  md.split('\n').forEach((raw, k) => {
    const line = raw.trimEnd(), ul = /^\s*[-*]\s+(.*)/.exec(line), ol = /^\s*\d+[.)、]\s+(.*)/.exec(line);
    if (ul || ol) { const ordered = !!ol; if (!list || list.ordered !== ordered) { flush(k); list = { ordered, items: [] }; } list.items.push((ul || ol)![1]); return; }
    flush(k);
    const h = /^(#{1,4})\s+(.*)/.exec(line);
    if (h) out.push(<h3 key={k}>{inline(h[2], `h${k}`)}</h3>);
    else if (line.trim()) out.push(<p key={k}>{inline(line, `p${k}`)}</p>);
  });
  flush(9999);
  return out;
}

/* ---------------- 一课里的小理老师 ---------------- */

type Tab = 'solve' | 'notes' | 'outline';

export default function TutorStudy() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { refreshConfig } = useApp();
  const tab = (params.get('tab') as Tab) || 'solve';
  const setTab = (t: Tab) => setParams(t === 'solve' ? {} : { tab: t }, { replace: true });

  const [data, setData] = useState<TutorData | null>(null);
  const [turns, setTurns] = useState<TTurn[]>([]);
  const [scenes, setScenes] = useState<Record<string, Scene>>({});
  const [weak, setWeak] = useState<TWeak[]>([]);
  const [got, setGot] = useState(0);
  const [notes, setNotes] = useState<Notes | null>(null);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [talking, setTalking] = useState(false);
  const [err, setErr] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const bootstrapped = useRef(false);

  const apply = useCallback((e: TutorEvent) => {
    switch (e.type) {
      case 'user_turn': setTurns((t) => [...t, e.turn]); break;
      case 'start': setTalking(true); setTurns((t) => [...t, { n: e.n, who: 'xiaoli', text: '', at: Date.now(), hintLevel: e.hintLevel }]); break;
      case 'delta': setTurns((t) => (t.length ? [...t.slice(0, -1), { ...t[t.length - 1], text: t[t.length - 1].text + e.text }] : t)); break;
      case 'end': setTalking(false); setTurns((t) => t.map((x) => (x.n === e.turn.n && x.who === 'xiaoli' ? e.turn : x))); sfx.pop(); break;
      case 'scene': setScenes((m) => ({ ...m, [e.scene.id]: e.scene })); break;
      case 'weak': setWeak(e.weak); setGot(e.got); if (e.got > 0) sfx.ding(); break;
      case 'notes': setNotes(e.notes); break;
      case 'error': setTalking(false); setErr(e.message); if (e.rollback) setTurns((t) => t.filter((x) => x.n < e.rollback!)); break;
      default: break;
    }
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e) { setErr(e instanceof ApiError ? e.message : '网络开小差了，请再试一次'); setTalking(false); } finally { setBusy(false); refreshConfig(); }
  }, [refreshConfig]);

  const reload = useCallback(async () => {
    const d = await tutor.view(id);
    setData(d); setTurns(d.turns); setWeak(d.weak); setGot(d.gotCount); setNotes(d.notes);
    return d;
  }, [id]);

  // 把这次对话里出现过的画面取回来
  useEffect(() => {
    const need = [...new Set(turns.map((t) => t.scene).filter((x): x is string => !!x))].filter((sid) => !scenes[sid]);
    need.forEach((sid) => { void tutor.scene(id, sid).then((sc) => setScenes((m) => ({ ...m, [sid]: sc }))).catch(() => {}); });
  }, [turns, id, scenes]);

  useEffect(() => {
    bootstrapped.current = false;
    setScenes({}); setOutline(null);
    reload().then(() => {
      if (bootstrapped.current) return;
      bootstrapped.current = true;
      const p = (history.state?.usr as { problem?: string } | null)?.problem;
      if (p) { history.replaceState({ ...history.state, usr: {} }, ''); void run(() => tutor.start(id, p, apply)); }
    }).catch((e) => setErr(e.message));
  }, [id, reload, run, apply]);

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [turns, scenes]);
  useEffect(() => { if (tab === 'outline') void tutor.outline(id).then(setOutline).catch((e) => setErr(e.message)); }, [tab, id, got, turns.length]);

  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    const first = !turns.some((x) => x.who === 'user');
    void run(() => (first ? tutor.start(id, t, apply) : tutor.say(id, t, apply)));
  };
  const newProblem = async () => {
    await tutor.reset(id);
    setTurns([]); setScenes({}); setNotes(null); setWeak([]); setGot(0); setErr('');
  };

  const lastLevel = [...turns].reverse().find((t) => t.who === 'xiaoli')?.hintLevel;
  const item = byId[id];
  const mood = busy && !talking ? 'think' : got > 0 && !busy ? 'wow' : 'happy';
  const started = turns.some((t) => t.who === 'user');
  const wantNotes = () => { setTab('notes'); if (!notes && started) void run(() => tutor.notes(id, apply)); };

  const problemText = useMemo(() => data?.problem ?? turns.find((t) => t.who === 'user')?.text ?? null, [data, turns]);

  if (!data) return <div className="page" style={{ display: 'grid', placeItems: 'center', minHeight: 300 }}>{err ? <p className="error-text">{err}</p> : <Spinner />}</div>;

  return (
    <div className="page">
      <BuddyTabs lessonId={id} />
      <div className="item-head">
        <Link to="/tutor" className="btn sm ghost">← 换一课</Link>
        <span className={`chip ${data.subject}`}>{subjectName(data.subject)} · {data.stage}</span>
        <h1>{data.title}</h1>
        <div className="spacer" />
        {item && <Link to={itemPath(item)} className="btn sm sun">打开{item.kind === 'lab' ? '实验' : '模型'}看看</Link>}
      </div>

      <div className="tutor-layout">
        <div className="card tutor-main">
          <div className="tutor-tabs" role="tablist">
            {([['solve', '解题引导'], ['notes', '总结笔记'], ['outline', '知识点整理']] as [Tab, string][]).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => (k === 'notes' ? wantNotes() : setTab(k))}>{label}</button>
            ))}
          </div>

          {tab === 'solve' && (
            <>
              <div className="bchat-log" ref={log} aria-live="polite">
                {!started && (
                  <div className="tutor-empty">
                    <Xiaoli mood="happy" size={72} />
                    <div>
                      <p><b>把这一课的题发给我。</b>我会先问你、再给你看画面，一步步引导你自己想出来，不会直接给答案。</p>
                      {data.starters.length > 0 && <div className="quick">{data.starters.map((s) => <button key={s} type="button" disabled={busy} onClick={() => void run(() => tutor.start(id, s, apply))}>{s}</button>)}</div>}
                    </div>
                  </div>
                )}
                {problemText && started && <div className="problem-card"><small>这道题</small>{problemText}</div>}
                {turns.map((t) => (
                  <Fragment key={`${t.n}-${t.who}`}>
                    <TBubble t={t} streaming={talking && t === turns[turns.length - 1]} />
                    {t.scene && scenes[t.scene] && <div className="scene-in-chat"><SceneView scene={scenes[t.scene]} /></div>}
                  </Fragment>
                ))}
              </div>
              {err && <p className="error-text" style={{ padding: '0 14px' }}>{err}</p>}
              <div className="composer tutor-composer">
                <textarea className="input" rows={2} value={text} maxLength={1000} disabled={busy}
                  placeholder={started ? '说说你的想法，或者卡在哪了。想到什么就写什么' : '输入题目或问题，Enter 发送'}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                <button type="button" className="btn grape" disabled={busy || !text.trim()} onClick={send}>{busy ? '…' : '发送'}</button>
              </div>
            </>
          )}

          {tab === 'notes' && <NotesPanel notes={notes} busy={busy} err={err} onMake={() => void run(() => tutor.notes(id, apply))} hasChat={started} toSolve={() => setTab('solve')} title={data.title} />}
          {tab === 'outline' && <OutlinePanel outline={outline} lessonId={id} onOpen={() => nav(`/buddy/${id}`)} />}
        </div>

        <aside className="buddy-side">
          <div className="card cast-stage cast-xl">
            <Xiaoli mood={mood} talking={talking} size={130} />
            <div className="mood-tag">{busy ? '在想怎么引导你' : lastLevel ? `第 ${lastLevel} 级 · ${HINT_LABEL[lastLevel]}` : '等你发题'}</div>
          </div>
          <div className="card">
            <h3>你自己想出来的</h3>
            <div className="bar" aria-label={`想出来 ${got} / ${data.coreCount}`}><i style={{ width: `${Math.round((Math.min(got, data.coreCount) / Math.max(1, data.coreCount)) * 100)}%` }} /></div>
            <p className="muted" style={{ fontSize: 13 }}>这一课核心知识点：想出来了 {Math.min(got, data.coreCount)} / {data.coreCount}。{lastLevel && lastLevel >= 3 ? '提示给得越多，说明这里越需要再练。' : '提示是按你的掌握程度给的：越熟悉，提示越少。'}</p>
          </div>
          {weak.length > 0 && (
            <div className="card">
              <h3>还需要再看看</h3>
              <ul className="weak-list">
                {weak.map((w) => <li key={w.edge}><b>{w.title}</b><span className="muted">{w.wrong ? `说错 ${w.wrong} 次` : ''}{w.wrong && w.asked ? ' · ' : ''}{w.asked ? `卡过 ${w.asked} 次` : ''}</span></li>)}
              </ul>
            </div>
          )}
          <div className="card" style={{ display: 'grid', gap: 10 }}>
            <button type="button" className="btn mint" disabled={!started || busy} onClick={wantNotes}>总结笔记</button>
            <button type="button" className="btn" onClick={() => setTab('outline')}>整理知识点</button>
            <button type="button" className="btn sky" onClick={() => nav(`/buddy/${id}`)}>去教小问</button>
          </div>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { if (confirm('换一道新题吗？这道题的对话会清空，你已经想出来的知识点和笔记会保留。')) void newProblem().catch((e) => setErr(e.message)); }}>换一道题</button>
        </aside>
      </div>
    </div>
  );
}

function TBubble({ t, streaming }: { t: TTurn; streaming: boolean }) {
  if (t.who === 'user') return <div className="bmsg me"><div className="bubble-b">{t.text}</div></div>;
  return (
    <div className="bmsg from-xl">
      <div className="avatar-b"><Xiaoli talking={streaming} size={46} /></div>
      <div className="bubble-b">
        <span className="who">小理老师{t.hintLevel ? <em>第 {t.hintLevel} 级 · {HINT_LABEL[t.hintLevel]}</em> : null}</span>
        {t.text || <span className="dots"><i /><i /><i /></span>}
      </div>
    </div>
  );
}

/* ---------------- 总结笔记 ---------------- */

function NotesPanel({ notes, busy, err, onMake, hasChat, toSolve, title }: { notes: Notes | null; busy: boolean; err: string; onMake: () => void; hasChat: boolean; toSolve: () => void; title: string }) {
  if (!notes) {
    return (
      <div className="panel-empty">
        {busy ? <><Spinner /><p className="muted">小理老师在整理笔记……</p></> : hasChat ? (
          <>
            <p>把刚才的对话整理成一页复习笔记：你想明白了什么、哪里还要再看、容易错在哪。</p>
            <button type="button" className="btn mint" onClick={onMake}>生成笔记</button>
          </>
        ) : (
          <>
            <p>先发一道题给小理老师，聊一聊，再来整理笔记。</p>
            <button type="button" className="btn" onClick={toSolve}>去解题</button>
          </>
        )}
        {err && <p className="error-text">{err}</p>}
      </div>
    );
  }
  return (
    <div className="notes">
      <div className="notes-head">
        <h2>{title} · 学习笔记</h2>
        <div className="no-print">
          <button type="button" className="btn sm" disabled={busy} onClick={onMake}>重新整理</button>
          <button type="button" className="btn sm sun" onClick={() => window.print()}>打印 / 存为 PDF</button>
        </div>
      </div>
      {notes.problem && <div className="problem-card"><small>这道题</small>{notes.problem}</div>}
      <h3>今天弄懂的</h3>
      {notes.got.length ? <ul className="note-list ok">{notes.got.map((x) => <li key={x.edge}>{x.line}</li>)}</ul> : <p className="muted">还没有。多说说你的想法，小理老师会记下你自己想出来的。</p>}
      <h3>还要再看看</h3>
      {notes.todo.length ? <ul className="note-list todo">{notes.todo.map((x) => <li key={x.edge}>{x.line}</li>)}</ul> : <p className="muted">没有明显卡住的地方。</p>}
      {notes.traps.length > 0 && <><h3>容易错的地方</h3><ul className="note-list trap">{notes.traps.map((x) => <li key={x}>{x}</li>)}</ul></>}
      <h3>下一步</h3>
      <p>{notes.next}</p>
      <p className="muted" style={{ fontSize: 12 }}>整理于 {new Date(notes.at).toLocaleString('zh-CN')}</p>
    </div>
  );
}

/* ---------------- 知识点整理 ---------------- */

const STATUS: Record<string, [string, string]> = { got: ['想出来了', 'ok'], shown: ['看过提示', 'info'], stuck: ['卡过', 'warn'], new: ['还没学', 'none'] };

function OutlinePanel({ outline, lessonId, onOpen }: { outline: Outline | null; lessonId: string; onOpen: () => void }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [loading, setLoading] = useState('');
  if (!outline) return <div className="panel-empty"><Spinner /></div>;
  const open = async (sid: string) => { setLoading(sid); try { setScene(await tutor.scene(lessonId, sid)); } finally { setLoading(''); } };
  return (
    <div className="outline">
      <p className="muted" style={{ fontSize: 14 }}>{outline.summary ?? '这一课的知识点都列在下面。没想出来的先只给标题：自己想一想，需要时点「看演示」，或者回到解题里让小理老师带你想。'}</p>
      <ol className="outline-list">
        {outline.items.map((it) => {
          const [label, tone] = STATUS[it.status];
          return (
            <li key={it.edge} className={`${it.status} ${it.level}`}>
              <div className="outline-top">
                <b>{it.title}</b>
                <span className={`status ${tone}`}>{label}</span>
                {it.level === 'minor' && <span className="status none">补充</span>}
                {it.due && <span className="status warn">该复习</span>}
              </div>
              {it.text ? <p>{it.text}</p> : <p className="muted locked">还没想出来：先自己想一想，或去解题让小理老师带你。</p>}
              {it.traps.length > 0 && <p className="trap-line">常见的错误想法：{it.traps.join('；')}</p>}
              {it.scenes.length > 0 && (
                <div className="outline-scenes">
                  {it.scenes.map((s) => <button key={s.id} type="button" className="btn sm" disabled={loading === s.id} onClick={() => void open(s.id)}>看演示：{s.title}</button>)}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {scene && <div className="outline-scene"><div className="no-print" style={{ textAlign: 'right' }}><button type="button" className="btn sm ghost" onClick={() => setScene(null)}>收起</button></div><SceneView scene={scene} /></div>}
      <div className="outline-foot">
        <span>互动内容：<Link to={itemPath(byId[outline.toolId])}>{outline.tool}</Link></span>
        <button type="button" className="btn sm sky" onClick={onOpen}>去教小问，检验自己</button>
      </div>
    </div>
  );
}
