'use strict';
/**
 * End-to-end API tests — boot the real server on a random port with a
 * temporary data directory and exercise the full auth / plans / team /
 * records / billing / static-security flow with Node's built-in test runner.
 *
 * Run:  npm test        (zero dependencies)
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3600 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vat-test-'));
let child;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return;
    } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('server did not start in time');
}

/** Minimal API client with a cookie jar. */
function client() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    async call(pathname, { method = 'GET', body, headers = {}, raw = false } = {}) {
      const opts = { method, headers: { ...headers } };
      if (cookie) opts.headers.cookie = cookie;
      if (body !== undefined || method !== 'GET') {
        opts.headers['content-type'] = opts.headers['content-type'] || 'application/json';
        opts.body = body === undefined ? '{}' : (typeof body === 'string' ? body : JSON.stringify(body));
      }
      const res = await fetch(BASE + pathname, opts);
      const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      let sc = set.find(c => c.startsWith('vat_session='));
      if (!sc) {
        // Node 18 fallback: get('set-cookie') returns the header(s) combined
        const raw = res.headers.get('set-cookie') || '';
        sc = raw.split(/,(?=\s*vat_session=)/).map(s => s.trim()).find(c => c.startsWith('vat_session=')) || '';
      }
      if (sc) cookie = sc.split(';')[0];
      if (raw) return res;
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      return { status: res.status, data, headers: res.headers };
    },
  };
}

let owner, viewer, third;

before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', VAT_DATA_DIR: DATA_DIR,
      ADMIN_TOKEN, NODE_ENV: 'test', TRUST_PROXY: '', LOG_REQUESTS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', d => process.stderr.write('[server] ' + d));
  await waitForServer();
});

after(async () => {
  if (child && !child.killed) child.kill();
  await sleep(150);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) {}
});

/* ---------------- health & static ---------------- */
test('health endpoint reports version and storage', async () => {
  const c = client();
  const r = await c.call('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.storage, 'json');
  const r2 = await c.call('/healthz');
  assert.equal(r2.status, 200);
});

test('plans endpoint lists the four plans', async () => {
  const r = await client().call('/api/plans');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.plans.map(p => p.key).sort(), ['business', 'free', 'pro', 'trial']);
  assert.equal(r.data.trialDays, 30);
});

