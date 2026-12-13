import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  profileApi, avatarUrl, shrinkImage, TIER_NAME,
  type AnswerResult, type Extension, type ExtensionItem, type Exercise, type PlanItem, type Point,
  type PointDetail, type ProfileData, type Step, type StepType, type SubjectStat, type Tier,
} from '../lib/profile';
import { SUBJECTS, subjectName, type Subject } from '../lib/catalog';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { Folder } from '../components/Folder';
import { Shredder } from '../components/Shredder';
import { Say } from '../components/Mascot';
import { QuestionText, QuestionView } from '../components/QuestionView';
import { Seg, Spinner } from '../components/ui';

const TIERS: Tier[] = ['weak', 'normal', 'strong'];
const TIER_HINT: Record<Tier, string> = {
  weak: '小问没听懂、记错了，或者你求助过小理老师',
  normal: '讲对过，但还不够熟',
  strong: '讲得清楚，小问也记住了',
};
const TYPE_NAME: Record<StepType, string> = { judge: '判断', choice: '选择', fill: '填空', numeric: '计算', order: '排序', reason: '说理' };
const MAX_TRIES = 3;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const short = (t: string, n = 20) => (t.length > n ? `${t.slice(0, n)}…` : t);

export default function Profile() {
  const { user } = useApp();
  const [data, setData] = useState<ProfileData | null>(null);
  const [err, setErr] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(() => {
    profileApi.get().then(setData).catch((e) => setErr(e.message));
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    avatarUrl().then((u) => { if (!alive) { if (u) URL.revokeObjectURL(u); return; } url = u; setAvatar(u); }).catch(() => {});
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [data?.avatar?.updatedAt]);

  const groups = useMemo(() => {
    const m: Record<Tier, Point[]> = { weak: [], normal: [], strong: [] };
    for (const p of data?.points ?? []) m[p.tier].push(p);
    return m;
  }, [data]);

  // 打开的知识点记在网址里：去模型里验证完，按返回还能回到这道题
  const pointKey = params.get('point');
  const active = useMemo(() => {
    const i = pointKey?.indexOf(':') ?? -1;
    return pointKey && i > 0 ? { lessonId: pointKey.slice(0, i), edge: pointKey.slice(i + 1) } : null;
  }, [pointKey]);
  const open = useCallback((lessonId: string, edge: string) => {
    sfx.pop();
    setParams({ point: `${lessonId}:${edge}` }, { replace: true });
  }, [setParams]);
  const close = useCallback(() => setParams({}, { replace: true }), [setParams]);

  return (
    <div className="page">
      <div className="page-head">
        <h1>我的主页</h1>
        <span className="muted">小问和小理老师把你的强项、一般项、薄弱项都记在这里；点文件夹打开看</span>
      </div>
      {err && <p className="error-text" style={{ marginBottom: 14 }}>{err}</p>}
      {!data && !err && <Spinner />}

      {data && (
        <div className="me-layout">
          <div className="me-main">
            {data.stats.points === 0 ? (
              <Say>
                还没有学习记录。去<Link to="/buddy" className="me-link">学习搭子</Link>教小问几课，或者问小理老师几道题，这里就会列出你的强项和薄弱项。
              </Say>
            ) : (
              TIERS.map((t) => (
                <Folder key={t} title={TIER_NAME[t]} hint={TIER_HINT[t]} tone={t} count={groups[t].length} peek={groups[t].map((p) => p.text)}>
                  {groups[t].length === 0 ? (
                    <p className="folder-empty">{t === 'weak' ? '没有薄弱项，很棒。' : t === 'normal' ? '暂时没有一般项。' : '还没有强项：把一个知识点讲清楚，小问也记住了，就算强项。'}</p>
                  ) : (
                    groups[t].map((p) => (
                      <button key={p.key} type="button" className="card point-card" onClick={() => open(p.lessonId, p.edge)}>
                        <span className="point-top">
                          <span className={`chip ${p.subject}`}>{subjectName(p.subject)} · {p.grade}</span>
                          {p.due && <span className="chip sun">该复习</span>}
                          {p.practice.verified ? <span className="chip mint">已过关</span> : p.practice.passed ? <span className="chip">练习完成</span> : null}
                        </span>
                        <span className="point-text">{p.text}</span>
                        <span className="point-foot">
                          <span className="muted">{p.lesson}</span>
                          <span className="muted">{p.reasons.join(' · ')}</span>
                        </span>
                      </button>
                    ))
                  )}
                </Folder>
              ))
            )}

            <PlanSection />
          </div>

          <aside className="me-side">
            <AvatarCard avatar={avatar} nickname={user?.nickname ?? '游客'} onChanged={() => { load(); }} />
            <StatsCard data={data} />
            <StrengthsPanel data={data} onPick={(p) => open(p.lessonId, p.edge)} />
          </aside>
        </div>
      )}

      {active && (
        <PracticeDialog
          lessonId={active.lessonId}
          edge={active.edge}
          onClose={close}
          onChanged={() => { load(); }}
        />
      )}
    </div>
  );
}

/* ---------------- 头像 ---------------- */

function AvatarCard({ avatar, nickname, onChanged }: { avatar: string | null; nickname: string; onChanged: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setMsg('');
    try {
      const { mime, data } = await shrinkImage(f);
      await profileApi.saveAvatar(mime, data);
      sfx.success();
      onChanged();
    } catch (e) {
      sfx.fail();
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };

  return (
    <div className="card me-card me-avatar">
      <div className="me-avatar-pic">
        {avatar ? <img src={avatar} alt="我的头像" /> : <span>{nickname.slice(0, 1)}</span>}
      </div>
      <div className="me-avatar-side">
        <b>{nickname}</b>
        <div className="me-avatar-actions">
          <button type="button" className="btn sm sun" disabled={busy} onClick={() => file.current?.click()}>{busy ? '上传中…' : '换头像'}</button>
          {avatar && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setMsg(''); void profileApi.removeAvatar().then(() => { sfx.pop(); onChanged(); }).catch((e) => setMsg(e.message)); }}>去掉</button>}
        </div>
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        {msg && <span className="error-text">{msg}</span>}
      </div>
    </div>
  );
}

