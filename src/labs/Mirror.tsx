import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
// 俯视图：1 cm = 10 px。白纸上的直线（玻璃板前表面）在 y = MY；直线上方是 B 一侧（+Y），下方是 A 和眼睛一侧（−Y）。
const PX = 10, MY = 210;
const GX0 = 115, GX1 = 415, CX = 265; // 玻璃板宽 30 cm，中点 x = 265
const CR = 1, BODY = 5, FLAME = 2; // 蜡烛半径 1 cm、高 5 cm，火焰高 2 cm
const SMALL = 0.7; // 「B 比 A 小」：B 的高度和粗细都是 A 的 0.7 倍
const EYE_Z = 5.5; // 眼睛离桌面 5.5 cm，和烛焰差不多高
const THICK = 0.8, NG = 1.5; // 厚玻璃板 8 mm，玻璃折射率约 1.5
const PLATE_H = 20; // 玻璃板高 20 cm
const ALIGN = 0.35; // B 与像的底部、顶部都相差不到 3.5 mm：眼睛分辨不出，算完全重合
const SNAP = 0.8; // 松手时 B 离像不到 8 mm，就替学生做完最后一点微调
const A_BOX = { x0: 135, x1: 395, y0: MY + 30, y1: MY + 150 }; // 物距 3~15 cm
const B_BOX = { x0: 44, x1: 484, y0: MY - 155, y1: MY - 15 };
const E_BOX = { x0: 34, x1: 494, y0: MY + 80, y1: 420 };
// 右上小图「眼睛看到的」：以眼睛为针孔的透视投影
const VIEW = { x: 530, y: 36, w: 270, h: 110 };
const FOC = 150, VCX = VIEW.x + VIEW.w / 2, VHY = VIEW.y + 30;

type Glass = 'thin' | 'tilt' | 'thick' | 'mirror';
type Behind = 'same' | 'small' | 'screen';
type Obs = 'glass' | 'direct';
type Light = 'bright' | 'dark';
type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Talk = { text: React.ReactNode; mood: Mood };
type Pt = { x: number; y: number };
type V3 = [number, number, number];
type Cam = { e: V3; f: [number, number]; r: [number, number] };
type Rec = { n: number; u: number; v: number; ang: number; a: Pt; b: Pt; ok: boolean; why: string; fit: boolean; view: number };

const A0: Pt = { x: 235, y: MY + 100 }, B0: Pt = { x: 330, y: MY - 64 }, E0: Pt = { x: 130, y: 400 };

const toX = (sx: number) => (sx - CX) / PX;
const toY = (sy: number) => (MY - sy) / PX;
const sxOf = (x: number) => CX + x * PX;
const syOf = (y: number) => MY - y * PX;
const f1 = (v: number) => v.toFixed(1);
const r1 = (v: number) => Math.round(v * 10) / 10;
const add = (p: V3, q: V3): V3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const mul = (p: V3, k: number): V3 => [p[0] * k, p[1] * k, p[2] * k];
const len = (p: V3) => Math.hypot(p[0], p[1], p[2]);
/** 平面镜成像 = 关于镜面对称。镜面过纸上的直线，上沿向 +Y（B 一侧）倾斜 th（竖直时 th = 0）。 */
const reflect = (p: V3, th: number): V3 => {
  const c = Math.cos(th), s = Math.sin(th), k = p[1] * c - p[2] * s;
  return [p[0], p[1] - 2 * k * c, p[2] + 2 * k * s];
};
/** 眼睛水平地看向 (tx, ty)。f 为视线方向，r 为右手方向。 */
const makeCam = (e: V3, tx: number, ty: number): Cam => {
  const dx = tx - e[0], dy = ty - e[1], l = Math.hypot(dx, dy) || 1;
  return { e, f: [dx / l, dy / l], r: [dy / l, -dx / l] };
};
const proj = (c: Cam, p: V3) => {
  const dx = p[0] - c.e[0], dy = p[1] - c.e[1];
  const d = Math.max(0.5, dx * c.f[0] + dy * c.f[1]);
  return { x: VCX + (FOC * (dx * c.r[0] + dy * c.r[1])) / d, y: VHY - (FOC * (p[2] - c.e[2])) / d, d };
};
const pts = (list: { x: number; y: number }[]) => list.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
/** 线段中点的小箭头，表示光的传播方向。 */
const midArrow = (x1: number, y1: number, x2: number, y2: number, c: string) => {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, l = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / l, uy = (y2 - y1) / l;
  return <path d={`M${mx + ux * 7} ${my + uy * 7}L${mx - ux * 5 - uy * 5} ${my - uy * 5 + ux * 5}L${mx - ux * 5 + uy * 5} ${my - uy * 5 - ux * 5}Z`} fill={c} stroke={c} strokeWidth="1" strokeLinejoin="round" />;
};
/** 一组数据里有几个「不同」的值（相差 gap 以上才算不同）。 */
const distinct = (vals: number[], gap: number) => {
  let n = 0, last = -Infinity;
  for (const v of [...vals].sort((p, q) => p - q)) if (v - last >= gap) { n++; last = v; }
  return n;
};

/** 小图里的一支蜡烛：base 底面中心，axis 蜡烛的轴（单位向量），h 高，r 半径；flame 是否带火焰。 */
function ViewCandle({ cam, base, axis, h, r, flame, wax, opacity = 1 }: { cam: Cam; base: V3; axis: V3; h: number; r: number; flame: boolean; wax: string; opacity?: number }) {
  const side: V3 = [cam.r[0] * r, cam.r[1] * r, 0];
  const top = add(base, mul(axis, h));
  const body = [sub(base, side), add(base, side), add(top, side), sub(top, side)].map((p) => proj(cam, p));
  const w = proj(cam, top), t = proj(cam, add(top, mul(axis, FLAME)));
  const fx = (w.x + t.x) / 2, fy = (w.y + t.y) / 2, fl = Math.hypot(t.x - w.x, t.y - w.y), fw = (FOC * 0.42) / w.d;
  const ang = (Math.atan2(t.x - w.x, w.y - t.y) * 180) / Math.PI;
  return (
    <g opacity={opacity}>
      <polygon points={pts(body)} fill={wax} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      <line x1={w.x} y1={w.y} x2={w.x + (t.x - w.x) * 0.16} y2={w.y + (t.y - w.y) * 0.16} stroke={INK} strokeWidth="1.6" strokeLinecap="round" />
      {flame && (
        <g transform={`rotate(${ang.toFixed(1)} ${fx.toFixed(1)} ${fy.toFixed(1)})`}>
          <ellipse cx={fx} cy={fy} rx={fw * 2.4} ry={fl * 0.9} fill={YELLOW} opacity="0.35" />
          <ellipse cx={fx} cy={fy} rx={fw} ry={fl * 0.55} fill={ORANGE} stroke={INK} strokeWidth="1" />
          <ellipse cx={fx} cy={fy + fl * 0.14} rx={fw * 0.5} ry={fl * 0.26} fill={YELLOW} />
        </g>
      )}
    </g>
  );
}

/** 俯视的蜡烛：一个圆，点燃的中间是火焰和光晕。 */
const topCandle = (x: number, y: number, r: number, lit: boolean, ghost = false) => (
  <g opacity={ghost ? 0.75 : 1}>
    {lit && <circle cx={x} cy={y} r={r + 16} fill="url(#mirror-glow)" />}
    <circle cx={x} cy={y} r={r} fill="#FFF3D6" stroke={INK} strokeWidth="2.5" />
    <circle cx={x} cy={y} r={r * 0.55} fill="none" stroke="#E2C48C" strokeWidth="1.2" />
    {lit ? <circle cx={x} cy={y} r="4.5" fill={YELLOW} stroke={ORANGE} strokeWidth="2" /> : <circle cx={x} cy={y} r="2" fill={INK} />}
  </g>
);

