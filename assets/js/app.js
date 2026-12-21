/* Saudi VAT Advisor — workspace calculators & compliance tools:
   profile, VAT calculator, return, invoice audit, RCM/pro-rata, letters and
   due-date calculator. Each panel now lives on its own page (/app/<panel>),
   so every binding is guarded and init runs on DOMContentLoaded after
   core.js has applied saved values. Shared helpers ($, fmt, toast, save,
   load, consumeHandoff) come from core.js. */
const RATE = 0.15;

/* ---------- shared UI helpers ---------- */
function seg(id, cb) {
  const box = $(id); if (!box) return;
  box.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
    box.querySelectorAll('button').forEach(b => b.classList.remove('on'));
    btn.classList.add('on');
    if (cb) cb(btn.dataset.v);
  }));
}
function segVal(id) { return document.querySelector('#' + id + ' button.on')?.dataset.v; }
seg('basisSeg'); seg('calcMode'); seg('calcRate'); seg('invType');

/* ---------- Profile ---------- */
function updateVatHint(v) {
  const hint = $('vatHint'); if (!hint) return;
  hint.innerHTML = v.length === 15
    ? '<span class="badge b-ok">الرقم الضريبي مكتمل (15 رقماً)</span>'
    : `<span class="badge ${v.length ? 'b-warn' : 'b-info'}">${v.length} / 15 رقماً مدخلاً</span>`;
}
if ($('coVat')) {
  $('coVat').addEventListener('input', e => {
    const v = e.target.value.replace(/\D/g, '');
    e.target.value = v;
    updateVatHint(v);
  });
}
if ($('profileCalc')) {
  $('profileCalc').addEventListener('click', () => {
    const sup = +$('coSupplies').value || 0, act = $('coActivity').value, basis = segVal('basisSeg');
    if (!sup) { $('profileResult').innerHTML = '<div class="result bad"><b>أدخل رقم التوريدات السنوية الخاضعة للضريبة أولاً</b> — هو الرقم الذي يحدد التسجيل والفترة والأساس النقدي.</div>'; return; }
    let reg, regCls;
    if (sup >= 375000) { reg = 'تسجيل إلزامي — يجب التسجيل خلال 30 يوماً من تجاوز حد 375,000 ريال'; regCls = 'b-bad'; }
    else if (sup >= 187500) { reg = 'تسجيل اختياري متاح (بين 187,500 و375,000 ريال) — دراسة جدوى الخصم والاسترداد قبل الطلب'; regCls = 'b-warn'; }
    else { reg = 'غير ملزم بالتسجيل — التسجيل الاختياري ممكن بشروط الهيئة (وجود توريدات خاضعة/صفرية مؤهلة)'; regCls = 'b-info'; }
    const monthly = sup > 40000000;
    const period = monthly ? 'شهرية — لأن التوريدات تجاوزت 40 مليون ريال' : 'ربع سنوية — لأن التوريدات لا تتجاوز 40 مليون ريال';
    const cashOk = sup <= 5000000;
    const cash = cashOk
      ? (basis === 'cash' ? 'أنت على الأساس النقدي حالياً — تحقق من استمرار سريان موافقة الهيئة وشروطها' : 'مؤهل لطلب الأساس النقدي (توريداتك ≤ 5 ملايين ريال) — يحق لك الطلب من الهيئة')
      : 'غير مؤهل للأساس النقدي — الأساس النقدي مخصص لمن لا تتجاوز توريداتهم 5 ملايين ريال';
    $('profileTable').style.display = '';
    $('pt-reg').innerHTML = `<span class="badge ${regCls}">${reg}</span>`;
    $('pt-period').textContent = period;
    $('pt-due').innerHTML = monthly
      ? 'موعد الاستحقاق (التقديم والسداد): آخر يوم من الشهر التالي لنهاية كل شهر — نهاية الفترة أولاً، والاستحقاق بعده بشهر.'
      : 'موعد الاستحقاق (التقديم والسداد): آخر يوم من الشهر التالي لنهاية الربع — للربع الأول 30 أبريل، الثاني 31 يوليو، الثالث 31 أكتوبر، الرابع 31 يناير.';
    $('pt-cash').innerHTML = `<span class="badge ${cashOk ? 'b-ok' : 'b-bad'}">${cash}</span>`;
    let note = '';
    if (act === 'mixed') note = 'نشاطك مختلط: طبّق «الخصم النسبي» من صفحة الاحتساب العكسي — ضريبة المصروفات العامة تُخصم بنسبة الخضوع فقط، وتُسوَّى سنوياً.';
    if (act === 'exempt') note = '<b>نشاط معفى:</b> لا تخصم ضريبة المدخلات المرتبطة بالنشاط المعفى، وتصبح تكلفة نهائية. راجع جدوى التسجيل الاختياري إن كان لديك نشاط خاضع آخر.';
    if (act === 'zero') note = '<b>نشاط صفري:</b> النسبة 0% مع حق خصم واسترداد المدخلات — غالباً ينتج رصيد دائن يستحق طلب استرداده أو ترحيله.';
    if (act === 'realestate') note = '<b>عقارات RETT:</b> تصرفات العقارات تخضع لضريبة التصرفات العقارية 5% بنظام مستقل (تُسدد عند الإفراغ/التوثيق) ولا تعامل كتوريد خاضع لـ VAT — بينما تأجير العقارات تجارية خاضع 15% والسكني معفى.';
    const n = $('profileNote'); n.style.display = note ? '' : 'none'; n.innerHTML = note;
    $('profileResult').innerHTML = `<div class="result"><b class="big num">${fmt0(sup)} ريال</b> توريدات سنوية خاضعة<br><span class="badge ${regCls}">${reg}</span> <span class="badge b-ok">${period}</span></div>`;
    // keep the company name/VAT available to the letters page and other tools
    saveValues({ coName: $('coName').value, coVat: $('coVat').value });
    save(); toast('تم تحديث التحليل الضريبي للمنشأة');
    window.dispatchEvent(new CustomEvent('vat:profile', { detail: { name: $('coName').value.trim(), vat: $('coVat').value.trim(), annualSupplies: sup, activity: act, basis, periodType: monthly ? 'monthly' : 'quarterly' } }));
  });
}

