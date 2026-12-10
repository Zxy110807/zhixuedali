const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF6FF';

export const art = (
  <>
<path d="M110 24h40v20l30 60q10 22 -10 34h-80q-20 -12 -10 -34l30 -60z" fill="#fff" {...s} />
    <path d="M92 86h76l10 20q6 14 -6 22h-84q-12 -8 -6 -22z" fill="#BFE6FF" />
    <path d="M130 44h-58" stroke={ink} strokeWidth="3" strokeDasharray="5 5" />
    <rect x="196" y="34" width="16" height="90" rx="8" fill="#fff" {...s} />
    <path d="M204 120v-8" stroke={ink} strokeWidth="3" />
    <path d="M204 124q-6 8 0 14q6 -6 0 -14z" fill="#2F5BEA" />
    <text x="130" y="136" fontSize="13" textAnchor="middle" fontWeight="900">250 mL</text>
  </>
);
