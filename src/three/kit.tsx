import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, events as domEvents, useFrame, useThree, type ThreeElements, type ThreeEvent } from '@react-three/fiber';
import { useCursor } from '@react-three/drei';
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { dragFrom, localDelta, localPoint } from '../lib/drag';
import { sfx } from '../lib/sound';

export const INK = '#15141A';

/* ------------------------------------------------------------------ materials */

let gradient: THREE.DataTexture | null = null;
/** Three hard light bands: the cel-shading look. */
export function toonGradient() {
  if (!gradient) {
    const d = new Uint8Array([120, 120, 120, 255, 196, 196, 196, 255, 255, 255, 255, 255]);
    gradient = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.generateMipmaps = false;
    gradient.needsUpdate = true;
  }
  return gradient;
}

type ToonProps = { color: THREE.ColorRepresentation; opacity?: number; emissive?: THREE.ColorRepresentation; emissiveIntensity?: number; side?: THREE.Side };
export function Toon({ color, opacity = 1, emissive, emissiveIntensity = 1, side }: ToonProps) {
  return (
    <meshToonMaterial color={color} gradientMap={toonGradient()} transparent={opacity < 1} opacity={opacity}
      emissive={emissive ?? '#000000'} emissiveIntensity={emissiveIntensity} side={side ?? THREE.FrontSide} depthWrite={opacity >= 1} />
  );
}

/** Transparent glass. Writes stencil=1 so its own outline is only drawn around the silhouette. */
export function GlassMat({ tint = '#DDEFFF', opacity = 0.2 }: { tint?: string; opacity?: number }) {
  return (
    <meshToonMaterial color={tint} gradientMap={toonGradient()} transparent opacity={opacity} depthWrite={false} side={THREE.DoubleSide}
      stencilWrite stencilRef={1} stencilFunc={THREE.AlwaysStencilFunc} stencilZPass={THREE.ReplaceStencilOp} />
  );
}

/* ------------------------------------------------------------------ ink outline */

