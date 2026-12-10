import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, useTasks } from '../components/ItemShell';
import { Readout } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { Block, Glass, GrabHint, Grabbable, Liquid, PLANES, profiles, Rod, Stage3D, Toon, useStage , Label } from '../three/kit';

type Holder = 'acid' | 'water';
type State = { acid: number; water: number; temp: number; mixed: number; splatter: number; order: 'none' | 'acid-into-water' | 'water-into-acid' };

const BEAKER = profiles.beaker(1.1, 1.9);
const CYL = profiles.cylinder(0.34, 2.1);
const HOME: Record<Holder, THREE.Vector3> = { acid: new THREE.Vector3(-2.8, 0, 0.3), water: new THREE.Vector3(2.8, 0, 0.3) };
const MOUTH = 2.1; // cylinder height

const ACID_C = '#F1E2A0', WATER_C = '#A8D8F8', MIX_C = '#CFE8D4';

function Scene({ s, held, setHeld, pos, setPos, pouringOf, rod, boom }: {
  s: State; held: Holder | null; setHeld: (h: Holder | null) => void;
  pos: Record<Holder, THREE.Vector3>; setPos: (h: Holder, p: THREE.Vector3) => void;
  pouringOf: (h: Holder) => boolean; rod: boolean; boom: boolean;
}) {
  const stage = useStage();
  const steam = useRef<THREE.Group>(null);
  const drops = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (steam.current) {
      steam.current.visible = s.temp > 60;
      steam.current.children.forEach((c, i) => {
        const t = (clock.elapsedTime * 0.6 + i * 0.33) % 1;
        c.position.y = 2.1 + t * 1.6;
        c.scale.setScalar(0.4 + t * 0.9);
        ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - t);
      });
    }
    if (drops.current) {
      drops.current.visible = s.splatter > 0;
      drops.current.children.forEach((c, i) => {
        const a = (i / 18) * Math.PI * 2;
        const d = 0.6 + s.splatter * 2.4;
        c.position.set(Math.cos(a) * d, 1.6 + Math.sin(i * 1.7) * 0.6 + s.splatter * 1.4 - s.splatter * s.splatter * 1.6, Math.sin(a) * d * 0.7);
      });
    }
  });

  const grab = (h: Holder) => (e: Parameters<typeof stage.grab>[0]) => {
    if ((h === 'acid' ? 1 - s.acid : 1 - s.water) <= 0) return;
    sfx.tap();
    setHeld(h);
    const origin = new THREE.Vector3(0, 2.6, 0.3);
    stage.grab(e, (ev) => {
      const p = stage.project(ev.clientX, ev.clientY, origin, PLANES.front);
      if (p) setPos(h, new THREE.Vector3(clamp(p.x, -3.6, 3.6), clamp(p.y - 1, 0, 2.4), 0.3));
    }, () => {
      setHeld(null);
      setPos(h, HOME[h].clone());
    });
  };

  const fill = s.acid * 0.42 + s.water * 0.62; // fraction of beaker height
  const level = 0.06 + fill * 1.75;
  const wrongLayer = s.order === 'water-into-acid' && s.acid > 0 && s.water > 0;
  const mixColor = useMemo(() => new THREE.Color(s.acid > 0 && s.water > 0 ? MIX_C : s.acid > 0 ? ACID_C : WATER_C).lerp(new THREE.Color('#FFB07A'), clamp((s.temp - 40) / 80, 0, 0.5)), [s.acid, s.water, s.temp]);

  const cylinder = (h: Holder) => {
    const left = h === 'acid' ? 1 - s.acid : 1 - s.water;
    const p = pos[h];
    const pouring = pouringOf(h);
    const sign = h === 'acid' ? -1 : 1; // acid tips to the right (negative z rotation)
    const tilt = pouring ? sign * 1.75 : held === h ? sign * 0.3 : 0;
    return (
      <Grabbable key={h} onGrab={grab(h)} enabled={left > 0}>
        <group position={p} rotation={[0, 0, tilt]}>
          {left > 0.01 && <Liquid profile={CYL} level={0.08 + left * 1.85} color={h === 'acid' ? ACID_C : WATER_C} opacity={0.9} inset={0.03} />}
          <Glass profile={CYL} />
          <mesh position={[0, 1, 0]}><boxGeometry args={[1, 2.4, 1]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
          {h === 'acid' && (
            <mesh position={[0, 1.2, 0.36]} rotation={[0, 0, Math.PI / 4]}>
              <planeGeometry args={[0.34, 0.34]} />
              <meshBasicMaterial color="#FFD43B" side={THREE.DoubleSide} />
            </mesh>
          )}
          {!held && left > 0 && s.acid + s.water === 0 && <group position={[0, 1.1, 0]}><GrabHint r={0.5} /></group>}
        </group>
        <Label position={[HOME[h].x, -0.25, 1.2]} center style={{ pointerEvents: 'none' }}>
          <span className="hud-label">{h === 'acid' ? '浓硫酸 98%' : '水'}</span>
        </Label>
      </Grabbable>
    );
  };

  const pouringH = (['acid', 'water'] as Holder[]).find((h) => pouringOf(h));
  const streamFrom = pouringH ? new THREE.Vector3(pos[pouringH].x + (pouringH === 'acid' ? 1 : -1) * MOUTH, pos[pouringH].y + 0.35, 0.3) : null;

  return (
    <group>
      <Block size={[9, 0.25, 4]} position={[0, -0.125, 0]} color="#E9DCC4" />
      {/* beaker */}
      <group position={[0, 0, 0]}>
        {wrongLayer ? (
          <>
            <Liquid profile={BEAKER} level={0.06 + s.acid * 0.42 * 1.75} color={ACID_C} opacity={0.92} />
            <mesh position={[0, 0.06 + s.acid * 0.42 * 1.75 + (s.water * 0.62 * 1.75) / 2, 0]}>
              <cylinderGeometry args={[1.06, 1.06, s.water * 0.62 * 1.75, 40]} />
              <Toon color={s.temp > 100 ? '#FFB07A' : WATER_C} opacity={0.85} />
            </mesh>
          </>
        ) : (
          s.acid + s.water > 0 && <Liquid profile={BEAKER} level={level} color={mixColor} opacity={0.9} />
        )}
        <Glass profile={BEAKER} />
        {rod && <Rod from={[0.5, 0.1, 0.1]} to={[-0.1, 2.7, 0.2]} r={0.04} color="#CFEFFF" ink={1.6} />}
        <group ref={steam}>
          {[0, 1, 2].map((i) => (
            <mesh key={i} position={[-0.4 + i * 0.4, 2.1, 0]}>
              <sphereGeometry args={[0.25, 12, 8]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.6} depthWrite={false} />
            </mesh>
          ))}
        </group>
        <group ref={drops}>
          {Array.from({ length: 18 }, (_, i) => (
            <mesh key={i}>
              <sphereGeometry args={[0.07 + (i % 3) * 0.03, 10, 8]} />
              <Toon color="#F4D96A" />
            </mesh>
          ))}
        </group>
      </group>
      {/* thermometer */}
      <group position={[0.75, 0.12, -0.4]} rotation={[0, 0, -0.12]}>
        <mesh position={[0, 1.6, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 3, 12]} />
          <Toon color="#FFFFFF" opacity={0.8} />
        </mesh>
        <mesh position={[0, 0.1 + clamp(s.temp, 0, 160) / 160 * 1.5, 0]}>
          <cylinderGeometry args={[0.035, 0.035, 0.2 + clamp(s.temp, 0, 160) / 160 * 3, 8]} />
          <meshBasicMaterial color={s.temp > 80 ? '#E2392B' : s.temp > 50 ? '#FF9A3D' : '#2F5BEA'} />
        </mesh>
        <mesh position={[0, 0.05, 0]}>
          <sphereGeometry args={[0.12, 12, 8]} />
          <meshBasicMaterial color={s.temp > 80 ? '#E2392B' : s.temp > 50 ? '#FF9A3D' : '#2F5BEA'} />
        </mesh>
      </group>
      {streamFrom && (
        <Rod from={[streamFrom.x, streamFrom.y, streamFrom.z]} to={[rod ? 0.1 : (streamFrom.x > 0 ? 0.3 : -0.3), level, 0.2]} r={0.035}
          color={pouringH === 'acid' ? '#E7CF6E' : '#7CC4FF'} ink={0} />
      )}
      {cylinder('acid')}
      {cylinder('water')}
      {boom && <Label position={[0, 3.6, 0]} center style={{ pointerEvents: 'none' }}><span className="hud-chip warn" style={{ fontSize: 15 }}>酸液飞溅！</span></Label>}
    </group>
  );
}

