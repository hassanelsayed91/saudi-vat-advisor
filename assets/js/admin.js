/* Saudi VAT Advisor — admin dashboard (/admin). Token is sent as the
   x-admin-token header only; kept in sessionStorage when the admin asks. */
(function () {
  const $ = id => document.getElementById(id);
  const fmtNum = n => (Math.round(+n || 0)).toLocaleString('en-US');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let token = '';

  function render(d) {
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('admVisitsTotal', fmtNum(d.visitsTotal));
    set('admVisitsToday', fmtNum(d.visitsToday));
    set('admUsers', fmtNum(d.users));
    set('admCompanies', fmtNum(d.companies));
    set('admRecords', fmtNum(d.records));
    set('admCodes', fmtNum(d.codes));
    set('admCodesUsed', 'المستخدم منها: ' + fmtNum(d.codesUsed));
    const plans = d.plans || {};
    set('admPlans', Object.entries(plans).map(([k, v]) => k + ': ' + fmtNum(v)).join(' · ') || 'لا مستخدمين بعد');
    set('admVersion', d.version || '—');
    const up = +d.uptimeSeconds || 0;
    set('admUptime', Math.floor(up / 86400) + ' يوم و' + Math.floor((up % 86400) / 3600) + ' ساعة');
    set('admDbSize', d.dbBytes ? (d.dbBytes / 1024).toFixed(1) + ' KB' : '—');
    const rows = (d.visitsByPath || []).map(v =>
      `<tr><td><span class="num">${esc(v.path)}</span></td><td class="num">${fmtNum(v.count)}</td></tr>`).join('');
    $('admByPath').innerHTML = rows || '<tr><td colspan="2">لا زيارات مسجلة بعد</td></tr>';
    const days = d.visitsLast7Days || [];
    const max = Math.max(1, ...days.map(x => +x.total || 0));
    $('admDays').innerHTML = days.length ? days.map(x =>
      `<div style="display:grid;grid-template-columns:104px 1fr 64px;gap:8px;align-items:center;margin-top:6px;font-size:13px">
        <span class="num">${esc(x.date)}</span>
        <span style="height:10px;background:var(--track);border-radius:99px;overflow:hidden"><span style="display:block;height:100%;width:${Math.round(((+x.total || 0) / max) * 100)}%;background:var(--grad)"></span></span>
        <b class="num">${fmtNum(x.total)}</b></div>`).join('')
      : '<p class="sub">لا بيانات بعد — ستظهر أول زيارات اليوم هنا.</p>';
    $('admStats').hidden = false;
    const lo = $('admLogout'); if (lo) lo.style.display = '';
  }

  async function load(tok) {
    token = tok;
    const err = $('admError');
    err.innerHTML = '';
    try {
      const res = await fetch('/api/admin/stats', { headers: { 'x-admin-token': tok } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('خطأ ' + res.status));
      render(data);
    } catch (e) {
      err.innerHTML = `<div class="result bad" style="margin-top:8px"><b>تعذّر التحميل:</b> ${esc(e.message)} — تأكد من الرمز ثم حاول مجدداً.</div>`;
      $('admStats').hidden = true;
    }
  }

  const form = $('admForm');
  if (form) form.addEventListener('submit', ev => {
    ev.preventDefault();
    const tok = $('admToken').value.trim();
    if (!tok) { $('admError').innerHTML = '<div class="result warn" style="margin-top:8px"><b>أدخل رمز الإدارة أولاً.</b></div>'; return; }
    try {
      if ($('admRemember').checked) sessionStorage.setItem('vatAdminToken', tok);
      else sessionStorage.removeItem('vatAdminToken');
    } catch (e) { /* sessionStorage unavailable */ }
    load(tok);
  });
  const refresh = $('admRefresh');
  if (refresh) refresh.addEventListener('click', () => { if (token) load(token); });
  const logout = $('admLogout');
  if (logout) logout.addEventListener('click', () => {
    token = '';
    try { sessionStorage.removeItem('vatAdminToken'); } catch (e) {}
    $('admToken').value = '';
    $('admStats').hidden = true;
    logout.style.display = 'none';
    $('admError').innerHTML = '';
  });

  try {
    const saved = sessionStorage.getItem('vatAdminToken');
    if (saved) { $('admToken').value = saved; $('admRemember').checked = true; load(saved); }
  } catch (e) { /* ignore */ }
})();
