import { useMemo, useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B';
const MUTE = '#6B6874';
const ART = '#E2392B', VEN = '#4B57D6'; // 动脉血（鲜红）、静脉血（蓝紫）
const MYO = '#F7BDB4'; // 心肌
const HALO = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;
const PH_A = 0.125, PH_V = 0.375; // 心房收缩、心室收缩占一个心动周期的比例（75 次/分时是 0.1 s / 0.3 s / 0.4 s）
const BASE = 46; // 血细胞流动的基础速度（px/s）
const PX = 476, PY = 10, PW = 336, PH = 440; // 右侧信息卡

type Pt = [number, number];
type Kind = 'artery' | 'cap' | 'vein' | 'right' | 'left';
/** 一段血管：kind 决定流速，c0→c1 是血液性质（0 静脉血，1 动脉血）。 */
type Piece = { ps: Pt[]; kind: Kind; c0: number; c1: number };
type Line = { pts: Pt[]; cum: number[]; len: number };
type Circuit = { line: Line; marks: number[]; kinds: { k: Kind; c0: number; c1: number; a: number; b: number }[] };
type Mode = 'over' | 'trace' | 'circ' | 'chem';
type Circ = 'sys' | 'pul' | 'both' | 'find';
type From = 'arm' | 'gut';
type To = 'lung' | 'leg' | 'brain';
type Cav = 'ra' | 'rv' | 'la' | 'lv';
type Station = { id: string; name: string; at: Pt; cav?: Cav };
type Route = { stations: Station[]; circ: Circuit; passes: number };

/** 把折线的拐角磨圆，返回加密后的折线（画图和算粒子位置都用它）。 */
function rounded(ps: Pt[], r: number): Pt[] {
  const out: Pt[] = [ps[0]];
  for (let i = 1; i < ps.length - 1; i++) {
    const [ax, ay] = ps[i - 1], [bx, by] = ps[i], [cx, cy] = ps[i + 1];
    const l1 = Math.hypot(bx - ax, by - ay), l2 = Math.hypot(cx - bx, cy - by);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const p1: Pt = [bx - ((bx - ax) / l1) * rr, by - ((by - ay) / l1) * rr];
    const p2: Pt = [bx + ((cx - bx) / l2) * rr, by + ((cy - by) / l2) * rr];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, u = 1 - t;
      out.push([u * u * p1[0] + 2 * u * t * bx + t * t * p2[0], u * u * p1[1] + 2 * u * t * by + t * t * p2[1]]);
    }
  }
  out.push(ps[ps.length - 1]);
  return out;
}
function measure(pts: Pt[]): Line {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1] };
}
/** 折线上距起点 d 处的点。 */
function at(l: Line, d: number): Pt {
  const t = clamp(d, 0, l.len);
  let i = 1;
  while (i < l.pts.length - 1 && l.cum[i] < t) i++;
  const a = l.pts[i - 1], b = l.pts[i], f = (t - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
const dOf = (ps: Pt[]) => ps.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
/** 折线从起点到 d 处的一段。 */
function partial(l: Line, d: number): string {
  const pts: Pt[] = [l.pts[0]];
  for (let i = 1; i < l.pts.length; i++) {
    if (l.cum[i] <= d) pts.push(l.pts[i]);
    else { pts.push(at(l, d)); break; }
  }
  return dOf(pts);
}
function circuit(pieces: Piece[]): Circuit {
  const pts: Pt[] = [], marks: number[] = [], kinds: Circuit['kinds'] = [];
  let len = 0;
  pieces.forEach((p, n) => {
    for (let i = n ? 1 : 0; i < p.ps.length; i++) pts.push(p.ps[i]);
    const a = len;
    for (let i = 1; i < p.ps.length; i++) len += Math.hypot(p.ps[i][0] - p.ps[i - 1][0], p.ps[i][1] - p.ps[i - 1][1]);
    kinds.push({ k: p.kind, c0: p.c0, c1: p.c1, a, b: len });
    marks.push(len);
  });
  return { line: measure(pts), marks, kinds };
}
/** 循环路上距起点 d 处的位置、所在血管段和血液性质。 */
function locate(c: Circuit, d: number) {
  const t = ((d % c.line.len) + c.line.len) % c.line.len;
  let i = 0;
  while (i < c.kinds.length - 1 && c.kinds[i].b <= t) i++;
  const k = c.kinds[i];
  return { p: at(c.line, t), k: k.k, f: (t - k.a) / (k.b - k.a || 1), c0: k.c0, c1: k.c1 };
}
const mixRGB = (a: number[], b: number[], f: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * clamp(f, 0, 1))).join(',')})`;
/** 血细胞小粒子的颜色：比血管底色浅，才看得见。 */
const cellFill = (blood: number) => mixRGB([199, 204, 255], [255, 210, 204], blood);

/** 一个心动周期里 t（0~1）时刻的状态。 */
function beat(t: number) {
  const at = t < PH_A ? Math.sin((Math.PI * t) / PH_A) : 0; // 心房收缩程度
  const vt = t >= PH_A && t < PH_A + PH_V ? Math.sin((Math.PI * (t - PH_A)) / PH_V) : 0; // 心室收缩程度
  const raw = (x: number) => (x < PH_A || x >= PH_A + PH_V ? 1 : 0);
  const av = (raw((t + 1 - 0.012) % 1) + raw(t) + raw((t + 0.012) % 1)) / 3; // 房室瓣开度
  return { at, vt, av, sl: 1 - av, phase: (t < PH_A ? 0 : t < PH_A + PH_V ? 1 : 2) as 0 | 1 | 2 };
}
/** 左心室容积（mL）：心房收缩 100→120，心室收缩 120→50，全心舒张 50→100。 */
const lvVol = (t: number) => (t < PH_A ? 100 + (20 * t) / PH_A : t < PH_A + PH_V ? 120 - (70 * (t - PH_A)) / PH_V : 50 + (50 * (t - PH_A - PH_V)) / (1 - PH_A - PH_V));
/** 各类血管里的流速倍数：动脉随心室收缩搏动，毛细血管最慢，静脉平稳。 */
const speed = (k: Kind, b: ReturnType<typeof beat>) =>
  k === 'artery' ? 0.3 + 1.6 * b.vt : k === 'cap' ? 0.5 : k === 'vein' ? 0.7 : 0.45 + 0.8 * b.at + 1.2 * b.vt;

// ---------- 画面几何（解剖图：左右与观察者相反，图左是右心） ----------
const CAV = {
  ra: { x: 223, y: 142, w: 64, h: 62 },
  rv: { x: 223, y: 218, w: 64, h: 94 },
  la: { x: 335, y: 142, w: 62, h: 62 },
  lv: { x: 329, y: 218, w: 52, h: 80 },
} as const;
const ORGANS = ['brain', 'arm', 'gut', 'liver', 'kidney', 'leg'] as const;
type Organ = (typeof ORGANS)[number];
const ORGAN: Record<Organ, { name: string; cy: number }> = {
  brain: { name: '脑', cy: 63 }, arm: { name: '上肢', cy: 119 }, gut: { name: '小肠', cy: 183 },
  liver: { name: '肝', cy: 255 }, kidney: { name: '肾', cy: 311 }, leg: { name: '下肢', cy: 367 },
};
const aorta = (cy: number): Pt[] => rounded([[381, 246], [452, 246], [452, 24], [34, 24], [34, cy]], 18);
const trunk: Pt[] = rounded([[280, 232], [313, 232], [313, 110], [262, 110], [262, 80]], 9); // 肺动脉
const pvein: Pt[] = [[366, 80], [366, 142]]; // 肺静脉
const lungBed: Pt[] = [[262, 80], [262, 68], [366, 68], [366, 80]];
const svc = (cy: number): Pt[] => rounded([[167, cy], [178, cy], [178, 172], [223, 172]], 8); // 上腔静脉
const ivc = (cy: number): Pt[] => rounded([[167, cy], [178, cy], [178, 196], [223, 196]], 8); // 下腔静脉
const portal: Pt[] = [[104, 204], [104, 234]]; // 肝门静脉：小肠的血先到肝
const ra = (y: number): Pt[] => [[223, y], [250, 186], [255, 211]];
const rv: Pt[] = [[255, 211], [246, 262], [258, 300], [276, 284], [280, 232]];
const la: Pt[] = [[366, 142], [366, 182], [355, 211]];
const lv: Pt[] = [[355, 211], [348, 258], [358, 286], [372, 268], [381, 246]];
/** 器官的静脉血回到右心房走的路。 */
const outPts = (o: Organ): Pt[] => (o === 'gut' ? ivc(255) : o === 'brain' || o === 'arm' ? svc(ORGAN[o].cy) : ivc(ORGAN[o].cy));

const art = (ps: Pt[]): Piece => ({ ps, kind: 'artery', c0: 1, c1: 1 });
const ven = (ps: Pt[]): Piece => ({ ps, kind: 'vein', c0: 0, c1: 0 });
const right = (ps: Pt[]): Piece => ({ ps, kind: 'right', c0: 0, c1: 0 });
const left = (ps: Pt[]): Piece => ({ ps, kind: 'left', c0: 1, c1: 1 });
const cap = (ps: Pt[], c0: number, c1: number): Piece => ({ ps, kind: 'cap', c0, c1 });

/** 血液经过某个器官的一整圈：左心室 → 主动脉 → 器官 → 腔静脉 → 右心房 → 右心室 → 肺 → 左心房。 */
function loopOf(o: Organ): Piece[] {
  const { cy } = ORGAN[o];
  const back: Piece[] = o === 'gut'
    ? [ven([[104, 183], ...portal]), ven([[104, 234], [104, 255], [160, 255]]), ven(ivc(255)), right(ra(196))]
    : o === 'brain' || o === 'arm' ? [ven(svc(cy)), right(ra(172))] : [ven(ivc(cy)), right(ra(196))];
  const bed: Pt[] = o === 'gut' ? [[48, 183], [104, 183]] : [[48, cy], [160, cy]];
  return [art(aorta(cy)), art([[34, cy], [48, cy]]), cap(bed, 1, 0), ...back, right(rv), art(trunk), cap(lungBed, 0, 1), ven(pvein), left(la), left(lv)];
}
const LOOPS = Object.fromEntries(ORGANS.map((o) => [o, circuit(loopOf(o))])) as Record<Organ, Circuit>;
const CELLS = ORGANS.flatMap((o) => {
  const n = Math.round(LOOPS[o].line.len / 74);
  return Array.from({ length: n }, (_, i) => ({ o, d: ((i + 0.37 * Math.sin(i * 7.3)) / n) * LOOPS[o].line.len, v: 0.88 + 0.24 * Math.abs(Math.sin(i * 3.1 + o.length)) }));
});
/** 追踪路线：起点、终点和依次经过的站。pieces[i] 是走到 stations[i+1] 的那一段。 */
function buildRoute(from: From, to: To): Route {
  const st: Station[] = [], pcs: Piece[] = [];
  const add = (p: Piece, s: Station) => { pcs.push(p); st.push(s); };
  if (from === 'arm') {
    st.push({ id: 'arm', name: '上肢静脉（注射处）', at: [150, 119] });
    add(ven([[112, 119], ...svc(119).slice(1)]), { id: 'svc', name: '上腔静脉', at: [178, 150] });
    add(right(ra(172)), { id: 'ra', name: '右心房', at: [255, 176], cav: 'ra' });
  } else {
    st.push({ id: 'gut', name: '小肠（吸收药物）', at: [64, 183] });
    add(ven([[104, 183], ...portal.slice(1)]), { id: 'portal', name: '肝门静脉', at: [104, 219] });
    add(ven([[104, 234], [104, 255], [160, 255]]), { id: 'liver', name: '肝', at: [64, 255] });
    add(ven(ivc(255)), { id: 'ivc', name: '下腔静脉', at: [178, 226] });
    add(right(ra(196)), { id: 'ra', name: '右心房', at: [255, 176], cav: 'ra' });
  }
  add(right(rv), { id: 'rv', name: '右心室', at: [255, 262], cav: 'rv' });
  add(art(trunk), { id: 'pa', name: '肺动脉', at: [313, 190] });
  add(cap(lungBed, 0, 1), { id: 'lung', name: '肺部毛细血管网', at: [314, 68] });
  let passes = 1;
  if (to !== 'lung') {
    const cy = ORGAN[to].cy;
    add(ven(pvein), { id: 'pv', name: '肺静脉', at: [366, 112] });
    add(left(la), { id: 'la', name: '左心房', at: [366, 176], cav: 'la' });
    add(left(lv), { id: 'lv', name: '左心室', at: [355, 262], cav: 'lv' });
    add(art(aorta(cy)), { id: 'aorta', name: '主动脉', at: [452, 180] });
    add(art([[34, cy], [48, cy]]), { id: 'artery', name: '各级动脉', at: [34, Math.max(44, cy - 60)] });
    add(cap([[48, cy], [104, cy]], 1, 0), { id: to, name: to === 'leg' ? '下肢毛细血管网（脚部伤口）' : '脑毛细血管网', at: [64, cy] });
    passes = 2;
  }
  return { stations: st, circ: circuit(pcs), passes };
}

const TALK: Record<string, string> = {
  arm: '药物从手臂静脉注射进去，直接流入上腔静脉。',
  svc: '上腔静脉把上半身（脑、上肢）的静脉血送回右心房。',
  gut: '口服的药物在小肠被吸收，进入血液。',
  portal: '小肠的静脉血不直接回心脏，而是先经肝门静脉流到肝。',
  liver: '药物随血液流过肝，再经下腔静脉回心脏。',
  ivc: '下腔静脉把下半身（小肠、肝、肾、下肢）的静脉血送回右心房。',
  ra: '进入右心房——这是第 1 次经过心脏。接着流入右心室。',
  rv: '右心室收缩，把血射进肺动脉，去肺换气。',
  pa: '肺动脉里流的是静脉血（蓝紫色），它把血送到肺部毛细血管网。',
  lung: '在肺部毛细血管网，O₂ 进入血液、CO₂ 排出，静脉血变成动脉血（变红）。',
  pv: '肺静脉里流的是动脉血，把血送回左心房。',
  la: '进入左心房——这是第 2 次经过心脏。接着流入左心室。',
  lv: '左心室壁最厚，收缩时把血射进主动脉，送到全身。',
  aorta: '主动脉把动脉血送到全身各器官。',
  artery: '各级动脉把血送到各器官的毛细血管网。',
  brain: '到达脑的毛细血管网。',
  leg: '到达下肢的毛细血管网——脚部伤口。',
};

/** 两条循环的站点顺序（学生要在图上按顺序点出来）。 */
const ORDER: Record<'sys' | 'pul', readonly string[]> = { sys: ['lv', 'aorta', 'body', 'vc', 'ra'], pul: ['rv', 'pa', 'lung', 'pv', 'la'] };
const NAME: Record<string, string> = { lv: '左心室', aorta: '主动脉', body: '全身毛细血管网', vc: '上、下腔静脉', ra: '右心房', rv: '右心室', pa: '肺动脉', lung: '肺部毛细血管网', pv: '肺静脉', la: '左心房' };
const SHORT: Record<string, string> = { lv: '左心室', aorta: '主动脉', body: '全身\n毛细血管', vc: '上、下\n腔静脉', ra: '右心房', rv: '右心室', pa: '肺动脉', lung: '肺部\n毛细血管', pv: '肺静脉', la: '左心房' };

/** 血液流经各器官前后的成分（每 100 mL 血液；营养物质以葡萄糖计）。 */
const CHEM: Record<Organ | 'lung', { o2: [number, number]; co2: [number, number]; nut: [number, number]; urea: [number, number]; note: string }> = {
  lung: { o2: [15, 20], co2: [56, 50], nut: [80, 80], urea: [22, 22], note: '肺泡里的 O₂ 进入血液，CO₂ 排到肺泡里：静脉血变成动脉血' },
  brain: { o2: [20, 15], co2: [50, 56], nut: [100, 80], urea: [20, 22], note: '脑细胞消耗 O₂ 和营养物质，产生 CO₂：动脉血变成静脉血' },
  arm: { o2: [20, 15], co2: [50, 56], nut: [100, 80], urea: [20, 22], note: '上肢细胞消耗 O₂ 和营养物质，产生 CO₂：动脉血变成静脉血' },
  gut: { o2: [20, 15], co2: [50, 56], nut: [100, 150], urea: [20, 22], note: '小肠吸收的营养物质进入血液（饭后明显增加），同时消耗 O₂' },
  liver: { o2: [16, 12], co2: [54, 58], nut: [150, 100], urea: [22, 28], note: '流入肝的是动脉血和小肠来的静脉血；肝把多余的营养物质合成糖原储存起来' },
  kidney: { o2: [20, 15], co2: [50, 56], nut: [100, 90], urea: [20, 10], note: '肾把尿素等含氮废物滤出，形成尿液：尿素明显减少' },
  leg: { o2: [20, 15], co2: [50, 56], nut: [100, 80], urea: [20, 22], note: '下肢细胞消耗 O₂ 和营养物质，产生 CO₂：动脉血变成静脉血' },
};
const SUBS = [
  { k: 'o2', name: 'O₂（氧气）', unit: 'mL', max: 20 },
  { k: 'co2', name: 'CO₂（二氧化碳）', unit: 'mL', max: 60 },
  { k: 'nut', name: '营养物质（葡萄糖）', unit: 'mg', max: 160 },
  { k: 'urea', name: '尿素', unit: 'mg', max: 30 },
] as const;
const CHEM_NAME: Record<Organ | 'lung', string> = { lung: '肺', brain: '脑', arm: '上肢', gut: '小肠', liver: '肝', kidney: '肾', leg: '下肢' };
const WALL: [string, number][] = [['左心室壁', 12], ['右心室壁', 4], ['心房壁', 2]]; // 壁厚（mm）

const mesh = (x: number, y: number, w: number, h: number) => {
  let d = '';
  for (let i = 1; i < w / 14; i++) d += `M${x + i * 14} ${y + 2}V${y + h - 2}`;
  for (let j = 1; j < h / 12; j++) d += `M${x + 2} ${y + j * 12}H${x + w - 2}`;
  return d;
};
/** 按宽度把一句话折成几行（汉字算 1，半角字符算 0.55）。 */
function wrap(s: string, n: number): string[] {
  const out: string[] = [];
  let cur = '', w = 0;
  for (const c of s) {
    const cw = c.charCodeAt(0) > 255 ? 1 : 0.55;
    if (w + cw > n && cur) { out.push(cur); cur = ''; w = 0; }
    cur += c;
    w += cw;
  }
  if (cur) out.push(cur);
  return out;
}

export default function Blood() {
  const [, force] = useState(0);
  const sim = useRef({ t: 0, pos: CELLS.map((c) => c.d), s: 0, to: 0 });
  const [mode, setMode] = useState<Mode>('over');
  const [hr, setHr] = useState(75);
  const [slow, setSlow] = useState(true);
  const [running, setRunning] = useState(true);
  const [from, setFrom] = useState<From>('arm');
  const [to, setTo] = useState<To>('leg');
  const [stop, setStop] = useState(0);
  const [auto, setAuto] = useState(false);
  const [stepTo, setStepTo] = useState(-1);
  const [guess, setGuess] = useState<number | null>(null);
  const [circ, setCirc] = useState<Circ>('sys');
  const [built, setBuilt] = useState<{ sys: string[]; pul: string[] }>({ sys: [], pul: [] });
  const [found, setFound] = useState<{ a: boolean; v: boolean }>({ a: false, v: false });
  const [organ, setOrgan] = useState<Organ | 'lung'>('lung');
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const [phasing, setPhasing] = useState(false); // 暂停后一步一步看时相
  const target = useRef(0);
  const { tasks, complete } = useTasks('blood', [
    '在「两条循环」里按顺序点出体循环和肺循环的完整路线',
    '用「追踪」算出：从手臂静脉注射的药物到脚部伤口要经过心脏几次',
    '找出「流静脉血的动脉」和「流动脉血的静脉」',
    '算出练一练里的答案',
  ]);

  const route = useMemo(() => buildRoute(from, to), [from, to]);
  const cfg = useRef({ hr, slow, running, route, stop, auto, stepTo, phasing });
  cfg.current = { hr, slow, running, route, stop, auto, stepTo, phasing };

  useRaf(running || phasing || auto || stepTo >= 0, (dt) => {
    const s = sim.current, c = cfg.current;
    if (c.running || c.phasing) {
      if (c.phasing) {
        const d = target.current - s.t, step = dt * 0.7;
        if (Math.abs(d) <= step) { s.t = target.current; setPhasing(false); } else s.t += Math.sign(d) * step;
      } else s.t += (dt * (c.slow ? 0.3 : 1) * c.hr) / 60;
      const bt = beat(s.t % 1);
      for (let i = 0; i < CELLS.length; i++) {
        const L = LOOPS[CELLS[i].o];
        s.pos[i] = (s.pos[i] + speed(locate(L, s.pos[i]).k, bt) * CELLS[i].v * BASE * dt) % L.line.len;
      }
    }
    if (c.auto || c.stepTo >= 0) {
      const r = c.route, last = r.stations.length - 1, next = Math.min(last, c.stop + 1);
      s.to = r.circ.marks[next - 1];
      s.s = Math.min(s.to, s.s + 150 * dt);
      if (s.s >= s.to) {
        setStop(next);
        sfx.tick(0.6);
        if (next >= last) { setAuto(false); setStepTo(-1); sfx.ding(); }
        else if (!c.auto) setStepTo(-1);
      }
    }
    force((k) => k + 1);
  });

  const resetTrace = (f: From, t: To) => {
    sim.current.s = 0; sim.current.to = 0;
    setFrom(f); setTo(t); setStop(0); setAuto(false); setStepTo(-1); setGuess(null); setNote(null);
  };
  const playTrace = () => {
    if (auto) { setAuto(false); return; }
    if (stop >= route.stations.length - 1) { sim.current.s = 0; setStop(0); setGuess(null); }
    setStepTo(-1); setAuto(true); sfx.whoosh();
  };
  const stepTrace = () => {
    if (stop >= route.stations.length - 1) return;
    setAuto(false); setStepTo(stop + 1); sfx.tap();
  };
  const answer = (n: number) => {
    setGuess(n);
    if (n === route.passes) { sfx.success(); if (from === 'arm' && to === 'leg') complete(1); } else sfx.fail();
  };
  const stepPhase = () => {
    const p = beat(sim.current.t % 1).phase;
    const next = [PH_A / 2, PH_A + PH_V / 2, (1 + PH_A + PH_V) / 2][(p + 1) % 3];
    target.current = next + (next <= sim.current.t ? 1 : 0);
    setPhasing(true);
    sfx.tap();
  };

  // ---------- 两条循环：按顺序点图上的结构 ----------
  const pickStation = (id: string) => {
    if (circ !== 'sys' && circ !== 'pul') return;
    const k = circ, order = ORDER[k], got = built[k], want = order[got.length];
    if (!want) return;
    const cname = k === 'sys' ? '体循环' : '肺循环';
    if (id === want) {
      const next = { ...built, [k]: [...got, id] };
      setBuilt(next);
      setNote(null);
      if (next[k].length === order.length) {
        sfx.success();
        if (next.sys.length === ORDER.sys.length && next.pul.length === ORDER.pul.length) complete(0);
      } else sfx.pop();
      return;
    }
    sfx.fail();
    const other = ORDER[k === 'sys' ? 'pul' : 'sys'];
    if (other.includes(id)) setNote({ text: <>「{NAME[id]}」是{k === 'sys' ? '肺循环' : '体循环'}路线上的。{cname}从{k === 'sys' ? '左心室' : '右心室'}出发、回到{k === 'sys' ? '右心房' : '左心房'}。</>, mood: 'oops' });
    else if (got.includes(id)) setNote({ text: <>「{NAME[id]}」已经连过了，下一步该连「{NAME[want]}」。</>, mood: 'oops' });
    else setNote({ text: <>顺序不对：{cname}从{k === 'sys' ? '左心室' : '右心室'}出发，下一步该连「{NAME[want]}」。</>, mood: 'oops' });
  };
  // ---------- 找血管：哪条动脉流静脉血、哪条静脉流动脉血 ----------
  const pickVessel = (id: string) => {
    if (!['aorta', 'pa', 'pv', 'vc'].includes(id)) { sfx.fail(); setNote({ text: <>「{NAME[id]}」不是血管，题目问的是血管。</>, mood: 'oops' }); return; }
    if (!found.a) {
      if (id === 'pa') { setFound({ ...found, a: true }); setNote(null); sfx.ding(); return; }
      sfx.fail();
      setNote({ text: id === 'aorta' ? <>主动脉里流的是<b>动脉血</b>（鲜红）。再找：哪条动脉里流的是蓝紫色的静脉血？</> : id === 'pv' ? <>肺静脉是静脉，但里面流的是动脉血，它不是「流静脉血的动脉」。</> : <>上、下腔静脉里流的是静脉血，但它们是<b>静脉</b>，不是动脉。</>, mood: 'oops' });
      return;
    }
    if (!found.v) {
      if (id === 'pv') { setFound({ a: true, v: true }); setNote(null); sfx.success(); complete(2); return; }
      sfx.fail();
      setNote({ text: id === 'vc' ? <>上、下腔静脉里流的是静脉血。再找：哪条静脉里流的是鲜红的动脉血？</> : id === 'pa' ? <>肺动脉是动脉，里面流的是静脉血，它不是「流动脉血的静脉」。</> : <>主动脉是动脉，里面流的是动脉血。再找：哪条静脉里流的是动脉血？</>, mood: 'oops' });
    }
  };
  const hitA = (id: string) => (circ === 'find' ? pickVessel(id) : pickStation(id));

  // ---------- 画面 ----------
  const b = beat(sim.current.t % 1);
  const Tc = 60 / hr;
  const vol = lvVol(sim.current.t % 1);
  const tube = (d: string, c: string) => (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth={13} />
      <path d={d} stroke={c} strokeWidth={8.5} />
    </g>
  );
  const glow = (d: string, c: string) => <path d={d} fill="none" stroke={c} strokeWidth={24} strokeLinecap="round" strokeLinejoin="round" opacity={0.5} />;
  const cav = (k: Cav, shrink: number, fill: string) => {
    const c = CAV[k], w = c.w * (1 - shrink), h = c.h * (1 - shrink);
    return <rect x={c.x + (c.w - w) / 2} y={c.y + (c.h - h) / 2} width={w} height={h} rx={10} fill={fill} stroke={INK} strokeWidth={2.5} />;
  };
  /** 心腔外框（描边高亮用）。 */
  const cavBox = (k: Cav, grow: number) => ({ x: CAV[k].x - grow, y: CAV[k].y - grow, width: CAV[k].w + 2 * grow, height: CAV[k].h + 2 * grow });
  const leaf = (x: number, y: number, deg: number, len: number, key: string) => {
    const x2 = x + Math.cos((deg * Math.PI) / 180) * len, y2 = y + Math.sin((deg * Math.PI) / 180) * len;
    const d = `M${x} ${y}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    return <g key={key} fill="none" strokeLinecap="round"><path d={d} stroke={INK} strokeWidth={6} /><path d={d} stroke={YELLOW} strokeWidth={3} /></g>;
  };
  const A = 65 * b.av, S = 70 * b.sl; // 房室瓣、动脉瓣的打开角度
  const valves = (
    <g>
      {leaf(225, 211, A, 30, 'tv1')}{leaf(285, 211, 180 - A, 30, 'tv2')}
      {leaf(331, 211, A, 24, 'mv1')}{leaf(379, 211, 180 - A, 24, 'mv2')}
      {leaf(306.5, 152, -S, 6.5, 'pv1')}{leaf(319.5, 152, 180 + S, 6.5, 'pv2')}
      {leaf(389, 239.5, 90 - S, 6.5, 'av1')}{leaf(389, 252.5, 270 + S, 6.5, 'av2')}
    </g>
  );
  const showSys = mode === 'circ' && (circ === 'sys' || circ === 'both');
  const showPul = mode === 'circ' && (circ === 'pul' || circ === 'both');
  const hs = showSys ? built.sys : [], hp = showPul ? built.pul : [];
  const under = (
    <g>
      {mode === 'trace' && <path d={dOf(route.circ.line.pts)} fill="none" stroke={YELLOW} strokeWidth={22} strokeLinecap="round" strokeLinejoin="round" opacity={0.45} />}
      {hs.includes('aorta') && glow(dOf(aorta(367)), ORANGE)}
      {hs.includes('body') && ORGANS.map((o) => <g key={o}>{glow(`M34 ${ORGAN[o].cy}H48`, ORANGE)}{o === 'gut' && glow(dOf(portal), ORANGE)}</g>)}
      {hs.includes('vc') && ORGANS.filter((o) => o !== 'gut').map((o) => <g key={o}>{glow(dOf(outPts(o)), ORANGE)}</g>)}
      {hp.includes('pa') && glow(dOf(trunk), VIOLET)}
      {hp.includes('pv') && glow(dOf(pvein), VIOLET)}
    </g>
  );
  const over = (
    <g fill="none" strokeWidth={5}>
      {hs.includes('body') && ORGANS.map((o) => <rect key={o} x={46} y={ORGAN[o].cy - 23} width={116} height={46} rx={11} stroke={ORANGE} />)}
      {hs.includes('lv') && <rect {...cavBox('lv', 3)} rx={12} stroke={ORANGE} />}
      {hs.includes('ra') && <rect {...cavBox('ra', 3)} rx={12} stroke={ORANGE} />}
      {hp.includes('rv') && <rect {...cavBox('rv', 3)} rx={12} stroke={VIOLET} />}
      {hp.includes('la') && <rect {...cavBox('la', 3)} rx={12} stroke={VIOLET} />}
      {hp.includes('lung') && <rect x={244} y={54} width={140} height={28} rx={10} stroke={VIOLET} />}
      {mode === 'chem' && (organ === 'lung'
        ? <rect x={244} y={54} width={140} height={28} rx={10} stroke={YELLOW} />
        : <rect x={46} y={ORGAN[organ].cy - 23} width={116} height={46} rx={11} stroke={YELLOW} />)}
    </g>
  );
  const beds = ORGANS.map((o) => {
    const { name, cy } = ORGAN[o];
    return (
      <g key={o}>
        <path d={`M34 ${cy}H48`} stroke={INK} strokeWidth={13} strokeLinecap="round" />
        <path d={`M34 ${cy}H48`} stroke={ART} strokeWidth={8.5} strokeLinecap="round" />
        <rect x={48} y={cy - 21} width={112} height={42} rx={9} fill="url(#blood-g-body)" stroke={INK} strokeWidth={2.5} />
        <path d={mesh(48, cy - 21, 112, 42)} stroke={INK} strokeOpacity={0.3} strokeWidth={1} fill="none" />
        <text x={104} y={cy + 5} fontSize={14} fontWeight={800} textAnchor="middle" {...HALO}>{name}</text>
      </g>
    );
  });
  const lungs = (
    <g>
      <ellipse cx={262} cy={64} rx={40} ry={30} fill="#FBD0D0" stroke={INK} strokeWidth={2.5} />
      <ellipse cx={366} cy={64} rx={40} ry={30} fill="#FBD0D0" stroke={INK} strokeWidth={2.5} />
      <rect x={246} y={56} width={136} height={24} rx={8} fill="url(#blood-g-lung)" stroke={INK} strokeWidth={2.5} />
      <path d={mesh(246, 56, 136, 24)} stroke={INK} strokeOpacity={0.3} strokeWidth={1} fill="none" />
    </g>
  );
  const onRoute: Organ[] = from === 'arm' ? (to === 'lung' ? ['arm'] : ['arm', to]) : to === 'lung' ? ['gut'] : ['gut', to];
  const particles = CELLS.map((c, i) => {
    const q = locate(LOOPS[c.o], sim.current.pos[i]);
    const blood = q.c0 + (q.c1 - q.c0) * q.f;
    return <circle key={i} cx={q.p[0]} cy={q.p[1]} r={2.7} fill={cellFill(blood)} stroke={blood > 0.5 ? '#8E1B12' : '#27308F'} strokeWidth={1} opacity={mode === 'trace' && !onRoute.includes(c.o) ? 0.3 : 1} />;
  });
  const dp = at(route.circ.line, sim.current.s);
  const traceOver = mode === 'trace' && (
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={partial(route.circ.line, sim.current.s)} stroke={YELLOW} strokeWidth={5} />
      {route.stations.map((s, i) => i > 0 && i <= stop && (s.cav
        ? <rect key={i} {...cavBox(s.cav, 3)} rx={12} stroke={YELLOW} strokeWidth={5} />
        : <circle key={i} cx={s.at[0]} cy={s.at[1]} r={i === stop ? 11 : 7} stroke={YELLOW} strokeWidth={3.5} />))}
      <circle cx={dp[0]} cy={dp[1]} r={7} fill={YELLOW} stroke={INK} strokeWidth={2.5} />
    </g>
  );
  const labels = (
    <g fontSize={12} fill={INK}>
      <text x={240} y={14} textAnchor="middle" fontWeight={700} {...HALO}>主动脉</text>
      <text x={444} y={144} textAnchor="end" fontWeight={700} {...HALO}>主动脉</text>
      <text x={20} y={200} textAnchor="middle" fontWeight={700} fill={ART} transform="rotate(-90 20 200)">各级动脉</text>
      <text x={198} y={110} textAnchor="middle" fontWeight={700} fill={VEN} transform="rotate(-90 198 110)">上腔静脉</text>
      <text x={198} y={290} textAnchor="middle" fontWeight={700} fill={VEN} transform="rotate(-90 198 290)">下腔静脉</text>
      <text x={118} y={222} fontSize={11} fontWeight={700} fill={VEN}>肝门静脉</text>
      <text x={240} y={52} fontSize={13} fontWeight={800}>肺</text>
      <text x={296} y={52} fontSize={11} textAnchor="middle" fontWeight={700} fill={GREEN}>O₂ 进入 ↓</text>
      <text x={352} y={52} fontSize={11} textAnchor="middle" fontWeight={700} fill={MUTE}>CO₂ 排出 ↑</text>
      <text x={314} y={93} fontSize={11} textAnchor="middle" fontWeight={700}>肺部毛细血管网</text>
      <text x={322} y={129} fontWeight={700} fill={VEN}>肺动脉</text>
      <text x={378} y={130} fontWeight={700} fill={ART}>肺静脉</text>
      <text x={272} y={129} fontSize={11} textAnchor="middle" fontWeight={700}>动脉瓣</text>
      <path d="M292 126L306 148" stroke={INK} strokeWidth={1.5} fill="none" />
      <text x={408} y={286} fontWeight={700}>动脉瓣</text>
      <path d="M408 278L392 252" stroke={INK} strokeWidth={1.5} fill="none" />
      <text x={307} y={262} textAnchor="middle" fontWeight={700}>房室瓣</text>
      <path d="M293 250L286 215M321 250L330 215" stroke={INK} strokeWidth={1.5} fill="none" />
      {([['右心房', 255, 178], ['右心室', 255, 290], ['左心房', 366, 178], ['左心室', 355, 290]] as [string, number, number][]).map(([n, x, y]) => (
        <text key={n} x={x} y={y} fontSize={13} fontWeight={800} textAnchor="middle" fill="#fff" paintOrder="stroke" stroke={INK} strokeWidth={3.5} strokeLinejoin="round">{n}</text>
      ))}
      <circle cx={20} cy={408} r={5} fill={ART} stroke={INK} strokeWidth={1.5} />
      <text x={30} y={412}>动脉血（鲜红）：含氧丰富</text>
      <circle cx={196} cy={408} r={5} fill={VEN} stroke={INK} strokeWidth={1.5} />
      <text x={206} y={412}>静脉血（蓝紫）：含氧少</text>
      <text x={14} y={434}>解剖图是从正面看的：图的左边是人体的右边（左右相反）</text>
      <text x={14} y={452} fontSize={11} fill={MUTE}>黄色小叶是瓣膜：房室瓣、动脉瓣，保证血液只能单向流动</text>
    </g>
  );
  const hits = mode === 'circ' && circ !== 'both' ? (
    <g fill="none" stroke="transparent" strokeWidth={24} pointerEvents="stroke" style={{ cursor: 'pointer' }}>
      <path d={dOf(aorta(367))} onClick={() => hitA('aorta')} />
      <path d={dOf(trunk)} onClick={() => hitA('pa')} />
      <path d={dOf(pvein)} onClick={() => hitA('pv')} />
      <path d={dOf(svc(63))} onClick={() => hitA('vc')} />
      <path d={dOf(ivc(367))} onClick={() => hitA('vc')} />
      {ORGANS.map((o) => <rect key={o} x={48} y={ORGAN[o].cy - 21} width={112} height={42} rx={9} fill="transparent" stroke="none" pointerEvents="all" onClick={() => hitA('body')} />)}
      <rect x={220} y={36} width={188} height={60} rx={22} fill="transparent" stroke="none" pointerEvents="all" onClick={() => hitA('lung')} />
      {(['ra', 'rv', 'la', 'lv'] as Cav[]).map((k) => <rect key={k} {...cavBox(k, 0)} rx={10} fill="transparent" stroke="none" pointerEvents="all" onClick={() => hitA(k)} />)}
    </g>
  ) : null;

  // ---------- 右侧信息卡 ----------
  const card = (title: string, body: React.ReactNode) => (
    <g>
      <rect x={PX} y={PY} width={PW} height={PH} rx={6} fill="#fff" stroke={INK} strokeWidth={2.5} />
      <path d={`M${PX} ${PY + 6}a6 6 0 0 1 6 -6h${PW - 12}a6 6 0 0 1 6 6v24h-${PW}z`} fill={INK} />
      <text x={PX + 12} y={PY + 21} fontSize={14} fontWeight={800} fill="#fff">{title}</text>
      {body}
    </g>
  );
  const segs: [string, number, string][] = [['心房收缩', PH_A, VIOLET], ['心室收缩', PH_V, ORANGE], ['全心舒张', 1 - PH_A - PH_V, GREEN]];
  const chips: [string, boolean][] = [['房室瓣', b.av > 0.5], ['动脉瓣', b.sl > 0.5]];
  const TLX = PX + 12, TLW = PW - 24, TLY = PY + 66;
  const sec = (f: number) => (f * Tc).toFixed(2);
  let acc = 0;
  const overBody = (
    <g>
      <text x={TLX} y={PY + 54} fontSize={13}>心率 <tspan fontFamily="var(--num)" fontWeight={800}>{hr}</tspan> 次/分 → 一个心动周期 <tspan fontFamily="var(--num)" fontWeight={800}>{sec(1)}</tspan> s</text>
      {segs.map(([n, f, c], i) => {
        const x = TLX + acc * TLW, w = f * TLW;
        acc += f;
        return (
          <g key={n}>
            <rect x={x} y={TLY} width={w} height={22} fill={c} fillOpacity={b.phase === i ? 1 : 0.45} stroke={INK} strokeWidth={2} />
            <text x={x + w / 2} y={TLY + 38} fontSize={11} textAnchor="middle" fontWeight={b.phase === i ? 800 : 500}>{n}</text>
            <text x={x + w / 2} y={TLY + 52} fontSize={11} textAnchor="middle" fill={MUTE} fontFamily="var(--num)">{sec(f)} s</text>
          </g>
        );
      })}
      <path d={`M${TLX + (sim.current.t % 1) * TLW} ${TLY - 6}v34`} stroke={INK} strokeWidth={3} />
      {chips.map(([n, open], i) => (
        <g key={n}>
          <rect x={TLX + i * 162} y={TLY + 64} width={150} height={30} rx={5} fill={open ? '#E6F6EF' : '#FDE8E6'} stroke={INK} strokeWidth={2} />
          <text x={TLX + i * 162 + 12} y={TLY + 84} fontSize={13} fontWeight={700}>{n}</text>
          <text x={TLX + i * 162 + 138} y={TLY + 84} fontSize={13} fontWeight={800} textAnchor="end" fill={open ? GREEN : ART}>{open ? '打开' : '关闭'}</text>
        </g>
      ))}
      <text x={TLX} y={TLY + 118} fontSize={13}>左心室容积 <tspan fontFamily="var(--num)" fontWeight={800} fontSize={16} fill={ART}>{Math.round(vol)}</tspan> mL</text>
      <text x={TLX} y={TLY + 138} fontSize={11} fill={MUTE}>舒张末 120 mL → 收缩末 50 mL，每搏输出 70 mL</text>
      <line x1={TLX} x2={TLX + TLW} y1={TLY + 150} y2={TLY + 150} stroke={INK} strokeOpacity={0.25} />
      <text x={TLX} y={TLY + 170} fontSize={13} fontWeight={800}>规律</text>
      <text x={TLX} y={TLY + 192} fontSize={13}>① 心房连静脉，心室连动脉</text>
      <text x={TLX} y={TLY + 214} fontSize={13}>② 房室瓣、动脉瓣让血液只能单向流动</text>
      <text x={TLX} y={TLY + 236} fontSize={13}>③ 左心室壁最厚（约 12 mm），因为它要把</text>
      <text x={TLX + 18} y={TLY + 254} fontSize={13}>血送到全身，输送距离最远</text>
      {WALL.map(([n, v], i) => (
        <g key={n}>
          <text x={TLX} y={TLY + 278 + i * 22} fontSize={12}>{n}</text>
          <rect x={TLX + 60} y={TLY + 266 + i * 22} width={v * 12.5} height={14} fill={i === 0 ? ART : '#C9C6D2'} stroke={INK} strokeWidth={1.5} />
          <text x={TLX + 66 + v * 12.5} y={TLY + 278 + i * 22} fontSize={12} fontWeight={700} fontFamily="var(--num)">{v} mm</text>
        </g>
      ))}
      <circle cx={TLX + 6} cy={TLY + 340} r={5} fill={ART} stroke={INK} strokeWidth={1.5} />
      <text x={TLX + 18} y={TLY + 344} fontSize={12}>动脉血：含氧丰富、颜色鲜红</text>
      <circle cx={TLX + 6} cy={TLY + 360} r={5} fill={VEN} stroke={INK} strokeWidth={1.5} />
      <text x={TLX + 18} y={TLY + 364} fontSize={12}>静脉血：含氧少、颜色蓝紫</text>
    </g>
  );
  const lastI = route.stations.length - 1;
  const finish = stop >= lastI;
  const traceBody = (
    <g>
      {route.stations.map((s, i) => {
        const y = PY + 54 + i * 23, on = i <= stop, cur = i === stop;
        return (
          <g key={`${s.id}${i}`}>
            <circle cx={PX + 23} cy={y - 4} r={9} fill={cur ? YELLOW : on ? INK : '#fff'} stroke={INK} strokeWidth={2} />
            <text x={PX + 23} y={y} fontSize={11} textAnchor="middle" fontWeight={800} fontFamily="var(--num)" fill={on && !cur ? '#fff' : INK}>{i + 1}</text>
            <text x={PX + 40} y={y} fontSize={13} fontWeight={cur ? 800 : on ? 600 : 400} fill={on ? INK : MUTE}>{s.name}</text>
          </g>
        );
      })}
      <line x1={PX + 12} x2={PX + PW - 12} y1={PY + 318} y2={PY + 318} stroke={INK} strokeOpacity={0.25} />
      {finish ? (
        <>
          <text x={PX + 12} y={PY + 340} fontSize={13} fontWeight={800}>到站：{route.stations[lastI].name}</text>
          <text x={PX + 12} y={PY + 362} fontSize={13}>途中经过心脏几次？</text>
          {[1, 2, 3].map((n) => (
            <g key={n} onClick={() => answer(n)} style={{ cursor: 'pointer' }}>
              <rect x={PX + 12 + (n - 1) * 70} y={PY + 372} width={60} height={30} rx={5} fill={guess === n ? (n === route.passes ? GREEN : ART) : '#fff'} stroke={INK} strokeWidth={2.5} />
              <text x={PX + 42 + (n - 1) * 70} y={PY + 392} fontSize={13} fontWeight={800} textAnchor="middle" fill={guess === n ? '#fff' : INK}>{n} 次</text>
            </g>
          ))}
          {guess !== null && (
            <text x={PX + 12} y={PY + 426} fontSize={13} fontWeight={800} fill={guess === route.passes ? GREEN : ART}>
              {guess === route.passes ? `✔ 经过了 ${route.passes} 次：右心房→右心室${route.passes === 2 ? '，左心房→左心室' : ''}` : '再数一数：每经过一组「心房 → 心室」算 1 次'}
            </text>
          )}
        </>
      ) : (
        <text x={PX + 12} y={PY + 342} fontSize={13} fill={MUTE}>还有 {lastI - stop} 站没走到。点「下一站」或「出发」。</text>
      )}
    </g>
  );
  const chain = (k: 'sys' | 'pul', all: boolean) => (
    <g>
      {ORDER[k].map((id, i) => {
        const on = all || built[k].includes(id), x = PX + 17 + i * 62;
        return (
          <g key={id}>
            {i > 0 && <path d={`M${x - 8} ${PY + 84}h6`} stroke={INK} strokeWidth={2} />}
            <rect x={x} y={PY + 66} width={54} height={36} rx={5} fill={on ? (k === 'sys' ? ORANGE : VIOLET) : '#fff'} stroke={INK} strokeWidth={2} />
            <text x={x + 27} y={PY + 81} fontSize={11} textAnchor="middle" fontWeight={700} fill={on ? '#fff' : MUTE}>
              {SHORT[id].split('\n').map((t, j) => <tspan key={j} x={x + 27} dy={j ? 13 : 0}>{t}</tspan>)}
            </text>
          </g>
        );
      })}
    </g>
  );
  const trapBox = (
    <g>
      <rect x={PX + 12} y={PY + 206} width={PW - 24} height={112} rx={5} fill={INK} />
      <text x={PX + 24} y={PY + 226} fontSize={12} fill={YELLOW} fontWeight={800}>两个常见陷阱</text>
      <text x={PX + 24} y={PY + 248} fontSize={12} fill="#fff">① 两条循环同时进行，在心脏处汇合，</text>
      <text x={PX + 24} y={PY + 266} fontSize={12} fill="#fff">　 不是先体循环、后肺循环。</text>
      <text x={PX + 24} y={PY + 288} fontSize={12} fill="#fff">② 肺动脉里流的是静脉血，</text>
      <text x={PX + 24} y={PY + 306} fontSize={12} fill="#fff">　 肺静脉里流的是动脉血。</text>
      <rect x={PX + 16} y={PY + 338} width={14} height={8} rx={2} fill={ORANGE} />
      <text x={PX + 36} y={PY + 346} fontSize={12}>体循环的路线</text>
      <rect x={PX + 150} y={PY + 338} width={14} height={8} rx={2} fill={VIOLET} />
      <text x={PX + 170} y={PY + 346} fontSize={12}>肺循环的路线</text>
      <text x={PX + 12} y={PY + 372} fontSize={12} fill={MUTE}>点错了会有提示；点「重连」可以重新来。</text>
    </g>
  );
  const bothBody = (
    <g>
      <text x={PX + 12} y={PY + 54} fontSize={13} fontWeight={800} fill={ORANGE}>体循环</text>
      {chain('sys', true)}
      <text x={PX + 12} y={PY + 124} fontSize={12}>左心室 → 主动脉 → 各级动脉 → 全身毛细血管网</text>
      <text x={PX + 12} y={PY + 142} fontSize={12}>→ 各级静脉 → 上、下腔静脉 → 右心房</text>
      <text x={PX + 12} y={PY + 176} fontSize={13} fontWeight={800} fill={VIOLET}>肺循环</text>
      {chain('pul', true)}
      <text x={PX + 12} y={PY + 246} fontSize={12}>右心室 → 肺动脉 → 肺部毛细血管网 → 肺静脉 → 左心房</text>
      <text x={PX + 12} y={PY + 282} fontSize={13} fontWeight={800}>两条循环同时进行，在心脏处汇合</text>
      <text x={PX + 12} y={PY + 304} fontSize={12} fill={MUTE}>体循环给组织细胞送去 O₂ 和营养物质；肺循环</text>
      <text x={PX + 12} y={PY + 322} fontSize={12} fill={MUTE}>把 CO₂ 排出、把 O₂ 补上。左心室和右心室同时收缩。</text>
      <text x={PX + 12} y={PY + 358} fontSize={12} fontWeight={700}>经过心脏的次数</text>
      <text x={PX + 12} y={PY + 378} fontSize={12}>静脉注射的药物 → 肺：1 次；→ 脚或脑：2 次</text>
    </g>
  );
  const findBody = (
    <g>
      <text x={PX + 12} y={PY + 54} fontSize={13}>点一点图上的血管，回答下面两个问题：</text>
      <rect x={PX + 12} y={PY + 66} width={PW - 24} height={74} rx={5} fill={found.a ? '#E6F6EF' : '#fff'} stroke={INK} strokeWidth={2} />
      <text x={PX + 24} y={PY + 88} fontSize={13} fontWeight={800}>① 哪条「动脉」里流的是静脉血？</text>
      <text x={PX + 24} y={PY + 112} fontSize={13} fill={found.a ? GREEN : MUTE} fontWeight={found.a ? 800 : 400}>{found.a ? '✔ 肺动脉：流的是静脉血，去肺换气' : '点图上的血管来回答'}</text>
      <rect x={PX + 12} y={PY + 150} width={PW - 24} height={74} rx={5} fill={found.v ? '#E6F6EF' : '#fff'} stroke={INK} strokeWidth={2} />
      <text x={PX + 24} y={PY + 172} fontSize={13} fontWeight={800}>② 哪条「静脉」里流的是动脉血？</text>
      <text x={PX + 24} y={PY + 196} fontSize={13} fill={found.v ? GREEN : MUTE} fontWeight={found.v ? 800 : 400}>{found.v ? '✔ 肺静脉：流的是动脉血，从肺回来' : '点图上的血管来回答'}</text>
      <rect x={PX + 12} y={PY + 240} width={PW - 24} height={122} rx={5} fill={INK} />
      <text x={PX + 24} y={PY + 262} fontSize={12} fill={YELLOW} fontWeight={800}>为什么会这样？</text>
      <text x={PX + 24} y={PY + 284} fontSize={12} fill="#fff">动脉、静脉是按血流方向分的：离心的是动脉，</text>
      <text x={PX + 24} y={PY + 302} fontSize={12} fill="#fff">回心的是静脉。动脉血、静脉血是按含氧量分的。</text>
      <text x={PX + 24} y={PY + 324} fontSize={12} fill="#fff">肺动脉把静脉血送去肺，肺静脉把动脉血送回心，</text>
      <text x={PX + 24} y={PY + 342} fontSize={12} fill="#fff">所以「动脉里都是动脉血」是错的。</text>
    </g>
  );
  const ck = circ === 'pul' ? 'pul' : 'sys';
  const got = built[ck], full = got.length === ORDER[ck].length;
  const circBody = circ === 'find' ? findBody : circ === 'both' ? bothBody : (
    <g>
      <text x={PX + 12} y={PY + 54} fontSize={13}>按顺序点击图上的结构，连出{ck === 'sys' ? '体循环' : '肺循环'}的路线：</text>
      {chain(ck, false)}
      <text x={PX + 12} y={PY + 124} fontSize={12} fill={full ? GREEN : MUTE} fontWeight={full ? 800 : 400}>
        {full ? '✔ 5 站全部连对' : `已连 ${got.length} / 5 站，下一步：${NAME[ORDER[ck][got.length]]}`}
      </text>
      {full && (
        <g fontSize={12}>
          <text x={PX + 12} y={PY + 148}>{ck === 'sys' ? '左心室 → 主动脉 → 各级动脉 → 全身毛细血管网' : '右心室 → 肺动脉 → 肺部毛细血管网'}</text>
          <text x={PX + 12} y={PY + 168}>{ck === 'sys' ? '→ 各级静脉 → 上、下腔静脉 → 右心房' : '→ 肺静脉 → 左心房'}</text>
          <text x={PX + 12} y={PY + 190} fontWeight={800} fill={ck === 'sys' ? VEN : ART}>{ck === 'sys' ? '血液变化：动脉血 → 静脉血（O₂ 减少、CO₂ 增多）' : '血液变化：静脉血 → 动脉血（O₂ 增加、CO₂ 减少）'}</text>
        </g>
      )}
      {trapBox}
    </g>
  );
  const ch = CHEM[organ];
  const chemBody = (
    <g>
      <text x={PX + 12} y={PY + 54} fontSize={13}>血液流经<b>{CHEM_NAME[organ]}</b>前后（每 100 mL 血液）</text>
      {SUBS.map((s, i) => {
        const [a, c] = ch[s.k], y = PY + 68 + i * 72, d = c - a;
        return (
          <g key={s.k}>
            <text x={PX + 12} y={y + 12} fontSize={12} fontWeight={800}>{s.name}</text>
            <text x={PX + PW - 12} y={y + 12} fontSize={11} textAnchor="end" fill={MUTE}>{s.unit}/100 mL</text>
            <text x={PX + 50} y={y + 31} fontSize={11} textAnchor="end" fill={MUTE}>流入</text>
            <rect x={PX + 54} y={y + 20} width={(a / s.max) * 180} height={13} fill="#C9C6D2" stroke={INK} strokeWidth={1.5} />
            <text x={PX + 60 + (a / s.max) * 180} y={y + 31} fontSize={12} fontWeight={700} fontFamily="var(--num)">{a}</text>
            <text x={PX + 50} y={y + 49} fontSize={11} textAnchor="end" fill={MUTE}>流出</text>
            <rect x={PX + 54} y={y + 38} width={(c / s.max) * 180} height={13} fill={organ === 'lung' ? ART : VEN} stroke={INK} strokeWidth={1.5} />
            <text x={PX + 60 + (c / s.max) * 180} y={y + 49} fontSize={12} fontWeight={700} fontFamily="var(--num)">{c}</text>
            <text x={PX + PW - 12} y={y + 43} fontSize={13} fontWeight={800} textAnchor="end" fill={d > 0 ? GREEN : d < 0 ? ART : MUTE}>{d > 0 ? `↑ +${d}` : d < 0 ? `↓ −${-d}` : '不变'}</text>
          </g>
        );
      })}
      <rect x={PX + 12} y={PY + 362} width={PW - 24} height={66} rx={5} fill={INK} />
      <text x={PX + 24} y={PY + 382} fontSize={12} fill={YELLOW} fontWeight={800}>{CHEM_NAME[organ]}：{organ === 'lung' ? '静脉血 → 动脉血' : '动脉血 → 静脉血'}</text>
      {wrap(ch.note, 24).slice(0, 2).map((t, i) => <text key={i} x={PX + 24} y={PY + 402 + i * 17} fontSize={12} fill="#fff">{t}</text>)}
    </g>
  );
  const panel = mode === 'over' ? card('心动周期：心房收缩 → 心室收缩 → 全心舒张', overBody)
    : mode === 'trace' ? card('追踪：药物走过的路线', traceBody)
      : mode === 'circ' ? card(circ === 'find' ? '找血管：动脉里流的都是动脉血吗' : circ === 'both' ? '两条循环同时进行' : circ === 'sys' ? '体循环：左心室 → 右心房' : '肺循环：右心室 → 左心房', circBody)
        : card('物质变化：流经不同器官，血液成分不同', chemBody);

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="血液循环模式图：心脏四腔、体循环和肺循环">
      <defs>
        <linearGradient id="blood-g-body" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor={ART} /><stop offset="1" stopColor={VEN} /></linearGradient>
        <linearGradient id="blood-g-lung" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor={VEN} /><stop offset="1" stopColor={ART} /></linearGradient>
      </defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {under}
      {tube(dOf(portal), VEN)}
      {beds}
      <rect x={215} y={132} width={190} height={190} rx={28} fill={MYO} stroke={INK} strokeWidth={3} />
      {tube(dOf(aorta(367)), ART)}
      {tube(dOf(svc(63)), VEN)}
      {tube(dOf(svc(119)), VEN)}
      {tube(dOf(ivc(255)), VEN)}
      {tube(dOf(ivc(311)), VEN)}
      {tube(dOf(ivc(367)), VEN)}
      {tube(dOf(trunk), VEN)}
      {tube(dOf(pvein), ART)}
      {cav('ra', 0.09 * b.at, VEN)}
      {cav('rv', 0.1 * b.vt, VEN)}
      {cav('la', 0.09 * b.at, ART)}
      {cav('lv', 0.1 * b.vt, ART)}
      {lungs}
      {over}
      {valves}
      {particles}
      {traceOver}
      {labels}
      {hits}
      {panel}
    </svg>
  );

  // ---------- 讲解：随每一步、每个状态变化 ----------
  const st = route.stations[stop];
  const phaseTalk: React.ReactNode[] = [
    <>现在是<b>心房收缩</b>（{sec(PH_A)} s）：左右心房同时收缩，把血挤进心室。<b>房室瓣打开</b>，动脉瓣关闭，血液不会倒流回静脉。</>,
    <>现在是<b>心室收缩</b>（{sec(PH_V)} s）：<b>房室瓣关闭</b>，血不能倒流回心房；<b>动脉瓣打开</b>，左心室把血射进主动脉，右心室把血射进肺动脉。左心室容积从 120 mL 降到 50 mL。</>,
    <>现在是<b>全心舒张</b>（{sec(1 - PH_A - PH_V)} s）：<b>动脉瓣关闭</b>，血不能倒流回心室；房室瓣打开，静脉里的血流入心房，再流入心室。</>,
  ];
  let say: React.ReactNode;
  let mood: Mood = 'happy';
  if (note) { say = note.text; mood = note.mood; }
  else if (mode === 'over') {
    if (running) say = <>心脏每分钟跳 <b>{hr}</b> 次，一个心动周期 <b>{sec(1)} s</b>：心房收缩 {sec(PH_A)} s → 心室收缩 {sec(PH_V)} s → 全心舒张 {sec(1 - PH_A - PH_V)} s。盯住黄色的瓣膜：房室瓣只在心房收缩和全心舒张时打开，动脉瓣只在心室收缩时打开，所以血液只能从静脉 → 心房 → 心室 → 动脉单向流动。点「暂停」可以一步一步看。</>;
    else { say = phaseTalk[b.phase]; mood = 'think'; }
  } else if (mode === 'trace') {
    if (finish) {
      if (guess === null) { say = <>到站了！从「{route.stations[0].name}」到「{st.name}」。数一数：路线里经过了几次心脏？每经过一组「心房 → 心室」算 1 次，在右边选一个数。</>; mood = 'think'; }
      else if (guess === route.passes) { say = <>答对了：{route.passes === 1 ? '从静脉注射的药物到肺，只经过右心房、右心室，所以经过心脏 1 次。' : '从静脉注射的药物到身体各器官，要先过右心房、右心室（第 1 次），在肺里换气后再过左心房、左心室（第 2 次），所以经过心脏 2 次。'}换个起点或终点再走一遍，看看次数怎么变。</>; mood = 'wow'; }
      else { say = <>不对，再数一数：每经过一组「心房 → 心室」算 1 次经过心脏。看右边的路线里出现了几组。</>; mood = 'oops'; }
    } else if (stop === 0 && !auto && stepTo < 0) say = <>选好起点和终点，点「出发」或「下一站」。药物会沿着血管一站一站走，每到一站图上都会圈出来。走完全程后数一数：路线里出现了几组「心房 → 心室」？</>;
    else say = <>{TALK[st.id]}（第 {stop + 1} / {route.stations.length} 站）</>;
  } else if (mode === 'circ') {
    if (circ === 'find') {
      if (!found.a) { say = <>陷阱题：动脉里流的都是动脉血吗？点一点图上的血管，找出「流静脉血的动脉」。</>; mood = 'think'; }
      else if (!found.v) { say = <>找到了：<b>肺动脉里流的是静脉血</b>。再找：哪条静脉里流的是动脉血？</>; mood = 'wow'; }
      else { say = <>两条都找到了：<b>肺动脉流静脉血</b>（去肺换气），<b>肺静脉流动脉血</b>（从肺回来）。动脉、静脉是按血流方向分的，动脉血、静脉血是按含氧量分的，两回事。</>; mood = 'wow'; }
    } else if (circ === 'both') {
      say = <>两条循环<b>同时进行</b>，在心脏处汇合：左心室射出的血经体循环回到右心房，右心室射出的血经肺循环回到左心房，在心脏里接成一条完整的路线。不是先体循环、后肺循环。</>;
      mood = 'wow';
    } else if (full) {
      say = <>{ck === 'sys' ? '体循环连对了：左心室 → 主动脉 → 各级动脉 → 全身毛细血管网 → 各级静脉 → 上、下腔静脉 → 右心房。血液把 O₂ 和营养物质送给组织细胞，带走 CO₂ 等废物，由动脉血变成静脉血。' : '肺循环连对了：右心室 → 肺动脉 → 肺部毛细血管网 → 肺静脉 → 左心房。血液在肺里得到 O₂、排出 CO₂，由静脉血变成动脉血。'}{built.sys.length === 5 && built.pul.length === 5 ? '两条循环都连出来了，点「两条同时」看它们怎样在心脏处汇合。' : `再点「${ck === 'sys' ? '肺循环' : '体循环'}」把另一条也连出来。`}</>;
      mood = 'wow';
    } else if (got.length === 0) say = <>{ck === 'sys' ? '体循环' : '肺循环'}：血液从{ck === 'sys' ? '左心室' : '右心室'}出发，回到{ck === 'sys' ? '右心房' : '左心房'}。请在图上按顺序点击路线上的结构，连出完整的路线。</>;
    else say = <>正在连{ck === 'sys' ? '体循环' : '肺循环'}的路线（已连 {got.length} / 5 站）。下一步：点图上的「{NAME[ORDER[ck][got.length]]}」。</>;
  } else {
    say = <>血液流经<b>{CHEM_NAME[organ]}</b>：O₂ {ch.o2[0]} → {ch.o2[1]}，CO₂ {ch.co2[0]} → {ch.co2[1]}，营养物质 {ch.nut[0]} → {ch.nut[1]}，尿素 {ch.urea[0]} → {ch.urea[1]}（每 100 mL 血液）。{ch.note}。</>;
    mood = 'wow';
  }

  const items: [string, React.ReactNode][] =
    mode === 'over' ? [['心率', `${hr} 次/分`], ['心动周期', `${sec(1)} s`], ['当前时相', ['心房收缩', '心室收缩', '全心舒张'][b.phase]], ['左心室容积', `${Math.round(vol)} mL`]]
      : mode === 'trace' ? [['起点', from === 'arm' ? '手臂静脉注射' : '小肠吸收'], ['终点', to === 'lung' ? '肺' : to === 'leg' ? '脚部伤口' : '脑'], ['走到第几站', `${stop + 1} / ${route.stations.length}`], ['经过心脏', guess === route.passes ? `${route.passes} 次` : '走完再数']]
        : mode === 'circ' ? [['体循环', built.sys.length === 5 ? '已连出 ✔' : `${built.sys.length} / 5 站`], ['肺循环', built.pul.length === 5 ? '已连出 ✔' : `${built.pul.length} / 5 站`], ['流静脉血的动脉', found.a ? '肺动脉 ✔' : '？'], ['流动脉血的静脉', found.v ? '肺静脉 ✔' : '？']]
          : [['器官', CHEM_NAME[organ]], ['O₂', `${ch.o2[0]} → ${ch.o2[1]} mL`], ['营养物质', `${ch.nut[0]} → ${ch.nut[1]} mg`], ['尿素', `${ch.urea[0]} → ${ch.urea[1]} mg`]];

  return (
    <ItemShell
      id="blood"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={(v) => { setMode(v); setNote(null); }} options={[['over', '总览'], ['trace', '追踪'], ['circ', '两条循环'], ['chem', '物质变化']]} />
          {mode === 'over' && (
            <>
              <button type="button" className="btn sm sun" onClick={() => { sfx.tap(); setRunning((r) => !r); }}>{running ? '❚❚ 暂停' : '▶ 继续跳动'}</button>
              {!running && <button type="button" className="btn sm" onClick={stepPhase} disabled={phasing}>下一时相</button>}
              <Seg value={slow ? 'slow' : 'real'} onChange={(v) => setSlow(v === 'slow')} options={[['slow', '慢放 3 倍'], ['real', '正常速度']]} />
              <Slider label="心率" value={hr} min={60} max={120} step={5} unit="次/分" onChange={setHr} color="var(--orange)" />
            </>
          )}
          {mode === 'trace' && (
            <>
              <Seg value={from} onChange={(v) => resetTrace(v, to)} options={[['arm', '手臂静脉注射'], ['gut', '口服药物（小肠吸收）']]} />
              <Seg value={to} onChange={(v) => resetTrace(from, v)} options={[['lung', '到肺'], ['leg', '到脚部伤口'], ['brain', '到脑']]} />
              <button type="button" className="btn sm sun" onClick={playTrace}>{auto ? '❚❚ 暂停' : finish ? '↻ 重走一遍' : '▶ 出发'}</button>
              <button type="button" className="btn sm" onClick={stepTrace} disabled={finish}>下一站</button>
            </>
          )}
          {mode === 'circ' && (
            <>
              <Seg value={circ} onChange={(v) => { setCirc(v); setNote(null); }} options={[['sys', '体循环'], ['pul', '肺循环'], ['both', '两条同时'], ['find', '找血管']]} />
              {(circ === 'sys' || circ === 'pul') && <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setBuilt((o) => ({ ...o, [circ]: [] })); setNote(null); }}>重连</button>}
            </>
          )}
          {mode === 'chem' && <Seg value={organ} onChange={setOrgan} options={[['lung', '肺'], ['gut', '小肠'], ['liver', '肝'], ['kidney', '肾'], ['brain', '脑'], ['leg', '下肢']]} />}
        </>
      }
      readout={<Readout items={items} />}
      side={
        <Problem
          q="（1）从手臂静脉注射药物，药物到达肺部至少要经过心脏几次？（2）药物到达脚部伤口至少要经过心脏几次？（3）某人心率 75 次/分，每搏输出量 70 mL，每分钟左心室射出的血液是多少升？"
          fields={[{ label: '（1）经过心脏', answer: 1, unit: '次' }, { label: '（2）经过心脏', answer: 2, unit: '次' }, { label: '（3）每分钟射出', answer: 5.25, unit: 'L' }]}
          hint="药物从静脉 → 右心房 → 右心室 → 肺动脉 → 肺，经过右心房、右心室算 1 次；到脚还要再经过左心房、左心室。每分钟输出量 = 心率 × 每搏输出量，1000 mL = 1 L。"
          solution={<p>（1）手臂静脉 → 上腔静脉 → 右心房 → 右心室 → 肺动脉 → 肺：只经过右心房、右心室，1 次。（2）接着肺静脉 → 左心房 → 左心室 → 主动脉 → 各级动脉 → 下肢毛细血管网（脚部伤口）：又经过左心房、左心室，共 2 次。（3）每分钟射出 75 × 70 = 5250 mL = 5.25 L。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
