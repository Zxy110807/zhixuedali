import { useMemo, useRef, useState } from 'react';
import { compile, evaluate, interpolate, type Env } from '../../shared/expr';
import type { ModelSpec, View } from '../../shared/modelSpec';
import { Readout, Slider } from './ui';
import { useRaf } from '../lib/useRaf';

const INK = '#15141A';
const W = 640, H = 360;
const PALETTE = ['#2F5BEA', '#FF5B24', '#17A673', '#7B5CFF', '#E2392B', '#FFB020'];
const fmt = (v: number) => (!Number.isFinite(v) ? '—' : Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toPrecision(3) : String(Math.round(v * 1000) / 1000));

/** 每个公式只编译一次。服务端已经校验过，这里出错时显示为 NaN，不让整个页面崩掉。 */
function useCompiled() {
  const cache = useRef(new Map<string, (env: Env) => number>());
  return (src: string) => {
    let f = cache.current.get(src);
    if (!f) {
      try { f = compile(src); } catch { f = () => NaN; }
      cache.current.set(src, f);
    }
    return f;
  };
}

/**
 * AI 建立的互动模型：左边是画面，右边是滑块、实时数据和"试一试"。
 * 所有数都由 shared/expr 按模型里的公式算出来，和服务端校验用的是同一份代码。
 */
