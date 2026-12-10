const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F2FBF7';

export const art = (
  <>
<g transform="rotate(-12 90 60)"><rect x="40" y="48" width="110" height="22" rx="4" fill="#fff" {...s} /><rect x="44" y="52" width="40" height="14" fill="#7B2D8E" /></g>
    <path d="M150 78h34v60" fill="none" {...s} />
    <path d="M150 62q-10 -16 0 -30q10 14 0 30z" fill="#FFD43B" {...s} />
    <path d="M150 108q-8 -12 0 -22q8 10 0 22z" fill="#FF5B24" {...s} />
    <path d="M176 96v60q0 8 8 8h44q8 0 8 -8V96" fill="#fff" {...s} />
    <rect x="179" y="112" width="54" height="50" fill="#BFE6FF" />
    <circle cx="196" cy="136" r="4" fill="#fff" stroke={ink} strokeWidth="2" /><circle cx="212" cy="128" r="5" fill="#fff" stroke={ink} strokeWidth="2" />
  </>
);
