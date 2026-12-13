/**
 * 侧栏面板：器材架、环境条件、选中器材的操作和读数。
 * 仿真量（温度、指针……）每帧都在变，不走 React；这里靠定时刷新把最新读数显示出来。
 */
import { useEffect, useMemo, useReducer, useState } from 'react';
import { itemById, type Item } from '../../shared/studio/world';
import { boilPoint } from '../../shared/studio/thermal';
import { Readout, Seg, Slider } from '../components/ui';
import { fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { CATS, DEFS, type Lab } from './items';
import { mutate, remove, select, selectedId, setEnv, spawn, unwire, useStudio, useStudioVersion, world } from './store';

/** 每 ms 毫秒重绘一次。 */
function useTick(ms: number) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = setInterval(force, ms);
    return () => clearInterval(id);
  }, [ms]);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 0～24 的小时数 → 「10:30」。 */
const hhmm = (v: number) => `${pad(Math.floor(v + 1e-6))}:${pad(Math.floor((v % 1) * 60 + 1e-6))}`;
/** 仿真经过的秒数 → 「12:34」或「1:02:03」。 */
const elapsed = (t: number) => {
  const s = Math.floor(t), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
};

const GRAVITY: [string, number][] = [['月球', 1.6], ['火星', 3.7], ['地球', 9.8]];
/** 时间流速：生物实验要按天算（种子萌发），所以给到一万倍。 */
const SPEED: Record<Lab, [string, string][]> = {
  physics: [['0', '暂停'], ['1', '1×'], ['5', '5×'], ['20', '20×']],
  chemistry: [['0', '暂停'], ['1', '1×'], ['5', '5×'], ['20', '20×']],
  biology: [['0', '暂停'], ['1', '1×'], ['20', '20×'], ['1000', '1000×'], ['10000', '1 万×']],
};

/** 器材架：按类别选，点一下就把器材放到台面上。 */
function Shelf() {
  const v = useStudioVersion(); // 各组器材是按需加载的，加载完要重新挑默认分类
  // 默认停在器材最多的那一类
  const first = useMemo(() => {
    const n = (id: string) => Object.values(DEFS).filter((d) => d.cat === id).length;
    return [...CATS].sort((a, b) => n(b.id) - n(a.id))[0].id;
  }, [v]);
  const [picked, setPicked] = useState<string | null>(null);
  const cat = picked ?? first;
  useEffect(() => { setPicked(null); }, [CATS]); // 换实验室时回到默认分类
  const list = Object.values(DEFS).filter((d) => d.cat === cat);
  return (
    <section className="card">
      <h3>器材架</h3>
      <Seg value={cat} onChange={setPicked} options={CATS.map((c) => [c.id, c.name])} />
      <div className="lab-shelf">
        {list.length ? list.map((d) => (
          <button key={d.type} type="button" title={d.hint} onClick={() => spawn(d.type)}>{d.name}</button>
        )) : <p className="muted lab-note">这一类器材还没上架。</p>}
      </div>
      <p className="muted lab-note">点一下放到台面上，再拖动它；拖到发光的圆环上就能挂上去。</p>
    </section>
  );
}

/** 环境条件：室温、湿度、时间、大气压、时间流速；物理实验室还有重力加速度。 */
function EnvPanel({ clock, setClock, lab }: { clock: boolean; setClock: (v: boolean) => void; lab: Lab }) {
  const { env } = useStudio();
  const physics = lab === 'physics';
  return (
    <section className="card">
      <h3>环境条件</h3>
      <div className="lab-env">
        <Slider label="室温" value={env.temp} min={-20} max={60} step={1} unit="℃" color="var(--orange)" onChange={(v) => setEnv({ temp: v })} />
        <Slider label="湿度" value={env.humidity} min={0} max={100} step={1} unit="%" color="var(--cobalt)" onChange={(v) => setEnv({ humidity: v })} />
        <Slider label="时间" value={env.hour} min={0} max={24} step={0.5} format={hhmm} onChange={(v) => setEnv({ hour: v })} />
        {physics && <Slider label="重力加速度" value={env.g} min={1} max={15} step={0.1} unit="m/s²" color="var(--green)" onChange={(v) => setEnv({ g: v })} />}
        {lab !== 'biology' && <Slider label="大气压" value={env.pressure} min={60} max={110} step={0.1} unit="kPa" color="var(--violet)" onChange={(v) => setEnv({ pressure: v })} />}
      </div>
      <div className="lab-quick">
        {physics && GRAVITY.map(([name, g]) => (
          <button key={name} type="button" className={Math.abs(env.g - g) < 0.05 ? 'on' : ''} onClick={() => { sfx.tap(); setEnv({ g }); }}>{name} {g}</button>
        ))}
        <button type="button" className={clock ? 'on' : ''} onClick={() => { sfx.tap(); setClock(!clock); }}>昼夜流转 {clock ? '开' : '关'}</button>
      </div>
      {lab !== 'biology' && <p className="muted lab-note">水的沸点 {fmt(boilPoint(env.pressure), 1)} ℃（随大气压变化）。</p>}
      <div className="lab-speed">
        <span>时间流速</span>
        <Seg value={String(env.speed)} onChange={(v) => setEnv({ speed: Number(v) })} options={SPEED[lab]} />
      </div>
    </section>
  );
}