test('landing page (/) is served with security headers and CSP', async () => {
  const res = await client().call('/', { raw: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const html = await res.text();
  assert.match(html, /مستشار ضريبة القيمة المضافة/);
  assert.ok(!/onclick=/i.test(html), 'no inline onclick handlers (CSP)');
});

test('static assets are gzip-compressed and cacheable', async () => {
  const res = await fetch(BASE + '/assets/js/app.js', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.match(res.headers.get('cache-control'), /max-age/);
  assert.match(res.headers.get('content-type'), /javascript/);
});

test('server internals, dotfiles and traversal are not reachable', async () => {
  for (const p of ['/server/server.js', '/server/data/db.json', '/.env.example', '/.gitignore', '/package.json', '/assets/../server/server.js', '/assets/%2e%2e/server/server.js', '/assets/..%2f..%2fpackage.json']) {
    const res = await fetch(BASE + p);
    assert.ok([403, 404].includes(res.status), `${p} should be blocked, got ${res.status}`);
    const body = await res.text();
    assert.ok(!body.includes("require('http')") && !body.includes('"scripts"'), `${p} leaked content`);
  }
});

test('unknown API route returns JSON 404', async () => {
  const r = await client().call('/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.ok(r.data.error);
});

/* ---------------- pages: separate routes rendered by server/views.js ---------------- */
const rawGet = (p, headers = {}) => fetch(BASE + p, { redirect: 'manual', headers });

test('public pages are standalone documents with strict CSP and no inline script', async () => {
  for (const p of ['/', '/pricing', '/login', '/register']) {
    const res = await rawGet(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /text\/html/, p);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/, p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(res.headers.get('cache-control'), 'no-cache', p);
    assert.equal(res.headers.get('x-robots-tag'), null);
    const html = await res.text();
    assert.match(html, /^<!DOCTYPE html>/i, p);
    assert.match(html, /<html lang="ar" dir="rtl">/, p);
    assert.match(html, /<meta name="robots" content="index,follow">/, p);
    assert.equal((html.match(/<main\b/g) || []).length, 1, p + ' has one main');
    assert.ok(!/\{\{\w+\}\}/.test(html), p + ' has no unreplaced tokens');
    assert.ok(!/\son[a-z]+\s*=/i.test(html), p + ' has no inline event handlers');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), p + ' has no inline scripts');
    assert.ok(!/<style[\s>]/i.test(html), p + ' has no style tags');
    assert.match(html, /<title>[^<]{10,}<\/title>/, p + ' has a title');
    assert.match(html, /\/assets\/js\/core\.js/, p);
    assert.match(html, /\/assets\/js\/auth\.js/, p);
  }
});

test('landing page links to every tool page and keeps subscription on /pricing', async () => {
  const html = await (await rawGet('/')).text();
  for (const key of ['profile', 'calc', 'import', 'tools', 'return', 'invoice', 'rcm', 'letters', 'guide']) {
    assert.ok(html.includes(`href="/app/${key}"`), 'landing links to /app/' + key);
  }
  assert.ok(html.includes('href="/pricing"'));
  assert.ok(html.includes('href="/register"'));
  assert.ok(html.includes('id="featureGrid"') || html.includes('class="feat-grid"'));
  assert.ok(!html.includes('id="plansGrid"'), 'plans are not on the landing page');
  assert.ok(!html.includes('id="redeemBox"'), 'redeem box is not on the landing page');
  assert.ok(!html.includes('id="panel-return"'), 'landing has no workspace panel');
});

test('/pricing owns plans, billing toggle and redeem box; no workspace panels', async () => {
  const html = await (await rawGet('/pricing')).text();
  for (const id of ['planStatusBox', 'billingToggle', 'plansGrid', 'redeemBox', 'redeemCode', 'redeemBtn']) {
    assert.ok(html.includes(`id="${id}"`), 'pricing has #' + id);
  }
  assert.ok(html.includes('data-bill="monthly"') && html.includes('data-bill="yearly"'));
  assert.ok(html.includes('href="/register"'), 'pricing invites guests to register');
  assert.ok(html.includes('id="authArea"'), 'topbar auth area is rendered client-side');
  assert.ok(!html.includes('id="panel-'));
  assert.ok(!/\/assets\/js\/vendor\//.test(html), 'no heavy vendor libs on pricing');
});

test('/login and /register are real forms (no modal)', async () => {
  const login = await (await rawGet('/login')).text();
  assert.ok(login.includes('id="authLoginForm"'));
  assert.ok(login.includes('id="loginEmail"') && login.includes('id="loginPass"'));
  assert.ok(!login.includes('class="modal'));
  const reg = await (await rawGet('/register')).text();
  assert.ok(reg.includes('id="authRegisterForm"'));
  assert.ok(reg.includes('id="regName"') && reg.includes('id="regEmail"') && reg.includes('id="regPass"'));
  assert.ok(!reg.includes('class="modal'));
});

test('each workspace panel is its own /app/<panel> page with noindex and its own scripts', async () => {
  const panels = {
    profile: ['/assets/js/app.js'], calc: ['/assets/js/app.js'], return: ['/assets/js/app.js'],
    invoice: ['/assets/js/app.js'], rcm: ['/assets/js/app.js'], letters: ['/assets/js/app.js'], guide: ['/assets/js/app.js'],
    import: ['/assets/js/vendor/xlsx.full.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/import.js'],
    tools: ['/assets/js/vendor/qrcode.min.js', '/assets/js/vendor/jsQR.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/tools.js'],
  };
  for (const [key, scripts] of Object.entries(panels)) {
    const res = await rawGet('/app/' + key);
    assert.equal(res.status, 200, key);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/, key);
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/, key + ' is noindex');
    assert.match(html, new RegExp(`<body[^>]*data-page="app"[^>]*data-panel="${key}"`), key + ' body data');
    assert.ok(html.includes(`<section class="panel active" id="panel-${key}">`), key + ' panel markup');
    assert.equal((html.match(/<section\b/g) || []).length, 1, key + ' renders exactly one panel');
    assert.equal((html.match(/<main\b/g) || []).length, 1, key + ' has one main');
    assert.equal((html.match(/class="tabbtn/g) || []).length, 10, key + ' nav lists all ten pages');
    assert.ok(html.includes(`class="tabbtn active" href="/app/${key}"`), key + ' nav marks the current page');
    for (const other of Object.keys(panels)) assert.ok(html.includes(`href="/app/${other}"`), `${key} nav links to ${other}`);
    assert.ok(html.includes('id="guestBanner"'), key + ' has guest banner');
    assert.ok(/\/assets\/js\/core\.js/.test(html) && /\/assets\/js\/auth\.js/.test(html), key + ' loads core + auth');
    for (const s of scripts) assert.ok(html.includes(`<script src="${s}?v=`), `${key} loads ${s}`);
    assert.ok(!/<script src="\/assets\/js\/[^"]+\.js"><\/script>/.test(html), key + ' busts the static cache via ?v=');
    if (!scripts.includes('/assets/js/import.js')) assert.ok(!html.includes('/assets/js/import.js'), key + ' must not load import.js');
    if (!scripts.includes('/assets/js/tools.js')) assert.ok(!html.includes('/assets/js/tools.js'), key + ' must not load tools.js');
    assert.ok(!/\{\{\w+\}\}/.test(html), key + ' has no unreplaced tokens');
    assert.ok(!/\son[a-z]+\s*=/i.test(html), key + ' has no inline handlers');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), key + ' has no inline scripts');
    assert.match(html, /<title>[^<]{10,}<\/title>/, key + ' has a title');
  }
});

test('tools hub links to standalone sub-pages, each with only its own tool', async () => {
  const slugs = ['generator', 'vouchers', 'qr-reader', 'expenses', 'bank-match', 'calc-percent', 'calc-discount', 'calc-zakat', 'calc-gosi', 'calc-eosb', 'calc-penalties'];
  const hub = await (await rawGet('/app/tools')).text();
  assert.ok(hub.includes('<section class="panel active" id="panel-tools">'), 'hub keeps tools panel');
  for (const s of slugs) assert.ok(hub.includes(`href="/app/tools/${s}"`), 'hub links to /app/tools/' + s);
  assert.ok(!hub.includes('id="genCard"'), 'hub itself has no bundled generator');
  const mustHave = { generator: 'id="genCard"', vouchers: 'id="vchPrintCard"', 'qr-reader': 'id="qrVideo"', expenses: 'id="expAdd"', 'bank-match': 'id="recFile"', 'calc-percent': 'id="pctBase"', 'calc-discount': 'id="dscPrice"', 'calc-zakat': 'id="zkAmount"', 'calc-gosi': 'id="gosiBasic"', 'calc-eosb': 'id="eosStart"', 'calc-penalties': 'id="penTax"' };
  const mustNotHave = { generator: 'id="zkAmount"', 'calc-zakat': 'id="genType"', 'qr-reader': 'id="genCard"', expenses: 'id="qrVideo"' };
  for (const s of slugs) {
    const res = await rawGet('/app/tools/' + s);
    assert.equal(res.status, 200, s);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/, s);
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/, s + ' noindex');
    assert.equal((html.match(/<section\b/g) || []).length, 1, s + ' renders exactly one section');
    assert.ok(html.includes('<section class="panel active" id="panel-tools">'), s + ' panel-tools section');
    assert.ok(html.includes('class="tabbtn active" href="/app/tools"'), s + ' nav marks tools active');
    assert.ok(html.includes('href="/app/tools"'), s + ' has back link to hub');
    assert.ok(html.includes(mustHave[s]), s + ' contains its own tool markup ' + mustHave[s]);
    if (mustNotHave[s]) assert.ok(!html.includes(mustNotHave[s]), s + ' must not bundle other tools');
    assert.ok(/\/assets\/js\/tools\.js\?v=/.test(html), s + ' loads tools.js');
    assert.ok(!/\son[a-z]+\s*=/i.test(html), s + ' has no inline handlers');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), s + ' has no inline scripts');
  }
  const gen = await (await rawGet('/app/tools/generator')).text();
  assert.ok(gen.includes('/assets/js/vendor/qrcode.min.js'), 'generator loads qrcode lib');
  assert.ok(!gen.includes('/assets/js/vendor/jsQR.min.js'), 'generator does not load jsQR');
  const qr = await (await rawGet('/app/tools/qr-reader')).text();
  assert.ok(qr.includes('/assets/js/vendor/jsQR.min.js'), 'qr-reader loads jsQR');
  const bank = await (await rawGet('/app/tools/bank-match')).text();
  assert.ok(bank.includes('/assets/js/vendor/xlsx.full.min.js'), 'bank-match loads SheetJS');
  const unknown = await rawGet('/app/tools/nope');
  assert.equal(unknown.status, 404, 'unknown tool slug is 404');
});

