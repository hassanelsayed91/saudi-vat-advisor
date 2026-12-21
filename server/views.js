'use strict';
/**
 * Server-side view layer for Saudi VAT Advisor (zero dependencies).
 *
 * The site is split into real pages with their own URLs:
 *   Public:   /  ·  /pricing  ·  /login  ·  /register
 *   App:      /app/<panel>  (profile, calc, import, tools, return, invoice,
 *                            rcm, letters, account, guide)
 *
 * views/layout.html is the shared shell; each route renders a view inside it.
 * views/pages/<panel>.html holds the workspace panel markup (one per page).
 * In production the templates are cached in memory after the first read.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VIEWS_DIR = path.join(__dirname, '..', 'views');
const VERSION = require('../package.json').version;
const IS_PROD = process.env.NODE_ENV === 'production';
const cache = new Map();

function loadView(rel) {
  if (IS_PROD && cache.has(rel)) return cache.get(rel);
  const txt = fs.readFileSync(path.join(VIEWS_DIR, rel), 'utf8').replace(/^\uFEFF/, '');
  if (IS_PROD) cache.set(rel, txt);
  return txt;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Replace {{token}} placeholders in one pass (inserted values are not re-scanned). */
function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : ''));
}

/* ---------------- workspace panels ---------------- */
const PANELS = [
  {
    key: 'profile', label: 'ملف المنشأة',
    title: 'ملف المنشأة والوضع الضريبي',
    desc: 'أدخل بيانات منشأتك لمعرفة وجوب التسجيل، الفترة الضريبية، أحقية الأساس النقدي والمهلة النظامية.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'calc', label: 'حاسبة الضريبة',
    title: 'حاسبة ضريبة القيمة المضافة',
    desc: 'احسب الضريبة قبل أو شامل الضريبة: 15%، 0%، معفاة، وضريبة التصرفات العقارية 5% — مع العملات الأجنبية.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'import', label: 'استيراد ملف',
    title: 'استيراد ملف Excel / CSV / PDF',
    desc: 'ارفع تقرير برنامجك المحاسبي ليُصنَّف تلقائياً إلى خانات إقرار ZATCA — الملف يُقرأ داخل متصفحك فقط.',
    scripts: ['/assets/js/vendor/xlsx.full.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/import.js'],
  },
  {
    key: 'tools', label: 'أدوات ومستندات',
    title: 'الأدوات والمستندات',
    desc: 'مولّد الفواتير وعروض الأسعار والسندات مع QR، قارئ QR، سجل المصروفات، مطابقة بنكية، وحاسبات مجانية.',
    scripts: ['/assets/js/vendor/qrcode.min.js', '/assets/js/vendor/jsQR.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/tools.js'],
  },
  {
    key: 'return', label: 'الإقرار الضريبي',
    title: 'إعداد الإقرار الضريبي',
    desc: 'نموذج ZATCA كامل: المبيعات والمشتريات والاحتساب العكسي والتصحيحات مع صافي المستحق وموعد الاستحقاق.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'invoice', label: 'تدقيق الفواتير',
    title: 'تدقيق الفاتورة والامتثال لـ«فاتورة»',
    desc: 'تحقق من استيفاء الفاتورة الضريبية أو المبسطة للعناصر النظامية واتساق الضريبة قبل اعتماد الخصم.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'rcm', label: 'الاحتساب العكسي',
    title: 'الاحتساب العكسي والخصم النسبي',
    desc: 'معالجة استيراد الخدمات (RCM)، نسبة الخضوع للأنشطة المختلطة، والنفقات غير القابلة للخصم.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'letters', label: 'خطابات ZATCA',
    title: 'خطابات ZATCA الرسمية',
    desc: 'صياغة خطابات الاسترداد والترحيل والاعتراض والتصحيح وطلب المهلة — جاهزة للنسخ أو التحميل.',
    scripts: ['/assets/js/app.js'],
  },
  {
    key: 'account', label: 'حسابي', auth: true,
    title: 'حسابي وشركاتي وفريقي',
    desc: 'شركاتك المحفوظة، سجل أعمالك، دعوة فريقك بأدوار وصلاحيات، وأمان حسابك وبياناتك.',
    scripts: [],
  },
  {
    key: 'guide', label: 'الأدلة والغرامات',
    title: 'الأدلة والغرامات والأسئلة الشائعة',
    desc: 'حاسبة موعد الاستحقاق، جدول الغرامات، المعاملات الضريبية الأساسية، والإجابة عن الأسئلة المتكررة.',
    scripts: ['/assets/js/app.js'],
  },
];
const PANEL_MAP = Object.fromEntries(PANELS.map(p => [p.key, p]));

