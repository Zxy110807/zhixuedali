import { useEffect, useState } from 'react';
import { crossState } from '../../shared/sceneMath';
import type { Spec } from '../lib/tutor';

const INK = '#15141A';
const W = 640, H = 360;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const DOM = '#2F5BEA', REC = '#FF5B24';

/** 遗传棋盘格：上边和左边是两个亲本的配子，格子里是后代基因型，逐格填出来。 */
export function CrossScene({ spec }: { spec: Spec }) {
  const c = crossState(spec.p1 ?? 'Aa', spec.p2 ?? 'Aa');
  const [step, setStep] = useState(reduced() ? 5 : 0);
  useEffect(() => {
    if (step >= 5) return;
    const t = setTimeout(() => setStep((x) => x + 1), 600);
    return () => clearTimeout(t);
  }, [step]);

  const cell = 86, gx = 150, gy = 92; // 棋盘左上角
  const isDom = (g: string) => g[0] === g[0].toUpperCase();
  const gamete = (x: number, y: number, a: string) => (
    <g>
      <circle cx={x} cy={y} r="22" fill={a === a.toUpperCase() ? '#E4ECFB' : '#FFE9DE'} stroke={INK} strokeWidth="2.5" />
      <text x={x} y={y + 7} fontSize="20" fontWeight="900" textAnchor="middle" fontStyle="italic">{a}</text>
    </g>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="遗传棋盘格">
      <text x={gx + cell} y={30} fontSize="14" fontWeight="700" textAnchor="middle">亲本 {spec.p1} 的配子（各占 1/2）</text>
      <text x={40} y={gy + cell} fontSize="14" fontWeight="700" textAnchor="middle" transform={`rotate(-90 40 ${gy + cell})`}>亲本 {spec.p2} 的配子</text>
      {c.g1.map((a, j) => <g key={`t${j}`}>{gamete(gx + cell * j + cell / 2, gy - 32, a)}</g>)}
      {c.g2.map((b, i) => <g key={`l${i}`}>{gamete(gx - 36, gy + cell * i + cell / 2, b)}</g>)}
      {c.grid.map((row, i) => row.map((g, j) => {
        const k = i * 2 + j, shown = step > k;
        return (
          <g key={`${i}${j}`} style={{ opacity: shown ? 1 : 0.12, transition: 'opacity .4s' }}>
            <rect x={gx + cell * j} y={gy + cell * i} width={cell} height={cell} fill={isDom(g) ? '#E4ECFB' : '#FFE9DE'} stroke={INK} strokeWidth="2.5" />
            <text x={gx + cell * j + cell / 2} y={gy + cell * i + cell / 2 + 2} fontSize="24" fontWeight="900" textAnchor="middle" fontStyle="italic">{g}</text>
            <text x={gx + cell * j + cell / 2} y={gy + cell * i + cell / 2 + 24} fontSize="12" fontWeight="700" textAnchor="middle" fill={isDom(g) ? DOM : REC}>{isDom(g) ? '显性' : '隐性'}</text>
          </g>
        );
      }))}
      <g transform={`translate(${W - 230} 70)`} style={{ opacity: step >= 5 ? 1 : 0.12, transition: 'opacity .5s' }}>
        <rect width="212" height="150" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="28" fontSize="14" fontWeight="700">基因型（4 格）</text>
        <text x="12" y="52" fontSize="14">AA : Aa : aa = {c.AA} : {c.Aa} : {c.aa}</text>
        <text x="12" y="84" fontSize="14" fontWeight="700">表现型</text>
        <text x="12" y="108" fontSize="14" fill={DOM} fontWeight="700">显性 {c.dom} 格</text>
        <text x="110" y="108" fontSize="14" fill={REC} fontWeight="700">隐性 {c.rec} 格</text>
        <text x="12" y="134" fontSize="15" fontWeight="900" fill="#17A673">显 : 隐 = {c.dom} : {c.rec}</text>
      </g>
    </svg>
  );
}
