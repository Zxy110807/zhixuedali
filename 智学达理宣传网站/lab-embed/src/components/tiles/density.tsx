const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF5F1';

export const art = (
  <>
    {/* 托盘天平：左盘放石块，右盘放砝码 */}
    <rect x="24" y="128" width="122" height="10" rx="3" fill="#9AA3B5" {...s} />
    <path d="M82 62h6v66h-6z" fill="#C9CFDA" {...s} />
    <path d="M70 36Q85 20 100 36Z" fill="#fff" {...s} />
    <path d="M85 54V30" fill="none" {...s} />
    <rect x="24" y="54" width="122" height="8" rx="3" fill="#C9CFDA" {...s} />
    <path d="M32 62L18 96M32 62L46 96M138 62L124 96M138 62L152 96" fill="none" stroke={ink} strokeWidth="2" />
    <path d="M14 96h36q-2 6 -8 6h-20q-6 0 -8 -6z" fill="#9AA3B5" {...s} />
    <path d="M120 96h36q-2 6 -8 6h-20q-6 0 -8 -6z" fill="#9AA3B5" {...s} />
    <path d="M22 96C20 84 26 76 32 76C39 76 44 84 42 96Z" fill="#BBA88E" {...s} />
    <rect x="124" y="82" width="14" height="14" rx="2" fill="#9AA3B5" {...s} />
    <rect x="138" y="86" width="12" height="10" rx="2" fill="#9AA3B5" {...s} />
    {/* 量筒：细线系着石块浸在水里，凹液面 */}
    <path d="M190 40V130q0 8 8 8h26q8 0 8 -8V40" fill="#EAF6FF" {...s} />
    <path d="M192 84V130q0 6 6 6h26q6 0 6 -6V84z" fill="#A8D8F8" />
    <path d="M202 136C199 124 204 114 211 114C219 114 224 124 221 136Z" fill="#BBA88E" {...s} />
    <path d="M192 84Q211 90 230 84" fill="none" stroke={ink} strokeWidth="2" />
    <path d="M190 40V130q0 8 8 8h26q8 0 8 -8V40" fill="none" {...s} />
    {[60, 76, 92, 108, 124].map((y, i) => <path key={y} d={`M${i % 2 ? 226 : 222} ${y}h${i % 2 ? 6 : 10}`} stroke={ink} strokeWidth="2" />)}
    <path d="M211 114V32" fill="none" stroke={ink} strokeWidth="2" />
    <text x="211" y="22" fontSize="15" textAnchor="middle" fontWeight="700">ρ = m / V</text>
  </>
);