/* Tools sub-pages: /app/tools is a hub; each tool lives on its own page
   (the landing page promises exactly that). Scripts load only what the
   tool needs — tools.js itself is null-safe on pages without its fields. */
const TOOLS_SUBPAGES = {
  'generator': {
    title: 'مولّد الفواتير والمستندات',
    desc: 'فاتورة ضريبية أو عرض سعر أو إشعار — بضريبة محسوبة تلقائياً ورمز QR بتقنية ZATCA TLV، جاهزة للطباعة/PDF والحفظ في حسابك، مع سجل المستندات الصادرة.',
    scripts: ['/assets/js/vendor/qrcode.min.js', '/assets/js/tools.js'],
  },
  'vouchers': {
    title: 'سندات القبض والصرف',
    desc: 'سند رسمي بالمبلغ مكتوباً بالحروف تلقائياً (تفقيط) بالريال والهللة — للحفظ والطباعة.',
    scripts: ['/assets/js/tools.js'],
  },
  'qr-reader': {
    title: 'قارئ رمز QR للفاتورة الإلكترونية',
    desc: 'امسح QR فاتورة ZATCA بالكاميرا أو ارفع صورة/ملف PDF — نفك ترميز TLV ونعرض بيانات البائع والرقم الضريبي والإجمالي والضريبة مع فحوص الاتساق.',
    scripts: ['/assets/js/vendor/jsQR.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/tools.js'],
  },
  'expenses': {
    title: 'سجل المصروفات وفواتير الموردين',
    desc: 'سجّل مشترياتك مصنّفة حسب النوع والفرع/مركز التكلفة، مع تمييز الضريبة القابلة للخصم من المحظورة — ثم انقل القابلة للخصم بنقرة إلى مشتريات إقرارك.',
    scripts: ['/assets/js/tools.js'],
  },
  'bank-match': {
    title: 'المطابقة البنكية المبسطة',
    desc: 'ارفع كشف البنك (Excel/CSV) وسيُطابَق تلقائياً مع مصروفاتك ومستنداتك بالمبلغ (±1 ريال) وتقارب التاريخ (≤10 أيام) — مع إظهار غير المطابق من الجانبين.',
    scripts: ['/assets/js/vendor/xlsx.full.min.js', '/assets/js/tools.js'],
  },
  'calc-percent': {
    title: 'حاسبة النسبة والخصم والهامش',
    desc: 'احسب أي نسبة من مبلغ، والزيادة والنقص بالنسبة، وهامش ربحك من سعر البيع والتكلفة.',
    scripts: ['/assets/js/tools.js'],
  },
  'calc-discount': {
    title: 'حاسبة الخصم',
    desc: 'السعر بعد الخصم — مع خيار إظهار السعر شاملاً ضريبة 15% بعد الخصم.',
    scripts: ['/assets/js/tools.js'],
  },
  'calc-zakat': {
    title: 'حاسبة الزكاة',
    desc: 'زكاة المال الخاضع مع تقدير النصاب على أساس سعر الذهب ومقارنة المعدل الربعي والمعدل بالحول الهجري/الميلادي.',
    scripts: ['/assets/js/tools.js'],
  },
  'calc-gosi': {
    title: 'حاسبة التأمينات الاجتماعية GOSI',
    desc: 'اشتراكات الموظف وصاحب العمل حسب الجنسية والنظام (القائم/المستجد) مع الحد الأعلى للأجر الخاضع 45,000 ريال.',
    scripts: ['/assets/js/tools.js'],
  },
  'calc-eosb': {
    title: 'حاسبة مكافأة نهاية الخدمة',
    desc: 'مستحقات إنهاء الخدمة حسب مدة الخدمة وآخر أجر شامل وسبب الانتهاء.',
    scripts: ['/assets/js/tools.js'],
  },
  'calc-penalties': {
    title: 'حاسبة غرامات ZATCA',
    desc: 'تقدير غرامات السداد المتأخر والتسجيل المتأخر والإقرار المتأخر وغير الصحيح والتهرب ومخالفات الفوترة الإلكترونية «فاتورة».',
    scripts: ['/assets/js/tools.js'],
  },
};

