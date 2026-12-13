const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

export const bg = '#EEF3FB';

// 圆心 (130, 78)，半径 60：A 在 210°，B 在 330°，C 在 100°
const p = (d: number) => [130 + 60 * Math.cos((d * Math.PI) / 180), 78 - 60 * Math.sin((d * Math.PI) / 180)];
const [ax, ay] = p(210), [bx, by] = p(330), [cx, cy] = p(100);

export const art = (
  <>
    <circle cx="130" cy="78" r="60" fill="#fff" {...s} />
    <path d={`M${ax} ${ay}A60 60 0 0 0 ${bx} ${by}`} fill="none" stroke="#FF5B24" strokeWidth="6" strokeLinecap="round" />
    <path d={`M130 78L${ax} ${ay}M130 78L${bx} ${by}`} stroke="#2F5BEA" strokeWidth="3.5" strokeLinecap="round" />
    <path d={`M${ax} ${ay}L${cx} ${cy}L${bx} ${by}`} fill="none" {...s} />
    <circle cx="130" cy="78" r="4" fill={ink} />
    <circle cx={ax} cy={ay} r="6" fill="#2F5BEA" {...s} strokeWidth="2.5" />
    <circle cx={bx} cy={by} r="6" fill="#2F5BEA" {...s} strokeWidth="2.5" />
    <circle cx={cx} cy={cy} r="7" fill="#FFD43B" {...s} />
    <text x={cx - 12} y={cy + 30} fontSize="13" fontWeight="900" textAnchor="middle" fill="#FF5B24">60°</text>
    <text x="130" y="100" fontSize="13" fontWeight="900" textAnchor="middle" fill="#2F5BEA">120°</text>
  </>
);
