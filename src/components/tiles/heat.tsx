const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF6E5';

export const art = (
  <>
{[0, 1].map((i) => (
      <g key={i} transform={`translate(${70 + i * 100} 40)`}>
        <path d="M0 0v80q0 8 8 8h44q8 0 8 -8V0" fill="#fff" {...s} />
        <rect x="3" y="36" width="54" height="50" fill={i ? '#F2B632' : '#BFE6FF'} />
        <rect x="24" y="-14" width="12" height="60" rx="6" fill="#fff" {...s} />
        <rect x="27" y="14" width="6" height="30" fill="#E2392B" />
      </g>
    ))}
    <path d="M110 108q-8 -12 0 -22q8 10 0 22zM210 108q-8 -12 0 -22q8 10 0 22z" fill="#FF5B24" {...s} />
    <rect x="60" y="124" width="140" height="10" rx="3" fill="#9AA3B5" {...s} />
  </>
);
