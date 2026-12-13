const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EAF6FF';

export const art = (
  <>
<path d="M60 30v100q0 8 8 8h124q8 0 8-8V30" fill="#fff" {...s} />
    <rect x="63" y="62" width="134" height="74" fill="#BFE6FF" />
    <path d="M150 62v40" stroke={ink} strokeWidth="3" />
    <circle cx="150" cy="106" r="9" fill="#FFD43B" {...s} />
    <path d="M150 106h70q14 0 14 14v46M150 106h-46q-12 0 -12 12v20" fill="none" stroke={ink} strokeWidth="4" />
    <path d="M214 96v42M192 112v42" stroke="#E2392B" strokeWidth="6" strokeLinecap="round" />
  </>
);
