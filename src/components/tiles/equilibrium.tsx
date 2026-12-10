const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF3E8';

/** 注射器里的分子：红棕色小球是 NO₂，两个浅色小球连在一起是 N₂O₄ */
const NO2 = [[42, 62], [72, 84], [104, 60], [116, 86]];
const N2O4 = [[58, 80, 20], [86, 64, -35], [40, 86, 60], [108, 76, 10]];

export const art = (
  <>
    <text x="130" y="26" fontSize="17" textAnchor="middle" fontWeight="900">2NO₂ ⇌ N₂O₄</text>
    {/* 注射器：针口在左，活塞在右 */}
    <path d="M26 64H10v18h16" fill="#DDE1EA" {...s} strokeWidth={2.5} />
    <rect x="26" y="48" width="150" height="50" rx="4" fill="#fff" {...s} />
    <rect x="28" y="50" width="106" height="46" fill="#C4622D" />
    {N2O4.map(([x, y, a], i) => (
      <g key={`n${i}`} transform={`translate(${x} ${y}) rotate(${a})`}>
        <line x1="-4.5" x2="4.5" stroke={ink} strokeWidth="3.4" />
        <circle cx="-4.5" r="4.5" fill="#F1EEF8" stroke={ink} strokeWidth="1.6" />
        <circle cx="4.5" r="4.5" fill="#F1EEF8" stroke={ink} strokeWidth="1.6" />
      </g>
    ))}
    {NO2.map(([x, y], i) => <circle key={`m${i}`} cx={x} cy={y} r="4.5" fill="#7A2A0E" stroke={ink} strokeWidth="1.6" />)}
    <rect x="134" y="50" width="14" height="46" fill="#3A3843" {...s} strokeWidth={2.5} />
    <path d="M148 73H216" stroke={ink} strokeWidth="8" strokeLinecap="round" />
    <rect x="214" y="52" width="12" height="42" rx="3" fill="#DDE1EA" {...s} strokeWidth={2.5} />
    {/* 压缩后 c(NO₂) 的变化：先突增，再回落到比原来高的位置 */}
    <path d="M26 142H238M26 142V108" fill="none" stroke={ink} strokeWidth="2.5" strokeLinecap="round" />
    <path d="M26 136H98V114Q118 126 150 129H238" fill="none" stroke="#B4441C" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="98" cy="114" r="4" fill="#FFD43B" stroke={ink} strokeWidth="2" />
  </>
);
