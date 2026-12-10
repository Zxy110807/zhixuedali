const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#1F2A44';

export const art = (
  <>
<circle cx="130" cy="80" r="26" fill="#5BA8F0" {...s} />
    <ellipse cx="130" cy="80" rx="52" ry="30" fill="none" stroke="#FFD43B" strokeWidth="3" strokeDasharray="6 5" />
    <ellipse cx="130" cy="80" rx="104" ry="56" fill="none" stroke="#BFE6FF" strokeWidth="3" />
    <circle cx="182" cy="80" r="7" fill="#FFD43B" stroke="#fff" strokeWidth="2.5" />
    <circle cx="234" cy="80" r="7" fill="#FF5B24" stroke="#fff" strokeWidth="2.5" />
    <path d="M36 104l10 -8M226 62l12 -6" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
  </>
);
