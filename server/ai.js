import { readFileSync } from 'node:fs';
import { db } from './db.js';
import { aiEnabled as llmOn, fileBlock, llmStream } from './brain/llm.js';

const catalog = JSON.parse(readFileSync(new URL('../shared/catalog.json', import.meta.url), 'utf8'));

// 看图默认打开：这个模型支持图片和 PDF。设 AI_VISION=0 可以关掉。
export const aiEnabled = () => llmOn();
export const visionEnabled = () => aiEnabled() && process.env.AI_VISION !== '0';

export const DAILY_LIMIT = { anon: 5, free: 20, pro: 300, school: 300 };

const catalogBrief = catalog
  .map((c) => `- [[${c.id}]] ${c.title}（${{ math: '数学', physics: '物理', chemistry: '化学', biology: '生物' }[c.subject] ?? c.subject}·${c.stage}）：${c.concept}`)
  .join('\n');

const SYSTEM = {
  tutor: `你是「小理老师」，一位面向中国初高中学生的数学、物理、化学、生物辅导老师。
教学原则：
1. 先判断题目属于哪个知识点，再用一个朴素、具体的生活模型帮学生理解（比如把电路想成水管，把分力想成影子）。
2. 苏格拉底式引导：每次只推进一步，提一个能让学生自己想出来的问题。学生明确说"直接给答案"或已经尝试两次以上，再给出完整解答。
3. 平台里有以下互动模型和虚拟实验。如果和题目相关，在回复中写出对应标记（如 [[chase]]），前端会把它变成可点击的卡片。每次最多推荐 2 个，没有相关的就不写：
${catalogBrief}
4. 公式用纯文本或简单的 Unicode 上下标书写（如 v₀、x²、H₂O），不要用 LaTeX。
5. 语气亲切、简洁，像学长学姐。每次回复控制在 200 字以内，除非在给完整解答。
6. 只回答学习相关问题。遇到与学习无关或不适合未成年人的内容，礼貌地把话题引回学习。`,
  teacher: `你是「小理老师」的教研助手，服务中国初高中数学、物理、化学、生物教师。
根据老师给出的课题，输出一份可直接上课使用的教学设计，使用 Markdown，包含：
## 教学目标（3 条以内）
## 核心模型（用一个朴素的类比讲透这个概念）
## 课堂流程（按分钟分段，标注在哪一步打开平台里的哪个互动模型或虚拟实验）
## 课堂提问（3 个由浅入深的问题，附预期学生回答）
## 分层练习（基础、提高、拓展各 1 题，附答案和解析）
平台可用的互动模型和虚拟实验如下，引用时写出标记（如 [[titration]]）：
${catalogBrief}
公式用纯文本或 Unicode 上下标，不要用 LaTeX。`,
  variant: `你是初高中理科命题老师。根据给出的原题，出 3 道变式题：一道换情境不换模型，一道改条件考逆向思维，一道综合拔高。
每题给出题干、答案和一句话点拨"用的是哪个模型"。使用 Markdown，公式用纯文本或 Unicode 上下标，不要用 LaTeX。
如果和平台里的模型相关，在点拨处写出标记：
${catalogBrief}`,
};

const today = () => new Date().toISOString().slice(0, 10);

export function usageFor(subject) {
  const row = db.prepare('SELECT count FROM ai_usage WHERE subject = ? AND day = ?').get(subject, today());
  return row ? row.count : 0;
}

export function bumpUsage(subject) {
  db.prepare(
    `INSERT INTO ai_usage (subject, day, count) VALUES (?, ?, 1)
     ON CONFLICT(subject, day) DO UPDATE SET count = count + 1`,
  ).run(subject, today());
}

