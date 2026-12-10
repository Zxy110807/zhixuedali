const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFFDF8';

export const art = (
  <>
<path d="M30 120H240M60 140V14" stroke={ink} strokeWidth="2.5" fill="none" />
    <path d="M60 120L180 120" stroke="#2F5BEA" strokeWidth="6" strokeLinecap="round" />
    <path d="M60 120L150 50" stroke="#FF5B24" strokeWidth="6" strokeLinecap="round" />
    <path d="M180 120L150 50" stroke={ink} strokeWidth="2.5" strokeDasharray="5 4" />
    <path d="M60 120L180 120L150 50Z" fill="#FFD43B" opacity="0.45" />
    <path d="M150 50h-12" stroke={ink} strokeWidth="2.5" />
    <circle cx="150" cy="50" r="7" fill="#FFD43B" {...s} />
    <text x="120" y="140" fontSize="14" fontWeight="900" textAnchor="middle" fill="#2F5BEA">a</text>
    <text x="100" y="76" fontSize="14" fontWeight="900" fill="#FF5B24">b</text>
  </>
);
