const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF4FF';

export const art = (
  <>
    {/* 坐标轴 */}
    <path d="M22 126H130M22 126V14" fill="none" {...s} />
    <path d="M22 12l-5 9h10zM132 126l-9 -5v10z" fill={ink} />
    {/* NaCl：几乎水平的曲线；KNO₃：陡峭上升的曲线 */}
    <path d="M22 100L126 92" fill="none" stroke="#FF5B24" strokeWidth="4.5" strokeLinecap="round" />
    <path d="M22 110C56 106 84 86 126 22" fill="none" stroke="#2F5BEA" strokeWidth="4.5" strokeLinecap="round" />
    {/* 状态点 */}
    <path d="M86 73V126M22 73H86" fill="none" stroke={ink} strokeWidth="2" strokeDasharray="4 4" />
    <circle cx="86" cy="73" r="7" fill="#FFD43B" {...s} />
    {/* 烧杯：溶液 + 杯底析出的晶体 */}
    <rect x="161" y="72" width="72" height="58" fill="#9CC3FF" />
    <path d="M161 72H233" stroke="#2F5BEA" strokeWidth="3" />
    {[[172, 121, -24], [188, 123, 18], [204, 121, -40], [219, 123, 30], [180, 113, 12], [198, 112, -15], [213, 113, 44]].map(([x, y, r], i) => (
      <rect key={i} x={x - 6} y={y - 2} width="12" height="4" rx="1.5" fill="#fff" stroke={ink} strokeWidth="2" transform={`rotate(${r} ${x} ${y})`} />
    ))}
    <path d="M152 40L158 46V132H236V46L242 40" fill="none" {...s} />
    <text x="197" y="146" fontSize="12" textAnchor="middle" fontWeight="700" fill={ink}>饱和 · 析出</text>
  </>
);
