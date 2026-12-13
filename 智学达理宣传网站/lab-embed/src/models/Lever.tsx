import { useRef, useState } from 'react';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt, startDrag, svgPoint } from '../lib/drag';
import { sfx } from '../lib/sound';

const W = 820, H = 460;
const BAR = { cx: 410, y: 250, half: 300, cell: 50 }; // 12 cells of 50 px, 6 on each side of the pivot
const CELLS = 6;

type Hang = { id: number; cell: number; n: number }; // cell: -6..6 (negative = left)
const START: Hang[] = [{ id: 1, cell: -3, n: 2 }];

export default function Lever() {
  const svg = useRef<SVGSVGElement>(null);
  // Start with a puzzle: 2 weights hang at the left 3rd mark.
  const [hangs, setHangs] = useState<Hang[]>(START);
  const live = useRef<Hang[]>(START); // latest list, readable from drag callbacks
  const commit = (next: Hang[]) => { live.current = next; setHangs(next); };
  const [spare, setSpare] = useState(4);
  const [drag, setDrag] = useState<{ x: number; y: number; from: number | null } | null>(null);
  const [mode, setMode] = useState<'lock' | 'free'>('free');
  const [say, setSay] = useState<React.ReactNode>('杠杆左边已经挂了 2 个钩码。从下面的钩码堆里拖钩码到右边的刻度上，把杠杆调平。');
  const [mood, setMood] = useState<'happy' | 'wow' | 'think' | 'oops'>('happy');
  const { tasks, complete } = useTasks('lever', ['把杠杆调平', '换一个位置，用不同数量的钩码再次调平', '体会"省力杠杆"：把大力臂一侧的钩码减到最少', '算出练一练里的答案']);
  const solved = useRef<Set<string>>(new Set());

  const torque = (side: -1 | 1) => hangs.filter((h) => Math.sign(h.cell) === side).reduce((s, h) => s + h.n * Math.abs(h.cell), 0);
  const L = torque(-1), R = torque(1);
  const diff = R - L;
  const tilt = clamp(diff * 1.6, -14, 14) * (mode === 'lock' ? 0 : 1);
  const balanced = L > 0 && L === R;

  const check = (next: Hang[]) => {
    const l = next.filter((h) => h.cell < 0).reduce((s, h) => s + h.n * -h.cell, 0);
    const r = next.filter((h) => h.cell > 0).reduce((s, h) => s + h.n * h.cell, 0);
    if (l > 0 && l === r) {
      sfx.success();
      const key = next.filter((h) => h.cell > 0).map((h) => `${h.n}@${h.cell}`).sort().join(',');
      complete(0);
      if (solved.current.size > 0 && !solved.current.has(key)) complete(1);
      solved.current.add(key);
      const right = next.filter((h) => h.cell > 0);
      if (right.length === 1 && right[0].n === 1) complete(2);
      setMood('wow');
      setSay(<>平衡了！左边 {fmt(l / 1)} = 右边 {fmt(r / 1)}（钩码数 × 格数）。杠杆平衡条件：F₁·L₁ = F₂·L₂。{right.length === 1 && right[0].n === 1 ? ' 1 个钩码挂在最远处就压住了 2 个钩码：力臂越长越省力。' : ''}</>);
    } else {
      setMood(r > l ? 'oops' : 'think');
      setSay(<>左边 F₁L₁ = {l}，右边 F₂L₂ = {r}，{r > l ? '右边更大，往下沉。' : r < l ? '左边更大，右边翘起来了。' : ''}想一想：要补多少力矩？</>);
    }
  };

  const cellOf = (x: number) => Math.round((x - BAR.cx) / BAR.cell);
  const startFrom = (from: Hang | null, e: React.PointerEvent) => {
    if (!from && spare <= 0) return;
    sfx.tap();
    if (from) commit(live.current.map((h) => (h.id === from.id ? { ...h, n: h.n - 1 } : h)).filter((h) => h.n > 0));
    else setSpare((s) => s - 1);
    const fromCell = from?.cell ?? null;
    startDrag(
      e,
      (ev) => { const p = svgPoint(svg.current, ev.clientX, ev.clientY); setDrag({ x: p.x, y: p.y, from: fromCell }); },
      (ev) => {
        const p = svgPoint(svg.current, ev.clientX, ev.clientY);
        const c = cellOf(p.x);
        setDrag(null);
        const onBar = Math.abs(p.y - BAR.y) < 120 && c !== 0 && Math.abs(c) <= CELLS;
        if (!onBar) { setSpare((s) => s + 1); sfx.pop(); return; }
        sfx.thud();
        const hs = live.current;
        const next = hs.some((h) => h.cell === c) ? hs.map((h) => (h.cell === c ? { ...h, n: h.n + 1 } : h)) : [...hs, { id: Date.now(), cell: c, n: 1 }];
        commit(next);
        check(next);
      },
    );
  };

  const reset = () => { commit(START); setSpare(4); setSay('重新开始：左边 2 个钩码挂在 3 格处，把右边补平。'); setMood('happy'); };

  const rad = (tilt * Math.PI) / 180;
  const ex = (c: number) => BAR.cx + c * BAR.cell * Math.cos(rad);
  const ey = (c: number) => BAR.y + c * BAR.cell * Math.sin(rad);

  const stack = (cx: number, top: number, n: number) => (
    <g>
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <rect x={cx - 16} y={top + i * 22} width="32" height="20" rx="3" fill="#FFD43B" stroke="#15141A" strokeWidth="2.5" />
          <text x={cx} y={top + i * 22 + 14} fontSize="11" textAnchor="middle" fontWeight="700">100g</text>
        </g>
      ))}
    </g>
  );

  const stage = (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="杠杆平衡">
      <rect width={W} height={H} fill="#EEF3F7" />
      <path d={`M${BAR.cx - 40} 390H${BAR.cx + 40}L${BAR.cx} ${BAR.y + 12}z`} fill="#8A5A36" stroke="#15141A" strokeWidth="3" strokeLinejoin="round" />
      {/* bar */}
      <g>
        <line x1={ex(-CELLS)} y1={ey(-CELLS)} x2={ex(CELLS)} y2={ey(CELLS)} stroke="#15141A" strokeWidth="14" strokeLinecap="round" />
        <line x1={ex(-CELLS)} y1={ey(-CELLS)} x2={ex(CELLS)} y2={ey(CELLS)} stroke="#E3A869" strokeWidth="8" strokeLinecap="round" />
        {Array.from({ length: CELLS * 2 + 1 }, (_, i) => i - CELLS).map((c) => (
          <g key={c}>
            <line x1={ex(c) - Math.sin(rad) * 7} y1={ey(c) + Math.cos(rad) * 7} x2={ex(c) - Math.sin(rad) * 14} y2={ey(c) + Math.cos(rad) * 14} stroke="#15141A" strokeWidth="2" />
            {c !== 0 && <text x={ex(c) + Math.sin(rad) * 20} y={ey(c) - Math.cos(rad) * 14 + 4} fontSize="12" textAnchor="middle" fill="#6B6874">{Math.abs(c)}</text>}
          </g>
        ))}
        <circle cx={BAR.cx} cy={BAR.y} r="9" fill="#FF5B24" stroke="#15141A" strokeWidth="3" />
        {hangs.map((h) => (
          <g key={h.id} className="handle" onPointerDown={(e) => startFrom(h, e)}>
            <line x1={ex(h.cell)} y1={ey(h.cell)} x2={ex(h.cell)} y2={ey(h.cell) + 22} stroke="#15141A" strokeWidth="2" />
            {stack(ex(h.cell), ey(h.cell) + 22, h.n)}
            <rect x={ex(h.cell) - 20} y={ey(h.cell) + 14} width="40" height={h.n * 22 + 12} fill="transparent" />
          </g>
        ))}
      </g>
      {/* force arrows for the two sides */}
      {L > 0 && <text x={BAR.cx - 150} y="72" fontSize="16" textAnchor="middle" fontWeight="700" fill="#2F5BEA">左：F₁L₁ = {L}</text>}
      {R > 0 && <text x={BAR.cx + 150} y="72" fontSize="16" textAnchor="middle" fontWeight="700" fill="#FF5B24">右：F₂L₂ = {R}</text>}
      <text x={BAR.cx} y="100" fontSize="18" textAnchor="middle" fontWeight="900" fill={balanced ? '#17A673' : '#15141A'}>{balanced ? '平衡 ✓' : L === R ? '—' : diff > 0 ? '右边重' : '左边重'}</text>
      {/* pile of spare weights */}
      <g>
        <rect x="30" y="360" width="150" height="80" rx="6" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
        <text x="105" y="380" fontSize="12" textAnchor="middle" fill="#6B6874">钩码堆（剩 {spare}）</text>
        {Array.from({ length: Math.min(spare, 4) }, (_, i) => (
          <rect key={i} x={46 + i * 32} y="392" width="26" height="30" rx="3" fill="#FFD43B" stroke="#15141A" strokeWidth="2.5" />
        ))}
        <rect x="30" y="360" width="150" height="80" fill="transparent" className={spare > 0 ? 'handle' : ''} onPointerDown={(e) => startFrom(null, e)} />
      </g>
      {drag && <g pointerEvents="none">{stack(drag.x, drag.y - 11, 1)}</g>}
    </svg>
  );

  return (
    <ItemShell
      id="lever"
      stage={stage}
      tasks={tasks}
      mood={mood}
      say={say}
      controls={
        <>
          <Seg value={mode} onChange={setMode} options={[['free', '会倾斜'], ['lock', '固定水平']]} />
          <button type="button" className="btn sm" onClick={reset}>重新开始</button>
        </>
      }
      readout={
        <Readout items={[
          ['左：F₁·L₁', `${L} 格·码`],
          ['右：F₂·L₂', `${R} 格·码`],
          ['差值', `${Math.abs(diff)}`],
          ['状态', balanced ? '平衡' : L === R ? '空' : diff > 0 ? '右沉' : '左沉'],
        ]} />
      }
      side={
        <Problem
          q={<>一根杠杆，左边距支点 0.4 m 处挂 30 N 的重物。要用最小的力把它压平衡，在距支点 1.2 m 处向下用力，这个力多大？重物换成 g = 10 N/kg 的 6 kg 物体、仍挂在 0.4 m 处，力又是多大？</>}
          fields={[{ label: '30 N 时', answer: 10, unit: 'N' }, { label: '6 kg 时', answer: 20, unit: 'N' }]}
          hint="F₁·L₁ = F₂·L₂。注意 6 kg 的物体重 6 × 10 = 60 N。"
          solution={<p>30 × 0.4 = F × 1.2，F = 10 N。6 kg 的物体重 60 N：60 × 0.4 = F × 1.2，F = 20 N。力臂是支点到<b>力的作用线</b>的距离，这里力垂直杆，力臂就是杆上的距离。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
