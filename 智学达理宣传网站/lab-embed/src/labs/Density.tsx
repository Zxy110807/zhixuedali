import { useEffect, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874', METAL = '#9AA3B5', WATER = '#A8D8F8';
const MATS = {
  stone: { name: '石块', rho: 2.5, color: '#BBA88E', vols: [12, 20, 28], wet: 1.2 }, // wet：沾水后多出的质量 g
  al: { name: '铝块', rho: 2.7, color: '#CCD3DD', vols: [10, 16, 22], wet: 0.4 },
  fe: { name: '铁块', rho: 7.9, color: '#6F7888', vols: [6, 10, 14], wet: 0.4 },
} as const;
type Mat = keyof typeof MATS;
const LINE_COLOR: Record<Mat, string> = { stone: ORANGE, al: BLUE, fe: GREEN }; // m-V 图里的线色
const WEIGHTS = [100, 50, 20, 20, 10, 5]; // 砝码盒，单位 g
const WSIZE = [[40, 28], [36, 26], [32, 24], [32, 24], [28, 20], [24, 18]]; // 砝码画多大
const E0 = 2.4, NUT = 0.4, TOL = 0.25; // 天平出厂偏差 g、螺母每调一格改变的 g、判定平衡的容差 g
const P = { x: 235, y: 125 }, ARM = 165, HANG = 135; // 横梁支点、半臂长、盘的挂绳长度
const CYL = { x: 620, hw: 28, bottom: 420, per: 2.5 }; // 量筒中心、半宽、0 mL 的 y、每 mL 占几个像素
const RIM_H = 160, RIM_ELEV = CYL.bottom - RIM_H; // 量筒口离筒底的高度（像素）和它的 y
const CYL_MAX = 60, RIM_ML = RIM_H / CYL.per; // 量程 60 mL；筒口在 64 mL 处
const EYE_BIAS = { up: -3, level: 0, down: 3 } as const; // 仰视读小、俯视读大
type Eye = keyof typeof EYE_BIAS;
const EYE_NAME = { up: '仰视', level: '平视', down: '俯视' } as const;
const EYE_DY = 16; // 眼睛比凹液面低（仰视）或高（俯视）多少像素，视线与筒壁相交处正好差 3 mL
const PHI_MAX = (8 * Math.PI) / 180, DEG_PER_G = 2; // 横梁最大偏角；每 1 g 不平衡偏 2°
const SC = { x0: 252, x1: 352 }; // 游码标尺 0 g、5 g 的位置（支点右侧，所以游码算在右边）
const NUT_X0 = 412, NUT_PX = 4, NUT_MIN = -6, NUT_MAX = 8; // 平衡螺母的零位、每格像素、可调范围
const BK = { x: 505, y: 330 }; // 烧杯底部中心的停放位置
const DISH = { x: 745, y: 236 }; // 样品盘
const MAT_OPTS = (Object.keys(MATS) as Mat[]).map((k) => [k, MATS[k].name] as [Mat, string]);
const EYE_OPTS: [Eye, string][] = [['level', '平视'], ['up', '仰视'], ['down', '俯视']];

type Where = 'dish' | 'L' | 'R' | 'cyl';
/** 器材状态：样品在哪、游码和螺母在哪、砝码怎么放、量筒里有多少水。 */
type St = {
  mat: Mat; vi: number; where: Where; b: number; wet: boolean;
  rider: number; nut: number; wL: number[]; wR: number[]; order: number[];
  v1: number; spill: number; eye: Eye; bx: number; by: number; pouring: boolean;
};
/** 记录表的一行：一种样品（材料 + 体积）的质量和体积读数，以及哪里做错了。 */
type Row = { mat: Mat; vi: number; m: number | null; mBad: string[]; v1: number | null; v1True: number | null; v1Eye: Eye | null; v2: number | null; vBad: string[]; vNote: string };
type Talk = { text: React.ReactNode; mood: 'happy' | 'think' | 'wow' | 'oops' };
type Drag = { kind: 'sample'; x: number; y: number } | { kind: 'w'; i: number; x: number; y: number } | null;

const sizeOf = (v: number) => ({ w: 22 + 0.6 * v, h: 18 + 3 * v });
const levelY = (ml: number) => CYL.bottom - ml * CYL.per;
const r1 = (x: number) => Math.round(x * 10) / 10;
const rd = (ml: number) => Math.round(ml * 2) / 2; // 量筒分度值 1 mL，估读到 0.5 mL
const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);
const maxBOf = (h: number) => Math.min(330, CYL.bottom - 40 - h); // 样品悬在最高处时底部离筒底的高度
const sumOf = (idx: number[]) => idx.reduce((a, i) => a + WEIGHTS[i], 0);
const fresh = (): St => ({ mat: 'stone', vi: 0, where: 'dish', b: 0, wet: false, rider: 1.2, nut: 0, wL: [], wR: [], order: [], v1: 0, spill: 0, eye: 'level', bx: BK.x, by: BK.y, pouring: false });
const blank = (mat: Mat, vi: number): Row => ({ mat, vi, m: null, mBad: [], v1: null, v1True: null, v1Eye: null, v2: null, vBad: [], vNote: '' });
const upsert = (rows: Row[], patch: Partial<Row> & { mat: Mat; vi: number }) => {
  const i = rows.findIndex((r) => r.mat === patch.mat && r.vi === patch.vi);
  return i < 0 ? [...rows, { ...blank(patch.mat, patch.vi), ...patch }] : rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
};
/** 这一行数据能不能用：质量、体积都记了，而且没有做错。 */
const rowOk = (r: Row) => r.m !== null && !r.mBad.length && r.v1 !== null && r.v2 !== null && !r.vBad.length && r.v2 !== r.v1;
/** 过原点的直线斜率（最小二乘）：Σ(m·V) / Σ(V²)，就是密度。 */
const slopeOf = (rows: Row[]) => {
  const v = (r: Row) => (r.v2 ?? 0) - (r.v1 ?? 0);
  return rows.reduce((a, r) => a + (r.m ?? 0) * v(r), 0) / rows.reduce((a, r) => a + v(r) * v(r), 0);
};

/** 石块慢慢浸入：液面升高又让更多部分浸入，迭代求出液面和浸入比例。 */
function solveLevel(v1: number, b: number, sh: number, vs: number) {
  let L = v1 * CYL.per, f = 0;
  for (let k = 0; k < 8; k++) {
    f = clamp((L - b) / sh, 0, 1);
    L = (v1 + vs * f) * CYL.per;
  }
  return { ml: L / CYL.per, f };
}

/** 水面超过筒口（64 mL）就溢出去：减少筒里的水，记下溢出的体积。 */
function settle(s: St): St {
  if (s.where !== 'cyl') return s;
  const vs = MATS[s.mat].vols[s.vi], sh = sizeOf(vs).h;
  let v1 = s.v1, ml = v1, f = 0;
  for (let k = 0; k < 8; k++) {
    f = clamp((ml * CYL.per - s.b) / sh, 0, 1);
    ml = v1 + vs * f;
    if (ml > RIM_ML + 1e-9) { v1 = Math.max(0, RIM_ML - vs * f); ml = RIM_ML; }
  }
  return v1 === s.v1 ? s : { ...s, v1, spill: s.spill + (s.v1 - v1) };
}

/** 样品放到哪儿：左盘、右盘、量筒里，还是样品盘。 */
const zoneOf = (x: number, y: number): Where | null =>
  Math.abs(x - 70) < 52 && y > 140 && y < 292 ? 'L'
    : Math.abs(x - 400) < 52 && y > 140 && y < 292 ? 'R'
      : Math.abs(x - CYL.x) < 46 && y < 432 ? 'cyl'
        : Math.abs(x - DISH.x) < 52 && y > 100 && y < 268 ? 'dish' : null;
/** 烧杯的尖嘴在不在量筒口上方（拖到这里就倾斜倒水）。尖嘴在 (bx + 31, by − 66)，倒水时就是绕着它转。 */
const inZone = (bx: number, by: number) => bx + 31 >= CYL.x - CYL.hw && bx + 31 <= CYL.x + CYL.hw && by - 66 <= RIM_ELEV + 4;

/** 托盘上的砝码怎么摆：从大到小排，一排放不下就叠到上一层。坐标相对托盘中心。 */
const shelf = (idx: number[]) => {
  const sorted = [...idx].sort((a, b) => WEIGHTS[b] - WEIGHTS[a] || a - b);
  const out: { i: number; x: number; y: number }[] = [];
  let cx = 0, cy = 0, rowH = 0;
  for (const i of sorted) {
    const [w, h] = WSIZE[i];
    if (cx > 0 && cx + w > 68) { cx = 0; cy += rowH; rowH = 0; }
    out.push({ i, x: cx + w / 2 - 34, y: cy });
    cx += w + 2;
    rowH = Math.max(rowH, h);
  }
  return out;
};
/** 砝码在砝码盒里的位置（底边左端）。 */
const wHome = (i: number) => (i < 3 ? { x: 682 + [0, 48, 92][i], y: 64 } : { x: 694 + [0, 40, 76][i - 3], y: 104 });

