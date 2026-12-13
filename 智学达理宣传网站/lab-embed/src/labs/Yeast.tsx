import { useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460, INK = '#15141A';
const TAU = 2; // 无氧组瓶内 O₂ 被酵母菌耗尽所需的时间（小时，示意）
const T_MAX = 10; // 培养总时长（小时，示意）
const R_AER = 3; // 有氧呼吸放出 CO₂ 的相对速率（每小时，示意）
const R_ANA = 1.8; // 无氧呼吸放出 CO₂（和酒精）的相对速率，比有氧慢
const R_AIR = 1.5; // 没过 NaOH 时，空气里的 CO₂ 带进石灰水的相对速率（示意，放大了）
const SPEED = { slow: 0.6, fast: 2.4 } as const; // 每真实秒走多少小时
const A_Y = 176, B_Y = 396; // 两排锥形瓶的瓶底 y
const FLASK_D = 'M-14,-100V-78L-44,-8Q-48,0 -38,0H38Q48,0 44,-8L14,-78V-100';
const ORANGE_D = '#F4A53A', GREY_GREEN = '#6E8F5C', FILTRATE = '#F3E7B4', CULTURE = '#EAD9A4';
const BLUE = '#2F5BEA', RED = '#E2392B', ORANGE = '#FF5B24';
const X = { pump: 52, naoh: 172, cult: 296, ind: 424 }; // 各瓶中心 x

type Ind = 'lime' | 'btb';
type Pt = { t: number; a: number; b: number; c: number };
type Sim = { t: number; a: number; aAir: number; b: number; bAer: number; eth: number; prod: number; hist: Pt[] };
type Test = { stage: 0 | 1 | 2; eB: number; ts: number; k: number }; // stage 0 未取样，1 已取滤液，2 已滴加试剂；ts 取样时刻（h）；k 当前步骤动画已进行的秒数
const NO_TEST: Test = { stage: 0, eB: 0, ts: 0, k: 0 };
const INIT: Sim = { t: 0, a: 0, aAir: 0, b: 0, bAer: 0, eth: 0, prod: 0, hist: [{ t: 0, a: 0, b: 0, c: 0 }] };

const o2Left = (t: number) => Math.max(0, 1 - t / TAU);
const GLU_END = 8; // 培养约 8 h 后培养液里的葡萄糖基本耗尽（示意）
const gluLeft = (t: number) => clamp(1 - t / GLU_END, 0, 1);

/** 推进 dm 小时（early：无氧组一开始就连通石灰水）：a 是有氧组进入石灰水的 CO₂，b 是无氧组进入石灰水的 CO₂，eth 是无氧组累积的酒精，prod 是无氧组瓶里产生的 CO₂ 总量（都是相对量）。 */
function advance(s: Sim, dm: number, naoh: boolean, early: boolean): Sim {
  let { t, a, aAir, b, bAer, eth, prod } = s;
  let hist = s.hist;
  const n = Math.max(1, Math.ceil(dm / 0.05));
  const h = dm / n;
  for (let i = 0; i < n && t < T_MAX; i++) {
    const o2 = o2Left(t); // 瓶内 O₂ 剩余比例
    const g = clamp(gluLeft(t) * 5, 0, 1); // 葡萄糖快用完时呼吸减弱
    const air = naoh ? 0 : R_AIR;
    a += (R_AER * g + air) * h;
    aAir += air * h;
    const ra = R_AER * o2 * g, rn = R_ANA * (1 - o2) * g; // 有氧部分、无氧部分放出的 CO₂
    eth += rn * h;
    prod += (ra + rn) * h;
    if (early || t >= TAU) { b += (ra + rn) * h; bAer += ra * h; }
    const t0 = t;
    t = Math.min(T_MAX, t + h);
    if (Math.floor(t * 4 + 1e-9) > Math.floor(t0 * 4 + 1e-9)) {
      if (hist === s.hist) hist = hist.slice();
      hist.push({ t, a, b, c: aAir });
    }
  }
  return { t, a, aAir, b, bAer, eth, prod, hist };
}

const turb = (x: number) => 1 - Math.exp(-x / 12); // 石灰水浑浊度 0~1
const btbF = (x: number) => clamp((x - 1) / 8, 0, 1); // 溴麝香草酚蓝：0 蓝，0.5 绿，1 黄
const ethG = (e: number) => clamp(e / 5, 0, 1); // 酒精使酸性重铬酸钾变灰绿的程度
const frac = (v: number) => v - Math.floor(v);
const hw = (h: number) => (h >= 78 ? 14 : h <= 8 ? 44 : 14 + (30 * (78 - h)) / 70); // 液面高 h 处瓶身的半宽

/** 混合两个 #rrggbb 颜色。 */
function mix(a: string, b: string, t: number) {
  const k = clamp(t, 0, 1);
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
}
const btbColor = (x: number) => {
  const f = btbF(x);
  return f < 0.5 ? mix('#2F6BE0', '#3DAE72', f * 2) : mix('#3DAE72', '#F2D13A', (f - 0.5) * 2);
};
const btbName = (x: number) => {
  const f = btbF(x);
  return f < 0.05 ? '蓝色' : f < 0.35 ? '蓝绿色' : f < 0.65 ? '绿色' : f < 0.95 ? '黄绿色' : '黄色';
};
const limeName = (x: number) => {
  const q = turb(x);
  return q < 0.05 ? '澄清' : q < 0.3 ? '微浑浊' : q < 0.6 ? '浑浊' : '很浑浊';
};
const metric = (ind: Ind, x: number) => (ind === 'lime' ? turb(x) : btbF(x));

/** 玻璃导管：先画黑色外壁，再画浅色内腔。 */
function Pipe({ d }: { d: string }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={INK} strokeWidth="6" />
      <path d={d} stroke="#F4FBFF" strokeWidth="2.4" />
    </g>
  );
}

