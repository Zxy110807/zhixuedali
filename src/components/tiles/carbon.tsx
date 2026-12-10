const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

export const art = (
  <>
<path d="M40 40v70q0 8 8 8h44q8 0 8 -8V40" fill="#fff" {...s} />
    <rect x="43" y="84" width="54" height="32" fill="#BFE6FF" />
    <circle cx="58" cy="108" r="5" fill="#fff" stroke={ink} strokeWidth="2" /><circle cx="76" cy="104" r="4" fill="#fff" stroke={ink} strokeWidth="2" />
    <path d="M92 62h34v56" fill="none" {...s} />
    <path d="M150 60v100q0 8 8 8h64q8 0 8 -8V60" fill="#fff" {...s} />
    <rect x="166" y="96" width="10" height="56" fill="#FFF3D6" {...s} /><rect x="204" y="122" width="10" height="30" fill="#FFF3D6" {...s} />
    <path d="M171 94q-7 -10 0 -20q7 10 0 20z" fill="#FF5B24" {...s} />
  </>
);
