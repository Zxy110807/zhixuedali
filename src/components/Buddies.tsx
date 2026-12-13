import type { Mood } from './Mascot';

/** 小问的心情。比小理老师多几种，因为他是被教的那个。 */
export type XMood = 'idle' | 'listening' | 'thinking' | 'curious' | 'confused' | 'aha' | 'happy' | 'sleepy';

export const XMOOD_LABEL: Record<XMood, string> = {
  idle: '发呆', listening: '在听', thinking: '在想', curious: '好奇', confused: '没听懂', aha: '恍然大悟', happy: '开心', sleepy: '困了',
};

const GLYPH: Partial<Record<XMood, string>> = { listening: '…', thinking: '…', curious: '?', confused: '?', aha: '!', happy: '★', sleepy: 'z' };

/**
 * 小问：圆头圆脑的同学。眼睛和嘴巴随心情变化；说话时嘴巴会动。
 * 颜色取自 LOGO 的橙色，和小理老师的蓝色区分开。
 */
export function Xiaowen({ mood = 'idle', talking = false, size = 120 }: { mood?: XMood; talking?: boolean; size?: number }) {
  const eyesClosed = mood === 'happy' || mood === 'sleepy';
  const mouth =
    talking ? <ellipse cx="60" cy="86" rx="7" ry="5" fill="#15141A" className="xw-talk" />
    : mood === 'aha' ? <ellipse cx="60" cy="87" rx="6" ry="8" fill="#15141A" />
    : mood === 'happy' ? <path d="M48 82 Q60 98 72 82 Z" fill="#15141A" />
    : mood === 'confused' ? <path d="M50 88 q5 -5 10 0 t10 0" fill="none" stroke="#15141A" strokeWidth="3" strokeLinecap="round" />
    : mood === 'sleepy' ? <ellipse cx="60" cy="88" rx="4" ry="3" fill="#15141A" />
    : <path d="M50 84 Q60 92 70 84" fill="none" stroke="#15141A" strokeWidth="3" strokeLinecap="round" />;
  const look = mood === 'thinking' ? 'translate(3 -3)' : mood === 'confused' ? 'translate(-2 1)' : 'translate(0 0)';
  return (
    <svg className={`xw m-${mood}`} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`小问：${XMOOD_LABEL[mood]}`}>
      <ellipse cx="60" cy="112" rx="30" ry="5" fill="#15141A" opacity="0.14" />
      <g className="xw-bob">
        <path d="M60 20 C92 20 104 46 102 74 C100 98 82 108 60 108 C38 108 20 98 18 74 C16 46 28 20 60 20 Z" fill="#F69B29" stroke="#15141A" strokeWidth="3.5" strokeLinejoin="round" />
        <ellipse cx="42" cy="40" rx="11" ry="6" fill="#fff" opacity="0.4" transform="rotate(-25 42 40)" />
        <path d="M60 20 Q55 8 66 6" fill="none" stroke="#15141A" strokeWidth="3.5" strokeLinecap="round" />
        <ellipse cx="32" cy="80" rx="7" ry="4.5" fill="#EE423B" opacity="0.45" />
        <ellipse cx="88" cy="80" rx="7" ry="4.5" fill="#EE423B" opacity="0.45" />
        <g className="xw-eyes">
          {[42, 78].map((x) =>
            eyesClosed ? (
              <path key={x} d={mood === 'sleepy' ? `M${x - 9} 64 Q${x} 70 ${x + 9} 64` : `M${x - 9} 66 Q${x} 54 ${x + 9} 66`} fill="none" stroke="#15141A" strokeWidth="3.5" strokeLinecap="round" />
            ) : (
              <g key={x}>
                <ellipse cx={x} cy="62" rx={mood === 'aha' ? 11 : 9} ry={mood === 'aha' ? 13 : 11} fill="#fff" stroke="#15141A" strokeWidth="3" />
                <circle cx={x + 1} cy="63" r="5" fill="#15141A" transform={look} />
              </g>
            ),
          )}
          {mood === 'confused' && <path d="M68 46 Q80 40 90 48" fill="none" stroke="#15141A" strokeWidth="3.5" strokeLinecap="round" />}
        </g>
        {mouth}
      </g>
      {GLYPH[mood] && <text x="96" y="30" fontSize="22" fontWeight="900" fill="#EE423B" stroke="#15141A" strokeWidth="1" className="xw-glyph">{GLYPH[mood]}</text>}
    </svg>
  );
}

const XL_MOOD: Record<Mood, string> = { happy: '#3D6FB6', think: '#2F5BEA', wow: '#17A673', oops: '#E2392B' };

/** 小理老师：戴方框眼镜的学长学姐，蓝色。和 LOGO 里的 <> 括号呼应。 */
export function Xiaoli({ mood = 'happy', talking = false, size = 120 }: { mood?: Mood; talking?: boolean; size?: number }) {
  return (
    <svg className={`xl m-${mood}`} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="小理老师">
      <ellipse cx="60" cy="112" rx="30" ry="5" fill="#15141A" opacity="0.14" />
      <g className="xw-bob">
        <rect x="20" y="22" width="80" height="86" rx="30" fill={XL_MOOD[mood]} stroke="#15141A" strokeWidth="3.5" />
        <path d="M24 44 Q34 14 60 14 Q86 14 96 44 Q76 30 60 32 Q44 30 24 44 Z" fill="#15141A" />
        <g fill="#fff" stroke="#15141A" strokeWidth="3">
          <rect x="29" y="52" width="26" height="22" rx="6" />
          <rect x="65" y="52" width="26" height="22" rx="6" />
        </g>
        <path d="M55 62 H65" stroke="#15141A" strokeWidth="3" />
        <circle cx="43" cy="64" r="4.5" fill="#15141A" />
        <circle cx="79" cy="64" r="4.5" fill="#15141A" />
        {talking ? <ellipse cx="60" cy="90" rx="7" ry="5" fill="#15141A" className="xw-talk" />
          : mood === 'oops' ? <path d="M50 92 Q60 86 70 92" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
          : <path d="M50 88 Q60 98 70 88" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />}
        <rect x="92" y="18" width="10" height="10" fill="#FFD43B" stroke="#15141A" strokeWidth="2.5" />
      </g>
    </svg>
  );
}
