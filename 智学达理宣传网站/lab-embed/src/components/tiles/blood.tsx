const ink = '#15141A';
const red = '#E2392B', blue = '#4B57D6';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const vessel = (d: string, c: string) => (
  <>
    <path d={d} fill="none" stroke={ink} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" />
    <path d={d} fill="none" stroke={c} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
  </>
);

export const bg = '#FFF1EE';

/** 心脏在中间（图左是右心，流静脉血；图右是左心，流动脉血），上面是肺，左边是全身的毛细血管网。 */
export const art = (
  <>
    {vessel('M158 104H222V138H40V112', red)}
    {vessel('M40 58V46H82V88H102', blue)}
    {vessel('M118 72V40', blue)}
    {vessel('M142 72V40', red)}
    <rect x="26" y="56" width="28" height="58" rx="10" fill={red} {...s} />
    <path d="M26 85H54V104a10 10 0 0 1 -10 10H36a10 10 0 0 1 -10 -10Z" fill={blue} {...s} />
    <rect x="96" y="14" width="68" height="28" rx="14" fill={red} {...s} />
    <path d="M110 14H130V42H110a14 14 0 0 1 0 -28Z" fill={blue} {...s} />
    <rect x="102" y="72" width="56" height="56" rx="14" fill={red} {...s} />
    <path d="M116 72H130V128H116a14 14 0 0 1 -14 -14V86a14 14 0 0 1 14 -14Z" fill={blue} {...s} />
    <path d="M102 100H158M130 72V128" fill="none" {...s} strokeWidth={2.5} />
    {[[200, 104], [130, 138], [60, 138], [82, 66], [118, 56], [142, 56]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill="#fff" stroke={ink} strokeWidth="1.5" />)}
  </>
);