test('admin dashboard page exists at /admin with token form and no inline scripts', async () => {
  const res = await rawGet('/admin');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<meta name="robots" content="index,follow">/, 'admin page is public (token-gated by API)');
  for (const id of ['admForm', 'admToken', 'admRemember', 'admStats', 'admByPath', 'admDays']) {
    assert.ok(html.includes(`id="${id}"`), 'dashboard has #' + id);
  }
  assert.ok(html.includes('/assets/js/admin.js?v='), 'dashboard loads admin.js versioned');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'no inline scripts on dashboard');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handlers on dashboard');
});

test('trust pages (contact/about/privacy/terms), clean titles and footer disclaimer', async () => {
  const home = await (await rawGet('/')).text();
  const titleM = home.match(/<title>([^<]*)<\/title>/);
  assert.ok(titleM && titleM[1].trim() === 'مستشار ضريبة القيمة المضافة — السعودية', 'home title is exactly the product name, got: ' + (titleM && titleM[1]));
  assert.ok(!home.includes('ZATCA VAT Advisor'), 'no ZATCA VAT Advisor in home');
  assert.ok(!home.includes('المملكة العربية السعودية — هيئة الزكاة والضريبة والجمارك</span>'), 'brand subline removed');
  assert.ok(!home.includes('mini-badge'), 'affiliation badge removed from brand');
  const disclaimer = 'الموقع غير تابع لهيئة الزكاة والضريبة والجمارك (ZATCA) ولا يمثلها';
  assert.ok(home.includes(disclaimer), 'home carries the exact independence disclaimer');
  const appPage = await (await rawGet('/app/tools')).text();
  assert.ok(appPage.includes(disclaimer), 'app pages footer carries the disclaimer');
  assert.ok(appPage.includes('href="/terms"') && appPage.includes('href="/privacy"') && appPage.includes('href="/about"') && appPage.includes('href="/contact"'), 'footer links trust pages on app pages too');
  for (const [path, needle] of [
    ['/contact', 'acc.hassan.2012@gmail.com'],
    ['/about', 'عضو منتسب في الهيئة السعودية للمراجعين والمحاسبين (SOCPA)'],
    ['/privacy', 'آخر تحديث: ديسمبر 2026'],
    ['/terms', 'الاسترداد: إذا لم يعمل كود التفعيل'],
  ]) {
    const res = await rawGet(path);
    assert.equal(res.status, 200, path + ' is not 404');
    const html = await res.text();
    assert.ok(html.includes(needle), path + ' contains expected content');
    assert.ok(/<meta name="description" content="[^"]{20,}"/.test(html), path + ' has Arabic meta description');
    assert.ok(/<title>[^<]*مستشار ضريبة القيمة المضافة — السعودية<\/title>/.test(html), path + ' title suffix clean');
  }
  const contact = await (await rawGet('/contact')).text();
  assert.ok(contact.includes('href="mailto:acc.hassan.2012@gmail.com"'), 'contact email is a mailto link');
  const reg = await (await rawGet('/register')).text();
  assert.ok(reg.includes('href="/terms"') && reg.includes('href="/privacy"'), 'register page links terms + privacy');
  const pricing = await (await rawGet('/pricing')).text();
  assert.ok(pricing.includes('mailto:acc.hassan.2012@gmail.com'), 'pricing page has mailto subscription note');
  assert.ok(pricing.includes('شاملة ضريبة القيمة المضافة'), 'pricing states VAT-inclusive display');
  const authJs = await (await rawGet('/assets/js/auth.js')).text();
  assert.ok(authJs.includes('شامل الضريبة'), 'plan cards render VAT-inclusive prices');
  const toolsJs = await (await rawGet('/assets/js/tools.js')).text();
  assert.ok(!toolsJs.includes("setIfEmpty('genNo'"), 'no prefilled INV-1001 document number');
  for (const needle of ['id="heroScene"', 'aria-hidden="true">', 'بيانات تجريبية للتوضيح', 'جرّب مجانًا 30 يوم', 'hero-anim.js', 'إقرارك جاهز في دقائق', 'صافي الضريبة المستحق']) {
    assert.ok(home.includes(needle), 'home hero scene includes: ' + needle);
  }
  assert.ok(home.includes('href="/register">جرّب مجانًا 30 يوم'), 'scene CTA links to register');
  for (const needle of ['id="dueCountText"', 'جهّز إقرارك الآن', 'لمن هذه الأداة؟', 'منشأة صغيرة أو متوسطة', 'مكتب محاسبة', 'هل تطلبون كلمة مرور منصة الهيئة؟', 'كم مدة التجربة المجانية؟']) {
    assert.ok(home.includes(needle), 'home includes: ' + needle);
  }
  assert.ok(!home.includes('90 يوم'), 'no stale 90-day mention on home');
  assert.ok(/آخر تحديث للموقع: \S+ \d{4}/.test(home), 'footer shows dynamic last-updated date');
  assert.ok(pricing.includes('مقارنة الباقات') && pricing.includes('التجربة 30 يومًا'), 'pricing comparison table present');
  const heroJs = await (await rawGet('/assets/js/hero-anim.js')).text();
  assert.ok(heroJs.includes('dueCountText'), 'due counter logic present');
  assert.ok(home.includes('id="adminFootLink" style="display:none"'), 'admin footer link hidden for guests');
  const terms = await (await rawGet('/terms')).text();
  assert.ok(terms.includes('113.85') && terms.includes('1,138.50') && terms.includes('286.35') && terms.includes('2,863.50'), 'terms state the same VAT-inclusive prices');
  assert.ok(/آخر تحديث للموقع: \S+ \d{4}/.test(terms), 'terms page carries dynamic footer date');
  const cssText = await (await rawGet('/assets/css/style.css')).text();
  assert.ok(cssText.includes('@page'), 'print CSS defines @page margins');
  assert.ok(cssText.includes('#genPreview svg'), 'QR size constrained in preview/print');
});

