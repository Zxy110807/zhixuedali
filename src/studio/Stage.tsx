/**
 * 自由实验室的 3D 舞台：一间实验室（地面、带窗的后墙、实验台），灯光随时间变化。
 * 材质、描边、玻璃器皿都复用 src/three/kit.tsx；相机、灯光、缩放自己写，
 * 因为要随环境（时间、昼夜）变化，而且要摆放很多器材。
 * 单位：1 = 10 cm。台面在 y = 0，x 向右，z 朝向观察者。
 */
import { Canvas, events as domEvents, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { dragFrom, cancelDrags, localDelta, localPoint } from '../lib/drag';
import { sfx } from '../lib/sound';
import { Block, CelLight } from './kit';
import { TagProjector, setTagLayer } from './labels';
import type { Lab } from './items';
import { world } from './state';

export type StudioView = { label: string; az: number; el: number; dist: number };
export const VIEWS: StudioView[] = [
  { label: '斜视', az: 22, el: 24, dist: 14.5 },
  { label: '正视', az: 0, el: 9, dist: 12.5 },
  { label: '俯视', az: 0, el: 74, dist: 14.5 },
];
const TARGET = new THREE.Vector3(0, 1.6, 0);
const UP = new THREE.Vector3(0, 1, 0);
/** 缩放范围：1 是默认远近，越小镜头越近。 */
const ZOOM_MIN = 0.4, ZOOM_MAX = 1.7;
/** 正在舞台上的手指（按 pointerId）：两根手指一起动就是双指缩放。 */
const touches = new Map<number, { x: number; y: number }>();
/** 舞台上有两根以上手指（正在双指缩放）：这时不拖器材、不转画面。 */
export const pinching = () => touches.size > 1;

export type StageApi = {
  /** 指针射线与「过 origin、法线为 normal 的平面」的交点。 */
  project: (cx: number, cy: number, origin: THREE.Vector3, normal?: THREE.Vector3) => THREE.Vector3 | null;
  /** 指针射线（返回的是共用的那个对象，下次调用后失效）。 */
  ray: (cx: number, cy: number) => THREE.Ray | null;
  /** 开始拖一个东西：之后 move / up 跟着 window 上的指针事件走（手势引擎合成的事件也能用）。 */
  grab: (e: ThreeEvent<PointerEvent>, move: (ev: PointerEvent) => void, up?: (ev: PointerEvent) => void, abort?: () => void) => void;
};
/** 页面里只有一个舞台，接口放在模块级，Canvas 内外都能取到。 */
export const rig: { api: StageApi | null; cam: THREE.Camera | null; el: HTMLCanvasElement | null } = { api: null, cam: null, el: null };
/** 舞台接口。Canvas 里的器材比 StudioStage 的 effect 先渲染，所以接口在渲染时就登记好；拿不到时返回 null。 */
export function useStudioStage(): StageApi | null {
  return rig.api;
}

function Rig({ view, orbit, zoom }: { view: StudioView; orbit: React.MutableRefObject<{ az: number; el: number }>; zoom: React.MutableRefObject<number> }) {
  const { camera, gl, size } = useThree();
  const cur = useRef<{ az: number; el: number; dist: number } | null>(null);
  useEffect(() => { rig.cam = camera; rig.el = gl.domElement; return () => { rig.cam = null; rig.el = null; }; }, [camera, gl]);
  useFrame((_, dt) => {
    // 画面比较窄时把镜头拉远一点，保证整张实验台都在画面里
    const aspectK = Math.max(1, 1.75 / (size.width / size.height));
    const goal = { az: view.az + orbit.current.az, el: THREE.MathUtils.clamp(view.el + orbit.current.el, 6, 82), dist: view.dist * aspectK * zoom.current };
    if (!cur.current) cur.current = { ...goal };
    const c = cur.current, k = 1 - Math.exp(-dt * 7);
    c.az += (goal.az - c.az) * k;
    c.el += (goal.el - c.el) * k;
    c.dist += (goal.dist - c.dist) * k;
    const az = THREE.MathUtils.degToRad(c.az), el = THREE.MathUtils.degToRad(c.el);
    camera.position.set(TARGET.x + c.dist * Math.cos(el) * Math.sin(az), TARGET.y + c.dist * Math.sin(el), TARGET.z + c.dist * Math.cos(el) * Math.cos(az));
    camera.lookAt(TARGET);
  });
  return null;
}

/**
 * 天色和灯光：6 点日出、18 点日落；清晨和傍晚偏暖，夜里偏蓝并开顶灯。
 * 直接读 world.env.hour，每帧改灯光和背景，不触发 React 重绘（时间可以自己流动）。
 */
function Sky() {
  const { scene } = useThree();
  const amb = useRef<THREE.AmbientLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const lamp = useRef<THREE.DirectionalLight>(null);
  const c = useMemo(() => ({
    bg: new THREE.Color(), light: new THREE.Color(),
    night: new THREE.Color('#131A33'), day: new THREE.Color('#BFE0F5'), dusk: new THREE.Color('#FF9E6B'),
    moon: new THREE.Color('#8FA6FF'), white: new THREE.Color('#FFFFFF'), warm: new THREE.Color('#FFC58A'),
  }), []);
  useFrame(() => {
    const hour = world.env.hour;
    const s = Math.sin(((hour - 6) / 12) * Math.PI);
    const day = THREE.MathUtils.clamp((s + 0.25) / 1.25, 0, 1);
    const dusk = Math.exp(-((Math.abs(hour - 12) - 6) ** 2) / 1.2);
    c.bg.copy(c.night).lerp(c.day, day).lerp(c.dusk, dusk * 0.45);
    c.light.copy(c.moon).lerp(c.white, day).lerp(c.warm, dusk * 0.4);
    scene.background = c.bg;
    if (amb.current) { amb.current.color.copy(c.light); amb.current.intensity = 0.75 + 0.4 * day; }
    if (sun.current) { sun.current.color.copy(c.light); sun.current.intensity = 0.6 + 1.3 * day; }
    if (lamp.current) lamp.current.intensity = (1 - day) * 1.3;
  });
  return (
    <>
      <ambientLight ref={amb} />
      <directionalLight ref={sun} position={[7, 13, 9]} />
      <directionalLight ref={lamp} position={[-5, 12, 5]} color="#FFE2B0" />
    </>
  );
}

/** 三间实验室的墙和台面颜色：物理是木台面，化学是灰白台面，生物是浅绿墙。 */
const ROOM: Record<Lab, { wall: string; top: string; body: string }> = {
  physics: { wall: '#E8E2D4', top: '#E9D9B8', body: '#8C6B4A' },
  chemistry: { wall: '#DCE6F0', top: '#D5DBE3', body: '#5F6875' },
  biology: { wall: '#E2EBDD', top: '#E6E2CC', body: '#6F7F5A' },
};

/** 房间：地面、后墙（中间留一个窗洞，能看到天色）和实验台。 */
export function Room({ lab }: { lab: Lab }) {
  const wall = -5.5; // 后墙的位置
  const c = ROOM[lab];
  return (
    <group>
      <Block size={[70, 0.4, 44]} position={[0, -8.2, 0]} color="#C9B79C" />
      <Block size={[70, 8, 0.5]} position={[0, -4, wall]} color={c.wall} />
      <Block size={[70, 5.5, 0.5]} position={[0, 9.25, wall]} color={c.wall} />
      <Block size={[28, 6.5, 0.5]} position={[-21, 3.25, wall]} color={c.wall} />
      <Block size={[28, 6.5, 0.5]} position={[21, 3.25, wall]} color={c.wall} />
      <Block size={[0.14, 6.5, 0.14]} position={[0, 3.25, wall + 0.2]} color="#B98B5E" ink={0} />
      <Block size={[14.14, 0.14, 0.14]} position={[0, 3.25, wall + 0.2]} color="#B98B5E" ink={0} />
      <Block size={[11.6, 0.5, 5.6]} position={[0, -0.25, 0]} color={c.top} />
      <Block size={[10.8, 7.5, 4.8]} position={[0, -4.25, 0]} color={c.body} />
    </group>
  );
}

export function StudioStage({ children, onBlank }: { children: ReactNode; onBlank?: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [vi, setVi] = useState(0);
  const orbit = useRef({ az: 0, el: 0 });
  const zoom = useRef(1);
  const grabbed = useRef(false);
  const ray = useMemo(() => new THREE.Raycaster(), []);

  const api = useMemo<StageApi>(() => {
    const aim = (cx: number, cy: number) => {
      const c = rig.cam, el = rig.el;
      if (!c || !el) return null;
      const p = localPoint(el, cx, cy);
      ray.setFromCamera(new THREE.Vector2(p.x * 2 - 1, -(p.y * 2 - 1)), c);
      return ray;
    };
    return {
      project(cx, cy, origin, normal = UP) {
        const r = aim(cx, cy);
        return r ? r.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin), new THREE.Vector3()) : null;
      },
      ray(cx, cy) { return aim(cx, cy)?.ray ?? null; },
      grab(e, move, up, abort) {
        if (e.nativeEvent.pointerType === 'touch' && pinching()) return; // 双指缩放时，第二根手指碰到器材也不拖
        e.stopPropagation();
        grabbed.current = true;
        dragFrom(e.nativeEvent, move, (ev) => { grabbed.current = false; up?.(ev); }, () => { grabbed.current = false; abort?.(); });
      },
    };
  }, [ray]);
  // 渲染时就登记：Canvas 里的器材（另一棵 React 树）可能比这里的 effect 先渲染
  rig.api = api;
  useEffect(() => {
    rig.api = api;
    return () => { if (rig.api === api) rig.api = null; };
  }, [api]);
  useEffect(() => { setTagLayer(layer); return () => setTagLayer(null); }, [layer]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoom.current = THREE.MathUtils.clamp(zoom.current * Math.exp(e.deltaY * 0.0012), ZOOM_MIN, ZOOM_MAX); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 双指捏合缩放：两指张开镜头拉近、并拢镜头拉远。记下每根手指的位置，pointerdown 用捕获阶段，
  // 这样器材的按下处理（稍后才轮到）已经知道屏幕上有几根手指。
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const spread = () => {
      const [a, b] = [...touches.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    let base: { d: number; zoom: number } | null = null; // 这轮捏合开始时两指的距离和当时的缩放
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.pointerType !== 'touch' || !t || !el.contains(t) || t.closest('.stage-ui')) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size < 2) return;
      cancelDrags(); // 已经在拖的器材 / 正在转的画面：就此打住
      base = { d: spread(), zoom: zoom.current };
    };
    const onMove = (e: PointerEvent) => {
      const p = touches.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX; p.y = e.clientY;
      if (!base) return;
      const d = spread();
      if (d > 0 && base.d > 0) zoom.current = THREE.MathUtils.clamp(base.zoom * (base.d / d), ZOOM_MIN, ZOOM_MAX);
    };
    const onEnd = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId)) return;
      base = touches.size >= 2 ? { d: spread(), zoom: zoom.current } : null;
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      touches.clear();
    };
  }, []);

  const onBackgroundDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.stage-ui')) return;
    if (e.pointerType === 'touch' && pinching()) return; // 双指缩放时，第二根手指落在空白处也不转画面
    const wasGrab = grabbed.current; // 这次按下已经被某个器材接走了
    const x0 = e.clientX, y0 = e.clientY;
    let lx = e.clientX, ly = e.clientY;
    dragFrom(e.nativeEvent, (ev) => {
      if (grabbed.current) return;
      const d = localDelta(ev.clientX - lx, ev.clientY - ly);
      lx = ev.clientX; ly = ev.clientY;
      orbit.current.az = THREE.MathUtils.clamp(orbit.current.az - d.x * 0.25, -80, 80);
      orbit.current.el = THREE.MathUtils.clamp(orbit.current.el + d.y * 0.2, -30, 45);
    }, (ev) => {
      if (!wasGrab && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) onBlank?.(); // 点空白处：取消选中
    }, () => { /* 被取消（双指缩放开始）：不算点空白处 */ });
  };

  return (
    <div ref={wrap} className="lab-stage" onPointerDown={onBackgroundDown}>
      <Canvas
        flat
        dpr={[1, 2]}
        gl={{ stencil: true, antialias: true }}
        camera={{ fov: 34, near: 0.1, far: 300, position: [0, 14, 24] }}
        // 量画布自己的宽高：页面被转 90° 时 getBoundingClientRect 量到的是转屏后的外框，画会变形
        resize={{ offsetSize: true }}
        events={(store) => ({
          ...domEvents(store),
          // 用 client 坐标，手势引擎合成的事件没有 offsetX/Y 也能拾取到
          compute(event, state) {
            const { clientX, clientY } = event as MouseEvent;
            const p = localPoint(state.gl.domElement, clientX, clientY);
            state.pointer.set(p.x * 2 - 1, -(p.y * 2 - 1));
            state.raycaster.setFromCamera(state.pointer, state.camera);
          },
        })}
      >
        <Sky />
        <CelLight />
        <Rig view={VIEWS[vi]} orbit={orbit} zoom={zoom} />
        <TagProjector />
        {children}
      </Canvas>
      <div className="stage-ui stage-views">
        {VIEWS.map((v, i) => (
          <button key={v.label} type="button" className={i === vi ? 'on' : ''} onClick={() => { sfx.tap(); orbit.current = { az: 0, el: 0 }; setVi(i); }}>{v.label}</button>
        ))}
      </div>
      <div className="stage-ui stage-zoom">
        <button type="button" aria-label="放大" onClick={() => { sfx.tap(); zoom.current = Math.max(ZOOM_MIN, zoom.current * 0.85); }}>＋</button>
        <button type="button" aria-label="缩小" onClick={() => { sfx.tap(); zoom.current = Math.min(ZOOM_MAX, zoom.current / 0.85); }}>－</button>
      </div>
      <div className="stage-ui stage-tip">拖动空白处旋转 · 滚轮、双指捏合或右上角 ＋ － 缩放</div>
      <div className="lab-labels" ref={setLayer} />
    </div>
  );
}
