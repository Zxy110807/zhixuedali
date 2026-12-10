import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
const G = 10; // N/kg
const PXCM = 12; // 画面比例：1 cm = 12 px
const SURF = 176, YRIM = 150, YTABLE = 422; // 液面、杯口、桌面的 y
const XL = 384, XR = 476, YTOP = 112, YBEND = 370, Y0 = 250; // U 形管：左臂、右臂中心线，臂顶，弯管起点，零刻度
const LB = 36; // 探头长度（px）
const XMAX = 18.6, XMIN = -12; // U 形管能显示的液面差范围（cm）
const PRESS = 6; // 按压橡皮膜时液面差增加 6 cm（不漏气）；漏气时只增加 0.5 cm
const OFF = -6; // 「液面不平」故障：左边比右边高 3 cm，读出的 Δh 偏小 6 cm
const LEAK = 0.12; // 漏气时只能建立理想压强的 12%
const f1 = (v: number) => v.toFixed(1);

const LIQ = {
  water: { name: '水', rho: 1.0, color: '#BFE6FF', line: '#5FB3EE' },
  salt: { name: '盐水', rho: 1.2, color: '#A9C2F7', line: '#6C8FE8' },
  alcohol: { name: '酒精', rho: 0.8, color: '#E4F2E6', line: '#8CCBA2' },
} as const;
type Liq = keyof typeof LIQ;
const DIRS = { down: { name: '朝下', deg: 90 }, up: { name: '朝上', deg: -90 }, left: { name: '朝左', deg: 180 }, right: { name: '朝右', deg: 0 } } as const;
type Dir = keyof typeof DIRS;
// 容器：液面处和杯底处的内壁 x、液深（cm）、探头能到的最大深度（cm）。四种容器液面一样高，方便比较同一深度。
const BOX = {
  straight: { name: '直筒', x0: 40, x1: 250, bx0: 40, bx1: 250, depth: 20, hMax: 15.5 },
  tall: { name: '细高', x0: 85, x1: 205, bx0: 85, bx1: 205, depth: 20, hMax: 15.5 },
  wide: { name: '粗矮', x0: 28, x1: 262, bx0: 28, bx1: 262, depth: 12, hMax: 7.5 },
  flask: { name: '上宽下窄', x0: 40, x1: 250, bx0: 90, bx1: 200, depth: 20, hMax: 15.5 },
} as const;
type Shape = keyof typeof BOX;

type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Talk = { text: React.ReactNode; mood: Mood };
type Pt = { x: number; y: number };
type Fault = 'none' | 'uneven' | 'leak';
type Rec = { n: number; liq: Liq; dir: Dir; h: number; dh: number; p: number; ok: boolean; why: string };
/** U 形管里液面差的动力学状态（cm）：x 是读数，v 是变化快慢；pressT、detachT 是按压和拆装橡皮管的倒计时。 */
type Sim = { x: number; v: number; pressT: number; detachT: number };

/** 深度 d（cm）处容器内壁的左右位置。 */
const walls = (d: number, box: (typeof BOX)[Shape]): [number, number] => {
  const k = clamp(d / box.depth, 0, 1);
  return [box.x0 + (box.bx0 - box.x0) * k, box.x1 + (box.bx1 - box.x1) * k];
};
/** 橡皮膜中心在 y 时对应的深度：每 0.5 cm 一格；膜还没完全浸没（不到 1 cm）算 0。 */
const depthOf = (y: number) => { const k = Math.round((y - SURF) / 6); return k >= 2 ? k / 2 : 0; };
/** 把橡皮膜中心夹到容器里：探头竖着放时留出膜的宽度，横着放时还要留出探头长度。 */
const fit = (p: Pt, dir: Dir, box: (typeof BOX)[Shape]): Pt => {
  const h = Math.max(0, (p.y - SURF) / PXCM);
  const ext = dir === 'up' ? 3.2 : dir === 'down' ? -3.2 : 0;
  const [l, r] = walls(h + ext, box);
  const [ml, mr] = dir === 'right' ? [LB + 18, 20] : dir === 'left' ? [20, LB + 18] : [20, 20];
  return { x: clamp(p.x, l + ml, r - mr), y: p.y };
};
/** 一组数据里有几个「不同」的值（相差 gap 以上才算不同）。 */
const distinct = (vals: number[], gap: number) => {
  let n = 0, last = -Infinity;
  for (const v of [...vals].sort((p, q) => p - q)) if (v - last >= gap) { n++; last = v; }
  return n;
};
/** 同一液体、同一深度已经记了几个方向（最多的那一组）。 */
const maxDirsOf = (list: Rec[]) => {
  const m = new Map<string, Set<Dir>>();
  for (const r of list) { const key = `${r.liq}|${r.h}`; if (!m.has(key)) m.set(key, new Set()); m.get(key)!.add(r.dir); }
  return Math.max(0, ...[...m.values()].map((v) => v.size));
};
/** 某种液体已经记了几个不同的深度（相差 1 cm 以上才算不同）。 */
const countDepths = (list: Rec[], l: Liq) => distinct(list.filter((r) => r.liq === l).map((r) => r.h), 1);
/** 带箭头的小线段。 */
const arrow = (x1: number, y1: number, x2: number, y2: number, c: string, w = 2) => {
  const l = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / l, uy = (y2 - y1) / l;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * 5} y2={y2 - uy * 5} stroke={c} strokeWidth={w} strokeLinecap="round" />
      <path d={`M${x2} ${y2}L${x2 - ux * 8 - uy * 4} ${y2 - uy * 8 + ux * 4}L${x2 - ux * 8 + uy * 4} ${y2 - uy * 8 - ux * 4}Z`} fill={c} stroke={c} strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
};

