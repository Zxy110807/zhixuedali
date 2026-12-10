/**
 * 生物实验室 · 显微镜与标本：显微镜和载玻片。
 * 仿真在 shared/studio/bio-microscope.js；这里只画外观、列操作和读数。
 *
 * 视野：把细胞画到 2D 画布上，贴在目镜上方一个朝向镜头的圆盘上。
 * 只有标本、染色、倍数、对焦（模糊程度）变了才重画；亮度每帧直接改材质颜色，不重画。
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ENV_DEFAULT, fin, type Item } from '../../../shared/studio/world';
import {
  DEFAULT_SPECIMEN, EYEPIECE, OBJECTIVES, SPECIMEN_IDS, STAGE_SLOT, fieldBrightness, setCovered, setFocus, setLight, setMag,
  setSpecimen, sharpnessOf, specimenName, stain,
} from '../../../shared/studio/bio-microscope';
import { clamp, fmt } from '../../lib/drag';
import { Block, Ink, Rod, Toon } from '../kit';
import { useStudioStage } from '../Stage';
import { world } from '../state';
import { mutate, select } from '../store';
import type { Action, ItemDef } from '../types';

const INK = '#15141A', PAPER = '#F4F1EA', STEEL = '#9AA3B5', DARK = '#6B6874', YELLOW = '#FFD43B', BLUE = '#2F5BEA', GLASS = '#DDEFFF';
const IODINE = '#C98A1B';

/** 按钮和标签上用的短名字（面板读数里用全名）。 */
const SHORT = new Map<string, string>([
  ['onion', '洋葱表皮'], ['cheek', '口腔上皮'], ['leaf', '叶片横切'], ['yeast', '酵母菌'], ['blood', '血细胞涂片'], ['elodea', '金鱼藻'],
]);

/* ================================================================== 视野画布 */

const FIELD = 512; // 画布边长（像素）
const BLUR_MAX = 14; // 完全失焦时的模糊半径（像素）
const BG = '#FBFBF6', BG_STAINED = '#F9F1D4'; // 明亮视野的底色；碘液把背景也染得发黄
type Ctx = CanvasRenderingContext2D;

/** 可重复的随机数：同一个标本每次画出来都一模一样（换倍数时高倍看到的正是低倍视野的正中间）。 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
const circle = (c: Ctx, x: number, y: number, r: number) => { c.beginPath(); c.arc(x, y, Math.max(0, r), 0, Math.PI * 2); };
const oval = (c: Ctx, x: number, y: number, rx: number, ry: number, rot = 0) => { c.beginPath(); c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, Math.PI * 2); };
/** 圆角矩形。 */
function rrect(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + q, y);
  c.arcTo(x + w, y, x + w, y + h, q);
  c.arcTo(x + w, y + h, x, y + h, q);
  c.arcTo(x, y + h, x, y, q);
  c.arcTo(x, y, x + w, y, q);
  c.closePath();
}
/** 不规则的圆团（口腔上皮细胞、海绵组织细胞）：一圈半径随机的点连成光滑的闭合曲线。 */
function blob(c: Ctx, x: number, y: number, rad: number, r: () => number, n = 9, rough = 0.3) {
  const px: number[] = [], py: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, d = rad * (1 - rough / 2 + rough * r());
    px.push(x + Math.cos(a) * d);
    py.push(y + Math.sin(a) * d);
  }
  c.beginPath();
  c.moveTo((px[0] + px[1]) / 2, (py[0] + py[1]) / 2);
  for (let i = 1; i <= n; i++) {
    const j = i % n, k = (i + 1) % n;
    c.quadraticCurveTo(px[j], py[j], (px[j] + px[k]) / 2, (py[j] + py[k]) / 2);
  }
  c.closePath();
}
/** 矩形内圈上的一点（t 从 0 到 1 绕一圈），连同这一段的走向——叶绿体沿着细胞壁排。 */
function perimeter(x: number, y: number, w: number, h: number, t: number): [number, number, number] {
  const d = (((t % 1) + 1) % 1) * 2 * (w + h);
  if (d < w) return [x + d, y, 0];
  if (d < w + h) return [x + w, y + (d - w), Math.PI / 2];
  if (d < 2 * w + h) return [x + w - (d - w - h), y + h, Math.PI];
  return [x, y + h - (d - 2 * w - h), -Math.PI / 2];
}
const chloroplast = (c: Ctx, x: number, y: number, rot: number) => {
  c.fillStyle = '#52B548';
  oval(c, x, y, 7, 4.4, rot);
  c.fill();
  c.strokeStyle = '#2C7A33';
  c.lineWidth = 0.9;
  c.stroke();
};

