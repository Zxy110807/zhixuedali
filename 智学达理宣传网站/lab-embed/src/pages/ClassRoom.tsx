import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api } from '../lib/api';
import { byId, catalog, itemPath } from '../lib/catalog';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { Say } from '../components/Mascot';
import { Spinner, Stars } from '../components/ui';

type Klass = { id: number; name: string; code: string; students?: number; teacher?: string };
type Assignment = { id: number; item_id: string; note: string | null; due_at: number | null; class_name?: string; stars?: number };
type Detail = {
  class: Klass;
  students: { id: number; nickname: string; username: string; grade: string | null }[];
  assignments: Assignment[];
  progress: { user_id: number; item_id: string; stars: number; attempts: number }[];
};
type ClassWeak = { students: number; weak: { lessonId: string; lesson: string; edge: string; text: string; students: number; asked: number; wrong: number }[] };

export default function ClassRoom() {
  const { user, ready } = useApp();
  if (!ready) return <div className="page"><Spinner /></div>;
  if (!user) return <Navigate to="/login?next=/class" replace />;
  return user.role === 'teacher' ? <TeacherView /> : <StudentView />;
}

function StudentView() {
  const [data, setData] = useState<{ classes: Klass[]; assignments: Assignment[] } | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api<{ classes: Klass[]; assignments: Assignment[] }>('/classes').then(setData).catch((e) => setMsg(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ class: Klass }>('/classes/join', { body: { code } });
      sfx.success();
      setMsg(`已加入「${r.class.name}」`);
      setCode('');
      void load();
    } catch (e) {
      sfx.fail();
      setMsg((e as Error).message);
    }
  };

  return (
    <div className="page">
      <div className="page-head"><h1>我的班级</h1></div>
      <div className="grid-2">
        <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
          <form className="card class-card" onSubmit={join}>
            <h3 style={{ fontSize: 22 }}>输入老师给的班级码</h3>
            <div style={{ display: 'flex', gap: 10 }}>
              <input className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} placeholder="6 位班级码" style={{ letterSpacing: '0.2em', fontFamily: 'var(--num)', fontWeight: 700, fontSize: 22 }} />
              <button className="btn sun" type="submit" disabled={code.length !== 6}>加入</button>
            </div>
            {msg && <p className="muted">{msg}</p>}
          </form>
          {data?.classes.map((c) => (
            <div key={c.id} className="card class-card">
              <h3 style={{ fontSize: 22 }}>{c.name}</h3>
              <p className="muted">{c.teacher}</p>
            </div>
          ))}
        </div>
        <div className="card class-card" style={{ alignContent: 'start' }}>
          <h3 style={{ fontSize: 22 }}>老师布置的任务</h3>
          {!data ? <Spinner /> : data.assignments.length === 0 ? <Say>还没有老师布置的任务。可以先去实验室自由练习。</Say> : (
            data.assignments.map((a) => {
              const c = byId[a.item_id];
              return (
                <Link key={a.id} to={itemPath(c)} className="task" style={{ alignItems: 'center' }}>
                  <span className="tick" style={(a.stars ?? 0) >= 3 ? { background: 'var(--mint)', color: '#fff' } : undefined}>{(a.stars ?? 0) >= 3 ? '✔' : '▶'}</span>
                  <span style={{ flex: 1 }}>
                    <b>{c.title}</b>
                    <span className="muted" style={{ fontSize: 13, display: 'block' }}>{a.class_name}{a.note ? ` · ${a.note}` : ''}{a.due_at ? ` · ${new Date(a.due_at).toLocaleDateString('zh-CN')} 前` : ''}</span>
                  </span>
                  <Stars n={a.stars ?? 0} />
                </Link>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function TeacherView() {
  const [classes, setClasses] = useState<Klass[] | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [weak, setWeak] = useState<ClassWeak | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [assign, setAssign] = useState({ itemId: catalog[0].id, note: '', due: '' });

  const loadClasses = useCallback(async () => {
    const r = await api<{ classes: Klass[] }>('/classes');
    setClasses(r.classes);
    setActive((a) => a ?? r.classes[0]?.id ?? null);
  }, []);
  const loadDetail = useCallback(async (id: number) => setDetail(await api<Detail>(`/classes/${id}`)), []);

  useEffect(() => { void loadClasses().catch((e) => setErr(e.message)); }, [loadClasses]);
  useEffect(() => { if (active) void loadDetail(active).catch((e) => setErr(e.message)); else setDetail(null); }, [active, loadDetail]);
  useEffect(() => {
    setWeak(null);
    if (active) api<ClassWeak>(`/classes/${active}/weak`).then(setWeak).catch(() => setWeak({ students: 0, weak: [] }));
  }, [active]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ class: Klass }>('/classes', { body: { name } });
      sfx.success();
      setName('');
      await loadClasses();
      setActive(r.class.id);
    } catch (e) { setErr((e as Error).message); }
  };

  const addAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    try {
      await api(`/classes/${active}/assignments`, { body: { itemId: assign.itemId, note: assign.note, dueAt: assign.due ? new Date(`${assign.due}T23:59:00`).getTime() : null } });
      sfx.pop();
      setAssign({ ...assign, note: '' });
      void loadDetail(active);
    } catch (e) { setErr((e as Error).message); }
  };

  const removeAssignment = async (aid: number) => {
    if (!active || !confirm('确定撤回这个任务吗？')) return;
    await api(`/classes/${active}/assignments/${aid}`, { method: 'DELETE' });
    void loadDetail(active);
  };

  const removeClass = async () => {
    if (!active || !detail || !confirm(`确定解散「${detail.class.name}」吗？学生进度会保留在他们自己的账号里。`)) return;
    await api(`/classes/${active}`, { method: 'DELETE' });
    setActive(null);
    void loadClasses();
  };

  const starsOf = (uid: number, item: string) => detail?.progress.find((p) => p.user_id === uid && p.item_id === item)?.stars ?? 0;
  const completion = (item: string) => {
    if (!detail?.students.length) return 0;
    return Math.round((detail.students.filter((s) => starsOf(s.id, item) >= 3).length / detail.students.length) * 100);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>我的班级</h1>
        <div style={{ flex: 1 }} />
        <form onSubmit={create} style={{ display: 'flex', gap: 10 }}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="新班级名称，如 高一(3)班" maxLength={30} style={{ width: 230 }} />
          <button className="btn sun" type="submit" disabled={!name.trim()}>创建班级</button>
        </form>
      </div>
      {err && <p className="error-text" style={{ marginBottom: 12 }}>{err}</p>}
      {classes && classes.length === 0 && <Say>先创建一个班级，把 6 位班级码发给学生，他们注册后输入班级码就能加入。</Say>}
      {classes && classes.length > 0 && (
        <div className="filters">
          {classes.map((c) => (
            <button key={c.id} type="button" className={`btn sm ${c.id === active ? 'sun' : ''}`} onClick={() => setActive(c.id)}>{c.name} · {c.students} 人</button>
          ))}
        </div>
      )}
      {detail && (
        <div style={{ display: 'grid', gap: 22 }}>
          <div className="card class-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
            <span>班级码</span><span className="code-badge">{detail.class.code}</span>
            <span className="muted">学生注册后在「我的班级」输入这个码加入</span>
            <div style={{ flex: 1 }} />
            <button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(`加入我的班级「${detail.class.name}」：打开 ${location.origin}${import.meta.env.BASE_URL}class ，输入班级码 ${detail.class.code}`); sfx.ding(); }}>复制邀请语</button>
            <button type="button" className="btn sm ghost" onClick={removeClass}>解散班级</button>
          </div>
          <div className="grid-2">
            <form className="card class-card" onSubmit={addAssignment}>
              <h3 style={{ fontSize: 22 }}>布置任务</h3>
              <label className="field"><span>选择模型或实验</span>
                <select className="input" value={assign.itemId} onChange={(e) => setAssign({ ...assign, itemId: e.target.value })}>
                  {catalog.map((c) => <option key={c.id} value={c.id}>{c.kind === 'lab' ? '实验' : '模型'} · {c.title}（{c.stage}）</option>)}
                </select>
              </label>
              <label className="field"><span>给学生的话（可选）</span>
                <input className="input" value={assign.note} onChange={(e) => setAssign({ ...assign, note: e.target.value })} maxLength={200} placeholder="例如：完成全部闯关并记录数据" />
              </label>
              <label className="field"><span>截止日期（可选）</span>
                <input className="input" type="date" value={assign.due} onChange={(e) => setAssign({ ...assign, due: e.target.value })} />
              </label>
              <button className="btn mint" type="submit">布置</button>
            </form>
            <div className="card class-card" style={{ alignContent: 'start' }}>
              <h3 style={{ fontSize: 22 }}>已布置</h3>
              {detail.assignments.length === 0 && <p className="muted">还没有布置任务</p>}
              {detail.assignments.map((a) => (
                <div key={a.id} className="task" style={{ alignItems: 'center' }}>
                  <span className="tick">{completion(a.item_id) === 100 ? '✔' : ''}</span>
                  <span style={{ flex: 1 }}>
                    <Link to={itemPath(byId[a.item_id])}><b>{byId[a.item_id].title}</b></Link>
                    <span className="muted" style={{ fontSize: 13, display: 'block' }}>完成率 {completion(a.item_id)}%{a.due_at ? ` · ${new Date(a.due_at).toLocaleDateString('zh-CN')} 截止` : ''}</span>
                  </span>
                  <button type="button" className="btn sm ghost" onClick={() => removeAssignment(a.id)}>撤回</button>
                </div>
              ))}
            </div>
          </div>
          <div className="card class-card">
            <h3 style={{ fontSize: 22 }}>全班共性薄弱点</h3>
            <p className="muted" style={{ fontSize: 13 }}>来自学生和小问、小理老师的学习记录：只统计知识点，不含对话内容。</p>
            {!weak ? <Spinner /> : weak.weak.length === 0 ? <p className="muted">暂时没有数据。学生在「学习搭子」里教小问或问小理老师后，这里会出现。</p> : (
              <div>
                {weak.weak.map((w) => (
                  <div key={`${w.lessonId}:${w.edge}`} className="weak-row">
                    <span><b>{w.text}</b></span>
                    <span className="chip sun">{w.students} 人卡在这里</span>
                    <small>{w.lesson}{w.wrong ? ` · 讲错 ${w.wrong} 次` : ''}{w.asked ? ` · 求助 ${w.asked} 次` : ''}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="card class-card">
            <h3 style={{ fontSize: 22 }}>学生进度</h3>
            {detail.students.length === 0 ? <p className="muted">还没有学生加入</p> : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>学生</th>{detail.assignments.map((a) => <th key={a.id}>{byId[a.item_id].title}</th>)}<th>总星数</th></tr>
                  </thead>
                  <tbody>
                    {detail.students.map((s) => (
                      <tr key={s.id}>
                        <td>{s.nickname}<span className="muted" style={{ fontSize: 12 }}> {s.grade}</span></td>
                        {detail.assignments.map((a) => <td key={a.id}><Stars n={starsOf(s.id, a.item_id)} /></td>)}
                        <td>{detail.progress.filter((p) => p.user_id === s.id).reduce((n, p) => n + p.stars, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
