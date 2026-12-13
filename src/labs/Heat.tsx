import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

type Mood = 'happy' | 'think' | 'wow' | 'oops';
type Step = 'weigh' | 'heat' | 'compare' | 'apply';
type Pos = 'mid' | 'bottom' | 'wall';
type Method = 'time' | 'rise';
type Rec = { t: number; tw: number; to: number; ok: boolean; why: string };
type Sim = { t: number; tw: number; to: number; g: number; c: number };

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', YELLOW = '#FFD43B', RED = '#E2392B';
const C_W = 4200, C_O = 2100; // 水、食用油的比热容 J/(kg·℃)
const RHO_W = 1, RHO_O = 0.9; // 水、食用油的密度 g/mL
const T0 = 20; // 两杯液体的初温 ℃
const P_HEAT = 70; // 每只电加热器的功率 W（不计热损失）
const T_END = 240; // 最多加热 4 min
const TICK = 30; // 每 30 s 记录一次
const SPEED = 12; // 1 秒现实时间 = 12 秒实验时间
const G_MAX = 6; // 不搅拌时液体上下的最大温差 ℃
const CUP = 50; // 烧杯质量 g
const VMAX = 350; // 烧杯最多装 350 mL
const OILC = '#F2B632', WATERC = '#BFE6FF', HOT = '#FF8A5C';

