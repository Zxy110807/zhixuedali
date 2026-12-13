import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomInt } from 'node:crypto';
import { db } from './db.js';
import {
  hashPassword, verifyPassword, createSession, destroySession, sessionMiddleware,
  requireUser, requireTeacher, setSessionCookie, publicUser, COOKIE,
} from './auth.js';
import { handleChat, aiEnabled, visionEnabled, usageFor, DAILY_LIMIT } from './ai.js';
import { handleStudioAsk } from './studio.js';
import { registerBuddyRoutes } from './brain/routes.js';
import { adoptGuest } from './brain/engine.js';

const catalog = JSON.parse(readFileSync(new URL('../shared/catalog.json', import.meta.url), 'utf8'));
const itemIds = new Set(catalog.map((c) => c.id));

const app = express();
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
app.disable('x-powered-by');
app.use(express.json({ limit: '16mb' })); // 识题可以上传 PDF 和多张图片
app.use(sessionMiddleware);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)');
  next();
});

// Tiny fixed-window rate limiter for auth and lead endpoints.
const hits = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip}`;
    const now = Date.now();
    const e = hits.get(key);
    if (!e || e.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++e.n > max) return res.status(429).json({ error: '操作太频繁，请稍后再试' });
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, 60_000).unref();

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const DEVICE_RE = /^[a-zA-Z0-9-]{16,64}$/;
const deviceOf = (req) => {
  const d = req.headers['x-device-id'];
  return typeof d === 'string' && DEVICE_RE.test(d) ? `d:${d}` : null;
};
/** Learning-buddy data belongs to the signed-in user, otherwise to the anonymous device. */
const ownerOf = (req) => {
  if (req.user) return `u:${req.user.id}`;
  const d = deviceOf(req);
  if (!d) throw Object.assign(new Error('缺少设备标识，请刷新页面重试'), { status: 400 });
  return d;
};
/** After sign-in or sign-up, fold what the guest did on this device into the account. */
const adopt = (req, userId) => { const d = deviceOf(req); if (d) adoptGuest(d, `u:${userId}`); };

const api = express.Router();

api.get('/health', (_req, res) => res.json({ ok: true }));

api.get('/config', (req, res) => {
  const subject = req.user ? `u:${req.user.id}` : `ip:${req.ip}`;
  const tier = req.user ? req.user.plan : 'anon';
  res.json({ ai: aiEnabled(), vision: visionEnabled(), aiUsed: usageFor(subject), aiLimit: DAILY_LIMIT[tier] ?? DAILY_LIMIT.free });
});

// ---------- auth ----------
api.post('/auth/register', rateLimit(10, 3600_000), (req, res) => {
  const username = str(req.body?.username, 32);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const nickname = str(req.body?.nickname, 20) || username;
  const role = req.body?.role === 'teacher' ? 'teacher' : 'student';
  const grade = str(req.body?.grade, 10) || null;
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) return res.status(400).json({ error: '账号需为 3-32 位字母、数字或下划线' });
  if (password.length < 6 || password.length > 72) return res.status(400).json({ error: '密码长度需为 6-72 位' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return res.status(409).json({ error: '这个账号已经被注册了' });
  const { hash, salt } = hashPassword(password);
  const info = db
    .prepare('INSERT INTO users (username, nickname, role, grade, pass_hash, pass_salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(username, nickname, role, grade, hash, salt, Date.now());
  const { token, expires } = createSession(Number(info.lastInsertRowid));
  setSessionCookie(res, token, expires);
  adopt(req, Number(info.lastInsertRowid));
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)) });
});

api.post('/auth/login', rateLimit(20, 900_000), (req, res) => {
  const username = str(req.body?.username, 32);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u || !verifyPassword(password, u.pass_hash, u.pass_salt)) return res.status(401).json({ error: '账号或密码不正确' });
  const { token, expires } = createSession(u.id);
  setSessionCookie(res, token, expires);
  adopt(req, u.id);
  res.json({ user: publicUser(u) });
});

api.post('/auth/logout', (req, res) => {
  destroySession(req.sessionToken);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

api.get('/me', (req, res) => res.json({ user: publicUser(req.user) }));

// ---------- progress ----------
api.get('/progress', requireUser, (req, res) => {
  res.json({ progress: db.prepare('SELECT item_id, stars, attempts, updated_at FROM progress WHERE user_id = ?').all(req.user.id) });
});

api.post('/progress', requireUser, (req, res) => {
  const itemId = str(req.body?.itemId, 40);
  const stars = Math.max(0, Math.min(3, Number(req.body?.stars) | 0));
  if (!itemIds.has(itemId)) return res.status(400).json({ error: '未知内容' });
  db.prepare(
    `INSERT INTO progress (user_id, item_id, stars, attempts, updated_at) VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(user_id, item_id) DO UPDATE SET stars = MAX(stars, excluded.stars), attempts = attempts + 1, updated_at = excluded.updated_at`,
  ).run(req.user.id, itemId, stars, Date.now());
  res.json({ ok: true });
});

api.post('/events', (req, res) => {
  const name = str(req.body?.name, 40);
  const itemId = str(req.body?.itemId, 40) || null;
  if (name) db.prepare('INSERT INTO events (user_id, name, item_id, created_at) VALUES (?, ?, ?, ?)').run(req.user?.id ?? null, name, itemId, Date.now());
  res.json({ ok: true });
});

// ---------- classes ----------
function newClassCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
    if (!db.prepare('SELECT 1 FROM classes WHERE code = ?').get(code)) return code;
  }
}

api.get('/classes', requireUser, (req, res) => {
  if (req.user.role === 'teacher') {
    const rows = db
      .prepare(`SELECT c.*, (SELECT COUNT(*) FROM memberships m WHERE m.class_id = c.id) AS students
                FROM classes c WHERE c.teacher_id = ? ORDER BY c.created_at DESC`)
      .all(req.user.id);
    return res.json({ classes: rows });
  }
  const rows = db
    .prepare(`SELECT c.id, c.name, c.code, u.nickname AS teacher FROM memberships m
              JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = c.teacher_id
              WHERE m.user_id = ? ORDER BY m.joined_at DESC`)
    .all(req.user.id);
  const assignments = db
    .prepare(`SELECT a.*, c.name AS class_name, COALESCE(p.stars, 0) AS stars FROM assignments a
              JOIN memberships m ON m.class_id = a.class_id AND m.user_id = ?
              JOIN classes c ON c.id = a.class_id
              LEFT JOIN progress p ON p.user_id = m.user_id AND p.item_id = a.item_id
              ORDER BY a.created_at DESC LIMIT 50`)
    .all(req.user.id);
  res.json({ classes: rows, assignments });
});

api.post('/classes', requireTeacher, (req, res) => {
  const name = str(req.body?.name, 30);
  if (!name) return res.status(400).json({ error: '请填写班级名称' });
  const count = db.prepare('SELECT COUNT(*) AS n FROM classes WHERE teacher_id = ?').get(req.user.id).n;
  if (count >= 20) return res.status(400).json({ error: '每位老师最多创建 20 个班级' });
  const code = newClassCode();
  const info = db.prepare('INSERT INTO classes (teacher_id, name, code, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, name, code, Date.now());
  res.json({ class: { id: Number(info.lastInsertRowid), name, code, students: 0 } });
});

api.delete('/classes/:id', requireTeacher, (req, res) => {
  const r = db.prepare('DELETE FROM classes WHERE id = ? AND teacher_id = ?').run(Number(req.params.id), req.user.id);
  if (!r.changes) return res.status(404).json({ error: '班级不存在' });
  res.json({ ok: true });
});

api.post('/classes/join', requireUser, rateLimit(30, 3600_000), (req, res) => {
  if (req.user.role !== 'student') return res.status(400).json({ error: '教师账号无需加入班级' });
  const code = str(req.body?.code, 10).toUpperCase();
  const c = db.prepare('SELECT * FROM classes WHERE code = ?').get(code);
  if (!c) return res.status(404).json({ error: '没有找到这个班级码' });
  db.prepare('INSERT OR IGNORE INTO memberships (class_id, user_id, joined_at) VALUES (?, ?, ?)').run(c.id, req.user.id, Date.now());
  res.json({ class: { id: c.id, name: c.name } });
});

function ownClass(req, res) {
  const c = db.prepare('SELECT * FROM classes WHERE id = ? AND teacher_id = ?').get(Number(req.params.id), req.user.id);
  if (!c) res.status(404).json({ error: '班级不存在' });
  return c;
}

api.get('/classes/:id', requireTeacher, (req, res) => {
  const c = ownClass(req, res);
  if (!c) return;
  const students = db
    .prepare(`SELECT u.id, u.nickname, u.username, u.grade FROM memberships m JOIN users u ON u.id = m.user_id
              WHERE m.class_id = ? ORDER BY m.joined_at`)
    .all(c.id);
  const assignments = db.prepare('SELECT * FROM assignments WHERE class_id = ? ORDER BY created_at DESC').all(c.id);
  const progress = db
    .prepare(`SELECT p.user_id, p.item_id, p.stars, p.attempts FROM progress p
              JOIN memberships m ON m.user_id = p.user_id AND m.class_id = ?`)
    .all(c.id);
  res.json({ class: c, students, assignments, progress });
});

api.post('/classes/:id/assignments', requireTeacher, (req, res) => {
  const c = ownClass(req, res);
  if (!c) return;
  const itemId = str(req.body?.itemId, 40);
  if (!itemIds.has(itemId)) return res.status(400).json({ error: '请选择要布置的模型或实验' });
  const note = str(req.body?.note, 200) || null;
  const due = Number(req.body?.dueAt) || null;
  const info = db.prepare('INSERT INTO assignments (class_id, item_id, note, due_at, created_at) VALUES (?, ?, ?, ?, ?)').run(c.id, itemId, note, due, Date.now());
  res.json({ assignment: { id: Number(info.lastInsertRowid), item_id: itemId, note, due_at: due } });
});

api.delete('/classes/:id/assignments/:aid', requireTeacher, (req, res) => {
  const c = ownClass(req, res);
  if (!c) return;
  db.prepare('DELETE FROM assignments WHERE id = ? AND class_id = ?').run(Number(req.params.aid), c.id);
  res.json({ ok: true });
});

// ---------- AI ----------
api.post('/ai/chat', rateLimit(60, 60_000), handleChat);

// ---------- 自由实验室 · 小理老师 ----------
api.post('/studio/ask', rateLimit(30, 60_000), handleStudioAsk);

// ---------- 学习搭子：小问 + 小理老师 ----------
registerBuddyRoutes(api, { requireTeacher, ownerOf });

// ---------- business leads ----------
api.post('/leads', rateLimit(5, 3600_000), (req, res) => {
  const school = str(req.body?.school, 60);
  const contact = str(req.body?.contact, 20);
  const phone = str(req.body?.phone, 20);
  if (!school || !contact) return res.status(400).json({ error: '请填写学校和联系人' });
  if (!/^1\d{10}$/.test(phone)) return res.status(400).json({ error: '请填写 11 位手机号' });
  db.prepare('INSERT INTO leads (school, contact, phone, role, size, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(school, contact, phone, str(req.body?.role, 20), str(req.body?.size, 20), str(req.body?.note, 300), Date.now());
  res.json({ ok: true });
});

// Admin overview, protected by a bearer token from env.
api.get('/admin/overview', (req, res) => {
  const token = process.env.ADMIN_TOKEN;
  if (!token || req.headers.authorization !== `Bearer ${token}`) return res.status(404).end();
  const n = (sql) => db.prepare(sql).get().n;
  res.json({
    users: n('SELECT COUNT(*) AS n FROM users'),
    teachers: n("SELECT COUNT(*) AS n FROM users WHERE role = 'teacher'"),
    classes: n('SELECT COUNT(*) AS n FROM classes'),
    completions: n('SELECT COUNT(*) AS n FROM progress'),
    events7d: db.prepare('SELECT name, COUNT(*) AS n FROM events WHERE created_at > ? GROUP BY name').all(Date.now() - 7 * 86400_000),
    leads: db.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 200').all(),
  });
});

app.use('/api', api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- static SPA ----------
const dist = resolve('dist');
if (existsSync(dist)) {
  app.use(express.static(dist, {
    setHeaders: (res, path) => {
      if (path.includes(`${'assets'}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.status === 400 ? '请求格式不正确' : '服务器开小差了，请稍后再试' });
});

const port = Number(process.env.PORT) || 8787;
const server = app.listen(port, () => console.log(`智学达理 API 已启动: http://localhost:${port}  AI=${aiEnabled() ? 'on' : 'offline'}`));
// 建模要想两三分钟：放宽请求超时（Node 默认 5 分钟）
server.requestTimeout = 600000;
server.headersTimeout = 610000;
server.keepAliveTimeout = 65000;
