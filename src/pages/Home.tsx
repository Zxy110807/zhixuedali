import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { catalog } from '../lib/catalog';
import { useApp } from '../lib/store';
import { sfx } from '../lib/sound';
import { isOfflineApp, nativeBridge } from '../lib/native';
import { Tile } from './Catalog';

const HeroScene = lazy(() => import('../three/HeroScene'));

export default function Home() {
  const { user, stars } = useApp();
  const total = Object.values(stars).reduce((a, b) => a + b, 0);
  const featured = ['sodium', 'chase', 'titration', 'circuit', 'magnetic', 'balance'].map((id) => catalog.find((c) => c.id === id)!);
  const labs = catalog.filter((c) => c.kind === 'lab').length;
  const models = catalog.filter((c) => c.kind === 'model').length;

  return (
    <div className="page">
      {isOfflineApp() && (
        <div className="native-note">
          <span>现在没连服务器：实验和模型可以直接用；登录、小理老师、班级要先连上电脑或学校的服务器。</span>
          <button type="button" onClick={() => nativeBridge()?.openSettings?.()}>连接服务器</button>
        </div>
      )}
      <section className="hero">
        <div>
          <div className="eyebrow">K12 Math · Physics · Chemistry · Biology</div>
          <h1 style={{ marginTop: 14 }}>
            把公式<br />变成<em>能动手</em>的<br /><span className="u">模型</span>
          </h1>
          <p className="hero-sub">
            初高中数学、物理、化学、生物的虚拟实验与解题模型。危险的、缺器材的、肉眼看不见的实验在这里都能做；会背公式却不会做题，就换一个画面去理解。
          </p>
          <div className="hero-cta">
            <Link to="/lab/sodium" className="btn tomato lg" onClick={() => sfx.pop()}>进入实验室</Link>
            <Link to="/model" className="btn lg">看解题模型</Link>
          </div>
          <div className="hero-stats">
            <div><b>{labs}</b><span>虚拟实验</span></div>
            <div><b>{models}</b><span>解题模型</span></div>
            <div><b>{user && total > 0 ? total : 'AI'}</b><span>{user && total > 0 ? '你已获得的星' : '苏格拉底式辅导'}</span></div>
          </div>
        </div>
        <div className="card hero-art">
          <Suspense fallback={null}><HeroScene /></Suspense>
          <div className="hero-badge">
            <span className="hud-chip">实验 01 · 钠与水</span>
            <span className="hud-chip ok">可拖动旋转</span>
          </div>
        </div>
      </section>

      <section className="doors">
        {[
          ['01', '虚拟实验室', '钠与水、浓硫酸稀释、磁场偏转、单摆、金属活动性，器材可抓取、可拖动', '/lab'],
          ['02', '解题模型', '追及看面积，受力看影子，电路看水管', '/model'],
          ['03', '学习搭子', '教小问同学检验自己；找小理老师解题、总结笔记、整理知识点', '/buddy'],
          ['04', '班级', '老师布置任务、投屏授课，学生闯关拿星', '/class'],
        ].map(([idx, title, desc, to]) => (
          <Link key={to} to={to} className="door">
            <div>
              <div className="idx">{idx}</div>
              <h3 style={{ marginTop: 8 }}>{title}</h3>
              <p style={{ marginTop: 6 }}>{desc}</p>
            </div>
            <span className="go">→</span>
          </Link>
        ))}
      </section>

      <div className="section-title"><h2>常用内容</h2><span className="eyebrow">Featured</span></div>
      <div className="strip">
        {featured.map((c) => <div key={c.id} style={{ width: 290 }}><Tile c={c} /></div>)}
      </div>

      <section className="pain" style={{ marginTop: 40 }}>
        <div className="card"><div className="big">01</div><h3>懂了概念，不会做题</h3><p className="muted">公式背下来了，可它在说什么看不见也摸不着。每个模型把一类题换成一个可以拖动的画面。</p></div>
        <div className="card" style={{ background: 'var(--ink)', color: '#fff' }}><div className="big" style={{ color: 'var(--yellow)' }}>02</div><h3>实验容错率低</h3><p style={{ color: 'rgba(255,255,255,.7)' }}>浓硫酸、金属钠，一次失误就可能受伤。在这里可以故意做错，看清后果。</p></div>
        <div className="card"><div className="big">03</div><h3>隔空操作</h3><p className="muted">电脑端打开摄像头，拇指与食指捏合即可隔空抓取实验器材。</p></div>
      </section>
    </div>
  );
}
