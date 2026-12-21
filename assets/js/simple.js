/* Saudi VAT Advisor — Simple mode (/app/simple).
   Thin 3-step wizard over the SAME advanced import engine (import.js):
   files are fed to the engine's own file input, classification totals are
   read from window.__impTotals exactly as the advanced fill uses them, so
   simple numbers can never drift from advanced numbers for the same file.
   The engine markup is embedded hidden; it is only shown when the user
   chooses to fix column mapping here instead of the advanced workspace. */
(function () {
  const $ = id => document.getElementById(id);
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const fmt = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function toast2(m) { if (typeof toast === 'function') toast(m); else alert(m); }
  if (!$('simpleStep1') || !$('impFile')) return;

  const DECL = ['s15', 'sCit', 's0', 'sExp', 'sExempt', 'p15', 'pImp', 'pRcm', 'pExempt', 'pZero'];
  const BOX_LABELS = {
    s15: 'مبيعات خاضعة 15% (محلي)', sCit: 'مبيعات مواطنين — قطاعات مؤهلة', s0: 'مبيعات صفرية 0%',
    sExp: 'صادرات خارج دول التعاون', sExempt: 'مبيعات معفاة', p15: 'مشتريات محلية خاضعة 15%',
    pImp: 'استيراد بضائع — عند الجمارك', pRcm: 'استيراد خدمات — احتساب عكسي RCM',
    pExempt: 'مشتريات معفاة — تُستبعد من الإقرار', pZero: 'مشتريات صفرية — بلا ضريبة مدخلات',
  };
  const zeroTotals = () => { const t = {}; DECL.forEach(k => t[k] = { net: 0, vat: 0, count: 0 }); return t; };
  let state = { sales: null, purch: null, totals: null, issues: [], blocking: [], sample: false, busy: false };

  /* ---------- period ---------- */
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  function fillPeriods() {
    const type = $('simplePeriodType'), sel = $('simplePeriodSel'), yr = $('simpleYear');
    const now = new Date();
    yr.value = now.getFullYear();
    const fill = () => {
      sel.innerHTML = type.value === 'quarterly'
        ? [[1, 'الربع الأول (يناير–مارس)'], [2, 'الربع الثاني (أبريل–يونيو)'], [3, 'الربع الثالث (يوليو–سبتمبر)'], [4, 'الربع الرابع (أكتوبر–ديسمبر)']]
          .map(([v, l]) => `<option value="${v}">${l}</option>`).join('')
        : MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
      if (type.value === 'quarterly') sel.value = String(Math.floor(now.getMonth() / 3) + 1);
      else sel.value = String(now.getMonth() + 1);
    };
    type.addEventListener('change', fill);
    fill();
  }
  function periodRange() {
    const y = +($('simpleYear').value || new Date().getFullYear());
    let fromM, toM, label;
    if ($('simplePeriodType').value === 'quarterly') {
      const q = +$('simplePeriodSel').value || 1;
      fromM = (q - 1) * 3 + 1; toM = q * 3;
      label = 'الربع ' + ['الأول', 'الثاني', 'الثالث', 'الرابع'][q - 1] + ' ' + y;
    } else {
      const m = +$('simplePeriodSel').value || 1;
      fromM = m; toM = m;
      label = MONTHS[m - 1] + ' ' + y;
    }
    const from = new Date(y, fromM - 1, 1);
    const to = new Date(y, toM, 0);
    const due = new Date(y, toM, 1);
    due.setMonth(due.getMonth() + 1); due.setDate(0);
    const iso = d => d.toISOString().slice(0, 10);
    return { from: iso(from), to: iso(to), label, due_txt: due.getDate() + ' ' + MONTHS[due.getMonth()] + ' ' + due.getFullYear() };
  }
  function applyEnginePeriod() {
    const p = periodRange();
    const f = $('impDateFrom'), t = $('impDateTo');
    if (f) f.value = p.from;
    if (t) t.value = p.to;
    return p;
  }

  /* ---------- engine driving ---------- */
  const totalsKey = () => { try { return JSON.stringify(window.__impTotals || null); } catch (e) { return ''; } };
  function engineErrorText() {
    const out = $('impOut');
    const t = out ? out.innerText || '' : '';
    if (t.includes('تعذّرت قراءة الملف') || t.includes('صيغة غير مدعومة')) return 'تعذّرت قراءة الملف — تأكد أنه Excel/CSV/PDF سليم من برنامجك.';
    if (t.includes('يلزم عمود واحد على الأقل للمبلغ')) return 'لم يُطابَق عمود مبلغ (قبل الضريبة أو شامل) — عدّل مطابقة الأعمدة.';
    return '';
  }
  function feedEngine(file) {
    return new Promise(resolve => {
      const input = $('impFile');
      const before = totalsKey();
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
      } catch (e) { /* older browsers: fall through to the change dispatch below */ }
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const t0 = Date.now();
      const iv = setInterval(() => {
        const err = engineErrorText();
        const key = totalsKey();
        if (err) { clearInterval(iv); resolve({ error: err }); }
        else if (key !== 'null' && key !== before) {
          clearInterval(iv);
          resolve({ totals: JSON.parse(JSON.stringify(window.__impTotals)) });
        } else if (Date.now() - t0 > 25000) {
          clearInterval(iv);
          resolve({ error: 'انتهت مهلة قراءة الملف — جرّب ملفاً أصغر أو صدّره من جديد بصيغة Excel.' });
        }
      }, 120);
    });
  }
  function scrapeIssues() {
    const items = [...document.querySelectorAll('#impIssuesList .imp-issue, #impDetailsBox .imp-issue')].map(el => ({
      title: (el.querySelector('b')?.textContent || '').trim(),
      detail: (el.querySelector('small')?.textContent || '').trim(),
      level: el.classList.contains('err') ? 'err' : 'warn',
    })).filter(x => x.title);
    const num = id => { const el = $(id); return el ? (+(el.textContent.replace(/[^\d-]/g, '')) || 0) : 0; };
    const qtext = $('impQualityText') ? $('impQualityText').textContent : '';
    const oor = qtext.match(/استُبعدت (\d+) خارج نطاق التواريخ/);
    return {
      items,
      processed: num('qProcessed'), skipped: num('qSkipped'), unknown: num('qUnknown'),
      outOfRange: oor ? +oor[1] : 0,
    };
  }
  function setEngineSide(v) {
    const s = $('impSide');
    if (s) { s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }
  }

  async function processFiles() {
    applyEnginePeriod();
    const merged = zeroTotals();
    const issues = [];
    let processed = 0, skipped = 0, unknown = 0, outOfRange = 0;
    let readErrors = 0;
    const jobs = [];
    if (state.sales) jobs.push({ file: state.sales, side: state.purch ? 'sale' : 'mixed' });
    if (state.purch) jobs.push({ file: state.purch, side: state.sales ? 'purchase' : 'mixed' });
    for (const job of jobs) {
      setEngineSide(job.side);
      const res = await feedEngine(job.file);
      if (res.error) {
        readErrors++;
        issues.push({ title: 'تعذّرت معالجة: ' + job.file.name, detail: res.error, level: 'err', blocking: true });
        continue;
      }
      DECL.forEach(k => {
        const a = merged[k], b = res.totals[k];
        if (b) { a.net = r2(a.net + b.net); a.vat = r2(a.vat + b.vat); a.count += b.count; }
      });
      const sc = scrapeIssues();
      processed += sc.processed; skipped += sc.skipped; unknown += sc.unknown; outOfRange += sc.outOfRange;
      sc.items.forEach(it => issues.push({ ...it, blocking: false }));
    }
    if (unknown > 0) issues.push({
      title: unknown + ' صفوف نوعها غير محدد (بيع أم شراء؟)',
      detail: 'الملف لا يحتوي عمود نوع واضح — حدّد نوع السجلات في الوضع المتقدم أو عدّل المطابقة هنا.',
      level: 'err', blocking: true,
    });
    if (outOfRange > 0) issues.push({
      title: outOfRange + ' صفوف خارج الفترة المختارة',
      detail: 'استُبعدت تلقائياً من النتيجة — غيّر الفترة إن كانت التواريخ صحيحة.',
      level: 'warn', blocking: false,
    });
    if (processed === 0 && !readErrors) issues.push({
      title: 'لم يُصنَّف أي صف من ملفاتك',
      detail: 'تأكد من وجود عمود مبلغ (قبل الضريبة أو شامل) وصف عناوين في الأعلى.',
      level: 'err', blocking: true,
    });
    const seen = new Set(), uniq = [];
    issues.forEach(x => { const k = x.title; if (!seen.has(k)) { seen.add(k); uniq.push(x); } });
    state.totals = merged;
    state.issues = uniq;
    state.blocking = uniq.filter(x => x.blocking);
    state.stats = { processed, skipped, unknown, outOfRange };
    window.__impTotals = merged;
  }

  /* ---------- review (step 2) ---------- */
  function issueCard(x) {
    return `<div class="imp-issue ${x.level === 'err' ? 'err' : 'warn'}"><span class="badge ${x.level === 'err' ? 'b-bad' : 'b-warn'}">${x.level === 'err' ? 'يؤثر على النتيجة' : 'تنبيه'}</span><div><b>${esc(x.title)}</b>${x.detail ? '<small>' + esc(x.detail) + '</small>' : ''}</div></div>`;
  }
  function buildReview() {
    const t = state.totals || zeroTotals();
    const lines = DECL.filter(k => t[k].count > 0)
      .map(k => `<tr><td>${esc(BOX_LABELS[k])}</td><td class="num">${fmt(t[k].net)} ريال</td><td class="num">${t[k].count} سجل</td></tr>`).join('');
    $('simpleReviewSummary').innerHTML = `<table><tr><th>الخانة</th><th>المبلغ قبل الضريبة</th><th>عدد السجلات</th></tr>${lines || '<tr><td colspan="3">لا سجلات مصنّفة بعد</td></tr>'}</table>
      <div class="help">صفوف مصنّفة: ${state.stats ? state.stats.processed : 0} · متخطاة (بلا مبلغ): ${state.stats ? state.stats.skipped : 0}</div>`;
    const warnList = state.issues.filter(x => !x.blocking);
    $('simpleIssues').innerHTML = state.issues.length ? state.issues.map(issueCard).join('') : '';
    const hasBlocking = state.blocking.length > 0;
    $('simpleReviewOk').style.display = (!state.issues.length) ? '' : 'none';
    $('simpleOkActions').style.display = (!state.issues.length) ? '' : 'none';
    $('simpleBlocked').style.display = hasBlocking ? '' : 'none';
    $('simpleWarnActions').style.display = (!hasBlocking && warnList.length) ? '' : 'none';
    if (hasBlocking) $('simpleBlockedList').innerHTML = state.blocking.map(x => '• ' + esc(x.title)).join('<br>');
    $('simpleStep2').classList.remove('hidden');
    $('simpleStep2').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- result (step 3) ---------- */
  function netSplit(t) {
    const outVat = r2(t.s15.vat + t.sCit.vat + t.pRcm.vat);
    const inVat = r2(t.p15.vat + t.pImp.vat + t.pRcm.vat);
    return { outVat, inVat, net: r2(outVat - inVat) };
  }
  function buildResult(preliminary) {
    const t = state.totals || zeroTotals();
    const { outVat, inVat, net } = netSplit(t);
    const p = periodRange();
    $('resPeriod').textContent = 'الفترة الضريبية: ' + p.label;
    $('resOutVat').textContent = fmt(outVat) + ' ريال';
    $('resInVat').textContent = fmt(inVat) + ' ريال';
    const netEl = $('resNet');
    netEl.textContent = fmt(Math.abs(net)) + ' ريال';
    netEl.style.color = net < 0 ? 'var(--amber)' : 'var(--green)';
    $('resNetLabel').textContent = net > 0 ? 'مستحق السداد' : net < 0 ? 'قابل للاسترداد (رصيد دائن)' : 'صافي الضريبة';
    $('resDue').textContent = 'موعد الإقرار والسداد: ' + p.due_txt + ' (اليوم الأخير من الشهر التالي لنهاية الفترة)';
    $('simplePrelimBadge').style.display = preliminary ? '' : 'none';
    $('simpleResultBadge').style.display = state.sample ? '' : 'none';
    $('simpleStep2').classList.add('hidden');
    $('simpleStep3').classList.remove('hidden');
    $('simpleStep3').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function retValues() {
    const t = state.totals || zeroTotals();
    const values = {};
    const set = (k, v) => { values['ret_' + k] = v ? r2(v) : ''; };
    set('s15', t.s15.net); set('sCit', t.sCit.net); set('s0', t.s0.net);
    set('sExp', t.sExp.net); set('sExempt', t.sExempt.net);
    set('p15', t.p15.net); set('pImp', t.pImp.net); set('pRcm', t.pRcm.net);
    return values;
  }
  function gotoAdvanced() {
    if (!state.totals) return;
    handoffTo('return', retValues(), 'نُقلت أرقام الوضع البسيط إلى الوضع المتقدم — راجع الخانات ثم أكمل التصحيح هناك');
  }

  /* ---------- sample demo (labelled, clearable) ---------- */
  function buildDemoFile() {
    if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة بعد — تحقق من الاتصال.');
    const p = periodRange();
    const d0 = new Date(p.from + 'T00:00:00');
    const at = n => { const d = new Date(d0); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    const headers = ['تاريخ الفاتورة', 'نوع العملية', 'رقم الفاتورة', 'الطرف', 'الرقم الضريبي للطرف', 'الوصف', 'المبلغ قبل الضريبة', 'نسبة الضريبة %', 'قيمة الضريبة', 'الإجمالي الشامل'];
    const sales = [
      [at(2), 'بيع', 'INV-101', 'شركة النور', '310122393500003', 'مبيعات محلية', 12000, 15, 1800, 13800],
      [at(9), 'بيع', 'INV-102', 'شركة الأفق', '310123456700003', 'مبيعات محلية', 8000, 15, 1200, 9200],
      [at(16), 'بيع', 'EXP-9', 'عميل خليجي', '', 'صادرات خارج دول التعاون', 5000, 0, 0, 5000],
      [at(23), 'بيع', 'RENT-3', 'مستأجر سكني', '', 'إيجار عقار سكني — معفاة', 2000, 0, 0, 2000],
    ];
    const purch = [
      [at(5), 'شراء محلي', 'BILL-55', 'مؤسسة الخليج', '300123456700003', 'مواد خام', 8000, 15, 1200, 9200],
      [at(12), 'استيراد خدمات', 'SVC-9', 'شركة برمجيات أجنبية', '', 'خدمات مستوردة — احتساب عكسي', 1000, 15, 150, 1150],
    ];
    const wb = XLSX.utils.book_new();
    [['مبيعات', sales], ['مشتريات', purch]].forEach(([name, rows]) => {
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = headers.map(() => ({ wch: 18 }));
      XLSX.utils.book_append_sheet(wb, ws, name);
    });
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    return new File([buf], 'بيانات-تجريبية.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- wiring ---------- */
  function refreshProcessBtn() {
    const has = !!(state.sales || state.purch);
    $('simpleProcess').disabled = !has || state.busy;
    $('simpleClear1').style.display = has ? '' : 'none';
    $('simpleSampleBadge').style.display = state.sample ? '' : 'none';
  }
  function bindSlot(inputId, nameId, dropId, key) {
    const input = $(inputId), nameEl = $(nameId), drop = $(dropId);
    const setFile = f => {
      state[key] = f || null;
      if (key === 'sales' && f) state.sample = state.sample; // keep sample flag as-is
      nameEl.textContent = f ? f.name : '';
      refreshProcessBtn();
    };
    input.addEventListener('change', () => setFile(input.files && input.files[0]));
    if (drop) {
      drop.addEventListener('click', () => input.click());
      ['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('drag'); }));
      ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('drag'); }));
      drop.addEventListener('drop', ev => {
        ev.preventDefault();
        const f = ev.dataTransfer.files && ev.dataTransfer.files[0];
        if (!f) return;
        try { const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; } catch (e) {}
        setFile(f);
      });
    }
  }
  bindSlot('simpleSalesFile', 'simpleSalesName', 'simpleDropSales', 'sales');
  bindSlot('simplePurchFile', 'simplePurchName', 'simpleDropPurch', 'purch');

  $('simpleProcess').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    const btn = $('simpleProcess');
    btn.disabled = true; btn.textContent = 'جارٍ التصنيف…';
    try {
      await processFiles();
      buildReview();
    } catch (e) {
      toast2('حدث خطأ أثناء التصنيف: ' + e.message);
    } finally {
      state.busy = false;
      btn.disabled = !(state.sales || state.purch);
      btn.textContent = 'صنِّف وراجِع';
    }
  });

  $('simpleSample').addEventListener('click', async () => {
    try {
      state.sales = buildDemoFile();
      state.purch = null;
      state.sample = true;
      $('simpleSalesName').textContent = state.sales.name;
      $('simplePurchName').textContent = '';
      $('simplePurchFile').value = '';
      refreshProcessBtn();
      toast2('حُمّلت بيانات تجريبية معلّمة — اضغط «صنّف وراجع»');
    } catch (e) { toast2(e.message); }
  });

  $('simpleClear1').addEventListener('click', () => {
    state.sales = null; state.purch = null; state.sample = false;
    $('simpleSalesFile').value = ''; $('simplePurchFile').value = '';
    $('simpleSalesName').textContent = ''; $('simplePurchName').textContent = '';
    refreshProcessBtn();
  });

  const mappingBtns = ['simpleShowMapping', 'simpleShowMapping2'];
  mappingBtns.forEach(id => {
    const b = $(id);
    if (b) b.addEventListener('click', () => {
      const eng = $('simpleEngine');
      eng.classList.add('show');
      [1, 4, 5].forEach(n => { const p = $('impPane' + n); if (p) p.classList.add('hidden'); });
      [2, 3].forEach(n => { const p = $('impPane' + n); if (p) p.classList.remove('hidden'); });
      if (!$('simpleRecheck')) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary'; btn.id = 'simpleRecheck'; btn.type = 'button';
        btn.textContent = 'تم التصحيح — إعادة التحقق';
        const host = $('simpleBlocked').style.display !== 'none' ? $('simpleBlocked') : $('simpleWarnActions');
        const row = document.createElement('div');
        row.className = 'row'; row.appendChild(btn);
        host.appendChild(row);
        btn.addEventListener('click', async () => {
          eng.classList.remove('show');
          await processFiles();
          buildReview();
        });
      }
      eng.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  ['simpleFixAdvanced', 'simpleFixAdvanced2'].forEach(id => {
    const b = $(id);
    if (b) b.addEventListener('click', gotoAdvanced);
  });

  const cont = $('simpleContinue');
  if (cont) cont.addEventListener('click', () => buildResult(true));
  const showRes = $('simpleShowResult');
  if (showRes) showRes.addEventListener('click', () => buildResult(false));

  $('simpleDetails').addEventListener('click', gotoAdvanced);
  $('simpleExcel').addEventListener('click', () => {
    if (!window.XLSX) { toast2('مكتبة Excel غير محمّلة بعد — تحقق من الاتصال'); return; }
    const t = state.totals || zeroTotals();
    const { outVat, inVat, net } = netSplit(t);
    const p = periodRange();
    const rows = [['ملخص الوضع البسيط — ' + p.label], ['الخانة', 'القيمة قبل الضريبة (ريال)', 'الضريبة (ريال)']];
    DECL.forEach(k => rows.push([BOX_LABELS[k], r2(t[k].net), r2(t[k].vat)]));
    rows.push(['ضريبة المخرجات', '', outVat], ['ضريبة المدخلات القابلة للخصم', '', inVat], ['صافي الضريبة المستحق', '', net]);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 34 }, { wch: 24 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ملخص الإقرار');
    XLSX.writeFile(wb, 'ملخص-الوضع-البسيط.xlsx');
  });
  $('simplePdf').addEventListener('click', () => {
    document.body.classList.add('print-simple');
    window.print();
    setTimeout(() => document.body.classList.remove('print-simple'), 800);
  });
  $('simpleRestart').addEventListener('click', () => {
    state.sales = null; state.purch = null; state.totals = null; state.issues = []; state.blocking = []; state.sample = false;
    $('simpleSalesFile').value = ''; $('simplePurchFile').value = '';
    $('simpleSalesName').textContent = ''; $('simplePurchName').textContent = '';
    const eng = $('simpleEngine');
    if (eng) eng.classList.remove('show');
    const clr = $('impClearFile');
    if (clr) clr.click();
    $('simpleStep3').classList.add('hidden');
    $('simpleStep2').classList.add('hidden');
    $('simpleStep1').classList.remove('hidden');
    refreshProcessBtn();
    $('simpleStep1').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  fillPeriods();
  refreshProcessBtn();
})();
