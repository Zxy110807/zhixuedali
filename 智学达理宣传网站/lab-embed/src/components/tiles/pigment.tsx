const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EAF6EA';

/** 260×150：左边是叶片和研钵，右边是层析试管里的滤纸条，四条色素带从上到下。 */
export const art = (
  <>
    {/* 叶片 */}
    <path d="M16 52Q44 18 96 40Q62 80 16 52Z" fill="#3E9B4A" {...s} />
    <path d="M22 51Q52 48 90 41M40 49L50 36M56 47L66 34M44 51L56 62" fill="none" stroke="#2A6E36" strokeWidth="2" strokeLinecap="round" />
    {/* 研钵和研杵 */}
    <path d="M20 96Q22 142 64 142Q106 142 108 96Z" fill="#F2EEE4" {...s} />
    <path d="M30 106Q64 130 98 106Q64 116 30 106Z" fill="#2E8B4A" />
    <path d="M66 124L108 76" stroke={ink} strokeWidth="12" strokeLinecap="round" />
    <path d="M66 124L108 76" stroke="#E8E2D4" strokeWidth="6" strokeLinecap="round" />
    <path d="M20 96H108" fill="none" {...s} />
    {/* 层析试管里的滤纸条 */}
    <path d="M152 118V126A18 18 0 0 0 188 126V118Z" fill="#F4EDCB" />
    <path d="M162 30H180V126L174 132H168L162 126Z" fill="#fff" {...s} strokeWidth={2.5} />
    <line x1="162" y1="36" x2="180" y2="36" stroke="#9AA3B5" strokeWidth="1.5" strokeDasharray="3 3" />
    <rect x="163.5" y="44" width="15" height="4" fill="#F0861C" />
    <rect x="163.5" y="58" width="15" height="6" fill="#E5C12A" />
    <rect x="163.5" y="76" width="15" height="12" fill="#1E8C7A" />
    <rect x="163.5" y="96" width="15" height="9" fill="#8CB63A" />
    <line x1="163" y1="112" x2="179" y2="112" stroke="#8E8C96" strokeWidth="1.5" />
    <path d="M150 22V126A20 20 0 0 0 190 126V22" fill="none" {...s} />
    <rect x="146" y="8" width="48" height="18" rx="7" fill="#F7F3E6" {...s} strokeWidth={2.5} />
  </>
);
