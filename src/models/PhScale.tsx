import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';

const W = 820, H = 460;
const X0 = 60, PER = 50; // x of pH 0, pixels per pH unit
const KW = 1e-14;
const SUBSTANCES: [string, number][] = [['胃液', 1.5], ['柠檬汁', 2.4], ['食醋', 3], ['雨水', 5.6], ['纯水', 7], ['血液', 7.4], ['肥皂水', 10], ['氨水', 11.6], ['疏通剂', 13]];
const MAX_DIL = 8;

const xOf = (ph: number) => X0 + ph * PER;
const sci = (v: number) => {
  const e = Math.floor(Math.log10(v) + 1e-9);
  const m = v / Math.pow(10, e);
  return `${fmt(m, 2)} × 10${sup(e)}`;
};
const sup = (n: number) => String(n).replace(/-/g, '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]);

/** Exact pH of a strong acid/base of concentration c (mol/L), counting the water's own ions. */
function phOf(ph0: number, dil: number) {
  if (dil === 0 || ph0 === 7) return ph0; // undiluted: the labelled value
  const c = Math.pow(10, -(ph0 < 7 ? ph0 : 14 - ph0)) / Math.pow(10, dil);
  const ion = (c + Math.sqrt(c * c + 4 * KW)) / 2; // dominant ion's concentration
  return ph0 < 7 ? -Math.log10(ion) : 14 + Math.log10(ion);
}

export default function PhScale() {
  const svg = useRef<SVGSVGElement>(null);
  const [ph0, setPh0] = useState(7);
  const [dil, setDil] = useState(0);
  const [say, setSay] = useState<React.ReactNode>('拖动标尺上的圆点，或者点下面的生活用品，看 pH 和离子浓度怎么对应。再点「加水 ×10」看稀释会怎样。');
  const [mood, setMood] = useState<'happy' | 'wow' | 'think' | 'oops'>('happy');
  const { tasks, complete } = useTasks('phscale', ['把圆点拖到 pH = 2，读出氢离子浓度', '把 pH = 3 的酸加水稀释 2 次，看 pH 变成多少', '把 pH = 6 的酸加水稀释 3 次，看看它为什么到不了 8', '算出练一练里的答案']);

  const ph = phOf(ph0, dil);
  const h = Math.pow(10, -ph), oh = KW / h;
  const kind = Math.abs(ph - 7) < 0.05 ? '中性' : ph < 7 ? '酸性' : '碱性';

  const apply = (p0: number, d: number): boolean => {
    setPh0(p0);
    setDil(d);
    const now = phOf(p0, d);
    if (d === 0 && p0 === 2) { complete(0); setSay(<>pH = 2，[H⁺] = 10⁻² = 0.01 mol/L。pH 每小 1，氢离子浓度大 <b>10 倍</b>。</>); setMood('wow'); return true; }
    if (p0 === 3 && d === 2) { complete(1); setSay(<>酸稀释 100 倍，氢离子浓度变成 1/100，pH 从 3 变成 <b>{fmt(now, 1)}</b>：pH 每加 1，浓度变为 1/10。</>); setMood('wow'); return true; }
    if (p0 === 6 && d >= 3) {
      complete(2);
      setSay(<>pH = 6 的酸稀释 1000 倍后 pH = <b>{fmt(now, 2)}</b>，只比 7 略小。酸再稀，水自己电离出的 10⁻⁷ mol/L 氢离子就成了主角，所以<b>酸稀释再多也不会变成碱</b>。</>);
      setMood('think');
      return true;
    }
    return false;
  };

  const drag = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const v = Math.round(clamp((p.x - X0) / PER, 0, 14) * 2) / 2;
      setPh0((cur) => { if (cur !== v) sfx.tick(v / 14); return v; });
      setDil(0);
      if (v === 2) { complete(0); setMood('wow'); setSay(<>pH = 2，[H⁺] = 10⁻² = 0.01 mol/L。pH 每小 1，氢离子浓度大 <b>10 倍</b>。</>); }
      else if (v === 7) { setMood('happy'); setSay(<>pH = 7：[H⁺] = [OH⁻] = 10⁻⁷ mol/L，25 ℃ 时的中性。</>); }
      else { setMood('happy'); setSay(<>pH = {fmt(v, 1)}：[H⁺] = {sci(Math.pow(10, -v))} mol/L，[OH⁻] = {sci(Math.pow(10, v - 14))} mol/L。两者相乘总是 10⁻¹⁴。</>); }
    });
  };

  const pick = (v: number) => {
    sfx.pop();
    if (apply(v, 0)) return;
    setMood('happy');
    setSay(<>pH = {fmt(v, 1)}：{v < 7 ? '酸性' : v > 7 ? '碱性' : '中性'}。[H⁺] = {sci(Math.pow(10, -v))} mol/L。</>);
  };
  const dilute = () => {
    if (dil >= MAX_DIL) return;
    sfx.splash();
    if (apply(ph0, dil + 1)) return;
    setMood('think');
    setSay(<>加水 ×10，已稀释到原来的 10{sup(dil + 1)} 倍（浓度变成 10{sup(-(dil + 1))}）。pH 从 {fmt(phOf(ph0, dil), 2)} 变成 {fmt(phOf(ph0, dil + 1), 2)}。</>);
  };

  // log-scale bars: widths add up to the full track, because [H+]·[OH-] = 10^-14
  const barW = (c: number) => ((Math.log10(c) + 14) / 14) * 700;

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="pH 标尺">
      <rect width={W} height={H} fill="#F4F1EA" />
      <defs>
        <linearGradient id="phgrad" x1="0" x2="1">
          {['#E2392B', '#F06A2B', '#FFB020', '#FFE14A', '#BFE04A', '#17A673', '#3FB6A8', '#2F8BEA', '#2F5BEA', '#5B3FD0', '#6F2FA8'].map((c, i, a) => (
            <stop key={i} offset={`${(i / (a.length - 1)) * 100}%`} stopColor={c} />
          ))}
        </linearGradient>
      </defs>
      <text x={X0} y="50" fontSize="16" fontWeight="700">pH 标尺（广泛 pH 试纸的颜色）</text>
      <rect x={X0} y="112" width={14 * PER} height="46" rx="4" fill="url(#phgrad)" stroke="#15141A" strokeWidth="3" />
      {Array.from({ length: 15 }, (_, i) => (
        <g key={i}>
          <line x1={xOf(i)} y1="158" x2={xOf(i)} y2="168" stroke="#15141A" strokeWidth="2" />
          <text x={xOf(i)} y="186" fontSize="14" textAnchor="middle" fontWeight={i === 7 ? 900 : 400}>{i}</text>
        </g>
      ))}
      <text x={xOf(0) + 4} y="104" fontSize="13" fill="#E2392B" fontWeight="700">酸性 ←</text>
      <text x={xOf(14) - 4} y="104" fontSize="13" fill="#2F5BEA" fontWeight="700" textAnchor="end">→ 碱性</text>
      <text x={xOf(7)} y="104" fontSize="13" textAnchor="middle" fontWeight="700">中性</text>
      {/* everyday substances */}
      {SUBSTANCES.map(([name, v], i) => (
        <g key={name} className="handle" onPointerDown={() => pick(v)}>
          <line x1={xOf(v)} y1="158" x2={xOf(v)} y2={i % 2 ? 236 : 212} stroke="#15141A" strokeWidth="1" strokeDasharray="2 3" opacity="0.5" />
          <rect x={xOf(v) - 24} y={i % 2 ? 236 : 212} width="48" height="22" rx="3" fill={ph0 === v && dil === 0 ? '#FFD43B' : '#fff'} stroke="#15141A" strokeWidth="2" />
          <text x={xOf(v)} y={i % 2 ? 251 : 227} fontSize="12" textAnchor="middle" fontWeight="700">{name}</text>
        </g>
      ))}
      {/* marker: shows the dissolving result after dilution, and a ghost at the starting value */}
      {dil > 0 && (
        <g opacity="0.45">
          <path d={`M${xOf(ph0)} 110 l-9 -16 h18 z`} fill="#6B6874" stroke="#15141A" strokeWidth="2" />
          <text x={xOf(ph0)} y="86" fontSize="11" textAnchor="middle">稀释前</text>
        </g>
      )}
      <g className="handle" onPointerDown={drag}>
        <rect x={xOf(clamp(ph, 0, 14)) - 22} y="60" width="44" height="62" fill="transparent" />
        <path d={`M${xOf(clamp(ph, 0, 14))} 112 l-12 -22 h24 z`} fill="#15141A" />
        <circle cx={xOf(clamp(ph, 0, 14))} cy="80" r="14" fill="#FFD43B" stroke="#15141A" strokeWidth="3" />
        <text x={xOf(clamp(ph, 0, 14))} y="85" fontSize="12" textAnchor="middle" fontWeight="900">{fmt(ph, ph < 3 || dil > 0 ? 2 : 1)}</text>
        {dil === 0 && ph0 === 7 && <circle cx={xOf(7)} cy="80" r="22" fill="none" stroke="#FF5B24" strokeWidth="3" className="hint-ring" />}
      </g>
      {/* ion concentration bars (log scale) */}
      <g transform="translate(60 300)">
        <text x="0" y="0" fontSize="14" fontWeight="700">离子浓度（对数刻度，每一格 = 10 倍）</text>
        {[['H⁺', h, '#E2392B'], ['OH⁻', oh, '#2F5BEA']].map(([name, c, color], i) => (
          <g key={name as string} transform={`translate(0 ${18 + i * 54})`}>
            <rect width="700" height="22" fill="#fff" stroke="#15141A" strokeWidth="2" />
            <rect width={clamp(barW(c as number), 0, 700)} height="22" fill={color as string} opacity="0.85" />
            {Array.from({ length: 13 }, (_, k) => <line key={k} x1={((k + 1) * 700) / 14} y1="0" x2={((k + 1) * 700) / 14} y2="22" stroke="#fff" strokeWidth="1.5" opacity="0.7" />)}
            <text x="6" y="40" fontSize="13" fontWeight="700">[{name as string}] = {sci(c as number)} mol/L</text>
          </g>
        ))}
      </g>
    </svg>
  );

  return (
    <ItemShell
      id="phscale"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <button type="button" className="btn sm sun" onClick={dilute} disabled={dil >= MAX_DIL || ph0 === 7}>加水 ×10</button>
          <button type="button" className="btn sm" onClick={() => apply(ph0, 0)} disabled={dil === 0}>还原</button>
          <span className="muted" style={{ fontSize: 13 }}>已稀释 {dil === 0 ? '0 次' : `${dil} 次（${'1' + '0'.repeat(dil)} 倍）`}</span>
        </>
      }
      readout={
        <Readout items={[
          ['pH', fmt(ph, 2)],
          ['[H⁺]', `${sci(h)} mol/L`],
          ['[OH⁻]', `${sci(oh)} mol/L`],
          ['酸碱性', kind],
        ]} />
      }
      side={
        <Problem
          q="25 ℃ 时：（1）0.01 mol/L 的盐酸 pH 是多少？（2）pH = 11 的氢氧化钠溶液加水稀释到原来的 100 倍，pH 变成多少？"
          fields={[{ label: '（1）pH', answer: 2 }, { label: '（2）pH', answer: 9 }]}
          hint="（1）pH = −lg[H⁺]。（2）碱稀释：先看 [OH⁻]，pH = 14 − pOH。"
          solution={<p>（1）[H⁺] = 10⁻² mol/L，pH = 2。（2）pH = 11 → [OH⁻] = 10⁻³，稀释 100 倍后 [OH⁻] = 10⁻⁵，pOH = 5，pH = 14 − 5 = 9。碱稀释 pH 向 7 靠近，永远不会低于 7。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