const pebble = (w: number, h: number) => {
  const a = w / 2;
  return `M${-a} ${-h * 0.2}C${-a} ${-h * 0.75} ${-a * 0.5} ${-h} 0 ${-h}C${a * 0.6} ${-h} ${a} ${-h * 0.7} ${a} ${-h * 0.3}C${a} ${-h * 0.05} ${a * 0.6} 0 0 0C${-a * 0.7} 0 ${-a} ${-h * 0.05} ${-a} ${-h * 0.2}Z`;
};

/** 样品：原点在底边中心。石块是鹅卵石，铝块和铁块是金属块。 */
function Sample({ mat, v, wet }: { mat: Mat; v: number; wet: boolean }) {
  const { w, h } = sizeOf(v);
  return (
    <g>
      {mat === 'stone' ? (
        <>
          <path d={pebble(w, h)} fill={MATS.stone.color} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <circle cx={-w * 0.15} cy={-h * 0.65} r="3" fill="#8F7F69" />
          <circle cx={w * 0.12} cy={-h * 0.35} r="2.5" fill="#8F7F69" />
        </>
      ) : (
        <>
          <rect x={-w / 2} y={-h} width={w} height={h} rx="4" fill={MATS[mat].color} stroke={INK} strokeWidth="3" />
          <rect x={-w / 2 + 5} y={-h + 6} width="4" height={h - 12} rx="2" fill="#fff" opacity="0.55" />
        </>
      )}
      {wet && [[-0.25, 0.8], [0.2, 0.55], [-0.1, 0.25]].map(([dx, dy], i) => <circle key={i} cx={dx * w} cy={-dy * h} r="2.6" fill="#8EC7F0" stroke="#2F5BEA" strokeWidth="1" />)}
    </g>
  );
}

/** 砝码：原点在底边中心。 */
function Weight({ i }: { i: number }) {
  const [w, h] = WSIZE[i];
  return (
    <g>
      <rect x={-w / 2} y={-h} width={w} height={h} rx="3" fill={METAL} stroke={INK} strokeWidth="2.5" />
      <rect x={-w / 2 + 3} y={-h + 3} width={w - 6} height="3" rx="1.5" fill="#fff" opacity="0.55" />
      <text y={-h / 2 + 5} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">{WEIGHTS[i]}</text>
    </g>
  );
}

