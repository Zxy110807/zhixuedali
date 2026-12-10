const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3F7';

export const art = (
  <>
    <rect x="0" y="104" width="260" height="46" fill="#C98B5A" {...s} />
    <path d="M0 116h260M0 130h260" stroke={ink} strokeOpacity="0.25" strokeWidth="2" fill="none" />
    <rect x="100" y="72" width="64" height="32" rx="3" fill="#E8B96B" {...s} />
    <rect x="112" y="56" width="40" height="16" rx="2" fill="#9AA3B5" {...s} />
    <path d="M164 88H196" stroke={ink} strokeWidth="3" fill="none" />
    <rect x="196" y="64" width="46" height="48" rx="6" fill="#fff" {...s} />
    <rect x="203" y="72" width="26" height="12" fill="#FFD43B" stroke={ink} strokeWidth="2" />
    <path d="M210 88v10M216 88v6M222 88v10" stroke={ink} strokeWidth="2" />
    <path d="M100 118H44" stroke="#E2392B" strokeWidth="5" fill="none" strokeLinecap="round" />
    <path d="M52 110l-12 8 12 8z" fill="#E2392B" {...s} />
    <path d="M168 60h30" stroke="#2F5BEA" strokeWidth="5" fill="none" strokeLinecap="round" />
    <path d="M196 52l12 8-12 8z" fill="#2F5BEA" {...s} />
    <text x="130" y="30" fontSize="16" textAnchor="middle" fontWeight="700">f = μF压</text>
  </>
);
