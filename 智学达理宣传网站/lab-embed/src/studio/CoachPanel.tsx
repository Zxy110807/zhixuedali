/**
 * 自由实验室里的「小理老师」：一个虚拟形象按钮，点开就能用文字或语音对话。
 * 想做实验，小理老师会一步一步把器材搭好，边搭边讲解；做实验时也能问问题、要图表。
 */
import { useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/studio/world';
import { sfx } from '../lib/sound';
import { chosenVoiceURI, listen, setVoiceOn, setVoiceURI, speak, stopSpeaking, sttSupported, subscribeVoice, ttsSupported, voiceLabel, voiceOn, zhVoices } from '../lib/voice';
import { aborted, ask, presetNames, recordChart, runPlan, stopPlan, type ChartData } from './coach';
import type { Lab } from './items';

type Msg = { who: 'user' | 'xiaoli'; text: string; chart?: ChartData };

const HELLO = '我是小理老师。想做什么实验？直接跟我说，比如「我想做量热实验」，我一样一样搭给你看，边搭边讲。';

/** 一张图表：折线图看变化，柱状图比大小。 */
function Chart({ d }: { d: ChartData }) {
  const W = 320, H = 180, L = 38, R = W - 10, T = 12, B = H - 26;
  const all = d.series.flatMap((s) => s.values).filter(Number.isFinite);
  if (!all.length) return <p className="muted">这会儿没读到数据。</p>;
  const y0 = Math.min(0, ...all), y1 = Math.max(...all, y0 + 1e-6) * 1.05;
  const py = (v: number) => B - ((Math.min(Math.max(v, y0), y1) - y0) / (y1 - y0)) * (B - T);
  const ticks = [0, 1, 2, 3].map((i) => y0 + ((y1 - y0) * i) / 3);
  const xmax = Math.max(1e-6, d.x[d.x.length - 1] ?? 1);
  const px = (x: number) => L + (x / xmax) * (R - L);
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, ''));
  return (
    <div className="coach-chart">
      <b>{d.title}</b>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={d.title}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={R} y1={py(v)} y2={py(v)} stroke="#15141A" strokeOpacity="0.1" />
            <text x={L - 5} y={py(v) + 4} fontSize="10" textAnchor="end" fill="#6B6874">{fmt(v)}</text>
          </g>
        ))}
        <path d={`M${L} ${T}V${B}H${R}`} fill="none" stroke="#15141A" strokeWidth="2" />
        {d.kind === 'line'
          ? d.series.map((s, i) => {
            let path = '';
            s.values.forEach((v, k) => { if (Number.isFinite(v)) path += `${path ? 'L' : 'M'}${px(d.x[k]).toFixed(1)} ${py(v).toFixed(1)}`; });
            return <path key={i} d={path} fill="none" stroke={s.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />;
          })
          : d.series.map((s, i) => {
            const v = s.values[s.values.length - 1];
            if (!Number.isFinite(v)) return null;
            const w = Math.min(46, (R - L) / d.series.length - 8), x = L + ((R - L) / d.series.length) * i + ((R - L) / d.series.length - w) / 2;
            return <rect key={i} x={x} y={py(Math.max(v, 0))} width={w} height={Math.max(1, B - py(Math.max(v, 0)))} fill={s.color} stroke="#15141A" strokeWidth="2" rx="2" />;
          })}
        {d.kind === 'line' && <text x={(L + R) / 2} y={H - 6} fontSize="11" textAnchor="middle" fill="#6B6874">{d.xLabel}</text>}
      </svg>
      <div className="coach-legend">
        {d.series.map((s, i) => {
          const v = s.values[s.values.length - 1];
          return <span key={i}><i style={{ background: s.color }} />{s.name}{Number.isFinite(v) ? ` ${fmt(v)}` : ''}</span>;
        })}
      </div>
    </div>
  );
}