/** 沿一段水平导管流动的小点，表示气流方向。 */
function Flow({ x1, x2, y, clock, color, on }: { x1: number; x2: number; y: number; clock: number; color: string; on: boolean }) {
  if (!on) return null;
  const n = Math.max(2, Math.round(Math.abs(x2 - x1) / 36));
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const f = frac(clock * 0.9 + i / n);
        return <circle key={i} cx={x1 + (x2 - x1) * f} cy={y} r="2.6" fill={color} stroke={INK} strokeWidth="1" />;
      })}
    </g>
  );
}

/** 锥形瓶：液面高度 level、液体颜色 liquid，children 画在液体里面（细胞、气泡等）。 */
function Flask({ x, y, level, liquid, cloud = 0, children }: { x: number; y: number; level: number; liquid: string; cloud?: number; children?: ReactNode }) {
  const w = hw(level);
  const d = `M-38,0L-44,-8L${-w},${-level}H${w}L44,-8L38,0Z`;
  return (
    <g transform={`translate(${x} ${y})`}>
      {level > 0 && <path d={d} fill={liquid} />}
      {cloud > 0.01 && <path d={d} fill="#F4F2EA" opacity={Math.min(1, 1.15 * cloud)} />}
      {cloud > 0.05 && Array.from({ length: Math.round(cloud * 24) }, (_, i) => <circle key={i} cx={Math.sin(i * 4.1) * (hw(6 + ((i * 11) % Math.max(1, level - 10))) - 6)} cy={-6 - ((i * 11) % Math.max(1, level - 10))} r="1.6" fill="#B9B4A6" />)}
      {children}
      <path d={FLASK_D} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x="-17" y="-109" width="34" height="16" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
    </g>
  );
}
/** 从导管口 from 冒到液面 to 的一串气泡（局部坐标，向上为负）。 */
function Bubbles({ x, from, to, clock, n, speed = 1 }: { x: number; from: number; to: number; clock: number; n: number; speed?: number }) {
  if (n <= 0) return null;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const f = frac(clock * 0.8 * speed + i / n);
        return <circle key={i} cx={x + Math.sin(i * 2.7 + clock * 3) * 3} cy={from + (to - from) * f} r={2 + (i % 3) * 0.8} fill="#fff" stroke={INK} strokeWidth="1.2" opacity={0.95 - f * 0.3} />;
      })}
    </g>
  );
}

/** 酵母菌细胞（小椭圆，有的在出芽）。 */
const CELLS = Array.from({ length: 14 }, (_, i) => ({ x: Math.sin(i * 5.3) * 30, y: -8 - ((i * 13) % 40), r: i * 37 }));
function Yeasts({ clock, level }: { clock: number; level: number }) {
  return (
    <g>
      {CELLS.filter((c) => -c.y < level - 4).map((c, i) => (
        <g key={i} transform={`translate(${c.x * (hw(-c.y) / 44) + Math.sin(clock + i) * 1.5} ${c.y}) rotate(${c.r})`}>
          <ellipse rx="4.2" ry="3.2" fill="#F7EFD6" stroke="#8A6D3B" strokeWidth="1.2" />
          {i % 4 === 0 && <circle cx="4.6" cy="0" r="1.8" fill="#F7EFD6" stroke="#8A6D3B" strokeWidth="1" />}
        </g>
      ))}
    </g>
  );
}