const INK_VERT = /* glsl */ `
uniform float thickness;
uniform vec2 resolution;
void main() {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vec2 dir = (projectionMatrix * vec4(n, 0.0)).xy;
  float len = length(dir);
  if (len > 1e-5) clip.xy += (dir / len) * thickness / resolution * clip.w * 2.0;
  gl_Position = clip;
}`;
const INK_FRAG = /* glsl */ `
uniform vec3 color;
void main() {
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * Inverted-hull outline drawn in screen space, so the line keeps a constant pixel width.
 * Put it inside a <mesh> after the geometry.
 */
export function Ink({ width = 2.4, glass = false, color = INK }: { width?: number; glass?: boolean; color?: string }) {
  const group = useRef<THREE.Group>(null);
  const size = useThree((s) => s.size);
  const lastGeo = useRef<THREE.BufferGeometry | null>(null);
  const material = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      uniforms: { thickness: { value: width }, resolution: { value: new THREE.Vector2(1, 1) }, color: { value: new THREE.Color(color) } },
      vertexShader: INK_VERT,
      fragmentShader: INK_FRAG,
      side: THREE.BackSide,
    });
    if (glass) {
      m.transparent = true;
      m.stencilWrite = true;
      m.stencilRef = 1;
      m.stencilFunc = THREE.NotEqualStencilFunc;
      m.stencilZPass = THREE.KeepStencilOp;
    }
    return m;
  }, [glass, color, width]);

  useLayoutEffect(() => {
    const g = group.current;
    const parent = g?.parent as THREE.Mesh | undefined;
    if (!g || !parent?.geometry || parent.geometry === lastGeo.current) return;
    lastGeo.current = parent.geometry;
    const old = g.children[0] as THREE.Mesh | undefined;
    if (old) { old.geometry.dispose(); g.remove(old); }
    const hull = new THREE.Mesh(toCreasedNormals(parent.geometry, Math.PI), material);
    hull.renderOrder = glass ? 3 : 0;
    hull.raycast = () => {};
    g.add(hull);
  });

  useEffect(() => {
    material.uniforms.resolution.value.set(size.width, size.height);
    const hull = group.current?.children[0] as THREE.Mesh | undefined;
    if (hull) hull.material = material;
  }, [material, size]);

  useEffect(() => () => {
    const hull = group.current?.children[0] as THREE.Mesh | undefined;
    hull?.geometry.dispose();
    material.dispose();
  }, [material]);

  return <group ref={group} />;
}

/* ------------------------------------------------------------------ glassware */

export type Profile = [number, number][];

export const profiles = {
  beaker: (r: number, h: number): Profile => [[0, 0], [r * 0.94, 0], [r, 0.06], [r, h]],
  cylinder: (r: number, h: number): Profile => [[0, 0], [r, 0], [r, h]],
  flask: (r: number, h: number, neck = r * 0.3): Profile => [[0, 0], [r * 0.95, 0], [r, 0.08], [neck * 1.05, h * 0.68], [neck, h * 0.75], [neck, h]],
  dish: (r: number, h: number): Profile => [[0, 0], [r * 0.97, 0], [r, 0.05], [r, h]],
};

/** Radius of a profile at height y (linear between points). */
export function radiusAt(p: Profile, y: number) {
  for (let i = 1; i < p.length; i++) {
    const [r0, y0] = p[i - 1], [r1, y1] = p[i];
    if (y >= y0 && y <= y1) return y1 === y0 ? Math.max(r0, r1) : r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return p[p.length - 1][0];
}

function lathe(points: Profile, segments = 48) {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), segments);
}

/** A piece of glassware: transparent shell, inked silhouette, solid rim. */
export function Glass({ profile, rimColor = '#F4F8FF', tint, opacity, ...rest }: { profile: Profile; rimColor?: string; tint?: string; opacity?: number } & ThreeElements['group']) {
  const geo = useMemo(() => lathe(profile), [profile]);
  const [rTop, hTop] = profile[profile.length - 1];
  return (
    <group {...rest}>
      <mesh geometry={geo} renderOrder={2}>
        <GlassMat tint={tint} opacity={opacity} />
        <Ink glass width={2.2} />
      </mesh>
      <mesh position={[0, hTop, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[rTop, Math.max(0.025, rTop * 0.05), 8, 48]} />
        <Toon color={rimColor} />
        <Ink width={1.6} />
      </mesh>
    </group>
  );
}

/** Liquid filling a profile up to `level` (absolute y). */
export function Liquid({ profile, level, color, inset = 0.04, opacity = 1 }: { profile: Profile; level: number; color: THREE.ColorRepresentation; inset?: number; opacity?: number }) {
  const geo = useMemo(() => {
    if (level <= 0.02) return null;
    const pts: Profile = [[0, 0.02]];
    for (const [r, y] of profile) {
      if (y >= level) break;
      if (y > 0.02) pts.push([Math.max(0.001, r - inset), y]);
      else pts.push([Math.max(0.001, r - inset), 0.02]);
    }
    pts.push([Math.max(0.001, radiusAt(profile, level) - inset), level], [0.0001, level]);
    return lathe(pts, 40);
  }, [profile, level, inset]);
  if (!geo) return null;
  return (
    <mesh geometry={geo} renderOrder={1}>
      <Toon color={color} opacity={opacity} />
      <Ink width={1.6} />
    </mesh>
  );
}

/** Thin tick marks on the front of a cylinder (graduations). */
export function Ticks({ r, from, to, step, major = 5, arc = 0.9 }: { r: number; from: number; to: number; step: number; major?: number; arc?: number }) {
  const ticks: { y: number; big: boolean }[] = [];
  let i = 0;
  for (let y = from; y <= to + 1e-6; y += step, i++) ticks.push({ y, big: i % major === 0 });
  return (
    <group>
      {ticks.map(({ y, big }) => (
        <mesh key={y} position={[0, y, 0]}>
          <cylinderGeometry args={[r * 1.01, r * 1.01, 0.012, 16, 1, true, -arc * (big ? 1 : 0.55) / 2, arc * (big ? 1 : 0.55)]} />
          <meshBasicMaterial color={INK} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

/** Solid box with ink edges, the basic building block. */
export function Block({ size, color, ink = 2.4, ...rest }: { size: [number, number, number]; color: THREE.ColorRepresentation; ink?: number } & ThreeElements["mesh"]) {
  return (
    <mesh {...rest}>
      <boxGeometry args={size} />
      <Toon color={color} />
      {ink > 0 && <Ink width={ink} />}
    </mesh>
  );
}

export function Rod({ from, to, r = 0.05, color = '#9AA3B2', ink = 2 }: { from: [number, number, number]; to: [number, number, number]; r?: number; color?: string; ink?: number }) {
  const { pos, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    return { pos: a.clone().add(b).multiplyScalar(0.5), quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), len: d.length() };
  }, [from, to]);
  return (
    <mesh position={pos} quaternion={quat}>
      <cylinderGeometry args={[r, r, len, 12]} />
      <Toon color={color} />
      {ink > 0 && <Ink width={ink} />}
    </mesh>
  );
}

/** Arrow from origin along dir with given length (world units). */
export function Arrow({ origin, dir, length, color, r = 0.05 }: { origin: [number, number, number]; dir: [number, number, number]; length: number; color: string; r?: number }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()), [dir]);
  if (length < 0.02) return null;
  const head = Math.min(length * 0.45, r * 6);
  return (
    <group position={origin} quaternion={q}>
      <mesh position={[0, (length - head) / 2, 0]}>
        <cylinderGeometry args={[r, r, Math.max(0.001, length - head), 10]} />
        <Toon color={color} />
        <Ink width={1.8} />
      </mesh>
      <mesh position={[0, length - head / 2, 0]}>
        <coneGeometry args={[r * 2.6, head, 14]} />
        <Toon color={color} />
        <Ink width={1.8} />
      </mesh>
    </group>
  );
}

/** Pulsing ring that tells the user "you can grab this". */
export function GrabHint({ r = 0.4, color = '#FF5B24', facing = 'camera' as 'camera' | 'up' }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock, camera }) => {
    const m = ref.current;
    if (!m) return;
    const t = (clock.elapsedTime % 1.4) / 1.4;
    m.scale.setScalar(1 + t * 1.2);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
    if (facing === 'camera') m.quaternion.copy(camera.quaternion);
  });
  return (
    <mesh ref={ref} rotation={facing === 'up' ? [-Math.PI / 2, 0, 0] : undefined} raycast={() => {}}>
      <ringGeometry args={[r, r * 1.18, 40]} />
      <meshBasicMaterial color={color} transparent depthTest={false} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ stage */

export type View = { label: string; az: number; el: number; dist: number; target: [number, number, number] };

type StageApi = {
  /** Intersect the pointer ray with a plane through `origin`; picks whichever normal faces the camera best. */
  project: (clientX: number, clientY: number, origin: THREE.Vector3, normals?: THREE.Vector3[]) => THREE.Vector3 | null;
  /** Begin dragging an object; stops the camera from orbiting for this gesture. */
  grab: (e: ThreeEvent<PointerEvent>, move: (ev: PointerEvent) => void, up?: (ev: PointerEvent) => void) => void;
};
const StageCtx = createContext<StageApi | null>(null);
export const useStage = () => {
  const s = useContext(StageCtx);
  if (!s) throw new Error('useStage outside Stage3D');
  return s;
};

const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
export const PLANES = { front: [Z], ground: [Y], side: [X], frontOrGround: [Z, Y], frontOrSide: [Z, X] };

function Rig({ view, orbit, onReady }: { view: View; orbit: React.MutableRefObject<{ az: number; el: number }>; onReady: (cam: THREE.Camera, el: HTMLCanvasElement) => void }) {
  const { camera, gl, size } = useThree();
  const cur = useRef<{ az: number; el: number; dist: number; target: THREE.Vector3 } | null>(null);
  useEffect(() => onReady(camera, gl.domElement), [camera, gl, onReady]);
  useFrame((_, dt) => {
    // Views are framed for 16:9; on narrower canvases pull back just enough to keep the width in frame.
    const aspectK = Math.max(1, Math.sqrt((16 / 9) / (size.width / size.height)) * 0.92);
    const goal = { az: view.az + orbit.current.az, el: THREE.MathUtils.clamp(view.el + orbit.current.el, -5, 85), dist: view.dist * aspectK, target: new THREE.Vector3(...view.target) };
    if (!cur.current) cur.current = { ...goal, target: goal.target.clone() };
    const c = cur.current;
    const k = 1 - Math.exp(-dt * 6);
    c.az += (goal.az - c.az) * k;
    c.el += (goal.el - c.el) * k;
    c.dist += (goal.dist - c.dist) * k;
    c.target.lerp(goal.target, k);
    const az = THREE.MathUtils.degToRad(c.az), el = THREE.MathUtils.degToRad(c.el);
    camera.position.set(c.target.x + c.dist * Math.cos(el) * Math.sin(az), c.target.y + c.dist * Math.sin(el), c.target.z + c.dist * Math.cos(el) * Math.cos(az));
    camera.lookAt(c.target);
  });
  return null;
}

export function Stage3D({
  views, children, overlay, below, background = '#EFEBE2', aspect = '16 / 9', mobileAspect = '4 / 3.6', fov = 32,
}: {
  views: View[];
  children: ReactNode;
  overlay?: ReactNode;
  below?: ReactNode;
  background?: string;
  aspect?: string;
  mobileAspect?: string;
  fov?: number;
}) {
  const [vi, setVi] = useState(0);
  const orbit = useRef({ az: 0, el: 0 });
  const cam = useRef<THREE.Camera | null>(null);
  const canvasEl = useRef<HTMLCanvasElement | null>(null);
  const grabbed = useRef(false);
  const ray = useMemo(() => new THREE.Raycaster(), []);
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760);
  useEffect(() => {
    const on = () => setMobile(window.innerWidth < 760);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  const api = useMemo<StageApi>(() => ({
    project(cx, cy, origin, normals = PLANES.frontOrGround) {
      const c = cam.current, el = canvasEl.current;
      if (!c || !el) return null;
      const p = localPoint(el, cx, cy);
      ray.setFromCamera(new THREE.Vector2(p.x * 2 - 1, -(p.y * 2 - 1)), c);
      const dir = new THREE.Vector3();
      c.getWorldDirection(dir);
      const n = normals.reduce((best, v) => (Math.abs(v.dot(dir)) > Math.abs(best.dot(dir)) ? v : best), normals[0]);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, origin);
      return ray.ray.intersectPlane(plane, new THREE.Vector3());
    },
    grab(e, move, up) {
      e.stopPropagation();
      grabbed.current = true;
      dragFrom(e.nativeEvent, move, (ev) => {
        grabbed.current = false;
        up?.(ev);
      });
    },
  }), [ray]);

  const onReady = useMemo(() => (c: THREE.Camera, el: HTMLCanvasElement) => { cam.current = c; canvasEl.current = el; }, []);

  const onBackgroundDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.stage-ui')) return;
    let lx = e.clientX, ly = e.clientY;
    // An object grab may register before or after this handler; skip orbiting whenever one is active.
    dragFrom(e.nativeEvent, (ev) => {
      if (grabbed.current) return;
      const d = localDelta(ev.clientX - lx, ev.clientY - ly);
      lx = ev.clientX;
      ly = ev.clientY;
      orbit.current.az = THREE.MathUtils.clamp(orbit.current.az - d.x * 0.25, -70, 70);
      orbit.current.el = THREE.MathUtils.clamp(orbit.current.el + d.y * 0.2, -40, 50);
    });
  };

  const setView = (i: number) => {
    sfx.tap();
    orbit.current = { az: 0, el: 0 };
    setVi(i);
  };

  return (
    <StageCtx.Provider value={api}>
      <div className="stage3d" style={{ aspectRatio: mobile ? mobileAspect : aspect, background }} onPointerDown={onBackgroundDown}>
        <Canvas
          flat
          dpr={[1, 2]}
          gl={{ stencil: true, antialias: true, preserveDrawingBuffer: false }}
          camera={{ fov, near: 0.1, far: 300, position: [0, 4, 20] }}
          // 量画布自己的宽高：页面被转 90° 时 getBoundingClientRect 量到的是转屏后的外框，画会变形
          resize={{ offsetSize: true }}
          events={(store) => ({
            ...domEvents(store),
            // Use client coordinates so synthetic events from the hand-gesture engine raycast correctly.
            compute(event, state) {
              const { clientX, clientY } = event as MouseEvent;
              const p = localPoint(state.gl.domElement, clientX, clientY);
              state.pointer.set(p.x * 2 - 1, -(p.y * 2 - 1));
              state.raycaster.setFromCamera(state.pointer, state.camera);
            },
          })}
        >
          <color attach="background" args={[background]} />
          <ambientLight intensity={1.15} />
          <directionalLight position={[6, 12, 8]} intensity={1.9} />
          <Rig view={views[vi]} orbit={orbit} onReady={onReady} />
          {children}
        </Canvas>
        <div className="stage-ui stage-views">
          {views.map((v, i) => (
            <button key={v.label} type="button" className={i === vi ? 'on' : ''} onClick={() => setView(i)}>{v.label}</button>
          ))}
        </div>
        <div className="stage-ui stage-tip">拖动空白处旋转视角</div>
        {overlay}
      </div>
      {below && <div className="stage-below">{below}</div>}
    </StageCtx.Provider>
  );
}

/** Wraps a grabbable object: hand cursor on hover. */
export function Grabbable({ children, onGrab, enabled = true }: { children: ReactNode; onGrab: (e: ThreeEvent<PointerEvent>) => void; enabled?: boolean }) {
  const [hover, setHover] = useState(false);
  useCursor(hover && enabled, 'grab', 'auto');
  return (
    <group
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); }}
      onPointerOut={() => setHover(false)}
      onPointerDown={(e) => { if (enabled) onGrab(e); }}
    >
      {children}
    </group>
  );
}

/**
 * 3D 场景里的文字标签：内容渲染在画布父元素上一个绝对定位的 div 里（独立的 React root），每帧按锚点的投影位置摆放。
 * 替代 drei 的 <Html>：后者卸载时会在 React 渲染过程中同步 unmount 另一个 root，React 19 会报错，导航离开时甚至让整页变空白。
 * 这里把 unmount 推迟到下一个任务，容器先从页面摘掉，就不会和主渲染抢。
 */
export function Label({ position, center, style, children }: {
  position: [number, number, number]; center?: boolean; style?: React.CSSProperties; zIndexRange?: [number, number]; children?: ReactNode;
}) {
  const anchor = useRef<THREE.Object3D>(null);
  const box = useRef<{ d: HTMLDivElement; root: ReturnType<typeof createRoot> } | null>(null);
  const [, force] = useState(0);
  const { camera, gl, size } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;';
    (gl.domElement.parentElement ?? document.body).appendChild(d);
    const root = createRoot(d);
    box.current = { d, root };
    force((n) => n + 1);
    return () => {
      box.current = null;
      d.remove();
      setTimeout(() => root.unmount(), 0);
    };
  }, [gl]);
  useEffect(() => {
    box.current?.root.render(<div style={{ pointerEvents: 'none', ...style }}>{children}</div>);
  });
  useFrame(() => {
    const o = anchor.current, d = box.current?.d;
    if (!o || !d) return;
    o.getWorldPosition(tmp).project(camera);
    if (tmp.z > 1) { d.style.display = 'none'; return; }
    d.style.display = '';
    d.style.transform = `translate(${((tmp.x * 0.5 + 0.5) * size.width).toFixed(1)}px,${((-tmp.y * 0.5 + 0.5) * size.height).toFixed(1)}px)${center ? ' translate(-50%,-50%)' : ''}`;
  });
  return <object3D ref={anchor} position={position} />;
}
