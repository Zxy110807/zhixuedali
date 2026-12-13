import { useRef, useState, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', GREY = '#6B6874';
const DOMF = '#E4ECFB', RECF = '#FFE9DE';
const halo = { paintOrder: 'stroke', stroke: '#FFFDF8', strokeWidth: 4, strokeLinejoin: 'round' } as const;

type G = 'AA' | 'Aa' | 'aa';
type Mode = 'cross' | 'board' | 'sim' | 'test' | 'self';
type Talk = { text: ReactNode; mood: Mood };
/** 每种模式各自给出：画面内容、操作按钮、实时数据、讲解。 */
type Part = { svg: ReactNode; controls: ReactNode; readout: [string, ReactNode][]; talk: Talk };
type SvgRef = RefObject<SVGSVGElement | null>;
type Pt = { x: number; y: number };

const MODES: [Mode, string][] = [['cross', '杂交实验'], ['board', '遗传图解'], ['sim', '模拟实验'], ['test', '测交验证'], ['self', '连续自交']];
const GOPTS: [G, string][] = [['AA', 'AA'], ['Aa', 'Aa'], ['aa', 'aa']];

const norm = (a: string, b: string) => (a === 'A' ? a + b : b + a) as G; // 显性因子写在前面
const isTall = (g: string) => g.includes('A');
const ease = (p: number) => { const x = clamp(p, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const seg = (a: Pt, b: Pt, u: number): Pt => ({ x: lerp(a.x, b.x, ease(u)), y: lerp(a.y, b.y, ease(u)) });
const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** 最简分数文字：fr(2, 8) → 1/4，fr(0, 4) → 0，fr(4, 4) → 1。 */
const fr = (n: number, d: number) => { if (n === 0) return '0'; const g = gcd(n, d); return d / g === 1 ? String(n / g) : `${n / g}/${d / g}`; };
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹', SUB = '₀₁₂₃₄₅₆₇₈₉';
const sup = (n: number) => String(n).split('').map((c) => SUP[Number(c)]).join('');
const sub = (n: number) => String(n).split('').map((c) => SUB[Number(c)]).join('');
/** 化成最简整数比：[2, 4, 2] → [1, 2, 1]。 */
const simplest = (xs: number[]) => { const g = xs.reduce((a, b) => gcd(a, b), 0) || 1; return xs.map((x) => x / g); };
/** 分母不超过 16 的概率化成整数比：[0.25, 0.5, 0.25] → [1, 2, 1]。 */
const ratioOf = (ps: number[]) => simplest(ps.map((p) => Math.round(p * 16)));

/** 豌豆植株（示意）：x 是根部，y 是地面，tall 为高茎。 */
function Pea({ x, y, tall, s = 1, op = 1 }: { x: number; y: number; tall: boolean; s?: number; op?: number }) {
  const h = (tall ? 90 : 34) * s, n = tall ? 4 : 2, sw = Math.max(1, 1.6 * s);
  const pts = Array.from({ length: n + 1 }, (_, i) => `${(x + (i % 2 ? 2.5 : -2.5) * s).toFixed(1)},${(y - (h * i) / n).toFixed(1)}`).join(' ');
  return (
    <g opacity={op}>
      <polyline points={pts} fill="none" stroke="#2E7D4F" strokeWidth={Math.max(1.6, 3 * s)} strokeLinejoin="round" strokeLinecap="round" />
      {Array.from({ length: n }, (_, i) => {
        const yy = y - (h * (i + 0.55)) / n, side = i % 2 ? 1 : -1, lx = x + side * 8 * s;
        return <ellipse key={i} cx={lx} cy={yy} rx={7.5 * s} ry={4 * s} transform={`rotate(${side * -28} ${lx} ${yy})`} fill="#86CF7F" stroke={INK} strokeWidth={sw} />;
      })}
      <circle cx={x} cy={y - h - 4.5 * s} r={5 * s} fill="#FFFFFF" stroke={INK} strokeWidth={sw} />
      <circle cx={x} cy={y - h - 4.5 * s} r={1.8 * s} fill={VIOLET} />
    </g>
  );
}

/* ============================== ① 杂交实验：人工异花传粉 ============================== */

type Fl = { stamens: boolean; mature: boolean; bag: boolean; pollinated: boolean; late: boolean; selfed: boolean; foreignWait: boolean; foreignAfter: boolean; log: string[] };
const FL0: Fl = { stamens: true, mature: false, bag: false, pollinated: false, late: false, selfed: false, foreignWait: false, foreignAfter: false, log: [] };
type AK = 'emasc' | 'bag' | 'unbag' | 'mature' | 'poll' | 'grow1' | 'grow2';
const DUR: Record<AK, number> = { emasc: 1.2, bag: 0.6, unbag: 0.45, mature: 1.0, poll: 2.0, grow1: 1.0, grow2: 1.2 };
const MOM = { cx: 126, by: 206 }, DAD = { cx: 342, by: 206 };
const MS: Pt = { x: MOM.cx, y: MOM.by - 90 }; // 母本的柱头
const FA: Pt = { x: DAD.cx, y: DAD.by - 94 }; // 父本的花药（蘸花粉处）
const BR0: Pt = { x: 392, y: 236 }; // 毛笔放着时笔尖的位置
const ANTH: [number, number][] = [[-27, -84], [-16, -98], [16, -98], [27, -84], [-31, -66], [31, -66]]; // 雄蕊花药（相对花托）
const POLLEN: [number, number][] = [[-6, -3], [5, -4], [-2, -6], [7, 1], [-7, 2], [1, -1], [3, 3], [-4, 4]];
const ORDER8 = [0, 4, 2, 6, 1, 5, 3, 7];
const ORDER16 = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];
const STEPS: [string, string][] = [
  ['去雄', '花蕾期除去母本的全部雄蕊，防止自花传粉'],
  ['套袋', '防止外来花粉落到柱头上'],
  ['人工授粉', '雌蕊成熟时，把父本的花粉涂在柱头上'],
  ['再套袋', '保证种子只来自这次人工授粉'],
  ['收获种子', '种下杂交种子，长出 F₁（子一代）'],
  ['F₁ 自交', '豌豆自花传粉，不用去雄；统计 F₂'],
];

/** 这一轮操作结出的种子：自交、外来花粉、杂交各占多少，F₁、F₂ 的表现如何。 */
function crossResult(f: Fl, momTall: boolean) {
  const M: G = momTall ? 'AA' : 'aa';
  const foreign = f.foreignWait || f.foreignAfter;
  // 权重只是示意：没去雄时约一半种子来自自花传粉；没套袋时一部分来自旁边高茎植株的花粉
  const ws = f.selfed ? (f.pollinated ? 1 : 2) : 0, wf = foreign ? 0.6 : 0, wc = f.pollinated ? 1 : 0;
  const tot = ws + wf + wc;
  const w: Record<G, number> = { AA: 0, Aa: 0, aa: 0 };
  if (tot > 0) {
    w[M] += ws / tot;
    w[momTall ? 'AA' : 'Aa'] += wf / tot;
    w.Aa += wc / tot;
  }
  const valid = f.pollinated && !f.selfed && !foreign;
  const t1 = w.AA + w.Aa, t2 = w.AA + 0.75 * w.Aa; // F₁ 高茎比例；F₁ 自交后 F₂ 高茎比例
  const tall2 = valid ? 787 : Math.round(1064 * t2); // 有效杂交用孟德尔的实际数据 787 : 277
  return { seeds: tot > 0, valid, foreign, t1, tall2, short2: valid ? 277 : 1064 - tall2 };
}

function Flower({ cx, by, open, anth, ripe, stigmaRipe, pollen, own }: { cx: number; by: number; open: number; anth: number[]; ripe: boolean; stigmaRipe: boolean; pollen: boolean; own: boolean }) {
  const sx = 0.62 + 0.38 * open, sy = 0.78 + 0.22 * open;
  return (
    <g transform={`translate(${cx} ${by})`}>
      <line x1="0" y1="4" x2="0" y2="22" stroke="#2E7D4F" strokeWidth="5" strokeLinecap="round" />
      <g transform={`scale(${sx} ${sy})`}>
        <path d="M-58 -14C-76 -84 -36 -142 0 -144C36 -142 76 -84 58 -14Q0 0 -58 -14Z" fill="#FFFFFF" fillOpacity="0.6" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M-24 -40Q-30 -96 0 -124M24 -40Q30 -96 0 -124" fill="none" stroke="#C9B8FF" strokeWidth="1.5" />
        <path d="M-40 -8C-50 -40 -30 -62 -10 -64L10 -64C30 -62 50 -40 40 -8Q0 6 -40 -8Z" fill="#F1ECFF" fillOpacity="0.45" stroke={INK} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
      </g>
      <path d="M-20 4Q0 16 20 4L24 -12Q0 -4 -24 -12Z" fill="#86CF7F" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      {ANTH.map(([ax, ay], i) => anth[i] > 0.01 && (
        <g key={i} opacity={anth[i]} transform={`translate(${(1 - anth[i]) * 46} ${(1 - anth[i]) * -46})`}>
          <path d={`M${ax > 0 ? 3 : -3} -12Q${ax * 0.45} ${(ay - 12) / 2} ${ax} ${ay + 6}`} fill="none" stroke="#C7A94F" strokeWidth="1.8" />
          <ellipse cx={ax} cy={ay} rx="5" ry="7" fill={ripe ? '#FFC928' : '#F5E9B5'} stroke={INK} strokeWidth="1.6" />
          {ripe && <circle cx={ax + (ax > 0 ? 7 : -7)} cy={ay - 5} r="1.8" fill="#FFC928" stroke="#B8860B" strokeWidth="0.8" />}
        </g>
      ))}
      <ellipse cx="0" cy="-26" rx="7" ry="17" fill="#9ED36A" stroke={INK} strokeWidth="2" />
      <path d="M0 -42Q-3 -64 0 -86" fill="none" stroke="#6FAE4F" strokeWidth="3" />
      <ellipse cx="0" cy="-90" rx="7.5" ry="5" fill={stigmaRipe ? '#B8E36B' : '#E3F1C4'} stroke={INK} strokeWidth="1.8" />
      {(pollen || own) && POLLEN.slice(0, pollen ? 8 : 4).map(([px, py], i) => <circle key={i} cx={px} cy={py - 90} r="2.2" fill="#FFC928" stroke="#B8860B" strokeWidth="0.8" />)}
    </g>
  );
}

function Bag({ cx, by, dy, op, label }: { cx: number; by: number; dy: number; op: number; label: string }) {
  return (
    <g transform={`translate(${cx} ${by + dy})`} opacity={op}>
      <path d="M-46 10L-53 -146L-35 -157L-17 -146L0 -157L17 -146L35 -157L53 -146L46 10Z" fill="#EADBB8" fillOpacity="0.9" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M-30 -118L-26 -18M30 -118L26 -18" stroke="#C9B48A" strokeWidth="1.5" />
      <rect x="-30" y="6" width="60" height="9" rx="3" fill="#B88A4A" stroke={INK} strokeWidth="2" />
      <text y="-70" fontSize="15" fontWeight="700" textAnchor="middle">纸袋</text>
      {label && <text y="-50" fontSize="12" textAnchor="middle" fill={GREY}>{label}</text>}
    </g>
  );
}

function Brush({ x, y, loaded }: { x: number; y: number; loaded: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <line x1="11" y1="-11" x2="40" y2="-40" stroke="#8A5A36" strokeWidth="6" strokeLinecap="round" />
      <line x1="7" y1="-7" x2="13" y2="-13" stroke="#9AA3B5" strokeWidth="8" />
      <path d="M0 0C-3 -7 2 -13 9 -10C13 -6 9 -1 3 2Z" fill={loaded ? '#FFC928' : '#F3EEE3'} stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
    </g>
  );
}

function useCross(on: boolean, svg: SvgRef, win: () => void): Part {
  const [momTall, setMomTall] = useState(true);
  const [fl, setFl] = useState<Fl>(FL0);
  const [gen, setGen] = useState<0 | 1 | 2>(0);
  const [note, setNote] = useState<Talk | null>(null);
  const [okMom, setOkMom] = useState({ tall: false, short: false });
  const [busy, setBusy] = useState(false);
  const [, force] = useState(0);
  const q = useRef<{ k: AK; t: number }[]>([]);
  const br = useRef({ x: BR0.x, y: BR0.y, loaded: false, drag: false, hinted: false });

  useRaf(on && busy, (dt) => {
    const head = q.current[0];
    if (head) {
      head.t += dt;
      if (head.t >= DUR[head.k]) {
        q.current.shift();
        if (head.k === 'poll') sfx.ding();
        if (head.k === 'mature') sfx.pop();
      }
    }
    if (!q.current.length) setBusy(false);
    force((k) => k + 1);
  });
  const run = (...ks: AK[]) => { if (!ks.length) return; q.current.push(...ks.map((k) => ({ k, t: 0 }))); setBusy(true); };
  /** 某段动画的进度：正在播 → 0..1；还在排队 → 0；没有或已播完 → 1。 */
  const prog = (k: AK) => { const i = q.current.findIndex((x) => x.k === k); return i < 0 ? 1 : i > 0 ? 0 : Math.min(1, q.current[0].t / DUR[k]); };
  const queued = (k: AK) => q.current.some((x) => x.k === k);

  const momName = momTall ? '高茎' : '矮茎', dadName = momTall ? '矮茎' : '高茎';
  const M: G = momTall ? 'AA' : 'aa', F: G = momTall ? 'aa' : 'AA';

  const reset = () => {
    q.current = [];
    setBusy(false);
    setFl(FL0);
    setGen(0);
    setNote(null);
    br.current = { x: BR0.x, y: BR0.y, loaded: false, drag: false, hinted: false };
  };

  const act = (op: 'emasc' | 'bag' | 'poll', viaDrag = false) => {
    if (busy) return;
    if (gen > 0) { setNote({ text: <>这一轮已经收获种子了。想再做一次，点「重做」。</>, mood: 'think' }); return; }
    const f: Fl = { ...fl, log: [...fl.log] };
    if (op === 'emasc') {
      if (!f.stamens) { setNote({ text: <>母本的雄蕊已经全部去掉了，不用再去一次。</>, mood: 'think' }); return; }
      f.stamens = false;
      f.log.push('去雄');
      if (f.mature) f.late = true;
      setFl(f); run('emasc'); sfx.tap();
      setNote(f.late
        ? { text: <>太晚了！花已经成熟，豌豆是<b>闭花受粉</b>：花还没开，它自己的花粉就已经落到柱头上了。现在去雄也挽回不了——母本已经<b>自花传粉</b>。去雄必须在<b>花蕾期</b>（花粉还没成熟时）进行。</>, mood: 'oops' }
        : { text: <>去雄：趁<b>花蕾期</b>花粉还没成熟，用镊子除去{momName}母本的<b>全部雄蕊</b>，它就不能自花传粉了。只给母本去雄，父本要留着雄蕊提供花粉。下一步：套袋。</>, mood: 'happy' });
      return;
    }
    if (op === 'bag') {
      if (f.bag) { setNote({ text: <>花已经套着纸袋了。</>, mood: 'think' }); return; }
      const second = f.pollinated;
      f.bag = true;
      f.log.push(second ? '再套袋' : '套袋');
      const ks: AK[] = ['bag'];
      let selfNow = false;
      if (!second && !f.mature) {
        f.mature = true; // 套袋后等待雌蕊成熟
        ks.push('mature');
        if (f.stamens) { f.selfed = true; selfNow = true; }
      }
      setFl(f); run(...ks); sfx.whoosh();
      if (selfNow) setNote({ text: <>还没去雄就套袋等待：花在袋子里成熟了。豌豆<b>闭花受粉</b>，开花前自己的花粉就落到了柱头上——母本已经<b>自花传粉</b>，结出的不是杂交种子。应该<b>先去雄、再套袋</b>。</>, mood: 'oops' });
      else if (second) setNote(f.selfed || f.foreignWait
        ? { text: <>再套袋做好了，可惜前面已经出了问题：{f.selfed ? '母本自花传粉了' : '去雄后没有及时套袋'}。可以收获种子看看后果，或者点「重做」。</>, mood: 'think' }
        : { text: <>再套袋：授粉后立即套上纸袋，保证结出的种子只来自这次人工授粉。<b>去雄 → 套袋 → 人工授粉 → 套袋</b>，人工异花传粉完成！点「⑤ 收获种子」种下 F₁。</>, mood: 'wow' });
      else setNote({ text: <>套袋：给去过雄的花套上纸袋，<b>防止外来花粉</b>落到柱头上，然后等雌蕊成熟……成熟了！现在用毛笔蘸取父本（{dadName}）的花粉涂到母本柱头上：<b>拖动右下角的毛笔</b>，或点「③ 人工授粉」。</>, mood: 'happy' });
      return;
    }
    // 人工授粉
    if (f.pollinated) { setNote({ text: <>已经授过粉了。</>, mood: 'think' }); return; }
    f.log.push('授粉');
    const ks: AK[] = [];
    if (f.bag) { f.bag = false; ks.push('unbag'); } // 授粉时要取下纸袋
    let waited = false;
    if (!f.mature) {
      f.mature = true; // 授粉要等雌蕊成熟
      ks.push('mature');
      waited = true;
      if (f.stamens) f.selfed = true;
      else f.foreignWait = true; // 去雄后没套袋就等雌蕊成熟，柱头一直露在外面
    }
    f.pollinated = true;
    if (!viaDrag) ks.push('poll');
    setFl(f); run(...ks);
    if (viaDrag) sfx.ding();
    if (f.stamens) setNote({ text: <>母本的雄蕊还在！{waited ? '等到雌蕊成熟时，' : ''}豌豆<b>闭花受粉</b>，它自己的花粉早已落到柱头上，结出的种子会混有<b>自交</b>的后代。授粉前必须先<b>去雄</b>。</>, mood: 'oops' });
    else if (waited) setNote({ text: <>去雄后没有套袋就等雌蕊成熟：柱头一直暴露在外，可能落上<b>其他植株的花粉</b>（风、昆虫都会带来），结出的种子来历不明。去雄后应立即<b>套袋</b>。</>, mood: 'oops' });
    else setNote({ text: <>人工授粉：取下纸袋，用毛笔蘸取父本（{dadName}）成熟的花粉，涂在母本的<b>柱头</b>上。下一步要<b>立即再套袋</b>。</>, mood: 'happy' });
  };

  const next = () => {
    if (busy) return;
    if (gen === 0) {
      const f: Fl = { ...fl, log: [...fl.log] };
      if (f.pollinated && !f.bag) f.foreignAfter = true; // 授粉后没有再套袋
      const r = crossResult(f, momTall);
      if (!r.seeds) {
        sfx.fail();
        setNote({ text: f.stamens ? <>花还没成熟、也没有授粉，结不出种子。先按「去雄 → 套袋 → 人工授粉 → 套袋」操作。</> : <>母本已经去雄，但还没有授粉，不会结种子。</>, mood: 'think' });
        return;
      }
      setFl(f); setGen(1); run('grow1'); sfx.pop();
      const nT = Math.round(8 * r.t1);
      if (r.valid) {
        const both = momTall ? okMom.short : okMom.tall;
        setOkMom((o) => ({ ...o, [momTall ? 'tall' : 'short']: true }));
        setNote({ text: <>F₁ 的 8 株<b>全是高茎</b>{momTall ? '' : '（这次是反交：矮茎作母本）'}！矮茎性状在 F₁ 中没有表现出来：F₁ 表现出的高茎叫<b>显性性状</b>，没表现出的矮茎叫<b>隐性性状</b>。{both ? <><b>正交、反交的 F₁ 都是高茎</b>，结果相同。</> : null}矮茎真的消失了吗？点「⑥ F₁ 自交」。</>, mood: 'wow' });
      } else {
        const why = [f.selfed && '母本没有在花蕾期去雄，发生了自花传粉', f.foreignWait && '去雄后没有套袋', f.foreignAfter && '授粉后没有再套袋'].filter(Boolean).join('；');
        const seen = nT < 8
          ? <>F₁ 里竟有 <b>{8 - nT} 株矮茎</b>——那是母本 aa 自交得到的。</>
          : f.selfed ? <>F₁ 看上去全是高茎，其实一部分是母本自交得到的纯种 AA，外表看不出来。</>
            : momTall ? <>F₁ 看上去全是高茎，但可能混有外来花粉得到的 AA。</> : <>就算 F₁ 看起来正常，种子也可能来自外来花粉，结果不可信。</>;
        setNote({ text: <>这批种子不可靠：{why}。{seen}继续自交，看看后果。</>, mood: 'oops' });
      }
      return;
    }
    if (gen === 1) {
      setGen(2); run('grow2'); sfx.pop();
      const r = crossResult(fl, momTall);
      if (r.valid) {
        win();
        setNote({ text: <>F₂ 中高茎 <b>787</b> 株、矮茎 <b>277</b> 株（孟德尔的实际数据），787 : 277 ≈ 2.84 : 1，接近 <b>3 : 1</b>。隐性的矮茎在 F₂ 中又出现了，这叫<b>性状分离</b>。孟德尔研究的 7 对相对性状，F₂ 都接近 3 : 1。为什么？切换到「遗传图解」看他的解释。</>, mood: 'wow' });
      } else {
        const ratio = r.short2 === 0 ? '全是高茎，没有出现性状分离' : r.tall2 === 0 ? '全是矮茎' : `约 ${(r.tall2 / r.short2).toFixed(1)} : 1，不是 3 : 1`;
        setNote({ text: <>F₂ 高茎 {r.tall2} 株、矮茎 {r.short2} 株，{ratio}。原因：F₁ 里混进了自交（或外来花粉）得到的纯合子 {M}，它们自交后代不发生性状分离。点「重做」，按规范操作一次。</>, mood: 'oops' });
      }
    }
  };

  // ---- 毛笔：拖到父本花药上蘸花粉，再拖到母本柱头上授粉 ----
  const canBrush = !busy && gen === 0 && !fl.pollinated;
  const grabBrush = (e: RPointerEvent) => {
    if (!canBrush) return;
    sfx.tap();
    const b = br.current;
    b.drag = true;
    let used = false;
    startDrag(e, (ev) => {
      const p = svgPoint(svg.current, ev.clientX, ev.clientY);
      b.x = clamp(p.x, 18, 432);
      b.y = clamp(p.y, 44, 246);
      if (!b.loaded && Math.hypot(b.x - FA.x, b.y - FA.y) < 30) { b.loaded = true; sfx.pop(); }
      if (!used && Math.hypot(b.x - MS.x, b.y - MS.y) < 24) {
        if (b.loaded) { used = true; b.loaded = false; act('poll', true); }
        else if (!b.hinted) { b.hinted = true; setNote({ text: <>毛笔上还没有花粉：先把毛笔拖到<b>父本的花药</b>上蘸一蘸。</>, mood: 'think' }); }
      }
      force((k) => k + 1);
    }, () => { b.drag = false; b.x = BR0.x; b.y = BR0.y; force((k) => k + 1); });
  };

  // ---- 画面 ----
  const res = crossResult(fl, momTall);
  const open = fl.mature ? ease(prog('mature')) : 0;
  const emP = prog('emasc');
  const anth = ANTH.map((_, i) => (fl.stamens ? 1 : 1 - clamp(emP * 6 - i, 0, 1)));
  const head = q.current[0];
  let bx = br.current.x, byy = br.current.y, loaded = br.current.loaded;
  if (head?.k === 'poll') {
    const p = head.t / DUR.poll;
    const pt = p < 0.3 ? seg(BR0, FA, p / 0.3) : p < 0.4 ? { x: FA.x + 3 * Math.sin(p * 120), y: FA.y } : p < 0.72 ? seg(FA, MS, (p - 0.4) / 0.32) : p < 0.82 ? { x: MS.x + 3 * Math.sin(p * 120), y: MS.y } : seg(MS, BR0, (p - 0.82) / 0.18);
    bx = pt.x; byy = pt.y; loaded = p > 0.32 && p < 0.78;
  }
  const pollenOn = fl.pollinated && (!queued('poll') || prog('poll') > 0.78);
  let bag: { dy: number; op: number } | null = null;
  if (fl.bag) { const p = ease(prog('bag')); bag = { dy: -10 * (1 - p), op: p }; }
  else if (queued('unbag')) { const p = ease(prog('unbag')); bag = { dy: -14 * p, op: 1 - p }; }
  const bagLabel = head?.k === 'mature' ? '等雌蕊成熟…' : fl.pollinated ? '已授粉' : fl.mature ? (fl.stamens ? '已自花传粉' : '雌蕊已成熟') : '';
  // 去雄动画里的镊子
  let tweez: ReactNode = null;
  if (head?.k === 'emasc') {
    const i = Math.min(5, Math.floor(emP * 6)), u = emP * 6 - i;
    const tx = MOM.cx + ANTH[i][0] + u * 46, ty = MOM.by + ANTH[i][1] - u * 46;
    const ex = Math.min(236, tx + 34), ey = Math.max(16, ty - 40);
    tweez = <g pointerEvents="none"><line x1={ex} y1={ey} x2={tx + 2} y2={ty - 2} stroke="#9AA3B5" strokeWidth="3" strokeLinecap="round" /><line x1={ex + 5} y1={ey + 3} x2={tx + 4} y2={ty + 1} stroke="#6B7385" strokeWidth="3" strokeLinecap="round" /></g>;
  }
  const momState = !fl.mature ? (fl.stamens ? '花蕾期：雄蕊、雌蕊都还没成熟' : '花蕾期：已经去雄') : fl.pollinated ? `已授粉${fl.bag ? '，已再套袋' : '，还没套袋'}` : fl.stamens ? '花已成熟：已经自花传粉了' : '雌蕊已成熟，可以授粉';
  const st = [
    fl.selfed || fl.late ? 'x' : !fl.stamens ? 'ok' : '',
    fl.foreignWait ? 'x' : fl.log.includes('套袋') ? 'ok' : '',
    fl.pollinated ? 'ok' : '',
    fl.foreignAfter ? 'x' : fl.log.includes('再套袋') ? 'ok' : '',
    gen >= 1 ? 'ok' : '',
    gen >= 2 ? 'ok' : '',
  ];
  const why = [fl.selfed && '母本自花传粉了', fl.foreignWait && '去雄后没套袋', fl.foreignAfter && '授粉后没再套袋'].filter(Boolean).join('、');
  const verdict: [string, string] = gen >= 1
    ? (res.valid ? ['本次杂交有效：结出的都是杂交种子', GREEN] : [`本次杂交无效：${why}`, RED])
    : fl.selfed ? ['已经出错：母本自花传粉了', RED] : fl.foreignWait ? ['已经出错：柱头可能落上了外来花粉', RED] : ['母本：去雄、接受花粉、结种子；父本：提供花粉', GREY];
  const nT1 = Math.round(8 * res.t1), nT2 = Math.round((16 * res.tall2) / 1064);
  const g1 = gen >= 1 ? ease(prog('grow1')) : 1, g2 = gen >= 2 ? ease(prog('grow2')) : 1;
  const f1Cap = gen < 1 ? '？' : nT1 === 8 ? (res.valid ? '全部高茎（遗传因子组成 Aa）' : '看上去全是高茎（来源不可靠）') : `高茎 ${nT1} 株、矮茎 ${8 - nT1} 株`;
  const f2Cap = gen < 2 ? '？' : res.short2 === 0 ? `高茎 ${res.tall2} 株，没有矮茎` : res.tall2 === 0 ? `全是矮茎 ${res.short2} 株` : `高茎 ${res.tall2} : 矮茎 ${res.short2} ≈ ${(res.tall2 / res.short2).toFixed(2)} : 1`;
  const f2Sub = gen < 2 ? '' : res.valid ? '性状分离：隐性性状在 F₂ 中重新出现' : res.short2 === 0 ? '没有出现性状分离：F₁ 不是杂种' : '偏离 3 : 1：F₁ 里混有纯合子';

  const svgEl = (
    <g>
      {/* 母本的花（放大） */}
      <rect x="12" y="12" width="228" height="238" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="32" fontSize="13" fontWeight="700">母本 ♀（{momName}）· 花的放大图</text>
      <Flower cx={MOM.cx} by={MOM.by} open={open} anth={anth} ripe={fl.stamens && open > 0.6} stigmaRipe={open > 0.6} pollen={pollenOn} own={fl.selfed && open > 0.8} />
      {!bag && (
        <g fontSize="12" fill={GREY}>
          <text x="22" y="100">柱头</text>
          <line x1="48" y1="97" x2={MS.x - 9} y2={MS.y} stroke={GREY} strokeWidth="1.2" />
          {anth[4] > 0.5 ? <><text x="22" y="142">花药</text><line x1="48" y1="139" x2={MOM.cx - 36} y2={MOM.by - 66} stroke={GREY} strokeWidth="1.2" /></> : <text x="22" y="142">已去雄</text>}
          <text x="22" y="184">子房</text>
          <line x1="48" y1="181" x2={MOM.cx - 8} y2={MOM.by - 26} stroke={GREY} strokeWidth="1.2" />
        </g>
      )}
      {bag && <Bag cx={MOM.cx} by={MOM.by} dy={bag.dy} op={bag.op} label={bagLabel} />}
      {tweez}
      {fl.selfed && open > 0.8 && <text x="234" y="70" fontSize="12" fontWeight="700" textAnchor="end" fill={RED} {...halo}>自花传粉了！</text>}
      {(fl.foreignWait || fl.foreignAfter) && <text x="234" y="88" fontSize="12" fontWeight="700" textAnchor="end" fill={ORANGE} {...halo}>可能有外来花粉</text>}
      <text x="24" y="244" fontSize="12" fill={GREY}>{momState}</text>

      {/* 父本的花 */}
      <rect x="248" y="12" width="188" height="238" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="260" y="32" fontSize="13" fontWeight="700">父本 ♂（{dadName}）的花</text>
      <Flower cx={DAD.cx} by={DAD.by} open={1} anth={[1, 1, 1, 1, 1, 1]} ripe stigmaRipe pollen={false} own={false} />
      <text x="430" y="52" fontSize="12" textAnchor="end" fill={GREY}>成熟的花药</text>
      <line x1="394" y1="56" x2={FA.x + 20} y2={FA.y - 4} stroke={GREY} strokeWidth="1.2" />
      <text x="260" y="244" fontSize="12" fill={GREY}>父本不去雄，提供花粉</text>
      {br.current.drag && (
        <circle cx={br.current.loaded ? MS.x : FA.x} cy={br.current.loaded ? MS.y : FA.y} r={br.current.loaded ? 22 : 28} fill="none" stroke={br.current.loaded ? GREEN : YELLOW} strokeWidth="3" strokeDasharray="6 4" />
      )}

      {/* 操作步骤 */}
      <rect x="12" y="258" width="424" height="194" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="279" fontSize="13" fontWeight="700">人工异花传粉 → 杂交 → 自交</text>
      <text x="424" y="279" fontSize="11" textAnchor="end" fill={GREY}>点下方按钮按顺序操作</text>
      {STEPS.map(([name, desc], i) => {
        const y = 303 + i * 23, s = st[i];
        return (
          <g key={name}>
            <circle cx="33" cy={y - 4} r="9" fill={s === 'ok' ? GREEN : s === 'x' ? RED : '#fff'} stroke={INK} strokeWidth="2" />
            <text x="33" y={y} fontSize="11" fontWeight="900" textAnchor="middle" fill={s ? '#fff' : INK}>{s === 'ok' ? '✔' : s === 'x' ? '✖' : i + 1}</text>
            <text x="50" y={y} fontSize="13" fontWeight="700">{name}</text>
            <text x="126" y={y} fontSize="12" fill={GREY}>{desc}</text>
          </g>
        );
      })}
      <text x="24" y="443" fontSize="12" fontWeight="700" fill={verdict[1]}>{verdict[0]}</text>

      {/* 遗传图解 */}
      <rect x="446" y="12" width="362" height="440" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="460" y="34" fontSize="14" fontWeight="700">遗传图解（{momTall ? '正交' : '反交'}）</text>
      <text x="796" y="34" fontSize="11" textAnchor="end" fill={GREY}>P 亲本 · F₁ 子一代 · F₂ 子二代</text>
      <text x="462" y="104" fontSize="17" fontWeight="900">P</text>
      <line x1="500" x2="780" y1="150" y2="150" stroke="#8A5A36" strokeWidth="2" />
      <Pea x={560} y={150} tall={momTall} />
      <Pea x={712} y={150} tall={!momTall} />
      <text x="636" y="114" fontSize="22" fontWeight="700" textAnchor="middle">×</text>
      <text x="560" y="168" fontSize="13" fontWeight="700" textAnchor="middle">{momName} ♀</text>
      <text x="712" y="168" fontSize="13" fontWeight="700" textAnchor="middle">{dadName} ♂</text>
      <text x="560" y="186" fontSize="14" fontStyle="italic" fontWeight="700" textAnchor="middle" fill={VIOLET}>{M}</text>
      <text x="712" y="186" fontSize="14" fontStyle="italic" fontWeight="700" textAnchor="middle" fill={VIOLET}>{F}</text>
      <path d="M636 192V208" stroke={INK} strokeWidth="2.5" />
      <path d="M630 205L636 215L642 205Z" fill={INK} />
      <text x="648" y="208" fontSize="12" fill={GREY}>杂交</text>
      <g opacity={gen >= 1 ? 1 : 0.2}>
        <text x="462" y="252" fontSize="16" fontWeight="900">F₁</text>
        <line x1="490" x2="786" y1="280" y2="280" stroke="#8A5A36" strokeWidth="2" />
        {Array.from({ length: 8 }, (_, k) => <Pea key={k} x={512 + 36 * k} y={280} tall={gen < 1 || ORDER8.indexOf(k) < nT1} s={0.62 * (0.3 + 0.7 * g1)} />)}
        <text x="636" y="300" fontSize="13" fontWeight="700" textAnchor="middle" fill={gen >= 1 && !res.valid ? RED : INK}>{f1Cap}</text>
      </g>
      <g opacity={gen >= 1 ? 1 : 0.2}>
        <path d="M636 308V322" stroke={INK} strokeWidth="2.5" />
        <path d="M630 319L636 329L642 319Z" fill={INK} />
        <text x="648" y="323" fontSize="12" fill={GREY}>⊗ 自交</text>
      </g>
      <g opacity={gen >= 2 ? 1 : 0.2}>
        <text x="462" y="372" fontSize="16" fontWeight="900">F₂</text>
        <line x1="484" x2="796" y1="396" y2="396" stroke="#8A5A36" strokeWidth="2" />
        {Array.from({ length: 16 }, (_, k) => <Pea key={k} x={496 + 19.4 * k} y={396} tall={gen < 2 ? k % 4 !== 3 : ORDER16.indexOf(k) < nT2} s={0.5 * (0.3 + 0.7 * g2)} />)}
        <text x="636" y="419" fontSize="14" fontWeight="700" textAnchor="middle" fill={gen >= 2 && !res.valid ? RED : INK}>{f2Cap}</text>
        <text x="636" y="440" fontSize="12" textAnchor="middle" fill={res.valid ? GREEN : RED}>{f2Sub}</text>
      </g>

      {/* 毛笔放在最上层 */}
      <Brush x={bx} y={byy} loaded={loaded} />
      {canBrush && (
        <g className="handle" onPointerDown={grabBrush}>
          <circle cx={bx + 14} cy={byy - 14} r="26" fill="transparent" />
        </g>
      )}
      {canBrush && !br.current.drag && fl.log.length > 0 && !fl.stamens && fl.bag && (
        <text x="384" y="200" fontSize="12" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>拖动毛笔 →</text>
      )}
    </g>
  );

  const nextOp = gen > 0 ? 'next' : fl.stamens && !fl.mature ? 'emasc' : !fl.bag && !fl.pollinated ? 'bag' : !fl.pollinated ? 'poll' : !fl.bag ? 'bag' : 'next';
  const stepWord = gen === 2 ? '得到 F₂' : gen === 1 ? '种出 F₁' : fl.pollinated ? (fl.bag ? '授粉后套袋' : '已授粉') : fl.bag ? '已套袋' : !fl.stamens ? '已去雄' : '未开始';
  return {
    svg: svgEl,
    controls: (
      <>
        <Seg value={momTall ? 'tall' : 'short'} onChange={(v) => { setMomTall(v === 'tall'); reset(); }} options={[['tall', '高茎作母本'], ['short', '矮茎作母本']]} />
        <button type="button" className={`btn sm ${nextOp === 'emasc' ? 'sun' : ''}`} disabled={busy || gen > 0} onClick={() => act('emasc')}>① 去雄</button>
        <button type="button" className={`btn sm ${nextOp === 'bag' ? 'sun' : ''}`} disabled={busy || gen > 0} onClick={() => act('bag')}>{fl.pollinated ? '④ 再套袋' : '② 套袋'}</button>
        <button type="button" className={`btn sm ${nextOp === 'poll' ? 'sun' : ''}`} disabled={busy || gen > 0} onClick={() => act('poll')}>③ 人工授粉</button>
        <button type="button" className={`btn sm ${nextOp === 'next' ? 'sun' : ''}`} disabled={busy || gen === 2} onClick={next}>{gen === 0 ? '⑤ 收获种子，种下 F₁' : '⑥ F₁ 自交，种出 F₂'}</button>
        <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>重做</button>
      </>
    ),
    readout: [
      ['母本 × 父本', `${momName} × ${dadName}`],
      ['当前进度', stepWord],
      ['F₁', gen >= 1 ? (nT1 === 8 ? '全部高茎' : `高${nT1} 矮${8 - nT1}`) : '—'],
      ['F₂ 高 : 矮', gen >= 2 ? `${res.tall2} : ${res.short2}` : '—'],
    ],
    talk: note ?? { text: <>孟德尔选豌豆做杂交实验：豌豆是<b>自花传粉、闭花受粉</b>的植物，自然状态下一般都是纯种，又有易于区分的相对性状（高茎、矮茎）。要让{momName}（母本）和{dadName}（父本）杂交，必须<b>人工异花传粉</b>。点「① 去雄」开始；也可以故意打乱顺序，看看会出什么问题。</>, mood: 'happy' },
  };
}

/* ============================== ② 遗传图解：配子分离与随机结合 ============================== */

const BG = { x: 330, y: 176, c: 104 }; // 棋盘左上角、格子边长
const MG = (j: number): Pt => ({ x: BG.x + BG.c / 2 + j * BG.c, y: 134 }); // 雄配子（上方一行）
const FG = (i: number): Pt => ({ x: 268, y: BG.y + BG.c / 2 + i * BG.c }); // 雌配子（左边一列）
const MCELL: Pt = { x: 434, y: 60 }, FCELL: Pt = { x: 140, y: 280 };

function Factor({ x, y, a }: { x: number; y: number; a: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-10" y="-13" width="20" height="26" rx="9" fill={a === 'A' ? '#BFD0FA' : '#FFC9B3'} stroke={INK} strokeWidth="2" />
      <text y="6" fontSize="16" fontWeight="900" textAnchor="middle" fontStyle="italic">{a}</text>
    </g>
  );
}

const gamTxt = (g: G) => (g[0] === g[1] ? `只有 ${g[0]} 一种` : 'A : a = 1 : 1');
function genoText(c: number[]) {
  const names = ['AA', 'Aa', 'aa'], k = simplest(c);
  const have = names.filter((_, i) => c[i] > 0);
  if (have.length === 1) return `全部是 ${have[0]}`;
  return `${have.join(' : ')} = ${k.filter((x) => x > 0).join(' : ')}`;
}
function phenoText(t: number, s: number) {
  if (s === 0) return '全部高茎';
  if (t === 0) return '全部矮茎';
  const [a, b] = simplest([t, s]);
  return `高茎 : 矮茎 = ${a} : ${b}`;
}

function useBoard(on: boolean): Part {
  const [p1, setP1] = useState<G>('Aa'); // ♀
  const [p2, setP2] = useState<G>('Aa'); // ♂
  const [play, setPlay] = useState(false);
  const [, force] = useState(0);
  const st = useRef({ step: 0, t: 0 }); // step 0..6：成对 → 分离 → 4 次结合 → 统计

  useRaf(on && play, (dt) => {
    const s = st.current;
    s.t += dt / (s.step === 0 ? 1.4 : 1);
    if (s.t >= 1) {
      s.t = 0;
      s.step = Math.min(6, s.step + 1);
      if (s.step >= 6) { setPlay(false); sfx.ding(); } else sfx.pop();
    }
    force((k) => k + 1);
  });
  const restart = (auto: boolean) => { st.current = { step: 0, t: 0 }; setPlay(auto); force((k) => k + 1); };
  const toggle = () => {
    sfx.tap();
    if (play) { setPlay(false); return; }
    if (st.current.step >= 6) st.current = { step: 0, t: 0 };
    setPlay(true);
  };
  const stepOnce = () => { sfx.tap(); setPlay(false); st.current = { step: Math.min(6, st.current.step + 1), t: 0 }; force((k) => k + 1); };

  const step = st.current.step, a = play ? st.current.t : 0;
  const g1 = [p1[0], p1[1]], g2 = [p2[0], p2[1]];
  const grid = g1.map((x) => g2.map((y) => norm(x, y)));
  const flat = grid.flat();
  const cnt = [flat.filter((g) => g === 'AA').length, flat.filter((g) => g === 'Aa').length, flat.filter((g) => g === 'aa').length];
  const nTall = cnt[0] + cnt[1];
  const sep = step >= 1 ? 1 : play ? ease(a) : 0;
  const filled = clamp(step - 1, 0, 4);
  const flying = play && step >= 1 && step <= 4 ? step - 1 : -1;
  const sumOp = step >= 6 ? 1 : play && step === 5 ? a : 0.22;
  const hyp = step === 0 ? [0, 1] : step === 1 ? [2] : step <= 5 ? [3] : [];
  const cellXY = (k: number) => { const i = k >> 1, j = k & 1; return { i, j, x: BG.x + j * BG.c, y: BG.y + i * BG.c }; };
  const last = flying >= 0 ? flying : filled - 1;
  const lc = last >= 0 ? cellXY(last) : null;

  const cap: [string, string[]] = step === 0
    ? ['① 体细胞：遗传因子成对存在', [`♀ ${p1}、♂ ${p2}：每个体细胞有一对遗传因子`, 'A 对 a 为显性：含 A 就表现高茎']]
    : step === 1
      ? ['② 形成配子：成对的遗传因子分离', ['分别进入不同的配子，每个配子只含一个', `♀ 配子 ${gamTxt(p1)}；♂ 配子 ${gamTxt(p2)}`]]
      : step <= 5 && lc
        ? ['③ 受精：雌雄配子随机结合', [`第 ${last + 1} 格：♀ ${g1[lc.i]} + ♂ ${g2[lc.j]} → ${grid[lc.i][lc.j]}`, '这种结合的概率 = 1/2 × 1/2 = 1/4']]
        : ['④ 统计：4 种结合机会均等', [genoText(cnt), phenoText(nTall, 4 - nTall)]];

  const HYP: string[][] = [
    ['① 性状由遗传因子决定：', '　 A 显性（高茎）、a 隐性（矮茎）'],
    ['② 体细胞中遗传因子成对存在'],
    ['③ 形成配子时成对的因子分离，', '　 配子中只含每对中的一个'],
    ['④ 受精时，雌雄配子随机结合'],
  ];
  const hy = [56, 98, 124, 166];
  const k = simplest(cnt);
  const segs: [string, number, string][] = [['AA', cnt[0], BLUE], ['Aa', cnt[1], VIOLET], ['aa', cnt[2], ORANGE]];
  let acc = 0;

  const svgEl = (
    <g>
      {/* 这一步在做什么 */}
      <rect x="14" y="14" width="290" height="118" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="26" y="38" fontSize="14" fontWeight="700">{cap[0]}</text>
      {cap[1].map((t, i) => <text key={i} x="26" y={64 + i * 22} fontSize="12.5" fill={i ? INK : GREY}>{t}</text>)}
      <text x="292" y="122" fontSize="11" textAnchor="end" fill={GREY}>第 {Math.min(step + 1, 6)} / 6 步</text>

      {/* 父本、母本的体细胞 */}
      <circle cx={MCELL.x} cy={MCELL.y} r="34" fill="#FFF6E5" stroke={INK} strokeWidth="2.5" />
      <text x="478" y="54" fontSize="13" fontWeight="700">♂ 父本 {p2}</text>
      <text x="478" y="72" fontSize="11" fill={GREY}>（体细胞）</text>
      <circle cx={FCELL.x} cy={FCELL.y} r="34" fill="#FFF6E5" stroke={INK} strokeWidth="2.5" />
      <text x={FCELL.x} y="334" fontSize="13" fontWeight="700" textAnchor="middle">♀ 母本 {p1}</text>
      <text x={FCELL.x} y="352" fontSize="11" textAnchor="middle" fill={GREY}>（体细胞）</text>
      {sep > 0 && [0, 1].map((j) => <line key={`m${j}`} x1={MCELL.x + (j ? 14 : -14)} y1={MCELL.y + 30} x2={MG(j).x} y2={MG(j).y - 24} stroke={GREY} strokeWidth="1.5" strokeDasharray="4 4" opacity={sep} />)}
      {sep > 0 && [0, 1].map((i) => <line key={`f${i}`} x1={FCELL.x + 30} y1={FCELL.y + (i ? 14 : -14)} x2={FG(i).x - 24} y2={FG(i).y} stroke={GREY} strokeWidth="1.5" strokeDasharray="4 4" opacity={sep} />)}
      {[0, 1].map((j) => (
        <g key={`mg${j}`}>
          <circle cx={MG(j).x} cy={MG(j).y} r="22" fill={g2[j] === 'A' ? DOMF : RECF} stroke={INK} strokeWidth="2.5" opacity={sep} />
          {sep > 0.5 && <text x={MG(j).x + 26} y={MG(j).y - 14} fontSize="11" fill={GREY}>1/2</text>}
          <Factor x={lerp(MCELL.x + (j ? 11 : -11), MG(j).x, sep)} y={lerp(MCELL.y, MG(j).y, sep)} a={g2[j]} />
        </g>
      ))}
      {[0, 1].map((i) => (
        <g key={`fg${i}`}>
          <circle cx={FG(i).x} cy={FG(i).y} r="22" fill={g1[i] === 'A' ? DOMF : RECF} stroke={INK} strokeWidth="2.5" opacity={sep} />
          {sep > 0.5 && <text x={FG(i).x - 26} y={FG(i).y - 16} fontSize="11" textAnchor="end" fill={GREY}>1/2</text>}
          <Factor x={lerp(FCELL.x + (i ? 11 : -11), FG(i).x, sep)} y={lerp(FCELL.y, FG(i).y, sep)} a={g1[i]} />
        </g>
      ))}
      <text x="516" y="138" fontSize="12" fill={GREY}>雄配子</text>
      <text x={FG(1).x} y="404" fontSize="12" textAnchor="middle" fill={GREY}>雌配子</text>

      {/* 棋盘 */}
      {[0, 1, 2, 3].map((kk) => {
        const c = cellXY(kk), g = grid[c.i][c.j], done = kk < filled, t = isTall(g);
        return (
          <g key={kk}>
            <rect x={c.x} y={c.y} width={BG.c} height={BG.c} fill={done ? (t ? DOMF : RECF) : '#FAFAF7'} stroke={INK} strokeWidth="2.5" />
            {done ? (
              <g>
                <text x={c.x + BG.c / 2} y={c.y + 54} fontSize="26" fontWeight="900" textAnchor="middle" fontStyle="italic">{g}</text>
                <text x={c.x + BG.c / 2} y={c.y + 76} fontSize="12" fontWeight="700" textAnchor="middle" fill={t ? BLUE : ORANGE}>{t ? '高茎' : '矮茎'}</text>
                <text x={c.x + BG.c - 8} y={c.y + 17} fontSize="11" textAnchor="end" fill={GREY}>1/4</text>
                <Pea x={c.x + 16} y={c.y + BG.c - 8} tall={t} s={0.3} />
              </g>
            ) : kk !== flying && <text x={c.x + BG.c / 2} y={c.y + 60} fontSize="22" textAnchor="middle" fill="#D3D1DA">?</text>}
          </g>
        );
      })}
      {flying >= 0 && (() => {
        const c = cellXY(flying), u = ease(a), cx = c.x + BG.c / 2, cy = c.y + 46;
        return (
          <g>
            <Factor x={lerp(FG(c.i).x, cx - 13, u)} y={lerp(FG(c.i).y, cy, u)} a={g1[c.i]} />
            <Factor x={lerp(MG(c.j).x, cx + 13, u)} y={lerp(MG(c.j).y, cy, u)} a={g2[c.j]} />
          </g>
        );
      })()}

      {/* 假说与统计 */}
      <rect x="572" y="14" width="236" height="438" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="586" y="38" fontSize="14" fontWeight="700">孟德尔的假说</text>
      {HYP.map((lines, i) => (
        <g key={i}>
          {hyp.includes(i) && <rect x="580" y={hy[i] - 14} width="220" height={lines.length * 18 + 4} rx="3" fill="#FFF3C4" />}
          {lines.map((t, j) => <text key={j} x="586" y={hy[i] + j * 18} fontSize="12" fontWeight={hyp.includes(i) ? 700 : 400}>{t}</text>)}
        </g>
      ))}
      <line x1="584" x2="796" y1="190" y2="190" stroke={INK} strokeOpacity="0.2" />
      <g opacity={sumOp}>
        <text x="586" y="214" fontSize="13" fontWeight="700">结果（4 格机会均等）</text>
        <text x="586" y="240" fontSize="14" fontWeight="700">{genoText(cnt)}</text>
        {segs.map(([name, n, c]) => {
          if (!n) return null;
          const x = 586 + (acc / 4) * 208;
          acc += n;
          return (
            <g key={name}>
              <rect x={x} y="250" width={(n / 4) * 208} height="22" fill={c} stroke={INK} strokeWidth="2" />
              <text x={x + (n / 4) * 104} y="266" fontSize="12" fontWeight="700" textAnchor="middle" fill="#fff">{name}</text>
            </g>
          );
        })}
        <text x="586" y="298" fontSize="14" fontWeight="700" fill={BLUE}>{phenoText(nTall, 4 - nTall)}</text>
        {cnt[0] > 0 && cnt[1] > 0 && <text x="586" y="322" fontSize="12">高茎中：AA 占 {fr(cnt[0], nTall)}，Aa 占 {fr(cnt[1], nTall)}</text>}
        {k.length > 0 && null}
      </g>
      <text x="586" y="356" fontSize="12" fontWeight="700" fill={ORANGE}>注意</text>
      <text x="586" y="376" fontSize="12" fill={GREY}>Aa 产生的雌配子 A : a = 1 : 1，</text>
      <text x="586" y="394" fontSize="12" fill={GREY}>雄配子也是 A : a = 1 : 1；</text>
      <text x="586" y="412" fontSize="12" fill={GREY}>但雄配子（花粉）的数量远远</text>
      <text x="586" y="430" fontSize="12" fill={GREY}>多于雌配子（卵细胞）。</text>
    </g>
  );

  const both = p1 === 'Aa' && p2 === 'Aa';
  const talk: Talk = step >= 6
    ? { text: <>4 种结合机会均等，所以 <b>{genoText(cnt)}</b>；{nTall === 4 ? <>都含 A，<b>全部表现高茎</b>。</> : nTall === 0 ? <>都是 aa，<b>全部表现矮茎</b>。</> : <>AA 和 Aa 都表现高茎，所以<b>{phenoText(nTall, 4 - nTall)}</b>。</>}{both ? <>F₂ 的 787 : 277 ≈ 2.84 : 1 就是这样来的。注意：高茎里 AA 只占 1/3，Aa 占 2/3。</> : null}</>, mood: 'wow' }
    : step === 0
      ? { text: <>{both ? 'F₁ 是 Aa，' : `现在是 ♀ ${p1} × ♂ ${p2}。`}孟德尔假设：性状由遗传因子决定，体细胞中遗传因子<b>成对存在</b>，一个来自父本、一个来自母本。A 对 a 是显性，所以含 A 的个体表现高茎。点「▶ 播放」，看配子怎样形成、怎样结合。</>, mood: 'happy' }
      : step === 1
        ? { text: <>形成配子时，<b>成对的遗传因子彼此分离</b>，分别进入不同的配子，每个配子只含其中一个：♀ 配子 {gamTxt(p1)}，♂ 配子 {gamTxt(p2)}。{p1 === 'Aa' || p2 === 'Aa' ? <>Aa 产生 A、a 两种配子，<b>各占 1/2</b>。</> : null}</>, mood: 'think' }
        : lc
          ? { text: <>受精时雌雄配子<b>随机结合</b>：♀ {g1[lc.i]} 遇到 ♂ {g2[lc.j]}，得到 <b>{grid[lc.i][lc.j]}</b>（{isTall(grid[lc.i][lc.j]) ? '高茎' : '矮茎'}）。每种组合的概率都是 1/2 × 1/2 = <b>1/4</b>。</>, mood: 'happy' }
          : { text: <>继续播放，看配子结合。</>, mood: 'happy' };

  return {
    svg: svgEl,
    controls: (
      <>
        <span className="muted" style={{ fontSize: 13 }}>母本 ♀</span>
        <Seg value={p1} onChange={(v) => { setP1(v); restart(true); }} options={GOPTS} />
        <span className="muted" style={{ fontSize: 13 }}>父本 ♂</span>
        <Seg value={p2} onChange={(v) => { setP2(v); restart(true); }} options={GOPTS} />
        <button type="button" className="btn sm sun" onClick={toggle}>{play ? '⏸ 暂停' : step >= 6 ? '↺ 重新播放' : '▶ 播放'}</button>
        <button type="button" className="btn sm" disabled={step >= 6} onClick={stepOnce}>下一步</button>
      </>
    ),
    readout: [
      ['母本 × 父本', `${p1} × ${p2}`],
      ['♀ 配子', p1[0] === p1[1] ? `只有 ${p1[0]}` : 'A : a = 1 : 1'],
      ['AA : Aa : aa', k.join(' : ')],
      ['高 : 矮', nTall === 4 ? '全部高茎' : nTall === 0 ? '全部矮茎' : simplest([nTall, 4 - nTall]).join(' : ')],
    ],
    talk,
  };
}

/* ============================== ③ 性状分离比的模拟实验 ============================== */

type SimCfg = 'std' | 'big' | 'keep' | 'uneq';
const CFG: Record<SimCfg, { a: [number, number]; b: [number, number]; back: boolean; name: string }> = {
  std: { a: [10, 10], b: [10, 10], back: true, name: '规范做法' },
  big: { a: [10, 10], b: [20, 20], back: true, name: '乙桶多放球' },
  keep: { a: [10, 10], b: [10, 10], back: false, name: '抓后不放回' },
  uneq: { a: [10, 10], b: [15, 5], back: true, name: '乙桶 A≠a' },
};
type Tally = { n: number; AA: number; Aa: number; aa: number };
type SimS = { a: [number, number]; b: [number, number]; t: Tally; own: Tally | null; hist: number[]; last: G[]; ordA: string[]; ordB: string[] };
const mixBalls = (c: [number, number]) => {
  const a: string[] = [...Array<string>(c[0]).fill('A'), ...Array<string>(c[1]).fill('a')];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const freshSim = (c: SimCfg): SimS => {
  const k = CFG[c];
  return { a: [k.a[0], k.a[1]], b: [k.b[0], k.b[1]], t: { n: 0, AA: 0, Aa: 0, aa: 0 }, own: null, hist: [], last: [], ordA: mixBalls(k.a), ordB: mixBalls(k.b) };
};
const grab = (c: [number, number]) => (Math.random() * (c[0] + c[1]) < c[0] ? 'A' : 'a');
const BK = { top: 100, bot: 268, hwT: 74, hwB: 56 };
const BA = 100, BB = 282; // 甲、乙两个小桶的中心
const CMB: [number, number] = [166, 216]; // 组合框里两个球的 x
/** 第 i 个球在桶里的位置：从桶底往上一排排摆。 */
const ballXY = (cx: number, i: number): Pt => {
  let idx = i;
  for (let row = 0; row < 12; row++) {
    const y = BK.bot - 12 - row * 17;
    const hw = BK.hwB + ((BK.hwT - BK.hwB) * (BK.bot - y)) / (BK.bot - BK.top) - 11;
    const per = Math.floor((2 * hw) / 17) + 1;
    if (idx < per) return { x: cx - ((per - 1) * 17) / 2 + idx * 17 + (row % 2 ? 3 : -3), y };
    idx -= per;
  }
  return { x: cx, y: BK.top + 10 };
};

function Ball({ x, y, l }: { x: number; y: number; l: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r="7.5" fill={l === 'A' ? BLUE : ORANGE} stroke={INK} strokeWidth="1.5" />
      <text x={x} y={y + 3.8} fontSize="11" fontWeight="900" textAnchor="middle" fill="#fff">{l}</text>
    </g>
  );
}

function useSim(on: boolean, win: () => void): Part {
  const [cfg, setCfg] = useState<SimCfg>('std');
  const S = useRef<SimS>(freshSim('std'));
  const an = useRef<{ t: number; dur: number; pa: string; pb: string } | null>(null);
  const queue = useRef(0);
  const [running, setRunning] = useState(false);
  const [, force] = useState(0);
  const C = CFG[cfg];

  const record = (pa: string, pb: string) => {
    const s = S.current, g = norm(pa, pb);
    s.t = { ...s.t, n: s.t.n + 1, [g]: s.t[g] + 1 };
    s.hist.push((s.t.AA + s.t.Aa) / s.t.n);
    s.last = [g, ...s.last].slice(0, 12);
  };
  const empty = () => S.current.a[0] + S.current.a[1] === 0 || S.current.b[0] + S.current.b[1] === 0;
  const start = (fast: boolean) => {
    if (empty()) return false;
    an.current = { t: 0, dur: fast ? 0.55 : 1.7, pa: grab(S.current.a), pb: grab(S.current.b) };
    return true;
  };
  useRaf(on && running, (dt) => {
    const x = an.current;
    if (!x) { setRunning(false); return; }
    x.t += dt;
    if (x.t >= x.dur) {
      const s = S.current;
      record(x.pa, x.pb);
      sfx.tap();
      if (C.back) { s.ordA = mixBalls(s.a); s.ordB = mixBalls(s.b); } // 放回后摇匀
      else {
        s.a = x.pa === 'A' ? [s.a[0] - 1, s.a[1]] : [s.a[0], s.a[1] - 1];
        s.b = x.pb === 'A' ? [s.b[0] - 1, s.b[1]] : [s.b[0], s.b[1] - 1];
        s.ordA = mixBalls(s.a); s.ordB = mixBalls(s.b);
      }
      an.current = null;
      if (queue.current > 0) { queue.current--; if (!start(true)) queue.current = 0; }
      if (!an.current) setRunning(false);
    }
    force((k) => k + 1);
  });
  const draw = (k: number) => {
    if (running || empty()) return;
    queue.current = k - 1;
    if (start(k > 1)) { setRunning(true); sfx.whoosh(); }
  };
  const changeCfg = (v: SimCfg) => { S.current = freshSim(v); an.current = null; queue.current = 0; setRunning(false); setCfg(v); force((k) => k + 1); };
  const pool = () => {
    const s = S.current;
    if (!C.back || s.own || s.t.n < 30 || running) return;
    s.own = { ...s.t };
    for (let i = 0; i < 270; i++) record(grab(s.a), grab(s.b)); // 另外 9 个小组，每组 30 次
    sfx.ding();
    if (cfg === 'std' || cfg === 'big') win();
    force((k) => k + 1);
  };

  // ---- 统计 ----
  const s = S.current, T = s.t, n = T.n;
  const eA = C.a[0] / (C.a[0] + C.a[1]), eB = C.b[0] / (C.b[0] + C.b[1]);
  const eDD = eA * eB, edd = (1 - eA) * (1 - eB), eDd = 1 - eDD - edd, eDom = 1 - edd;
  const theo = ratioOf([eDD, eDd, edd]), theoDom = ratioOf([eDom, edd]);
  const dom = T.AA + T.Aa;
  const isEmpty = empty();

  // ---- 动画中的球 ----
  const x = an.current, p = x ? x.t / x.dur : 0;
  const fly = (cx: number, tx: number): Pt | null => {
    if (!x || p < 0.25) return null;
    if (p < 0.45) return { x: cx, y: lerp(150, 80, ease((p - 0.25) / 0.2)) };
    if (p < 0.7) return seg({ x: cx, y: 80 }, { x: tx, y: 344 }, (p - 0.45) / 0.25);
    if (p < 0.85) return { x: tx, y: 344 };
    return C.back ? seg({ x: tx, y: 344 }, { x: cx, y: 150 }, (p - 0.85) / 0.15) : null;
  };
  const fa = fly(BA, CMB[0]), fb = fly(BB, CMB[1]);
  const shake = x && p < 0.25 ? 5 * Math.sin(p * 90) * (1 - p / 0.25) : 0;
  const shown = (ord: string[], drawn: string | null) => {
    if (!drawn) return ord;
    const i = ord.lastIndexOf(drawn);
    return i < 0 ? ord : [...ord.slice(0, i), ...ord.slice(i + 1)];
  };
  const inA = shown(s.ordA, x && p >= 0.25 ? x.pa : null), inB = shown(s.ordB, x && p >= 0.25 ? x.pb : null);
  const cur: G | null = x && p >= 0.62 ? norm(x.pa, x.pb) : s.last[0] ?? null;

  const bucket = (cx: number, balls: string[], title: string, comp: [number, number], ang: number, label: string) => (
    <g>
      <text x={cx} y="36" fontSize="14" fontWeight="700" textAnchor="middle">{title}</text>
      <text x={cx} y="56" fontSize="12" textAnchor="middle"><tspan fill={BLUE} fontWeight="700">A {comp[0]} 个</tspan>　<tspan fill={ORANGE} fontWeight="700">a {comp[1]} 个</tspan></text>
      <g transform={`rotate(${ang} ${cx} ${BK.bot})`}>
        <ellipse cx={cx} cy={BK.top} rx={BK.hwT} ry="10" fill="#C9D6EA" stroke={INK} strokeWidth="2.5" />
        {balls.map((l, i) => { const q = ballXY(cx, i); return <Ball key={i} x={q.x} y={q.y} l={l} />; })}
        <path d={`M${cx - BK.hwT} ${BK.top}L${cx - BK.hwB} ${BK.bot}Q${cx} ${BK.bot + 14} ${cx + BK.hwB} ${BK.bot}L${cx + BK.hwT} ${BK.top}`} fill="#DCE7F5" fillOpacity="0.35" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <path d={`M${cx - BK.hwT} ${BK.top}A${BK.hwT} 10 0 0 0 ${cx + BK.hwT} ${BK.top}`} fill="none" stroke={INK} strokeWidth="2.5" />
      </g>
      <text x={cx} y="292" fontSize="12" textAnchor="middle" fill={C.back ? GREY : RED} fontWeight={C.back ? 400 : 700}>{label}</text>
    </g>
  );
  const probLabel = (c: [number, number]) => (c[0] + c[1] === 0 ? '桶已经空了' : `下次抓到 A：${c[0]}/${c[0] + c[1]} = ${pct(c[0] / (c[0] + c[1]))}`);

  // 记录表
  const rows: [G, number, number, string][] = [['AA', T.AA, eDD, BLUE], ['Aa', T.Aa, eDd, VIOLET], ['aa', T.aa, edd, ORANGE]];
  // 曲线：显性组合所占比例随次数的变化
  const CH = { x: 434, y: 222, w: 360, h: 190 };
  const nMax = n <= 30 ? 30 : n <= 100 ? 100 : 300;
  const hx = (v: number) => CH.x + (v / nMax) * CH.w, hy = (v: number) => CH.y + CH.h - v * CH.h;
  const hist = s.hist.length > 400 ? s.hist.slice(0, 400) : s.hist;
  const path = hist.map((v, i) => `${i ? 'L' : 'M'}${hx(i + 1).toFixed(1)} ${hy(v).toFixed(1)}`).join('');

  const svgEl = (
    <g>
      {bucket(BA, inA, '甲桶 · 雌', s.a, shake, C.back ? '代表雌性生殖器官' : probLabel(s.a))}
      {bucket(BB, inB, '乙桶 · 雄', s.b, -shake, C.back ? '代表雄性生殖器官' : probLabel(s.b))}
      {x && p < 0.25 && <text x="191" y="84" fontSize="13" fontWeight="700" textAnchor="middle" fill={VIOLET} {...halo}>摇匀</text>}
      {/* 组合框 */}
      <rect x="112" y="304" width="160" height="90" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="124" y="322" fontSize="12" fontWeight="700" fill={GREY}>各抓一个，组合在一起</text>
      {cur && !(fa && fb) && (
        <g>
          <Ball x={CMB[0]} y={344} l={cur[0]} />
          <Ball x={CMB[1]} y={344} l={cur[1]} />
        </g>
      )}
      {cur && <text x="191" y="384" fontSize="17" fontWeight="900" textAnchor="middle" fontStyle="italic" fill={isTall(cur) ? BLUE : ORANGE}>{cur}<tspan fontStyle="normal" fontSize="13" fontWeight="700">（{isTall(cur) ? '显性' : '隐性'}）</tspan></text>}
      {!cur && <text x="191" y="362" fontSize="13" textAnchor="middle" fill={GREY}>还没抓</text>}
      {fa && <Ball x={fa.x} y={fa.y} l={x!.pa} />}
      {fb && <Ball x={fb.x} y={fb.y} l={x!.pb} />}
      {/* 最近的记录 */}
      <text x="14" y="428" fontSize="12" fill={GREY}>最近 12 次</text>
      {s.last.map((g, i) => (
        <g key={i} opacity={1 - i * 0.05}>
          <rect x={84 + i * 25} y="414" width="23" height="19" rx="3" fill={isTall(g) ? DOMF : RECF} stroke={INK} strokeWidth="1.5" />
          <text x={95.5 + i * 25} y="428" fontSize="11" fontWeight="700" textAnchor="middle" fontStyle="italic">{g}</text>
        </g>
      ))}
      {s.last.length === 0 && <text x="84" y="428" fontSize="12" fill="#B5B2BC">（抓一次就会记在这里）</text>}
      {isEmpty && <text x="191" y="452" fontSize="12" fontWeight="700" textAnchor="middle" fill={RED}>桶空了：不放回最多只能抓 20 次</text>}

      {/* 统计表 */}
      <rect x="392" y="12" width="416" height="168" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="406" y="34" fontSize="14" fontWeight="700">统计（{s.own ? `本组 ${s.own.n} 次 + 其他 9 组 = 全班 ${n} 次` : `本组 ${n} 次`}）</text>
      {['组合', '次数', '占比', '理论'].map((h, i) => <text key={h} x={[406, 486, 548, 796][i]} y="56" fontSize="11" fill={GREY} textAnchor={i === 0 ? 'start' : 'end'}>{h}</text>)}
      {rows.map(([g, c, e, col], i) => {
        const y = 80 + i * 24, f = n ? c / n : 0;
        return (
          <g key={g}>
            <text x="406" y={y} fontSize="15" fontWeight="900" fontStyle="italic" fill={col}>{g}</text>
            <text x="486" y={y} fontSize="14" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{c}</text>
            <text x="548" y={y} fontSize="14" textAnchor="end" fontFamily="var(--num)" fontWeight="700">{n ? pct(f, 1) : '—'}</text>
            <rect x="560" y={y - 12} width="180" height="14" fill="#F4F1EA" stroke={INK} strokeWidth="1" />
            <rect x="560" y={y - 12} width={180 * f} height="14" fill={col} />
            <line x1={560 + 180 * e} x2={560 + 180 * e} y1={y - 16} y2={y + 6} stroke={INK} strokeWidth="2" />
            <text x="796" y={y} fontSize="13" textAnchor="end" fontFamily="var(--num)" fill={GREY}>{pct(e)}</text>
          </g>
        );
      })}
      <text x="406" y="152" fontSize="13">折合 AA : Aa : aa ≈ {n ? [T.AA, T.Aa, T.aa].map((v) => ((4 * v) / n).toFixed(2)).join(' : ') : '—'}<tspan fill={GREY}>（理论 {theo.join(' : ')}）</tspan></text>
      <text x="406" y="171" fontSize="13">显 : 隐 = (AA + Aa) : aa ≈ {T.aa ? `${(dom / T.aa).toFixed(2)} : 1` : n ? `${dom} : 0` : '—'}<tspan fill={GREY}>（理论 {theoDom.join(' : ')}）</tspan></text>

      {/* 显性组合所占比例 */}
      <rect x="392" y="188" width="416" height="264" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="406" y="208" fontSize="13" fontWeight="700">显性组合（AA + Aa）所占比例</text>
      {[0, 0.25, 0.5, 0.75, 1].map((v) => (
        <g key={v}>
          <line x1={CH.x} x2={CH.x + CH.w} y1={hy(v)} y2={hy(v)} stroke={INK} strokeOpacity="0.08" />
          <text x={CH.x - 6} y={hy(v) + 4} fontSize="11" textAnchor="end" fill={GREY}>{pct(v)}</text>
        </g>
      ))}
      <path d={`M${CH.x} ${CH.y}V${CH.y + CH.h}H${CH.x + CH.w}`} fill="none" stroke={INK} strokeWidth="1.5" />
      {[0, 0.5, 1].map((f) => <text key={f} x={hx(f * nMax)} y={CH.y + CH.h + 15} fontSize="11" textAnchor="middle" fill={GREY}>{f * nMax}</text>)}
      <text x={CH.x + CH.w / 2} y="444" fontSize="11" textAnchor="middle" fill={GREY}>抓取次数（共 {n} 次）</text>
      <line x1={CH.x} x2={CH.x + CH.w} y1={hy(eDom)} y2={hy(eDom)} stroke={GREEN} strokeWidth="2" strokeDasharray="6 4" />
      <text x={CH.x + CH.w - 4} y={hy(eDom) - 6} fontSize="12" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>理论 {pct(eDom, 1)}</text>
      {s.own && (
        <g>
          <line x1={hx(s.own.n)} x2={hx(s.own.n)} y1={CH.y} y2={CH.y + CH.h} stroke={VIOLET} strokeWidth="1.5" strokeDasharray="4 4" />
          <text x={hx(s.own.n) + 4} y={CH.y + 14} fontSize="11" fill={VIOLET} {...halo}>本组 {s.own.n} 次：{pct((s.own.AA + s.own.Aa) / s.own.n)}</text>
        </g>
      )}
      {path && <path d={path} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
      {n > 0 && <circle cx={hx(n)} cy={hy(dom / n)} r="4.5" fill={BLUE} stroke={INK} strokeWidth="1.5" />}
    </g>
  );

  // ---- 讲解 ----
  const domP = n ? pct(dom / n, 1) : '—';
  const counts = <>AA {T.AA}、Aa {T.Aa}、aa {T.aa} 次</>;
  let talk: Talk;
  if (cfg === 'keep' && isEmpty) talk = { text: <>桶空了！抓出的球不放回，每抓一次桶里就少一个，<b>只能抓 20 次</b>。更要紧的是：抓的过程中桶里 A、a 的比例一直在变，每次抓到 A 的概率不再是 1/2，不再符合「F₁ 产生 A、a 两种配子，比例 1 : 1」的前提。所以每次抓完都要<b>放回原桶并摇匀</b>。</>, mood: 'oops' };
  else if (cfg === 'keep' && n > 0) talk = { text: <>抓出的球没放回：甲桶剩 A {s.a[0]}、a {s.a[1]}，乙桶剩 A {s.b[0]}、a {s.b[1]}。下一次从甲桶抓到 A 的概率是 <b>{probLabel(s.a).replace('下次抓到 A：', '')}</b>，已经不是 1/2 了——每一次抓取不再相互独立，模拟就失真了。</>, mood: 'oops' };
  else if (cfg === 'uneq' && n > 0) talk = { text: <>乙桶放了 A 15 个、a 5 个，抓到 A 的概率是 3/4：等于说 F₁ 产生的雄配子 A : a = 3 : 1，违背了「成对的遗传因子分离、两种配子各占一半」。已抓 {n} 次：{counts}。理论上会接近 <b>AA : Aa : aa = 3 : 4 : 1</b>、显 : 隐 = 7 : 1，次数再多也不会接近 1 : 2 : 1。<b>每个桶里 A 和 a 必须一样多。</b></>, mood: 'oops' };
  else if (n === 0) talk = cfg === 'big'
    ? { text: <>乙桶放了 A、a 各 20 个，比甲桶多一倍。两个桶的球数不一样，这样模拟可以吗？抓够 30 次看看。</>, mood: 'think' }
    : cfg === 'keep'
      ? { text: <>这一次故意不按规范：抓出的球<b>不放回</b>桶里。点「抓一次」或「连抓 10 次」，注意桶里还剩几个 A、几个 a。</>, mood: 'think' }
      : cfg === 'uneq'
        ? { text: <>这一次乙桶放了 A 15 个、a 5 个。这样模拟 F₁ 的雄配子合理吗？抓几次看看。</>, mood: 'think' }
        : { text: <>人教版必做的「性状分离比的模拟实验」：甲、乙两个小桶代表雌、雄生殖器官，桶里的彩球代表雌、雄配子，每桶放 A、a 各 10 个——代表 F₁（Aa）产生 A、a 两种配子，<b>比例 1 : 1</b>。每次从两桶各随机抓一个，组合在一起，模拟<b>雌雄配子的随机结合</b>；记录后把球<b>放回原桶、摇匀</b>。点「抓一次」。</>, mood: 'happy' };
  else if (s.own) talk = { text: <>全班 {n} 次：{counts}，折合 AA : Aa : aa ≈ {[T.AA, T.Aa, T.aa].map((v) => ((4 * v) / n).toFixed(2)).join(' : ')}，显性组合占 <b>{domP}</b>（本组 {s.own.n} 次时是 {pct((s.own.AA + s.own.Aa) / s.own.n, 1)}）。次数越多，越接近 <b>1 : 2 : 1</b> 和 <b>3 : 1</b>——分离比是大量统计的结果。{cfg === 'big' ? <>两桶球数不同也没影响：每个桶里 A : a 都是 1 : 1，就像真实的雄配子比雌配子多得多。</> : null}</>, mood: 'wow' };
  else if (n < 10) talk = { text: <>第 {n} 次抓到 <b>{s.last[0]}</b>。目前 {counts}——次数太少，比例跳来跳去，不一定是 1 : 2 : 1。每次抓之前都要摇匀，抓完放回原桶。</>, mood: 'happy' };
  else if (n < 30) talk = { text: <>已抓 {n} 次：{counts}，显性组合占 {domP}（理论 {pct(eDom)}）。课本要求每组重复 <b>30 次以上</b>，继续。</>, mood: 'happy' };
  else talk = { text: <>本组 {n} 次：{counts}，显性组合占 <b>{domP}</b>。一个小组的次数还不算多，点「汇总全班 10 组」，把全班的数据合起来看看。{cfg === 'big' ? '（乙桶球多，结果也照样接近 3 : 1。）' : ''}</>, mood: 'think' };

  return {
    svg: svgEl,
    controls: (
      <>
        <Seg value={cfg} onChange={changeCfg} options={[['std', '规范做法'], ['big', '乙桶多放球'], ['keep', '抓后不放回'], ['uneq', '乙桶 A≠a']]} />
        <button type="button" className="btn sm sun" disabled={running || isEmpty} onClick={() => draw(1)}>抓一次</button>
        <button type="button" className="btn sm" disabled={running || isEmpty} onClick={() => draw(10)}>连抓 10 次</button>
        <button type="button" className="btn sm" disabled={!C.back || !!s.own || n < 30 || running} onClick={pool}>汇总全班 10 组</button>
        <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); changeCfg(cfg); }}>倒回桶里重来</button>
      </>
    ),
    readout: [
      ['做法', C.name],
      ['抓取次数', String(n)],
      ['AA : Aa : aa', `${T.AA} : ${T.Aa} : ${T.aa}`],
      ['显性组合', domP],
    ],
    talk,
  };
}

/* ============================== ④ 测交验证：假说—演绎法 ============================== */

const CHAIN: { t: string; l: [string, string] }[] = [
  { t: '① 提出问题', l: ['F₂ 为什么是 3 : 1？', '矮茎为何又出现？'] },
  { t: '② 提出假说', l: ['遗传因子成对存在', '形成配子时分离'] },
  { t: '③ 演绎推理', l: ['若假说成立：', 'Aa × aa → 1 : 1'] },
  { t: '④ 实验验证', l: ['测交：30 高、34 矮', '≈ 1 : 1，相符'] },
  { t: '⑤ 得出结论', l: ['假说正确', '→ 分离定律'] },
];

function useTest(on: boolean, win: () => void): Part {
  const [chain, setChain] = useState(2); // 已完成的步数：一开始 ①② 已有
  const [myst, setMyst] = useState<G>(() => (Math.random() < 0.5 ? 'AA' : 'Aa'));
  const [kids, setKids] = useState<G[]>([]);
  const [ver, setVer] = useState<{ pick: G; ok: boolean; enough: boolean } | null>(null);
  const [popping, setPopping] = useState(false);
  const pop = useRef(1);
  const [, force] = useState(0);
  useRaf(on && popping, (dt) => {
    pop.current = Math.min(1, pop.current + dt / 0.6);
    if (pop.current >= 1) setPopping(false);
    force((k) => k + 1);
  });

  const nextChain = () => { if (chain < 5) { setChain(chain + 1); sfx.pop(); } };
  const cross4 = () => {
    if (kids.length >= 28) return;
    const add: G[] = Array.from({ length: 4 }, () => (myst === 'AA' ? 'Aa' : Math.random() < 0.5 ? 'Aa' : 'aa'));
    setKids([...kids, ...add]);
    setVer(null);
    pop.current = 0;
    setPopping(true);
    sfx.pop();
  };
  const nShort = kids.filter((g) => g === 'aa').length, nTall = kids.length - nShort;
  const pAll = Math.pow(0.5, kids.length); // 若是 Aa，n 株全是高茎的概率
  const judge = (pick: G) => {
    const ok = pick === myst, enough = nShort > 0 || kids.length >= 8;
    setVer({ pick, ok, enough });
    if (ok && enough) { sfx.success(); win(); } else sfx.fail();
  };
  const another = () => { setMyst(Math.random() < 0.5 ? 'AA' : 'Aa'); setKids([]); setVer(null); sfx.tap(); };
  const reveal = !!ver && (ver.ok ? ver.enough : true);

  const box = (i: number) => {
    const x = 12 + i * 162, done = i < chain, curB = i === chain, c = CHAIN[i];
    return (
      <g key={i}>
        <rect x={x} y="12" width="150" height="74" rx="6" fill={done ? '#E2F5EC' : curB ? '#FFF6D6' : '#fff'} stroke={INK} strokeWidth={curB ? 3 : 2} />
        <text x={x + 10} y="33" fontSize="13" fontWeight="700" fill={done || curB ? INK : '#B5B2BC'}>{c.t}{done ? ' ✔' : ''}</text>
        {c.l.map((t, j) => <text key={j} x={x + 10} y={54 + j * 19} fontSize="12" fill={done ? INK : curB ? GREY : '#C9C7D0'}>{t}</text>)}
        {i < 4 && <path d={`M${x + 152} 49l8 -5v10z`} fill={INK} />}
      </g>
    );
  };

  const show3 = chain >= 3, show4 = chain >= 4;
  const svgEl = (
    <g>
      {CHAIN.map((_, i) => box(i))}

      {/* 演绎推理与测交实验 */}
      <rect x="12" y="96" width="388" height="356" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="24" y="118" fontSize="14" fontWeight="700">测交：F₁ 与隐性纯合子 aa 杂交</text>
      <g fontSize="12" fill={GREY}>
        <text x="24" y="184">亲代</text>
        <text x="24" y="262">配子</text>
        <text x="24" y="326">后代</text>
      </g>
      <line x1="80" x2="360" y1="206" y2="206" stroke="#8A5A36" strokeWidth="2" />
      <Pea x={130} y={206} tall s={0.7} />
      <Pea x={300} y={206} tall={false} s={0.7} />
      <text x="215" y="182" fontSize="20" fontWeight="700" textAnchor="middle">×</text>
      <text x="130" y="224" fontSize="13" fontWeight="700" textAnchor="middle">F₁ 高茎 <tspan fontStyle="italic" fill={VIOLET}>Aa</tspan></text>
      <text x="300" y="224" fontSize="13" fontWeight="700" textAnchor="middle">矮茎 <tspan fontStyle="italic" fill={VIOLET}>aa</tspan></text>
      <g opacity={show3 ? 1 : 0.15}>
        {[[106, 'A'], [154, 'a'], [300, 'a']].map(([gx, l], i) => (
          <g key={i}>
            <line x1={i < 2 ? 130 : 300} y1="230" x2={gx as number} y2="244" stroke={GREY} strokeWidth="1.5" />
            <circle cx={gx as number} cy="258" r="15" fill={l === 'A' ? DOMF : RECF} stroke={INK} strokeWidth="2" />
            <text x={gx as number} y="264" fontSize="16" fontWeight="900" textAnchor="middle" fontStyle="italic">{l}</text>
            <text x={gx as number} y="288" fontSize="11" textAnchor="middle" fill={GREY}>{i < 2 ? '1/2' : '只有一种'}</text>
          </g>
        ))}
        <path d="M106 274L150 302M154 274L290 302M300 274L170 302M300 274L300 302" stroke={GREY} strokeWidth="1.2" strokeDasharray="3 3" fill="none" />
        <rect x="110" y="304" width="80" height="40" rx="4" fill={DOMF} stroke={INK} strokeWidth="2" />
        <text x="150" y="322" fontSize="16" fontWeight="900" textAnchor="middle" fontStyle="italic">Aa</text>
        <text x="150" y="338" fontSize="11" fontWeight="700" textAnchor="middle" fill={BLUE}>高茎</text>
        <rect x="260" y="304" width="80" height="40" rx="4" fill={RECF} stroke={INK} strokeWidth="2" />
        <text x="300" y="322" fontSize="16" fontWeight="900" textAnchor="middle" fontStyle="italic">aa</text>
        <text x="300" y="338" fontSize="11" fontWeight="700" textAnchor="middle" fill={ORANGE}>矮茎</text>
        <text x="225" y="330" fontSize="15" fontWeight="700" textAnchor="middle">1 : 1</text>
        <text x="206" y="366" fontSize="13" fontWeight="700" textAnchor="middle" fill={VIOLET}>预测：高茎 : 矮茎 = 1 : 1</text>
      </g>
      {!show3 && <text x="206" y="290" fontSize="13" textAnchor="middle" fill={GREY} {...halo}>先「演绎推理」：如果假说成立，测交后代会怎样？</text>}
      <g opacity={show4 ? 1 : 0.15}>
        <text x="24" y="392" fontSize="12" fill={GREY}>孟德尔的测交结果（共 64 株）</text>
        <rect x="92" y="400" width={30 * 6} height="16" fill={BLUE} stroke={INK} strokeWidth="1.5" />
        <text x="24" y="413" fontSize="12" fontWeight="700">高茎</text>
        <text x={98 + 30 * 6} y="413" fontSize="12" fontWeight="700">30 株</text>
        <rect x="92" y="424" width={34 * 6} height="16" fill={ORANGE} stroke={INK} strokeWidth="1.5" />
        <text x="24" y="437" fontSize="12" fontWeight="700">矮茎</text>
        <text x={98 + 34 * 6} y="437" fontSize="12" fontWeight="700">34 株</text>
        <text x="390" y="392" fontSize="12" fontWeight="700" textAnchor="end" fill={GREEN}>30 : 34 ≈ 1 : 1 ✔</text>
      </g>

      {/* 鉴定一株高茎豌豆 */}
      <rect x="410" y="96" width="398" height="356" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="422" y="118" fontSize="14" fontWeight="700">鉴定：这株高茎豌豆是 AA 还是 Aa？</text>
      <line x1="430" x2="620" y1="236" y2="236" stroke="#8A5A36" strokeWidth="2" />
      <Pea x={470} y={236} tall s={0.85} />
      <circle cx="497" cy="156" r="13" fill={reveal ? (myst === 'AA' ? DOMF : '#EDE7FF') : YELLOW} stroke={INK} strokeWidth="2" />
      <text x="497" y={reveal ? 160 : 162} fontSize={reveal ? 11 : 16} fontWeight="900" textAnchor="middle" fontStyle={reveal ? 'italic' : 'normal'}>{reveal ? myst : '?'}</text>
      <text x="530" y="204" fontSize="18" fontWeight="700" textAnchor="middle">×</text>
      <Pea x={580} y={236} tall={false} s={0.85} />
      <text x="470" y="254" fontSize="12" fontWeight="700" textAnchor="middle">待测高茎</text>
      <text x="580" y="254" fontSize="12" fontWeight="700" textAnchor="middle">矮茎 <tspan fontStyle="italic">aa</tspan></text>
      <path d="M626 190h14" stroke={INK} strokeWidth="2.5" />
      <path d="M636 184l8 6l-8 6z" fill={INK} />
      {Array.from({ length: 3 }, (_, r) => <line key={r} x1="652" x2="800" y1={170 + r * 34} y2={170 + r * 34} stroke="#8A5A36" strokeWidth="1.2" opacity="0.5" />)}
      {kids.map((g, i) => {
        const r = Math.floor(i / 10), c = i % 10, fresh = i >= kids.length - 4;
        return <Pea key={i} x={662 + c * 15} y={170 + r * 34} tall={g === 'Aa'} s={0.28 * (fresh ? 0.3 + 0.7 * ease(pop.current) : 1)} />;
      })}
      {kids.length === 0 && <text x="726" y="196" fontSize="12" textAnchor="middle" fill="#B5B2BC">还没有后代</text>}
      <text x="726" y="262" fontSize="12" textAnchor="middle" fill={GREY}>测交后代（共 {kids.length} 株）</text>
      <text x="422" y="290" fontSize="13" fontWeight="700">后代：<tspan fill={BLUE}>高茎 {nTall} 株</tspan>　<tspan fill={ORANGE}>矮茎 {nShort} 株</tspan></text>
      <text x="422" y="314" fontSize="12.5">
        {kids.length === 0 ? '外表都是高茎，看不出来——让它和矮茎 aa 测交。' : nShort > 0 ? '出现了矮茎 aa：它的一个 a 只能来自待测植株。' : `全是高茎。若它是 Aa，${kids.length} 株全是高茎的概率 = (1/2)${sup(kids.length)}`}
      </text>
      {kids.length > 0 && nShort === 0 && <text x="422" y="334" fontSize="12.5" fill={pAll < 0.01 ? GREEN : RED}>　= {pAll < 0.001 ? pAll.toExponential(1) : pAll.toFixed(pAll < 0.01 ? 4 : 3)}{pAll < 0.01 ? '，已经非常小了' : '，还不算小，证据不够'}</text>}
      {ver && (
        <g>
          <rect x="422" y="350" width="374" height="88" rx="5" fill={ver.ok && ver.enough ? '#E2F5EC' : ver.ok ? '#FFF6D6' : '#FDE3DF'} stroke={INK} strokeWidth="2" />
          <text x="434" y="372" fontSize="13" fontWeight="700" fill={ver.ok && ver.enough ? GREEN : ver.ok ? '#8A6D00' : RED}>
            你判定它是 {ver.pick}：{ver.ok ? (ver.enough ? '正确，而且证据充分' : '猜对了，但证据还不够') : `错了，它其实是 ${myst}`}
          </text>
          <text x="434" y="396" fontSize="12">{myst === 'Aa' ? (nShort > 0 ? `后代高 : 矮 = ${nTall} : ${nShort}，接近 1 : 1。` : '只是这几株碰巧都是高茎。') : `${kids.length} 株后代全是高茎，没有任何矮茎。`}</text>
          <text x="434" y="418" fontSize="12">{myst === 'Aa' ? 'Aa 产生 A、a 两种配子，测交后代一半是矮茎。' : 'AA 只产生 A 配子，测交后代全是 Aa（高茎）。'}</text>
        </g>
      )}
    </g>
  );

  let talk: Talk;
  if (ver) {
    if (ver.ok && ver.enough) talk = myst === 'Aa'
      ? { text: <>判断正确！后代出现了矮茎 aa，它的两个 a 一个来自矮茎亲本，另一个只能来自待测植株，所以待测植株是<b>杂合子 Aa</b>。后代高 : 矮 = {nTall} : {nShort}，接近 1 : 1。<b>测交后代的表现，直接反映了待测个体产生的配子种类和比例。</b></>, mood: 'wow' }
      : { text: <>判断正确！{kids.length} 株后代全是高茎。如果它是 Aa，{kids.length} 株全是高茎的概率只有 (1/2){sup(kids.length)} ≈ {pAll.toFixed(4)}，几乎不可能，所以它是<b>纯合子 AA</b>。后代越多，判断越可靠。</>, mood: 'wow' };
    else if (ver.ok) talk = { text: kids.length === 0 ? <>还没做测交就下结论？AA 和 Aa 外表一样，都是高茎，猜对也只是运气。先点「测交：收 4 粒种子」。</> : <>猜对了，但证据还不够：只有 {kids.length} 株、全是高茎，而 Aa 测交也有 (1/2){sup(kids.length)} = {pAll.toFixed(3)} 的可能连续 {kids.length} 株都是高茎。<b>多种一些</b>再判断。</>, mood: 'think' };
    else if (ver.pick === 'AA') talk = nShort > 0
      ? { text: <>后代里已经有 {nShort} 株矮茎 aa 了！aa 的一个 a 只能来自待测植株，所以它一定含 a，是 <b>Aa</b>。</>, mood: 'oops' }
      : { text: <>其实它是 Aa——只是这 {kids.length} 株碰巧都是高茎（概率 {pAll.toFixed(3)}）。<b>样本太少就下结论</b>，容易出错。点「换一株」再试。</>, mood: 'oops' };
    else talk = { text: <>它其实是 AA：所有后代都是高茎，没有任何证据表明它含有 a。AA 只产生含 A 的配子，测交后代全是 Aa（高茎）。点「换一株」再试。</>, mood: 'oops' };
  } else if (chain === 2) talk = { text: <>孟德尔用的是<b>假说—演绎法</b>：观察到 F₂ 的 3 : 1，提出了「遗传因子成对存在、形成配子时彼此分离」的假说（①②）。可假说对不对？要先由假说<b>演绎推理</b>出一个能检验的预测。点「③ 演绎推理」。</>, mood: 'think' };
  else if (chain === 3) talk = { text: <>演绎推理：如果假说成立，F₁（Aa）产生 A、a 两种配子各占 1/2，隐性纯合子 aa 只产生 a 一种配子，所以测交后代 <b>Aa : aa = 1 : 1</b>——高茎、矮茎各占一半。这只是预测，还要<b>实验验证</b>：点「④ 实验验证」。</>, mood: 'think' };
  else if (chain === 4) talk = { text: <>孟德尔真的做了测交：得到 64 株后代，<b>高茎 30 株、矮茎 34 株</b>，接近 1 : 1，和预测相符！点「⑤ 得出结论」。</>, mood: 'wow' };
  else if (kids.length === 0) talk = { text: <>结论：在生物的体细胞中，控制同一性状的遗传因子<b>成对存在</b>、不相融合；在形成配子时，成对的遗传因子发生<b>分离</b>，分别进入不同的配子中，随配子遗传给后代——这就是<b>分离定律</b>。测交还能鉴定显性个体是纯合子还是杂合子：用右边的测交试试。</>, mood: 'wow' };
  else talk = { text: nShort > 0 ? <>后代出现了 {nShort} 株矮茎。矮茎是 aa，它的两个 a 从哪里来？想清楚了就下判断。</> : <>已有 {kids.length} 株后代，全是高茎。如果它是 Aa，出现这种情况的概率是 (1/2){sup(kids.length)} = {pAll.toFixed(4)}。{pAll < 0.01 ? '这已经很小了，可以下判断。' : '还不算小，最好再多种一些。'}</>, mood: 'think' };

  const label = ['③ 演绎推理', '④ 实验验证', '⑤ 得出结论'][chain - 2] ?? '假说—演绎完成';
  return {
    svg: svgEl,
    controls: (
      <>
        <button type="button" className={`btn sm ${chain < 5 ? 'sun' : ''}`} disabled={chain >= 5} onClick={nextChain}>{label}</button>
        <button type="button" className={`btn sm ${chain >= 5 && !ver ? 'sun' : ''}`} disabled={kids.length >= 28} onClick={cross4}>测交：收 4 粒种子种下</button>
        <div className="quick">
          <button type="button" onClick={() => judge('AA')}>判定：它是 AA</button>
          <button type="button" onClick={() => judge('Aa')}>判定：它是 Aa</button>
        </div>
        <button type="button" className="btn sm ghost" onClick={another}>换一株</button>
      </>
    ),
    readout: [
      ['假说—演绎', `完成 ${chain} / 5 步`],
      ['测交预测', '高 : 矮 = 1 : 1'],
      ['鉴定的后代', `高${nTall} 矮${nShort}`],
      ['待测植株', reveal ? myst : '？'],
    ],
    talk,
  };
}

/* ============================== ⑤ 连续自交 ============================== */

const PL = { x: 64, y: 36, w: 440, h: 352 };
const gx = (n: number) => PL.x + (n / 8) * PL.w;
const gy = (v: number) => PL.y + PL.h - v * PL.h;
/** 第 n 代（Aa 自交 n 次）的比例；cut：每代淘汰 aa 后再算。 */
const selfAt = (n: number, cut: boolean) => {
  const p = Math.pow(2, n);
  return cut ? { Aa: 2 / (p + 1), AA: (p - 1) / (p + 1), aa: 0 } : { Aa: 1 / p, AA: (1 - 1 / p) / 2, aa: (1 - 1 / p) / 2 };
};

function useSelf(svg: SvgRef): Part {
  const [n, setN] = useState(1);
  const [cut, setCut] = useState(false);
  const v = selfAt(n, cut), P = Math.pow(2, n);
  const setGen = (x: number) => { const k = clamp(Math.round(x), 0, 8); if (k !== n) { setN(k); sfx.tick(k / 8); } };
  const grab = (e: RPointerEvent) => {
    startDrag(e, (ev) => { const q = svgPoint(svg.current, ev.clientX, ev.clientY); setGen(((q.x - PL.x) / PL.w) * 8); });
  };
  const ns = Array.from({ length: 9 }, (_, i) => i);
  const line = (f: (k: number) => number) => ns.map((k) => `${k ? 'L' : 'M'}${gx(k).toFixed(1)} ${gy(f(k)).toFixed(1)}`).join('');
  const curves: { key: string; f: (k: number) => number; c: string; dash?: string }[] = cut
    ? [{ key: 'AA', f: (k) => selfAt(k, true).AA, c: BLUE }, { key: 'Aa', f: (k) => selfAt(k, true).Aa, c: VIOLET }]
    : [{ key: 'homo', f: (k) => 1 - selfAt(k, false).Aa, c: GREEN }, { key: 'AA', f: (k) => selfAt(k, false).AA, c: BLUE }, { key: 'aa', f: (k) => selfAt(k, false).aa, c: ORANGE, dash: '7 7' }, { key: 'Aa', f: (k) => selfAt(k, false).Aa, c: VIOLET }];
  const genName = (k: number) => `F${sub(k + 1)}`;
  const fDd = cut ? (n === 0 ? '1' : fr(2, P + 1)) : fr(1, P);
  const fDD = cut ? fr(P - 1, P + 1) : fr(P - 1, 2 * P);
  const fHomo = fr(P - 1, P);
  const bars: [string, number, string][] = [['AA', v.AA, BLUE], ['Aa', v.Aa, VIOLET], ['aa', v.aa, ORANGE]];
  let acc = 0;

  const svgEl = (
    <g>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}>
          <line x1={PL.x} x2={PL.x + PL.w} y1={gy(t)} y2={gy(t)} stroke={INK} strokeOpacity="0.08" />
          <text x={PL.x - 8} y={gy(t) + 4} fontSize="11" textAnchor="end" fill={GREY}>{pct(t)}</text>
        </g>
      ))}
      {ns.map((k) => (
        <g key={k}>
          <text x={gx(k)} y={PL.y + PL.h + 17} fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{k}</text>
          <text x={gx(k)} y={PL.y + PL.h + 33} fontSize="11" textAnchor="middle" fill={GREY}>{genName(k)}</text>
        </g>
      ))}
      <path d={`M${PL.x} ${PL.y}V${PL.y + PL.h}H${PL.x + PL.w}`} fill="none" stroke={INK} strokeWidth="2.5" />
      <text x={PL.x + PL.w / 2} y="448" fontSize="12" textAnchor="middle">自交次数 n（F₁ 是 Aa，自交 1 次得到 F₂）</text>
      <line x1={gx(n)} x2={gx(n)} y1={PL.y} y2={PL.y + PL.h} stroke={INK} strokeWidth="1.5" strokeDasharray="5 5" />
      {curves.map((c) => (
        <g key={c.key}>
          <path d={line(c.f)} fill="none" stroke={c.c} strokeWidth={c.dash ? 3 : 4} strokeDasharray={c.dash} strokeLinejoin="round" />
          {ns.map((k) => <circle key={k} cx={gx(k)} cy={gy(c.f(k))} r={k === n ? 7 : 3.5} fill={k === n ? c.c : '#fff'} stroke={c.c} strokeWidth="2" />)}
        </g>
      ))}
      <text x="80" y="52" fontSize="13" fontWeight="700" fill={VIOLET} {...halo}>杂合子 Aa：{cut ? '2/(2ⁿ + 1)' : '(1/2)ⁿ'}</text>
      {cut
        ? <text x={PL.x + PL.w - 4} y={gy(1) - 8} fontSize="13" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>显性纯合子 AA → 接近 1</text>
        : <>
          <text x={PL.x + PL.w - 4} y={gy(1) - 8} fontSize="13" fontWeight="700" textAnchor="end" fill={GREEN} {...halo}>纯合子（AA + aa）→ 接近 1</text>
          <text x={PL.x + PL.w - 4} y={gy(0.5) - 12} fontSize="13" fontWeight="700" textAnchor="end" fill={BLUE} {...halo}>AA = aa → 各接近 1/2</text>
        </>}
      <g className="handle" onPointerDown={grab}>
        <rect x={PL.x - 10} y={PL.y} width={PL.w + 20} height={PL.h} fill="transparent" />
      </g>
      <circle cx={gx(n)} cy={PL.y + PL.h} r="9" fill={YELLOW} stroke={INK} strokeWidth="2.5" pointerEvents="none" />

      {/* 这一代的组成 */}
      <rect x="524" y="14" width="284" height="438" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="538" y="40" fontSize="15" fontWeight="700">自交 {n} 次：{genName(n)}{cut ? '（每代淘汰 aa）' : ''}</text>
      {bars.map(([name, f, c]) => {
        if (f < 1e-9) return null;
        const x = 538 + acc * 256;
        acc += f;
        return (
          <g key={name}>
            <rect x={x} y="52" width={f * 256} height="26" fill={c} stroke={INK} strokeWidth="2" />
            {f * 256 > 34 && <text x={x + f * 128} y="70" fontSize="12" fontWeight="700" textAnchor="middle" fill="#fff">{name}</text>}
          </g>
        );
      })}
      <g fontSize="13">
        {cut ? (
          <>
            <text x="538" y="104" fill={GREY}>每代自交后，淘汰 aa 再重新算比例：</text>
            <text x="538" y="128" fill={VIOLET} fontWeight="700">Aa = 2/(2{sup(n)} + 1) = {fDd} ≈ {pct(v.Aa, 1)}</text>
            <text x="538" y="152" fill={BLUE} fontWeight="700">AA = (2{sup(n)} − 1)/(2{sup(n)} + 1) = {fDD} ≈ {pct(v.AA, 1)}</text>
            <text x="538" y="176" fill={ORANGE}>aa = 0（每代都被淘汰）</text>
          </>
        ) : (
          <>
            <text x="538" y="104" fill={VIOLET} fontWeight="700">杂合子 Aa = (1/2){sup(n)} = {fDd} = {pct(v.Aa, 1)}</text>
            <text x="538" y="128" fill={GREEN} fontWeight="700">纯合子 = 1 − (1/2){sup(n)} = {fHomo} = {pct(1 - v.Aa, 1)}</text>
            <text x="538" y="152" fill={BLUE} fontWeight="700">AA = aa = {fHomo} ÷ 2 = {fDD}</text>
            <text x="538" y="176" fill={GREY}>　　　　 ≈ {pct(v.AA, 1)}</text>
          </>
        )}
      </g>
      <rect x="536" y="194" width="260" height="138" rx="5" fill="#F7F5EF" stroke={INK} strokeWidth="1.5" />
      <text x="548" y="216" fontSize="13" fontWeight="700">为什么杂合子每代减半？</text>
      <g fontSize="12.5">
        <text x="548" y="240"><tspan fill={BLUE} fontWeight="700">AA</tspan> 自交 → 全是 AA</text>
        <text x="548" y="262"><tspan fill={ORANGE} fontWeight="700">aa</tspan> 自交 → 全是 aa</text>
        <text x="548" y="284"><tspan fill={VIOLET} fontWeight="700">Aa</tspan> 自交 → ¼ AA + ½ Aa + ¼ aa</text>
        <text x="548" y="308" fill={GREY}>只有 Aa 的后代里还有一半 Aa，</text>
        <text x="548" y="326" fill={GREY}>纯合子自交不再发生性状分离。</text>
      </g>
      <text x="538" y="360" fontSize="13" fontWeight="700">应用</text>
      <g fontSize="12.5" fill={GREY}>
        {cut ? (
          <>
            <text x="538" y="384">连续自交并逐代淘汰隐性个体，</text>
            <text x="538" y="404">显性纯合子 AA 越来越接近 100%：</text>
            <text x="538" y="424">育种上用这种方法选育显性纯种。</text>
          </>
        ) : (
          <>
            <text x="538" y="384">连续自交，纯合子越来越多，</text>
            <text x="538" y="404">但 AA 和 aa 各接近 1/2，不是 1。</text>
            <text x="538" y="424">要得到显性纯种，还要淘汰 aa。</text>
          </>
        )}
      </g>
    </g>
  );

  const talk: Talk = n === 0
    ? { text: <>从 F₁ 开始：F₁ 全是杂合子 Aa（100%）。让它一代代自交，杂合子会怎样变化？拖动图上的竖线（或滑块）往后走。</>, mood: 'happy' }
    : cut
      ? { text: <>每代自交后淘汰矮茎 aa：自交 {n} 次后 Aa = 2/(2{sup(n)} + 1) = <b>{fDd}</b>，AA = <b>{fDD}</b>（{pct(v.AA, 1)}）。{n >= 4 ? <>AA 越来越接近 1——这就是选育显性纯种的办法。</> : <>继续往后拖，看 AA 能接近多少。</>}</>, mood: n >= 4 ? 'wow' : 'happy' }
      : { text: <>自交 {n} 次（得到 {genName(n)}）：杂合子 Aa = (1/2){sup(n)} = <b>{fDd}</b>，纯合子 = 1 − {fDd} = <b>{fHomo}</b>，其中 AA、aa 各占 {fDD}。{n >= 4 ? <>代数越多，杂合子越接近 0，<b>AA 和 aa 各接近 1/2，而不是 AA 接近 1</b>。想得到显性纯种，试试「自交并淘汰 aa」。</> : <>每自交一代，杂合子就<b>减少一半</b>。</>}</>, mood: n >= 4 ? 'think' : 'happy' };

  return {
    svg: svgEl,
    controls: (
      <>
        <Slider label="自交次数 n" value={n} min={0} max={8} step={1} onChange={(x) => setGen(x)} color="var(--violet)" />
        <Seg value={cut ? 'cut' : 'keep'} onChange={(x) => setCut(x === 'cut')} options={[['keep', '只自交'], ['cut', '自交并淘汰 aa']]} />
      </>
    ),
    readout: [
      ['自交次数', `n = ${n}`],
      ['杂合子 Aa', pct(v.Aa, 1)],
      ['纯合子', pct(1 - v.Aa, 1)],
      ['显性纯合子 AA', pct(v.AA, 1)],
    ],
    talk,
  };
}

