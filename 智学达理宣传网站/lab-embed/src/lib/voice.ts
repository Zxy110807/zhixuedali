/**
 * 语音：把文字念出来（朗读）和把说的话变成文字（听写），都只用浏览器自带的接口。
 * 朗读优先挑清朗的男声（云希、云扬、云健、康康……），一句话说完再接下一句，
 * 避免浏览器把超过十几秒的朗读掐断。
 */

const KEY_ON = 'zx_voice_on';
const KEY_VOICE = 'zx_voice_uri';

/** 朗读用的音色：按「像不像清朗的男声」排的优先级。 */
const MALE = [/yunxi/i, /yunyang/i, /yunjian/i, /kangkang/i, /yunye/i, /云希/, /云扬/, /云健/, /康康/, /云野/];

const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
type Rec = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
const RecCtor: (new () => Rec) | null = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null) : null;

export const ttsSupported = !!synth;
export const sttSupported = !!RecCtor;

let on = (() => { try { return localStorage.getItem(KEY_ON) !== '0'; } catch { return true; } })();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribeVoice = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
export const voiceOn = () => on;
export function setVoiceOn(v: boolean) {
  on = v;
  try { localStorage.setItem(KEY_ON, v ? '1' : '0'); } catch { /* 存不了就算了 */ }
  if (!v) stopSpeaking();
  emit();
}

function score(v: SpeechSynthesisVoice): number {
  const lang = v.lang.replace('_', '-').toLowerCase();
  if (!lang.startsWith('zh')) return -1;
  let s = lang.startsWith('zh-cn') ? 100 : 40;
  const i = MALE.findIndex((re) => re.test(v.name));
  if (i >= 0) s += 60 - i * 6;
  if (/natural|online/i.test(v.name)) s += 30; // 神经网络音色，听起来不机械
  return s;
}

/** 能用来朗读的中文音色，按推荐程度排序。 */
export function zhVoices(): SpeechSynthesisVoice[] {
  if (!synth) return [];
  return synth.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('zh')).sort((a, b) => score(b) - score(a));
}

function pickVoice(): SpeechSynthesisVoice | null {
  const list = zhVoices();
  let uri = '';
  try { uri = localStorage.getItem(KEY_VOICE) ?? ''; } catch { /* 读不到就用默认 */ }
  return list.find((v) => v.voiceURI === uri) ?? list[0] ?? null;
}
/** 音色显示成中文名字（Windows 自带的那几个是拼音，认得的就翻过来）。 */
const VOICE_NAME: Record<string, string> = {
  kangkang: '康康（男声）', huihui: '慧慧（女声）', yaoyao: '瑶瑶（女声）', xiaoxiao: '晓晓（女声）', xiaoyi: '晓伊（女声）',
  yunxi: '云希（男声）', yunyang: '云扬（男声）', yunjian: '云健（男声）', yunye: '云野（男声）', yunxia: '云夏（童声）',
};
export function voiceLabel(v: SpeechSynthesisVoice): string {
  const short = v.name.replace(/^Microsoft\s+/i, '').replace(/\s*[-–(].*$/, '').trim();
  return VOICE_NAME[short.toLowerCase()] ?? short;
}

export function setVoiceURI(uri: string) {
  try { localStorage.setItem(KEY_VOICE, uri); } catch { /* 存不了就算了 */ }
  emit();
}
export const chosenVoiceURI = () => pickVoice()?.voiceURI ?? '';

/** 把一段话拆成一句一句的短句（每句不超过 60 个字），朗读时一句一句来。 */
function chunks(text: string): string[] {
  const out: string[] = [];
  for (const s of text.replace(/\s+/g, ' ').split(/(?<=[。！？!?；;\n])/)) {
    const t = s.trim();
    if (!t) continue;
    if (t.length <= 60) { out.push(t); continue; }
    let cur = '';
    for (const p of t.split(/(?<=[，,、])/)) {
      if ((cur + p).length > 60 && cur) { out.push(cur); cur = p; } else cur += p;
    }
    if (cur) out.push(cur);
  }
  return out;
}

let epoch = 0;
let speaking = false;
export const isSpeaking = () => speaking;
const setSpeaking = (v: boolean) => { if (speaking !== v) { speaking = v; emit(); } };

/** 排队：上一句念完才念下一句，不会把正在念的话掐断。 */
let queue: Promise<void> = Promise.resolve();

export function stopSpeaking() {
  epoch++;
  queue = Promise.resolve();
  synth?.cancel();
  setSpeaking(false);
}

/**
 * 念一段话，念完（或被叫停）时结束。关掉朗读时立刻返回。
 * 念的是给耳朵听的：去掉括号里的补充、列表符号和多余的标点。
 * 再叫 speak 不会打断这一句，而是排在它后面。
 */
export function speak(text: string): Promise<void> {
  const list = chunks(text.replace(/[（(][^）)]{0,40}[）)]/g, '').replace(/[*#`>]+/g, ''));
  if (!synth || !on || !list.length) return Promise.resolve();
  const mine = epoch;
  const run = () => new Promise<void>((resolve) => {
    let i = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => { if (timer) clearTimeout(timer); if (epoch === mine) setSpeaking(false); resolve(); };
    const next = () => {
      if (epoch !== mine) return finish();
      if (i >= list.length) return finish();
      const piece = list[i++];
      const u = new SpeechSynthesisUtterance(piece);
      const v = pickVoice();
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'zh-CN';
      u.rate = 1.06;
      u.pitch = 0.96;
      let waited = 0;
      const go = () => { if (timer) clearTimeout(timer); next(); };
      u.onend = go;
      u.onerror = go;
      // 有的浏览器念完不触发 onend：隔一会儿看一眼，合成器真的闲下来了才往下走，还在念就接着等
      const watch = () => {
        timer = setTimeout(() => {
          if (epoch !== mine) return finish();
          if ((synth.speaking || synth.pending) && waited++ < 60) watch();
          else go();
        }, 1000);
      };
      setSpeaking(true);
      synth.speak(u);
      watch();
    };
    next();
  });
  const p = queue.then(run, run);
  queue = p;
  return p;
}

/** 听写：开始听用户说话。onText 会拿到当前这句话（说到一半也会给），onEnd 在结束时调用。 */
export function listen(onText: (text: string, final: boolean) => void, onEnd: () => void, onError?: (msg: string) => void): { stop: () => void } | null {
  if (!RecCtor) { onError?.('这个浏览器不支持语音输入，可以直接打字'); return null; }
  stopSpeaking();
  const rec = new RecCtor();
  rec.lang = 'zh-CN';
  rec.continuous = false;
  rec.interimResults = true;
  let text = '';
  rec.onresult = (e: any) => {
    text = '';
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript;
      if (e.results[i].isFinal) final = true;
    }
    onText(text, final);
  };
  rec.onerror = (e: any) => {
    const code = String(e?.error ?? '');
    onError?.(code === 'not-allowed' ? '没有麦克风权限，允许后就能用语音说话' : code === 'no-speech' ? '没听清，再说一遍试试' : '语音输入出了点问题，可以直接打字');
  };
  rec.onend = () => onEnd();
  try { rec.start(); } catch { onError?.('语音输入没能启动，可以直接打字'); return null; }
  return { stop: () => { try { rec.stop(); } catch { /* 已经停了 */ } } };
}
