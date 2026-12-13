import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ItemShell, Problem, useTasks } from '../components/ItemShell';
import type { Mood } from '../components/Mascot';
import { Readout, Seg } from '../components/ui';
import { clamp, fmt } from '../lib/drag';
import { sfx } from '../lib/sound';
import { useRaf } from '../lib/useRaf';
import { Block, Glass, GrabHint, Grabbable, Ink, Liquid, PLANES, profiles, Rod, Stage3D, Ticks, Toon, useStage , Label } from '../three/kit';

/* ------------------------------------------------------------------ 实验配置 */

type Cfg = 'naoh-hcl' | 'hcl-naoh' | 'hcl-nh3';
type Ind = 'phenol' | 'methyl';
type Eye = 'level' | 'down' | 'up';
type Rinse = 'yes' | 'no';
type FlaskWash = 'dry' | 'water' | 'analyte';
type Bubble = 'none' | 'before' | 'after';

const C_STD = 0.1; // 标准液浓度 mol/L
const V_ANA = 20; // 移入锥形瓶的待测液体积 mL
const DROP = 0.05; // 一滴 0.05 mL
const HALF = 0.025; // 半滴
const BUBBLE_V = 0.2; // 尖嘴气泡的体积 mL
const DILUTE = 0.9; // 未润洗：标准液被内壁残留的蒸馏水稀释到 90%
const EXTRA = 2; // 用待测液润洗锥形瓶：多带入 2 mL 待测液
const BIAS = 0.15; // 俯视 / 仰视造成的读数偏差 mL
const WAIT = 30; // 终点判断：颜色保持 30 s 不恢复
const V_MAX = 45; // 滴定管里最多能放出的体积 mL

const CFGS: Record<Cfg, { title: string; titrant: string; burette: 'acid' | 'base'; analyte: string; cAna: number; rising: boolean }> = {
  'naoh-hcl': { title: 'NaOH 滴定盐酸', titrant: 'NaOH', burette: 'base', analyte: '盐酸', cAna: 0.108, rising: true },
  'hcl-naoh': { title: '盐酸滴定 NaOH', titrant: 'HCl', burette: 'acid', analyte: 'NaOH 溶液', cAna: 0.096, rising: false },
  'hcl-nh3': { title: '盐酸滴定氨水', titrant: 'HCl', burette: 'acid', analyte: '氨水', cAna: 0.102, rising: false },
};
const CFG_OPTS: [Cfg, string][] = [['naoh-hcl', 'NaOH 滴定盐酸'], ['hcl-naoh', '盐酸滴定 NaOH'], ['hcl-nh3', '盐酸滴定氨水']];
const IND_NAME: Record<Ind, string> = { phenol: '酚酞', methyl: '甲基橙' };
const IND_RANGE: Record<Ind, [number, number]> = { phenol: [8.2, 10], methyl: [3.1, 4.4] };
/** 判断终点用的变色点：酚酞 8.2；甲基橙取 4.4（橙↔黄），红变橙不是终点 */
const IND_POINT: Record<Ind, number> = { phenol: 8.2, methyl: 4.4 };
const EYE_NAME: Record<Eye, string> = { level: '平视', down: '俯视', up: '仰视' };
const EYE_OPTS: [Eye, string][] = [['level', '平视'], ['down', '俯视'], ['up', '仰视']];
const eyeBias = (e: Eye) => (e === 'down' ? -BIAS : e === 'up' ? BIAS : 0);

/** 滴入 vT mL 标准液（实际浓度 cT）后锥形瓶里的 pH。待测液 vA mL、浓度 cA。 */
function phAt(cfg: Cfg, vT: number, cT: number, vA: number, cA: number) {
  const vt = Math.max(0, vT);
  const nT = (cT * vt) / 1000, nA = (cA * vA) / 1000, V = (vA + vt) / 1000;
  if (cfg === 'hcl-nh3') {
    // 强酸滴定弱碱：终点前是 NH₃/NH₄⁺ 缓冲溶液，终点是 NH₄Cl 溶液，终点后是过量的酸
    const pKa = 9.25, pure = 14 - 0.5 * (4.75 - Math.log10(cA));
    if (nT <= 1e-12) return pure;
    if (nT < nA - 1e-12) return clamp(pKa + Math.log10((nA - nT) / nT), 0, pure);
    if (nT <= nA + 1e-12) return clamp(0.5 * (pKa - Math.log10(nA / V)), 0, 14);
    return clamp(-Math.log10((nT - nA) / V), 0, 14);
  }
  const d = nT - nA; // 滴定剂过量的物质的量
  if (Math.abs(d) < 1e-12) return 7;
  const p = -Math.log10(Math.abs(d) / V);
  const titrantIsBase = cfg === 'naoh-hcl';
  if (d > 0) return clamp(titrantIsBase ? 14 - p : p, 0, 14);
  return clamp(titrantIsBase ? p : 14 - p, 0, 14);
}

/** 指示剂是否已经变色（rising：pH 在升高，滴定剂是碱）。 */
const turned = (ph: number, ind: Ind, rising: boolean) => (rising ? ph >= IND_POINT[ind] : ph <= IND_POINT[ind]);

const C_CLEAR = new THREE.Color('#F2F6FA'), C_PINK = new THREE.Color('#F0378A');
const C_RED = new THREE.Color('#E8463A'), C_ORANGE = new THREE.Color('#FF9A3D'), C_YELLOW = new THREE.Color('#FFD43B');
function indColor(ph: number, ind: Ind) {
  if (ind === 'phenol') return C_CLEAR.clone().lerp(C_PINK, clamp((ph - 8.2) / 1.8, 0, 1));
  if (ph <= 3.1) return C_RED.clone();
  if (ph >= 4.4) return C_YELLOW.clone();
  const t = (ph - 3.1) / 1.3;
  return t < 0.5 ? C_RED.clone().lerp(C_ORANGE, t * 2) : C_ORANGE.clone().lerp(C_YELLOW, (t - 0.5) * 2);
}
function colorName(ph: number, ind: Ind) {
  if (ind === 'phenol') return ph >= 10 ? '红色' : ph >= 8.2 ? '浅红' : '无色';
  return ph <= 3.1 ? '红色' : ph >= 4.4 ? '黄色' : '橙色';
}

/* 滴定管：50 mL 刻度占 BLEN 个世界单位，0 刻度在上、向下增大 */
const BX = 0, BTOP = 5.6, BLEN = 3.6, BR = 0.13;
const BOTTOM = BTOP - BLEN - 0.35;
const FLASK = profiles.flask(0.9, 1.5, 0.24);
const BURETTE = profiles.cylinder(BR, BLEN + 0.35);
const levelOf = (v: number) => BTOP - 0.2 - (clamp(v, 0, 50) / 50) * BLEN;

