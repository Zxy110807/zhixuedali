/**
 * 场景里的读数标签：所有标签共用舞台外层的一个 DOM 层，每帧统一投影定位。
 * （kit 的 Label 是每个标签一个独立的 React 根，几十个读数时会明显变慢，所以实验室单独做一套。）
 * 文字直接写进 DOM 节点，不触发 React 重绘。
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { TagDef } from './types';

type Reg = { el: HTMLSpanElement; anchor: THREE.Object3D; def: TagDef; text: string; tone: string; w: number; h: number };
const regs = new Set<Reg>();
let layer: HTMLDivElement | null = null;

/** 舞台外层的标签容器。 */
export function setTagLayer(el: HTMLDivElement | null) { layer = el; }

/** 一个标签：at 是相对所在物品的局部坐标。 */
export function Tag({ at, text, tone, show }: TagDef) {
  const anchor = useRef<THREE.Object3D>(null);
  const reg = useRef<Reg | null>(null);
  if (reg.current) reg.current.def = { at, text, tone, show };
  useEffect(() => {
    const el = document.createElement('span');
    el.className = 'lab-tag';
    el.style.display = 'none';
    if (layer) layer.appendChild(el);
    const r: Reg = { el, anchor: anchor.current!, def: { at, text, tone, show }, text: '\u0000', tone: '', w: 0, h: 0 };
    reg.current = r;
    regs.add(r);
    return () => { regs.delete(r); el.remove(); reg.current = null; };
  }, []);
  return <object3D ref={anchor} position={at} />;
}

/** 放在 Canvas 里：每帧把所有标签摆到锚点的屏幕位置上，互相重叠的上下错开。 */
export function TagProjector() {
  const { camera, size } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const placed: { r: Reg; x: number; y: number }[] = [];
    for (const r of regs) {
      // 画布这棵 React 树和页面那棵谁先挂载不一定，所以每帧确认一下标签在不在层里
      let fresh = r.el.parentNode !== layer; // 刚挂上、刚显示出来、刚换了字：都要重新量尺寸
      if (layer && fresh) layer.appendChild(r.el);
      const d = r.def;
      let vis = d.show ? d.show() : true;
      if (vis) { r.anchor.getWorldPosition(tmp).project(camera); vis = tmp.z <= 1; }
      if (!vis) { if (r.el.style.display !== 'none') r.el.style.display = 'none'; continue; }
      if (r.el.style.display === 'none') { r.el.style.display = ''; fresh = true; }
      const text = d.text();
      if (r.text !== text) { r.el.textContent = text; r.text = text; fresh = true; }
      const tone = d.tone ? d.tone() : 'plain';
      if (r.tone !== tone) { r.el.className = `lab-tag ${tone}`; r.tone = tone; }
      // 尺寸要在「已经显示、已经挂到页面上」之后量，否则量出来是 0，后面的避让就失效了
      if (fresh || r.w === 0) { r.w = r.el.offsetWidth; r.h = r.el.offsetHeight; }
      placed.push({ r, x: (tmp.x * 0.5 + 0.5) * size.width, y: (-tmp.y * 0.5 + 0.5) * size.height });
    }
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i];
      for (let j = 0; j < i; j++) {
        const b = placed[j];
        if (Math.abs(a.x - b.x) < (a.r.w + b.r.w) / 2 + 4 && Math.abs(a.y - b.y) < (a.r.h + b.r.h) / 2 + 2) a.y = b.y - (a.r.h + b.r.h) / 2 - 3;
      }
      a.r.el.style.transform = `translate(${a.x.toFixed(1)}px,${a.y.toFixed(1)}px) translate(-50%,-50%)`;
    }
  });
  return null;
}