/**
 * 每种标本的画法：k 是低倍时 1 个设计单位画多少像素（高倍再乘 4），
 * draw 里的 half 是视野半径（设计单位）——只画看得见的细胞，但随机数从头到尾按固定的顺序取，
 * 这样高倍看到的正好是低倍视野正中间那一块。
 */
type Drawer = { k: number; draw: (c: Ctx, half: number, st: boolean) => void };

/** 洋葱鳞片叶表皮：砖墙状排列的长方形细胞，有细胞壁、细胞质和液泡；染色后细胞核清晰。 */
function drawOnion(c: Ctx, half: number, st: boolean) {
  const r = rng(11);
  const cyto = st ? '#F1DFA2' : '#F4F1E2', vac = st ? '#F9F0CC' : '#FCFBF4', wall = st ? '#7A5726' : '#A79C7C';
  const nuc = st ? '#5A3712' : 'rgba(150,140,112,0.32)';
  const R = 880, vis = half * 1.42;
  c.rotate(-0.09);
  let y = -R, row = 0;
  while (y < R) {
    const h = 56 * (0.9 + 0.2 * r());
    let x = -R - (row % 2) * 58 - r() * 24;
    while (x < R) {
      const w = 122 * (0.8 + 0.4 * r());
      const nx = x + w * (0.18 + 0.64 * r()), ny = y + (r() < 0.5 ? h * 0.2 : h * 0.8);
      if (x < vis && x + w > -vis && y < vis && y + h > -vis) {
        c.fillStyle = cyto;
        rrect(c, x + 1, y + 1, w - 2, h - 2, 5);
        c.fill();
        c.fillStyle = vac; // 液泡：占细胞的大部分
        rrect(c, x + w * 0.1, y + h * 0.22, w * 0.8, h * 0.56, Math.min(h * 0.28, 12));
        c.fill();
        c.fillStyle = nuc; // 细胞核：贴着细胞壁
        circle(c, nx, ny, 6.5);
        c.fill();
        c.strokeStyle = wall; // 细胞壁：内外两层
        c.lineWidth = 2.4;
        rrect(c, x + 1, y + 1, w - 2, h - 2, 5);
        c.stroke();
        c.lineWidth = 1.1;
        rrect(c, x + 4.6, y + 4.6, w - 9.2, h - 9.2, 4);
        c.stroke();
      }
      x += w;
    }
    y += h;
    row++;
  }
}

/** 人的口腔上皮细胞：形状不规则的圆形细胞，没有细胞壁，细胞核明显（染色后更清楚）。 */
function drawCheek(c: Ctx, half: number, st: boolean) {
  const r = rng(23), sp = 105, N = 16, vis = half * 1.42 + 60;
  const fill = st ? 'rgba(243,226,160,0.92)' : 'rgba(248,248,240,0.75)';
  const line = st ? '#9A7430' : 'rgba(128,128,118,0.78)';
  const nuc = st ? '#4A2F14' : 'rgba(138,138,138,0.55)';
  c.rotate(0.3);
  for (let j = -N; j <= N; j++) {
    for (let i = -N; i <= N; i++) {
      const keep = r() > 0.6;
      const x = i * sp + (r() - 0.5) * sp * 0.7, y = j * sp + (r() - 0.5) * sp * 0.7;
      const rad = 36 + r() * 16, seed = r();
      if (!keep || Math.hypot(x, y) > vis) continue;
      const rr = rng(Math.floor(seed * 1e9));
      c.fillStyle = fill;
      blob(c, x, y, rad, rr, 9, 0.34);
      c.fill();
      c.strokeStyle = line;
      c.lineWidth = 2.4;
      c.stroke();
      const nx = x + (rr() - 0.5) * rad * 0.3, ny = y + (rr() - 0.5) * rad * 0.3;
      c.fillStyle = nuc;
      circle(c, nx, ny, rad * 0.3);
      c.fill();
      if (st && half < 200) { // 高倍下还能看到核仁
        c.fillStyle = '#2B1A08';
        circle(c, nx + rad * 0.08, ny - rad * 0.05, rad * 0.08);
        c.fill();
      }
    }
  }
}