/* ============================== 页面 ============================== */

/** 分离定律：豌豆杂交（人工异花传粉）→ 孟德尔的解释（配子棋盘）→ 模拟实验 → 测交验证 → 连续自交。 */
export default function Mendel() {
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<Mode>('cross');
  const { tasks, complete } = useTasks('mendel', [
    '杂交实验：按「去雄 → 套袋 → 授粉 → 套袋」做一次有效杂交，再让 F₁ 自交得到 F₂',
    '模拟实验：放回并摇匀，本组抓够 30 次，再汇总全班数据',
    '测交验证：给一株高茎豌豆做测交，证据充分地判断它是 AA 还是 Aa',
    '算出练一练里的答案',
  ]);
  const parts: Record<Mode, Part> = {
    cross: useCross(mode === 'cross', svg, () => complete(0)),
    board: useBoard(mode === 'board'),
    sim: useSim(mode === 'sim', () => complete(1)),
    test: useTest(mode === 'test', () => complete(2)),
    self: useSelf(svg),
  };
  const p = parts[mode];

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="孟德尔豌豆杂交实验与分离定律">
      <rect width={W} height={H} fill="#FFFDF8" />
      {p.svg}
    </svg>
  );

  return (
    <ItemShell
      id="mendel"
      stage={stage}
      tasks={tasks}
      mood={p.talk.mood}
      say={p.talk.text}
      controls={<><Seg value={mode} onChange={(v) => setMode(v)} options={MODES} />{p.controls}</>}
      readout={<Readout items={p.readout} />}
      side={
        <Problem
          q="豌豆高茎（A）对矮茎（a）为显性。纯种高茎与纯种矮茎杂交得到 F₁，F₁ 自交得到 F₂。（1）F₂ 的高茎植株中，杂合子占几分之几？（2）让 F₂ 中的高茎植株全部自交，后代中矮茎占几分之几？（3）若让 F₁ 连续自交 3 次（得到 F₄），F₄ 中杂合子占几分之几？（都填小数：（1）（2）保留两位，（3）保留三位）"
          fields={[{ label: '（1）Aa 占高茎', answer: 0.67, tol: 0.01 }, { label: '（2）矮茎', answer: 0.17, tol: 0.01 }, { label: '（3）F₄ 中 Aa', answer: 0.125, tol: 0.002 }]}
          hint="（1）F₂ 高茎只有 AA、Aa 两种，比例 1 : 2。（2）只有 Aa 自交才会出现矮茎，占它后代的 1/4。（3）每自交一次，杂合子减少一半。"
          solution={<p>（1）F₂ 中 AA : Aa : aa = 1 : 2 : 1，高茎是 AA 和 Aa 共 3 份，其中 Aa 占 2 份：2/3 ≈ <b>0.67</b>。（2）F₂ 高茎中 AA 占 1/3，自交后代全是高茎；Aa 占 2/3，自交后代中矮茎 aa 占 1/4。所以矮茎 = 2/3 × 1/4 = 1/6 ≈ <b>0.17</b>。（3）F₁ 是 Aa，自交 1 次（F₂）杂合子占 1/2，2 次（F₃）占 1/4，3 次（F₄）占 (1/2)³ = 1/8 = <b>0.125</b>。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
