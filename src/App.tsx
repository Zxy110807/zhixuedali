import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './lib/store';
import { sfx, useMuted } from './lib/sound';
import { nativeBridge } from './lib/native';
import { GestureButton } from './lib/gesture';
import { Mascot, Say } from './components/Mascot';
import { Spinner } from './components/ui';
import Home from './pages/Home';
import Catalog from './pages/Catalog';
import { catalog } from './lib/catalog';

const TutorStudy = lazy(() => import('./pages/Tutor'));
const ModelStudio = lazy(() => import('./pages/ModelStudio'));
const TutorHome = lazy(() => import('./pages/Tutor').then((m) => ({ default: m.TutorHome })));
const ClassRoom = lazy(() => import('./pages/ClassRoom'));
const Auth = lazy(() => import('./pages/Auth'));
const Pricing = lazy(() => import('./pages/Pricing'));
const Studio = lazy(() => import('./pages/Studio'));
const BuddyStudy = lazy(() => import('./pages/Buddy'));
const BuddyHome = lazy(() => import('./pages/Buddy').then((m) => ({ default: m.BuddyHome })));
/**
 * 实验和模型页面按文件自动注册：src/labs/Xxx.tsx、src/models/Xxx.tsx 里的默认导出，
 * 文件名转小写后就是 catalog 里的 id（PhScale.tsx → phscale）。
 */
const files = import.meta.glob<{ default: React.ComponentType }>(['./labs/*.tsx', './models/*.tsx']);
const pageOf = Object.fromEntries(Object.entries(files).map(([path, load]) => [path.replace(/^.*\/(\w+)\.tsx$/, '$1').toLowerCase(), lazy(load)]));
const labs = catalog.filter((c) => c.kind === 'lab' && pageOf[c.id]).map((c) => c.id);
const models = catalog.filter((c) => c.kind === 'model' && pageOf[c.id]).map((c) => c.id);

function Brand() {
  return (
    <Link to="/" className="brand" onClick={() => sfx.pop()}>
      <span className="brand-tile"><img src={`${import.meta.env.BASE_URL}logo.png`} alt="" width="40" height="26" /></span>
      智学达理<small>LAB</small>
    </Link>
  );
}

