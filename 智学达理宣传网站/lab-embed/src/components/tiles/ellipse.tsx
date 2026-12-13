const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF1E0';

// 椭圆：中心 (130, 80)，a = 100，b = 56，c = √(100² − 56²) ≈ 82.85。P 取参数角 50°：(194.3, 37.1)
const F1 = { x: 47.2, y: 80 }, F2 = { x: 212.8, y: 80 }, P = { x: 194.3, y: 37.1 };

export const art = (
  <>
    <ellipse cx="130" cy="80" rx="100" ry="56" fill="#fff" {...s} />
    {/* 绳子：F₁ → P → F₂，总长 2a */}
    <path d={`M${F1.x} ${F1.y}L${P.x} ${P.y}L${F2.x} ${F2.y}`} fill="none" stroke="#FF5B24" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
    {/* 笔尖 P */}
    <g transform={`translate(${P.x} ${P.y}) rotate(-58)`}>
      <path d="M0 0l9 -4v8z" fill="#F6D7A7" stroke={ink} strokeWidth="1.5" strokeLinejoin="round" />
      <rect x="9" y="-4" width="24" height="8" fill="#FFD43B" stroke={ink} strokeWidth="2" />
      <rect x="33" y="-4" width="6" height="8" rx="1.5" fill="#F4A9BC" stroke={ink} strokeWidth="2" />
    </g>
    <circle cx={F1.x} cy={F1.y} r="7" fill="#E2392B" {...s} strokeWidth="2.5" />
    <circle cx={F2.x} cy={F2.y} r="7" fill="#E2392B" {...s} strokeWidth="2.5" />
    <text x={F1.x - 2} y={F1.y + 24} fontSize="14" fontWeight="900" textAnchor="middle" fill={ink}>F₁</text>
    <text x={F2.x + 2} y={F2.y + 24} fontSize="14" fontWeight="900" textAnchor="middle" fill={ink}>F₂</text>
    <text x={P.x - 14} y={P.y - 6} fontSize="14" fontWeight="900" textAnchor="end" fill={ink} paintOrder="stroke" stroke="#fff" strokeWidth="4">P</text>
    <text x="130" y="122" fontSize="13" fontWeight="900" textAnchor="middle" fill="#2F5BEA" paintOrder="stroke" stroke="#fff" strokeWidth="4">|PF₁| + |PF₂| = 2a</text>
  </>
);