export function Coach({ lab, open, onOpen, onLab }: { lab: Lab; open: boolean; onOpen: (v: boolean) => void; onLab: (l: Lab) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ who: 'xiaoli', text: HELLO }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [build, setBuild] = useState<{ i: number; n: number } | null>(null);
  const [listening, setListening] = useState(false);
  const [sound, setSound] = useState(voiceOn());
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [uri, setUri] = useState(chosenVoiceURI());
  const [pick, setPick] = useState(false); // 音色列表：默认收起来，面板矮的时候别把输入框挤出去
  const refs = useRef(new Map<string, Item>());
  const rec = useRef<{ stop: () => void } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const sendRef = useRef<(t: string) => void>(() => {});

  useEffect(() => {
    const sync = () => { setSound(voiceOn()); setUri(chosenVoiceURI()); setVoices(zhVoices()); };
    sync();
    window.speechSynthesis?.addEventListener('voiceschanged', sync);
    return () => { window.speechSynthesis?.removeEventListener('voiceschanged', sync); };
  }, []);
  useEffect(() => subscribeVoice(() => setSound(voiceOn())), []);
  useEffect(() => { box.current?.scrollTo({ top: 1e6, behavior: 'smooth' }); }, [msgs, build]);

  const say = (text: string) => setMsgs((m) => [...m, { who: 'xiaoli', text }]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setInput('');
    const history = msgs.map((m) => ({ who: m.who, text: m.text }));
    setMsgs((m) => [...m, { who: 'user', text }]);
    setBusy(true);
    try {
      const a = await ask(text, history);
      say(a.reply);
      await speak(a.reply);
      if (a.plan) {
        setBuild({ i: 0, n: a.plan.steps.length });
        refs.current = await runPlan(a.plan, { say, progress: (i, n) => setBuild({ i, n }), lab: (l) => { if (l !== lab) onLab(l); } });
        setBuild(null);
      }
      if (a.chart && !aborted()) {
        setRecording(true);
        const data = await recordChart(a.chart, refs.current).finally(() => setRecording(false));
        setMsgs((m) => [...m, data ? { who: 'xiaoli', text: `这是「${data.title}」。`, chart: data } : { who: 'xiaoli', text: '这会儿没读到能画图的数据，先让实验跑一会儿再叫我。' }]);
      }
    } finally {
      setBusy(false);
      setBuild(null);
    }
  };
  sendRef.current = (t: string) => { void send(t); };

  const mic = () => {
    if (listening) { rec.current?.stop(); return; }
    sfx.tap();
    setListening(true);
    rec.current = listen(
      (text, final) => { setInput(text); if (final && text.trim()) sendRef.current(text); },
      () => setListening(false),
      (msg) => { setListening(false); say(msg); },
    );
    if (!rec.current) setListening(false);
  };

  const stop = () => { stopPlan(); stopSpeaking(); setBuild(null); };

  if (!open) {
    return (
      <button type="button" className="stage-ui coach-fab" aria-label="小理老师" title="小理老师" onClick={() => { sfx.pop(); onOpen(true); }}>
        <img className="coach-face" src={`${import.meta.env.BASE_URL}xiaoli.png`} alt="" width={40} height={42} />
      </button>
    );
  }

  return (
    <section className="stage-ui coach-panel" aria-label="小理老师">
      <header className="coach-head">
        <img className="coach-face" src={`${import.meta.env.BASE_URL}xiaoli.png`} alt="" width={36} height={38} />
        <b>小理老师</b>
        <span className="spacer" />
        {ttsSupported && (
          <button type="button" className={`coach-pill${sound ? ' on' : ''}`} onClick={() => { sfx.tap(); setVoiceOn(!sound); }}>
            {sound ? '朗读开' : '朗读关'}
          </button>
        )}
        {ttsSupported && voices.length > 1 && (
          <button type="button" className={`coach-pill${pick ? ' on' : ''}`} onClick={() => { sfx.tap(); setPick((p) => !p); }}>音色</button>
        )}
        <button type="button" className="coach-pill" onClick={() => { sfx.tap(); stop(); onOpen(false); }}>收起</button>
      </header>

      <div className="coach-msgs" ref={box}>
        {msgs.map((m, i) => (
          <div key={i} className={`coach-msg ${m.who === 'user' ? 'me' : ''}`}>
            <span>{m.text}</span>
            {m.chart && <Chart d={m.chart} />}
          </div>
        ))}
        {busy && !build && <div className="coach-msg wait">{recording ? '正在记数据……' : '小理老师正在想……'}</div>}
      </div>

      {build && (
        <div className="coach-progress">
          <span>正在搭建：第 {build.i} 步 / 共 {build.n} 步</span>
          <button type="button" className="coach-pill" onClick={stop}>停一下</button>
        </div>
      )}

      {pick && ttsSupported && voices.length > 1 && (
        <label className="coach-voice">
          <span>声音</span>
          <select value={uri} onChange={(e) => { setVoiceURI(e.target.value); setUri(e.target.value); }}>
            {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{voiceLabel(v)}</option>)}
          </select>
        </label>
      )}

      <div className="coach-chips">
        {presetNames(lab).map((n) => (
          <button key={n} type="button" disabled={busy} onClick={() => { sfx.tap(); sendRef.current(`我想做「${n}」这个实验`); }}>{n}</button>
        ))}
      </div>

      <form className="coach-input" onSubmit={(e) => { e.preventDefault(); sendRef.current(input); }}>
        {sttSupported && (
          <button type="button" className={`coach-pill mic${listening ? ' on' : ''}`} onClick={mic} aria-label={listening ? '停止说话' : '用语音说话'}>
            {listening ? '正在听…' : '说话'}
          </button>
        )}
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="想做什么实验？或者问个问题" aria-label="对小理老师说话" />
        <button type="submit" className="coach-pill send" disabled={busy || !input.trim()}>发送</button>
      </form>
    </section>
  );
}
