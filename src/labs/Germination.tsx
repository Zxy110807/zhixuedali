import { useRef, useState, type ReactNode } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';

const W = 820, H = 460;
const INK = '#15141A', BLUE = '#2F5BEA', ORANGE = '#FF5B24', GREEN = '#17A673', VIOLET = '#7B5CFF', YELLOW = '#FFD43B', RED = '#E2392B', MUTED = '#6B6874';
const N_SEED = 10, DAYS = 7; // 每瓶 10 粒种子（不是 1 粒，避免偶然性），实验 7 天
const NAMES = ['甲', '乙', '丙', '丁'];
const COL = [BLUE, ORANGE, VIOLET, GREEN];
const CX = [128, 244, 360, 476], ROW = { warm: 200, cold: 396 }; // 四个瓶子的横坐标；实验台、冰箱里的瓶底高度
const DAY_X = (d: number) => 56 + (d * 404) / DAYS; // 时间轴
const SPEED = { slow: 0.4, fast: 1.6 }; // 每秒走多少天

type Water = 'dry' | 'moist' | 'flood';
type Temp = 'warm' | 'cold';
type Light = 'on' | 'off';
type SeedT = 'ok' | 'bitten' | 'boiled' | 'dormant';
type Bottle = { water: Water; temp: Temp; light: Light; seed: SeedT };
const SUITABLE: Bottle = { water: 'moist', temp: 'warm', light: 'on', seed: 'ok' };
const WATER_NAME: Record<Water, string> = { dry: '不加水', moist: '适量水', flood: '淹没' };
const TEMP_NAME: Record<Temp, string> = { warm: '25 ℃', cold: '4 ℃' };
const LIGHT_NAME: Record<Light, string> = { on: '见光', off: '遮光' };
const SEED_NAME: Record<SeedT, string> = { ok: '正常', bitten: '虫咬', boiled: '煮熟', dormant: '休眠' };
const VAR_NAME = { water: '水分', temp: '温度', light: '光照', seed: '种子' } as const;
type Var = keyof typeof VAR_NAME;

/** 正常种子在适宜条件下第 2～4.5 天陆续萌发；每瓶有 1 粒胚不完整，不能萌发（所以发芽率是 90% 而不是 100%）。 */
function seedTimes(b: number): number[] {
  return Array.from({ length: N_SEED }, (_, i) => (i === (b * 3 + 1) % N_SEED ? Infinity : 1.8 + 0.27 * i + 0.1 * ((b + i) % 3)));
}
const isViable = (b: Bottle) => b.seed === 'ok' && b.water === 'moist' && b.temp === 'warm';
const germCount = (b: Bottle, i: number, t: number) => (isViable(b) ? seedTimes(i).filter((x) => x <= t).length : 0);

type SeedSt = { tau: number; swell: number; rot: number; dark: boolean };
/** 一粒种子的状态：tau 是胚根突破种皮后经过的天数（没萌发为负）；swell 是吸水膨胀倍数；rot 是发霉程度。 */
function seedState(b: Bottle, t: number, t0: number): SeedSt {
  const viable = isViable(b);
  const swell = b.seed === 'boiled' ? 1.28 : b.water === 'dry' ? 1 : 1 + 0.28 * (1 - Math.exp(-t / (b.temp === 'cold' ? 2 : 0.8)));
  const rot = !viable && b.water !== 'dry' && b.seed !== 'dormant' ? clamp((t - 4.5) / 2, 0, 1) : 0;
  return { tau: viable ? t - t0 : -1, swell, rot, dark: b.light === 'off' };
}
/** 放大镜里显示的阶段名（不超过 8 个字）。 */
function stageName(b: Bottle, st: SeedSt, t: number): string {
  if (st.tau >= 0) return st.tau < 0.7 ? '胚根突破种皮' : st.tau < 1.8 ? '胚轴伸长' : st.tau < 3.2 ? '胚芽出土' : '长出真叶';
  if (st.rot > 0) return '种子发霉，不萌发';
  if (b.water === 'dry') return '缺水，种子不吸水';
  if (b.water === 'flood') return '胀大，但缺空气';
  if (b.temp === 'cold') return '低温，不萌发';
  if (b.seed === 'bitten') return '胚被咬坏，不萌发';
  if (b.seed === 'boiled') return '胚已死亡，不萌发';
  if (b.seed === 'dormant') return '还在休眠期';
  return t < 1 ? '种子吸水膨胀' : '种子胀大，未萌发';
}