const STOMATA = [-70, 150];
const VEIN = { x: -150, y: 64 };
/** 叶片横切：上表皮、栅栏组织（柱状细胞，叶绿体最多）、海绵组织、下表皮和气孔，还有一条叶脉。 */
function drawLeaf(c: Ctx, half: number, st: boolean) {
  const r = rng(37), X = 300, vis = half + 30;
  const epi = st ? '#F4ECCB' : '#F7F7EE', meso = st ? '#ECE6AE' : '#E8F3C8';
  const wallE = st ? '#8A7A45' : '#A9B08C', wallM = st ? '#7C6A2E' : '#86A556';
  const seen = (x: number, y: number, w: number, h: number) => x < vis && x + w > -vis && y < vis && y + h > -vis;

  // 上表皮：外面有一层角质层
  if (seen(-X, -176, 2 * X, 40)) {
    c.strokeStyle = st ? '#C9B46A' : '#E3DDAE';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(-X, -172);
    c.lineTo(X, -172);
    c.stroke();
  }
  for (let x = -X; x < X;) {
    const w = 34 + r() * 12;
    if (seen(x, -170, w, 30)) {
      c.fillStyle = epi;
      rrect(c, x + 1, -169, w - 2, 28, 6);
      c.fill();
      c.strokeStyle = wallE;
      c.lineWidth = 2;
      c.stroke();
    }
    x += w;
  }
  // 栅栏组织：柱状细胞紧挨着排成一层
  for (let x = -X; x < X;) {
    const w = 27 + r() * 7, y = -139 + r() * 3, h = 116 + r() * 4, seed = r();
    if (seen(x, y, w, h)) {
      c.fillStyle = meso;
      rrect(c, x + 1, y, w - 2, h, 11);
      c.fill();
      c.strokeStyle = wallM;
      c.lineWidth = 2.2;
      c.stroke();
      const rr = rng(Math.floor(seed * 1e9)), n = 15 + Math.floor(rr() * 4);
      for (let i = 0; i < n; i++) {
        const [px, py, a] = perimeter(x + 7.5, y + 7.5, w - 15, h - 15, (i + rr() * 0.8) / n);
        chloroplast(c, px, py, a + (rr() - 0.5) * 0.6);
      }
      if (st) {
        c.fillStyle = '#5A3712';
        circle(c, x + w * 0.5, y + h * (0.3 + 0.4 * seed), 5.5);
        c.fill();
      }
    }
    x += w;
  }
  // 海绵组织：细胞形状不规则，细胞之间留着空隙
  for (let j = 0; j < 3; j++) {
    for (let x = -X + (j % 2) * 30; x < X;) {
      const w = 46 + r() * 14, y = -12 + j * 50 + r() * 10, keep = r() > 0.1, seed = r();
      if (keep && seen(x, y, w, w)) {
        const cx = x + w / 2, cy = y + w / 2, rad = w / 2 - 1, rr = rng(Math.floor(seed * 1e9));
        c.fillStyle = meso;
        blob(c, cx, cy, rad, rr, 8, 0.28);
        c.fill();
        c.strokeStyle = wallM;
        c.lineWidth = 2;
        c.stroke();
        const n = 6 + Math.floor(rr() * 3);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + rr();
          chloroplast(c, cx + Math.cos(a) * rad * 0.62, cy + Math.sin(a) * rad * 0.62, a + Math.PI / 2);
        }
        if (st) {
          c.fillStyle = '#5A3712';
          circle(c, cx - rad * 0.15, cy + rad * 0.1, 5);
          c.fill();
        }
      }
      x += w + 5;
    }
  }
  // 叶脉：外面一圈维管束鞘，上面是细胞大、壁厚的导管，下面是细小的筛管
  const V = VEIN;
  if (seen(V.x - 48, V.y - 48, 96, 96)) {
    c.fillStyle = st ? '#F1EBC8' : '#F3F1DD';
    circle(c, V.x, V.y, 44);
    c.fill();
    c.strokeStyle = wallE;
    c.lineWidth = 2;
    c.stroke();
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2;
      c.fillStyle = epi;
      circle(c, V.x + Math.cos(a) * 36, V.y + Math.sin(a) * 36, 7.5);
      c.fill();
      c.strokeStyle = wallE;
      c.lineWidth = 1.6;
      c.stroke();
    }
    const xylem: [number, number, number][] = [[-13, -15, 9], [5, -18, 10], [-3, -4, 8], [16, -5, 7], [-19, -1, 6]];
    for (const [dx, dy, rad] of xylem) {
      c.fillStyle = '#F9E6E6';
      circle(c, V.x + dx, V.y + dy, rad);
      c.fill();
      c.strokeStyle = '#CF7F7F';
      c.lineWidth = 2.4;
      c.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.12 + 0.76 * (i / 8)), d = i % 2 ? 22 : 13;
      c.fillStyle = '#E9F1E0';
      circle(c, V.x + Math.cos(a) * d * 1.25, V.y + 6 + Math.sin(a) * d * 0.8, 4.4);
      c.fill();
      c.strokeStyle = '#9DB08F';
      c.lineWidth = 1.4;
      c.stroke();
    }
  }
  // 下表皮和气孔（两个保卫细胞夹着一个孔）
  for (let x = -X; x < X;) {
    const w = 30 + r() * 12, stoma = STOMATA.some((sx) => sx >= x && sx < x + w);
    if (seen(x, 161, w, 29)) {
      if (stoma) {
        const mx = x + w / 2, my = 175.5;
        c.fillStyle = '#8FCB6E';
        c.strokeStyle = '#4E8A3A';
        c.lineWidth = 1.6;
        oval(c, mx - 8, my, 6.5, 12);
        c.fill();
        c.stroke();
        oval(c, mx + 8, my, 6.5, 12);
        c.fill();
        c.stroke();
        c.fillStyle = '#2F3A22';
        oval(c, mx, my, 2.6, 7.5);
        c.fill();
      } else {
        c.fillStyle = epi;
        rrect(c, x + 1, 162, w - 2, 27, 6);
        c.fill();
        c.strokeStyle = wallE;
        c.lineWidth = 2;
        c.stroke();
      }
    }
    x += w;
  }
}

