import { useEffect, useMemo, useState } from 'react';
import { evalFn, floatState, inclineState, lensImage, leverState, pathAt } from '../../shared/sceneMath';
import type { Body, Curve, Scene, Species, Spec } from '../lib/tutor';
import { useRaf } from '../lib/useRaf';
import { Geometry } from './GeometryScene';

const INK = '#15141A';
const W = 640, H = 360;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 小理老师的演示画面。按场景数据画，画面里的数字都来自 shared/sceneMath，和服务端校验用的是同一套公式。 */
export function SceneView({ scene, compact = false }: { scene: Scene; compact?: boolean }) {
  const s = scene.spec;
  return (
    <figure className={`scene ${compact ? 'compact' : ''}`}>
      <figcaption>
        <b>{scene.title}</b>
        <span>{scene.prompt}</span>
      </figcaption>
      <div className="scene-stage">
        {scene.kind === 'bars' && <Bars spec={s} />}
        {scene.kind === 'plot' && <Plot spec={s} />}
        {scene.kind === 'reaction' && <Reaction spec={s} />}
        {scene.kind === 'motion' && <Motion spec={s} />}
        {scene.kind === 'forces' && <Forces spec={s} />}
        {scene.kind === 'rays' && <Rays spec={s} />}
        {scene.kind === 'geometry' && <Geometry spec={s} />}
      </div>
      <Takeaway text={scene.takeaway} />
    </figure>
  );
}

/** 结论默认收起，让学生先自己看、自己想，再点开核对。 */
function Takeaway({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="scene-take">
      {open ? <p>{text}</p> : <button type="button" className="btn sm sun" onClick={() => setOpen(true)}>我看完了，核对一下</button>}
    </div>
  );
}

const fmtN = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v * 100) / 100));

/** 在 W×H 里写一行可能带 \n 的标签。 */
function Label({ x, y, text, size = 13, anchor = 'middle', weight = 700, fill = INK }: { x: number; y: number; text: string; size?: number; anchor?: 'start' | 'middle' | 'end'; weight?: number; fill?: string }) {
  return (
    <text x={x} y={y} fontSize={size} textAnchor={anchor} fontWeight={weight} fill={fill}>
      {text.split('\n').map((t, i) => <tspan key={i} x={x} dy={i ? size + 2 : 0}>{t}</tspan>)}
    </text>
  );
}

/* ---------------- 柱状对比 ---------------- */

