import { useRef, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { clamp, startDrag } from '../lib/drag';
import { sfx } from '../lib/sound';

export function Star({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z"
        fill={on ? '#FFD43B' : 'transparent'} stroke="#15141A" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function Stars({ n, of = 3 }: { n: number; of?: number }) {
  return (
    <span className="stars" aria-label={`${n} 颗星`}>
      {Array.from({ length: of }, (_, i) => <Star key={i} on={i < n} />)}
    </span>
  );
}

/**
 * Custom slider built on pointer events instead of <input type=range>,
 * so the camera hand-gesture engine can drag it as well.
 */
export function Slider({
  label, value, min, max, step = 1, unit = '', onChange, color = 'var(--ink)', format,
}: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void; color?: string; format?: (v: number) => string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const p = ((value - min) / (max - min)) * 100;
  const snap = (v: number) => {
    const s = Math.round((v - min) / step) * step + min;
    return Number(clamp(s, min, max).toFixed(6));
  };
  const down = (e: RPointerEvent) => {
    let last = value;
    startDrag(e, (ev) => {
      const r = track.current!.getBoundingClientRect();
      const v = snap(min + ((ev.clientX - r.left) / r.width) * (max - min));
      if (v !== last) {
        last = v;
        sfx.tick((v - min) / (max - min));
        onChange(v);
      }
    });
  };
  const key = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0;
    if (d) {
      e.preventDefault();
      onChange(snap(value + d));
      sfx.tick(p / 100);
    }
  };
  return (
    <div className="zslider">
      <div className="zslider-label">
        <span>{label}</span>
        <b>{format ? format(value) : value}{unit && <small> {unit}</small>}</b>
      </div>
      <div
        className="zslider-track"
        ref={track}
        onPointerDown={down}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onKeyDown={key}
      >
        <div className="zslider-fill" style={{ width: `${p}%`, background: color }} />
        <div className="zslider-thumb" style={{ left: `${p}%` }} />
      </div>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'on' : ''}
          onClick={() => { sfx.tap(); onChange(v); }}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Readout({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="readout">
      {items.map(([k, v]) => (
        <div key={k}><small>{k}</small><b><span>{v}</span></b></div>
      ))}
    </div>
  );
}

export function Spinner() {
  return <div className="spin" role="status" aria-label="加载中" />;
}
