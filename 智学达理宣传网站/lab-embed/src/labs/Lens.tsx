import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import { Readout, Slider } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { Block, GlassMat, GrabHint, Grabbable, Ink, PLANES, Rod, Stage3D, Toon, useStage , Label } from '../three/kit';

const K = 0.08; // world units per cm
const AXIS = 1.6; // optical axis height
const OBJ_H = 14; // cm

function classify(u: number, f: number) {
  if (Math.abs(u - f) < 0.6) return { key: 'none', name: '不成像', use: '平行光射出（探照灯）' };
  if (u < f) return { key: 'virtual', name: '正立、放大、虚像', use: '放大镜' };
  if (Math.abs(u - 2 * f) < 0.6) return { key: 'equal', name: '倒立、等大、实像', use: '测焦距' };
  if (u < 2 * f) return { key: 'enlarge', name: '倒立、放大、实像', use: '投影仪' };
  return { key: 'shrink', name: '倒立、缩小、实像', use: '照相机' };
}

function Candle({ height, flipped = false, ghost = false }: { height: number; flipped?: boolean; ghost?: boolean }) {
  const flame = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (flame.current) flame.current.scale.set(1, 1 + Math.sin(clock.elapsedTime * 18) * 0.08, 1);
  });
  const body = height * 0.8;
  const r = clamp(height * 0.12, 0.05, 0.25);
  const k = flipped ? -1 : 1;
  const op = ghost ? 0.55 : 1;
  return (
    <group scale={[1, k, 1]}>
      <mesh position={[0, body / 2, 0]}>
        <cylinderGeometry args={[r, r, body, 20]} />
        <Toon color="#F06292" opacity={op} />
        {!ghost && <Ink width={2} />}
      </mesh>
      <mesh ref={flame} position={[0, body + height * 0.11, 0]}>
        <coneGeometry args={[r * 0.7, height * 0.2, 14]} />
        <Toon color="#FFC83D" opacity={op} emissive="#FF9A1F" emissiveIntensity={0.6} />
        {!ghost && <Ink width={1.6} />}
      </mesh>
    </group>
  );
}

function Tube({ points, color, dashed = false }: { points: THREE.Vector3[]; color: string; dashed?: boolean }) {
  const geo = useMemo(() => {
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
    return new THREE.TubeGeometry(path, Math.max(2, points.length * 8), 0.022, 6, false);
  }, [points]);
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={color} transparent opacity={dashed ? 0.45 : 0.95} />
    </mesh>
  );
}

