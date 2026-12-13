const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFFDF8';

export const art = (
  <>
<path d="M20 96h220" stroke="#7CC4F2" strokeWidth="14" strokeLinecap="round" />
    <circle cx="60" cy="40" r="9" fill="#2F5BEA" {...s} /><text x="60" y="24" fontSize="14" textAnchor="middle" fontWeight="900">A</text>
    <circle cx="200" cy="52" r="9" fill="#FF5B24" {...s} /><text x="200" y="36" fontSize="14" textAnchor="middle" fontWeight="900">B</text>
    <circle cx="200" cy="140" r="9" fill="#fff" stroke={ink} strokeWidth="3" strokeDasharray="4 3" /><text x="218" y="146" fontSize="14" fontWeight="900">B′</text>
    <path d="M60 40L110 96L200 52" fill="none" stroke={ink} strokeWidth="3" strokeLinejoin="round" />
    <path d="M60 40L200 140" fill="none" stroke="#17A673" strokeWidth="3" strokeDasharray="6 5" />
    <circle cx="110" cy="96" r="7" fill="#FFD43B" {...s} />
  </>
);