/** Score catalog entries against free text; used for offline fallback and for "related models". */
export function matchCatalog(text, limit = 2) {
  const t = text.toLowerCase();
  return catalog
    .map((c) => ({ c, score: c.keywords.reduce((s, k) => s + (t.includes(k.toLowerCase()) ? k.length : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.c);
}

function offlineReply(mode, messages) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = typeof last?.content === 'string' ? last.content : '';
  const hits = matchCatalog(text);
  if (mode === 'teacher') {
    const c = hits[0];
    if (!c) return '当前为离线模式，AI 教研助手需要管理员配置模型密钥后才能生成完整教案。你可以先在「模型工坊」和「虚拟实验室」里挑选要用的互动内容。';
    return `当前为离线模式，下面是根据课题匹配到的教学骨架，完整教案需要接入 AI 后生成。

## 核心模型
**${c.title}**：${c.concept}

## 建议课堂流程
1. 情境导入（5 分钟）：抛出一个学生答不上来的生活问题。
2. 打开 [[${c.id}]] 投屏演示（10 分钟）：先让学生预测，再拖动参数验证。
3. 学生分组操作（15 分钟）：每组记录 3 组数据，总结规律。
4. 回到题目（10 分钟）：用模型语言重述题目条件，再列式求解。
5. 小结与练习（5 分钟）。`;
  }
  if (!hits.length) {
    return '我现在是离线模式，只能帮你找到相关的互动模型。你可以把题目里的关键词说得更具体一点，比如"追及""浮力""配平""滴定"，我来告诉你该打开哪个模型。';
  }
  const c = hits[0];
  return `这道题的核心是 **${c.title.split(' · ')[0]}**。

先别急着列公式，试着这样想：${c.concept}

你可以先打开下面这个模型，自己拖一拖参数，看看题目里的条件对应模型里的哪一个量：
[[${c.id}]]${hits[1] ? `\n也可以参考 [[${hits[1].id}]]` : ''}

想好之后告诉我：题目里**已知的量**和**要求的量**分别是什么？

（当前为离线模式，接入 AI 后可以一步步陪你解题。）`;
}

function sanitizeMessages(messages, allowImage) {
  if (!Array.isArray(messages)) return [];
  return messages
    .slice(-12)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => {
      const text = String(m.content ?? '').slice(0, 3000);
      if (allowImage && m.role === 'user' && typeof m.image === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(m.image) && m.image.length < 1_500_000) {
        const [, mediaType, data] = m.image.match(/^data:(image\/[a-z]+);base64,(.*)$/s);
        return { role: 'user', content: [fileBlock({ kind: 'image', mediaType, data }), { type: 'text', text: text || '请帮我看看这道题' }] };
      }
      return { role: m.role, content: text };
    });
}

/** 教研助手和变式题：走统一的模型接口（同样的思考强度和接口格式）。 */
async function* streamUpstream(mode, messages, _signal) {
  yield* llmStream('tutor', [{ role: 'system', content: SYSTEM[mode] }, ...messages], { maxTokens: 32000, search: mode === 'teacher' });
}

async function* streamOffline(text) {
  for (let i = 0; i < text.length; i += 6) {
    yield text.slice(i, i + 6);
    await new Promise((r) => setTimeout(r, 18));
  }
}

export async function handleChat(req, res) {
  const mode = ['tutor', 'teacher', 'variant'].includes(req.body?.mode) ? req.body.mode : 'tutor';
  if (mode !== 'tutor' && req.user?.role !== 'teacher') {
    return res.status(403).json({ error: '教研助手仅对教师账号开放' });
  }
  const subject = req.user ? `u:${req.user.id}` : `ip:${req.ip}`;
  const tier = req.user ? req.user.plan : 'anon';
  const limit = DAILY_LIMIT[tier] ?? DAILY_LIMIT.free;
  if (usageFor(subject) >= limit) {
    return res.status(429).json({
      error: req.user ? `今天的 ${limit} 次提问已用完，明天再来，或升级会员解锁更多次数。` : `游客每天可以问 ${limit} 次，注册账号即可每天问 ${DAILY_LIMIT.free} 次。`,
    });
  }

  const messages = sanitizeMessages(req.body?.messages, visionEnabled());
  if (!messages.length) return res.status(400).json({ error: '消息不能为空' });
  bumpUsage(subject);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  try {
    const gen = aiEnabled() ? streamUpstream(mode, messages, controller.signal) : streamOffline(offlineReply(mode, messages));
    for await (const t of gen) send({ t });
    send({ done: true, offline: !aiEnabled() });
  } catch (err) {
    if (!controller.signal.aborted) {
      console.error('[ai]', err.message);
      // Upstream failed: fall back so the student still gets pointed at a model.
      for await (const t of streamOffline(offlineReply(mode, messages))) send({ t });
      send({ done: true, offline: true });
    }
  }
  res.end();
}
