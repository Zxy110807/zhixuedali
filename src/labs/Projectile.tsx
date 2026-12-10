import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { Arrow, Block, GrabHint, Grabbable, Ink, PLANES, Rod, Stage3D, Toon, useStage } from '../three/kit';

const VMAX = 30; // 弹弓拉满时的初速度 m/s
const PULLMAX = 1.1; // 弹弓最多能拉多远（世界单位）
const S = 0.1; // 1 米 = 0.1 世界单位
const X0 = -4.2; // 抛出点 x
const R = 0.16; // 小球半径（世界单位）
const XMAX = 80; // 地面标尺的最大刻度（米）
const VEC = 0.06; // 速度箭头：1 m/s 画 0.06 世界单位
const STROBE = 0.25; // 频闪间隔 s
const DROP_X = X0 + 0.6, DROP_Z = 0.45; // 对照小球：同一高度、同时释放
const COLORS = ['#2F5BEA', '#17A673', '#7B5CFF', '#E2392B'];

const GRAV = [
  { key: 'earth', name: '地球', g: 10, ground: '#B9D98A', sky: '#E4EEF5' },
  { key: 'moon', name: '月球', g: 1.6, ground: '#C9CCD6', sky: '#DFE2EC' },
  { key: 'mars', name: '火星', g: 3.7, ground: '#E0A070', sky: '#F6E2D0' },
] as const;
type GravKey = (typeof GRAV)[number]['key'];

type Shot = { id: number; v0: number; h: number; g: number; t: number; T: number; landed: boolean; miss: number | null };
type Rec = { id: number; v0: number; h: number; g: number; T: number; x: number; vy: number; v: number; color: string };
type Note = { text: React.ReactNode; mood: 'happy' | 'wow' | 'think' | 'oops' };

const wx = (x: number) => X0 + x * S;
const flightTime = (h: number, g: number) => Math.sqrt((2 * h) / g);
/** 小球球心在 t 时刻的位置：抛出高度正好是 h（球心离地 h + 半径）。 */
const posAt = (t: number, v0: number, h: number, g: number) => new THREE.Vector3(X0 + v0 * t * S, h * S + R - 0.5 * g * t * t * S, 0);
const parabola = (v0: number, h: number, g: number, n = 28) => Array.from({ length: n + 1 }, (_, i) => posAt((flightTime(h, g) * i) / n, v0, h, g));

/**
 * 3D 锚点上的文字标签。直接操纵 overlay 里的一块 DOM，不经过 drei 的 Html
 * （它在 StrictMode 下会报「同步卸载 root」的 React 警告）。
 */
function Label3D({ layer, at, text, color, size = 12, box = true }: {
  layer: HTMLDivElement | null; at: [number, number, number]; text: string; color?: string; size?: number; box?: boolean;
}) {
  const anchor = useRef<THREE.Object3D>(null);
  const el = useRef<HTMLDivElement | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const { camera, size: sz } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    if (!layer) return;
    const d = document.createElement('div');
    d.className = box ? 'hud-label' : '';
    d.style.cssText = `position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;font-size:${size}px;font-weight:900;${box ? '' : `color:${color ?? '#15141A'};text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff;`}`;
    d.textContent = textRef.current;
    layer.appendChild(d);
    el.current = d;
    return () => { d.remove(); el.current = null; };
  }, [layer, box, color, size]);
  useEffect(() => { if (el.current) el.current.textContent = text; }, [text]);
  useFrame(() => {
    const o = anchor.current, d = el.current;
    if (!o || !d) return;
    o.getWorldPosition(tmp).project(camera);
    if (tmp.z > 1) { d.style.display = 'none'; return; }
    d.style.display = '';
    d.style.transform = `translate(${((tmp.x * 0.5 + 0.5) * sz.width).toFixed(1)}px,${((-tmp.y * 0.5 + 0.5) * sz.height).toFixed(1)}px) translate(-50%,-50%)`;
  });
  return <object3D ref={anchor} position={at} />;
}

