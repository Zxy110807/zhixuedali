import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Block, Glass, Ink, Liquid, profiles, Rod, Stage3D, Ticks, Toon } from './kit';

const FLASK = profiles.flask(0.95, 1.8, 0.26);
const BEAKER = profiles.beaker(0.8, 1.4);
const TUBE = profiles.cylinder(0.22, 1.9);

function Bubbles({ x, z, top }: { x: number; z: number; top: number }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    g.current?.children.forEach((c, i) => {
      const t = (clock.elapsedTime * 0.5 + i / 6) % 1;
      c.position.set(x + Math.sin(i * 2.1) * 0.25, 0.2 + t * (top - 0.3), z + Math.cos(i * 1.3) * 0.2);
      c.scale.setScalar(0.6 + t * 0.6);
    });
  });
  return (
    <group ref={g}>
      {Array.from({ length: 6 }, (_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.05, 10, 8]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      ))}
    </group>
  );
}

function Spin({ children }: { children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (g.current) g.current.rotation.y = Math.sin(clock.elapsedTime * 0.25) * 0.35; });
  return <group ref={g}>{children}</group>;
}

export default function HeroScene() {
  return (
    <Stage3D views={[{ label: '默认', az: 0, el: 18, dist: 10, target: [0, 1.3, 0] }]} background="#E9E4D8" aspect="auto">
      <Spin>
        <Block size={[7, 0.25, 3.4]} position={[0, -0.125, 0]} color="#FFFDF8" />
        <group position={[-1.4, 0, 0.2]}>
          <Liquid profile={FLASK} level={0.8} color="#F0378A" opacity={0.9} />
          <Glass profile={FLASK} />
          <Bubbles x={0} z={0} top={0.8} />
        </group>
        <group position={[1.2, 0, 0.5]}>
          <Liquid profile={BEAKER} level={0.9} color="#9FD3F5" opacity={0.9} />
          <Glass profile={BEAKER} />
          <Rod from={[0.35, 0.1, 0]} to={[-0.15, 1.9, 0]} r={0.035} color="#E8F4FF" ink={1.6} />
        </group>
        <group position={[2.6, 0, -0.6]}>
          <Liquid profile={TUBE} level={1.2} color="#FFD43B" opacity={0.9} inset={0.025} />
          <Glass profile={TUBE} />
          <Ticks r={0.22} from={0.3} to={1.8} step={0.1} major={5} />
        </group>
        <group position={[0.1, 0, -1]}>
          <mesh position={[0, 0.45, 0]}>
            <sphereGeometry args={[0.45, 32, 20]} />
            <Toon color="#2F5BEA" />
            <Ink width={2.4} />
          </mesh>
          <mesh position={[0.8, 0.25, 0.2]}>
            <boxGeometry args={[0.5, 0.5, 0.5]} />
            <Toon color="#FF5B24" />
            <Ink width={2.4} />
          </mesh>
        </group>
      </Spin>
    </Stage3D>
  );
}
