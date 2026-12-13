import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { catalog, itemPath, subjectName, GRADES, STAGE_GRADES, type CatalogItem, type Grade, type Subject } from '../lib/catalog';
import { useApp } from '../lib/store';
import { models, type PublishedRow } from '../lib/models';
import { TileArt } from '../components/TileArt';
import { Seg, Stars } from '../components/ui';

type Stage = 'all' | '初中' | '高中';
type GradeFilter = 'all' | Grade;

/** 搜索用的文字：标题、一句话模型、知识点、关键词、章节、学科、学段、年级。 */
const haystack = (c: CatalogItem) => [c.title, c.tagline, c.concept, c.chapter, subjectName(c.subject), c.stage, c.grade, ...c.keywords].join(' ').toLowerCase();
/** 空格分开的每个词都要出现（不区分大小写）。 */
const matches = (hay: string, query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean).every((t) => hay.includes(t));

export function Tile({ c }: { c: CatalogItem }) {
  const { stars } = useApp();
  return (
    <Link to={itemPath(c)} className="card tile">
      <TileArt id={c.id} kind={c.kind} />
      <div className="tile-body">
        <div className="tile-meta">
          <span className={`chip ${c.subject}`}>{subjectName(c.subject)} · {c.grade}</span>
          <Stars n={stars[c.id] || 0} />
        </div>
        <h3>{c.title}</h3>
        <p className="muted" style={{ fontSize: 14 }}>{c.tagline}</p>
      </div>
    </Link>
  );
}

/** 学生和小理老师一起建、并选择加入目录的模型。 */
function AiTile({ m }: { m: PublishedRow }) {
  return (
    <Link to={`/model-studio/${m.id}`} className="card tile ai-tile">
      <div className="tile-art ai-art"><span className="hud-chip">AI 共建</span><b>{m.title.split(' · ')[0]}</b></div>
      <div className="tile-body">
        <div className="tile-meta"><span className={`chip ${m.subject}`}>{subjectName(m.subject)} · {m.stage}</span></div>
        <h3>{m.title}</h3>
        <p className="muted" style={{ fontSize: 14 }}>{m.concept.slice(0, 48)}{m.concept.length > 48 ? '…' : ''}</p>
      </div>
    </Link>
  );
}

export default function Catalog({ kind }: { kind: 'lab' | 'model' }) {
  const [subject, setSubject] = useState<'all' | Subject>('all');
  const [stage, setStage] = useState<Stage>('all');
  const [grade, setGrade] = useState<GradeFilter>('all');
  const [query, setQuery] = useState('');
  const [ai, setAi] = useState<PublishedRow[]>([]);
  useEffect(() => { models.published().then((r) => setAi(r.models)).catch(() => {}); }, []);

  // 年级选项跟着学段走：选了初中只给初一、初二、初三
  const gradeOptions: [GradeFilter, string][] = [['all', '全部年级'], ...(stage === 'all' ? GRADES : STAGE_GRADES[stage]).map((g) => [g, g] as [GradeFilter, string])];
  const pickStage = (v: Stage) => {
    setStage(v);
    if (v !== 'all' && grade !== 'all' && !STAGE_GRADES[v].includes(grade)) setGrade('all');
  };
  const q = query.trim();
  const items = useMemo(
    () => catalog.filter((c) => c.kind === kind && (subject === 'all' || c.subject === subject) && (stage === 'all' || c.stage === stage) && (grade === 'all' || c.grade === grade) && (!q || matches(haystack(c), q))),
    [kind, subject, stage, grade, q],
  );
  // AI 共建的模型没有标年级，选了具体年级时先不显示
  const aiItems = ai.filter((m) => m.kind === kind && (subject === 'all' || m.subject === subject) && (stage === 'all' || m.stage === stage) && grade === 'all' && (!q || matches([m.title, m.concept, ...m.keywords].join(' ').toLowerCase(), q)));
  const total = items.length + aiItems.length;
  const filtered = subject !== 'all' || stage !== 'all' || grade !== 'all' || q !== '';
  const reset = () => { setSubject('all'); setStage('all'); setGrade('all'); setQuery(''); };

  return (
    <div className="page">
      <div className="page-head">
        <h1>{kind === 'lab' ? '虚拟实验室' : '解题模型工坊'}</h1>
      </div>
      {kind === 'lab' && !q && (
        <Link to="/studio" className="card lab-door">
          <div>
            <span className="chip physics">自由实验室</span>
            <h3>自己摆器材、调环境、做实验</h3>
            <p className="muted">物理实验室已开放：从器材架把烧杯、酒精灯、温度计放到台面上，室温、湿度、时间、重力、大气压都能调。</p>
          </div>
          <i className="lab-door-art" aria-hidden="true" />
          <span className="btn sun">进入实验室</span>
        </Link>
      )}
      {kind === 'model' && !q && (
        <Link to="/tutor" className="card lab-door">
          <div>
            <span className="chip physics">小理老师</span>
            <h3>不会做的题，直接问小理老师</h3>
            <p className="muted">把题目发过去，小理老师不会直接给答案：先一步步问你、给你看演示画面，最后帮你总结笔记、整理知识点。</p>
          </div>
          <i className="model-door-art" aria-hidden="true" />
          <span className="btn sun">去问小理老师</span>
        </Link>
      )}
      <div className="filters">
        <Seg value={subject} onChange={setSubject} options={[['all', '全部'], ['math', '数学'], ['physics', '物理'], ['chemistry', '化学'], ['biology', '生物']]} />
        <Seg value={stage} onChange={pickStage} options={[['all', '全部学段'], ['初中', '初中'], ['高中', '高中']]} />
        <Seg value={grade} onChange={setGrade} options={gradeOptions} />
        <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜索" style={{ flex: '1 1 260px', minWidth: 220, maxWidth: 440 }}
          placeholder="搜索知识点、关键词，如「浮力」「欧姆定律」" />
      </div>
      <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, fontSize: 14 }}>
        <span>共 {total} 个</span>
        {filtered && <button type="button" className="btn sm ghost" onClick={reset}>清除筛选</button>}
      </div>
      {total === 0 ? (
        <div className="card" style={{ padding: 28, textAlign: 'center' }}>
          <p style={{ margin: 0 }}>没有匹配的内容。换个关键词，或者点「清除筛选」看全部。</p>
        </div>
      ) : (
        <div className="tiles">
          {items.map((c) => <Tile key={c.id} c={c} />)}
          {aiItems.map((m) => <AiTile key={m.id} m={m} />)}
        </div>
      )}
    </div>
  );
}
