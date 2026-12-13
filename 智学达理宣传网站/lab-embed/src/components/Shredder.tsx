import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { sfx } from '../lib/sound';

const STRIPS = 12;
/** 纸送进缝里的时间；下面吐出来的纸条前 40% 和它同步，之后才散开往下掉。 */
const FEED_MS = 340;
const OUT_MS = 850;
const COLLAPSE_MS = 220;

type Props = {
  /** 传入 (开始碎, 正在碎)：行里的「完成」按钮用它们。 */
  children: (start: () => void, busy: boolean) => ReactNode;
  onDone: () => void;
};

/**
 * 碎纸机：把一行内容整张送进缝里，下面吐出一条条纸屑，掉完这一行再收起来。
 * 不用拖拽（拖拽要 touch-action: none，会挡住页面滚动），点按钮或按回车都能触发。
 */
export function Shredder({ children, onDone }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'idle' | 'shred' | 'close'>('idle');
  const [box, setBox] = useState({ w: 0, h: 0 });
  const timers = useRef<number[]>([]);
  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);

  const start = useCallback(() => {
    const el = wrap.current;
    if (!el || phase !== 'idle') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { onDone(); return; }
    setBox({ w: el.offsetWidth, h: el.offsetHeight });
    setPhase('shred');
    sfx.whoosh();
    timers.current.push(window.setTimeout(() => setPhase('close'), OUT_MS + 150));
    timers.current.push(window.setTimeout(onDone, OUT_MS + 150 + COLLAPSE_MS));
  }, [phase, onDone]);

  const stripW = box.w / STRIPS;
  const content = children(start, phase !== 'idle');
  const strips = (kind: 'mouth' | 'out') =>
    Array.from({ length: STRIPS }, (_, i) => {
      const left = i * stripW;
      // 中间的纸条先被卷进去，两边的后进去
      const delay = Math.abs(i - (STRIPS - 1) / 2) * 26;
      return (
        <div key={i} className={`shred-strip ${kind}`} style={{ left, width: stripW, animationDelay: `${delay}ms` }}>
          <div className="shred-inner" style={{ width: box.w, marginLeft: -left }}>{content}</div>
        </div>
      );
    });

  const style = phase === 'idle' ? undefined : ({
    '--sh-h': `${box.h}px`, '--sh-feed': `${FEED_MS}ms`, '--sh-out': `${OUT_MS}ms`, maxHeight: phase === 'close' ? 0 : box.h,
  } as CSSProperties);

  return (
    <div className={`shred ${phase === 'idle' ? '' : `is-${phase}`}`} ref={wrap} style={style}>
      <div className="shred-row" data-hidden={phase !== 'idle' || undefined}>{content}</div>
      {phase !== 'idle' && (
        <div className="shred-layer" aria-hidden="true">
          <div className="shred-mouth">{strips('mouth')}</div>
          <div className="shred-out">{strips('out')}</div>
          <div className="shred-slit" />
        </div>
      )}
    </div>
  );
}