/* ---------------- 概况 ---------------- */

function StatsCard({ data }: { data: ProfileData }) {
  const s = data.stats;
  return (
    <div className="card me-card me-stats-card">
      <h3>学习概况</h3>
      <div className="me-stats">
        <div><b className="num">{s.points}</b><small>知识点</small></div>
        <div><b className="num">{s.lessons}</b><small>学过的课</small></div>
        <div><b className="num">{s.passed}</b><small>练习完成</small></div>
        <div><b className="num">{s.verified}</b><small>已过关</small></div>
      </div>
      {s.due > 0 && <p className="me-due">有 {s.due} 个知识点该复习了：小问快忘了。</p>}
    </div>
  );
}

/* ---------------- 特长与不足 ---------------- */

/** 小理老师的一句话建议：先补最要紧的那一项。 */
function Advice({ data, onPick }: { data: ProfileData; onPick: (p: Point) => void }) {
  const weak = data.points.find((p) => p.tier === 'weak');
  const due = data.points.find((p) => p.due);
  if (weak) {
    return (
      <div className="me-advice">
        <p><b>小理老师的建议：</b>先补「{short(weak.text)}」。{weak.reasons[0]}。</p>
        <button type="button" className="btn sm sun" onClick={() => onPick(weak)}>去练这一项</button>
      </div>
    );
  }
  if (due) {
    return (
      <div className="me-advice">
        <p><b>小理老师的建议：</b>没有薄弱项了。「{short(due.text)}」小问快忘了，先复习一遍。</p>
        <button type="button" className="btn sm sun" onClick={() => onPick(due)}>去复习</button>
      </div>
    );
  }
  if (data.stats.strong > 0) {
    return <p className="me-advice calm"><b>小理老师的建议：</b>眼下没有薄弱项，也不用复习。打开强项，看看往后学的拓展。</p>;
  }
  return null;
}

