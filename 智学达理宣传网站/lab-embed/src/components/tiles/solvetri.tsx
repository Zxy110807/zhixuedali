const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

export const art = (
  <>
<path d="M50 120L210 120L50 40Z" fill="#F6D7A7" {...s} />
    <path d="M50 120h18v-18" fill="none" stroke={ink} strokeWidth="2.5" />
    <path d="M210 120A150 150 0 0 0 176 58" fill="none" stroke="#2F5BEA" strokeWidth="3" strokeDasharray="5 5" />
    <circle cx="176" cy="58" r="7" fill="#FFD43B" {...s} />
    <path d="M176 58L50 40" stroke="#FF5B24" strokeWidth="3" strokeDasharray="6 5" />
    <text x="72" y="112" fontSize="14" fontWeight="900">A</text>
    <text x="128" y="140" fontSize="13" fontWeight="900" textAnchor="middle">a</text>
    <text x="36" y="84" fontSize="13" fontWeight="900" textAnchor="end">b</text>
  </>
);
