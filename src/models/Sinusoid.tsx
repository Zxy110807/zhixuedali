import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const PI = Math.PI;
const X0 = -PI, X1 = 3 * PI; // 横轴范围
const LEFT = 40, RIGHT = 806, YC = 268, UY = 54; // 纵轴每 1 个单位 54 像素
const PX = (x: number) => LEFT + ((x - X0) / (X1 - X0)) * (RIGHT - LEFT);
const PY = (y: number) => YC - y * UY;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', RED = '#E2392B', YELLOW = '#FFD43B';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 5, strokeLinejoin: 'round' } as const;
const STEP = PI / 24; // 动点 M 的横坐标只能停在 π/24 的整数倍上，相位才是整齐的 π 的分数
const J_MIN = Math.round(X0 / STEP), J_MAX = Math.round(X1 / STEP);

type Route = 'shift' | 'scale' | 'wrong';
const ROUTE_NAME: Record<Route, string> = { shift: '先平移再伸缩', scale: '先伸缩再平移', wrong: '错误：先伸缩后仍平移 φ' };
const ROUTE_COLOR: Record<Route, string> = { shift: BLUE, scale: GREEN, wrong: RED };
const ROUTE_SHORT: Record<Route, string> = { shift: '先平移再伸缩', scale: '先伸缩再平移', wrong: '错误路线' };
const STEP_T = 2.2, MOVE_T = 1.6; // 每一步 2.2 秒：1.6 秒在动，0.6 秒停住给学生看

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
/** (num/den)·π 写成文字：π/6、−5π/12、2π、0。 */
const piStr = (num: number, den: number) => {
  if (num === 0) return '0';
  const g = gcd(num, den), n = num / g, d = den / g, s = n < 0 ? '−' : '', a = Math.abs(n);
  return `${s}${a === 1 ? '' : a}π${d === 1 ? '' : `/${d}`}`;
};
/** ω = k/2 写在 x 前面：1/2 写成 (1/2)，1 不写。 */
const wStr = (k: number) => (k === 2 ? '' : k % 2 === 0 ? String(k / 2) : `(${k}/2)`);
const aStr = (A: number) => (A === 1 ? '' : fmt(A, 2));
/** 初相 nπ/12 写在括号里：+ π/3、− π/4。 */
const phStr = (n: number) => (n === 0 ? '' : ` ${n > 0 ? '+' : '−'} ${piStr(Math.abs(n), 12)}`);
const eqStr = (A: number, k: number, n: number) => `y = ${aStr(A)}sin(${wStr(k)}x${phStr(n)})`;
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u));

/** 把函数 f 在横轴范围内画成路径（纵向超出画面的部分夹在边上）。 */
const curve = (f: (x: number) => number) => {
  let d = '';
  for (let i = 0; i <= 480; i++) {
    const x = X0 + ((X1 - X0) * i) / 480;
    d += `${i ? 'L' : 'M'}${PX(x).toFixed(1)} ${PY(Math.max(-3.4, Math.min(3.4, f(x)))).toFixed(1)}`;
  }
  return d;
};

/** 普通分数：frac(2, 4) = "1/2"，frac(4, 2) = "2"。 */
const frac = (num: number, den: number) => { const g = gcd(num, den), n = num / g, d = den / g; return d === 1 ? String(n) : `${n}/${d}`; };
/** 相位 (num/den)·π 写在括号里：+ π/3。 */
const phase = (num: number, den: number) => (num === 0 ? '' : ` ${num > 0 ? '+' : '−'} ${piStr(Math.abs(num), den)}`);
/** 平移的说法：φ 为正向左，为负向右。 */
const shiftWord = (num: number, den: number) => (num === 0 ? '不用平移' : `向${num > 0 ? '左' : '右'}平移 ${piStr(Math.abs(num), den)}`);
const scaleWord = (ko: number) => (ko === 2 ? '横坐标不变（ω = 1）' : `横坐标${ko > 2 ? '缩短' : '伸长'}到原来的 ${frac(2, ko)} 倍`);
const ampWord = (A: number) => (A === 1 ? '纵坐标不变（A = 1）' : `纵坐标${A > 1 ? '伸长' : '缩短'}到原来的 ${fmt(A, 2)} 倍`);

