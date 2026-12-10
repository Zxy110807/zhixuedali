import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { sfx } from './sound';

type Status = 'off' | 'loading' | 'on' | 'error';
type Ctx = { status: Status; error: string; start: () => void; stop: () => void };
const GestureCtx = createContext<Ctx | null>(null);

const POINTER_ID = 77;
// Only the central part of the camera frame is used, so the hand doesn't have to reach the edges.
const REGION = { x0: 0.18, x1: 0.82, y0: 0.15, y1: 0.75 };
const PINCH_ON = 0.33;
const PINCH_OFF = 0.45;

function dispatch(type: string, x: number, y: number, target: Element | null, buttons: number) {
  const el = target || document.elementFromPoint(x, y);
  if (!el) return;
  const init: PointerEventInit = {
    clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true,
    pointerId: POINTER_ID, pointerType: 'mouse', isPrimary: true, button: 0, buttons,
  };
  el.dispatchEvent(new PointerEvent(type, init));
  if (type === 'pointerdown') el.dispatchEvent(new MouseEvent('mousedown', init));
  if (type === 'pointerup') el.dispatchEvent(new MouseEvent('mouseup', init));
}

export function GestureProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('off');
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const run = useRef<{ stream?: MediaStream; landmarker?: HandLandmarker; raf?: number; alive: boolean }>({ alive: false });

  const stop = useCallback(() => {
    const r = run.current;
    r.alive = false;
    if (r.raf) cancelAnimationFrame(r.raf);
    r.stream?.getTracks().forEach((t) => t.stop());
    r.landmarker?.close();
    run.current = { alive: false };
    setStatus('off');
  }, []);

  const start = useCallback(async () => {
    if (run.current.alive) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('当前浏览器不支持摄像头，请使用电脑版 Chrome 或 Edge');
      setStatus('error');
      return;
    }
    setStatus('loading');
    setError('');
    run.current.alive = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
      run.current.stream = stream;
      const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
      const fileset = await FilesetResolver.forVisionTasks(`${import.meta.env.BASE_URL}mediapipe/wasm`);
      const make = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${import.meta.env.BASE_URL}models/hand_landmarker.task`, delegate },
          runningMode: 'VIDEO',
          numHands: 1,
        });
      const landmarker = await make('GPU').catch(() => make('CPU'));
      if (!run.current.alive) {
        landmarker.close();
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      run.current.landmarker = landmarker;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      setStatus('on');
      sfx.success();
      loop(landmarker, video);
    } catch (e) {
      run.current.stream?.getTracks().forEach((t) => t.stop());
      run.current = { alive: false };
      const name = (e as Error).name;
      setError(name === 'NotAllowedError' ? '摄像头权限被拒绝了，请在地址栏允许使用摄像头' : name === 'NotFoundError' ? '没有找到摄像头' : '隔空操作启动失败，请刷新后重试');
      setStatus('error');
    }
  }, []);

  const loop = (landmarker: HandLandmarker, video: HTMLVideoElement) => {
    let sx = -1, sy = -1;
    let pinching = false;
    let downTarget: Element | null = null;
    let downAt = { x: 0, y: 0 };
    let lastSeen = 0;
    let lastVideoTime = -1;
    const cursor = cursorRef.current!;
    const ctx = canvasRef.current!.getContext('2d')!;

    const release = (x: number, y: number) => {
      if (!pinching) return;
      pinching = false;
      dispatch('pointerup', x, y, null, 0);
      const moved = Math.hypot(x - downAt.x, y - downAt.y);
      const upEl = document.elementFromPoint(x, y);
      if (moved < 24 && downTarget && upEl && (downTarget === upEl || downTarget.contains(upEl) || upEl.contains(downTarget))) {
        (downTarget.closest('button,a,[role=radio],[role=button],input,label') as HTMLElement | null)?.click();
      }
      downTarget = null;
      cursor.classList.remove('pinch');
    };

    const frame = () => {
      if (!run.current.alive) return;
      run.current.raf = requestAnimationFrame(frame);
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;
      const res = landmarker.detectForVideo(video, performance.now());
      const lm = res.landmarks?.[0];
      const cw = (ctx.canvas.width = video.videoWidth);
      const ch = (ctx.canvas.height = video.videoHeight);
      ctx.clearRect(0, 0, cw, ch);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.strokeRect(REGION.x0 * cw, REGION.y0 * ch, (REGION.x1 - REGION.x0) * cw, (REGION.y1 - REGION.y0) * ch);
      if (!lm) {
        if (performance.now() - lastSeen > 400) {
          cursor.classList.add('lost');
          release(sx, sy);
        }
        return;
      }
      lastSeen = performance.now();
      cursor.classList.remove('lost');
      for (const i of [4, 8]) {
        ctx.fillStyle = i === 8 ? '#FFC145' : '#FF6B57';
        ctx.beginPath();
        ctx.arc(lm[i].x * cw, lm[i].y * ch, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      // Track the midpoint between thumb and index so pinching doesn't drag the cursor.
      const px = (lm[4].x + lm[8].x) / 2;
      const py = (lm[4].y + lm[8].y) / 2;
      const nx = Math.min(1, Math.max(0, (1 - px - (1 - REGION.x1)) / (REGION.x1 - REGION.x0)));
      const ny = Math.min(1, Math.max(0, (py - REGION.y0) / (REGION.y1 - REGION.y0)));
      const tx = nx * window.innerWidth;
      const ty = ny * window.innerHeight;
      if (sx < 0) { sx = tx; sy = ty; }
      // Adaptive smoothing: steady when still, responsive when moving fast.
      const d = Math.hypot(tx - sx, ty - sy);
      const a = Math.min(0.85, 0.18 + d / 260);
      sx += (tx - sx) * a;
      sy += (ty - sy) * a;
      cursor.style.transform = `translate(${sx}px, ${sy}px)`;

      const handSize = Math.hypot(lm[5].x - lm[0].x, lm[5].y - lm[0].y) || 0.1;
      const pinch = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / handSize;
      if (!pinching && pinch < PINCH_ON) {
        pinching = true;
        downAt = { x: sx, y: sy };
        downTarget = document.elementFromPoint(sx, sy);
        cursor.classList.add('pinch');
        sfx.tap();
        dispatch('pointerdown', sx, sy, downTarget, 1);
      } else if (pinching && pinch > PINCH_OFF) {
        release(sx, sy);
      } else {
        dispatch('pointermove', sx, sy, null, pinching ? 1 : 0);
      }
    };
    frame();
  };

  useEffect(() => stop, [stop]);

  return (
    <GestureCtx.Provider value={{ status, error, start, stop }}>
      {children}
      <div ref={cursorRef} className="g-cursor lost" style={{ display: status === 'on' ? 'block' : 'none' }} />
      <div className="g-preview" style={{ display: status === 'on' || status === 'loading' ? 'block' : 'none' }}>
        <video ref={videoRef} muted playsInline />
        <canvas ref={canvasRef} />
        <span className="g-label">{status === 'loading' ? '正在唤醒摄像头…' : '捏合 = 按下'}</span>
      </div>
    </GestureCtx.Provider>
  );
}

export function useGesture() {
  const c = useContext(GestureCtx);
  if (!c) throw new Error('useGesture outside provider');
  return c;
}

export function GestureButton() {
  const { status, error, start, stop } = useGesture();
  const [tip, setTip] = useState(false);
  const on = status === 'on';
  return (
    <div className="menu">
      <button
        type="button"
        className={`btn sm ${on ? 'mint' : ''}`}
        onClick={() => (on || status === 'loading' ? stop() : (setTip(true), start()))}
        title="开启摄像头后，用拇指和食指捏合来抓取实验器材"
      >
        <HandIcon /> {status === 'loading' ? '启动中' : on ? '隔空操作中' : '隔空操作'}
      </button>
      {(status === 'error' || (tip && status === 'on')) && (
        <div className="menu-pop card" style={{ width: 260, padding: 14 }} onClick={() => setTip(false)}>
          {status === 'error' ? <p className="error-text">{error}</p> : (
            <p style={{ fontSize: 14 }}>
              把手举到摄像头前，黄圈会跟着手走。<br />
              <b>拇指和食指捏合</b>就是按下，捏住移动就是拖拽，松开就是放下。
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function HandIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5V4a1.5 1.5 0 0 1 3 0v7.5M14 11.5V5.5a1.5 1.5 0 0 1 3 0V14" />
      <path d="M17 9.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L3.2 16a1.6 1.6 0 0 1 2.4-2.1L8 16" />
    </svg>
  );
}