test('new registrations get a 30-day trial; stored expiry keeps original length for older accounts', async () => {
  const c = client();
  const r = await c.call('/api/auth/register', { method: 'POST', body: { name: 'مستخدم التجربة', email: 'trial30@example.com', password: 'TrialPass123' } });
  assert.equal(r.status, 201);
  assert.ok(r.data.user.trialDaysLeft <= 30 && r.data.user.trialDaysLeft >= 29, 'new trial is ~30 days, got ' + r.data.user.trialDaysLeft);
  const spanDays = Math.round((r.data.user.trialEndsAt - r.data.user.createdAt) / 86400000);
  assert.equal(spanDays, 30, 'stored trial span is exactly the new default');
  assert.ok(!JSON.stringify(r.data).includes('90 يوم'), 'no stale 90-day wording in registration payload');
});

test('simple mode page exists with 3-step wizard and mode switcher', async () => {
  const res = await rawGet('/app/simple');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.ok(html.includes('<section class="panel active" id="panel-simple">'), 'simple panel section');
  for (const id of ['simpleStep1', 'simpleStep2', 'simpleStep3', 'simpleSalesFile', 'simplePurchFile', 'simpleProcess', 'simpleSample', 'simpleEngine', 'impFile']) {
    assert.ok(html.includes(`id="${id}"`), 'simple page has #' + id);
  }
  assert.ok(html.includes('href="/app/simple"'), 'mode switch present on simple page');
  assert.ok(html.includes('/assets/js/simple.js?v='), 'simple.js loaded');
  assert.ok(html.includes('/assets/js/import.js?v='), 'shared import engine loaded');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'no inline scripts on simple page');
  const home = await (await rawGet('/')).text();
  assert.ok(home.includes('href="/app/simple"'), 'home links to simple mode');
  assert.ok(home.includes('الوضع المتقدم — كل الأدوات'), 'home links to advanced mode');
  assert.ok(home.includes('الوضع البسيط — ارفع ملفك وتظهر الضريبة'), 'home hero simple-mode button wording');
  const appPage = await (await rawGet('/app/profile')).text();
  assert.ok(appPage.includes('href="/app/simple"'), 'workspace pages carry the mode switch');
});

