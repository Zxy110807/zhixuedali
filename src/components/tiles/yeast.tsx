const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const flask = 'M-10,-62V-48L-30,-6Q-33,0 -26,0H26Q33,0 30,-6L10,-48V-62Z';

export const bg = '#F4F1EA';
export const art = (
  <>
    <path d="M78 54V32H174V118" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M78 54V32H174V118" fill="none" stroke="#F4FBFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <g transform="translate(78 132)">
      <path d="M-26,0L-30,-6L-22,-26H22L30,-6L26,0Z" fill="#EAD9A4" />
      {[-12, 0, 12, -6, 8].map((x, i) => <ellipse key={i} cx={x} cy={-8 - (i % 3) * 5} rx="4" ry="3" fill="#F7EFD6" stroke="#8A6D3B" strokeWidth="1.2" />)}
      <path d={flask} fill="none" {...s} />
      <rect x="-13" y="-70" width="26" height="12" rx="3" fill="#C98B5A" {...s} strokeWidth={2.5} />
    </g>
    <g transform="translate(182 132)">
      <path d="M-26,0L-30,-6L-22,-26H22L30,-6L26,0Z" fill="#F2F0E6" />
      {[0, 1, 2].map((i) => <circle key={i} cx={-6 + i * 4} cy={-12 - i * 8} r="3" fill="#fff" stroke={ink} strokeWidth="1.5" />)}
      <path d={flask} fill="none" {...s} />
      <rect x="-13" y="-70" width="26" height="12" rx="3" fill="#C98B5A" {...s} strokeWidth={2.5} />
    </g>
    <text x="130" y="24" fontSize="15" fontWeight="900" textAnchor="middle">CO₂</text>
    <g transform="translate(232 120)">
      <path d="M-8,-40V-8A8,8 0 0 0 8,-8V-40" fill="none" {...s} />
      <path d="M-6,-20V-8A6,6 0 0 0 6,-8V-20Z" fill="#6E8F5C" />
    </g>
  </>
);