/** 酵母菌：椭圆形的小细胞，有的正在出芽；染色后能看到细胞核和液泡。 */
function drawYeast(c: Ctx, half: number, st: boolean) {
  const r = rng(53), sp = 50, N = 13, vis = half * 1.42 + 40, hi = half < 200;
  const fill = st ? '#EBCB7A' : 'rgba(246,246,238,0.9)', line = st ? '#8C6A28' : 'rgba(140,140,128,0.75)';
  const nuc = st ? '#4A2F14' : 'rgba(150,150,140,0.4)', vac = st ? 'rgba(255,246,214,0.8)' : 'rgba(255,255,255,0.7)';
  c.rotate(0.2);
  for (let j = -N; j <= N; j++) {
    for (let i = -N; i <= N; i++) {
      const keep = r() > 0.5;
      const x = i * sp + (r() - 0.5) * sp * 0.7, y = j * sp + (r() - 0.5) * sp * 0.7;
      const rot = r() * Math.PI, size = 0.85 + 0.3 * r(), bud = r() < 0.4;
      if (!keep || Math.hypot(x, y) > vis) continue;
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      c.scale(size, size);
      c.fillStyle = fill;
      c.strokeStyle = line;
      c.lineWidth = 1.5;
      if (bud) { // 出芽：母细胞一端连着一个小细胞
        oval(c, 20.5, 0, 9, 7.8);
        c.fill();
        c.stroke();
      }
      oval(c, 0, 0, 17, 12.5);
      c.fill();
      c.stroke();
      if (hi) {
        c.fillStyle = vac;
        oval(c, -3, 1, 8, 6.4);
        c.fill();
        c.fillStyle = nuc;
        circle(c, 8.5, -4, 3.2);
        c.fill();
      }
      c.restore();
    }
  }
}

const LEUKOCYTES: [number, number][] = [[18, -12], [-260, 180], [300, -230], [-420, -300], [120, 420]];
/** 血细胞涂片：大量圆盘状的红细胞（中间浅），偶尔有白细胞和血小板。 */
function drawBlood(c: Ctx, half: number, st: boolean) {
  const r = rng(71), sp = 32, N = 20, vis = half + 16, hi = half < 200;
  const fill = st ? '#EE9C88' : '#F3A8A2', edge = st ? '#C4594A' : '#D8706A', pale = st ? '#F8D2C4' : '#FADBD6';
  for (let j = -N; j <= N; j++) {
    for (let i = -N; i <= N; i++) {
      const keep = r() > 0.18;
      const x = i * sp + (r() - 0.5) * sp * 0.6, y = j * sp + (r() - 0.5) * sp * 0.6, rad = 12.5 + r() * 2.5;
      if (!keep || Math.hypot(x, y) > vis) continue;
      c.fillStyle = fill;
      circle(c, x, y, rad);
      c.fill();
      if (hi) { // 高倍下才画细胞膜和中央淡染区
        c.strokeStyle = edge;
        c.lineWidth = 1.1;
        c.stroke();
        c.fillStyle = pale;
        circle(c, x, y, rad * 0.46);
        c.fill();
      }
    }
  }
  const p = rng(97);
  for (let i = 0; i < 40; i++) { // 血小板
    const x = (p() - 0.5) * 1200, y = (p() - 0.5) * 1200;
    if (Math.hypot(x, y) > vis) continue;
    c.fillStyle = '#9C86CC';
    circle(c, x, y, 2.6);
    c.fill();
  }
  for (const [x, y] of LEUKOCYTES) { // 白细胞：细胞质淡蓝，细胞核分叶
    if (Math.hypot(x, y) > vis + 24) continue;
    c.fillStyle = st ? '#E9E2C6' : '#DDE3F7';
    circle(c, x, y, 23);
    c.fill();
    c.strokeStyle = st ? '#8A7A45' : '#8F97C9';
    c.lineWidth = 1.6;
    c.stroke();
    c.fillStyle = st ? '#4B2F86' : '#A598CF';
    for (const [dx, dy] of [[-8, -3], [1, -8], [9, 1], [0, 6]]) {
      circle(c, x + dx, y + dy, 8);
      c.fill();
    }
  }
}

