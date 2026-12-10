import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Seg, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { Arrow, Block, GlassMat, GrabHint, Grabbable, Ink, PLANES, Stage3D, Toon, useStage } from '../three/kit';

/*
 * 单位约定（相对单位，但自洽）：
 *   质量 m 以 1.6×10⁻²⁶ kg 为 1 个单位，电荷量 q 以 1.6×10⁻¹⁸ C 为 1 个单位，
 *   速度 v 以 10⁶ m/s 为 1 个单位，磁感应强度 B 用 T。
 *   于是 r = mv/(qB) 的数值正好是厘米，T = 2πm/(qB) 的数值是 2π×10 ns，
 *   动能 Ek = ½mv² 的数值是 0.008·m·v² pJ。
 */
const CM = 0.04; // 1 cm = 0.04 世界单位
const NS_PER_SEC = 26; // 动画放慢：屏幕 1 秒 = 26 ns
const FX0 = 0, FX1 = 6, FH = 3; // 边界磁场：x∈[0,6]，y∈[-3,3]
const WIDE_X0 = -3.2; // 匀强磁场（整圈/螺旋）时磁场向左延伸
const MUZZLE = -0.8; // 粒子枪口 x
const GUN_X = -2.2;
const DEEP = 4.2; // 螺旋线时磁场沿 z 方向的深度
const COLORS = ['#2F5BEA', '#17A673', '#7B5CFF', '#E2392B'];

type Mode = 'edge' | 'full' | 'helix';
type Run = {
  id: number; mode: Mode; t: number; v: number; vp: number; vpar: number; inc: number;
  B: number; q: number; m: number; gunY: number; done: boolean; trail: THREE.Vector3[]; inField: number;
};
type Outcome = { kind: 'half' | 'full' | 'helix' | 'out'; hitY: number; inField: number; side: string };
type Rec = { id: number; mode: Mode; v: number; m: number; q: number; B: number; r: number; T: number; f: number; color: string };
type Note = { text: React.ReactNode; mood: 'happy' | 'wow' | 'think' | 'oops' };

const radiusCm = (m: number, vp: number, q: number, B: number) => (m * vp) / (Math.abs(q) * B);
const periodNs = (m: number, q: number, B: number) => (20 * Math.PI * m) / (Math.abs(q) * B);
const freqMHz = (m: number, q: number, B: number) => 1000 / periodNs(m, q, B);
const kineticPj = (m: number, v: number) => 0.008 * m * v * v;

/** 3D 锚点上的文字标签：直接改 overlay 里的 DOM 节点，不用 drei 的 Html（StrictMode 下它会报 React 警告）。 */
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
    d.style.cssText = `position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;font-size:${size}px;font-weight:900;${box ? '' : `color:${color ?? '#fff'};text-shadow:0 0 3px #15141A,0 0 3px #15141A,0 0 3px #15141A;`}`;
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

/** 走过的轨迹。 */
function Trail({ points, color, r = 0.05 }: { points: THREE.Vector3[]; color: string; r?: number }) {
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), Math.min(400, points.length * 2), r, 6, false);
  }, [points]);
  useEffect(() => () => geo?.dispose(), [geo]);
  if (!geo) return null;
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

/** 一段折线（预测轨道）。 */
function Curve3({ pts, color, opacity = 1, r = 0.02 }: { pts: THREE.Vector3[]; color: string; opacity?: number; r?: number }) {
  const geo = useMemo(() => {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    return new THREE.TubeGeometry(path, Math.max(2, pts.length * 2), r, 6, false);
  }, [pts, r]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={color} transparent opacity={opacity} />
    </mesh>
  );
}

type Shot = Run & { x: number; y: number; z: number; vx: number; vy: number; rot: number; inF: boolean; exitY: number | null; color: string };

