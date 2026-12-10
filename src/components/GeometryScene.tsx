import { useEffect, useState } from 'react';
import { pythState, unitState } from '../../shared/sceneMath';
import type { Spec } from '../lib/tutor';
import { useRaf } from '../lib/useRaf';
import { CrossScene } from './CrossScene';

const INK = '#15141A';
const W = 640, H = 360;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmtN = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : String(Math.round(v * 100) / 100));

function Label({ x, y, text, size = 13, anchor = 'middle', weight = 700, fill = INK }: { x: number; y: number; text: string; size?: number; anchor?: 'start' | 'middle' | 'end'; weight?: number; fill?: string }) {
  return <text x={x} y={y} fontSize={size} textAnchor={anchor} fontWeight={weight} fill={fill}>{text}</text>;
}

/** 几何画面：勾股定理、单位圆、等差数列，以及生物的遗传棋盘格。 */
export function Geometry({ spec }: { spec: Spec }) {
  if (spec.type === 'cross') return <CrossScene spec={spec} />;
  if (spec.type === 'pyth') return <Pyth spec={spec} />;
  if (spec.type === 'unit') return <UnitCircle spec={spec} />;
  return <Sequence spec={spec} />;
}

/** 直角三角形，三边上各画一个正方形，把面积写在里面。 */
function Pyth({ spec }: { spec: Spec }) {
  const a = spec.a ?? 3, b = spec.b ?? 4, r = pythState(a, b);
  // 整张图的宽是 a+2b、高是 2a+b（单位长度）：按这个算比例并居中，三块正方形一定画得下。顶部留一条给公式。
  const topY = 54, k = Math.min((W - 40) / (a + 2 * b), (H - 12 - topY) / (2 * a + b), 36);
  const A = a * k, B = b * k;
  const ox = (W - (A + 2 * B)) / 2 + B, oy = topY + (a + b) * k; // 直角顶点
  const base = { x: ox + A, y: oy }; // 底边右端
  const top = { x: ox, y: oy - B }; // 竖边上端
  const [step, setStep] = useState(reduced() ? 3 : 0);
  useEffect(() => {
    if (step >= 3) return;
    const t = setTimeout(() => setStep((x) => x + 1), 650);
    return () => clearTimeout(t);
  }, [step]);
  // 斜边上的正方形：朝三角形外侧（右上方）
  const hx = top.x - base.x, hy = top.y - base.y;
  const nx = -hy, ny = hx; // 垂直于斜边，朝三角形外侧（右上）
  const sq = [base, top, { x: top.x + nx, y: top.y + ny }, { x: base.x + nx, y: base.y + ny }];
  const op = (n: number) => (step >= n ? 1 : 0.12);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="勾股定理">
      <g style={{ opacity: op(1), transition: 'opacity .5s' }}>
        <rect x={ox} y={oy} width={A} height={A} fill="#BFE6FF" stroke={INK} strokeWidth="3" />
        <Label x={ox + A / 2} y={oy + A / 2 + 6} text={`a² = ${r.a2}`} size={16} />
        <rect x={ox - B} y={top.y} width={B} height={B} fill="#FFD9C2" stroke={INK} strokeWidth="3" />
        <Label x={ox - B / 2} y={top.y + B / 2 + 6} text={`b² = ${r.b2}`} size={16} />
      </g>
      <g style={{ opacity: op(2), transition: 'opacity .5s' }}>
        <polygon points={sq.map((p) => `${p.x},${p.y}`).join(' ')} fill="#D4F3E7" stroke={INK} strokeWidth="3" />
        <Label x={(sq[0].x + sq[2].x) / 2} y={(sq[0].y + sq[2].y) / 2 + 6} text={`c² = ${r.c2}`} size={17} />
      </g>
      <path d={`M${ox} ${oy}L${base.x} ${base.y}L${top.x} ${top.y}Z`} fill="#F6D7A7" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
      <path d={`M${ox + 14} ${oy}v-14h-14`} fill="none" stroke={INK} strokeWidth="2.5" />
      <Label x={ox + A / 2} y={oy - 8} text={`a = ${a}`} size={13} fill="#2F5BEA" />
      <Label x={ox + 8} y={oy - B / 2} text={`b = ${b}`} size={13} anchor="start" fill="#FF5B24" />
      <g transform="translate(16 8)" style={{ opacity: op(3), transition: 'opacity .5s' }}>
        <rect width="250" height="46" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={12} y={20} text={`a² + b² = ${r.a2} + ${r.b2} = ${r.a2 + r.b2}`} anchor="start" size={14} />
        <Label x={12} y={38} text={r.integer ? `c = ${r.c}（三边都是整数）` : `c = √${r.c2} ≈ ${fmtN(r.c)}`} anchor="start" size={14} />
      </g>
    </svg>
  );
}

