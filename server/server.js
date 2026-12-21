'use strict';
/**
 * Saudi VAT Advisor — production-ready, zero-dependency Node server.
 *
 * Serves the static app AND the JSON API from the same origin (no CORS needed).
 * Run:  node server/server.js          (or: npm start)
 *
 * Environment:
 *   PORT          listening port (default 3000; hosts usually inject it)
 *   HOST          bind address (default 0.0.0.0)
 *   VAT_DATA_DIR  persistent folder for db.json (default ./server/data)
 *   TRIAL_DAYS    free trial length in days (default 30)
 *   ADMIN_TOKEN   enables /api/admin/* (codes + stats). Use a long random value.
 *   TRUST_PROXY   1 when running behind a reverse proxy (Render/Railway/Nginx)
 *   NODE_ENV      production enables Secure cookies + HSTS
 *   LOG_REQUESTS  1 to print one access-log line per request
 *
 * Storage: a single JSON file written atomically (tmp + rename). Suitable for a
 * single instance; see docs/ARCHITECTURE.md for the migration path to Postgres.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { PLANS, effectivePlan } = require('./plans');
const views = require('./views');

const VERSION = require('../package.json').version;
const ROOT = path.join(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const DATA_DIR = process.env.VAT_DATA_DIR ? path.resolve(process.env.VAT_DATA_DIR) : path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const TRUST_PROXY = /^(1|true|yes)$/i.test(String(process.env.TRUST_PROXY || ''));
const LOG_REQUESTS = /^(1|true|yes)$/i.test(String(process.env.LOG_REQUESTS || ''));
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '');
const TRIAL_DAYS = Math.min(365, Math.max(1, parseInt(process.env.TRIAL_DAYS || '30', 10) || 30));
const SESSION_DAYS = 30;
const MAX_SESSIONS_PER_USER = 5;
const MAX_BODY = 256 * 1024; // 256 KB is far above any legitimate payload
const TRIAL_MS = TRIAL_DAYS * 24 * 3600 * 1000;

/* ---------------- DB ---------------- */
const emptyDB = () => ({ version: 1, users: [], companies: [], records: [], codes: [], visits: {} });
let db = emptyDB();

function normalizeDB(raw) {
  const out = { ...emptyDB(), ...(raw && typeof raw === 'object' ? raw : {}) };
  out.users = Array.isArray(out.users) ? out.users : [];
  out.companies = Array.isArray(out.companies) ? out.companies : [];
  out.records = Array.isArray(out.records) ? out.records : [];
  out.codes = Array.isArray(out.codes) ? out.codes : [];
  out.visits = (out.visits && typeof out.visits === 'object' && !Array.isArray(out.visits)) ? out.visits : {};
  const now = Date.now();
  out.users.forEach(u => {
    // migrate the old single-session shape to a list (multi-device login)
    if (u.sessionHash && !Array.isArray(u.sessions)) {
      u.sessions = [{ hash: u.sessionHash, expiresAt: u.sessionExpiresAt || 0 }];
    }
    delete u.sessionHash;
    delete u.sessionExpiresAt;
    u.sessions = (Array.isArray(u.sessions) ? u.sessions : [])
      .filter(s => s && typeof s.hash === 'string' && s.expiresAt > now)
      .slice(-MAX_SESSIONS_PER_USER);
  });
  out.companies.forEach(c => { c.members = Array.isArray(c.members) ? c.members : []; });
  return out;
}

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    db = normalizeDB(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (e) {
    console.error('[db] تعذّر قراءة قاعدة البيانات:', e.message);
    db = emptyDB();
  }
}

function saveDB() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  const payload = JSON.stringify(db, null, 2);
  fs.writeFileSync(tmp, payload);
  fs.renameSync(tmp, DB_FILE);
  try { fs.chmodSync(DB_FILE, 0o600); } catch (e) { /* Windows / restricted FS */ }
}

loadDB();

/* ---------------- Visit counters (aggregate page views, no personal data) ----------------
   Counts successful page-route GETs per day (Riyadh date) and path in db.visits.
   Writes are batched (flush ≤ every 15s + on shutdown) so a busy page never
   forces a full DB rewrite per view. Read via GET /api/admin/stats. */