export default function Density() {
  const svg = useRef<SVGSVGElement>(null);
  const [st, setSt] = useState<St>(fresh);
  const [log, setLog] = useState<Row[]>([]);
  const [note, setNote] = useState<Talk | null>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [act, setAct] = useState(true);
  const [, force] = useState(0);
  const beam = useRef({ phi: 0, v: 0 }); // 横梁转角（弧度，＞0 左端下沉）和角速度
  const held = useRef(false); // 烧杯是不是正被拿着
  const pourSnd = useRef(0); // 倒水声：每倒出 1 mL 响一下
  const stRef = useRef(st);
  stRef.current = st;
  const { tasks, complete } = useTasks('density', [
    '游码归零，调平衡螺母，直到指针指在分度盘中央',
    '左物右码：砝码从大到小加，最后移游码，称出质量并记录',
    '倒适量水，排水法测体积并记录；同种样品换体积测满 3 组，连出 m-V 直线',
    '算出练一练里的答案',
  ]);

  const sm = MATS[st.mat], sv = sm.vols[st.vi], sz = sizeOf(sv);
  const mass = r1(sm.rho * sv + (st.wet ? sm.wet : 0)); // 样品此刻的质量（沾水就多 wet 克）
  const sumL = sumOf(st.wL), sumR = sumOf(st.wR);
  const onPan = st.where === 'L' || st.where === 'R';
  // 左盘 − 右盘（含游码）＋ 天平自身的偏差 − 螺母调掉的偏差。＞0：左端下沉，指针偏左
  const d = r1((st.where === 'L' ? mass : 0) + sumL - (st.where === 'R' ? mass : 0) - sumR - st.rider + E0 - st.nut * NUT);
  const balanced = Math.abs(d) <= TOL;
  const zero = r1(E0 - st.nut * NUT); // 空载、游码归零时天平还偏多少
  const lev = st.where === 'cyl' ? solveLevel(st.v1, st.b, sz.h, sv) : { ml: st.v1, f: 0 };
  const read = rd(lev.ml + EYE_BIAS[st.eye]); // 现在的读数
  const row = log.find((r) => r.mat === st.mat && r.vi === st.vi);
  const dRef = useRef(0);
  dRef.current = d;

  // 任务一：空载、游码归零、指针指在中央
  useEffect(() => {
    if (!tasks[0].done && st.where === 'dish' && !st.wL.length && !st.wR.length && st.rider === 0 && Math.abs(zero) <= TOL) {
      sfx.ding();
      complete(0);
    }
  }, [tasks, st.where, st.wL, st.wR, st.rider, zero, complete]);

  // 横梁是个带阻尼的摆：指针摆几下才停。顺便处理倒水和烧杯放回原位。
  useRaf(act, (dt) => {
    const b = beam.current, s = stRef.current;
    const eq = clamp(dRef.current * DEG_PER_G * (Math.PI / 180), -PHI_MAX, PHI_MAX);
    const n = Math.max(1, Math.round(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) {
      b.v += (49 * (eq - b.phi) - 4.2 * b.v) * h;
      b.phi += b.v * h;
    }
    // 状态更新一律写成「在最新状态上改」：拖动烧杯的更新和这里的更新会排进同一批，
    // 用快照整体覆盖的话，手跟到一半的位置会被这一帧的旧快照抹掉（倒水时烧杯就不跟手了）。
    let busy = held.current; // 拿着烧杯时循环不能停：它一停，拖进倒水区也没人在帧里把水倒下去
    if (s.pouring) {
      busy = true;
      if (s.v1 >= CYL_MAX) {
        setSt((x) => (x.pouring ? { ...x, pouring: false } : x));
        setNote({ text: <>量筒已经倒到 {CYL_MAX} mL（量程上限），不能再倒了。</>, mood: 'think' });
      } else {
        setSt((x) => {
          if (!x.pouring) return x;
          const nv = Math.min(CYL_MAX, x.v1 + 14 * dt); // 每秒 14 mL，按帧累加：若按 0.5 mL 取整，60 Hz 下每帧只倒 0.23 mL，到不了下一格，水就永远不动
          return nv > x.v1 ? settle({ ...x, v1: nv }) : x;
        });
        pourSnd.current += 14 * dt;
        if (pourSnd.current >= 1) { pourSnd.current = 0; sfx.pour(0.12); }
      }
    } else pourSnd.current = 0;
    if (!held.current && (s.bx !== BK.x || s.by !== BK.y)) {
      setSt((x) => {
        const dx = BK.x - x.bx, dy = BK.y - x.by, l = Math.hypot(dx, dy), step = 560 * dt;
        if (l < 1e-6) return x.pouring ? { ...x, pouring: false } : x;
        return l <= step ? { ...x, bx: BK.x, by: BK.y, pouring: false } : { ...x, pouring: false, bx: x.bx + (dx / l) * step, by: x.by + (dy / l) * step };
      });
      busy = true;
    }
    if (!busy && Math.abs(b.phi - eq) < 0.0004 && Math.abs(b.v) < 0.003) setAct(false);
    force((k) => k + 1);
  });

  // ---------- 拖动：平衡螺母、游码、样品、砝码、烧杯 ----------
  const wake = () => setAct(true);
  const grabNut = (e: React.PointerEvent) => {
    setNote(null);
    wake();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const n = clamp(Math.round((p.x - NUT_X0) / NUT_PX), NUT_MIN, NUT_MAX);
      if (n !== stRef.current.nut) {
        sfx.tick((n - NUT_MIN) / (NUT_MAX - NUT_MIN));
        setSt((s) => ({ ...s, nut: n }));
      }
    });
  };
  const grabRider = (e: React.PointerEvent) => {
    setNote(null);
    wake();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const r = clamp(Math.round((p.x - SC.x0) / 4) * 0.2, 0, 5); // 标尺分度值 0.2 g
      if (r !== stRef.current.rider) {
        sfx.tick(r / 5);
        setSt((s) => ({ ...s, rider: r }));
      }
    });
  };
  const grabSample = (e: React.PointerEvent) => {
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const s0 = stRef.current, sh = sizeOf(MATS[s0.mat].vols[s0.vi]).h;
    const phi = beam.current.phi, cs = Math.cos(phi), sn = Math.sin(phi);
    const home = s0.where === 'L' ? { x: P.x - ARM * cs, y: P.y + ARM * sn + HANG }
      : s0.where === 'R' ? { x: P.x + ARM * cs, y: P.y - ARM * sn + HANG }
        : s0.where === 'cyl' ? { x: CYL.x, y: CYL.bottom - s0.b } : DISH;
    const off = { x: home.x - p0.x, y: home.y - p0.y }; // 抓住样品的位置离它的底边中心多远
    let moved = false;
    sfx.tap();
    setNote(null);
    wake();
    // 从托盘或样品盘上拿起来：先离盘（天平马上有反应），跟着手走
    if (s0.where !== 'cyl') {
      setDrag({ kind: 'sample', x: home.x, y: home.y });
      setSt((s) => ({ ...s, where: 'dish' }));
    }
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      if (Math.hypot(p.x - p0.x, p.y - p0.y) > 3) moved = true;
      const s = stRef.current;
      if (s.where === 'cyl') {
        if (moved && Math.abs(p.x - CYL.x) > 60) {
          // 横向拖出量筒：从水里拿出来（沾水）
          const wet = s.wet || solveLevel(s.v1, s.b, sh, MATS[s.mat].vols[s.vi]).f > 0;
          setSt(settle({ ...s, where: 'dish', b: 0, wet }));
          setDrag({ kind: 'sample', x: p.x + off.x, y: p.y + off.y });
        } else setSt((x) => settle({ ...x, b: clamp(CYL.bottom - (p.y + off.y), 0, maxBOf(sh)) }));
      } else setDrag({ kind: 'sample', x: p.x + off.x, y: p.y + off.y });
    }, (ev) => {
      const s = stRef.current, p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const z = moved ? zoneOf(p.x, p.y) : s.where === 'cyl' ? 'cyl' : 'dish';
      setDrag(null);
      if (z === 'cyl') {
        if (s.where !== 'cyl') sfx.pop();
        setSt((x) => settle({ ...x, where: 'cyl', b: clamp(CYL.bottom - (p.y + off.y), 0, maxBOf(sh)) }));
        return;
      }
      const wet = s.wet || (s.where === 'cyl' && solveLevel(s.v1, s.b, sh, MATS[s.mat].vols[s.vi]).f > 0);
      if (z === 'L' || z === 'R') {
        if ((z === 'L' && s.wL.length) || (z === 'R' && s.wR.length)) {
          sfx.fail();
          setSt((x) => ({ ...x, where: 'dish', b: 0, wet }));
          setNote({ text: <>这个盘里已经有砝码了，样品和砝码不能放在同一个盘里。样品已放回样品盘。</>, mood: 'oops' });
          return;
        }
        sfx.thud();
        setSt((x) => ({ ...x, where: z, b: 0, wet }));
        return;
      }
      if (moved) sfx.pop();
      setSt((x) => ({ ...x, where: 'dish', b: 0, wet }));
      if (moved) setNote({ text: <>样品放回样品盘了。把它拖到<b>左盘</b>上才能称质量，拖到量筒上方可以测体积。</>, mood: 'happy' });
    });
  };

  const wPos = (s: St, i: number) => (s.wL.includes(i) ? 'L' : s.wR.includes(i) ? 'R' : 'box');
  const place = (i: number, to: 'box' | 'L' | 'R') => {
    const s = stRef.current, from = wPos(s, i);
    if (to === from) return;
    if ((to === 'L' && s.where === 'L') || (to === 'R' && s.where === 'R')) {
      sfx.fail();
      setNote({ text: <>这个盘里已经放着样品了，砝码和样品不能放在同一个盘里。{s.where === 'L' ? '样品在左盘，砝码应该放到右盘。' : '样品在右盘，砝码应该放到左盘。'}</>, mood: 'oops' });
      return;
    }
    setSt((x) => {
      const wL = x.wL.filter((k) => k !== i), wR = x.wR.filter((k) => k !== i);
      if (to === 'L') wL.push(i);
      else if (to === 'R') wR.push(i);
      const order = x.order.filter((k) => k !== i);
      return { ...x, wL, wR, order: to === 'box' ? order : [...order, i] };
    });
    if (to === 'box') sfx.pop();
    else sfx.thud();
    wake();
    setNote(null);
  };
  const grabWeight = (i: number) => (e: React.PointerEvent) => {
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    let moved = false;
    sfx.tap();
    setDrag({ kind: 'w', i, x: p0.x, y: p0.y });
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      if (Math.hypot(p.x - p0.x, p.y - p0.y) > 4) moved = true;
      setDrag({ kind: 'w', i, x: p.x, y: p.y });
    }, (ev) => {
      const s = stRef.current, p = svgPoint(svg.current, ev.clientX, ev.clientY), from = wPos(s, i);
      setDrag(null);
      // 点一下：从盒里夹到「不是放样品的那个盘」上；再点一下放回盒里
      if (!moved) { place(i, from === 'box' ? (s.where === 'R' ? 'L' : 'R') : 'box'); return; }
      const z = Math.abs(p.x - 70) < 50 && p.y > 150 && p.y < 292 ? 'L' : Math.abs(p.x - 400) < 50 && p.y > 150 && p.y < 292 ? 'R' : 'box';
      place(i, z);
    });
  };
  const grabBeaker = (e: React.PointerEvent) => {
    const p0 = svgPoint(svg.current, e.clientX, e.clientY);
    const off = { x: stRef.current.bx - p0.x, y: stRef.current.by - p0.y };
    held.current = true;
    sfx.tap();
    setNote(null);
    wake();
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      const bx = clamp(p.x + off.x, 468, 596), by = clamp(p.y + off.y, 236, 332);
      setSt((s) => ({ ...s, bx, by, pouring: inZone(bx, by) && s.v1 < CYL_MAX }));
    }, () => {
      held.current = false;
      wake();
    }, () => {
      held.current = false; // 拖拽被取消（手指被系统收走）：同样松手
      wake();
    });
  };

  // ---------- 换样品、擦干、还原 ----------
  const swap = (mat: Mat, vi: number) => {
    if (mat === st.mat && vi === st.vi) return;
    sfx.tap();
    wake();
    setSt((s) => settle({ ...s, mat, vi, where: 'dish', b: 0, wet: false }));
    setNote({ text: <>样品换成了{MATS[mat].name}（{MATS[mat].vols[vi]} cm³），已放回样品盘。</>, mood: 'happy' });
  };
  const dry = () => {
    sfx.tap();
    setSt((s) => ({ ...s, wet: false }));
    setNote({ text: <>用纸巾把样品表面的水擦干了。真实实验里也要擦干——不过更好的做法是按正确顺序：<b>先称质量，再测体积</b>。</>, mood: 'happy' });
  };
  const reset = () => {
    sfx.tap();
    wake();
    setSt(fresh());
    beam.current = { phi: 0, v: 0 };
    setDrag(null);
    setNote(null);
  };
  const clearLog = () => {
    sfx.tap();
    setLog([]);
    setNote(null);
  };
  // ---------- 记录：质量、V₁、V₂ ----------
  const recordM = () => {
    const s = stRef.current, m = MATS[s.mat], v = m.vols[s.vi];
    if (s.where !== 'L' && s.where !== 'R') {
      sfx.fail();
      setNote({ text: <>样品现在不在天平上，读不出质量。先把它拖到<b>左盘</b>。</>, mood: 'think' });
      return;
    }
    const trueM = r1(m.rho * v + (s.wet ? m.wet : 0));
    const L = (s.where === 'L' ? trueM : 0) + sumOf(s.wL), R = (s.where === 'R' ? trueM : 0) + sumOf(s.wR) + s.rider;
    const dd = r1(L - R + E0 - s.nut * NUT);
    if (Math.abs(dd) > TOL) {
      sfx.fail();
      setNote({ text: <>天平还没平衡：指针{dd > 0 ? '偏左' : '偏右'} {f1(Math.abs(dd))} g，没指在分度盘中央，这时读数不准。{dd > 0 ? '砝码不够：加砝码，或把游码向右移。' : '砝码多了：减砝码，或把游码向左移。'}</>, mood: 'oops' });
      return;
    }
    const swapped = s.where === 'R'; // 砝码在左盘、样品在右盘
    const val = r1(swapped ? sumOf(s.wL) - s.rider : sumOf(s.wR) + s.rider);
    const zeroErr = r1(E0 - s.nut * NUT);
    const bad: string[] = [];
    if (swapped) bad.push('左码右物');
    if (Math.abs(zeroErr) > TOL) bad.push('没调平');
    if (s.wet) bad.push('沾水');
    const order = s.order.map((i) => WEIGHTS[i]);
    const desc = order.every((x, i) => i === 0 || order[i - 1] >= x);
    setLog((rows) => upsert(rows, { mat: s.mat, vi: s.vi, m: val, mBad: bad }));
    wake();
    if (bad.length) {
      sfx.fail();
      const why = [
        swapped ? `砝码在左盘、样品在右盘，放反了：平衡时「砝码 = 样品 + 游码」，所以 m = ${sumOf(s.wL)} − ${f1(s.rider)} = ${f1(val)} g，而样品的真实质量是 ${f1(m.rho * v)} g` : '',
        Math.abs(zeroErr) > TOL ? `天平没调平：空载时指针${zeroErr > 0 ? '偏左' : '偏右'} ${f1(Math.abs(zeroErr))} g，称量时这 ${f1(Math.abs(zeroErr))} g 也算进了读数，质量${zeroErr > 0 ? '偏大' : '偏小'}` : '',
        s.wet ? `样品表面沾着水，多了约 ${m.wet} g，质量偏大，算出的密度也会偏大。应该先称质量、再测体积` : '',
      ].filter(Boolean).join('；');
      setNote({ text: <>这组质量数据有问题：{why}。</>, mood: 'oops' });
      return;
    }
    complete(1);
    sfx.ding();
    setNote({
      text: <>记下了：m = 砝码 {sumOf(s.wR)} g + 游码 {f1(s.rider)} g = <b>{f1(val)} g</b>。{desc ? `砝码是按 ${order.join(' → ')} g 从大到小加的，最后移动游码，顺序正确。` : `砝码是按 ${order.join(' → ')} g 加的，没有从大到小：先试大的可以少走弯路。`}</>,
      mood: desc ? 'wow' : 'happy',
    });
  };

  const recordV1 = () => {
    const s = stRef.current, v = MATS[s.mat].vols[s.vi];
    if (s.where === 'cyl' && solveLevel(s.v1, s.b, sizeOf(v).h, v).f > 0) {
      sfx.fail();
      setNote({ text: <>样品已经浸在水里了，这时读到的是 V₂。V₁ 是<b>放入样品之前</b>水的体积，得把样品取出来再读。</>, mood: 'oops' });
      return;
    }
    if (s.v1 <= 0) {
      sfx.fail();
      setNote({ text: <>量筒里还没有水。把烧杯拖到量筒口上方倒一些水。</>, mood: 'think' });
      return;
    }
    const bias = EYE_BIAS[s.eye], val = rd(s.v1 + bias);
    setLog((rows) => upsert(rows, { mat: s.mat, vi: s.vi, v1: val, v1True: s.v1, v1Eye: s.eye, v2: null, vBad: [], vNote: '' }));
    if (bias === 0) {
      sfx.tap();
      setNote({ text: <>记下了：V₁ = <b>{f1(val)} mL</b>（平视，视线与凹液面底部相平）。接着把样品拖到量筒上方，用细线系住慢慢浸没。</>, mood: 'happy' });
    } else {
      sfx.fail();
      setNote({ text: <>{EYE_NAME[s.eye]}读数：读成 {f1(val)} mL，实际液面是 {f1(s.v1)} mL，{bias < 0 ? '偏小' : '偏大'} {Math.abs(bias)} mL。读量筒时视线要与凹液面底部相平。</>, mood: 'oops' });
    }
  };

  const recordV2 = () => {
    const s = stRef.current, m = MATS[s.mat], v = m.vols[s.vi];
    const cur = log.find((r) => r.mat === s.mat && r.vi === s.vi);
    if (s.where !== 'cyl') {
      sfx.fail();
      setNote({ text: <>样品还没放进量筒，量筒里只有水，没有 V₂ 可读。</>, mood: 'think' });
      return;
    }
    const lv = solveLevel(s.v1, s.b, sizeOf(v).h, v);
    if (lv.f <= 0) {
      sfx.fail();
      setNote({ text: <>样品还悬在水面上方，一点也没浸入水中。把它慢慢往下放。</>, mood: 'think' });
      return;
    }
    if (!cur || cur.v1 === null || cur.v1True === null || cur.v1Eye === null) {
      sfx.fail();
      setNote({ text: <>先读 V₁（放入样品<b>之前</b>水的体积），再读 V₂。点「记 V₁」。</>, mood: 'think' });
      return;
    }
    if (Math.abs(cur.v1True - s.v1) > 1e-6) {
      sfx.fail();
      setNote({ text: <>记下 V₁ = {f1(cur.v1)} mL 之后，量筒里的水又变了（现在是 {f1(s.v1)} mL）。原来的 V₁ 作废了，请重新读 V₁。</>, mood: 'oops' });
      return;
    }
    const bias = EYE_BIAS[s.eye], val = rd(lv.ml + bias), V = r1(val - cur.v1);
    const bad: string[] = [];
    if (lv.f < 0.999) bad.push('没浸没');
    if (s.spill > 0) bad.push('溢水');
    else if (lv.ml > CYL_MAX + 0.01) bad.push('超量程');
    const b1 = EYE_BIAS[cur.v1Eye];
    let vNote = '';
    if (b1 !== 0 || bias !== 0) {
      if (b1 === bias) vNote = '两次读数的视线偏差正好抵消';
      else bad.push('视线不平');
    }
    const all = upsert(log, { mat: s.mat, vi: s.vi, v2: val, vBad: bad, vNote });
    setLog(all);
    const why = [
      lv.f < 0.999 ? `样品只浸入了 ${Math.round(lv.f * 100)}%，只排开 ${f1(v * lv.f)} cm³ 的水（它的体积是 ${v} cm³）。要一直放到完全浸没` : '',
      s.spill > 0 ? `水从量筒口溢出了 ${f1(s.spill)} mL！水太多，${m.name}放进去后水面超过了量程。重新倒水：它的体积是 ${v} cm³，水不要超过 ${CYL_MAX - v} mL，还要能浸没它` : '',
      s.spill <= 0 && lv.ml > CYL_MAX + 0.01 ? `水面升到 ${f1(lv.ml)} mL，超过了量程 ${CYL_MAX} mL，读数不可靠。重新倒少一点水` : '',
      vNote ? `V₁ 和 V₂ 都是${EYE_NAME[s.eye]}读的，各${bias < 0 ? '偏小' : '偏大'} ${Math.abs(bias)} mL，相减时正好抵消，体积仍然正确——不过每次读数还是要平视` : '',
      bad.includes('视线不平') ? `V₁ 是${EYE_NAME[cur.v1Eye]}读的（${f1(cur.v1)} mL），V₂ 是${EYE_NAME[s.eye]}读的（${f1(val)} mL），两次视线不同，偏差没有抵消：V = ${f1(V)} cm³，比真实体积 ${v} cm³ ${V > v ? '大' : '小'} ${f1(Math.abs(V - v))} cm³，密度${V > v ? '偏小' : '偏大'}` : '',
    ].filter(Boolean).join('；');
    if (bad.length) {
      sfx.fail();
      setNote({ text: <>这组体积数据有问题：{why}。</>, mood: 'oops' });
      return;
    }
    const done = all.filter((r) => r.mat === s.mat && rowOk(r)).length;
    if (done >= 3) { complete(2); sfx.success(); } else sfx.ding();
    const rho = cur.m !== null && V ? cur.m / V : null;
    setNote({
      text: <>记下了：V = V₂ − V₁ = {f1(val)} − {f1(cur.v1)} = <b>{f1(V)} cm³</b>。{rho !== null ? <>ρ = m / V = {f1(cur.m!)} g ÷ {f1(V)} cm³ = <b>{f2(rho)} g/cm³</b> = {fmt(rho * 1000, 0)} kg/m³。</> : '这一行还缺质量：把样品擦干后放到天平上称，再记一次。'}{why ? `（${why}。）` : ''}{done >= 3 ? `同种样品已有 ${done} 组有效数据，看 m-V 图。` : ''}</>,
      mood: done >= 3 ? 'wow' : 'happy',
    });
  };
  // ---------- 讲解：每一步、每个状态都有话说 ----------
  const name = `${sm.name}（${sv} cm³）`;
  const empty = st.where === 'dish' && !st.wL.length && !st.wR.length;
  const hasM = row?.m != null, hasV1 = row?.v1 != null, hasV2 = row?.v2 != null;
  const okRows = (m: Mat) => log.filter((r) => r.mat === m && rowOk(r));
  const guide = (): Talk => {
    if (!tasks[0].done) {
      if (!empty) return { text: <>天平上还放着东西。调平要在<b>空载</b>时做：先把样品放回样品盘、砝码放回砝码盒。</>, mood: 'think' };
      if (st.rider !== 0 && balanced) return { text: <>指针指在中央了——但游码还在 {f1(st.rider)} g 处，正好抵消了天平本身的偏差。调平必须<b>先把游码移到零刻度线</b>。</>, mood: 'oops' };
      if (st.rider !== 0) return { text: <>称量前先检查：游码现在在 {f1(st.rider)} g 处，把它拖回<b>零刻度线</b>；指针现在偏{d > 0 ? '左' : '右'} {f1(Math.abs(d))} g。</>, mood: 'happy' };
      if (balanced) return { text: <>天平调平了：空载、游码归零，指针指在分度盘中央（平衡螺母一共右移了 {st.nut} 格）。现在可以称量。</>, mood: 'wow' };
      return { text: <>游码已归零，指针<b>偏{d > 0 ? '左' : '右'}</b> {f1(Math.abs(d))} g：横梁{d > 0 ? '左' : '右'}端下沉。平衡螺母要向{d > 0 ? '右' : '左'}调（口诀：左偏右调、右偏左调），每调一格改变 {NUT} g。</>, mood: 'think' };
    }
    if (!hasM) {
      if (st.where === 'dish') return { text: <>把{name}拖到<b>左盘</b>（左物右码）。再用镊子夹砝码：先放大的，指针偏右说明砝码大了，取下换小的；最后移动游码。</>, mood: 'happy' };
      if (st.where === 'cyl') return { text: <>样品还在量筒里。称质量要在测体积<b>之前</b>：先把它放回样品盘（沾了水就点「用纸巾擦干」），再放到左盘。</>, mood: 'think' };
      if (st.where === 'R') return { text: <>样品在右盘、砝码在左盘——放反了（左码右物）。平衡时「砝码 = 样品 + 游码」，读数要相减，和课本上的「左物右码」不一样。把样品换到左盘再称。</>, mood: 'oops' };
      if (balanced) return { text: <>天平平衡了：砝码 {sumR} g + 游码 {f1(st.rider)} g = <b>{f1(sumR + st.rider)} g</b>。游码的读数看它<b>左边缘</b>对着标尺的刻度（分度值 0.2 g）。点「记质量 m」。{st.wet ? '注意：这个样品是从水里拿出来的，表面沾着水。' : ''}</>, mood: 'wow' };
      if (d > 0) {
        const box = WEIGHTS.map((v, i) => ({ v, i })).filter((o) => !st.wR.includes(o.i) && !st.wL.includes(o.i));
        const next = box.filter((o) => o.v <= d + 1e-9).sort((a, b) => b.v - a.v)[0];
        return { text: <>指针偏左 {f1(d)} g：砝码不够。{next ? `还差 ${f1(d)} g，下一个该试 <b>${next.v} g</b> 的砝码。` : `只差 ${f1(d)} g，已经没有更小的砝码了：<b>把游码移到 ${f1(d)} g</b>。`}</>, mood: 'think' };
      }
      const smallest = [...st.wR].sort((a, b) => WEIGHTS[a] - WEIGHTS[b])[0];
      return { text: <>指针偏右 {f1(-d)} g：砝码多了。{smallest !== undefined ? `取下最小的 <b>${WEIGHTS[smallest]} g</b> 砝码换小一档，或者把游码向左移。` : '把游码向左移。'}</>, mood: 'think' };
    }
    if (!hasV2) {
      if (st.where !== 'cyl' && !hasV1) {
        if (st.v1 <= 0) return { text: <>质量 m = {f1(row!.m!)} g 记好了。接着测体积：把烧杯拖到量筒口上方，倒入<b>适量</b>的水——要能浸没{name}，放入后水面又不能超过量程 {CYL_MAX} mL。</>, mood: 'happy' };
        return { text: <>量筒里现在有 {f1(st.v1)} mL 水。读数时视线要与凹液面底部相平（现在是{EYE_NAME[st.eye]}），然后点「记 V₁」。</>, mood: 'think' };
      }
      if (st.where !== 'cyl') return { text: <>V₁ = {f1(row!.v1!)} mL 记好了。把{name}从天平上取下来，拖到量筒上方，再用细线系住<b>慢慢</b>往下放。</>, mood: 'happy' };
      if (lev.f <= 0) return { text: <>样品悬在水面上，液面还是 {f1(lev.ml)} mL。慢慢往下放：浸入越多，液面升得越高。</>, mood: 'think' };
      if (lev.f < 1) return { text: <>浸入了 {Math.round(lev.f * 100)}%，排开 {f1(sv * lev.f)} cm³ 的水，液面升到 {f1(lev.ml)} mL。还没完全浸没，继续往下放。</>, mood: 'think' };
      if (st.spill > 0) return { text: <>水从量筒口溢出来了！水太多，{name}放进去后水面超过了量程。点「还原器材」重新倒水：它的体积是 {sv} cm³，水不要超过 {CYL_MAX - sv} mL。</>, mood: 'oops' };
      return { text: <>完全浸没，液面稳定在 {f1(lev.ml)} mL：V = V₂ − V₁ = {f1(lev.ml)} − {f1(row!.v1!)} = <b>{f1(lev.ml - row!.v1!)} cm³</b>。现在视线是{EYE_NAME[st.eye]}，点「记 V₂」。</>, mood: 'wow' };
    }
    const V = row!.v2! - row!.v1!, rho = row!.m! / V;
    const tail = <>{f1(row!.m!)} g ÷ {f1(V)} cm³ = <b>{f2(rho)} g/cm³</b> = {fmt(rho * 1000, 0)} kg/m³。</>;
    if (!rowOk(row!)) return { text: <>这一行数据有错（{[...row!.mBad, ...row!.vBad].join('、')}）：ρ = m / V = {tail}改正后重新测一遍。</>, mood: 'oops' };
    const ok = okRows(st.mat), others = (Object.keys(MATS) as Mat[]).filter((m) => m !== st.mat && okRows(m).length >= 2);
    if (ok.length < 3) return { text: <>这一组记好了：ρ = m / V = {tail}{ok.length === 1 ? '在下方选同一种样品的另一种体积，再测一组，看 m-V 图上的两个点。' : '再换一种体积测第三组，看三个点是不是落在同一条过原点的直线上。'}</>, mood: 'happy' };
    return {
      text: <>{sm.name}的 {ok.length} 组数据在 m-V 图上连成一条<b>过原点的直线</b>，斜率 = m / V = <b>{f2(slopeOf(ok))} g/cm³</b>，就是它的密度：同种物质，质量与体积成正比。{others.length ? `对比：${others.map((m) => `${MATS[m].name} ${f2(slopeOf(okRows(m)))}`).join('、')} g/cm³，直线更陡，斜率不同——密度是物质的一种特性。` : '再换一种材料（铝块或铁块）测两组，比一比谁的直线更陡。'}</>,
      mood: 'wow',
    };
  };
  const kNow = okRows(st.mat).length >= 3 ? slopeOf(okRows(st.mat)) : null;
  const others = (Object.keys(MATS) as Mat[]).filter((m) => m !== st.mat && okRows(m).length >= 2);
  const summary: Talk | null = tasks[0].done && tasks[1].done && tasks[2].done && st.where === 'dish' && kNow !== null
    ? {
      text: <>结论：同种物质，质量与体积成正比，m-V 图像是<b>过原点的直线</b>，斜率 = m / V = ρ（{sm.name} {f2(kNow)} g/cm³ = {fmt(kNow * 1000, 0)} kg/m³）。{others.length ? `${others.map((m) => `${MATS[m].name}的斜率是 ${f2(slopeOf(okRows(m)))}`).join('、')}，不同物质斜率不同。` : '换一种材料再测，直线会更陡或更平。'}测固体密度的要点：<b>先调平、左物右码称质量，再倒适量水用排水法测体积</b>；读量筒时视线与凹液面底部相平。</>,
      mood: 'wow',
    }
    : null;
  const talk = note ?? summary ?? guide();

  // 画面上要显示的「当前这组」数字：优先用天平/量筒上的实时读数，其次用已记录的
  const mLive = onPan ? r1(st.where === 'L' ? sumR + st.rider : sumL - st.rider) : null;
  const mShow = mLive ?? row?.m ?? null;
  const vLive = st.where === 'cyl' && lev.f > 0 && row?.v1 != null ? r1(read - row.v1) : null;
  const vShow = row?.v1 != null && row.v2 != null ? r1(row.v2 - row.v1) : vLive;
  const rho = mShow !== null && vShow !== null && vShow > 0 ? mShow / vShow : null;
  // ---------- 画面几何 ----------
  const phi = beam.current.phi, deg = (-phi * 180) / Math.PI; // 左端下沉时横梁逆时针转
  const panL = { x: P.x - ARM * Math.cos(phi), y: P.y + ARM * Math.sin(phi) + HANG };
  const panR = { x: P.x + ARM * Math.cos(phi), y: P.y - ARM * Math.sin(phi) + HANG };
  const draggingW = (i: number) => drag?.kind === 'w' && drag.i === i;
  const ly = levelY(lev.ml);
  const tickX = (i: number) => SC.x0 + ((SC.x1 - SC.x0) * i) / 25; // 标尺上第 i 个 0.2 g
  const rx = tickX(Math.round(st.rider / 0.2)), nx = NUT_X0 + st.nut * NUT_PX;
  // 分度盘上的点：a 是指针偏离竖直方向的角度（度，＞0 向左），r 是到支点的距离
  const dx = (a: number, r: number) => P.x + r * Math.sin((a * Math.PI) / 180);
  const dy = (a: number, r: number) => P.y - r * Math.cos((a * Math.PI) / 180);
  const pt = (a: number, r: number) => `${dx(a, r).toFixed(1)} ${dy(a, r).toFixed(1)}`;

  const pan = (c: { x: number; y: number }) => (
    <g>
      <path d={`M${c.x} ${c.y - HANG}L${c.x - 36} ${c.y}M${c.x} ${c.y - HANG}L${c.x + 36} ${c.y}`} stroke={INK} strokeWidth="1.8" fill="none" />
      <path d={`M${c.x - 40} ${c.y}h80q-3 9 -14 9h-52q-11 0 -14 -9z`} fill={METAL} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
    </g>
  );
  const panWeights = (list: number[], c: { x: number; y: number }) =>
    shelf(list).map((o) => !draggingW(o.i) && <g key={o.i} transform={`translate(${c.x + o.x} ${c.y - o.y})`}><Weight i={o.i} /></g>);
  const sample = (x: number, y: number) => (
    <g className="handle" onPointerDown={grabSample} transform={`translate(${x} ${y})`}>
      <rect x={-sz.w / 2 - 10} y={-sz.h - 10} width={sz.w + 20} height={sz.h + 20} fill="transparent" />
      <Sample mat={st.mat} v={sv} wet={st.wet} />
    </g>
  );

  const balance = (
    <g>
      <rect x="110" y="300" width="250" height="16" rx="4" fill="#7C8597" stroke={INK} strokeWidth="2.5" />
      <path d="M227 133h16v167h-16z" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <text x="70" y="312" fontSize="11" textAnchor="middle" fill={GREY}>左盘</text>
      <text x="400" y="312" fontSize="11" textAnchor="middle" fill={GREY}>右盘</text>
      {/* 分度盘：指针尖在上面摆 */}
      <path d={`M${pt(-12, 92)}A92 92 0 0 1 ${pt(12, 92)}L${pt(12, 72)}A72 72 0 0 0 ${pt(-12, 72)}Z`} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {[-8, -6, -4, -2, 0, 2, 4, 6, 8].map((a) => <line key={a} x1={dx(a, a ? 78 : 74)} y1={dy(a, a ? 78 : 74)} x2={dx(a, a ? 90 : 92)} y2={dy(a, a ? 90 : 92)} stroke={a ? INK : RED} strokeWidth={a ? 1.5 : 2.5} />)}
      {/* 横梁：随不平衡转动，带指针、标尺、游码、平衡螺母 */}
      <g transform={`rotate(${deg} ${P.x} ${P.y})`}>
        <rect x="52" y="117" width="400" height="16" rx="5" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" />
        <line x1="400" x2="452" y1="125" y2="125" stroke={GREY} strokeWidth="3" strokeDasharray="3 2" />
        <rect x="54" y="116" width="12" height="18" rx="2" fill="#E9E2D4" stroke={INK} strokeWidth="2" />
        <rect x={SC.x0 - 6} y="133" width={SC.x1 - SC.x0 + 12} height="24" rx="2" fill="#fff" stroke={INK} strokeWidth="1.5" />
        {Array.from({ length: 26 }, (_, i) => <line key={i} x1={tickX(i)} y1="133" x2={tickX(i)} y2={i % 5 ? 138 : 142} stroke={INK} strokeWidth={i % 5 ? 1 : 1.5} />)}
        {[0, 1, 2, 3, 4, 5].map((v) => <text key={v} x={SC.x0 + v * 20} y="154" fontSize="10" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{v}</text>)}
        <text x={SC.x1 + 9} y="154" fontSize="10" fill={GREY}>g</text>
        <line x1={P.x} y1={P.y} x2={P.x} y2={P.y - 78} stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path d={`M${P.x - 4} ${P.y - 74}h8l-4 9z`} fill={RED} />
        <g className="handle" onPointerDown={grabRider}>
          <rect x={rx - 10} y="104" width="32" height="58" fill="transparent" />
          <path d={`M${rx} 126h12v22h-12z`} fill={ORANGE} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
          <rect x={rx + 2} y="110" width="8" height="16" rx="2" fill={ORANGE} stroke={INK} strokeWidth="2" />
          <line x1={rx} y1="124" x2={rx} y2="150" stroke={RED} strokeWidth="2.5" />
          {!tasks[0].done && st.rider !== 0 && empty && <circle cx={rx + 6} cy="128" r="19" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
        </g>
        <g className="handle" onPointerDown={grabNut}>
          <rect x={nx - 16} y="106" width="32" height="38" fill="transparent" />
          <rect x={nx - 6} y="115" width="12" height="20" rx="2" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
          <path d={`M${nx - 6} 121h12M${nx - 6} 128h12`} stroke={INK} strokeWidth="1.2" />
          {!tasks[0].done && st.rider === 0 && empty && !balanced && <circle cx={nx} cy="125" r="16" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
        </g>
      </g>
      <path d={`M${P.x - 9} ${P.y + 10}h18l-9 -16z`} fill={INK} />
      {pan(panL)}
      {pan(panR)}
    </g>
  );

  // 分度盘放大镜：每 1 g 不平衡偏 20 px，每格 0.4 g
  const lx = clamp((-phi * 180) / Math.PI * 10, -80, 80);
  const lens = (
    <g transform="translate(8 8)">
      <rect width="178" height="96" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="18" fontSize="12" fontWeight="700">分度盘放大镜</text>
      <text x="168" y="18" fontSize="11" textAnchor="end" fill={GREY}>每格 {NUT} g</text>
      <rect x="84" y="28" width="10" height="22" fill={GREEN} opacity="0.35" />
      {Array.from({ length: 21 }, (_, i) => <line key={i} x1={9 + i * 8} y1="28" x2={9 + i * 8} y2={i % 5 ? 40 : 46} stroke={i === 10 ? RED : INK} strokeWidth={i % 5 ? 1 : 1.8} />)}
      <text x="9" y="87" fontSize="10" fill={GREY}>←左重</text>
      <text x="169" y="87" fontSize="10" textAnchor="end" fill={GREY}>右重→</text>
      <line x1="89" y1="68" x2={89 + lx} y2="50" stroke={RED} strokeWidth="3" strokeLinecap="round" />
      <circle cx="89" cy="68" r="3.5" fill={INK} />
      <text x="89" y="87" fontSize="13" textAnchor="middle" fontWeight="700" fill={balanced ? GREEN : RED}>
        {balanced ? '指针指在中央 ✔' : `指针偏${d > 0 ? '左' : '右'} ${f1(Math.abs(d))} g`}
      </text>
    </g>
  );
  // 深色公式卡：把当前这组数字代进 ρ = m / V
  const v2Show = row?.v1 != null && row.v2 != null ? row.v2 : vLive !== null ? read : null;
  const v1Show = v2Show !== null ? row?.v1 ?? null : null;
  const hud = (
    <g transform="translate(284 6)">
      <rect width="308" height="98" rx="6" fill={INK} />
      <text x="12" y="22" fontSize="13" fill="#fff">
        {'m = '}
        {mLive !== null
          ? <>砝码 {st.where === 'L' ? sumR : sumL} g {st.where === 'L' ? '+' : '−'} 游码 {f1(st.rider)} g = <tspan fontFamily="var(--num)" fontWeight="700" fill="#FFD43B">{f1(mLive)} g</tspan>{balanced ? '' : <tspan fill="#FF8A80">（未平衡）</tspan>}</>
          : mShow !== null ? <><tspan fontFamily="var(--num)" fontWeight="700" fill="#FFD43B">{f1(mShow)} g</tspan>（已记录）</>
            : <tspan fill="#fff" opacity="0.6">？ 把样品放到左盘称一称</tspan>}
      </text>
      <text x="12" y="44" fontSize="13" fill="#fff">
        {'V = V₂ − V₁ = '}
        {v2Show !== null && v1Show !== null
          ? <>{f1(v2Show)} − {f1(v1Show)} = <tspan fontFamily="var(--num)" fontWeight="700" fill="#7FE0B5">{f1(v2Show - v1Show)} cm³</tspan></>
          : <tspan fill="#fff" opacity="0.6">？ 先记 V₁，再把样品浸没读 V₂</tspan>}
      </text>
      <text x="12" y="66" fontSize="13" fill="#fff">
        {'ρ = m / V'}
        {rho !== null && mShow !== null && vShow !== null ? <> = {f1(mShow)} g ÷ {f1(vShow)} cm³ = <tspan fontFamily="var(--num)" fontWeight="700" fill="#FFD43B">{f2(rho)} g/cm³</tspan></> : null}
      </text>
      <text x="12" y="88" fontSize="13" fill={rho !== null ? '#fff' : GREY}>
        {rho !== null ? `= ${fmt(rho * 1000, 0)} kg/m³（1 g/cm³ = 10³ kg/m³）` : '1 g/cm³ = 10³ kg/m³'}
      </text>
    </g>
  );

  const cylinder = (
    <g>
      <path d={`M${CYL.x - CYL.hw} ${RIM_ELEV}V${CYL.bottom - 8}q0 8 8 8h${2 * CYL.hw - 16}q8 0 8 -8V${RIM_ELEV}`} fill="#EAF6FF" fillOpacity="0.7" />
      {st.where === 'cyl' && sample(CYL.x, CYL.bottom - st.b)}
      {lev.ml > 0.01 && <path d={`M${CYL.x - CYL.hw + 1.5} ${ly - 4}Q${CYL.x} ${ly + 4} ${CYL.x + CYL.hw - 1.5} ${ly - 4}V${CYL.bottom - 1}H${CYL.x - CYL.hw + 1.5}Z`} fill={WATER} fillOpacity="0.6" />}
      <path d={`M${CYL.x - CYL.hw - 6} ${RIM_ELEV}h6V${CYL.bottom - 8}q0 8 8 8h${2 * CYL.hw - 16}q8 0 8 -8V${RIM_ELEV}h6`} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {Array.from({ length: 61 }, (_, i) => <line key={i} x1={CYL.x + CYL.hw - (i % 10 === 0 ? 26 : i % 5 === 0 ? 18 : 11)} y1={levelY(i)} x2={CYL.x + CYL.hw} y2={levelY(i)} stroke={INK} strokeWidth={i % 5 ? 1 : 1.5} />)}
      {[10, 20, 30, 40, 50, 60].map((v) => <text key={v} x={CYL.x + CYL.hw + 5} y={levelY(v) + 4} fontSize="11" fontFamily="var(--num)" fontWeight="700">{v}</text>)}
      <text x={CYL.x + CYL.hw + 5} y={RIM_ELEV - 3} fontSize="11" fill={GREY}>mL</text>
      <rect x={CYL.x - 36} y={CYL.bottom} width="72" height="7" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" />
      {st.where === 'cyl' && (
        <g pointerEvents="none">
          <line x1={CYL.x} y1={CYL.bottom - st.b - sz.h} x2={CYL.x} y2="14" stroke={INK} strokeWidth="1.2" />
          <rect x={CYL.x - 17} y="7" width="34" height="7" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2" />
          <text x={CYL.x + 22} y="16" fontSize="11" fill={GREY}>细线</text>
        </g>
      )}
    </g>
  );

  const beaker = (
    <g className="handle" onPointerDown={grabBeaker} transform={`translate(${st.bx} ${st.by}) rotate(${st.pouring ? 38 : 0} 31 -66)`}>
      <rect x="-34" y="-76" width="72" height="84" fill="transparent" />
      <path d="M-25 -60V-8q0 8 8 8h34q8 0 8 -8V-60l6 -6" fill="#EAF6FF" fillOpacity="0.85" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M-23.5 -36V-8q0 6.5 6.5 6.5h34q6.5 0 6.5 -6.5V-36z" fill={WATER} fillOpacity="0.85" />
      <text x="0" y="-14" fontSize="12" textAnchor="middle" fontWeight="700" pointerEvents="none">水</text>
    </g>
  );
  const stream = st.pouring && <path d={`M${st.bx + 31} ${st.by - 66}Q${st.bx + 42} ${st.by - 58} ${clamp(st.bx + 31, CYL.x - CYL.hw + 10, CYL.x + CYL.hw - 10)} ${ly}`} stroke="#7CC4FF" strokeWidth="3" fill="none" strokeLinecap="round" />;

  // 眼睛和视线：从眼睛穿过凹液面底部，视线与近侧筒壁相交处的刻度就是读数
  const eyeY = ly + (st.eye === 'up' ? EYE_DY : st.eye === 'down' ? -EYE_DY : 0);
  const eyeCol = st.eye === 'level' ? GREEN : RED;
  const sight = lev.ml > 0.01 && (
    <g pointerEvents="none">
      <line x1="560" y1={eyeY} x2={CYL.x} y2={ly} stroke={eyeCol} strokeWidth="2" strokeDasharray="5 4" />
      <path d={`M546 ${eyeY}q14 -11 28 0q-14 11 -28 0z`} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="560" cy={eyeY} r="4.5" fill={INK} />
      <text x="560" y={eyeY - 11} fontSize="11" textAnchor="middle" fontWeight="700" fill={eyeCol}>{EYE_NAME[st.eye]}</text>
      {st.eye !== 'level' && <path d={`M${CYL.x - CYL.hw - 9} ${levelY(lev.ml + EYE_BIAS[st.eye]) - 4}l8 4l-8 4z`} fill={RED} />}
    </g>
  );

  const box = (
    <g>
      <rect x="676" y="14" width="136" height="98" rx="5" fill="#EFE6D4" stroke={INK} strokeWidth="2.5" />
      <text x="684" y="29" fontSize="11.5" fontWeight="700">砝码盒（用镊子夹）</text>
      {WEIGHTS.map((_, i) => {
        const h = wHome(i), [w, hh] = WSIZE[i];
        return !draggingW(i) && !st.wL.includes(i) && !st.wR.includes(i) && (
          <g key={i} className="handle" onPointerDown={grabWeight(i)} transform={`translate(${h.x + w / 2} ${h.y})`}>
            <rect x={-w / 2 - 3} y={-hh - 3} width={w + 6} height={hh + 6} fill="transparent" />
            <Weight i={i} />
          </g>
        );
      })}
    </g>
  );
  const dish = (
    <g>
      <path d={`M${DISH.x - 42} ${DISH.y}h84q-5 10 -16 10h-52q-11 0 -16 -10z`} fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <text x={DISH.x} y={DISH.y + 23} fontSize="12" textAnchor="middle" fontWeight="700">{sm.name} {sv} cm³{st.wet ? '（沾水）' : ''}</text>
    </g>
  );
  // 量筒读数放大镜：凹液面底部固定在窗口正中，每 mL 画 8 px
  const sgn = st.eye === 'up' ? 1 : st.eye === 'down' ? -1 : 0; // 仰视：眼睛在凹液面下方（y 更大）
  const lensC = (
    <g transform="translate(678 268)">
      <rect width="134" height="152" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="17" fontSize="12" fontWeight="700">量筒读数放大镜</text>
      <clipPath id="density-lens"><rect x="8" y="22" width="118" height="84" /></clipPath>
      <g clipPath="url(#density-lens)">
        <rect x="8" y="22" width="118" height="84" fill="#EAF6FF" />
        {lev.ml > 0.01 && <path d="M8 51Q67 77 126 51V106H8Z" fill={WATER} fillOpacity="0.75" />}
        {Array.from({ length: 11 }, (_, i) => {
          const ml = Math.ceil(lev.ml - 5) + i, y = 64 - (ml - lev.ml) * 8;
          if (ml < 0 || ml > CYL_MAX) return null;
          const l = ml % 10 === 0 ? 24 : ml % 5 === 0 ? 17 : 10;
          return (
            <g key={ml}>
              <line x1={126 - l} y1={y} x2="126" y2={y} stroke={INK} strokeWidth={ml % 5 ? 1 : 1.5} />
              {ml % 5 === 0 && <text x={126 - l - 3} y={y + 4} fontSize="11" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{ml}</text>}
            </g>
          );
        })}
        {lev.ml > 0.01 && (
          <g>
            <line x1="15" y1={64 + 34 * sgn} x2="67" y2="64" stroke={eyeCol} strokeWidth="2" strokeDasharray="5 4" />
            <path d={`M9 ${64 + 34 * sgn}q6 -5 12 0q-6 5 -12 0z`} fill="#fff" stroke={INK} strokeWidth="1.5" />
            <circle cx="15" cy={64 + 34 * sgn} r="2" fill={INK} />
            <line x1="30" y1={64 + 24 * sgn} x2="126" y2={64 + 24 * sgn} stroke={eyeCol} strokeWidth="1.2" strokeDasharray="3 3" />
            <path d={`M118 ${64 + 24 * sgn - 4}l8 4l-8 4z`} fill={eyeCol} />
            {sgn !== 0 && <line x1="100" y1="64" x2="126" y2="64" stroke={GREEN} strokeWidth="2" />}
          </g>
        )}
      </g>
      <rect x="8" y="22" width="118" height="84" fill="none" stroke={INK} strokeWidth="1.5" />
      <text x="10" y="125" fontSize="13">{'读数 '}<tspan fontFamily="var(--num)" fontWeight="700" fontSize="17" fill={BLUE}>{lev.ml > 0.01 ? f1(read) : '—'}</tspan> mL</text>
      <text x="10" y="143" fontSize="11" fontWeight="700" fill={lev.ml > CYL_MAX + 0.01 ? RED : lev.ml > 0.01 ? eyeCol : GREY}>
        {lev.ml <= 0.01 ? '量筒里还没有水' : lev.ml > CYL_MAX + 0.01 ? `水面超过量程 ${CYL_MAX} mL！` : st.eye === 'level' ? '平视：读数 = 实际液面' : `${EYE_NAME[st.eye]}：读数比实际${sgn > 0 ? '小' : '大'} ${Math.abs(EYE_BIAS[st.eye])} mL`}
      </text>
    </g>
  );

  // ---------- 记录表和 m-V 图 ----------
  const good = log.filter(rowOk);
  const TB = { x: 14, y: 336, w: 286, h: 116 };
  const table = (
    <g>
      <rect x={TB.x} y={TB.y} width={TB.w} height={TB.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={TB.x + 10} y={TB.y + 17} fontSize="12" fontWeight="700">实验记录（有效 {good.length} 组 / 共 {log.length} 组，ρ 的单位 g/cm³）</text>
      {['样品', 'm/g', 'V₁/mL', 'V₂/mL', 'V/cm³', 'ρ', ''].map((h, i) => <text key={i} x={TB.x + [10, 76, 120, 158, 196, 236, 270][i]} y={TB.y + 34} fontSize="11" fill={GREY}>{h}</text>)}
      <line x1={TB.x + 8} x2={TB.x + TB.w - 8} y1={TB.y + 40} y2={TB.y + 40} stroke={INK} strokeOpacity="0.3" />
      {log.length === 0 && <text x={TB.x + 10} y={TB.y + 64} fontSize="12" fill={GREY}>称好质量点「记质量 m」，读数后点「记 V₁」「记 V₂」</text>}
      {log.slice(-4).map((r, i) => {
        const V = r.v1 !== null && r.v2 !== null ? r.v2 - r.v1 : null, done = r.m !== null && r.v2 !== null, ok = rowOk(r);
        const cells = [`${MATS[r.mat].name} ${MATS[r.mat].vols[r.vi]}`, r.m !== null ? f1(r.m) : '—', r.v1 !== null ? f1(r.v1) : '—', r.v2 !== null ? f1(r.v2) : '—', V !== null ? f1(V) : '—', r.m !== null && V ? f2(r.m / V) : '—'];
        return (
          <g key={`${r.mat}${r.vi}`} fontSize="12" opacity={!done || ok ? 1 : 0.75}>
            {cells.map((c, j) => <text key={j} x={TB.x + [10, 76, 120, 158, 196, 236][j]} y={TB.y + 55 + i * 17} fontFamily={j ? 'var(--num)' : undefined} fontWeight={j === 5 ? 700 : 400}>{c}</text>)}
            <text x={TB.x + 272} y={TB.y + 55 + i * 17} fontWeight="700" fill={ok ? GREEN : done ? RED : GREY}>{ok ? '✔' : done ? '✘' : '…'}</text>
          </g>
        );
      })}
    </g>
  );
  const GR = { x: 310, y: 336, w: 230, h: 116 };
  const gx = (v: number) => GR.x + 36 + (v / 30) * 186;
  const gy = (m: number) => GR.y + GR.h - 22 - (Math.min(m, 120) / 120) * 66;
  const graph = (
    <g>
      <rect x={GR.x} y={GR.y} width={GR.w} height={GR.h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={GR.x + 10} y={GR.y + 17} fontSize="12" fontWeight="700">m-V 图像（斜率 = m/V = ρ）</text>
      <path d={`M${gx(0)} ${GR.y + 26}V${gy(0)}H${GR.x + GR.w - 8}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 10, 20, 30].map((v) => <text key={v} x={gx(v)} y={gy(0) + 13} fontSize="11" textAnchor="middle" fill={GREY}>{v}</text>)}
      {[0, 40, 80, 120].map((v) => <text key={v} x={gx(0) - 5} y={gy(v) + 4} fontSize="11" textAnchor="end" fill={GREY}>{v}</text>)}
      <text x={gx(30) + 4} y={gy(0) - 5} fontSize="11" textAnchor="end" fill={GREY}>V/cm³</text>
      <text x={gx(0) + 5} y={GR.y + 35} fontSize="11" fill={GREY}>m/g</text>
      {(Object.keys(MATS) as Mat[]).map((m) => {
        const pts = okRows(m);
        if (pts.length < 2) return null;
        const k = slopeOf(pts), vEnd = Math.min(30, 120 / k), c = LINE_COLOR[m];
        const label = m === 'stone' ? { x: gx(20) + 4, y: gy(50) + 17, a: 'start' as const } : m === 'al' ? { x: gx(13) - 4, y: gy(35) - 6, a: 'end' as const } : { x: gx(11) - 5, y: gy(87) - 4, a: 'end' as const };
        return (
          <g key={m}>
            <line x1={gx(0)} y1={gy(0)} x2={gx(vEnd)} y2={gy(k * vEnd)} stroke={c} strokeWidth="2" strokeDasharray="5 3" />
            <text x={label.x} y={label.y} fontSize="11" textAnchor={label.a} fill={c} fontWeight="700">{MATS[m].name} {f2(k)}</text>
          </g>
        );
      })}
      {log.map((r) => {
        if (r.m === null || r.v1 === null || r.v2 === null || r.v2 === r.v1) return null;
        return <circle key={`${r.mat}${r.vi}`} cx={gx(r.v2 - r.v1)} cy={gy(r.m)} r="3.5" fill={rowOk(r) ? LINE_COLOR[r.mat] : '#fff'} stroke={rowOk(r) ? INK : RED} strokeWidth="1.5" />;
      })}
    </g>
  );
  const free = drag?.kind === 'sample' ? drag : null; // 正被拖着的样品
  const rest = st.where === 'L' ? panL : st.where === 'R' ? panR : DISH;
  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用托盘天平称质量、量筒排水法测体积，测固体的密度">
      <rect width={W} height={H} fill="#FFFDF8" />
      <rect x="0" y="300" width={W} height={H - 300} fill="#F3EAD9" />
      <line x1="0" x2={W} y1="300" y2="300" stroke="#D8C9AE" strokeWidth="2" />
      <text x="20" y="326" fontSize="11" fill={GREY}>水平桌面 · 天平已放平</text>
      {balance}
      {panWeights(st.wL, panL)}
      {panWeights(st.wR, panR)}
      {cylinder}
      {beaker}
      {stream}
      {sight}
      {dish}
      {st.where !== 'cyl' && !free && sample(rest.x, rest.y)}
      {tasks[0].done && !hasM && st.where === 'dish' && !drag && <circle cx={DISH.x} cy={DISH.y - sz.h / 2} r={Math.max(sz.w, sz.h) / 2 + 12} fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />}
      {hasM && !hasV1 && st.v1 <= 0 && st.where !== 'cyl' && !st.pouring && (
        <g>
          <circle cx={BK.x} cy={BK.y - 30} r="42" fill="none" stroke={BLUE} strokeWidth="2.5" className="hint-ring" />
          <text x={BK.x} y={BK.y - 70} fontSize="11" textAnchor="middle" fill={BLUE} fontWeight="700">拖到量筒口倒水</text>
        </g>
      )}
      {box}
      {lens}
      {hud}
      {lensC}
      {table}
      {graph}
      {free && sample(free.x, free.y)}
      {drag?.kind === 'w' && (
        <g transform={`translate(${drag.x} ${drag.y + 12})`} pointerEvents="none">
          <Weight i={drag.i} />
          <path d={`M-3 ${-WSIZE[drag.i][1] - 1}l-6 -22M3 ${-WSIZE[drag.i][1] - 1}l6 -22`} stroke={METAL} strokeWidth="3" strokeLinecap="round" fill="none" />
        </g>
      )}
    </svg>
  );

  return (
    <ItemShell
      id="density"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={st.mat} onChange={(m) => swap(m, st.vi)} options={MAT_OPTS} />
          <Seg value={String(st.vi)} onChange={(v) => swap(st.mat, Number(v))} options={sm.vols.map((v, i) => [String(i), `${v} cm³`] as [string, string])} />
          <button type="button" className="btn sm sun" onClick={recordM}>记质量 m</button>
          <button type="button" className="btn sm sun" onClick={recordV1}>记 V₁</button>
          <button type="button" className="btn sm sun" onClick={recordV2}>记 V₂</button>
          <Seg value={st.eye} onChange={(e) => { sfx.tap(); setSt((s) => ({ ...s, eye: e })); setNote(null); }} options={EYE_OPTS} />
          {st.wet && st.where === 'dish' && <button type="button" className="btn sm" onClick={dry}>用纸巾擦干</button>}
          <button type="button" className="btn sm ghost" onClick={reset}>还原器材</button>
          <button type="button" className="btn sm ghost" onClick={clearLog} disabled={!log.length}>清空记录</button>
        </>
      }
      readout={
        <Readout items={[
          ['天平读数 m', mLive !== null ? `${f1(mLive)} g` : '—'],
          ['量筒读数', lev.ml > 0.01 ? `${f1(read)} mL` : '—'],
          ['样品体积 V', vShow !== null ? `${f1(vShow)} cm³` : '—'],
          ['密度 ρ', rho !== null ? `${f2(rho)} g/cm³` : '—'],
        ]} />
      }
      side={
        <Problem
          q="天平平衡时，右盘里有 50 g、20 g、5 g 的砝码各一个，游码左边缘对着标尺上 2.4 g 的刻度。量筒里原有水 30 mL，把石块用细线系住完全浸没后，水面升到 60 mL。（1）石块的质量是多少？（2）石块的体积是多少？（3）石块的密度是多少？"
          fields={[{ label: '（1）m', answer: 77.4, unit: 'g', tol: 0.05 }, { label: '（2）V', answer: 30, unit: 'cm³', tol: 0.05 }, { label: '（3）ρ', answer: 2.58, unit: 'g/cm³', tol: 0.02 }]}
          hint="天平读数 = 砝码总质量 + 游码示数；石块的体积 = 放入后的读数 V₂ − 原来水的体积 V₁；1 mL = 1 cm³。"
          solution={<p>（1）m = 50 g + 20 g + 5 g + 2.4 g = 77.4 g。（2）V = V₂ − V₁ = 60 mL − 30 mL = 30 mL = 30 cm³。（3）ρ = m / V = 77.4 g ÷ 30 cm³ = 2.58 g/cm³ = 2.58×10³ kg/m³。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
