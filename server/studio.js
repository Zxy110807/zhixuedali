/**
 * 自由实验室 · 小理老师：学生说想做什么实验，就给出一份一步一步的搭建步骤；问问题就回答；想看图表就给图表。
 * 器材清单由前端带来（器材表在浏览器里），这里只负责问模型、把结果整理成前端能直接执行的形状。
 */
import { aiEnabled, llmJson, render } from './brain/llm.js';
import { bumpUsage, usageFor } from './ai.js';

/** 每天最多几轮。 */
const STUDIO_TURNS = { anon: 20, free: 60, pro: 600, school: 600 };
const LABS = ['physics', 'chemistry', 'biology'];
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const STEP = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['put', 'hang', 'wire', 'act', 'reagent', 'env', 'wait'] },
    say: { type: 'string' },
    ref: { type: ['string', 'null'] },
    type: { type: ['string', 'null'] },
    x: { type: ['number', 'null'] },
    z: { type: ['number', 'null'] },
    state: { type: ['object', 'null'], additionalProperties: true },
    on: { type: ['string', 'null'] },
    slot: { type: ['string', 'null'] },
    from: { type: ['array', 'null'], items: { type: 'string' } },
    to: { type: ['array', 'null'], items: { type: 'string' } },
    label: { type: ['string', 'null'] },
    id: { type: ['string', 'null'] },
    ml: { type: ['number', 'null'] },
    patch: { type: ['object', 'null'], additionalProperties: { type: 'number' } },
    seconds: { type: ['number', 'null'] },
  },
  required: ['op', 'say', 'ref', 'type', 'x', 'z', 'state', 'on', 'slot', 'from', 'to', 'label', 'id', 'ml', 'patch', 'seconds'],
  additionalProperties: false,
};

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    plan: {
      type: ['object', 'null'],
      properties: {
        title: { type: 'string' },
        lab: { type: 'string', enum: LABS },
        clear: { type: 'boolean' },
        done: { type: 'string' },
        steps: { type: 'array', items: STEP },
      },
      required: ['title', 'lab', 'clear', 'done', 'steps'],
      additionalProperties: false,
    },
    chart: {
      type: ['object', 'null'],
      properties: {
        kind: { type: 'string', enum: ['line', 'bars'] },
        title: { type: 'string' },
        seconds: { type: 'number' },
        series: { type: 'array', items: { type: 'object', properties: { ref: { type: 'string' }, row: { type: 'string' } }, required: ['ref', 'row'], additionalProperties: false } },
      },
      required: ['kind', 'title', 'seconds', 'series'],
      additionalProperties: false,
    },
  },
  required: ['reply', 'plan', 'chart'],
  additionalProperties: false,
};

export async function handleStudioAsk(req, res) {
  const text = str(req.body?.text, 600);
  if (!text) return res.status(400).json({ error: '说点什么再发送吧' });
  if (!aiEnabled()) return res.json({ reply: '', plan: null, chart: null, offline: true });

  const subject = `s:${req.user ? `u:${req.user.id}` : `ip:${req.ip}`}`;
  const tier = req.user ? req.user.plan : 'anon';
  const max = STUDIO_TURNS[tier] ?? STUDIO_TURNS.free;
  if (usageFor(subject) >= max) {
    return res.status(429).json({ error: req.user ? `今天和小理老师说的 ${max} 轮已经用完，明天再来。` : `游客每天可以和小理老师说 ${max} 轮，注册账号后每天 ${STUDIO_TURNS.free} 轮。` });
  }
  bumpUsage(subject);

  const lab = LABS.includes(req.body?.lab) ? req.body.lab : 'physics';
  const system = render('studio', { lab, catalog: str(req.body?.catalog, 24000) || '（器材清单没传过来）', bench: str(req.body?.bench, 4000) || '（台面是空的）' });
  const history = (Array.isArray(req.body?.history) ? req.body.history : [])
    .slice(-8)
    .map((t) => ({ who: t?.who === 'xiaoli' ? 'xiaoli' : 'user', text: str(t?.text, 600) }))
    .filter((t) => t.text);
  const messages = [{ role: 'system', content: system }];
  for (const t of history) messages.push({ role: t.who === 'xiaoli' ? 'assistant' : 'user', content: t.text });
  messages.push({ role: 'user', content: text });

  try {
    const out = await llmJson('tutor', messages, { schema: SCHEMA, maxTokens: 16000, effort: 'medium', search: false });
    res.json({
      reply: str(out?.reply, 600),
      plan: out?.plan && Array.isArray(out.plan.steps) && out.plan.steps.length ? out.plan : null,
      chart: out?.chart && Array.isArray(out.chart.series) && out.chart.series.length ? out.chart : null,
      offline: false,
    });
  } catch (e) {
    console.error('[studio]', e.message);
    res.status(502).json({ error: '小理老师这会儿没接上话，稍等一下再试' });
  }
}