function Bars({ spec }: { spec: Spec }) {
  const bars = spec.bars ?? [], max = spec.max ?? 1;
  const [shown, setShown] = useState(reduced());
  useEffect(() => { const t = setTimeout(() => setShown(true), 60); return () => clearTimeout(t); }, []);
  const left = 70, right = W - 24, top = 36, bottom = H - 70;
  const slot = (right - left) / bars.length, bw = Math.min(80, slot * 0.6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="柱状对比图">
      <Label x={left - 10} y={22} text={spec.unit ?? ''} anchor="start" size={12} weight={400} />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={left} x2={right} y1={bottom - (bottom - top) * f} y2={bottom - (bottom - top) * f} stroke={INK} strokeOpacity={f ? 0.12 : 0.6} strokeWidth={f ? 1 : 2} />
          <text x={left - 8} y={bottom - (bottom - top) * f + 4} fontSize="11" textAnchor="end" fill="#6B6874">{fmtN(max * f)}</text>
        </g>
      ))}
      {bars.map((b, i) => {
        const h = ((bottom - top) * b.v) / max, x = left + slot * i + (slot - bw) / 2;
        return (
          <g key={i}>
            <rect x={x} y={shown ? bottom - h : bottom} width={bw} height={shown ? h : 0} fill={b.color} stroke={INK} strokeWidth="2.5" rx="2" style={{ transition: 'y 0.7s cubic-bezier(.2,.8,.2,1), height 0.7s cubic-bezier(.2,.8,.2,1)', transitionDelay: `${i * 90}ms` }} />
            <Label x={x + bw / 2} y={bottom - h - 8} text={fmtN(b.v)} size={14} />
            <Label x={x + bw / 2} y={bottom + 20} text={b.label} size={13} />
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------- 曲线 ---------------- */

function Plot({ spec }: { spec: Spec }) {
  const [x0, x1, xl] = spec.x ?? [0, 1, ''], [y0, y1, yl] = spec.y ?? [0, 1, ''];
  const left = 62, right = W - 24, top = 24, bottom = H - 52;
  const px = (x: number) => left + ((x - x0) / (x1 - x0)) * (right - left);
  const py = (y: number) => bottom - ((y - y0) / (y1 - y0)) * (bottom - top);
  const curves = spec.curves ?? [];
  const path = (c: Curve) => {
    const pts: string[] = [];
    for (let i = 0; i <= 160; i++) {
      const x = x0 + ((x1 - x0) * i) / 160, y = evalFn(c.fn, x);
      if (c.clip && y > y1) { const xp = x0 + ((x1 - x0) * (i - 1)) / 160, yp = evalFn(c.fn, xp); if (yp <= y1) pts.push(`L${px(xp + ((x - xp) * (y1 - yp)) / (y - yp)).toFixed(1)} ${py(y1).toFixed(1)}`); break; } // 冲出图顶就停
      if (Number.isFinite(y)) pts.push(`${i ? 'L' : 'M'}${px(x).toFixed(1)} ${py(Math.min(y1, Math.max(y0, y))).toFixed(1)}`);
    }
    return pts.join('');
  };
  const [draw, setDraw] = useState(reduced() ? 1 : 0);
  useRaf(draw < 1, (dt) => setDraw((d) => Math.min(1, d + dt / 1.1)));
  const ticks = (a: number, b: number) => [0, 1, 2, 3, 4].map((i) => a + ((b - a) * i) / 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="曲线图">
      <defs><clipPath id="plot-reveal"><rect x={left} y={0} width={(right - left) * draw} height={H} /></clipPath></defs>
      {ticks(y0, y1).map((v) => (
        <g key={v}><line x1={left} x2={right} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity="0.12" /><text x={left - 8} y={py(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{fmtN(v)}</text></g>
      ))}
      {ticks(x0, x1).map((v) => (
        <g key={v}><line x1={px(v)} x2={px(v)} y1={top} y2={bottom} stroke={INK} strokeOpacity="0.08" /><text x={px(v)} y={bottom + 16} fontSize="11" textAnchor="middle" fill="#6B6874">{fmtN(v)}</text></g>
      ))}
      <path d={`M${left} ${top}V${bottom}H${right}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <Label x={(left + right) / 2} y={H - 8} text={xl} size={12} weight={400} />
      <text x={14} y={(top + bottom) / 2} fontSize="12" textAnchor="middle" transform={`rotate(-90 14 ${(top + bottom) / 2})`}>{yl}</text>
      {(spec.shade ?? []).map((sh, i) => {
        const c = curves[sh.c];
        if (!c) return null;
        const pts = [`M${px(sh.x0)} ${py(y0)}`];
        for (let k = 0; k <= 60; k++) { const x = sh.x0 + ((sh.x1 - sh.x0) * k) / 60; pts.push(`L${px(x).toFixed(1)} ${py(evalFn(c.fn, x)).toFixed(1)}`); }
        pts.push(`L${px(sh.x1)} ${py(y0)}Z`);
        return <path key={i} d={pts.join('')} fill={c.color} opacity="0.18" />;
      })}
      {(spec.hlines ?? []).map(([v, t]) => (
        <g key={`h${v}`}><line x1={left} x2={right} y1={py(v)} y2={py(v)} stroke={INK} strokeDasharray="6 5" strokeWidth="1.5" /><Label x={right - 4} y={py(v) - 6} text={t} anchor="end" size={12} /></g>
      ))}
      {(spec.vlines ?? []).map(([v, t]) => (
        <g key={`v${v}`}><line x1={px(v)} x2={px(v)} y1={top} y2={bottom} stroke={INK} strokeDasharray="6 5" strokeWidth="1.5" />{px(v) > right - 110 ? <Label x={px(v) - 4} y={top + 14} text={t} anchor="end" size={12} /> : <Label x={px(v) + 4} y={top + 14} text={t} anchor="start" size={12} />}</g>
      ))}
      <g clipPath="url(#plot-reveal)">
        {curves.map((c) => <path key={c.label} d={path(c)} fill="none" stroke={c.color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />)}
      </g>
      {(spec.marks ?? []).map(([x, y, t]) => (
        <g key={t}><circle cx={px(x)} cy={py(y)} r="5.5" fill="#fff" stroke={INK} strokeWidth="2.5" />{px(x) > right - 130 ? <Label x={px(x) - 9} y={py(y) - 10} text={t} anchor="end" size={12} /> : <Label x={px(x) + 9} y={py(y) - 10} text={t} anchor="start" size={12} />}</g>
      ))}
      <g transform={`translate(${spec.legend === 'left' ? left + 12 : spec.legend === 'mid' ? (left + right) / 2 - 70 : right - 190} ${spec.legend === 'left' || spec.legend === 'top-right' || spec.legend === 'mid' ? top + 6 : bottom - 22 - 20 * (curves.length - 1) - (spec.note ? 18 : 0)})`}>
        {curves.map((c, i) => (
          <g key={c.label} transform={`translate(0 ${i * 20})`}><rect width="16" height="6" y="3" rx="2" fill={c.color} stroke={INK} strokeWidth="1.5" /><text x="22" y="10" fontSize="12">{c.label}</text></g>
        ))}
      </g>
      {spec.note && <Label x={right} y={bottom - 8} text={spec.note} anchor="end" size={11} weight={400} fill="#6B6874" />}
    </svg>
  );
}

/* ---------------- 化学反应：数原子 ---------------- */

const ATOM: Record<string, string> = { H: '#FFFFFF', O: '#FF5B24', Na: '#FFD43B', Fe: '#9AA3B5', Cu: '#D9814A', C: '#6B6874' };

function Reaction({ spec }: { spec: Spec }) {
  const left = (spec.left ?? []) as Species[], right = (spec.right ?? []) as Species[];
  const count = (side: Species[]) => { const m: Record<string, number> = {}; for (const sp of side) for (const [a, n] of sp.m) m[a] = (m[a] ?? 0) + sp.c * n; return m; };
  const L = count(left), R = count(right);
  const atoms = [...new Set([...Object.keys(L), ...Object.keys(R)])];
  const [step, setStep] = useState(reduced() ? 99 : 0);
  useEffect(() => { if (step >= 99) return; const t = setTimeout(() => setStep((x) => x + 1), 380); return () => clearTimeout(t); }, [step]);
  let k = 0;
  const side = (list: Species[], x0: number) => {
    let x = x0;
    return list.map((sp, i) => {
      const cx = x;
      x += Math.max(1, sp.c) * 78 + 36;
      return (
        <g key={i}>
          {Array.from({ length: sp.c }, (_, j) => {
            const gx = cx + j * 78, delay = k++;
            const visible = step >= delay;
            return (
              <g key={j} transform={`translate(${gx} 96)`} style={{ opacity: visible ? 1 : 0, transition: 'opacity .3s' }}>
                {(() => {
                  const list = sp.m.flatMap(([a, n], mi) => Array.from({ length: n }, (_, q) => ({ a, key: `${mi}-${q}`, rad: a === 'H' ? 10 : 14 })));
                  const total = list.reduce((n, x) => n + x.rad * 2 - 3, 3);
                  let at = 28 - total / 2;
                  return list.map(({ a, key, rad }) => {
                    const x = at + rad; at += rad * 2 - 3;
                    return (
                      <g key={key}>
                        <circle cx={x} cy={24} r={rad} fill={ATOM[a] ?? '#C9B8FF'} stroke={INK} strokeWidth="2.5" />
                        <text x={x} y={a === 'H' ? 28 : 29} fontSize={a === 'H' ? 9 : 11} fontWeight="900" textAnchor="middle">{a}</text>
                      </g>
                    );
                  });
                })()}
              </g>
            );
          })}
          <Label x={cx + (sp.c * 78 - 22) / 2 + 10} y={176} text={`${sp.c > 1 ? sp.c : ''}${sp.label}`} size={14} />
        </g>
      );
    });
  };
  const wL = left.reduce((n, sp) => n + Math.max(1, sp.c) * 78 + 36, 0), arrowX = 24 + wL - 20;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="化学反应中的原子">
      {side(left, 24)}
      <path d={`M${arrowX} 122h44`} stroke={INK} strokeWidth="4" markerEnd="url(#arr)" />
      <defs><marker id="arr" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill={INK} /></marker></defs>
      {side(right, arrowX + 84)}
      <g transform={`translate(24 ${H - 120})`}>
        <rect width={W - 48} height={96} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={14} y={24} text="数一数：每种原子，左边多少个，右边多少个" anchor="start" size={13} />
        {atoms.map((a, i) => {
          const eq = L[a] === R[a];
          return (
            <g key={a} transform={`translate(${14 + i * 130} 40)`}>
              <circle cx="14" cy="16" r="12" fill={ATOM[a] ?? '#C9B8FF'} stroke={INK} strokeWidth="2" />
              <text x="14" y="20" fontSize="10" fontWeight="900" textAnchor="middle">{a}</text>
              <text x="36" y="21" fontSize="15" fontWeight="700" fill={eq ? '#17A673' : '#E2392B'}>{L[a] ?? 0} {eq ? '=' : '≠'} {R[a] ?? 0}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/* ---------------- 运动：频闪 + 回放 ---------------- */

function Motion({ spec }: { spec: Spec }) {
  const [ww, wh] = spec.world ?? [40, 24], T = spec.T ?? 3, bodies = spec.bodies ?? [];
  const pad = 28, sc = Math.min((W - pad * 2) / ww, (H - pad * 2 - 20) / wh);
  const X = (x: number) => pad + x * sc, Y = (y: number) => H - pad - 10 - y * sc;
  const [t, setT] = useState(reduced() ? T : 0);
  const [play, setPlay] = useState(!reduced());
  useRaf(play, (dt) => setT((v) => { const n = v + dt; if (n >= T) { setPlay(false); return T; } return n; }));
  const strobes = useMemo(() => { const out: number[] = []; if (spec.strobe) for (let a = 0; a <= T + 1e-6; a += spec.strobe) out.push(a); return out; }, [spec.strobe, T]);
  const trail = (b: Body) => { const pts: string[] = []; for (let i = 0; i <= 120; i++) { const p = pathAt(b.path, (T * i) / 120); pts.push(`${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`); } return pts.join(''); };
  const swing = bodies.some((b) => b.path.t === 'swing');
  const cur = bodies.map((b) => pathAt(b.path, t));
  return (
    <div className="scene-motion">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="运动演示">
        {spec.ground && <rect x="0" y={H - pad - 10} width={W} height={pad + 10} fill="#B9D98A" stroke={INK} strokeWidth="2.5" />}
        {spec.field && Array.from({ length: 5 }, (_, i) => Array.from({ length: 4 }, (_, j) => (
          <g key={`${i}${j}`} stroke="#7B5CFF" strokeWidth="2" opacity="0.5"><path d={`M${60 + i * 120} ${50 + j * 70}l8 8m0-8l-8 8`} /></g>
        )))}
        {!swing && bodies.map((b) => <path key={b.label} d={trail(b)} fill="none" stroke={b.color} strokeWidth="2" strokeDasharray="5 6" opacity="0.65" />)}
        {swing && bodies.map((b) => { const p0 = pathAt(b.path, 0); return <line key={`l${b.label}`} x1={X(b.path.px as number)} y1={Y(b.path.py as number)} x2={X(pathAt(b.path, t).x)} y2={Y(pathAt(b.path, t).y)} stroke={INK} strokeWidth="2" opacity={p0 ? 1 : 1} />; })}
        {swing && bodies.map((b) => <rect key={`b${b.label}`} x={X(b.path.px as number) - 26} y={Y(b.path.py as number) - 6} width="52" height="8" rx="2" fill="#8A5A36" stroke={INK} strokeWidth="2" />)}
        {!swing && bodies.map((b) => strobes.filter((a) => a <= t + 1e-6).map((a) => { const p = pathAt(b.path, a); return <circle key={`${b.label}${a}`} cx={X(p.x)} cy={Y(p.y)} r="5" fill={b.color} stroke={INK} strokeWidth="1.5" opacity="0.55" />; }))}
        {spec.decompose && bodies.map((b) => strobes.filter((a) => a <= t + 1e-6).map((a) => { const p = pathAt(b.path, a); const p0 = pathAt(b.path, 0); return (
          <g key={`d${a}`}>
            <circle cx={X(p.x)} cy={Y(p0.y)} r="4.5" fill="#2F5BEA" stroke={INK} strokeWidth="1.5" />
            <circle cx={X(p0.x) + 6} cy={Y(p.y)} r="4.5" fill="#FF5B24" stroke={INK} strokeWidth="1.5" />
          </g>); }))}
        {bodies.map((b, i) => (
          <g key={b.label}>
            <circle cx={X(cur[i].x)} cy={Y(cur[i].y)} r={Math.max(6, (b.r ?? 9) * (swing ? 0.9 : 1))} fill={b.color} stroke={INK} strokeWidth="3" />
            {swing ? <Label x={X(cur[i].x) + 14 + (b.r ?? 9) * 0.6} y={Y(cur[i].y) + 34 + (b.r ?? 9) * 0.6} text={b.label} size={12} anchor="start" /> : <Label x={X(cur[i].x)} y={Y(cur[i].y) - (b.r ?? 9) - 8 - 15 * cur.slice(0, i).filter((q) => Math.hypot(X(q.x) - X(cur[i].x), Y(q.y) - Y(cur[i].y)) < 26).length} text={b.label} size={12} />}
          </g>
        ))}
        {spec.measure && bodies[spec.measure.a] && bodies[spec.measure.b] && (() => {
          const a = cur[spec.measure.a], b = cur[spec.measure.b];
          return <Label x={W / 2} y={30} text={`${spec.measure.label} ${fmtN(Math.abs(a.x - b.x))} m`} size={18} />;
        })()}
        {spec.decompose && <Label x={W - 16} y={26} text="蓝点：水平方向　橙点：竖直方向" anchor="end" size={12} weight={400} />}
      </svg>
      <div className="scene-controls">
        <button type="button" className="btn sm" onClick={() => { if (t >= T) setT(0); setPlay((p) => !p); }}>{play ? '暂停' : t >= T ? '再看一遍' : '继续'}</button>
        <input aria-label="时间" type="range" min={0} max={T} step={T / 200} value={t} onChange={(e) => { setPlay(false); setT(Number(e.target.value)); }} />
        <span className="muted">t = {fmtN(t)} s</span>
      </div>
    </div>
  );
}

/* ---------------- 受力：斜面 / 浮力 / 杠杆 ---------------- */

function Arrow({ x, y, dx, dy, color, label, anchor = 'start', dash = false }: { x: number; y: number; dx: number; dy: number; color: string; label?: string; anchor?: 'start' | 'middle' | 'end'; dash?: boolean }) {
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len, uy = dy / len, ex = x + dx, ey = y + dy;
  return (
    <g>
      <line x1={x} y1={y} x2={ex - ux * 9} y2={ey - uy * 9} stroke={color} strokeWidth="4.5" strokeDasharray={dash ? '7 5' : undefined} strokeLinecap="round" />
      <path d={`M${ex} ${ey}l${-ux * 16 - uy * 8} ${-uy * 16 + ux * 8}l${uy * 16} ${-ux * 16}z`} fill={color} stroke={color} strokeLinejoin="round" />
      {label && <Label x={ex + (anchor === 'end' ? -8 : 8) + ux * 6} y={ey + uy * 14 + 4} text={label} anchor={anchor} size={13} fill={INK} />}
    </g>
  );
}

function Forces({ spec }: { spec: Spec }) {
  if (spec.type === 'incline') return <Incline spec={spec} />;
  if (spec.type === 'float') return <FloatScene spec={spec} />;
  return <LeverScene spec={spec} />;
}

function Incline({ spec }: { spec: Spec }) {
  const a = spec.angle ?? 30, r = inclineState(a, spec.mass ?? 2, spec.mu ?? 0.5, spec.g ?? 10), th = (a * Math.PI) / 180;
  const bx = 40, by = H - 34, len = 420;
  const tx = bx + len * Math.cos(th), ty = by - len * Math.sin(th);
  const cx = bx + 250 * Math.cos(th), cy = by - 250 * Math.sin(th); // 斜面上的接触点
  const K = 6.5; // 每牛顿多少像素
  const up = { x: Math.cos(th), y: -Math.sin(th) }; // 沿斜面向上
  const out = { x: -Math.sin(th), y: -Math.cos(th) }; // 垂直斜面向外
  const px = cx + out.x * 24, py = cy + out.y * 24; // 物块中心
  const items: [string, string][] = [['#15141A', `重力 G = ${fmtN(r.W)} N`], ['#FF5B24', `沿斜面分力 ${fmtN(r.down)} N`], ['#2F5BEA', `垂直斜面分力 ${fmtN(r.perp)} N`], ['#17A673', `支持力 ${fmtN(r.perp)} N`], ['#E2392B', `${r.slides ? '滑动摩擦力' : '静摩擦力'} ${fmtN(r.f)} N`]];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="斜面受力">
      <path d={`M${bx} ${by}L${tx} ${ty}L${tx} ${by}Z`} fill="#F6D7A7" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d={`M${bx + 80} ${by}A80 80 0 0 0 ${bx + 80 * Math.cos(th)} ${by - 80 * Math.sin(th)}`} fill="none" stroke={INK} strokeWidth="2" />
      <Label x={bx + 92} y={by - 8} text={`${a}°`} anchor="start" size={14} />
      <g transform={`translate(${cx} ${cy}) rotate(${-a})`}><rect x="-32" y="-48" width="64" height="48" rx="5" fill="#F06292" stroke={INK} strokeWidth="3" /></g>
      <Arrow x={px} y={py} dx={-up.x * r.down * K} dy={-up.y * r.down * K} color="#FF5B24" dash />
      <Arrow x={px} y={py} dx={-out.x * r.perp * K} dy={-out.y * r.perp * K} color="#2F5BEA" dash />
      <Arrow x={px} y={py} dx={out.x * r.perp * K} dy={out.y * r.perp * K} color="#17A673" />
      <Arrow x={px} y={py} dx={up.x * r.f * K} dy={up.y * r.f * K} color="#E2392B" />
      <Arrow x={px} y={py} dx={0} dy={r.W * K} color={INK} />
      <g transform={`translate(${W - 250} 16)`}>
        <rect width="236" height="132" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        {items.map(([c, t], i) => (
          <g key={t} transform={`translate(12 ${22 + i * 22})`}><rect width="22" height="7" y="-6" rx="2" fill={c} stroke={INK} strokeWidth="1.2" /><text x="30" y="0" fontSize="13" fontWeight="700">{t}</text></g>
        ))}
      </g>
      <g transform={`translate(${W - 250} 160)`}>
        <rect width="236" height="62" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={12} y={22} text={`最大静摩擦 μ·mg·cosθ = ${fmtN(r.fmax)} N`} anchor="start" size={13} />
        <Label x={12} y={46} text={r.slides ? `下滑分力更大：下滑，a = ${fmtN(r.a)} m/s²` : '静摩擦能抵消下滑分力：保持静止'} anchor="start" size={13} fill={r.slides ? '#E2392B' : '#17A673'} />
      </g>
    </svg>
  );
}

function FloatScene({ spec }: { spec: Spec }) {
  const r = floatState(spec.rho_obj ?? 0.6, spec.rho_liq ?? 1), blk = 110;
  const tank = { x: 40, y: 56, w: 300, h: 270 }, surface = 140, floor = tank.y + tank.h - blk;
  const target = r.floats ? surface - blk + r.frac * blk : floor;
  const [top, setTop] = useState(reduced() ? target : 8);
  useRaf(Math.abs(top - target) > 0.4, (dt) => setTop((t) => t + (target - t) * Math.min(1, dt * 4)));
  const sub = Math.max(0, Math.min(blk, top + blk - surface));
  const K = Math.min(2.4, 150 / Math.max(r.G, r.F, 1)), cx = tank.x + tank.w / 2, cy = top + blk / 2; // 最长的箭头不超过容器
  const items: [string, string][] = [[INK, `重力 G = ${fmtN(r.G)} N`], ['#2F5BEA', `浮力 F浮 = ${fmtN(r.F)} N`], ...(r.N > 0.05 ? ([['#17A673', `容器底的支持力 ${fmtN(r.N)} N`]] as [string, string][]) : [])];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="浮沉演示">
      <rect x={tank.x} y={surface} width={tank.w} height={tank.y + tank.h - surface} fill="#BFE6FF" />
      <path d={`M${tank.x} ${tank.y}V${tank.y + tank.h}H${tank.x + tank.w}V${tank.y}`} fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
      <line x1={tank.x} x2={tank.x + tank.w} y1={surface} y2={surface} stroke="#2F5BEA" strokeWidth="2" strokeDasharray="5 5" />
      <rect x={cx - blk / 2} y={top} width={blk} height={blk} rx="6" fill={spec.color ?? '#E3A869'} stroke={INK} strokeWidth="3" />
      {sub > 0 && <rect x={cx - blk / 2 + 3} y={top + blk - sub} width={blk - 6} height={Math.max(0, sub - 3)} fill="#2F5BEA" opacity="0.2" />}
      <Label x={cx} y={top + 26} text={spec.name ?? '物块'} size={15} />
      <Label x={cx} y={top + 44} text={`${spec.rho_obj} g/cm³`} size={11} weight={400} />
      <Arrow x={cx - 22} y={cy + 6} dx={0} dy={Math.min(r.G * K, tank.y + tank.h - 8 - (cy + 6))} color={INK} />
      <Arrow x={cx + 22} y={cy + 6} dx={0} dy={-r.F * K} color="#2F5BEA" />
      {r.N > 0.05 && <Arrow x={cx + 46} y={tank.y + tank.h - 2} dx={0} dy={-Math.min(r.N * K, 70)} color="#17A673" />}
      <text x={tank.x + 10} y={tank.y + tank.h + 18} fontSize="12" fill="#6B6874">水 ρ = {spec.rho_liq} g/cm³</text>
      <g transform={`translate(${tank.x + tank.w + 30} 70)`}>
        <rect width="210" height={items.length * 24 + 56} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={12} y={24} text={r.floats ? `漂浮：浸入 ${Math.round(r.frac * 100)}%` : '下沉：物体密度比水大'} anchor="start" size={15} fill={r.floats ? '#17A673' : '#E2392B'} />
        {items.map(([c, t], i) => <g key={t} transform={`translate(12 ${52 + i * 24})`}><rect width="22" height="7" y="-6" rx="2" fill={c} stroke={INK} strokeWidth="1.2" /><text x="30" y="0" fontSize="13" fontWeight="700">{t}</text></g>)}
      </g>
    </svg>
  );
}

function LeverScene({ spec }: { spec: Spec }) {
  const left = (spec.left ?? []) as [number, number][], right = (spec.right ?? []) as [number, number][];
  const r = leverState(left, right);
  const cx = W / 2, y = 190, cell = 44;
  const stack = (n: number, x: number) => Array.from({ length: n }, (_, i) => (
    <g key={i}><rect x={x - 16} y={y + 30 + i * 24} width="32" height="22" rx="3" fill="#FFD43B" stroke={INK} strokeWidth="2.5" /><text x={x} y={y + 46 + i * 24} fontSize="11" textAnchor="middle" fontWeight="700">100g</text></g>
  ));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="杠杆平衡">
      <path d={`M${cx - 44} ${H - 30}H${cx + 44}L${cx} ${y + 10}z`} fill="#8A5A36" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <line x1={cx - cell * 6.5} x2={cx + cell * 6.5} y1={y} y2={y} stroke={INK} strokeWidth="14" strokeLinecap="round" />
      <line x1={cx - cell * 6.5} x2={cx + cell * 6.5} y1={y} y2={y} stroke="#E3A869" strokeWidth="8" strokeLinecap="round" />
      {Array.from({ length: 13 }, (_, i) => i - 6).map((c) => (
        <g key={c}><line x1={cx + c * cell} x2={cx + c * cell} y1={y - 12} y2={y - 6} stroke={INK} strokeWidth="2" />{c !== 0 && <text x={cx + c * cell} y={y - 18} fontSize="12" textAnchor="middle" fill="#6B6874">{Math.abs(c)}</text>}</g>
      ))}
      <circle cx={cx} cy={y} r="9" fill="#FF5B24" stroke={INK} strokeWidth="3" />
      {left.map(([n, c]) => <g key={`l${c}`}><line x1={cx - c * cell} x2={cx - c * cell} y1={y} y2={y + 30} stroke={INK} strokeWidth="2" />{stack(n, cx - c * cell)}</g>)}
      {right.map(([n, c]) => <g key={`r${c}`}><line x1={cx + c * cell} x2={cx + c * cell} y1={y} y2={y + 30} stroke={INK} strokeWidth="2" />{stack(n, cx + c * cell)}</g>)}
      <Label x={cx - 120} y={64} text={`左：${left.map(([n, c]) => `${n}×${c}`).join(' + ')} = ${r.L}`} size={16} fill="#2F5BEA" />
      <Label x={cx + 120} y={64} text={`右：${right.map(([n, c]) => `${n}×${c}`).join(' + ')} = ${r.R}`} size={16} fill="#FF5B24" />
      <Label x={cx} y={96} text={r.balanced ? '平衡：F₁L₁ = F₂L₂' : '不平衡'} size={18} fill={r.balanced ? '#17A673' : '#E2392B'} />
    </svg>
  );
}

/* ---------------- 凸透镜光路 ---------------- */

function Rays({ spec }: { spec: Spec }) {
  const f = spec.f ?? 10, u = spec.u ?? 20, h = spec.h ?? 4;
  const im = lensImage(f, u, h);
  const cxp = 330, axis = 190, k = Math.min(10, 250 / Math.max(u, Math.abs(im.v), 2 * f));
  const X = (d: number) => cxp + d * k, Y = (v: number) => axis - v * k;
  const ox = X(-u), oy = Y(h), ix = X(im.v), iy = Y(im.ih);
  const [t, setT] = useState(reduced() ? 1 : 0);
  useRaf(t < 1, (dt) => setT((v) => Math.min(1, v + dt / 1.2)));
  const far = 280;
  // three principal rays from the tip of the object, drawn up to the lens then beyond
  const slope = (x1: number, y1: number, x2: number, y2: number) => (y2 - y1) / (x2 - x1);
  const ext = (x: number, y: number, m: number, to: number) => [to, y + m * (to - x)];
  const m3 = slope(cxp, oy, X(f), axis); // parallel ray, after lens passes through far focus
  const m2 = slope(ox, oy, cxp, axis); // through the optical centre
  const [r1x, r1y] = ext(cxp, oy, m3, cxp + far), [r2x, r2y] = ext(ox, oy, m2, cxp + far);
  const virtual = !im.real;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="凸透镜成像光路">
      <line x1="10" x2={W - 10} y1={axis} y2={axis} stroke={INK} strokeWidth="2" strokeDasharray="6 5" opacity="0.5" />
      <path d={`M${cxp} ${axis - 150}q18 150 0 300q-18 -150 0 -300z`} fill="#BFE6FF" stroke="#2F5BEA" strokeWidth="3" />
      {[-2 * f, -f, f, 2 * f].map((d) => (
        <g key={d}><circle cx={X(d)} cy={axis} r="4" fill={INK} /><text x={X(d)} y={axis + 20} fontSize="12" textAnchor="middle" fontWeight="700">{Math.abs(d) === f ? (d < 0 ? 'F' : 'F′') : d < 0 ? '2F' : '2F′'}</text></g>
      ))}
      <g><line x1={ox} y1={axis} x2={ox} y2={oy} stroke="#E2392B" strokeWidth="5" strokeLinecap="round" /><path d={`M${ox - 7} ${oy + 8}L${ox} ${oy}L${ox + 7} ${oy + 8}`} fill="none" stroke="#E2392B" strokeWidth="4" strokeLinecap="round" /><Label x={ox} y={axis + 38} text={`物 u = ${u}`} size={12} /></g>
      <g style={{ opacity: t }}>
        <polyline points={`${ox},${oy} ${cxp},${oy} ${r1x},${r1y}`} fill="none" stroke="#FF5B24" strokeWidth="3" />
        <line x1={ox} y1={oy} x2={r2x} y2={r2y} stroke="#17A673" strokeWidth="3" />
        {virtual && <>
          <line x1={cxp} y1={oy} x2={ix} y2={iy} stroke="#FF5B24" strokeWidth="2.5" strokeDasharray="5 5" />
          <line x1={cxp} y1={axis} x2={ix} y2={iy} stroke="#17A673" strokeWidth="2.5" strokeDasharray="5 5" />
        </>}
        {Math.abs(ix) < W && (
          <g opacity={virtual ? 0.55 : 1}>
            <line x1={ix} y1={axis} x2={ix} y2={iy} stroke="#7B5CFF" strokeWidth="5" strokeLinecap="round" strokeDasharray={virtual ? '6 5' : undefined} />
            <path d={`M${ix - 7} ${iy + (iy < axis ? 8 : -8)}L${ix} ${iy}L${ix + 7} ${iy + (iy < axis ? 8 : -8)}`} fill="none" stroke="#7B5CFF" strokeWidth="4" strokeLinecap="round" />
          </g>
        )}
      </g>
      <g transform="translate(20 20)">
        <rect width="270" height="64" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={12} y={22} text={`像距 v = ${fmtN(Math.abs(im.v))}（${virtual ? '虚像，在物体同一侧' : '实像，在透镜另一侧'}）`} anchor="start" size={13} />
        <Label x={12} y={44} text={`${im.inverted ? '倒立' : '正立'}、${im.scale > 1 ? '放大' : '缩小'}（${fmtN(im.scale)} 倍）`} anchor="start" size={13} fill="#7B5CFF" />
      </g>
    </svg>
  );
}