/* ---------------- 对照原则：每组和对照组之间只能有一个变量不同 ---------------- */
type Role = 'control' | 'single' | 'multi' | 'same' | 'none';
type Row = { i: number; role: Role; vars: Var[]; to: string };
type Design = { ci: number; rows: Row[]; groups: { dry: boolean; flood: boolean; cold: boolean }; ok: boolean; nSingle: number };
function checkDesign(bs: Bottle[]): Design {
  const ci = bs.findIndex((b) => b.seed === 'ok' && b.water === 'moist' && b.temp === 'warm'); // 对照组：第一瓶条件适宜的
  const rows: Row[] = bs.map((b, i) => {
    if (ci < 0) return { i, role: 'none', vars: [], to: '' };
    if (i === ci) return { i, role: 'control', vars: [], to: '' };
    const vars: Var[] = [];
    if (b.water !== bs[ci].water) vars.push('water');
    if (b.temp !== bs[ci].temp) vars.push('temp');
    if (b.light !== bs[ci].light) vars.push('light');
    if (b.seed !== bs[ci].seed) vars.push('seed');
    const v = vars[0];
    const to = v === 'water' ? WATER_NAME[b.water] : v === 'temp' ? TEMP_NAME[b.temp] : v === 'light' ? LIGHT_NAME[b.light] : v === 'seed' ? SEED_NAME[b.seed] : '';
    return { i, role: vars.length === 0 ? 'same' : vars.length === 1 ? 'single' : 'multi', vars, to };
  });
  const single = (v: Var, f: (b: Bottle) => boolean) => rows.some((r) => r.role === 'single' && r.vars[0] === v && f(bs[r.i]));
  const groups = { dry: single('water', (b) => b.water === 'dry'), flood: single('water', (b) => b.water === 'flood'), cold: single('temp', (b) => b.temp === 'cold') };
  return { ci, rows, groups, ok: ci >= 0 && groups.dry && groups.flood && groups.cold, nSingle: rows.filter((r) => r.role === 'single').length };
}
/** 这次设置哪里不符合单一变量原则。 */
function problems(d: Design): string {
  if (d.ci < 0) return '还没有对照组（要有一瓶：正常种子、适量水、25 ℃）';
  const out: string[] = [];
  const miss = [!d.groups.dry && '缺水', !d.groups.flood && '缺空气', !d.groups.cold && '低温'].filter(Boolean);
  if (miss.length) out.push(`还缺「${miss.join('」「')}」这三组里的${miss.join('、')}`);
  const multi = d.rows.filter((r) => r.role === 'multi').map((r) => NAMES[r.i]);
  if (multi.length) out.push(`${multi.join('、')} 瓶和对照组之间同时改了两个以上的条件，无法判断是哪个因素造成的`);
  return out.join('；');
}

/* ---------------- 画种子：瓶子里的小图和放大镜里的大图 ---------------- */
const SEED_POS = Array.from({ length: N_SEED }, (_, i) => ({ x: (Math.floor(i / 2) - 2) * 14 + (i % 2 ? 7 : -7), y: i % 2 ? -31 : -25.5, back: i % 2 === 1 }));
const STEM = '#EEF4D2', ROOT = '#FFFDF5';

function SeedSmall({ x, y, st, kind, back }: { x: number; y: number; st: SeedSt; kind: SeedT; back: boolean }) {
  const sw = st.swell * (back ? 0.92 : 1);
  const coat = kind === 'boiled' ? '#9A8C7C' : '#C98B5A';
  const root = 2 + 7 * (1 - Math.exp(-Math.max(0, st.tau) / 1.5));
  const h = 3 + 17 * (1 - Math.exp(-Math.max(0, st.tau - 0.7) / 1.6));
  const leaf = 2 + 6 * clamp((st.tau - 1.8) / 1.4, 0, 1);
  const green = st.dark ? '#E3C84F' : '#3FA34D', cot = st.dark ? '#F1E08A' : '#D9E8A0';
  const body = (
    <>
      <ellipse rx={5.4 * sw} ry={3.5 * sw} fill={coat} stroke={INK} strokeWidth="1.2" />
      {kind === 'bitten' && <circle cx={-2.6 * sw} cy={-0.8} r="1.5" fill="#3A3843" />}
      {st.rot > 0 && <g opacity={st.rot} fill="#9BC08F"><circle cx="-3" cy="-1.5" r="1.3" /><circle cx="1.5" cy="1" r="1.1" /><circle cx="3.5" cy="-1.8" r="1" /></g>}
    </>
  );
  if (st.tau < 0) return <g transform={`translate(${x} ${y})`}>{body}</g>;
  const rp = `M3 0Q7 1 5 ${1 + root}`, sp = `M3 0Q5.5 ${-h / 2} 3 ${-h}`;
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d={rp} fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
      <path d={rp} fill="none" stroke={ROOT} strokeWidth="1.7" strokeLinecap="round" />
      {st.tau < 0.7 ? body : (
        <>
          <path d={sp} fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
          <path d={sp} fill="none" stroke={STEM} strokeWidth="1.7" strokeLinecap="round" />
          {st.tau < 1.8 ? <g transform={`translate(3 ${-h - 1.5})`}>{body}<path d={`M${-3 * sw} 0h${6 * sw}`} stroke="#E6EFB5" strokeWidth="1.3" /></g> : (
            <g transform={`translate(3 ${-h})`}>
              <ellipse rx="1.5" ry={leaf / 2} transform={`rotate(-28) translate(0 ${-1 - leaf / 2})`} fill={green} stroke={INK} strokeWidth="0.7" />
              <ellipse rx="1.5" ry={leaf / 2} transform={`rotate(28) translate(0 ${-1 - leaf / 2})`} fill={green} stroke={INK} strokeWidth="0.7" />
              <ellipse cx="-2.8" cy="-0.5" rx="3.2" ry="2.1" transform="rotate(-20)" fill={cot} stroke={INK} strokeWidth="0.9" />
              <ellipse cx="2.8" cy="-0.5" rx="3.2" ry="2.1" transform="rotate(20)" fill={cot} stroke={INK} strokeWidth="0.9" />
            </g>
          )}
        </>
      )}
    </g>
  );
}

