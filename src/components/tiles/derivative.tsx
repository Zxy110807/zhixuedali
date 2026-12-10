const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3FB';

/** y = x² 在 12~242 像素之间的一段（原点 (130, 118)，横纵每单位 34 像素）。 */
const curve = () => {
  let d = '';
  for (let i = 0; i <= 40; i++) {
    const x = -3.4 + (i / 40) * 6.8;
    d += `${i ? 'L' : 'M'}${(130 + 34 * x).toFixed(1)} ${(118 - 34 * x * x).toFixed(1)}`;
  }
  return d;
};
// 切点 P(1, 1)、割线上的另一点 Q(2.4, 2.4²) 和割线与 y 轴的交点
const P = { x: 130 + 34, y: 118 - 34 };
const Q = { x: 130 + 34 * 2.4, y: 118 - 34 * 2.4 * 2.4 };
const K = (Q.y - P.y) / (Q.x - P.x); // 割线斜率

export const art = (
  <>
    <path d="M12 118H248M130 142V10" stroke={ink} strokeWidth="2.5" fill="none" strokeLinecap="round" />
    <path d="M248 118l-9-5v10zM130 10l-5 9h10z" fill={ink} />
    <path d={curve()} fill="none" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" />
    {/* Δx、Δy 的直角三角形 */}
    <path d={`M${P.x} ${P.y}H${Q.x}V${Q.y}`} fill="none" stroke={ink} strokeWidth="2.5" strokeDasharray="5 4" strokeLinejoin="round" />
    {/* 割线（橙）绕着 P 转到切线（紫） */}
    <line x1={130 - 34 * 3.5} y1={P.y - K * (P.x - (130 - 34 * 3.5))} x2={130 + 34 * 3.2} y2={P.y + K * (130 + 34 * 3.2 - P.x)} stroke="#FF5B24" strokeWidth="3.5" strokeLinecap="round" />
    <line x1={130 - 34 * 3.4} y1={P.y + 2 * (P.x - (130 - 34 * 3.4))} x2={130 + 34 * 1.9} y2={P.y - 2 * (130 + 34 * 1.9 - P.x)} stroke="#7B5CFF" strokeWidth="3.5" strokeLinecap="round" />
    <circle cx={Q.x} cy={Q.y} r="7" fill="#17A673" {...s} strokeWidth="2.5" />
    <circle cx={P.x} cy={P.y} r="8" fill="#FFD43B" {...s} />
    <text x={P.x - 12} y={P.y - 10} fontSize="14" fontWeight="900" textAnchor="end" fill={ink} paintOrder="stroke" stroke="#EEF3FB" strokeWidth="4">P</text>
    <text x={Q.x + 10} y={Q.y + 5} fontSize="14" fontWeight="900" fill="#17A673" paintOrder="stroke" stroke="#EEF3FB" strokeWidth="4">Q</text>
    <text x={56} y={30} fontSize="14" fontWeight="900" fill="#7B5CFF" paintOrder="stroke" stroke="#EEF3FB" strokeWidth="4">切线</text>
    <text x={196} y={66} fontSize="14" fontWeight="900" fill="#FF5B24" paintOrder="stroke" stroke="#EEF3FB" strokeWidth="4">割线</text>
    <text x={130} y={138} fontSize="13" fontWeight="700" textAnchor="middle">Δx → 0</text>
  </>
);
