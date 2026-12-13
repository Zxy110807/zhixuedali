const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F1F8E9';

export const art = (
  <>
{[0, 1, 2, 3].map((i) => (
      <g key={i} transform={`translate(${20 + i * 58} 50)`}>
        <rect width="48" height="70" rx="6" fill="#fff" {...s} />
        <rect x="3" y="42" width="42" height="25" fill={i === 1 ? '#F4F1EA' : '#BFE6FF'} />
        <ellipse cx="24" cy="40" rx="9" ry="6" fill="#C98B5A" {...s} />
        {i === 0 && <path d="M24 34q-2 -12 4 -18" fill="none" stroke="#17A673" strokeWidth="4" strokeLinecap="round" />}
      </g>
    ))}
  </>
);