/** 单位圆：点一个角度，看终边与圆的交点坐标。 */
function UnitCircle({ spec }: { spec: Spec }) {
  const list = spec.angles ?? [30];
  const [i, setI] = useState(0);
  const deg = list[i % list.length], u = unitState(deg), rad = (deg * Math.PI) / 180;
  const cx = 222, cy = H / 2 + 4, R = 124;
  const px = cx + R * u.cos, py = cy - R * u.sin;
  const sgn = (v: number) => (v > 1e-9 ? '正' : v < -1e-9 ? '负' : '零');
  const quads: [string, number, number][] = [['Ⅰ', 1, -1], ['Ⅱ', -1, -1], ['Ⅲ', -1, 1], ['Ⅳ', 1, 1]];
  return (
    <div className="scene-motion">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="单位圆">
        <line x1={cx - R - 24} x2={cx + R + 24} y1={cy} y2={cy} stroke={INK} strokeWidth="2" />
        <line x1={cx} x2={cx} y1={cy - R - 24} y2={cy + R + 24} stroke={INK} strokeWidth="2" />
        <circle cx={cx} cy={cy} r={R} fill="#F7FAFD" stroke={INK} strokeWidth="3" />
        {quads.map(([t, sx, sy], q) => (
          <text key={t} x={cx + sx * R * 0.55} y={cy + sy * R * 0.55 + 5} fontSize="16" fontWeight="900" textAnchor="middle" fill={u.quadrant === q + 1 ? '#FF5B24' : '#C9C7D0'}>{t}</text>
        ))}
        <path d={`M${cx + 32} ${cy}A32 32 0 ${deg > 180 ? 1 : 0} 0 ${cx + 32 * Math.cos(rad)} ${cy - 32 * Math.sin(rad)}`} fill="none" stroke="#7B5CFF" strokeWidth="3" />
        <line x1={cx} y1={cy} x2={px} y2={cy} stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" />
        <line x1={px} y1={cy} x2={px} y2={py} stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
        <line x1={cx} y1={cy} x2={px} y2={py} stroke={INK} strokeWidth="3" />
        <circle cx={px} cy={py} r="8" fill="#FFD43B" stroke={INK} strokeWidth="3" />
        <Label x={px + (u.cos >= 0 ? 14 : -14)} y={py + (u.sin >= 0 ? -12 : 20)} text={`(${fmtN(u.cos)}, ${fmtN(u.sin)})`} size={13} anchor={u.cos >= 0 ? 'start' : 'end'} />
        <g transform={`translate(${W - 192} 36)`}>
          <rect width="180" height="176" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <Label x={12} y={28} text={`θ = ${deg}°，第${['一', '二', '三', '四'][u.quadrant - 1]}象限`} anchor="start" size={14} />
          <Label x={12} y={58} text={`cosθ = ${fmtN(u.cos)}（${sgn(u.cos)}）`} anchor="start" size={14} fill="#2F5BEA" />
          <Label x={12} y={84} text={`sinθ = ${fmtN(u.sin)}（${sgn(u.sin)}）`} anchor="start" size={14} fill="#FF5B24" />
          <Label x={12} y={110} text={u.tan === null ? 'tanθ 没有意义' : `tanθ = ${fmtN(u.tan)}`} anchor="start" size={14} />
          <Label x={12} y={146} text={`sin² + cos² = ${fmtN(u.sin * u.sin + u.cos * u.cos)}`} anchor="start" size={14} fill="#17A673" />
        </g>
      </svg>
      <div className="scene-controls">
        {list.map((a, k) => <button key={a} type="button" className={`btn sm ${k === i % list.length ? 'sun' : ''}`} onClick={() => setI(k)}>{a}°</button>)}
        <span className="muted">点一个角度，看交点坐标</span>
      </div>
    </div>
  );
}

/** 数列：steps 把每一项画成台阶；pairs 把数列倒过来对着加。 */
function Sequence({ spec }: { spec: Spec }) {
  const a1 = spec.a1 ?? 3, d = spec.d ?? 2, n = spec.n ?? 10;
  const xs = Array.from({ length: n }, (_, i) => a1 + i * d), last = xs[n - 1];
  const max = Math.max(...xs, 1);
  const pairs = spec.mode === 'pairs';
  const left = 40, right = W - 24, top = 64, bottom = H - 44;
  const slot = (right - left) / n, bw = slot * 0.7;
  const [go, setGo] = useState(reduced() ? 1 : 0);
  useRaf(go < 1, (dt) => setGo((g) => Math.min(1, g + dt / 1.6)));
  const unit = (bottom - top) / (max * (pairs ? 2 : 1));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="等差数列">
      <line x1={left - 6} x2={right} y1={bottom} y2={bottom} stroke={INK} strokeWidth="2.5" />
      {xs.map((v, i) => {
        const x = left + slot * i + (slot - bw) / 2, shown = Math.min(1, Math.max(0, go * n - i));
        const hh = v * unit * shown, h2 = xs[n - 1 - i] * unit * shown;
        return (
          <g key={i}>
            <rect x={x} y={bottom - hh} width={bw} height={hh} fill="#BFE6FF" stroke={INK} strokeWidth="2.5" rx="2" />
            {pairs && <rect x={x} y={bottom - hh - h2} width={bw} height={h2} fill="#FFD9C2" stroke={INK} strokeWidth="2.5" rx="2" />}
            <Label x={x + bw / 2} y={bottom + 18} text={`a${i + 1}`} size={11} weight={400} />
            <Label x={x + bw / 2} y={bottom - hh - (pairs ? h2 : 0) - 6} text={pairs ? `${v}+${xs[n - 1 - i]}` : String(v)} size={pairs ? 10 : 13} />
          </g>
        );
      })}
      <g transform="translate(24 14)">
        <rect width="330" height="30" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <Label x={12} y={20} text={pairs ? `每一对：a₁ + a${n} = ${a1} + ${last} = ${a1 + last}，共 ${n} 对` : `首项 ${a1}，公差 ${d}：每往后一项加 ${d}`} anchor="start" size={13} />
      </g>
      <Label x={W - 24} y={34} text={pairs ? `2Sₙ = ${n}×${a1 + last} = ${n * (a1 + last)}，Sₙ = ${(n * (a1 + last)) / 2}` : `a${n} = ${a1} + ${n - 1}×${d} = ${last}`} anchor="end" size={15} fill="#17A673" />
    </svg>
  );
}