/* ---------------- public pages ---------------- */
const PUBLIC_PAGES = {
  '/': {
    view: 'home.html', page: 'home', nav: 'home', bodyClass: 'public-page',
    title: 'مستشار ضريبة القيمة المضافة — السعودية',
    description: 'تطبيق ويب متكامل لإعداد إقرار ضريبة القيمة المضافة السعودية، تدقيق الفواتير الإلكترونية (فاتورة)، الاحتساب العكسي، الخصم النسبي، وخطابات هيئة الزكاة والضريبة والجمارك ZATCA.',
    scripts: ['/assets/js/hero-anim.js'],
  },
  '/pricing': {
    view: 'pricing.html', page: 'pricing', nav: 'pricing', bodyClass: 'public-page',
    title: 'الباقات والاشتراك — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'باقات مستشار ضريبة القيمة المضافة: تجربة مجانية 30 يوماً، باقة أساسية مجانية، Pro وBusiness شهرياً أو سنوياً، وتفعيل أكواد الاشتراك.',
  },
  '/login': {
    view: 'login.html', page: 'login', nav: '', bodyClass: 'public-page auth-page', guestOnly: true,
    title: 'تسجيل الدخول — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'سجّل الدخول إلى حسابك في مستشار ضريبة القيمة المضافة للوصول إلى شركاتك وإقراراتك وفريقك.',
  },
  '/register': {
    view: 'register.html', page: 'register', nav: '', bodyClass: 'public-page auth-page', guestOnly: true,
    title: 'إنشاء حساب مجاني — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'أنشئ حسابك المجاني واحصل على 30 يوماً كاملة الأدوات بدون بطاقة ائتمان: إقرار ضريبة القيمة المضافة، تدقيق الفواتير، الأدوات والمستندات.',
  },
  '/admin': {
    view: 'admin.html', page: 'admin', nav: '', bodyClass: 'public-page',
    title: 'داش بورد الإدارة — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'لوحة إحصائيات الموقع للمشرف: الزيارات اليومية وحسب الصفحة، المستخدمون، أكواد الاشتراك وحالة النظام — تتطلب رمز الإدارة.',
    scripts: ['/assets/js/admin.js'],
  },
  '/contact': {
    view: 'contact.html', page: 'contact', nav: '', bodyClass: 'public-page',
    title: 'تواصل معنا — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'تواصل معنا للاستفسارات والدعم الفني والاشتراكات: راسلنا على acc.hassan.2012@gmail.com وسنرد خلال يوم عمل واحد، ونرسل كود التفعيل وطريقة الدفع للباقات المدفوعة.',
  },
  '/about': {
    view: 'about.html', page: 'about', nav: '', bodyClass: 'public-page',
    title: 'من نحن — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'من نحن: أداة عربية مستقلة تساعد المنشآت والمحاسبين في السعودية على إعداد إقرار ضريبة القيمة المضافة ومراجعة الفواتير — طوّرها محاسب أول بخبرة تتجاوز 13 عاماً وعضو SOCPA.',
  },
  '/privacy': {
    view: 'privacy.html', page: 'privacy', nav: '', bodyClass: 'public-page',
    title: 'سياسة الخصوصية — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'سياسة الخصوصية (آخر تحديث: ديسمبر 2026): وضع الضيف يعمل في متصفحك دون رفع ملفات، وبيانات الحساب تُحفظ للمزامنة وتشغيل الاشتراك فقط، ولا نطلب أبداً بيانات منصات الهيئة.',
  },
  '/terms': {
    view: 'terms.html', page: 'terms', nav: '', bodyClass: 'public-page',
    title: 'شروط الاستخدام — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'شروط الاستخدام (آخر تحديث: ديسمبر 2026): أدوات حسابية مساعدة ليست استشارة مرخصة، والمسؤولية عن صحة البيانات على المستخدم، والتجربة المجانية 30 يوماً والاشتراك بأكواد التفعيل حالياً.',
  },
};

