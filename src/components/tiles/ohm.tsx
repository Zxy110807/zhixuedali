const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F2F6FF';

export const art = (
  <>
    <path d="M20 30H120V120H20Z" fill="none" {...s} />
    <rect x="50" y="22" width="40" height="16" fill="#FFD43B" {...s} />
    <path d="M20 60v-6M14 66h12M17 74h6" fill="none" {...s} />
    <circle cx="120" cy="75" r="14" fill="#fff" {...s} />
    <text x="120" y="81" fontSize="15" textAnchor="middle" fontWeight="700">A</text>
    <rect x="44" y="112" width="52" height="16" fill="#9AA3B5" {...s} />
    <path d="M70 102l-6 -10h12z" fill="#FF5B24" {...s} />
    <path d="M150 128H246M150 128V14" fill="none" {...s} />
    <line x1="150" y1="128" x2="236" y2="30" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" />
    {[0, 1, 2, 3].map((i) => <circle key={i} cx={168 + i * 20} cy={107.5 - i * 22.8} r="5" fill="#FF5B24" stroke={ink} strokeWidth="2" />)}
    <text x="238" y="120" fontSize="13" textAnchor="end" fontWeight="700">U</text>
    <text x="160" y="24" fontSize="13" fontWeight="700">I</text>
  </>
);