/* ---------- Calculator ---------- */
const calcRates = { calcMode: 0 };
if ($('calcBtn')) {
  // Calculator inputs are never persisted (see NO_STORE_IDS in core.js).
  // Reset qty/disc AFTER core.js load() has applied any stale stored values,
  // so old saved quantities/discounts can never drift the results.
  onReady(() => {
    if ($('ccQty')) $('ccQty').value = 1;
    if ($('ccDisc')) $('ccDisc').value = 0;
  });
  $('calcBtn').addEventListener('click', () => {
    const mode = segVal('calcMode'), rk = segVal('calcRate');
    const price = +(String($('ccPrice').value || '').replace(/,/g, '')) || 0, qty = +$('ccQty').value || 1, disc = +$('ccDisc').value || 0;
    if (price <= 0) { $('calcOut').innerHTML = '<div class="result bad"><b>أدخل مبلغاً صحيحاً أكبر من صفر.</b></div>'; return; }
    const rate = rk === 'exempt' ? 0 : (+rk) / 100;
    let before, vat, total, formula;
    if (mode === 'ex') {
      before = r2(price * qty * (1 - disc / 100)); vat = r2(before * rate); total = r2(before + vat);
      formula = `قبل الضريبة = السعر × الكمية × (1 − الخصم)<br>الضريبة = قبل الضريبة × ${rate * 100}%`;
    } else {
      const gross = r2(price * qty * (1 - disc / 100)); const denom = 1 + rate;
      before = r2(gross / denom); vat = r2(gross - before); total = gross;
      formula = rate === 0 ? 'النسبة صفرية/معفاة — لا ضريبة تُستخرج' : `قبل الضريبة = الشامل ÷ ${denom}<br>الضريبة = الشامل − قبل الضريبة`;
    }
    const label = rk === 'exempt' ? 'توريد معفى — بدون ضريبة' : rk === '5' ? 'ضريبة تصرفات عقارية RETT بنسبة 5%' : rate === 0 ? 'توريد صفري (0%) — مع حق خصم المدخلات' : 'النسبة الأساسية 15%';
    const ccy = $('ccCcy') ? $('ccCcy').value : 'SAR', fx = ccy === 'SAR' ? 1 : (+($('ccFx') ? $('ccFx').value : 1) || 0);
    const fxRow = (ccy !== 'SAR' && fx > 0) ? `<tr><td>المعادل بالريال السعودي (× ${fx} ${ccy})</td><td class="num">${fmt(total * fx)} ريال (قبل الضريبة ${fmt(before * fx)} · الضريبة ${fmt(vat * fx)})</td></tr>` : '';
    $('calcOut').innerHTML = `<div class="result">
      <span class="badge b-info">${label}</span>
      <table>
        <tr><th>قبل الضريبة</th><td class="num">${fmt(before)} ريال</td></tr>
        <tr><th>الضريبة (${(+rate * 100).toFixed(0)}%)</th><td class="num">${fmt(vat)} ريال</td></tr>
        <tr class="total"><td>الإجمالي شامل الضريبة</td><td class="num">${fmt(total)} ريال</td></tr>
        ${fxRow}
      </table>
      <div class="note num">${formula}</div></div>`;
  });
  $('calcSample').addEventListener('click', () => {
    document.querySelector('#calcMode [data-v="in"]').click();
    document.querySelector('#calcRate [data-v="15"]').click();
    $('ccPrice').value = 1150; $('ccQty').value = 1; $('ccDisc').value = 0; save(); $('calcBtn').click();
  });
  const calcClear = $('calcClear');
  if (calcClear) calcClear.addEventListener('click', () => {
    $('ccPrice').value = ''; $('ccQty').value = 1; $('ccDisc').value = 0;
    $('calcOut').innerHTML = '<div class="result"><b>بانتظار الإدخال.</b><br><span>القاعدة: ضريبة المبلغ الشامل = المبلغ ÷ 1.15 × 15% — مثال: 1,150 ÷ 1.15 = 1,000 قبل الضريبة، والضريبة 150 ريالاً.</span></div>';
  });
}

