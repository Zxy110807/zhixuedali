/**
 * 自由实验室：自己摆器材、调环境、做实验。
 * 物理、化学、生物三间实验室共用同一套引擎（舞台、拖拽吸附、读数、存档），各有各的器材、仿真和示例实验。
 */
import { useEffect, useRef, useState } from 'react';
import { registerStep, stepWorld } from '../../shared/studio/world';
import { Seg } from '../components/ui';
import { useLandscape } from '../lib/native';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { Coach } from '../studio/CoachPanel';
import { FAMILIES } from '../studio/families';
import { Items, SlotHints, Wires } from '../studio/ItemView';
import { DEFS, registerItems, type Lab } from '../studio/items';
import { Hud, QuickBar, SidePanels } from '../studio/panels';
import { PRESETS } from '../studio/presets';
import { rig, Room, StudioStage } from '../studio/Stage';
import { clear, openLab, poseOf, rebuild, remove, select, selectedId, setLab, termPos, touch, useStudio, world } from '../studio/store';

const LABS: [Lab, string][] = [['physics', '物理'], ['chemistry', '化学'], ['biology', '生物']];
const LAB_KEY = 'zx_studio_lab'; // 记住上次在哪间实验室，刷新后直接回到那里
const savedLab = (): Lab => {
  try {
    const v = localStorage.getItem(LAB_KEY);
    return v === 'chemistry' || v === 'biology' ? v : 'physics';
  } catch { return 'physics'; }
};

export default function Studio() {
  const [lab, setLabState] = useState<Lab>(savedLab);
  const [clock, setClock] = useState(false);
  const [open, setOpen] = useState(false); // 设置抽屉：器材架、选中器材、环境条件
  const [coach, setCoach] = useState(false); // 小理老师对话面板
  const [menu, setMenu] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [present, setPresent] = useState(false);
  const [wide, toggleWide] = useLandscape();
  const menuRef = useRef<HTMLDivElement>(null);
  useStudio(); // 器材增删、选中、环境改动时重绘
  const hasSel = selectedId() !== null;

  useEffect(() => {
    const close = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);

  useEffect(() => {
    let alive = true;
    // 先把各组器材登记好再读档：存档里不认识的器材会被丢掉
    Promise.all(FAMILIES.map((f) => f().catch((e) => { console.warn('这一组器材没能加载：', e); return null; }))).then((list) => {
      if (!alive) return;
      for (const f of list) {
        if (!f) continue;
        registerItems(f.lab, f.items);
        if (f.step) registerStep(f.lab, f.step);
      }
      openLab(lab);
      touch();
    });
    document.title = '自由实验室 · 智学达理';
    return () => { alive = false; document.title = '智学达理 · 看得见的理科'; };
  }, []);

  // 开发模式下把世界、相机和几个换算函数交给 window，方便调试和自动化测试；生产构建里这段会被去掉
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__studio = { world, rig, DEFS, poseOf, termPos };
  }, []);

  // 仿真循环：按时间流速推进；开了「昼夜流转」时，时间每小时走 30 秒（1× 速度下）
  useRaf(true, (dt) => {
    const s = world.env.speed;
    stepWorld(world, dt * s);
    if (clock) world.env.hour = (world.env.hour + (dt * s) / 30) % 24;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const id = selectedId();
      if (id) remove(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 投屏授课：隐藏导航栏和底部标签栏、进入浏览器全屏，实验室占满整个屏幕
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

  // 手机横屏：顶栏和底部标签栏让开，实验室铺满整个屏幕
  useEffect(() => {
    document.body.classList.toggle('landscape', wide);
    return () => document.body.classList.remove('landscape');
  }, [wide]);

  /** 换一间实验室：台面、器材、环境、存档都是各自的。 */
  const pickLab = (next: Lab) => {
    if (next === lab) return;
    setLabState(next);
    setLab(next);
    setTip(null);
    try { localStorage.setItem(LAB_KEY, next); } catch { /* 存不了就算了 */ }
  };

  return (
    <div className="lab-page">
      <div className={`lab-wrap${coach ? ' coach-open' : ''}`}>
        <StudioStage onBlank={() => select(null)}>
          <Room lab={lab} />
          <Items />
          <Wires />
          <SlotHints />
        </StudioStage>
        <div className="stage-ui lab-bar">
          <Seg value={lab} onChange={pickLab} options={LABS} />
          <div className="menu lab-menu" ref={menuRef}>
            <button type="button" className="btn sm sun" aria-expanded={menu} onClick={() => { sfx.tap(); setMenu((o) => !o); }}>示例实验</button>
            {menu && (
              <div className="menu-pop card">
                {PRESETS[lab].length === 0 && <span className="muted" style={{ padding: '6px 12px', fontSize: 13 }}>这间实验室还没有示例</span>}
                {PRESETS[lab].map((p) => (
                  <button key={p.id} type="button" onClick={() => { rebuild(p.build); setTip(p.tip); setMenu(false); }}>{p.name}</button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="btn sm ghost" onClick={() => { clear(); setTip(null); }}>清空台面</button>
          <button type="button" className={`btn sm${wide ? '' : ' only-mobile'}`} onClick={() => { toggleWide(); sfx.pop(); }}>{wide ? '退出横屏' : '横屏'}</button>
          <button type="button" className="btn sm" onClick={togglePresent}>{present ? '退出投屏' : '投屏授课'}</button>
        </div>
        <Hud lab={lab} />
        <Coach lab={lab} open={coach} onOpen={setCoach} onLab={pickLab} />
        {!open && hasSel && <QuickBar />}
        {!open && !hasSel && tip && (
          <div className="stage-ui card lab-float lab-tip">
            <span>{tip}</span>
            <button type="button" className="btn sm ghost" onClick={() => setTip(null)}>知道了</button>
          </div>
        )}
        <button type="button" className={`stage-ui lab-toggle${open ? ' on' : ''}`} aria-expanded={open} onClick={() => { sfx.tap(); setOpen((o) => !o); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
          {open ? '收起' : '设置'}
        </button>
        {open && (
          <aside className="stage-ui lab-drawer" aria-label="器材与环境">
            <SidePanels clock={clock} setClock={setClock} lab={lab} />
          </aside>
        )}
      </div>
    </div>
  );
}
