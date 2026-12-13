const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF1E0';
export const art = (
  <>
    <path d="M60 40V136H200V40" fill="none" {...s} />
    <rect x="63" y="78" width="134" height="55" fill="#BFE6FF" />
    <rect x="66" y="68" width="128" height="8" rx="2" fill="#D9814A" {...s} />
    <ellipse cx="96" cy="62" rx="12" ry="6" fill="#F6EFA8" {...s} />
    <ellipse cx="164" cy="62" rx="12" ry="6" fill="#B8322A" {...s} />
    <path d="M96 58C82 54 84 38 93 28C94 36 99 34 99 24C108 34 110 50 96 58Z" fill="#FF5B24" {...s} />
    <circle cx="112" cy="22" r="9" fill="#fff" stroke="#C9C5BB" strokeWidth="2" />
    <circle cx="124" cy="12" r="7" fill="#fff" stroke="#C9C5BB" strokeWidth="2" />
    <ellipse cx="130" cy="120" rx="11" ry="7" fill="#F6EFA8" {...s} />
    <text x="222" y="70" fontSize="14" fontWeight="900" textAnchor="middle" fill={ink}>80 °C</text>
  </>
);
