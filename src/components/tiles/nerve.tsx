const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

export const art = (
  <>
<path d="M20 40h220M20 110h220" stroke="#D9A441" strokeWidth="8" strokeLinecap="round" strokeDasharray="0 12" />
    <rect x="96" y="36" width="68" height="78" fill="#FF5B24" opacity="0.35" />
    <text x="130" y="82" fontSize="14" textAnchor="middle" fontWeight="900" fill="#B3470F">兴奋</text>
    <path d="M180 26h-60M134 16l-14 10l14 10" fill="none" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M80 126h60M126 116l14 10l-14 10" fill="none" stroke="#7B5CFF" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="130" cy="20" r="9" fill="#FF5B24" {...s} /><circle cx="130" cy="132" r="9" fill="#7B5CFF" {...s} />
  </>
);
