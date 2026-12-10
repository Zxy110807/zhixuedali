const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

export const art = (
  <>
<path d="M40 60v60q0 8 8 8h64q8 0 8 -8V60" fill="#fff" {...s} />
    <rect x="43" y="84" width="74" height="42" fill="#CFE8FA" />
    <path d="M56 126q24 -14 48 0z" fill="#EFE8D8" stroke={ink} strokeWidth="2" />
    <path d="M126 70l26 -26" stroke={ink} strokeWidth="5" strokeLinecap="round" />
    <path d="M150 40h76l-22 30v40q0 6 -6 6h-20q-6 0 -6 -6V70z" fill="#fff" {...s} />
    <rect x="176" y="76" width="30" height="36" fill="#CFE8FA" />
    <path d="M196 78q-5 -10 0 -18q5 8 0 18z" fill="#FF5B24" {...s} />
  </>
);
