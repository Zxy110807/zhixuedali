import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { evalFn } from '../../shared/sceneMath';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

type Mode = 'js' | 'rate' | 'use' | 'yeast';
type Talk = { text: ReactNode; mood: Mood };
/** 每种模式各自给出：画面内容、操作按钮、实时数据、讲解。 */
type Part = { svg: ReactNode; controls: ReactNode; readout: [string, ReactNode][]; talk: Talk };
type SvgRef = RefObject<SVGSVGElement | null>;
type Rect = { x: number; y: number; w: number; h: number };
/** J/S、增长速率、K 值三种模式共用的参数：环境容纳量、增长率、时间。 */
type Env = { k: number; r: number; t: number; setK: (v: number) => void; setR: (v: number) => void; setT: (v: number) => void; playing: boolean; setPlaying: (v: boolean) => void };

const T = 30, YMAX = 1000, N0 = 10, RMAX = 200;
/** 逻辑斯谛（S 型）增长：k 环境容纳量、r 增长率、n0 起始数量。 */
const sN = (k: number, r: number, t: number, n0 = N0) => evalFn({ t: 'sgrow', k, n0, r }, t);
const jN = (r: number, t: number) => evalFn({ t: 'jgrow', n0: N0, r }, t);
/** 逻辑斯谛模型的增长速率 dN/dt = rN(1 − N/K)。 */
const rate = (k: number, r: number, n: number) => r * n * (1 - n / k);
/** 种群从 n0 长到 n（n0 < n < k）需要的时刻。 */
const tAt = (k: number, r: number, n: number, n0 = N0) => Math.log((k / n0 - 1) / (k / n - 1)) / r;

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n: number) => String(n).split('').map((c) => SUP[Number(c)] ?? c).join('');
/** 大数写成 a×10ⁿ。 */
const sci = (v: number) => { const e = Math.floor(Math.log10(Math.abs(v))); return `${(v / 10 ** e).toFixed(1)}×10${sup(e)}`; };
const num = (v: number) => (Math.abs(v) >= 10000 ? sci(v) : fmt(v, v < 100 ? 1 : 0));

const scales = (P: Rect, xr: [number, number], yr: [number, number]) => ({
  X: (v: number) => P.x + ((clamp(v, xr[0], xr[1]) - xr[0]) / (xr[1] - xr[0])) * P.w,
  Y: (v: number) => P.y + P.h - ((clamp(v, yr[0], yr[1]) - yr[0]) / (yr[1] - yr[0])) * P.h,
});
type Sc = ReturnType<typeof scales>;
/** 画一条曲线；clip 给定时，y 超过 clip 就截断（用于冲出图外的 J 型）。 */
const line = (f: (x: number) => number, S: Sc, xr: [number, number], clip?: number) => {
  let d = '';
  for (let i = 0; i <= 240; i++) {
    const x = xr[0] + ((xr[1] - xr[0]) * i) / 240, y = f(x);
    if (clip !== undefined && y > clip) break;
    d += `${d ? 'L' : 'M'}${S.X(x).toFixed(1)} ${S.Y(y).toFixed(1)}`;
  }
  return d;
};

