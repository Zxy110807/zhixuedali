const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF6FF';

export const art = (
  <>
    {/* 烧杯和溶液 */}
    <path d="M40 52V128H220V52" fill="none" {...s} />
    <rect x="43" y="84" width="174" height="41" fill="#BFE6FF" />
    {/* 锌片、铜片 */}
    <rect x="70" y="44" width="22" height="72" fill="#9AA3B5" {...s} />
    <rect x="168" y="44" width="22" height="72" fill="#D9814A" {...s} />
    <text x="81" y="63" fontSize="11" textAnchor="middle" fontWeight="900">Zn</text>
    <text x="179" y="63" fontSize="11" textAnchor="middle" fontWeight="900">Cu</text>
    {/* 导线和电流表 */}
    <path d="M81 44V24H110M150 24H179V44" fill="none" {...s} />
    <circle cx="130" cy="24" r="20" fill="#fff" {...s} />
    <path d="M116 30A16 16 0 0 1 144 30" fill="none" stroke={ink} strokeWidth="2" />
    <path d="M130 34L141 19" stroke="#E2392B" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="93" cy="24" r="5" fill="#FFD43B" stroke={ink} strokeWidth="2" />
    <circle cx="167" cy="24" r="5" fill="#FFD43B" stroke={ink} strokeWidth="2" />
    {/* 铜片上的气泡 */}
    {[92, 104, 116].map((y, i) => <circle key={i} cx={160 - (i % 2) * 6} cy={y} r={3 + i} fill="#fff" stroke={ink} strokeWidth="2" />)}
    {[96, 110].map((y, i) => <circle key={`r${i}`} cx={197 + (i % 2) * 5} cy={y} r={3 + i} fill="#fff" stroke={ink} strokeWidth="2" />)}
    <text x="130" y="146" fontSize="12" textAnchor="middle" fontWeight="700">化学能 → 电能</text>
  </>
);
