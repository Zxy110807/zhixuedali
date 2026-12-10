const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3FB';

export const art = (
  <>
    <path d="M4 124H256" fill="none" {...s} />
    <rect x="122" y="22" width="16" height="102" fill="#BFE6FF" fillOpacity="0.85" {...s} />
    <path d="M127 34v38" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    <circle cx="71" cy="57" r="17" fill="#FFD43B" opacity="0.4" />
    <rect x="60" y="74" width="22" height="50" rx="3" fill="#FFF3D6" {...s} />
    <path d="M71 74v-6" stroke={ink} strokeWidth="2.5" />
    <path d="M71 43c8 9 8 17 0 23c-8-6-8-14 0-23z" fill="#FF5B24" {...s} />
    <rect x="178" y="74" width="22" height="50" rx="3" fill="#FFF3D6" {...s} />
    <path d="M189 74v-6" stroke={ink} strokeWidth="2.5" />
    <path d="M189 43c8 9 8 17 0 23c-8-6-8-14 0-23z" fill="#FF5B24" fillOpacity="0.4" stroke="#7B5CFF" strokeWidth="2" strokeDasharray="3 3" />
    <path d="M82 104H122M138 104H178" stroke="#7B5CFF" strokeWidth="2.5" strokeDasharray="5 4" />
    <text x="102" y="97" fontSize="13" textAnchor="middle" fontWeight="700">u</text>
    <text x="158" y="97" fontSize="13" textAnchor="middle" fontWeight="700">v</text>
    <text x="71" y="143" fontSize="13" textAnchor="middle" fontWeight="700">A</text>
    <text x="189" y="143" fontSize="13" textAnchor="middle" fontWeight="700">B</text>
    <text x="226" y="40" fontSize="15" textAnchor="middle" fontWeight="700">u = v</text>
  </>
);
