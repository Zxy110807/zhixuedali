/**
 * 台面上的一件器材：点击框（拾取、拖拽、选中）、选中圈、读数标签、接线柱。
 * 外观由各器材自己的 View 画；这里只管「怎么选中、怎么拖、怎么挂到卡位上」。
 */
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { clamp, itemById, type Item, type Term, type Wire } from '../../shared/studio/world';
import { sfx } from '../lib/sound';
import { Ink, Shadow, Toon } from './kit';
import { DEFS } from './items';
import { Tag } from './labels';
import { useStudioStage, pinching } from './Stage';
import { boundsFor, drag, drop, focusId, freeSlotsFor, motion, poseOf, select, selectedId, slotNearRay, termPos, touch, unwire, useStudio, useStudioVersion, wire, world } from './store';
import type { TerminalDef } from './types';

const Y = new THREE.Vector3(0, 1, 0);
/** 拖着的时候把器材拎高这么多。 */
const LIFT = 0.12;
/** 离拖着的器材多远以内的卡位才显示提示圈。 */
const REACH = 3.2;
const cursor = (on: boolean) => { document.body.style.cursor = on ? 'grab' : 'auto'; };

/** 器材挂在别的器材上的层数（直接放在台面上是 0）。 */
function depthOf(it: Item): number {
  let d = 0;
  for (let h = it.host ? itemById(world, it.host.id) : null; h; h = h.host ? itemById(world, h.host.id) : null) d++;
  return d;
}
/** a 是不是挂在 b 上面（不论隔了几层）。 */
function isUnder(a: Item, b: Item): boolean {
  for (let h = a.host ? itemById(world, a.host.id) : null; h; h = h.host ? itemById(world, h.host.id) : null) if (h.id === b.id) return true;
  return false;
}

