const ink = '#15141A';

export const bg = '#FFF4E8';

/** 钉子：第 i 排（1 起）有 i 颗，间距 26、行距 16，最上面一排在 y = 22。 */
const peg = (i: number, j: number) => ({ x: 130 + (j - (i - 1) / 2) * 26, y: 22 + (i - 1) * 16 });
/** 槽里堆的球：层数 1、3、5、5、3、1（和 C(5, k) 成正比），每层 3 颗。 */
const layers = [1, 3, 5, 5, 3, 1];
const ball = (k: number, m: number, j: number) => ({ x: 130 + (k - 2.5) * 26 + (j - 1) * 7.4, y: 141 - 3.7 - m * 7.4 });

/** 钟形曲线：x 是槽号 0~5，纵坐标按 C(5, k) 的比例换算成像素。 */
const bell = () => {
  let d = '';
  for (let i = 0; i <= 60; i++) {
    const x = -0.6 + (i / 60) * 6.2, u = x - 2.5;
    const y = 141 - 7.4 * 5.6 * Math.exp(-u * u / (2 * 1.12 * 1.12));
    d += `${i ? 'L' : 'M'}${(130 + (x - 2.5) * 26).toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
};

export const art = (
  <>
    {/* 漏斗 */}
    <path d="M84 6L122 17V20M176 6L138 17V20" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    {/* 钉子 */}
    {Array.from({ length: 5 }, (_, r) => Array.from({ length: r + 1 }, (_, j) => {
      const p = peg(r + 1, j);
      return <circle key={`${r}-${j}`} cx={p.x} cy={p.y} r="3" fill="#9AA3B5" stroke={ink} strokeWidth="1.8" />;
    }))}
    {/* 槽壁 */}
    {Array.from({ length: 7 }, (_, k) => <line key={k} x1={130 + (k - 3) * 26} x2={130 + (k - 3) * 26} y1="100" y2="144" stroke={ink} strokeWidth="2.5" strokeLinecap="round" />)}
    <path d="M52 145H208" stroke={ink} strokeWidth="3" strokeLinecap="round" />
    {/* 堆起来的球 */}
    {layers.map((L, k) => Array.from({ length: L }, (_, m) => Array.from({ length: 3 }, (_, j) => {
      const b = ball(k, m, j);
      return <circle key={`${k}-${m}-${j}`} cx={b.x} cy={b.y} r="3.5" fill="#2F5BEA" stroke={ink} strokeWidth="1.3" />;
    })))}
    {/* 理论上的钟形曲线 */}
    <path d={bell()} fill="none" stroke="#7B5CFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    {/* 正在下落的一颗球和它走过的路 */}
    <path d="M130 14V22L117 38L143 54L130 70" fill="none" stroke="#FF5B24" strokeWidth="2.5" strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="130" cy="70" r="5.5" fill="#FF5B24" stroke={ink} strokeWidth="2.5" />
    {/* 右上角：二项分布的式子 */}
    <rect x="176" y="10" width="76" height="44" rx="5" fill="#fff" stroke={ink} strokeWidth="2.5" />
    <text x="214" y="28" fontSize="13" fontWeight="900" textAnchor="middle">X ~ B(n, p)</text>
    <text x="214" y="46" fontSize="11" fontWeight="700" textAnchor="middle" fill="#6B6874">P(X=k)=Cₙᵏpᵏqⁿ⁻ᵏ</text>
  </>
);