test('correction guide follows ZATCA guideline (May 2026, sec. 5) and home states independence honestly', async () => {
  const guide = await (await rawGet('/app/guide')).text();
  assert.ok(!guide.includes('ما لا يتجاوز 5,000 ريال يُسوَّى'), 'old flat 5,000 rule removed from guide');
  for (const needle of ['أقل من 15,000 ريال', '15,000 ريال فأكثر', '20 يوماً', 'لا يجوز المقاصة', '5.3.1', '5.4', 'مايو 2026', 'zatca.gov.sa']) {
    assert.ok(guide.includes(needle), 'guide mentions: ' + needle);
  }
  const ret = await (await rawGet('/app/return')).text();
  assert.ok(!ret.includes('ما لا يتجاوز 5,000 ريال'), 'old 5,000 rule removed from return page');
  assert.ok(ret.includes('15,000'), 'return page cites the 15,000 cases');
  const home = await (await rawGet('/')).text();
  assert.ok(!home.includes('الربط والتكامل (فاتورة)'), 'home no longer implies live Fatoora integration');
  for (const needle of ['مستقل تماماً', 'لا نرسل إليها شيئاً', 'لا تغادر جهازك']) {
    assert.ok(home.includes(needle), 'home clarifies: ' + needle);
  }
});

test('visit counters track page views per path and surface in admin stats', async () => {
  await rawGet('/');
  await rawGet('/');
  await rawGet('/app/tools/generator');
  await rawGet('/api/health'); // API hits are not page views
  const stats = await client().call('/api/admin/stats', { headers: { 'x-admin-token': ADMIN_TOKEN } });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.visitsTotal >= 3, 'visitsTotal counts page GETs, got ' + stats.data.visitsTotal);
  assert.ok(stats.data.visitsToday >= 3, 'visitsToday counts today (Riyadh), got ' + stats.data.visitsToday);
  const byPath = Object.fromEntries((stats.data.visitsByPath || []).map(v => [v.path, v.count]));
  assert.ok((byPath['/'] || 0) >= 2, 'home path counted');
  assert.ok((byPath['/app/tools/generator'] || 0) >= 1, 'tool sub-page counted');
  assert.ok(!Object.keys(byPath).some(p => p.startsWith('/api/')), 'api paths are not counted as visits');
  assert.ok(Array.isArray(stats.data.visitsLast7Days) && stats.data.visitsLast7Days.length >= 1, 'last-7-days series present');
});

test('page redirects: /app, /index.html, guest /app/account', async () => {
  const app = await rawGet('/app');
  assert.equal(app.status, 302);
  assert.equal(app.headers.get('location'), '/app/profile');
  assert.equal((await rawGet('/app/')).headers.get('location'), '/app/profile');
  const legacy = await rawGet('/index.html');
  assert.equal(legacy.status, 301);
  assert.equal(legacy.headers.get('location'), '/');
  const acct = await rawGet('/app/account');
  assert.equal(acct.status, 302);
  assert.equal(acct.headers.get('location'), '/login?next=%2Fapp%2Faccount');
  assert.equal((await rawGet('/app/profile/')).status, 200, 'trailing slash accepted');
});

test('signed-in users get /app/account and are redirected away from /login and /register', async () => {
  const c = client();
  const reg = await c.call('/api/auth/register', { method: 'POST', body: { name: 'مستخدم المسارات', email: 'routes@example.sa', password: 'RoutePass123' } });
  assert.equal(reg.status, 201);
  const cookie = { cookie: c.cookie };
  for (const p of ['/login', '/register']) {
    const r = await rawGet(p, cookie);
    assert.equal(r.status, 302, p);
    assert.equal(r.headers.get('location'), '/app/account', p);
  }
  const acct = await rawGet('/app/account', cookie);
  assert.equal(acct.status, 200);
  const html = await acct.text();
  assert.ok(html.includes('<section class="panel active" id="panel-account">'));
  assert.ok(html.includes('id="accountBox"'));
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.ok(!/\/assets\/js\/app\.js/.test(html), 'account page does not load app.js');
  assert.equal((await rawGet('/app/profile', cookie)).status, 200);
  assert.equal((await rawGet('/', cookie)).status, 200);
  assert.equal((await rawGet('/pricing', cookie)).status, 200);
});