function StrengthsPanel({ data, onPick }: { data: ProfileData; onPick: (p: Point) => void }) {
  const { points, subjects, stats } = data;
  const bySubject = Object.fromEntries(subjects.map((s) => [s.subject, s])) as Partial<Record<Subject, SubjectStat>>;
  const total = stats.points || 1;
  const tops = points.filter((p) => p.tier === 'strong').sort((a, b) => b.p - a.p).slice(0, 3);
  const weaks = points.filter((p) => p.tier === 'weak').slice(0, 5);
  const dues = points.filter((p) => p.due).slice(0, 3);
  const doing = stats.passed - stats.verified;
  const todo = stats.points - stats.passed;

  return (
    <div className="card me-card me-charts-card">
      <h3>特长与不足</h3>
      <Advice data={data} onPick={onPick} />

      <h4>总体</h4>
      <div className="me-mix" role="img" aria-label={`强项 ${stats.strong} 个，一般项 ${stats.normal} 个，薄弱项 ${stats.weak} 个`}>
        {stats.strong > 0 && <i className="strong" style={{ flexGrow: stats.strong }} />}
        {stats.normal > 0 && <i className="normal" style={{ flexGrow: stats.normal }} />}
        {stats.weak > 0 && <i className="weak" style={{ flexGrow: stats.weak }} />}
      </div>
      <ul className="me-legend">
        <li><i className="strong" />强项 {stats.strong} 个（{pct(stats.strong / total)}）</li>
        <li><i className="normal" />一般项 {stats.normal} 个（{pct(stats.normal / total)}）</li>
        <li><i className="weak" />薄弱项 {stats.weak} 个（{pct(stats.weak / total)}）</li>
      </ul>

      <h4>四科对比</h4>
      <div className="me-subjs">
        {SUBJECTS.map((s) => {
          const st = bySubject[s];
          return (
            <div key={s} className="me-subj">
              <span className={`chip ${s}`}>{subjectName(s)}</span>
              <div className="me-mix sm" aria-hidden="true">
                {!!st?.strong && <i className="strong" style={{ flexGrow: st.strong }} />}
                {!!st?.normal && <i className="normal" style={{ flexGrow: st.normal }} />}
                {!!st?.weak && <i className="weak" style={{ flexGrow: st.weak }} />}
              </div>
              <span className="num me-subj-num" aria-label={`${subjectName(s)}掌握度`}>{st ? pct(st.mastery) : '—'}</span>
              <small>{st ? `${st.total} 个知识点` : '还没有记录'}</small>
            </div>
          );
        })}
      </div>
      <Radar bySubject={bySubject} />
      <p className="muted me-note">每科一条：颜色是强项、一般项、薄弱项各占几个；百分数是小理老师按你讲对、讲错、求助的次数算出的掌握度。</p>

      <h4>最拿手的</h4>
      {tops.length === 0 ? (
        <p className="muted me-none">还没有强项：把一个知识点讲清楚，小问也记住了，就算强项。</p>
      ) : (
        <ul className="me-mini-list">
          {tops.map((p) => (
            <li key={p.key}>
              <button type="button" className="me-mini" onClick={() => onPick(p)}>
                <b>{p.text}</b>
                <span>{p.lesson} · 掌握度 {pct(p.p)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h4>最需要补的</h4>
      {weaks.length === 0 ? (
        <p className="muted me-none">没有薄弱项。</p>
      ) : (
        <ul className="me-mini-list">
          {weaks.map((p) => (
            <li key={p.key}>
              <button type="button" className="me-mini weak" onClick={() => onPick(p)}>
                <b>{p.text}</b>
                <span>{p.lesson}</span>
                <span className="me-mini-why">
                  {p.reasons.join(' · ')}
                  {p.wrong > 0 && ` · 讲错或答错 ${p.wrong} 次`}
                  {p.asked > 0 && ` · 求助 ${p.asked} 次`}
                </span>
                {p.wrongText && <span className="me-mini-wrong">小问还记着：「{p.wrongText}」</span>}
                {p.stuck && <span className="me-mini-stuck">上次卡在：{p.stuck}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      <h4>该复习了（{stats.due}）</h4>
      {dues.length === 0 ? (
        <p className="muted me-none">没有该复习的知识点。</p>
      ) : (
        <ul className="me-mini-list">
          {dues.map((p) => (
            <li key={p.key}>
              <button type="button" className="me-mini" onClick={() => onPick(p)}>
                <b>{p.text}</b>
                <span>{p.lesson} · 小问快忘了</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h4>练习进度</h4>
      <div className="me-mix" role="img" aria-label={`已过关 ${stats.verified} 个，练习完成 ${doing} 个，还没练 ${todo} 个`}>
        {stats.verified > 0 && <i className="strong" style={{ flexGrow: stats.verified }} />}
        {doing > 0 && <i className="normal" style={{ flexGrow: doing }} />}
        {todo > 0 && <i className="todo" style={{ flexGrow: todo }} />}
      </div>
      <ul className="me-legend">
        <li><i className="strong" />已过关 {stats.verified} 个</li>
        <li><i className="normal" />练习完成、还没过关 {doing} 个</li>
        <li><i className="todo" />还没练 {todo} 个</li>
      </ul>
    </div>
  );
}

/** 四科能力图：每科一个方向，越往外越熟。 */
function Radar({ bySubject }: { bySubject: Partial<Record<Subject, SubjectStat>> }) {
  const R = 62;
  const cx = 100;
  const cy = 92;
  const axes = SUBJECTS.map((s, i) => {
    const a = (Math.PI * 2 * i) / SUBJECTS.length - Math.PI / 2;
    return { s, x: Math.cos(a), y: Math.sin(a), v: bySubject[s]?.mastery ?? 0 };
  });
  const at = (ax: (typeof axes)[number], k: number) => `${(cx + ax.x * R * k).toFixed(1)},${(cy + ax.y * R * k).toFixed(1)}`;
  const shape = axes.map((ax) => at(ax, ax.v)).join(' ');
  return (
    <svg className="me-radar" viewBox="0 0 200 184" role="img" aria-label="四科掌握度雷达图">
      {[0.25, 0.5, 0.75, 1].map((k) => (
        <polygon key={k} points={axes.map((ax) => at(ax, k)).join(' ')} fill={k === 1 ? '#fff' : 'none'} stroke="rgba(21,20,26,.16)" strokeWidth="1" />
      ))}
      {axes.map((ax) => <line key={ax.s} x1={cx} y1={cy} x2={cx + ax.x * R} y2={cy + ax.y * R} stroke="rgba(21,20,26,.16)" strokeWidth="1" />)}
      <polygon points={shape} fill="rgba(47,91,234,.22)" stroke="var(--cobalt)" strokeWidth="2.5" strokeLinejoin="round" />
      {axes.map((ax) => <circle key={ax.s} cx={cx + ax.x * R * ax.v} cy={cy + ax.y * R * ax.v} r="3.5" fill="var(--cobalt)" stroke="#fff" strokeWidth="1.5" />)}
      {axes.map((ax) => (
        <text key={ax.s} x={cx + ax.x * (R + 18)} y={cy + ax.y * (R + 14) + 4} textAnchor="middle" fontSize="13" fontWeight="700" fill="#15141a">
          {subjectName(ax.s)}
        </text>
      ))}
    </svg>
  );
}

/* ---------------- 梯度练习 ---------------- */

const NOTE_TEXT = {
  offline: '现在没连上大模型，这题按要点关键词判分。',
  quota: '今天用大模型判分的次数用完了，这题按要点关键词判分。',
  error: '大模型这次没判成，这题按要点关键词判分。',
};

function PracticeDialog({ lessonId, edge, onClose, onChanged }: { lessonId: string; edge: string; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<PointDetail | null>(null);
  const [results, setResults] = useState<Record<string, AnswerResult>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [check, setCheck] = useState('');

  useEffect(() => {
    setDetail(null); setResults({}); setErr(''); setCheck('');
    profileApi.point(lessonId, edge).then(setDetail).catch((e) => setErr(e.message));
  }, [lessonId, edge]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const apply = (stepId: string, r: AnswerResult) => {
    setDetail((d) => (d ? { ...d, steps: r.steps, passed: r.passed } : d));
    setResults((prev) => ({ ...prev, [stepId]: r }));
  };

  const answer = async (stepId: string, value: string) => {
    if (busy) return;
    setBusy(stepId);
    try {
      const r = await profileApi.answer(lessonId, edge, stepId, value);
      apply(stepId, r);
      if (r.correct) sfx.ding(); else sfx.fail();
      if (r.passed && !detail?.passed) { sfx.success(); onChanged(); }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const self = async (stepId: string) => {
    if (busy) return;
    setBusy(stepId);
    try {
      const r = await profileApi.self(lessonId, edge, stepId);
      apply(stepId, r);
      sfx.success();
      if (r.passed && !detail?.passed) onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const verify = async () => {
    setBusy('verify'); setCheck('');
    try {
      const r = await profileApi.verify(lessonId, edge);
      if (r.verified) {
        sfx.success();
        setDetail((d) => (d ? { ...d, verified: true } : d));
        onChanged();
      } else {
        sfx.fail();
        setCheck(r.message ?? '小问还没有真正听懂，再讲一遍试试');
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const done = detail?.steps.filter((s) => s.answered?.correct).length ?? 0;
  const started = detail?.steps.some((s) => s.answered) ?? false;
  // 强项看拓展；练过的题留在这里，可以再复习一遍
  const showSteps = !!detail && (detail.point.tier !== 'strong' || started);

  return (
    <div className="me-modal-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="card me-modal" role="dialog" aria-modal="true" aria-label="知识点练习">
        <div className="me-modal-head">
          <div>
            <span className={`chip ${detail?.point.subject ?? ''}`}>{detail ? `${subjectName(detail.point.subject)} · ${detail.point.grade}` : '知识点'}</span>
            <h2>{detail?.point.text ?? '加载中…'}</h2>
            {detail && <p className="muted">{detail.point.lesson} · {detail.point.reasons.join(' · ')}</p>}
          </div>
          <div className="me-modal-tools">
            {detail && <Link to={detail.point.path} className="btn sm sky">打开{detail.point.kind === 'lab' ? '实验' : '模型'}</Link>}
            <button type="button" className="btn sm ghost" onClick={onClose} aria-label="关闭">关闭</button>
          </div>
        </div>

        {err && <p className="error-text">{err}</p>}
        {!detail && !err && <Spinner />}

        {detail && (
          <div className="me-modal-body">
            {detail.verified && <p className="me-pass">这一项已经过关：小问真正听懂了。</p>}

            {showSteps && (
              <>
                <ol className="me-track" aria-label="梯度练习的进度">
                  {detail.steps.map((s, i) => (
                    <li key={s.id} className={s.answered?.correct ? 'ok' : s.answered ? 'no' : ''}>
                      <span className="num">{i + 1}</span>{s.goal || TYPE_NAME[s.type]}
                    </li>
                  ))}
                </ol>
                <p className="me-progress">
                  已答对 {done} / {detail.steps.length} 题。
                  {detail.verified ? '题目留在这里，可以再复习一遍。' : detail.passed ? '再把这一条讲给小问听，他听懂了才算过关。' : '由浅入深，全部答对后，再把这一条讲给小问听。'}
                </p>
                {detail.steps.map((s, i) => (
                  <StepCard key={s.id} step={s} n={i + 1} busy={busy === s.id} result={results[s.id]}
                    onAnswer={(v) => void answer(s.id, v)} onSelf={() => void self(s.id)} />
                ))}
                {detail.passed && !detail.verified && (
                  <div className="me-verify">
                    <p><b>练习全部答对了。</b>现在回去把这一条用自己的话讲给小问听，讲完再回来检验。</p>
                    <div className="me-verify-actions">
                      <Link to={`/buddy/${lessonId}?verify=${edge}`} className="btn sun">去讲给小问听</Link>
                      <button type="button" className="btn mint" disabled={!!busy} onClick={() => void verify()}>我讲完了，来检验</button>
                    </div>
                    {check && <p className="error-text">{check}</p>}
                  </div>
                )}
              </>
            )}

            {!showSteps && <p className="me-progress">这是强项，不用再刷基础题。往下看拓展：新的知识点、配套模型和挑战题。</p>}
            {detail.extension && <ExtensionBlock ext={detail.extension} />}
          </div>
        )}
      </div>
    </div>
  );
}

function StepCard({ step, n, busy, result, onAnswer, onSelf }: {
  step: Step; n: number; busy: boolean; result?: AnswerResult; onAnswer: (v: string) => void; onSelf: () => void;
}) {
  const [hintN, setHintN] = useState(0);
  const [vals, setVals] = useState<string[]>([]);
  const [num, setNum] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [text, setText] = useState('');

  const ok = !!step.answered?.correct;
  const tries = step.answered?.tries ?? 0;
  const exhausted = step.type === 'reason' && !ok && (tries >= MAX_TRIES || !!step.answer);
  const feedback = result?.feedback || step.answered?.feedback || '';
  const refAnswer = result?.answer || step.answer || '';
  const refExplain = result?.explain || step.explain || '';
  const isLab = step.model?.path.startsWith('/lab/');

  const toggle = (i: number) => {
    sfx.tap();
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  };
  const submit = (v: string) => { if (!busy) onAnswer(v); };

  return (
    <div className={`me-step ${ok ? 'ok' : step.answered ? 'no' : ''}`}>
      <p className="me-step-q">
        <span className="num">第 {n} 题</span>
        <span className="me-step-type">{TYPE_NAME[step.type]}</span>
        {step.goal && <span className="me-step-goal">{step.goal}</span>}
      </p>

      {step.type === 'fill' ? (
        <p className="me-step-text">
          {step.q.split(/____/).map((t, i) => (
            <span key={i}>
              {t}
              {i < step.blanks && (
                <input className="me-input" value={vals[i] ?? ''} maxLength={30} disabled={busy || ok || exhausted}
                  aria-label={`第 ${i + 1} 个空`}
                  onChange={(e) => setVals((v) => { const next = [...v]; next[i] = e.target.value; return next; })}
                  onKeyDown={(e) => { if (e.key === 'Enter') submit(JSON.stringify(vals.slice(0, step.blanks))); }} />
              )}
            </span>
          ))}
        </p>
      ) : (
        <p className="me-step-text"><QuestionText q={step.q} /></p>
      )}

      {!ok && !exhausted && step.hints.length > 0 && (
        <div className="me-hints">
          {step.hints.slice(0, hintN).map((h, i) => <p key={i}><b>提示 {i + 1}：</b>{h}</p>)}
          {hintN < step.hints.length && (
            <button type="button" className="me-link-btn" onClick={() => { sfx.tap(); setHintN((k) => k + 1); }}>
              看提示（还有 {step.hints.length - hintN} 条）
            </button>
          )}
        </div>
      )}

      {/* 作答 */}
      {!ok && !exhausted && (step.type === 'judge' || step.type === 'choice') && (
        <div className={`me-options ${step.type === 'choice' ? 'col' : ''}`}>
          {step.options.map((o) => (
            <button key={o} type="button" className={`btn sm ${step.answered?.value === o ? 'sun' : ''}`} disabled={busy} onClick={() => submit(o)}>{o}</button>
          ))}
        </div>
      )}
      {!ok && !exhausted && step.type === 'numeric' && (
        <div className="me-answer-row">
          <input className="me-input num" inputMode="decimal" value={num} maxLength={24} disabled={busy} placeholder="填数字" aria-label="答案"
            onChange={(e) => setNum(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(num); }} />
          <span className="me-unit">{step.unit}</span>
          <button type="button" className="btn sm mint" disabled={busy || !num.trim()} onClick={() => submit(num)}>提交</button>
        </div>
      )}
      {!ok && !exhausted && step.type === 'fill' && (
        <div className="me-answer-row">
          <button type="button" className="btn sm mint" disabled={busy || vals.slice(0, step.blanks).some((v) => !v?.trim())} onClick={() => submit(JSON.stringify(vals.slice(0, step.blanks)))}>提交</button>
        </div>
      )}
      {!ok && !exhausted && step.type === 'order' && (
        <>
          <ol className="me-order">
            {step.options.map((o, i) => {
              const pos = picked.indexOf(i);
              return (
                <li key={i}>
                  <button type="button" className={`me-order-item ${pos >= 0 ? 'on' : ''}`} disabled={busy} aria-pressed={pos >= 0} onClick={() => toggle(i)}>
                    <span className="me-order-n num">{pos >= 0 ? pos + 1 : ''}</span>
                    <span>{o}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="me-answer-row">
            <button type="button" className="btn sm mint" disabled={busy || picked.length !== step.options.length} onClick={() => submit(JSON.stringify(picked))}>提交</button>
            <button type="button" className="btn sm ghost" disabled={busy || picked.length === 0} onClick={() => setPicked([])}>重排</button>
            <span className="muted me-order-tip">按正确的先后顺序点一遍</span>
          </div>
        </>
      )}
      {!ok && !exhausted && step.type === 'reason' && (
        <>
          <textarea className="me-textarea" rows={3} maxLength={600} value={text} disabled={busy} placeholder="用自己的话写一两句" aria-label="你的回答"
            onChange={(e) => setText(e.target.value)} />
          <div className="me-answer-row">
            <button type="button" className="btn sm mint" disabled={busy || text.trim().length < 2} onClick={() => submit(text)}>{busy ? '判分中…' : '提交'}</button>
            {tries > 0 && <span className="muted">还能再试 {MAX_TRIES - tries} 次</span>}
          </div>
        </>
      )}

      {/* 结果 */}
      {ok && (
        <p className="me-step-ok">
          {step.answered?.gradedBy === 'self' ? '已经对照参考答案自己确认。' : '答对了。'}{feedback}{step.type === 'judge' ? '' : refExplain}
        </p>
      )}
      {!ok && step.type !== 'reason' && result && !result.correct && (
        <p className="me-step-no">还不对，正确答案是「{result.answer}」。{result.explain}</p>
      )}
      {!ok && step.type === 'reason' && feedback && <p className="me-step-no">{feedback}</p>}
      {!ok && step.type === 'reason' && result?.note && <p className="muted me-step-note">{NOTE_TEXT[result.note]}</p>}
      {exhausted && (
        <div className="me-step-ref">
          <p><b>参考作答：</b>{refAnswer}</p>
          {refExplain && <p className="muted">{refExplain}</p>}
          <button type="button" className="btn sm mint" disabled={busy} onClick={onSelf}>我弄懂了</button>
        </div>
      )}

      {step.model && (
        <p className="me-step-model">
          <b>在模型里验证：</b>{step.model.text}
          <Link to={step.model.path} className="me-link">打开{isLab ? '实验' : '模型'}</Link>
        </p>
      )}
      {step.source && <p className="me-step-src">出处：{step.source}</p>}
    </div>
  );
}

/* ---------------- 强项拓展 ---------------- */

function ExtensionBlock({ ext }: { ext: Extension }) {
  return (
    <div className="me-ext">
      <h3>拓展延伸</h3>
      <p className="muted">这一项你讲得很清楚。下面是往后要学的知识点、配套模型和挑战题。</p>
      {ext.items.map((it) => <ExtensionCard key={it.id} it={it} />)}
    </div>
  );
}

function ExtensionCard({ it }: { it: ExtensionItem }) {
  return (
    <div className="me-ext-item">
      <div className="me-ext-top">
        <span className="chip">{it.grade}</span>
        <b>{it.title}</b>
        <Link to={it.path} className="btn sm sky">打开{it.kind === 'lab' ? '实验' : '模型'}</Link>
      </div>
      <p className="me-ext-why">{it.why}</p>
      <h4>延伸知识点</h4>
      <ul className="me-ext-points">
        {it.points.map((p, i) => <li key={i}><b>{p.title}：</b>{p.text}</li>)}
      </ul>
      <h4>在模型里怎么用</h4>
      <p className="me-ext-model">{it.model.text}</p>
      <h4>挑战题</h4>
      {it.exercises.map((ex, i) => <ExerciseCard key={ex.id} ex={ex} n={i + 1} />)}
    </div>
  );
}

function ExerciseCard({ ex, n }: { ex: Exercise; n: number }) {
  const [hint, setHint] = useState(false);
  const [shown, setShown] = useState(false);
  return (
    <div className="me-ext-q">
      <p><span className="num">挑战 {n}</span><QuestionText q={ex.q} /></p>
      {ex.type === 'choice' && <p className="muted me-ext-opts">{ex.options.join(' / ')}</p>}
      {ex.type === 'order' && (
        <ol className="q-order">
          {ex.options.map((o, k) => <li key={k}><span className="q-box" aria-hidden="true" />{o}</li>)}
        </ol>
      )}
      {ex.type === 'numeric' && <p className="muted me-ext-opts">（单位：{ex.unit}）</p>}
      <div className="me-ext-actions">
        {ex.hints.length > 0 && <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setHint((h) => !h); }}>{hint ? '收起提示' : '看提示'}</button>}
        {!shown && <button type="button" className="btn sm" onClick={() => { sfx.pop(); setShown(true); }}>看答案</button>}
      </div>
      {hint && ex.hints.map((h, i) => <p key={i} className="me-step-hint">提示 {i + 1}：{h}</p>)}
      {shown && <p className="me-step-ok">答案：{ex.answer}。{ex.explain}</p>}
    </div>
  );
}

/* ---------------- 复习计划 ---------------- */

function PlanSection() {
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(7);
  const [perDay, setPerDay] = useState(3);
  const [form, setForm] = useState({ title: '', note: '', day: '' });
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({});
  const touched = useRef(false);

  useEffect(() => { profileApi.plan().then((r) => setItems(r.items)).catch((e) => setErr(e.message)); }, []);

  const build = async () => {
    setBusy(true); setErr('');
    try {
      const r = await profileApi.buildPlan(days, perDay);
      touched.current = false;
      setItems(r.items);
      sfx.success();
    } catch (e) {
      sfx.fail();
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setBusy(true); setErr('');
    try {
      const r = await profileApi.addItem(form.title.trim(), form.note.trim(), form.day ? Number(form.day) : null);
      setItems((prev) => [...(prev ?? []), r.item]);
      setForm({ title: '', note: '', day: '' });
      sfx.pop();
    } catch (err2) {
      setErr((err2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = (id: number) => {
    setItems((prev) => (prev ?? []).filter((x) => x.id !== id));
    profileApi.removeItem(id).catch((e) => {
      setErr(e.message);
      profileApi.plan().then((r) => setItems(r.items)).catch(() => {});
    });
  };

  const grouped = useMemo(() => {
    const m = new Map<number | null, PlanItem[]>();
    for (const it of items ?? []) {
      const k = it.day ?? null;
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return [...m.entries()].sort((a, b) => (a[0] ?? 999) - (b[0] ?? 999));
  }, [items]);

  // 默认只打开第一天；自己点过之后就按自己点的来
  useEffect(() => {
    if (touched.current || !grouped.length) return;
    setOpenDays({ [String(grouped[0][0])]: true });
  }, [grouped]);

  const toggleDay = (key: string) => {
    touched.current = true;
    sfx.tap();
    setOpenDays((o) => ({ ...o, [key]: !o[key] }));
  };
  const allOpen = grouped.length > 0 && grouped.every(([d]) => openDays[String(d)]);
  const toggleAll = () => {
    touched.current = true;
    sfx.tap();
    setOpenDays(Object.fromEntries(grouped.map(([d]) => [String(d), !allOpen])));
  };
  const qCount = (list: PlanItem[]) => list.reduce((n, it) => n + (it.detail.questions?.length ?? 0), 0);

  return (
    <section className="me-plan">
      <div className="me-plan-head">
        <h2>复习计划</h2>
        <span className="muted">小理老师按你的薄弱项排好每天练什么；也可以自己加</span>
      </div>

      <div className="card me-plan-build">
        <div className="me-plan-row">
          <span>排几天</span>
          <Seg value={String(days)} onChange={(v) => setDays(Number(v))} options={[['3', '3 天'], ['5', '5 天'], ['7', '7 天'], ['14', '14 天']]} />
        </div>
        <div className="me-plan-row">
          <span>每天几项</span>
          <Seg value={String(perDay)} onChange={(v) => setPerDay(Number(v))} options={[['2', '2 项'], ['3', '3 项'], ['4', '4 项']]} />
        </div>
        <div className="me-plan-actions">
          <button type="button" className="btn sun" disabled={busy} onClick={() => void build()}>让小理老师排计划</button>
          {items && items.length > 0 && <Link to="/me/plan" className="btn">打开练习单（可打印）</Link>}
          {grouped.length > 1 && <button type="button" className="btn ghost" onClick={toggleAll}>{allOpen ? '全部收起' : '全部展开'}</button>}
        </div>
        {err && <p className="error-text">{err}</p>}
      </div>

      {!items && !err && <Spinner />}
      {items && items.length === 0 && <p className="muted">还没有计划。点上面的按钮让小理老师排一份，或者在下面自己加一条。</p>}

      {grouped.map(([day, list]) => {
        const key = String(day);
        const open = !!openDays[key];
        return (
          <div key={key} className="me-day" data-open={open || undefined}>
            <button type="button" className="me-day-head" aria-expanded={open} onClick={() => toggleDay(key)}>
              <span className="me-day-caret" aria-hidden="true" />
              <b>{day ? `第 ${day} 天` : '随时做'}</b>
              <span className="muted">{list.length} 项{qCount(list) > 0 ? ` · ${qCount(list)} 道题` : ''}</span>
              <span className="pill">{open ? '收起' : '展开'}</span>
            </button>
            <div className="me-day-body" inert={!open}>
              <div className="me-day-clip">
                <div className="me-day-list">
                  {list.map((it) => <PlanRow key={it.id} it={it} onDone={() => remove(it.id)} />)}
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <form className="card me-plan-add" onSubmit={add}>
        <h3>自己加一条</h3>
        <label className="field"><span>要做什么</span>
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={80} placeholder="例如：把欧姆定律的实验重新做一遍" />
        </label>
        <div className="me-plan-add-row">
          <label className="field"><span>备注（可选）</span>
            <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={300} placeholder="例如：重点看滑动变阻器怎么调" />
          </label>
          <label className="field me-plan-day"><span>第几天（可选）</span>
            <input className="input" type="number" min={1} max={60} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} />
          </label>
        </div>
        <button className="btn mint" type="submit" disabled={busy || !form.title.trim()}>加到计划里</button>
      </form>
    </section>
  );
}

function PlanRow({ it, onDone }: { it: PlanItem; onDone: () => void }) {
  const [qOpen, setQOpen] = useState(false);
  const qs = it.detail.questions ?? [];
  return (
    <Shredder onDone={onDone}>
      {(start, shredding) => (
        <div className="card plan-row">
          <div className="plan-main">
            <div className="plan-top">
              <span className={`chip ${it.source === 'tutor' ? 'mint' : ''}`}>{it.source === 'tutor' ? '小理老师排的' : '我自己写的'}</span>
              {it.detail.tier && <span className={`chip tier-${it.detail.tier}`}>{TIER_NAME[it.detail.tier]}</span>}
              {it.detail.review && <span className="chip">复习</span>}
            </div>
            <b>{it.title}</b>
            {it.detail.note && <p className="muted">{it.detail.note}</p>}
            {qs.length > 0 && (
              <button type="button" className="me-link-btn" aria-expanded={qOpen} onClick={() => { sfx.tap(); setQOpen((o) => !o); }}>
                {qOpen ? '收起题目' : `看这 ${qs.length} 道题`}
              </button>
            )}
            {qOpen && !shredding && (
              <ol className="plan-qs">
                {qs.map((q, i) => <li key={i}><QuestionView q={q} /></li>)}
              </ol>
            )}
          </div>
          <button type="button" className="btn sm mint" disabled={shredding} onClick={start}>完成</button>
        </div>
      )}
    </Shredder>
  );
}
