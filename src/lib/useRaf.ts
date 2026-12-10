import { useEffect, useRef } from 'react';

/** Runs cb(dtSeconds, elapsedSeconds) every frame while active. */
export function useRaf(active: boolean, cb: (dt: number, elapsed: number) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const start = performance.now();
    let last = start;
    const loop = (now: number) => {
      // rAF 的时间戳可能比上面取的 performance.now() 早一点，第一帧会得到很小的负数
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      ref.current(dt, (now - start) / 1000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}