/** 金鱼藻叶片细胞：长方形细胞，绿色的叶绿体沿着细胞壁排成一圈。 */
function drawElodea(c: Ctx, half: number, st: boolean) {
  const r = rng(89);
  const fill = st ? '#F3EFC4' : '#F3F8E6', wall = st ? '#7F7A45' : '#9DB08F';
  const R = 740, vis = half * 1.42, hi = half < 200;
  c.rotate(0.08);
  let y = -R, row = 0;
  while (y < R) {
    const h = 52 * (0.92 + 0.16 * r());
    let x = -R - (row % 2) * 50 - r() * 20;
    while (x < R) {
      const w = 100 * (0.85 + 0.3 * r()), seed = r();
      if (x < vis && x + w > -vis && y < vis && y + h > -vis) {
        c.fillStyle = fill;
        rrect(c, x + 1, y + 1, w - 2, h - 2, 4);
        c.fill();
        c.strokeStyle = wall;
        c.lineWidth = 2;
        c.stroke();
        const rr = rng(Math.floor(seed * 1e9)), n = 13 + Math.floor(rr() * 5);
        for (let i = 0; i < n; i++) {
          const [px, py, a] = perimeter(x + 8.5, y + 8.5, w - 17, h - 17, (i + rr() * 0.7) / n);
          c.fillStyle = '#43A84F';
          oval(c, px, py, 9.5, 6, a + (rr() - 0.5) * 0.5);
          c.fill();
          if (hi) { // 低倍下叶绿体只有几个像素，不描边，免得连成一片
            c.strokeStyle = '#1F7A3A';
            c.lineWidth = 0.9;
            c.stroke();
          }
        }
        if (st) {
          c.fillStyle = '#5A3712';
          circle(c, x + w * (0.25 + 0.5 * seed), y + h * 0.5, 6);
          c.fill();
        }
      }
      x += w;
    }
    y += h;
    row++;
  }
}

const DRAWERS = new Map<string, Drawer>([
  ['onion', { k: 0.42, draw: drawOnion }],
  ['cheek', { k: 0.42, draw: drawCheek }],
  ['leaf', { k: 1, draw: drawLeaf }],
  ['yeast', { k: 0.6, draw: drawYeast }],
  ['blood', { k: 0.42, draw: drawBlood }],
  ['elodea', { k: 0.62, draw: drawElodea }],
]);

let scratch: HTMLCanvasElement | null = null;
/** 模糊用的中转画布（浏览器不支持 canvas filter 时才用）。 */
function scratchCanvas() {
  if (!scratch) {
    scratch = document.createElement('canvas');
    scratch.width = scratch.height = FIELD;
  }
  return scratch;
}

/** 把视野画到画布上：先在底稿上画细胞，再按对焦误差模糊着贴到成品上，最后压一圈暗边。没有载玻片就是一片白。 */
function paintField(dst: HTMLCanvasElement, draft: HTMLCanvasElement, specimen: string, stained: boolean, mag: number, blur: number) {
  const c = dst.getContext('2d'), d = draft.getContext('2d');
  if (!c || !d) return;
  d.setTransform(1, 0, 0, 1, 0, 0);
  d.fillStyle = specimen ? (stained ? BG_STAINED : BG) : '#FFFFFF';
  d.fillRect(0, 0, FIELD, FIELD);
  const sp = DRAWERS.get(specimen);
  if (sp) {
    const k = sp.k * (mag === 400 ? 4 : 1);
    d.save();
    d.translate(FIELD / 2, FIELD / 2);
    d.scale(k, k);
    sp.draw(d, FIELD / 2 / k, stained);
    d.restore();
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, FIELD, FIELD);
  if (blur > 0.4) {
    if (typeof c.filter === 'string') {
      c.filter = `blur(${blur.toFixed(1)}px)`;
      c.drawImage(draft, 0, 0);
      c.filter = 'none';
    } else { // 不支持 canvas filter 的浏览器：缩小再放大
      const s = scratchCanvas(), q = s.getContext('2d');
      if (q) {
        const n = Math.max(8, Math.round(FIELD / (1 + blur * 1.6)));
        q.clearRect(0, 0, FIELD, FIELD);
        q.drawImage(draft, 0, 0, n, n);
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(s, 0, 0, n, n, 0, 0, FIELD, FIELD);
      }
    }
  } else c.drawImage(draft, 0, 0);
  const g = c.createRadialGradient(FIELD / 2, FIELD / 2, FIELD * 0.43, FIELD / 2, FIELD / 2, FIELD * 0.5);
  g.addColorStop(0, 'rgba(21,20,26,0)');
  g.addColorStop(1, 'rgba(21,20,26,0.42)');
  c.fillStyle = g;
  c.fillRect(0, 0, FIELD, FIELD);
}