/** 一块坐标系：白底卡片、网格、刻度和坐标轴名称。 */
function Frame({ P, S, xr, yr, xt, yt, xl, yl, card = true }: { P: Rect; S: Sc; xr: [number, number]; yr: [number, number]; xt: number[]; yt: number[]; xl: string; yl: string; card?: boolean }) {
  return (
    <g>
      {card && <rect x={P.x - 54} y={P.y - 34} width={P.w + 68} height={P.h + 82} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />}
      {yt.map((v) => (
        <g key={v}>
          <line x1={P.x} x2={P.x + P.w} y1={S.Y(v)} y2={S.Y(v)} stroke={INK} strokeOpacity="0.08" />
          <text x={P.x - 8} y={S.Y(v) + 4} fontSize="11" textAnchor="end" fill={GREY} fontFamily="var(--num)">{v}</text>
        </g>
      ))}
      {xt.map((v) => <text key={v} x={S.X(v)} y={P.y + P.h + 17} fontSize="11" textAnchor="middle" fill={GREY} fontFamily="var(--num)">{v}</text>)}
      <path d={`M${P.x} ${P.y}V${P.y + P.h}H${P.x + P.w}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <text x={P.x - 44} y={P.y - 13} fontSize="12" fill={GREY}>{yl}</text>
      <text x={P.x + P.w} y={P.y + P.h + 38} fontSize="12" textAnchor="end" fill={GREY}>{xl}</text>
    </g>
  );
}

/** 前三种模式共用的操作：时间、环境容纳量 K、增长率 r、播放。 */
const envControls = (env: Env, showT = true) => (
  <>
    {showT && <Slider label="时间 t" value={env.t} min={0} max={T} step={0.2} format={(x) => fmt(x, 1)} onChange={(x) => { env.setPlaying(false); env.setT(x); }} color="var(--ink)" />}
    <Slider label="环境容纳量 K" value={env.k} min={200} max={900} step={50} onChange={env.setK} color="var(--green)" />
    <Slider label="增长率 r" value={env.r} min={0.2} max={0.8} step={0.05} format={(x) => fmt(x, 2)} onChange={env.setR} color="var(--orange)" />
    <button type="button" className="btn sm sun" onClick={() => { sfx.tap(); if (!env.playing && env.t >= T) env.setT(0); env.setPlaying(!env.playing); }}>{env.playing ? '⏸ 暂停' : '▶ 播放'}</button>
    <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); env.setPlaying(false); env.setT(0); }}>回到 t = 0</button>
  </>
);

/* ============================== ① J 型与 S 型 ============================== */

const PJ: Rect = { x: 70, y: 48, w: 440, h: 326 };

function useJS(env: Env, svg: SvgRef): Part {
  const { k, r, t } = env;
  const S = scales(PJ, [0, T], [0, YMAX]);
  const nS = sN(k, r, t), nJ = jN(r, t), lam = Math.exp(r);
  const jOver = nJ > YMAX;
  const grab = (e: RPointerEvent) => {
    env.setPlaying(false);
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      env.setT(clamp(Math.round(((q.x - PJ.x) / PJ.w) * T * 10) / 10, 0, T));
    });
  };
  const swarm = (n: number, x0: number, y0: number, color: string) => Array.from({ length: Math.min(80, Math.max(0, Math.round(n / 8))) }, (_, i) => <circle key={i} cx={x0 + (i % 20) * 10 + 5} cy={y0 + Math.floor(i / 20) * 10 + 5} r="3.2" fill={color} />);
  const over = (n: number) => (n > 640 ? `（只画 640 个）` : '');

  const svgEl = (
    <g>
      <Frame P={PJ} S={S} xr={[0, T]} yr={[0, YMAX]} xt={[0, 5, 10, 15, 20, 25, 30]} yt={[0, 200, 400, 600, 800, 1000]} xl="时间 t" yl="种群数量 N（N₀ = 10）" />
      <line x1={PJ.x} x2={PJ.x + PJ.w} y1={S.Y(k)} y2={S.Y(k)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="8 5" />
      <text x={PJ.x + PJ.w - 6} y={S.Y(k) - 6} fontSize="12" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>K = {k}</text>
      <line x1={PJ.x} x2={PJ.x + PJ.w} y1={S.Y(k / 2)} y2={S.Y(k / 2)} stroke={VIOLET} strokeWidth="1.5" strokeDasharray="4 5" />
      <text x={PJ.x + PJ.w - 6} y={S.Y(k / 2) + 15} fontSize="12" fontWeight="700" textAnchor="end" fill={VIOLET} {...halo}>K/2 = {k / 2}</text>
      <path d={line((x) => jN(r, x), S, [0, T], YMAX)} fill="none" stroke={BLUE} strokeWidth="4" strokeLinejoin="round" />
      <path d={line((x) => sN(k, r, x), S, [0, T])} fill="none" stroke={ORANGE} strokeWidth="5" strokeLinejoin="round" />
      <text x={S.X(Math.log(YMAX / N0) / r) + 8} y={PJ.y + 16} fontSize="13" fontWeight="700" fill={BLUE} {...halo}>J 型：Nₜ = N₀λᵗ</text>
      <text x={S.X(2.5)} y={S.Y(sN(k, r, 2.5)) - 10} fontSize="13" fontWeight="700" fill={ORANGE} {...halo}>S 型</text>
      <line x1={S.X(t)} x2={S.X(t)} y1={PJ.y} y2={PJ.y + PJ.h} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx={S.X(t)} cy={S.Y(nS)} r="7" fill={ORANGE} stroke={INK} strokeWidth="2.5" />
      {!jOver && <circle cx={S.X(t)} cy={S.Y(nJ)} r="6" fill={BLUE} stroke={INK} strokeWidth="2.5" />}
      <g className="handle" onPointerDown={grab}><rect x={PJ.x} y={PJ.y} width={PJ.w} height={PJ.h} fill="transparent" /></g>

      {/* 条件对比 */}
      <rect x="538" y="14" width="270" height="118" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="36" fontSize="13" fontWeight="700" fill={BLUE}>J 型：理想条件</text>
      <text x="550" y="56" fontSize="12" fill={GREY}>食物、空间充裕；气候适宜；没有天敌</text>
      <text x="550" y="76" fontSize="12" fill={GREY}>每个时间单位数量变为 λ = {fmt(lam, 2)} 倍</text>
      <text x="550" y="100" fontSize="13" fontWeight="700" fill={ORANGE}>S 型：现实条件</text>
      <text x="550" y="120" fontSize="12" fill={GREY}>资源和空间有限；种内斗争；有天敌</text>

      {/* 此刻两个种群的数量 */}
      <rect x="538" y="142" width="270" height="110" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="164" fontSize="13" fontWeight="700">此刻 t = {fmt(t, 1)}</text>
      <text x="550" y="188" fontSize="13" fontWeight="700" fill={BLUE}>J 型：Nₜ = N₀λᵗ</text>
      <text x="550" y="208" fontSize="13" fontWeight="700" fill={BLUE}>= 10 × {fmt(lam, 2)}<tspan dy="-5" fontSize="9">{fmt(t, 1)}</tspan><tspan dy="5"> ≈ {num(nJ)}</tspan></text>
      <text x="550" y="234" fontSize="13" fontWeight="700" fill={ORANGE}>S 型：N = {fmt(nS, 0)}</text>

      {/* 种群的样子 */}
      <rect x="538" y="262" width="270" height="168" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="284" fontSize="13" fontWeight="700">种群的样子（1 个点 = 8 个个体）</text>
      <text x="550" y="308" fontSize="12" fontWeight="700" fill={BLUE}>J 型</text>
      <text x="796" y="308" fontSize="12" textAnchor="end" fill={GREY}>N = {num(nJ)} {over(nJ)}</text>
      {swarm(nJ, 546, 314, BLUE)}
      <text x="550" y="378" fontSize="12" fontWeight="700" fill={ORANGE}>S 型</text>
      <text x="796" y="378" fontSize="12" textAnchor="end" fill={GREY}>N = {fmt(nS, 0)} {over(nS)}</text>
      {swarm(nS, 546, 384, ORANGE)}
    </g>
  );

  const near = Math.abs(nS - k / 2) < 0.03 * k;
  const talk: Talk = t === 0
    ? { text: <>种群起始数量 N₀ = 10。食物、空间充裕、气候适宜、没有天敌时，Nₜ = N₀λᵗ，每个时间单位数量都变成原来的 <b>λ = {fmt(lam, 2)}</b> 倍，越涨越快——<b>J 型增长</b>；现实里资源和空间有限，种群增长先快后慢，最后稳定在<b>环境容纳量 K = {k}</b>——<b>S 型增长</b>。点「▶ 播放」，或拖动图上的竖线比较两条曲线。</>, mood: 'happy' }
    : near
      ? { text: <>此刻 S 型种群数量 N = <b>{fmt(nS, 0)}</b>，约等于 K/2 = {k / 2}：这里<b>增长最快</b>。往左数量少、基数小；往右接近 K、食物空间紧张，增长都慢。切换到「增长速率」可以看得更清楚。</>, mood: 'wow' }
      : jOver
        ? { text: <>t = {fmt(t, 1)} 时 J 型已经涨到 <b>{num(nJ)}</b>，冲出图外；而 S 型只有 {fmt(nS, 0)}，稳定在 K = {k} 附近。J 型只出现在资源无限的理想条件，或者种群刚进入一个新环境、空间和资源还很充裕的一段时间。</>, mood: 'think' }
        : nS > 0.9 * k
          ? { text: <>S 型种群已有 {fmt(nS, 0)}，接近 K = {k}，几乎不再增长：出生率 ≈ 死亡率。J 型还在涨（{num(nJ)}）——它假设资源无限，现实做不到。把 K 调大试试：环境变好，稳定后的数量会跟着变大。</>, mood: 'think' }
          : { text: <>t = {fmt(t, 1)}：J 型 {num(nJ)}，S 型 {fmt(nS, 0)}。开始时两条曲线几乎重合（资源还很充裕）；差别在后面：S 型越来越慢。拖动竖线，找 S 型增长最快的那一刻。</>, mood: 'happy' };

  return {
    svg: svgEl,
    controls: envControls(env),
    readout: [
      ['时间 t', fmt(t, 1)],
      ['J 型数量', num(nJ)],
      ['S 型数量', fmt(nS, 0)],
      ['倍数 λ', fmt(lam, 2)],
    ],
    talk,
  };
}

/* ============================== ② 增长速率：K/2 处最快 ============================== */

const PT: Rect = { x: 70, y: 52, w: 440, h: 124 };
const PB: Rect = { x: 70, y: 252, w: 440, h: 126 };
const KEEP_F = [0.1, 0.3, 0.5, 0.7, 0.9];

function useRate(env: Env, svg: SvgRef): Part {
  const { k, r, t } = env;
  const n = sN(k, r, t), v = rate(k, r, n), vMax = (r * k) / 4;
  const A = scales(PT, [0, T], [0, YMAX]), B = scales(PB, [0, YMAX], [0, RMAX]);
  const grabT = (e: RPointerEvent) => {
    env.setPlaying(false);
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      env.setT(clamp(Math.round(((q.x - PT.x) / PT.w) * T * 10) / 10, 0, T));
    });
  };
  /** 在抛物线上拖：给定数量 N，反过来求它出现的时间。 */
  const grabN = (e: RPointerEvent) => {
    env.setPlaying(false);
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      const nn = clamp(((q.x - PB.x) / PB.w) * YMAX, N0, k * 0.995);
      env.setT(clamp(Math.round(tAt(k, r, nn) * 10) / 10, 0, T));
    });
  };
  const near = Math.abs(n - k / 2) < 0.03 * k;

  const svgEl = (
    <g>
      <rect x="16" y="14" width="508" height="416" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <Frame P={PT} S={A} xr={[0, T]} yr={[0, YMAX]} xt={[0, 5, 10, 15, 20, 25, 30]} yt={[0, 250, 500, 750, 1000]} xl="时间 t" yl="种群数量 N" card={false} />
      <line x1={PT.x} x2={PT.x + PT.w} y1={A.Y(k)} y2={A.Y(k)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="8 5" />
      <text x={PT.x + PT.w - 6} y={A.Y(k) - 6} fontSize="12" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>K = {k}</text>
      <line x1={PT.x} x2={PT.x + PT.w} y1={A.Y(k / 2)} y2={A.Y(k / 2)} stroke={VIOLET} strokeWidth="1.5" strokeDasharray="4 5" />
      <text x={PT.x + PT.w - 6} y={A.Y(k / 2) + 15} fontSize="12" fontWeight="700" textAnchor="end" fill={VIOLET} {...halo}>K/2 = {k / 2}</text>
      <path d={line((x) => sN(k, r, x), A, [0, T])} fill="none" stroke={ORANGE} strokeWidth="5" strokeLinejoin="round" />
      {/* 切线：越陡，增长越快 */}
      <line x1={A.X(t - 1.2)} y1={A.Y(n - v * 1.2)} x2={A.X(t + 1.2)} y2={A.Y(n + v * 1.2)} stroke={YELLOW} strokeWidth="4" strokeLinecap="round" />
      <line x1={A.X(t)} x2={A.X(t)} y1={PT.y} y2={PT.y + PT.h} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx={A.X(t)} cy={A.Y(n)} r="7" fill={ORANGE} stroke={INK} strokeWidth="2.5" />
      <g className="handle" onPointerDown={grabT}><rect x={PT.x} y={PT.y} width={PT.w} height={PT.h} fill="transparent" /></g>

      <Frame P={PB} S={B} xr={[0, YMAX]} yr={[0, RMAX]} xt={[0, 200, 400, 600, 800, 1000]} yt={[0, 50, 100, 150, 200]} xl="种群数量 N" yl="增长速率（每单位时间增加多少）" card={false} />
      <path d={line((x) => rate(k, r, x), B, [0, k])} fill="none" stroke={YELLOW} strokeWidth="5" strokeLinejoin="round" />
      <path d={`M${B.X(k / 2)} ${B.Y(0)}V${B.Y(vMax)}H${B.X(0)}`} fill="none" stroke={VIOLET} strokeWidth="1.5" strokeDasharray="4 5" />
      <text x={B.X(k / 2)} y={PB.y + PB.h - 7} fontSize="12" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>K/2 = {k / 2}</text>
      <text x={PB.x + 6} y={B.Y(vMax) - 6} fontSize="12" fontWeight="700" fill={VIOLET} {...halo}>最大 rK/4 = {fmt(vMax, 1)}</text>
      <line x1={B.X(n)} x2={B.X(n)} y1={B.Y(v)} y2={B.Y(0)} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx={B.X(n)} cy={B.Y(v)} r="9" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <g className="handle" onPointerDown={grabN}><circle cx={B.X(n)} cy={B.Y(v)} r="26" fill="transparent" /></g>

      {/* 公式代入当前数字 */}
      <rect x="538" y="14" width="270" height="138" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="36" fontSize="13" fontWeight="700">逻辑斯谛模型</text>
      <text x="550" y="62" fontSize="15" fontWeight="700" fill={BLUE}>dN/dt = rN(1 − N/K)</text>
      <text x="550" y="90" fontSize="13">= {fmt(r, 2)} × {fmt(n, 0)} × (1 − {fmt(n, 0)}/{k})</text>
      <text x="550" y="118" fontSize="15" fontWeight="700" fill={ORANGE}>= {fmt(v, 1)} 个/单位时间</text>
      <text x="550" y="140" fontSize="11" fill={GREY}>N = K/2 时最大：rK/4 = {fmt(vMax, 1)}</text>

      {/* 不同数量下的增长速率 */}
      <rect x="538" y="162" width="270" height="162" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="184" fontSize="13" fontWeight="700">不同种群数量时的增长速率</text>
      {KEEP_F.map((f, i) => {
        const y = 210 + i * 24, val = rate(k, r, f * k), on = Math.abs(n / k - f) < 0.05;
        return (
          <g key={f}>
            <text x="550" y={y} fontSize="12" fontWeight={on ? 900 : 400} fill={on ? VIOLET : GREY}>{f}K = {Math.round(f * k)}</text>
            <rect x="628" y={y - 12} width={Math.max(2, 130 * (val / vMax))} height="14" fill={on ? VIOLET : '#C9B8FF'} stroke={INK} strokeWidth="1.5" />
            <text x={636 + Math.max(2, 130 * (val / vMax))} y={y} fontSize="12" fontWeight="700" fontFamily="var(--num)">{fmt(val, 1)}</text>
          </g>
        );
      })}

      {/* 为什么先快后慢 */}
      <rect x="538" y="334" width="270" height="96" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="356" fontSize="13" fontWeight="700">为什么先快后慢？</text>
      <text x="550" y="378" fontSize="12" fill={GREY}>N 增大 → 食物、空间变紧张，</text>
      <text x="550" y="398" fontSize="12" fill={GREY}>出生率下降、死亡率上升；</text>
      <text x="550" y="418" fontSize="12" fill={GREY}>N = K 时出生率 = 死亡率，净增长为 0。</text>
    </g>
  );

  const talk: Talk = near
    ? { text: <>N = {fmt(n, 0)}，正好是 K/2 = {k / 2}，增长速率达到最大：rK/4 = {fmt(r, 2)} × {k} ÷ 4 = <b>{fmt(vMax, 1)}</b> 个/单位时间。这就是渔业上「捕捞后保留在 K/2 左右」的依据。</>, mood: 'wow' }
    : n > 0.9 * k
      ? { text: <>N = {fmt(n, 0)}，接近 K = {k}，增长速率只剩 {fmt(v, 1)}；到 K 时为 0（出生率 = 死亡率）。<b>数量最多的时候，并不是增长最快的时候。</b></>, mood: 'think' }
      : n < N0 * 2
        ? { text: <>刚开始 N 只有 {fmt(n, 0)}：增长率 r 固定，但基数小，所以增长速率也只有 {fmt(v, 1)}。往下拖，看速率怎么变；上图里的黄色切线越陡，增长越快。</>, mood: 'happy' }
        : { text: <>N = {fmt(n, 0)} 时增长速率 = rN(1 − N/K) = {fmt(r, 2)} × {fmt(n, 0)} × (1 − {fmt(n, 0)}/{k}) = <b>{fmt(v, 1)}</b> 个/单位时间。拖动上图竖线或抛物线上的黄点，找速率最大的位置。</>, mood: 'happy' };

  return {
    svg: svgEl,
    controls: envControls(env),
    readout: [
      ['种群数量 N', fmt(n, 0)],
      ['增长速率', `${fmt(v, 1)} /单位时间`],
      ['K/2', String(k / 2)],
      ['最大速率 rK/4', fmt(vMax, 1)],
    ],
    talk,
  };
}

/* ============================== ③ K 值与利用：捕捞与改变环境 ============================== */

const PF: Rect = { x: 70, y: 48, w: 440, h: 326 };
const FT = 12; // 捕捞演示：每 1 个时间单位捕捞一次，共 12 次
type UseSub = 'fish' | 'env';
type EnvAct = 'kill' | 'down' | 'up';
const ACT: Record<EnvAct, { name: string; color: string; lines: string[] }> = {
  kill: { name: '只捕杀（K 不变）', color: ORANGE, lines: ['把种群从 K 捕到 0.2K，', '食物、空间还够，出生率 > 死亡率，', '种群很快又回到 K。'] },
  down: { name: '降低环境容纳量 K′', color: VIOLET, lines: ['清理粮食、封堵洞穴、投放天敌，', '环境阻力增大，K′ 降低，', '种群稳定后只剩 K′。'] },
  up: { name: '改善栖息地（K′ 增大）', color: BLUE, lines: ['改善栖息地、扩大保护区，', 'K′ 增大，', '种群能增长到新的 K′。'] },
};

function useUse(on: boolean, env: Env, svg: SvgRef, win: (what: 'fish' | 'env') => void): Part {
  const { k, r, t } = env;
  const [sub, setSub] = useState<UseSub>('fish');
  const [keep, setKeep] = useState(50); // 每次捕捞后保留 K 的百分之几
  const [fishing, setFishing] = useState(false);
  const [act, setAct] = useState<EnvAct>('kill');
  const [k2, setK2] = useState(450);
  const [moved, setMoved] = useState(false);
  const fs = useRef({ t: 0 });
  const done = useRef({ fish: false, env: false });
  const [, force] = useState(0);

  const h = (k * keep) / 100;
  const per = sN(k, r, 1, h) - h; // 每次捕捞的渔获
  const count = Math.floor(fs.current.t + 1e-9);
  const fishN = sN(k, r, fs.current.t - count, h);
  const kk = act === 'down' ? Math.min(k2, k - 50) : act === 'up' ? Math.max(k2, k + 50) : k;
  const nNew = act === 'kill' ? sN(k, r, t, 0.2 * k) : sN(kk, r, t, k);
  const yieldAt = (f: number) => sN(k, r, 1, f * k) - f * k;
  const yMax = Math.max(...KEEP_F.map(yieldAt));

  useRaf(on && fishing, (dt) => {
    const s = fs.current, before = Math.floor(s.t + 1e-9);
    s.t = Math.min(FT, s.t + dt * 1.6);
    if (Math.floor(s.t + 1e-9) !== before) sfx.tap();
    if (s.t >= FT) setFishing(false);
    force((x) => x + 1);
  });
  useEffect(() => { fs.current.t = 0; setFishing(false); }, [k, r]);
  useEffect(() => {
    if (!done.current.fish && count >= 3 && Math.abs(keep - 50) <= 10) { done.current.fish = true; win('fish'); }
    if (!done.current.env && act === 'down' && moved && kk <= k - 50) { done.current.env = true; win('env'); }
  });
  const setKeepPct = (v: number) => { sfx.tick(v / 100); setKeep(v); fs.current.t = 0; setFishing(false); };
  const switchAct = (v: EnvAct) => { setAct(v); setMoved(false); setK2(v === 'down' ? Math.max(200, k - 150) : v === 'up' ? Math.min(1000, k + 200) : k); };
  const switchSub = (v: UseSub) => { setSub(v); setFishing(false); if (v === 'env') env.setPlaying(false); };
  const grab = (e: RPointerEvent) => {
    env.setPlaying(false);
    startDrag(e, (ev) => { const q = svgPoint(svg.current, ev.clientX, ev.clientY); env.setT(clamp(Math.round(((q.x - PF.x) / PF.w) * T * 10) / 10, 0, T)); });
  };
  const S = scales(PF, [0, sub === 'fish' ? FT : T], [0, YMAX]);
  const S12 = scales(PF, [0, FT], [0, YMAX]);

  const fishSvg = (
    <g>
      <Frame P={PF} S={S12} xr={[0, FT]} yr={[0, YMAX]} xt={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]} yt={[0, 200, 400, 600, 800, 1000]} xl="时间 t（每 1 个时间单位捕捞一次）" yl="鱼群数量 N" />
      <line x1={PF.x} x2={PF.x + PF.w} y1={S12.Y(k)} y2={S12.Y(k)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="8 5" />
      <text x={PF.x + PF.w - 6} y={S12.Y(k) - 6} fontSize="12" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>K = {k}</text>
      <path d={line((x) => sN(k, r, x), S12, [0, FT])} fill="none" stroke="#9AA3B5" strokeWidth="3" strokeDasharray="7 6" />
      <text x={PF.x + PF.w - 6} y={S12.Y(k) + 16} fontSize="12" fontWeight="700" textAnchor="end" fill={GREY} {...halo}>不捕捞：S 型增长</text>
      <line x1={PF.x} x2={PF.x + PF.w} y1={S12.Y(h)} y2={S12.Y(h)} stroke={BLUE} strokeWidth="2" strokeDasharray="4 5" />
      <text x={PF.x + 6} y={S12.Y(h) - 6} fontSize="12" fontWeight="700" fill={BLUE} {...halo}>每次捕捞后保留 h = {fmt(h, 0)}</text>
      <path d={line((x) => sN(k, r, x - Math.floor(x + 1e-9), h), S12, [0, FT])} fill="none" stroke={ORANGE} strokeWidth="4" strokeLinejoin="round" />
      <line x1={S12.X(fs.current.t)} x2={S12.X(fs.current.t)} y1={PF.y} y2={PF.y + PF.h} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx={S12.X(fs.current.t)} cy={S12.Y(fishN)} r="7" fill={ORANGE} stroke={INK} strokeWidth="2.5" />

      <rect x="538" y="14" width="270" height="122" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="36" fontSize="13" fontWeight="700">渔业捕捞：K = {k}，r = {fmt(r, 2)}</text>
      <text x="550" y="60" fontSize="13">捕捞后保留 h = <tspan fontWeight="700" fill={BLUE}>{fmt(h, 0)}</tspan>（K 的 {keep}%）</text>
      <text x="550" y="84" fontSize="13">1 个时间单位后长到 {fmt(h + per, 0)} 条</text>
      <text x="550" y="112" fontSize="14" fontWeight="700" fill={ORANGE}>→ 每次渔获 {fmt(per, 1)} 条</text>

      <rect x="538" y="146" width="270" height="172" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="168" fontSize="13" fontWeight="700">保留不同数量时，每次的渔获</text>
      {KEEP_F.map((f, i) => {
        const y = 194 + i * 24, val = yieldAt(f), on = Math.abs(keep / 100 - f) < 0.06;
        return (
          <g key={f}>
            <text x="550" y={y} fontSize="12" fontWeight={on ? 900 : 400} fill={on ? BLUE : GREY}>留 {f * 100}%K</text>
            <rect x="618" y={y - 12} width={Math.max(2, 120 * (val / yMax))} height="14" fill={on ? ORANGE : '#FFD9C2'} stroke={INK} strokeWidth="1.5" />
            <text x={626 + Math.max(2, 120 * (val / yMax))} y={y} fontSize="12" fontWeight="700" fontFamily="var(--num)">{fmt(val, 1)}</text>
          </g>
        );
      })}

      <rect x="538" y="328" width="270" height="102" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="352" fontSize="14" fontWeight="700" fill={BLUE}>已捕 {count} 次，累计 {fmt(count * per, 0)} 条</text>
      <text x="550" y="378" fontSize="12" fill={GREY}>保留在 K/2 左右时，每次渔获最多；</text>
      <text x="550" y="398" fontSize="12" fill={GREY}>留得太少（0.1K）或太多（0.9K）都少。</text>
      <text x="550" y="418" fontSize="12" fill={GREY}>鱼群数量在 h 和 {fmt(h + per, 0)} 之间上下波动。</text>
    </g>
  );

  const envSvg = (
    <g>
      <Frame P={PF} S={S} xr={[0, T]} yr={[0, YMAX]} xt={[0, 5, 10, 15, 20, 25, 30]} yt={[0, 200, 400, 600, 800, 1000]} xl="时间 t" yl="种群数量 N" />
      <line x1={PF.x} x2={PF.x + PF.w} y1={S.Y(k)} y2={S.Y(k)} stroke={GREEN} strokeWidth="2.5" strokeDasharray="8 5" />
      <text x={PF.x + 6} y={S.Y(k) - 6} fontSize="12" fontWeight="700" fill={GREEN} {...halo}>K = {k}</text>
      <path d={line((x) => sN(k, r, x), S, [0, T])} fill="none" stroke="#9AA3B5" strokeWidth="3" strokeDasharray="7 6" />
      <text x={S.X(2.5)} y={S.Y(sN(k, r, 2.5)) - 10} fontSize="12" fontWeight="700" fill={GREY} {...halo}>原来的 S 型</text>
      {act !== 'kill' && (
        <g>
          <line x1={PF.x} x2={PF.x + PF.w} y1={S.Y(kk)} y2={S.Y(kk)} stroke={ACT[act].color} strokeWidth="2.5" strokeDasharray="8 5" />
          <text x={PF.x + PF.w - 6} y={S.Y(kk) + (kk > k ? -6 : 16)} fontSize="12" fontWeight="700" textAnchor="end" fill={ACT[act].color} {...halo}>K′ = {kk}</text>
        </g>
      )}
      <path d={line((x) => (act === 'kill' ? sN(k, r, x, 0.2 * k) : sN(kk, r, x, k)), S, [0, T])} fill="none" stroke={ACT[act].color} strokeWidth="5" strokeLinejoin="round" />
      <line x1={S.X(t)} x2={S.X(t)} y1={PF.y} y2={PF.y + PF.h} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx={S.X(t)} cy={S.Y(sN(k, r, t))} r="5" fill="#9AA3B5" stroke={INK} strokeWidth="2" />
      <circle cx={S.X(t)} cy={S.Y(nNew)} r="7" fill={ACT[act].color} stroke={INK} strokeWidth="2.5" />
      <g className="handle" onPointerDown={grab}><rect x={PF.x} y={PF.y} width={PF.w} height={PF.h} fill="transparent" /></g>

      <rect x="538" y="14" width="270" height="122" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="38" fontSize="14" fontWeight="700" fill={ACT[act].color}>{ACT[act].name}</text>
      {ACT[act].lines.map((s, i) => <text key={i} x="550" y={64 + i * 22} fontSize="12.5">{s}</text>)}

      <rect x="538" y="146" width="270" height="110" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="168" fontSize="13" fontWeight="700">此刻 t = {fmt(t, 1)}</text>
      <text x="550" y="192" fontSize="13" fill={GREY}>原来的环境：N = {fmt(sN(k, r, t), 0)}</text>
      <text x="550" y="216" fontSize="13" fontWeight="700" fill={ACT[act].color}>{act === 'kill' ? '捕杀之后' : '新的环境'}：N = {fmt(nNew, 0)}</text>
      <text x="550" y="240" fontSize="12" fill={GREY}>稳定后：{k} → {kk}</text>

      <rect x="538" y="266" width="270" height="164" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="550" y="288" fontSize="13" fontWeight="700">稳定后的种群数量</text>
      <text x="550" y="316" fontSize="12" fill={GREY}>原来</text>
      <rect x="590" y="304" width={Math.max(2, 150 * (k / 1000))} height="16" fill="#9AA3B5" stroke={INK} strokeWidth="1.5" />
      <text x={598 + Math.max(2, 150 * (k / 1000))} y="317" fontSize="12" fontWeight="700" fontFamily="var(--num)">{k}</text>
      <text x="550" y="344" fontSize="12" fill={GREY}>现在</text>
      <rect x="590" y="332" width={Math.max(2, 150 * (kk / 1000))} height="16" fill={ACT[act].color} stroke={INK} strokeWidth="1.5" />
      <text x={598 + Math.max(2, 150 * (kk / 1000))} y="345" fontSize="12" fontWeight="700" fontFamily="var(--num)">{kk}</text>
      <text x="550" y="378" fontSize="12" fill={GREY}>防治鼠害：降低 K 才是长期有效的办法</text>
      <text x="550" y="398" fontSize="12" fill={GREY}>（清理粮食、封堵洞穴、投放天敌）；</text>
      <text x="550" y="418" fontSize="12" fill={GREY}>只捕杀，K 不变，数量还会恢复。</text>
    </g>
  );

  const good = Math.abs(keep - 50) <= 10;
  const fishTalk: Talk = count === 0
    ? { text: <>假设鱼塘的鱼群已经稳定在 K = {k}。每次捕捞后保留 <b>h = {fmt(h, 0)}</b> 条（K 的 {keep}%），鱼群靠自身增长补充，1 个时间单位后再捕一次。点「▶ 开始捕捞」；也可以先把保留量改成别的比例，比较每次的渔获。</>, mood: 'happy' }
    : good
      ? { text: <>已捕 {count} 次，每次 <b>{fmt(per, 1)}</b> 条，累计 {fmt(count * per, 0)} 条。保留量在 K/2 左右，鱼群数量在 {fmt(h, 0)} 和 {fmt(h + per, 0)} 之间上下波动：种群一直处在<b>增长最快</b>的阶段，所以能持续获得最大渔获。</>, mood: 'wow' }
      : keep < 50
        ? { text: <>已捕 {count} 次，每次只有 {fmt(per, 1)} 条。只留 {keep}%K：鱼群基数太小，1 个时间单位只长到 {fmt(h + per, 0)} 条。<b>捕鱼不是捕得越狠越好</b>——剩下的鱼太少，补充得也慢。</>, mood: 'oops' }
        : { text: <>已捕 {count} 次，每次只有 {fmt(per, 1)} 条。留了 {keep}%K：鱼群接近 K，食物空间紧张，增长很慢。适当捕捞，让鱼群留在 K/2 左右，才能持续丰收。</>, mood: 'think' };
  const envTalk: Talk = act === 'kill'
    ? { text: <>把种群从 K = {k} 捕杀到 {fmt(0.2 * k, 0)}，但环境容纳量没变：食物、空间还够，出生率大于死亡率。t = {fmt(t, 1)} 时已恢复到 <b>{fmt(nNew, 0)}</b>，最终仍稳定在 K = {k}。<b>只靠捕杀，防治不住有害动物。</b></>, mood: t > 3 ? 'oops' : 'think' }
    : act === 'down'
      ? { text: <>把环境容纳量从 K = {k} 降到 <b>K′ = {kk}</b>：t = {fmt(t, 1)} 时种群为 {fmt(nNew, 0)}，最终稳定在 {kk}。清理粮食、封堵洞穴、投放天敌，都是通过<b>降低环境容纳量</b>来防治有害动物。{moved ? '' : '试着拖动 K′ 滑块。'}</>, mood: moved ? 'wow' : 'think' }
      : { text: <>改善栖息地，把环境容纳量从 K = {k} 增大到 <b>K′ = {kk}</b>：t = {fmt(t, 1)} 时种群为 {fmt(nNew, 0)}，最终稳定在 {kk}。保护濒危动物要<b>增大 K</b>：改善栖息地、建立自然保护区。</>, mood: 'happy' };

  const k2Min = act === 'down' ? 200 : k + 50, k2Max = act === 'down' ? k - 50 : 1000;
  const controls = (
    <>
      <Seg value={sub} onChange={switchSub} options={[['fish', '渔业捕捞'], ['env', '改变环境']]} />
      {sub === 'fish' ? (
        <>
          <Slider label="每次捕捞后保留" value={keep} min={10} max={90} step={5} format={(v) => `${v}% K`} onChange={setKeepPct} color="var(--cobalt)" />
          <button type="button" className="btn sm sun" onClick={() => { sfx.tap(); if (!fishing && fs.current.t >= FT) fs.current.t = 0; setFishing(!fishing); }}>{fishing ? '⏸ 暂停' : '▶ 开始捕捞'}</button>
          {envControls(env, false)}
        </>
      ) : (
        <>
          <Seg value={act} onChange={switchAct} options={[['kill', '只捕杀'], ['down', '降低 K′'], ['up', '增大 K′']]} />
          {act !== 'kill' && k2Max > k2Min && (
            <Slider label="新的环境容纳量 K′" value={kk} min={k2Min} max={k2Max} step={50} onChange={(v) => { sfx.tick(v / 1000); setK2(v); setMoved(true); }} color="var(--violet)" />
          )}
          {envControls(env)}
        </>
      )}
    </>
  );
  return {
    svg: sub === 'fish' ? fishSvg : envSvg,
    controls,
    readout: sub === 'fish'
      ? [['环境容纳量 K', String(k)], ['每次保留 h', fmt(h, 0)], ['每次渔获', `${fmt(per, 1)} 条`], ['已捕次数', `${count} 次`]] as [string, ReactNode][]
      : [['原来的 K', String(k)], ['现在的 K′', String(kk)], ['t 时刻数量', fmt(nNew, 0)], ['稳定后数量', String(kk)]] as [string, ReactNode][],
    talk: sub === 'fish' ? fishTalk : envTalk,
  };
}

/* ============================== ④ 探究培养液中酵母菌种群数量的变化 ============================== */

const DAYS = 8, DIL = 100; // 培养 7 天、计数前培养液稀释 100 倍
const A0 = 0.6, AK = 2.4, AR = 0.9, D_PEAK = 5;
const PEAK = AK / (1 + (AK / A0 - 1) * Math.exp(-AR * D_PEAK));
/** 第 d 天每小方格的酵母菌数：先按逻辑斯谛增长，第 5 天后因营养耗尽、代谢废物积累而下降。 */
const dens = (d: number) => (d <= D_PEAK ? AK / (1 + (AK / A0 - 1) * Math.exp(-AR * d)) : PEAK * Math.exp(-0.3 * (d - D_PEAK)));
/** 每 mL 培养液中的细胞数（×10⁸ 个）= 小方格平均数 × 400 × 10⁴ × 稀释倍数。 */
const perMl = (avg: number) => (avg * 400 * 1e4 * DIL) / 1e8;
const rng = (seed: number) => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const ease = (p: number) => { const x = clamp(p, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

const ZG = 280, ZR = 7; // 放大的一个中方格边长、酵母菌半径
type Cell = { x: number; y: number; edge: '' | 'top' | 'left' | 'bottom' | 'right'; count: boolean };
/** 第 d 天第 q 个中方格里的酵母菌：位置固定，只取决于天数、哪一格和这次取样的质量（bias）。 */
function squareCells(d: number, q: number, bias: number): Cell[] {
  const R = rng(7919 * (d + 1) + 104729 * (q + 1));
  const exp = 16 * dens(d) * bias;
  const n = Math.max(1, Math.round(exp + (R() - 0.5) * 2 * Math.sqrt(exp))); // 这一格按规则要数到的酵母菌数
  const out: Cell[] = [];
  let got = 0;
  const pos = () => ZR + 8 + R() * (ZG - 2 * ZR - 16);
  for (let tries = 0; tries < 4000 && got < n; tries++) {
    let x = pos(), y = pos(), edge: Cell['edge'] = '';
    if (R() < 0.22) {
      const e = Math.floor(R() * 4), along = pos();
      if (e === 0) { x = along; y = 3; edge = 'top'; } else if (e === 1) { x = 3; y = along; edge = 'left'; } else if (e === 2) { x = along; y = ZG - 3; edge = 'bottom'; } else { x = ZG - 3; y = along; edge = 'right'; }
    }
    if (!out.every((c) => Math.hypot(c.x - x, c.y - y) > 2 * ZR + 4)) continue;
    const count = edge === '' || edge === 'top' || edge === 'left';
    out.push({ x, y, edge, count });
    if (count) got++;
  }
  return out;
}
const SQ: [number, number][] = [[0, 0], [0, 4], [2, 2], [4, 0], [4, 4]]; // 计数的 5 个中方格：四角 + 正中
const SQ_NAME = ['左上角', '右上角', '正中', '左下角', '右下角'];
type Rec = { d: number; avg: number; n: number; ok: boolean; why: string };

function useYeast(on: boolean, win: () => void): Part {
  const [day, setDay] = useState(0);
  const [mixed, setMixed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadOk, setLoadOk] = useState(true);
  const [q, setQ] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [wrong, setWrong] = useState<number[]>([]);
  const [counts, setCounts] = useState<number[]>([]);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [manual, setManual] = useState(false);
  const [note, setNote] = useState<Talk | null>(null);
  const an = useRef({ mix: 1, load: 1 });
  const won = useRef(false);
  const [, force] = useState(0);

  const bias = (mixed ? 1 : 0.6) * (loadOk ? 1 : 0.75); // 没摇匀、滴加不当，计数都会偏低
  const cells = useMemo(() => squareCells(day, q, bias), [day, q, bias]);
  const all = useMemo(() => SQ.map((_, i) => squareCells(day, i, bias).filter((c) => c.count).length), [day, bias]);
  const need = cells.filter((c) => c.count).length;
  const sqDone = picked.length === need;
  const total = counts.reduce((a, b) => a + b, 0);
  const avg = total / 80;
  const step = !mixed && !loaded ? 0 : !loaded ? 1 : counts.length < 5 ? 2 : 3;
  const good = recs.filter((r) => r.ok);

  useRaf(on && (an.current.mix < 1 || an.current.load < 1), (dt) => {
    an.current.mix = Math.min(1, an.current.mix + dt / 0.9);
    an.current.load = Math.min(1, an.current.load + dt / 1.1);
    force((x) => x + 1);
  });
  const resetDay = (d: number) => {
    setDay(d); setMixed(false); setLoaded(false); setLoadOk(true); setQ(0); setPicked([]); setWrong([]); setCounts([]);
    an.current = { mix: 1, load: 1 };
  };
  const mix = () => {
    if (mixed) { setNote({ text: <>已经摇匀了，可以直接滴加培养液。</>, mood: 'think' }); return; }
    sfx.fizz(0.5);
    an.current.mix = 0;
    setMixed(true);
    setNote({ text: <>振荡摇匀：酵母菌在培养液里分布均匀了。从液面附近吸取培养液，细胞数才有代表性。</>, mood: 'happy' });
  };
  const load = (ok: boolean) => {
    if (loaded) { setNote({ text: <>已经滴加过了，直接数细胞吧。</>, mood: 'think' }); return; }
    sfx.drip();
    an.current.load = 0;
    setLoaded(true); setLoadOk(ok);
    setNote(ok
      ? { text: <>先盖好盖玻片，再在盖玻片边缘滴一滴培养液：培养液靠毛细作用<b>自行渗入</b>计数室，厚度正好 0.1 mm，没有气泡。</>, mood: 'happy' }
      : { text: <>先滴培养液、再盖盖玻片：盖玻片下面会有<b>气泡</b>，计数室厚度也不准，细胞分布不均匀——这次计数结果不可靠。正确做法是先盖盖玻片，再从边缘滴。</>, mood: 'oops' });
  };
  const clickCell = (i: number) => {
    if (!loaded) { setNote({ text: <>还没滴加培养液，计数室里没有细胞。先完成「② 滴加培养液」。</>, mood: 'think' }); return; }
    if (counts.length === 5) return;
    const c = cells[i];
    if (!c.count) {
      sfx.fail();
      setWrong((w) => (w.includes(i) ? w : [...w, i]));
      setNote({ text: <>这株酵母菌压在{c.edge === 'bottom' ? '下' : '右'}边线上：按「计上不计下、计左不计右」，只计相邻两边（上面和左边），这一株<b>不计</b>。</>, mood: 'oops' });
      return;
    }
    sfx.tap();
    setNote(null);
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  };
  const nextSq = () => {
    if (!sqDone || counts.length === 5) return;
    const nc = [...counts, need];
    setCounts(nc); setManual(true);
    if (nc.length === 5) {
      sfx.ding();
      setNote({ text: <>5 个中方格数完了：共 {nc.reduce((a, b) => a + b, 0)} 个酵母菌。核对下面的计算，然后点「④ 记录这组数据」。</>, mood: 'wow' });
    } else { sfx.pop(); setQ(q + 1); setPicked([]); setWrong([]); setNote(null); }
  };
  const autoRest = () => {
    setCounts(all); setManual(true); sfx.ding();
    setNote({ text: <>按同样的规则数完了 5 个中方格（四角 + 正中）：共 {all.reduce((a, b) => a + b, 0)} 个。核对计算后点「④ 记录这组数据」。</>, mood: 'wow' });
  };
  const record = () => {
    if (counts.length < 5) return;
    const t = counts.reduce((a, b) => a + b, 0), a = t / 80;
    const why = [!mixed && '取样前没有振荡摇匀，吸取的上层培养液里酵母菌偏少', !loadOk && '先滴培养液再盖盖玻片，计数室里有气泡'].filter(Boolean).join('；');
    const rec: Rec = { d: day, avg: a, n: perMl(a), ok: !why, why };
    const next = [...recs.filter((x) => x.d !== day), rec].sort((x, y) => x.d - y.d);
    setRecs(next);
    const n = next.filter((x) => x.ok).length;
    if (rec.ok) {
      sfx.ding();
      if (n >= 3 && !won.current) { won.current = true; win(); }
      setNote({ text: <>第 {day} 天：5 格共 {t} 个 → 小方格平均 {fmt(a, 2)} 个 → 每 mL 约 <b>{fmt(rec.n, 1)}×10⁸</b> 个。{n >= 3 ? '已有 3 天以上的可靠数据，看左下角的曲线。' : `已有 ${n} 天可靠数据，再记 ${3 - n} 天。`}</>, mood: 'wow' });
      if (day < DAYS - 1) resetDay(day + 1);
    } else {
      sfx.fail();
      setNote({ text: <>这次数据不可靠：{why}。计数 {t} 个 → 每 mL 只有 {fmt(rec.n, 1)}×10⁸ 个，比实际偏少。点「重做这一天」，按「摇匀 → 先盖盖玻片再从边缘滴 → 计数」重做。</>, mood: 'oops' });
    }
  };
  const redo = () => {
    sfx.tap();
    setRecs((r) => r.filter((x) => x.d !== day));
    resetDay(day);
    setNote({ text: <>重做第 {day} 天：先振荡摇匀，再按正确方法滴加，然后计数。</>, mood: 'happy' });
  };

  const Z: Rect = { x: 356, y: 44, w: ZG, h: ZG };
  const PC: Rect = { x: 58, y: 300, w: 250, h: 104 };
  const C = scales(PC, [0, 7], [0, 10]);
  const m = ease(an.current.mix), lp = ease(an.current.load), finished = counts.length === 5;
  const inside = cells.filter((c) => c.edge === '').length;
  const tl = cells.filter((c) => c.edge === 'top' || c.edge === 'left').length;
  const br = cells.filter((c) => c.edge === 'bottom' || c.edge === 'right').length;
  const flaskDots = Array.from({ length: 30 }, (_, i) => {
    const R = rng(i * 31 + 7), x = (R() - 0.5) * 2, y = R();
    const yy = lerp(0.84 + 0.14 * y, 0.05 + 0.9 * y, m); // 0 = 液面，1 = 瓶底
    const hw = yy < 0.48 ? 30 + 16 * (yy / 0.48) : 46;
    return { x: 76 + x * (hw - 8), y: 176 + yy * 50 };
  });
  const status = loaded ? (loadOk ? '培养液已渗入计数室' : '计数室里有气泡！') : mixed ? '已摇匀：酵母菌分布均匀' : '培养液静置一夜，酵母菌沉在瓶底';

  const svgEl = (
    <g>
      {/* 装置：培养瓶 → 取样 → 计数板 */}
      <rect x="12" y="12" width="320" height="242" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="33" fontSize="13" fontWeight="700">第 {day} 天 · 取样计数</text>
      <text x="320" y="33" fontSize="11" textAnchor="end" fill={GREY}>25 ℃ 培养，稀释 {DIL} 倍</text>
      {['① 摇匀', '② 滴加', '③ 计数', '④ 记录'].map((s, i) => {
        const bad = (i === 0 && loaded && !mixed) || (i === 1 && loaded && !loadOk);
        const fill = bad ? RED : i < step ? GREEN : i === step ? YELLOW : '#F4F1EA';
        return (
          <g key={s}>
            <rect x={24 + i * 76} y="41" width="68" height="20" rx="10" fill={fill} stroke={INK} strokeWidth="2" />
            <text x={58 + i * 76} y="55" fontSize="11" fontWeight="700" textAnchor="middle" fill={bad || i < step ? '#fff' : INK}>{s}</text>
          </g>
        );
      })}
      <text x="24" y="82" fontSize="12" fontWeight="700" fill={loaded && !loadOk ? RED : GREY}>{status}</text>
      <g transform={`rotate(${an.current.mix < 1 ? Math.sin(an.current.mix * 22) * 7 * (1 - an.current.mix) : 0} 76 232)`}>
        <path d="M46 176L30 200V226Q30 232 36 232H116Q122 232 122 226V200L106 176Z" fill="#F3E7B4" />
        {flaskDots.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.6" fill="#E0B84C" stroke={INK} strokeWidth="0.8" />)}
        <path d="M63 118V150L30 200V226Q30 232 36 232H116Q122 232 122 226V200L89 150V118" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <rect x="59" y="110" width="34" height="9" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      </g>
      <path d="M126 208h24" stroke={INK} strokeWidth="2.5" />
      <path d="M150 203l8 5l-8 5z" fill={INK} />
      <text x="141" y="198" fontSize="11" textAnchor="middle" fill={GREY}>吸取</text>
      <path d="M163 198H177V224Q177 232 170 232Q163 232 163 224Z" fill="#F3E7B4" />
      {[[167, 206], [173, 214], [168, 222], [172, 226]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2" fill="#E0B84C" stroke={INK} strokeWidth="0.6" />)}
      <path d="M159 124V224Q159 232 170 232Q181 232 181 224V124" fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M188 148L234 186" stroke="#9AA3B5" strokeWidth="4" strokeLinecap="round" />
      <circle cx="185" cy="144" r="7" fill={RED} stroke={INK} strokeWidth="2" />
      <rect x="222" y="206" width="100" height="26" rx="3" fill="#DCE7F5" stroke={INK} strokeWidth="2.5" />
      <rect x="242" y="200" width="60" height="6" fill="#C9D6EA" stroke={INK} strokeWidth="2" />
      {loaded && (loadOk
        ? <rect x="238" y="197" width={68 * lp} height="3" fill="#E0B84C" />
        : <>
          <ellipse cx="272" cy="197" rx={30 * Math.min(1, lp / 0.4)} ry="4" fill="#E0B84C" />
          {lp > 0.6 && <circle cx="272" cy="196" r="5" fill="#fff" stroke={INK} strokeWidth="1.5" />}
        </>)}
      {loaded && lp > (loadOk ? 0 : 0.6) && <rect x="236" y="191" width="72" height="6" rx="1" fill="#EAF6FF" stroke={INK} strokeWidth="2" />}
      {loaded && lp < 0.3 && <circle cx="238" cy={lerp(188, 197, lp / 0.3)} r="3" fill="#E0B84C" stroke={INK} strokeWidth="1" />}
      <text x="76" y="247" fontSize="11" textAnchor="middle" fill={GREY}>培养液（酵母菌）</text>
      <text x="170" y="247" fontSize="11" textAnchor="middle" fill={GREY}>取样</text>
      <text x="272" y="247" fontSize="11" textAnchor="middle" fill={GREY}>血细胞计数板</text>

      {/* 逐日记录 */}
      <rect x="12" y="262" width="320" height="190" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="283" fontSize="13" fontWeight="700">逐日记录（每 mL 细胞数，×10⁸ 个）</text>
      <Frame P={PC} S={C} xr={[0, 7]} yr={[0, 10]} xt={[0, 1, 2, 3, 4, 5, 6, 7]} yt={[0, 2, 4, 6, 8, 10]} xl="培养天数" yl="" card={false} />
      {good.length >= 3 && <path d={line((x) => perMl(dens(x)), C, [0, 7])} fill="none" stroke="#9AA3B5" strokeWidth="2.5" strokeDasharray="6 5" />}
      {recs.map((r) => (r.ok
        ? <circle key={r.d} cx={C.X(r.d)} cy={C.Y(r.n)} r="5" fill={GREEN} stroke={INK} strokeWidth="2" />
        : <path key={r.d} d={`M${C.X(r.d) - 4} ${C.Y(r.n) - 4}l8 8m0 -8l-8 8`} stroke={RED} strokeWidth="2.5" />))}
      {recs.map((r) => <text key={`t${r.d}`} x={C.X(r.d)} y={C.Y(r.n) - 9} fontSize="10" fontWeight="700" textAnchor="middle" fill={r.ok ? INK : RED} {...halo}>{fmt(r.n, 1)}</text>)}
      {recs.length === 0 && <text x={C.X(3.5)} y={C.Y(5)} fontSize="12" textAnchor="middle" fill="#B5B2BC">记录 3 天以上的可靠数据，这里会画出曲线</text>}

      {/* 计数室放大 */}
      <rect x="340" y="12" width="468" height="440" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="352" y="33" fontSize="13" fontWeight="700">计数室放大：一个中方格（4 × 4 = 16 个小方格）</text>
      <text x="796" y="33" fontSize="12" textAnchor="end" fill={GREY}>{SQ_NAME[q]} · 第 {Math.min(q + 1, 5)}/5 格</text>
      <rect x={Z.x} y={Z.y} width={ZG} height={ZG} fill="#FDFDFB" />
      {[1, 2, 3].map((i) => (
        <g key={i} stroke={INK} strokeWidth="1" strokeOpacity="0.45">
          <line x1={Z.x + i * 70} x2={Z.x + i * 70} y1={Z.y} y2={Z.y + ZG} />
          <line x1={Z.x} x2={Z.x + ZG} y1={Z.y + i * 70} y2={Z.y + i * 70} />
        </g>
      ))}
      <clipPath id="population-zoom"><rect x={Z.x} y={Z.y} width={ZG} height={ZG} /></clipPath>
      <g clipPath="url(#population-zoom)">
        {loaded
          ? cells.map((c, i) => <circle key={i} cx={Z.x + c.x} cy={Z.y + c.y} r={ZR} fill="#F4D58D" stroke={INK} strokeWidth="1.5" />)
          : <text x={Z.x + 140} y={Z.y + 146} fontSize="13" textAnchor="middle" fill="#B5B2BC">滴加培养液后，酵母菌会出现在这里</text>}
      </g>
      <rect x={Z.x} y={Z.y} width={ZG} height={ZG} fill="none" stroke={INK} strokeWidth="3" />
      {loaded && cells.map((c, i) => (
        <g key={`h${i}`} className="handle" onPointerDown={() => clickCell(i)}>
          <circle cx={Z.x + c.x} cy={Z.y + c.y} r="17" fill="transparent" />
          {picked.includes(i) && <circle cx={Z.x + c.x} cy={Z.y + c.y} r="11" fill="none" stroke={GREEN} strokeWidth="3" />}
          {wrong.includes(i) && <path d={`M${Z.x + c.x - 10} ${Z.y + c.y - 10}l20 20m0 -20l-20 20`} stroke={RED} strokeWidth="2.5" />}
        </g>
      ))}
      <text x="652" y="62" fontSize="12" fill={GREY}>已计数</text>
      <text x="652" y="98" fontSize="32" fontWeight="900" fontFamily="var(--num)" fill={sqDone || finished ? GREEN : INK}>{picked.length}</text>
      <text x="702" y="98" fontSize="13" fill={GREY}>/ {need} 个</text>
      {([['压上线：计', GREEN], ['压左线：计', GREEN], ['压下线：不计', RED], ['压右线：不计', RED]] as [string, string][]).map(([s, c], i) => (
        <g key={s}>
          <circle cx="659" cy={137 + i * 18} r="6" fill="none" stroke={c} strokeWidth="2.5" />
          <text x="672" y={141 + i * 18} fontSize="12">{s}</text>
        </g>
      ))}
      <text x="722" y="218" fontSize="11" textAnchor="middle" fill={GREY}>计数室：25 个中方格</text>
      {Array.from({ length: 25 }, (_, i) => {
        const rr = Math.floor(i / 5), cc = i % 5, idx = SQ.findIndex(([a, b]) => a === rr && b === cc);
        const fill = idx === q ? YELLOW : idx >= 0 && idx < counts.length ? GREEN : idx >= 0 ? '#C9B8FF' : '#F4F1EA';
        return <rect key={i} x={672 + cc * 20} y={224 + rr * 20} width="20" height="20" fill={fill} stroke={INK} strokeWidth="1.5" />;
      })}

      {/* 计算 */}
      <line x1="352" x2="796" y1="334" y2="334" stroke={INK} strokeOpacity="0.15" />
      <text x="352" y="356" fontSize="13">5 个中方格计数：{counts.length ? counts.join(' + ') : '—'}{finished ? ` = ${total}` : ''}</text>
      <text x="352" y="380" fontSize="13">小方格平均数 = {finished ? `${total} ÷ 80 = ${fmt(avg, 2)}` : '—'}</text>
      <text x="352" y="404" fontSize="12.5" fill={GREY}>每 mL = 平均数 × 400 × 10⁴ × 稀释倍数</text>
      <text x="352" y="428" fontSize="13" fontWeight="700" fill={BLUE}>{finished ? `= ${fmt(avg, 2)} × 400 × 10⁴ × ${DIL} ≈ ${fmt(perMl(avg), 1)} × 10⁸ 个` : '（数完 5 个中方格后算出）'}</text>
      <rect x="636" y="342" width="160" height="94" rx="5" fill="#F7F5EF" stroke={INK} strokeWidth="1.5" />
      <text x="648" y="362" fontSize="12" fontWeight="700" fill={sqDone || finished ? GREEN : GREY}>{!loaded ? '还没滴加培养液' : finished ? '✔ 5 格都已数完' : sqDone ? `✔ 这一格：${need} 个` : `还差 ${need - picked.length} 个`}</text>
      <text x="648" y="384" fontSize="12" fill={GREY}>格内 {inside} 个</text>
      <text x="648" y="404" fontSize="12" fill={GREEN}>压上/左线 {tl} 个：计</text>
      <text x="648" y="424" fontSize="12" fill={RED}>压下/右线 {br} 个：不计</text>
    </g>
  );

  const peakRec = good.reduce((a, b) => (b.n > a.n ? b : a), good[0]);
  const guide = step === 0
    ? <>第 {day} 天。培养液静置了一夜，酵母菌沉在瓶底。取样计数前要先<b>振荡摇匀</b>，让酵母菌分布均匀——否则吸取的上层培养液里细胞偏少。先点「① 振荡摇匀」。</>
    : step === 1
      ? <>已摇匀。现在把培养液滴到血细胞计数板上：<b>先盖好盖玻片，再在盖玻片边缘滴一滴</b>，让培养液自行渗入计数室。</>
      : step === 2
        ? <>数第 {q + 1} 格（{SQ_NAME[q]}）：逐个点要计数的酵母菌。压线的细胞只计相邻两边——<b>计上不计下、计左不计右</b>。这一格一共要数 {need} 个。</>
        : <>5 格共 {total} 个 → 小方格平均 {fmt(avg, 2)} 个 → 每 mL ≈ <b>{fmt(perMl(avg), 1)}×10⁸</b> 个。点「④ 记录这组数据」。</>;
  const trend = good.length >= 3 && peakRec
    ? <> 已有 {good.length} 天可靠数据：数量从第 {good[0].d} 天的 {fmt(good[0].n, 1)}×10⁸ 升到第 {peakRec.d} 天的 {fmt(peakRec.n, 1)}×10⁸，{peakRec.d < good[good.length - 1].d ? '之后又下降——培养液里的营养物质被消耗、代谢废物积累、pH 改变，出生率小于死亡率。' : '还在上升。'}</>
    : null;
  const talk: Talk = note ?? { text: <>{guide}{trend}</>, mood: good.length >= 3 ? 'wow' : 'happy' };

  return {
    svg: svgEl,
    controls: (
      <>
        <button type="button" className={`btn sm ${step === 0 ? 'sun' : ''}`} onClick={mix}>① 振荡摇匀</button>
        <button type="button" className={`btn sm ${step === 1 ? 'sun' : ''}`} onClick={() => load(true)}>② 盖盖玻片，边缘滴加</button>
        <button type="button" className="btn sm" onClick={() => load(false)}>✗ 先滴后盖（错误）</button>
        <button type="button" className={`btn sm ${step === 2 && sqDone ? 'sun' : ''}`} disabled={!sqDone || finished} onClick={nextSq}>{q < 4 ? '数下一个中方格' : '这一格数完了'}</button>
        <button type="button" className="btn sm" disabled={!manual || finished || !loaded} onClick={autoRest}>用同样的规则数完 5 格</button>
        <button type="button" className={`btn sm ${step === 3 ? 'sun' : ''}`} disabled={!finished} onClick={record}>④ 记录这组数据</button>
        <button type="button" className="btn sm ghost" onClick={redo}>重做这一天</button>
      </>
    ),
    readout: [
      ['培养天数', `第 ${day} 天`],
      ['已数中方格', `${counts.length} / 5`],
      ['小方格平均数', finished ? fmt(avg, 2) : '—'],
      ['每 mL 细胞数', finished ? `${fmt(perMl(avg), 1)}×10⁸` : '—'],
    ],
    talk,
  };
}

/* ============================== 页面 ============================== */

const MODES: [Mode, string][] = [['js', 'J 型与 S 型'], ['rate', '增长速率'], ['use', 'K 值与利用'], ['yeast', '酵母菌计数']];

/** 种群数量的变化：J 型与 S 型对比 → 增长速率（K/2 最快）→ K 值的利用（捕捞、改变环境）→ 酵母菌计数实验。 */
export default function Population() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('js');
  const [k, setK] = useState(600);
  const [r, setR] = useState(0.4);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const got = useRef({ fish: false, env: false });
  const { tasks, complete } = useTasks('population', [
    '把时间拖到 S 型增长最快的那一刻（种群数量约为 K/2）',
    '「K 值与利用」：捕鱼后让鱼群留在 K/2 左右并捕捞 3 次以上；再把环境容纳量 K′ 调低',
    '「酵母菌计数」：按「摇匀 → 滴加 → 计数 → 记录」完成 3 天的可靠计数',
    '算出练一练里的答案',
  ]);
  const env: Env = { k, r, t, setK, setR, setT, playing, setPlaying };
  const winUse = (what: 'fish' | 'env') => {
    got.current[what] = true;
    if (got.current.fish && got.current.env) complete(1);
  };

  useRaf(playing && mode !== 'yeast', (dt) => setT((v) => Math.min(T, Math.round((v + dt * 2.5) * 10) / 10)));
  useEffect(() => { if (playing && t >= T) setPlaying(false); }, [playing, t]);
  useEffect(() => { if (Math.abs(sN(k, r, t) - k / 2) < 0.03 * k) complete(0); }, [t, k, r, complete]);

  const parts: Record<Mode, Part> = {
    js: useJS(env, svg),
    rate: useRate(env, svg),
    use: useUse(mode === 'use', env, svg, winUse),
    yeast: useYeast(mode === 'yeast', () => complete(2)),
  };
  const p = parts[mode];
  const go = (v: Mode) => { setMode(v); setPlaying(false); };

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="种群数量增长的 J 型与 S 型曲线">
      <rect width={W} height={H} fill="#FFFDF8" />
      {p.svg}
    </svg>
  );

  return (
    <ItemShell
      id="population"
      stage={stage}
      tasks={tasks}
      mood={p.talk.mood}
      say={p.talk.text}
      controls={<><Seg value={mode} onChange={go} options={MODES} />{p.controls}</>}
      readout={<Readout items={p.readout} />}
      side={
        <Problem
          q="在「探究培养液中酵母菌种群数量的变化」实验中，用血细胞计数板（25×16 规格，计数室 1 mm × 1 mm × 0.1 mm）计数。某次 5 个中方格（共 80 个小方格）内的酵母菌数分别是 18、22、20、24、16。（1）每个小方格平均有多少个酵母菌？（2）若培养液稀释了 10 倍，每 mL 培养液中有多少个酵母菌？（3）若培养液没有稀释，每 mL 培养液中有多少个酵母菌？（4）若该培养液中酵母菌种群呈 S 型增长，环境容纳量为 K，则种群数量为多少（用 K 的几分之几表示）时增长速率最大？"
          fields={[
            { label: '（1）小方格平均数', answer: 1.25, tol: 0.01 },
            { label: '（2）稀释 10 倍', answer: 5, unit: '×10⁷ 个' },
            { label: '（3）不稀释', answer: 0.5, unit: '×10⁷ 个' },
            { label: '（4）增长最快时 N', answer: 0.5, unit: 'K' },
          ]}
          hint="（1）80 个小方格共 100 个酵母菌。（2）（3）每 mL 细胞数 = 小方格平均数 × 400 × 10⁴ × 稀释倍数。（4）S 型增长中，种群数量为 K/2 时增长速率最大。"
          solution={<p>（1）5 个中方格共 18 + 22 + 20 + 24 + 16 = 100 个，除以 80 个小方格：100 ÷ 80 = <b>1.25</b> 个。（2）每 mL = 1.25 × 400 × 10⁴ × 10 = 5×10⁷ 个。（3）不稀释：1.25 × 400 × 10⁴ × 1 = 5×10⁶ = 0.5×10⁷ 个。（4）S 型增长中，种群数量为 K/2 = 0.5K 时增长速率最大。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