type Par = { a: number; w: number; p: number };
/** 变换动画第 s 步（0、1、2）、进度 u（0~1）时的曲线 y = a·sin(w·x + p)。 */
const stateAt = (route: Route, s: number, u: number, A: number, w: number, phi: number): Par => {
  const wAt = (v: number) => 1 / (1 + v * (1 / w - 1)); // 横坐标按比例逐渐缩放：点 x 移到 x·(1 + v(1/ω − 1))
  if (s >= 3) return { a: A, w, p: route === 'wrong' ? w * phi : phi };
  if (route === 'shift') {
    if (s === 0) return { a: 1, w: 1, p: u * phi };
    if (s === 1) return { a: 1, w: wAt(u), p: phi };
    return { a: 1 + u * (A - 1), w, p: phi };
  }
  if (s === 0) return { a: 1, w: wAt(u), p: 0 };
  if (s === 1) return { a: 1, w, p: u * (route === 'wrong' ? w * phi : phi) };
  return { a: 1 + u * (A - 1), w, p: route === 'wrong' ? w * phi : phi };
};

/** 三条路线每一步的说明和这一步结束时的式子。ko = 2ω，n = φ ÷ (π/12)。 */
const stepText = (route: Route, A: number, ko: number, n: number): { say: string; eq: string }[] => {
  const w = wStr(ko), last = { say: ampWord(A), eq: '' };
  if (route === 'shift') return [
    { say: `① ${shiftWord(n, 12)}（平移 φ）`, eq: `y = sin(x${phase(n, 12)})` },
    { say: `② ${scaleWord(ko)}`, eq: `y = sin(${w}x${phase(n, 12)})` },
    { ...last, say: `③ ${last.say}`, eq: eqStr(A, ko, n) },
  ];
  if (route === 'scale') return [
    { say: `① ${scaleWord(ko)}`, eq: `y = sin(${w}x)` },
    { say: `② ${shiftWord(n, 6 * ko)}（平移 φ/ω）`, eq: ko === 2 ? `y = sin(x${phase(n, 12)})` : `y = sin(${w}(x${phase(n, 6 * ko)})) = sin(${w}x${phase(n, 12)})` },
    { ...last, say: `③ ${last.say}`, eq: eqStr(A, ko, n) },
  ];
  return [
    { say: `① ${scaleWord(ko)}`, eq: `y = sin(${w}x)` },
    { say: `② ${shiftWord(n, 12)}（错：仍平移 φ）`, eq: ko === 2 ? `y = sin(x${phase(n, 12)})` : `y = sin(${w}(x${phase(n, 12)})) = sin(${w}x${phase(ko * n, 24)})` },
    { ...last, say: `③ ${last.say}`, eq: `y = ${aStr(A)}sin(${w}x${phase(ko * n, 24)})` },
  ];
};

type Anim = { route: Route; t: number };
const TICKS = [-2, -1, 1, 2, 3, 4, 5, 6]; // 横轴刻度：kπ/2
const tickText = (k: number) => piStr(k, 2);