/** 推进 dtNs 纳秒。磁场垂直纸面向里：正电荷逆时针转，负电荷顺时针转。 */
function advance(s: Shot, dtNs: number): { s: Shot; out: Outcome | null } {
  const n = Math.max(1, Math.ceil(dtNs / 0.25)), h = dtNs / n;
  let { x, y, z, vx, vy, rot, inF, exitY } = s;
  let inField = s.inField;
  const inside = () => (s.mode === 'edge' ? x >= FX0 && x <= FX1 && Math.abs(y) <= FH : true);
  for (let i = 0; i < n; i++) {
    if (inside()) {
      const om = (s.q * s.B) / s.m, th = om * h, c = Math.cos(th), sn = Math.sin(th);
      const nvx = vx * c - vy * sn, nvy = vx * sn + vy * c; // 速度方向转过 th
      const nx = x + (vx * sn + vy * (c - 1)) / om, ny = y + (vy * sn + vx * (1 - c)) / om; // 圆弧上的精确位置
      vx = nvx; vy = nvy; x = nx; y = ny; rot += Math.abs(th); inF = true; inField += h;
    } else {
      if (inF && exitY === null) exitY = y;
      x += vx * h; y += vy * h;
    }
    z -= s.vpar * h;
  }
  const t = s.t + dtNs;
  const trail = [...s.trail];
  const last = trail[trail.length - 1];
  if (!last || Math.hypot(last.x - x * CM, last.y - y * CM, last.z - z * CM) > 0.006) trail.push(new THREE.Vector3(x * CM, y * CM, z * CM));
  let out: Outcome | null = null;
  if (s.mode === 'helix' && z <= -DEEP) out = { kind: 'helix', hitY: y, inField, side: '' };
  else if (rot >= 2 * Math.PI) out = { kind: 'full', hitY: y, inField, side: '' };
  else if (s.mode === 'edge' && inF && !inside() && (x > FX1 + 1.2 || x < FX0 - 2.4 || Math.abs(y) > FH + 1.2)) out = { kind: 'half', hitY: exitY ?? y, inField, side: x > FX1 ? '右' : x < FX0 ? '左' : y > 0 ? '上' : '下' };
  else if (!inF && (x > 9.5 || Math.abs(y) > 5)) out = { kind: 'out', hitY: y, inField, side: '' };
  else if (t > 900) out = { kind: inF ? 'full' : 'out', hitY: y, inField, side: '' };
  return { s: { ...s, t, x, y, z, vx, vy, rot, inF, inField, exitY, trail, done: !!out }, out };
}

