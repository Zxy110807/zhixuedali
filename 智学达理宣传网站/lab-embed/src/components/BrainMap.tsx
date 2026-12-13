import { useMemo } from 'react';
import type { BeliefView, StudyData } from '../lib/buddy';

const STATE_LABEL = { right: '记住了', wrong: '想错了', vague: '模糊', none: '还不知道' } as const;

/**
 * 小问的大脑图谱。每个圆点是这一课的一条关系：
 * 灰色空心 = 还没教过；绿色 = 记住了；红色 = 想错了；黄色虚线 = 模糊；变暗 = 快忘了。
 * 刚变化的点会闪一下，这样学生能看到"我刚才那句话改变了什么"。
 */
export function BrainMap({ study, brain, changed }: { study: StudyData; brain: BeliefView[]; changed: Set<string> }) {
  const byEdge = useMemo(() => new Map(brain.map((b) => [b.edge, b])), [brain]);
  const W = 300, H = 230;
  // 把关系点排成一圈，中间放大脑。核心关系在外圈，次要关系在内圈。
  const pts = useMemo(() => {
    const core = study.edges.filter((e) => e.level === 'core');
    const minor = study.edges.filter((e) => e.level !== 'core');
    const ring = (list: typeof core, r: number, offset: number) =>
      list.map((e, i) => {
        const a = offset + (i / Math.max(list.length, 1)) * Math.PI * 2;
        return { id: e.id, x: W / 2 + Math.cos(a) * r * 1.22, y: H / 2 + Math.sin(a) * r };
      });
    return [...ring(core, 88, -Math.PI / 2), ...ring(minor, 46, -Math.PI / 2 + 0.6)];
  }, [study.edges]);

  return (
    <div className="brainmap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="小问的大脑：每个圆点是一条知识">
        <path
          d="M150 34 C106 22 54 38 46 82 C28 94 32 130 52 140 C48 176 90 204 128 192 C140 206 164 206 176 192 C214 204 256 176 250 140 C272 128 270 94 252 84 C246 40 196 22 150 34 Z"
          fill="#FFF1DE" stroke="#15141A" strokeWidth="3" strokeLinejoin="round"
        />
        <path d="M150 34 C142 70 160 90 150 120 C142 150 158 170 148 194" fill="none" stroke="#15141A" strokeWidth="2" strokeDasharray="3 5" opacity="0.4" />
        {pts.map((p) => {
          const b = byEdge.get(p.id);
          const state = b ? b.state : 'none';
          const fill = state === 'right' ? '#17A673' : state === 'wrong' ? '#E2392B' : state === 'vague' ? '#FFD43B' : '#fff';
          return (
            <g key={p.id} className={`bm-dot ${state} ${b?.fading ? 'fading' : ''} ${changed.has(p.id) ? 'pulse' : ''}`}>
              <circle cx={p.x} cy={p.y} r="13" fill={fill} stroke="#15141A" strokeWidth="2.5" strokeDasharray={state === 'vague' || !b ? '4 3' : undefined} opacity={b?.fading ? 0.35 : 1} />
              <text x={p.x} y={p.y + 4.5} textAnchor="middle" fontSize="12" fontWeight="900" fill={state === 'right' || state === 'wrong' ? '#fff' : '#15141A'} opacity={b?.fading ? 0.5 : 1}>
                {p.id.replace('e', '')}
              </text>
              <title>{`${p.id.toUpperCase()}：${STATE_LABEL[state]}${b?.fading ? '（快忘了）' : ''}${b ? ` · ${b.label}` : ''}`}</title>
            </g>
          );
        })}
      </svg>
      <ul className="bm-legend">
        <li><i className="right" />记住了</li>
        <li><i className="wrong" />想错了</li>
        <li><i className="vague" />模糊</li>
        <li><i className="none" />还没教过</li>
      </ul>
    </div>
  );
}
