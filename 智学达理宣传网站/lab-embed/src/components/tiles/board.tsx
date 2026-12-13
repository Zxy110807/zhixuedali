const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#FFF4E6';

/** 木板上的滑块（拉力在木板上，摩擦力向前）和两条分开的 v-t 线，线间填色是相对位移 */
export const art = (
  <>
    <path d="M8 120H172" stroke={ink} strokeWidth="3" strokeLinecap="round" />
    <rect x="20" y="98" width="130" height="20" rx="2" fill="#C98B5A" {...s} />
    <rect x="92" y="68" width="40" height="30" rx="2" fill="#2F5BEA" {...s} />
    <text x="112" y="89" fontSize="14" textAnchor="middle" fontWeight="700" fill="#fff">m</text>
    <path d="M150 108H190" stroke="#17A673" strokeWidth="5" strokeLinecap="round" />
    <path d="M182 100l14 8-14 8z" fill="#17A673" {...s} strokeWidth="2" />
    <text x="170" y="99" fontSize="14" textAnchor="middle" fontWeight="700" fill="#0E7A55">F</text>
    <path d="M84 88H52" stroke="#E2392B" strokeWidth="4" strokeLinecap="round" />
    <path d="M60 81l-12 7 12 7z" fill="#E2392B" {...s} strokeWidth="2" />
    <text x="44" y="80" fontSize="14" textAnchor="middle" fontWeight="700" fill="#E2392B">f</text>
    <text x="85" y="112" fontSize="13" textAnchor="middle" fontWeight="700" fill="#fff">M</text>
    <path d="M204 14V74H254" fill="none" {...s} strokeWidth="2.5" />
    <path d="M204 74L250 18V42Z" fill="#FFD43B" fillOpacity="0.8" />
    <path d="M204 74L250 18" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" fill="none" />
    <path d="M204 74L250 42" stroke="#FF5B24" strokeWidth="4" strokeLinecap="round" fill="none" />
    <text x="196" y="24" fontSize="13" fontWeight="700" textAnchor="end">v</text>
    <text x="252" y="92" fontSize="13" fontWeight="700" textAnchor="end">t</text>
    <text x="226" y="112" fontSize="12" textAnchor="middle" fontWeight="700" fill="#8A6D00">Δx</text>
  </>
);
