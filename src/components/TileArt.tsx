import { useEffect, useState } from 'react';
const ink = '#15141A';
const s = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

const ART: Record<string, { bg: string; el: React.ReactNode }> = {
  projectile: {
    bg: '#DDF0FF',
    el: (<>
      <rect y="120" width="260" height="30" fill="#B9D98A" {...s} />
      <path d="M0 70h40v50H0z" fill="#C98B5A" {...s} />
      <path d="M40 66q60 0 110 54" fill="none" stroke={ink} strokeWidth="3" strokeDasharray="6 6" />
      {[0, 1, 2, 3].map((i) => <circle key={i} cx={48 + i * 28} cy={66 + i * i * 4.5} r="8" fill="#FFD43B" {...s} />)}
      <path d="M190 100h36l-5 20h-26z" fill="#FF5B24" {...s} />
    </>),
  },
  lens: {
    bg: '#2E2A48',
    el: (<>
      <line x1="10" y1="80" x2="250" y2="80" stroke="#fff" strokeOpacity="0.4" strokeDasharray="6 5" />
      <path d="M130 20q16 60 0 120q-16-60 0-120z" fill="#BFE6FF88" stroke="#BFE6FF" strokeWidth="3" />
      <rect x="44" y="46" width="12" height="34" fill="#F06292" {...s} />
      <path d="M50 46q6-8 0-14q-6 6 0 14z" fill="#FFD43B" />
      <path d="M50 34H130L210 112" fill="none" stroke="#FFD43B" strokeWidth="3" />
      <path d="M50 34L210 120" fill="none" stroke="#2F5BEA" strokeWidth="3" />
      <rect x="205" y="80" width="10" height="40" fill="#F06292" opacity="0.7" />
    </>),
  },
  magnetic: {
    bg: '#1F2A44',
    el: (<>
      {Array.from({ length: 15 }, (_, i) => (
        <path key={i} d={`M${100 + (i % 5) * 32} ${24 + Math.floor(i / 5) * 40}l10 10m0-10l-10 10`} stroke="#C9B8FF" strokeWidth="2.5" />
      ))}
      <path d="M20 110H100A40 40 0 0 0 100 30" fill="none" stroke="#F06292" strokeWidth="3" />
      <circle cx="100" cy="30" r="11" fill="#FF5B24" stroke="#fff" strokeWidth="3" />
      <text x="100" y="35" fontSize="14" fill="#fff" textAnchor="middle" fontWeight="700">+</text>
    </>),
  },
  sodium: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M40 60v60q0 10 10 10h160q10 0 10-10V60" fill="#fff" {...s} />
      <path d="M43 80h174v38q0 9-9 9H52q-9 0-9-9z" fill="#FFB3CC" />
      <circle cx="130" cy="76" r="10" fill="#F4F4F4" {...s} />
      <path d="M130 66q8-14 0-28q-8 14 0 28z" fill="#FFD43B" />
      {[0, 1, 2].map((i) => <circle key={i} cx={100 + i * 20} cy={64 - i * 6} r="4" fill="none" stroke={ink} strokeWidth="2" />)}
    </>),
  },
  titration: {
    bg: '#F2FBF7',
    el: (<>
      <rect x="118" y="6" width="22" height="80" rx="3" fill="#fff" {...s} />
      <rect x="121" y="30" width="16" height="54" fill="#BFE6FF" />
      <rect x="110" y="88" width="38" height="8" rx="4" fill="#FF5B24" {...s} />
      <circle cx="129" cy="106" r="3.5" fill="#2F5BEA" />
      <path d="M118 112v10l-30 26h82l-30-26v-10z" fill="#FFB3CC" {...s} />
    </>),
  },
  dilution: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M90 50v80q0 8 8 8h64q8 0 8-8V50" fill="#fff" {...s} />
      <rect x="93" y="90" width="74" height="45" fill="#DCEFD8" />
      <g transform="rotate(-50 60 60)"><rect x="40" y="20" width="26" height="70" rx="4" fill="#fff" {...s} /><rect x="43" y="50" width="20" height="38" fill="#F3E7B0" /></g>
      <path d="M96 46Q110 60 120 88" fill="none" stroke="#E8D27A" strokeWidth="3" />
      <line x1="140" y1="20" x2="128" y2="130" stroke="#9AD7FF" strokeWidth="5" strokeLinecap="round" />
      <path d="M200 40l14 26h-28z" fill="#FFD43B" {...s} />
      <text x="200" y="62" fontSize="16" textAnchor="middle" fontWeight="700">!</text>
    </>),
  },
  chase: {
    bg: '#FFFDF8',
    el: (<>
      <path d="M30 130H240M30 130V20" fill="none" {...s} />
      <path d="M30 130L200 30V130z" fill="#2F5BEA" opacity="0.4" />
      <rect x="30" y="80" width="170" height="50" fill="#17A673" opacity="0.35" />
      <line x1="30" y1="130" x2="200" y2="30" stroke="#2F5BEA" strokeWidth="3" />
      <line x1="30" y1="80" x2="230" y2="80" stroke="#17A673" strokeWidth="3" />
      <line x1="115" y1="20" x2="115" y2="130" stroke="#FFD43B" strokeWidth="2.5" strokeDasharray="5 4" />
    </>),
  },
  incline: {
    bg: '#EEF3F7',
    el: (<>
      <path d="M20 135L230 135L230 30z" fill="#F6D7A7" {...s} />
      <g transform="rotate(-26.5 140 80)"><rect x="115" y="56" width="50" height="34" rx="5" fill="#F06292" {...s} /></g>
      <line x1="140" y1="82" x2="140" y2="140" stroke={ink} strokeWidth="3" />
      <line x1="140" y1="82" x2="114" y2="95" stroke="#FF5B24" strokeWidth="3" strokeDasharray="6 4" />
      <line x1="140" y1="82" x2="163" y2="128" stroke="#2F5BEA" strokeWidth="3" strokeDasharray="6 4" />
      <circle cx="220" cy="20" r="12" fill="#FFD43B" {...s} />
    </>),
  },
  circuit: {
    bg: '#FFFDF8',
    el: (<>
      <path d="M30 30H120V130H30z" fill="none" {...s} />
      <circle cx="120" cy="80" r="16" fill="#FFD43B" {...s} />
      <rect x="20" y="60" width="20" height="40" rx="3" fill="#FF5B24" {...s} />
      <path d="M150 40H230V130H150" fill="none" stroke={ink} strokeWidth="12" />
      <path d="M150 40H230V130H150" fill="none" stroke="#BFE6FF" strokeWidth="7" />
      <path d="M150 40H230V130H150" fill="none" stroke="#2F5BEA" strokeWidth="3" strokeDasharray="8 8" />
      <circle cx="230" cy="86" r="11" fill="#FFD43B" {...s} />
    </>),
  },
  buoyancy: {
    bg: '#EEF3F7',
    el: (<>
      <path d="M50 30v110h160V30" fill="none" {...s} />
      <rect x="53" y="76" width="154" height="62" fill="#BFE6FF" />
      <rect x="105" y="50" width="50" height="50" rx="4" fill="#E3A869" {...s} />
      <line x1="140" y1="75" x2="140" y2="30" stroke="#2F5BEA" strokeWidth="3" />
      <line x1="120" y1="75" x2="120" y2="120" stroke={ink} strokeWidth="3" />
    </>),
  },
  pendulum: {
    bg: '#EEF3F7',
    el: (<>
      <rect x="70" y="14" width="120" height="10" rx="3" fill="#8A5A36" {...s} />
      <path d="M130 24L82 112" fill="none" stroke={ink} strokeWidth="3" strokeDasharray="5 5" opacity="0.4" />
      <path d="M130 24L178 112" fill="none" stroke={ink} strokeWidth="3" strokeDasharray="5 5" opacity="0.4" />
      <path d="M82 112A100 100 0 0 0 178 112" fill="none" stroke="#2F5BEA" strokeWidth="3" strokeDasharray="3 6" />
      <path d="M130 24L130 124" fill="none" stroke={ink} strokeWidth="3" />
      <circle cx="130" cy="130" r="14" fill="#FF5B24" {...s} />
    </>),
  },
  metals: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M70 30v100q0 8 8 8h104q8 0 8-8V30" fill="#fff" {...s} />
      <rect x="73" y="70" width="114" height="64" fill="#7CC4F2" />
      <rect x="116" y="26" width="16" height="86" rx="2" fill="#B9C2D0" {...s} />
      <rect x="146" y="26" width="16" height="86" rx="2" fill="#D9814A" {...s} />
      {[0, 1, 2, 3].map((i) => <circle key={i} cx={118 + (i % 2) * 6} cy={96 - i * 14} r={3 + (i % 2)} fill="#fff" stroke={ink} strokeWidth="2" />)}
    </>),
  },
  lever: {
    bg: '#EEF3F7',
    el: (<>
      <path d="M130 140L108 150h44z" fill="#8A5A36" {...s} />
      <path d="M130 140L110 148M130 140L150 148" stroke={ink} strokeWidth="3" />
      <path d="M26 84L234 60" {...s} strokeWidth="8" />
      <path d="M26 84L234 60" stroke="#E3A869" strokeWidth="4" strokeLinecap="round" />
      <circle cx="130" cy="72" r="8" fill="#FF5B24" {...s} />
      {[0, 1].map((i) => <rect key={i} x={54} y={92 + i * 18} width="28" height="16" rx="3" fill="#FFD43B" {...s} />)}
      <rect x="208" y="66" width="28" height="16" rx="3" fill="#FFD43B" {...s} />
    </>),
  },
  osmosis: {
    bg: '#F4F1EA',
    el: (<>
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(${24 + i * 112} 30)`}>
          <rect width="100" height="92" rx="8" fill="#EEF8E8" stroke="#3F6B2A" strokeWidth="4" />
          <rect x={i ? 22 : 6} y={i ? 20 : 6} width={i ? 56 : 88} height={i ? 52 : 80} rx="10" fill="#8E5FC0" opacity={i ? 0.95 : 0.7} stroke={ink} strokeWidth="2" />
        </g>
      ))}
      <path d="M118 76h8" stroke={ink} strokeWidth="3" />
    </>),
  },
  mendel: {
    bg: '#F4F1EA',
    el: (<>
      {[0, 1].map((i) => [0, 1].map((j) => <rect key={`${i}${j}`} x={88 + j * 52} y={32 + i * 52} width="52" height="52" fill={i + j === 2 ? '#FFE9DE' : '#E4ECFB'} {...s} />))}
      <text x="114" y="64" fontSize="18" fontWeight="900" textAnchor="middle" fontStyle="italic">AA</text>
      <text x="166" y="64" fontSize="18" fontWeight="900" textAnchor="middle" fontStyle="italic">Aa</text>
      <text x="114" y="116" fontSize="18" fontWeight="900" textAnchor="middle" fontStyle="italic">Aa</text>
      <text x="166" y="116" fontSize="18" fontWeight="900" textAnchor="middle" fontStyle="italic">aa</text>
      <text x="226" y="84" fontSize="16" fontWeight="900" textAnchor="middle" fill="#17A673">3 : 1</text>
    </>),
  },
  population: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M24 130H244M24 18V130" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M24 46H244" stroke="#17A673" strokeWidth="3" strokeDasharray="7 5" />
      <path d="M24 126C90 126 104 50 244 47" fill="none" stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
      <path d="M24 126C80 124 110 104 150 18" fill="none" stroke="#2F5BEA" strokeWidth="4" strokeLinecap="round" opacity="0.6" />
    </>),
  },
  enzyme: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M20 130H244M20 18V130" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M20 128Q90 128 120 34Q150 128 178 128" fill="none" stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
      <rect x="182" y="18" width="62" height="112" fill="#E2392B" opacity="0.12" />
      <path d="M120 22V130" stroke={ink} strokeWidth="2" strokeDasharray="5 5" />
    </>),
  },
  photosynthesis: {
    bg: '#F4F1EA',
    el: (<>
      <circle cx="222" cy="30" r="16" fill="#FFD43B" {...s} />
      <path d="M20 96H244M20 18V136" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M20 122C60 70 110 52 240 46" fill="none" stroke="#17A673" strokeWidth="5" strokeLinecap="round" />
      <circle cx="44" cy="96" r="6" fill="#fff" {...s} />
      <path d="M70 128Q130 92 190 128Q130 158 70 128Z" fill="#B9D98A" {...s} />
    </>),
  },
  linear: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M20 125H245M40 20V140" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M40 118L230 38" stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
      <path d="M40 98L230 18" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" opacity="0.55" />
      <circle cx="40" cy="118" r="7" fill="#FFD43B" {...s} />
      <path d="M120 84h36v-15" fill="none" stroke="#17A673" strokeWidth="3" />
    </>),
  },
  quadratic: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M20 118H245M132 18V140" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M52 30Q132 190 212 30" fill="none" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" />
      <circle cx="132" cy="102" r="8" fill="#FFD43B" {...s} />
      <circle cx="82" cy="118" r="6" fill="#FF5B24" {...s} /><circle cx="182" cy="118" r="6" fill="#FF5B24" {...s} />
      <path d="M132 18V140" stroke="#7B5CFF" strokeWidth="2.5" strokeDasharray="6 5" />
    </>),
  },
  pythagoras: {
    bg: '#F4F1EA',
    el: (<>
      <rect x="62" y="82" width="54" height="54" fill="#BFE6FF" {...s} />
      <rect x="8" y="28" width="54" height="54" fill="#FFD9C2" {...s} />
      <path d="M116 82L62 82L62 28Z" fill="#F6D7A7" {...s} />
      <path d="M62 28L116 82L170 28L116 -26Z" fill="#D4F3E7" {...s} transform="translate(0 20)" />
      <path d="M62 82h12v-12" fill="none" stroke={ink} strokeWidth="2.5" />
    </>),
  },
  trig: {
    bg: '#EEF3F7',
    el: (<>
      <circle cx="90" cy="80" r="58" fill="#fff" {...s} />
      <path d="M20 80H160M90 14V146" stroke={ink} strokeWidth="2" fill="none" />
      <path d="M90 80L136 40" stroke={ink} strokeWidth="3" /><path d="M90 80H136" stroke="#2F5BEA" strokeWidth="5" strokeLinecap="round" /><path d="M136 80V40" stroke="#FF5B24" strokeWidth="5" strokeLinecap="round" />
      <circle cx="136" cy="40" r="8" fill="#FFD43B" {...s} />
      <path d="M172 80Q188 20 204 80T236 80" fill="none" stroke="#FF5B24" strokeWidth="4" strokeLinecap="round" />
    </>),
  },
  arithmetic: {
    bg: '#F4F1EA',
    el: (<>
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={26 + i * 44} y={118 - (i + 1) * 20} width="34" height={(i + 1) * 20 + 10} fill={i % 2 ? '#FFD9C2' : '#BFE6FF'} {...s} />)}
      <path d="M26 128H236" stroke={ink} strokeWidth="3" />
    </>),
  },
  probability: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M20 125H245M30 20V140" stroke={ink} strokeWidth="2.5" fill="none" />
      <path d="M30 60L48 112L66 40L84 92L102 58L120 84L138 66L156 80L174 70L192 76L210 72L232 74" fill="none" stroke="#FF5B24" strokeWidth="4" strokeLinejoin="round" />
      <path d="M30 72H240" stroke="#17A673" strokeWidth="3" strokeDasharray="7 5" />
    </>),
  },
  phscale: {
    bg: '#F4F1EA',
    el: (<>
      <defs>
        <linearGradient id="tile-ph" x1="0" x2="1">
          {['#E2392B', '#FFB020', '#FFE14A', '#17A673', '#2F8BEA', '#6F2FA8'].map((c, i, a) => <stop key={c} offset={`${(i / (a.length - 1)) * 100}%`} stopColor={c} />)}
        </linearGradient>
      </defs>
      <rect x="20" y="62" width="220" height="36" rx="4" fill="url(#tile-ph)" {...s} />
      <path d="M96 58l-9-18h18z" fill={ink} />
      <circle cx="96" cy="32" r="12" fill="#FFD43B" {...s} />
      <text x="96" y="37" fontSize="13" textAnchor="middle" fontWeight="900">2</text>
      <text x="20" y="122" fontSize="14" fontWeight="700">0</text><text x="130" y="122" fontSize="14" fontWeight="700" textAnchor="middle">7</text><text x="240" y="122" fontSize="14" fontWeight="700" textAnchor="end">14</text>
    </>),
  },
  balance: {
    bg: '#F4F1EA',
    el: (<>
      <path d="M130 50L130 130M100 130h60" {...s} fill="none" />
      <path d="M40 54L220 46" {...s} />
      <path d="M30 54q25 30 50 0zM180 46q25 30 50 0z" fill="#fff" {...s} />
      <circle cx="50" cy="48" r="8" fill="#fff" {...s} /><circle cx="66" cy="48" r="8" fill="#fff" {...s} />
      <circle cx="58" cy="36" r="9" fill="#FF5B24" {...s} />
      <circle cx="205" cy="30" r="9" fill="#FF5B24" {...s} />
      <circle cx="194" cy="40" r="7" fill="#fff" {...s} /><circle cx="216" cy="40" r="7" fill="#fff" {...s} />
    </>),
  },
  mole: {
    bg: '#F4F1EA',
    el: (<>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${30 + i * 70}, ${50 - (i % 2) * 10})`}>
          <path d="M0 20l30-15 30 15v50l-30 15-30-15z" fill="#E3A869" {...s} />
          <path d="M0 20l30 15 30-15M30 35v50" fill="none" {...s} />
        </g>
      ))}
      <text x="130" y="30" fontSize="16" textAnchor="middle" fontWeight="700">6.02×10²³</text>
    </>),
  },
};

