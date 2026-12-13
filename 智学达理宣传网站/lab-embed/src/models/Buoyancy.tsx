import { useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { Mood } from '../components/Mascot';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, G = 10, INK = '#15141A';
const PX = 7; // 每厘米 7 像素
const SPOUT = 300; // 溢水口的高度（水面加满时的位置）
const CUP = { l: 160, r: 300, rim: 285, floor: 412 }; // 溢水杯内壁：宽 20 cm，溢水口以下深 16 cm
const AREA = 300; // 杯子横截面积 20 cm × 15 cm
const DEPTH = 16; // 溢水口到杯底 16 cm
const BX = 230, BW = 70; // 物块是 10 cm 的正方体（中心在 x = 230）：底面 100 cm²，体积 1000 cm³
const STR = 60; // 细线长度（像素）
const BUCKET = { l: 324, r: 396, t: 388, b: 452 }; // 接溢出水的小桶
const BUCKET_G = 1, BUCKET_AREA = 150; // 空桶重 1 N；横截面积 150 cm²，1000 cm³ 的水高 6.7 cm
const SHORT = 600; // 「没加满」时杯里少 600 cm³ 的水（水面比溢水口低 2 cm）
const CH = { l: 492, r: 800, t: 54, b: 212 }; // F-h 图的坐标轴
const RX = 440; // 右栏的左边
const KP = 2.6; // 力的箭头：每牛顿 2.6 像素
const SLOW = 0.3, DRAG = 8, PUSH = 40, FLOW = 700; // 剪断后的运动慢放 0.3 倍；水的阻力 N·s/m；针下压 cm/s；溢水口出水 cm³/s
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', RED = '#E2392B', VIOLET = '#7B5CFF', YELLOW = '#FFD43B';
const halo = { paintOrder: 'stroke', stroke: '#fff', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const r1 = (v: number) => Math.round(v * 10) / 10; // 估读到 0.1 N
const fN = (v: number) => v.toFixed(1);

const MATERIALS = {
  al: { name: '铝块', rho: 2.7, color: '#B9C2D3' },
  plastic: { name: '塑料块', rho: 1.2, color: '#9FD8B4' },
  wax: { name: '蜡块', rho: 0.9, color: '#FFE7A3' },
  wood: { name: '木块', rho: 0.6, color: '#E3A869' },
};
const LIQUIDS = {
  water: { name: '水', rho: 1.0, color: '#BFE6FF' },
  salt: { name: '盐水', rho: 1.2, color: '#C9EFE0' },
  alcohol: { name: '酒精', rho: 0.8, color: '#FFF3C4' },
};
type Mat = keyof typeof MATERIALS;
type Liq = keyof typeof LIQUIDS;
const matOptions = Object.entries(MATERIALS).map(([k, v]) => [k, v.name] as [Mat, string]);
const liqOptions = Object.entries(LIQUIDS).map(([k, v]) => [k, v.name] as [Liq, string]);

/**
 * 水面位置。b：物块底面在溢水口以下多少厘米；short：杯里比加满时少的水（cm³）。
 * 返回水面在溢水口以下 L 厘米、物块浸入 s 厘米。溢出过的水不会回来，
 * 所以把物块往上提以后，水面会低于溢水口。
 */
function levelFor(b: number, short: number) {
  let L = 0, s = clamp(b, 0, 10);
  if (100 * s >= short) return { L: 0, s };
  for (let i = 0; i < 40; i++) {
    s = clamp(b - L, 0, 10);
    L = Math.max(0, (short - 100 * s) / AREA);
  }
  return { L, s: clamp(b - L, 0, 10) };
}

type Pose = { b: number; L: number; s: number; spilled: number; Fb: number; Ft: number; Fp: number; slack: boolean };
/**
 * 物块挂在测力计上（或被针压住）时的状态。hand：手的位置；missing：没加满时缺的水；press：用针压住。
 * 浮力超过重力时细线会松：物块漂在水面上（除非被针按住）。
 */
function poseOf(mat: Mat, liq: Liq, hand: number, missing: number, spilled: number, press: boolean): Pose {
  const ro = MATERIALS[mat].rho, rl = LIQUIDS[liq].rho, G0 = G * ro;
  const b0 = Math.min(hand, DEPTH);
  let { L, s } = levelFor(b0, missing + spilled);
  let b = b0, Fp = 0, slack = false;
  if (press) {
    Fp = Math.max(0, rl * s - G0);
    slack = Fp > 0;
  } else if (ro < rl && s > G0 / rl + 1e-9) {
    s = G0 / rl;
    L = Math.max(0, (missing + spilled - 100 * s) / AREA);
    b = L + s;
    slack = true;
  }
  const Fb = rl * s; // ρ液·g·V排：ρ（g/cm³）× 浸入深度（cm）× 100 cm² × 0.01
  return { b, L, s, spilled: Math.max(spilled, 100 * s - missing), Fb, Ft: slack ? 0 : Math.max(0, G0 - Fb), Fp, slack };
}

/** 细线剪断（或刚松开针）后，物块在深度 b 处受到的浮力。 */
function freeOf(mat: Mat, liq: Liq, b: number, missing: number, spilled: number) {
  const { L, s } = levelFor(b, missing + spilled);
  return { L, s, Fb: LIQUIDS[liq].rho * s, spilled: Math.max(spilled, 100 * s - missing) };
}

type Rec = { mat: Mat; liq: Liq; h: number; s: number; show: number; buoy: number; tag: string };
type Weighed = { empty: number | null; full: number | null; Fb: number | null; why: string };
type Sim = {
  mode: 'hang' | 'free'; b: number; v: number; rest: boolean;
  spilled: number; bucket: number; flow: boolean; rd: { x: number; v: number };
};
const fresh = (x: number): Sim => ({ mode: 'hang', b: -4, v: 0, rest: true, spilled: 0, bucket: 0, flow: false, rd: { x, v: 0 } });

/** 竖直的力箭头：len > 0 向下，len < 0 向上；箭头头部随长度缩放。 */
function VArrow({ x, y, len, color }: { x: number; y: number; len: number; color: string }) {
  const a = Math.abs(len);
  if (a < 3) return null;
  const hl = Math.min(13, a * 0.6), hw = hl * 0.6, d = len > 0 ? 1 : -1;
  const tip = y + len, base = tip - d * hl;
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={base + d * 1.5} stroke={color} strokeWidth="4.5" />
      <path d={`M${x} ${tip}L${x - hw} ${base}L${x + hw} ${base}z`} fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

/** 竖直的弹簧测力计：零刻度在上，指针随拉力向下移动（每牛 2.5 像素）。 */
function Scale({ cx, top, hgt, max, value, pill }: { cx: number; top: number; hgt: number; max: number; value: number; pill: boolean }) {
  const PN = 2.5, y0 = top + 9, big = max > 15 ? 10 : 5;
  const py = y0 + clamp(value, 0, max) * PN;
  return (
    <g>
      <circle cx={cx} cy={top - 5} r="5" fill="none" stroke={INK} strokeWidth="2.5" />
      <path d={`M${cx} ${top + hgt}v3a4 4 0 1 1 -5 3`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinecap="round" />
      <rect x={cx - 22} y={top} width="44" height={hgt} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <rect x={cx - 16} y={top + 4} width="32" height={hgt - 8} fill="#F4F1EA" stroke={INK} strokeWidth="1.2" />
      {Array.from({ length: max + 1 }, (_, i) => (
        <line key={i} x1={cx - 16} x2={cx - 16 + (i % big === 0 ? 12 : i % 5 === 0 ? 8 : 5)} y1={y0 + i * PN} y2={y0 + i * PN} stroke={INK} strokeWidth={i % big === 0 ? 1.5 : 1} />
      ))}
      {Array.from({ length: max / big + 1 }, (_, i) => (
        <text key={i} x={cx + 3} y={y0 + i * big * PN + 4} fontSize="11" fontFamily="var(--num)" fontWeight="700">{i * big}</text>
      ))}
      <line x1={cx - 16} x2={cx + 16} y1={py} y2={py} stroke={RED} strokeWidth="1.5" />
      <path d={`M${cx - 21} ${py - 4.5}L${cx - 13.5} ${py}L${cx - 21} ${py + 4.5}z`} fill={RED} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      {pill && (
        <g>
          <rect x={cx + 27} y={py - 10} width="50" height="20" rx="4" fill="#fff" stroke={INK} strokeWidth="2" />
          <text x={cx + 52} y={py + 4.5} fontSize="13" textAnchor="middle" fontFamily="var(--num)" fontWeight="700" fill={RED}>{fN(value)} N</text>
        </g>
      )}
    </g>
  );
}

export default function Buoyancy() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>(fresh(27));
  const [, force] = useState(0);
  const [mat, setMat] = useState<Mat>('al');
  const [liq, setLiq] = useState<Liq>('water');
  const [short, setShort] = useState(false); // 溢水杯没加满
  const [hand, setHand] = useState(-4); // 手（测力计）的位置：物块底面在溢水口以下多少厘米
  const [cut, setCut] = useState(false);
  const [press, setPress] = useState(false); // 用针压住物块
  const [act, setAct] = useState(false);
  const [touched, setTouched] = useState(false);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [weighed, setWeighed] = useState<Weighed>({ empty: null, full: null, Fb: null, why: '' });
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const { tasks, complete } = useTasks('buoyancy', [
    '把物块慢慢浸入液体：记下「浸入一部分」和「刚好浸没」两组示数',
    '浸没后继续下放再记一组（示数不变）；换一种液体浸没再记一组',
    '先称空桶，再称装了溢出水的小桶，验证 F浮 = G排',
    '算出练一练里的答案',
  ]);

  const cfg = useRef({ mat, liq, short, hand, cut, press });
  cfg.current = { mat, liq, short, hand, cut, press };

  useRaf(act, (dt) => {
    const c = cfg.current, s = sim.current;
    const ro = MATERIALS[c.mat].rho, G0 = G * ro;
    const missing = c.short ? SHORT : 0;
    const bh = Math.min(c.hand, DEPTH);
    let target = 0; // 测力计指针该指的数
    if (s.mode === 'free') {
      const held = c.press && freeOf(c.mat, c.liq, bh, missing, s.spilled).Fb >= G0 - 1e-9;
      if (held) {
        // 针压得住（浮力不小于重力）：把物块按到针的位置
        if (s.b < bh) s.b = Math.min(bh, s.b + PUSH * dt);
        s.v = 0;
        s.rest = s.b >= bh - 1e-6;
        s.spilled = freeOf(c.mat, c.liq, s.b, missing, s.spilled).spilled;
      } else {
        // 只受重力、浮力和水的阻力：ρ物 > ρ液 下沉，ρ物 < ρ液 上浮，ρ物 = ρ液 悬浮
        const n = Math.max(1, Math.ceil((dt * SLOW) / 0.002)), h = (dt * SLOW) / n;
        let thud = false;
        for (let i = 0; i < n; i++) {
          const f = freeOf(c.mat, c.liq, s.b, missing, s.spilled);
          s.spilled = f.spilled;
          s.v += ((f.Fb - G0 - DRAG * (s.v / 100)) / ro) * 100 * h;
          s.b += s.v * h;
          if (s.b >= DEPTH) { if (s.v > 4) thud = true; s.b = DEPTH; s.v = 0; }
          if (s.b < -6) { s.b = -6; s.v = 0; }
          if (!c.cut && s.b > bh + 1e-6) { s.mode = 'hang'; s.rest = true; s.v = 0; break; } // 细线绷紧了
          if ((Math.abs(f.Fb - G0) < 0.02 && Math.abs(s.v) < 0.3) || (s.b >= DEPTH - 1e-6 && f.Fb < G0)) { s.rest = true; s.v = 0; break; }
        }
        if (thud) sfx.thud();
        // 细线还连着（刚松开针）：物块停稳在漂浮位置后回到悬挂状态
        if (s.mode === 'free' && s.rest && !c.cut && Math.abs(poseOf(c.mat, c.liq, c.hand, missing, s.spilled, false).b - s.b) < 0.02) s.mode = 'hang';
      }
    } else {
      const p = poseOf(c.mat, c.liq, c.hand, missing, s.spilled, c.press);
      s.spilled = p.spilled;
      target = p.Ft;
    }
    for (let i = 0; i < 2; i++) {
      s.rd.v += (120 * (target - s.rd.x) - 16 * s.rd.v) * (dt / 2);
      s.rd.x += s.rd.v * (dt / 2);
    }
    const settled = Math.abs(target - s.rd.x) < 0.02 && Math.abs(s.rd.v) < 0.05;
    if (settled) { s.rd.x = target; s.rd.v = 0; }
    // 溢出的水要流一会儿才到小桶
    const flowing = s.bucket < s.spilled - 0.5;
    s.bucket = flowing ? Math.min(s.spilled, s.bucket + FLOW * dt) : s.spilled;
    if (flowing && !s.flow) sfx.pour(0.6);
    if (!flowing && s.flow) sfx.drip();
    s.flow = flowing;
    if (settled && !flowing && !(s.mode === 'free' && !s.rest)) setAct(false);
    force((k) => k + 1);
  });

  // ---------- 当前状态（全部由模型算出） ----------
  const block = MATERIALS[mat], liquid = LIQUIDS[liq];
  const ro = block.rho, rl = liquid.rho, G0 = G * ro;
  const missing = short ? SHORT : 0;
  const s = sim.current;
  const hang = poseOf(mat, liq, hand, missing, s.spilled, press);
  const free = s.mode === 'free';
  const b = free ? s.b : hang.b;
  const fr = freeOf(mat, liq, b, missing, s.spilled);
  const L = fr.L, sub = fr.s, Fb = fr.Fb, Vp = 100 * sub; // L：水面比溢水口低多少 cm；sub：浸入深度
  const Ft = free ? 0 : hang.Ft; // 细线拉力 = 测力计示数
  const Fp = free ? 0 : hang.Fp; // 针的压力
  const onFloor = free && s.rest && b >= DEPTH - 1e-6 && G0 > Fb; // 沉底：杯底有支持力
  const N = onFloor ? G0 - Fb : 0;
  const show = Math.max(0, s.rd.x); // 测力计指针现在的读数
  const bucketN = BUCKET_G + rl * s.bucket * 0.01; // 小桶和水的总重
  const floats = ro < rl; // 物块比液体轻：会漂浮
  const moving = free && !s.rest;
  const stateText = free ? (moving ? (Fb < G0 ? '下沉中' : '上浮中') : onFloor ? '沉底' : ro === rl ? '悬浮' : '漂浮')
    : hang.slack ? (press ? '针压住' : '线松漂浮') : sub <= 0 ? '未浸入' : sub < 10 - 1e-9 ? '部分浸入' : '已浸没';

  // ---------- 操作 ----------
  const reset = () => {
    sim.current = fresh(G0);
    setHand(-4);
    setCut(false);
    setPress(false);
    setWeighed({ empty: null, full: null, Fb: null, why: '' });
    setNote(null);
    setAct(true);
  };
  const moveHand = (v: number) => {
    const nh = Math.round(clamp(v, -4, DEPTH) * 2) / 2;
    if (nh === hand) return;
    const sm = sim.current;
    if (sm.mode === 'hang') {
      const p = poseOf(mat, liq, nh, missing, sm.spilled, press);
      if (p.s > 0 && sub <= 0) sfx.splash();
      sm.spilled = p.spilled;
    }
    sfx.tick((nh + 4) / 20);
    setHand(nh);
    setNote(null);
    setTouched(true);
    setAct(true);
  };
  const grab = (e: RPointerEvent, refY: number) => {
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const off = hand - (p0.y - refY) / PX;
    startDrag(e, (ev) => moveHand((svgPoint(svg.current, ev.clientX, ev.clientY).y - refY) / PX + off));
  };
  const changeMat = (m: Mat) => {
    if (m === mat) return;
    sfx.tap();
    const sm = sim.current;
    sm.mode = 'hang'; sm.v = 0; sm.rest = true;
    setMat(m);
    setCut(false);
    setPress(false);
    setNote(null);
    setAct(true);
  };
  const changeLiq = (q: Liq) => {
    if (q === liq) return;
    sfx.tap();
    setLiq(q);
    reset(); // 换一杯液体：物块提出来、小桶倒空、重新加满
  };
  const changeShort = (v: boolean) => {
    if (v === short) return;
    sfx.tap();
    sfx.pour(0.4);
    setShort(v);
    if (sim.current.mode === 'hang') sim.current.spilled = poseOf(mat, liq, hand, v ? SHORT : 0, sim.current.spilled, press).spilled;
    setNote(v
      ? { text: <>故意<b>没加满</b>：水面比溢水口低 2 cm，杯里少了 600 cm³ 的水。这时把物块放进去，溢出来的水会<b>少于 V排</b>，称出来的 G排 会比 F浮 小。</>, mood: 'oops' }
      : { text: <>水加到和溢水口齐平了。物块挤走多少水，就溢出多少水。</>, mood: 'happy' });
    setAct(true);
  };
  const checkTasks = (all: Rec[]) => {
    const full = (r: Rec) => r.s >= 10 - 1e-9;
    const mine = all.filter((r) => r.mat === mat && r.liq === liq);
    if (mine.some((r) => r.s > 0 && !full(r)) && mine.some(full)) complete(0);
    const deep = mine.filter(full);
    if (deep.some((a) => deep.some((c) => Math.abs(a.h - c.h) >= 2)) && all.some((r) => r.mat === mat && r.liq !== liq && full(r))) complete(1);
  };
  const record = () => {
    if (free) {
      sfx.fail();
      setNote({ text: <>物块正在自由运动（细线已剪断，或刚松开针），这时读不出示数。点「接回细线」把物块挂回去再记录。</>, mood: 'oops' });
      return;
    }
    const target = hang.Ft;
    if (Math.abs(s.rd.x - target) > 0.05 || Math.abs(s.rd.v) > 0.1) {
      sfx.fail();
      setNote({ text: <>指针还在摆动：现在指着 {fN(show)} N，停下来是 {fN(target)} N。<b>等指针停稳再记录</b>，否则读数不准。</>, mood: 'oops' });
      return;
    }
    const h = Math.max(0, Math.min(hand, DEPTH));
    const tag = short ? '没加满' : Fp > 0 ? '针压' : L > 0.05 ? '水面低' : '';
    const rec: Rec = { mat, liq, h, s: sub, show: r1(target), buoy: r1(Fb), tag };
    const all = [...recs, rec];
    setRecs(all);
    sfx.tap();
    checkTasks(all);
    const prev = [...recs].reverse().find((r) => r.mat === mat && r.liq === liq && r.s >= 10 - 1e-9 && Math.abs(r.h - h) >= 2);
    const other = [...recs].reverse().find((r) => r.mat === mat && r.liq !== liq && r.s >= 10 - 1e-9);
    const head = <>记下了：h = {fmt(h, 1)} cm，浸入 {fmt(sub, 1)} cm，V排 = {fmt(Vp, 0)} cm³，F示 = {fN(rec.show)} N，F浮 = {fN(rec.buoy)} N。{tag && `（${tag}）`}</>;
    if (sub >= 10 - 1e-9 && prev) {
      sfx.ding();
      setNote({ text: <>{head}上一组浸没时 h = {fmt(prev.h, 1)} cm，示数也是 {fN(prev.show)} N：<b>浸没后浮力与深度无关</b>。</>, mood: 'wow' });
    } else if (sub >= 10 - 1e-9 && other) {
      sfx.ding();
      setNote({ text: <>{head}同样浸没，在{LIQUIDS[other.liq].name}里 F浮 = {fN(other.buoy)} N：<b>液体密度越大，浮力越大</b>。</>, mood: 'wow' });
    } else {
      setNote({ text: <>{head}{sub >= 10 - 1e-9 ? '再往下放一点，记一组看看示数变不变。' : '继续往下放，看示数怎么变。'}</>, mood: 'happy' });
    }
  };
  const weighEmpty = () => {
    sfx.tap();
    if (s.bucket > 0.5) {
      sfx.fail();
      setNote({ text: <>小桶里已经有 {fmt(s.bucket, 0)} cm³ 的水，这时称出来的不是空桶。点「还原」把小桶倒空、物块提出来，重新先称空桶。</>, mood: 'oops' });
      return;
    }
    setWeighed({ empty: BUCKET_G, full: null, Fb: null, why: '' });
    setNote({ text: <>空小桶重 G桶 = {BUCKET_G} N，记下了。接着把物块浸入{liquid.name}，等溢出的水全部流进小桶，再点「称小桶」。</>, mood: 'happy' });
  };
  const weighFull = () => {
    if (s.bucket < s.spilled - 0.5) {
      sfx.fail();
      setNote({ text: <>水还在往小桶里流（已流进 {fmt(s.bucket, 0)} cm³，溢出 {fmt(s.spilled, 0)} cm³）。等水流完再称。</>, mood: 'oops' });
      return;
    }
    if (free) {
      sfx.fail();
      setNote({ text: <>物块已经离开测力计了。把细线接回去，再称小桶。</>, mood: 'oops' });
      return;
    }
    if (sub <= 0) {
      sfx.fail();
      setNote({ text: <>物块现在不在液体里，F浮 = 0，没法比较。把物块浸入液体后再称小桶。</>, mood: 'oops' });
      return;
    }
    if (Math.abs(s.rd.x - hang.Ft) > 0.05 || Math.abs(s.rd.v) > 0.1) {
      sfx.fail();
      setNote({ text: <>测力计的指针还没停稳（现在 {fN(show)} N），等它稳定再称小桶。</>, mood: 'oops' });
      return;
    }
    const total = r1(bucketN);
    if (weighed.empty === null) {
      sfx.fail();
      setWeighed({ empty: null, full: total, Fb: r1(Fb), why: '还没称空桶' });
      setNote({ text: <>小桶和水一共 {fN(total)} N，但<b>还没称空桶</b>：要先称空桶 G桶，再称装了水的小桶 G总，两次相减才是 G排。点「还原」重来。</>, mood: 'oops' });
      return;
    }
    const Gp = r1(total - weighed.empty);
    if (Math.abs(Gp - Fb) < 0.05) {
      setWeighed({ empty: weighed.empty, full: total, Fb: r1(Fb), why: '' });
      sfx.ding();
      complete(2);
      setNote({ text: <>G总 = {fN(total)} N，G排 = G总 − G桶 = {fN(total)} − {weighed.empty} = {fN(Gp)} N，和 F浮 = {fN(Fb)} N <b>相等</b>！这就是阿基米德原理：F浮 = G排。</>, mood: 'wow' });
      return;
    }
    sfx.fail();
    if (short) {
      setWeighed({ empty: weighed.empty, full: total, Fb: r1(Fb), why: `没加满：少溢出 ${fmt(Vp - s.spilled, 0)} cm³` });
      setNote({ text: <>G排 = {fN(Gp)} N，比 F浮 = {fN(Fb)} N 小。这不是阿基米德原理错了，而是<b>溢水杯没加满</b>：水面离溢水口还差 2 cm（600 cm³），物块挤走的水先把缺口填满，剩下的才溢出来。溢出的水只有 {fmt(s.spilled, 0)} cm³，小于 V排 = {fmt(Vp, 0)} cm³。把溢水杯加满，再重做一遍。</>, mood: 'oops' });
    } else {
      setWeighed({ empty: weighed.empty, full: total, Fb: r1(Fb), why: '物块被提起过：水面低了' });
      setNote({ text: <>G排 = {fN(Gp)} N 是物块浸没时挤出来的水；可现在物块只浸入 {fmt(sub, 1)} cm，F浮 只有 {fN(Fb)} N（物块被提起来过，水面已经下降 {fmt(L, 1)} cm）。把物块放回浸没的位置，再称一次小桶。</>, mood: 'think' });
    }
  };
  const toggleCut = () => {
    const sm = sim.current;
    sfx.pop();
    setNote(null);
    if (!cut) {
      if (sm.mode === 'hang') { sm.mode = 'free'; sm.b = hang.b; sm.v = 0; sm.rest = false; }
      setCut(true);
    } else {
      // 接回细线：测力计降到物块所在的位置，再把物块提起来
      const nh = Math.round(clamp(sm.b, -4, DEPTH) * 2) / 2;
      setHand(nh);
      sm.mode = 'hang'; sm.v = 0; sm.rest = true;
      sm.spilled = poseOf(mat, liq, nh, missing, sm.spilled, false).spilled;
      setCut(false);
      setPress(false);
    }
    setAct(true);
  };
  const togglePress = () => {
    if (!floats) return;
    const sm = sim.current;
    sfx.tap();
    setNote(null);
    if (!press) {
      setPress(true);
      if (sm.mode === 'hang') sm.spilled = poseOf(mat, liq, hand, missing, sm.spilled, true).spilled;
      else sm.rest = false; // 自由运动中：针把它按下去
    } else {
      setPress(false);
      if (sm.mode === 'hang') {
        if (poseOf(mat, liq, hand, missing, sm.spilled, false).b < hang.b - 0.02) { sm.mode = 'free'; sm.b = hang.b; sm.v = 0; sm.rest = false; }
      } else sm.rest = false;
    }
    setAct(true);
  };

  // ---------- 画面几何 ----------
  const surfaceY = SPOUT + PX * L;
  const topY = SPOUT + PX * b - BW, botY = SPOUT + PX * b, cy = topY + BW / 2;
  const hookY = SPOUT + PX * hand - BW - STR; // 细线绷紧时挂钩的位置
  const slack = free || hang.slack;
  const hy = slack && !cut ? Math.min(hookY, topY - STR - 14) : hookY; // 线松了：测力计停在物块上方
  const scaleTop = hy - 8 - 92;
  const bucketH = (s.bucket / BUCKET_AREA) * PX;
  const bucketMid = (BUCKET.l + BUCKET.r) / 2;
  const needleTip = free ? SPOUT + PX * Math.min(hand, DEPTH) - BW : topY - (Fp > 0 ? 0 : 6);

  const cup = (
    <g>
      <rect x={CUP.l} y={surfaceY} width={CUP.r - CUP.l} height={CUP.floor - surfaceY} fill={liquid.color} />
      <line x1={CUP.l} x2={CUP.r} y1={surfaceY} y2={surfaceY} stroke={BLUE} strokeWidth="2" />
      {L < 0.05 && <polygon points={`${CUP.r},${SPOUT - 9} 334,${SPOUT - 4} 331,${SPOUT + 6} ${CUP.r},${SPOUT}`} fill={liquid.color} />}
      <path d={`M${CUP.l} ${CUP.rim}V${CUP.floor}H${CUP.r}V${SPOUT}`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      <path d={`M${CUP.r} ${SPOUT - 9}V${CUP.rim}`} fill="none" stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
      <path d={`M${CUP.r} ${SPOUT - 9}L334 ${SPOUT - 4}M${CUP.r} ${SPOUT}L331 ${SPOUT + 6}`} fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <rect x={CUP.l - 12} y={CUP.floor + 8} width={CUP.r - CUP.l + 24} height="8" rx="2" fill="#D9C7A8" stroke={INK} strokeWidth="2.5" />
      {[0, 2, 4, 6, 8, 10, 12, 14, 16].map((c) => (
        <g key={c}>
          <line x1={CUP.l - (c % 4 ? 5 : 8)} x2={CUP.l} y1={SPOUT + PX * c} y2={SPOUT + PX * c} stroke={INK} strokeWidth="1.5" />
          {c > 0 && c % 4 === 0 && <text x={CUP.l - 11} y={SPOUT + PX * c + 4} fontSize="11" textAnchor="end" fill="#6B6874">{c}</text>}
        </g>
      ))}
      <text x={CUP.l - 11} y={CUP.floor + 22} fontSize="11" textAnchor="end" fill="#6B6874">cm</text>
      <text x={CUP.l - 12} y={SPOUT - 7} fontSize="12" fontWeight="700" textAnchor="end">溢水口</text>
      {L > 0.05 && <text x={CUP.r - 6} y={surfaceY - 4} fontSize="11" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>水面</text>}
      {b > 0.3 && (
        <g stroke={INK} strokeWidth="1.5">
          <line x1="177" x2="177" y1={SPOUT} y2={botY} />
          <line x1="172" x2="182" y1={SPOUT} y2={SPOUT} />
          <line x1="172" x2="182" y1={botY} y2={botY} />
          <text x="182" y={Math.max(SPOUT + 13, (SPOUT + botY) / 2 + 4)} fontSize="12" fontWeight="700" fill={INK} {...halo}>h</text>
        </g>
      )}
      <text x={CUP.l - 12} y="453" fontSize="12" textAnchor="end" fill="#3A3843">{liquid.name} ρ = {rl} g/cm³</text>
      <text x={CUP.r} y="453" fontSize="12" textAnchor="end" fill="#6B6874">溢水杯</text>
    </g>
  );

  const bucket = (
    <g>
      {bucketH > 0.5 && <rect x={BUCKET.l + 1.5} y={BUCKET.b - bucketH} width={BUCKET.r - BUCKET.l - 3} height={bucketH} fill={liquid.color} />}
      <path d={`M${BUCKET.l} ${BUCKET.t}V${BUCKET.b}H${BUCKET.r}V${BUCKET.t}`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <path d={`M${BUCKET.l + 10} ${BUCKET.t}L${bucketMid} ${BUCKET.t - 12}L${BUCKET.r - 10} ${BUCKET.t}M${bucketMid} ${BUCKET.t - 12}v-10`} fill="none" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <text x="418" y="416" fontSize="11" textAnchor="middle" fill="#6B6874">溢出</text>
      <text x="418" y="430" fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{fmt(s.bucket, 0)}</text>
      <text x="418" y="443" fontSize="11" textAnchor="middle" fill="#6B6874">cm³</text>
    </g>
  );

  const blockEl = (
    <g>
      <rect x={BX - BW / 2} y={topY} width={BW} height={BW} rx="3" fill={block.color} stroke={INK} strokeWidth="3" />
      {sub > 0.05 && <rect x={BX - BW / 2 + 1.5} y={Math.max(surfaceY, topY)} width={BW - 3} height={botY - Math.max(surfaceY, topY) - 1.5} fill={liquid.color} opacity="0.5" />}
      <text x={BX} y={topY + 19} fontSize="13" textAnchor="middle" fontWeight="700" {...halo}>{block.name}</text>
      <text x={BX} y={topY + 32} fontSize="11" textAnchor="middle" fill="#3A3843" {...halo}>{ro}</text>
    </g>
  );

  const string = cut ? (
    <path d={`M${BX} ${hy}q7 7 0 16`} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
  ) : slack ? (
    <path d={`M${BX} ${hy}Q${BX + 16} ${(hy + topY) / 2 + 8} ${BX} ${topY}`} fill="none" stroke={INK} strokeWidth="2" />
  ) : (
    <line x1={BX} y1={hy} x2={BX} y2={topY} stroke={INK} strokeWidth="2" />
  );

  const scaleEl = (
    <g>
      <rect x={BX - 15} y={scaleTop - 31} width="30" height="20" rx="9" fill="#F6C9A0" stroke={INK} strokeWidth="2.5" />
      <path d={`M${BX - 5} ${scaleTop - 31}v20M${BX + 5} ${scaleTop - 31}v20`} stroke={INK} strokeWidth="1.2" opacity="0.5" />
      <Scale cx={BX} top={scaleTop} hgt={92} max={30} value={show} pill />
      {!touched && <text x={BX + 36} y={scaleTop - 14} fontSize="12" fill="#6B6874">↕ 拖动测力计</text>}
    </g>
  );

  const needle = press && (() => {
    const ex = 306, ey = needleTip - 110;
    return (
      <g>
        <line x1={BX + 2} y1={needleTip} x2={ex} y2={ey} stroke="#6B6874" strokeWidth="3" strokeLinecap="round" />
        <circle cx={ex} cy={ey} r="7" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
        <text x={ex + 11} y={ey + 4} fontSize="12" fontWeight="700">针</text>
      </g>
    );
  })();

  // 受力箭头：都从物块中心出发，同一比例尺（KP 像素/牛）
  const arrows = (
    <g>
      <VArrow x={BX - 16} y={cy} len={G0 * KP} color={INK} />
      <text x={BX - 23} y={cy + G0 * KP + 4} fontSize="12" fontWeight="700" textAnchor="end" {...halo}>G</text>
      {Fb > 0.05 && <VArrow x={BX + 16} y={cy} len={-Fb * KP} color={BLUE} />}
      {Fb > 0.05 && <text x={BX + 23} y={cy - Fb * KP + 4} fontSize="12" fontWeight="700" fill={BLUE} {...halo}>F浮</text>}
      {Ft > 0.05 && <VArrow x={BX - 16} y={cy} len={-Ft * KP} color={RED} />}
      {Ft > 0.05 && <text x={BX - 23} y={cy - Ft * KP + 4} fontSize="12" fontWeight="700" fill={RED} textAnchor="end" {...halo}>F拉</text>}
      {N > 0.05 && <VArrow x={BX - 28} y={botY} len={-N * KP} color={GREEN} />}
      {N > 0.05 && <text x={BX - 35} y={botY - N * KP + 4} fontSize="12" fontWeight="700" fill={GREEN} textAnchor="end" {...halo}>N</text>}
      {Fp > 0.05 && <VArrow x={BX + 28} y={topY} len={Fp * KP} color={VIOLET} />}
      {Fp > 0.05 && <text x={BX + 33} y={topY - 4} fontSize="12" fontWeight="700" fill={VIOLET} {...halo}>F压</text>}
    </g>
  );

  const bucketScale = (
    <g>
      <path d={`M${bucketMid - 14} ${BUCKET.t - 104}h28M${bucketMid} ${BUCKET.t - 104}v12`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <Scale cx={bucketMid} top={BUCKET.t - 82} hgt={52} max={15} value={bucketN} pill />
    </g>
  );

  // 左上：称重法；左中：物块受力（数值和箭头对得上）
  const num = { fontFamily: 'var(--num)', fontSize: 16, fontWeight: 700 } as const;
  const hudF = free
    ? <>F浮 = <tspan {...num}>{fN(Fb)} N</tspan>（{stateText}）</>
    : hang.slack
      ? (press ? <>F浮 = <tspan {...num}>{fN(Fb)} N</tspan>（针压住）</> : <>F浮 = G = <tspan {...num}>{fN(Fb)} N</tspan>（漂浮）</>)
      : <>F浮 = G − F示 = <tspan {...num}>{fN(G0 - show)} N</tspan></>;
  const hud = (
    <g>
      <rect x="8" y="8" width="170" height="118" rx="6" fill={INK} />
      <text x="20" y="28" fontSize="12" fill="#fff" opacity="0.7">称重法测浮力</text>
      <text x="20" y="51" fontSize="13" fill="#fff">空气中 G = <tspan {...num}>{fN(G0)} N</tspan></text>
      <text x="20" y="73" fontSize="13" fill="#fff">现在 F示 = <tspan {...num}>{fN(show)} N</tspan></text>
      <text x="20" y="95" fontSize="13" fill={YELLOW}>{hudF}</text>
      <text x="20" y="115" fontSize="12" fill="#BFE6FF">V排 = {fmt(Vp, 0)} cm³</text>
    </g>
  );
  const fRows: [string, string, number][] = [
    [INK, '重力 G 向下', G0],
    [BLUE, '浮力 F浮 向上', Fb],
    [RED, '拉力 F拉 向上', Ft],
    ...(N > 0 ? [[GREEN, '支持力 N 向上', N] as [string, string, number]] : []),
    ...(Fp > 0 ? [[VIOLET, '针的压力 F压', Fp] as [string, string, number]] : []),
  ];
  const up = Fb + Ft + N, down = G0 + Fp;
  const foot = moving ? `合力 ${fN(Fb - G0).replace('-', '−')} N（${Fb < G0 ? '向下' : '向上'}）` : `向上 ${fN(up)} = 向下 ${fN(down)} N`;
  const forceCard = (
    <g>
      <rect x="8" y="134" width="170" height={34 + fRows.length * 20 + 24} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="20" y="152" fontSize="12" fontWeight="700">{block.name}受力</text>
      <line x1="122" x2="135" y1="148" y2="148" stroke={INK} strokeWidth="3" />
      <path d="M122 144v8M135 144v8" stroke={INK} strokeWidth="1.5" />
      <text x="140" y="152" fontSize="11" fill="#6B6874">5 N</text>
      {fRows.map(([c, t, v], i) => (
        <g key={t}>
          <rect x="20" y={168 + i * 20} width="16" height="7" rx="2" fill={c} stroke={INK} strokeWidth="1.2" />
          <text x="42" y={176 + i * 20} fontSize="12" fill="#3A3843">{t}</text>
          <text x="170" y={176 + i * 20} fontSize="14" textAnchor="end" fontFamily="var(--num)" fontWeight="700" fill={c}>{fN(v)} N</text>
        </g>
      ))}
      <text x="20" y={180 + fRows.length * 20} fontSize="12" fontWeight="700" fill={moving ? RED : GREEN}>{foot}</text>
    </g>
  );

  // ---------- F-h 图：理论线 + 学生记录的点 ----------
  const yMax = G0 <= 7 ? 8 : Math.ceil((G0 + 0.5) / 5) * 5;
  const yStep = yMax <= 10 ? 2 : 5;
  const gx = (h: number) => CH.l + (h / DEPTH) * (CH.r - CH.l);
  const gy = (v: number) => CH.b - (clamp(v, 0, yMax) / yMax) * (CH.b - CH.t);
  const theory = useMemo(() => {
    const line = (q: Liq) => Array.from({ length: 65 }, (_, i) => {
      const p = poseOf(mat, q, i / 4, missing, 0, false);
      return [i / 4, p.Fb, p.Ft] as const;
    });
    return { cur: line(liq), others: (Object.keys(LIQUIDS) as Liq[]).filter((q) => q !== liq).map((q) => ({ q, pts: line(q) })) };
  }, [mat, liq, missing]);
  const pathOf = (pts: readonly (readonly [number, number, number])[], k: 1 | 2) => pts.map((p, i) => `${i ? 'L' : 'M'}${gx(p[0]).toFixed(1)} ${gy(p[k]).toFixed(1)}`).join('');
  const mine = recs.filter((r) => r.mat === mat && r.liq === liq);
  const hn = clamp(free ? b : hand, 0, DEPTH); // 物块现在的位置在图上的横坐标
  const chart = (
    <g>
      <rect x={RX} y="8" width={W - RX - 8} height="242" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={RX + 12} y="28" fontSize="13" fontWeight="700">F示、F浮 随 h 的变化</text>
      <g transform={`translate(${RX + 150} 18)`}>
        <rect width="16" height="7" y="3" rx="2" fill={BLUE} stroke={INK} strokeWidth="1.2" />
        <text x="21" y="11" fontSize="12">F示</text>
        <rect x="56" width="16" height="7" y="3" rx="2" fill={ORANGE} stroke={INK} strokeWidth="1.2" />
        <text x="77" y="11" fontSize="12">F浮</text>
        <line x1="112" x2="128" y1="6.5" y2="6.5" stroke="#9C99A8" strokeWidth="2" strokeDasharray="4 3" />
        <text x="133" y="11" fontSize="12" fill="#6B6874">其他液体</text>
      </g>
      {Array.from({ length: yMax / yStep + 1 }, (_, i) => i * yStep).map((v) => (
        <g key={v}>
          <line x1={CH.l} x2={CH.r} y1={gy(v)} y2={gy(v)} stroke={INK} strokeOpacity={v ? 0.08 : 0} />
          <text x={CH.l - 6} y={gy(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text>
        </g>
      ))}
      {[0, 4, 8, 12, 16].map((v) => (
        <g key={v}>
          <line x1={gx(v)} x2={gx(v)} y1={CH.b} y2={CH.b + 4} stroke={INK} strokeWidth="1.5" />
          <text x={gx(v)} y={CH.b + 17} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>
        </g>
      ))}
      <path d={`M${CH.l} ${CH.t - 6}V${CH.b}H${CH.r + 6}`} fill="none" stroke={INK} strokeWidth="2" />
      <text x={CH.l - 6} y={CH.t - 12} fontSize="11" textAnchor="end" fill="#6B6874">力/N</text>
      <text x={(CH.l + CH.r) / 2} y={CH.b + 33} fontSize="12" textAnchor="middle" fill="#3A3843">h：物块底面在溢水口以下的深度（cm）</text>
      <line x1={gx(10)} x2={gx(10)} y1={CH.t} y2={CH.b} stroke={INK} strokeOpacity="0.35" strokeDasharray="4 4" />
      <text x={gx(10) + 5} y={CH.t + 12} fontSize="11" fill="#6B6874">刚好浸没</text>
      {theory.others.map((o) => <path key={o.q} d={pathOf(o.pts, 1)} fill="none" stroke="#9C99A8" strokeWidth="2" strokeDasharray="5 4" />)}
      <path d={pathOf(theory.cur, 2)} fill="none" stroke={BLUE} strokeWidth="3" strokeLinejoin="round" />
      <path d={pathOf(theory.cur, 1)} fill="none" stroke={ORANGE} strokeWidth="3" strokeLinejoin="round" />
      {mine.map((r, i) => (
        <g key={i}>
          <circle cx={gx(r.h)} cy={gy(r.show)} r="3.5" fill={r.tag ? '#fff' : BLUE} stroke={r.tag ? '#6B6874' : INK} strokeWidth="1.5" />
          <circle cx={gx(r.h)} cy={gy(r.buoy)} r="3.5" fill={r.tag ? '#fff' : ORANGE} stroke={r.tag ? '#6B6874' : INK} strokeWidth="1.5" />
        </g>
      ))}
      <line x1={gx(hn)} x2={gx(hn)} y1={gy(Fb)} y2={CH.b} stroke={INK} strokeOpacity="0.3" strokeWidth="1.5" />
      {([[show, BLUE], [Fb, ORANGE]] as [number, string][]).map(([v, c]) => (
        <g key={c}>
          <circle cx={gx(hn)} cy={gy(v)} r="5.5" fill={c} stroke="#fff" strokeWidth="2" />
          <circle cx={gx(hn)} cy={gy(v)} r="5.5" fill="none" stroke={INK} strokeWidth="1.5" />
        </g>
      ))}
    </g>
  );

  // ---------- 右下：实验记录 + 验证阿基米德原理 ----------
  const COL = [10, 68, 100, 138, 176];
  const rows = recs.slice(-6);
  const Gp = weighed.empty !== null && weighed.full !== null ? r1(weighed.full - weighed.empty) : null;
  const diff = Gp !== null && weighed.Fb !== null ? weighed.Fb - Gp : null;
  const verdict = diff === null ? (weighed.full !== null ? '先称空桶' : '还没称小桶')
    : Math.abs(diff) < 0.05 ? 'F浮 = G排（相等）' : diff > 0 ? 'F浮 ＞ G排（不相等）' : 'F浮 ＜ G排（不相等）';
  const bottom = (
    <g>
      <rect x={RX} y="258" width={W - RX - 8} height="194" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={RX + 10} y="278" fontSize="12" fontWeight="700">实验记录</text>
      <text x={RX + 206} y="278" fontSize="11" textAnchor="end" fill="#6B6874">共 {recs.length} 组</text>
      {['物块/液体', 'h/cm', 'F示/N', 'F浮/N', '备注'].map((t, i) => <text key={t} x={RX + COL[i]} y="297" fontSize="11" fill="#6B6874">{t}</text>)}
      <line x1={RX + 8} x2={RX + 208} y1="302" y2="302" stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <><text x={RX + 10} y="326" fontSize="12" fill="#6B6874">把物块放到某个深度，</text><text x={RX + 10} y="344" fontSize="12" fill="#6B6874">点「记录」记下这组示数</text></>}
      {rows.map((r, i) => (
        <g key={recs.length - rows.length + i} fontSize="12">
          <text x={RX + COL[0]} y={318 + i * 19}>{MATERIALS[r.mat].name[0]}/{LIQUIDS[r.liq].name}</text>
          <text x={RX + COL[1]} y={318 + i * 19} fontFamily="var(--num)">{fmt(r.h, 1)}</text>
          <text x={RX + COL[2]} y={318 + i * 19} fontFamily="var(--num)">{fN(r.show)}</text>
          <text x={RX + COL[3]} y={318 + i * 19} fontFamily="var(--num)">{fN(r.buoy)}</text>
          <text x={RX + COL[4]} y={318 + i * 19} fontSize="11" fill={r.tag ? RED : GREEN}>{r.tag || '✓'}</text>
        </g>
      ))}
      <line x1={RX + 216} x2={RX + 216} y1="268" y2="442" stroke={INK} strokeOpacity="0.3" />
      <text x={RX + 224} y="278" fontSize="12" fontWeight="700">验证：F浮 = G排 ？</text>
      {([
        ['空桶 G桶', weighed.empty !== null ? `${weighed.empty} N` : '—'],
        ['桶和水 G总', weighed.full !== null ? `${fN(weighed.full)} N` : '—'],
        ['G排 = G总 − G桶', Gp !== null ? `${fN(Gp)} N` : '—'],
        ['F浮（称小桶时）', weighed.Fb !== null ? `${fN(weighed.Fb)} N` : '—'],
      ] as [string, string][]).map(([k, v], i) => (
        <g key={k}>
          <text x={RX + 224} y={302 + i * 22} fontSize="12" fill="#3A3843">{k}</text>
          <text x={W - 16} y={302 + i * 22} fontSize="13" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{v}</text>
        </g>
      ))}
      <text x={RX + 224} y="398" fontSize="13" fontWeight="700" fill={diff === null ? '#6B6874' : Math.abs(diff) < 0.05 ? GREEN : RED}>{verdict}</text>
      <text x={RX + 224} y="420" fontSize="11" fill="#6B6874">{weighed.why}</text>
      <text x={RX + 224} y="438" fontSize="11" fill="#6B6874">小桶里的水：{fmt(s.bucket, 0)} cm³</text>
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用弹簧测力计、溢水杯和小桶研究浮力">
      <rect width={W} height={H} fill="#FFFDF8" />
      {cup}
      {bucket}
      {s.flow && <line x1="328" y1={SPOUT + 6} x2="328" y2={BUCKET.b - bucketH} stroke="#4C8FE0" strokeWidth="3" strokeLinecap="round" />}
      {blockEl}
      {string}
      {scaleEl}
      {needle}
      {arrows}
      {bucketScale}
      {hud}
      {forceCard}
      {chart}
      {bottom}
      {/* 拖动区：拖测力计或拖物块，都是在移动手 */}
      <rect className="handle" x={BX - 34} y={scaleTop - 34} width="68" height="134" fill="transparent" onPointerDown={(e) => grab(e, SPOUT - BW - STR)} />
      <rect className="handle" x={BX - 40} y={topY - 6} width="80" height={BW + 12} fill="transparent" onPointerDown={(e) => grab(e, SPOUT)} />
    </svg>
  );

  // ---------- 讲解：随每一步、每个状态变化 ----------
  const say = (): { text: ReactNode; mood: Mood } => {
    if (note) return note;
    const nm = block.name, lq = liquid.name;
    if (free) {
      if (moving) {
        if (Fb < G0 - 0.02) return { text: <>细线一断，物块只受重力和浮力：重力 G = {fN(G0)} N 比浮力 F浮 = {fN(Fb)} N 大 {fN(G0 - Fb)} N，合力向下，物块<b>加速下沉</b>（慢动作演示）。</>, mood: 'wow' };
        if (Fb > G0 + 0.02) return { text: <>针一松开：浮力 F浮 = {fN(Fb)} N 比重力 G = {fN(G0)} N 大 {fN(Fb - G0)} N，合力向上，物块<b>上浮</b>（慢动作演示）。</>, mood: 'wow' };
        return { text: <>F浮 = G = {fN(G0)} N：二力平衡，物块既不上浮也不下沉。</>, mood: 'wow' };
      }
      if (press && Fb >= G0 - 1e-9) return { text: <>针把{nm}按在水下 h = {fmt(b, 1)} cm：F浮 = {fN(Fb)} N ＞ G = {fN(G0)} N，针要向下压 {fN(Fb - G0)} N。细线已经剪断，点「松开针」看它上浮。</>, mood: 'think' };
      if (onFloor) return { text: <>物块沉到杯底了。浮力还在：F浮 = {fN(Fb)} N，但它小于重力 {fN(G0)} N，差值 {fN(N)} N 由杯底的<b>支持力 N</b> 补上。ρ物 = {ro} g/cm³ ＞ ρ液 = {rl} g/cm³，所以下沉。</>, mood: 'wow' };
      if (ro === rl) return { text: <>ρ物 = ρ液 = {rl} g/cm³：浸没时 F浮 = G = {fN(G0)} N，物块停在水中不动——<b>悬浮</b>。它可以停在液面下任何深度。</>, mood: 'wow' };
      return { text: <>物块浮在水面：浸入 {fmt(sub, 1)} cm（占 {Math.round(sub * 10)}%），F浮 = G = {fN(G0)} N，<b>漂浮</b>。浸入比例 = ρ物/ρ液 = {ro}/{rl} = {fmt(ro / rl, 2)}。{cut ? '' : '细线松着，测力计示数是 0。'}</>, mood: 'wow' };
    }
    if (press && hang.Fp > 0) return { text: <>针把{nm}压在水面下：F浮 = {fN(Fb)} N ＞ G = {fN(G0)} N，所以针要向下压 {fN(Fp)} N 才按得住。点「松开针」，看它怎么上浮。</>, mood: 'think' };
    if (hang.slack) return { text: <>{nm}的密度 {ro} g/cm³ 小于{lq}的 {rl} g/cm³：浸入 {fmt(sub, 1)} cm 时 F浮 就等于 G = {fN(G0)} N，再往下放细线就松了，示数变成 0。<b>漂浮的物块用测力计拉不进水里</b>——点「用针压住」把它按下去试试。</>, mood: 'think' };
    if (sub <= 0) {
      if (b < 0) {
        if (tasks[0].done && tasks[1].done && tasks[2].done) return { text: <>结论：① 称重法 F浮 = G − F示；② 浸没后 F浮 与深度无关，只由 ρ液 和 V排 决定；③ 阿基米德原理 F浮 = G排 = ρ液·g·V排。漂浮时 F浮 = G。</>, mood: 'wow' };
        return { text: <>目标：① 用<b>称重法</b>测浮力 F浮 = G − F示；② 用溢水杯验证 F浮 = G排。现在{nm}（{ro} g/cm³）挂在测力计上，空气中示数 G = {fN(G0)} N。{weighed.empty === null ? '先点「称空桶」记下空桶重，' : ''}再拖动测力计（或用下方滑块）把物块慢慢放进{lq}里，盯住指针。</>, mood: 'happy' };
      }
      return { text: <>物块底面已经在溢水口以下 {fmt(b, 1)} cm，但还没碰到水面：水面比溢水口低 {fmt(L, 1)} cm。{short ? '这是因为溢水杯<b>没加满</b>。' : '溢出的水不会回来——物块被提起来过，水面就低了。'}</>, mood: short ? 'oops' : 'think' };
    }
    const warn = short ? <>注意：溢水杯<b>没加满</b>，水面比溢水口低 {fmt(L, 1)} cm，所以同样深度下浸入得少。</> : L > 0.05 ? <>水面已经比溢水口低 {fmt(L, 1)} cm（物块被提起来过，溢出的水不会回来）。</> : null;
    if (sub < 10 - 1e-9) return { text: <>物块底面在溢水口以下 h = {fmt(hand, 1)} cm：浸入 {fmt(sub, 1)} cm，V排 = {fmt(Vp, 0)} cm³，F浮 = ρ液·g·V排 = {rl}×10³ kg/m³ × 10 N/kg × {fmt(Vp, 0)}×10⁻⁶ m³ = {fN(Fb)} N，示数从 {fN(G0)} N 降到 {fN(G0 - Fb)} N。<b>V排 越大，F浮 越大。</b>{warn}点「记录」把这组数据记下来。</>, mood: warn ? (short ? 'oops' : 'think') : 'happy' };
    const same = recs.filter((r) => r.mat === mat && r.s >= 10 - 1e-9);
    const qs = [...new Set(same.map((r) => r.liq))];
    const prop = qs.length >= 2 ? <>同样浸没，换液体：{qs.map((q) => `${LIQUIDS[q].name} ${fN(LIQUIDS[q].rho * 10)} N`).join('、')}，<b>F浮 与 ρ液 成正比</b>。</> : null;
    const deep = same.filter((r) => r.liq === liq);
    if (hand <= 10 + L + 0.26) return { text: <>刚好浸没（h = {fmt(hand, 1)} cm）：V排 = V物 = 1000 cm³，F浮 = {fN(Fb)} N，示数 {fN(G0 - Fb)} N。{prop}点「记录」记下这组数据。</>, mood: prop ? 'wow' : 'happy' };
    if (deep.length >= 2 && Math.abs(deep[0].h - deep[deep.length - 1].h) >= 2) return { text: <>你记了 h = {fmt(deep[0].h, 1)} cm 和 h = {fmt(deep[deep.length - 1].h, 1)} cm 两组，示数都是 {fN(deep[0].show)} N，F浮 都是 {fN(deep[0].buoy)} N：<b>浸没后浮力与深度无关</b>。{prop}</>, mood: 'wow' };
    return { text: <>浸没后继续往下放（h = {fmt(hand, 1)} cm）：示数还是 {fN(G0 - Fb)} N，F浮 还是 {fN(Fb)} N。V排 已经是物块的体积，不会再变。<b>浮力和深度有关吗？</b>再往下放一点，记一组对比一下。{prop}</>, mood: 'think' };
  };
  const talk = say();

  return (
    <ItemShell
      id="buoyancy"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <button type="button" className="btn sm sun" onClick={record}>记录这组数据</button>
          <button type="button" className="btn sm" onClick={weighEmpty}>称空桶</button>
          <button type="button" className="btn sm" onClick={weighFull}>称小桶</button>
          <button type="button" className={`btn sm ${cut ? '' : 'tomato'}`} onClick={toggleCut}>{cut ? '接回细线' : '剪断细线'}</button>
          <button type="button" className={`btn sm ${press ? 'is-on' : ''}`} onClick={togglePress} disabled={!floats}>{press ? '松开针' : '用针压住'}</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>还原</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setRecs([]); }} disabled={!recs.length}>清空记录</button>
          <Seg value={mat} onChange={changeMat} options={matOptions} />
          <Seg value={liq} onChange={changeLiq} options={liqOptions} />
          <Seg value={short ? 'short' : 'full'} onChange={(v) => changeShort(v === 'short')} options={[['full', '溢水杯加满'], ['short', '没加满（错误）']]} />
          <Slider label="手的位置（物块底面）" value={hand} min={-4} max={DEPTH} step={0.5} onChange={moveHand} format={(v) => (v < 0 ? `水面以上 ${fmt(-v)} cm` : `水面以下 ${fmt(v)} cm`)} color="var(--cobalt)" />
        </>
      }
      readout={
        <Readout items={[
          ['测力计示数 F示', `${fN(show)} N`],
          ['浮力 F浮', `${fN(Fb)} N`],
          ['排开液体 V排', `${fmt(Vp, 0)} cm³`],
          ['物块状态', stateText],
        ]} />
      }
      side={
        <Problem
          q="一个物块在空气中用弹簧测力计称得重 5.4 N，把它浸没在水中时测力计示数变为 3.4 N（g 取 10 N/kg，ρ水 = 1.0 g/cm³）。（1）物块受到的浮力；（2）物块的体积；（3）物块的密度。"
          fields={[{ label: '（1）F浮', answer: 2, unit: 'N' }, { label: '（2）V', answer: 200, unit: 'cm³' }, { label: '（3）ρ', answer: 2.7, unit: 'g/cm³' }]}
          hint="F浮 = G − F示；浸没时 V排 = V物，由 F浮 = ρ水·g·V排 求体积；质量 m = G/g，再算 ρ = m/V。"
          solution={<p>（1）F浮 = G − F示 = 5.4 N − 3.4 N = 2 N。（2）浸没时 V排 = V物，F浮 = ρ水·g·V排，V = 2 N ÷（1000 kg/m³ × 10 N/kg）= 2×10⁻⁴ m³ = 200 cm³。（3）m = G/g = 5.4 N ÷ 10 N/kg = 0.54 kg = 540 g，ρ = m/V = 540 g ÷ 200 cm³ = 2.7 g/cm³，是铝。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
