/* Saudi VAT Advisor — Auth, plans & cloud sync (talks to server/server.js).
   Works in two modes:
   1) Full mode: site served by the Node server -> real accounts, plans, sync.
   2) Static demo: API calls fail gracefully; local tools keep working.

   Pages are separate now: /login and /register are real pages, /pricing holds
   the plans + redeem box, and /app/account is the workspace account panel.
   Auth-required actions redirect to /login?next=… instead of opening a modal. */
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let currentUser = null, currentUsage = null, currentCompanies = [], currentRecords = [];
  let plansCache = null, guestTipShownAt = 0;
  let authReady = false, pendingTracks = [];

  async function api(path, opts = {}) {
    const res = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || ('HTTP ' + res.status)); e.status = res.status; e.data = data; e.code = data.code; throw e; }
    return data;
  }
  function toast2(msg) { if (typeof toast === 'function') toast(msg); else alert(msg); }

  /* ---------- navigation between public pages ---------- */
  function loginUrl(next) { return '/login' + (next ? '?next=' + encodeURIComponent(next) : ''); }
  function registerUrl(next) { return '/register' + (next ? '?next=' + encodeURIComponent(next) : ''); }
  function currentNext() {
    const p = location.pathname + location.search;
    if (p.indexOf('/app/') === 0 || p === '/pricing') return p;
    return '';
  }
  function goAuth(which, next) {
    location.href = (which === 'register' ? registerUrl(next) : loginUrl(next));
  }
  function safeNext() {
    let next = new URLSearchParams(location.search).get('next') || '';
    if (!/^\/(?!\/)[^\s\\]*$/.test(next)) next = '';
    return next;
  }

  /* ---------- fallback plans (if /api/plans unavailable) ---------- */
  const FALLBACK_PLANS = [
    { key: 'trial', name: 'التجريبية المجانية', tagline: 'مجاني 30 يوماً من إنشاء الحساب — كل الأدوات', monthlySAR: 0, yearlySAR: 0, limits: { companies: 1, invoiceAuditsPerMonth: 100, lettersPerMonth: 50, returnsPerMonth: 20 }, features: ['كل أدوات الإقرار والتدقيق والخطابات والأدوات', 'شركة واحدة محفوظة سحابياً', 'فريق بأدوار وصلاحيات'] },
    { key: 'pro', name: 'الاحترافية Pro', tagline: 'للمنشآت الصغيرة والمتوسطة النشطة', monthlySAR: 99, yearlySAR: 990, limits: { companies: 3, invoiceAuditsPerMonth: 1000, lettersPerMonth: 500, returnsPerMonth: 200 }, features: ['حتى 3 شركات', 'حفظ ومزامنة سحابية كاملة', 'سجل كامل للأعمال', 'تنبيهات المواعيد والغرامات'] },
    { key: 'business', name: 'الأعمال Business', tagline: 'للشركات الكبيرة والمكاتب المحاسبية', monthlySAR: 249, yearlySAR: 2490, limits: { companies: 999, invoiceAuditsPerMonth: 99999, lettersPerMonth: 99999, returnsPerMonth: 99999 }, features: ['شركات غير محدودة', 'تقارير مجمعة وتصدير', 'فريق بأدوار وصلاحيات', 'دعم أولوية'] },
  ];

  /* ---------- topbar auth area + guest banner ---------- */
  function renderAuthArea() {
    const box = $('authArea');
    if (box) {
      if (currentUser) {
        box.innerHTML = `
          <span class="badge b-ok" title="باقتك الحالية">${esc(currentUser.planName)}</span>
          <a class="btn btn-sm" href="/app/account" id="goAccountBtn">${esc((currentUser.name || '').split(' ')[0])} — حسابي</a>
          <button class="btn btn-sm btn-danger" id="logoutBtn" type="button">خروج</button>`;
        const lb = $('logoutBtn'); if (lb) lb.onclick = logout;
      } else {
        const next = currentNext();
        box.innerHTML = `
          <a class="btn btn-sm" id="openLoginBtn" href="${loginUrl(next)}">تسجيل الدخول</a>
          <a class="btn btn-sm btn-gold" id="openRegisterBtn" href="${registerUrl(next)}">إنشاء حساب مجاني</a>`;
      }
    }
    renderSavePill();
    const afl = $('adminFootLink'); if (afl) afl.style.display = currentUser ? '' : 'none';
    renderGuestBanner();
    renderTour();
  }

  function renderSavePill() {
    const main = $('savePillMain'), sub = $('savePillSub');
    if (!main || !sub) return;
    if (currentUser) { main.textContent = 'حفظ تلقائي'; sub.textContent = 'على جهازك وحسابك السحابي'; }
    else { main.textContent = 'حفظ على جهازك'; sub.textContent = 'بياناتك محفوظة على هذا الجهاز فقط'; }
  }

  function renderGuestBanner() {
    const el = $('guestBanner'); if (!el) return;
    if (currentUser) {
      // Trial-expiry reminder (in-site only — no mailer is configured):
      // warn within the last 7 days, stronger within the last 2.
      const d = +currentUser.trialDaysLeft || 0;
      let dismissed = false;
      try { dismissed = sessionStorage.getItem('vatTrialBannerDismissed') === '1'; } catch (e) {}
      if (currentUser.effectivePlan === 'trial' && d >= 0 && d <= 7 && !dismissed) {
        el.hidden = false;
        el.innerHTML = `<span><b>${d <= 2 ? 'تنبيه أخير:' : 'تذكير:'}</b> متبقي <b class="num">${d}</b> ${d === 1 ? 'يوم' : 'أيام'} على انتهاء تجربتك المجانية — بعدها تنتقل للباقة المجانية المحدودة دون فقدان بياناتك. للاشتراك راسلنا على <a href="mailto:acc.hassan.2012@gmail.com">acc.hassan.2012@gmail.com</a> وسنرسل كود التفعيل.</span>
          <span class="guest-actions"><a class="btn btn-sm btn-primary" href="/pricing">الباقات والاشتراك</a><button class="btn btn-sm" id="trialDismiss" type="button">لاحقاً</button></span>`;
        const db = $('trialDismiss');
        if (db) db.onclick = () => { try { sessionStorage.setItem('vatTrialBannerDismissed', '1'); } catch (e) {} el.hidden = true; el.innerHTML = ''; };
        return;
      }
      el.hidden = true; el.innerHTML = ''; return;
    }
    const next = currentNext();
    el.hidden = false;
    el.innerHTML = `<span><b>وضع الزائر:</b> بياناتك محفوظة على هذا الجهاز فقط — سجّل الدخول لحفظ بياناتك في حسابك والوصول إليها من أي جهاز.</span>
      <span class="guest-actions"><a class="btn btn-sm" href="${loginUrl(next)}">تسجيل الدخول</a><a class="btn btn-sm btn-primary" href="${registerUrl(next)}">إنشاء حساب مجاني</a></span>`;
  }

  /* First-login tour: 3 steps inside the workspace, skippable, shown once. */
  function renderTour() {
    const anchor = $('guestBanner');
    const existing = $('tourBanner');
    if (existing) existing.remove();
    if (!currentUser || !anchor) return;
    if (document.body.dataset.page !== 'app') return;
    let done = false;
    try { done = localStorage.getItem('vatTourDone') === '1'; } catch (e) {}
    if (done) return;
    const div = document.createElement('div');
    div.className = 'card';
    div.id = 'tourBanner';
    div.style.marginTop = '10px';
    div.innerHTML = `<b>جولة سريعة للبدء — 3 خطوات:</b>
      <ol style="margin:6px 0;padding-right:20px;line-height:1.9">
        <li>أكمل <a href="/app/profile">ملف المنشأة</a> لمعرفة فترتك الضريبية وحدود التسجيل.</li>
        <li>استورد كشف برنامجك المحاسبي من <a href="/app/import">صفحة الاستيراد</a> (أو أدخل أرقامك يدوياً)، وجرّب زر «بيانات تجريبية» في أي أداة قبل بياناتك الحقيقية.</li>
        <li>راجع وعبّئ <a href="/app/return">الإقرار الضريبي</a>، ثم قدّمه عبر بوابة الهيئة في موعده.</li>
      </ol>
      <div class="row" style="margin-top:2px"><button class="btn btn-primary btn-sm" id="tourDone" type="button">فهمت، ابدأ</button><button class="btn btn-sm" id="tourSkip" type="button">تخطي الجولة</button></div>`;
    anchor.after(div);
    const close = () => { try { localStorage.setItem('vatTourDone', '1'); } catch (e) {} div.remove(); };
    const doneBtn = $('tourDone'), skipBtn = $('tourSkip');
    if (doneBtn) doneBtn.onclick = close;
    if (skipBtn) skipBtn.onclick = close;
  }

  /* ---------- login / register page forms ---------- */
  function authError(e, fallback) {
    const msg = $('authMsg'); if (!msg) return;
    msg.innerHTML = `<div class="result bad" style="margin-top:12px"><b>${esc(e.message || fallback)}</b></div>`;
    if (e.status === 501 || e.status === 503 || e.message === 'Failed to fetch' || /fetch/i.test(e.message || '') || !e.status) {
      msg.innerHTML += `<div class="note">يبدو أن خادم التطبيق غير متصل (وضع المعاينة الثابت). لتشغيل الحسابات الحقيقية شغّل الخادم: <span class="num">node server/server.js</span> — الأدوات تعمل محلياً بدون حساب في الوقت الحالي.</div>`;
    }
  }
  async function onLogin(ev) {
    ev.preventDefault();
    const msg = $('authMsg'); if (msg) msg.innerHTML = '';
    const btn = ev.target.querySelector('button[type="submit"]'); if (btn) btn.disabled = true;
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: $('loginEmail').value, password: $('loginPass').value }) });
      currentUser = data.user; currentUsage = data.usage; currentCompanies = data.companies || [];
      afterAuth('مرحباً بعودتك، ' + currentUser.name);
    } catch (e) { authError(e, 'تعذر تسجيل الدخول'); if (btn) btn.disabled = false; }
  }
  async function onRegister(ev) {
    ev.preventDefault();
    const msg = $('authMsg'); if (msg) msg.innerHTML = '';
    const btn = ev.target.querySelector('button[type="submit"]'); if (btn) btn.disabled = true;
    try {
      const data = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: $('regName').value, email: $('regEmail').value, password: $('regPass').value, companyName: $('regCompany').value }) });
      currentUser = data.user; currentUsage = data.usage; currentCompanies = data.companies || [];
      afterAuth('تم إنشاء حسابك — فترتك المجانية (30 يوماً) بدأت الآن');
    } catch (e) { authError(e, 'تعذر إنشاء الحساب'); if (btn) btn.disabled = false; }
  }
  function clearAccountFields() {
    ['newCoName', 'newCoVat', 'newCoSupplies', 'teamEmail', 'pwCurrent', 'pwNew'].forEach(id => { const el = $(id); if (el) el.value = ''; });
    const tr = $('teamRole'); if (tr) tr.value = 'admin';
    try { saveValues({ newCoName: '', newCoVat: '', newCoSupplies: '', teamEmail: '' }); } catch (e) { /* storage unavailable */ }
  }

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {}
    currentUser = null; currentUsage = null; currentCompanies = []; currentRecords = [];
    clearAccountFields();
    renderAuthArea(); renderAccount();
    if (typeof renderPlans === 'function') renderPlans(plansCache || FALLBACK_PLANS);
    toast2('تم تسجيل الخروج');
    if (document.body.dataset.page === 'account') location.href = '/';
  }
  function afterAuth(msg) {
    renderAuthArea(); renderAccount();
    renderPlans(plansCache || FALLBACK_PLANS);
    toast2(msg);
    const dest = safeNext() || '/app/account';
    setTimeout(() => { location.href = dest; }, 250);
  }
  function loadFirstCompanyIntoForm() {
    const c = currentCompanies[0]; if (!c) return;
    if (!$('coName')) return; // only the profile page holds the company fields
    $('coName').value = c.name || '';
    $('coVat').value = c.vat || '';
    $('coSupplies').value = c.annualSupplies || '';
    $('coActivity').value = c.activity || 'general';
    if ($('coSupplies').value && $('profileCalc')) $('profileCalc').click();
  }

  /* ---------- account panel (/app/account) ---------- */
  function trialTotalDays(u) { return Math.round(((u.trialEndsAt || 0) - (u.createdAt || 0)) / 86400000) || 30; }
  function trialSuffix() {
    return trialTotalDays(currentUser) === 30
      ? 'من أصل 30 يوماً'
      : '(بمدتها الأصلية قبل تحديث سياسة التجربة إلى 30 يوماً)';
  }
  function planBadge() {
    if (!currentUser) return '';
    let extra = '';
    if (currentUser.effectivePlan === 'trial') extra = ` — متبقي ${currentUser.trialDaysLeft} يوم`;
    else if (currentUser.planExpiresAt) extra = ' — حتى ' + new Date(currentUser.planExpiresAt).toLocaleDateString('ar-SA');
    return `<span class="badge b-ok">${esc(currentUser.planName)}${extra}</span>`;
  }
  function renderPlanStatus() {
    const box = $('planStatusBox'); if (!box) return;
    if (!currentUser) {
      box.innerHTML = `<div class="result"><b>ابدأ مجاناً 30 يوماً</b> — كل الأدوات متاحة بدون بطاقة ائتمان. أنشئ حسابك أولاً ثم اختر الباقة المناسبة عند انتهاء التجربة.
        <div class="row"><a class="btn btn-primary" href="${registerUrl('')}">إنشاء حساب مجاني</a><a class="btn" href="${loginUrl('/pricing')}">لدي حساب — دخول</a></div></div>`;
      return;
    }
    const lim = currentUser.limits || {};
    box.innerHTML = `<div class="result">
      <b>${esc(currentUser.name)}</b> — باقتك الحالية: ${planBadge()}
      <div class="help">${currentUser.effectivePlan === 'trial' ? `فترة التجربة المجانية: متبقي <b>${currentUser.trialDaysLeft} يوم</b> ${trialSuffix()}.` : currentUser.effectivePlan === 'free' ? 'فترة التجربة انتهت — أنت على الباقة الأساسية المحدودة.' : 'اشتراكك مفعّل.'}
      · الشركات: ${lim.companies >= 999 ? 'بدون حد' : (lim.companies || 0)} · تدقيق الفواتير شهرياً: ${lim.invoiceAuditsPerMonth >= 99999 ? 'بدون حد' : (lim.invoiceAuditsPerMonth || 0)}</div>
      <div class="row"><a class="btn" href="/app/account">إدارة حسابي</a><a class="btn" href="/app/profile">ملف المنشأة</a></div>
    </div>`;
  }
  function renderAccount() {
    renderPlanStatus();
    const box = $('accountBox'); if (!box) return;
    if (!currentUser) {
      box.innerHTML = `<div class="result warn"><b>ليس لديك حساب بعد.</b><br>أنشئ حساباً مجانياً لتحصل على <b>30 يوماً مجانية</b> كاملة الأدوات: حفظ شركتك وإقراراتك وتقارير فواتيرك وخطاباتك سحابياً والوصول إليها من أي جهاز.<br>
      <div class="row"><a class="btn btn-primary" href="${registerUrl('/app/account')}">إنشاء حساب مجاني</a>
      <a class="btn" href="${loginUrl('/app/account')}">لدي حساب — دخول</a></div></div>`;
      if ($('companiesList')) $('companiesList').innerHTML = '<p class="sub">سجل دخولك لإدارة شركاتك من هنا.</p>';
      if ($('recordsList')) $('recordsList').innerHTML = '<p class="sub">إقراراتك وتقارير فواتيرك وخطاباتك المحفوظة ستظهر هنا.</p>';
      if ($('securityCard')) $('securityCard').style.display = 'none';
      ['coFormCard', 'teamCard'].forEach(id => { const c = $(id); if (c) c.style.display = 'none'; });
      const tcs = $('teamCompany'); if (tcs) tcs.innerHTML = '';
      const tm = $('teamMembers'); if (tm) tm.innerHTML = '';
      clearAccountFields();
      renderTeam();
      return;
    }
    ['coFormCard', 'teamCard'].forEach(id => { const c = $(id); if (c) c.style.display = ''; });
    if ($('securityCard')) $('securityCard').style.display = '';
    const lim = currentUser.limits || {};
    const u = currentUsage || {};
    const bar = (used, max) => { const pct = max >= 99999 ? 100 : Math.min(100, Math.round((used || 0) / Math.max(1, max) * 100)); return `<div class="progress"><div style="width:${pct}%"></div></div>`; };
    box.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-top:0">
        <div><b style="font-size:20px">${esc(currentUser.name)}</b><br><span class="help">${esc(currentUser.email)} — عضو منذ ${new Date(currentUser.createdAt).toLocaleDateString('ar-SA')}</span></div>
        ${planBadge()}
      </div>
      ${currentUser.effectivePlan === 'trial' ? `<div class="note">فترة التجربة المجانية: متبقي <b>${currentUser.trialDaysLeft} يوم</b> ${trialSuffix()}. قبل انتهائها يمكنك التفعيل عبر كود أو بوابة الدفع (قريباً) — وبدون تفعيل تنتقل تلقائياً للباقة الأساسية المجانية المحدودة. <a href="/pricing">عرض الباقات والتفعيل</a></div>` : ''}
      ${currentUser.effectivePlan === 'free' ? `<div class="result warn"><b>انتهت فترتك المجانية التجريبية.</b> أنت الآن على الباقة الأساسية المحدودة. فعّل Pro أو Business من <a href="/pricing">صفحة الباقات والاشتراك</a> لاستعادة الحدود الكاملة.</div>` : ''}
      <div class="grid3" style="margin-top:14px">
        <div><b>شركات محفوظة</b><div class="help">${currentCompanies.length} / ${lim.companies >= 999 ? 'بدون حد' : lim.companies}</div>${bar(currentCompanies.length, lim.companies)}</div>
        <div><b>تدقيق فواتير هذا الشهر</b><div class="help">${u.invoiceAudits || 0} / ${lim.invoiceAuditsPerMonth >= 99999 ? 'بدون حد' : lim.invoiceAuditsPerMonth}</div>${bar(u.invoiceAudits, lim.invoiceAuditsPerMonth)}</div>
        <div><b>خطابات هذا الشهر</b><div class="help">${u.letters || 0} / ${lim.lettersPerMonth >= 99999 ? 'بدون حد' : lim.lettersPerMonth}</div>${bar(u.letters, lim.lettersPerMonth)}</div>
      </div>
      <div class="help">إقرارات محفوظة هذا الشهر: ${u.returns || 0} / ${lim.returnsPerMonth >= 99999 ? 'بدون حد' : lim.returnsPerMonth}</div>`;
    renderCompanies(); renderRecords(); renderTeam();
  }
  function renderCompanies() {
    const el = $('companiesList'); if (!el) return;
    if (!currentCompanies.length) { el.innerHTML = '<p class="sub">لا شركات محفوظة بعد — أضف شركتك بالأسفل أو من صفحة «ملف المنشأة».</p>'; return; }
    el.innerHTML = '<table><tr><th>المنشأة</th><th>الرقم الضريبي</th><th>التوريدات السنوية</th><th>إجراءات</th></tr>' +
      currentCompanies.map(c => `<tr><td><b>${esc(c.name)}</b></td><td class="num">${esc(c.vat || '—')}</td><td class="num">${(+c.annualSupplies || 0).toLocaleString('en-US')} ريال</td>
        <td><button class="btn btn-sm" data-load-co="${c.id}" type="button">فتح في الملف</button> <button class="btn btn-sm btn-danger" data-del-co="${c.id}" type="button">حذف</button></td></tr>`).join('') + '</table>';
    el.querySelectorAll('[data-load-co]').forEach(b => b.onclick = () => {
      const c = currentCompanies.find(x => x.id === b.dataset.loadCo); if (!c) return;
      // hand the company over to /app/profile through the shared local store
      saveValues({ coName: c.name || '', coVat: c.vat || '', coSupplies: c.annualSupplies || '', coActivity: c.activity || 'general' });
      location.href = '/app/profile';
    });
    el.querySelectorAll('[data-del-co]').forEach(b => b.onclick = async () => {
      try { await api('/api/companies/' + b.dataset.delCo, { method: 'DELETE' }); await refreshMe(); toast2('تم حذف الشركة'); } catch (e) { toast2(e.message); }
    });
  }
  const TYPE_LABEL = { return: 'إقرار ضريبي', invoice: 'تدقيق فاتورة', letter: 'خطاب ZATCA', expense: 'مصروف/فاتورة مورد', doc: 'مستند صادر' };
  const ROLE_LABEL = { owner: 'مالك', admin: 'مشرف', accountant: 'محاسب', viewer: 'مشاهد' };
  let billingCycle = 'monthly';
  function renderTeam() {
    const sel = $('teamCompany'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = currentCompanies.length
      ? currentCompanies.map(c => `<option value="${c.id}" ${c.id === cur ? 'selected' : ''}>${esc(c.name)} (${ROLE_LABEL[c.myRole] || c.myRole || ''})</option>`).join('')
      : '<option value="">لا شركات بعد — أضف شركة أولاً</option>';
    const co = currentCompanies.find(c => c.id === sel.value);
    const box = $('teamMembers'); if (!box) return;
    if (!co) { box.innerHTML = '<p class="sub">أضف شركة من قسم «شركاتي» لتتمكن من دعوة فريقك.</p>'; return; }
    const mem = co.members || [];
    box.innerHTML = `<b>أعضاء ${esc(co.name)}:</b>` + (mem.length
      ? '<table><tr><th>البريد</th><th>الدور</th><th>الحالة</th><th></th></tr>' + mem.map(m =>
        `<tr><td class="num">${esc(m.email)}</td><td>${ROLE_LABEL[m.role] || m.role}</td><td>${m.userId ? '<span class="badge b-ok">عضو مسجل</span>' : '<span class="badge b-warn">بانتظار التسجيل</span>'}</td>
         <td><button class="btn btn-sm btn-danger" data-team-del="${encodeURIComponent(m.email)}" type="button">إزالة</button></td></tr>`).join('') + '</table>'
      : '<p class="sub" style="margin-top:6px">لا أعضاء بعد سوى المالك.</p>');
    box.querySelectorAll('[data-team-del]').forEach(b => b.onclick = async () => {
      try { const d = await api(`/api/companies/${co.id}/members/${b.dataset.teamDel}`, { method: 'DELETE' }); currentCompanies = d.companies || currentCompanies; renderAccount(); toast2('تمت إزالة العضو'); }
      catch (e) { toast2(e.message); }
    });
  }
  function renderRecords() {
    const el = $('recordsList'); if (!el) return;
    if (!currentRecords.length) { el.innerHTML = '<p class="sub">لا سجلات محفوظة بعد. عدّ إقراراً أو دقّق فاتورة أو أنشئ خطاباً وسيُحفظ تلقائياً في حسابك.</p>'; return; }
    el.innerHTML = '<table><tr><th>النوع</th><th>العنوان</th><th>التاريخ</th><th></th></tr>' +
      currentRecords.slice(0, 30).map(r => `<tr><td><span class="badge b-info">${TYPE_LABEL[r.type] || r.type}</span></td><td>${esc(r.title || '—')}</td><td class="num">${new Date(r.createdAt).toLocaleDateString('ar-SA')}</td>
        <td><button class="btn btn-sm btn-danger" data-del-rec="${r.id}" type="button">حذف</button></td></tr>`).join('') + '</table>';
    el.querySelectorAll('[data-del-rec]').forEach(b => b.onclick = async () => {
      try { await api('/api/records/' + b.dataset.delRec, { method: 'DELETE' }); await refreshMe(); toast2('تم حذف السجل'); } catch (e) { toast2(e.message); }
    });
  }

  async function refreshMe() {
    try {
      const d = await api('/api/auth/me');
      currentUser = d.user; currentUsage = d.usage; currentCompanies = d.companies || []; currentRecords = d.records || [];
      if (currentUser && $('panel-profile')) loadFirstCompanyIntoForm();
    } catch (e) { currentUser = null; }
    renderAuthArea(); renderAccount();
  }

  /* ---------- plans / pricing (/pricing) ---------- */
  function fmtSAR(n) { return (+n || 0).toLocaleString('en-US'); }
  function renderPlans(plans) {
    const grid = $('plansGrid'); if (!grid) return;
    const show = plans.filter(pl => ['trial', 'pro', 'business'].includes(pl.key));
    const order = { trial: 0, pro: 1, business: 2 };
    show.sort((a, b) => order[a.key] - order[b.key]);
    grid.innerHTML = show.map(pl => {
      const isCurrent = currentUser && currentUser.effectivePlan === pl.key;
      let price, yearly;
      if (pl.key === 'trial') { price = 'مجاني 30 يوماً'; yearly = '<div class="help">بدون بطاقة ائتمان — ابدأ فوراً</div>'; }
      else if (billingCycle === 'yearly') {
        const inc = n => (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        price = `${inc(pl.yearlySAR * 1.15)} ريال/سنة شامل الضريبة`;
        yearly = `<div class="help">تُدفع دفعة واحدة سنوياً — توفير ${inc((pl.monthlySAR * 12 - pl.yearlySAR) * 1.15)} ريال شامل الضريبة مقارنة بالدفع الشهري</div>`;
      } else {
        const inc = n => (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        price = `${inc(pl.monthlySAR * 1.15)} ريال/شهر شامل الضريبة`;
        yearly = `<div class="help">أو ${inc(pl.yearlySAR * 1.15)} ريال سنوياً شامل الضريبة (وفّر ${inc((pl.monthlySAR * 12 - pl.yearlySAR) * 1.15)} ريال شامل الضريبة)</div>`;
      }
      return `<div class="card plan-card ${pl.key === 'pro' ? 'plan-featured' : ''}">
        ${pl.key === 'pro' ? '<span class="badge b-warn">الأكثر اختياراً للمنشآت</span>' : ''}
        <h3>${esc(pl.name)}</h3><p class="sub">${esc(pl.tagline)}</p>
        <div class="plan-price">${price}</div>${yearly}
        <ul>${(pl.features || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
        <div class="help">الحدود الشهرية: شركات ${pl.limits.companies >= 999 ? 'غير محدودة' : pl.limits.companies} · تدقيق فواتير ${pl.limits.invoiceAuditsPerMonth >= 99999 ? 'غير محدود' : pl.limits.invoiceAuditsPerMonth} · خطابات ${pl.limits.lettersPerMonth >= 99999 ? 'غير محدود' : pl.limits.lettersPerMonth} · إقرارات ${pl.limits.returnsPerMonth >= 99999 ? 'غير محدود' : pl.limits.returnsPerMonth}</div>
        <div class="row">${isCurrent ? '<span class="badge b-ok">باقتك الحالية</span>' :
          pl.key === 'trial' ? `<button class="btn btn-primary" type="button" data-plan-start="trial">ابدأ مجاناً 30 يوماً</button>` :
          `<button class="btn btn-primary" type="button" data-plan-buy="${pl.key}">الاشتراك في ${esc(pl.name)}</button>`}</div>
      </div>`;
    }).join('');
    grid.querySelectorAll('[data-plan-start]').forEach(b => b.onclick = () => goAuth('register', currentNext() || '/app/account'));
    grid.querySelectorAll('[data-plan-buy]').forEach(b => b.onclick = () => checkout(b.dataset.planBuy));
  }
  async function checkout(planKey) {
    if (!currentUser) { goAuth('login', '/pricing'); return; }
    try {
      const d = await api('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: planKey }) });
      if (d.checkoutUrl) window.location.href = d.checkoutUrl;
    } catch (e) {
      toast2(e.message || 'تعذر بدء الدفع');
      $('redeemBox')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  async function loadPlans() {
    try { const d = await api('/api/plans'); plansCache = d.plans; }
    catch (e) { plansCache = FALLBACK_PLANS; }
    renderPlans(plansCache || FALLBACK_PLANS);
  }

  /* ---------- cloud tracking hooks (dispatched from app.js / tools.js) ---------- */
  async function track(type, title, payload) {
    // Events fired while the page is still booting (e.g. an invoice audit or a
    // return computed from a handoff) wait until the session is known.
    if (!authReady) { pendingTracks.push({ type, title, payload }); return; }
    if (!currentUser) {
      const t = Date.now();
      if (t - guestTipShownAt > 60000) {
        guestTipShownAt = t;
        toast2('أنشئ حساباً مجانياً لحفظ هذا وحمايته سحابياً (30 يوماً مجانية)');
      }
      return;
    }
    try {
      await api('/api/records', { method: 'POST', body: JSON.stringify({ type, title, payload }) });
      await refreshMe();
    } catch (e) {
      if (e.code === 'PLAN_LIMIT') toast2(e.message);
    }
  }
  async function syncCompany(detail) {
    if (!currentUser || !detail || !detail.name) return;
    try {
      const d = await api('/api/companies', { method: 'POST', body: JSON.stringify(detail) });
      currentCompanies = d.companies || currentCompanies;
      renderAccount();
    } catch (e) { if (e.code === 'PLAN_LIMIT') toast2(e.message); }
  }
  window.addEventListener('vat:profile', e => syncCompany(e.detail));
  window.addEventListener('vat:return', e => track('return', e.detail.title, e.detail));
  window.addEventListener('vat:invoice', e => track('invoice', e.detail.title, e.detail));
  window.addEventListener('vat:letter', e => track('letter', e.detail.title, e.detail));
  window.addEventListener('vat:doc', e => track('doc', e.detail.title, e.detail));
  window.addEventListener('vat:expense', e => track('expense', e.detail.title, e.detail));

  /* ---------- wire up ---------- */
  onReady(async () => {
    renderAuthArea(); renderPlans(FALLBACK_PLANS); renderAccount();

    const loginForm = $('authLoginForm'); if (loginForm) loginForm.addEventListener('submit', onLogin);
    const regForm = $('authRegisterForm'); if (regForm) regForm.addEventListener('submit', onRegister);

    $('addCompanyBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('register', '/app/account'); return; }
      try {
        const d = await api('/api/companies', { method: 'POST', body: JSON.stringify({ name: $('newCoName').value, vat: $('newCoVat').value, annualSupplies: +$('newCoSupplies').value || 0, activity: 'general' }) });
        currentCompanies = d.companies || currentCompanies; $('newCoName').value = ''; $('newCoVat').value = ''; $('newCoSupplies').value = '';
        renderAccount(); toast2('تمت إضافة الشركة إلى حسابك');
      } catch (e) { toast2(e.message); }
    });

    $('redeemBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('login', '/pricing'); return; }
      try {
        const d = await api('/api/billing/redeem', { method: 'POST', body: JSON.stringify({ code: $('redeemCode').value }) });
        currentUser = d.user; if ($('redeemCode')) $('redeemCode').value = '';
        renderAuthArea(); renderAccount(); renderPlans(plansCache || FALLBACK_PLANS);
        toast2(d.message || 'تم التفعيل بنجاح');
      } catch (e) { toast2(e.message); }
    });
    $('billingToggle')?.querySelectorAll('button').forEach(b => b.onclick = () => {
      document.querySelectorAll('#billingToggle button').forEach(x => x.classList.toggle('on', x === b));
      billingCycle = b.dataset.bill;
      renderPlans(plansCache || FALLBACK_PLANS);
    });

    $('teamCompany')?.addEventListener('change', renderTeam);
    $('teamInviteBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('register', '/app/account'); return; }
      const coId = $('teamCompany').value;
      if (!coId) { toast2('اختر الشركة أولاً'); return; }
      try {
        const d = await api(`/api/companies/${coId}/members`, { method: 'POST', body: JSON.stringify({ email: $('teamEmail').value, role: $('teamRole').value }) });
        currentCompanies = d.companies || currentCompanies; $('teamEmail').value = '';
        renderAccount(); toast2(d.message || 'تمت إضافة العضو');
      } catch (e) { toast2(e.message); }
    });

    // any element with data-auth-open="login|register" navigates to the auth page
    document.addEventListener('click', ev => {
      const t = ev.target.closest('[data-auth-open]');
      if (t) { ev.preventDefault(); goAuth(t.dataset.authOpen || 'login', currentNext()); }
    });

    $('pwChangeBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('login', '/app/account'); return; }
      try {
        const d = await api('/api/account/password', { method: 'POST', body: JSON.stringify({ currentPassword: $('pwCurrent').value, newPassword: $('pwNew').value }) });
        $('pwCurrent').value = ''; $('pwNew').value = '';
        toast2(d.message || 'تم تغيير كلمة المرور');
      } catch (e) { toast2(e.message); }
    });
    $('exportDataBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('login', '/app/account'); return; }
      try {
        const d = await api('/api/account/export');
        const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'بياناتي-مستشار-ضريبة-القيمة-المضافة.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast2('تم تنزيل نسخة من بياناتك');
      } catch (e) { toast2(e.message); }
    });
    $('deleteAccountBtn')?.addEventListener('click', async () => {
      if (!currentUser) { goAuth('login', '/app/account'); return; }
      const pw = $('pwCurrent').value;
      if (!pw) { toast2('أدخل كلمة المرور الحالية في الخانة أعلاه أولاً لتأكيد الحذف'); $('pwCurrent').focus(); return; }
      if (!window.confirm('حذف الحساب نهائياً مع كل الشركات والسجلات؟ لا يمكن التراجع عن هذه العملية.')) return;
      try {
        await api('/api/account', { method: 'DELETE', body: JSON.stringify({ password: pw }) });
        currentUser = null; currentUsage = null; currentCompanies = []; currentRecords = [];
    clearAccountFields();
        $('pwCurrent').value = ''; $('pwNew').value = '';
        renderAuthArea(); renderAccount(); renderPlans(plansCache || FALLBACK_PLANS);
        toast2('تم حذف الحساب وكل بياناته');
        setTimeout(() => { location.href = '/'; }, 400);
      } catch (e) { toast2(e.message); }
    });

    await loadPlans();
    await refreshMe();
    authReady = true;
    if (plansCache) renderPlans(plansCache);
    const queued = pendingTracks; pendingTracks = [];
    queued.forEach(q => track(q.type, q.title, q.payload));

    // a return computed from an import/handoff on page load is saved once auth is known
    if (window.__vatPendingReturn) {
      const detail = window.__vatPendingReturn; delete window.__vatPendingReturn;
      window.dispatchEvent(new CustomEvent('vat:return', { detail }));
    }
  });

  // exposed for any legacy markup
  window.openAuthModal = goAuth;
})();
