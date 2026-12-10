const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF4D6';

export const art = (
  <>
    {/* 电路：电池、开关、电流表、小灯泡 */}
    <path d="M34 62V30H84M124 30H226V54M226 86V112H152M108 112H34V78" fill="none" {...s} />
    <path d="M20 62H48" {...s} />
    <path d="M26 78H42" stroke={ink} strokeWidth="6" strokeLinecap="round" />
    <circle cx="84" cy="30" r="4" fill={ink} /><circle cx="124" cy="30" r="4" fill={ink} />
    <line x1="84" y1="30" x2="118" y2="14" stroke="#E2392B" strokeWidth="4.5" strokeLinecap="round" />
    <circle cx="226" cy="70" r="16" fill="#fff" {...s} />
    <text x="226" y="76" fontSize="16" textAnchor="middle" fontWeight="900">A</text>
    {/* 发光的小灯泡 */}
    <circle cx="130" cy="112" r="34" fill="#FFD43B" opacity="0.45" />
    <path d="M130 70v-8M160 82l6 -6M100 82l-6 -6M160 142l6 6M100 142l-6 6" stroke="#FF5B24" strokeWidth="3" strokeLinecap="round" fill="none" />
    <circle cx="130" cy="112" r="20" fill="#FFF3B0" {...s} />
    <path d="M121 116q4.5 -11 9 0q4.5 -11 9 0" fill="none" stroke={ink} strokeWidth="2.5" strokeLinecap="round" />
    <text x="130" y="56" fontSize="17" textAnchor="middle" fontWeight="900" fill={ink}>P = UI</text>
  </>
);
