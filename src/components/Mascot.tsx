export type Mood = 'happy' | 'think' | 'wow' | 'oops';

const MOOD_COLOR: Record<Mood, string> = { happy: '#15141A', think: '#2F5BEA', wow: '#17A673', oops: '#E2392B' };
const MOOD_TEXT: Record<Mood, string> = { happy: '小理', think: '想一想', wow: '对了', oops: '注意' };

/** The assistant mark: a square seal with 理. */
export function Mascot({ size = 40, mood = 'happy' }: { size?: number; mood?: Mood }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="4" fill={MOOD_COLOR[mood]} />
      <text x="20" y="28.5" textAnchor="middle" fontSize="23" fontWeight="900" fill="#fff" fontFamily="'Noto Sans SC', sans-serif">理</text>
      <rect x="29" y="5" width="6" height="6" fill="#FFD43B" />
    </svg>
  );
}

/** Coach note shown under the stage. */
export function Say({ children, mood = 'happy' }: { children: React.ReactNode; mood?: Mood; size?: number }) {
  return (
    <div className="say">
      <div className={`say-tag ${mood}`}>
        <Mascot size={28} mood={mood} />
        {MOOD_TEXT[mood]}
      </div>
      <div className="bubble" key={String(children)}>{children}</div>
    </div>
  );
}