/* ---------------- shared chrome ---------------- */
const LOGO = `<img class="logo-img" src="/assets/logo.svg?v=${VERSION}" alt="" width="40" height="40">`;

function brand() {
  return `<a class="brand brand-link" href="/" aria-label="مستشار ضريبة القيمة المضافة — الرئيسية">
  ${LOGO}
  <span class="brand-text"><b>مستشار <span class="accent">القيمة المضافة</span></b></span>
</a>`;
}

function themeButton() {
  return '<button class="icon-btn" id="themeToggle" type="button" title="الوضع الليلي / النهاري" aria-label="تبديل المظهر">☾</button>';
}

function publicHeader(active) {
  const items = [
    ['/', 'الرئيسية', 'home'],
    ['/pricing', 'الباقات والاشتراك', 'pricing'],
    ['/app/guide', 'الدليل والغرامات', 'guide'],
    ['/app/profile', 'مساحة العمل', 'app'],
  ];
  return `<header class="topbar">
  <div class="wrap topbar-in">
    ${brand()}
    <nav class="top-nav" aria-label="التنقل الرئيسي">
      ${items.map(([href, label, key]) => `<a href="${href}"${key === active ? ' class="active" aria-current="page"' : ''}>${label}</a>`).join('\n      ')}
    </nav>
    <div class="top-actions">
      ${themeButton()}
      <span id="authArea" class="auth-area"></span>
    </div>
  </div>
</header>`;
}

function appHeader() {
  return `<header class="topbar">
  <div class="wrap topbar-in">
    ${brand()}
    <div class="top-actions">
      <span class="engine-pill" id="savePill"><b id="savePillMain">حفظ تلقائي</b><small id="savePillSub">على جهازك وحسابك السحابي</small></span>
      ${themeButton()}
      <span id="authArea" class="auth-area"></span>
      <span class="saved" id="saveState">بياناتك محفوظة محلياً على جهازك</span>
      <a class="btn btn-sm" href="/pricing">الباقات</a>
      <button class="btn btn-sm" id="printPageBtn" type="button">طباعة / PDF</button>
      <a class="btn btn-sm btn-gold" href="/app/return">إعداد الإقرار الآن</a>
    </div>
  </div>
</header>`;
}

function appNav(active) {
  return `<nav class="tabs no-print" aria-label="أدوات مساحة العمل">
  <div class="wrap tabs-in" id="tabsBar">
    ${PANELS.map(p => `<a class="tabbtn${p.key === active ? ' active' : ''}" href="/app/${p.key}" data-panel="${p.key}"${p.key === active ? ' aria-current="page"' : ''}>${p.label}</a>`).join('\n    ')}
  </div>
</nav>`;
}