/** 眼睛（俯视）：默认朝上看向玻璃板，rot 为旋转角。 */
const eyeIcon = (x: number, y: number, rot = 0) => (
  <g transform={`rotate(${rot.toFixed(1)} ${x} ${y})`}>
    <path d={`M${x - 17} ${y}Q${x} ${y - 16} ${x + 17} ${y}Q${x} ${y + 13} ${x - 17} ${y}Z`} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
    <circle cx={x} cy={y - 1.5} r="6" fill={BLUE} stroke={INK} strokeWidth="1.5" />
    <circle cx={x} cy={y - 1.5} r="2.6" fill={INK} />
    <path d={`M${x - 11} ${y - 9}l-3 -5M${x} ${y - 11}v-6M${x + 11} ${y - 9}l3 -5`} stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
  </g>
);

export default function Mirror() {
  const svg = useRef<SVGSVGElement>(null);
  const [a, setA] = useState<Pt>(A0);
  const [b, setB] = useState<Pt>(B0);
  const [eye, setEye] = useState<Pt>(E0);
  const [glass, setGlass] = useState<Glass>('thin');
  const [behind, setBehind] = useState<Behind>('same');
  const [obs, setObs] = useState<Obs>('glass');
  const [light, setLight] = useState<Light>('bright');
  const [tilt, setTilt] = useState(8);
  const [rays, setRays] = useState(true);
  const [touched, setTouched] = useState(false);
  const [log, setLog] = useState<Rec[]>([]);
  const [note, setNote] = useState<Talk | null>(null);
  const [eyeChecked, setEyeChecked] = useState(false);
  const eyeRef = useRef<Pt | null>(null);
  const doneRef = useRef(false);
  const { tasks, complete } = useTasks('mirror', ['移动蜡烛 B，使它与 A 的像完全重合', '把 A 放在 3 个不同位置，记录物距和像距', '在像的位置放光屏，直接观察能否承接到像', '算出练一练里的答案']);

  // ---------- 成像：三维坐标 x 沿直线、y 垂直镜面（B 一侧为正）、z 竖直向上，单位 cm ----------
  const th = glass === 'tilt' ? (tilt * Math.PI) / 180 : 0;
  const tiltOn = glass === 'tilt' && tilt !== 0;
  const proper = glass === 'thin' || (glass === 'tilt' && tilt === 0); // 薄玻璃板、竖直放置
  const u = (a.y - MY) / PX; // 物距：A 到玻璃板（直线）的距离
  const Ab: V3 = [toX(a.x), toY(a.y), 0];
  const Ib = reflect(Ab, th); // A 底部的像
  const axis = mul(sub(reflect([Ab[0], Ab[1], BODY], th), Ib), 1 / BODY); // 像的轴：玻璃板倾斜时像也是歪的
  const shift = glass === 'thick' ? (2 * THICK) / NG : 0; // 厚玻璃板后表面的像，比前表面的像再远约 2t/n
  const Ib2: V3 = [Ib[0], Ib[1] + shift, Ib[2]];
  const img = { x: sxOf(Ib[0]), y: syOf(Ib[1]) }, img2 = { x: img.x, y: syOf(Ib2[1]) };
  const screen = behind === 'screen', small = behind === 'small', direct = screen && obs === 'direct';
  const hB = small ? BODY * SMALL : BODY, rB = small ? CR * SMALL : CR;
  const Bb: V3 = [toX(b.x), toY(b.y), 0];
  const vB = Bb[1]; // B（或光屏）到玻璃板的距离
  const gap = (base: V3) => Math.max(len(sub(Bb, base)), len(sub([Bb[0], Bb[1], hB], add(base, mul(axis, BODY)))));
  const dB = Math.min(gap(Ib), glass === 'thick' ? gap(Ib2) : Infinity); // B 与像的偏差（底部、顶部取大的）
  const baseD = Math.min(len(sub(Bb, Ib)), glass === 'thick' ? len(sub(Bb, Ib2)) : Infinity);
  const aligned = !screen && dB < ALIGN;

  // ---------- 眼睛 ----------
  const E: V3 = [toX(eye.x), toY(eye.y), EYE_Z];
  const cam = makeCam(E, Ib[0], Ib[1]);
  /** 从像点连向眼睛上的某一点，与镜面的交点（反射点）的 x。 */
  const hitX = (tx: number, ty: number) => img.x + ((MY - img.y) / (ty - img.y)) * (tx - img.x);
  const seeImage = (() => { const p = hitX(eye.x, eye.y - 4); return p >= GX0 + 2 && p <= GX1 - 2; })();
  const dEye = Math.hypot(Ib[0] - E[0], Ib[1] - E[1]); // 像到眼睛的水平距离（不是像距）
  const view = ((Math.atan2(EYE_Z - Ib[2], dEye) + Math.atan2(Ib[2] + BODY + FLAME - EYE_Z, dEye)) * 180) / Math.PI; // 像对眼睛的视角
  const dScreen = Math.abs(vB - Ib[1]);
  const screenAt = screen && dScreen <= 0.6 && Math.abs(Bb[0] - Ib[0]) <= 3 && Math.abs(Ib[2]) < 0.3;
  const d1 = gap(Ib), d2 = glass === 'thick' ? gap(Ib2) : Infinity; // 离 A′、A″ 的偏差
  const alignedGood = aligned && proper && behind === 'same' && seeImage;
  const coincide = alignedGood; // 学生真的看到了「B 与像重合」
  const screenGood = screenAt && direct && proper;

  useEffect(() => { if (alignedGood) { complete(0); sfx.ding(); } }, [alignedGood]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (screenGood) { complete(2); sfx.ding(); } }, [screenGood]); // eslint-disable-line react-hooks/exhaustive-deps
  // 已经重合后再挪动眼睛：像的位置不变
  useEffect(() => {
    if (!alignedGood) { eyeRef.current = null; return; }
    if (!eyeRef.current) { eyeRef.current = eye; return; }
    if (!eyeChecked && Math.hypot(eye.x - eyeRef.current.x, eye.y - eyeRef.current.y) >= 50) { setEyeChecked(true); sfx.ding(); }
  }, [alignedGood, eye.x, eye.y]); // eslint-disable-line react-hooks/exhaustive-deps
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;
  // 三个任务都完成后，回到「B 与 A 相同」的正常装置时给出总结
  useEffect(() => {
    if (!allDone || screen || doneRef.current) return;
    doneRef.current = true;
    setNote({ text: <>结论：平面镜成像时，<b>像距等于物距</b>（在读数误差范围内），像和物的连线与镜面<b>垂直</b>（像与物关于镜面对称）；和 A 完全相同的 B 在每个位置都能与像完全重合，<b>像与物等大</b>；光屏承接不到像，平面镜成的是<b>虚像</b>——它是反射光线反向延长线的交点，并没有光真的到达那里。</>, mood: 'wow' });
  }, [allDone, screen]);

  // ---------- 拖动 ----------
  const push = (p: Pt, q: Pt, min: number): Pt => {
    const dx = p.x - q.x, dy = p.y - q.y, l = Math.hypot(dx, dy);
    if (l >= min) return p;
    return l < 0.01 ? { x: q.x + min, y: p.y } : { x: q.x + (dx / l) * min, y: q.y + (dy / l) * min };
  };
  const snapB = (p: Pt): Pt => {
    if (tiltOn) return p; // 像不在桌面上，对不上
    if (screen) return Math.abs(toY(p.y) - Ib[1]) <= SNAP ? { x: p.x, y: img.y } : p;
    for (const c of glass === 'thick' ? [img, img2] : [img]) {
      const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy);
      // 松手时离像不到 8 mm：替学生做完最后一点微调，但停在离像 1 mm 处——读出来的像距会和物距差 0.1 cm，和真实实验一样有误差
      if (l <= SNAP * PX && l >= 0.5) return { x: Math.round(c.x + dx / l), y: Math.round(c.y + dy / l) };
    }
    return p;
  };
  const grab = (what: 'a' | 'b' | 'eye') => (e: React.PointerEvent) => {
    sfx.tap();
    setTouched(true);
    setNote(null);
    const cur = what === 'a' ? a : what === 'b' ? b : eye;
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const ox = cur.x - p0.x, oy = cur.y - p0.y;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const x = p.x + ox, y = p.y + oy;
      if (what === 'a') {
        const q = push({ x: clamp(x, A_BOX.x0, A_BOX.x1), y: clamp(y, A_BOX.y0, A_BOX.y1) }, eye, 40);
        setA({ x: clamp(Math.round(q.x / 5) * 5, A_BOX.x0, A_BOX.x1), y: clamp(Math.round(q.y / 5) * 5, A_BOX.y0, A_BOX.y1) }); // 每 5 mm 一格
      } else if (what === 'eye') {
        const q = push({ x: clamp(x, E_BOX.x0, E_BOX.x1), y: clamp(y, E_BOX.y0, E_BOX.y1) }, a, 40);
        setEye({ x: clamp(q.x, E_BOX.x0, E_BOX.x1), y: clamp(q.y, E_BOX.y0, E_BOX.y1) });
      } else {
        const m = screen ? 30 : 0;
        setB({ x: clamp(x, B_BOX.x0 + m, B_BOX.x1 - m), y: clamp(y, B_BOX.y0, B_BOX.y1) });
      }
    }, () => { if (what === 'b') setB((q) => snapB(q)); });
  };

  const changeGlass = (v: Glass) => { setGlass(v); setNote(null); setTouched(true); };
  const changeBehind = (v: Behind) => {
    setBehind(v); setNote(null); setTouched(true);
    if (v === 'screen') { setObs('glass'); setB((q) => ({ x: clamp(q.x, B_BOX.x0 + 30, B_BOX.x1 - 30), y: q.y })); }
  };
  const changeLight = (v: Light) => {
    setLight(v);
    setNote(v === 'dark'
      ? { text: <>环境变暗了：周围的光弱，玻璃板反射过来的烛焰的光就显得亮，<b>像更清楚</b>（看右上小图）。所以这个实验最好在较暗的环境中做。</>, mood: 'wow' }
      : { text: <>环境亮的时候，玻璃板后面透过来的光很强，反射成的像就显得淡，不容易看清楚。</>, mood: 'think' });
  };
  const reset = () => {
    sfx.tap();
    setA(A0); setB(B0); setEye(E0); setGlass('thin'); setBehind('same'); setObs('glass'); setNote(null);
  };

  // ---------- 记录 ----------
  const good = log.filter((r) => r.ok);
  const nPos = distinct(good.map((r) => r.u), 1);
  const record = () => {
    if (screen) { sfx.fail(); setNote({ text: <>现在玻璃板后面放的是光屏。记录像的位置要用蜡烛 B：先把「换成光屏」切回「B 与 A 相同」。</>, mood: 'think' }); return; }
    const bb = snapB(b); // 记录的永远是 B 实际停下的位置
    const uu = r1(u), vv = r1((MY - bb.y) / PX);
    const ang = Math.round((Math.atan2(Math.abs(a.y - bb.y), Math.abs(a.x - bb.x)) * 180) / Math.PI);
    let ok = true, why = '';
    if (glass === 'mirror') { ok = false; why = '平面镜不透光，看不到镜子后面的 B，无法判断 B 是否与像重合'; }
    else if (glass === 'thick') { ok = false; why = '厚玻璃板成两个像，B 只能和其中一个重合，像的位置定不准'; }
    else if (tiltOn) { ok = false; why = `玻璃板没有竖直放置，像偏到了桌面${Ib[2] < 0 ? '下方' : '上方'}，B 怎么移都无法与像重合`; }
    else if (small) { ok = false; why = 'B 比 A 小，B 和像总是对不齐，无法比较像与物的大小'; }
    else if (!aligned) { ok = false; why = `B 还没有与 A 的像完全重合（还差 ${f1(dB)} cm），B 所在的位置不是像的位置`; }
    const rec: Rec = { n: log.length + 1, u: uu, v: vv, ang, a, b: bb, ok, why, fit: aligned && !small, view: r1(view) };
    const all = [...log, rec];
    setLog(all);
    if (!ok) { sfx.fail(); setNote({ text: <>这一次记录无效：{why}。量得物距 {f1(uu)} cm、B 到玻璃板 {f1(vv)} cm，这个「像距」不可信。</>, mood: 'oops' }); return; }
    sfx.ding();
    const oks = all.filter((r) => r.ok);
    const n = distinct(oks.map((r) => r.u), 1);
    if (n >= 3) complete(1);
    const prev = oks.slice(0, -1).reverse().find((r) => Math.abs(r.u - uu) >= 1);
    const size = prev ? (uu > prev.u
      ? <>A 离玻璃板远了，看上去像变小了（视角从 {f1(prev.view)}° 变成 {f1(rec.view)}°），可是一样大的 B 照样能与像完全重合——<b>像的大小没有变</b>，「远小近大」只是看上去的效果。</>
      : <>A 靠近了玻璃板，像看上去变大了（视角从 {f1(prev.view)}° 变成 {f1(rec.view)}°），但 B 仍与像完全重合，像的实际大小没变。</>) : null;
    if (n >= 3) setNote({ text: <>第 {rec.n} 次：u = {f1(uu)} cm，v = {f1(vv)} cm。{n} 个不同位置都满足<b>像距 = 物距</b>（最多相差 {f1(Math.max(...oks.map((r) => Math.abs(r.v - r.u))))} cm，在读数误差范围内），A、B 的连线都与镜面<b>垂直</b>，B 每次都能和像完全重合（<b>像与物等大</b>）。{size}</>, mood: 'wow' });
    else if (prev) setNote({ text: <>物距从 {f1(prev.u)} cm 变为 {f1(uu)} cm，像距也从 {f1(prev.v)} cm 变为 {f1(vv)} cm：<b>像距总等于物距</b>（相差 {f1(Math.abs(vv - uu))} cm，在读数误差范围内），连线仍与镜面垂直。{size}再换一个位置记一组。</>, mood: 'wow' });
    else setNote({ text: <>记下了：用刻度尺量得物距 u = <b>{f1(uu)} cm</b>，像距 v = <b>{f1(vv)} cm</b>（B 也就是像到玻璃板的距离），A、B 的连线与镜面{ang >= 89 ? '垂直' : `成 ${ang}°`}。把 A 移到更远或更近的地方，再让 B 与像重合，记第 2 组。</>, mood: 'happy' });
  };

  // ---------- 讲解 ----------
  const off = sub(Bb, Ib);
  const dd = off[0] * cam.f[0] + off[1] * cam.f[1]; // 沿视线方向：B 比像远（+）还是近（−）
  const dl = off[0] * cam.r[0] + off[1] * cam.r[1]; // 横向：B 在像的右边（+）还是左边（−）
  const blocked = screen && vB < Ib[1] - 0.6; // 光屏放在像的前面（离玻璃板比像近），反射光被它挡住
  const guide = (): Talk => {
    if (screen) {
      if (direct) return screenAt
        ? { text: <>不透过玻璃板，<b>直接看光屏</b>：屏上只有被烛光照亮的一片白，<b>没有烛焰的像</b>！A′ 处并没有光线真的会聚，光屏当然接不到。平面镜成的是<b>虚像</b>。</>, mood: 'wow' }
        : { text: <>直接看光屏，屏上没有像。不过要检验的是「像所在的位置」能不能接到像：把光屏移到像的位置（玻璃板后 {f1(Ib[1])} cm，现在差 {f1(dScreen)} cm）再看。</>, mood: 'think' };
      if (blocked) return { text: <>光屏放在了像的<b>前面</b>（离玻璃板 {f1(vB)} cm，而像在 {f1(Ib[1])} cm 处），反射光被光屏挡住，<b>看不到像</b>了。把光屏往后挪到像的位置。</>, mood: 'think' };
      if (screenAt) return { text: <>透过玻璃板看，光屏上<b>好像</b>有烛焰——其实那是玻璃板反射成的虚像，跟光屏无关：把光屏前后挪一挪，像还在原处。要判断光屏能不能承接到像，必须<b>不透过玻璃板、直接看光屏</b>（切换到「直接看光屏」）。</>, mood: 'think' };
      if (vB > Ib[1] + 0.6) return { text: <>光屏在像的<b>后面</b>（离玻璃板 {f1(vB)} cm，像在 {f1(Ib[1])} cm 处）：透过玻璃板看到的像在光屏前面，像的位置没有变。把光屏往前挪到像的位置，再<b>直接看光屏</b>，检验光屏能不能承接到像。</>, mood: 'think' };
      return { text: <>B 换成了光屏。把光屏拖到像的位置——玻璃板后 {f1(Ib[1])} cm、刚才 B 与像重合的地方（现在差 {f1(dScreen)} cm），看光屏上能不能接到像。</>, mood: 'think' };
    }
    if (glass === 'mirror') return { text: <>换成了<b>平面镜</b>：像比玻璃板里的亮，可是平面镜不透光，<b>看不到镜子后面的蜡烛 B</b>（右上小图里 B 被挡住了），没法判断 B 有没有和像重合，也就找不到像的准确位置。所以实验要用透明的<b>玻璃板</b>代替平面镜。</>, mood: 'oops' };
    if (glass === 'thick') return { text: <>厚玻璃板（{fmt(THICK * 10)} mm）的前、后两个表面都会反射，出现<b>两个像</b>：A′ 在玻璃板后 {f1(Ib[1])} cm，A″ 还要再远约 {f1(shift)} cm。现在 B 离 A′ {f1(d1)} cm、离 A″ {f1(d2)} cm，只能和其中一个重合，像的位置定不准。所以要选<b>薄</b>玻璃板。</>, mood: 'oops' };
    if (tiltOn) return { text: <>玻璃板上沿{tilt > 0 ? '向 B 一侧' : '向 A 一侧'}倾斜了 {Math.abs(tilt)}°。看侧视图：A 的像{Ib[2] < 0 ? '沉到了桌面下方' : '浮到了桌面上方'} {f1(Math.abs(Ib[2]))} cm，而且是歪的。B 只能立在桌面上，<b>怎么移都无法与像重合</b>。玻璃板必须与纸面<b>垂直</b>放置。</>, mood: 'oops' };
    if (!touched) return { text: <>目标：找到蜡烛 A 的<b>像在哪里、有多大</b>。薄玻璃板竖直立在纸上的直线上：它能像镜子一样成像，又是透明的，能看到后面的东西。眼睛在点燃的 A 这一侧透过玻璃板看（右上小图），<b>拖动玻璃板后面没点燃的蜡烛 B</b>，直到它看上去也「被点燃」了。眼睛也可以拖动。</>, mood: 'happy' };
    if (!seeImage) return { text: <>从这个位置看，反射点落到了玻璃板外面，视线没有经过玻璃板，<b>看不到 A 的像</b>。把眼睛往玻璃板中间挪一挪。</>, mood: 'think' };
    if (small) return baseD < ALIGN
      ? { text: <>B 的位置已经对准了像，可是像比 B <b>高出一截</b>，怎么也对不齐（右上小图）。只有和 A <b>完全相同</b>的 B 才能与像完全重合，才能用 B 的大小说明像的大小。</>, mood: 'oops' }
      : { text: <>换上了一支比 A 小的蜡烛 B。把它移到像的位置，看看能不能与像完全重合。</>, mood: 'think' };
    if (aligned) return eyeChecked
      ? { text: <>眼睛换了位置，反射点跟着变了，可两条反射光线的反向延长线<b>仍然交在同一点 A′</b>，B 依然和像重合：<b>像的位置与眼睛在哪里无关</b>。点「记下位置并测量」，用刻度尺量物距和像距。</>, mood: 'wow' }
      : { text: <>B 与 A 的像<b>完全重合</b>，透过玻璃板看，B 好像也被点燃了！像就在 B 这里；B 和 A 一模一样，说明<b>像与物等大</b>。左右拖动眼睛换个角度看，像的位置会变吗？然后点「记下位置并测量」。</>, mood: 'wow' };
    if (Math.abs(dl) < 0.8 && dB < 3) return { text: <>从这个角度看，B 和像几乎在一条视线上，但 B 比像{dd > 0 ? '远' : '近'}了 {f1(Math.abs(dd))} cm：B 的底部看起来{dd > 0 ? '偏高' : '偏低'}，也显得{dd > 0 ? '小' : '大'}一点。左右移动眼睛，它们会错开。把 B {dd > 0 ? '往玻璃板挪近' : '往远处挪'}一点。</>, mood: 'think' };
    return { text: <>右上小图是眼睛透过玻璃板看到的：A 的像在玻璃板后面，B 在像的{dl > 0 ? '右' : '左'}边，还差 {f1(dB)} cm。拖动 B，让它与像完全重合。</>, mood: 'think' };
  };
  const talk = note ?? guide();

  // ---------- 俯视图 ----------
  const showRays = rays && !tiltOn && !direct;
  const pupils = [eye.x - 6, eye.x + 6].map((x) => ({ x, y: eye.y - 4 }));
  const rayList = pupils.map((p) => ({ e: p, px: hitX(p.x, p.y) })).filter((r) => r.px >= GX0 && r.px <= GX1);
  const r0 = rayList[0];
  const arcs = r0 && (() => {
    const angA = Math.atan2(a.y - MY, a.x - r0.px), angE = Math.atan2(r0.e.y - MY, r0.e.x - r0.px), n = Math.PI / 2;
    const arc = (to: number, rad: number) => `M${r0.px + rad * Math.cos(n)} ${MY + rad * Math.sin(n)}A${rad} ${rad} 0 0 ${to > n ? 1 : 0} ${r0.px + rad * Math.cos(to)} ${MY + rad * Math.sin(to)}`;
    const lab = (to: number) => ({ x: r0.px + 42 * Math.cos((n + to) / 2), y: MY + 42 * Math.sin((n + to) / 2) + 4 });
    const wide = Math.abs(angA - n) > 0.14 && Math.abs(angE - n) > 0.14; // 入射角太小就不标字母，免得挤在一起
    return { a: arc(angA, 22), e: arc(angE, 30), la: lab(angA), le: lab(angE), wide };
  })();
  const plateTop = PLATE_H * Math.sin(th) * PX; // 倾斜时玻璃板上沿在俯视图里偏出去的距离
  const plateName = glass === 'mirror' ? '平面镜' : glass === 'thick' ? '厚玻璃板' : '玻璃板';
  const tB = Math.max(3, glass === 'thick' ? THICK * PX : glass === 'mirror' ? 5 : 3);
  const lastOk = [...log].reverse().find((r) => r.ok);
  // 刻度尺只在 A、B 还停在上次记录的位置时显示（量的是这一组数据），放在眼睛的另一侧，不挡光路
  const rulerOn = !!lastOk && behind === 'same' && !tiltOn && a.x === lastOk.a.x && a.y === lastOk.a.y && Math.abs(b.x - lastOk.b.x) <= 1 && Math.abs(b.y - lastOk.b.y) <= 1;
  const marks = good.slice(-5).filter((r) => !(rulerOn && r.n === lastOk?.n));

  const ruler = rulerOn && lastOk && (() => {
    const right = eye.x <= lastOk.a.x;
    const rx = right ? lastOk.a.x + 15 : lastOk.a.x - 37;
    const y0 = lastOk.b.y - 14, y1 = lastOk.a.y + 14, edge = right ? rx : rx + 22, sg = right ? 1 : -1;
    const ks: number[] = [];
    for (let k = -Math.floor((MY - y0) / 5); k <= Math.floor((y1 - MY) / 5); k++) ks.push(k);
    const lx = right ? rx + 28 : rx - 6, anchor = right ? 'start' : 'end';
    return (
      <g pointerEvents="none">
        <rect x={rx} y={y0} width="22" height={y1 - y0} rx="2" fill="#FFF6C9" fillOpacity="0.92" stroke={INK} strokeWidth="1.5" />
        {ks.map((k) => <line key={k} x1={edge} x2={edge + sg * (k % 10 === 0 ? 9 : k % 2 === 0 ? 6 : 3.5)} y1={MY + k * 5} y2={MY + k * 5} stroke={INK} strokeWidth={k % 10 === 0 ? 1.4 : 0.9} />)}
        {ks.filter((k) => k % 10 === 0).map((k) => <text key={k} x={right ? rx + 15.5 : rx + 6.5} y={MY + k * 5 + 4} fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{Math.abs(k) / 2}</text>)}
        <path d={`M${lastOk.a.x - sg * 9} ${MY}v9h${sg * 9}`} fill="none" stroke={GREEN} strokeWidth="1.8" />
        <text x={lx} y={lastOk.a.y + 4} fontSize="12" fontWeight="700" textAnchor={anchor} fill={ORANGE}>u = {f1(lastOk.u)} cm</text>
        <text x={lx} y={lastOk.b.y + 4} fontSize="12" fontWeight="700" textAnchor={anchor} fill={BLUE}>v = {f1(lastOk.v)} cm</text>
      </g>
    );
  })();

  const de = direct ? (() => {
    const x = b.x > 300 ? b.x - 92 : b.x + 92, y = clamp(b.y + 30, 64, MY - 22);
    return { x, y, rot: (Math.atan2(b.x - x, y - b.y) * 180) / Math.PI };
  })() : null;

  const paper = (
    <g>
      <text x="14" y="28" fontSize="13" fontWeight="700">俯视图：白纸铺在桌面上，{plateName}立在纸上的直线上</text>
      <line x1="360" x2="378" y1="24" y2="24" stroke={ORANGE} strokeWidth="2.5" />
      <text x="382" y="28" fontSize="12" fill={GREY}>光线</text>
      <line x1="418" x2="436" y1="24" y2="24" stroke={VIOLET} strokeWidth="2" strokeDasharray="4 3" />
      <text x="440" y="28" fontSize="12" fill={GREY}>反向延长线</text>
      <rect x="18" y="44" width="500" height="406" fill={INK} opacity="0.07" />
      <rect x="14" y="40" width="500" height="406" fill="#fff" stroke={INK} strokeWidth="2" />
      <line x1="24" x2="504" y1={MY} y2={MY} stroke={INK} strokeWidth="1.5" />
      <text x={GX1 + 10} y={MY + 17} fontSize="11" fill={GREY}>纸上的直线</text>
      {ruler}
      {/* 玻璃板（俯视）：前表面在直线上 */}
      {tiltOn && <rect x={GX0} y={Math.min(MY, MY - plateTop)} width={GX1 - GX0} height={Math.abs(plateTop)} fill={BLUE} fillOpacity="0.1" stroke={BLUE} strokeWidth="1.5" strokeDasharray="5 4" />}
      {tiltOn && <text x={GX0 + 6} y={tilt > 0 ? MY - plateTop - 5 : MY - plateTop + 15} fontSize="11" fill={BLUE}>玻璃板上沿（倾斜 {Math.abs(tilt)}°）</text>}
      <rect x={GX0} y={MY - tB} width={GX1 - GX0} height={tB} fill={glass === 'mirror' ? '#C9D3E3' : '#BFE6FF'} stroke={glass === 'mirror' ? INK : BLUE} strokeWidth="1.5" />
      {glass === 'mirror' && <line x1={GX0} x2={GX1} y1={MY - tB} y2={MY - tB} stroke={INK} strokeWidth="3" />}
      {[GX0, GX1].map((x) => <rect key={x} x={x - 6} y={MY - tB - 5} width="12" height={tB + 10} rx="2" fill="#C98B5A" stroke={INK} strokeWidth="2" />)}
      <text x={GX1 + 10} y={MY - 8} fontSize="12" fontWeight="700" fill={glass === 'mirror' ? INK : BLUE}>{plateName}</text>
    </g>
  );

  const rayLayer = showRays && (
    <g pointerEvents="none">
      {rayList.map((r, i) => (
        <g key={i}>
          <line x1={r.px} y1={MY} x2={img.x} y2={img.y} stroke={VIOLET} strokeWidth="2" strokeDasharray="6 5" />
          <line x1={a.x} y1={a.y} x2={r.px} y2={MY} stroke={ORANGE} strokeWidth="2.5" />
          <line x1={r.px} y1={MY} x2={r.e.x} y2={r.e.y} stroke={ORANGE} strokeWidth="2.5" />
          {midArrow(a.x, a.y, r.px, MY, ORANGE)}
          {midArrow(r.px, MY, r.e.x, r.e.y, ORANGE)}
        </g>
      ))}
      {r0 && arcs && (
        <g>
          <line x1={r0.px} x2={r0.px} y1={MY - 4} y2={MY + 52} stroke={GREY} strokeWidth="1.2" strokeDasharray="2 3" />
          <path d={arcs.a} fill="none" stroke={INK} strokeWidth="1.3" />
          <path d={arcs.e} fill="none" stroke={INK} strokeWidth="1.3" />
          {arcs.wide && <text x={arcs.la.x} y={arcs.la.y} fontSize="13" textAnchor="middle" fontStyle="italic" fontWeight="700">i</text>}
          {arcs.wide && <text x={arcs.le.x} y={arcs.le.y} fontSize="13" textAnchor="middle" fontStyle="italic" fontWeight="700">r</text>}
        </g>
      )}
      {direct === false && rayList.length === 0 && <text x={eye.x} y={eye.y - 30} fontSize="12" textAnchor="middle" fill={RED} fontWeight="700">反射点在玻璃板外</text>}
    </g>
  );

  const rulerLeft = rulerOn && eye.x > a.x; // 刻度尺在 A、B 左边时，字母改到右边/下边，别被尺挡住
  const ghosts = rays && !aligned && (
    <g pointerEvents="none">
      <circle cx={img.x} cy={img.y} r={CR * PX + 12} fill="url(#mirror-glow)" opacity="0.5" />
      <circle cx={img.x} cy={img.y} r={CR * PX} fill="#FFF3D6" fillOpacity="0.45" stroke={VIOLET} strokeWidth="2" strokeDasharray="4 3" />
      {glass === 'thick' && <circle cx={img2.x} cy={img2.y} r={CR * PX} fill="none" stroke={VIOLET} strokeWidth="1.6" strokeDasharray="3 3" opacity="0.6" />}
      {glass === 'thick'
        ? <><text x={img.x + 16} y={img.y + 10} fontSize="13" fontWeight="700" fill={VIOLET}>A′</text><text x={img2.x + 16} y={img2.y - 3} fontSize="13" fontWeight="700" fill={VIOLET} opacity="0.75">A″</text></>
        : <text x={rulerLeft ? img.x + 14 : img.x} y={img.y < 80 ? img.y + 26 : img.y - 15} fontSize="13" textAnchor={rulerLeft ? 'start' : 'middle'} fontWeight="700" fill={VIOLET}>{tiltOn ? `像（在桌面${Ib[2] < 0 ? '下方' : '上方'}）` : 'A′（虚像）'}</text>}
    </g>
  );

  const bLabelLeft = b.x > 160 && !rulerLeft;
  const bObj = screen ? (
    <g className="handle" onPointerDown={grab('b')}>
      <rect x={b.x - 50} y={b.y - 18} width="100" height="36" fill="transparent" />
      <rect x={b.x - 40} y={b.y - 3} width="80" height="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x={b.x - 10} y={b.y + 3} width="20" height="7" fill="#9AA3B5" stroke={INK} strokeWidth="1.5" />
      <text x={b.x - 46} y={b.y + 5} fontSize="13" fontWeight="700" textAnchor="end" fill={INK} pointerEvents="none">光屏</text>
      {screenAt && <text x={b.x} y={b.y - 9} fontSize="12" textAnchor="middle" fontWeight="700" fill={GREEN} pointerEvents="none">在像的位置</text>}
    </g>
  ) : (
    <g className="handle" onPointerDown={grab('b')}>
      <circle cx={b.x} cy={b.y} r="24" fill="transparent" />
      {topCandle(b.x, b.y, rB * PX, false)}
      {alignedGood && <circle cx={b.x} cy={b.y} r="4.5" fill={YELLOW} stroke={ORANGE} strokeWidth="2" opacity="0.8" />}
      {alignedGood && <circle cx={b.x} cy={b.y} r={CR * PX + 14} fill="url(#mirror-glow)" opacity="0.7" />}
      <text x={bLabelLeft ? b.x - 15 : b.x + 15} y={b.y + 5} fontSize="15" fontWeight="900" textAnchor={bLabelLeft ? 'end' : 'start'} fill={BLUE} pointerEvents="none">B</text>
      {coincide && <text x={rulerLeft ? b.x + 14 : b.x} y={b.y > 80 ? b.y - 16 : b.y + 28} fontSize="12" textAnchor={rulerLeft ? 'start' : 'middle'} fontWeight="700" fill={GREEN} pointerEvents="none">与像重合</text>}
      {!touched && <circle cx={b.x} cy={b.y} r="16" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
    </g>
  );

  // ---------- 右上小图：眼睛看到的 ----------
  const plate3: V3[] = [[toX(GX0), 0, 0], [toX(GX1), 0, 0], [toX(GX1), PLATE_H * Math.sin(th), PLATE_H * Math.cos(th)], [toX(GX0), PLATE_H * Math.sin(th), PLATE_H * Math.cos(th)]];
  const platePts = pts(plate3.map((p) => proj(cam, p)));
  const screenPts = pts(([[Bb[0] - 4, Bb[1], 0], [Bb[0] + 4, Bb[1], 0], [Bb[0] + 4, Bb[1], 10], [Bb[0] - 4, Bb[1], 10]] as V3[]).map((p) => proj(cam, p)));
  const dark = light === 'dark';
  const imgOp = glass === 'mirror' ? 0.95 : dark ? 0.85 : 0.42;
  const tableY = VHY + (FOC * EYE_Z) / 60; // 桌子远处的边（约 60 cm 外）
  const flameC = proj(cam, add(add(Ib, mul(axis, BODY)), mul(axis, FLAME / 2)));
  const bTop = proj(cam, [Bb[0], Bb[1], hB]), iTop = proj(cam, add(Ib, mul(axis, BODY + FLAME)));
  const cap: [string, string] = screen
    ? direct ? ['光屏上接不到像（只有一片烛光）', GREEN] : blocked ? ['光屏挡在像前面：看不到像', RED] : screenAt ? ['像好像在光屏上？那是虚像', ORANGE] : ['像在光屏前面（光屏在像后面）', INK]
    : glass === 'mirror' ? ['平面镜不透光：看不到后面的 B', RED]
      : !seeImage ? ['看不到像：视线没经过玻璃板', RED]
        : glass === 'thick' ? ['两个像（重影），B 该对哪一个？', RED]
          : tiltOn ? [`像${Ib[2] < 0 ? '偏低' : '偏高'}而且歪了，B 对不齐`, RED]
            : small ? [baseD < ALIGN ? '像比 B 高一截，对不齐' : 'B 比 A 小', RED]
              : aligned ? ['B 好像被点燃了！', GREEN] : ['B 与像还没重合', INK];
  const eyeView = (
    <g>
      <rect x="524" y="10" width="282" height="160" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="534" y="28" fontSize="12" fontWeight="700">{direct ? '眼睛看到的（直接看光屏）' : `眼睛看到的（透过${glass === 'mirror' ? '平面镜' : '玻璃板'}）`}</text>
      <g clipPath="url(#mirror-view)">
        <rect x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h} fill={dark ? '#2A2933' : '#E9E4D8'} />
        <rect x={VIEW.x} y={tableY} width={VIEW.w} height={VIEW.y + VIEW.h - tableY} fill={dark ? '#46434F' : '#F6F1E6'} />
        {direct ? (
          <g>
            <rect x={VCX - 80} y={VIEW.y + 8} width="160" height={VIEW.h - 16} fill="#fff" stroke={INK} strokeWidth="2" />
            <ellipse cx={VCX - 12} cy={VIEW.y + 52} rx="74" ry="42" fill="url(#mirror-sglow)" />
            <text x={VCX} y={VIEW.y + 58} fontSize="13" textAnchor="middle" fontWeight="700" fill={GREY}>光屏：只被烛光照亮</text>
          </g>
        ) : (
          <g>
            {screen
              ? <polygon points={screenPts} fill="#fff" stroke={INK} strokeWidth="1.5" />
              : <ViewCandle cam={cam} base={Bb} axis={[0, 0, 1]} h={hB} r={rB} flame={false} wax={dark ? '#E2D2B0' : '#FFF6E0'} />}
            {glass === 'mirror'
              ? <polygon points={platePts} fill="url(#mirror-silver)" stroke={INK} strokeWidth="1.5" />
              : <polygon points={platePts} fill="#BFE6FF" fillOpacity={dark ? 0.12 : 0.24} stroke={BLUE} strokeOpacity="0.6" strokeWidth="1.5" />}
            <g clipPath="url(#mirror-glass)">
              {alignedGood && <circle cx={flameC.x} cy={flameC.y} r={(FOC * 2.6) / flameC.d} fill="url(#mirror-glow)" />}
              {!blocked && <ViewCandle cam={cam} base={Ib} axis={axis} h={BODY} r={CR} flame wax="#FFE9C2" opacity={imgOp} />}
              {!blocked && glass === 'thick' && <ViewCandle cam={cam} base={Ib2} axis={axis} h={BODY} r={CR} flame wax="#FFE9C2" opacity={imgOp * 0.55} />}
            </g>
            {!screen && !aligned && glass !== 'mirror' && <text x={bTop.x - 6} y={bTop.y - 4} fontSize="11" fontWeight="700" textAnchor="end" fill={BLUE} stroke="#fff" strokeWidth="3" style={{ paintOrder: 'stroke' }}>B</text>}
            {seeImage && !aligned && !blocked && <text x={iTop.x + 7} y={iTop.y + 2} fontSize="11" fontWeight="700" fill={VIOLET} stroke="#fff" strokeWidth="3" style={{ paintOrder: 'stroke' }}>像</text>}
          </g>
        )}
      </g>
      <rect x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h} fill="none" stroke={INK} strokeWidth="1.5" />
      <text x="534" y="163" fontSize="12" fontWeight="700" fill={cap[1]}>{cap[0]}</text>
      {!screen && seeImage && <text x="796" y="163" fontSize="12" textAnchor="end" fill={GREY}>视角约 {f1(view)}°</text>}
    </g>
  );

  // ---------- 中间：测量卡（玻璃板倾斜时换成侧视图） ----------
  const statusOk = glass === 'mirror' ? false : screen ? screenAt : coincide;
  const statusText = glass === 'mirror' ? '看不到后面的 B'
    : glass === 'thick' ? `离 A′ ${f1(d1)} · 离 A″ ${f1(d2)} cm`
      : screen ? (screenAt ? '光屏在像的位置' : `与像差 ${f1(dScreen)} cm`)
        : coincide ? '与像完全重合 ✓' : `与像差 ${f1(dB)} cm`;
  const modeText = glass === 'mirror' ? '错误做法：用平面镜代替玻璃板'
    : glass === 'thick' ? `错误做法：厚玻璃板 ${fmt(THICK * 10)} mm，两个像相距约 ${f1(shift)} cm`
      : small ? '错误做法：B 比 A 小' : `薄玻璃板 · 竖直放置 · 环境${dark ? '较暗' : '较亮'}`;
  const hud = (
    <g transform="translate(524 178)">
      <rect width="282" height="94" rx="6" fill={INK} />
      <text x="12" y="22" fontSize="13" fill="#fff">物距 u <tspan fontFamily="var(--num)" fontSize="17" fontWeight="700" fill={YELLOW}>{f1(u)} cm</tspan><tspan fontSize="12" opacity="0.7">（A 到玻璃板）</tspan></text>
      <text x="12" y="45" fontSize="13" fill="#fff">{screen ? '光屏' : 'B '}到玻璃板 <tspan fontFamily="var(--num)" fontSize="17" fontWeight="700" fill="#9DB8FF">{f1(vB)} cm</tspan></text>
      <text x="270" y="45" fontSize="12" textAnchor="end" fontWeight="700" fill={statusOk ? '#7FE0B5' : '#FF8A80'}>{statusText}</text>
      <text x="12" y="67" fontSize="12" fill="#fff" opacity="0.8">像到眼睛 {f1(dEye)} cm（这不是像距）</text>
      <text x="12" y="86" fontSize="12" fill={YELLOW}>{modeText}</text>
    </g>
  );
  const side = (() => {
    const k = 4.2, ox = 680, oy = 240;
    const P = (yy: number, z: number) => ({ x: ox + yy * k, y: oy - z * k });
    const aY = axis[1], aZ = axis[2], top = add(Ib, mul(axis, BODY));
    const body = [P(Ib[1] - aZ * CR, Ib[2] + aY * CR), P(Ib[1] + aZ * CR, Ib[2] - aY * CR), P(top[1] + aZ * CR, top[2] - aY * CR), P(top[1] - aZ * CR, top[2] + aY * CR)];
    const fc = P(top[1] + aY * FLAME * 0.5, top[2] + aZ * FLAME * 0.5);
    const gt = P(10 * Math.sin(th), 10 * Math.cos(th));
    const bx = P(Bb[1], 0).x, above = Ib[2] > 0;
    const right = Math.max(top[1], Ib[1]);
    return (
      <g>
        <rect x="524" y="178" width="282" height="94" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="534" y="195" fontSize="12" fontWeight="700">侧视图</text>
        <rect x="532" y={oy} width="266" height="26" fill="#EFEBE2" />
        <line x1="532" x2="798" y1={oy} y2={oy} stroke={INK} strokeWidth="2" />
        <text x="534" y={oy - 5} fontSize="11" fill={GREY}>桌面</text>
        <line x1={ox} y1={oy} x2={gt.x} y2={gt.y} stroke={BLUE} strokeWidth="4" strokeOpacity="0.55" strokeLinecap="round" />
        <text x={gt.x} y={gt.y - 4} fontSize="11" textAnchor="middle" fill={BLUE} fontWeight="700">玻璃板</text>
        <rect x={P(-u - CR, 0).x} y={oy - BODY * k} width={2 * CR * k} height={BODY * k} fill="#FFF3D6" stroke={INK} strokeWidth="1.5" />
        <ellipse cx={P(-u, 0).x} cy={oy - (BODY + 1) * k} rx={0.5 * k} ry={1.1 * k} fill={ORANGE} stroke={INK} strokeWidth="1" />
        <text x={P(-u - CR, 0).x - 4} y={oy - 6} fontSize="12" fontWeight="700" textAnchor="end" fill={ORANGE}>A</text>
        <rect x={bx - rB * k} y={oy - hB * k} width={2 * rB * k} height={hB * k} fill="#FFF6E0" stroke={INK} strokeWidth="1.5" />
        <text x={bx} y={above ? oy + 13 : oy - hB * k - 4} fontSize="12" fontWeight="700" textAnchor="middle" fill={BLUE}>B</text>
        <polygon points={pts(body)} fill="#FFE9C2" fillOpacity="0.6" stroke={VIOLET} strokeWidth="1.5" strokeDasharray="3 2" />
        <ellipse cx={fc.x} cy={fc.y} rx={0.5 * k} ry={1.1 * k} fill={ORANGE} opacity="0.6" transform={`rotate(${((Math.atan2(aY, aZ) * 180) / Math.PI).toFixed(1)} ${fc.x.toFixed(1)} ${fc.y.toFixed(1)})`} />
        <text x={P(right, 0).x + 7} y={oy - ((Ib[2] + top[2]) / 2) * k + 4} fontSize="12" fontWeight="700" fill={VIOLET}>A′</text>
        <text x="534" y="266" fontSize="12" fontWeight="700" fill={RED}>像比桌面{Ib[2] < 0 ? '低' : '高'} {f1(Math.abs(Ib[2]))} cm</text>
      </g>
    );
  })();

  // ---------- 右下：记录表 ----------
  const TB = { x: 524, y: 280 };
  const cols = [10, 32, 80, 128, 196, 250];
  const rows = log.slice(-5);
  const maxErr = good.length ? Math.max(...good.map((r) => Math.abs(r.v - r.u))) : 0;
  const table = (
    <g transform={`translate(${TB.x} ${TB.y})`}>
      <rect width="282" height="170" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="17" fontSize="12" fontWeight="700">实验记录（单位：cm）</text>
      <text x="272" y="17" fontSize="12" textAnchor="end" fill={GREY}>有效 {good.length} 组 · {nPos} 个位置</text>
      {['次', '物距 u', '像距 v', '连线与镜面', 'B 与像', '判定'].map((h, i) => <text key={h} x={cols[i]} y="36" fontSize="12" fill={GREY}>{h}</text>)}
      <line x1="8" x2="274" y1="42" y2="42" stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <text x="10" y="62" fontSize="12" fill={GREY}>B 与像重合后，点「记下位置并测量」</text>}
      {rows.map((r, i) => (
        <g key={r.n} fontSize="12" opacity={r.ok ? 1 : 0.6}>
          {[String(r.n), f1(r.u), f1(r.v)].map((c, j) => <text key={j} x={cols[j]} y={58 + i * 18} fontFamily="var(--num)" fontSize="13" fontWeight="700">{c}</text>)}
          <text x={cols[3]} y={58 + i * 18}>{r.ang >= 89 ? '垂直' : `${r.ang}°`}</text>
          <text x={cols[4]} y={58 + i * 18} fill={r.fit ? GREEN : RED}>{r.fit ? '重合' : '对不齐'}</text>
          <text x={cols[5]} y={58 + i * 18} fontWeight="700" fill={r.ok ? GREEN : RED}>{r.ok ? '有效' : '无效'}</text>
        </g>
      ))}
      <text x="10" y="150" fontSize="12" fill={GREY}>{good.length ? `像距与物距最多相差 ${f1(maxErr)} cm${nPos < 3 ? `，还要 ${3 - nPos} 个不同物距` : ''}` : '要在 3 个不同位置各测一次'}</text>
      {tasks[1].done && <text x="10" y="165" fontSize="12" fontWeight="700" fill={GREEN}>结论：像距 = 物距，像与物等大{tasks[2].done ? '，是虚像' : ''}</text>}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="探究平面镜成像的特点：用玻璃板和两支相同的蜡烛找像">
      <defs>
        <radialGradient id="mirror-glow"><stop offset="0" stopColor={YELLOW} stopOpacity="0.85" /><stop offset="1" stopColor={YELLOW} stopOpacity="0" /></radialGradient>
        <radialGradient id="mirror-sglow"><stop offset="0" stopColor="#FFE3A0" stopOpacity="0.95" /><stop offset="1" stopColor="#FFE3A0" stopOpacity="0" /></radialGradient>
        <linearGradient id="mirror-silver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#EEF2F8" /><stop offset="0.5" stopColor="#B7C1D2" /><stop offset="1" stopColor="#DDE4EE" /></linearGradient>
        <clipPath id="mirror-view"><rect x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h} /></clipPath>
        <clipPath id="mirror-glass"><polygon points={platePts} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {paper}
      {direct && [-30, 0, 30].map((d) => <line key={d} x1={a.x} y1={a.y} x2={b.x + d} y2={b.y + 3} stroke={YELLOW} strokeWidth="3" opacity="0.55" pointerEvents="none" />)}
      {rayLayer}
      {ghosts}
      {/* 记录过的位置：铅笔标记和连线（画在像的标记上面，免得被盖住） */}
      {marks.map((r) => (
        <g key={r.n} pointerEvents="none">
          <line x1={r.a.x} y1={r.a.y} x2={r.b.x} y2={r.b.y} stroke={GREY} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" />
          {([['A', r.a], ['B', r.b]] as [string, Pt][]).map(([t, p]) => (
            <g key={t}>
              <rect x={p.x - 11} y={p.y - 8} width="22" height="16" rx="4" fill="#fff" stroke={GREY} strokeWidth="1.5" />
              <text x={p.x} y={p.y + 4} fontSize="11" textAnchor="middle" fontWeight="700" fill={GREY}>{t}{r.n}</text>
            </g>
          ))}
        </g>
      ))}
      {bObj}
      <g className="handle" onPointerDown={grab('a')}>
        <circle cx={a.x} cy={a.y} r="24" fill="transparent" />
        {topCandle(a.x, a.y, CR * PX, true)}
        {rulerLeft
          ? <text x={a.x} y={a.y + 28} fontSize="15" fontWeight="900" textAnchor="middle" fill={ORANGE} pointerEvents="none">A</text>
          : <text x={a.x - 15} y={a.y + 5} fontSize="15" fontWeight="900" textAnchor="end" fill={ORANGE} pointerEvents="none">A</text>}
      </g>
      <g className="handle" onPointerDown={grab('eye')} opacity={direct ? 0.35 : 1}>
        <circle cx={eye.x} cy={eye.y} r="26" fill="transparent" />
        {eyeIcon(eye.x, eye.y, (Math.atan2(img.x - eye.x, eye.y - img.y) * 180) / Math.PI)}
        <text x={eye.x} y={eye.y + 26} fontSize="12" textAnchor="middle" fill={GREY} pointerEvents="none">眼睛</text>
        {!touched && <circle cx={eye.x} cy={eye.y} r="20" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      </g>
      {de && (
        <g pointerEvents="none">
          <line x1={de.x} y1={de.y} x2={b.x + (de.x > b.x ? 40 : -40)} y2={b.y} stroke={GREY} strokeWidth="1.5" strokeDasharray="4 3" />
          {eyeIcon(de.x, de.y, de.rot)}
          <text x={de.x} y={de.y - 22} fontSize="12" textAnchor="middle" fontWeight="700" fill={INK}>直接看光屏</text>
        </g>
      )}
      {eyeView}
      {tiltOn ? side : hud}
      {table}
    </svg>
  );

  return (
    <ItemShell
      id="mirror"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <button type="button" className="btn sm sun" onClick={record}>记下位置并测量</button>
          <button type="button" className={`btn sm ${rays ? 'is-on' : ''}`} onClick={() => { sfx.tap(); setRays((r) => !r); }}>{rays ? '隐藏光路' : '显示光路'}</button>
          <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
          {log.length > 0 && <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setLog([]); setNote(null); }}>清空记录</button>}
          <Seg value={glass} onChange={changeGlass} options={[['thin', '薄玻璃板'], ['tilt', '没竖直放'], ['thick', '厚玻璃板'], ['mirror', '用平面镜']]} />
          <Seg value={behind} onChange={changeBehind} options={[['same', 'B 与 A 相同'], ['small', 'B 比 A 小'], ['screen', '换成光屏']]} />
          {screen && <Seg value={obs} onChange={(v) => { setObs(v); setNote(null); }} options={[['glass', '透过玻璃板看'], ['direct', '直接看光屏']]} />}
          <Seg value={light} onChange={changeLight} options={[['bright', '环境亮'], ['dark', '环境暗']]} />
          {glass === 'tilt' && (
            <Slider label="玻璃板上沿倾斜" value={tilt} min={-8} max={8} step={2} unit="°"
              format={(v) => (v > 0 ? `向 B 侧 ${v}` : v < 0 ? `向 A 侧 ${-v}` : '竖直 0')} onChange={(v) => { setTilt(v); setNote(null); }} color="var(--cobalt)" />
          )}
        </>
      }
      readout={
        <Readout items={[
          ['物距 u', `${f1(u)} cm`],
          [screen ? '光屏到玻璃板' : 'B 到玻璃板', `${f1(vB)} cm`],
          ['B 与像', glass === 'mirror' ? '看不到 B' : glass === 'thick' ? `离 A′ ${f1(d1)} cm` : screen ? (screenAt ? '光屏在像处' : `差 ${f1(dScreen)} cm`) : coincide ? '完全重合' : `差 ${f1(dB)} cm`],
          ['A 高 / B 高', `${f1(BODY)} / ${f1(hB)} cm`],
        ]} />
      }
      side={
        <Problem
          q="身高 1.6 m 的人站在竖直放置的平面镜前 1.5 m 处。（1）他的像到他本人的距离是多少？（2）他向镜子走近 0.5 m 后，像到镜面的距离是多少？（3）这时像高是多少？"
          fields={[{ label: '（1）像到人', answer: 3, unit: 'm' }, { label: '（2）像到镜面', answer: 1, unit: 'm' }, { label: '（3）像高', answer: 1.6, unit: 'm' }]}
          hint="像距等于物距；像到人的距离 = 物距 + 像距；像与物等大，与人离镜子多远无关。"
          solution={<p>（1）像距 = 物距 = 1.5 m，像到人的距离 = 1.5 m + 1.5 m = 3 m。（2）走近 0.5 m 后物距 = 1.5 m − 0.5 m = 1 m，像距也是 1 m。（3）像与人等大，仍是 1.6 m：走近镜子像并不会变大，只是离眼睛近了，看上去视角变大。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