/** 一段折线（轨迹、辅助线）。 */
function Curve3({ pts, color, opacity = 1, r = 0.022 }: { pts: THREE.Vector3[]; color: string; opacity?: number; r?: number }) {
  const geo = useMemo(() => {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    return new THREE.TubeGeometry(path, Math.max(2, pts.length * 3), r, 6, false);
  }, [pts, r]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={color} transparent opacity={opacity} />
    </mesh>
  );
}

function Dot({ p, color, r = 0.07, opacity = 1 }: { p: [number, number, number]; color: string; r?: number; opacity?: number }) {
  return (
    <mesh position={p}>
      <sphereGeometry args={[r, 12, 8]} />
      <Toon color={color} opacity={opacity} />
    </mesh>
  );
}

function Scene({
  layer, h, g, planet, pull, setPull, shot, onFire, target, decompose, compare, ghosts, vmax, shotColor,
}: {
  layer: HTMLDivElement | null; h: number; g: number; planet: (typeof GRAV)[number]; pull: number; setPull: (p: number) => void;
  shot: Shot | null; onFire: (v0: number) => void; target: number; decompose: boolean; compare: boolean; ghosts: Rec[]; vmax: number; shotColor: string;
}) {
  const stage = useStage();
  const top = h * S + R; // 抛出点高度（球心）
  const cliffTop = top - 0.55;
  const flying = !!shot && !shot.landed;
  const rest = useMemo(() => new THREE.Vector3(X0, top, 0), [top]);
  const pullMax = (PULLMAX * vmax) / VMAX; // 射程要留在标尺内，所以弹弓能拉到的最大初速度随 g、h 变化
  const fork: [number, number, number][] = [[X0 - 0.02, cliffTop + 0.62, -0.18], [X0 - 0.02, cliffTop + 0.62, 0.18]];

  const grab = (e: Parameters<typeof stage.grab>[0]) => {
    if (flying) return;
    let p = 0;
    stage.grab(e, (ev) => {
      const q = stage.project(ev.clientX, ev.clientY, rest, PLANES.front);
      if (!q) return;
      p = clamp(rest.x - q.x, (2 / VMAX) * PULLMAX, pullMax);
      setPull(p);
      sfx.stretch(p / PULLMAX);
    }, () => {
      const v = Math.round(((p / PULLMAX) * VMAX) * 10) / 10;
      if (v >= 2) onFire(v);
      else sfx.tap();
    });
  };

  const t = shot?.t ?? 0;
  const ball = shot ? posAt(t, shot.v0, shot.h, shot.g) : new THREE.Vector3(rest.x - pull, rest.y, 0);
  const strobes: number[] = [];
  if (shot) for (let a = 0; a <= t + 1e-6; a += STROBE) strobes.push(a);
  const vy = shot ? shot.g * t : 0;
  const v0 = shot?.v0 ?? 0;
  const speed = Math.hypot(v0, vy);
  const landed = !!shot?.landed;
  // 落地瞬间的速度三角形：抬到落地点上方，避免竖直分速度画进地面里
  const xl = shot ? wx(shot.v0 * shot.T) : 0;
  const vyLen = vy * VEC, v0Len = v0 * VEC, base = R + 0.55;
  const dropY = (a: number) => top - 0.5 * g * a * a * S;

  return (
    <>
      {/* 地面和标尺 */}
      <Block size={[14, 0.3, 4]} position={[1.6, -0.15, 0]} color={planet.ground} />
      {Array.from({ length: 9 }, (_, i) => (
        <group key={i} position={[wx(i * 10), 0.01, 1.2]}>
          <Block size={[0.04, 0.02, 0.4]} color="#15141A" ink={0} />
          <Label3D layer={layer} at={[0, 0, 0.55]} text={`${i * 10} m`} />
        </group>
      ))}
      {/* 悬崖 */}
      <Block size={[2.2, cliffTop, 3]} position={[X0 - 1.1, cliffTop / 2, 0]} color="#D59A6A" />
      <Label3D layer={layer} at={[X0 - 1.1, cliffTop * 0.5, 1.55]} text={`h = ${h} m`} />
      {/* 弹弓 */}
      <Rod from={[X0, cliffTop, 0]} to={[X0, cliffTop + 0.35, 0]} r={0.07} color="#8A5A36" />
      <Rod from={[X0, cliffTop + 0.35, 0]} to={fork[0]} r={0.06} color="#8A5A36" />
      <Rod from={[X0, cliffTop + 0.35, 0]} to={fork[1]} r={0.06} color="#8A5A36" />
      {!shot && (
        <>
          <Rod from={fork[0]} to={[ball.x, ball.y, ball.z]} r={0.02} color="#15141A" ink={0} />
          <Rod from={fork[1]} to={[ball.x, ball.y, ball.z]} r={0.02} color="#15141A" ink={0} />
        </>
      )}
      {/* 篮筐 */}
      <group position={[wx(target), 0, 0]}>
        <mesh position={[0, 0.25, 0]}>
          <cylinderGeometry args={[0.42, 0.32, 0.5, 24, 1, true]} />
          <Toon color="#FF5B24" side={THREE.DoubleSide} />
          <Ink width={2} />
        </mesh>
        <Label3D layer={layer} at={[0, 0.85, 0]} text={`目标 ${target} m`} />
      </group>
      {/* 以往的轨迹：不同初速度的抛物线叠在一起 */}
      {ghosts.map((r) => (
        <group key={r.id}>
          <Curve3 pts={parabola(r.v0, r.h, r.g)} color={r.color} opacity={0.55} r={0.016} />
          <Dot p={[wx(r.x), 0.03, 0]} color={r.color} r={0.07} />
        </group>
      ))}
      {shot && <Curve3 pts={parabola(shot.v0, shot.h, shot.g)} color={shotColor} opacity={shot.landed ? 0.75 : 0.5} r={shot.landed ? 0.018 : 0.016} />}
      {/* 对照小球：同一高度同时释放，只受重力 */}
      {compare && (
        <>
          <Curve3 pts={[new THREE.Vector3(X0, top, DROP_Z), new THREE.Vector3(DROP_X, top, DROP_Z)]} color="#17A673" opacity={0.5} r={0.012} />
          <Label3D layer={layer} at={[DROP_X + 0.85, top + 0.44, DROP_Z]} text="同一高度同时释放" color="#0F7A52" box={false} />
          {strobes.map((a) => <Dot key={`d${a}`} p={[DROP_X, dropY(a), DROP_Z]} color="#17A673" r={0.06} opacity={0.55} />)}
          <mesh position={[DROP_X, shot ? dropY(t) : top, DROP_Z]}>
            <sphereGeometry args={[0.15, 20, 14]} />
            <Toon color="#17A673" />
            <Ink width={2} />
          </mesh>
        </>
      )}
      {/* 运动的分解：蓝点是水平分运动，橙点是竖直分运动 */}
      {decompose && shot && strobes.map((a) => {
        const p = posAt(a, shot.v0, shot.h, shot.g);
        return (
          <group key={a}>
            <Dot p={[p.x, rest.y, 0]} color="#2F5BEA" />
            <Dot p={[X0 + 0.02, p.y, 0]} color="#FF5B24" />
          </group>
        );
      })}
      {shot && strobes.map((a) => <Dot key={`g${a}`} p={posAt(a, shot.v0, shot.h, shot.g).toArray() as [number, number, number]} color="#FFD43B" r={0.13} opacity={0.45} />)}
      {/* 速度箭头 */}
      {pull > 0.05 && !shot && <Arrow origin={[rest.x, rest.y + 0.35, 0]} dir={[1, 0, 0]} length={(pull / PULLMAX) * 2.4} color="#15141A" r={0.035} />}
      {shot && !landed && (
        <>
          <Arrow origin={[ball.x, ball.y, 0]} dir={[1, 0, 0]} length={v0Len} color="#2F5BEA" r={0.03} />
          <Arrow origin={[ball.x, ball.y, 0]} dir={[0, -1, 0]} length={vyLen} color="#FF5B24" r={0.03} />
          <Arrow origin={[ball.x, ball.y, 0]} dir={[v0, -vy, 0]} length={speed * VEC} color="#E2392B" r={0.035} />
          <Label3D layer={layer} at={[ball.x + v0Len + 0.18, ball.y + 0.12, 0]} text="v₀" color="#2F5BEA" box={false} />
          <Label3D layer={layer} at={[ball.x + 0.2, ball.y - vyLen * 0.6, 0]} text="vᵧ" color="#FF5B24" box={false} />
          {compare && <Arrow origin={[DROP_X, dropY(t), DROP_Z]} dir={[0, -1, 0]} length={vyLen} color="#17A673" r={0.028} />}
        </>
      )}
      {shot && landed && (
        <>
          <Curve3 pts={[new THREE.Vector3(xl, R, 0), new THREE.Vector3(xl, base + vyLen, 0)]} color="#15141A" opacity={0.4} r={0.01} />
          <Arrow origin={[xl, base + vyLen, 0]} dir={[1, 0, 0]} length={v0Len} color="#2F5BEA" r={0.03} />
          <Arrow origin={[xl + v0Len, base + vyLen, 0]} dir={[0, -1, 0]} length={vyLen} color="#FF5B24" r={0.03} />
          <Arrow origin={[xl, base + vyLen, 0]} dir={[v0, -vy, 0]} length={speed * VEC} color="#E2392B" r={0.035} />
          <Label3D layer={layer} at={[xl + v0Len * 0.5, base + vyLen + 0.2, 0]} text={`v₀ = ${fmt(v0, 1)}`} color="#2F5BEA" box={false} />
          <Label3D layer={layer} at={[xl + v0Len + 0.45, base + vyLen * 0.5, 0]} text={`vᵧ = ${fmt(vy, 1)}`} color="#FF5B24" box={false} />
          <Label3D layer={layer} at={[xl + v0Len * 0.35, base + vyLen * 0.35, 0]} text={`v = ${fmt(speed, 1)}`} color="#E2392B" box={false} />
        </>
      )}
      {/* 小球 */}
      <Grabbable onGrab={grab} enabled={!flying}>
        <mesh position={ball}>
          <sphereGeometry args={[R, 24, 16]} />
          <Toon color="#FFD43B" />
          <Ink width={2.2} />
        </mesh>
        <mesh position={ball}>
          <sphereGeometry args={[0.5, 12, 8]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
        {!shot && <group position={ball}><GrabHint r={0.26} /></group>}
      </Grabbable>
    </>
  );
}

/** 发射记录表 + 由记录画出的两张图：射程随初速度成正比，飞行时间与初速度无关。 */
function Records({ recs, h, g, T, vmax }: { recs: Rec[]; h: number; g: number; T: number; vmax: number }) {
  const rows = recs.slice(-5);
  const same = recs.filter((r) => r.h === h && r.g === g);
  const tMax = Math.max(3, Math.ceil(Math.max(T, ...same.map((r) => r.T))));
  const CW = 152, CH = 108, AY = 36, A = 478, B = 650;
  const px = (v: number, x0: number) => x0 + 26 + (v / VMAX) * (CW - 34);
  const ya = (v: number) => AY + CH - 20 - (v / 90) * (CH - 34);
  const yb = (v: number) => AY + CH - 20 - (v / tMax) * (CH - 34);
  const chart = (x0: number, title: string, yOf: (v: number) => number, yMax: number, line: [number, number][], color: string, pts: Rec[]) => (
    <g>
      <text x={x0} y={AY - 14} fontSize="12" fontWeight="700">{title}</text>
      <path d={`M${x0 + 26} ${AY + 8}V${AY + CH - 20}H${x0 + CW - 8}`} fill="none" stroke="#15141A" strokeWidth="1.5" />
      {[0, yMax / 2, yMax].map((v) => <text key={v} x={x0 + 22} y={yOf(v) + 4} fontSize="11" textAnchor="end" fill="#6B6874">{fmt(v, 1)}</text>)}
      {[0, 15, 30].map((v) => <text key={v} x={px(v, x0)} y={AY + CH - 6} fontSize="11" textAnchor="middle" fill="#6B6874">{v}</text>)}
      <path d={line.map(([a, b], i) => `${i ? 'L' : 'M'}${px(a, x0).toFixed(1)} ${yOf(b).toFixed(1)}`).join('')} fill="none" stroke={color} strokeWidth="2" strokeDasharray="5 4" />
      {pts.map((r) => <circle key={r.id} cx={px(r.v0, x0)} cy={yOf(r.x)} r="4" fill={r.color} stroke="#15141A" strokeWidth="1.5" />)}
    </g>
  );
  return (
    <svg viewBox="0 0 820 176" style={{ width: '100%', height: 'auto', pointerEvents: 'none' }} role="img" aria-label="发射记录表和图像">
      <rect x="1.5" y="1.5" width="817" height="173" rx="6" fill="#fff" stroke="#15141A" strokeWidth="2.5" />
      <text x="12" y="20" fontSize="13" fontWeight="700">发射记录（共 {recs.length} 次）</text>
      {['序号', 'v₀/(m/s)', 'h/m', 'g', 't/s', 'x/m', '落地速度/(m/s)'].map((t, i) => (
        <text key={t} x={[30, 62, 130, 178, 222, 278, 348][i]} y="42" fontSize="12" fill="#6B6874">{t}</text>
      ))}
      <line x1="8" x2="452" y1="48" y2="48" stroke="#15141A" strokeOpacity="0.3" />
      {rows.length === 0 && <text x="12" y="76" fontSize="12" fill="#6B6874">发射一次后，这里记下 v₀、h、g、t、x 和落地速度。</text>}
      {rows.map((r, i) => (
        <g key={r.id} fontSize="13" fontFamily="var(--num)" fontWeight="700">
          <rect x="10" y={59 + i * 20} width="11" height="11" rx="2" fill={r.color} stroke="#15141A" strokeWidth="1.2" />
          <text x="30" y={69 + i * 20}>{recs.length - rows.length + i + 1}</text>
          <text x="62" y={69 + i * 20}>{fmt(r.v0, 1)}</text>
          <text x="130" y={69 + i * 20}>{r.h}</text>
          <text x="178" y={69 + i * 20}>{r.g}</text>
          <text x="222" y={69 + i * 20}>{fmt(r.T)}</text>
          <text x="278" y={69 + i * 20}>{fmt(r.x, 1)}</text>
          <text x="348" y={69 + i * 20}>{fmt(r.v, 1)}</text>
        </g>
      ))}
      <text x="12" y="168" fontSize="11" fill="#6B6874">右边两张图只画 h、g 与现在相同的记录（现在 h = {h} m，g = {g} m/s²）</text>
      {chart(A, '射程 x 随 v₀ 变（正比）', ya, 90, [[0, 0], [vmax, vmax * T]], '#FF5B24', same)}
      {chart(B, '飞行时间 t 随 v₀ 变（不变）', yb, tMax, [[0, T], [vmax, T]], '#2F5BEA', same.map((r) => ({ ...r, x: r.T })))}
    </svg>
  );
}

export default function Projectile() {
  const [h, setH] = useState(25);
  const [grav, setGrav] = useState<GravKey>('earth');
  const [v0, setV0] = useState(15);
  const [shot, setShot] = useState<Shot | null>(null);
  const [target, setTarget] = useState(48);
  const [decompose, setDecompose] = useState<'on' | 'off'>('on');
  const [compare, setCompare] = useState<'on' | 'off'>('on');
  const [recs, setRecs] = useState<Rec[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const { tasks, complete } = useTasks('projectile', ['拉开弹弓（或拖初速度滑块）发射一次，看频闪和分解', '命中地上的篮筐（落点离目标不超过 3 m）', '高度不变，换一个初速度再发射，比较两次的落地时间', '算出练一练里的答案']);

  const planet = GRAV.find((p) => p.key === grav) ?? GRAV[0];
  const g = planet.g;
  const T = flightTime(h, g);
  const vmax = Math.floor(Math.min(VMAX, XMAX / T) * 2) / 2; // 射程要留在标尺内
  const v0c = clamp(v0, 2, vmax);
  const pull = (v0c / VMAX) * PULLMAX;
  const flying = !!shot && !shot.landed;

  // 高度或星球变了，靶子要重新放到够得着的地方
  useEffect(() => {
    const reach = vmax * T;
    const lo = Math.max(12, Math.round(reach * 0.25)), hi = Math.max(lo + 8, Math.round(reach * 0.9));
    setTarget(Math.round(lo + Math.random() * (hi - lo)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [h, grav]);

  useRaf(flying, (dt) => {
    if (!shot || shot.landed) return;
    const t = Math.min(shot.T, shot.t + dt);
    if (t >= shot.T - 1e-9) {
      const done = { ...shot, t: shot.T, landed: true, miss: shot.v0 * shot.T - target };
      setShot(done);
      land(done);
    } else setShot({ ...shot, t });
  });

  function land(s: Shot) {
    sfx.thud();
    const x = s.v0 * s.T, vy = s.g * s.T, v = Math.hypot(s.v0, vy);
    const th = (Math.atan2(vy, s.v0) * 180) / Math.PI;
    const miss = s.miss ?? 0;
    const prev = [...recs].reverse().find((r) => r.h === s.h && r.g === s.g && Math.abs(r.v0 - s.v0) >= 3);
    const hit = Math.abs(miss) < 3;
    setRecs((rs) => [...rs.slice(-7), { id: s.id, v0: s.v0, h: s.h, g: s.g, T: s.T, x, vy, v, color: COLORS[s.id % COLORS.length] }]);
    complete(0);
    const base = <>落地用时 t = √(2h/g) = <b>{fmt(s.T)} s</b>，射程 x = v₀t = {fmt(s.v0, 1)} × {fmt(s.T)} = <b>{fmt(x, 1)} m</b>。落地速度 v = √(v₀² + vᵧ²) = <b>{fmt(v, 1)} m/s</b>，方向与水平夹角 θ = {fmt(th, 0)}°（tanθ = vᵧ/v₀ = {fmt(vy / s.v0)}）。</>;
    if (hit) {
      complete(1);
      sfx.success();
      setNote({ text: <>命中篮筐！{base}靶子要换位置了，再来一次。</>, mood: 'wow' });
      const reach = vmax * T;
      const lo = Math.max(12, Math.round(reach * 0.25)), hi = Math.max(lo + 8, Math.round(reach * 0.9));
      setTimeout(() => setTarget(Math.round(lo + Math.random() * (hi - lo))), 900);
    } else if (prev) {
      complete(2);
      sfx.ding();
      setNote({ text: <>初速度从 {fmt(prev.v0, 1)} 变成 {fmt(s.v0, 1)} m/s，两次落地时间都是 <b>{fmt(s.T)} s</b>（高度都是 {s.h} m）。{base}离目标还差 {fmt(Math.abs(miss), 1)} m。</>, mood: 'wow' });
    } else {
      setNote({ text: <>{base}{miss < 0 ? '近了' : '远了'} {fmt(Math.abs(miss), 1)} m。高度不变时射程和初速度成正比：想要 {target} m，需要 v₀ = {target}/{fmt(s.T)} ≈ {fmt(target / s.T, 1)} m/s。</>, mood: miss < 0 ? 'think' : 'oops' });
    }
  }

  const fire = (v: number) => {
    sfx.whoosh();
    setNote(null);
    setShot({ id: seq.current++, v0: v, h, g, t: 0, T, landed: false, miss: null });
  };

  const t = shot?.t ?? 0;
  const x = shot ? shot.v0 * t : 0;
  const y = shot ? 0.5 * g * t * t : 0;
  const vy = shot ? g * t : 0;
  const speed = Math.hypot(shot ? shot.v0 : v0c, vy);
  const landed = !!shot?.landed;
  const miss = shot?.miss ?? null; // 落地那一刻和靶子的距离，之后靶子挪了也不会变

  const guide = (): Note => {
    if (!shot) {
      if (v0c < 2) return { text: '把弹弓上的小球往左拉，或者拖动下面的「初速度」滑块。拉得越远，初速度越大。', mood: 'happy' };
      return {
        text: <>目标：看清平抛运动在水平方向和竖直方向各走什么路。现在弹弓拉到 v₀ = <b>{fmt(v0c, 1)} m/s</b>，从 h = {h} m 高处水平抛出，{planet.name}上 g = {g} m/s²，飞行时间 t = √(2h/g) = <b>{fmt(T)} s</b>。松手或点「发射」。</>,
        mood: 'happy',
      };
    }
    if (!landed) {
      return {
        text: <>飞行中 t = {fmt(t)} s：水平方向匀速，x = v₀t = {fmt(x, 1)} m；竖直方向自由落体，下落 y = ½gt² = {fmt(y, 1)} m，vᵧ = gt = {fmt(vy, 1)} m/s。{compare === 'on' ? '绿球和你同一高度、同时释放，看它的竖直分速度箭头：始终和你的 vᵧ 一样长。' : '打开「对照小球」，看看同时自由下落的小球会怎样。'}</>,
        mood: 'think',
      };
    }
    return { text: '点「重置小球」再发射一次，或者改高度、换星球试试。', mood: 'happy' };
  };
  const talk = note ?? guide();
  const summary = tasks[0].done && tasks[1].done && tasks[2].done && !shot && !note
    ? { text: <>结论：平抛 = 水平方向匀速直线运动 + 竖直方向自由落体运动，两个方向互不影响、同时进行。飞行时间只由高度和 g 决定（t = √(2h/g)），与初速度无关；射程 x = v₀t 与初速度成正比；落地速度是 v₀ 与 vᵧ 的合成，tanθ = vᵧ/v₀。</>, mood: 'wow' as const }
    : null;
  const say = summary ? summary.text : talk.text;
  const mood = summary ? summary.mood : talk.mood;

  return (
    <ItemShell
      id="projectile"
      stage={
        <Stage3D
          views={[
            { label: '侧视', az: 0, el: 6, dist: 15, target: [0.2, 1.6, 0] },
            { label: '斜视', az: 32, el: 22, dist: 15, target: [0.4, 1.2, 0] },
            { label: '俯视', az: 0, el: 72, dist: 13, target: [0.4, 0, 0] },
          ]}
          background={planet.sky}
          overlay={
            <>
              <div className="hud" style={{ left: 'auto', right: 10, top: 46, gridTemplateColumns: 'auto auto' }}>
                <span className="hud-chip">v₀ <b>{fmt(shot ? shot.v0 : v0c, 1)}</b> m/s</span>
                <span className="hud-chip">t <b>{fmt(t)}</b> s</span>
                <span className="hud-chip">x <b>{fmt(x, 1)}</b> m</span>
                <span className="hud-chip">下落 y <b>{fmt(y, 1)}</b> m</span>
                <span className="hud-chip">vᵧ <b>{fmt(vy, 1)}</b> m/s</span>
                <span className="hud-chip">速度 v <b>{fmt(speed, 1)}</b> m/s</span>
                <span className="hud-chip">tanθ <b>{shot && shot.v0 > 0 ? fmt(vy / shot.v0) : '—'}</b></span>
                <span className={`hud-chip ${miss !== null && Math.abs(miss) < 3 ? 'ok' : miss !== null ? 'warn' : ''}`}>离目标 <b>{miss !== null ? fmt(Math.abs(miss), 1) : '—'}</b> m</span>
                <span className="hud-chip" style={{ gridColumn: '1 / -1', background: '#fff', color: '#15141A', border: '1.5px solid #15141A' }}>
                  {decompose === 'on' && <><i style={{ color: '#2F5BEA' }}>●</i> 水平：间距相等　<i style={{ color: '#FF5B24' }}>●</i> 竖直：间距越来越大</>}
                  {decompose === 'on' && compare === 'on' && '　'}
                  {compare === 'on' && <><i style={{ color: '#17A673' }}>●</i> 绿球：同时自由下落</>}
                  {decompose === 'off' && compare === 'off' && '分解和对照小球都关掉了'}
                </span>
              </div>
              <div ref={setLayer} className="stage-ui" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }} />
            </>
          }
        >
          <Scene layer={layer} h={h} g={g} planet={planet} pull={pull} setPull={(p) => setV0(Math.round(((p / PULLMAX) * VMAX) * 10) / 10)} shot={shot} onFire={fire} target={target} decompose={decompose === 'on'} compare={compare === 'on'} ghosts={recs.slice(-4).filter((r) => r.id !== shot?.id)} vmax={vmax} shotColor={shot?.landed ? (recs.find((r) => r.id === shot.id)?.color ?? '#15141A') : '#F0A800'} />
        </Stage3D>
      }
      say={say}
      mood={mood}
      tasks={tasks}
      controls={
        <>
          <button type="button" className="btn sm sun" onClick={() => !flying && fire(v0c)} disabled={flying}>发射</button>
          {shot && <button type="button" className="btn sm" onClick={() => { sfx.tap(); setShot(null); setNote(null); }} disabled={flying}>重置小球</button>}
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setRecs([]); setShot(null); setNote(null); }}>清空记录</button>
          <Slider label="初速度 v₀" value={v0c} min={2} max={vmax} step={0.5} unit="m/s" format={(v) => fmt(v, 1)} onChange={(v) => { setV0(v); if (!flying) setShot(null); setNote(null); }} color="var(--orange)" />
          <Slider label="抛出高度 h" value={h} min={5} max={40} unit="m" onChange={(v) => { setH(v); setShot(null); setNote(null); }} color="var(--cobalt)" />
          <Seg value={grav} onChange={(k) => { setGrav(k); setShot(null); setNote(null); }} options={GRAV.map((p) => [p.key, `${p.name} g=${p.g}`] as [GravKey, string])} />
          <Seg value={decompose} onChange={setDecompose} options={[['on', '显示分解'], ['off', '隐藏分解']]} />
          <Seg value={compare} onChange={setCompare} options={[['on', '对照小球'], ['off', '不要对照']]} />
          <div style={{ flexBasis: '100%' }}>
            <Records recs={recs} h={h} g={g} T={T} vmax={vmax} />
          </div>
        </>
      }
      readout={
        <Readout items={[
          ['初速度 v₀', `${fmt(shot ? shot.v0 : v0c, 1)} m/s`],
          ['飞行时间 t', `${fmt(t)} s`],
          ['水平位移 x', `${fmt(x, 1)} m`],
          ['速度 v', `${fmt(speed, 1)} m/s`],
        ]} />
      }
      side={
        <Problem
          q="小球从 20 m 高的平台以 10 m/s 的速度水平抛出（g 取 10 m/s²），求落地时间、水平距离和落地速度的大小。"
          fields={[{ label: 't', answer: 2, unit: 's' }, { label: 'x', answer: 20, unit: 'm' }, { label: 'v', answer: 22.4, unit: 'm/s', tol: 0.15 }]}
          hint="竖直方向就是自由落体：h = ½gt²，先求 t；落地速度是水平分速度 v₀ 和竖直分速度 vᵧ = gt 的合速度。"
          solution={<p>竖直：20 = ½ × 10 × t²，得 t = 2 s。水平：x = v₀t = 10 × 2 = 20 m。落地时 vᵧ = gt = 20 m/s，v = √(v₀² + vᵧ²) = √(100 + 400) ≈ 22.4 m/s。把高度调到 20 m、初速度拉到 10 m/s 验证。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
