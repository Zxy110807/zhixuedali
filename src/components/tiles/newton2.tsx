const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F3F0FF';

export const art = (
  <>
    {/* 长木板：一端垫高 */}
    <path d="M14 118L222 96v10L14 128z" fill="#E3B77E" {...s} />
    <rect x="18" y="112" width="22" height="14" fill="#B07A3C" {...s} />
    {/* 打点计时器和纸带 */}
    <rect x="34" y="88" width="24" height="22" rx="2" fill="#B9C0CF" {...s} />
    <rect x="38" y="93" width="9" height="11" fill="#D9814A" stroke={ink} strokeWidth="2" />
    <path d="M4 100h74" stroke={ink} strokeWidth="7" strokeLinecap="round" />
    <path d="M4 100h74" stroke="#FFF6DC" strokeWidth="4" strokeLinecap="round" />
    {[10, 20, 32, 46].map((x) => <circle key={x} cx={x} cy="100" r="1.6" fill={ink} />)}
    {/* 小车和砝码 */}
    <g transform="rotate(-6.2 110 96)">
      <rect x="78" y="80" width="58" height="20" rx="3" fill="#FFE08A" {...s} />
      <circle cx="90" cy="101" r="4.5" fill="#6B6874" stroke={ink} strokeWidth="2" />
      <circle cx="124" cy="101" r="4.5" fill="#6B6874" stroke={ink} strokeWidth="2" />
      <rect x="86" y="68" width="14" height="12" rx="2" fill="#9AA3B5" stroke={ink} strokeWidth="2.5" />
      <rect x="102" y="68" width="14" height="12" rx="2" fill="#9AA3B5" stroke={ink} strokeWidth="2.5" />
      <rect x="118" y="68" width="14" height="12" rx="2" fill="#9AA3B5" stroke={ink} strokeWidth="2.5" />
    </g>
    {/* 细绳、定滑轮、小盘 */}
    <path d="M136 86L228 76" fill="none" stroke={ink} strokeWidth="2.5" />
    <circle cx="234" cy="88" r="11" fill="#E8ECF4" {...s} />
    <circle cx="234" cy="88" r="2.5" fill={ink} />
    <path d="M245 88v18M245 106l-9 8M245 106l9 8" fill="none" stroke={ink} strokeWidth="2.5" />
    <path d="M234 114h22v10a3 3 0 0 1 -3 3h-16a3 3 0 0 1 -3 -3z" fill="#DDE3EE" {...s} />
    <rect x="237" y="116" width="7" height="5" fill="#F4C542" stroke={ink} strokeWidth="1.5" />
    <rect x="246" y="116" width="7" height="5" fill="#F4C542" stroke={ink} strokeWidth="1.5" />
    {/* a-F 图像 */}
    <path d="M26 46V14M26 46h74" fill="none" {...s} />
    <line x1="26" y1="46" x2="92" y2="18" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" />
    {[0, 1, 2, 3].map((i) => <circle key={i} cx={40 + i * 16} cy={39.5 - i * 6.8} r="4" fill="#FF5B24" stroke={ink} strokeWidth="2" />)}
    <text x="100" y="24" fontSize="13" fontWeight="700">a</text>
    <text x="96" y="48" fontSize="13" fontWeight="700">F</text>
    <text x="168" y="34" fontSize="17" textAnchor="middle" fontWeight="700">a = F / m</text>
  </>
);