function layout(opts) {
  const scripts = ['/assets/js/core.js', ...(opts.scripts || []), '/assets/js/auth.js'];
  return fill(loadView('layout.html'), {
    title: esc(opts.title),
    description: esc(opts.description || ''),
    robots: opts.noindex
      ? '<meta name="robots" content="noindex,nofollow">'
      : '<meta name="robots" content="index,follow">',
    page: esc(opts.page || ''),
    panel: esc(opts.panel || ''),
    bodyClass: esc(opts.bodyClass || ''),
    v: esc(VERSION),
    updated: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][new Date().getMonth()] + ' ' + new Date().getFullYear(),
    header: opts.header || '',
    nav: opts.nav || '',
    content: opts.content || '',
    // version query busts the 1-hour static cache after a deploy
    scripts: scripts.map(s => `<script src="${s}?v=${VERSION}"></script>`).join('\n'),
  });
}

/* ---------------- page renderers ---------------- */
function renderPublic(pub) {
  return layout({
    title: pub.title,
    description: pub.description,
    page: pub.page,
    bodyClass: pub.bodyClass,
    header: publicHeader(pub.nav || pub.page),
    nav: '',
    content: loadView(pub.view),
    scripts: pub.scripts || [],
  });
}

function renderApp(panelKey) {
  const p = PANEL_MAP[panelKey];
  const content = `<main class="wrap" id="appMain">
  <div class="page-head no-print">
    <div>
      <h1>${esc(p.title)}</h1>
      <p>${esc(p.desc)}</p>
    </div>
  </div>
  <div id="guestBanner" class="guest-banner no-print" hidden></div>
  ${modeBar('advanced')}
  ${loadView('pages/' + panelKey + '.html')}
</main>`;
  return layout({
    title: `${p.title} — مستشار ضريبة القيمة المضافة — السعودية`,
    description: p.desc,
    page: 'app',
    panel: p.key,
    bodyClass: 'app-page',
    header: appHeader(),
    nav: appNav(p.key),
    content,
    scripts: p.scripts || [],
    noindex: true,
  });
}

function modeBar(active) {
  return `<div class="mode-switch no-print" role="group" aria-label="وضع الاستخدام">
    <a href="/app/simple" class="${active === 'simple' ? 'on' : ''}">الوضع البسيط</a>
    <a href="/app/profile" class="${active === 'advanced' ? 'on' : ''}">الوضع المتقدم</a>
  </div>`;
}

function renderToolPage(slug) {
  const t = TOOLS_SUBPAGES[slug];
  const content = `<main class="wrap" id="appMain">
  <div class="page-head no-print">
    <div>
      <h1>${esc(t.title)}</h1>
      <p>${esc(t.desc)}</p>
    </div>
  </div>
  <div id="guestBanner" class="guest-banner no-print" hidden></div>
  <p style="margin:10px 0 0"><a class="btn btn-sm" href="/app/tools">← كل الأدوات والمستندات</a></p>
  ${modeBar('advanced')}
  <section class="panel active" id="panel-tools">
${loadView('pages/tools/' + slug + '.html')}
  </section>
</main>`;
  return layout({
    title: `${t.title} — مستشار ضريبة القيمة المضافة — السعودية`,
    description: t.desc,
    page: 'app',
    panel: 'tools',
    bodyClass: 'app-page',
    header: appHeader(),
    nav: appNav('tools'),
    content,
    scripts: t.scripts || [],
    noindex: true,
  });
}

