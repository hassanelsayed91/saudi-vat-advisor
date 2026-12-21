/* Saudi VAT Advisor — shared core loaded on every page.
   Provides: DOM helper ($), number formatting, toast, localStorage persistence
   (merged across pages, never stores credentials or file paths), theme toggle,
   data-goto navigation and the cross-page handoff used when one tool fills
   another page's fields (import → return, QR → invoice, expenses → return). */
const $ = id => document.getElementById(id);
const fmt = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = n => Math.round(+n || 0).toLocaleString('en-US');
const r2 = n => Math.round((+n || 0) * 100) / 100;

const STORE_KEY = 'saudiVatAdvisorV1';
const HANDOFF_KEY = 'vatHandoffV1';
/* Never persist credentials or free-text letter drafts in localStorage. */
const NO_STORE_IDS = new Set(['loginEmail', 'loginPass', 'regName', 'regEmail', 'regPass', 'regCompany', 'pwCurrent', 'pwNew', 'teamEmail', 'redeemCode', 'letOut', 'ccPrice', 'ccQty', 'ccDisc', 'ccFx']);

function onReady(fn) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
  else fn();
}

function toast(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.style.display = 'none'; }, 2600);
}

function readStore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return d && typeof d === 'object' ? d : {};
  } catch (e) { return {}; }
}

/* Merge-and-save: only the fields present on the current page are updated,
   values saved by other pages are preserved (single-page-app used one page;
   now each tool lives on its own route). */
function save() {
  const data = readStore();
  document.querySelectorAll('input,select,textarea').forEach(el => {
    if (!el.id || NO_STORE_IDS.has(el.id)) return;
    if (el.type === 'file' || el.type === 'password') return;
    if (el.type === 'checkbox' || el.type === 'radio') { data['@' + el.id] = el.checked; return; }
    data[el.id] = el.value;
  });
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
    const s = $('saveState');
    if (s) s.textContent = 'تم الحفظ تلقائياً على جهازك — ' + new Date().toLocaleTimeString('ar-SA');
  } catch (e) { /* storage full / private mode */ }
}

/* Apply saved values to every matching field on the current page. */
function load() {
  const data = readStore();
  Object.entries(data).forEach(([key, v]) => {
    if (key.startsWith('@')) {
      const el = $(key.slice(1));
      if (el && (el.type === 'checkbox' || el.type === 'radio')) el.checked = !!v;
      return;
    }
    const el = $(key); if (!el) return;
    if (NO_STORE_IDS.has(key)) return; // never restore excluded fields (credentials, calc inputs)
    if (el.type === 'file' || el.type === 'password') return;
    if (el.type === 'checkbox' || el.type === 'radio') { el.checked = !!v; return; }
    el.value = v;
  });
}

/* Save specific values even when their fields are not on the current page. */
function saveValues(vals) {
  const data = readStore();
  Object.assign(data, vals || {});
  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) {}
}
function savedValue(id) { return readStore()[id]; }

/* Navigate to a workspace panel (kept as the single navigation helper used by
   auth.js / import.js / tools.js). Accepts 'return' or a full '/app/...' path. */
function showPanel(name) {
  const target = !name ? '/app/profile' : (String(name).charAt(0) === '/' ? String(name) : '/app/' + name);
  if (location.pathname === target) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  location.href = target;
}

/* Cross-page handoff: store values (+ optional toast note) and navigate to the
   destination panel; the destination consumes them once on load. */
function handoffTo(target, values, note) {
  try {
    localStorage.setItem(HANDOFF_KEY, JSON.stringify({ target, values: values || {}, note: note || '', ts: Date.now() }));
  } catch (e) {}
  location.href = '/app/' + target;
}
function consumeHandoff(target) {
  let raw = null;
  try {
    raw = localStorage.getItem(HANDOFF_KEY);
    if (raw) localStorage.removeItem(HANDOFF_KEY);
  } catch (e) { return null; }
  if (!raw) return null;
  try {
    const h = JSON.parse(raw);
    if (!h || h.target !== target || !(Date.now() - h.ts < 120000)) return null;
    const vals = h.values || {};
    Object.keys(vals).forEach(key => {
      const v = vals[key];
      if (key.startsWith('@')) {
        const el = $(key.slice(1));
        if (el && (el.type === 'checkbox' || el.type === 'radio')) el.checked = !!v;
        return;
      }
      const el = $(key);
      if (el) el.value = v == null ? '' : v;
    });
    return { values: vals, note: h.note || '' };
  } catch (e) { return null; }
}

/* ---------- theme + global wiring ---------- */
(function initCore() {
  const applyTheme = dark => {
    document.body.classList.toggle('dark', dark);
    const btn = $('themeToggle');
    if (btn) btn.textContent = dark ? '☀' : '☾';
  };
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem('vatTheme') || 'light'; } catch (e) {}
  if (document.body) applyTheme(savedTheme === 'dark');

  let saveTimer;
  onReady(() => {
    applyTheme(savedTheme === 'dark'); // body is guaranteed to exist here
    const btn = $('themeToggle');
    if (btn) btn.addEventListener('click', () => {
      const dark = !document.body.classList.contains('dark');
      applyTheme(dark);
      try { localStorage.setItem('vatTheme', dark ? 'dark' : 'light'); } catch (e) {}
    });

    document.addEventListener('input', () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); });
    document.addEventListener('change', save);

    const pp = $('printPageBtn');
    if (pp) pp.addEventListener('click', () => window.print());

    document.addEventListener('click', ev => {
      const g = ev.target.closest('[data-goto]');
      if (g) { ev.preventDefault(); showPanel(g.dataset.goto); }
    });

    load(); // runs before app.js / tools.js / auth.js own onReady handlers
  });
})();