function Scene({ f, u, screen, setU, setScreen, rays }: { f: number; u: number; screen: number; setU: (v: number) => void; setScreen: (v: number) => void; rays: boolean }) {
  const stage = useStage();
  const v = Math.abs(u - f) < 0.01 ? Infinity : (u * f) / (u - f);
  const m = Number.isFinite(v) ? -v / u : 0;
  const real = Number.isFinite(v) && v > 0;
  const objX = -u * K, imgX = Number.isFinite(v) ? v * K : NaN;
  const objTop = new THREE.Vector3(objX, AXIS + OBJ_H * K, 0);
  const imgTopY = AXIS + OBJ_H * K * m;
  const focusErr = real ? Math.abs(screen - v) : Infinity;
  const blur = clamp(focusErr / 14, 0, 1);
  const scrX = screen * K;
  const far = 4.6;

  const rayPts = useMemo(() => {
    const out: { pts: THREE.Vector3[]; color: string; dashed?: boolean }[] = [];
    const lensTop = new THREE.Vector3(0, objTop.y, 0);
    const F2 = new THREE.Vector3(f * K, AXIS, 0);
    const dir1 = F2.clone().sub(lensTop).normalize();
    const end1 = lensTop.clone().add(dir1.multiplyScalar((far - lensTop.x) / dir1.x));
    out.push({ pts: [objTop, lensTop, end1], color: '#FFB21F' });
    const c = new THREE.Vector3(0, AXIS, 0);
    const dir2 = c.clone().sub(objTop).normalize();
    const end2 = objTop.clone().add(dir2.multiplyScalar((far - objTop.x) / dir2.x));
    out.push({ pts: [objTop, end2], color: '#2F5BEA' });
    if (!real && Number.isFinite(v)) {
      const vi = new THREE.Vector3(imgX, imgTopY, 0);
      out.push({ pts: [lensTop, vi], color: '#6B6874', dashed: true }, { pts: [c, vi], color: '#6B6874', dashed: true });
    }
    return out;
  }, [f, objTop.x, objTop.y, real, v, imgX, imgTopY]);

  const dragAlong = (set: (cm: number) => void, sign: number, lo: number, hi: number) => (e: Parameters<typeof stage.grab>[0]) => {
    sfx.tap();
    stage.grab(e, (ev) => {
      const p = stage.project(ev.clientX, ev.clientY, new THREE.Vector3(0, AXIS, 0), PLANES.frontOrGround);
      if (!p) return;
      const cm = Math.round(clamp((sign * p.x) / K, lo, hi));
      set(cm);
      sfx.tick(cm / hi);
    });
  };

  const imgH = OBJ_H * K * Math.abs(m);
  const screenImg = real && imgH > 0.02 ? Math.min(imgH, 1.5) : 0;

  return (
    <>
      {/* bench */}
      <Block size={[10, 0.16, 0.7]} position={[0, 0.08, 0]} color="#C98B5A" />
      {Array.from({ length: 13 }, (_, i) => (
        <Block key={i} size={[0.025, 0.02, 0.3]} position={[(i - 6) * 10 * K, 0.17, 0.2]} color="#15141A" ink={0} />
      ))}
      {/* optical axis */}
      <Rod from={[-5, AXIS, 0]} to={[5, AXIS, 0]} r={0.008} color="#6B6874" ink={0} />
      {[f, 2 * f].flatMap((d, i) => [-1, 1].map((s) => (
        <group key={`${i}${s}`} position={[s * d * K, AXIS, 0]}>
          <mesh>
            <sphereGeometry args={[0.06, 12, 8]} />
            <Toon color={i ? '#7B5CFF' : '#FFB21F'} />
            <Ink width={1.4} />
          </mesh>
          <Label center position={[0, -0.22, 0]} style={{ pointerEvents: 'none' }}><span className="hud-label">{i ? '2F' : 'F'}</span></Label>
        </group>
      )))}
      {/* lens */}
      <group position={[0, AXIS, 0]}>
        <mesh scale={[0.14, 1.2, 1.2]} renderOrder={2}>
          <sphereGeometry args={[1, 40, 24]} />
          <GlassMat tint="#BDE3FF" opacity={0.38} />
          <Ink glass width={2.4} />
        </mesh>
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[1.2, 0.035, 8, 48]} />
          <Toon color="#3A3843" />
        </mesh>
      </group>
      <Rod from={[0, 0.16, 0]} to={[0, AXIS - 1.2, 0]} r={0.05} color="#3A3843" />
      {rays && rayPts.map((r, i) => <Tube key={i} points={r.pts} color={r.color} dashed={r.dashed} />)}
      {/* object candle */}
      <Grabbable onGrab={dragAlong(setU, -1, 4, 60)}>
        <group position={[objX, AXIS, 0]}>
          <Candle height={OBJ_H * K} />
          <mesh position={[0, 0.5, 0]}><boxGeometry args={[0.7, 1.6, 0.7]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
          <group position={[0, 0.5, 0]}><GrabHint r={0.3} /></group>
        </group>
        <Rod from={[objX, 0.16, 0]} to={[objX, AXIS, 0]} r={0.035} color="#3A3843" />
      </Grabbable>
      {/* virtual image */}
      {!real && Number.isFinite(v) && imgX > -5 && (
        <group position={[imgX, AXIS, 0]}>
          <Candle height={Math.min(imgH, 2.4)} ghost />
          <Label center position={[0, Math.min(imgH, 2.4) + 0.3, 0]} style={{ pointerEvents: 'none' }}><span className="hud-label">虚像（透过透镜看）</span></Label>
        </group>
      )}
      {/* real image ghost where it forms */}
      {real && rays && imgX < 5 && (
        <group position={[imgX, AXIS, 0]}><Candle height={Math.min(imgH, 1.5)} flipped ghost /></group>
      )}
      {/* light screen */}
      <Grabbable onGrab={dragAlong(setScreen, 1, 5, 60)}>
        <group position={[scrX, 0, 0]}>
          <Block size={[0.06, 2.6, 2]} position={[0, AXIS, 0]} color="#FFFDF8" />
          <Rod from={[0, 0.16, 0]} to={[0, AXIS - 1.3, 0]} r={0.035} color="#3A3843" />
          {screenImg > 0 && (
            <group position={[-0.04, AXIS, 0]} rotation={[0, -Math.PI / 2, 0]}>
              <mesh position={[0, -screenImg * 0.4, 0.001]} scale={[1 + blur * 3, 1 + blur, 1]}>
                <planeGeometry args={[clamp(screenImg * 0.24, 0.06, 0.4), screenImg * 0.8]} />
                <meshBasicMaterial color="#F06292" transparent opacity={clamp(1 - blur * 0.9, 0.08, 1)} />
              </mesh>
              <mesh position={[0, -screenImg * 0.9, 0.002]} scale={1 + blur * 3}>
                <circleGeometry args={[clamp(screenImg * 0.08, 0.03, 0.15), 16]} />
                <meshBasicMaterial color="#FFC83D" transparent opacity={clamp(1 - blur * 0.9, 0.08, 1)} />
              </mesh>
            </group>
          )}
          <Label center position={[0, AXIS + 1.55, 0]} style={{ pointerEvents: 'none' }}><span className="hud-label">光屏 ↔</span></Label>
        </group>
      </Grabbable>
    </>
  );
}