function riyadhToday(d = new Date()) {
  return new Date(d.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}
let visitsDirty = false;
function recordVisit(pathname) {
  const p = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const day = riyadhToday();
  if (!db.visits || typeof db.visits !== 'object') db.visits = {};
  if (!db.visits[day] || typeof db.visits[day] !== 'object') db.visits[day] = {};
  db.visits[day][p] = (db.visits[day][p] || 0) + 1;
  const days = Object.keys(db.visits);
  if (days.length > 400) days.sort().slice(0, days.length - 400).forEach(k => delete db.visits[k]);
  visitsDirty = true;
}
function flushVisits() { if (visitsDirty) { visitsDirty = false; try { saveDB(); } catch (e) { visitsDirty = true; } } }
setInterval(flushVisits, 15000).unref();
function visitStats() {
  flushVisits();
  const byPath = {}; let total = 0;
  const perDay = [];
  for (const [day, paths] of Object.entries(db.visits || {})) {
    let dayTotal = 0;
    for (const [p, n] of Object.entries(paths || {})) { const c = +n || 0; byPath[p] = (byPath[p] || 0) + c; dayTotal += c; }
    total += dayTotal;
    perDay.push({ date: day, total: dayTotal });
  }
  perDay.sort((a, b) => (a.date < b.date ? -1 : 1));
  const today = riyadhToday();
  return {
    visitsTotal: total,
    visitsToday: (db.visits && db.visits[today] ? Object.values(db.visits[today]).reduce((a, n) => a + (+n || 0), 0) : 0),
    visitsByPath: Object.entries(byPath).map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count),
    visitsLast7Days: perDay.slice(-7),
  };
}

/* ---------------- Helpers ---------------- */
const uid = () => crypto.randomBytes(9).toString('hex');
const now = () => Date.now();
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const isEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
const cleanStr = (s, max = 300) => String(s ?? '').trim().slice(0, max);
const digits = (s, max = 30) => String(s ?? '').replace(/\D/g, '').slice(0, max);
const isVatNumber = v => /^3\d{14}$/.test(v);

function hashPassword(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
function verifyPassword(pw, salt, expected) {
  const a = Buffer.from(hashPassword(pw, salt), 'hex');
  const b = Buffer.from(String(expected || ''), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function safeEqual(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function publicUser(u) {
  const plan = effectivePlan(u);
  return {
    id: u.id, name: u.name, email: u.email, role: u.role || 'user',
    plan: u.plan || 'trial', effectivePlan: plan.key, planName: plan.name,
    planExpiresAt: u.planExpiresAt || null, trialEndsAt: u.trialEndsAt || null,
    trialDaysLeft: u.trialEndsAt ? Math.max(0, Math.ceil((u.trialEndsAt - now()) / 86400000)) : 0,
    limits: plan.limits, createdAt: u.createdAt,
  };
}

function monthCount(userId, type) {
  const d = new Date(); const m = d.getMonth(), y = d.getFullYear();
  return db.records.filter(r => {
    if (r.userId !== userId || r.type !== type) return false;
    const c = new Date(r.createdAt);
    return c.getMonth() === m && c.getFullYear() === y;
  }).length;
}
function usage(user) {
  return {
    invoiceAudits: monthCount(user.id, 'invoice'),
    letters: monthCount(user.id, 'letter'),
    returns: monthCount(user.id, 'return'),
  };
}

function companyRole(user, co) {
  if (!user || !co) return null;
  if (co.userId === user.id) return 'owner';
  const m = (co.members || []).find(x => x.userId === user.id);
  return m ? m.role : null;
}
function myCompanies(user) {
  if (!user) return [];
  return db.companies
    .filter(c => c.userId === user.id || (c.members || []).some(m => m.userId === user.id))
    .map(c => ({ ...c, myRole: companyRole(user, c) }));
}
const WRITE_ROLES = ['owner', 'admin', 'accountant'];

/* ---------------- Sessions ---------------- */
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(part => {
    const [k, ...v] = part.trim().split('=');
    if (!k) return;
    try { out[k] = decodeURIComponent(v.join('=')); }
    catch (e) { out[k] = v.join('='); }
  });
  return out;
}
function sessionToken(req) {
  return cookies(req).vat_session || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
}
function sessionUser(req) {
  const token = sessionToken(req);
  if (!token) return null;
  const hashed = sha256(token);
  const t = now();
  for (const u of db.users) {
    const s = (u.sessions || []).find(x => x.hash === hashed);
    if (s && s.expiresAt > t) return u;
  }
  return null;
}
const secureCookieSuffix = () => IS_PROD ? '; Secure' : '';
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `vat_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secureCookieSuffix()}`);
}
function startSession(res, u) {
  const token = crypto.randomBytes(32).toString('hex');
  const t = now();
  u.sessions = (u.sessions || []).filter(s => s.expiresAt > t);
  u.sessions.push({ hash: sha256(token), expiresAt: t + SESSION_DAYS * 86400000 });
  if (u.sessions.length > MAX_SESSIONS_PER_USER) u.sessions = u.sessions.slice(-MAX_SESSIONS_PER_USER);
  saveDB();
  res.setHeader('Set-Cookie', `vat_session=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${secureCookieSuffix()}`);
}
function endSession(req) {
  const token = sessionToken(req);
  if (!token) return;
  const hashed = sha256(token);
  const u = db.users.find(x => (x.sessions || []).some(s => s.hash === hashed));
  if (u) { u.sessions = (u.sessions || []).filter(s => s.hash !== hashed); saveDB(); }
}
function requireAuth(req, res) {
  const u = sessionUser(req);
  if (!u) sendJSON(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
  return u;
}

/* ---------------- Rate limiting ---------------- */
const buckets = new Map();
function rateLimited(bucket, max, windowMs) {
  const t = now();
  const arr = (buckets.get(bucket) || []).filter(x => t - x < windowMs);
  arr.push(t);
  buckets.set(bucket, arr);
  return arr.length > max;
}
function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return req.socket.remoteAddress || 'unknown';
}
setInterval(() => {
  const t = now();
  for (const [key, arr] of buckets) if (!arr.some(x => t - x < 3600000)) buckets.delete(key);
}, 10 * 60 * 1000).unref();

/* ---------------- HTTP plumbing ---------------- */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};
if (IS_PROD) SECURITY_HEADERS['Strict-Transport-Security'] = 'max-age=15552000; includeSubDomains';

function applyHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
}
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        const err = new Error('حجم الطلب كبير جداً');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch (e) {
        const err = new Error('صيغة JSON غير صحيحة');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}
async function parseBody(req, res) {
  try { return await readBody(req); }
  catch (e) { sendJSON(res, e.status || 400, { error: e.message }); return null; }
}
function requireAdmin(req, res) {
  if (!ADMIN_TOKEN) { sendJSON(res, 503, { error: 'لوحة الإدارة غير مفعّلة — عيّن ADMIN_TOKEN في الخادم' }); return false; }
  if (!safeEqual(req.headers['x-admin-token'] || '', ADMIN_TOKEN)) { sendJSON(res, 401, { error: 'رمز الإدارة غير صحيح' }); return false; }
  return true;
}

/* ---------------- API ---------------- */
async function api(req, res, url) {
  const p = url.pathname, m = req.method;

  if (m === 'GET' && (p === '/api/health' || p === '/healthz')) {
    return sendJSON(res, 200, {
      ok: true, service: 'saudi-vat-advisor', version: VERSION,
      uptimeSeconds: Math.round(process.uptime()), time: new Date().toISOString(),
      storage: 'json', users: db.users.length,
    });
  }
  if (p === '/api/plans' && m === 'GET') return sendJSON(res, 200, { plans: Object.values(PLANS), trialDays: TRIAL_DAYS });

  // Every mutating call must be JSON: blocks cross-site form posts (CSRF defence in depth).
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(m)) {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('application/json')) return sendJSON(res, 415, { error: 'نوع المحتوى يجب أن يكون application/json' });
  }

  /* ---- Auth ---- */
  if (p === '/api/auth/register' && m === 'POST') {
    const ip = clientIp(req);
    if (rateLimited('reg:' + ip, 10, 3600000)) return sendJSON(res, 429, { error: 'تم إنشاء حسابات كثيرة من هذا العنوان — حاول بعد قليل' });
    if (rateLimited('auth:' + ip, 20, 60000)) return sendJSON(res, 429, { error: 'محاولات كثيرة — انتظر دقيقة ثم حاول مجدداً' });
    const b = await parseBody(req, res);
    if (!b) return;
    const name = cleanStr(b.name, 120);
    const email = cleanStr(b.email, 160).toLowerCase();
    const pw = String(b.password || '');
    if (!name) return sendJSON(res, 400, { error: 'أدخل الاسم الكامل' });
    if (!isEmail(email)) return sendJSON(res, 400, { error: 'البريد الإلكتروني غير صحيح' });
    if (pw.length < 8) return sendJSON(res, 400, { error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' });
    if (pw.length > 200) return sendJSON(res, 400, { error: 'كلمة المرور طويلة جداً' });
    if (db.users.some(u => u.email === email)) return sendJSON(res, 409, { error: 'هذا البريد مسجل مسبقاً — سجل الدخول بدلاً من ذلك' });
    const salt = crypto.randomBytes(16).toString('hex');
    const user = {
      id: uid(), name, email, salt, passwordHash: hashPassword(pw, salt), role: 'user',
      plan: 'trial', trialEndsAt: now() + TRIAL_MS, planExpiresAt: null, sessions: [], createdAt: now(),
    };
    db.users.push(user);
    // link any pending team invitations sent to this e-mail
    db.companies.forEach(c => (c.members || []).forEach(m => { if (m.email === email && !m.userId) m.userId = user.id; }));
    const coName = cleanStr(b.companyName, 160);
    if (coName) {
      db.companies.push({
        id: uid(), userId: user.id, name: coName, vat: digits(b.companyVat, 15), cr: '',
        annualSupplies: 0, activity: 'general', basis: 'accrual', periodType: 'quarterly',
        members: [], createdAt: now(),
      });
    }
    saveDB();
    startSession(res, user);
    return sendJSON(res, 201, { user: publicUser(user), usage: usage(user), companies: myCompanies(user) });
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const ip = clientIp(req);
    if (rateLimited('auth:' + ip, 20, 60000)) return sendJSON(res, 429, { error: 'محاولات كثيرة — انتظر دقيقة ثم حاول مجدداً' });
    const b = await parseBody(req, res);
    if (!b) return;
    const email = cleanStr(b.email, 160).toLowerCase();
    const pw = String(b.password || '');
    const u = db.users.find(x => x.email === email);
    if (!u || !verifyPassword(pw, u.salt, u.passwordHash)) return sendJSON(res, 401, { error: 'البريد أو كلمة المرور غير صحيحة' });
    startSession(res, u);
    return sendJSON(res, 200, { user: publicUser(u), usage: usage(u), companies: myCompanies(u) });
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    endSession(req);
    clearSessionCookie(res);
    return sendJSON(res, 200, { ok: true });
  }

  if (p === '/api/auth/me' && m === 'GET') {
    const u = sessionUser(req);
    if (!u) return sendJSON(res, 200, { user: null }); // guest probe: avoid noisy 401 in the console
    return sendJSON(res, 200, {
      user: publicUser(u), usage: usage(u), companies: myCompanies(u),
      records: db.records.filter(r => r.userId === u.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    });
  }

  /* ---- Account (password, export, delete) ---- */
  if (p === '/api/account/password' && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    if (rateLimited('pw:' + u.id, 10, 3600000)) return sendJSON(res, 429, { error: 'محاولات كثيرة — حاول لاحقاً' });
    const b = await parseBody(req, res);
    if (!b) return;
    if (!verifyPassword(String(b.currentPassword || ''), u.salt, u.passwordHash)) {
      return sendJSON(res, 403, { error: 'كلمة المرور الحالية غير صحيحة' });
    }
    const next = String(b.newPassword || '');
    if (next.length < 8) return sendJSON(res, 400, { error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل' });
    if (next.length > 200) return sendJSON(res, 400, { error: 'كلمة المرور طويلة جداً' });
    u.salt = crypto.randomBytes(16).toString('hex');
    u.passwordHash = hashPassword(next, u.salt);
    const currentHash = sha256(sessionToken(req) || '');
    u.sessions = (u.sessions || []).filter(s => s.hash === currentHash); // keep this device, sign out the rest
    saveDB();
    return sendJSON(res, 200, { ok: true, message: 'تم تغيير كلمة المرور — تم إنهاء الجلسات الأخرى' });
  }

  if (p === '/api/account/export' && m === 'GET') {
    const u = requireAuth(req, res); if (!u) return;
    return sendJSON(res, 200, {
      exportedAt: new Date().toISOString(),
      user: publicUser(u),
      companies: myCompanies(u),
      records: db.records.filter(r => r.userId === u.id),
    });
  }

  if (p === '/api/account' && m === 'DELETE') {
    const u = requireAuth(req, res); if (!u) return;
    const b = await parseBody(req, res);
    if (!b) return;
    if (!verifyPassword(String(b.password || ''), u.salt, u.passwordHash)) {
      return sendJSON(res, 403, { error: 'أدخل كلمة المرور الحالية لتأكيد الحذف' });
    }
    const ownedIds = db.companies.filter(c => c.userId === u.id).map(c => c.id);
    db.records = db.records.filter(r => r.userId !== u.id);
    db.companies = db.companies.filter(c => c.userId !== u.id);
    db.companies.forEach(c => { c.members = (c.members || []).filter(x => x.userId !== u.id); });
    db.users = db.users.filter(x => x.id !== u.id);
    saveDB();
    clearSessionCookie(res);
    return sendJSON(res, 200, { ok: true, deletedCompanies: ownedIds.length });
  }

  /* ---- Companies (owned = plan-limited, member access = role-based) ---- */
  if (p === '/api/companies' && m === 'GET') {
    const u = requireAuth(req, res); if (!u) return;
    return sendJSON(res, 200, { companies: myCompanies(u) });
  }
  if (p === '/api/companies' && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    const b = await parseBody(req, res);
    if (!b) return;
    const name = cleanStr(b.name, 160);
    if (!name) return sendJSON(res, 400, { error: 'أدخل اسم المنشأة' });
    const vat = digits(b.vat, 15);
    if (vat && !isVatNumber(vat)) return sendJSON(res, 400, { error: 'الرقم الضريبي يجب أن يكون 15 رقماً يبدأ بالرقم 3' });
    const accessible = db.companies.filter(c => companyRole(u, c));
    // Match by id, then VAT, then the owner's not-yet-numbered company of the
    // same name (the auto-created company from registration gets its VAT here).
    const existing = accessible.find(c => c.id === b.id)
      || (vat ? accessible.find(c => c.vat === vat) : null)
      || accessible.find(c => c.userId === u.id && !c.vat && c.name === name);
    if (existing && !WRITE_ROLES.includes(companyRole(u, existing))) {
      return sendJSON(res, 403, { error: 'دورك الحالي للاطلاع فقط (مشاهد) — لا يمكنك تعديل بيانات الشركة', code: 'READ_ONLY' });
    }
    const ownedCount = db.companies.filter(c => c.userId === u.id).length;
    if (!existing && ownedCount >= effectivePlan(u).limits.companies) {
      return sendJSON(res, 403, {
        error: `وصلت لحد الشركات في باقتك (${effectivePlan(u).name}: ${effectivePlan(u).limits.companies} شركة) — رقِّ باقتك لإضافة شركات أكثر`,
        code: 'PLAN_LIMIT',
      });
    }
    const co = existing || { id: uid(), userId: u.id, members: [], createdAt: now() };
    Object.assign(co, {
      name, vat, cr: cleanStr(b.cr, 30),
      annualSupplies: Math.max(0, +b.annualSupplies || 0),
      activity: ['general', 'mixed', 'exempt', 'zero', 'realestate'].includes(b.activity) ? b.activity : 'general',
      basis: b.basis === 'cash' ? 'cash' : 'accrual',
      periodType: b.periodType === 'monthly' ? 'monthly' : 'quarterly',
      updatedAt: now(),
    });
    if (!existing) db.companies.push(co);
    saveDB();
    return sendJSON(res, 201, { company: co, companies: myCompanies(u) });
  }

  /* ---- Team members & roles ---- */
  const memMatch = p.match(/^\/api\/companies\/([\w-]+)\/members$/);
  if (memMatch && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    const co = db.companies.find(c => c.id === memMatch[1]);
    if (!co) return sendJSON(res, 404, { error: 'الشركة غير موجودة' });
    const myRole = companyRole(u, co);
    if (myRole !== 'owner' && myRole !== 'admin') return sendJSON(res, 403, { error: 'إدارة الفريق للمالك أو المشرف فقط' });
    const b = await parseBody(req, res);
    if (!b) return;
    const email = cleanStr(b.email, 160).toLowerCase();
    const role = ['admin', 'accountant', 'viewer'].includes(b.role) ? b.role : 'viewer';
    if (!isEmail(email)) return sendJSON(res, 400, { error: 'بريد العضو غير صحيح' });
    if (email === u.email || email === (db.users.find(x => x.id === co.userId) || {}).email) {
      return sendJSON(res, 400, { error: 'هذا البريد مالك الشركة بالفعل' });
    }
    const target = db.users.find(x => x.email === email);
    co.members = co.members || [];
    const ex = co.members.find(x => x.email === email);
    if (ex) { ex.role = role; ex.userId = target ? target.id : ex.userId; }
    else co.members.push({ email, role, userId: target ? target.id : null, invitedAt: now() });
    saveDB();
    return sendJSON(res, 200, {
      companies: myCompanies(u),
      message: target ? 'تمت إضافة العضو بنجاح' : 'تم إرسال الدعوة — سيصل العضو تلقائياً عند تسجيله بهذا البريد',
    });
  }
  const memDelMatch = p.match(/^\/api\/companies\/([\w-]+)\/members\/([^/]+)$/);
  if (memDelMatch && m === 'DELETE') {
    const u = requireAuth(req, res); if (!u) return;
    const co = db.companies.find(c => c.id === memDelMatch[1]);
    if (!co) return sendJSON(res, 404, { error: 'الشركة غير موجودة' });
    const myRole = companyRole(u, co);
    if (myRole !== 'owner' && myRole !== 'admin') return sendJSON(res, 403, { error: 'إدارة الفريق للمالك أو المشرف فقط' });
    let key = '';
    try { key = decodeURIComponent(memDelMatch[2]); } catch (e) { return sendJSON(res, 400, { error: 'معرّف العضو غير صحيح' }); }
    co.members = (co.members || []).filter(x => x.userId !== key && x.email !== key);
    saveDB();
    return sendJSON(res, 200, { companies: myCompanies(u) });
  }

  const coMatch = p.match(/^\/api\/companies\/([\w-]+)$/);
  if (coMatch && m === 'DELETE') {
    const u = requireAuth(req, res); if (!u) return;
    const co = db.companies.find(c => c.id === coMatch[1]);
    if (!co) return sendJSON(res, 404, { error: 'الشركة غير موجودة' });
    if (co.userId !== u.id) return sendJSON(res, 403, { error: 'حذف الشركة من صلاحيات المالك فقط' });
    db.companies = db.companies.filter(c => c.id !== co.id);
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  /* ---- Records (returns / invoice audits / letters / docs / expenses) ---- */
  if (p === '/api/records' && m === 'GET') {
    const u = requireAuth(req, res); if (!u) return;
    return sendJSON(res, 200, {
      records: db.records.filter(r => r.userId === u.id).sort((a, b) => b.createdAt - a.createdAt),
      usage: usage(u),
    });
  }
  if (p === '/api/records' && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    const b = await parseBody(req, res);
    if (!b) return;
    const type = b.type;
    if (!['return', 'invoice', 'letter', 'expense', 'doc'].includes(type)) return sendJSON(res, 400, { error: 'نوع سجل غير صالح' });
    const payload = b.payload && typeof b.payload === 'object' && !Array.isArray(b.payload) ? b.payload : {};
    if (JSON.stringify(payload).length > 64 * 1024) return sendJSON(res, 413, { error: 'بيانات السجل كبيرة جداً' });
    if (payload.companyId) {
      const co = db.companies.find(c => c.id === payload.companyId);
      if (co && !WRITE_ROLES.includes(companyRole(u, co))) {
        return sendJSON(res, 403, { error: 'دورك للاطلاع فقط — لا يمكنك حفظ سجلات على هذه الشركة', code: 'READ_ONLY' });
      }
    }
    const limKey = { invoice: 'invoiceAuditsPerMonth', letter: 'lettersPerMonth', return: 'returnsPerMonth' }[type];
    const lim = limKey ? effectivePlan(u).limits[limKey] : Infinity;
    if (monthCount(u.id, type) >= lim) {
      return sendJSON(res, 403, {
        error: `تجاوزت حد هذا الشهر في باقتك (${effectivePlan(u).name}) — رقِّ باقتك للاستمرار`,
        code: 'PLAN_LIMIT', limits: effectivePlan(u).limits,
      });
    }
    const rec = {
      id: uid(), userId: u.id, type,
      title: cleanStr(b.title, 200) || { return: 'إقرار ضريبي', invoice: 'تدقيق فاتورة', letter: 'خطاب ZATCA', expense: 'مصروف', doc: 'مستند' }[type],
      payload, createdAt: now(),
    };
    db.records.push(rec);
    saveDB();
    return sendJSON(res, 201, { record: rec, usage: usage(u) });
  }
  const recMatch = p.match(/^\/api\/records\/([\w-]+)$/);
  if (recMatch && m === 'DELETE') {
    const u = requireAuth(req, res); if (!u) return;
    db.records = db.records.filter(r => !(r.id === recMatch[1] && r.userId === u.id));
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  /* ---- Billing: future gateway + activation codes today ---- */
  if (p === '/api/billing/checkout' && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    const b = await parseBody(req, res);
    if (!b) return;
    if (!PLANS[b.plan] || b.plan === 'free' || b.plan === 'trial') return sendJSON(res, 400, { error: 'باقة غير صالحة للشراء' });
    // TODO(future): create a checkout session with Moyasar / Stripe / HyperPay
    // and activate the plan only from a verified webhook.
    return sendJSON(res, 503, {
      error: 'بوابة الدفع ستُفعَّل قريباً. مؤقتاً يمكنك التفعيل عبر كود تفعيل من الإدارة، أو الاستمرار على الفترة المجانية.',
      code: 'PAYMENT_NOT_CONFIGURED', plan: b.plan,
    });
  }
  if (p === '/api/billing/redeem' && m === 'POST') {
    const u = requireAuth(req, res); if (!u) return;
    if (rateLimited('redeem:' + u.id, 10, 3600000)) return sendJSON(res, 429, { error: 'محاولات كثيرة لتفعيل الأكواد — حاول لاحقاً' });
    const b = await parseBody(req, res);
    if (!b) return;
    const code = cleanStr(b.code, 64).toUpperCase();
    const rec = (db.codes || []).find(c => c.hash === sha256(code) && !c.usedBy);
    if (!rec) return sendJSON(res, 400, { error: 'كود التفعيل غير صحيح أو مستخدم مسبقاً' });
    rec.usedBy = u.id; rec.usedAt = now();
    u.plan = rec.plan;
    u.planExpiresAt = Math.max(now(), u.planExpiresAt || 0) + (rec.months || 1) * 30 * 86400000;
    saveDB();
    return sendJSON(res, 200, { user: publicUser(u), message: `تم تفعيل باقة ${PLANS[rec.plan].name}` });
  }
  if (p === '/api/admin/codes' && m === 'POST') {
    if (!requireAdmin(req, res)) return;
    const b = await parseBody(req, res);
    if (!b) return;
    if (!PLANS[b.plan] || b.plan === 'free' || b.plan === 'trial') return sendJSON(res, 400, { error: 'الباقة يجب أن تكون pro أو business' });
    const count = Math.min(100, Math.max(1, +b.count || 1));
    const months = Math.min(36, Math.max(1, +b.months || 12));
    const codes = [];
    for (let i = 0; i < count; i++) {
      const raw = 'VAT-' + crypto.randomBytes(8).toString('hex').toUpperCase();
      db.codes.push({ hash: sha256(raw), plan: b.plan, months, createdAt: now(), usedBy: null });
      codes.push(raw);
    }
    saveDB();
    return sendJSON(res, 201, { codes, plan: b.plan, months });
  }
  if (p === '/api/admin/stats' && m === 'GET') {
    if (!requireAdmin(req, res)) return;
    let dbBytes = 0;
    try { dbBytes = fs.statSync(DB_FILE).size; } catch (e) {}
    return sendJSON(res, 200, {
      users: db.users.length, companies: db.companies.length, records: db.records.length,
      codes: db.codes.length, codesUsed: db.codes.filter(c => c.usedBy).length,
      dbBytes, uptimeSeconds: Math.round(process.uptime()), version: VERSION,
      ...visitStats(),
      plans: db.users.reduce((acc, u) => { const k = effectivePlan(u).key; acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
    });
  }

  return sendJSON(res, 404, { error: 'المسار غير موجود' });
}

/* ---------------- Static files ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};
const TEXTUAL = new Set(['.html', '.css', '.js', '.mjs', '.webmanifest', '.json', '.svg', '.txt', '.map']);
/* Root static allowlist — HTML pages render via views.js (/index.html redirects to /). */
const ROOT_FILES = new Set(['/manifest.webmanifest', '/robots.txt', '/favicon.svg', '/favicon.ico']);
const gzipCache = new Map(); // path -> { key, buf }

function resolvePublicFile(pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { return null; }
  if (rel.includes('\0')) return null;
  const isAsset = rel.startsWith('/assets/');
  if (!isAsset && !ROOT_FILES.has(rel)) return null;
  const abs = path.resolve(ROOT, '.' + rel);
  const allowedRoot = isAsset ? ASSETS_DIR + path.sep : null;
  if (isAsset && !abs.startsWith(allowedRoot)) return null;
  if (!isAsset && !ROOT_FILES.has(rel)) return null;
  return abs;
}

function serveStatic(req, res, url) {
  const file = resolvePublicFile(url.pathname);
  if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('غير موجود'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('غير موجود'); }
    const ext = path.extname(file).toLowerCase();
    const etag = `"${st.size.toString(16)}-${Math.round(st.mtimeMs).toString(16)}"`;
    const isHtml = ext === '.html';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'ETag': etag,
      'Last-Modified': st.mtime.toUTCString(),
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600, must-revalidate',
      'Vary': 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const send = data => {
      headers['Content-Length'] = data.length;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      res.end(data);
    };
    const wantsGzip = TEXTUAL.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (!wantsGzip || st.size < 1024) return fs.readFile(file, (e2, data) => (e2 ? serveStatic404(res) : send(data)));
    const key = etag;
    const cached = gzipCache.get(file);
    if (cached && cached.key === key) { headers['Content-Encoding'] = 'gzip'; return send(cached.buf); }
    fs.readFile(file, (e2, data) => {
      if (e2) return serveStatic404(res);
      zlib.gzip(data, { level: 6 }, (e3, buf) => {
        if (e3) return send(data);
        if (gzipCache.size > 60) gzipCache.clear();
        gzipCache.set(file, { key, buf });
        headers['Content-Encoding'] = 'gzip';
        send(buf);
      });
    });
  });
}
function serveStatic404(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('غير موجود');
}

/* ---------------- Request handler ---------------- */
const server = http.createServer(async (req, res) => {
  applyHeaders(res);
  const started = now();
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('طلب غير صحيح');
  }
  try {
    if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') await api(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') {
      // Page routes (/ · /pricing · /login · /register · /app/<panel>) come from
      // server/views.js; remaining root files and /assets/* are served statically.
      const handled = views.route(req, res, url, { hasSession: !!sessionUser(req) });
      if (handled && req.method === 'GET' && (res.statusCode === 200 || res.statusCode === 304)) recordVisit(url.pathname);
      if (!handled) {
        if (url.pathname.startsWith('/assets/') || ROOT_FILES.has(url.pathname)) serveStatic(req, res, url);
        else views.notFound(req, res);
      }
    } else { res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'GET, HEAD' }); res.end('Method not allowed'); }
  } catch (e) {
    const status = e && e.status ? e.status : 500;
    if (status >= 500) console.error('[api]', req.method, url.pathname, e);
    if (!res.headersSent) sendJSON(res, status, { error: status >= 500 ? 'خطأ داخلي في الخادم' : (e.message || 'طلب غير صحيح') });
    else res.end();
  } finally {
    if (LOG_REQUESTS) {
      console.log(`${new Date().toISOString()} ${clientIp(req)} ${req.method} ${url.pathname} ${res.statusCode} ${now() - started}ms`);
    }
  }
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

server.listen(PORT, HOST, () => {
  console.log(`Saudi VAT Advisor v${VERSION} — http://localhost:${PORT} (trial ${TRIAL_DAYS} days)`);
  console.log(`Storage: ${DB_FILE}`);
  if (IS_PROD) {
    if (!ADMIN_TOKEN) console.warn('[warn] NODE_ENV=production without ADMIN_TOKEN — admin/codes endpoints stay disabled.');
    else if (ADMIN_TOKEN.length < 24) console.warn('[warn] ADMIN_TOKEN is short; use at least 24 random characters.');
    if (!TRUST_PROXY) console.warn('[warn] TRUST_PROXY is off — client IPs will be your proxy address (rate limits shared). Set TRUST_PROXY=1 behind a proxy.');
  }
  /* Auto-open the browser for local runs (never in production containers/tests).
     VAT_OPEN_BROWSER=1 forces it on, =0 forces it off; VAT_OPEN_PATH picks the page (default /). */
  const openPath = process.env.VAT_OPEN_PATH || '/';
  const wantOpen = process.env.VAT_OPEN_BROWSER === '1'
    || (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && process.env.VAT_OPEN_BROWSER !== '0');
  if (wantOpen) {
    try {
      const url = `http://localhost:${PORT}${openPath.startsWith('/') ? openPath : '/' + openPath}`;
      const { exec } = require('child_process');
      const cmd = process.platform === 'win32' ? `start "" "${url}"`
        : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      exec(cmd, () => {});
      console.log(`Opened browser: ${url}`);
    } catch (e) { /* headless / no browser — ignore */ }
  }
});

/* Graceful shutdown for containers / PaaS */
let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`[${signal}] shutting down…`);
  server.close(() => { try { saveDB(); } catch (e) {} process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', err => console.error('[unhandledRejection]', err));

module.exports = { server, db };