/** 这个物体（连同它的上级）是不是都显示着。 */
function shown(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** 每件器材的 3D 组（按 id 索引），用来判断指针射线实际打到了哪件器材的「实体」。 */
const groups = new Map<number, THREE.Group>();
const probe = new THREE.Raycaster();
/** 射线打到这件器材实体上的距离；没打到（只是穿过了它的点击框）返回 null。 */
function solidHit(e: ThreeEvent<PointerEvent>, id: number): number | null {
  const g = groups.get(id);
  if (!g) return null;
  probe.ray.copy(e.ray);
  const hits = probe.intersectObject(g, true).filter((h) => !h.object.userData.hit && shown(h.object));
  return hits.length ? hits[0].distance : null;
}

/**
 * 指针射线穿过了哪些器材的点击框，要选哪一件。
 * 1. 从最近的命中开始，如果射线还穿过了挂在它上面的器材（温度计插在烧杯里、钩码挂在测力计下面），
 *    就选挂得最深的那件——用户看到的是它，点到的也应该是它。
 * 2. 点击框比器材的外形大：如果射线只是穿过了前面那件的点击框、没打到它的实体，
 *    而打到了后面某件器材的实体，选后面那件。
 * 3. 都没打到实体（点在点击框的空白处）：选最近的点击框。
 */
function resolveHit(e: ThreeEvent<PointerEvent>): Item | null {
  const ids: number[] = [];
  for (const x of e.intersections) {
    const id = (x.object.userData as { itemId?: number }).itemId;
    if (id && !ids.includes(id)) ids.push(id);
  }
  const top = ids.length ? itemById(world, ids[0]) : null;
  if (!top) return null;
  let best = top, depth = depthOf(top);
  for (const id of ids) {
    const it = itemById(world, id);
    if (!it || it.id === top.id) continue;
    const d = depthOf(it);
    if (d > depth && isUnder(it, top)) { best = it; depth = d; }
  }
  if (solidHit(e, best.id) !== null) return best;
  let pick: Item | null = null, pd = Infinity;
  for (const id of ids) {
    const it = itemById(world, id);
    const d = it ? solidHit(e, id) : null;
    if (it && d !== null && d < pd) { pd = d; pick = it; }
  }
  return pick ?? best;
}

/**
 * 指针射线离哪个接线柱最近。own 是这次按下的那件器材：接线柱是小目标，手松一点
 * （鼠标 0.16、触摸 0.28，正好按在黄色小球上或者紧挨着才算）；别的器材的接线柱要正按在小球上才算
 * （鼠标 0.13），否则隔着空气点到后面器材的接线柱，会把前面这件的拖动抢走。
 * front 是射线打到前面那件器材实体上的距离，躲在实体后面的接线柱不算（用户看不见它）。
 */
function terminalAt(e: ThreeEvent<PointerEvent>, front: number, own: number): Term | null {
  let best: Term | null = null, bd = Infinity;
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  const touch = e.pointerType === 'touch';
  for (const it of world.items) {
    const reach = it.id === own ? (touch ? 0.28 : 0.16) : touch ? 0.28 : 0.13;
    for (const t of DEFS[it.type]?.terminals ?? []) {
      const p = termPos(it.id, t.name);
      if (!p) continue;
      const d = e.ray.distanceToPoint(v.set(p[0], p[1], p[2]));
      if (d >= reach || d >= bd) continue;
      if (e.ray.closestPointToPoint(v, c).distanceTo(e.ray.origin) > front + 0.35) continue; // 被挡住了
      bd = d;
      best = { id: it.id, t: t.name };
    }
  }
  return best;
}

/** 离 (x, z) 最近的接线柱（不算自己这根）。 */
function nearestTerminal(x: number, z: number, from: Term, reach = 0.7): Term | null {
  let best: Term | null = null, bd = reach;
  for (const it of world.items) {
    for (const t of DEFS[it.type]?.terminals ?? []) {
      if (it.id === from.id && t.name === from.t) continue;
      const p = termPos(it.id, t.name);
      if (!p) continue;
      const d = Math.hypot(p[0] - x, p[2] - z);
      if (d < bd) { bd = d; best = { id: it.id, t: t.name }; }
    }
  }
  return best;
}

function ItemView({ it }: { it: Item }) {
  const def = DEFS[it.type];
  const stage = useStudioStage();
  const group = useRef<THREE.Group>(null);
  const shadow = useRef<THREE.Group>(null);
  const pose = poseOf(it);
  const sel = selectedId() === it.id;
  const View = def.View;

  useEffect(() => {
    if (group.current) groups.set(it.id, group.current);
    return () => { groups.delete(it.id); };
  }, [it.id]);

  useFrame((_, dt) => {
    def.tick?.(it, Math.min(dt, 0.05));
    const g = group.current;
    if (!g) return;
    // 影子只在器材稳稳放在台面上时才有
    if (shadow.current) shadow.current.visible = !it.host && drag.id !== it.id && !motion.has(it.id);
    if (drag.id === it.id) { g.position.set(drag.x, drag.y + LIFT, drag.z); g.rotation.y = it.rot; return; } // 正被拖着：稍微拎起来
    const p = poseOf(it);
    const mo = motion.get(it.id);
    if (mo) {
      // 小理老师搭建时：器材从空中落到自己的位置上
      mo.t += dt;
      const k = Math.min(1, mo.t / mo.dur), e = 1 - (1 - k) ** 3;
      g.position.set(mo.from[0] + (p.x - mo.from[0]) * e, mo.from[1] + (p.y - mo.from[1]) * e + mo.arc * Math.sin(Math.PI * k), mo.from[2] + (p.z - mo.from[2]) * e);
      g.scale.setScalar(mo.pop ? 0.3 + 0.7 * Math.min(1, k * 1.8) + 0.1 * Math.sin(Math.PI * k) : 1);
      if (k >= 1) { motion.delete(it.id); g.scale.setScalar(1); }
      return;
    }
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.rot;
  });

  /** 从接线柱拉一根导线：松手时附近有别的接线柱就连上。 */
  const startWire = (e: ThreeEvent<PointerEvent>, from: Term) => {
    const p = termPos(from.id, from.t);
    if (!p || !stage) return;
    const plane = new THREE.Vector3(0, p[1], 0);
    let started = false;
    sfx.tap();
    stage.grab(e, (ev) => {
      const q = stage.project(ev.clientX, ev.clientY, plane);
      if (!q) return;
      drag.wire = { from, x: q.x, y: p[1], z: q.z };
      if (!started) { started = true; touch(); }
    }, () => {
      const d = drag.wire;
      drag.wire = null;
      touch();
      if (!d) return;
      const to = nearestTerminal(d.x, d.z, from);
      if (to) wire(from, to);
    }, () => { drag.wire = null; touch(); }); // 被取消（双指缩放开始）：线收回去，不连
  };

  /** 按下：选中并开始拖拽。target 是这次真正要操作的器材（可能挂在别的器材里面）。 */
  const grab = (e: ThreeEvent<PointerEvent>, target: Item) => {
    if (!stage || pinching()) return; // 舞台还没准备好，或正在双指缩放
    // 指针射线离某个接线柱很近：拉导线，而不是拖器材
    const front = solidHit(e, target.id);
    const term = terminalAt(e, front ?? Infinity, target.id);
    if (term) { startWire(e, term); return; }
    const p0 = poseOf(target);
    // 抓着的那一点离器材底部多高：取射线打进这件器材（外形或点击框）的位置。
    // 不能用事件自带的 e.point——按下时最近的那个点击框可能是前面另一件器材的。
    probe.ray.copy(e.ray);
    const own = groups.get(target.id);
    const first = own ? probe.intersectObject(own, true)[0] : null;
    const g = (first ? first.point.y : e.point.y) - p0.y;
    const b = boundsFor(target.type); // 大器材不能拖出台面
    let h = p0.y; // 拖拽平面从它原来所在的高度开始，离开卡位后落回台面，靠近别的卡位时升到卡位的高度；抓着的那一点始终在指针下面
    let start: { x: number; z: number } | null = null;
    let moved = false, slot: ReturnType<typeof slotNearRay> = null, x = p0.x, z = p0.z;
    select(target.id);
    sfx.tap();
    stage.grab(e, (ev) => {
      const q = stage.project(ev.clientX, ev.clientY, new THREE.Vector3(0, h + LIFT + g, 0));
      const ray = stage.ray(ev.clientX, ev.clientY);
      if (!q || !ray) return;
      const nx = clamp(q.x, b.x0, b.x1), nz = clamp(q.z, b.z0, b.z1);
      if (!start) { start = { x: nx, z: nz }; return; }
      if (!moved && Math.hypot(nx - start.x, nz - start.z) < 0.15) return; // 还没开始拖：只是点了一下
      if (!moved) { moved = true; drag.id = target.id; drag.type = target.type; touch(); }
      slot = slotNearRay(target.type, ray, target.id);
      h += ((slot ? slot.y : 0) - h) * 0.3;
      x = nx; z = nz;
      drag.x = nx; drag.y = h; drag.z = nz;
      drag.slot = slot;
    }, (ev) => {
      if (!moved) return;
      drag.id = 0; drag.slot = null;
      touch();
      if (slot) { drop(target.id, x, z, slot); return; }
      // 没挂到卡位上：按松手时指针在台面上的位置落下去。
      // 拖拽途中如果靠近过卡位，器材会被抬高，途中算出来的位置带着这段高度，不能直接用。
      const q = stage.project(ev.clientX, ev.clientY, new THREE.Vector3(0, LIFT + g, 0));
      if (q) { x = clamp(q.x, b.x0, b.x1); z = clamp(q.z, b.z0, b.z1); }
      drop(target.id, x, z, null);
    }, () => {
      if (!moved) return;
      drag.id = 0; drag.slot = null; // 被取消（双指缩放开始）：器材回到原来的位置
      touch();
    });
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => grab(e, resolveHit(e) ?? it);

  const { size } = def;
  return (
    <group ref={group} position={[pose.x, pose.y, pose.z]} rotation={[0, pose.rot, 0]}>
      <group ref={shadow} visible={!it.host}>
        <Shadow w={size[0]} d={size[2]} />
      </group>
      <mesh
        position={[0, size[1] / 2, 0]}
        userData={{ itemId: it.id, hit: true }}
        onPointerDown={onDown}
        onPointerOver={(e) => { e.stopPropagation(); cursor(true); }}
        onPointerOut={() => cursor(false)}
      >
        <boxGeometry args={size} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {sel && (
        // 选中圈：贴着脚印的一圈椭圆
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.03, 0]} scale={[size[0] / 2 + 0.2, size[2] / 2 + 0.2, 1]} userData={{ hit: true }}>
          <ringGeometry args={[1, 1.07, 64]} />
          <meshBasicMaterial color="#FF5B24" transparent opacity={0.9} depthTest={false} />
        </mesh>
      )}
      {focusId() === it.id && <FocusRing size={size} />}
      <View it={it} />
      {def.tags?.(it).map((t, i) => <Tag key={i} {...t} />)}
      {def.terminals?.map((t) => <Terminal key={t.name} t={t} />)}
    </group>
  );
}