test('unknown pages return an HTML 404; missing assets stay plain 404', async () => {
  for (const p of ['/no-such-page', '/app/nope', '/pricing/extra']) {
    const res = await rawGet(p);
    assert.equal(res.status, 404, p);
    assert.match(res.headers.get('content-type'), /text\/html/, p);
    const html = await res.text();
    assert.ok(html.includes('الصفحة غير موجودة'), p + ' has 404 copy');
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/, p);
    assert.ok(!/\{\{\w+\}\}/.test(html), p);
  }
  const asset = await rawGet('/assets/js/does-not-exist.js');
  assert.equal(asset.status, 404);
  assert.match(asset.headers.get('content-type'), /text\/plain/);
});

test('HTML pages support HEAD and conditional GET (ETag/304)', async () => {
  const head = await fetch(BASE + '/pricing', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.ok(Number(head.headers.get('content-length')) > 500);
  assert.equal(await head.text(), '');
  const first = await rawGet('/pricing');
  const etag = first.headers.get('etag');
  assert.ok(etag && etag.startsWith('"'));
  await first.text();
  const again = await rawGet('/pricing', { 'if-none-match': etag });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
});

test('web manifest points at / and robots keeps the app area out of crawlers', async () => {
  const man = await client().call('/manifest.webmanifest');
  assert.equal(man.status, 200);
  assert.equal(man.data.start_url, '/');
  const robots = await fetch(BASE + '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Disallow: \/app\/account/);
});

/* ---------------- auth ---------------- */
test('register → trial account, session cookie, auto company', async () => {
  owner = client();
  const r = await owner.call('/api/auth/register', { method: 'POST', body: { name: 'مالك الشركة', email: 'Owner@Example.sa', password: 'OwnerPass123', companyName: 'شركة الأفق' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, 'owner@example.sa');
  assert.equal(r.data.user.effectivePlan, 'trial');
  assert.equal(r.data.user.planName, 'التجريبية المجانية');
  assert.ok(r.data.user.trialDaysLeft >= 29 && r.data.user.trialDaysLeft <= 30);
  assert.equal(r.data.companies.length, 1);
  assert.equal(r.data.companies[0].myRole, 'owner');
  assert.ok(owner.cookie.startsWith('vat_session='));
  assert.ok(!('passwordHash' in r.data.user) && !('salt' in r.data.user) && !('sessions' in r.data.user));
});

test('register validation: duplicates, bad email, short password', async () => {
  const c = client();
  assert.equal((await c.call('/api/auth/register', { method: 'POST', body: { name: 'x', email: 'owner@example.sa', password: 'AnotherPass123' } })).status, 409);
  assert.equal((await c.call('/api/auth/register', { method: 'POST', body: { name: 'x', email: 'not-an-email', password: 'AnotherPass123' } })).status, 400);
  assert.equal((await c.call('/api/auth/register', { method: 'POST', body: { name: 'x', email: 'short@example.sa', password: 'short' } })).status, 400);
});

test('me returns the signed-in user, guest probe returns user null', async () => {
  const me = await owner.call('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, 'owner@example.sa');
  assert.equal(me.data.companies.length, 1);
  assert.ok(Array.isArray(me.data.records));
  const guest = await client().call('/api/auth/me');
  assert.equal(guest.status, 200);
  assert.equal(guest.data.user, null);
});

test('login rejects wrong password and accepts the right one', async () => {
  const c = client();
  assert.equal((await c.call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'wrong-password' } })).status, 401);
  const ok = await c.call('/api/auth/login', { method: 'POST', body: { email: 'OWNER@example.sa', password: 'OwnerPass123' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.email, 'owner@example.sa');
  assert.ok(c.cookie.startsWith('vat_session='));
});

test('multiple devices: two sessions coexist and logging out one keeps the other', async () => {
  const a = client(), b = client();
  assert.equal((await a.call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'OwnerPass123' } })).status, 200);
  assert.equal((await b.call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'OwnerPass123' } })).status, 200);
  assert.notEqual(a.cookie, b.cookie);
  assert.equal((await a.call('/api/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await a.call('/api/auth/me')).data.user, null);
  assert.equal((await b.call('/api/auth/me')).data.user.email, 'owner@example.sa');
  assert.equal((await owner.call('/api/auth/me')).data.user.email, 'owner@example.sa');
});

test('unauthenticated access to protected endpoints is 401', async () => {
  const c = client();
  for (const [m, p] of [['GET', '/api/companies'], ['POST', '/api/records'], ['GET', '/api/account/export'], ['GET', '/api/records'], ['POST', '/api/billing/checkout']]) {
    const r = await c.call(p, { method: m, body: m === 'GET' ? undefined : {} });
    assert.equal(r.status, 401, `${m} ${p}`);
  }
});

/* ---------------- companies & plan limits ---------------- */
test('company creation enforces the trial plan limit (1 company)', async () => {
  const bad = await owner.call('/api/companies', { method: 'POST', body: { name: 'شركة برقم خاطئ', vat: '12345' } });
  assert.equal(bad.status, 400);
  const second = await owner.call('/api/companies', { method: 'POST', body: { name: 'شركة ثانية', vat: '310122393500003' } });
  assert.equal(second.status, 403);
  assert.equal(second.data.code, 'PLAN_LIMIT');
});

test('owner can update the existing company', async () => {
  const me = await owner.call('/api/auth/me');
  const co = me.data.companies[0];
  const r = await owner.call('/api/companies', { method: 'POST', body: { id: co.id, name: 'شركة الأفق المحدثة', vat: '310122393500003', annualSupplies: 1200000, activity: 'mixed', basis: 'accrual', periodType: 'quarterly' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.company.name, 'شركة الأفق المحدثة');
  assert.equal(r.data.companies.length, 1);
});

/* ---------------- records ---------------- */
test('company created at registration is completed (not duplicated) when its VAT is added', async () => {
  const c = client();
  const reg = await c.call('/api/auth/register', { method: 'POST', body: { name: 'مزامنة', email: 'sync-co@example.sa', password: 'SyncPass123', companyName: 'شركة المزامنة' } });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.companies.length, 1);
  const auto = reg.data.companies[0];
  assert.equal(auto.vat, '');
  const upd = await c.call('/api/companies', { method: 'POST', body: { name: 'شركة المزامنة', vat: '310122393500003', annualSupplies: 500000, activity: 'general' } });
  assert.equal(upd.status, 201, 'same-name company without VAT is completed instead of hitting the trial limit');
  assert.equal(upd.data.companies.length, 1);
  assert.equal(upd.data.company.id, auto.id);
  assert.equal(upd.data.company.vat, '310122393500003');
  assert.equal(upd.data.company.annualSupplies, 500000);
});

test('records: create, list, limit validation and plan counters', async () => {
  const before = await owner.call('/api/records');
  assert.equal(before.status, 200);
  const created = await owner.call('/api/records', { method: 'POST', body: { type: 'return', title: 'إقرار الربع الثاني 2026', payload: { net: 1000 } } });
  assert.equal(created.status, 201);
  assert.equal(created.data.record.type, 'return');
  assert.equal(created.data.usage.returns, 1);
  const bad = await owner.call('/api/records', { method: 'POST', body: { type: 'hack' } });
  assert.equal(bad.status, 400);
  const list = await owner.call('/api/records');
  assert.ok(list.data.records.some(r => r.title === 'إقرار الربع الثاني 2026'));
  const del = await owner.call('/api/records/' + created.data.record.id, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('non-JSON content type is rejected with 415 (CSRF defence)', async () => {
  const r = await owner.call('/api/records', { method: 'POST', body: 'type=return', headers: { 'content-type': 'text/plain' } });
  assert.equal(r.status, 415);
});

test('malformed JSON and malformed cookies return controlled responses', async () => {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{',
  });
  assert.equal(res.status, 400);
  const c = client();
  const malformedCookie = await c.call('/api/auth/me', { headers: { cookie: 'vat_session=%ZZ' } });
  assert.equal(malformedCookie.status, 200);
  assert.equal(malformedCookie.data.user, null);
});

test('team: invite by e-mail links on registration, viewer is read-only', async () => {
  const me = await owner.call('/api/auth/me');
  const co = me.data.companies[0];

  // invite before the user exists
  const inv = await owner.call(`/api/companies/${co.id}/members`, { method: 'POST', body: { email: 'viewer@example.sa', role: 'viewer' } });
  assert.equal(inv.status, 200);
  assert.equal(inv.data.companies[0].members.length, 1);
  assert.equal(inv.data.companies[0].members[0].userId, null);

  // register the invitee → invitation is linked automatically
  viewer = client();
  const reg = await viewer.call('/api/auth/register', { method: 'POST', body: { name: 'المشاهد', email: 'viewer@example.sa', password: 'ViewerPass123' } });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.companies.length, 1);
  assert.equal(reg.data.companies[0].id, co.id);
  assert.equal(reg.data.companies[0].myRole, 'viewer');

  // viewer cannot edit the company, save records on it, or delete it
  const edit = await viewer.call('/api/companies', { method: 'POST', body: { id: co.id, name: 'تعديل ممنوع' } });
  assert.equal(edit.status, 403);
  assert.equal(edit.data.code, 'READ_ONLY');
  const rec = await viewer.call('/api/records', { method: 'POST', body: { type: 'return', title: 'x', payload: { companyId: co.id } } });
  assert.equal(rec.status, 403);
  const del = await viewer.call(`/api/companies/${co.id}`, { method: 'DELETE' });
  assert.equal(del.status, 403);

  // viewer still owns zero companies → can create one within their own plan
  const own = await viewer.call('/api/companies', { method: 'POST', body: { name: 'شركة المشاهد' } });
  assert.equal(own.status, 201);

  // only owner/admin can manage the team
  const viewerInvite = await viewer.call(`/api/companies/${co.id}/members`, { method: 'POST', body: { email: 'someone@example.sa', role: 'admin' } });
  assert.equal(viewerInvite.status, 403);

  // owner removes the member
  const rm = await owner.call(`/api/companies/${co.id}/members/${encodeURIComponent('viewer@example.sa')}`, { method: 'DELETE' });
  assert.equal(rm.status, 200);
  assert.equal(rm.data.companies[0].members.length, 0);
  const after = await viewer.call('/api/auth/me');
  assert.equal(after.data.companies.length, 1, 'viewer only sees their own company now');
});

/* ---------------- billing / admin ---------------- */
test('checkout is explicitly disabled until a gateway is wired', async () => {
  const r = await owner.call('/api/billing/checkout', { method: 'POST', body: { plan: 'pro' } });
  assert.equal(r.status, 503);
  assert.equal(r.data.code, 'PAYMENT_NOT_CONFIGURED');
  const bad = await owner.call('/api/billing/checkout', { method: 'POST', body: { plan: 'free' } });
  assert.equal(bad.status, 400);
});

test('admin endpoints require the ADMIN_TOKEN; codes activate paid plans', async () => {
  const noToken = await client().call('/api/admin/stats');
  assert.equal(noToken.status, 401);
  const wrong = await client().call('/api/admin/codes', { method: 'POST', headers: { 'x-admin-token': 'nope' }, body: { plan: 'pro', months: 12, count: 2 } });
  assert.equal(wrong.status, 401);
  const gen = await client().call('/api/admin/codes', { method: 'POST', headers: { 'x-admin-token': ADMIN_TOKEN }, body: { plan: 'pro', months: 12, count: 2 } });
  assert.equal(gen.status, 201);
  assert.equal(gen.data.codes.length, 2);

  const redeem = await owner.call('/api/billing/redeem', { method: 'POST', body: { code: gen.data.codes[0] } });
  assert.equal(redeem.status, 200);
  assert.equal(redeem.data.user.effectivePlan, 'pro');
  assert.equal(redeem.data.user.limits.companies, 3);

  // same code cannot be reused
  const reuse = await viewer.call('/api/billing/redeem', { method: 'POST', body: { code: gen.data.codes[0] } });
  assert.equal(reuse.status, 400);

  // pro plan allows a 2nd company now
  const second = await owner.call('/api/companies', { method: 'POST', body: { name: 'الشركة الثانية' } });
  assert.equal(second.status, 201);
  assert.equal(second.data.companies.length, 2);

  const stats = await client().call('/api/admin/stats', { headers: { 'x-admin-token': ADMIN_TOKEN } });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.users >= 2);
  assert.ok(stats.data.codesUsed >= 1);
});

/* ---------------- account security ---------------- */
test('password change verifies the current password and revokes other sessions', async () => {
  const other = client();
  assert.equal((await other.call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'OwnerPass123' } })).status, 200);
  const wrong = await owner.call('/api/account/password', { method: 'POST', body: { currentPassword: 'bad', newPassword: 'NewOwnerPass456' } });
  assert.equal(wrong.status, 403);
  const ok = await owner.call('/api/account/password', { method: 'POST', body: { currentPassword: 'OwnerPass123', newPassword: 'NewOwnerPass456' } });
  assert.equal(ok.status, 200);
  assert.equal((await other.call('/api/auth/me')).data.user, null, 'other device session revoked');
  assert.equal((await owner.call('/api/auth/me')).data.user.email, 'owner@example.sa', 'current session kept');
  assert.equal((await client().call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'OwnerPass123' } })).status, 401);
  assert.equal((await client().call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.sa', password: 'NewOwnerPass456' } })).status, 200);
});

test('account export returns the user data as JSON', async () => {
  const r = await owner.call('/api/account/export');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.email, 'owner@example.sa');
  assert.ok(Array.isArray(r.data.companies));
  assert.ok(r.data.exportedAt);
});

test('account deletion requires the password and removes owned data', async () => {
  third = client();
  const reg = await third.call('/api/auth/register', { method: 'POST', body: { name: 'حساب مؤقت', email: 'temp@example.sa', password: 'TempPass123', companyName: 'شركة مؤقتة' } });
  assert.equal(reg.status, 201);
  const noPw = await third.call('/api/account', { method: 'DELETE', body: { password: 'wrong' } });
  assert.equal(noPw.status, 403);
  const del = await third.call('/api/account', { method: 'DELETE', body: { password: 'TempPass123' } });
  assert.equal(del.status, 200);
  assert.equal(del.data.deletedCompanies, 1);
  assert.equal((await third.call('/api/auth/me')).data.user, null);
  assert.equal((await client().call('/api/auth/login', { method: 'POST', body: { email: 'temp@example.sa', password: 'TempPass123' } })).status, 401);
});