function renderSimplePage() {
  // The simple wizard reuses the advanced import engine verbatim (same
  // classification code = identical numbers): embed its markup hidden and
  // drive it via its own DOM (file input, mapping selects, impOut/totals).
  const engineInner = loadView('pages/import.html')
    .replace(/^<section[^>]*>\s*/, '')
    .replace(/<\/section>\s*$/, '');
  const simpleView = loadView('simple.html').replace('<!--ENGINE-->', () => `<div class="simple-engine" id="simpleEngine">\n${engineInner}\n</div>`);
  const content = `<main class="wrap" id="appMain">
  <div class="page-head no-print">
    <div>
      <h1>الوضع البسيط — من ملفاتك إلى نتيجتك</h1>
      <p>ارفع ملفات المبيعات والمشتريات، راجع أي مشاكل قبل النتيجة، ثم اعرض الضريبة والصافي في بطاقة واحدة — نفس محرك التصنيف في الوضع المتقدم تماماً.</p>
    </div>
  </div>
  <div id="guestBanner" class="guest-banner no-print" hidden></div>
  ${modeBar('simple')}
  <section class="panel active" id="panel-simple">
${simpleView}
  </section>
</main>`;
  return layout({
    title: 'الوضع البسيط — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'الوضع البسيط: ارفع كشوف المبيعات والمشتريات (Excel/CSV/PDF) فيُصنَّف محلياً داخل متصفحك، تراجع الأخطاء أولاً، ثم تظهر ضريبة المخرجات والمدخلات والصافي مع موعد الاستحقاق.',
    page: 'app',
    panel: 'simple',
    bodyClass: 'app-page',
    header: appHeader(),
    nav: appNav('simple'),
    content,
    scripts: ['/assets/js/vendor/xlsx.full.min.js', '/assets/js/vendor/pdf.min.js', '/assets/js/import.js', '/assets/js/simple.js'],
    noindex: true,
  });
}

function renderNotFound() {
  return layout({
    title: 'الصفحة غير موجودة — مستشار ضريبة القيمة المضافة — السعودية',
    description: 'الصفحة المطلوبة غير موجودة.',
    page: 'notfound',
    bodyClass: 'public-page',
    header: publicHeader(''),
    nav: '',
    content: loadView('404.html'),
    scripts: [],
    noindex: true,
  });
}

/* ---------------- HTTP helpers ---------------- */
function sendHtml(req, res, status, html) {
  const buf = Buffer.from(html, 'utf8');
  const etag = `"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 22)}"`;
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'ETag': etag,
    'Vary': 'Accept-Encoding',
  };
  if (status === 200 && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function redirect(res, status, location) {
  res.writeHead(status, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/**
 * Handle a page route. Returns true when the response was sent.
 * ctx: { hasSession: boolean }
 */
function route(req, res, url, ctx) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const rawPath = url.pathname;
  const pathname = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  if (pathname === '/index.html') { redirect(res, 301, '/'); return true; }
  if (pathname === '/app') { redirect(res, 302, '/app/profile'); return true; }

  const toolMatch = pathname.match(/^\/app\/tools\/([a-z-]+)$/);
  if (toolMatch && TOOLS_SUBPAGES[toolMatch[1]]) {
    sendHtml(req, res, 200, renderToolPage(toolMatch[1]));
    return true;
  }

  if (pathname === '/app/simple') {
    sendHtml(req, res, 200, renderSimplePage());
    return true;
  }

  const appMatch = pathname.match(/^\/app\/([a-z]+)$/);
  if (appMatch && PANEL_MAP[appMatch[1]]) {
    const key = appMatch[1];
    if (!ctx || !ctx.hasSession) {
      if (PANEL_MAP[key].auth) {
        redirect(res, 302, '/login?next=' + encodeURIComponent('/app/' + key));
        return true;
      }
    }
    sendHtml(req, res, 200, renderApp(key));
    return true;
  }

  const pub = PUBLIC_PAGES[pathname];
  if (pub) {
    if (pub.guestOnly && ctx && ctx.hasSession) {
      redirect(res, 302, '/app/account');
      return true;
    }
    sendHtml(req, res, 200, renderPublic(pub));
    return true;
  }
  return false;
}

function notFound(req, res) {
  sendHtml(req, res, 404, renderNotFound());
}

module.exports = { route, notFound, PANELS, PANEL_MAP, TOOLS_SUBPAGES, PUBLIC_PAGES };