function MuteButton() {
  const muted = useMuted();
  return (
    <button type="button" className="btn icon sm" style={{ width: 40, height: 40 }} aria-label={muted ? '打开音效' : '关闭音效'}
      onClick={() => { sfx.setMuted(!muted); if (muted) sfx.pop(); }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
        {muted ? <path d="M17 9l5 6M22 9l-5 6" /> : <path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12" />}
      </svg>
    </button>
  );
}

/** 只在手机安装包里出现：改服务器地址。 */
function ServerButton() {
  const bridge = nativeBridge();
  if (!bridge?.openSettings) return null;
  return (
    <button type="button" className="btn icon sm" style={{ width: 40, height: 40 }} aria-label="服务器地址"
      onClick={() => bridge.openSettings?.()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="7" rx="2" />
        <rect x="3" y="13" width="18" height="7" rx="2" />
        <path d="M7 7.5h.01M7 16.5h.01" />
      </svg>
    </button>
  );
}

function UserMenu() {
  const { user, logout } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);
  if (!user) return <Link to="/login" className="btn sm sun">登录</Link>;
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="avatar" onClick={() => setOpen((o) => !o)} aria-label="账户菜单" style={user.role === 'teacher' ? { background: 'var(--grape)' } : undefined}>
        {user.nickname.slice(0, 1)}
      </button>
      {open && (
        <div className="menu-pop card">
          <div style={{ padding: '6px 12px' }}><b>{user.nickname}</b><div className="muted" style={{ fontSize: 13 }}>{user.role === 'teacher' ? '教师' : user.grade || '学生'} · @{user.username}</div></div>
          <Link to="/class" onClick={() => setOpen(false)}>我的班级</Link>
          <Link to="/pricing" onClick={() => setOpen(false)}>升级会员</Link>
          <button type="button" onClick={async () => { setOpen(false); await logout(); nav('/'); }}>退出登录</button>
        </div>
      )}
    </div>
  );
}

const TABS: [string, string, React.ReactNode][] = [
  ['/', '首页', <path key="h" d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />],
  ['/lab', '实验', <path key="l" d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />],
  ['/model', '模型', <path key="m" d="M3 20h18L21 6z" />],
  ['/studio', '实验室', <><path key="a" d="M3 11h18M5 11v9M19 11v9" /><path key="b" d="M9 11V7h2v4M14 11V4h2v7" /></>],
  ['/buddy', '搭子', <><circle key="c" cx="12" cy="12" r="8" /><path key="d" d="M9 11h.01M15 11h.01M9 15q3 2 6 0" /></>],
  ['/class', '班级', <><rect key="r" x="3" y="5" width="18" height="12" rx="2" /><path key="p" d="M12 17v3M8 20h8" /></>],
];

function NotFound() {
  return (
    <div className="page" style={{ display: 'grid', justifyItems: 'center', gap: 20, paddingTop: 60 }}>
      <Say mood="oops">页面不存在。</Say>
      <Link to="/" className="btn sun">回到首页</Link>
    </div>
  );
}

export default function App() {
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  // 部署在子目录时，地址里会多出一段前缀，判断当前页面要先把它去掉
  const base = import.meta.env.BASE_URL;
  const path = base !== '/' && loc.pathname.startsWith(base) ? loc.pathname.slice(base.length - 1) : loc.pathname;

  return (
    <>
      <header className="topbar">
        <Brand />
        <nav className="nav">
          <NavLink to="/lab">虚拟实验</NavLink>
          <NavLink to="/model">解题模型</NavLink>
          <NavLink to="/studio">自由实验室</NavLink>
          <NavLink to="/buddy" className={() => (/^\/(buddy|tutor|model-studio)/.test(path) ? 'active' : '')}>学习搭子</NavLink>
          <NavLink to="/class">班级</NavLink>
          <NavLink to="/pricing">订阅</NavLink>
        </nav>
        <div className="spacer" />
        <div className="topbar-actions">
          <span className="hide-m"><GestureButton /></span>
          <ServerButton />
          <MuteButton />
          <UserMenu />
        </div>
      </header>
      <main className="app-main">
        <Suspense fallback={<div className="page" style={{ display: 'grid', placeItems: 'center', minHeight: 300 }}><Mascot mood="think" /><Spinner /></div>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/lab" element={<Catalog kind="lab" />} />
            <Route path="/model" element={<Catalog kind="model" />} />
            <Route path="/studio" element={<Studio />} />
            {labs.map((id) => { const P = pageOf[id]; return <Route key={id} path={`/lab/${id}`} element={<P />} />; })}
            {models.map((id) => { const P = pageOf[id]; return <Route key={id} path={`/model/${id}`} element={<P />} />; })}
            <Route path="/buddy" element={<BuddyHome />} />
            <Route path="/buddy/:id" element={<BuddyStudy />} />
            <Route path="/tutor" element={<TutorHome />} />
            <Route path="/tutor/:id" element={<TutorStudy />} />
            <Route path="/model-studio/:id" element={<ModelStudio />} />
            <Route path="/ai" element={<Navigate to="/tutor" replace />} />
            <Route path="/class" element={<ClassRoom />} />
            <Route path="/login" element={<Auth mode="login" />} />
            <Route path="/register" element={<Auth mode="register" />} />
            <Route path="/pricing" element={<Pricing />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        {!/^\/(tutor|buddy|model-studio|studio)/.test(path) && (
          <footer className="footer">
            <span>智学达理 · 看得见的理科</span>
            <span><Link to="/pricing#trial">学校合作</Link> · <Link to="/pricing">价格</Link></span>
          </footer>
        )}
      </main>
      <nav className="tabbar card">
        {TABS.map(([to, label, icon]) => (
          <NavLink key={to} to={to} end={to === '/'} onClick={() => sfx.tap()} className={to === '/buddy' ? () => (/^\/(buddy|tutor)/.test(path) ? 'active' : '') : undefined}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
            {label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