/** 从左边瓶子的出气短管接到右边瓶子的进气长管（y 为瓶底）。 */
const link = (x1: number, x2: number, y: number) => `M${x1 + 8},${y - 96}V${y - 124}H${x2 - 8}V${y - 14}`;
const indLiquid = (ind: Ind, x: number) => (ind === 'lime' ? '#CFEAF8' : btbColor(x));
const indName = (ind: Ind, x: number) => (ind === 'lime' ? limeName(x) : btbName(x));
const IND_LABEL = { lime: '澄清石灰水', btb: '溴麝香草酚蓝溶液' } as const;
/** 培养液里残留的葡萄糖也会让酸性重铬酸钾变色，所以取样前要培养足够久把葡萄糖耗尽。返回 0~1 的变色程度。 */
const dichTurn = (eth: number, t: number) => clamp(ethG(eth) + gluLeft(t) * 0.75, 0, 1);
const dichName = (g: number) => (g < 0.15 ? '橙色' : g < 0.6 ? '橙绿色' : '灰绿色');

/** 试管：level 0~1 是液面高度占比，color 是液体颜色。 */
function Tube({ x, y, level, color, label }: { x: number; y: number; level: number; color: string; label: string }) {
  const h = 96 * level;
  return (
    <g transform={`translate(${x} ${y})`}>
      {level > 0 && <path d={`M-13,${-h}V-12A13,13 0 0 0 13,-12V${-h}Z`} fill={color} />}
      <path d="M-14,-104V-12A14,14 0 0 0 14,-12V-104" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <text x="0" y="20" fontSize="13" textAnchor="middle" fontWeight="700">{label}</text>
    </g>
  );
}

