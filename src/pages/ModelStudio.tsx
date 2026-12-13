import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { models, type ChatEvent, type ModelData, type ModelTurn } from '../lib/models';
import { subjectName } from '../lib/catalog';
import { sfx } from '../lib/sound';
import { Xiaoli } from '../components/Buddies';
import { ModelView, checksMet } from '../components/ModelView';
import { Spinner } from '../components/ui';

/** 建模的四个阶段，和截图里的"理解概念 → 建立模型 → 用模型解题"对应，多了一步"动手试"。 */
const PHASES = [['explain', '理解概念'], ['build', '建立模型'], ['try', '动手试一试'], ['solve', '用模型解题']] as const;

/**
 * 小理老师建模页：/model-studio/:id。
 * 新建时页面从 location.state.question 拿到问题，开始建模并显示进度；建好后可以调参数、问小理老师、解题、加入目录。
 */
export default function ModelStudio() {
  const { id: routeId } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<ModelData | null>(null);
  const [steps, setSteps] = useState<{ key: string; text: string }[]>([]);
  const [explain, setExplain] = useState('');
  const [building, setBuilding] = useState(false);
  const [failed, setFailed] = useState<{ message: string; detail?: string[] } | null>(null);
  const [values, setValues] = useState<Record<string, number>>({});
  const [done, setDone] = useState<Set<number>>(new Set());
  const [chat, setChat] = useState<ModelTurn[]>([]);
  const [text, setText] = useState('');
  const [talking, setTalking] = useState(false);
  const [err, setErr] = useState('');
  const [answers, setAnswers] = useState<string[]>([]);
  const [checked, setChecked] = useState<{ ok: boolean[]; all: boolean; solution: string | null } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const started = useRef(false);
  const [question, setQuestion] = useState<string>(() => (history.state?.usr as { question?: string } | null)?.question ?? '');
  const log = useRef<HTMLDivElement>(null);

  const adopt = useCallback((d: ModelData) => {
    setData(d); setExplain(d.explain); setChat(d.chat); setSteps(d.progress);
    if (d.spec) setValues(Object.fromEntries(d.spec.params.map((p) => [p.id, p.value])));
    if (d.status === 'failed') setFailed({ message: d.error ?? '这次没能建出模型' });
  }, []);

  // 新建：拿着问题开始建模
  useEffect(() => {
    if (routeId !== 'new' || started.current) return;
    const q = (history.state?.usr as { question?: string } | null)?.question;
    if (!q) { nav('/tutor', { replace: true }); return; }
    started.current = true;
    setQuestion(q);
    history.replaceState({ ...history.state, usr: {} }, '');
    setBuilding(true);
    const t0 = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    let newId = '';
    models.build(q, (e) => {
      if (e.type === 'created') { newId = e.id; nav(`/model-studio/${e.id}`, { replace: true }); }
      if (e.type === 'step') setSteps((s) => [...s, { key: e.key, text: e.text }]);
      if (e.type === 'explain_delta') setExplain((x) => x + e.text);
      if (e.type === 'model') { sfx.success(); }
      if (e.type === 'failed') { setFailed({ message: e.message, detail: e.detail }); sfx.fail(); }
      if (e.type === 'error') setErr(e.message);
    }).then(async () => { if (newId) adopt(await models.get(newId)); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : '网络开小差了，请再试一次'))
      .finally(() => { clearInterval(timer); setBuilding(false); });
    return () => clearInterval(timer);
  }, [routeId, nav, adopt]);

  // 打开已有的模型
  useEffect(() => {
    if (!routeId || routeId === 'new' || started.current) return;
    models.get(routeId).then(adopt).catch((e) => setErr(e.message));
  }, [routeId, adopt]);

  const spec = data?.spec ?? null;
  // 调参数时检查"试一试"
  useEffect(() => {
    if (!spec) return;
    const met = checksMet(spec, values);
    setDone((d) => { const n = new Set(d); let added = false; for (const i of met) if (!n.has(i)) { n.add(i); added = true; } if (added) sfx.ding(); return added ? n : d; });
  }, [spec, values]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' }); }, [chat]);

  const phase = !spec ? (explain && steps.some((s) => s.key === 'build' || s.key.startsWith('repair')) ? 1 : 0) : checked?.all ? 3 : done.size ? 2 : 2;

  const send = async () => {
    const t = text.trim();
    if (!t || !data || talking) return;
    setText(''); setErr(''); setTalking(true);
    const apply = (e: ChatEvent) => {
      if (e.type === 'user_turn') setChat((c) => [...c, e.turn]);
      if (e.type === 'start') setChat((c) => [...c, { who: 'xiaoli', text: '', at: Date.now() }]);
      if (e.type === 'delta') setChat((c) => [...c.slice(0, -1), { ...c[c.length - 1], text: c[c.length - 1].text + e.text }]);
      if (e.type === 'end') { setChat((c) => [...c.slice(0, -1), e.turn]); sfx.pop(); }
      if (e.type === 'error') setErr(e.message);
    };
    try { await models.chat(data.id, t, values, [...done], apply, data.mine ? undefined : chat); } catch (e) { setErr(e instanceof ApiError ? e.message : '网络开小差了'); } finally { setTalking(false); }
  };
  const check = async () => {
    if (!data) return;
    try { const r = await models.check(data.id, answers); setChecked(r); if (r.all) sfx.success(); else sfx.fail(); } catch (e) { setErr((e as Error).message); }
  };
  const publish = async (on: boolean) => {
    if (!data) return;
    try { const r = await models.publish(data.id, on); setData({ ...data, published: r.published }); sfx.pop(); } catch (e) { setErr((e as Error).message); }
  };

  const ownerControls = useMemo(() => !!data?.mine, [data]);

  return (
    <div className="page studio">
      <div className="item-head">
        <Link to="/tutor" className="btn sm ghost">← 小理老师</Link>
        {spec && <span className={`chip ${spec.subject}`}>{subjectName(spec.subject)} · {spec.stage}</span>}
        <h1>{spec?.title ?? '小理老师在建模'}</h1>
        <div className="spacer" />
        {spec && ownerControls && (data?.published
          ? <span className="studio-pub">已加入{spec.kind === 'lab' ? '虚拟实验' : '解题模型'} <button type="button" className="btn sm ghost" onClick={() => void publish(false)}>撤回</button></span>
          : <button type="button" className="btn sm sun" onClick={() => void publish(true)}>加入{spec.kind === 'lab' ? '虚拟实验' : '解题模型'}</button>)}
      </div>

      <ol className="phases">
        {PHASES.map(([k, label], i) => <li key={k} className={i < phase ? 'done' : i === phase ? 'on' : ''}><b>{i + 1}</b>{label}</li>)}
      </ol>

      <div className="studio-q card"><small>你的问题</small>{data?.question ?? question}</div>

      {(explain || building) && (
        <section className="card studio-explain">
          <div className="studio-who"><Xiaoli talking={building && !spec && !steps.some((s) => s.key === 'build')} size={48} /><b>小理老师先讲清概念</b></div>
          {explain ? explain.split(/\n+/).map((p, i) => <p key={i}>{p}</p>) : <p className="muted">正在想怎么讲……</p>}
        </section>
      )}

      {building && !spec && (
        <section className="card studio-wait">
          <Spinner />
          <div>
            <b>正在建立模型，大约需要两三分钟（已等 {elapsed} 秒）</b>
            <ul>{steps.map((s, i) => <li key={i} className={i === steps.length - 1 ? 'now' : 'past'}>{s.text}</li>)}</ul>
            <p className="muted">小理老师会先设计参数和公式，再在每个参数的整个范围里检查一遍，算不出数的地方会自己改掉。可以先读读上面的讲解。</p>
          </div>
        </section>
      )}

      {failed && (
        <section className="card studio-fail">
          <b>{failed.message}</b>
          {failed.detail?.length ? <ul>{failed.detail.map((d) => <li key={d}>{d}</li>)}</ul> : null}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link to="/tutor" state={{ problem: data?.question }} className="btn sm">不用建模，让小理老师直接指导</Link>
            {data?.question && <button type="button" className="btn sm sun" onClick={() => { started.current = false; nav('/model-studio/new', { state: { question: data.question } }); }}>再试一次</button>}
          </div>
        </section>
      )}

      {spec && (
        <>
          <p className="studio-concept"><b>核心概念：</b>{spec.concept}</p>
          <ModelView spec={spec} values={values} onChange={setValues} done={done} />

          <div className="studio-bottom">
            <section className="card studio-chat">
              <h3>边调边问小理老师</h3>
              <div className="studio-log" ref={log}>
                {chat.length === 0 && <p className="muted">拖动参数验证你的想法，有疑问就问。小理老师能看到你现在调成了什么样。</p>}
                {chat.map((t, i) => <div key={i} className={`bmsg ${t.who === 'user' ? 'me' : 'from-xl'}`}>{t.who !== 'user' && <div className="avatar-b"><Xiaoli talking={talking && i === chat.length - 1} size={40} /></div>}<div className="bubble-b">{t.text || <span className="dots"><i /><i /><i /></span>}</div></div>)}
              </div>
              <div className="composer">
                <textarea className="input" rows={2} value={text} maxLength={800} disabled={talking} placeholder="比如：为什么速度相等时距离最大？" onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
                <button type="button" className="btn grape" disabled={talking || !text.trim()} onClick={() => void send()}>{talking ? '…' : '发送'}</button>
              </div>
            </section>

            <section className="card problem">
              <h3>用模型解题</h3>
              <p className="q">{spec.problem.q}</p>
              {spec.problem.fields.map((f, i) => (
                <div key={i} className={`answer-row ${checked ? (checked.ok[i] ? 'ok' : 'bad') : ''}`}>
                  <label htmlFor={`ma-${i}`}>{f.label} =</label>
                  <input id={`ma-${i}`} className="input" inputMode="decimal" style={{ width: 110 }} value={answers[i] ?? ''} onChange={(e) => setAnswers((a) => { const n = [...a]; n[i] = e.target.value; return n; })} onKeyDown={(e) => e.key === 'Enter' && void check()} />
                  {f.unit && <span className="unit">{f.unit}</span>}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}><button type="button" className="btn sm sun" onClick={() => void check()} disabled={checked?.all}>{checked?.all ? '答对了' : '核对答案'}</button></div>
              {checked && !checked.all && <p className="muted" style={{ marginTop: 8, fontSize: 14 }}>提示：{spec.problem.hint || '在模型里把题目的条件调出来，再读出结果。'}</p>}
              {checked?.solution && <p style={{ marginTop: 10, fontSize: 15 }}>{checked.solution}</p>}
              {checked?.all && ownerControls && !data?.published && <p className="studio-offer">这个模型帮你解出来了。要不要把它<button type="button" className="btn sm sun" onClick={() => void publish(true)}>加入{spec.kind === 'lab' ? '虚拟实验' : '解题模型'}</button>，以后在目录里也能找到？</p>}
            </section>
          </div>
        </>
      )}
      {err && <p className="error-text">{err}</p>}
      {!data && !building && !err && routeId !== 'new' && <Spinner />}
    </div>
  );
}
