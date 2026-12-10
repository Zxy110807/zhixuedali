const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

export const art = (
  <>
<ellipse cx="130" cy="80" rx="96" ry="56" fill="#FFF1DC" {...s} />
    {[70, 100, 150, 180].flatMap((x) => [62, 100].map((y) => (
      <path key={`${x}-${y}`} d={`M${x} ${y - 14}q8 14 0 28q-8 -14 0 -28z`} fill={x < 130 ? '#2F5BEA' : '#E2392B'} stroke={ink} strokeWidth="2" />
    )))}
    <path d="M130 30v100" stroke={ink} strokeWidth="2" strokeDasharray="5 5" />
  </>
);