export default function Pressure() {
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>({ x: 0, v: 0, pressT: 0, detachT: 0 });
  const [, force] = useState(0);
  const [liq, setLiq] = useState<Liq>('water');
  const [shape, setShape] = useState<Shape>('straight');
  const [dir, setDir] = useState<Dir>('down');
  const [pos, setPos] = useState<Pt>({ x: 145, y: SURF - 42 });
  const [fault, setFault] = useState<Fault>('none');
  const [log, setLog] = useState<Rec[]>([]);
  const [note, setNote] = useState<Talk | null>(null);
  const [checked, setChecked] = useState(false); // 已按压检查过气密性
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const { tasks, complete } = useTasks('pressure', ['按压橡皮膜：U 形管液面差明显变化，说明不漏气', '同一深度把探头转向上、下、左、右，各记一组，Δh 不变', '改变深度记录 3 组；换盐水再记录 3 组', '算出练一练里的答案']);

  // ---------- 由状态算出的量 ----------
  const box = BOX[shape];
  const h = depthOf(pos.y); // 深度：从液面竖直往下量到橡皮膜中心（cm）
  const inLiq = h > 0;
  const rho = LIQ[liq].rho; // g/cm³
  const ideal = rho * h; // 理想液面差：Δh = ρ液·h / ρ水（管里是水）
  const p = rho * 1000 * G * (h / 100); // p = ρgh（Pa）
  const s = sim.current;
  const pressed = s.pressT > 0.25 && s.pressT < 1.55; // 手指已经压到膜上
  const target = s.detachT > 0 ? 0 : clamp((fault === 'leak' ? ideal * LEAK : ideal) + (fault === 'uneven' ? OFF : 0) + (pressed ? (fault === 'leak' ? 0.5 : PRESS) : 0), XMIN, XMAX);
  const reading = Math.round(s.x * 10) / 10; // 读数：估读到 0.1 cm
  const stable = Math.abs(target - s.x) < 0.04 && Math.abs(s.v) < 0.25;
  const good = log.filter((r) => r.ok);
  const maxDirs = maxDirsOf(good);
  const nLiq = new Set(good.map((r) => r.liq)).size;
  const allDone = tasks[0].done && tasks[1].done && tasks[2].done;

  // ---------- 动画：U 形管液面像一个带阻尼的弹簧，跟着目标液面差走 ----------
  const cfg = useRef({ target, pressed, fault, checked, onFixed: () => {}, onChecked: () => {} });
  cfg.current = {
    target, pressed, fault, checked,
    onFixed: () => {
      setFault('none');
      setNote({ text: inLiq ? <>橡皮管拆下又重新接好了：拆下时两边液面回到相平，接上后 Δh = <b>{f1(ideal)} cm</b>。现在读数可信了。</> : <>橡皮管拆下又重新接好了：现在 U 形管两侧液面<b>相平</b>（Δh = 0）。把探头拖进液体里开始测量。</>, mood: 'happy' });
    },
    onChecked: () => {
      setChecked(true);
      complete(0);
      sfx.ding();
      setNote({ text: <>按压橡皮膜，U 形管左边液面下降、右边上升，液面差明显变大了：<b>不漏气</b>。松手后液面差回到原值。橡皮管、探头处都不漏气，测出的 Δh 才可信。</>, mood: 'wow' });
    },
  };
  useRaf(busy, (dt) => {
    const c = cfg.current, st = sim.current;
    const n = Math.max(1, Math.round(dt * 600)), hh = dt / n; // 分子步长，液面不会发散
    for (let i = 0; i < n; i++) {
      st.v += (140 * (c.target - st.x) - 16 * st.v) * hh;
      st.x += st.v * hh;
    }
    if (st.pressT > 0) st.pressT = Math.max(0, st.pressT - dt);
    if (st.detachT > 0) { st.detachT = Math.max(0, st.detachT - dt); if (st.detachT === 0) c.onFixed(); }
    if (c.pressed && c.fault !== 'leak' && !c.checked && st.x >= 3) c.onChecked();
    if (st.pressT === 0 && st.detachT === 0 && Math.abs(c.target - st.x) < 0.02 && Math.abs(st.v) < 0.05) setBusy(false);
    force((q) => q + 1);
  });

  // ---------- 操作 ----------
  const run = () => setBusy(true);
  const press = () => {
    sfx.pop();
    setTouched(true);
    setNote(null);
    sim.current.pressT = 1.8;
    run();
  };
  const fix = () => { sfx.tap(); setNote(null); sim.current.detachT = 1.1; run(); };
  const grab = (e: React.PointerEvent) => {
    sfx.tap();
    setTouched(true);
    setNote(null);
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const ox = pos.x - p0.x, oy = pos.y - p0.y;
    let last = h;
    run();
    startDrag(e, (ev) => {
      const q = svgPoint(svg.current, ev.clientX, ev.clientY);
      const y = SURF + 6 * clamp(Math.round((q.y + oy - SURF) / 6), -11, Math.round(box.hMax * 2));
      setPos(fit({ x: q.x + ox, y }, dir, box));
      const nh = depthOf(y);
      if (nh !== last) { if (last === 0 && nh > 0) sfx.drip(); else sfx.tick(nh / 16); last = nh; }
    });
  };
  const changeLiq = (v: Liq) => { setLiq(v); setNote(null); sfx.pour(); run(); };
  const changeShape = (v: Shape) => {
    const nb = BOX[v];
    setShape(v); setNote(null); run();
    setPos((q) => { const f = fit({ x: q.x, y: SURF + 6 * Math.min(Math.round((q.y - SURF) / 6), Math.round(nb.hMax * 2)) }, dir, nb); return f; });
    const same = depthOf(pos.y) <= nb.hMax;
    setNote({ text: same ? <>换成「{nb.name}」容器：液面一样高，探头还在 h = {f1(h)} cm 处，Δh = {f1(ideal)} cm，<b>没有变</b>。液体压强只与密度和深度有关，与容器的形状、粗细无关。</> : <>换成「{nb.name}」容器：液深只有 {nb.depth} cm，探头最深能到 {f1(nb.hMax)} cm，已自动移到 h = {f1(Math.min(h, nb.hMax))} cm。</>, mood: 'wow' });
  };
  const changeDir = (v: Dir) => {
    setDir(v); setNote(null); run();
    setPos((q) => fit(q, v, box));
    setNote({ text: inLiq ? <>探头转向<b>{DIRS[v].name}</b>：橡皮膜中心还在 h = {f1(h)} cm 处，液面差 Δh = <b>{f1(s.x)} cm</b>，和朝下时一样。同一深度各个方向的压强相等。</> : <>探头转向<b>{DIRS[v].name}</b>。把它拖进液体里，看看 Δh 和朝下时是不是一样。</>, mood: inLiq ? 'wow' : 'happy' });
  };
  const changeFault = (v: Fault) => {
    setFault(v); setNote(null); run();
    if (v === 'uneven') setNote({ text: <>故障：使用前 U 形管两侧液面<b>不相平</b>——左边比右边高 3.0 cm（可能是上次用完没放平，或橡皮管里有气体）。这时读出的 Δh 会偏小 6.0 cm。要<b>拆下橡皮管重装</b>，让两侧液面相平。</>, mood: 'oops' });
    else if (v === 'leak') setNote({ text: <>故障：装置<b>漏气</b>（橡皮管没接紧或探头漏气）。按压橡皮膜时液面几乎不变；探头在液体里时，Δh 也远小于应有的值。先按压检查一下，再重新接好橡皮管。</>, mood: 'oops' });
  };
  const reset = () => {
    sfx.tap();
    sim.current = { x: 0, v: 0, pressT: 0, detachT: 0 };
    setLiq('water'); setShape('straight'); setDir('down'); setPos({ x: 145, y: SURF - 42 }); setFault('none'); setNote(null);
  };

  // ---------- 记录 ----------
  const f0 = (v: number) => String(Math.round(v));
  const record = () => {
    if (s.detachT > 0) { setNote({ text: <>橡皮管还拆着，等重新接好再读数。</>, mood: 'think' }); return; }
    if (pressed) { setNote({ text: <>手指还按着橡皮膜，这时 U 形管里的液面差不是探头处的压强。松手后等液面停稳再记。</>, mood: 'think' }); return; }
    if (!inLiq) { sfx.fail(); setNote({ text: <>探头还没放入液体：U 形管两边液面相平（Δh = 0），没有可记的数据。把探头拖进液体里再记。</>, mood: 'think' }); return; }
    if (!stable) { setNote({ text: <>U 形管的液面还在晃动（现在 {f1(s.x)} cm），等它停稳再读数。</>, mood: 'think' }); return; }
    const rec: Rec = { n: log.length + 1, liq, dir, h, dh: reading, p, ok: true, why: '' };
    if (fault === 'uneven') { rec.ok = false; rec.why = `U 形管两侧液面原来不相平（左高右低 3.0 cm），读数偏小 6.0 cm：真实 Δh 应为 ${f1(ideal)} cm`; }
    else if (fault === 'leak') { rec.ok = false; rec.why = `装置漏气，液面差只有 ${f1(reading)} cm，远小于应有的 ${f1(ideal)} cm`; }
    const all = [...log, rec];
    setLog(all);
    if (!rec.ok) { sfx.fail(); setNote({ text: <>这一次记录无效：{rec.why}。先排除故障（点「拆下橡皮管重装」）再测。</>, mood: 'oops' }); return; }
    sfx.ding();
    const oks = all.filter((r) => r.ok);
    const dirs = maxDirsOf(oks);
    if (dirs >= 4) complete(1); // 同一深度四个方向都记过
    if (countDepths(oks, 'water') >= 3 && countDepths(oks, 'salt') >= 3) complete(2);
    const same = oks.filter((r) => r.liq === liq && r.h === h); // 同一液体、同一深度
    const other = oks.find((r) => r.liq !== liq && r.h === h); // 同一深度、别的液体
    const prev = [...oks].reverse().find((r) => r.liq === liq && Math.abs(r.h - h) >= 1); // 同种液体、别的深度
    if (same.length >= 2) setNote({ text: <>同一深度 h = {f1(h)} cm，{LIQ[liq].name}：{same.map((r) => `${DIRS[r.dir].name} ${f1(r.dh)}`).join('、')} cm——探头转了方向，Δh <b>都是 {f1(reading)} cm</b>。同一深度各个方向的压强相等。</>, mood: 'wow' });
    else if (other) setNote({ text: <>同一深度 h = {f1(h)} cm：{LIQ[other.liq].name} Δh = {f1(other.dh)} cm，{LIQ[liq].name} Δh = <b>{f1(reading)} cm</b>。{rho > LIQ[other.liq].rho ? `${LIQ[liq].name}的密度更大，Δh 更大` : `${LIQ[liq].name}的密度更小，Δh 更小`}：深度相同时，液体密度越大压强越大（p = ρgh）。</>, mood: 'wow' });
    else if (prev) setNote({ text: <>{LIQ[liq].name}：深度从 {f1(prev.h)} cm 变到 {f1(h)} cm，Δh 从 {f1(prev.dh)} cm 变到 <b>{f1(reading)} cm</b>，Δh/h = {(reading / h).toFixed(2)}（上一次 {(prev.dh / prev.h).toFixed(2)}）：深度越大压强越大，Δh 与 h 成正比。</>, mood: 'wow' });
    else setNote({ text: <>记下了：{LIQ[liq].name}，探头{DIRS[dir].name}，h = <b>{f1(h)} cm</b>，Δh = <b>{f1(reading)} cm</b>，p = ρgh = <b>{f0(p)} Pa</b>。Δh/h = {(reading / h).toFixed(2)}，正好等于 ρ液/ρ水。接着改变深度、转方向或换液体再记。</>, mood: 'happy' });
  };

  // ---------- 讲解：随每一步、每个状态变化 ----------
  const guide = (): Talk => {
    if (s.detachT > 0) return { text: <>橡皮管拆下来了：U 形管两端都通大气，两侧液面正在回到<b>相平</b>……</>, mood: 'happy' };
    if (fault === 'uneven') return { text: <>使用前 U 形管两侧液面应该相平。现在左边比右边高 3.0 cm，读数会偏小 6.0 cm：{inLiq ? `探头在 h = ${f1(h)} cm 处，读出 Δh = ${f1(reading)} cm，而真实值应是 ${f1(ideal)} cm` : '探头还在空气中，读出 Δh = −6.0 cm'}。点「拆下橡皮管重装」。</>, mood: 'oops' };
    if (fault === 'leak') return pressed
      ? { text: <>按压橡皮膜，液面差只变了 0.5 cm，<b>几乎不变</b>：压强没传到 U 形管，说明<b>漏气</b>。点「拆下橡皮管重装」把橡皮管接紧。</>, mood: 'oops' }
      : { text: <>装置漏气：{inLiq ? `探头在 h = ${f1(h)} cm 处，Δh 只有 ${f1(reading)} cm，远小于应有的 ${f1(ideal)} cm` : '按压橡皮膜时液面几乎不变'}。点「拆下橡皮管重装」排除故障。</>, mood: 'oops' };
    if (pressed) return { text: inLiq ? <>正在按压橡皮膜：Δh 从 {f1(ideal)} cm 增大到 {f1(target)} cm，松手后回到 {f1(ideal)} cm。</> : <>正在按压橡皮膜：U 形管左边液面下降、右边上升，液面差 <b>{f1(s.x)} cm</b>，松手后回到 0。</>, mood: 'think' };
    if (!inLiq) return { text: checked ? <>气密性检查通过。现在把探头<b>拖进液体里</b>：橡皮膜浸没后，U 形管两边液面就会出现高度差。</> : <>目标：用 U 形管压强计研究液体内部的压强。先做两步：①点「用手指按压橡皮膜」检查气密性——液面差明显变化说明不漏气；②把探头拖进液体里。</>, mood: 'happy' };
    if (!stable) return { text: <>U 形管的液面在动：Δh = {f1(s.x)} cm，等它停稳再读数。</>, mood: 'think' };
    const depthNote = <>深度 h 是从液面<b>竖直往下</b>量到橡皮膜中心的；橡皮膜离容器底还有 {f1(box.depth - h)} cm，那不是深度。</>;
    if (good.length === 0) return { text: <>探头在液面下 <b>h = {f1(h)} cm</b>，橡皮膜{DIRS[dir].name}，被液体压得向里凹。U 形管左边下降、右边上升，液面差 <b>Δh = {f1(reading)} cm</b>：p = ρgh = {f0(p)} Pa。{depthNote}点「记下这组数据」。</>, mood: 'happy' };
    if (maxDirs < 4) return { text: <>保持深度 h = {f1(h)} cm 不变，把探头转向上、下、左、右，每转一次记一组，看 Δh 变不变（已记 {maxDirs} 个方向）。</>, mood: 'think' };
    return { text: <>四个方向 Δh 都一样。改变深度（上下拖动探头）或换液体（盐水、酒精），每个位置记一组，看 Δh 怎么变。</>, mood: 'think' };
  };
  const summary: Talk | null = allDone && !busy && inLiq && stable && fault === 'none'
    ? { text: <>结论：液体内部向各个方向都有压强，同一深度各方向压强相等；深度越大压强越大（Δh 与 h 成正比）；深度相同时液体密度越大压强越大：<b>p = ρgh</b>。U 形管两边液面差 Δh = ρ液h/ρ水。真实实验里橡皮膜有弹性，要先凹下去才能把压强传给管内气体，所以 Δh 会比理论值略小一点。</>, mood: 'wow' }
    : null;
  const talk = note ?? summary ?? guide();

  // ---------- 画面几何 ----------
  const [wl, wr] = walls(0, box), [bl, br] = walls(box.depth, box); // 液面处、杯底处的内壁
  const yBot = SURF + box.depth * PXCM;
  const rx = wr + 7; // 深度刻度尺的左缘
  const yl = clamp(Y0 + (s.x * PXCM) / 2, YTOP + 6, YBEND - 2), yr = clamp(Y0 - (s.x * PXCM) / 2, YTOP + 6, YBEND - 2); // U 形管左、右臂的液面
  const sag = pressed ? 7 : inLiq ? Math.min(6, 1.2 + p / 400) : 0; // 橡皮膜向里凹的程度（px）
  const alen = 5 + p / 180; // 液体压强箭头长度（px）
  const tail = dir === 'down' ? { x: pos.x, y: pos.y - LB - 2 } : dir === 'up' ? { x: pos.x, y: pos.y + LB + 2 } : dir === 'left' ? { x: pos.x + LB + 2, y: pos.y } : { x: pos.x - LB - 2, y: pos.y };
  const upX = Math.min(tail.x + 56, wr - 10);
  const topX = dir === 'up' ? upX : tail.x; // 橡皮管从杯口上方出来的位置
  const tubePath = (() => {
    const t = tail;
    const d = dir === 'down' ? `M${t.x} ${t.y}V128`
      : dir === 'up' ? `M${t.x} ${t.y}C${t.x + 30} ${t.y} ${upX} ${t.y} ${upX} ${t.y - 36}V128`
        : `M${t.x} ${t.y}C${t.x} ${t.y - 20} ${t.x} ${t.y - 30} ${t.x} ${t.y - 40}V128`;
    const e = `${d}C${topX} 110 ${topX + 24} 104 ${topX + 50} 104`;
    return s.detachT > 0 ? `${e}H${XL - 52}` : `${e}H${XL - 20}Q${XL} 104 ${XL} ${YTOP + 10}`; // 拆下时管口离开左臂
  })();
  const R = (XR - XL) / 2;
  const uPath = `M${XL} ${YTOP}V${YBEND}A${R} ${R} 0 0 0 ${XR} ${YBEND}V${YTOP}`;
  const wPath = `M${XL} ${yl}V${YBEND}A${R} ${R} 0 0 0 ${XR} ${YBEND}V${yr}`;
  const fingerGap = s.pressT > 1.55 ? ((s.pressT - 1.55) / 0.25) * 30 : s.pressT < 0.25 ? ((0.25 - s.pressT) / 0.25) * 30 : 0;

  const hud = (
    <g transform="translate(14 10)">
      <rect width="316" height="74" rx="6" fill={INK} />
      <text x="12" y="23" fontSize="13" fill="#fff">深度 h <tspan fontFamily="var(--num)" fontSize="18" fontWeight="700" fill={YELLOW}>{f1(h)} cm</tspan><tspan fontSize="12" opacity="0.75">{inLiq ? '（从液面竖直往下量）' : '（探头还在空气中）'}</tspan></text>
      <text x="12" y="46" fontSize="13" fill="#fff">液面差 Δh <tspan fontFamily="var(--num)" fontSize="18" fontWeight="700" fill="#7FE0B5">{f1(reading)} cm</tspan><tspan fontSize="12" opacity="0.75">{inLiq ? `（压强计读数 ${f0(reading * 100)} Pa）` : '（两侧液面相平）'}</tspan></text>
      <text x="12" y="67" fontSize="13" fill="#fff">{inLiq ? <>p = ρgh = {rho.toFixed(1)}×10³ × 10 × {f1(h / 100)} = <tspan fontFamily="var(--num)" fontSize="16" fontWeight="700" fill="#FF8A80">{f0(p)} Pa</tspan></> : '探头入水后：p = ρgh'}</text>
    </g>
  );

  const beaker = (
    <g>
      <polygon points={`${wl},${SURF} ${bl},${yBot} ${br},${yBot} ${wr},${SURF}`} fill={LIQ[liq].color} />
      <line x1={wl} x2={wr} y1={SURF} y2={SURF} stroke={LIQ[liq].line} strokeWidth="2.5" />
      <text x={wl + 7} y={SURF - 6} fontSize="11" fill={GREY}>液面</text>
      <path d={`M${wl - 5} ${YRIM}h-8M${wl - 5} ${YRIM}L${bl - 5} ${yBot + 5}H${br + 5}L${wr + 5} ${YRIM}h8`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {/* 深度刻度尺：0 在液面，往下量 */}
      <rect x={rx} y={SURF - 8} width="22" height={box.depth * PXCM + 16} fill="#FFF6C9" stroke={INK} strokeWidth="1.5" />
      {inLiq && <rect x={rx} y={SURF} width="22" height={h * PXCM} fill={ORANGE} opacity="0.5" />}
      {inLiq && <rect x={rx} y={SURF + h * PXCM} width="22" height={(box.depth - h) * PXCM} fill={GREY} opacity="0.2" />}
      {Array.from({ length: box.depth + 1 }, (_, i) => <line key={i} x1={rx} x2={rx + (i % 5 === 0 ? 8 : 5)} y1={SURF + i * PXCM} y2={SURF + i * PXCM} stroke={INK} strokeWidth={i % 5 === 0 ? 1.4 : 0.9} />)}
      {Array.from({ length: box.depth / 5 + 1 }, (_, i) => <text key={i} x={rx + 15} y={SURF + i * 5 * PXCM + 4} fontSize="11" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{i * 5}</text>)}
      <text x={rx + 4} y={SURF - 13} fontSize="11" fill={GREY}>深度/cm</text>
      {inLiq && <line x1={pos.x} y1={pos.y} x2={rx} y2={pos.y} stroke={BLUE} strokeWidth="1.5" strokeDasharray="4 3" />}
      {inLiq && <text x={rx + 27} y={pos.y + 4} fontSize="12" fontWeight="700" fill={ORANGE}>h = {f1(h)} cm</text>}
      {inLiq && <text x={rx + 27} y={yBot + 2} fontSize="11" fill={GREY}>离底 {f1(box.depth - h)} cm</text>}
      <text x={(wl + wr) / 2} y="442" textAnchor="middle" fontSize="12" fontWeight="700">大烧杯 · {LIQ[liq].name}（ρ = {rho.toFixed(1)}×10³ kg/m³）</text>
    </g>
  );

  const rubber = (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={tubePath} stroke={INK} strokeWidth="9" />
      <path d={tubePath} stroke="#4A4853" strokeWidth="5.5" />
      <text x={(topX + 50 + XL - 20) / 2} y="96" fontSize="11" textAnchor="middle" fill={GREY}>橡皮管</text>
    </g>
  );

  const uTube = (
    <g>
      <rect x="354" y="118" width="152" height="304" rx="4" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <path d={uPath} fill="none" stroke={INK} strokeWidth="20" />
      <path d={uPath} fill="none" stroke="#EAF6FF" strokeWidth="15" />
      <path d={wPath} fill="none" stroke={RED} strokeWidth="12" />
      <path d={`M${XL - 12} ${YTOP}h24M${XR - 12} ${YTOP}h24`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      {s.detachT > 0 || <rect x={XL - 9} y={YTOP - 7} width="18" height="11" rx="2" fill="#3A3843" />}
      <text x={XR} y="105" fontSize="11" textAnchor="middle" fill={GREY}>通大气</text>
      {/* 刻度：0 在中间，两边都是厘米数 */}
      <line x1={XL + 10} x2={XR - 10} y1={Y0} y2={Y0} stroke={GREY} strokeWidth="1" strokeDasharray="3 3" />
      {Array.from({ length: 25 }, (_, i) => i - 12).map((k) => {
        const y = Y0 + k * PXCM;
        if (y < YTOP + 8 || y > YBEND - 4) return null;
        return <line key={k} x1={XL + 12} x2={XL + (k % 5 === 0 ? 24 : 18)} y1={y} y2={y} stroke={INK} strokeWidth={k % 5 === 0 ? 1.5 : 1} />;
      })}
      {[-10, -5, 0, 5, 10].map((k) => <text key={k} x={XL + 28} y={Y0 + k * PXCM + 4} fontSize="11" fontFamily="var(--num)" fontWeight="700" fill={k === 0 ? INK : GREY}>{Math.abs(k)}</text>)}
      <path d={`M${XL - 8} ${yl}h16M${XR - 8} ${yr}h16`} stroke={INK} strokeWidth="2" />
      {Math.abs(yl - yr) > 8 && (
        <g>
          <line x1={XR - 36} x2={XR - 36} y1={yr + 5} y2={yl - 5} stroke={GREEN} strokeWidth="2.5" />
          <path d={`M${XR - 36} ${yr}l-5 9h10zM${XR - 36} ${yl}l-5 -9h10z`} fill={GREEN} />
          <text x={XR - 31} y={(yl + yr) / 2 + 4} fontSize="12" fontWeight="700" fill={GREEN}>Δh</text>
        </g>
      )}
      <text x="430" y="442" textAnchor="middle" fontSize="12" fontWeight="700">U 形管压强计（管内是水）</text>
    </g>
  );

  // 探头：局部坐标里 +x 是橡皮膜朝向；膜在 x = -2 处，向 -x 方向凹进去
  const probe = (
    <g className="handle" onPointerDown={grab}>
      <g transform={`translate(${pos.x} ${pos.y}) rotate(${DIRS[dir].deg})`}>
        <rect x={-LB - 10} y="-24" width={LB + 34} height="48" fill="transparent" />
        <rect x={-LB - 2} y="-13" width={LB} height="26" rx="5" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
        <rect x="-10" y="-13" width="8" height="26" fill="#6B6874" />
        <path d={`M-2 -13Q${-2 - 2 * sag} 0 -2 13Z`} fill="#EAF6FF" />
        <path d={`M-2 -13Q${-2 - 2 * sag} 0 -2 13`} fill="none" stroke="#3A3843" strokeWidth="3" strokeLinecap="round" />
        {inLiq && !pressed && [-8, 0, 8].map((y) => <g key={y}>{arrow(6 + alen, y, 3, y, BLUE, 2)}</g>)}
        {s.pressT > 0 && (
          <g transform={`translate(${3 + fingerGap} 0)`}>
            <rect x="0" y="-8" width="46" height="16" rx="8" fill="#F6C9A0" stroke={INK} strokeWidth="2.5" />
            <rect x="4" y="-5" width="9" height="10" rx="3" fill="#fff" opacity="0.75" />
          </g>
        )}
      </g>
      {dir === 'down' || dir === 'up'
        ? <text x={pos.x + 22} y={pos.y + (dir === 'down' ? -14 : 24)} fontSize="11" fill={INK} stroke="#fff" strokeWidth="3" style={{ paintOrder: 'stroke' }}>橡皮膜</text>
        : <text x={pos.x} y={pos.y + 30} fontSize="11" textAnchor="middle" fill={INK} stroke="#fff" strokeWidth="3" style={{ paintOrder: 'stroke' }}>橡皮膜</text>}
      {pressed && <text x={pos.x} y={pos.y - 22} fontSize="12" textAnchor="middle" fontWeight="700" fill={ORANGE} stroke="#fff" strokeWidth="3" style={{ paintOrder: 'stroke' }}>手指按压</text>}
      {!touched && <circle cx={pos.x} cy={pos.y} r="22" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
    </g>
  );

  // ---------- 右侧：步骤、记录表、图像 ----------
  const steps: [string, boolean][] = [
    ['使用前：U 形管两侧液面相平', fault === 'none'],
    ['按压橡皮膜：液面差明显变化', checked],
    ['探头放入液体，改变深度，记下 Δh', good.length > 0],
    ['同一深度：探头转向上、下、左、右', maxDirs >= 2],
    ['换一种液体（盐水、酒精）再测', nLiq >= 2],
  ];
  const cur = steps.findIndex((st) => !st[1]);
  const checklist = (
    <g transform="translate(524 10)">
      <rect width="282" height="108" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">实验步骤</text>
      {steps.map(([t, ok], i) => (
        <g key={t} transform={`translate(10 ${36 + i * 16})`}>
          <rect x="0" y="-9" width="11" height="11" rx="2" fill={ok ? GREEN : '#fff'} stroke={ok ? GREEN : INK} strokeWidth="1.5" />
          {ok && <path d="M2.5 -3.5l2.2 2.4l4 -5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
          <text x="17" y="0" fontSize="12" fontWeight={i === cur ? 700 : 400} fill={ok ? GREEN : i === cur ? INK : GREY}>{i + 1}. {t}</text>
        </g>
      ))}
    </g>
  );

  const cols = [10, 30, 62, 96, 134, 180, 240];
  const rows = log.slice(-5);
  /** 由有效记录算出的 Δh/h（应该等于 ρ液/ρ水）。 */
  const slopeOf = (l: Liq) => {
    const rs = good.filter((r) => r.liq === l);
    return rs.length ? rs.reduce((a, r) => a + r.dh, 0) / rs.reduce((a, r) => a + r.h, 0) : null;
  };
  const slopeText = (['water', 'salt', 'alcohol'] as Liq[]).flatMap((l) => { const k = slopeOf(l); return k === null ? [] : [`${LIQ[l].name} ${k.toFixed(2)}`]; }).join('　');
  const table = (
    <g transform="translate(524 124)">
      <rect width="282" height="148" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">实验记录</text>
      <text x="272" y="18" fontSize="12" textAnchor="end" fill={GREY}>有效 {good.length} 组</text>
      {['次', '液体', '朝向', 'h/cm', 'Δh/cm', 'p/Pa', '判定'].map((t, i) => <text key={t} x={cols[i]} y="35" fontSize="12" fill={GREY}>{t}</text>)}
      <line x1="8" x2="274" y1="41" y2="41" stroke={INK} strokeOpacity="0.3" />
      {rows.length === 0 && <text x="10" y="60" fontSize="12" fill={GREY}>液面停稳后点「记下这组数据」</text>}
      {rows.map((r, i) => (
        <g key={r.n} fontSize="12" opacity={r.ok ? 1 : 0.6}>
          {[String(r.n), LIQ[r.liq].name, DIRS[r.dir].name.replace('朝', '')].map((c, j) => <text key={j} x={cols[j]} y={57 + i * 16}>{c}</text>)}
          {[f1(r.h), f1(r.dh), f0(r.p)].map((c, j) => <text key={j} x={cols[3 + j]} y={57 + i * 16} fontFamily="var(--num)" fontSize="13" fontWeight="700">{c}</text>)}
          <text x={cols[6]} y={57 + i * 16} fontWeight="700" fill={r.ok ? GREEN : RED}>{r.ok ? '有效' : '无效'}</text>
        </g>
      ))}
      <text x="10" y="140" fontSize="12" fill={GREY}>{slopeText ? `Δh/h：${slopeText}` : 'Δh/h 应该等于 ρ液/ρ水'}</text>
    </g>
  );

  // Δh-h 图像：每种液体过原点的直线，斜率 = ρ液/ρ水
  const GR = { x: 524, y: 280, w: 282, h: 170 };
  const gl = GR.x + 34, gr = GR.x + GR.w - 14, gt = GR.y + 30, gb = GR.y + GR.h - 28;
  const gx = (v: number) => gl + (v / 16) * (gr - gl);
  const gy = (v: number) => gb - (v / 20) * (gb - gt);
  const lineColor: Record<Liq, string> = { water: BLUE, salt: '#7B5CFF', alcohol: GREEN };
  const graph = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">Δh-h 图像</text>
      <text x={GR.x + GR.w - 10} y={GR.y + 17} fontSize="11" textAnchor="end" fill={GREY}>横轴 h/cm · 纵轴 Δh/cm</text>
      <path d={`M${gl} ${gt}V${gb}H${gr}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 5, 10, 15, 20].map((v) => <text key={v} x={gl - 5} y={gy(v) + 4} fontSize="11" textAnchor="end" fill={GREY}>{v}</text>)}
      {[0, 4, 8, 12, 16].map((v) => <text key={v} x={gx(v)} y={gb + 13} fontSize="11" textAnchor="middle" fill={GREY}>{v}</text>)}
      {(['water', 'salt', 'alcohol'] as Liq[]).map((l, i) => (
        <g key={l} transform={`translate(${gl + 10 + i * 58} ${gt + 6})`}>
          <line x1="0" x2="14" y1="4" y2="4" stroke={lineColor[l]} strokeWidth="3" strokeLinecap="round" />
          <text x="18" y="8" fontSize="11" fill={lineColor[l]} fontWeight="700">{LIQ[l].name}</text>
        </g>
      ))}
      {(['water', 'salt', 'alcohol'] as Liq[]).map((l) => {
        const rs = good.filter((r) => r.liq === l);
        const k = slopeOf(l) ?? 0;
        const two = distinct(rs.map((r) => r.h), 1) >= 2; // 两个以上不同深度才连线
        return (
          <g key={l}>
            {two && <line x1={gx(0)} y1={gy(0)} x2={gx(Math.min(16, 20 / k))} y2={gy(Math.min(20, 16 * k))} stroke={lineColor[l]} strokeWidth="2" strokeDasharray="5 3" />}
            {rs.map((r) => <circle key={r.n} cx={gx(r.h)} cy={gy(r.dh)} r="4" fill={lineColor[l]} stroke={INK} strokeWidth="1.5" />)}
          </g>
        );
      })}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用 U 形管压强计探究液体内部的压强">
      <rect width={W} height={H} fill="#FFFDF8" />
      <line x1="20" x2="510" y1={YTABLE} y2={YTABLE} stroke={INK} strokeWidth="2.5" />
      {hud}
      {beaker}
      {rubber}
      {uTube}
      {probe}
      {checklist}
      {table}
      {graph}
    </svg>
  );

  return (
    <ItemShell
      id="pressure"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <button type="button" className={`btn sm ${checked ? '' : 'sun'}`} onClick={press}>用手指按压橡皮膜</button>
          <button type="button" className="btn sm" onClick={record}>记下这组数据</button>
          {fault !== 'none' && <button type="button" className="btn sm sun" onClick={fix}>拆下橡皮管重装</button>}
          <button type="button" className="btn sm ghost" onClick={reset}>还原</button>
          <Seg value={liq} onChange={changeLiq} options={[['water', '水'], ['salt', '盐水'], ['alcohol', '酒精']]} />
          <Seg value={dir} onChange={changeDir} options={[['down', '探头朝下'], ['up', '朝上'], ['left', '朝左'], ['right', '朝右']]} />
          <Seg value={shape} onChange={changeShape} options={[['straight', '直筒'], ['tall', '细高'], ['wide', '粗矮'], ['flask', '上宽下窄']]} />
          <Seg value={fault} onChange={changeFault} options={[['none', '装置正常'], ['uneven', '故障：液面不平'], ['leak', '故障：漏气']]} />
        </>
      }
      readout={
        <Readout items={[
          ['深度 h', `${f1(h)} cm`],
          ['液面差 Δh', `${f1(reading)} cm`],
          ['液体压强 p', `${f0(p)} Pa`],
          ['探头朝向', DIRS[dir].name],
        ]} />
      }
      side={
        <Problem
          q="g 取 10 N/kg。（1）水面下 0.3 m 深处水的压强是多少？（2）在同一深度，酒精（ρ = 0.8×10³ kg/m³）的压强是多少？"
          fields={[{ label: '（1）p水', answer: 3000, unit: 'Pa' }, { label: '（2）p酒精', answer: 2400, unit: 'Pa' }]}
          hint="液体压强 p = ρgh：深度 h 用米，密度用 kg/m³。"
          solution={<p>（1）p = ρgh = 1.0×10³ kg/m³ × 10 N/kg × 0.3 m = 3000 Pa。（2）p = 0.8×10³ × 10 × 0.3 = 2400 Pa。深度相同时，液体密度越小，压强越小。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