export default function Yeast() {
  const [sim, setSim] = useState<Sim>(INIT);
  const [ind, setInd] = useState<Ind>('lime');
  const [naoh, setNaoh] = useState(true);
  const [early, setEarly] = useState(false);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<keyof typeof SPEED>('slow');
  const [test, setTest] = useState<Test>(NO_TEST);
  const [clock, setClock] = useState(0);
  const { tasks, complete } = useTasks('yeast', [
    '装对两套装置并开始培养：有氧组接上 NaOH，无氧组先封口放置',
    '培养到结束，比较两组石灰水（或溴麝香草酚蓝）的变化快慢',
    '培养结束后取滤液，用酸性重铬酸钾检测酒精',
    '算出练一练里的答案',
  ]);
  const right = naoh && !early;
  const done = sim.t >= T_MAX - 1e-6;
  const bConn = early || sim.t >= TAU;

  useRaf(running || test.stage > 0, (dt) => {
    setClock((c) => c + dt);
    if (running) {
      const next = advance(sim, dt * SPEED[speed], naoh, early);
      if (!early && sim.t < TAU && next.t >= TAU) sfx.pop();
      if (Math.random() < dt * 6) sfx.bubble();
      setSim(next);
      if (next.t >= T_MAX - 1e-6) {
        setRunning(false);
        sfx.ding();
        if (right) complete(1);
      }
    }
    if (test.stage > 0 && test.k < 6) {
      const k = test.k + dt;
      if (test.stage === 2 && test.k < 0.7 && k >= 0.7) sfx.drip();
      if (test.stage === 2 && test.k < 3.5 && k >= 3.5 && right && test.ts >= GLU_END - 1e-6) complete(2);
      setTest({ ...test, k });
    }
  });
  const reset = (nextInd: Ind = ind) => {
    setSim(INIT);
    setRunning(false);
    setTest(NO_TEST);
    setInd(nextInd);
    sfx.pop();
  };
  const toggleRun = () => {
    if (done) return;
    if (!running) {
      sfx.whoosh();
      if (sim.t === 0 && right) complete(0);
    } else sfx.tap();
    setRunning((r) => !r);
  };
  const sample = () => {
    if (sim.t <= 0 || test.stage > 0) return;
    setRunning(false);
    sfx.pour(0.5);
    setTest({ stage: 1, eB: sim.eth, ts: sim.t, k: 0 });
  };
  const addReagent = () => {
    if (test.stage !== 1) return;
    sfx.tap();
    setTest({ ...test, stage: 2, k: 0 });
  };

  const sampled = test.stage > 0;
  const shown = test.stage === 2 && test.k > 0.7;
  const turnK = shown ? clamp((test.k - 0.7) / 2.8, 0, 1) : 0;
  const turnA = dichTurn(0, test.ts) * turnK;
  const turnB = dichTurn(test.eB, test.ts) * turnK;
  const resultReady = test.stage === 2 && test.k >= 3.5;
  const o2 = o2Left(sim.t);

  let say: ReactNode;
  let mood: Mood = 'happy';
  if (resultReady) {
    if (test.ts < GLU_END - 1e-6) {
      mood = 'oops';
      say = <>取样太早了：培养液里还剩不少<b>葡萄糖</b>，葡萄糖也能让酸性重铬酸钾变色，连有氧组都偏绿了，没法判断有没有酒精。应<b>适当延长培养时间</b>，把葡萄糖耗尽后再取样。点「重新做」再来一次。</>;
    } else if (!right) {
      mood = 'think';
      say = <>无氧组滤液由橙色变<b>灰绿色</b>，有氧组不变，说明无氧呼吸产生了酒精。不过这一次装置有问题（{!naoh ? '有氧组没接 NaOH' : '无氧组一开始就连通'}），前面的 CO₂ 比较不可靠。装对装置再做一遍。</>;
    } else {
      mood = 'wow';
      say = <>无氧组滤液由橙色变成<b>灰绿色</b>，有氧组仍是橙色：<b>无氧呼吸产生了酒精</b>，有氧呼吸不产生。结论：酵母菌是兼性厌氧菌。有氧：C₆H₁₂O₆ + 6H₂O + 6O₂ → 6CO₂ + 12H₂O + 大量能量；无氧：C₆H₁₂O₆ → 2C₂H₅OH + 2CO₂ + 少量能量。</>;
    }
  } else if (test.stage === 2) {
    mood = 'think';
    say = <>各滴入 0.5 mL 溶有 0.1 g 重铬酸钾的浓硫酸溶液，轻轻振荡。注意看两支试管的颜色：橙色的重铬酸钾在酸性条件下遇到酒精会变成灰绿色。</>;
  } else if (test.stage === 1) {
    mood = 'think';
    say = <>已从两个培养瓶各取 2 mL 滤液，放进编号为 A、B 的试管。现在点「滴加酸性重铬酸钾」检测有没有酒精。</>;
  } else if (done) {
    mood = 'wow';
    say = <>培养结束。两组{ind === 'lime' ? '石灰水都变浑浊' : '溴麝香草酚蓝都由蓝变绿再变黄'}，说明有氧、无氧都产生 CO₂；有氧组{ind === 'lime' ? '更浑浊、浑浊得更快' : '变黄更快'}，说明有氧呼吸产生的 CO₂ 更多。{!naoh ? <>可是有氧组<b>没接 NaOH</b>，其中约 {fmt((sim.aAir / sim.a) * 100, 0)}% 的 CO₂ 来自空气，结果不可靠。</> : early ? <>可是无氧组<b>一开始就连通</b>，前 {TAU} h 的 CO₂ 有一部分是瓶内原有 O₂ 进行有氧呼吸产生的。</> : null}下一步：点「取滤液」检测酒精。</>;
  } else if (sim.t === 0) {
    mood = !right ? 'oops' : 'happy';
    say = !naoh ? <>有氧组没接 NaOH 瓶！空气里本来就有 CO₂，会直接进入石灰水，分不清 CO₂ 是酵母菌产生的还是空气里的。先接上 10% 的 NaOH 溶液吸收空气中的 CO₂。（也可以故意这样做，看看后果。）</>
      : early ? <>无氧组一开始就连通石灰水，瓶里原有的 O₂ 会让酵母菌先进行有氧呼吸，结果不准。应先<b>封口放置一段时间</b>，耗尽瓶中 O₂ 再连通。（也可以故意这样做，看看后果。）</>
        : <>上面是<b>有氧组</b>：气泵把空气泵入，先通过 10% NaOH 溶液除去 CO₂，再通入酵母菌培养液，排出的气体通到{IND_LABEL[ind]}。下面是<b>无氧组</b>：培养瓶封口放置，先不连通。点「开始培养」，时间会加速播放。</>;
  } else if (!early && sim.t < TAU) {
    mood = 'think';
    say = <>注意看：有氧组的{IND_LABEL[ind]}已经开始{ind === 'lime' ? '变浑浊' : '变色'}。无氧组的止水夹还关着，酵母菌正在耗尽瓶中的 O₂（还剩 {fmt(o2 * 100, 0)}%）。</>;
  } else if (early && sim.t < TAU) {
    mood = 'oops';
    say = <>无氧组一开始就连通了。此时瓶里还有 {fmt(o2 * 100, 0)}% 的 O₂，酵母菌在做<b>有氧呼吸</b>，现在进入石灰水的 CO₂ 不能算作无氧呼吸产生的。</>;
  } else {
    mood = 'think';
    say = <>无氧组瓶中 O₂ 已经耗尽，{early ? '' : '打开止水夹连通，'}现在冒出的 CO₂ 来自无氧呼吸。你发现了吗：有氧组{ind === 'lime' ? '浑浊' : '变黄'}得更快、更明显。{running ? '' : '点「继续」接着培养。'}</>;
  }
  const lv = 52; // 各瓶液面高度
  const aIn = naoh ? X.naoh : X.pump; // 有氧组培养瓶的进气来自哪里
  const squeeze = running ? 1 - 0.18 * Math.max(0, Math.sin(clock * 5)) : 1;
  const flowA = running && !done;
  const flowB = running && bConn;
  const rateA = running ? 7 : 0;
  const rateB = flowB ? (sim.t < TAU ? 5 : 4) : 0;

  const rowA = (
    <g>
      <text x="20" y="26" fontSize="15" fontWeight="900" fill={BLUE}>有氧组（甲）：通入除去 CO₂ 的空气</text>
      {/* 橡皮球（气泵） */}
      <g transform={`translate(${X.pump} ${A_Y - 46})`}>
        <ellipse rx={22 * (2 - squeeze)} ry={30 * squeeze} fill={ORANGE} stroke={INK} strokeWidth="3" />
        <text x="0" y="56" fontSize="13" textAnchor="middle" fontWeight="700">橡皮球</text>
      </g>
      {naoh && <Flask x={X.naoh} y={A_Y} level={lv} liquid="#EAF4FB"><Bubbles x={-8} from={-14} to={-lv} clock={clock} n={rateA} /></Flask>}
      {!naoh && (
        <g opacity="0.35">
          <path d={FLASK_D} transform={`translate(${X.naoh} ${A_Y})`} fill="none" stroke={INK} strokeWidth="3" strokeDasharray="6 5" />
          <text x={X.naoh} y={A_Y - 40} fontSize="13" textAnchor="middle" fontWeight="700">未接入</text>
        </g>
      )}
      <Flask x={X.cult} y={A_Y} level={lv} liquid={CULTURE}>
        <Yeasts clock={clock} level={lv} />
        <Bubbles x={-8} from={-14} to={-lv} clock={clock} n={rateA} />
      </Flask>
      <Flask x={X.ind} y={A_Y} level={lv} liquid={indLiquid(ind, sim.a)} cloud={ind === 'lime' ? turb(sim.a) : 0}>
        <Bubbles x={-8} from={-14} to={-lv} clock={clock} n={rateA} />
      </Flask>
      <Pipe d={`M${X.pump},${A_Y - 76}V${A_Y - 124}H${aIn === X.pump ? X.cult - 8 : X.naoh - 8}V${A_Y - 14}`} />
      {naoh && <Pipe d={link(X.naoh, X.cult, A_Y)} />}
      <Pipe d={link(X.cult, X.ind, A_Y)} />
      <Flow x1={X.pump} x2={(naoh ? X.naoh : X.cult) - 8} y={A_Y - 124} clock={clock} color="#9A96A3" on={flowA} />
      {naoh && <Flow x1={X.naoh + 8} x2={X.cult - 8} y={A_Y - 124} clock={clock} color="#fff" on={flowA} />}
      <Flow x1={X.cult + 8} x2={X.ind - 8} y={A_Y - 124} clock={clock} color={RED} on={flowA} />
      {naoh && <text x={X.naoh} y={A_Y + 18} fontSize="13" textAnchor="middle" fontWeight="700">10% NaOH 溶液</text>}
      <text x={X.cult} y={A_Y + 18} fontSize="13" textAnchor="middle" fontWeight="700">酵母菌培养液</text>
      <text x={X.ind} y={A_Y + 18} fontSize="13" textAnchor="middle" fontWeight="700">{ind === 'lime' ? '澄清石灰水' : '溴麝香草酚蓝'}</text>
      <text x={X.ind + 47} y={A_Y - 30} fontSize="13" fontWeight="700" fill={BLUE}>{indName(ind, sim.a)}</text>
      {!naoh && sim.t > 0 && <text x={(X.pump + X.cult) / 2} y={A_Y - 132} fontSize="12" textAnchor="middle" fontWeight="700" fill={RED}>空气里的 CO₂ 直接进来了</text>}
    </g>
  );
  const clipX = (X.cult + X.ind) / 2, clipY = B_Y - 124;
  const rowB = (
    <g>
      <text x="20" y="238" fontSize="15" fontWeight="900" fill={ORANGE}>无氧组（乙）：培养瓶封口，{early ? '一开始就连通' : `放置 ${TAU} h 后再连通`}</text>
      <rect x={X.naoh - 60} y={B_Y - 92} width="120" height="64" rx="6" fill="#fff" stroke={INK} strokeWidth="2" strokeDasharray="5 4" />
      <text x={X.naoh} y={B_Y - 66} fontSize="13" textAnchor="middle" fontWeight="700">瓶内 O₂ 剩余</text>
      <rect x={X.naoh - 46} y={B_Y - 54} width="92" height="14" rx="3" fill="#EEE" stroke={INK} strokeWidth="2" />
      <rect x={X.naoh - 46} y={B_Y - 54} width={92 * o2} height="14" rx="3" fill={BLUE} />
      <text x={X.naoh} y={B_Y - 12} fontSize="13" textAnchor="middle" fontWeight="700" fill={o2 > 0 ? BLUE : RED}>{fmt(o2 * 100, 0)}%{o2 <= 0 ? '，已耗尽' : ''}</text>
      <Flask x={X.cult} y={B_Y} level={lv} liquid={CULTURE}>
        <Yeasts clock={clock} level={lv} />
        <Bubbles x={6} from={-6} to={-lv} clock={clock} n={running ? 4 : 0} speed={0.6} />
      </Flask>
      <Flask x={X.ind} y={B_Y} level={lv} liquid={indLiquid(ind, sim.b)} cloud={ind === 'lime' ? turb(sim.b) : 0}>
        <Bubbles x={-8} from={-14} to={-lv} clock={clock} n={rateB} speed={0.7} />
      </Flask>
      <Pipe d={link(X.cult, X.ind, B_Y)} />
      <Flow x1={X.cult + 8} x2={X.ind - 8} y={clipY} clock={clock} color={RED} on={flowB} />
      {/* 止水夹 */}
      <g transform={`translate(${clipX} ${clipY})`}>
        <rect x="-7" y={bConn ? -16 : -10} width="14" height="7" rx="2" fill={bConn ? '#B8B6C0' : '#7B5CFF'} stroke={INK} strokeWidth="2" />
        <rect x="-7" y={bConn ? 9 : 3} width="14" height="7" rx="2" fill={bConn ? '#B8B6C0' : '#7B5CFF'} stroke={INK} strokeWidth="2" />
        <text x="0" y="-22" fontSize="12" textAnchor="middle" fontWeight="700" fill={bConn ? '#17A673' : '#7B5CFF'}>{bConn ? '已连通' : '止水夹关闭'}</text>
      </g>
      <text x={X.cult} y={B_Y + 18} fontSize="13" textAnchor="middle" fontWeight="700">酵母菌培养液（封口）</text>
      <text x={X.ind} y={B_Y + 18} fontSize="13" textAnchor="middle" fontWeight="700">{ind === 'lime' ? '澄清石灰水' : '溴麝香草酚蓝'}</text>
      <text x={X.ind + 47} y={B_Y - 30} fontSize="13" fontWeight="700" fill={ORANGE}>{indName(ind, sim.b)}</text>
    </g>
  );

  // 右上：两组颜色/浑浊度随时间变化的曲线
  const G = { x: 556, y: 44, w: 236, h: 116 };
  const gx = (t: number) => G.x + (t / T_MAX) * G.w;
  const gy = (m: number) => G.y + G.h - m * G.h;
  const line = (k: 'a' | 'b') => sim.hist.map((p, i) => `${i ? 'L' : 'M'}${gx(p.t).toFixed(1)},${gy(metric(ind, p[k])).toFixed(1)}`).join('') + `L${gx(sim.t).toFixed(1)},${gy(metric(ind, sim[k])).toFixed(1)}`;
  const chart = (
    <g>
      <rect x={G.x - 40} y={G.y - 30} width={G.w + 64} height={G.h + 56} rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x={G.x - 30} y={G.y - 10} fontSize="13" fontWeight="900">{ind === 'lime' ? '石灰水浑浊程度' : '变黄程度'}</text>
      <path d={`M${G.x},${G.y}V${G.y + G.h}H${G.x + G.w}`} fill="none" stroke={INK} strokeWidth="2" />
      {[0, 2, 4, 6, 8, 10].map((t) => <text key={t} x={gx(t)} y={G.y + G.h + 15} fontSize="12" textAnchor="middle" fill="#3A3843">{t === 10 ? '10 h' : t}</text>)}
      <text x={G.x + G.w + 10} y={G.y - 10} fontSize="12" textAnchor="end" fontWeight="700" fill={BLUE}>甲 有氧</text>
      <text x={G.x + G.w - 50} y={G.y - 10} fontSize="12" textAnchor="end" fontWeight="700" fill={ORANGE}>乙 无氧</text>
      <line x1={gx(TAU)} y1={G.y} x2={gx(TAU)} y2={G.y + G.h} stroke={ORANGE} strokeWidth="1.5" strokeDasharray="4 4" />
      <path d={line('a')} fill="none" stroke={BLUE} strokeWidth="3" />
      <path d={line('b')} fill="none" stroke={ORANGE} strokeWidth="3" />
      <text x={G.x - 6} y={G.y + 4} fontSize="12" textAnchor="end" fill="#3A3843">大</text>
      <text x={G.x - 6} y={G.y + G.h} fontSize="12" textAnchor="end" fill="#3A3843">0</text>
    </g>
  );
  // 右下：取滤液 → 滴加酸性重铬酸钾 → 观察颜色
  const fill = test.stage === 1 ? clamp(test.k / 1.2, 0, 1) * 0.34 : test.stage === 2 ? 0.34 + clamp(test.k / 0.7, 0, 1) * 0.08 : 0;
  const tubeColor = (turn: number) => (test.stage < 2 || test.k < 0.7 ? FILTRATE : turn < 0.01 ? ORANGE_D : mix(ORANGE_D, GREY_GREEN, turn));
  const TX = [584, 676], TY = 350;
  const dropY = test.stage === 2 && test.k < 0.7 ? TY - 150 + (test.k / 0.7) * 100 : -99;
  const tubes = (
    <g>
      <rect x="520" y="212" width="288" height="168" rx="6" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="532" y="234" fontSize="13" fontWeight="900">检测酒精：各取 2 mL 滤液</text>
      {!sampled && <text x="664" y="300" fontSize="13" textAnchor="middle" fill="#6B6874">培养一段时间后再取样</text>}
      {sampled && (
        <>
          <Tube x={TX[0]} y={TY} level={fill} color={tubeColor(turnA)} label="A（甲 有氧）" />
          <Tube x={TX[1]} y={TY} level={fill} color={tubeColor(turnB)} label="B（乙 无氧）" />
          {test.stage === 2 && test.k < 0.7 && TX.map((x) => <circle key={x} cx={x} cy={dropY} r="5" fill={ORANGE_D} stroke={INK} strokeWidth="1.5" />)}
          {test.stage === 2 && test.k < 1.2 && TX.map((x) => (
            <g key={x} transform={`translate(${x} ${TY - 170})`}>
              <rect x="-4" y="0" width="8" height="34" fill="#fff" stroke={INK} strokeWidth="2" />
              <ellipse cx="0" cy="-6" rx="8" ry="9" fill={ORANGE} stroke={INK} strokeWidth="2" />
            </g>
          ))}
          {test.stage === 2 && test.k >= 0.7 && (
            <>
              <text x="722" y={TY - 72} fontSize="13" fontWeight="700" fill="#3A3843">A：{dichName(turnA)}</text>
              <text x="722" y={TY - 50} fontSize="13" fontWeight="700" fill="#3A3843">B：{dichName(turnB)}</text>
            </>
          )}
        </>
      )}
    </g>
  );

  const equations = resultReady && right && test.ts >= GLU_END - 1e-6 && (
    <g>
      <rect x="520" y="388" width="288" height="62" rx="6" fill="#15141A" />
      <text x="530" y="410" fontSize="12" fill="#fff">有氧 C₆H₁₂O₆+6H₂O+6O₂ → 6CO₂+12H₂O+能量</text>
      <text x="530" y="434" fontSize="12" fill="#FFD43B">无氧 C₆H₁₂O₆ → 2C₂H₅OH+2CO₂+少量能量</text>
    </g>
  );

  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="探究酵母菌细胞呼吸的方式">
      <rect width={W} height={H} fill="#FFFDF8" />
      <line x1="16" y1="214" x2="504" y2="214" stroke="#D8D4CA" strokeWidth="2" strokeDasharray="6 6" />
      {rowA}
      {rowB}
      {chart}
      {tubes}
      {equations}
      <text x="804" y="202" fontSize="12" textAnchor="end" fill="#6B6874">已培养 {fmt(sim.t, 1)} h / {T_MAX} h</text>
    </svg>
  );
  return (
    <ItemShell
      id="yeast"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={ind} onChange={(v) => reset(v)} options={[['lime', '澄清石灰水'], ['btb', '溴麝香草酚蓝']]} />
          <button type="button" className={`btn sm ${naoh ? '' : 'tomato'}`} disabled={sim.t > 0} onClick={() => { sfx.tap(); setNaoh((v) => !v); }}>{naoh ? '甲：已接 NaOH 瓶' : '甲：没接 NaOH 瓶'}</button>
          <button type="button" className={`btn sm ${early ? 'tomato' : ''}`} disabled={sim.t > 0} onClick={() => { sfx.tap(); setEarly((v) => !v); }}>{early ? '乙：一开始就连通' : '乙：先封口放置再连通'}</button>
          <button type="button" className="btn sm sun" disabled={done || sampled} onClick={toggleRun}>{running ? '暂停' : sim.t > 0 ? '继续' : '开始培养'}</button>
          <Seg value={speed} onChange={setSpeed} options={[['slow', '慢放'], ['fast', '快进']]} />
          <button type="button" className="btn sm" disabled={sim.t <= 0 || sampled} onClick={sample}>取滤液</button>
          <button type="button" className="btn sm" disabled={test.stage !== 1 || test.k < 1.2} onClick={addReagent}>滴加酸性重铬酸钾</button>
          <button type="button" className="btn sm" onClick={() => reset()}>重新做</button>
        </>
      }
      readout={
        <Readout items={[
          ['培养时间', `${fmt(sim.t, 1)} h`],
          ['乙瓶 O₂ 剩余', `${fmt(o2 * 100, 0)}%`],
          [`甲 ${ind === 'lime' ? '石灰水' : '溴麝香草酚蓝'}`, indName(ind, sim.a)],
          [`乙 ${ind === 'lime' ? '石灰水' : '溴麝香草酚蓝'}`, indName(ind, sim.b)],
          ['A 管（甲滤液）', test.stage === 2 && test.k >= 0.7 ? dichName(turnA) : '—'],
          ['B 管（乙滤液）', test.stage === 2 && test.k >= 0.7 ? dichName(turnB) : '—'],
        ]} />
      }
      side={
        <Problem
          q="一瓶酵母菌培养液，测得一段时间内共吸收 O₂ 6 mol、放出 CO₂ 10 mol。（1）有氧呼吸消耗葡萄糖多少 mol？（2）无氧呼吸消耗葡萄糖多少 mol？"
          fields={[{ label: '（1）有氧', answer: 1, unit: 'mol' }, { label: '（2）无氧', answer: 2, unit: 'mol' }]}
          hint="有氧呼吸：1 葡萄糖消耗 6 O₂、放出 6 CO₂；无氧呼吸：1 葡萄糖放出 2 CO₂，不消耗 O₂。"
          solution={<p>（1）O₂ 只被有氧呼吸消耗：6 mol O₂ 对应 1 mol 葡萄糖，同时放出 6 mol CO₂。（2）其余 10 − 6 = 4 mol CO₂ 来自无氧呼吸，4 ÷ 2 = 2 mol 葡萄糖，同时产生 4 mol 酒精。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