type SceneProps = {
  cfg: Cfg; ind: Ind; vScale: number; seen: number; delivered: number; valve: number; setValve: (v: number) => void;
  color: THREE.Color; swirl: THREE.Color; pink: number;
  drops: number; filled: boolean; bubbleK: number; half: boolean; flush: number; shake: number;
  eye: Eye; reading: boolean; ready: boolean;
};

function Scene(p: SceneProps) {
  const { cfg, ind, vScale, seen, delivered, valve, setValve, color, swirl, pink, drops, filled, bubbleK, half, flush, shake, eye, reading, ready } = p;
  const stage = useStage();
  const C = CFGS[cfg];
  const drop = useRef<THREE.Mesh>(null);
  const lastDrops = useRef(drops);
  const dropT = useRef(1);
  const flask = useRef<THREE.Group>(null);
  const lastShake = useRef(shake);
  const shakeT = useRef(1);
  const stream = useRef<THREE.Group>(null);
  const lastFlush = useRef(flush);
  const flushT = useRef(1);
  const level = levelOf(vScale);
  const liquidH = filled ? Math.max(0.02, level - BOTTOM) : 0;
  const tipY = C.burette === 'base' ? BOTTOM - 1.0 : BOTTOM - 0.72;
  const eyeDy = eye === 'down' ? 0.45 : eye === 'up' ? -0.45 : 0;
  const eyeColor = eye === 'level' ? '#17A673' : '#E2392B';

  useFrame((_, dt) => {
    if (drops !== lastDrops.current) { lastDrops.current = drops; dropT.current = 0; }
    dropT.current = Math.min(1, dropT.current + dt * 4);
    const m = drop.current;
    if (m) {
      m.visible = dropT.current < 1;
      m.position.y = tipY - dropT.current * (tipY - 1.5);
    }
    if (shake !== lastShake.current) { lastShake.current = shake; shakeT.current = 0; }
    shakeT.current = Math.min(1, shakeT.current + dt * 1.5);
    const f = flask.current;
    if (f) {
      const k = shakeT.current < 1 ? Math.sin(shakeT.current * Math.PI * 6) * 0.14 * (1 - shakeT.current) : 0;
      f.rotation.z = k;
      f.position.x = BX + k * 0.7;
    }
    if (flush !== lastFlush.current) { lastFlush.current = flush; flushT.current = 0; }
    flushT.current = Math.min(1, flushT.current + dt * 2.2);
    if (stream.current) stream.current.visible = flushT.current < 1;
  });

  const grabValve = (e: Parameters<typeof stage.grab>[0]) => {
    if (!ready) return;
    sfx.tap();
    const origin = new THREE.Vector3(BX, BOTTOM - 0.45, 0);
    stage.grab(e, (ev) => {
      const q = stage.project(ev.clientX, ev.clientY, origin, PLANES.front);
      if (q) setValve(clamp((q.x - BX) / 0.7, 0, 1));
    });
  };

  const levelLabel = filled ? `${seen.toFixed(2)} mL` : '未装液';
  const flaskLevel = 0.42 + Math.min(delivered, 45) * 0.008;
  return (
    <>
      <Block size={[5.4, 0.25, 3]} position={[0.6, -0.125, 0]} color="#E9DCC4" />
      {/* 铁架台 + 滴定管夹 */}
      <Block size={[1.6, 0.14, 1.1]} position={[-1.4, 0.07, -0.2]} color="#3A3843" />
      <Rod from={[-1.4, 0.1, -0.2]} to={[-1.4, 6.2, -0.2]} r={0.06} color="#8C94A6" />
      <Rod from={[-1.4, 4.2, -0.2]} to={[BX, 4.2, 0]} r={0.045} color="#8C94A6" />
      <mesh position={[BX, 4.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[BR + 0.05, 0.04, 8, 20]} />
        <Toon color="#8C94A6" />
        <Ink width={1.6} />
      </mesh>
      {/* 滴定管 */}
      <group position={[BX, BOTTOM, 0]}>
        {liquidH > 0.02 && <Liquid profile={BURETTE} level={liquidH} color="#BFE3FF" inset={0.02} opacity={0.9} />}
        <Glass profile={BURETTE} />
        <group position={[0, 0.35, 0]}>
          <Ticks r={BR} from={-0.2} to={BLEN - 0.2} step={BLEN / 50} major={5} arc={1.1} />
        </group>
      </group>
      {[0, 10, 20, 30, 40, 50].map((ml) => (
        <Label key={ml} position={[BX - 0.34, levelOf(ml), 0.12]} center style={{ pointerEvents: 'none' }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#15141A' }}>{ml}</span>
        </Label>
      ))}
      <Label position={[BX + 1.05, BTOP - 0.05, 0]} center style={{ pointerEvents: 'none' }}>
        <span className="hud-label">{C.titrant} 0.1000 mol/L · {C.burette === 'base' ? '碱式' : '酸式'}滴定管</span>
      </Label>
      {/* 尖嘴：酸式是玻璃活塞，碱式是橡胶管 + 玻璃珠 */}
      {C.burette === 'acid' ? (
        <>
          <mesh position={[BX, BOTTOM - 0.35, 0]}>
            <cylinderGeometry args={[BR * 0.6, 0.03, 0.7, 14]} />
            <Toon color="#E8F2FF" opacity={0.7} />
            <Ink width={1.6} />
          </mesh>
          <Grabbable onGrab={grabValve} enabled={ready}>
            <group position={[BX, BOTTOM - 0.25, 0]} rotation={[0, 0, (-valve * Math.PI) / 2]}>
              <Block size={[0.7, 0.12, 0.12]} position={[0.2, 0, 0.12]} color="#FF5B24" />
              <mesh position={[0.2, 0, 0.12]}><boxGeometry args={[1.2, 0.6, 0.5]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
            </group>
            <mesh position={[BX, BOTTOM - 0.25, 0.12]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.09, 0.09, 0.16, 16]} />
              <Toon color="#FFD43B" />
              <Ink width={1.6} />
            </mesh>
            {ready && valve === 0 && <group position={[BX + 0.6, BOTTOM - 0.25, 0.2]}><GrabHint r={0.18} /></group>}
          </Grabbable>
        </>
      ) : (
        <>
          <mesh position={[BX, BOTTOM - 0.32, 0]}>
            <cylinderGeometry args={[0.075, 0.075, 0.64, 14]} />
            <Toon color="#3A3843" />
            <Ink width={1.6} />
          </mesh>
          <mesh position={[BX, BOTTOM - 0.8, 0]}>
            <cylinderGeometry args={[0.05, 0.028, 0.4, 12]} />
            <Toon color="#E8F2FF" opacity={0.7} />
            <Ink width={1.4} />
          </mesh>
          <Grabbable onGrab={grabValve} enabled={ready}>
            <mesh position={[BX, BOTTOM - 0.32, 0.08]}>
              <sphereGeometry args={[0.095, 16, 12]} />
              <Toon color="#FFD43B" />
              <Ink width={1.6} />
            </mesh>
            <mesh position={[BX + 0.25, BOTTOM - 0.32, 0.1]}><boxGeometry args={[1.1, 0.6, 0.5]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
            {ready && valve === 0 && <group position={[BX + 0.6, BOTTOM - 0.32, 0.2]}><GrabHint r={0.18} /></group>}
          </Grabbable>
        </>
      )}
      {/* 尖嘴里的气泡 / 悬着的半滴 / 落下的液滴 */}
      {bubbleK > 0.02 && (
        <mesh position={[BX, BOTTOM - (C.burette === 'base' ? 0.78 : 0.5), 0.05]} scale={bubbleK}>
          <sphereGeometry args={[0.055, 12, 8]} />
          <meshBasicMaterial color="#FFFFFF" transparent opacity={0.9} />
        </mesh>
      )}
      {half && (
        <mesh position={[BX, tipY - 0.02, 0]}>
          <sphereGeometry args={[0.045, 12, 8]} />
          <Toon color="#BFE3FF" />
        </mesh>
      )}
      <mesh ref={drop} position={[BX, tipY, 0]} visible={false}>
        <sphereGeometry args={[0.05, 10, 8]} />
        <Toon color="#BFE3FF" />
      </mesh>
      {/* 洗瓶：把悬着的半滴用蒸馏水冲进锥形瓶 */}
      <group position={[1.75, 0, 0.35]}>
        <mesh position={[0, 0.45, 0]}>
          <cylinderGeometry args={[0.32, 0.36, 0.9, 20]} />
          <Toon color="#CFEFFF" opacity={0.75} />
          <Ink width={1.6} />
        </mesh>
        <Block size={[0.24, 0.16, 0.24]} position={[0, 0.98, 0]} color="#2F5BEA" ink={1.4} />
        <Rod from={[0, 1.0, 0]} to={[-0.75, 1.75, -0.1]} r={0.025} color="#2F5BEA" ink={0} />
        <Label position={[0, -0.22, 0.45]} center style={{ pointerEvents: 'none' }}><span className="hud-label">洗瓶（蒸馏水）</span></Label>
      </group>
      <group ref={stream} visible={false}>
        <Rod from={[1.0, 1.75, 0.25]} to={[0.12, 1.45, 0.1]} r={0.022} color="#9FD3F5" ink={0} />
      </group>
      {/* 锥形瓶 */}
      <group ref={flask} position={[BX, 0, 0]}>
        <Liquid profile={FLASK} level={flaskLevel} color={color} opacity={0.88} />
        {pink > 0.02 && (
          <mesh position={[0.22, flaskLevel - 0.02, 0.12]} scale={0.6 + pink * 0.8}>
            <sphereGeometry args={[0.2, 14, 10]} />
            <meshBasicMaterial color={swirl} transparent opacity={Math.min(0.85, pink)} depthWrite={false} />
          </mesh>
        )}
        <Glass profile={FLASK} />
        <Label position={[0, -0.05, 1.05]} center style={{ pointerEvents: 'none' }}>
          <span className="hud-label">{C.analyte} {V_ANA}.00 mL + {IND_NAME[ind]}</span>
        </Label>
      </group>
      {/* 白瓷板：便于观察颜色 */}
      <Block size={[2.2, 0.04, 2.2]} position={[BX, 0.02, 0]} color="#FFFFFF" ink={1.4} />
      {/* 读数视线 */}
      {reading && (
        <>
          <Rod from={[BX + 0.7, level + eyeDy, 0]} to={[BX + 0.12, level, 0]} r={0.012} color={eyeColor} ink={0} />
          <Label position={[BX + 0.85, level + eyeDy, 0]} center style={{ pointerEvents: 'none' }}>
            <span className="hud-chip" style={{ background: eyeColor }}>视线 {EYE_NAME[eye]} · 读数 {levelLabel}</span>
          </Label>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ 滴定曲线 */

function Curve({ points, vT, ph, ind, vEq, jump, titrant }: {
  points: [number, number][]; vT: number; ph: number; ind: Ind; vEq: number; jump: [number, number]; titrant: string;
}) {
  const W = 300, H = 196, P = 30;
  const cx = (v: number) => P + (clamp(v, 0, 40) / 40) * (W - P - 8);
  const cy = (p: number) => H - 22 - (clamp(p, 0, 14) / 14) * (H - 38);
  const [lo, hi] = IND_RANGE[ind];
  const jlo = Math.min(jump[0], jump[1]), jhi = Math.max(jump[0], jump[1]);
  const band = ind === 'phenol' ? '#F0378A' : '#FF9A3D';
  return (
    <svg className="stage-chart stage-ui" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <rect x={P} y={cy(hi)} width={W - P - 8} height={cy(lo) - cy(hi)} fill={band} opacity="0.2" />
      <text x={P + 4} y={cy(hi) - 3} fontSize="10" fontWeight="700" fill={band}>{IND_NAME[ind]}变色范围 {lo}~{hi}</text>
      {[0, 7, 14].map((p) => (
        <g key={p}>
          <line x1={P} x2={W - 8} y1={cy(p)} y2={cy(p)} stroke="#15141A" strokeOpacity="0.12" />
          <text x={P - 6} y={cy(p) + 4} fontSize="10" textAnchor="end" fontWeight="700">{p}</text>
        </g>
      ))}
      {[0, 10, 20, 30, 40].map((v) => <text key={v} x={cx(v)} y={H - 6} fontSize="10" textAnchor="middle" fontWeight="700">{v}</text>)}
      <text x={P + 4} y={16} fontSize="11" fontWeight="700">pH</text>
      <text x={W - 10} y={H - 24} fontSize="10" textAnchor="end" fill="#6B6874">V({titrant})/mL</text>
      {/* pH 突跃范围：终点前后各 0.1% 的 pH */}
      <line x1={P} x2={W - 8} y1={cy(jhi)} y2={cy(jhi)} stroke="#2F5BEA" strokeWidth="1.2" strokeDasharray="4 3" />
      <line x1={P} x2={W - 8} y1={cy(jlo)} y2={cy(jlo)} stroke="#2F5BEA" strokeWidth="1.2" strokeDasharray="4 3" />
      <text x={W - 10} y={cy(jhi) + (jhi > 11 ? 12 : -4)} fontSize="10" textAnchor="end" fontWeight="700" fill="#2F5BEA">突跃 {fmt(jlo, 1)}~{fmt(jhi, 1)}</text>
      <line x1={cx(vEq)} x2={cx(vEq)} y1={cy(14)} y2={cy(0)} stroke="#15141A" strokeOpacity="0.45" strokeDasharray="3 3" />
      <text x={cx(vEq) + 3} y={cy(13.2)} fontSize="10" fill="#15141A">恰好中和 {fmt(vEq, 2)} mL</text>
      <polyline points={points.map(([v, p]) => `${cx(v)},${cy(p)}`).join(' ')} fill="none" stroke="#17A673" strokeWidth="3" strokeLinejoin="round" />
      <rect x={cx(vT) - 4} y={cy(ph) - 4} width="8" height="8" fill="#FFD43B" stroke="#15141A" strokeWidth="2" />
    </svg>
  );
}

/* ------------------------------------------------------------------ 读数放大镜 */

function Lens({ seen, truth, eye, filled }: { seen: number; truth: number; eye: Eye; filled: boolean }) {
  const W = 152, H = 200, X0 = 50, X1 = 116, TOP = 26, BOT = H - 46;
  const mid = clamp(seen, 1, 49);
  const y = (v: number) => (TOP + BOT) / 2 + (v - mid) * 56;
  const ticks: number[] = [];
  for (let i = Math.ceil((mid - 1.4) * 10); i <= Math.floor((mid + 1.4) * 10); i++) ticks.push(i / 10);
  const dy = eye === 'down' ? -32 : eye === 'up' ? 32 : 0;
  const eyeColor = eye === 'level' ? '#17A673' : '#E2392B';
  const ys = clamp(y(seen), TOP + 8, BOT - 8), yt = clamp(y(truth), TOP + 4, BOT - 4);
  return (
    <svg className="stage-chart stage-ui" style={{ right: 'auto', left: 10, bottom: 10 }} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <text x="8" y="16" fontSize="11" fontWeight="700">读数放大镜 · 分度值 0.1 mL</text>
      <rect x={X0} y={TOP} width={X1 - X0} height={BOT - TOP} fill="#F4F8FF" />
      {filled && (
        <path d={`M${X0} ${ys - 8} Q${(X0 + X1) / 2} ${ys + 8} ${X1} ${ys - 8} L${X1} ${BOT} L${X0} ${BOT} Z`} fill="#BFE3FF" />
      )}
      <line x1={X0} x2={X0} y1={TOP} y2={BOT} stroke="#15141A" strokeWidth="2.5" />
      <line x1={X1} x2={X1} y1={TOP} y2={BOT} stroke="#15141A" strokeWidth="2.5" />
      {ticks.map((v) => {
        const big = Math.abs(v - Math.round(v)) < 1e-6, half = Math.abs(v * 2 - Math.round(v * 2)) < 1e-6;
        const yy = y(v);
        if (yy < TOP + 2 || yy > BOT - 2) return null;
        return (
          <g key={v}>
            <line x1={X0 - (big ? 14 : half ? 9 : 5)} x2={X0} y1={yy} y2={yy} stroke="#15141A" strokeWidth={big ? 2 : 1} />
            {half && <text x={X0 - 16} y={yy + 4} fontSize="11" textAnchor="end" fontFamily="var(--num)" fontWeight={big ? 800 : 400}>{v.toFixed(1)}</text>}
          </g>
        );
      })}
      {filled && Math.abs(seen - truth) > 0.005 && (
        <g>
          <line x1={X0} x2={X1} y1={yt} y2={yt} stroke="#E2392B" strokeWidth="1.5" strokeDasharray="4 3" />
          <text x={X1 + 3} y={yt + 4} fontSize="10" fill="#E2392B" fontWeight="700">真实</text>
        </g>
      )}
      <line x1={14} x2={X0 - 2} y1={ys + dy} y2={ys} stroke={eyeColor} strokeWidth="2" />
      <circle cx={12} cy={ys + dy} r={5} fill="#fff" stroke={eyeColor} strokeWidth="2" />
      <text x={X1 + 3} y={ys + 4} fontSize="10" fill="#15141A" fontWeight="700">视线</text>
      <text x="8" y={H - 24} fontSize="12">读数 <tspan fontFamily="var(--num)" fontSize="15" fontWeight="800" fill={eyeColor}>{filled ? seen.toFixed(2) : '—'}</tspan> mL</text>
      <text x="8" y={H - 8} fontSize="10" fill={eyeColor} fontWeight="700">
        {eye === 'level' ? '平视：视线与凹液面最低处相平' : eye === 'down' ? `俯视：读数比真实值小 ${BIAS} mL` : `仰视：读数比真实值大 ${BIAS} mL`}
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------------ 页面 */

type Run = { v0: number; v1: number; v: number; errs: string[] };
const WHY: Record<string, string> = {
  滴定管没有用标准液润洗: '标准液被内壁残留的蒸馏水稀释，滴定消耗的体积偏大 → 结果偏高',
  锥形瓶用待测液润洗: '锥形瓶里多带了待测液，消耗的标准液偏多 → 结果偏高',
  滴定前尖嘴有气泡: '气泡被液体填满，这部分没进锥形瓶，读数差偏大 → 结果偏高',
  滴定后尖嘴有气泡: '尖嘴里的液体流进了锥形瓶，读数差偏小 → 结果偏低',
  初读数俯视: '初读数偏小，读数差偏大 → 结果偏高',
  初读数仰视: '初读数偏大，读数差偏小 → 结果偏低',
  末读数俯视: '末读数偏小，读数差偏小 → 结果偏低',
  末读数仰视: '末读数偏大，读数差偏大 → 结果偏高',
  指示剂选择不当: '指示剂的变色点落在 pH 突跃之外，终点提前或推后，结果偏差很大',
};

/** 平行滴定：与中位数相差超过 0.10 mL 的数据剔除。不足 3 次时全部保留。 */
function keepFlags(rs: Run[]) {
  if (rs.length < 3) return rs.map(() => true);
  const vs = rs.map((r) => r.v).sort((a, b) => a - b);
  const med = vs[Math.floor(vs.length / 2)];
  return rs.map((r) => Math.abs(r.v - med) <= 0.1);
}

const CELL: React.CSSProperties = { border: '1.5px solid #15141A', padding: '4px 6px', textAlign: 'left', verticalAlign: 'top' };

export default function Titration() {
  const [cfg, setCfg] = useState<Cfg>('naoh-hcl');
  const [ind, setInd] = useState<Ind>('phenol');
  const [leak, setLeak] = useState(false);
  const [wash, setWash] = useState(false);
  const [rinse, setRinse] = useState<Rinse>('yes');
  const [flaskWash, setFlaskWash] = useState<FlaskWash>('dry');
  const [bubble, setBubble] = useState<Bubble>('none');
  const [filled, setFilled] = useState(false);
  const [v0, setV0] = useState(0);
  const [read0, setRead0] = useState<number | null>(null);
  const [read0Eye, setRead0Eye] = useState<Eye>('level');
  const [read1, setRead1] = useState<number | null>(null);
  const [delivered, setDelivered] = useState(0);
  const [valve, setValve] = useState(0);
  const [half, setHalf] = useState(false);
  const [pink, setPink] = useState(0);
  const [hold, setHold] = useState(0);
  const [drops, setDrops] = useState(0);
  const [flush, setFlush] = useState(0);
  const [shake, setShake] = useState(0);
  const [eye, setEye] = useState<Eye>('level');
  const [runs, setRuns] = useState<Run[]>([]);
  const [note, setNote] = useState<{ text: ReactNode; mood: Mood } | null>(null);
  const [points, setPoints] = useState<[number, number][]>([[0, phAt('naoh-hcl', 0, C_STD, V_ANA, CFGS['naoh-hcl'].cAna)]]);
  const acc = useRef(0);
  const { tasks, complete } = useTasks('titration', [
    '完成准备（检漏、洗涤、润洗、赶气泡、调液面）并滴定到终点，记录第 1 组读数',
    '做 3 次平行滴定，剔除偏离的数据，算出平均值',
    '故意做错一次（不润洗 / 润洗锥形瓶 / 气泡 / 俯视仰视），看结果偏差多少',
    '算出练一练里的答案',
  ]);

  const C = CFGS[cfg];
  const cStd = rinse === 'yes' ? C_STD : C_STD * DILUTE; // 标准液的实际浓度
  const vAna = V_ANA + (flaskWash === 'analyte' ? EXTRA : 0); // 锥形瓶里待测液的真实体积
  const vEq = (C.cAna * vAna) / cStd; // 恰好中和时应滴入的体积
  const ph = phAt(cfg, delivered, cStd, vAna, C.cAna);
  const isTurned = turned(ph, ind, C.rising);
  const bubbleOff = bubble === 'before' ? BUBBLE_V * Math.min(1, delivered / BUBBLE_V) : bubble === 'after' ? -BUBBLE_V * Math.min(1, delivered / vEq) : 0;
  const vScale = v0 + delivered + bubbleOff; // 滴定管刻度上的真实读数
  const seen = vScale + eyeBias(eye); // 学生从当前视线看到的读数
  const phase: 'prep' | 'read0' | 'titrate' | 'hold' | 'done' = !filled ? 'prep' : read0 === null ? 'read0' : read1 !== null ? 'done' : isTurned && valve === 0 ? 'hold' : 'titrate';
  const canDrop = phase === 'titrate' || phase === 'hold';
  const reading = phase === 'read0' || canDrop;
  const progress = delivered / vEq;
  const jump: [number, number] = [phAt(cfg, vEq * 0.999, cStd, vAna, C.cAna), phAt(cfg, vEq * 1.001, cStd, vAna, C.cAna)];
  const color = useMemo(() => indColor(ph, ind), [ph, ind]);
  const swirl = useMemo(() => indColor(C.rising ? 12 : 2, ind), [C.rising, ind]);
  const keep = keepFlags(runs);
  const good = runs.filter((_, i) => keep[i]);
  const vAvg = good.length ? good.reduce((a, r) => a + r.v, 0) / good.length : 0;
  const cMeas = (C_STD * vAvg) / V_ANA; // 学生用标签浓度算出的结果
  const dev = ((cMeas - C.cAna) / C.cAna) * 100;

  const fail = (text: ReactNode) => { sfx.fail(); setNote({ text, mood: 'oops' }); };
  const say = (text: ReactNode, mood: Mood = 'happy') => setNote({ text, mood });

  const pushPoint = (nv: number, c: Cfg = cfg, cs: number = cStd, va: number = vAna) =>
    setPoints((p) => (Math.abs(p[p.length - 1][0] - nv) > 0.09 ? [...p, [nv, phAt(c, nv, cs, va, CFGS[c].cAna)]] : p));

  const addDrops = (n: number) => {
    const nv = Math.min(V_MAX, Number((delivered + n * DROP).toFixed(3)));
    if (nv <= delivered) return;
    setDelivered(nv);
    pushPoint(nv);
    setDrops((d) => d + n);
    setHold(0);
    setPink((k) => Math.max(k, 0.35 + 0.65 * Math.min(1, progress) ** 2));
    sfx.drip();
  };

  useRaf(valve > 0.02 && canDrop, (dt) => {
    acc.current += dt * valve * valve * 40;
    const n = Math.floor(acc.current);
    if (!n) return;
    acc.current -= n;
    addDrops(n);
  });
  // 终点判断：变色后关闭活塞，观察颜色能否保持 30 s
  useRaf(isTurned && valve === 0 && canDrop, (dt) => setHold((h) => h + dt));
  // 局部变红：越接近终点褪得越慢（所以要摇匀）
  useRaf(pink > 0, (dt) => setPink((k) => Math.max(0, k - dt * (progress > 0.97 ? 0.08 : progress > 0.9 ? 0.25 : 0.7))));

  /** 回到滴定开始：keepFill 保留准备步骤（重新装液），否则连准备一起重做。 */
  const resetRun = (c: Cfg, r: Rinse, f: FlaskWash, keepFill: boolean) => {
    const cs = r === 'yes' ? C_STD : C_STD * DILUTE, va = V_ANA + (f === 'analyte' ? EXTRA : 0);
    setDelivered(0);
    setRead0(null);
    setRead1(null);
    setValve(0);
    setHalf(false);
    setPink(0);
    setHold(0);
    setPoints([[0, phAt(c, 0, cs, va, CFGS[c].cAna)]]);
    setV0(keepFill ? Number((Math.random() * 0.5).toFixed(2)) : 0);
    setFilled(keepFill);
    setNote(null);
  };
  const restart = (c: Cfg = cfg) => {
    sfx.tap();
    setCfg(c);
    setLeak(false);
    setWash(false);
    setRinse('yes');
    setFlaskWash('dry');
    setBubble('none');
    setRuns([]);
    setEye('level');
    setRead0Eye('level');
    resetRun(c, 'yes', 'dry', false);
  };
  const refill = () => { sfx.pour(); resetRun(cfg, rinse, flaskWash, true); };

  const fill = () => {
    if (!leak || !wash) { fail('先完成检漏和蒸馏水洗涤，才能装标准液。'); return; }
    sfx.pour();
    setFilled(true);
    const v = Number((Math.random() * 0.5).toFixed(2));
    setV0(v);
    say(<>标准液装好了，液面调到 <b>0 刻度以下</b>（{v.toFixed(2)} mL）。{bubble === 'none' ? '尖嘴没有气泡。' : '注意：尖嘴里还有气泡！'}现在<b>平视</b>凹液面最低处，读出初读数并点「记录初读数」。</>);
  };

  const halfDrop = () => {
    sfx.drip();
    setHalf(true);
    say('半滴操作：让液滴悬在尖嘴<b>而不落下</b>，再用洗瓶的蒸馏水把它冲进锥形瓶。悬着的半滴不算在读数里，所以冲入之前不能读数。', 'think');
  };
  const flushHalf = () => {
    sfx.splash();
    setHalf(false);
    setFlush((f) => f + 1);
    const nv = Math.min(V_MAX, Number((delivered + HALF).toFixed(3)));
    setDelivered(nv);
    pushPoint(nv);
    setHold(0);
    setPink((k) => Math.max(k, 0.35 + 0.65 * Math.min(1, progress) ** 2));
  };
  const stir = () => { sfx.tap(); setShake((s) => s + 1); setPink(0); };

  const errList = (e0: Eye, e1: Eye) => {
    const xs: string[] = [];
    if (rinse === 'no') xs.push('滴定管没有用标准液润洗');
    if (flaskWash === 'analyte') xs.push('锥形瓶用待测液润洗');
    if (bubble === 'before') xs.push('滴定前尖嘴有气泡');
    if (bubble === 'after') xs.push('滴定后尖嘴有气泡');
    if (e0 !== 'level') xs.push(`初读数${EYE_NAME[e0]}`);
    if (e1 !== 'level') xs.push(`末读数${EYE_NAME[e1]}`);
    if (!(ind === 'phenol' ? phenolOk : methylOk)) xs.push('指示剂选择不当');
    return xs;
  };

  const record = () => {
    if (phase === 'read0') {
      sfx.pop();
      const v = Number(seen.toFixed(2));
      setRead0(v);
      setRead0Eye(eye);
      say(<>初读数 <b>{v.toFixed(2)} mL</b>（{EYE_NAME[eye]}）。{eye !== 'level' ? `注意：${EYE_NAME[eye]}时读数比真实液面${eye === 'down' ? '小' : '大'} ${BIAS} mL。` : ''}现在可以滴定了：{C.burette === 'base' ? '左手捏玻璃珠' : '左手控制活塞'}，右手摇锥形瓶，眼睛盯着锥形瓶里的颜色。</>);
      return;
    }
    if (phase !== 'titrate' && phase !== 'hold') return;
    if (half) { fail('尖嘴还挂着半滴。先点「蒸馏水冲入」把它冲进锥形瓶，再读数——挂在尖嘴上的液滴会让读数差偏大。'); return; }
    if (!isTurned) { fail(`颜色还没变（现在是${colorName(ph, ind)}），不能算终点。${progress > 0.9 ? '再滴一滴或半滴看看。' : ''}`); return; }
    if (valve > 0) { fail(`先把${C.burette === 'base' ? '玻璃珠' : '活塞'}关上，再观察颜色。`); return; }
    if (hold < WAIT) { fail(`再观察 ${Math.ceil(WAIT - hold)} 秒。终点要求<b>半分钟内颜色不恢复原色</b>。`); return; }
    const v1 = Number(seen.toFixed(2));
    const start = read0 as number;
    const v = Number((v1 - start).toFixed(2));
    const errs = errList(read0Eye, eye);
    const all = [...runs, { v0: start, v1, v, errs }];
    const k = keepFlags(all);
    const ok = all.filter((_, i) => k[i]);
    const avg = ok.reduce((a, r) => a + r.v, 0) / ok.length;
    const cm = (C_STD * avg) / V_ANA, dv = ((cm - C.cAna) / C.cAna) * 100;
    setRuns(all);
    setRead1(v1);
    sfx.success();
    complete(0);
    if (all.length >= 3 && ok.length >= 2) complete(1);
    if (errs.length) complete(2);
    say(<>第 {all.length} 次：初读数 {start.toFixed(2)} mL，末读数 {v1.toFixed(2)} mL，消耗 {C.titrant} <b>{v.toFixed(2)} mL</b>。
      有效数据平均 {avg.toFixed(2)} mL，c({C.analyte}) = 0.1000 × {avg.toFixed(2)} / {V_ANA}.00 = <b>{cm.toFixed(4)} mol/L</b>
      （真实值 {C.cAna.toFixed(4)}，{dv >= 0 ? '偏高' : '偏低'} {Math.abs(dv).toFixed(1)}%）。
      {errs.length ? <>原因：{errs.join('、')}。</> : '这次操作规范，结果准确。'}
      {all.length < 3 ? `再点「重新装液」做第 ${all.length + 1} 次平行滴定。` : ''}</>, errs.length ? 'oops' : 'wow');
  };

  const guide = (): { text: ReactNode; mood: Mood } => {
    if (phase === 'prep') {
      if (!leak) return { text: <>今天做<b>酸碱中和滴定</b>：用滴定管里的标准液（{C.titrant}，0.1000 mol/L）滴定锥形瓶里 {V_ANA}.00 mL 未知的{C.analyte}，再由消耗的体积算出它的浓度。第一步<b>检漏</b>：关闭活塞，把滴定管倾斜，再把活塞转 180°，看尖嘴处是否漏液。{C.burette === 'base' ? '碱式滴定管要捏紧玻璃珠，检查橡胶管处是否漏液。' : ''}</>, mood: 'think' };
      if (!wash) return { text: <>检漏通过，不漏液。接着用<b>蒸馏水</b>把滴定管洗 2～3 次，洗掉内壁的杂质。洗完再用标准液润洗。</>, mood: 'think' };
      return { text: <>洗涤完成。现在在右边选好<b>润洗方式</b>、<b>锥形瓶怎么处理</b>和<b>尖嘴气泡</b>，再点「装液」。这些选择会直接影响最后算出的浓度——可以故意选错，看看结果偏多少。</>, mood: 'think' };
    }
    if (phase === 'read0') return { text: <>读初读数：视线与凹液面最低处相平（<b>平视</b>），估读到 0.01 mL。{eye !== 'level' ? `你选的是${EYE_NAME[eye]}，读数会比真实液面${eye === 'down' ? '小' : '大'} ${BIAS} mL——左边放大镜里的红色虚线是真实液面。` : ''}</>, mood: 'think' };
    if (phase === 'hold') return { text: <>颜色变了（{colorName(ph, ind)}）！{hold < WAIT ? `先别急：终点要求<b>半分钟内不恢复原色</b>，还要再观察 ${Math.ceil(WAIT - hold)} 秒。` : '已经保持 30 秒没有恢复，<b>到达终点</b>。平视读出末读数，点「记录终点读数」。'}</>, mood: hold < WAIT ? 'think' : 'wow' };
    if (progress > 1.02) return { text: <>滴过量了：已经滴入 {fmt(delivered, 2)} mL，恰好中和只需要 {fmt(vEq, 2)} mL。多滴的部分会让结果偏高——下次接近终点时要改成<b>半滴</b>操作。</>, mood: 'oops' };
    if (ind === 'methyl' && C.rising && ph >= 3.1 && ph < 4.4) return { text: <>溶液由红色变成<b>橙色</b>了，但这还不是终点：甲基橙作指示剂时要滴到<b>橙色变黄色</b>（pH 4.4）才算终点。</>, mood: 'think' };
    if (progress > 0.97) return { text: <>很接近终点了！局部变红后褪得很慢，说明只差一点点。改用<b>半滴</b>：让液滴悬在尖嘴，再用蒸馏水冲入锥形瓶。</>, mood: 'think' };
    if (progress > 0.85) return { text: <>快到终点了（已滴入 {fmt(delivered, 2)} mL）。把{C.burette === 'base' ? '玻璃珠' : '活塞'}开小一点，或者用「只滴一滴」，并不断摇匀。局部变红、摇匀后消失，说明还没到终点。</>, mood: 'think' };
    return { text: <>滴定中：已滴入 <b>{fmt(delivered, 2)} mL</b>，pH = {fmt(ph, 2)}，溶液是{colorName(ph, ind)}。{C.burette === 'base' ? '左手捏玻璃珠' : '左手控制活塞'}控制流速，右手摇锥形瓶，眼睛盯着锥形瓶里的颜色变化。</>, mood: 'happy' };
  };
  const talk = note ?? guide();
  const jlo = Math.min(jump[0], jump[1]), jhi = Math.max(jump[0], jump[1]);
  const phenolOk = IND_POINT.phenol >= jlo && IND_POINT.phenol <= jhi;
  const methylOk = IND_POINT.methyl >= jlo && IND_POINT.methyl <= jhi;
  const errsNow = [...new Set(good.flatMap((r) => r.errs))];
  const bubbleK = bubble === 'none' ? 0 : bubble === 'before' ? Math.max(0, 1 - delivered / BUBBLE_V) : Math.min(1, delivered / vEq);
  const lens = <Lens seen={seen} truth={vScale} eye={eye} filled={filled} />;
  const curve = <Curve points={points} vT={delivered} ph={ph} ind={ind} vEq={vEq} jump={jump} titrant={C.titrant} />;

  const stage = (
    <Stage3D
      views={[
        { label: '斜视', az: 22, el: 12, dist: 12.5, target: [0.2, 2.9, 0] },
        { label: '看液面', az: 0, el: 2, dist: 5, target: [0, 3.6, 0] },
        { label: '看锥形瓶', az: 10, el: 22, dist: 5.5, target: [0, 0.7, 0] },
      ]}
      background="#E8F1EC"
      overlay={
        <>
          <div className="hud">
            <span className="hud-chip">{C.title} · {IND_NAME[ind]} · {C.burette === 'base' ? '碱式滴定管（玻璃珠）' : '酸式滴定管（玻璃活塞）'}</span>
            <span className="hud-chip">pH <b>{fmt(ph, 2)}</b> · {colorName(ph, ind)}</span>
            <span className="hud-chip">已滴入 <b>{fmt(delivered, 2)}</b> mL</span>
            {phase === 'prep' && <span className="hud-chip warn">先完成右边「实验前准备」</span>}
            {phase === 'read0' && <span className="hud-chip warn">读初读数（平视）后记录</span>}
            {phase === 'titrate' && progress > 0.9 && !isTurned && <span className="hud-chip warn">接近终点：改用半滴</span>}
            {phase === 'hold' && <span className="hud-chip warn">已变色 · 观察 {Math.max(0, Math.ceil(WAIT - hold))} s</span>}
            {phase === 'done' && <span className="hud-chip ok">本次已记录 · 消耗 {runs[runs.length - 1]?.v.toFixed(2)} mL</span>}
            <span className="hud-chip">{C.burette === 'base' ? '左手捏玻璃珠' : '左手控制活塞'} · 右手摇锥形瓶 · 眼睛看锥形瓶</span>
          </div>
          {lens}
          {curve}
        </>
      }
      below={<>{lens}{curve}</>}
    >
      <Scene cfg={cfg} ind={ind} vScale={vScale} seen={seen} delivered={delivered} valve={valve} setValve={setValve} color={color} swirl={swirl} pink={pink}
        drops={drops} filled={filled} bubbleK={bubbleK} half={half} flush={flush} shake={shake} eye={eye} reading={reading} ready={canDrop} />
    </Stage3D>
  );

  const prepRow = (title: string, body: ReactNode, hint: string) => (
    <div style={{ display: 'grid', gap: 4 }}>
      <span style={{ fontSize: 13, fontWeight: 700 }}>{title}</span>
      {body}
      <span className="muted" style={{ fontSize: 12 }}>{hint}</span>
    </div>
  );

  return (
    <ItemShell
      id="titration"
      stage={stage}
      tasks={tasks}
      mood={talk.mood}
      say={talk.text}
      controls={
        <>
          <Seg value={cfg} onChange={(c) => restart(c)} options={CFG_OPTS} />
          <Seg value={ind} onChange={(i) => { sfx.tap(); setInd(i); resetRun(cfg, rinse, flaskWash, filled); say('换了指示剂，这一遍要重新滴定。', 'think'); }} options={[['phenol', '酚酞'], ['methyl', '甲基橙']]} />
          <Seg value={eye} onChange={(e) => { sfx.tap(); setEye(e); }} options={EYE_OPTS} />
          <button type="button" className="btn sm tomato" onClick={() => { sfx.tap(); setValve(0); }} disabled={!canDrop}>关{C.burette === 'base' ? '玻璃珠' : '活塞'}</button>
          <button type="button" className="btn sm" onClick={() => addDrops(1)} disabled={!canDrop}>只滴一滴</button>
          <button type="button" className="btn sm" onClick={halfDrop} disabled={!canDrop || half}>半滴</button>
          {half && <button type="button" className="btn sm sky" onClick={flushHalf}>蒸馏水冲入</button>}
          <button type="button" className="btn sm" onClick={stir} disabled={!filled}>摇匀</button>
          <button type="button" className="btn sm sun" onClick={record} disabled={phase === 'prep' || phase === 'done'}>{phase === 'read0' ? '记录初读数' : '记录终点读数'}</button>
          <button type="button" className="btn sm" onClick={refill} disabled={phase === 'prep'}>重新装液</button>
          <button type="button" className="btn sm ghost" onClick={() => restart()}>重新开始</button>
        </>
      }
      readout={
        <Readout items={[
          ['已滴入标准液', `${fmt(delivered, 2)} mL`],
          ['溶液 pH', fmt(ph, 2)],
          ['指示剂颜色', colorName(ph, ind)],
          ['滴定管读数', filled ? `${seen.toFixed(2)} mL` : '未装液'],
        ]} />
      }
      side={
        <>
          <div className="card">
            <h3>实验前准备</h3>
            <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>装液后这些选择就锁定了，点「重新开始」可以重做</p>
            <div style={{ display: 'grid', gap: 10 }}>
              {prepRow('① 检漏',
                <button type="button" className={`btn sm ${leak ? '' : 'sun'}`} disabled={leak || filled} onClick={() => { sfx.tap(); setLeak(true); say(<>检漏：关闭活塞，滴定管倾斜，再把活塞旋转 180°，静置 2 分钟——尖嘴处<b>不漏液</b>，合格。</>); }}>{leak ? '① 检漏 ✔ 不漏液' : '① 检漏'}</button>,
                leak ? '不漏液，滴定管可以用。' : '先确认活塞和尖嘴不漏液。')}
              {prepRow('② 洗涤',
                <button type="button" className={`btn sm ${wash ? '' : 'sun'}`} disabled={!leak || wash || filled} onClick={() => { sfx.pour(); setWash(true); say(<>用<b>蒸馏水</b>洗涤 2～3 次，内壁洗干净了。洗完滴定管里还留着少量蒸馏水，所以下一步要用标准液润洗。</>); }}>{wash ? '② 蒸馏水洗涤 ✔' : '② 蒸馏水洗涤'}</button>,
                wash ? '内壁已洗净。' : '用蒸馏水洗 2～3 次。')}
              {prepRow('③ 滴定管润洗',
                <Seg value={rinse} onChange={(v) => { if (!filled) setRinse(v); }} options={[['yes', '标准液润洗 2~3 次'], ['no', '不润洗']]} />,
                rinse === 'yes' ? '残留的蒸馏水被标准液带走，标准液浓度不变。' : `没润洗：残留的蒸馏水把标准液稀释到约 ${Math.round(DILUTE * 100)}%，消耗体积偏大，结果偏高。`)}
              {prepRow('④ 锥形瓶',
                <Seg value={flaskWash} onChange={(v) => { if (!filled) setFlaskWash(v); }} options={[['dry', '洗后不润洗'], ['water', '瓶里有蒸馏水'], ['analyte', '用待测液润洗']]} />,
                flaskWash === 'dry' ? '锥形瓶用蒸馏水洗后不需要润洗。' : flaskWash === 'water' ? '瓶里有蒸馏水：只改变浓度，不改变待测液的物质的量，对结果无影响。' : `错误：多带入约 ${EXTRA} mL 待测液，消耗标准液偏多，结果偏高。`)}
              {prepRow('⑤ 尖嘴气泡',
                <Seg value={bubble} onChange={(v) => { if (!filled) setBubble(v); }} options={[['none', '赶走气泡'], ['before', '滴定前有气泡'], ['after', '滴定后有气泡']]} />,
                bubble === 'none' ? '尖嘴充满液体，没有气泡。' : bubble === 'before' ? `气泡（${BUBBLE_V} mL）被液体填满，这部分没进锥形瓶，读数差偏大，结果偏高。` : `尖嘴里的液体流进锥形瓶（${BUBBLE_V} mL），读数差偏小，结果偏低。`)}
              <button type="button" className="btn sm sun" disabled={filled || !leak || !wash} onClick={fill}>{filled ? '⑥ 已装液 ✔' : '⑥ 装液、调液面'}</button>
            </div>
          </div>
          {runs.length > 0 && (
            <div className="card">
              <h3>平行滴定记录</h3>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr>{['次数', '初读数', '末读数', '消耗 V/mL', '判定'].map((h) => <th key={h} style={{ ...CELL, background: '#FFD43B' }}>{h}</th>)}</tr></thead>
                <tbody>
                  {runs.map((r, i) => (
                    <tr key={i}>
                      <td style={CELL}>{i + 1}</td>
                      <td style={CELL}>{r.v0.toFixed(2)}</td>
                      <td style={CELL}>{r.v1.toFixed(2)}</td>
                      <td style={CELL}><b>{r.v.toFixed(2)}</b></td>
                      <td style={{ ...CELL, color: keep[i] ? 'var(--green)' : 'var(--red)', fontWeight: 700 }}>{keep[i] ? '有效' : '剔除'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>
                {runs.length < 3 ? `还要做 ${3 - runs.length} 次平行滴定（点「重新装液」）。` : `有效数据 ${good.length} 组，平均 V = ${vAvg.toFixed(2)} mL。`}
              </p>
            </div>
          )}
          <div className="card">
            <h3>算出未知浓度</h3>
            <p style={{ fontSize: 14, margin: 0 }}>
              恰好中和时 n(酸) = n(碱)，即 c(酸)·V(酸) = c(碱)·V(碱)：<br />
              c({C.analyte}) × {V_ANA}.00 = 0.1000 × {good.length ? vAvg.toFixed(2) : '？'}<br />
              c({C.analyte}) = <b>{good.length ? cMeas.toFixed(4) : '—'} mol/L</b>
            </p>
            {good.length > 0 && (
              <p style={{ fontSize: 13, margin: '8px 0 0', fontWeight: 700, color: Math.abs(dev) < 1 ? 'var(--green)' : 'var(--red)' }}>
                真实值 {C.cAna.toFixed(4)} mol/L，这次的结果{dev >= 0 ? '偏高' : '偏低'} {Math.abs(dev).toFixed(1)}%。
              </p>
            )}
            {errsNow.map((e) => (
              <p key={e} className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>· {e}：{WHY[e]}</p>
            ))}
          </div>
          <div className="card">
            <h3>指示剂怎么选</h3>
            <p style={{ fontSize: 13, margin: 0 }}>
              这次滴定的 pH 突跃范围是 <b>{fmt(jlo, 2)} ~ {fmt(jhi, 2)}</b>（终点前后各 0.1%）。指示剂的变色点要落在突跃范围内：<br />
              酚酞（8.2~10，变色点 8.2）：{phenolOk ? '✔ 可以用' : '✘ 落在突跃之外，会提前变色，结果偏低'}<br />
              甲基橙（3.1~4.4，变色点 4.4）：{methylOk ? '✔ 可以用' : '✘ 落在突跃之外'}
            </p>
            <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>
              强酸滴定弱碱（氨水）终点偏酸性，只能用甲基橙；强碱滴定弱酸终点偏碱性，只能用酚酞；强酸强碱两者都行。
            </p>
          </div>
          <Problem
            q="用 0.1000 mol/L 的 NaOH 溶液滴定 25.00 mL 未知浓度的盐酸，平行滴定三次，消耗 NaOH 的体积分别是 20.05 mL、20.10 mL、21.30 mL。（1）有效数据的平均值是多少？（2）求盐酸的浓度。"
            fields={[{ label: '（1）平均 V', answer: 20.075, unit: 'mL', tol: 0.005 }, { label: '（2）c(HCl)', answer: 0.0803, unit: 'mol/L', tol: 0.0005 }]}
            hint="21.30 mL 与另外两次相差超过 0.10 mL，应当剔除；再用 c(酸)·V(酸) = c(碱)·V(碱)。"
            solution={<p>三次数据里 21.30 mL 明显偏离，剔除。平均值 = (20.05 + 20.10) ÷ 2 = 20.075 mL。n(NaOH) = 0.1000 × 20.075 ÷ 1000 = 2.0075×10⁻³ mol，恰好中和时 n(HCl) = n(NaOH)，所以 c(HCl) = 2.0075×10⁻³ ÷ 0.02500 = 0.0803 mol/L。</p>}
            onSolved={() => complete(3)}
          />
        </>
      }
    />
  );
}