/* ================================================================== 显微镜 */

const STAGE_Y = 1.09; // 载物台台面的高度（载玻片放上去的高度）
const TUBE_Z = -0.05; // 镜筒在 z 方向的位置：物镜正对着载物台中心
const TUBE_Y = 1.72; // 镜筒底端的高度
const TUBE_H = 0.65, EYE_H = 0.28;
const TUBE_TRAVEL = 0.2; // 准焦螺旋让镜筒上下移动的总行程
const LOW_LEN = 0.3, HIGH_LEN = 0.36; // 两个物镜的长度
const SWING = 1.0; // 没在用的物镜被转换器甩到一边的角度
const DISC_R = 1.1, DISC_Y = 4.05; // 视野圆盘：半径和圆心高度

function MicroscopeView({ it }: { it: Item }) {
  const stage = useStudioStage();
  const tube = useRef<THREE.Group>(null);
  const low = useRef<THREE.Mesh>(null);
  const high = useRef<THREE.Mesh>(null);
  const mirror = useRef<THREE.Mesh>(null);
  const disc = useRef<THREE.Group>(null);
  const { tex, canvas, draft } = useMemo(() => {
    const canvas = document.createElement('canvas'), draft = document.createElement('canvas');
    canvas.width = canvas.height = draft.width = draft.height = FIELD;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, canvas, draft };
  }, []);
  const key = useRef('');
  const parentQ = useMemo(() => new THREE.Quaternion(), []);
  useEffect(() => () => { tex.dispose(); }, [tex]);

  useFrame(({ camera }, dt) => {
    const s = it.state;
    const focus = clamp(fin(s.focus, 0.5), 0, 1), light = clamp(fin(s.light, 0.5), 0, 1), highMag = s.mag === 400;
    const k = Math.min(1, dt * 12);
    const t = tube.current;
    if (t) t.position.y += (TUBE_Y + (0.5 - focus) * TUBE_TRAVEL - t.position.y) * k; // 对焦：镜筒升降
    // 转换器：换到哪个物镜，哪个就转到镜筒正下方
    const swing = (m: THREE.Mesh | null, on: boolean, len: number) => {
      if (!m) return;
      m.position.x += ((on ? 0 : 0.08 + (len / 2) * Math.sin(SWING)) - m.position.x) * k;
      m.position.y += ((on ? -len / 2 : -(len / 2) * Math.cos(SWING)) - m.position.y) * k;
      m.rotation.z += ((on ? 0 : SWING) - m.rotation.z) * k;
    };
    swing(low.current, !highMag, LOW_LEN);
    swing(high.current, highMag, HIGH_LEN);
    const mr = mirror.current;
    if (mr) mr.rotation.x += (0.3 + 0.45 * light - mr.rotation.x) * k; // 反光镜：越强越仰起来对着通光孔
    const g = disc.current;
    if (!g) return;
    if (g.parent) { // 圆盘始终正对镜头
      g.parent.getWorldQuaternion(parentQ).invert();
      g.quaternion.copy(parentQ).multiply(camera.quaternion);
    }
    // 标本、染色、倍数、对焦变了才重画
    const specimen = typeof s.specimen === 'string' ? s.specimen : '';
    const blur = Math.round((1 - sharpnessOf(focus)) * BLUR_MAX * 2) / 2;
    const id = `${specimen}|${s.stained ? 1 : 0}|${highMag ? 400 : 100}|${blur}`;
    if (id !== key.current) {
      key.current = id;
      paintField(canvas, draft, specimen, !!s.stained, highMag ? 400 : 100, blur);
      tex.needsUpdate = true;
    }
    // 光线弱画面就暗：亮度直接乘在贴图上
    const face = g.children[0] as THREE.Mesh | undefined;
    const mat = face?.material as THREE.MeshBasicMaterial | undefined;
    mat?.color.setScalar(Math.pow(0.14 + 0.86 * Math.pow(fieldBrightness(world.env.hour, light), 0.8), 2.2));
  });

  return (
    <>
      <Block size={[1.3, 0.2, 1.15]} position={[0, 0.1, 0.02]} color={DARK} />
      <Block size={[0.3, 2.15, 0.3]} position={[0, 1.275, -0.37]} color={PAPER} />
      <Block size={[1.05, 0.09, 0.95]} position={[0, 1.045, 0.08]} color={DARK} />
      <mesh ref={mirror} position={[0, 0.62, 0.16]} rotation-x={0.52}>
        <cylinderGeometry args={[0.24, 0.24, 0.04, 28]} />
        <Toon color={GLASS} />
        <Ink width={1.8} />
      </mesh>
      <mesh position={[0, 0.78, -0.37]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.13, 0.13, 0.52, 20]} />
        <Toon color={DARK} />
        <Ink width={1.8} />
      </mesh>
      <mesh position={[0, 0.5, -0.37]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.09, 0.09, 0.64, 20]} />
        <Toon color={STEEL} />
        <Ink width={1.8} />
      </mesh>
      <group ref={tube} position={[0, TUBE_Y, TUBE_Z]}>
        <mesh position={[0, TUBE_H / 2, 0]}>
          <cylinderGeometry args={[0.17, 0.17, TUBE_H, 24]} />
          <Toon color={STEEL} />
          <Ink width={2} />
        </mesh>
        <mesh position={[0, TUBE_H + EYE_H / 2, 0]}>
          <cylinderGeometry args={[0.13, 0.11, EYE_H, 20]} />
          <Toon color={INK} />
        </mesh>
        <mesh ref={low} position={[0, -LOW_LEN / 2, 0]}>
          <cylinderGeometry args={[0.085, 0.06, LOW_LEN, 16]} />
          <Toon color={YELLOW} />
          <Ink width={1.6} />
        </mesh>
        <mesh ref={high} position={[0.08 + (HIGH_LEN / 2) * Math.sin(SWING), -(HIGH_LEN / 2) * Math.cos(SWING), 0]} rotation-z={SWING}>
          <cylinderGeometry args={[0.085, 0.06, HIGH_LEN, 16]} />
          <Toon color={BLUE} />
          <Ink width={1.6} />
        </mesh>
      </group>
      <Rod from={[0, TUBE_Y + TUBE_H + 0.04, TUBE_Z]} to={[0, DISC_Y - DISC_R, TUBE_Z]} r={0.022} color={INK} ink={0} />
      <group ref={disc} position={[0, DISC_Y, TUBE_Z]}>
        {/* 点圆盘也能选中显微镜（圆盘在点击框外面） */}
        <mesh onPointerDown={(e) => { if (stage) stage.grab(e, () => {}, () => {}); select(it.id); }}>
          <circleGeometry args={[DISC_R, 56]} />
          <meshBasicMaterial map={tex} />
        </mesh>
        <mesh position={[0, 0, -0.01]}>
          <ringGeometry args={[DISC_R, DISC_R * 1.06, 56]} />
          <meshBasicMaterial color={INK} />
        </mesh>
      </group>
    </>
  );
}