function Scene({ mode, shots, gunY, setGunY, layer, predict }: { mode: Mode; shots: Shot[]; gunY: number; setGunY: (v: number) => void; layer: HTMLDivElement | null; predict: THREE.Vector3[] }) {
  const stage = useStage();
  const fld = mode === 'edge' ? { x0: FX0, x1: FX1, y0: -FH, y1: FH } : { x0: WIDE_X0, x1: 9.5, y0: -4.5, y1: 4.5 };
  const geo = useMemo(() => {
    const pts: number[] = [];
    const s = 0.16 * CM; // 十字的一半长：0.16 cm
    for (const z of mode === 'helix' ? [0, -DEEP * CM] : [0]) {
      for (let x = Math.ceil(fld.x0) + 0.5; x < fld.x1; x += 1) {
        for (let y = Math.ceil(fld.y0) + 0.5; y < fld.y1; y += 1) {
          const X = x * CM, Y = y * CM;
          pts.push(X - s, Y - s, z, X + s, Y + s, z, X - s, Y + s, z, X + s, Y - s, z);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [fld.x0, fld.x1, fld.y0, fld.y1, mode]);
  useEffect(() => () => geo.dispose(), [geo]);

  const grab = (e: Parameters<typeof stage.grab>[0]) => {
    const origin = new THREE.Vector3(0, gunY * CM, 0);
    stage.grab(e, (ev) => {
      const p = stage.project(ev.clientX, ev.clientY, origin, PLANES.front);
      if (!p) return;
      setGunY(Math.round(clamp(p.y / CM, -2.5, 2.5) * 2) / 2);
      sfx.stretch(0.5);
    });
  };

  return (
    <>
      <lineSegments geometry={geo}><lineBasicMaterial color="#7B5CFF" /></lineSegments>
      <mesh position={[((fld.x0 + fld.x1) / 2) * CM, 0, mode === 'helix' ? (-DEEP * CM) / 2 : 0]}>
        <boxGeometry args={[(fld.x1 - fld.x0) * CM, (fld.y1 - fld.y0) * CM, mode === 'helix' ? DEEP * CM : 0.002]} />
        <GlassMat tint="#C9B8FF" opacity={0.1} />
      </mesh>
      <Grabbable onGrab={grab}>
        <Block size={[(MUZZLE - GUN_X) * CM, 0.9 * CM, 0.9 * CM]} position={[((GUN_X + MUZZLE) / 2) * CM, gunY * CM, 0]} color="#9AA3B5" />
        <mesh position={[MUZZLE * CM, gunY * CM, 0]}>
          <sphereGeometry args={[0.02, 16, 12]} />
          <Toon color="#FFD43B" />
          <Ink width={2} />
        </mesh>
        <group position={[GUN_X * CM, gunY * CM, 0.04]}><GrabHint r={0.045} /></group>
      </Grabbable>
      {shots.map((s) => (
        <group key={s.id}>
          <Trail points={s.trail} color={s.color} r={0.3 * CM} />
          {!s.done && (
            <>
              <mesh position={[s.x * CM, s.y * CM, s.z * CM]}>
                <sphereGeometry args={[0.026, 20, 14]} />
                <Toon color={s.color} />
                <Ink width={2.2} />
              </mesh>
              <Arrow origin={[s.x * CM, s.y * CM, s.z * CM]} dir={[s.vx, s.vy, 0]} length={0.05 * s.vp + 0.04} color="#17A673" r={0.012} />
              {s.inF && <Arrow origin={[s.x * CM, s.y * CM, s.z * CM]} dir={[-s.vy * s.q, s.vx * s.q, 0]} length={0.03 * s.vp * s.B + 0.03} color="#FF5B24" r={0.012} />}
            </>
          )}
        </group>
      ))}
      {predict.length > 1 && <Curve3 pts={predict} color="#9AA3B5" opacity={0.8} r={0.16 * CM} />}
      <Label3D layer={layer} at={[((GUN_X + MUZZLE) / 2) * CM, (gunY + 1) * CM, 0]} text="粒子枪（可上下拖）" />
      <Label3D layer={layer} at={[(fld.x0 + 1.6) * CM, (fld.y1 - 0.5) * CM, 0]} text="匀强磁场 ×（垂直纸面向里）" color="#7B5CFF" />
    </>
  );
}

/** 带电粒子在匀强磁场中的运动：洛伦兹力演示、有界磁场里的半圆、匀强磁场里的整圆、斜射入的螺旋线。 */
export default function Magnetic() {
  const [mode, setMode] = useState<Mode>('edge');
  const [v, setV] = useState(2); // 10⁶ m/s
  const [m, setM] = useState(1); // 1.6×10⁻²⁶ kg
  const [q, setQ] = useState(1); // ±1.6×10⁻¹⁸ C
  const [B, setB] = useState(1); // T
  const [inc, setInc] = useState(40); // 速度与磁场垂直方向的夹角（度）
  const [gunY, setGunY] = useState(0); // cm
  const [shots, setShots] = useState<Shot[]>([]);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const idRef = useRef(1);
  const cfg = useRef({ mode, v, m, q, B, inc, gunY });
  cfg.current = { mode, v, m, q, B, inc, gunY };
  const { tasks, complete } = useTasks('magnetic', [
    '发射一次：看粒子在磁场里做匀速圆周运动',
    'm、q、B 不变，把速度加倍：半径加倍，周期不变',
    '把电荷换成负电荷：旋转方向反过来，半径和周期不变',
    '算出练一练里的答案',
  ]);

  const rNow = radiusCm(m, mode === 'helix' ? v * Math.cos((inc * Math.PI) / 180) : v, q, B);
  // 灰色细线：按当前参数预测的轨道（进入磁场后的半圈）
  const predict = useMemo(() => {
    const pts: THREE.Vector3[] = [new THREE.Vector3(MUZZLE * CM, gunY * CM, 0), new THREE.Vector3(FX0 * CM, gunY * CM, 0)];
    for (let i = 1; i <= 48; i++) {
      const th = (Math.PI * i) / 48;
      pts.push(new THREE.Vector3((FX0 + rNow * Math.sin(th)) * CM, (gunY + Math.sign(q) * rNow * (1 - Math.cos(th))) * CM, 0));
    }
    return pts;
  }, [rNow, q, gunY]);
  const TNow = periodNs(m, q, B);

  useRaf(shots.some((s) => !s.done), (dt) => {
    const next: Shot[] = [];
    for (const s of shots) {
      if (s.done) { next.push(s); continue; }
      const { s: ns, out } = advance(s, dt * NS_PER_SEC);
      next.push(ns);
      if (!out) continue;
      const rec: Rec = { id: s.id, mode: s.mode, v: s.v, m: s.m, q: s.q, B: s.B, r: radiusCm(s.m, s.vp, s.q, s.B), T: periodNs(s.m, s.q, s.B), f: freqMHz(s.m, s.q, s.B), color: s.color };
      setRecs((rs) => [...rs.slice(-3), rec]);
      if (out.kind === 'out') { sfx.fail(); setNote({ text: <>粒子没有进入磁场区域（枪口在磁场外面）。把枪口拖回磁场范围内再发射。</>, mood: 'oops' }); continue; }
      sfx.ding();
      complete(0);
      if (recs.some((p) => p.m === s.m && p.q === s.q && p.B === s.B && p.mode === s.mode && Math.abs(p.v * 2 - s.v) < 1e-9)) complete(1);
      if (recs.some((p) => p.m === s.m && p.q === -s.q && p.B === s.B && p.v === s.v && p.mode === s.mode)) complete(2);
      const r = fmt(rec.r, 2), T = fmt(rec.T, 1);
      setNote({
        text: out.kind === 'helix'
          ? <>速度斜着进入磁场：垂直于磁场的分量 v⊥ = v·cos{inc}° = <b>{fmt(s.vp, 2)}</b> 决定圆周运动的半径 r = mv⊥/(qB) = <b>{r} cm</b>；平行分量不受洛伦兹力，粒子沿磁场方向匀速前进，轨迹是<b>螺旋线</b>。</>
          : out.kind === 'full'
            ? <>粒子在磁场里转了<b>整一圈</b>：半径 r = mv/(qB) = <b>{r} cm</b>，周期 T = 2πm/(qB) = <b>{T} ns</b>。洛伦兹力始终垂直于速度，只改变方向，不改变速度大小（绿色箭头是速度，橙色是洛伦兹力）。</>
            : <>粒子垂直进入磁场后做<b>匀速圆周运动</b>，从{out.side}侧射出：半径 r = mv/(qB) = <b>{r} cm</b>，周期 T = 2πm/(qB) = <b>{T} ns</b>。洛伦兹力始终垂直于速度，只改变方向，不改变速度大小。</>,
        mood: 'wow',
      });
    }
    setShots(next);
  });

  const fire = () => {
    const c = cfg.current;
    const a = ((c.mode === 'helix' ? c.inc : 0) * Math.PI) / 180;
    const vp = c.v * Math.cos(a);
    const shot: Shot = {
      id: idRef.current++, mode: c.mode, t: 0, v: c.v, vp, vpar: c.v * Math.sin(a), inc: c.inc, B: c.B, q: c.q, m: c.m, gunY: c.gunY,
      done: false, trail: [new THREE.Vector3(MUZZLE * CM, c.gunY * CM, 0)], inField: 0, x: MUZZLE, y: c.gunY, z: 0, vx: vp, vy: 0, rot: 0, inF: false, exitY: null,
      color: COLORS[(idRef.current - 2) % COLORS.length],
    };
    sfx.zap();
    setNote(null);
    setShots((rs) => [...rs.slice(-3), shot]);
  };

  const say: React.ReactNode = note ? note.text : <>洛伦兹力 F = qvB，方向始终垂直于速度（左手定则）。按现在的参数，轨道半径 r = mv/(qB) = <b>{fmt(rNow, 2)} cm</b>，周期 T = 2πm/(qB) = <b>{fmt(TNow, 1)} ns</b>。点「发射」，再改参数对比。</>;

  return (
    <ItemShell
      id="magnetic"
      stage={
        <Stage3D
          key={mode}
          views={[
            mode === 'helix' ? { label: '斜视', az: -38, el: 24, dist: 0.86, target: [0.1, 0, -0.07] } : { label: '正视', az: 0, el: 0, dist: 0.74, target: [0.1, 0, 0] },
            mode === 'helix' ? { label: '正视', az: 0, el: 0, dist: 0.74, target: [0.1, 0, 0] } : { label: '斜视', az: -38, el: 24, dist: 0.86, target: [0.1, 0, 0] },
          ]}
          background="#EEF0FA"
          overlay={
            <>
              <div ref={setLayer} className="stage-ui" style={{ left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }} />
              <div className="hud">
                <span className="hud-chip" style={{ background: '#17A673' }}>绿色：速度 v</span>
                <span className="hud-chip" style={{ background: '#FF5B24' }}>橙色：洛伦兹力 F</span>
                {recs.map((r) => (
                  <span key={r.id} className="hud-chip" style={{ background: r.color }}>
                    v {r.v} · m {r.m} · q {r.q > 0 ? '+' : '−'}{Math.abs(r.q)} · B {r.B} → r <b>{fmt(r.r, 2)} cm</b>，T <b>{fmt(r.T, 1)} ns</b>
                  </span>
                ))}
              </div>
            </>
          }
        >
          <Scene mode={mode} shots={shots} gunY={gunY} setGunY={setGunY} layer={layer} predict={predict} />
        </Stage3D>
      }
      say={say}
      mood={note?.mood ?? 'happy'}
      tasks={tasks}
      controls={
        <>
          <Seg value={mode} onChange={(v2) => { sfx.tap(); setMode(v2); setShots([]); setNote(null); }} options={[['edge', '有界磁场'], ['full', '匀强磁场'], ['helix', '斜射入 · 螺旋线']]} />
          <Slider label="速度 v" value={v} min={1} max={4} step={0.5} unit="×10⁶ m/s" onChange={setV} color="var(--green)" />
          <Slider label="质量 m" value={m} min={1} max={3} step={1} unit="×1.6×10⁻²⁶ kg" onChange={setM} color="var(--cobalt)" />
          <Seg value={q > 0 ? 'p' : 'n'} onChange={(k) => setQ(k === 'p' ? 1 : -1)} options={[['p', '正电荷 +q'], ['n', '负电荷 −q']]} />
          <Slider label="磁感应强度 B" value={B} min={0.5} max={2} step={0.5} unit="T" onChange={setB} color="var(--violet)" />
          {mode === 'helix' && <Slider label="速度与磁场垂直方向的夹角" value={inc} min={0} max={70} step={10} unit="°" onChange={setInc} color="var(--orange)" />}
          <Slider label="枪口高度" value={gunY} min={-2.5} max={2.5} step={0.5} unit="cm" onChange={setGunY} color="var(--ink)" />
          <button type="button" className="btn sm sun" onClick={fire}>发射</button>
          <button type="button" className="btn sm ghost" onClick={() => { sfx.tap(); setShots([]); setRecs([]); setNote(null); }}>清空</button>
        </>
      }
      readout={
        <Readout items={[
          ['轨道半径 r = mv/(qB)', `${fmt(rNow, 2)} cm`],
          ['周期 T = 2πm/(qB)', `${fmt(TNow, 1)} ns`],
          ['频率 f = 1/T', `${fmt(freqMHz(m, q, B), 1)} MHz`],
          ['动能 Ek = ½mv²', `${fmt(kineticPj(m, v), 2)} pJ`],
        ]} />
      }
      side={
        <Problem
          q="一个质子（m = 1.6×10⁻²⁷ kg，q = 1.6×10⁻¹⁹ C）以 2×10⁶ m/s 的速度垂直射入磁感应强度 B = 0.5 T 的匀强磁场。（1）轨道的半径是多少 cm？（2）运动的周期是多少 ns（保留一位小数）？"
          fields={[{ label: '（1）r', answer: 4, unit: 'cm' }, { label: '（2）T', answer: 125.7, unit: 'ns' }]}
          hint="r = mv/(qB)，T = 2πm/(qB)。先约分，再把米换算成厘米、秒换算成纳秒。"
          solution={<p>（1）r = (1.6×10⁻²⁷ × 2×10⁶) ÷ (1.6×10⁻¹⁹ × 0.5) = 3.2×10⁻²¹ ÷ 8×10⁻²⁰ = 0.04 m = 4 cm。（2）T = 2π × 1.6×10⁻²⁷ ÷ (1.6×10⁻¹⁹ × 0.5) = 2π × 2×10⁻⁸ s ≈ 1.257×10⁻⁷ s = 125.7 ns。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