/** 放大镜里要标注的部分和它们的位置（局部坐标：原点在种子原来的位置）。 */
function seedParts(st: SeedSt): { name: string; x: number; y: number }[] {
  const sw = st.swell, lifted = st.tau >= 0.7;
  const h = 10 + 50 * (1 - Math.exp(-Math.max(0, st.tau - 0.7) / 1.6));
  const root = 5 + 25 * (1 - Math.exp(-Math.max(0, st.tau) / 1.5));
  const leaf = 6 + 22 * clamp((st.tau - 1.8) / 1.4, 0, 1);
  const parts = [{ name: '种皮', x: -13 * sw, y: (lifted ? -h - 1 : 0) - 7 * sw }];
  if (!lifted) parts.push({ name: '子叶', x: 0, y: 0 });
  if (st.tau >= 0) parts.push({ name: '胚根', x: 15, y: 2 + root * 0.85 });
  if (lifted) parts.push({ name: '胚轴', x: 12, y: -h / 2 }, { name: '子叶', x: 18, y: -h - 4 });
  if (st.tau >= 1.8) parts.push({ name: '胚芽', x: 11, y: -h - 3 - leaf * 0.6 });
  return parts;
}

/** 放大镜里的一粒种子（局部坐标：原点在种子原来的位置）。 */
function SeedBig({ st, kind }: { st: SeedSt; kind: SeedT }) {
  const sw = st.swell, coat = kind === 'boiled' ? '#9A8C7C' : '#C98B5A';
  const root = 5 + 25 * (1 - Math.exp(-Math.max(0, st.tau) / 1.5));
  const h = 10 + 50 * (1 - Math.exp(-Math.max(0, st.tau - 0.7) / 1.6));
  const leaf = 6 + 22 * clamp((st.tau - 1.8) / 1.4, 0, 1);
  const green = st.dark ? '#E3C84F' : '#3FA34D', cot = st.dark ? '#F1E08A' : '#D9E8A0';
  const lifted = st.tau >= 0.7;
  const parts = seedParts(st);
  const body = (
    <>
      <ellipse rx={18 * sw} ry={11.5 * sw} fill={coat} stroke={INK} strokeWidth="2.5" />
      <ellipse cx={11 * sw} cy={4 * sw} rx="3" ry="1.8" fill="#F4E3C8" stroke={INK} strokeWidth="1" />
      {kind === 'bitten' && <path d={`M${-9 * sw} ${-9 * sw}q5 4 3 9q-5 1 -7 -4z`} fill="#3A3843" stroke={INK} strokeWidth="1.2" />}
      {st.rot > 0 && <g opacity={st.rot} fill="#9BC08F" stroke={INK} strokeWidth="0.8"><circle cx="-8" cy="-4" r="3.6" /><circle cx="3" cy="4" r="3" /><circle cx="9" cy="-5" r="2.6" /></g>}
    </>
  );
  const rp = `M10 2Q24 6 14 ${2 + root}`, sp = `M10 -1Q14 ${-h / 2} 11 ${-h}`;
  return (
    <g>
      {st.tau >= 0 && (
        <>
          <path d={rp} fill="none" stroke={INK} strokeWidth="7" strokeLinecap="round" />
          <path d={rp} fill="none" stroke={ROOT} strokeWidth="4.2" strokeLinecap="round" />
          {st.tau > 1 && [0.3, 0.5, 0.7].map((u) => {
            const px = (1 - u) ** 2 * 10 + 2 * u * (1 - u) * 24 + u * u * 14, py = (1 - u) ** 2 * 2 + 2 * u * (1 - u) * 6 + u * u * (2 + root);
            return <path key={u} d={`M${px - 7} ${py - 1}l14 2`} stroke={INK} strokeWidth="1.1" opacity={clamp(st.tau - 1, 0, 1)} />;
          })}
        </>
      )}
      {lifted && (
        <>
          <path d={sp} fill="none" stroke={INK} strokeWidth="7" strokeLinecap="round" />
          <path d={sp} fill="none" stroke={STEM} strokeWidth="4.2" strokeLinecap="round" />
        </>
      )}
      {!lifted && body}
      {lifted && st.tau < 1.8 && <g transform="translate(11 -1)"><g transform="translate(0 -h)">{body}</g><ellipse cx="0" cy={-h} rx={9 * sw} ry={4.5 * sw} fill="#E6EFB5" stroke={INK} strokeWidth="1.2" /></g>}
      {st.tau >= 1.8 && (
        <g transform={`translate(11 ${-h})`}>
          <ellipse rx="4.2" ry={leaf / 2} transform={`rotate(-30) translate(0 ${-3 - leaf / 2})`} fill={green} stroke={INK} strokeWidth="1.6" />
          <ellipse rx="4.2" ry={leaf / 2} transform={`rotate(30) translate(0 ${-3 - leaf / 2})`} fill={green} stroke={INK} strokeWidth="1.6" />
          <ellipse cx="-7" cy="-3" rx="11" ry="7" transform="rotate(-22)" fill={cot} stroke={INK} strokeWidth="2" />
          <ellipse cx="7" cy="-3" rx="11" ry="7" transform="rotate(22)" fill={cot} stroke={INK} strokeWidth="2" />
        </g>
      )}
      {parts.map((p) => <circle key={p.name} cx={p.x} cy={p.y} r="2.2" fill="#fff" stroke={INK} strokeWidth="1.2" />)}
      <desc>{parts.map((p) => p.name).join('、')}</desc>
    </g>
  );
}