/** 小理老师正在操作这件器材：一圈向外扩散的绿环。 */
function FocusRing({ size }: { size: [number, number, number] }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = (clock.elapsedTime % 1.1) / 1.1;
    m.scale.set(size[0] / 2 + 0.25 + t * 0.4, size[2] / 2 + 0.25 + t * 0.4, 1);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - t);
  });
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2} position={[0, 0.05, 0]} raycast={() => {}}>
      <ringGeometry args={[1, 1.12, 64]} />
      <meshBasicMaterial color="#17A673" transparent depthTest={false} />
    </mesh>
  );
}

function Terminal({ t }: { t: TerminalDef }) {
  return (
    <mesh position={t.pos}>
      <sphereGeometry args={[0.11, 14, 10]} />
      <Toon color="#FFD43B" />
      <Ink width={1.6} />
    </mesh>
  );
}

/** 台面上的全部器材。 */
export function Items() {
  const w = useStudio();
  return <>{w.items.map((it) => (DEFS[it.type] ? <ItemView key={it.id} it={it} /> : null))}</>;
}

/** 拖器材时，把能挂的卡位都标出来（只标附近的，免得满台面都是圈）；最近的那个变绿。 */
export function SlotHints() {
  useStudioVersion();
  const list = drag.id ? freeSlotsFor(drag.type, drag.id) : [];
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(() => {
    list.forEach((s, i) => {
      const m = refs.current[i];
      if (!m) return;
      const d = Math.hypot(s.x - drag.x, s.z - drag.z);
      m.visible = d < REACH;
      if (!m.visible) return;
      const on = !!drag.slot && drag.slot.hostId === s.hostId && drag.slot.slot === s.slot;
      const mat = m.material as THREE.MeshBasicMaterial;
      m.position.set(s.x, s.y + 0.04, s.z);
      m.scale.setScalar(on ? 1.3 : 1);
      mat.opacity = on ? 0.95 : 0.3 + 0.4 * (1 - d / REACH);
      mat.color.set(on ? '#17A673' : '#FF5B24');
    });
  });
  return (
    <>
      {list.map((s, i) => (
        <mesh key={`${s.hostId}-${s.slot}`} ref={(m) => { refs.current[i] = m; }} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.3, 0.42, 32]} />
          <meshBasicMaterial transparent opacity={0.55} depthTest={false} />
        </mesh>
      ))}
    </>
  );
}