export default function Sinusoid() {
  const svg = useRef<SVGSVGElement>(null);
  const [A, setA] = useState(2);
  const [ko, setKo] = useState(4); // ω = ko/2
  const [n, setN] = useState(4); // φ = nπ/12
  const [five, setFive] = useState(true);
  const [j, setJ] = useState(2); // 动点 M 的横坐标 = j·π/24
  const [playing, setPlaying] = useState(false);
  const [, force] = useState(0);
  const [trail, setTrail] = useState<Route[]>([]);
  const anim = useRef<Anim | null>(null);
  const lastStep = useRef(-1);
  const played = useState(() => new Set<string>())[0];
  const seenAmp = useState(() => ({ up: false, down: false }))[0];
  const { tasks, complete } = useTasks('sinusoid', [
    '调振幅 A：先调大、再调小，看最大值和最小值怎么变',
    '调 ω，让周期 T 变成 π',
    'φ ≠ 0、ω ≠ 1 时，把两种正确路线都播放一遍，看它们是否重合',
    '算出练一练里的答案',
  ]);

  const w = ko / 2, phi = (n * PI) / 12;
  // 错误路线的相位多了 (ω − 1)φ；它是 2π 的整数倍时两条曲线碰巧重合（如 ω = 4、φ = 2π/3）
  const extra = ((((w - 1) * phi) % (2 * PI)) + 2 * PI) % (2 * PI);
  const bad = Math.min(extra, 2 * PI - extra) > 1e-9;
  const total = 3 * STEP_T;
  const an = anim.current;
  const steps = an ? stepText(an.route, A, ko, n) : [];
  const sIdx = an ? Math.min(2, Math.floor(an.t / STEP_T)) : -1;
  const uNow = an ? ease(clamp((an.t - sIdx * STEP_T) / MOVE_T, 0, 1)) : 1;
  const cur = an ? stateAt(an.route, sIdx, uNow, A, w, phi) : { a: A, w, p: phi };
  const prev = an && sIdx > 0 ? stateAt(an.route, sIdx - 1, 1, A, w, phi) : { a: 1, w: 1, p: 0 };

  useRaf(playing, (dt) => {
    const a0 = anim.current;
    if (!a0) return;
    a0.t += dt;
    const s = Math.floor(a0.t / STEP_T);
    if (s !== lastStep.current && s < 3) { lastStep.current = s; sfx.whoosh(); }
    if (a0.t >= total) {
      setTrail((tr) => (tr.includes(a0.route) ? tr : [...tr, a0.route]));
      if (a0.route === 'wrong') { if (bad) sfx.fail(); else sfx.ding(); }
      else {
        sfx.success();
        if (n !== 0 && ko !== 2) { played.add(`${a0.route}|${A}|${ko}|${n}`); if (played.has(`shift|${A}|${ko}|${n}`) && played.has(`scale|${A}|${ko}|${n}`)) complete(2); }
      }
      anim.current = null;
      setPlaying(false);
    }
    force((v) => v + 1);
  });
  const play = (route: Route) => { sfx.tap(); lastStep.current = -1; anim.current = { route, t: 0 }; setPlaying(true); force((v) => v + 1); };
  const stop = () => { anim.current = null; setPlaying(false); force((v) => v + 1); };
  // 参数一变，之前留下的路线结果就作废
  const change = (fn: () => void) => { fn(); anim.current = null; setPlaying(false); setTrail([]); };
  const setAmp = (v: number) => change(() => {
    setA(v);
    if (v > 2) seenAmp.up = true;
    if (v < 2) seenAmp.down = true;
    if (seenAmp.up && seenAmp.down) complete(0);
  });
  const setOmega = (v: number) => change(() => { setKo(v); if (v === 4) complete(1); });
  const setPhase = (v: number) => change(() => setN(v));

  // 动点 M：相位 ωx + φ = (ko·j + 4n)·π/48，约到 0~2π 之间
  const mx = j * STEP;
  const phaseNum = (((ko * j + 4 * n) % 96) + 96) % 96;
  const th = (phaseNum * PI) / 48;
  const my = A * Math.sin(th);
  // 奇偶性：φ = 0 或 ±π 时是奇函数，φ = ±π/2 时是偶函数
  const parity = n === 0 || Math.abs(n) === 12 ? 'odd' : Math.abs(n) === 6 ? 'even' : 'none';
  const twin = parity === 'odd' ? { x: -mx, y: -my } : parity === 'even' ? { x: -mx, y: my } : null;
  const parityText = parity === 'odd' ? `奇函数（φ = ${piStr(n, 12)}）` : parity === 'even' ? `偶函数（φ = ${piStr(n, 12)}）` : '非奇非偶';
  const grabM = (e: React.PointerEvent) => {
    sfx.tap();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      setJ(clamp(Math.round((X0 + ((p.x - LEFT) / (RIGHT - LEFT)) * (X1 - X0)) / STEP), J_MIN, J_MAX));
    });
  };

  // 五点法：ωx + φ 取 0、π/2、π、3π/2、2π
  const pts = [0, 1, 2, 3, 4].map((q) => ({ num: 6 * q - n, den: 6 * ko, y: [0, 1, 0, -1, 0][q] * A, x: ((6 * q - n) * PI) / (6 * ko) }));
  const keyX = -cur.p / cur.w, peakX = (PI / 2 - cur.p) / cur.w;
  const prevKeyX = -prev.p / prev.w;

  const target = (r: Route) => (x: number) => A * Math.sin(w * x + (r === 'wrong' ? w * phi : phi));
  const cc = an ? ROUTE_COLOR[an.route] : ORANGE;
  const inView = (x: number) => x >= X0 - 1e-9 && x <= X1 + 1e-9;
  const arrowH = (x1: number, x2: number, y: number, color: string, text: string) => {
    if (Math.abs(PX(x2) - PX(x1)) < 6) return null;
    const a = PX(x1), b = PX(x2), dir = b > a ? 1 : -1;
    return (
      <g>
        <line x1={a} y1={y} x2={b - dir * 8} y2={y} stroke={color} strokeWidth="3.5" />
        <polygon points={`${b},${y} ${b - dir * 12},${y - 6} ${b - dir * 12},${y + 6}`} fill={color} />
        <text x={(a + b) / 2} y={y - 9} fontSize="13" fontWeight="700" textAnchor="middle" fill={color} {...halo}>{text}</text>
      </g>
    );
  };
  // 动画中「这一步」的提示箭头：平移看关键零点，伸缩看最高点，纵向伸缩看最高点的高度
  const s = an ? steps[sIdx] : null;
  const kind = !an ? '' : sIdx === 2 ? 'amp' : (an.route === 'shift') === (sIdx === 0) ? 'shift' : 'scale';
  const prevPeak = (PI / 2 - prev.p) / prev.w;
  const guide = !an ? null
    : kind === 'shift' ? arrowH(prevKeyX, keyX, PY(0) - 22, cc, anim.current?.route === 'scale' ? '平移 φ/ω' : '平移 φ')
      : kind === 'scale' ? arrowH(prevPeak, peakX, PY(1) - 14, cc, `×${frac(2, ko)}`)
        : inView(peakX) && Math.abs(cur.a - 1) > 0.02 ? (
          <g>
            <line x1={PX(peakX)} y1={PY(1)} x2={PX(peakX)} y2={PY(cur.a)} stroke={cc} strokeWidth="3.5" strokeDasharray="5 4" />
            <text x={PX(peakX) + 10} y={PY((1 + cur.a) / 2) + 5} fontSize="13" fontWeight="700" fill={cc} {...halo}>×{fmt(A, 2)}</text>
          </g>
        ) : null;
  const ty = PY(-A) + 34; // 「一个周期」的括线：画在最低点下面
  const fNow = (x: number) => cur.a * Math.sin(cur.w * x + cur.p);
  const T = (2 * PI) / w;
  const tyc = Math.min(ty, H - 26); // A 很大时括线不出画
  const wrongEq = `y = ${aStr(A)}sin(${wStr(ko)}x${phase(ko * n, 24)})`;
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="y = A sin(ωx + φ) 的图像与变换路线">
      <defs><clipPath id="sinusoid-clip"><rect x={LEFT} y="70" width={RIGHT - LEFT} height={H - 70} /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {[-3, -2, -1, 1, 2, 3].map((v) => <line key={v} x1={LEFT} x2={RIGHT} y1={PY(v)} y2={PY(v)} stroke={INK} strokeOpacity="0.07" />)}
      {TICKS.map((k) => <line key={k} x1={PX((k * PI) / 2)} x2={PX((k * PI) / 2)} y1="70" y2={H} stroke={INK} strokeOpacity="0.07" />)}
      <line x1={LEFT} x2={RIGHT} y1={PY(0)} y2={PY(0)} stroke={INK} strokeWidth="2.5" />
      <line x1={PX(0)} x2={PX(0)} y1={H - 6} y2="72" stroke={INK} strokeWidth="2.5" />
      <text x={RIGHT - 4} y={PY(0) + 22} fontSize="14" fontWeight="700" textAnchor="end" fontStyle="italic">x</text>
      <text x={PX(0) + 12} y="88" fontSize="14" fontWeight="700" fontStyle="italic">y</text>
      {TICKS.map((k) => <text key={k} x={PX((k * PI) / 2)} y={PY(0) + 18} fontSize="12" textAnchor="middle" fill="#6B6874" {...halo} strokeWidth="4">{tickText(k)}</text>)}
      {[-3, -2, -1, 1, 2, 3].map((v) => <text key={v} x={PX(0) - 8} y={PY(v) + 4} fontSize="12" textAnchor="end" fill="#6B6874" {...halo} strokeWidth="4">{v}</text>)}
      <g clipPath="url(#sinusoid-clip)">
        <path d={curve(Math.sin)} fill="none" stroke="#9A97A3" strokeWidth="2.5" strokeDasharray="6 5" />
        {!an && trail.length === 0 && <path d={curve(target('shift'))} fill="none" stroke={ORANGE} strokeWidth="4.5" strokeLinecap="round" />}
        {!an && trail.map((r) => <path key={r} d={curve(target(r))} fill="none" stroke={ROUTE_COLOR[r]} strokeWidth={r === 'wrong' ? 3.5 : 4.5} strokeDasharray={r === 'wrong' ? '8 6' : undefined} strokeLinecap="round" />)}
        {an && <path d={curve(fNow)} fill="none" stroke={cc} strokeWidth="4.5" strokeLinecap="round" />}
        {!an && <><line x1={LEFT} x2={RIGHT} y1={PY(A)} y2={PY(A)} stroke={VIOLET} strokeWidth="1.8" strokeDasharray="6 5" /><line x1={LEFT} x2={RIGHT} y1={PY(-A)} y2={PY(-A)} stroke={VIOLET} strokeWidth="1.8" strokeDasharray="6 5" /></>}
      </g>
      {!an && <text x={RIGHT - 6} y={PY(A) - 6} fontSize="12" textAnchor="end" fontWeight="700" fill={VIOLET} {...halo} strokeWidth="4">最大值 A = {fmt(A, 2)}</text>}
      {!an && <text x={RIGHT - 6} y={PY(-A) + 16} fontSize="12" textAnchor="end" fontWeight="700" fill={VIOLET} {...halo} strokeWidth="4">最小值 −A = −{fmt(A, 2)}</text>}
      {!an && inView(keyX) && inView(keyX + T) && (
        <g>
          <path d={`M${PX(keyX)} ${tyc - 7}V${tyc}H${PX(keyX + T)}V${tyc - 7}`} fill="none" stroke={GREEN} strokeWidth="2.5" />
          <text x={(PX(keyX) + PX(keyX + T)) / 2} y={tyc + 17} fontSize="13" fontWeight="700" textAnchor="middle" fill={GREEN} {...halo}>一个周期 T = {piStr(4, ko)}</text>
        </g>
      )}
      {!an && five && pts.map((p, q) => inView(p.x) && (
        <g key={q}>
          <circle cx={PX(p.x)} cy={PY(p.y)} r="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
          <text x={PX(p.x)} y={PY(p.y) + (p.y < 0 ? 22 : -12)} fontSize="12" textAnchor="middle" fontWeight="700" {...halo} strokeWidth="4">({piStr(6 * q - n, 6 * ko)}, {fmt(p.y, 1)})</text>
        </g>
      ))}
      {!an && twin && (
        <g>
          <line x1={PX(mx)} y1={PY(my)} x2={PX(twin.x)} y2={PY(twin.y)} stroke={VIOLET} strokeWidth="2" strokeDasharray="5 4" />
          <circle cx={PX(twin.x)} cy={PY(twin.y)} r="6" fill={VIOLET} stroke={INK} strokeWidth="2" />
          <text x={PX(twin.x) - 10} y={PY(twin.y) - 10} fontSize="13" fontWeight="900" textAnchor="end" fill={VIOLET} {...halo}>M′</text>
        </g>
      )}
      {!an && (
        <g className="handle" onPointerDown={grabM}>
          <circle cx={PX(mx)} cy={PY(my)} r="24" fill="transparent" />
          <circle cx={PX(mx)} cy={PY(my)} r="9" fill={YELLOW} stroke={INK} strokeWidth="3" />
          <text x={PX(mx) + 13} y={PY(my) + 22} fontSize="14" fontWeight="900" {...halo} pointerEvents="none">M</text>
        </g>
      )}
      {guide}
      <g transform="translate(14 12)">
        <rect width="300" height="54" rx="5" fill="#15141A" />
        <text x="12" y="21" fontSize="12" fill="#fff" opacity="0.75">目标函数</text>
        <text x="12" y="44" fontSize="18" fontWeight="800" fill="#FFD43B" fontFamily="var(--num)">{eqStr(A, ko, n)}</text>
      </g>
      <g transform="translate(326 12)">
        <rect width="480" height="54" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="21" fontSize="12" fill="#6B6874">振幅 A = {fmt(A, 2)}　ω = {frac(ko, 2)}　φ = {piStr(n, 12)}　周期 T = 2π/ω = {piStr(4, ko)}</text>
        <text x="12" y="42" fontSize="12" fontWeight="700">M：x = {piStr(j, 24)}，相位 ωx + φ = {piStr(phaseNum, 48)}，y = {fmt(my, 2)}　{parityText}</text>
      </g>
    </svg>
  );

  const bothDone = trail.includes('shift') && trail.includes('scale') && n !== 0 && ko !== 2;
  const wrongDone = trail.includes('wrong');
  const say: React.ReactNode = an && s
    ? <><b>{ROUTE_NAME[an.route]}</b>：{s.say}，这一步得到 <b>{s.eq}</b>。{sIdx < 2 ? '接着看下一步。' : '播放结束。'}</>
    : wrongDone && bad
      ? <>错误路线得到 <b>{wrongEq}</b>，和目标函数 <b>{eqStr(A, ko, n)}</b> 不一样（红色虚线）。先伸缩以后，图像上的点已经变成原来的 1/ω，再平移 φ 就偏了，<b>应该平移 φ/ω</b>。</>
      : wrongDone
        ? <>这次错误路线碰巧和目标函数重合：ω ≠ 1 时 (ω − 1)φ 恰好是 2π 的整数倍。换一组 ω、φ 再试，就能看出差别。</>
        : bothDone
          ? <>两条正确路线都走完了：<b>先平移再伸缩</b>和<b>先伸缩再平移</b>得到同一条曲线 <b>{eqStr(A, ko, n)}</b>。关键是伸缩之后，平移量要除以 ω。</>
          : trail.length > 0
            ? <>已经播放了 {trail.map((r) => ROUTE_SHORT[r]).join('、')}。{n === 0 || ko === 2 ? '现在 φ = 0 或 ω = 1，两条正确路线一样；调成 φ ≠ 0、ω ≠ 1 再各播放一遍。' : '再播放另一条正确路线，看两条路线是否重合；再播放错误路线，看它错在哪。'}</>
            : <>当前 <b>{eqStr(A, ko, n)}</b>：振幅 A = {fmt(A, 2)} 决定最大值 {fmt(A, 2)}、最小值 −{fmt(A, 2)}；周期 T = 2π/ω = {piStr(4, ko)}；φ = {piStr(n, 12)} 决定图像的左右位置。拖动黄点 M 看相位，点下面的按钮播放变换路线。</>;
  const mood: 'happy' | 'think' | 'wow' | 'oops' = wrongDone && bad ? 'oops' : bothDone ? 'wow' : an ? 'think' : 'happy';

  return (
    <ItemShell
      id="sinusoid"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Slider label="振幅 A" value={A} min={0.5} max={3} step={0.5} onChange={setAmp} color="var(--violet)" />
          <Slider label="角频率 ω" value={ko} min={1} max={8} step={1} format={(v) => frac(v, 2)} onChange={setOmega} color="var(--cobalt)" />
          <Slider label="初相 φ" value={n} min={-12} max={12} step={1} format={(v) => piStr(v, 12)} onChange={setPhase} color="var(--orange)" />
          <button type="button" className="btn sm" onClick={() => { sfx.tap(); setFive(!five); }}>{five ? '隐藏五点' : '五点法作图'}</button>
          {(['shift', 'scale', 'wrong'] as Route[]).map((r) => (
            <button key={r} type="button" className={`btn sm ${r === 'wrong' ? 'tomato' : r === 'shift' ? 'sky' : 'mint'}`} onClick={() => (playing ? stop() : play(r))}>
              {playing && an?.route === r ? '■ 停止' : `▶ ${ROUTE_SHORT[r]}`}
            </button>
          ))}
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setTrail([]); }} disabled={!trail.length}>清空路线</button>
        </>
      }
      readout={
        <Readout items={[
          ['振幅 A', fmt(A, 2)],
          ['角频率 ω', frac(ko, 2)],
          ['初相 φ', piStr(n, 12)],
          ['最小正周期 T', piStr(4, ko)],
        ]} />
      }
      side={
        <Problem
          q="函数 y = 2sin(2x + π/6)。（1）振幅 A 是多少？（2）最小正周期 T 是 π 的多少倍？（3）把 y = sin x 的图象先向左平移 h（以 π 为单位），再把横坐标缩短到原来的 1/2、纵坐标伸长到原来的 2 倍，就得到它，h 是多少（写成小数，保留三位）？"
          fields={[{ label: '（1）A', answer: 2 }, { label: '（2）T / π', answer: 1 }, { label: '（3）h / π', answer: 0.083, tol: 0.005 }]}
          hint="2x + π/6 = 2(x + π/12)。周期 T = 2π/ω。"
          solution={<p>（1）振幅 A = 2。（2）ω = 2，T = 2π/2 = π，是 π 的 1 倍。（3）2x + π/6 = 2(x + π/12)，所以由 y = sin x 先向左平移 π/12 ≈ 0.083π，再把横坐标缩短到原来的 1/2、纵坐标伸长到原来的 2 倍。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