/** 一个瓶子：水位、土壤、10 粒种子和幼苗。 */
function BottleView({ b, t, idx, picked, onPick }: { b: Bottle; t: number; idx: number; picked: boolean; onPick: (i: number) => void }) {
  const times = seedTimes(idx), n = germCount(b, idx, t);
  const soil = b.water === 'dry' ? '#C9A77A' : '#7A4A2B';
  const glass = 'M-30 -112V-104L-40 -96V-6Q-40 0 -34 0H34Q40 0 40 -6V-96L30 -104V-112Z';
  return (
    <g transform={`translate(${CX[idx]} ${ROW[b.temp]})`} role="button" aria-label={`${NAMES[idx]}瓶`} onClick={() => onPick(idx)} style={{ cursor: 'pointer' }}>
      <circle cx="-28" cy="-136" r="11" fill={COL[idx]} stroke={INK} strokeWidth="2.5" />
      <text x="-28" y="-131.5" fontSize="13" fontWeight="900" fill="#fff" textAnchor="middle">{NAMES[idx]}</text>
      <text x="-11" y="-131" fontSize="13" fontWeight="700" fontFamily="var(--num)">{n}/10</text>
      <text x="0" y="15" fontSize="11" textAnchor="middle" fill={MUTED}>{WATER_NAME[b.water]} · {TEMP_NAME[b.temp]} · {LIGHT_NAME[b.light]}</text>
      <path d={glass} fill="#F4FBFF" fillOpacity="0.75" />
      <rect x="-38.5" y="-22" width="77" height="20.5" fill={soil} />
      {b.water === 'flood' && <rect x="-38.5" y="-74" width="77" height="72" fill="#7CC4F0" fillOpacity="0.4" />}
      {SEED_POS.map((p, i) => (p.back ? <SeedSmall key={i} x={p.x} y={p.y} st={seedState(b, t, times[i])} kind={b.seed} back /> : null))}
      {SEED_POS.map((p, i) => (!p.back ? <SeedSmall key={i} x={p.x} y={p.y} st={seedState(b, t, times[i])} kind={b.seed} back={false} /> : null))}
      {b.water === 'flood' && <line x1="-38.5" x2="38.5" y1="-74" y2="-74" stroke="#2F8FD8" strokeWidth="2" />}
      <path d={glass} fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M-33 -90V-40" stroke="#fff" strokeOpacity="0.7" strokeWidth="3" strokeLinecap="round" />
      <rect x="-33" y="-121" width="66" height="10" rx="3" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      {b.light === 'off' && <path d="M-40 -96V-6Q-40 0 -34 0H34Q40 0 40 -6V-96Z" fill="#15141A" fillOpacity="0.55" />}
      {b.seed !== 'ok' && <g><rect x="-38" y="-99" width="32" height="16" rx="3" fill={YELLOW} stroke={INK} strokeWidth="1.5" /><text x="-22" y="-87" fontSize="11" fontWeight="700" textAnchor="middle">{SEED_NAME[b.seed]}</text></g>}
      {b.light === 'off' && <g><rect x="6" y="-99" width="32" height="16" rx="3" fill={INK} /><text x="22" y="-87" fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">遮光</text></g>}
      {picked && <rect x="-46" y="-127" width="92" height="133" rx="8" fill="none" stroke={BLUE} strokeWidth="2.5" strokeDasharray="6 4" />}
    </g>
  );
}

export default function Germination() {
  const time = useRef(0);
  const [, force] = useState(0);
  const [bs, setBs] = useState<Bottle[]>(() => NAMES.map(() => ({ ...SUITABLE })));
  const [sel, setSel] = useState(0);
  const [fast, setFast] = useState(false);
  const [running, setRunning] = useState(false);
  const [valid, setValid] = useState(false); // 开始实验时是否符合单一变量原则
  const runTo = useRef<number | null>(null); // 「下一天」要走到哪一天
  const bsRef = useRef(bs);
  bsRef.current = bs;
  const validRef = useRef(valid);
  validRef.current = valid;
  const { tasks, complete } = useTasks('germination', [
    '设置三组只改变一个变量的对照：缺水、淹没（缺空气）、低温',
    '把实验进行到第 7 天，比较各瓶的萌发情况',
    '换成胚被虫咬坏或煮熟的种子，看条件适宜时能否萌发',
    '算出练一练里的答案',
  ]);

  const t = time.current;
  const started = t > 0 || running;
  const day = Math.min(DAYS, Math.floor(t + 1e-9));

  useRaf(running, (dt) => {
    const prev = time.current, cur = bsRef.current;
    const next = Math.min(DAYS, prev + dt * (runTo.current !== null || fast ? SPEED.fast : SPEED.slow));
    const count = (x: number) => cur.reduce((a, b, i) => a + germCount(b, i, x), 0);
    if (count(next) > count(prev)) sfx.drip(); // 有种子萌发
    if (Math.floor(next + 1e-9) > Math.floor(prev + 1e-9) && next < DAYS) sfx.tick(0.7);
    let stop = false;
    if (runTo.current !== null && next >= runTo.current) { time.current = runTo.current; runTo.current = null; stop = true; } else time.current = next;
    if (time.current >= DAYS && prev < DAYS) {
      stop = true;
      sfx.ding();
      if (validRef.current) complete(1);
      if (cur.some((b) => (b.seed === 'bitten' || b.seed === 'boiled') && b.water === 'moist' && b.temp === 'warm')) complete(2);
    }
    if (stop) setRunning(false);
    force((k) => k + 1);
  });

  /** 第一次开始时检查对照设计；设计合格才给第 1 颗星。 */
  const begin = () => {
    if (time.current > 0) return;
    const d = checkDesign(bs);
    setValid(d.ok);
    if (d.ok) { sfx.pop(); complete(0); } else sfx.fail();
  };
  const toggle = () => {
    if (time.current >= DAYS) return;
    if (running) { runTo.current = null; setRunning(false); sfx.tap(); return; }
    begin();
    setRunning(true);
  };
  const nextDay = () => {
    if (time.current >= DAYS || running) return;
    begin();
    runTo.current = Math.min(DAYS, Math.floor(time.current + 1e-9) + 1);
    setRunning(true);
  };
  const reset = () => { time.current = 0; runTo.current = null; setRunning(false); setValid(false); sfx.pop(); force((k) => k + 1); };
  const edit = (patch: Partial<Bottle>, sound: 'tap' | 'water' = 'tap') => {
    if (started) return;
    if (sound === 'water') sfx.pour(0.3); else sfx.tap();
    setBs((x) => x.map((b, i) => (i === sel ? { ...b, ...patch } : b)));
  };
  const pick = (i: number) => setSel(i);
  const allSuitable = () => { if (started) return; sfx.tap(); setBs(NAMES.map(() => ({ ...SUITABLE }))); };

  // ---------- 当前状态 ----------
  const design = checkDesign(bs);
  const cond = (b: Bottle) => `${WATER_NAME[b.water]} · ${TEMP_NAME[b.temp]} · ${LIGHT_NAME[b.light]}`;
  const nOf = (i: number) => germCount(bs[i], i, t);
  const pct = (i: number) => `${Math.round((nOf(i) / N_SEED) * 100)}%`;
  const short = (i: number) => {
    const b = bs[i];
    if (b.water === 'dry') return '没有水，种子不吸水、不萌发';
    if (b.water === 'flood') return t > 4.5 ? '种子胀大、发霉，没有萌发（水里缺空气）' : '种子吸足了水胀大，但没有萌发（水里缺空气）';
    if (b.temp === 'cold') return '温度太低，种子胀得很慢，没有萌发';
    if (b.seed === 'bitten') return '胚被虫咬坏，没有萌发';
    if (b.seed === 'boiled') return '煮熟了，胚已死亡，没有萌发';
    if (b.seed === 'dormant') return '还在休眠期，没有萌发';
    return nOf(i) ? `已萌发 ${nOf(i)} 粒（${pct(i)}）` : t < 1 ? '种子开始吸水膨胀' : '种子已胀大，还没萌发';
  };
  /** 和对照组相比，这个瓶子改变了什么（用来在结论里说明原因）。 */
  const why = (i: number) => {
    const r = design.rows[i], b = bs[i];
    if (r.role === 'control') return '对照';
    if (r.role === 'single') return r.vars[0] === 'water' ? (b.water === 'dry' ? '缺水' : '缺空气') : r.vars[0] === 'temp' ? '低温' : r.vars[0] === 'light' ? LIGHT_NAME[b.light] : `${SEED_NAME[b.seed]}种子`;
    return r.role === 'same' ? '与对照相同' : '条件不同';
  };
  const lightPair = design.rows.some((r) => r.role === 'single' && r.vars[0] === 'light' && isViable(bs[r.i]) && isViable(bs[design.ci]));
  const badSeeds = [...new Set(bs.filter((b) => b.seed !== 'ok' && b.water === 'moist' && b.temp === 'warm').map((b) => SEED_NAME[b.seed]))];

  // 放大镜看哪一粒：已经萌发的里面最早萌发的那粒（长得最壮）；没有萌发的就看第 1 粒
  const sb = bs[sel], times = seedTimes(sel);
  const look = Math.max(0, times.findIndex((x) => x <= t));
  const st = seedState(sb, t, times[look]);
  const parts = seedParts(st).map((p) => ({ ...p, x: 620 + p.x, y: 128 + p.y })).sort((a, b) => a.y - b.y);
  const soilOf = (b: Bottle) => (b.water === 'dry' ? '#C9A77A' : '#7A4A2B');

  // ---------- 老师的讲解 ----------
  let say: ReactNode;
  let mood: Mood = 'happy';
  if (t >= DAYS) {
    const rows = NAMES.map((n, i) => `${n}（${why(i)}）${pct(i)}`).join('、');
    if (valid) {
      mood = 'wow';
      say = <>7 天后：{rows}。<b>种子萌发的环境条件是适量的水分、适宜的温度和充足的空气。</b>
        {lightPair && <>见光和遮光两瓶都萌发了：<b>光照不是菜豆种子萌发的必要条件</b>（遮光瓶的幼苗是黄色的，没有光不能合成叶绿素）。</>}
        {badSeeds.length > 0 && <>换成{badSeeds.join('、')}的种子，水分、温度、空气都适宜，7 天后仍然一粒都没萌发：<b>种子萌发还要自身条件——胚完整、有生命力、不在休眠期。</b></>}
        {tasks[0].done && tasks[1].done && tasks[2].done && <>幼苗长出真叶之前，营养来自子叶。</>}</>;
    } else {
      mood = 'oops';
      say = <>7 天到了，各瓶发芽率：{rows}。但这次对照没有遵守单一变量原则（{problems(design)}），所以这些数字不能说明哪个条件是必需的。点「重新做」，让每组和对照组之间只差一个条件。</>;
    }
  } else if (!started) {
    if (design.ok) {
      mood = 'wow';
      const singles = design.rows.filter((r) => r.role === 'single').map((r) => `${NAMES[r.i]} 瓶只改了${VAR_NAME[r.vars[0]]}（${r.to}）`).join('，');
      say = <>对照实验设置好了：{NAMES[design.ci]} 瓶是对照组（{cond(bs[design.ci])}）；{singles}。每个瓶子放 10 粒种子而不是 1 粒，是为了避免偶然性。点「开始实验」或「下一天」，一天一天观察。</>;
    } else {
      mood = 'think';
      say = <>目标：找出种子萌发需要哪些环境条件。先设一瓶<b>对照组</b>（正常种子、适量水、25 ℃），再让另外三个瓶子各自<b>只和对照组差一个条件</b>：缺水、淹没（缺空气）、低温。现在：{problems(design)}。看右下角的「对照检查」。</>;
    }
  } else {
    mood = 'think';
    say = <>第 {day} 天。{NAMES.map((n, i) => `${n}瓶${short(i)}`).join('；')}。放大镜里是{NAMES[sel]}瓶：{stageName(sb, st, t)}。{t > 4.5 && bs.some((b, i) => !isViable(b) && b.water !== 'dry' && b.seed !== 'dormant') ? '没萌发的种子开始发霉了。' : ''}</>;
  }

  // ---------- 画面 ----------
  const PX0 = 596, PX1 = 800, PY0 = 214, PY1 = 306;
  const px = (d: number) => PX0 + (d / DAYS) * (PX1 - PX0), py = (v: number) => PY1 - (v / 100) * (PY1 - PY0);
  const zoomCard = (
    <g>
      <rect x="566" y="8" width="246" height="168" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="576" y="26" fontSize="12" fontWeight="700">放大镜 · {NAMES[sel]}瓶第 {look + 1} 粒种子</text>
      <rect x="576" y="34" width="100" height="132" rx="4" fill="#F4FBFF" stroke={INK} strokeWidth="2" />
      <g clipPath="url(#germination-zoom)">
        <rect x="576" y="140" width="100" height="26" fill={soilOf(sb)} />
        {sb.water === 'flood' && <><rect x="576" y="64" width="100" height="102" fill="#7CC4F0" fillOpacity="0.35" /><line x1="576" x2="676" y1="64" y2="64" stroke="#2F8FD8" strokeWidth="2" /></>}
        <g transform="translate(620 128)"><SeedBig st={st} kind={sb.seed} /></g>
      </g>
      <text x="700" y="52" fontSize="14" fontWeight="900" fill={COL[sel]}>第 {day} 天</text>
      <text x="700" y="72" fontSize="13" fontWeight="700">{stageName(sb, st, t)}</text>
      {parts.map((p, i) => {
        const y = 96 + i * 16;
        return <g key={p.name}><path d={`M${p.x} ${p.y}L690 ${y - 4}H697`} fill="none" stroke={INK} strokeWidth="1" /><text x="700" y={y} fontSize="12" fontWeight="700">{p.name}</text></g>;
      })}
    </g>
  );
  const chartCard = (
    <g>
      <rect x="566" y="184" width="246" height="154" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="576" y="202" fontSize="12" fontWeight="700">萌发率–天数曲线（%）</text>
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={PX0} x2={PX1} y1={py(v)} y2={py(v)} stroke={INK} strokeOpacity={v ? 0.12 : 1} strokeWidth="1.2" />
          <text x={PX0 - 6} y={py(v) + 4} fontSize="11" textAnchor="end" fill={MUTED} fontFamily="var(--num)">{v}</text>
        </g>
      ))}
      <line x1={PX0} x2={PX0} y1={PY0} y2={PY1} stroke={INK} strokeWidth="1.5" />
      {Array.from({ length: DAYS + 1 }, (_, d) => (
        <g key={d}>
          <line x1={px(d)} x2={px(d)} y1={PY1} y2={PY1 + 4} stroke={INK} strokeWidth="1.2" />
          <text x={px(d)} y={PY1 + 15} fontSize="11" textAnchor="middle" fill={MUTED} fontFamily="var(--num)">{d === DAYS ? '7天' : d}</text>
        </g>
      ))}
      {bs.map((b, i) => {
        let n = 0;
        const d = [`M${PX0} ${PY1}`];
        if (isViable(b)) for (const x of seedTimes(i)) if (x <= t) { n++; d.push(`H${px(x).toFixed(1)}V${py((n / N_SEED) * 100).toFixed(1)}`); }
        d.push(`H${px(t).toFixed(1)}`);
        return <g key={i}><path d={d.join('')} fill="none" stroke={COL[i]} strokeWidth="2.5" strokeLinejoin="round" /><circle cx={px(t)} cy={py((n / N_SEED) * 100)} r="3" fill={COL[i]} stroke={INK} strokeWidth="1.2" /></g>;
      })}
      {NAMES.map((n, i) => (
        <g key={n} transform={`translate(${604 + (i % 2) * 50} ${226 + Math.floor(i / 2) * 18})`}>
          <rect width="14" height="6" y="-5" rx="2" fill={COL[i]} stroke={INK} strokeWidth="1.2" />
          <text x="19" y="2" fontSize="12" fontWeight="700">{n}</text>
        </g>
      ))}
    </g>
  );
  const checkCard = (
    <g>
      <rect x="566" y="346" width="246" height="106" rx="5" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <text x="576" y="364" fontSize="12" fontWeight="700" fill={design.ci < 0 ? RED : INK}>{design.ci < 0 ? '对照检查：还没有对照组' : `对照检查：${NAMES[design.ci]} 瓶是对照组`}</text>
      {design.rows.map((r) => {
        const txt = r.role === 'control' ? `对照组：${cond(bs[r.i])}` : r.role === 'single' ? `只改${VAR_NAME[r.vars[0]]}（${r.to}）：单一变量` : r.role === 'multi' ? `改${r.vars.map((v) => VAR_NAME[v]).join('、')}：无法判断` : r.role === 'same' ? '和对照组相同' : cond(bs[r.i]);
        const c = r.role === 'single' || r.role === 'control' ? GREEN : r.role === 'multi' ? RED : MUTED;
        return (
          <g key={r.i}>
            <rect x="576" y={376 + r.i * 19} width="12" height="12" rx="2" fill={COL[r.i]} stroke={INK} strokeWidth="1.2" />
            <text x="594" y={386 + r.i * 19} fontSize="12" fontWeight={r.role === 'control' || r.role === 'single' || r.role === 'multi' ? 700 : 400} fill={c}>{txt}</text>
          </g>
        );
      })}
    </g>
  );
  const stage = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="四个瓶子的种子萌发对照实验">
      <defs><clipPath id="germination-zoom"><rect x="576" y="34" width="100" height="132" rx="4" /></clipPath></defs>
      <rect width={W} height={H} fill="#FFFDF8" />
      {/* 时间轴：一天一格 */}
      <line x1={DAY_X(0)} x2={DAY_X(DAYS)} y1="22" y2="22" stroke={INK} strokeOpacity="0.2" strokeWidth="4" strokeLinecap="round" />
      <line x1={DAY_X(0)} x2={DAY_X(t)} y1="22" y2="22" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      {Array.from({ length: DAYS + 1 }, (_, d) => (
        <g key={d}>
          <circle cx={DAY_X(d)} cy="22" r="3" fill={d <= t ? INK : '#fff'} stroke={INK} strokeWidth="1.5" />
          <text x={DAY_X(d)} y="42" fontSize="11" textAnchor="middle" fill={MUTED} fontFamily="var(--num)">{d}</text>
        </g>
      ))}
      <circle cx={DAY_X(t)} cy="22" r="6" fill={YELLOW} stroke={INK} strokeWidth="2.5" />
      <text x="548" y="28" fontSize="16" fontWeight="900" textAnchor="end">第 {day} 天</text>
      <text x="548" y="44" fontSize="11" textAnchor="end" fill={MUTED}>共 {DAYS} 天{t >= DAYS ? ' · 已结束' : running ? ' · 进行中' : started ? ' · 已暂停' : ''}</text>
      {/* 实验台（25 ℃）和冰箱（4 ℃） */}
      <text x="8" y="126" fontSize="13" fontWeight="700">实验台</text>
      <text x="8" y="144" fontSize="13" fontWeight="700" fill={BLUE}>25 ℃</text>
      <rect x="4" y="200" width="552" height="8" fill="#C98B5A" stroke={INK} strokeWidth="2.5" />
      <rect x="4" y="250" width="552" height="176" rx="8" fill="#EAF4FB" stroke={INK} strokeWidth="2.5" />
      <rect x="6" y="396" width="548" height="5" fill="#B8C4D6" />
      <rect x="540" y="296" width="6" height="60" rx="3" fill="#9AA3B5" stroke={INK} strokeWidth="1.5" />
      <text x="8" y="326" fontSize="13" fontWeight="700">冰箱</text>
      <text x="8" y="344" fontSize="13" fontWeight="700" fill={BLUE}>4 ℃</text>
      <path d="M28 274v24M17.6 280l20.8 12M17.6 292l20.8 -12" stroke="#7FB8E0" strokeWidth="2.5" strokeLinecap="round" />
      {bs.map((b, i) => <BottleView key={i} b={b} t={t} idx={i} picked={i === sel} onPick={pick} />)}
      <text x="8" y="444" fontSize="12" fill={MUTED}>{!started ? '每瓶 10 粒菜豆种子（不是 1 粒，避免偶然性）。点瓶子或用下方按钮设置条件，设好后开始实验。' : t >= DAYS ? '实验结束。点「重新做」可以改条件再做一遍。' : '实验进行中，条件已锁定。点瓶子可以换放大镜看的那一瓶。'}</text>
      {zoomCard}
      {chartCard}
      {checkCard}
    </svg>
  );

  return (
    <ItemShell
      id="germination"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={String(sel)} onChange={(v) => setSel(Number(v))} options={NAMES.map((n, i) => [String(i), `${n} 瓶`] as [string, string])} />
          {started ? <span className="muted">实验已开始，条件不能改（点「重新做」重新设置）</span> : (
            <>
              <Seg value={bs[sel].water} onChange={(v) => edit({ water: v }, 'water')} options={[['dry', '不加水'], ['moist', '适量水'], ['flood', '淹没']]} />
              <Seg value={bs[sel].temp} onChange={(v) => edit({ temp: v })} options={[['warm', '25 ℃'], ['cold', '4 ℃']]} />
              <Seg value={bs[sel].light} onChange={(v) => edit({ light: v })} options={[['on', '见光'], ['off', '遮光']]} />
              <Seg value={bs[sel].seed} onChange={(v) => edit({ seed: v })} options={[['ok', '正常种子'], ['bitten', '胚被虫咬'], ['boiled', '煮熟'], ['dormant', '休眠期']]} />
              <button type="button" className="btn sm ghost" onClick={allSuitable}>全部设为适宜条件</button>
            </>
          )}
          <button type="button" className="btn sm sun" onClick={toggle} disabled={t >= DAYS}>{running ? '暂停' : t > 0 ? '继续' : '开始实验'}</button>
          <button type="button" className="btn sm" onClick={nextDay} disabled={t >= DAYS || running}>下一天</button>
          <Seg value={fast ? 'fast' : 'slow'} onChange={(v) => setFast(v === 'fast')} options={[['slow', '正常'], ['fast', '快进']]} />
          <button type="button" className="btn sm ghost" onClick={reset} disabled={!started}>重新做</button>
        </>
      }
      readout={
        <Readout items={[
          ['实验天数', `第 ${day} 天 / ${DAYS} 天`],
          [design.ci >= 0 ? `对照组（${NAMES[design.ci]}）发芽率` : '对照组', design.ci >= 0 ? `${pct(design.ci)}（${nOf(design.ci)}/${N_SEED} 粒）` : '还没设置'],
          ['萌发的种子', `${bs.reduce((a, b, i) => a + nOf(i), 0)} / ${N_SEED * 4} 粒`],
          ['只改一个变量的组', `${design.nSingle} 组`],
        ]} />
      }
      side={
        <Problem
          q="（1）抽取 200 粒种子做发芽实验，有 186 粒萌发，这批种子的发芽率是多少？（2）另一批种子的发芽率是 90%，要保证得到 3600 株幼苗，至少需要播种多少粒种子？"
          fields={[{ label: '（1）发芽率', answer: 93, unit: '%' }, { label: '（2）至少需要', answer: 4000, unit: '粒' }]}
          hint="发芽率 = 萌发的种子数 ÷ 供检测的种子总数 × 100%；需要的种子数 = 幼苗数 ÷ 发芽率。"
          solution={<p>（1）发芽率 = 186 ÷ 200 × 100% = 93%。（2）需要的种子数 = 3600 ÷ 90% = 4000 粒。播种 4000 粒，预期有 4000 × 90% = 3600 粒萌发。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}