export default function Lens() {
  const [f, setF] = useState(15);
  const [u, setU] = useState(45);
  const [screen, setScreen] = useState(25);
  const [rays, setRays] = useState(true);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const { tasks, complete } = useTasks('lens', ['在光屏上接到一个倒立缩小的像', '在光屏上接到一个倒立放大的像', '找到光屏接不到、只能用眼睛看的虚像', '算出练一练里的答案']);

  const v = Math.abs(u - f) < 0.01 ? Infinity : (u * f) / (u - f);
  const m = Number.isFinite(v) ? -v / u : 0;
  const cls = classify(u, f);
  const real = Number.isFinite(v) && v > 0;
  const sharp = real && Math.abs(screen - v) < 2.5;

  useEffect(() => {
    const mark = (k: string) => {
      if (seen.has(k)) return;
      setSeen(new Set(seen).add(k));
      sfx.ding();
      if (k === 'shrink') complete(0);
      if (k === 'enlarge') complete(1);
      if (k === 'virtual') complete(2);
    };
    if (sharp && (cls.key === 'shrink' || cls.key === 'enlarge')) mark(cls.key);
    if (cls.key === 'virtual') mark('virtual');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharp, cls.key]);

  return (
    <ItemShell
      id="lens"
      stage={
        <Stage3D
          views={[
            { label: '斜视', az: 24, el: 16, dist: 11, target: [0, 1.4, 0] },
            { label: '侧视', az: 0, el: 4, dist: 11, target: [0, 1.5, 0] },
            { label: '从光屏看', az: 78, el: 8, dist: 9, target: [1, 1.5, 0] },
          ]}
          background="#2A2838"
          overlay={
            <div className="hud">
              <span className={`hud-chip ${sharp ? 'ok' : ''}`}>{!real ? cls.name : sharp ? `清晰 · ${cls.name}` : '光屏上的像模糊'}</span>
              {rays && <span className="hud-chip" style={{ background: '#FFB21F', color: '#15141A' }}>平行光 → 过焦点</span>}
              {rays && <span className="hud-chip" style={{ background: '#2F5BEA' }}>过光心不偏折</span>}
            </div>
          }
        >
          <Scene f={f} u={u} screen={screen} setU={setU} setScreen={setScreen} rays={rays} />
        </Stage3D>
      }
      tasks={tasks}
      mood={sharp ? 'wow' : 'think'}
      say={
        cls.key === 'none' ? '蜡烛正好在焦点上，折射光变成平行光，任何位置都接不到像。'
          : !real ? <>物距小于焦距，光屏上接不到像。透过透镜看，能看到一个<b>正立放大的虚像</b>，这就是放大镜。</>
            : sharp ? <>清晰了！现在是<b>{cls.name}</b>，像距 v = {fmt(v, 1)} cm，应用：{cls.use}。</>
              : <>光屏上的像是模糊的。拖动光屏前后移动，找到最清晰的位置（1/u + 1/v = 1/f）。</>
      }
      controls={
        <>
          <Slider label="焦距 f" value={f} min={8} max={25} unit="cm" onChange={setF} color="var(--yellow)" />
          <Slider label="物距 u" value={u} min={4} max={60} unit="cm" onChange={setU} color="var(--pink)" />
          <Slider label="光屏位置" value={screen} min={5} max={60} unit="cm" onChange={setScreen} color="var(--ink)" />
          <button type="button" className={`btn sm ${rays ? 'is-on sun' : ''}`} onClick={() => { sfx.tap(); setRays((r) => !r); }}>光路</button>
        </>
      }
      readout={
        <Readout items={[
          ['物距 u', `${u} cm`],
          ['像距 v', real ? `${fmt(v, 1)} cm` : Number.isFinite(v) ? `${fmt(v, 1)} cm（虚）` : '—'],
          ['放大率', Number.isFinite(v) ? `${fmt(Math.abs(m), 2)} 倍` : '—'],
          ['应用', cls.use],
        ]} />
      }
      side={
        <Problem
          q="用焦距 10 cm 的凸透镜做实验，蜡烛放在距透镜 15 cm 处，光屏应放在距透镜多远处才能接到清晰的像？像是放大还是缩小的？（放大填 1，缩小填 0）"
          fields={[{ label: 'v', answer: 30, unit: 'cm' }, { label: '放大?', answer: 1, tol: 0 }]}
          hint="f < u < 2f，先判断像的性质，再用 1/u + 1/v = 1/f。"
          solution={<p>1/15 + 1/v = 1/10，得 v = 30 cm。u 在 f 和 2f 之间，成倒立放大的实像（投影仪）。把焦距调到 10、物距调到 15 验证。</p>}
          onSolved={() => complete(3)}
        />
      }
    />
  );
}
