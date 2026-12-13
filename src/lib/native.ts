import { useEffect, useState } from 'react';

/** 安卓安装包里的原生桥：浏览器里没有，所以网页上这些判断都是 false。 */
export type NativeBridge = {
  server?: () => string;
  openSettings?: () => void;
  /** 手机横屏：true 把屏幕锁成横屏并铺满整屏，false 恢复原来的样子。 */
  setLandscape?: (on: boolean) => void;
};

export function nativeBridge(): NativeBridge | null {
  return (window as unknown as { ZxNative?: NativeBridge }).ZxNative ?? null;
}

/** 装在手机里、但还没连服务器：实验和模型能用，登录、小理老师、班级用不了。 */
export function isOfflineApp(): boolean {
  const bridge = nativeBridge();
  return !!bridge?.server && !bridge.server();
}

const isPortrait = () =>
  window.matchMedia?.('(orientation: portrait)').matches ?? window.innerHeight > window.innerWidth;

/**
 * 手机横屏开关。安装包里由系统把屏幕转成横屏并铺满；
 * 普通手机浏览器里先全屏，再试着锁方向（锁不了也没关系，画面照样铺满）。
 * 有的手机不让转屏（系统锁了方向、折叠屏等），这时把整个页面转 90°，手机横过来看就是正的。
 */
export function useLandscape() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    // 屏幕没跟着转（还是竖的）就把页面转 90°；系统后来转过来了就撤掉
    const sync = () => root.classList.toggle('force-landscape', isPortrait());
    const mq = window.matchMedia?.('(orientation: portrait)');
    const timer = setTimeout(sync, 600);
    mq?.addEventListener?.('change', sync);
    window.addEventListener('resize', sync);
    const stop = () => {
      clearTimeout(timer);
      mq?.removeEventListener?.('change', sync);
      window.removeEventListener('resize', sync);
      root.classList.remove('force-landscape');
    };

    const bridge = nativeBridge();
    if (bridge?.setLandscape) {
      try { bridge.setLandscape(true); } catch { /* 桥调用失败时靠下面的页面转 90° */ }
      return () => {
        stop();
        try { bridge.setLandscape?.(false); } catch { /* 同上 */ }
      };
    }
    const onFs = () => { if (!document.fullscreenElement) setOn(false); };
    document.addEventListener('fullscreenchange', onFs);
    void document.documentElement.requestFullscreen?.()
      .then(() => screen.orientation?.lock?.('landscape'))
      .catch(() => {});
    return () => {
      stop();
      document.removeEventListener('fullscreenchange', onFs);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, [on]);
  return [on, () => setOn((v) => !v)] as const;
}
