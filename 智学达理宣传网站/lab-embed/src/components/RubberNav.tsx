import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * 导航条上的橡皮筋滑块：切换页面时滑块先拉伸，盖住两格之间的空隙，
 * 前沿先落位，后沿慢半拍弹回来。做法来自 reactbits 的 rubber-segment，
 * 这里用原生 requestAnimationFrame 重写，不引入动画库。
 * 只响应点击和键盘，不做拖拽，避免在导航上误触跳转。
 */
export type RubberNavItem = { to: string; label: string; icon?: ReactNode; active: boolean };

const DILATE = 190; // 拉伸时长（毫秒）
const HANDOFF = 150; // 拉伸开始后多久前沿开始落位
const LAND = 300; // 落位时长
const RELAX = 160; // 回弹时长
const SQUASH = 3; // 后沿越过目标多少像素再弹回
const SPRING = 8; // 临界阻尼弹簧：角频率 = SPRING ÷ 时长（秒）
const SETTLE = 1.25; // 弹簧走完这个倍数的时长后视为静止

/** cubic-bezier(x1, y1, x2, y2) 缓动函数。 */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const fx = (u: number) => ((ax * u + bx) * u + cx) * u;
  const fy = (u: number) => ((ay * u + by) * u + cy) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let u = x;
    for (let i = 0; i < 6; i++) {
      const err = fx(u) - x;
      const d = dx(u);
      if (Math.abs(err) < 1e-5 || d === 0) break;
      u -= err / d;
    }
    return fy(u);
  };
}
const ease = bezier(0.23, 1, 0.32, 1);

type Anim = { from: number; to: number; v0: number; t0: number; dur: number; spring: boolean; then?: Anim };
type Edge = { x: number; v: number; anim: Anim | null };
type Slot = { l: number; r: number };