const f1 = (v: number) => v.toFixed(1);
const q1 = (v: number) => Math.round(v * 10) / 10; // 温度计估读到 0.1 ℃
const sci = (v: number) => (v >= 1000 ? `${Number((v / 1000).toPrecision(3))}×10³` : fmt(v, 0)); // 8400 → 8.4×10³
const zig = (x1: number, x2: number, y: number) => { // 电热丝
  const n = 12, d = (x2 - x1) / (n * 2);
  let p = `M${x1} ${y}`;
  for (let i = 0; i < n * 2; i++) p += `L${x1 + d * (i + 1)} ${i % 2 ? y - 4 : y + 4}`;
  return p;
};
const mix = (a: string, b: string, t: number) => {
  const k = clamp(t, 0, 1), p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k)).join(',')})`;
};
const hot = (base: string, T: number) => mix(base, HOT, (T - T0) / 60);
/** 玻璃泡在液体里的高度：0 是杯底，1 是液面。 */
const hOf = (pos: Pos) => (pos === 'mid' ? 0.25 : pos === 'bottom' ? 0 : 0.4);

/** 推进 dt 秒实验时间。g 是液体上下的温差（不搅拌时出现），c 是玻璃泡碰杯底/杯壁带来的偏差（只在加热时出现）。 */
function advance(s: Sim, dt: number, heating: boolean, stir: boolean, mw: number, mo: number) {
  const n = Math.max(1, Math.ceil(dt / 0.5)), h = dt / n;
  for (let i = 0; i < n; i++) {
    if (heating) {
      s.tw = Math.min(100, s.tw + (P_HEAT * h) / (C_W * mw));
      s.to = Math.min(100, s.to + (P_HEAT * h) / (C_O * mo));
    }
    s.g += ((heating && !stir ? G_MAX : 0) - s.g) * (1 - Math.exp(-h / (stir ? 1.5 : heating ? 25 : 30)));
    s.c += ((heating ? 1 : 0) - s.c) * (1 - Math.exp(-h / 20));
    s.t += h;
  }
}
/** 温度计的读数 = 液体平均温度 + 上下温差造成的偏差 + 玻璃泡碰到杯底/杯壁的偏差。 */
const reading = (T: number, s: Sim, pos: Pos) => T + s.g * (0.5 - hOf(pos)) + s.c * (pos === 'bottom' ? 1.5 : pos === 'wall' ? -1.5 : 0);

export default function Heat() {
  const [step, setStep] = useState<Step>('weigh');
  // —— ① 称量 ——
  const [weights, setWeights] = useState(250); // 右盘砝码 g
  const [which, setWhich] = useState<'water' | 'oil'>('water'); // 左盘上现在是哪一杯
  const [vw, setVw] = useState(0); // 水的体积 mL
  const [vo, setVo] = useState(0); // 油的体积 mL
  const [loaded, setLoaded] = useState(false); // 两个烧杯已放到加热架上
  // —— ② 加热 ——
  const [heating, setHeating] = useState(false);
  const [running, setRunning] = useState(false);
  const [stir, setStir] = useState(false);
  const [pos, setPos] = useState<Pos>('mid');
  const [log, setLog] = useState<Rec[]>([]);
  const [clock, setClock] = useState(0);
  // —— ③ 比较与计算 ——
  const [method, setMethod] = useState<Method>('time');
  const [tStar, setTStar] = useState(120);
  const [dStar, setDStar] = useState(10);
  const [ans, setAns] = useState<{ more: string | null; heat: string | null; longer: string | null }>({ more: null, heat: null, longer: null });
  // —— ④ 应用 ——
  const [hour, setHour] = useState(15);
  const [play, setPlay] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: React.ReactNode; mood: Mood } | null>(null);
  const sim = useRef<Sim>({ t: 0, tw: T0, to: T0, g: 0, c: 0 });
  const ptr = useRef({ x: 0, v: 0 });
  const [, force] = useState(0);
  const { tasks, complete } = useTasks('heat', [
    '用天平称出质量相等的水和食用油，并同时开始加热',
    '定时记录 5 组以上数据，画出两条 T-t 图像，找出升温较快的物质',
    '用两种方法各比较一次：相同时间比升温，相同升温比时间',
    '算出练一练里的答案',
  ]);

  const mw = vw * RHO_W, mo = vo * RHO_O; // 质量 g
  const equal = Math.abs(mw - mo) <= 1 && mw >= 100;
  const s = sim.current;
  const rw = q1(reading(s.tw, s, pos)), ro = q1(reading(s.to, s, pos));
  const okRecs = log.filter((r) => r.ok);
  const base = okRecs.find((r) => r.t < 0.5);
  const tMax = okRecs.reduce((a, r) => Math.max(a, r.t), 0);
  const enough = !!base && okRecs.length >= 5 && tMax >= 120;
  const atT = okRecs.find((r) => Math.abs(r.t - tStar) < 0.5);
  const dTw = atT && base ? atT.tw - base.tw : null, dTo = atT && base ? atT.to - base.to : null;
  /** 温度升高 dT 需要加热多久：在相邻两组记录之间线性插值。 */
  const timeTo = (key: 'tw' | 'to', dT: number) => {
    if (!base) return null;
    const target = base[key] + dT;
    for (let i = 1; i < okRecs.length; i++) {
      const a = okRecs[i - 1], b = okRecs[i];
      if (a[key] <= target && b[key] >= target) return a.t + ((target - a[key]) / (b[key] - a[key] || 1)) * (b.t - a.t);
    }
    return null;
  };
  const tw1 = timeTo('tw', dStar), to1 = timeTo('to', dStar);
  const rightMore = dTw !== null && dTo !== null ? (dTo > dTw ? 'oil' : 'water') : null;
  const rightLonger = tw1 !== null && to1 !== null ? (tw1 > to1 ? 'water' : 'oil') : null;
  const timeDone = !!rightMore && ans.more === rightMore && ans.heat === 'same';
  const riseDone = !!rightLonger && ans.longer === rightLonger;
  const sun = Math.sin((2 * Math.PI * (hour - 9)) / 24);
  const tSand = 22 + 15 * sun, tSea = 22 + 3.3 * sun; // 沙石、海水在一天里的温度

  // 天平指针：右盘重指针偏右，带阻尼地摆过去
  const ptrTarget = clamp((weights - (CUP + (which === 'water' ? mw : mo))) * 1.2, -5, 5);
  const ptrStill = Math.abs(ptrTarget - ptr.current.x) < 0.02 && Math.abs(ptr.current.v) < 0.05;
  useRaf(step === 'weigh' && !loaded && !ptrStill, (dt) => {
    const p = ptr.current;
    for (let i = 0; i < 4; i++) {
      p.v += (36 * (ptrTarget - p.x) - 5 * p.v) * (dt / 4);
      p.x += p.v * (dt / 4);
    }
    force((k) => k + 1);
  });
  // 加热：秒表每到 30 s 的整数倍自动暂停，方便读数
  useRaf(step === 'heat' && running, (dt) => {
    const s = sim.current;
    const next = (Math.floor(s.t / TICK + 1e-6) + 1) * TICK;
    let d = dt * SPEED, stop = '';
    if (s.t + d >= next) { d = next - s.t; stop = 'tick'; }
    if (s.t + d >= T_END) { d = T_END - s.t; stop = 'end'; }
    advance(s, d, heating, stir, mw / 1000, mo / 1000);
    setClock((c) => c + dt);
    if (stop === 'end') {
      setRunning(false);
      setHeating(false);
      sfx.ding();
      setNote({ text: '加热满 4 min，电加热器已自动断电。点「记录」把最后一组数据记下来，然后去「③ 比较与计算」。', mood: 'happy' });
    } else if (stop === 'tick') {
      setRunning(false);
      sfx.ding();
      setNote({ text: `${next} s 到！秒表已暂停。读出两支温度计的示数（看右边的放大镜），点「记录」，再点「继续」。`, mood: 'think' });
    }
    force((k) => k + 1);
  });
  useRaf(step === 'apply' && play, (dt) => setHour((h) => (h + dt * 2.4) % 24));

  const say = (text: React.ReactNode, mood: Mood) => setNote({ text, mood });
  const reset = () => {
    sim.current = { t: 0, tw: T0, to: T0, g: 0, c: 0 };
    setStep('weigh'); setLoaded(false); setHeating(false); setRunning(false); setStir(false); setPos('mid');
    setLog([]); setVw(0); setVo(0); setWhich('water'); setWeights(250);
    setAns({ more: null, heat: null, longer: null }); setPick(null); setNote(null);
    force((k) => k + 1);
  };
  const go = (v: Step) => {
    if (v === 'weigh' && loaded) {
      if (sim.current.t > 0) { say('已经开始加热了，不能再改质量。要重来请点「重新实验」。', 'think'); return; }
      setLoaded(false); // 还没加热：可以拿下来重新称
    }
    if ((v === 'heat' || v === 'compare') && !loaded) { say('先把水和油称好，点「装到加热架上」。', 'think'); return; }
    setRunning(false);
    setStep(v);
    setNote(null);
  };
  const load = () => {
    if (mw < 100 || mo < 100) { say('两只烧杯里的液体太少了（每杯至少 100 g）。先在左盘上把水和油称好。', 'think'); return; }
    sfx.pop();
    setLoaded(true);
    setStep('heat');
    say(equal
      ? '两个烧杯已放到加热架上：水和油质量相等，初温都是 20 ℃，两只电加热器规格相同、由同一个开关控制。点「同时开始加热」，加热时用玻璃棒搅拌。'
      : `两个烧杯已放到加热架上，但水 ${fmt(mw, 1)} g、油 ${fmt(mo, 1)} g，<b>质量不相等</b>：这样没有控制变量，升温快慢既和物质有关也和质量有关，结论不可靠。仍然可以加热看看，也可以点「重新实验」重称。`, equal ? 'happy' : 'oops');
  };
  const startHeat = () => {
    sfx.whoosh();
    setHeating(true);
    setRunning(true);
    if (equal) complete(0);
    setNote(null);
  };
  const record = () => {
    const s = sim.current, t = Math.round(s.t);
    const why = pos !== 'mid' && s.c > 0.05
      ? (pos === 'bottom' ? '温度计的玻璃泡碰到杯底，读数偏大' : '温度计的玻璃泡碰到杯壁，读数偏小')
      : s.g >= 0.5 ? '没有搅拌，液体上下温度不均匀，读数不准' : '';
    const all = [...log.filter((r) => Math.abs(r.t - t) >= 1), { t, tw: rw, to: ro, ok: !why, why }].sort((a, b) => a.t - b.t);
    setLog(all);
    if (why) {
      sfx.fail();
      say(<>这次记录无效：{why}。记下的是水 {f1(rw)} ℃、油 {f1(ro)} ℃。{pos !== 'mid' ? '把温度计放回「悬在液体中」。' : '点「搅拌」让液体温度均匀后再记。'}</>, 'oops');
      return;
    }
    sfx.ding();
    const good = all.filter((r) => r.ok), b = good.find((r) => r.t < 0.5), last = good[good.length - 1];
    if (t === 0) { say(<>记下初温：水 {f1(rw)} ℃，油 {f1(ro)} ℃，都是 {T0} ℃。点「同时开始加热」。</>, 'happy'); return; }
    const ok = !!b && good.length >= 5 && last.t >= 120;
    say(<>t = {t} s：水 {f1(rw)} ℃（升高 {b ? f1(rw - b.tw) : '?'} ℃），油 {f1(ro)} ℃（升高 {b ? f1(ro - b.to) : '?'} ℃）。{ok ? '数据够画图了：看左下角的 T-t 图像，哪条线更陡？' : `还差 ${Math.max(0, 5 - good.length)} 组，或要加热到 120 s 以后。`}</>, ok ? 'wow' : 'happy');
  };
  const answerFast = (v: 'water' | 'oil') => {
    if (!enough || !base) { say('数据还不够：要有 t = 0 的初温、至少 5 组有效数据，并且最后一组不早于 120 s。', 'think'); return; }
    const last = okRecs[okRecs.length - 1], dw = last.tw - base.tw, dO = last.to - base.to;
    if ((dO > dw ? 'oil' : 'water') === v) {
      sfx.success();
      complete(1);
      say(<>对了！加热 {last.t} s，水升高 {f1(dw)} ℃，油升高 {f1(dO)} ℃，<b>油升温快</b>。加热时间相同，两杯吸收的热量相同，油升温多，说明<b>油的吸热能力弱</b>（比热容小）。</>, 'wow');
    } else {
      sfx.fail();
      say(<>再看看 T-t 图像：加热 {last.t} s，水升高 {f1(dw)} ℃，油升高 {f1(dO)} ℃。哪条线更陡？</>, 'oops');
    }
  };
  /** 两种比较方法里学生点了一个答案。 */
  const pickAns = (key: 'more' | 'heat' | 'longer', v: string) => {
    if (!equal) { say('这次实验水和油的质量不相等，没有控制变量，比较不成立。点「重新实验」，称取质量相等的水和油再做。', 'oops'); return; }
    if (key === 'more') {
      if (!rightMore || !atT || dTw === null || dTo === null) { say(`t = ${tStar} s 还没有有效记录。先在「② 加热」里加热并记录到这一时刻，或者换一个有时间数据的时刻。`, 'think'); return; }
      if (v !== rightMore) { sfx.fail(); setAns({ ...ans, more: v, heat: null }); say(<>不对：加热 {tStar} s，水升高 {f1(dTw)} ℃，油升高 {f1(dTo)} ℃，谁升得多？</>, 'oops'); return; }
      sfx.ding();
      setAns({ ...ans, more: v });
      say(<>对，<b>{v === 'oil' ? '油' : '水'}升高的温度多</b>。再想一想：加热时间相同，两杯吸收的热量一样吗？</>, 'happy');
    } else if (key === 'heat') {
      if (!ans.more) { say('先回答「谁升高的温度多」。', 'think'); return; }
      if (v !== 'same') { sfx.fail(); setAns({ ...ans, heat: v }); say(<>不对！两杯用相同的加热器加热相同的时间，<b>吸收的热量相同</b>（转换法）。油升温多，只是因为油的比热容小。</>, 'oops'); return; }
      sfx.success();
      const next = { ...ans, heat: v };
      setAns(next);
      if (next.more === rightMore && riseDone) complete(2);
      say(<>对！加热时间相同，<b>两杯吸收的热量相同</b>。油升温多，是因为油的比热容小——「升温多的吸热多」是错的。{riseDone ? '' : '再换方法②：升高相同温度，比较加热时间。'}</>, 'wow');
    } else {
      if (!rightLonger || tw1 === null || to1 === null) { say(`还没有记录到两杯都升高 ${dStar} ℃ 的数据。回「② 加热」继续加热并记录，或者把升高的温度调小一点。`, 'think'); return; }
      if (v !== rightLonger) { sfx.fail(); setAns({ ...ans, longer: v }); say(<>不对：升高 {dStar} ℃，水用了 {fmt(tw1, 0)} s，油只用了 {fmt(to1, 0)} s，谁加热时间长？</>, 'oops'); return; }
      sfx.success();
      setAns({ ...ans, longer: v });
      if (timeDone) complete(2);
      say(<>对！都升高 {dStar} ℃，水要加热 {fmt(tw1, 0)} s，油只要 {fmt(to1, 0)} s。加热时间长表示吸收的热量多，<b>水的吸热能力强</b>。{timeDone ? '' : '再换方法①：加热相同时间，比较升高的温度。'}</>, 'wow');
    }
  };
  // ---------- ① 称量：托盘天平 ----------
  const leftM = CUP + (which === 'water' ? mw : mo); // 左盘总质量
  const th = (ptr.current.x * 0.8 * Math.PI) / 180; // 横梁转角：右盘重 → 右端下沉
  const endX = (side: number) => 210 + side * 100 * Math.cos(th), endY = (side: number) => 120 + side * 100 * Math.sin(th);
  const pv = which === 'water' ? vw : vo, pm = which === 'water' ? mw : mo;
  const diff = weights - leftM; // > 0：右盘重，还要再倒 diff 克
  const panY = (side: number) => endY(side) + 84;
  const weighStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用托盘天平称取质量相等的水和食用油">
      <rect width={W} height={H} fill="#FFFDF8" />
      {/* 底座、立柱、分度盘 */}
      <rect x="70" y="268" width="280" height="22" rx="4" fill="#9AA3B5" stroke={INK} strokeWidth="3" />
      <rect x="203" y="118" width="14" height="150" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" />
      <rect x="176" y="218" width="68" height="30" rx="3" fill="#fff" stroke={INK} strokeWidth="2.5" />
      {Array.from({ length: 11 }, (_, i) => <line key={i} x1={186 + i * 4.8} y1="222" x2={186 + i * 4.8} y2={i % 5 === 0 ? 235 : 229} stroke={INK} strokeWidth={i % 5 === 0 ? 1.8 : 1} />)}
      {/* 横梁和指针 */}
      <line x1={endX(-1)} y1={endY(-1)} x2={endX(1)} y2={endY(1)} stroke={INK} strokeWidth="7" strokeLinecap="round" />
      <line x1="210" y1="124" x2={210 + ptr.current.x * 4.8} y2="245" stroke={RED} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="210" cy="120" r="6" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      {/* 左盘：烧杯 + 液体；右盘：砝码 */}
      {([-1, 1] as const).map((side) => (
        <g key={side}>
          <path d={`M${endX(side)} ${endY(side)}V${panY(side)}`} stroke={INK} strokeWidth="2" />
          <rect x={endX(side) - 52} y={panY(side)} width="104" height="8" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
        </g>
      ))}
      <rect x={endX(-1) - 30} y={panY(-1) - (pv / VMAX) * 46} width="60" height={Math.max(0, (pv / VMAX) * 46 - 1)} fill={which === 'water' ? WATERC : OILC} />
      <path d={`M${endX(-1) - 34} ${panY(-1) - 56}h4v56h60v-56h4`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      {weights === 250
        ? <g><rect x={endX(1) - 34} y={panY(1) - 30} width="36" height="30" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /><text x={endX(1) - 16} y={panY(1) - 11} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">200</text><rect x={endX(1) + 8} y={panY(1) - 18} width="22" height="18" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /><text x={endX(1) + 19} y={panY(1) - 5} fontSize="10" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">50</text></g>
        : <g><rect x={endX(1) - 44} y={panY(1) - 30} width="36" height="30" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /><text x={endX(1) - 26} y={panY(1) - 11} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">200</text><rect x={endX(1) - 4} y={panY(1) - 24} width="28" height="24" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /><text x={endX(1) + 10} y={panY(1) - 8} fontSize="11" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">100</text><rect x={endX(1) + 28} y={panY(1) - 18} width="22" height="18" rx="3" fill="#C9CFDA" stroke={INK} strokeWidth="2.5" /><text x={endX(1) + 39} y={panY(1) - 5} fontSize="10" textAnchor="middle" fontWeight="700" fontFamily="var(--num)">50</text></g>}
      <text x="110" y="308" fontSize="13" textAnchor="middle" fontWeight="700">左盘：烧杯 {CUP} g + {which === 'water' ? '水' : '油'} {fmt(pm, 1)} g</text>
      <text x="310" y="308" fontSize="13" textAnchor="middle" fontWeight="700">右盘：砝码 {weights} g</text>
      <text x="210" y="332" fontSize="13" textAnchor="middle" fontWeight="700" fill={Math.abs(diff) <= 1 ? GREEN : RED}>
        {Math.abs(diff) <= 1 ? '指针指在中间：天平平衡 ✔' : `指针偏${diff > 0 ? `右：右盘重，还要再倒 ${fmt(diff, 1)} g` : `左：左盘重，倒多了 ${fmt(-diff, 1)} g`}`}
      </text>
      {/* 称量记录 */}
      <g transform="translate(420 14)">
        <rect width="386" height="200" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">称量记录</text>
        <text x="12" y="46" fontSize="12" fill="#6B6874">右盘砝码 {weights} g = 烧杯 {CUP} g + 液体 {weights - CUP} g</text>
        {['液体', '体积', '质量', '和目标相差'].map((h, i) => <text key={i} x={[12, 70, 150, 232][i]} y="70" fontSize="12" fill="#6B6874">{h}</text>)}
        <line x1="8" x2="378" y1="78" y2="78" stroke={INK} strokeOpacity="0.3" />
        {([['水', vw, mw, BLUE], ['油', vo, mo, ORANGE]] as const).map(([n, v, m, col], i) => (
          <g key={n} fontSize="13" fontFamily="var(--num)">
            <text x="12" y={100 + i * 28} fontFamily="inherit" fontWeight="700" fill={col}>{n}</text>
            <text x="70" y={100 + i * 28}>{v} mL</text>
            <text x="150" y={100 + i * 28}>{fmt(m, 1)} g</text>
            <text x="232" y={100 + i * 28} fontFamily="inherit" fill={m === 0 ? '#9A97A3' : Math.abs(m - (weights - CUP)) <= 1 ? GREEN : RED}>{m === 0 ? '还没倒' : Math.abs(m - (weights - CUP)) <= 1 ? '✔ 正好' : `${m > weights - CUP ? '多' : '少'} ${fmt(Math.abs(m - (weights - CUP)), 1)} g`}</text>
          </g>
        ))}
        <text x="12" y="160" fontSize="13" fontWeight="700" fill={equal ? GREEN : RED}>{equal ? `✔ 质量相等（相差 ${fmt(Math.abs(mw - mo), 1)} g）` : `✗ 质量不相等：水 ${fmt(mw, 1)} g，油 ${fmt(mo, 1)} g`}</text>
        <text x="12" y="183" fontSize="12" fill="#6B6874">油的密度 0.9 g/cm³ 比水小：相同体积的油质量更小。</text>
      </g>
      <g transform="translate(420 224)">
        <rect width="386" height="92" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">控制变量（比较吸热能力时必须相同）</text>
        <text x="12" y="48" fontSize="13">质量：{equal ? '✔ 相等' : '✗ 不相等'}　初温：✔ 都是 {T0} ℃</text>
        <text x="12" y="72" fontSize="13">加热器：✔ 两只规格相同，同一个开关控制</text>
      </g>
      <g transform="translate(14 346)">
        <rect width="392" height="100" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="24" fontSize="13" fontWeight="700">实验步骤</text>
        <text x="12" y="47" fontSize="13">① 用天平称出质量相等的水和油（先称水，再称油）</text>
        <text x="12" y="68" fontSize="13">② 装到加热架上，同时开始加热，每 {TICK} s 记录一次温度</text>
        <text x="12" y="89" fontSize="13">③ 画 T-t 图像，用两种方法比较水和油的吸热能力</text>
      </g>
    </svg>
  );
  // ---------- ② 加热：两只烧杯 + 电加热器 + 温度计 ----------
  const cup = (cx: number, name: string, v: number, m: number, T: number, rd: number, col: string) => {
    const lh = (v / VMAX) * 110; // 液面高度
    const tx = pos === 'wall' ? cx + 51 : cx;
    const by = pos === 'bottom' ? 377 : 384 - hOf(pos) * lh - 7;
    const top = 370 - rd * 2; // 液柱顶端：0 ℃ 在 y = 370，100 ℃ 在 y = 170
    const rod = cx - 34 + 16 * Math.sin(clock * 7);
    return (
      <g>
        <rect x={cx - 70} y="404" width="140" height="14" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="2.5" />
        <rect x={cx - 56} y="386" width="112" height="18" rx="3" fill={heating ? '#FFB199' : '#C9CFDA'} stroke={INK} strokeWidth="2.5" />
        <path d={zig(cx - 50, cx + 50, 395)} fill="none" stroke={heating ? RED : '#6B6874'} strokeWidth="2" />
        <rect x={cx - 58} y={384 - lh} width="116" height={lh} fill={hot(col, T)} />
        <path d={`M${cx - 60} 250V376q0 8 8 8h104q8 0 8-8V250`} fill="none" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        {[100, 200, 300].map((k) => <line key={k} x1={cx - 60} x2={cx - 48} y1={384 - (k / VMAX) * 110} y2={384 - (k / VMAX) * 110} stroke={INK} strokeWidth="1.5" />)}
        {stir && <line x1={rod} y1="210" x2={rod} y2="376" stroke="#7FA4FF" strokeWidth="4" strokeLinecap="round" />}
        <rect x={tx - 4} y="150" width="8" height={by - 150} rx="4" fill="#fff" stroke={INK} strokeWidth="2" />
        <rect x={tx - 1.5} y={top} width="3" height={by - top} fill={RED} />
        <circle cx={tx} cy={by} r="7" fill={RED} stroke={INK} strokeWidth="2" />
        {Array.from({ length: 11 }, (_, i) => <line key={i} x1={tx + 4} x2={tx + (i % 5 ? 8 : 11)} y1={370 - i * 20} y2={370 - i * 20} stroke={INK} strokeWidth="1.2" />)}
        <text x={cx} y="140" fontSize="13" textAnchor="middle" fontWeight="700" fill={col}>{name} {f1(rd)} ℃</text>
        <text x={cx} y="438" fontSize="12" textAnchor="middle" fill="#6B6874">{name} {fmt(m, 1)} g</text>
      </g>
    );
  };
  const zoom = (x: number, y: number, r: number, col: string, name: string) => (
    <g transform={`translate(${x} ${y})`}>
      <rect width="188" height="64" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="10" y="17" fontSize="12" fontWeight="700" fill={col}>{name}：放大读数（分度值 1 ℃）</text>
      <g clipPath="url(#heat-zoom)">
        <rect x="8" y="22" width="172" height="38" fill="#F4F1EA" />
        {Array.from({ length: 6 }, (_, i) => {
          const n = Math.floor(r) - 3 + i, x = 94 + (n - r) * 30;
          return (
            <g key={n}>
              <line x1={x} x2={x} y1="24" y2={n % 5 === 0 ? 40 : 33} stroke={INK} strokeWidth={n % 5 === 0 ? 1.8 : 1.1} />
              <text x={x} y="55" fontSize="12" textAnchor="middle" fontFamily="var(--num)" fontWeight="700">{n}</text>
            </g>
          );
        })}
      </g>
      <path d="M94 22v22" stroke={RED} strokeWidth="2.5" />
      <path d="M88 22h12l-6 8z" fill={RED} />
    </g>
  );
  /** T-t 图像：有效记录描点连线，无效记录画成空心灰点。 */
  const chart = (x: number, y: number, w: number, h: number, extra?: React.ReactNode) => {
    const X = (t: number) => x + 44 + (t / T_END) * (w - 62);
    const Y = (T: number) => y + h - 28 - ((T - 15) / 85) * (h - 66);
    const line = (key: 'tw' | 'to') => okRecs.map((r, i) => `${i ? 'L' : 'M'}${X(r.t).toFixed(1)} ${Y(r[key]).toFixed(1)}`).join('');
    return (
      <g>
        <rect x={x} y={y} width={w} height={h} rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x={x + 10} y={y + 17} fontSize="12" fontWeight="700">T-t 图像（T / ℃ 随 t / s 的变化）</text>
        {[20, 40, 60, 80, 100].map((v) => <g key={v}><line x1={X(0)} x2={X(T_END)} y1={Y(v)} y2={Y(v)} stroke={INK} strokeOpacity="0.1" /><text x={X(0) - 6} y={Y(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text></g>)}
        {[0, 60, 120, 180, 240].map((v) => <text key={v} x={X(v)} y={Y(15) + 15} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>)}
        <path d={`M${X(0)} ${y + 24}V${Y(15)}H${X(T_END)}`} fill="none" stroke={INK} strokeWidth="1.5" />
        {okRecs.length > 1 && <path d={line('tw')} fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinejoin="round" />}
        {okRecs.length > 1 && <path d={line('to')} fill="none" stroke={ORANGE} strokeWidth="2.5" strokeLinejoin="round" />}
        {okRecs.map((r, i) => <g key={i}><circle cx={X(r.t)} cy={Y(r.tw)} r="3.5" fill={BLUE} stroke={INK} strokeWidth="1.2" /><circle cx={X(r.t)} cy={Y(r.to)} r="3.5" fill={ORANGE} stroke={INK} strokeWidth="1.2" /></g>)}
        {log.filter((r) => !r.ok).map((r, i) => <g key={`bad${i}`} opacity="0.8"><circle cx={X(r.t)} cy={Y(r.tw)} r="3.5" fill="#fff" stroke="#9A97A3" strokeWidth="1.5" /><circle cx={X(r.t)} cy={Y(r.to)} r="3.5" fill="#fff" stroke="#9A97A3" strokeWidth="1.5" /></g>)}
        <g transform={`translate(${x + w - 110} ${y + 26})`} fontSize="12"><rect width="14" height="5" y="3" fill={BLUE} /><text x="20" y="10">水</text><rect x="48" width="14" height="5" y="3" fill={ORANGE} /><text x="68" y="10">油</text></g>
        {okRecs.length === 0 && <text x={x + w / 2} y={y + h / 2 + 10} fontSize="12" textAnchor="middle" fill="#6B6874">先记录初温，再加热、记录</text>}
        {extra}
      </g>
    );
  };
  const heatStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="用相同的电加热器给质量相等的水和食用油加热">
      <defs><clipPath id="heat-zoom"><rect x="8" y="22" width="172" height="38" /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      <text x="14" y="28" fontSize="13" fontWeight="700">两只烧杯 · 相同的电加热器 · 同一个开关</text>
      <text x="14" y="48" fontSize="12" fill={heating ? RED : '#6B6874'} fontWeight="700">{heating ? (running ? '● 加热中' : '● 加热器通电，秒表已暂停') : s.t === 0 ? '○ 还没开始' : '○ 已暂停'}{stir ? ' · 玻璃棒搅拌中' : ''}</text>
      {cup(120, '水', vw, mw, s.tw, rw, WATERC)}
      {cup(292, '油', vo, mo, s.to, ro, OILC)}
      <g transform="translate(14 64)">
        <rect width="190" height="44" rx="5" fill="#15141A" />
        <text x="12" y="19" fontSize="12" fill="#fff" opacity="0.75">电子秒表（每 {TICK} s 自动暂停）</text>
        <text x="12" y="37" fontSize="13" fill="#fff">t = <tspan fontFamily="var(--num)" fontSize="17" fontWeight="700" fill="#FFD43B">{Math.round(s.t)}</tspan> s</text>
      </g>
      {zoom(420, 14, rw, BLUE, '水')}
      {zoom(618, 14, ro, ORANGE, '油')}
      {chart(420, 86, 386, 208)}
      <g transform="translate(420 302)">
        <rect width="386" height="144" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="10" y="18" fontSize="12" fontWeight="700">实验记录（{log.length} 组，有效 {okRecs.length} 组）</text>
        {['t / s', '水 / ℃', '油 / ℃', '判定'].map((h, i) => <text key={i} x={[60, 130, 210, 290][i]} y="38" fontSize="12" textAnchor="middle" fill="#6B6874">{h}</text>)}
        <line x1="8" x2="378" y1="44" y2="44" stroke={INK} strokeOpacity="0.3" />
        {log.length === 0 && <text x="193" y="70" fontSize="12" textAnchor="middle" fill="#6B6874">点「记录」把当前示数记下来</text>}
        {log.slice(-5).map((r, i) => (
          <g key={r.t} fontSize="13" fontFamily="var(--num)" opacity={r.ok ? 1 : 0.65}>
            <text x="60" y={62 + i * 17} textAnchor="middle">{r.t}</text>
            <text x="130" y={62 + i * 17} textAnchor="middle">{f1(r.tw)}</text>
            <text x="210" y={62 + i * 17} textAnchor="middle">{f1(r.to)}</text>
            <text x="290" y={62 + i * 17} textAnchor="middle" fontFamily="inherit" fontWeight="700" fill={r.ok ? GREEN : RED}>{r.ok ? '有效' : '无效'}</text>
          </g>
        ))}
      </g>
    </svg>
  );

  // ---------- ③ 比较与计算 ----------
  const opt = (label: string, x: number, y: number, w: number, on: boolean, right: boolean | null, fn: () => void) => (
    <g className="handle" role="button" tabIndex={0} onClick={fn} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fn(); }}>
      <rect x={x} y={y} width={w} height="28" rx="4" fill={on ? (right ? '#C9F2DD' : '#FFD0CC') : '#fff'} stroke={INK} strokeWidth="2" />
      <text x={x + w / 2} y={y + 19} fontSize="13" textAnchor="middle" fontWeight="700">{label}</text>
    </g>
  );
  const cX = (t: number) => 14 + 44 + (t / T_END) * (500 - 62);
  const cY = (T: number) => 14 + 432 - 28 - ((T - 15) / 85) * (432 - 66);
  const mark = method === 'time' && atT && base && dTw !== null && dTo !== null ? (
    <g>
      <line x1={cX(tStar)} x2={cX(tStar)} y1={cY(15)} y2={cY(atT.to)} stroke={INK} strokeDasharray="5 4" strokeWidth="1.5" />
      <circle cx={cX(tStar)} cy={cY(atT.tw)} r="6" fill={BLUE} stroke={INK} strokeWidth="2" />
      <circle cx={cX(tStar)} cy={cY(atT.to)} r="6" fill={ORANGE} stroke={INK} strokeWidth="2" />
      <text x={cX(tStar) - 10} y={cY(atT.tw) + 5} fontSize="13" textAnchor="end" fontWeight="700" fill={BLUE}>水 +{f1(dTw)} ℃</text>
      <text x={cX(tStar) - 10} y={cY(atT.to) - 8} fontSize="13" textAnchor="end" fontWeight="700" fill={ORANGE}>油 +{f1(dTo)} ℃</text>
      <text x={cX(tStar)} y={cY(15) + 30} fontSize="12" textAnchor="middle" fill="#6B6874">t = {tStar} s</text>
    </g>
  ) : method === 'rise' && base && tw1 !== null && to1 !== null ? (
    <g>
      <line x1={cX(0)} x2={cX(T_END)} y1={cY(base.tw + dStar)} y2={cY(base.tw + dStar)} stroke={INK} strokeDasharray="5 4" strokeWidth="1.5" />
      <circle cx={cX(tw1)} cy={cY(base.tw + dStar)} r="6" fill={BLUE} stroke={INK} strokeWidth="2" />
      <circle cx={cX(to1)} cy={cY(base.to + dStar)} r="6" fill={ORANGE} stroke={INK} strokeWidth="2" />
      <text x={cX(tw1)} y={cY(base.tw + dStar) - 10} fontSize="13" textAnchor="middle" fontWeight="700" fill={BLUE}>水 {fmt(tw1, 0)} s</text>
      <text x={cX(to1) - 10} y={cY(base.to + dStar) - 9} fontSize="13" textAnchor="end" fontWeight="700" fill={ORANGE}>油 {fmt(to1, 0)} s</text>
      <text x={cX(T_END) - 4} y={cY(base.tw + dStar) - 8} fontSize="12" textAnchor="end" fill="#6B6874">都升高 {dStar} ℃</text>
    </g>
  ) : null;
  const RX = 526, RW = 280;
  const compareStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="比较水和食用油的吸热能力">
      <rect width={W} height={H} fill="#FFFDF8" />
      {chart(14, 14, 500, 432, mark)}
      <g transform={`translate(${RX} 14)`}>
        <rect width={RW} height="78" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="12" y="22" fontSize="13" fontWeight="700">先找一找：哪条线更陡？</text>
        <text x="12" y="42" fontSize="12" fill="#6B6874">加热相同时间，谁升温快？</text>
        {opt('水', 12, 46, 80, false, null, () => answerFast('water'))}
        {opt('油', 104, 46, 80, false, null, () => answerFast('oil'))}
      </g>
      <g transform={`translate(${RX} 100)`}>
        <rect width={RW} height="170" rx="5" fill="#fff" stroke={INK} strokeWidth={method === 'time' ? 4 : 2.5} />
        <text x="12" y="22" fontSize="13" fontWeight="700">方法① 加热相同时间，比升高的温度</text>
        <text x="12" y="42" fontSize="12" fill="#6B6874">t = {tStar} s：升高的温度多的是</text>
        {opt('水', 12, 50, 80, ans.more === 'water', rightMore ? rightMore === 'water' : null, () => pickAns('more', 'water'))}
        {opt('油', 104, 50, 80, ans.more === 'oil', rightMore ? rightMore === 'oil' : null, () => pickAns('more', 'oil'))}
        <text x="12" y="98" fontSize="12" fill="#6B6874">两杯吸收的热量</text>
        {opt('水多', 12, 106, 76, ans.heat === 'water', ans.heat ? false : null, () => pickAns('heat', 'water'))}
        {opt('油多', 96, 106, 76, ans.heat === 'oil', ans.heat ? false : null, () => pickAns('heat', 'oil'))}
        {opt('一样多', 180, 106, 88, ans.heat === 'same', ans.heat ? ans.heat === 'same' : null, () => pickAns('heat', 'same'))}
        <text x="12" y="156" fontSize="12" fontWeight="700" fill={GREEN}>每杯吸热 Q = 70 W × {tStar} s = {sci(P_HEAT * tStar)} J</text>
      </g>
      <g transform={`translate(${RX} 278)`}>
        <rect width={RW} height="168" rx="5" fill="#fff" stroke={INK} strokeWidth={method === 'rise' ? 4 : 2.5} />
        <text x="12" y="22" fontSize="13" fontWeight="700">方法② 升高相同温度，比加热时间</text>
        <text x="12" y="42" fontSize="12" fill="#6B6874">都升高 {dStar} ℃，加热时间长的是</text>
        {opt('水', 12, 50, 80, ans.longer === 'water', rightLonger ? rightLonger === 'water' : null, () => pickAns('longer', 'water'))}
        {opt('油', 104, 50, 80, ans.longer === 'oil', rightLonger ? rightLonger === 'oil' : null, () => pickAns('longer', 'oil'))}
        <text x="12" y="100" fontSize="12" fill="#6B6874">加热时间越长，吸收的热量越多。</text>
        <text x="12" y="122" fontSize="12" fontWeight="700" fill={GREEN}>结论：{rightLonger ? `${rightLonger === 'water' ? '水' : '油'}的吸热能力强（比热容大）` : '先回「② 加热」记录到两杯都升高这么多'}</text>
        <text x="12" y="148" fontSize="12" fill="#6B6874">c水 = 4.2×10³，c油 ≈ 2.1×10³ J/(kg·℃)</text>
      </g>
    </svg>
  );

  // ---------- ④ 应用：沿海和内陆的昼夜温差 ----------
  const ang = ((hour - 6) / 12) * Math.PI;
  const day = Math.sin(ang) > 0;
  const sunX = 410 - 300 * Math.cos(ang), sunY = 190 - 130 * Math.sin(ang);
  const aX = (h: number) => 14 + 44 + (h / 24) * (792 - 62);
  const aY = (T: number) => 236 + 170 - 28 - (T / 40) * (170 - 50);
  const curveOf = (f: (h: number) => number) => Array.from({ length: 49 }, (_, i) => `${i ? 'L' : 'M'}${aX(i / 2).toFixed(1)} ${aY(f(i / 2)).toFixed(1)}`).join('');
  const choose = (v: string) => {
    setPick(v);
    if (v === 'water') { sfx.success(); say('对！水的比热容大：吸收或放出相同的热量，水的温度变化小。所以海水白天升温少、夜里降温也少，沿海地区的昼夜温差比内陆小。', 'wow'); }
    else { sfx.fail(); say('再想想：沙石和海水在同样的日照下吸收的热量差不多，谁的温度变化小？', 'oops'); }
  };
  const applyStage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="沙石和海水在一天里的温度变化">
      <rect width={W} height={H} fill="#FFFDF8" />
      <rect x="14" y="14" width="792" height="176" fill={day ? '#DDF0FF' : '#1F2A44'} />
      {day ? <circle cx={sunX} cy={sunY} r="22" fill="#FFD43B" stroke={INK} strokeWidth="2.5" /> : <circle cx={820 - sunX} cy={190 + Math.abs(sunY - 190)} r="16" fill="#F4F1EA" stroke={INK} strokeWidth="2" />}
      <rect x="14" y="190" width="396" height="60" fill="#F2D08A" stroke={INK} strokeWidth="2.5" />
      <rect x="410" y="190" width="396" height="60" fill="#7CC4F2" stroke={INK} strokeWidth="2.5" />
      <text x="212" y="216" fontSize="13" textAnchor="middle" fontWeight="700">内陆 · 沙石</text>
      <text x="212" y="240" fontSize="18" textAnchor="middle" fontWeight="700" fontFamily="var(--num)" fill={RED}>{f1(tSand)} ℃</text>
      <text x="608" y="216" fontSize="13" textAnchor="middle" fontWeight="700">沿海 · 海水</text>
      <text x="608" y="240" fontSize="18" textAnchor="middle" fontWeight="700" fontFamily="var(--num)" fill={BLUE}>{f1(tSea)} ℃</text>
      <text x="786" y="36" fontSize="13" textAnchor="end" fontWeight="700" fill={day ? INK : '#fff'}>{String(Math.floor(hour)).padStart(2, '0')}:{hour % 1 >= 0.5 ? '30' : '00'}　{day ? '白天' : '夜晚'}</text>
      <g>
        <rect x="14" y="236" width="792" height="170" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
        <text x="24" y="253" fontSize="12" fontWeight="700">一天里的温度（示意）</text>
        {[0, 10, 20, 30, 40].map((v) => <g key={v}><line x1={aX(0)} x2={aX(24)} y1={aY(v)} y2={aY(v)} stroke={INK} strokeOpacity="0.1" /><text x={aX(0) - 6} y={aY(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{v}</text></g>)}
        {[0, 6, 12, 18, 24].map((v) => <text key={v} x={aX(v)} y={aY(0) + 15} fontSize="11" textAnchor="middle" fill="#6B6874">{v} 时</text>)}
        <path d={`M${aX(0)} ${260}V${aY(0)}H${aX(24)}`} fill="none" stroke={INK} strokeWidth="1.5" />
        <path d={curveOf((h) => 22 + 15 * Math.sin((2 * Math.PI * (h - 9)) / 24))} fill="none" stroke={ORANGE} strokeWidth="3" strokeLinejoin="round" />
        <path d={curveOf((h) => 22 + 3.3 * Math.sin((2 * Math.PI * (h - 9)) / 24))} fill="none" stroke={BLUE} strokeWidth="3" strokeLinejoin="round" />
        <line x1={aX(hour)} x2={aX(hour)} y1={260} y2={aY(0)} stroke={INK} strokeDasharray="4 4" strokeWidth="1.5" />
        <text x={aX(24) - 4} y={aY(37) - 6} fontSize="12" textAnchor="end" fontWeight="700" fill={ORANGE}>沙石：温差约 30 ℃</text>
        <text x={aX(24) - 4} y={aY(25.3) - 8} fontSize="12" textAnchor="end" fontWeight="700" fill={BLUE}>海水：温差约 7 ℃</text>
      </g>
      <text x="14" y="434" fontSize="13" fontWeight="700">为什么沿海的昼夜温差小？</text>
      {opt('水的比热容大', 180, 416, 150, pick === 'water', pick ? pick === 'water' : null, () => choose('water'))}
      {opt('沙石比热容大', 342, 416, 150, pick === 'sand', pick ? false : null, () => choose('sand'))}
      {opt('海水蒸发吸热', 504, 416, 150, pick === 'evap', pick ? false : null, () => choose('evap'))}
    </svg>
  );

  const stage = step === 'weigh' ? weighStage : step === 'heat' ? heatStage : step === 'compare' ? compareStage : applyStage;
  const guide: { text: React.ReactNode; mood: Mood } =
    step === 'weigh'
      ? { text: <>第一步，<b>称量</b>：用托盘天平称出质量相等的水和油。先在左盘放盛水的烧杯，调砝码和倒入的体积，直到指针指在中间；再换成盛油的烧杯称一次。质量相等才算控制变量。</>, mood: 'happy' }
      : step === 'heat'
        ? { text: <>两个烧杯已装到加热架上，初温都是 {T0} ℃，加热器规格相同。点「同时开始加热」，加热时用玻璃棒<b>搅拌</b>；秒表每 {TICK} s 自动暂停，这时读数、点「记录」，再点「继续」。</>, mood: 'happy' }
        : step === 'compare'
          ? { text: enough ? <>数据够了。看左边的 T-t 图像：<b>哪条线更陡？</b>再用两种方法各比较一次——加热相同时间比升温，升高相同温度比时间。</> : <>数据还不够：要有 t = 0 的初温、至少 5 组有效数据，并且最后一组不早于 120 s。先回「② 加热」继续记录。</>, mood: enough ? 'happy' : 'think' }
          : { text: <>同样的日照，<b>沙石和海水的温度变化一样吗？</b>拖动时间或点「播放」，看一天里两者的温度，再回答下面的问题。</>, mood: 'happy' };
  const talk = note ?? guide;

  return (
    <ItemShell
      id="heat"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={step} onChange={go} options={[['weigh', '① 称量'], ['heat', '② 加热'], ['compare', '③ 比较与计算'], ['apply', '④ 应用']]} />
          {step === 'weigh' && !loaded && (
            <>
              <Seg value={which} onChange={(v) => { sfx.tap(); setWhich(v); }} options={[['water', '称水'], ['oil', '称油']]} />
              <Slider label={`倒入${which === 'water' ? '水' : '油'}的体积`} value={which === 'water' ? vw : vo} min={0} max={VMAX} step={1} unit="mL"
                onChange={(v) => (which === 'water' ? setVw(v) : setVo(v))} color={which === 'water' ? 'var(--cobalt)' : 'var(--orange)'} />
              <Slider label="右盘砝码" value={weights} min={200} max={350} step={50} unit="g" onChange={setWeights} />
              <button type="button" className="btn sm sun" onClick={load}>装到加热架上</button>
            </>
          )}
          {step === 'heat' && (
            <>
              {!running && s.t < T_END && <button type="button" className="btn sm sun" onClick={startHeat}>{s.t === 0 ? '同时开始加热' : '继续'}</button>}
              {running && <button type="button" className="btn sm" onClick={() => setRunning(false)}>暂停</button>}
              <button type="button" className="btn sm" onClick={record}>记录</button>
              <button type="button" className={`btn sm ${stir ? 'is-on' : ''}`} onClick={() => { sfx.tap(); setStir(!stir); }}>{stir ? '停止搅拌' : '搅拌'}</button>
              <Seg value={pos} onChange={setPos} options={[['mid', '温度计悬在液体中'], ['bottom', '碰杯底'], ['wall', '碰杯壁']]} />
            </>
          )}
          {step === 'compare' && (
            <>
              <Seg value={method} onChange={setMethod} options={[['time', '方法① 相同时间比升温'], ['rise', '方法② 相同升温比时间']]} />
              {method === 'time'
                ? <Slider label="加热时间 t" value={tStar} min={60} max={T_END} step={30} unit="s" onChange={setTStar} color="var(--cobalt)" />
                : <Slider label="升高的温度 ΔT" value={dStar} min={5} max={20} step={1} unit="℃" onChange={setDStar} color="var(--orange)" />}
            </>
          )}
          {step === 'apply' && (
            <>
              <Slider label="一天里的时刻" value={hour} min={0} max={23.5} step={0.5} unit="时" format={(v) => `${String(Math.floor(v)).padStart(2, '0')}:${v % 1 ? '30' : '00'}`} onChange={(v) => { setPlay(false); setHour(v); }} color="var(--orange)" />
              <button type="button" className="btn sm" onClick={() => setPlay(!play)}>{play ? '暂停' : '播放一天'}</button>
            </>
          )}
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); reset(); }}>重新实验</button>
        </>
      }
      readout={
        <Readout items={[
          ['加热时间 t', `${Math.round(s.t)} s`],
          ['水的读数', `${f1(rw)} ℃`],
          ['油的读数', `${f1(ro)} ℃`],
          ['质量', `水 ${fmt(mw, 0)} g · 油 ${fmt(mo, 0)} g`],
        ]} />
      }
      side={
        <Problem
          q="质量都是 200 g 的水和食用油，用相同的加热器加热 2 min，水温从 20 ℃ 升到 30 ℃，油从 20 ℃ 升到 40 ℃，不计热损失。（1）水吸收的热量是多少 J？（2）食用油的比热容是多少 J/(kg·℃)？"
          fields={[{ label: '（1）Q水', answer: 8400, unit: 'J' }, { label: '（2）c油', answer: 2100, unit: 'J/(kg·℃)' }]}
          hint="（1）Q = c水·m·Δt。（2）加热时间相同，油吸收的热量和水一样多：c油 = Q / (m·Δt油)。"
          solution={<p>（1）Q = 4.2×10³ × 0.2 kg × 10 ℃ = 8400 J。（2）相同的加热器加热相同的时间，油吸收的热量也是 8400 J：c油 = 8400 ÷ (0.2 kg × 20 ℃) = 2100 J/(kg·℃)，约为水的一半。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
