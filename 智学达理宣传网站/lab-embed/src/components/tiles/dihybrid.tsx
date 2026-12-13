const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 2.5, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const YEL = '#FFD43B', GRN = '#5CC27A';

export const bg = '#FFF6DC';

/** 4×4 棋盘：上边和左边是 YR、Yr、yR、yr 四种配子，格子里画 F₂ 的豌豆。 */
const G = ['YR', 'Yr', 'yR', 'yr'];
const pheno = (a: string, b: string) => `${a[0] === 'Y' || b[0] === 'Y' ? 'Y' : 'y'}${a[1] === 'R' || b[1] === 'R' ? 'R' : 'r'}`;

/** 皱粒：一圈凹凸不平的弧线。 */
const wrinkle = (cx: number, cy: number, r: number) => {
  const n = 7, pts: [number, number][] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n - Math.PI / 2, rr = i % 2 ? r * 0.7 : r * 1.08;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n * 2 - 1], pts[0]);
  let d = `M${m0[0].toFixed(1)} ${m0[1].toFixed(1)}`;
  for (let i = 0; i < n * 2; i++) {
    const p = pts[i], m = mid(p, pts[(i + 1) % (n * 2)]);
    d += `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  return d + 'Z';
};

const Pea = ({ x, y, r, ph }: { x: number; y: number; r: number; ph: string }) => {
  const fill = ph[0] === 'Y' ? YEL : GRN;
  return ph[1] === 'R'
    ? <circle cx={x} cy={y} r={r} fill={fill} stroke={ink} strokeWidth="2" />
    : <path d={wrinkle(x, y, r)} fill={fill} stroke={ink} strokeWidth="2" strokeLinejoin="round" />;
};

const LEGEND: [string, string, number][] = [['YR', '9', 150], ['Yr', '3', 206], ['yR', '3', 150], ['yr', '1', 206]];

export const art = (
  <>
    <rect x="12" y="17" width="116" height="116" rx="4" fill="#fff" {...s} />
    {G.flatMap((a, i) => G.map((b, j) => <Pea key={`${i}${j}`} x={26.5 + j * 29} y={31.5 + i * 29} r={10} ph={pheno(a, b)} />))}
    <text x="194" y="50" fontSize="19" fontWeight="900" textAnchor="middle">9 : 3 : 3 : 1</text>
    <text x="194" y="70" fontSize="12" fontWeight="700" textAnchor="middle" fill="#6B6874">F₂ 的 4 种表型</text>
    {LEGEND.map(([ph, n, x], i) => (
      <g key={ph}>
        <Pea x={x} y={96 + Math.floor(i / 2) * 28} r={8} ph={ph} />
        <text x={x + 16} y={101 + Math.floor(i / 2) * 28} fontSize="15" fontWeight="900">{n}</text>
      </g>
    ))}
  </>
);