export default function Dilution() {
  const [held, setHeld] = useState<Holder | null>(null);
  const [pos, setPosState] = useState<Record<Holder, THREE.Vector3>>({ acid: HOME.acid.clone(), water: HOME.water.clone() });
  const [first, setFirst] = useState<Holder | null>(null);
  const [s, setS] = useState<State>({ acid: 0, water: 0, temp: 20, mixed: 0, splatter: 0, order: 'none' });
  const [stirring, setStirring] = useState(0);
  const [rod, setRod] = useState(false);
  const [boom, setBoom] = useState(false);
  const [run, setRun] = useState(0);
  const finished = useRef(false);
  const stirredWhilePouring = useRef(false);
  const [say, setSay] = useState<React.ReactNode>('桌上有一量筒浓硫酸（左）和一量筒水（右）。把量筒拖到烧杯上方就会倾倒。先倒哪一个？');
  const [mood, setMood] = useState<'happy' | 'oops' | 'wow' | 'think'>('think');
  const { tasks, complete } = useTasks('dilution', ['试一次「水倒进浓硫酸」，看看会发生什么', '用正确的方法完成稀释：酸入水', '稀释时用玻璃棒引流并不断搅拌', '让溶液温度不超过 60 ℃']);

  const setPos = (h: Holder, p: THREE.Vector3) => setPosState((ps) => ({ ...ps, [h]: p }));
  const pouringOf = (h: Holder) => held === h && Math.abs(pos[h].x + (h === 'acid' ? 1 : -1) * MOUTH) < 1.1 && pos[h].y > 1.2;
  const amount = (h: Holder) => (h === 'acid' ? 1 - s.acid : 1 - s.water);

  useRaf(true, (dt) => {
    let { acid, water, temp, mixed, splatter, order } = s;
    let changed = false;
    if (held && pouringOf(held) && amount(held) > 0) {
      const rate = (held === 'acid' ? 0.18 : 0.35) * dt * (rod && held === 'acid' ? 0.8 : 1);
      if (held === 'acid') acid = Math.min(1, acid + rate);
      else water = Math.min(1, water + rate);
      const f = first ?? held;
      if (!first) setFirst(held);
      if (order === 'none' && acid > 0 && water > 0) order = f === 'water' ? 'acid-into-water' : 'water-into-acid';
      if (Math.random() < 0.3) sfx.pour(0.12);
      if (held === 'acid' && stirring > 0) stirredWhilePouring.current = true;
      changed = true;
    }
    if (acid > 0 && water > 0) {
      const newly = Math.min(acid, water) - mixed;
      if (newly > 0) {
        mixed += newly;
        temp += (newly * (order === 'water-into-acid' ? 320 : 95)) / (stirring > 0 ? 1.7 : 1);
        if (order === 'water-into-acid' && temp > 100) splatter = Math.min(1, splatter + dt * 2);
        changed = true;
      }
    }
    if (splatter > 0 && order === 'water-into-acid') { splatter = Math.min(1, splatter + dt * 0.8); changed = true; }
    if (temp > 20.1) { temp -= (temp - 20) * 0.04 * dt; changed = true; }
    if (stirring > 0) setStirring((v) => Math.max(0, v - dt));
    if (changed) setS({ acid, water, temp, mixed, splatter, order });
    if (splatter > 0.2 && !boom) {
      setBoom(true);
      sfx.sizzle(1.2);
      sfx.boom();
      setMood('oops');
      complete(0);
      setSay(<><b>危险！</b>水的密度比浓硫酸小，浮在酸的表面，放出的热量集中在表层，水瞬间沸腾，带着酸液飞溅出来。真实实验中这会造成严重烧伤。正确做法：<b>酸入水，沿器壁或玻璃棒慢慢倒，并不断搅拌。</b></>);
    }
    if (order === 'acid-into-water' && acid >= 0.999 && water >= 0.999 && !finished.current) {
      finished.current = true;
      complete(1);
      if (rod && stirredWhilePouring.current) complete(2);
      if (temp <= 60) complete(3);
      sfx.success();
      setMood('wow');
      setSay(temp <= 60 ? '稀释成功，温度也控制住了。浓硫酸密度大，倒入水中会自动下沉，热量被大量的水吸收、散开。'
        : <>稀释完成，但温度到了 {fmt(temp, 0)} ℃。倒得慢一点、边倒边点「搅拌」能让热量散得更快。</>);
    }
  });

  const reset = () => {
    setS({ acid: 0, water: 0, temp: 20, mixed: 0, splatter: 0, order: 'none' });
    setFirst(null);
    setBoom(false);
    setRod(false);
    setMood('think');
    finished.current = false;
    stirredWhilePouring.current = false;
    setRun((r) => r + 1);
    setSay('重新开始。想一想：应该先在烧杯里放水，还是放浓硫酸？');
  };

  return (
    <ItemShell
      id="dilution"
      stage={
        <div className={boom ? 'shake' : undefined}>
          <Stage3D
            key={run}
            views={[
              { label: '斜视', az: 0, el: 20, dist: 12, target: [0, 1.4, 0] },
              { label: '俯视', az: 0, el: 62, dist: 9, target: [0, 0.8, 0] },
              { label: '侧视', az: 50, el: 10, dist: 11, target: [0, 1.3, 0] },
            ]}
            background="#F3ECE6"
            overlay={
              <div className="hud">
                <span className={`hud-chip ${s.temp > 80 ? 'warn' : ''}`}>温度 <b>{fmt(s.temp, 0)}</b> ℃</span>
                {s.order !== 'none' && <span className={`hud-chip ${s.order === 'acid-into-water' ? 'ok' : 'warn'}`}>{s.order === 'acid-into-water' ? '酸入水' : '水入酸'}</span>}
                {stirring > 0 && <span className="hud-chip">搅拌中</span>}
              </div>
            }
          >
            <Scene s={s} held={held} setHeld={setHeld} pos={pos} setPos={setPos} pouringOf={pouringOf} rod={rod} boom={boom} />
          </Stage3D>
        </div>
      }
      tasks={tasks}
      say={say}
      mood={mood}
      controls={
        <>
          <button type="button" className={`btn sm ${rod ? 'is-on sun' : ''}`} onClick={() => { sfx.tap(); setRod((r) => !r); }}>{rod ? '玻璃棒引流中' : '插入玻璃棒'}</button>
          <button type="button" className="btn sm sky" onClick={() => { sfx.pour(0.4); setStirring(2.5); }} disabled={s.acid + s.water === 0}>搅拌</button>
          <button type="button" className="btn sm" onClick={reset}>重新做</button>
        </>
      }
      readout={
        <Readout items={[
          ['温度', `${fmt(s.temp, 0)} ℃`],
          ['已加酸', `${Math.round(s.acid * 100)}%`],
          ['已加水', `${Math.round(s.water * 100)}%`],
          ['顺序', s.order === 'none' ? '—' : s.order === 'acid-into-water' ? '酸入水 ✔' : '水入酸 ✘'],
        ]} />
      }
      side={
        <div className="card">
          <h3>为什么一定是酸入水</h3>
          <p style={{ fontSize: 14 }}>
            浓硫酸密度约 1.84 g/cm³，比水大得多。<br />
            <b>酸入水</b>：酸下沉，热量分散在大量水中。<br />
            <b>水入酸</b>：水浮在表面，局部沸腾，酸液飞溅。<br />
            口诀：<b>酸入水，沿器壁，慢慢倒，不断搅。</b>
          </p>
        </div>
      }
    />
  );
}