export function ModelView({ spec, values, onChange, done }: {
  spec: ModelSpec; values: Record<string, number>; onChange: (v: Record<string, number>) => void; done: Set<number>;
}) {
  const env = useMemo(() => { try { return evaluate(spec, values); } catch { return { ...values } as Env; } }, [spec, values]);
  const [tab, setTab] = useState(0);
  const view = spec.views[Math.min(tab, spec.views.length - 1)];
  const label = (id: string) => spec.params.find((p) => p.id === id) ?? spec.derived.find((d) => d.id === id);
  return (
    <div className="aim">
      <div className="aim-stage card">
        {spec.views.length > 1 && (
          <div className="aim-tabs" role="tablist">
            {spec.views.map((v, i) => <button key={i} type="button" role="tab" aria-selected={i === tab} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{v.title}</button>)}
          </div>
        )}
        <ViewSvg key={tab} view={view} env={env} />
        {view.note && <p className="aim-note">{interpolate(view.note, env)}</p>}
      </div>
      <div className="aim-side">
        <div className="card aim-controls">
          {spec.params.map((p) => (
            <Slider key={p.id} label={p.label} value={values[p.id] ?? p.value} min={p.min} max={p.max} step={p.step} unit={p.unit} format={fmt}
              onChange={(v) => onChange({ ...values, [p.id]: v })} color={PALETTE[spec.params.indexOf(p) % PALETTE.length]} />
          ))}
          <button type="button" className="btn sm ghost" onClick={() => onChange(Object.fromEntries(spec.params.map((p) => [p.id, p.value])))}>恢复初始值</button>
        </div>
        <div className="card">
          <h3>实时数据</h3>
          <Readout items={spec.readouts.map((id) => { const l = label(id); return [l ? l.label : id, `${fmt(env[id])}${l?.unit ? ` ${l.unit}` : ''}`] as [string, string]; })} />
        </div>
        <div className="card">
          <h3>试一试</h3>
          {spec.checks.map((c, i) => (
            <div key={i} className={`task ${done.has(i) ? 'done' : ''}`}><span className="tick">{done.has(i) ? '✔' : i + 1}</span><span>{c.text}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 当前参数下有哪些"试一试"成立。 */
export function checksMet(spec: ModelSpec, values: Record<string, number>) {
  let env: Env;
  try { env = evaluate(spec, values); } catch { return []; }
  return spec.checks.map((c, i) => { try { return compile(c.when)(env) ? i : -1; } catch { return -1; } }).filter((i) => i >= 0);
}

function ViewSvg({ view, env }: { view: View; env: Env }) {
  if (view.kind === 'plot') return <PlotSvg view={view} env={env} />;
  if (view.kind === 'bars') return <BarsSvg view={view} env={env} />;
  if (view.kind === 'motion') return <MotionSvg view={view} env={env} />;
  return <SceneSvg view={view} env={env} />;
}

const T = ({ x, y, children, anchor = 'middle', size = 12, fill = INK, weight = 700 }: { x: number; y: number; children: React.ReactNode; anchor?: 'start' | 'middle' | 'end'; size?: number; fill?: string; weight?: number }) =>
  <text x={x} y={y} fontSize={size} textAnchor={anchor} fill={fill} fontWeight={weight}>{children}</text>;

function PlotSvg({ view, env }: { view: Extract<View, { kind: 'plot' }>; env: Env }) {
  const f = useCompiled();
  const left = 58, right = W - 20, top = 20, bottom = H - 48;
  const xs = Array.from({ length: 161 }, (_, i) => view.xmin + ((view.xmax - view.xmin) * i) / 160);
  const series = view.curves.map((c) => xs.map((x) => f(c.y)({ ...env, [view.xvar]: x })));
  const fin = series.flat().filter(Number.isFinite);
  const y0 = view.ymin ?? Math.min(0, ...fin), y1 = view.ymax ?? Math.max(...fin, y0 + 1) * 1.08;
  const px = (x: number) => left + ((x - view.xmin) / (view.xmax - view.xmin)) * (right - left);
  const py = (y: number) => bottom - ((Math.min(Math.max(y, y0), y1) - y0) / (y1 - y0 || 1)) * (bottom - top);
  const ticks = (a: number, b: number) => [0, 1, 2, 3, 4].map((i) => a + ((b - a) * i) / 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={view.title}>
      {ticks(y0, y1).map((v) => <g key={`y${v}`}><line x1={left} x2={right} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity="0.1" /><T x={left - 6} y={py(v) + 4} anchor="end" size={10} weight={400} fill="#6B6874">{fmt(v)}</T></g>)}
      {ticks(view.xmin, view.xmax).map((v) => <T key={`x${v}`} x={px(v)} y={bottom + 15} size={10} weight={400} fill="#6B6874">{fmt(v)}</T>)}
      <path d={`M${left} ${top}V${bottom}H${right}`} fill="none" stroke={INK} strokeWidth="2.5" />
      {y0 < 0 && y1 > 0 && <line x1={left} x2={right} y1={py(0)} y2={py(0)} stroke={INK} strokeWidth="1.5" />}
      <T x={(left + right) / 2} y={H - 10} weight={400}>{view.xlabel || view.xvar}</T>
      <text x={14} y={(top + bottom) / 2} fontSize="12" textAnchor="middle" transform={`rotate(-90 14 ${(top + bottom) / 2})`}>{view.ylabel}</text>
      {series.map((ys, ci) => {
        let d = '';
        ys.forEach((y, i) => { if (Number.isFinite(y)) d += `${d && Number.isFinite(ys[i - 1]) ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(y).toFixed(1)}`; });
        return <path key={ci} d={d} fill="none" stroke={view.curves[ci].color ?? PALETTE[ci]} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />;
      })}
      {view.marks.map((m, i) => {
        const x = f(m.x)(env), y = f(m.y)(env);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < view.xmin || x > view.xmax) return null;
        const flip = px(x) > right - 120;
        return <g key={i}><circle cx={px(x)} cy={py(y)} r="6" fill="#FFD43B" stroke={INK} strokeWidth="2.5" /><T x={px(x) + (flip ? -10 : 10)} y={py(y) - 10} anchor={flip ? 'end' : 'start'}>{`${m.label} (${fmt(x)}, ${fmt(y)})`}</T></g>;
      })}
      <g transform={`translate(${left + 10} ${top + 6})`}>
        {view.curves.map((c, i) => <g key={i} transform={`translate(0 ${i * 18})`}><rect width="16" height="6" y="3" rx="2" fill={c.color ?? PALETTE[i]} stroke={INK} strokeWidth="1.2" /><text x="22" y="10" fontSize="12">{c.label}</text></g>)}
      </g>
    </svg>
  );
}

function BarsSvg({ view, env }: { view: Extract<View, { kind: 'bars' }>; env: Env }) {
  const f = useCompiled();
  const vals = view.bars.map((b) => f(b.value)(env));
  const max = Math.max(...vals.filter(Number.isFinite).map(Math.abs), 1e-9) * 1.15;
  const left = 56, right = W - 20, top = 30, bottom = H - 56;
  const slot = (right - left) / view.bars.length, bw = Math.min(80, slot * 0.6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={view.title}>
      <T x={left} y={18} anchor="start" weight={400}>{view.unit}</T>
      <line x1={left} x2={right} y1={bottom} y2={bottom} stroke={INK} strokeWidth="2.5" />
      {view.bars.map((b, i) => {
        const v = vals[i], h = Number.isFinite(v) ? (Math.max(v, 0) / max) * (bottom - top) : 0, x = left + slot * i + (slot - bw) / 2;
        return (
          <g key={i}>
            <rect x={x} y={bottom - h} width={bw} height={h} fill={b.color ?? PALETTE[i % PALETTE.length]} stroke={INK} strokeWidth="2.5" rx="2" style={{ transition: 'y .25s, height .25s' }} />
            <T x={x + bw / 2} y={bottom - h - 8} size={14}>{fmt(v)}</T>
            <T x={x + bw / 2} y={bottom + 18} size={12}>{b.label}</T>
          </g>
        );
      })}
    </svg>
  );
}

function MotionSvg({ view, env }: { view: Extract<View, { kind: 'motion' }>; env: Env }) {
  const f = useCompiled();
  const tmax = Math.max(0.01, f(view.tmax)(env) || 1);
  const [t, setT] = useState(0);
  const [play, setPlay] = useState(true);
  useRaf(play, (dt) => setT((v) => { const n = v + dt * Math.max(1, tmax / 6); if (n >= tmax) { setPlay(false); return tmax; } return n; }));
  const pad = 28, sc = Math.min((W - 2 * pad) / (view.xmax - view.xmin), (H - 2 * pad) / (view.ymax - view.ymin));
  const ox = (W - (view.xmax - view.xmin) * sc) / 2, oy = (H - (view.ymax - view.ymin) * sc) / 2;
  const X = (x: number) => ox + (x - view.xmin) * sc, Y = (y: number) => H - oy - (y - view.ymin) * sc;
  const tt = Math.min(t, tmax);
  return (
    <div className="scene-motion">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={view.title}>
        {view.ground && <rect x="0" y={Y(Math.max(view.ymin, 0))} width={W} height={H - Y(Math.max(view.ymin, 0))} fill="#B9D98A" stroke={INK} strokeWidth="2.5" />}
        {view.bodies.map((b, i) => {
          const fx = f(b.x), fy = f(b.y);
          let d = '';
          if (view.trail) for (let k = 0; k <= 80; k++) { const s = (tmax * k) / 80, x = fx({ ...env, t: s }), y = fy({ ...env, t: s }); if (Number.isFinite(x) && Number.isFinite(y)) d += `${d ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`; }
          const x = fx({ ...env, t: tt }), y = fy({ ...env, t: tt });
          const c = b.color ?? PALETTE[i];
          return (
            <g key={i}>
              {d && <path d={d} fill="none" stroke={c} strokeWidth="2" strokeDasharray="5 6" opacity="0.6" />}
              {Number.isFinite(x) && Number.isFinite(y) && <><circle cx={X(x)} cy={Y(y)} r={b.r} fill={c} stroke={INK} strokeWidth="3" /><T x={Math.min(W - 40, Math.max(40, X(x)))} y={Math.max(14, Y(y) - b.r - 7 - 14 * i)}>{b.label}</T></>}
            </g>
          );
        })}
      </svg>
      <div className="scene-controls">
        <button type="button" className="btn sm" onClick={() => { if (t >= tmax) setT(0); setPlay((p) => !p); }}>{play ? '暂停' : t >= tmax ? '再看一遍' : '继续'}</button>
        <input aria-label="时间" type="range" min={0} max={tmax} step={tmax / 200} value={tt} onChange={(e) => { setPlay(false); setT(Number(e.target.value)); }} />
        <span className="muted">t = {fmt(tt)} s</span>
      </div>
    </div>
  );
}

function SceneSvg({ view, env }: { view: Extract<View, { kind: 'scene' }>; env: Env }) {
  const f = useCompiled();
  const pad = 20, sc = Math.min((W - 2 * pad) / (view.xmax - view.xmin), (H - 2 * pad) / (view.ymax - view.ymin));
  const ox = (W - (view.xmax - view.xmin) * sc) / 2, oy = (H - (view.ymax - view.ymin) * sc) / 2;
  const X = (x: number) => ox + (x - view.xmin) * sc, Y = (y: number) => H - oy - (y - view.ymin) * sc;
  const v = (src?: string) => (src === undefined ? NaN : f(src)(env));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={view.title}>
      <defs><marker id="aim-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke" /></marker></defs>
      {view.shapes.map((s, i) => {
        const c = s.color ?? INK, x = v(s.x), y = v(s.y);
        if (s.type === 'text') return Number.isFinite(x) && Number.isFinite(y) ? <T key={i} x={X(x)} y={Y(y)} fill={c} size={13}>{interpolate(s.text ?? '', env)}</T> : null;
        if (s.type === 'circle') { const r = v(s.r); return [x, y, r].every(Number.isFinite) ? <circle key={i} cx={X(x)} cy={Y(y)} r={Math.max(0, r * sc)} fill={s.fill ? c : 'none'} fillOpacity={s.fill ? 0.85 : undefined} stroke={INK} strokeWidth="2.5" /> : null; }
        if (s.type === 'rect') { const w = v(s.w), h = v(s.h); return [x, y, w, h].every(Number.isFinite) ? <rect key={i} x={X(Math.min(x, x + w))} y={Y(Math.max(y, y + h))} width={Math.abs(w) * sc} height={Math.abs(h) * sc} fill={s.fill ? c : 'none'} fillOpacity={s.fill ? 0.85 : undefined} stroke={INK} strokeWidth="2.5" rx="3" /> : null; }
        const x2 = v(s.x2), y2 = v(s.y2);
        if (![x, y, x2, y2].every(Number.isFinite)) return null;
        return <line key={i} x1={X(x)} y1={Y(y)} x2={X(x2)} y2={Y(y2)} stroke={c} strokeWidth={s.type === 'arrow' ? 4 : 3} strokeLinecap="round" markerEnd={s.type === 'arrow' ? 'url(#aim-arrow)' : undefined} />;
      })}
    </svg>
  );
}
