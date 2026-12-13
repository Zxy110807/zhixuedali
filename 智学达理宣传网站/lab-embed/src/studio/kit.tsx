/**
 * 自由实验室的赛璐璐画法：两段式明暗 + 偏冷的暗部 + 硬边高光 + 屏幕空间黑描边。
 * 描边（Ink）、刻度（Ticks）、玻璃轮廓（profiles）沿用 src/three/kit.tsx；
 * 材质换成自己的着色器：亮部保持原色，暗部往蓝紫偏，金属和玻璃带硬高光和竖向反光条，
 * 这是动画风格和普通卡通着色的主要区别。灯光参数是所有材质共用的，CelLight 每帧按时间改。
 */
import { useFrame, type ThreeElements } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { INK, Ink, Ticks, profiles, radiusAt, type Profile } from '../three/kit';
import { world } from './state';

export { INK, Ink, Ticks, profiles, radiusAt };
export type { Profile };

/* ------------------------------------------------------------------ 灯光 */

const SUN = new THREE.Vector3(7, 13, 9).normalize();
const LAMP = new THREE.Vector3(-5, 12, 5).normalize();
const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
/** 亮部：白天原色，夜里偏蓝偏暗，晨昏偏暖。 */
const KEY_DAY = C(1, 1, 1), KEY_NIGHT = C(0.74, 0.8, 0.98), KEY_DUSK = C(1, 0.87, 0.72);
/** 暗部：比亮部暗一截，并且往蓝紫偏。 */
const SHADE_DAY = C(0.55, 0.58, 0.76), SHADE_NIGHT = C(0.42, 0.47, 0.7);

/** 所有赛璐璐材质共用的灯光参数（按引用共享）。 */
const light = {
  key: { value: KEY_DAY.clone() },
  shade: { value: SHADE_DAY.clone() },
  dir: { value: SUN.clone() },
};

/** 放在舞台里：每帧按 world.env.hour 更新灯光参数，和 Sky 用同一套昼夜算法。 */
export function CelLight() {
  useFrame(() => {
    const hour = world.env.hour;
    const day = THREE.MathUtils.clamp((Math.sin(((hour - 6) / 12) * Math.PI) + 0.25) / 1.25, 0, 1);
    const dusk = Math.exp(-((Math.abs(hour - 12) - 6) ** 2) / 1.2);
    light.key.value.copy(KEY_NIGHT).lerp(KEY_DAY, day).lerp(KEY_DUSK, dusk * 0.3);
    light.shade.value.copy(SHADE_NIGHT).lerp(SHADE_DAY, day);
    light.dir.value.copy(LAMP).lerp(SUN, day).normalize();
  });
  return null;
}

/* ------------------------------------------------------------------ 材质 */

const VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalMatrix * normal;
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uEmissive;
uniform vec3 uKey;
uniform vec3 uShade;
uniform vec3 uKeyDir;
uniform float uOpacity;
uniform float uGloss;
uniform float uStreak;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vV);
  vec3 L = normalize((viewMatrix * vec4(uKeyDir, 0.0)).xyz);
  float ndl = dot(N, L);
  // 明暗交界线：一条硬边分成亮部和暗部
  float lit = smoothstep(0.12, 0.16, ndl);
  vec3 col = mix(uColor * uShade, uColor * uKey, lit);
  // 亮面边缘的一圈反光
  float fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
  col += uKey * 0.07 * smoothstep(0.72, 0.76, fres) * smoothstep(-0.1, 0.3, ndl);
  float alpha = uOpacity;
  // 硬边高光：金属、玻璃上的那一小块白
  if (uGloss > 0.0) {
    float nh = max(dot(N, normalize(L + V)), 0.0);
    float t = mix(0.9985, 0.945, uGloss);
    float spec = smoothstep(t - 0.003, t + 0.003, nh);
    col = mix(col, vec3(1.0), spec * 0.9);
    alpha = max(alpha, spec * 0.9);
  }
  // 玻璃：正面两道竖向反光条，越靠边越不透明
  if (uStreak > 0.0 && gl_FrontFacing) {
    float s = smoothstep(0.07, 0.035, abs(N.x + 0.68)) + 0.8 * smoothstep(0.035, 0.014, abs(N.x + 0.46));
    s = clamp(s, 0.0, 1.0) * uStreak;
    col = mix(col, vec3(1.0), s);
    alpha = min(1.0, alpha + s * 0.5 + smoothstep(0.45, 0.95, fres) * 0.3);
  }
  gl_FragColor = vec4(col + uEmissive, alpha);
  #include <colorspace_fragment>
}`;

type CelProps = {
  color: THREE.ColorRepresentation;
  opacity?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  side?: THREE.Side;
  /** 0–1：硬边高光的大小（金属、玻璃用）。 */
  gloss?: number;
  /** 0–1：玻璃上竖向反光条的强度。 */
  streaks?: number;
  /** 玻璃：双面，并把轮廓写进模板缓冲，描边只画在轮廓外。 */
  glass?: boolean;
};

function makeCel() {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#ffffff') },
      uEmissive: { value: new THREE.Color('#000000') },
      uOpacity: { value: 1 },
      uGloss: { value: 0 },
      uStreak: { value: 0 },
      uKey: light.key,
      uShade: light.shade,
      uKeyDir: light.dir,
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  // 器材代码里习惯直接改材质的 color / emissive / opacity，这里把它们接到 uniform 上
  Object.defineProperties(m, {
    color: { get: () => m.uniforms.uColor.value },
    emissive: { get: () => m.uniforms.uEmissive.value },
    opacity: { get: () => m.uniforms.uOpacity.value, set: (v: number) => { m.uniforms.uOpacity.value = v; } },
  });
  return m;
}

function useCel({ color, opacity = 1, emissive, emissiveIntensity = 1, side, gloss = 0, streaks = 0, glass = false }: CelProps) {
  const m = useMemo(makeCel, []);
  useEffect(() => () => m.dispose(), [m]);
  const u = m.uniforms;
  u.uColor.value.set(color);
  u.uEmissive.value.set(emissive ?? '#000000').multiplyScalar(emissive ? emissiveIntensity : 0);
  u.uOpacity.value = opacity;
  u.uGloss.value = gloss;
  u.uStreak.value = streaks;
  const transparent = opacity < 1 || streaks > 0;
  const nextSide = glass ? THREE.DoubleSide : side ?? THREE.FrontSide;
  if (m.transparent !== transparent || m.side !== nextSide) {
    m.transparent = transparent;
    m.depthWrite = !transparent;
    m.side = nextSide;
    m.needsUpdate = true;
  }
  if (glass) {
    m.stencilWrite = true;
    m.stencilRef = 1;
    m.stencilFunc = THREE.AlwaysStencilFunc;
    m.stencilZPass = THREE.ReplaceStencilOp;
  }
  return m;
}

/** 赛璐璐材质：两段式明暗 + 冷色暗部。 */
export function Toon(props: CelProps) {
  return <primitive object={useCel(props)} attach="material" />;
}

/** 透明玻璃：带竖向反光条，轮廓外描黑边。 */
export function GlassMat({ tint = '#DDEFFF', opacity = 0.2 }: { tint?: string; opacity?: number }) {
  return <primitive object={useCel({ color: tint, opacity, streaks: 1, glass: true })} attach="material" />;
}

/* ------------------------------------------------------------------ 形体 */

/** 带圆角和黑边的实心块：圆角让描边更顺，棱上还会多出一条亮边。 */
export function Block({ size, color, ink = 2.2, r, gloss, ...rest }: {
  size: [number, number, number]; color: THREE.ColorRepresentation; ink?: number; r?: number; gloss?: number;
} & ThreeElements['mesh']) {
  const radius = r ?? Math.min(0.03, Math.min(size[0], size[1], size[2]) * 0.2);
  const geo = useMemo(
    () => (radius > 0.004 ? new RoundedBoxGeometry(size[0], size[1], size[2], 3, radius) : new THREE.BoxGeometry(size[0], size[1], size[2])),
    [size[0], size[1], size[2], radius],
  );
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh {...rest} geometry={geo}>
      <Toon color={color} gloss={gloss} />
      {ink > 0 && <Ink width={ink} />}
    </mesh>
  );
}

export function Rod({ from, to, r = 0.05, color = '#9AA3B2', ink = 2, gloss }: {
  from: [number, number, number]; to: [number, number, number]; r?: number; color?: string; ink?: number; gloss?: number;
}) {
  const { pos, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    return { pos: a.clone().add(b).multiplyScalar(0.5), quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), len: d.length() };
  }, [from, to]);
  return (
    <mesh position={pos} quaternion={quat}>
      <cylinderGeometry args={[r, r, len, 16]} />
      <Toon color={color} gloss={gloss} />
      {ink > 0 && <Ink width={ink} />}
    </mesh>
  );
}

function lathe(points: Profile, segments = 48) {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), segments);
}

/** 玻璃器皿：透明外壳、轮廓黑边、杯口一圈实心边。 */
export function Glass({ profile, rimColor = '#F4F8FF', tint, opacity, ...rest }: {
  profile: Profile; rimColor?: string; tint?: string; opacity?: number;
} & ThreeElements['group']) {
  const geo = useMemo(() => lathe(profile), [profile]);
  useEffect(() => () => geo.dispose(), [geo]);
  const [rTop, hTop] = profile[profile.length - 1];
  return (
    <group {...rest}>
      <mesh geometry={geo} renderOrder={2}>
        <GlassMat tint={tint} opacity={opacity} />
        <Ink glass width={2.2} />
      </mesh>
      <mesh position={[0, hTop, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[rTop, Math.max(0.025, rTop * 0.05), 8, 48]} />
        <Toon color={rimColor} gloss={0.6} />
        <Ink width={1.6} />
      </mesh>
    </group>
  );
}

/** 落在台面上的硬边影子：动画里不用柔和阴影，器材背光一侧压一条深色边就够。 */
export function Shadow({ w, d, opacity = 0.16 }: { w: number; d: number; opacity?: number }) {
  const geo = useMemo(() => {
    const hw = w / 2 + 0.05, hd = d / 2 + 0.05, r = Math.min(0.12, hw, hd);
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hd);
    s.lineTo(hw - r, -hd); s.quadraticCurveTo(hw, -hd, hw, -hd + r);
    s.lineTo(hw, hd - r); s.quadraticCurveTo(hw, hd, hw - r, hd);
    s.lineTo(-hw + r, hd); s.quadraticCurveTo(-hw, hd, -hw, hd - r);
    s.lineTo(-hw, -hd + r); s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
    return new THREE.ShapeGeometry(s, 6);
  }, [w, d]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} rotation-x={-Math.PI / 2} position={[-0.09, 0.012, -0.12]} raycast={() => {}} renderOrder={-1}>
      <meshBasicMaterial color={INK} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}
