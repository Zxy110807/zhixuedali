const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#F4F1EA';

/** 双曲线 y = 2400/x 的两支（原点在 (130, 75)）和点 P 围成的矩形 */
const branch = (sgn: number) => {
  let d = '';
  for (let i = 0; i <= 24; i++) {
    const a = 36 + (i * (118 - 36)) / 24;
    d += `${i ? 'L' : 'M'}${130 + sgn * a} ${75 - sgn * (2400 / a)}`;
  }
  return d;
};

export const art = (
  <>
    <rect x="130" y="35" width="60" height="40" fill="#FFD43B" fillOpacity="0.75" {...s} strokeWidth="2.5" />
    <path d="M130 75L190 35V75Z" fill="#FF5B24" fillOpacity="0.55" strokeWidth="2.5" stroke={ink} strokeLinejoin="round" />
    <path d="M12 75H250M130 142V8" stroke={ink} strokeWidth="2.5" fill="none" strokeLinecap="round" />
    <path d="M250 75l-9-5v10zM130 8l-5 9h10z" fill={ink} />
    <path d={branch(1)} fill="none" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" />
    <path d={branch(-1)} fill="none" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" />
    <circle cx="190" cy="35" r="8" fill="#FFD43B" {...s} />
    <text x="120" y="92" fontSize="14" fontWeight="700" textAnchor="end">O</text>
    <text x="150" y="66" fontSize="13" fontWeight="900" textAnchor="middle" fill={ink} paintOrder="stroke" stroke="#fff" strokeWidth="4">|k|</text>
  </>
);
