const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3F7';

export const art = (
  <>
<path d="M40 40h40v30H40zM40 90h40v30H40z" fill="#E2392B" {...s} />
    <path d="M80 40h30v80H80" fill="none" {...s} />
    <text x="60" y="62" fontSize="16" textAnchor="middle" fontWeight="900" fill="#fff">N</text>
    <text x="60" y="112" fontSize="16" textAnchor="middle" fontWeight="900" fill="#fff">S</text>
    <rect x="96" y="66" width="120" height="8" rx="3" fill="#FFD43B" {...s} />
    <path d="M196 70h26M210 58l12 12l-12 12" fill="none" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="222" cy="118" r="18" fill="#fff" {...s} />
    <path d="M222 118l8 -12" stroke="#E2392B" strokeWidth="3" strokeLinecap="round" />
  </>
);