/* ---------- Return ---------- */
const salesRows = [
  ['s15', 'المبيعات الخاضعة للنسبة الأساسية 15% (محلي)', '15%'],
  ['sCit', 'المبيعات للمواطنين في القطاعات المؤهلة نظاماً (سكني/تعليم/صحة...)', '15%'],
  ['s0', 'المبيعات الخاضعة للنسبة الصفرية 0% (محلية مؤهلة)', '0%'],
  ['sExp', 'الصادرات خارج دول مجلس التعاون الخليجي', '0%'],
  ['sExempt', 'المبيعات المعفاة من الضريبة', 'معفاة'],
];
const purchRows = [
  ['p15', 'المشتريات المحلية الخاضعة للنسبة الأساسية 15%'],
  ['pImp', 'استيراد بضائع خاضعة للضريبة — مسددة عند الجمارك (القيمة قبل الضريبة)'],
  ['pRcm', 'استيراد خدمات عبر آلية الاحتساب العكسي RCM (القيمة قبل الضريبة)'],
];
function buildTable(tbodyId, rows, withRate) {
  const tbody = $(tbodyId); if (!tbody) return;
  const header = withRate
    ? '<tr><th>البند</th><th>النسبة</th><th>القيمة قبل الضريبة (ريال)</th><th>الضريبة المحسوبة</th></tr>'
    : '<tr><th>البند</th><th>القيمة قبل الضريبة (ريال)</th><th>ضريبة المدخلات / المستحقة</th></tr>';
  tbody.innerHTML = header + rows.map(([id, label, rate]) => `
    <tr><td>${label}</td>${withRate ? `<td class="num">${rate}</td>` : ''}
    <td style="width:240px"><input type="number" min="0" step="0.01" id="ret_${id}" class="ret-field" placeholder="0.00"></td>
    <td class="num" id="retvat_${id}">—</td></tr>`).join('');
}
if ($('panel-return')) {
  buildTable('salesTable', salesRows, true);
  buildTable('purchTable', purchRows, false);
  document.querySelectorAll('.ret-field').forEach(i => i.addEventListener('input', liveReturnVat));
}
function rv(id) { const el = $(id); return el ? (+el.value || 0) : 0; }
function liveReturnVat() {
  const map = { s15: 15, sCit: 15, s0: 0, sExp: 0, p15: 15, pImp: 15, pRcm: 15 };
  Object.entries(map).forEach(([k, p]) => {
    const el = $('retvat_' + k);
    if (el) el.textContent = (k === 'sExempt') ? '—' : fmt(rv('ret_' + k) * p / 100) + ' ريال';
  });
  const cel = $('retvat_sExempt'); if (cel) cel.textContent = 'معفاة — 0';
}
liveReturnVat();

/* months select (shared with the due-date calculator on the guide page) */
const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
if ($('retMonth')) {
  $('retMonth').innerHTML = months.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
}
function syncReturnPeriodUI() {
  const quarterly = $('retPeriodType') && $('retPeriodType').value === 'quarterly';
  if ($('retQuarter')) $('retQuarter').style.display = quarterly ? '' : 'none';
  if ($('retMonth')) $('retMonth').style.display = quarterly ? 'none' : '';
}
if ($('retPeriodType')) $('retPeriodType').addEventListener('change', syncReturnPeriodUI);
/* Default period: the user's explicitly saved choice, otherwise the CURRENT
   period computed from today. Applied onReady (after core.js load() restores
   any stale saved field values) so first open never lands on a past quarter. */
