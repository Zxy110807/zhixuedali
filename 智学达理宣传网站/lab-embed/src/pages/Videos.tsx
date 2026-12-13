import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { VIDEOS, type VideoItem } from '../data/videos';
import { byId, itemPath } from '../lib/catalog';
import { sfx } from '../lib/sound';

/** 视频文件还没放上来时，退回到一句说明，不留一块黑屏。 */
function Player({ v }: { v: VideoItem }) {
  const [missing, setMissing] = useState(false);
  useEffect(() => { setMissing(false); }, [v.id]);

  if (missing) {
    return (
      <div className="vid-fallback">
        <b>这段视频还没放上来</b>
        <p>先看下面的讲解，再点「自己动手试试」把实验做一遍。</p>
      </div>
    );
  }
  return (
    <video
      key={v.id}
      className="vid-player"
      src={`${import.meta.env.BASE_URL}videos/${v.file}`}
      controls
      preload="metadata"
      playsInline
      aria-label={`${v.title}（${v.scientist}）`}
      onError={() => setMissing(true)}
    />
  );
}

export default function Videos() {
  const [id, setId] = useState(VIDEOS[0].id);
  const v = VIDEOS.find((x) => x.id === id) ?? VIDEOS[0];
  const n = VIDEOS.indexOf(v) + 1;

  return (
    <div className="page">
      <div className="page-head">
        <h1>教学视频</h1>
        <span className="muted">看实验是怎么做出来的，也认识一下做实验的人</span>
      </div>

      <div className="vid-tabs" role="tablist" aria-label="视频列表">
        {VIDEOS.map((x, i) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={x.id === v.id}
            className={`card vid-tab ${x.id === v.id ? 'on' : ''}`}
            onClick={() => { sfx.tap(); setId(x.id); }}
          >
            <span className="num vid-tab-n">第 {i + 1} 集</span>
            <b>{x.title}</b>
            <span className="muted">{x.scientist}</span>
          </button>
        ))}
      </div>

      <article className="card vid-detail">
        <div className="vid-top">
          <Player v={v} />
          <div className="vid-intro">
            <div className="vid-chips">
              <span className="chip sun">第 {n} 集</span>
              <span className="chip">AI 生成</span>
              <span className="chip">{v.era}</span>
            </div>
            <h2>{v.title}</h2>
            <p className="vid-who">{v.scientist}</p>
            <p className="muted">视频里演示的实验：{v.experiment}</p>
            <div className="vid-links">
              {v.related.map((r) => {
                const c = byId[r.id];
                if (!c) return null;
                return <Link key={`${r.kind}-${r.id}`} to={itemPath(c)} className="btn sm sky">自己动手试试：{c.title}</Link>;
              })}
            </div>
          </div>
        </div>

        <div className="vid-cols">
          <section className="vid-block">
            <h3>视频里讲了什么</h3>
            <ol className="vid-beats">{v.beats.map((b, i) => <li key={i}>{b}</li>)}</ol>
          </section>
          <section className="vid-block">
            <h3>科学家的故事</h3>
            {v.bio.map((b, i) => <p key={i}>{b}</p>)}
          </section>
        </div>

        <div className="vid-cols">
          <section className="vid-block">
            <h3>值得学的精神品质</h3>
            <div className="vid-chips">{v.virtues.map((x) => <span key={x} className="chip mint">{x}</span>)}</div>
          </section>
          <section className="vid-block">
            <h3>这一段涉及的知识点</h3>
            <div className="vid-chips">{v.points.map((x) => <span key={x} className="chip">{x}</span>)}</div>
          </section>
        </div>
      </article>
    </div>
  );
}