/** 旋转、拆线、移除：选中器材的「管理」按钮。 */
function ManageButtons({ it }: { it: Item }) {
  const w = useStudio();
  // 带接线柱的器材：导线被别的器材挡住、点不中时，可以在这里一键拆掉
  const wires = DEFS[it.type].terminals ? w.wires.filter((x) => x.a.id === it.id || x.b.id === it.id) : [];
  const rotate = () => { sfx.tap(); mutate(() => { it.rot = (it.rot + Math.PI / 2) % (Math.PI * 2); }); };
  return (
    <>
      {!it.host && <button type="button" className="btn sm" onClick={rotate}>旋转 90°</button>}
      {wires.length > 0 && <button type="button" className="btn sm" onClick={() => { sfx.tap(); wires.forEach((x) => unwire(x.id)); }}>拆掉导线（{wires.length}）</button>}
      <button type="button" className="btn sm tomato" onClick={() => remove(it.id)}>移除</button>
    </>
  );
}

/** 选中器材的操作按钮和读数：抽屉里的卡片和舞台上的浮层共用。 */
function ItemControls({ it, compact }: { it: Item; compact?: boolean }) {
  const def = DEFS[it.type];
  const actions = def.actions?.(it) ?? [];
  const rows = def.read?.(it) ?? [];
  const act = (a: { label: string; tone?: string; run: (it: Item) => void }) => (
    <button key={a.label} type="button" className={`btn sm ${a.tone ?? ''}`} onClick={() => { sfx.tap(); a.run(it); }}>{a.label}</button>
  );
  if (compact) {
    // 浮层：操作一行、读数一行。读数每 0.25 秒变一次，单独放一行，按钮就不会跟着左右晃。
    return (
      <>
        {actions.length > 0 && <div className="lab-float-row">{actions.map(act)}</div>}
        {rows.length > 0 && <div className="lab-float-row">{rows.map(([k, v]) => <span key={k} className="lab-chip"><small>{k}</small><b>{v}</b></span>)}</div>}
      </>
    );
  }
  return (
    <>
      {actions.length > 0 && <div className="lab-quick">{actions.map(act)}</div>}
      {rows.length > 0 && <Readout items={rows} />}
      <div className="lab-quick"><ManageButtons it={it} /></div>
    </>
  );
}

/** 选中器材：操作 + 实时读数。 */
function Inspector() {
  const w = useStudio();
  const id = selectedId();
  const it = id ? itemById(w, id) : null;
  const def = it ? DEFS[it.type] : null;
  if (!it || !def) {
    return (
      <section className="card">
        <h3>器材</h3>
        <p className="muted" style={{ fontSize: 14 }}>点一下台面上的器材，就能操作它、读它的数。</p>
      </section>
    );
  }
  const host = it.host ? itemById(w, it.host.id) : null;
  return (
    <section className="card">
      <h3>{def.name}{host && <span className="muted" style={{ fontWeight: 400 }}> · 挂在{DEFS[host.type]?.name ?? '别的器材'}上</span>}</h3>
      <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>{def.hint}</p>
      <ItemControls it={it} />
    </section>
  );
}

/** 设置抽屉收起时：选中器材的操作和读数浮在舞台下方，不占地方。 */
export function QuickBar() {
  useTick(250);
  const w = useStudio();
  const id = selectedId();
  const it = id ? itemById(w, id) : null;
  const def = it ? DEFS[it.type] : null;
  if (!it || !def) return null;
  const host = it.host ? itemById(w, it.host.id) : null;
  return (
    <div className="stage-ui card lab-float">
      <div className="lab-float-head">
        <b>{def.name}</b>
        {host && <span className="muted">挂在{DEFS[host.type]?.name ?? '别的器材'}上</span>}
        <span className="spacer" />
        <ManageButtons it={it} />
        <button type="button" className="btn sm ghost" onClick={() => select(null)}>收起</button>
      </div>
      <ItemControls it={it} compact />
    </div>
  );
}

/** 侧栏的全部面板。读数每 0.25 秒刷新一次。 */
export function SidePanels({ clock, setClock, lab }: { clock: boolean; setClock: (v: boolean) => void; lab: Lab }) {
  useTick(250);
  return (
    <>
      <Shelf />
      <Inspector />
      <EnvPanel clock={clock} setClock={setClock} lab={lab} />
    </>
  );
}

/** 舞台左上角的环境读数（重力和大气压只在用得上的实验室里显示）。 */
export function Hud({ lab }: { lab: Lab }) {
  useTick(200);
  const { env, time } = world;
  return (
    <div className="hud">
      {env.speed === 0 && <span className="hud-chip warn">已暂停</span>}
      <span className="hud-chip">已过 <b>{elapsed(time)}</b></span>
      <span className="hud-chip">室温 <b>{fmt(env.temp, 0)}</b> ℃</span>
      <span className="hud-chip">湿度 <b>{fmt(env.humidity, 0)}</b> %</span>
      {lab === 'physics' && <span className="hud-chip">g = <b>{fmt(env.g, 1)}</b> m/s²</span>}
      {lab !== 'biology' && <span className="hud-chip">p = <b>{fmt(env.pressure, 1)}</b> kPa · 沸点 <b>{fmt(boilPoint(env.pressure), 1)}</b> ℃</span>}
      <span className="hud-chip">时间 <b>{hhmm(env.hour)}</b></span>
    </div>
  );
}