const PERIOD_KEY = 'vatReturnPeriodV1';
function applyPeriodDefault() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null'); } catch (e) {}
  const n = new Date();
  const v = (saved && saved.type) ? saved : { type: 'quarterly', q: Math.floor(n.getMonth() / 3) + 1, m: n.getMonth() + 1, y: n.getFullYear() };
  if ($('retPeriodType')) $('retPeriodType').value = v.type;
  if ($('retQuarter')) $('retQuarter').value = v.q;
  if ($('retMonth')) $('retMonth').value = v.m;
  if ($('retYear')) $('retYear').value = v.y;
  syncReturnPeriodUI();
}
function markPeriodChoice() {
  try {
    localStorage.setItem(PERIOD_KEY, JSON.stringify({
      type: $('retPeriodType')?.value, q: +($('retQuarter')?.value || 1),
      m: +($('retMonth')?.value || 1), y: +($('retYear')?.value || new Date().getFullYear()),
    }));
  } catch (e) {}
}
onReady(applyPeriodDefault);
['retPeriodType', 'retQuarter', 'retMonth', 'retYear'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', markPeriodChoice); });
if ($('retQuarter')) $('retQuarter').addEventListener('change', () => { const q = +$('retQuarter').value; if ($('retMonth')) $('retMonth').value = q * 3; });

function dueDateText() {
  const type = $('retPeriodType').value, y = +$('retYear').value || 2026;
  let endM, endY = y;
  if (type === 'quarterly') { endM = +$('retQuarter').value * 3; } else { endM = +$('retMonth').value; }
  let dueM = endM + 1, dueY = endY; if (dueM > 12) { dueM = 1; dueY++; }
  const lastDay = new Date(dueY, dueM, 0).getDate();
  return { txt: `${lastDay} ${months[dueM - 1]} ${dueY}`, periodLabel: type === 'quarterly' ? `الربع ${$('retQuarter').value} ${y}` : `${months[endM - 1]} ${y}` };
}
function runReturn(opts) {
  opts = opts || {};
  const out = $('retOut'); if (!out) return;
  const s15v = rv('ret_s15'), sCitV = rv('ret_sCit'), s0v = rv('ret_s0'), sExpV = rv('ret_sExp'), sExV = rv('ret_sExempt');
  const p15v = rv('ret_p15'), pImpV = rv('ret_pImp'), pRcmV = rv('ret_pRcm');
  const adj = +($('ret_adj')?.value || 0) || 0;

  const salesVat = r2((s15v + sCitV) * RATE) + r2(pRcmV * RATE); // RCM output side
  const inputVat = r2(p15v * RATE) + r2(pImpV * RATE) + r2(pRcmV * RATE); // imports customs paid deductible + RCM input side
  const net = r2(salesVat - inputVat + adj);
  const payable = net > 0 ? net : 0, credit = net < 0 ? -net : 0;
  const { txt, periodLabel } = dueDateText();

  const row = (l, val, rate, vat, idx) => `<tr><td>${idx}</td><td>${l}</td><td class="num">${fmt(val)}</td><td class="num">${rate}</td><td class="num">${fmt(vat)}</td></tr>`;
  let h = `<div class="result ${net > 0 ? '' : 'warn'}">
    <b>${net > 0 ? 'الضريبة المستحقة السداد' : 'رصيد دائن (ضريبة مدخلات زائدة)'}</b><br>
    <b class="big num">${fmt(Math.abs(net))} ريال</b><br>
    الفترة: <b>${periodLabel}</b> — آخر موعد للإقرار والسداد: <b>${txt}</b> (اليوم الأخير من الشهر التالي لنهاية الفترة).
    ${credit > 0 ? '<br>الرصيد الدائن يُرحَّل للفترة التالية أو يُطلب استرداده وفق شروط الهيئة (صفحة الخطابات).' : ''}
  </div>
  <table>
   <tr><th>#</th><th>خانة الإقرار</th><th>القيمة قبل الضريبة</th><th>النسبة</th><th>الضريبة</th></tr>
   ${row('مبيعات خاضعة 15% محلية', s15v, '15%', s15v * RATE, 1)}
   ${row('مبيعات للمواطنين — قطاعات مؤهلة', sCitV, '15%', sCitV * RATE, 2)}
   ${row('مبيعات صفرية 0% (محلية مؤهلة)', s0v, '0%', 0, 3)}
   ${row('صادرات خارج دول التعاون', sExpV, '0%', 0, 4)}
   ${row('مبيعات معفاة', sExV, '—', 0, 5)}
   ${row('الاحتساب العكسي — جانب المبيعات (RCM)', pRcmV, '15%', pRcmV * RATE, '5ب')}
   ${row('مشتريات محلية خاضعة 15%', p15v, '15%', p15v * RATE, 7)}
   ${row('استيراد بضائع — مسددة عند الجمارك', pImpV, '15%', pImpV * RATE, 8)}
   ${row('الاحتساب العكسي — جانب المشتريات (RCM)', pRcmV, '15%', pRcmV * RATE, '9ب')}
   <tr><td></td><td>تصحيحات فترات سابقة (ضريبة — وفق حالات القسم 5 من دليل الهيئة)</td><td class="num">—</td><td>—</td><td class="num">${fmt(adj)}</td></tr>
   <tr class="total"><td colspan="4">صافي الضريبة المستحقة (مبيعات − مدخلات + تصحيحات)</td><td class="num">${fmt(net)} ريال</td></tr>
  </table>`;
  if (adj >= 15000) h += `<div class="result bad"><b>تنبيه — نقص 15,000 ريال فأكثر:</b> التصحيح (${fmt(adj)} ريال) لا يُسوّى في الإقرار الحالي. وفق دليل الهيئة (البند 5.2) أشعر الهيئة خلال 20 يوماً من علمك بالخطأ وصحّح الإقرار الأصلي إلكترونياً عبر البوابة — ستصدر الهيئة تقييماً جديداً بموعد سداد جديد.</div>`;
  else if (adj <= -15000) h += `<div class="result warn"><b>تنبيه — زيادة 15,000 ريال فأكثر:</b> الضريبة الزائدة المصححة (${fmt(-adj)} ريال) لا تُوضع كتسوية صافية واحدة هنا؛ صحّحها بتعديل الخانات المقابلة في الإقرار التالي (تخفيض ضريبة مخرجات الفترة الحالية و/أو زيادة ضريبة المدخلات المدرجة خطأً سابقاً) وفق البند 5.1.1. لا يلزم إشعار الهيئة بالزيادة.</div>`;
  else if (adj !== 0) h += `<div class="note">التصحيح ضمن حد القيمة المنخفضة (أقل من 15,000 ريال) — يُسوّى في الإقرار الحالي وفق البندين 5.1.1 (زيادة) و5.3 (نقص). راجع الحالات الكاملة في صفحة الأدلة والغرامات.</div>`;
  const _ry = +($('retYear')?.value || 2026);
  const _endD = $('retPeriodType').value === 'quarterly' ? new Date(_ry, +$('retQuarter').value * 3, 0) : new Date(_ry, +$('retMonth').value, 0);
  const _today = new Date(); _today.setHours(0, 0, 0, 0);
  if (_endD < _today) h += `<div class="note"><b>تنبيه هادئ:</b> هذه فترة منتهية (انتهت ${_endD.getDate()} ${months[_endD.getMonth()]} ${_endD.getFullYear()}) وموعد استحقاقها كان ${txt} — تحقق من التقديم قبل أي غرامات تأخير.</div>`;
  if (pRcmV > 0) h += `<div class="note">أُثبت الاحتساب العكسي في الجانبين: خرج + ضريبة مستحقة على المبيعات، ودخل − ضريبة قابلة للخصم على المشتريات بنفس المبلغ (${fmt(pRcmV * RATE)} ريال) — أثره الصافي صفر إذا كان نشاطك خاضعاً بالكامل، ويظهر الفرق مع الخصم النسبي.</div>`;
  if (sExV > 0) h += `<div class="note">لديك مبيعات معفاة (${fmt(sExV)} ريال): تأكد من عدم خصم ضريبة المدخلات المرتبطة بها، وطبّق الخصم النسبي على المصروفات العامة من صفحة الاحتساب العكسي.</div>`;
  out.innerHTML = h;
  const card = document.querySelector('#panel-return .card'); if (card) card.classList.add('print-this');
  save();
  const detail = {
    title: `إقرار ${periodLabel} — صافي ${fmt(net)} ريال`, period: periodLabel, net, payable, credit, dueDate: txt,
    sales: { s15: s15v, sCit: sCitV, s0: s0v, sExp: sExpV, sExempt: sExV },
    purchases: { p15: p15v, pImp: pImpV, pRcm: pRcmV }, adjustment: adj,
  };
  if (opts.silent) {
    if (opts.pending) window.__vatPendingReturn = detail; // auth.js saves it once the session is known
    return;
  }
  toast('تم احتساب الإقرار بنجاح');
  if (opts.scroll !== false) out.scrollIntoView({ behavior: 'smooth', block: 'center' });
  window.dispatchEvent(new CustomEvent('vat:return', { detail }));
}
if ($('retCalc')) {
  $('retCalc').addEventListener('click', () => runReturn({}));
  $('retSample').addEventListener('click', () => {
    $('ret_s15').value = 850000; $('ret_sCit').value = 120000; $('ret_s0').value = 40000; $('ret_sExp').value = 200000; $('ret_sExempt').value = 60000;
    $('ret_p15').value = 380000; $('ret_pImp').value = 90000; $('ret_pRcm').value = 50000;
    $('retPeriodType').value = 'quarterly'; $('retQuarter').value = 2; $('retYear').value = 2026;
    liveReturnVat(); $('retCalc').click();
  });
  $('retClear').addEventListener('click', () => { document.querySelectorAll('.ret-field').forEach(i => i.value = ''); $('retOut').innerHTML = ''; try { localStorage.removeItem(PERIOD_KEY); } catch (e) {} applyPeriodDefault(); liveReturnVat(); toast('تم تصفير الإقرار'); });
  $('printReturnBtn').addEventListener('click', () => window.print());
}

/* ---------- Invoice audit ---------- */
const invItems = [
  ['sellerName', 'اسم البائع وعنوانه'],
  ['sellerVat', 'الرقم الضريبي للبائع (15 رقماً)'],
  ['buyerName', 'اسم المشتري وعنوانه'],
  ['buyerVat', 'الرقم الضريبي للمشتري (شرط في B2B)'],
  ['invNo', 'رقم الفاتورة المتسلسل'],
  ['invDate', 'تاريخ إصدار الفاتورة'],
  ['supplyDate', 'تاريخ التوريد / تأدية الخدمة'],
  ['desc', 'وصف البضائع/الخدمات وكمياتها'],
  ['amounts', 'القيم قبل الضريبة والخصومات والضريبة والإجمالي'],
  ['qr', 'رمز الاستجابة السريعة QR (فاتورة)'],
  ['creditRef', 'مرجع الفاتورة الأصلية (للإشعارات الدائنة/المدينة)'],
];
if ($('invChecks')) $('invChecks').innerHTML = invItems.map(([k, l]) => `<label class="check"><input type="checkbox" id="inv_${k}"><span>${l}</span></label>`).join('');

if ($('invBtn')) {
  $('invBtn').addEventListener('click', () => {
    const type = segVal('invType');
    const sv = $('invSellerVat').value.replace(/\D/g, ''), bv = $('invBuyerVat').value.replace(/\D/g, '');
    const total = +$('invTotal').value || 0, vat = +($('invVat').value || 0);
    const missing = []; let requiredCount = 0;
    invItems.forEach(([k, l]) => {
      const present = $('inv_' + k).checked;
      let required = true;
      if (k === 'buyerVat' && type === 'b2c' && total > 0 && total < 1000) required = false;
      if (k === 'creditRef') required = false; // only for credit/debit notes
      if (required) requiredCount++;
      if (!present && required) missing.push(l);
    });
    // VAT number validity
    const vatIssues = [];
    if (sv.length !== 15) vatIssues.push(`الرقم الضريبي للبائع غير مكتمل (${sv.length}/15 رقماً)`);
    if (type === 'b2b' && bv.length !== 15) vatIssues.push(`الرقم الضريبي للمشتري مطلوب في فاتورة B2B ولم يكتمل (${bv.length}/15)`);
    if (sv && sv[0] !== '3') vatIssues.push('ملاحظة: الرقم الضريبي السعودي يبدأ عادة بالرقم 3 — تحقق من صحة الإدخال');
    if (bv && bv[0] !== '3') vatIssues.push('ملاحظة: رقم المشتري الضريبي يبدأ عادة بالرقم 3 — تحقق');
    // arithmetic
    let arith = null;
    if (total > 0) {
      const expectedTotalBefore = r2(total / 1.15), expectedVat = r2(total - expectedTotalBefore);
      if (vat > 0 && Math.abs(vat - expectedVat) > 0.02) arith = `عدم تطابق حسابي: إجمالي ${fmt(total)} شاملاً يعني ضريبة متوقعة ${fmt(expectedVat)} ريال، بينما الفاتورة تظهر ${fmt(vat)} ريال (فرق ${fmt(Math.abs(vat - expectedVat))} ريال).`;
      else arith = `الحساب متسق: قبل الضريبة ${fmt(expectedTotalBefore)} + ضريبة ${fmt(expectedVat)} = ${fmt(total)} شاملاً.`;
    }
    const score = requiredCount ? Math.round((requiredCount - missing.length) / requiredCount * 100) : 100;
    const canDeduct = missing.length === 0 && vatIssues.length === 0 && !arith?.startsWith('عدم تطابق');
    let h = `<div class="result ${canDeduct ? '' : 'warn'}">
      <b>نسبة اكتمال عناصر الفاتورة: ${score}%</b> <span class="badge ${canDeduct ? 'b-ok' : 'b-warn'}">${canDeduct ? 'صالحة لخصم ضريبة المدخلات' : 'لا تعتمد الخصم حتى اكتمال النواقص'}</span>
      <div class="progress"><div style="width:${score}%"></div></div>`;
    if (type === 'b2c' && total >= 1000) h += `<div class="note">إجمالي الفاتورة المبسطة ${fmt(total)} ريال ≥ 1,000 ريال — تحقق أن بيانات المشتري وُثّقت وفق متطلبات الفاتورة المبسطة بحسب حالتها، وأصدر فاتورة ضريبية (B2B) متى كان المشتري منشأة مسجلة.</div>`;
    if (type === 'b2c' && total > 0 && total < 1000) h += `<div class="note">إجمالي أقل من 1,000 ريال: الفاتورة المبسطة تكفي ولا يُشترط رقم المشتري الضريبي.</div>`;
    h += '</div><table>';
    if (missing.length) h += `<tr><th>عناصر ناقصة نظاماً</th><td>${missing.map(m => '• ' + m).join('<br>')}<br><b>أكملها في نظام الفوترة قبل الإصدار/الاعتماد.</b></td></tr>`;
    else h += `<tr><th>العناصر</th><td><span class="badge b-ok">جميع العناصر المطلوبة متوفرة</span></td></tr>`;
    if (vatIssues.length) h += `<tr><th>أخطاء أرقام ضريبية</th><td>${vatIssues.map(m => '• ' + m).join('<br>')}</td></tr>`;
    if (arith) h += `<tr><th>الاتساق الحسابي</th><td class="${arith.startsWith('عدم') ? '' : 'num'}">${arith}</td></tr>`;
    h += '</table>';
    if (!canDeduct) h += `<div class="note"><b>الإجراء:</b> اطلب من المورّد فاتورة مصححة مستوفية (أو إشعاراً دائناً/مديناً مصححاً) قبل إثبات الخصم في الإقرار — الخصم بفاتورة ناقصة من أبرز أسباب الربط والغرامة عند الفحص.</div>`;
    $('invOut').innerHTML = h;
    window.dispatchEvent(new CustomEvent('vat:invoice', { detail: { title: `فاتورة ${type.toUpperCase()} — إجمالي ${fmt(total)} ريال (${score}%)`, type, total, vat, score, canDeduct, missing, vatIssues } }));
  });
  $('invSample').addEventListener('click', () => {
    document.querySelector('#invType [data-v="b2b"]').click();
    $('invSellerVat').value = '310122393500003'; $('invBuyerVat').value = '300123456700003';
    $('invTotal').value = 115000; $('invVat').value = 13000; // intentionally wrong VAT
    ['sellerName', 'sellerVat', 'buyerName', 'invNo', 'invDate', 'desc', 'amounts'].forEach(k => $('inv_' + k).checked = true);
    ['buyerVat', 'supplyDate', 'qr', 'creditRef'].forEach(k => $('inv_' + k).checked = false);
    $('invBtn').click(); toast('تم تحميل فاتورة تجريبية ناقصة — راجع التقرير');
  });
}

/* ---------- RCM & Pro-rata ---------- */
if ($('rcmBtn')) {
  $('rcmBtn').addEventListener('click', () => {
    const v = +$('rcmValue').value || 0, ratio = Math.min(100, Math.max(0, +$('rcmRatio').value || 0));
    if (v <= 0) { $('rcmOut').innerHTML = '<div class="result bad"><b>أدخل قيمة الخدمة المستوردة.</b></div>'; return; }
    const vat = r2(v * RATE), deductible = r2(vat * ratio / 100), net = r2(vat - deductible);
    $('rcmOut').innerHTML = `<div class="result"><b>المعالجة في الإقرار:</b>
      <table><tr><th>جانب المبيعات (ضريبة مستحقة على الاستيراد)</th><td class="num">${fmt(vat)} ريال</td></tr>
      <tr><th>جانب المشتريات (قابلة للخصم بنسبة ${ratio}%)</th><td class="num">${fmt(deductible)} ريال</td></tr>
      <tr class="total"><td>الصافي المستحق</td><td class="num">${fmt(net)} ريال</td></tr></table>
      <div class="note">تُثبت القيمة (${fmt(v)} ريال قبل الضريبة) في خانة استيراد الخدمات عبر الاحتساب العكسي في الإقرار، وتُحتفظ بفاتورة المورد الأجنبي والعقد وإثبات السداد.</div></div>`;
  });
}
if ($('prBtn')) {
  $('prBtn').addEventListener('click', () => {
    const t = +$('prTaxable').value || 0, e = +$('prExempt').value || 0, inp = +$('prInput').value || 0, blocked = +$('prBlocked').value || 0;
    if (t + e <= 0) { $('prOut').innerHTML = '<div class="result bad"><b>أدخل المبيعات الخاضعة والمعفاة خلال الفترة لحساب نسبة الخضوع.</b></div>'; return; }
    const ratio = r2(t / (t + e) * 100), deductible = r2(inp * t / (t + e)), notDeduct = r2(inp - deductible + blocked);
    $('prOut').innerHTML = `<div class="result"><b>نسبة الخضوع = ${fmt(t)} ÷ ${fmt(t + e)} = ${ratio}%</b>
      <table><tr><th>ضريبة مدخلات المصروفات العامة القابلة للخصم</th><td class="num">${fmt(deductible)} ريال</td></tr>
      <tr><th>غير قابلة للخصم (نسبة + نفقات محظورة: ترفيه/ضيافة/سيارات مقيدة)</th><td class="num">${fmt(notDeduct)} ريال</td></tr></table>
      <div class="note">تُسوَّى النسبة على ضوء نتائج السنة الكاملة في إقرار الفترة الأخيرة من السنة. المدخلات المرتبطة مباشرة بنشاط خاضع تُخصم بالكامل خارج هذه المعادلة.</div></div>`;
  });
}

/* ---------- Letters ---------- */
const letterTitles = {
  refund: 'طلب استرداد رصيد دائن — ضريبة القيمة المضافة',
  carry: 'طلب ترحيل رصيد دائن للفترة الضريبية التالية',
  objection: 'اعتراض على ربط / قرار — ضريبة القيمة المضافة',
  correction: 'طلب تصحيح إقرار ضريبة القيمة المضافة',
  extension: 'طلب مهلة لتقديم السجلات والمستندات',
};
function buildLetter() {
  const ty = $('letType').value;
  const co = $('letCo').value || '[اسم المنشأة]', vat = $('letVat').value || '[الرقم الضريبي]', cr = $('letCr').value || '[السجل التجاري]';
  const per = $('letPeriod').value || '[الفترة الضريبية]', amt = $('letAmount').value ? fmt($('letAmount').value) + ' ريال' : '[المبلغ]';
  const ref = $('letRef').value || '[—]', facts = $('letFacts').value || '[اذكر الوقائع والمستندات المؤيدة]';
  const to = $('letTo').value || 'هيئة الزكاة والضريبة والجمارك';
  const today = new Date().toLocaleDateString('ar-SA', { year: 'numeric', month: 'long', day: 'numeric' });
  const specific = {
    refund: `نرفق لسيادتكم إقرار ضريبة القيمة المضافة عن الفترة (${per}) وكشف ضريبة المدخلات المؤيد بالفواتير الضريبية الإلكترونية، ونطلب استرداد الرصيد الدائن البالغ (${amt})، أو إحالته بحسب ما تراه الهيئة، مع إيداعه في الحساب البنكي المسجل لدينا لدى الهيئة.`,
    carry: `نطلب ترحيل الرصيد الدائن البالغ (${amt}) الناتج عن إقرار الفترة (${per}) ليُرحَّل ويُسوَّى في الإقرار الضريبي للفترة التالية، وفق أحكام اللائحة التنفيذية لنظام ضريبة القيمة المضافة.`,
    objection: `نعترض بموجب هذا الخطاب على الربط/القرار الصادر بشأن الفترة (${per}) والمتعلق بمبلغ (${amt}) ومرجعه (${ref})، وذلك للأسباب الواردة أدناه، ونلتمس إعادة النظر وإلغاء الربط أو تعديله لعدم استناده إلى الوقائع والمستندات المرفقة. هذا الاعتراض مقدم خلال المدة النظامية المقررة للاعتراض من تاريخ العلم بالقرار.`,
    correction: `نود إفادتكم باكتشافنا خطأً في الإقرار المقدم عن الفترة (${per}) (مرجع: ${ref}) أثّر على الضريبة بمبلغ (${amt})، ونرفق الإقرار المعدل وكشف الفروقات والمستندات المؤيدة، ونلتمس اعتماد التصحيح وتسوية الأثر الضريبي وفق النظام، مع التأكيد على أن الخطأ غير مقصود وقد تم اكتشافه داخلياً قبل أي فحص.`,
    extension: `نلتمس منحنا مهلة إضافية لتقديم السجلات والمستندات المطلوبة بشأن الفترة (${per}) (مرجع: ${ref})، وذلك لتعذر استكمالها خلال المهلة الحالية لأسباب خارجة عن إرادتنا، مع التزامنا بتقديمها كاملة قبل انقضاء المهلة المطلوبة، ونشكر لسيادتكم تعاونكم.`,
  }[ty];
  const subject = letterTitles[ty];
  const text =
    `الموضوع: ${subject}

التاريخ: ${today}
إلى: ${to}

تحية طيبة وبعد،

المنشأة: ${co}
الرقم الضريبي: ${vat}
السجل التجاري: ${cr}
الفترة الضريبية المعنية: ${per}
المرجع: ${ref}

نتقدم إلى سيادتكم بهذا الخطاب بشأن ${subject}، ونلخص الوقائع فيما يلي:

${facts}

${specific}

ونرفق لسيادتكم المستندات المؤيدة التالية: (إقرار الفترة الضريبية، كشف الفواتير/ضريبة المدخلات، المستندات والمراسلات ذات العلاقة).

كما نؤكد التزام المنشأة بكامل أحكام نظام ضريبة القيمة المضافة ولائحته التنفيذية، واستعدادنا لموافاتكم بأي بيانات إضافية تطلبونها.

وتفضلوا بقبول فائق الاحترام والتقدير.

الاسم: ..............................
الصفة: ..............................
التوقيع: ..............................
ختم المنشأة`;
  $('letOut').value = text;
}
if ($('letBtn')) {
  $('letBtn').addEventListener('click', () => { buildLetter(); toast('تم إنشاء مسودة الخطاب'); window.dispatchEvent(new CustomEvent('vat:letter', { detail: { title: `${letterTitles[$('letType').value]} — ${$('letPeriod').value || ''}`, letterType: $('letType').value, period: $('letPeriod').value, amount: $('letAmount').value, ref: $('letRef').value } })); });
  $('letCopy').addEventListener('click', async () => {
    if (!$('letOut').value) buildLetter();
    try { await navigator.clipboard.writeText($('letOut').value); toast('تم نسخ الخطاب'); }
    catch (e) { $('letOut').select(); document.execCommand('copy'); toast('تم نسخ الخطاب'); }
  });
  $('letDownload').addEventListener('click', () => {
    if (!$('letOut').value) buildLetter();
    const blob = new Blob(['\ufeff' + $('letOut').value], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'خطاب-ZATCA-' + ($('letCo').value || 'منشأة') + '.txt'; a.click(); URL.revokeObjectURL(a.href);
  });
}

/* ---------- Due date (guide page) ---------- */
function fillDueSel() {
  const sel = $('dueSel'); if (!sel) return;
  const monthly = $('dueType').value === 'monthly';
  sel.innerHTML = monthly
    ? months.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')
    : [1, 2, 3, 4].map(q => `<option value="${q}">الربع ${q}</option>`).join('');
}
if ($('dueType')) {
  fillDueSel();
  $('dueType').addEventListener('change', fillDueSel);
  $('dueBtn').addEventListener('click', () => {
    const type = $('dueType').value, y = +$('dueYear').value || 2026, sel = +$('dueSel').value;
    let endM = type === 'monthly' ? sel : sel * 3;
    let dueM = endM + 1, dueY = y; if (dueM > 12) { dueM = 1; dueY++; }
    const last = new Date(dueY, dueM, 0).getDate();
    $('dueOut').innerHTML = `<div class="result"><b>الموعد النهائي للإقرار والسداد:</b><br><b class="big">${last} ${months[dueM - 1]} ${dueY}</b><br>
    <span class="help">نهاية الفترة: ${new Date(y, endM, 0).getDate()} ${months[endM - 1]} ${y} — يُقدَّم الإقرار ويُسدد كامل المستحق قبل نهاية يوم الاستحقاق عبر بوابة الهيئة.</span></div>`;
  });
}

/* ---------- page init (runs after core.js load() applied saved values) ---------- */
onReady(() => {
  if ($('panel-profile')) {
    const vat = $('coVat');
    if (vat && vat.value) updateVatHint(String(vat.value).replace(/\D/g, ''));
    if ($('coSupplies') && $('coSupplies').value) $('profileCalc').click();
  }
  if ($('panel-return')) {
    const h = consumeHandoff('return');
    const ids = ['ret_s15', 'ret_sCit', 'ret_s0', 'ret_sExp', 'ret_sExempt', 'ret_p15', 'ret_pImp', 'ret_pRcm', 'ret_adj'];
    const hasData = ids.some(id => $(id) && String($(id).value).trim() !== '');
    if (hasData || h) {
      liveReturnVat();
      // Stay silent here: when arriving via handoff the return is saved once
      // auth.js knows the session (pending); plain loads never re-record.
      runReturn({ silent: true, scroll: false, pending: !!h });
    }
    if (h && h.note) toast(h.note);
  }
  if ($('panel-invoice')) {
    const h = consumeHandoff('invoice');
    if (h) {
      if (h.note) toast(h.note);
      if ($('invBtn')) $('invBtn').click();
    }
  }
  if ($('panel-letters')) {
    if ($('letCo') && !$('letCo').value) { const v = savedValue('coName'); if (v) $('letCo').value = v; }
    if ($('letVat') && !$('letVat').value) { const v = savedValue('coVat'); if (v) $('letVat').value = v; }
  }
});
