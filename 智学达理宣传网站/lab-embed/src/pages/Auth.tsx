import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp, type User } from '../lib/store';
import { sfx } from '../lib/sound';
import { Mascot } from '../components/Mascot';

const GRADES = ['七年级', '八年级', '九年级', '高一', '高二', '高三'];

export default function Auth({ mode }: { mode: 'login' | 'register' }) {
  const { setUser } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [role, setRole] = useState<'student' | 'teacher'>(params.get('role') === 'teacher' ? 'teacher' : 'student');
  const [form, setForm] = useState({ username: '', password: '', nickname: '', grade: '八年级' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!/^[A-Za-z0-9_]{3,32}$/.test(form.username)) {
      setErr('账号要 3~32 位，只能用字母、数字或下划线');
      return;
    }
    if (form.password.length < 6) {
      setErr('密码至少 6 位');
      return;
    }
    setBusy(true);
    try {
      const body = mode === 'login' ? { username: form.username, password: form.password } : { ...form, role, grade: role === 'student' ? form.grade : null };
      const { user } = await api<{ user: User }>(`/auth/${mode}`, { body });
      sfx.success();
      setUser(user);
      nav(params.get('next') || (user.role === 'teacher' ? '/class' : '/'), { replace: true });
    } catch (e) {
      sfx.fail();
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <form className="card auth" onSubmit={submit} noValidate>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Mascot size={44} mood={err ? 'oops' : 'happy'} />
          <h1>{mode === 'login' ? '欢迎回来' : '加入智学达理'}</h1>
        </div>
        {mode === 'register' && (
          <div className="role-pick">
            {(['student', 'teacher'] as const).map((r) => (
              <button key={r} type="button" className={role === r ? 'on' : ''} onClick={() => { sfx.tap(); setRole(r); }}>
                <span>{r === 'student' ? '学生' : '教师'}</span>
                <small>{r === 'student' ? '自学 · 闯关 · 加入班级' : '建班 · 布置任务 · 备课'}</small>
              </button>
            ))}
          </div>
        )}
        <label className="field"><span>账号</span>
          <input className="input" value={form.username} onChange={set('username')} autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_]+" placeholder="字母、数字或下划线" />
        </label>
        {mode === 'register' && (
          <label className="field"><span>昵称</span>
            <input className="input" value={form.nickname} onChange={set('nickname')} maxLength={20} placeholder={role === 'teacher' ? '例如：王老师' : '同学们怎么称呼你'} />
          </label>
        )}
        {mode === 'register' && role === 'student' && (
          <label className="field"><span>年级</span>
            <select className="input" value={form.grade} onChange={set('grade')}>{GRADES.map((g) => <option key={g}>{g}</option>)}</select>
          </label>
        )}
        <label className="field"><span>密码</span>
          <input className="input" type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={6} maxLength={72} />
        </label>
        {err && <p className="error-text">{err}</p>}
        <button className="btn sun lg" type="submit" disabled={busy}>{busy ? '请稍候…' : mode === 'login' ? '登录' : '注册'}</button>
        <p className="muted" style={{ textAlign: 'center', fontSize: 14 }}>
          {mode === 'login' ? <>还没有账号？<Link to={`/register${params.toString() ? `?${params}` : ''}`} style={{ textDecoration: 'underline' }}>注册一个</Link></> : <>已有账号？<Link to="/login" style={{ textDecoration: 'underline' }}>去登录</Link></>}
        </p>
      </form>
    </div>
  );
}
