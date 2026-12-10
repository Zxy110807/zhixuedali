const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3F7';

export const art = (
  <>
<rect x="16" y="96" width="228" height="10" rx="3" fill="#9AA3B5" {...s} />
    <rect x="40" y="60" width="54" height="36" rx="4" fill="#2F5BEA" {...s} />
    <rect x="166" y="60" width="54" height="36" rx="4" fill="#FF5B24" {...s} />
    <path d="M100 78h40" stroke={ink} strokeWidth="3" strokeDasharray="5 5" />
    <path d="M120 40l10 10m0 -10l-10 10M140 40l10 10m0 -10l-10 10" stroke="#E2392B" strokeWidth="3" strokeLinecap="round" />
    <path d="M40 44h40M66 34l14 10l-14 10" fill="none" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M220 44h-40M194 34l-14 10l14 10" fill="none" stroke="#FF5B24" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </>
);
