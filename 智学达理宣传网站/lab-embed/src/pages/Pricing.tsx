import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { createOrder, newIdempotencyKey, submitPaymentForm, yuan } from '../lib/payments';
import { sfx } from '../lib/sound';
import { Say } from '../components/Mascot';

type Plan = { name: string; price: string; unit: string; who: string; cta: string; to?: string; hot?: boolean; product?: string; items: string[] };

const PLANS: Plan[] = [
  {
    name: '免费版', price: '0', unit: '', who: '所有学生', cta: '直接开始', to: '/lab',
    items: ['全部虚拟实验与解题模型', '闯关星级与学习记录', '小理老师与小问每天 120 轮对话', '加入老师的班级'],
  },
  {
    name: '学生会员', price: '19', unit: '/月', who: '想天天问的学生', cta: '申请开通', hot: true, product: 'pro',
    items: ['免费版全部内容', '小理老师与小问每天 1500 轮对话', '拍照识题', '变式题无限练', '新模型抢先体验'],
  },
  {
    name: '校园版', price: '30', unit: '/生·年', who: '学校与教研组', cta: '申请免费试用',
    items: ['全校师生账号', '教师备课助手与变式题生成', '班级任务与进度看板', '投屏授课模式', '按校本教材定制模型', '数据本地化部署可选'],
  },
];

const day = (ms: number) => new Date(ms).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

export default function Pricing() {
  const { user, config } = useApp();
  const [form, setForm] = useState({ school: '', contact: '', phone: '', role: '物理老师', size: '500 人以下', note: '' });
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [err, setErr] = useState('');
  const [paying, setPaying] = useState(false);
  const [payErr, setPayErr] = useState('');
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  // 价格和「能不能付款」以服务器为准。
  const pro = config?.payment?.products.find((p) => p.id === 'pro');
  const payEnabled = Boolean(config?.payment?.enabled && pro);

  const buy = async () => {
    setPayErr('');
    setPaying(true);
    try {
      const { order, paymentHtml } = await createOrder('pro', newIdempotencyKey());
      if (!paymentHtml) {
        setPayErr(order.status === 'PAID' ? '这张订单已经付过了，会员已开通。' : '没有拿到收银台表单，请重试。');
        setPaying(false);
        return;
      }
      sfx.pop();
      submitPaymentForm(paymentHtml); // 页面会跳去支付宝收银台
    } catch (e) {
      sfx.fail();
      setPayErr((e as Error).message);
      setPaying(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!form.school.trim()) {
      setErr('请填学校名称');
      return;
    }
    if (!form.contact.trim()) {
      setErr('请填联系人');
      return;
    }
    if (!/^1\d{10}$/.test(form.phone)) {
      setErr('手机号要填 11 位数字，以 1 开头');
      return;
    }
    setState('busy');
    try {
      await api('/leads', { body: form });
      sfx.success();
      setState('done');
    } catch (e) {
      sfx.fail();
      setErr((e as Error).message);
      setState('idle');
    }
  };

  const proAction = (p: Plan) => {
    if (user?.plan === 'school') return <p className="muted">校园版账号已包含全部权益</p>;
    if (!payEnabled) {
      return <a href="#trial" className="btn tomato" onClick={() => setForm((f) => ({ ...f, note: '申请开通学生会员' }))}>{p.cta}</a>;
    }
    if (!user) return <Link to="/login?next=/pricing" className="btn tomato">登录后开通</Link>;
    const isPro = user.plan === 'pro';
    return (
      <>
        <button type="button" className="btn tomato" onClick={buy} disabled={paying}>{paying ? '正在去收银台…' : isPro ? '续费一个月' : '立即开通'}</button>
        {isPro && user.planExpiresAt && <p className="muted" style={{ fontSize: 13 }}>会员有效期至 {day(user.planExpiresAt)}</p>}
        {payErr && <p className="error-text">{payErr}</p>}
      </>
    );
  };

  return (
    <div className="page">
      <div className="page-head"><h1>价格</h1></div>
      <div className="plans">
        {PLANS.map((p) => (
          <div key={p.name} className={`card plan ${p.hot ? 'hot' : ''}`}>
            <h3>{p.name}</h3>
            <p className="muted" style={p.hot ? { color: 'var(--ink)' } : undefined}>{p.who}</p>
            <div className="price">¥{p.product === 'pro' && pro ? yuan(pro.amountCents) : p.price}<small>{p.unit}</small></div>
            <ul>{p.items.map((i) => <li key={i}>{i}</li>)}</ul>
            {p.product === 'pro' ? proAction(p) : p.to ? <Link to={p.to} className="btn">{p.cta}</Link> : (
              <a href="#trial" className={`btn ${p.hot ? 'tomato' : 'sun'}`} onClick={() => setForm((f) => ({ ...f, note: p.name === '学生会员' ? '申请开通学生会员' : f.note }))}>{p.cta}</a>
            )}
          </div>
        ))}
      </div>

      <div className="grid-2" style={{ marginTop: 50 }} id="trial">
        <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
          <h2 style={{ fontSize: 34 }}>学校免费试用一学期</h2>
          <Say>留下联系方式，我们会在两个工作日内联系你，开通一个学期的校园版试用，全校师生都能用。</Say>
          <div className="card" style={{ padding: 18 }}>
            <h3 style={{ fontSize: 20, marginBottom: 8 }}>为什么学校愿意买</h3>
            <p style={{ fontSize: 15 }}>
              一套真实的光学、电学演示器材动辄上千元，危险化学实验还要承担安全风险。校园版按每生每年 30 元计，一个 1000 人的学校一年 3 万元，覆盖数学、物理、化学、生物四科所有年级，老师还能省下备课时间。
            </p>
          </div>
        </div>
        <form className="card class-card" onSubmit={submit} noValidate style={{ padding: 24 }}>
          {state === 'done' ? (
            <Say mood="wow">收到！我们会尽快联系 {form.contact}。</Say>
          ) : (
            <>
              <label className="field"><span>学校名称</span><input className="input" required maxLength={60} value={form.school} onChange={set('school')} /></label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <label className="field"><span>联系人</span><input className="input" required maxLength={20} value={form.contact} onChange={set('contact')} /></label>
                <label className="field"><span>手机号</span><input className="input" required inputMode="tel" pattern="1\d{10}" maxLength={11} value={form.phone} onChange={set('phone')} /></label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <label className="field"><span>身份</span>
                  <select className="input" value={form.role} onChange={set('role')}>{['数学老师', '物理老师', '化学老师', '生物老师', '教研组长', '学校管理者', '家长', '其他'].map((r) => <option key={r}>{r}</option>)}</select>
                </label>
                <label className="field"><span>学生规模</span>
                  <select className="input" value={form.size} onChange={set('size')}>{['500 人以下', '500-1500 人', '1500-3000 人', '3000 人以上'].map((r) => <option key={r}>{r}</option>)}</select>
                </label>
              </div>
              <label className="field"><span>想重点解决的问题（可选）</span><textarea className="input" maxLength={300} value={form.note} onChange={set('note')} /></label>
              {err && <p className="error-text">{err}</p>}
              <button className="btn tomato lg" type="submit" disabled={state === 'busy'}>{state === 'busy' ? '提交中…' : '申请试用'}</button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
