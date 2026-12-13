import { useSyncExternalStore } from 'react';

type ToneOpts = { freq: number; to?: number; dur: number; type?: OscillatorType; vol?: number; delay?: number };
type NoiseOpts = { dur: number; vol?: number; freq?: number; to?: number; filter?: BiquadFilterType; q?: number; delay?: number };

/** All sound effects are synthesised with WebAudio, so there are no audio files to load. */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private lastTick = 0;
  private listeners = new Set<() => void>();
  muted = typeof localStorage !== 'undefined' && localStorage.getItem('zx_muted') === '1';

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  setMuted(m: boolean) {
    this.muted = m;
    localStorage.setItem('zx_muted', m ? '1' : '0');
    this.listeners.forEach((l) => l());
  }

  private ac() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private noise(ctx: AudioContext) {
    if (!this.noiseBuf) {
      const len = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuf;
  }

  tone({ freq, to, dur, type = 'sine', vol = 0.2, delay = 0 }: ToneOpts) {
    const ctx = this.ac();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noiseBurst({ dur, vol = 0.2, freq = 1000, to, filter = 'bandpass', q = 1, delay = 0 }: NoiseOpts) {
    const ctx = this.ac();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.03, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  tap() { this.tone({ freq: 720, to: 520, dur: 0.06, type: 'triangle', vol: 0.12 }); }
  pop() { this.tone({ freq: 380, to: 920, dur: 0.09, vol: 0.2 }); }
  /** Throttled tick used while dragging sliders; pitch 0..1. */
  tick(pitch = 0.5) {
    const now = performance.now();
    if (now - this.lastTick < 45) return;
    this.lastTick = now;
    this.tone({ freq: 700 + pitch * 700, dur: 0.035, type: 'triangle', vol: 0.06 });
  }
  whoosh() { this.noiseBurst({ dur: 0.35, freq: 400, to: 2400, vol: 0.18, q: 0.8 }); }
  thud() {
    this.tone({ freq: 140, to: 50, dur: 0.22, vol: 0.35 });
    this.noiseBurst({ dur: 0.12, freq: 500, filter: 'lowpass', vol: 0.15 });
  }
  ding() {
    this.tone({ freq: 1318, dur: 0.6, vol: 0.18 });
    this.tone({ freq: 2637, dur: 0.3, vol: 0.05 });
  }
  success() { [523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, dur: 0.25, type: 'triangle', vol: 0.16, delay: i * 0.09 })); }
  fail() { this.tone({ freq: 330, to: 170, dur: 0.35, type: 'sawtooth', vol: 0.07 }); }
  /** 拿到一颗星：只响一下的短促提示音，星星越多音越高；全部通关再加一个高八度。 */
  star(i = 0, all = false) {
    const f = 880 * Math.pow(2, (i * 2) / 12);
    this.tone({ freq: f, dur: 0.16, type: 'triangle', vol: 0.16 });
    this.tone({ freq: f * 1.5, dur: 0.3, type: 'triangle', vol: 0.16, delay: 0.07 });
    if (all) this.tone({ freq: f * 2, dur: 0.45, type: 'triangle', vol: 0.14, delay: 0.16 });
  }
  drip() { this.tone({ freq: 1500, to: 420, dur: 0.09, vol: 0.14 }); }
  bubble() { const f = 280 + Math.random() * 380; this.tone({ freq: f, to: f * 2.2, dur: 0.07, vol: 0.08 }); }
  fizz(dur = 0.4) { this.noiseBurst({ dur, freq: 5000, filter: 'highpass', vol: 0.08 }); }
  sizzle(dur = 0.6) { this.noiseBurst({ dur, freq: 6500, q: 0.6, vol: 0.12 }); }
  splash() { this.noiseBurst({ dur: 0.45, freq: 1400, to: 500, q: 0.7, vol: 0.22 }); }
  pour(dur = 0.5) { this.noiseBurst({ dur, freq: 900, filter: 'lowpass', vol: 0.08 }); }
  zap() { this.tone({ freq: 1600, to: 220, dur: 0.12, type: 'sawtooth', vol: 0.06 }); }
  boom() {
    this.noiseBurst({ dur: 1.3, freq: 1200, to: 80, filter: 'lowpass', vol: 0.6 });
    this.tone({ freq: 90, to: 28, dur: 0.9, vol: 0.5 });
  }
  stretch(p: number) { this.tick(p); }
}

export const sfx = new SoundEngine();

export function useMuted() {
  return useSyncExternalStore(sfx.subscribe, () => sfx.muted);
}