export const microscope: ItemDef = {
  type: 'microscope',
  name: '显微镜',
  cat: 'apparatus',
  hint: '把载玻片拖到载物台上。先用低倍找到标本，再换高倍；转动准焦螺旋对焦（细准焦每次只动一点点），调反光镜把视野调亮。圆盘里就是目镜里看到的画面，总放大倍数 = 目镜 × 物镜。',
  size: [1.5, 2.8, 1.3],
  slots: [{ name: STAGE_SLOT, label: '载物台', pos: [0, STAGE_Y, TUBE_Z], accepts: ['slide'] }],
  init: () => ({
    mag: 100, focus: 0.3, light: 0.5, specimen: '', stained: false,
    sharpness: sharpnessOf(0.3), bright: fieldBrightness(ENV_DEFAULT.hour, 0.5),
  }),
  actions: (it) => {
    const s = it.state, mag = s.mag === 400 ? 400 : 100, light = fin(s.light, 0.5);
    const turn = (d: number) => (i: Item) => mutate(() => setFocus(i, fin(i.state.focus, 0.5) + d));
    return [
      { label: '低倍', tone: mag === 100 ? 'sun' : '', run: (i) => mutate(() => setMag(i, 100)) },
      { label: '高倍', tone: mag === 400 ? 'sun' : '', run: (i) => mutate(() => setMag(i, 400)) },
      { label: '粗准焦 +0.1', run: turn(0.1) },
      { label: '粗准焦 −0.1', run: turn(-0.1) },
      { label: '细准焦 +0.02', run: turn(0.02) },
      { label: '细准焦 −0.02', run: turn(-0.02) },
      { label: '弱光', tone: light < 0.25 ? 'sun' : '', run: (i) => mutate(() => setLight(world, i, 0)) },
      { label: '中光', tone: light >= 0.25 && light < 0.75 ? 'sun' : '', run: (i) => mutate(() => setLight(world, i, 0.5)) },
      { label: '强光', tone: light >= 0.75 ? 'sun' : '', run: (i) => mutate(() => setLight(world, i, 1)) },
    ];
  },
  read: (it) => {
    const s = it.state, mag = s.mag === 400 ? 400 : 100;
    const sharp = sharpnessOf(s.focus) * 100, bright = fieldBrightness(world.env.hour, s.light) * 100;
    return [
      ['放大倍数', `${mag}×（${EYEPIECE}×${OBJECTIVES[mag]}）`],
      ['清晰度', `${fmt(sharp, 0)}%`],
      ['亮度', `${fmt(bright, 0)}%`],
      ['标本', s.specimen ? specimenName(s.specimen) : '没有载玻片'],
      ['染色', !s.specimen ? '—' : s.stained ? '已染碘液' : '未染色'],
    ];
  },
  tags: (it) => {
    const s = it.state;
    const sharp = () => sharpnessOf(s.focus);
    return [
      {
        at: [DISC_R + 0.95, DISC_Y, 0],
        text: () => (s.specimen ? `${SHORT.get(s.specimen) ?? specimenName(s.specimen)} ${s.mag === 400 ? 400 : 100}×` : '没有载玻片'),
        tone: () => (s.specimen ? 'plain' : 'warn'),
      },
      {
        at: [1.25, 2.0, 0],
        text: () => `清晰 ${fmt(sharp() * 100, 0)}% · 对焦 ${fmt(clamp(fin(s.focus, 0.5), 0, 1), 2)}`,
        tone: () => (sharp() < 0.6 ? 'warn' : sharp() > 0.97 ? 'ok' : 'plain'),
      },
      {
        at: [1.15, 0.62, 0.2],
        text: () => `亮度 ${fmt(fieldBrightness(world.env.hour, s.light) * 100, 0)}%`,
        tone: () => (fieldBrightness(world.env.hour, s.light) < 0.25 ? 'warn' : 'plain'),
      },
    ];
  },
  View: MicroscopeView,
};

