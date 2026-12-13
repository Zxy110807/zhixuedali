const ink = '#15141A';

export const bg = '#F4F1EA';

/** y = sin x（灰色虚线）和 y = 1.6·sin(2x + π/3)（橙色），横轴 0~2π 对应 20~240 像素，纵轴 1 个单位 28 像素。 */
const wave = (a: number, w: number, p: number) => {
  let d = '';
  for (let i = 0; i <= 80; i++) {
    const x = (i / 80) * 2 * Math.PI;
    d += `${i ? 'L' : 'M'}${(20 + (x / (2 * Math.PI)) * 220).toFixed(1)} ${(80 - 28 * a * Math.sin(w * x + p)).toFixed(1)}`;
  }
  return d;
};

export const art = (
  <>
    <path d="M14 80H248M20 18V142" stroke={ink} strokeWidth="2.5" fill="none" strokeLinecap="round" />
    <path d={wave(1, 1, 0)} fill="none" stroke="#9A97A6" strokeWidth="3" strokeDasharray="6 5" />
    <path d={wave(1.6, 2, Math.PI / 3)} fill="none" stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
    <path d="M92 116H202" stroke="#7B5CFF" strokeWidth="2.5" />
    <path d="M92 110v12M202 110v12" stroke="#7B5CFF" strokeWidth="2.5" />
    <text x="147" y="138" fontSize="14" fontWeight="700" textAnchor="middle" fill="#7B5CFF">T = 2π/ω</text>
    <circle cx={20 + (Math.PI / 12 / (2 * Math.PI)) * 220} cy={80 - 28 * 1.6} r="6" fill="#FFD43B" stroke={ink} strokeWidth="2.5" />
  </>
);