type Art = { bg: string; art: React.ReactNode };
/** 新增的封面单独放在 tiles/<id>.tsx：导出 bg（背景色）和 art（260×150 的 SVG 内容）。按需加载。 */
const extra = Object.fromEntries(Object.entries(import.meta.glob<Art>('./tiles/*.tsx')).map(([path, load]) => [path.replace(/^.*\/(\w+)\.tsx$/, '$1'), load]));

function Frame({ art, kind }: { art?: { bg: string; el: React.ReactNode }; kind?: 'lab' | 'model' }) {
  return (
    <div className="tile-art" style={{ background: art?.bg ?? '#fff' }}>
      <svg viewBox="0 0 260 150" preserveAspectRatio="xMidYMid meet" aria-hidden="true">{art?.el}</svg>
      {kind && <span className="tile-kind hud-chip">{kind === 'lab' ? '虚拟实验' : '解题模型'}</span>}
    </div>
  );
}

export function TileArt({ id, kind }: { id: string; kind?: 'lab' | 'model' }) {
  const [loaded, setLoaded] = useState<{ bg: string; el: React.ReactNode } | undefined>(() => ART[id]);
  useEffect(() => {
    if (ART[id] || !extra[id]) return;
    let live = true;
    extra[id]().then((m) => { ART[id] = { bg: m.bg, el: m.art }; if (live) setLoaded(ART[id]); }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  return <Frame art={ART[id] ?? loaded} kind={kind} />;
}