/* ================================================================== 载玻片 */

const SLIDE_GLASS: [number, number, number] = [0.9, 0.03, 0.32];
/** 载玻片上那一小团标本的颜色。 */
const SLIDE_TINT = new Map<string, string>([
  ['onion', '#F3E6C0'], ['cheek', '#F2D5CC'], ['leaf', '#6FBF5A'], ['yeast', '#F0E0B0'], ['blood', '#E2392B'], ['elodea', '#3FA34D'],
]);

function SlideView({ it }: { it: Item }) {
  const s = it.state;
  return (
    <>
      <mesh position={[0, 0.015, 0]}>
        <boxGeometry args={SLIDE_GLASS} />
        <Toon color={GLASS} opacity={0.6} />
        <Ink width={1.6} />
      </mesh>
      <mesh position={[-0.34, 0.033, 0]}>
        <boxGeometry args={[0.16, 0.006, 0.24]} />
        <Toon color={PAPER} />
      </mesh>
      {!!s.stained && (
        <mesh position={[0, 0.033, 0]}>
          <cylinderGeometry args={[0.085, 0.085, 0.004, 24]} />
          <Toon color={IODINE} />
        </mesh>
      )}
      <mesh position={[0, 0.036, 0]}>
        <cylinderGeometry args={[0.055, 0.055, 0.006, 24]} />
        <Toon color={SLIDE_TINT.get(s.specimen) ?? PAPER} />
      </mesh>
      {!!s.covered && (
        <mesh position={[0, 0.043, 0]}>
          <boxGeometry args={[0.22, 0.008, 0.22]} />
          <Toon color="#EAF6FF" opacity={0.65} />
          <Ink width={1.2} />
        </mesh>
      )}
    </>
  );
}

export const slide: ItemDef = {
  type: 'slide',
  name: '载玻片',
  cat: 'material',
  hint: '临时装片：选好标本，滴加碘液染色，盖上盖玻片，再拖到显微镜的载物台上。',
  size: [0.95, 0.08, 0.36],
  init: () => ({ specimen: DEFAULT_SPECIMEN, stained: false, covered: false }),
  actions: (it) => [
    ...SPECIMEN_IDS.map((id): Action => ({
      label: SHORT.get(id) ?? specimenName(id),
      tone: it.state.specimen === id ? 'sun' : '',
      run: (i) => mutate(() => setSpecimen(i, id)),
    })),
    { label: '滴加碘液', tone: it.state.stained ? '' : 'sun', run: (i) => mutate(() => stain(i)) },
    { label: it.state.covered ? '揭下盖玻片' : '盖上盖玻片', tone: it.state.covered ? '' : 'sun', run: (i) => mutate(() => setCovered(i, !i.state.covered)) },
  ],
  read: (it) => [
    ['标本', specimenName(it.state.specimen)],
    ['染色', it.state.stained ? '已染碘液' : '未染色'],
    ['盖玻片', it.state.covered ? '已盖' : '未盖'],
  ],
  tags: (it) => [{
    at: [0.7, 0.1, 0],
    text: () => `${SHORT.get(it.state.specimen) ?? '载玻片'}${it.state.stained ? ' · 染色' : ''}`,
  }],
  View: SlideView,
};

/** 生物实验室 · 显微镜与标本。 */
export const bioMicroscopeItems: ItemDef[] = [microscope, slide];
