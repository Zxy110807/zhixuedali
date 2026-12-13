import { useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { fmt } from '../lib/drag';

const W = 820, H = 460;

export default function Arithmetic() {
  const [a1, setA1] = useState(3);
  const [d, setD] = useState(2);
  const [n, setN] = useState(10);
  const [view, setView] = useState<'steps' | 'pairs'>('steps');
  const { tasks, complete } = useTasks('arithmetic', ['把公差调成负数，看数列怎么变', '切换到「倒序相加」，看每一对的和', '算出前 10 项的和是多少', '算出练一练里的答案']);

  const xs = Array.from({ length: n }, (_, i) => a1 + i * d);
  const last = xs[n - 1];
  const sum = (n * (a1 + last)) / 2;
  const pairs = view === 'pairs';
  const left = 40, right = W - 20, plotTop = 100, plotBottom = 410;
  const slot = (right - left) / Math.max(n, 1), bw = Math.min(slot * 0.7, 60);
  // 数值范围：一项一项看时是每一项；倒序相加时还要算上叠起来的总高（首项 + 末项，每一列都一样）。
  const all = pairs ? [...xs, a1 + last] : xs;
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const unit = (plotBottom - plotTop) / Math.max(hi - lo, 1);
  const Y = (v: number) => plotBottom - (v - lo) * unit;
  // 在数值 v0 到 v1 之间画一块（可以是负数）
  const block = (x: number, v0: number, v1: number, fill: string) => (
    <rect x={x} y={Math.min(Y(v0), Y(v1))} width={bw} height={Math.abs(Y(v1) - Y(v0))} fill={fill} stroke="#15141A" strokeWidth="2.5" rx="2" />
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="等差数列阶梯求和">
      <rect width={W} height={H} fill="#FBFAF6" />
      <line x1={left - 6} x2={right} y1={Y(0)} y2={Y(0)} stroke="#15141A" strokeWidth="2.5" />
      {xs.map((v, i) => {
        const x = left + slot * i + (slot - bw) / 2;
        const mate = xs[n - 1 - i];
        const topV = pairs ? v + mate : v;
        return (
          <g key={i}>
            {block(x, 0, v, '#BFE6FF')}
            {pairs && block(x, v, v + mate, '#FFD9C2')}
            <text x={x + bw / 2} y={H - 10} fontSize="11" textAnchor="middle" fill="#6B6874">a{i + 1}</text>
            <text x={x + bw / 2} y={topV >= 0 ? Y(Math.max(topV, 0)) - 6 : Y(Math.min(topV, 0)) + 14} fontSize={pairs ? 11 : 13} fontWeight="700" textAnchor="middle">{pairs ? `${v}+${mate}` : v}</text>
          </g>
        );
      })}
      <g transform="translate(16 14)">
        <rect width="344" height="62" rx="5" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
        <text x="12" y="25" fontSize="14" fontWeight="700">a{n} = {a1} + {n - 1} × {d} = {last}</text>
        <text x="12" y="49" fontSize="14" fontWeight="700" fill="#17A673">S{n} = {n} × ({a1} + {last}) ÷ 2 = {fmt(sum, 2)}</text>
      </g>
      {pairs && <text x={W - 20} y="40" fontSize="15" fontWeight="700" textAnchor="end" fill="#FF5B24">每一列叠起来都是 {a1 + last}，共 {n} 列 → 2S = {n * (a1 + last)}</text>}
    </svg>
  );

  return (
    <ItemShell
      id="arithmetic"
      stage={stage}
      tasks={tasks}
      mood={pairs ? 'wow' : 'happy'}
      say={
        pairs
          ? <>把数列<b>倒着再写一遍</b>，对应相加：每一对的和都是 a₁ + a{n} = {a1 + last}，一共 {n} 对。所以 2S{n} = {n * (a1 + last)}，<b>S{n} = {fmt(sum, 2)}</b>。</>
          : <>首项 {a1}，公差 <b>{d}</b>：{d > 0 ? '数列递增' : d < 0 ? '数列递减，公差是负数' : '每一项都相同'}。第 {n} 项 a{n} = a₁ + (n−1)d = {a1} + {n - 1}×{d} = <b>{last}</b>，注意是 n−1 个公差，不是 n 个。</>
      }
      controls={
        <>
          <Slider label="首项 a₁" value={a1} min={-10} max={20} onChange={setA1} color="var(--cobalt)" />
          <Slider label="公差 d" value={d} min={-5} max={5} onChange={(v) => { setD(v); if (v < 0) complete(0); }} color="var(--orange)" />
          <Slider label="项数 n" value={n} min={3} max={12} onChange={(v) => { setN(v); if (v === 10 && a1 === 3 && d === 2) complete(2); }} color="var(--green)" />
          <Seg value={view} onChange={(v) => { setView(v); if (v === 'pairs') complete(1); }} options={[['steps', '一项一项看'], ['pairs', '倒序相加']]} />
        </>
      }
      readout={
        <Readout items={[
          ['公差 d', String(d)],
          [`第 ${n} 项`, String(last)],
          ['首尾之和', String(a1 + last)],
          [`前 ${n} 项和`, fmt(sum, 2)],
        ]} />
      }
      side={
        <Problem
          q="等差数列的首项是 5，公差是 3。（1）第 20 项是多少？（2）前 20 项的和是多少？"
          fields={[{ label: '（1）a₂₀', answer: 62 }, { label: '（2）S₂₀', answer: 670 }]}
          hint="（1）aₙ = a₁ + (n−1)d。（2）Sₙ = n(a₁ + aₙ)/2。"
          solution={<p>（1）a₂₀ = 5 + 19 × 3 = 62。（2）S₂₀ = 20 × (5 + 62) / 2 = 670。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