function WireView({ w }: { w: Wire }) {
  const v = useStudioVersion();
  const geo = useMemo(() => {
    const a = termPos(w.a.id, w.a.t), b = termPos(w.b.id, w.b.t);
    if (!a || !b) return null;
    const len = Math.hypot(a[0] - b[0], a[2] - b[2]);
    const mid = new THREE.Vector3((a[0] + b[0]) / 2, Math.max(0.07, (a[1] + b[1]) / 2 - 0.2 - 0.05 * len), (a[2] + b[2]) / 2);
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(...a), mid, new THREE.Vector3(...b)]);
    return { tube: new THREE.TubeGeometry(curve, 20, 0.045, 6), hit: new THREE.TubeGeometry(curve, 10, 0.13, 6) };
    // 器材移动后要重新算：v 变化时重算
  }, [w, v]);
  useEffect(() => () => { geo?.tube.dispose(); geo?.hit.dispose(); }, [geo]);
  if (!geo) return null;
  return (
    <group>
      <mesh geometry={geo.tube}>
        <Toon color="#E2392B" />
        <Ink width={1.4} />
      </mesh>
      <mesh geometry={geo.hit} onPointerDown={(e) => { if (pinching()) return; e.stopPropagation(); unwire(w.id); }} onPointerOver={() => cursor(true)} onPointerOut={() => cursor(false)}>
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** 正在拉的那根导线。 */
function WirePreview() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current, d = drag.wire;
    if (!m) return;
    const a = d ? termPos(d.from.id, d.from.t) : null;
    m.visible = !!d && !!a;
    if (!d || !a) return;
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(d.x, d.y, d.z), dir = B.clone().sub(A);
    const len = dir.length();
    m.position.copy(A).lerp(B, 0.5);
    m.quaternion.setFromUnitVectors(Y, len > 1e-6 ? dir.divideScalar(len) : Y);
    m.scale.set(1, Math.max(len, 0.001), 1);
  });
  return (
    <mesh ref={ref} visible={false}>
      <cylinderGeometry args={[0.045, 0.045, 1, 6]} />
      <meshBasicMaterial color="#FF5B24" />
    </mesh>
  );
}

/** 全部导线。点一下导线就把它拆掉。 */
export function Wires() {
  const w = useStudio();
  return <>{w.wires.map((x) => <WireView key={x.id} w={x} />)}<WirePreview /></>;
}