/** 推进一步动画。返回这一侧是否还在动。 */
function advance(e: Edge, now: number): boolean {
  const a = e.anim;
  if (!a) return false;
  const t = now - a.t0;
  if (!a.spring) {
    const p = t / a.dur;
    if (p >= 1) {
      e.x = a.to;
      e.v = 0;
      e.anim = a.then ?? null;
      return !!e.anim;
    }
    e.x = a.from + (a.to - a.from) * ease(p);
    const slope = (ease(Math.min(1, p + 0.002)) - ease(Math.max(0, p - 0.002))) / 0.004;
    e.v = ((a.to - a.from) * slope) / (a.dur / 1000);
    return true;
  }
  const ts = t / 1000;
  const w = SPRING / (a.dur / 1000);
  const c1 = a.from - a.to;
  const c2 = a.v0 + w * c1;
  const k = Math.exp(-w * ts);
  e.x = a.to + (c1 + c2 * ts) * k;
  e.v = (c2 - w * (c1 + c2 * ts)) * k;
  if (t >= a.dur * SETTLE) {
    e.x = a.to;
    e.v = 0;
    e.anim = a.then ? { ...a.then, from: a.to, v0: 0, t0: now } : null;
    return !!e.anim;
  }
  return true;
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function RubberNav({ items, variant, label, onPick }: { items: RubberNavItem[]; variant: 'top' | 'tab'; label: string; onPick?: () => void }) {
  const trackRef = useRef<HTMLElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const slots = useRef<Slot[]>([]);
  const innerW = useRef(0);
  const radius = useRef(0);
  const edges = useRef<{ l: Edge; r: Edge }>({ l: { x: 0, v: 0, anim: null }, r: { x: 0, v: 0, anim: null } });
  const committed = useRef(-1);
  const gen = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const raf = useRef(0);

  const index = items.findIndex((x) => x.active);

  const paint = () => {
    const el = thumbRef.current;
    if (!el) return;
    const { l, r } = edges.current;
    el.style.clipPath = `inset(0 ${Math.max(0, innerW.current - r.x).toFixed(2)}px 0 ${Math.max(0, l.x).toFixed(2)}px round ${radius.current}px)`;
  };
  const frame = (now: number) => {
    raf.current = 0;
    const { l, r } = edges.current;
    const a = advance(l, now);
    const b = advance(r, now);
    paint();
    if (a || b) raf.current = requestAnimationFrame(frame);
  };
  const run = () => {
    if (!raf.current) raf.current = requestAnimationFrame(frame);
  };
  const cancel = () => {
    gen.current += 1;
    window.clearTimeout(timer.current);
    edges.current.l.anim = null;
    edges.current.r.anim = null;
  };
  const jump = (i: number) => {
    cancel();
    const s = slots.current[i];
    const { l, r } = edges.current;
    l.x = s ? s.l : 0;
    r.x = s ? s.r : 0;
    l.v = r.v = 0;
    paint();
  };
  const land = (to: number) => {
    const b = slots.current[to];
    if (!b) return;
    const { l, r } = edges.current;
    const dir = Math.sign((b.l + b.r) / 2 - (l.x + r.x) / 2) || 1;
    const lead = dir > 0 ? r : l;
    const trail = dir > 0 ? l : r;
    const target = dir > 0 ? b.l : b.r;
    const now = performance.now();
    lead.anim = { from: lead.x, to: dir > 0 ? b.r : b.l, v0: lead.v, t0: now, dur: LAND, spring: true };
    trail.anim = { from: trail.x, to: target + dir * SQUASH, v0: trail.v, t0: now, dur: LAND, spring: true, then: { from: 0, to: target, v0: 0, t0: 0, dur: RELAX, spring: true } };
    run();
  };
  const travel = (from: number, to: number) => {
    const a = slots.current[from];
    const b = slots.current[to];
    if (!a || !b || reduced()) {
      jump(to);
      return;
    }
    cancel();
    const { l, r } = edges.current;
    const t0 = performance.now();
    l.anim = { from: l.x, to: Math.min(a.l, b.l), v0: 0, t0, dur: DILATE, spring: false };
    r.anim = { from: r.x, to: Math.max(a.r, b.r), v0: 0, t0, dur: DILATE, spring: false };
    run();
    const g = gen.current;
    timer.current = window.setTimeout(() => {
      if (gen.current === g) land(to);
    }, HANDOFF);
  };

  /** 量每一格的位置。几何没变就不动，免得打断正在进行的动画。 */
  const measure = () => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const style = getComputedStyle(track);
    const inset = parseFloat(style.getPropertyValue('--rs-inset')) || 0;
    radius.current = Math.max(0, (parseFloat(style.getPropertyValue('--rs-radius')) || 0) - inset);
    const next: Slot[] = [];
    for (let i = 0; i < items.length; i++) {
      const el = itemRefs.current[i];
      if (!el) return;
      const r = el.getBoundingClientRect();
      next.push({ l: r.left - rect.left - inset, r: r.right - rect.left - inset });
    }
    const w = rect.width - inset * 2;
    const same = w === innerW.current && next.every((s, i) => s.l === slots.current[i]?.l && s.r === slots.current[i]?.r);
    slots.current = next;
    innerW.current = w;
    if (!same) jump(committed.current);
  };

  const listKey = items.map((x) => x.label).join('|');
  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (trackRef.current) observer.observe(trackRef.current);
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, variant]);

  useEffect(() => {
    const from = committed.current;
    if (from === index) return;
    committed.current = index;
    if (from < 0 || index < 0) jump(index);
    else travel(from, index);
  });

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      cancelAnimationFrame(raf.current);
    },
    [],
  );

  return (
    <nav className={`rseg rseg--${variant}`} aria-label={label} data-on={index >= 0 ? '' : undefined} ref={trackRef}>
      {items.map((it, i) => (
        <Link
          key={it.to}
          to={it.to}
          ref={(el) => { itemRefs.current[i] = el; }}
          className="rseg__item"
          aria-current={it.active ? 'page' : undefined}
          onClick={onPick}
        >
          {it.icon}
          <span>{it.label}</span>
        </Link>
      ))}
      <div className="rseg__thumb" aria-hidden="true" ref={thumbRef}>
        {items.map((it) => (
          <span key={it.to} className="rseg__item rseg__copy">
            {it.icon}
            <span>{it.label}</span>
          </span>
        ))}
      </div>
    </nav>
  );
}
