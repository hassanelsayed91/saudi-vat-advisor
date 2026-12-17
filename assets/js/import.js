/* Saudi VAT Advisor — File import (Excel / CSV / PDF) -> ZATCA return boxes.
   Everything is parsed locally in the browser (SheetJS + pdf.js vendored);
   the source file never leaves the user's device. Program-specific export
   guidance lives in PROGRAM_GUIDES below.
   Advanced pass: scored column matching (no duplicate assignments), robust
   Arabic/English number & date parsing, total-row/footer skipping, date-range
   filter, duplicate & VAT-mismatch detection, and a 5-step wizard UI. */
(function () {
  const $ = id => document.getElementById(id);
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const fmt = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function toast2(m) { if (typeof toast === 'function') toast(m); else alert(m); }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp01 = n => Math.max(0, Math.min(100, Math.round(n)));

  /* ---------------- Step 1: program guides ---------------- */
  const PROGRAM_GUIDES = {
    generic: {
      name: 'أي برنامج محاسبي آخر / Excel يدوي',
      steps: [
        'افتح تقرير الفواتير أو كشف المبيعات والمشتريات (أو تقرير ضريبة القيمة المضافة) في برنامجك.',
        'اختر الفترة الضريبية المطلوبة نفسها التي ستقدم عنها الإقرار.',
        'فعّل إظهار الأعمدة: القيمة قبل الضريبة، نسبة/قيمة الضريبة، والإجمالي الشامل — وأوقف خيار «السعر شامل الضريبة» إن وُجد حتى لا تختلط القيم.',
        'صدّر النتيجة بصيغة Excel (.xlsx) أو CSV — وتجنّب PDF كلما أمكن لأنه أصعب في القراءة الآلية.',
        'ارفع الملف هنا، وراجع مطابقة الأعمدة المقترحة قبل اعتماد الأرقام.',
      ],
    },
    qoyood: {
      name: 'قيود (Qoyood)',
      steps: [
        'من القائمة: التقارير ← ضريبة القيمة المضافة — أو «تقرير فواتير المبيعات الضريبية» وكشف فواتير المشتريات.',
        'حدّد الفترة الضريبية، وصفِّ فواتير المبيعات منفصلة عن فواتير المشتريات إن أمكن، واعرض التفاصيل على مستوى الفاتورة.',
        'اضغط تصدير/تنزيل Excel مع إظهار: التاريخ، رقم الفاتورة، العميل/المورد، الرقم الضريبي، الصافي قبل الضريبة، الضريبة، الإجمالي.',
        'لنظام فوترة «فاتورة» تأكد أن التصدير من السجلات الإلكترونية لا اليدوية، وأن القيم قبل الضريبة.',
        'ارفع ملف Excel الشامل للبيع والشراء هنا، أو ملفين تباعاً بورقتين (مبيعات/مشتريات).',
      ],
    },
    razan: {
      name: 'رزم (Razan)',
      steps: [
        'من الفواتير أو التقارير: اختر «تقرير ضريبة القيمة المضافة» عن الفترة المطلوبة.',
        'اعرض التفاصيل على مستوى الفاتورة (لا الإجماليات فقط) بأسطر منفصلة لكل فاتورة.',
        'صدّر Excel مع إظهار: التاريخ، الرقم المرجعي، الطرف الثاني ورقمه الضريبي (15 رقماً)، القيمة قبل الضريبة، الضريبة، الإجمالي.',
        'إن صدّر النظام ورقة واحدة مختلطة حدّد «مختلط» في خطوة نوع السجلات بالأسفل.',
        'ارفع الملف هنا وراجع معاينة التصنيف قبل تعبئة الإقرار.',
      ],
    },
    daftra: {
      name: 'دفترة (Daftra)',
      steps: [
        'التقارير ← تقارير الضرائب ← كشف ضريبة القيمة المضافة عن الفترة المطلوبة.',
        'اعرض كشف الفواتير التفصيلي للمبيعات والمشتريات بدل الملخص المجمع.',
        'صدّر Excel شاملاً: تاريخ الفاتورة، رقمها، العميل/المورد ورقمه الضريبي، الخاضع قبل الضريبة، قيمة الضريبة، الإجمالي.',
        'انتبه أن تكون القيم قبل الضريبة لا شاملة لها.',
        'ارفع الملف هنا — سيطابق النظام الأعمدة العربية تلقائياً ويمكنك تصحيحها يدوياً.',
      ],
    },
    wafeq: {
      name: 'وافِق (Wafeq)',
      steps: [
        'من الفواتير/المشتريات أو التقارير: اعرض قائمة الفواتير التفصيلية عن الفترة الضريبية.',
        'فعّل إظهار الأعمدة: التاريخ، رقم الفاتورة، العميل/المورد ورقمه الضريبي، المبلغ قبل الضريبة، الضريبة، الإجمالي.',
        'صدّر بصيغة Excel (.xlsx) أو CSV على مستوى الفاتورة — لا الملخص المجمع.',
        'إن كانت المبيعات والمشتريات في ملفين، ارفع الأول ثم الثاني واجمع النتائج في دفتر واحد قبل التعبئة.',
        'ارفع الملف هنا وراجع مطابقة الأعمدة المقترحة ومعاينة الصفوف.',
      ],
    },
    zoho: {
      name: 'Zoho Books',
      steps: [
        'التقارير ← الضرائب ← تقرير ضريبة القيمة المضافة — أو كشوف المبيعات/المشتريات التفصيلية عن الفترة نفسها.',
        'بدّل العرض إلى التفصيلي على مستوى المعاملة (Detailed) بدل الملخص المجمع.',
        'صدّر بصيغة XLSX شاملاً: التاريخ، رقم الفاتورة/فاتورة المورد، العميل/المورد ورقمه الضريبي، المبلغ قبل الضريبة (Sub-total)، قيمة الضريبة، الإجمالي (Total).',
        'تأكد أن الأسعار مُصدَّرة قبل الضريبة حيث تسمح إعداداتك بذلك.',
        'ارفع ملف XLSX هنا — تُتعرّف عناوين الأعمدة الإنجليزية تلقائياً.',
      ],
    },
    quickbooks: {
      name: 'QuickBooks Online',
      steps: [
        'التقارير ← إقرارات ضريبة القيمة المضافة (VAT/GST) — أو تفاصيل المبيعات حسب العميل / المشتريات حسب المورد.',
        'حدّد الفترة الضريبية بدقة واختر أساس الاستحقاق (Accrual) بما يطابق أساس إقرارك.',
        'صدّر إلى Excel شاملاً: التاريخ، الرقم المرجعي، العميل/المورد ورقمه الضريبي، المبلغ الصافي قبل الضريبة، قيمة الضريبة، الإجمالي.',
        'إن كان التصدير بورقة واحدة مدمجة اختر «مختلط» بالأسفل؛ وإن كان منفصلاً سمِّ الورقتين مبيعات/مشتريات.',
        'ارفع الملف هنا وراجع مطابقة الأعمدة المقترحة قبل الاعتماد.',
      ],
    },
    xero: {
      name: 'Xero',
      steps: [
        'المحاسبة ← التقارير ← إقرار ضريبة القيمة المضافة — أو قائمة الفواتير وفواتير الموردين عن الفترة.',
        'استخدم العرض التفصيلي بحيث يمثل كل سطر معاملة بيع/شراء منفصلة عند التصدير.',
        'صدّر XLSX شاملاً: التاريخ، الرقم المرجعي، جهة الاتصال ورقمها الضريبي (15 رقماً)، الصافي قبل الضريبة، قيمة الضريبة، الإجمالي.',
        'أبقِ التصدير على أساس الاستحقاق إن كان إقرارك على الأساس نفسه.',
        'ارفع الملف هنا — تُتعرّف العناوين الإنجليزية تلقائياً.',
      ],
    },
    excel: {
      name: 'ملف Excel من إنشائك / القالب الجاهز',
      steps: [
        'نزّل قالبنا الجاهز من الزر بالأسفل (ورقتان: مبيعات ومشتريات) واملأه من نظامك أو يدوياً.',
        'الأعمدة الإلزامية: التاريخ، نوع العملية/الطرف، المبلغ قبل الضريبة، نسبة الضريبة.',
        'الأعمدة المهمة: رقم الفاتورة، الرقم الضريبي للطرف، قيمة الضريبة، الإجمالي الشامل، ووصف يوضح: تصدير/معفاة/استيراد خدمات/مرتجع عند انطباقها.',
        'لا تدمج الضريبة داخل صافي المبلغ، ولا تضع إجماليات في صفوف؛ صف واحد لكل فاتورة.',
        'ارفع الملف هنا — سنصنّف كل صف في خانة الإقرار الصحيحة ونعرض ملخصاً للمراجعة.',
      ],
    },
  };

  function renderGuide() {
    const key = $('impProgram').value, g = PROGRAM_GUIDES[key] || PROGRAM_GUIDES.generic;
    $('impGuideName').textContent = g.name;
    $('impGuideSteps').innerHTML = g.steps.map(s => `<li>${esc(s)}</li>`).join('');
  }
  $('impProgram').addEventListener('change', renderGuide);

  /* ---------------- column matching ---------------- */
  const FIELDS = [
    ['date', 'التاريخ', false],
    ['side', 'نوع العملية (بيع/شراء...)', false],
    ['party', 'الطرف (عميل/مورد)', false],
    ['vatNo', 'الرقم الضريبي للطرف', false],
    ['invoiceNo', 'رقم الفاتورة', false],
    ['desc', 'الوصف / البيان', false],
    ['net', 'المبلغ قبل الضريبة *', true],
    ['gross', 'الإجمالي الشامل', false],
    ['vat', 'قيمة الضريبة', false],
    ['rate', 'نسبة الضريبة %', false],
  ];
  const SYNONYMS = {
    date: ['التاريخ', 'تاريخ الفاتورة', 'تاريخ العملية', 'تاريخ التوريد', 'invoice date', 'date', 'transaction date'],
    side: ['نوع العملية', 'نوع المعاملة', 'النوع', 'نوع', 'طبيعة العملية', 'الجهة', 'transaction type', 'type'],
    party: ['اسم العميل', 'اسم المورد', 'العميل', 'المورد', 'customer name', 'vendor name', 'supplier name', 'customer', 'vendor', 'supplier', 'الطرف', 'الحساب', 'name'],
    vatNo: ['الرقم الضريبي للعميل', 'الرقم الضريبي للمورد', 'الرقم الضريبي', 'رقم الطرف الضريبي', 'tax registration number', 'vat registration number', 'vat no', 'vat number', 'tax id', 'tax number', 'vat'],
    invoiceNo: ['رقم الفاتورة', 'رقم مرجع الفاتورة', 'الفاتورة', 'رقم المرجع', 'مرجع', 'invoice no', 'invoice number', 'invoice', 'ref no', 'reference', 'ref'],
    desc: ['الوصف', 'وصف', 'البيان', 'تفاصيل', 'description', 'details', 'الصنف', 'البند', 'item', 'items', 'المنتج'],
    net: ['المبلغ قبل الضريبة', 'القيمة قبل الضريبة', 'المبلغ الخاضع', 'إجمالي قبل الضريبة', 'المبلغ قبل ضريبة', 'قبل الضريبة', 'المبلغ الصافي', 'قبل ضريبة القيمة المضافة', 'subtotal before tax', 'net amount before tax', 'amount before tax', 'before tax', 'الصافي', 'صافي', 'الخاضع', 'taxable amount', 'taxable', 'subtotal', 'net amount', 'net', 'المبلغ', 'amount'],
    gross: ['الإجمالي الشامل', 'الإجمالي النهائي', 'المبلغ الكلي', 'الإجمالي شامل الضريبة', 'شامل الضريبة', 'الإجمالي', 'الشامل', 'total amount', 'grand total', 'gross amount', 'total', 'gross'],
    vat: ['قيمة الضريبة', 'ضريبة القيمة المضافة', 'الضريبة المستحقة', 'مبلغ الضريبة', 'vat amount', 'tax amount', 'vat tax', 'ض.ق.م', 'الضريبة', 'tax', 'vat'],
    rate: ['نسبة الضريبة', 'نسبة ضريبة القيمة المضافة', 'معدل الضريبة', 'vat rate', 'tax rate', 'النسبة', 'rate'],
  };
  /* Normalise Arabic/English headers: tatweel+diacritics dropped, hamza forms
     unified, ة/ه and ي/ى unified, punctuation/space removed. */
  const norm = s => String(s ?? '').trim().toLowerCase()
    .replace(/[ً-ٰٟ]/g, '').replace(/ـ/g, '')
    .replace(/إ|أ|آ/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[\s\[\](){}\-_:/\\]/g, '');
  function columnScore(header, field) {
    const hn = norm(header); if (!hn) return -1;
    let best = -1;
    SYNONYMS[field].forEach((raw, si) => {
      const s = norm(raw); if (!s) return;
      let score = -1;
      if (hn === s) score = 100 - si;
      else if (hn.startsWith(s) || s.startsWith(hn)) score = 75 + Math.min(s.length, hn.length) - si * 0.1;
      else if (hn.includes(s) && s.length >= 3) score = 55 + s.length - si * 0.1;
      else if (s.includes(hn) && hn.length >= 4) score = 40 + hn.length - si * 0.1;
      if (score > best) best = score;
    });
    /* guardrails: a "vat rate" header must not win net/gross etc. */
    if (field !== 'rate' && /(نسبه|معدل|rate)/.test(hn) && field !== 'vat') return -1;
    if (field === 'net' && /(شامل|الاجمالي|total|gross)/.test(hn) && !/(قبل|before|صافي|net|خاضع)/.test(hn)) return -1;
    if (field === 'gross' && /(قبل|before)/.test(hn)) return -1;
    return best;
  }
  function detectColumn(headers, field) {
    let best = -1, bestScore = -1;
    headers.forEach((h, i) => { const sc = columnScore(h, field); if (sc > bestScore) { bestScore = sc; best = i; } });
    return bestScore >= 40 ? best : -1;
  }
  /* Greedy one-to-one assignment: strongest field/column pairs win first so
     two fields can never claim the same column. Threshold 40. */
  function autoMap(headers) {
    const pairs = [];
    FIELDS.forEach(([f]) => headers.forEach((h, i) => {
      const sc = columnScore(h, f); if (sc >= 40) pairs.push({ f, i, sc });
    }));
    pairs.sort((a, b) => b.sc - a.sc);
    const map = {}, usedCols = new Set(), usedFields = new Set();
    pairs.forEach(p => { if (!usedCols.has(p.i) && !usedFields.has(p.f)) { map[p.f] = p.i; usedCols.add(p.i); usedFields.add(p.f); } });
    FIELDS.forEach(([f]) => { if (map[f] == null) map[f] = -1; });
    return map;
  }

  /* ---------------- parsing helpers ---------------- */
  function parseNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = String(v)
      .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .replace(/٬/g, ',').replace(/٫/g, '.')
      .replace(/‏|‎/g, '')
      .replace(/(sar|ريال|ر\.س|usd|$|€|﷼)/gi, '');
    s = s.replace(/[\s]/g, '').replace(/,/g, '');
    const neg = /^\(.*\)$/.test(s.replace(/[^\d().-]/g, ''));
    s = s.replace(/[^0-9.\-()]/g, '').replace(/[()]/g, '');
    if (s === '' || s === '-' || s === '.') return null;
    const n = parseFloat(s);
    return isNaN(n) ? null : (neg ? -n : n);
  }
  function parseRate(v) {
    const n = parseNum(v); if (n == null) return null;
    let r = Math.abs(n);
    if (r <= 1) r = r * 100;
    return Math.round(r);
  }
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v.getTime())) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial (1900 system)
      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    const s = String(v).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); // ISO yyyy-mm-dd
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); // dd/mm/yyyy (Saudi default)
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const has = (t, words) => words.some(w => t.includes(w));
  const dateFilter = () => {
    const f = $('impDateFrom') && $('impDateFrom').value ? parseDate($('impDateFrom').value) : null;
    const t = $('impDateTo') && $('impDateTo').value ? parseDate($('impDateTo').value) : null;
    return { from: f, to: t };
  };
  function isTotalRow(cells, map) {
    const txt = ['party', 'desc', 'invoiceNo', 'side'].map(f => map[f] >= 0 ? String(cells[map[f]] ?? '') : '').join(' ').toLowerCase();
    return has(txt, ['إجمالي عام', 'المجموع العام', 'مجموع الكل', 'grand total', 'إجمالي الفواتير', 'مجموع الفواتير', 'إجمالي الفترة', 'total sales', 'total purchases'])
      || /(^|\s)(إجمالي|المجموع|المجموع الكلي)(\s|$)/.test(txt) && !has(txt, ['قبل']);
  }

  function classifyRow(cells, map, sheetHint) {
    const get = f => (map[f] >= 0 ? cells[map[f]] : undefined);
    const txt = f => String(get(f) ?? '');
    const typeTxt = (txt('side') + ' ' + txt('desc')).toLowerCase();
    const allTxt = (typeTxt + ' ' + txt('party')).toLowerCase();
    const issues = [];
    let net = parseNum(get('net')), gross = parseNum(get('gross')), vat = parseNum(get('vat'));
    let rate = parseRate(get('rate'));
    const rawVat = vat, rawNet = net, rawGross = gross;

    const isCredit = has(allTxt, ['مرتجع', 'اشعار دائن', 'إشعار دائن', 'إشعار مدين', 'دائن', 'مدين', 'credit note', 'debit note', 'refund', 'مردود']);
    const isImportService = has(allTxt, ['استيراد خدم', 'استيرادات خدمات', 'خدمات مستوردة', 'reverse charge', 'احتساب عكسي', 'rcm']);
    const isImport = isImportService || has(allTxt, ['استيراد بضائع', 'استيراد سلع', 'واردات', 'import of goods']);
    const isExport = has(allTxt, ['تصدير', 'صادرات', 'صادر', 'export', 'خارج دول', 'خارج المملكة']);
    const isExempt = has(allTxt, ['معفاة', 'معفى', 'معفاه', 'exempt']);

    if (rate == null) {
      if (isExempt) rate = 0;
      else if (isExport || has(allTxt, ['صفر', 'zero rated', 'zero-rated'])) rate = 0;
      else if (net != null && vat != null && net !== 0) rate = Math.round(Math.abs(vat / net) * 100);
      else if (gross != null && vat != null && gross - vat !== 0) rate = Math.round(Math.abs(vat / (gross - vat)) * 100);
      else rate = 15;
    }
    if (rate !== 0 && rate !== 15 && !(rate >= 1 && rate <= 100)) rate = 15;
    if (rate !== 0 && rate !== 15) issues.push({ level: 'warn', code: 'oddRate', title: `نسبة غير معتادة (${rate}%)`, detail: 'في السعودية النسبة القياسية 15% أو 0% — راجع هذا الصف قبل الاعتماد.' });
    if (net == null && gross != null && vat != null) net = gross - vat;
    else if (net == null && gross != null) net = gross / (1 + rate / 100);
    else if (net == null && vat != null && rate > 0) net = vat / (rate / 100);
    if (net == null) return null;
    if (vat == null) vat = net * rate / 100;
    /* cross-checks against the file's own VAT/gross figures */
    if (rawVat != null && (rate === 15 || rate === 0)) {
      const expected = net * rate / 100;
      if (Math.abs(rawVat - expected) > 1 && Math.abs(rawVat - expected) > Math.abs(net) * 0.01) {
        issues.push({ level: 'warn', code: 'vatMismatch', title: 'قيمة الضريبة في الملف لا تطابق النسبة', detail: `الملف: ${fmt(rawVat)} — المتوقع من الصافي والنسبة: ${fmt(expected)}. قد تكون القيم شاملة الضريبة.` });
      }
    }
    if (rawGross != null && rate > 0 && rawNet != null) {
      const expectedGross = rawNet + (rawVat != null ? rawVat : expected0(rawNet, rate));
      if (Math.abs(rawGross - expectedGross) > 1 && Math.abs(rawGross - expectedGross) > Math.abs(rawNet) * 0.01) {
        issues.push({ level: 'warn', code: 'grossMismatch', title: 'الإجمالي الشامل لا يساوي الصافي + الضريبة', detail: `الملف: ${fmt(rawGross)} — المتوقع: ${fmt(expectedGross)}.` });
      }
    }
    function expected0(n, r) { return n * r / 100; }
    if (isCredit) { net = -Math.abs(net); vat = -Math.abs(vat); }

    /* date-range filter */
    const df = dateFilter();
    if (df.from || df.to) {
      const d = map.date >= 0 ? parseDate(get('date')) : null;
      if (d && ((df.from && d < df.from) || (df.to && d > df.to))) return { outOfRange: true, net, vat, rate };
    }
    /* VAT number sanity (15 digits) — advisory only */
    if (map.vatNo >= 0) {
      const digits = String(get('vatNo') ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
      if (digits && digits.length !== 15) issues.push({ level: 'warn', code: 'vatNo', title: 'الرقم الضريبي للطرف ليس 15 رقماً', detail: `الطرف: ${txt('party') || '—'} — الرقم المستخرج: ${digits.length} رقماً.` });
    }
    const invKey = txt('invoiceNo').trim();
    const dupKey = invKey ? `${invKey}|${r2(net)}|${txt('party').trim()}` : '';

    let side = sheetHint;
    if (!side) {
      if (has(typeTxt, ['بيع', 'مبيعات', 'مبيعة', 'sales', 'sale', 'عميل', 'customer'])) side = 'sale';
      else if (has(typeTxt, ['شراء', 'مشتريات', 'مشتري', 'purchase', 'purchases', 'bill', 'فاتورة مشتريات', 'مورد', 'vendor', 'supplier'])) side = 'purchase';
    }
    if (!side) side = $('impSide').value;
    if (side !== 'sale' && side !== 'purchase') return { unknownSide: true, net, vat, rate, issues, dupKey };

    let box;
    if (side === 'purchase' && isImportService) box = 'pRcm';
    else if (side === 'purchase' && isImport) box = 'pImp';
    else if (isExempt || (rate === 0 && has(allTxt, ['معف']))) box = side === 'sale' ? 'sExempt' : 'pExempt';
    else if (side === 'sale' && isExport) box = 'sExp';
    else if (rate === 0) box = side === 'sale' ? 's0' : 'pZero';
    else if (side === 'sale' && has(allTxt, ['مواطن', 'قطاع صحي', 'قطاع تعليم', 'سكني للمواطن'])) box = 'sCit';
    else box = side === 'sale' ? 's15' : 'p15';
    return { side, box, net: r2(net), vat: r2(vat), rate, issues, dupKey };
  }

  const BOX_LABELS = {
    s15: 'مبيعات خاضعة 15% (محلي)', sCit: 'مبيعات مواطنين — قطاعات مؤهلة', s0: 'مبيعات صفرية 0%',
    sExp: 'صادرات خارج دول التعاون', sExempt: 'مبيعات معفاة', p15: 'مشتريات محلية خاضعة 15%',
    pImp: 'استيراد بضائع — عند الجمارك', pRcm: 'استيراد خدمات — احتساب عكسي RCM', pExempt: '(مشتريات معفاة — تُستبعد من الإقرار)', pZero: '(مشتريات صفرية — بلا ضريبة مدخلات)',
  };
  const DECL_KEYS = ['s15', 'sCit', 's0', 'sExp', 'sExempt', 'p15', 'pImp', 'pRcm'];

  function aggregate(rows) {
    const totals = {}; DECL_KEYS.concat(['pExempt', 'pZero']).forEach(k => totals[k] = { net: 0, vat: 0, count: 0 });
    let skipped = 0, unknownSide = 0, processed = 0, totalsSkipped = 0, outOfRange = 0;
    const issues = [], seenKeys = new Map();
    rows.forEach(r => {
      if (!r) { skipped++; return; }
      if (r.isTotal) { totalsSkipped++; return; }
      if (r.outOfRange) { outOfRange++; return; }
      if (r.issues) r.issues.forEach(x => issues.push(x));
      if (r.dupKey) {
        if (seenKeys.has(r.dupKey)) issues.push({ level: 'warn', code: 'duplicate', title: 'فاتورة مكررة محتملة', detail: r.dupKey.replace(/\|/g, ' — ') + ' — تأكد أنها ليست نسخة مكررة من نفس الفاتورة.' });
        else seenKeys.set(r.dupKey, 1);
      }
      if (r.unknownSide) { unknownSide++; return; }
      totals[r.box].net += r.net; totals[r.box].vat += r.vat; totals[r.box].count++; processed++;
    });
    Object.values(totals).forEach(t => { t.net = r2(t.net); t.vat = r2(t.vat); });
    /* de-duplicate identical issue titles keeping first detail */
    const seen = new Set(), uniq = [];
    issues.forEach(x => { const k = x.code + '|' + x.title; if (!seen.has(k)) { seen.add(k); uniq.push(x); } });
    return { totals, skipped, unknownSide, processed, totalsSkipped, outOfRange, issues: uniq };
  }

  function sheetHintFor(name) {
    const n = String(name || '').toLowerCase();
    if (has(n, ['بيع', 'مبيع', 'sale', 'مبيعات'])) return 'sale';
    if (has(n, ['شراء', 'مشتريات', 'purchase', 'bill'])) return 'purchase';
    return null;
  }

  /* ---------------- Excel / CSV state ---------------- */
  let wb = null;
  let currentSheets = [];
  let currentFileName = '';
  let lastAgg = null;

  const drop = $('impDrop'), fileInput = $('impFile');
  if (drop && fileInput) {
    drop.addEventListener('click', () => fileInput.click());
    drop.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileInput.click(); } });
    ['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('drag'); }));
    drop.addEventListener('drop', ev => { const f = ev.dataTransfer.files && ev.dataTransfer.files[0]; if (f) loadFile(f); });
  }
  fileInput.addEventListener('change', ev => { const f = ev.target.files[0]; if (f) loadFile(f); });
  const clearBtn = $('impClearFile');
  if (clearBtn) clearBtn.addEventListener('click', resetImport);

  function setFileInfo(html) { const el = $('impFileInfo'); if (el) el.innerHTML = html; const n = $('impFileName'); if (n) n.textContent = currentFileName; }

  async function loadFile(file) {
    currentFileName = file.name;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['xlsx', 'xls', 'csv', 'pdf'].includes(ext)) {
      $('impOut').innerHTML = `<div class="result bad"><b>صيغة غير مدعومة.</b><br>ارفع ملف Excel (.xlsx/.xls) أو CSV أو PDF من برنامجك المحاسبي.</div>`;
      $('impOut').classList.remove('hidden');
      return;
    }
    if (file.size > 25 * 1024 * 1024) { toast2('حجم الملف كبير جداً (أكثر من 25MB) — قسّم التقرير أو صدّره من جديد'); return; }
    setFileInfo(`<span class="imp-chip warn">جارٍ قراءة ${esc(file.name)}…</span>`);
    try {
      if (ext === 'pdf') { await loadPdf(file); return; }
      if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة بعد — تحقق من الاتصال بالإنترنت ثم أعد المحاولة.');
      const buf = await file.arrayBuffer();
      let wbObj;
      if (ext === 'csv') {
        let text = new TextDecoder('utf-8').decode(buf);
        const bad = (text.match(/�/g) || []).length;
        if (bad > 3) { try { text = new TextDecoder('windows-1256').decode(buf); } catch (e) { /* keep utf-8 */ } }
        /* semicolon-delimited CSVs (some European-locale Excel exports) */
        const firstLine = (text.split(/\r?\n/).find(l => l.trim()) || '');
        if ((firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length) text = text.split(';').join(',');
        wbObj = XLSX.read(text, { type: 'string', cellDates: true });
      } else {
        wbObj = XLSX.read(buf, { type: 'array', cellDates: true });
      }
      wb = wbObj; currentSheets = rowsToSheetData(wbObj);
      if (!currentSheets.length) throw new Error('الملف فارغ أو بلا ورقات مقروءة.');
      showMapping(file.name);
      toast2('تمت قراءة الملف: ' + file.name);
    } catch (e) {
      $('impOut').innerHTML = `<div class="result bad"><b>تعذّرت قراءة الملف.</b><br>${esc(e.message)}<br>تأكد أن الملف بصيغة .xlsx أو .xls أو .csv سليمة، أو صدّر تقريرك من جديد بصيغة Excel.</div>`;
      $('impOut').classList.remove('hidden');
      setFileInfo(`<span class="imp-chip bad">${esc(file.name)} — تعذّرت القراءة</span>`);
    }
  }

  function rowsToSheetData(wbObj) {
    return wbObj.SheetNames.map(name => ({
      name,
      rows: XLSX.utils.sheet_to_json(wbObj.Sheets[name], { header: 1, defval: null, raw: true }),
    }));
  }

  function findHeaderRow(rows) {
    let bestIdx = 0, bestScore = -1;
    for (let i = 0; i < Math.min(15, rows.length); i++) {
      const row = rows[i] || [];
      let score = 0;
      ['net', 'gross', 'vat', 'date', 'invoiceNo', 'party'].forEach(f => { if (detectColumn(row, f) >= 0) score += (f === 'net' || f === 'gross' || f === 'vat') ? 3 : 1; });
      if (score > bestScore) { bestScore = score; bestIdx = i; }
    }
    return bestScore >= 6 ? bestIdx : 0;
  }

  function showMapping(filename) {
    const sheetSel = $('impSheet');
    sheetSel.innerHTML = currentSheets.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('')
      + (currentSheets.length > 1 ? `<option value="all" selected>كل الأوراق (${currentSheets.length})</option>` : '');
    if (currentSheets.length > 1) sheetSel.value = 'all';
    setFileInfo(`<span class="imp-chip ok">${esc(filename)}</span><span class="imp-chip">${currentSheets.length} ورقة</span>`);
    if (drop) drop.classList.add('loaded');
    const t = $('impDropTitle'); if (t) t.textContent = 'تم تحميل الملف — اضغط لاختيار ملف آخر';
    buildMappingOptions();
    goToStep(3);
    processExcel();
  }

  function selectedSheets() {
    const v = $('impSheet').value;
    if (v === 'all' || !currentSheets.length) return currentSheets;
    return [currentSheets[+v]];
  }

  function buildMappingOptions() {
    const sheets = selectedSheets();
    if (!sheets.length) return;
    const first = sheets[0];
    const hr = findHeaderRow(first.rows);
    const headers = first.rows[hr] || [];
    const auto = autoMap(headers);
    $('impMapBody').innerHTML = FIELDS.map(([f, label, req]) => {
      const det = auto[f];
      const opts = `<option value="-1">— بدون عمود —</option>` + headers.map((h, i) =>
        `<option value="${i}" ${i === det ? 'selected' : ''}>${esc(String(h ?? ('عمود ' + (i + 1))).slice(0, 40))}</option>`).join('');
      const badge = det >= 0 ? ' <span class="badge b-ok">تعرّف تلقائياً</span>' : (req ? ' <span class="badge b-bad">مطلوب *</span>' : '');
      return `<tr><td><b>${esc(label)}</b>${badge}</td><td><select id="map_${esc(f)}">${opts}</select></td></tr>`;
    }).join('');
    FIELDS.forEach(([f]) => { const el = $('map_' + f); if (el) el.onchange = processExcel; });
    renderPreview(first, hr, auto);
  }

  function renderPreview(sheet, hr, map) {
    const headers = sheet.rows[hr] || [];
    const chip = $('impSheetChip');
    if (chip) chip.textContent = sheet.name;
    const sampleRows = sheet.rows.slice(hr + 1, hr + 9);
    if (!headers.length) { $('impPreview').innerHTML = '<div class="imp-empty"><b>الملف فارغ أو بلا صف عناوين واضح</b><span>صدّر تقرير فواتير بتفاصيل كاملة من برنامجك.</span></div>'; return; }
    const mappedCols = new Set(Object.values(map || {}).filter(v => v >= 0));
    const th = headers.slice(0, 10).map((h, i) => `<th${mappedCols.has(i) ? ' style="border-bottom:3px solid var(--teal)"' : ''}>${esc(String(h ?? ('عمود ' + (i + 1))).slice(0, 28))}</th>`).join('');
    const body = sampleRows.map((r, ri) => `<tr><td class="imp-rownum">${hr + ri + 2}</td>${(r || []).slice(0, 10).map(c => `<td>${esc(String(c ?? '').slice(0, 26))}</td>`).join('')}</tr>`).join('');
    const headRow = `<tr class="imp-header-row"><td class="imp-rownum">#</td>${th}</tr>`;
    $('impPreview').innerHTML = `<table><thead>${headRow}</thead><tbody>${body}</tbody></table>`;
  }

  function currentMap() {
    const map = {}; FIELDS.forEach(([f]) => map[f] = parseInt($('map_' + f) ? $('map_' + f).value : '-1', 10));
    return map;
  }

  function processExcel() {
    if (!currentSheets.length) return;
    const map = currentMap();
    if (map.net < 0 && map.gross < 0) {
      $('impOut').innerHTML = '<div class="result warn"><b>يلزم عمود واحد على الأقل للمبلغ</b> (قبل الضريبة أو الإجمالي الشامل) — اختره في مطابقة الأعمدة أعلاه.</div>';
      $('impOut').classList.remove('hidden');
      return;
    }
    const results = [];
    selectedSheets().forEach(sh => {
      const hr = findHeaderRow(sh.rows);
      const hint = sheetHintFor(sh.name);
      sh.rows.slice(hr + 1).forEach(cells => {
        if (!cells || cells.every(c => c == null || String(c).trim() === '')) return;
        if (isTotalRow(cells, map)) { results.push({ isTotal: true }); return; }
        results.push(classifyRow(cells, map, hint));
      });
    });
    lastAgg = aggregate(results);
    window.__impTotals = lastAgg.totals;
    renderResults(lastAgg, 'ملف Excel/CSV');
    goToStep(4);
  }
  $('impSheet').addEventListener('change', () => { buildMappingOptions(); processExcel(); });
  $('impSide').addEventListener('change', () => { if (currentSheets.length) processExcel(); });
  ['impDateFrom', 'impDateTo'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => { if (currentSheets.length) processExcel(); }); });
  /* ---------------- PDF ---------------- */
  let pdfLines = [];
  async function loadPdf(file) {
    if (!window.pdfjsLib) throw new Error('مكتبة PDF غير محمّلة بعد — تحقق من الاتصال بالإنترنت ثم أعد المحاولة.');
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/js/vendor/pdf.worker.min.js';
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    pdfLines = [];
    for (let pno = 1; pno <= pdf.numPages; pno++) {
      const page = await pdf.getPage(pno);
      const tc = await page.getTextContent();
      const lines = new Map();
      tc.items.forEach(it => {
        const y = Math.round(it.transform[5] / 4) * 4;
        if (!lines.has(y)) lines.set(y, []);
        lines.get(y).push({ x: it.transform[4], s: it.str });
      });
      [...lines.entries()].sort((a, b) => b[0] - a[0]).forEach(([, items]) => {
        const line = items.sort((a, b) => a.x - b.x).map(i => i.s).join(' ').replace(/\s+/g, ' ').trim();
        if (line) pdfLines.push(line);
      });
    }
    setFileInfo(`<span class="imp-chip ok">${esc(file.name)}</span><span class="imp-chip warn">PDF — ${pdf.numPages} صفحة (أقل دقة من Excel)</span>`);
    if (drop) drop.classList.add('loaded');
    processPdf();
  }

  const PDF_LABELS = [
    ['s15', ['المبيعات الخاضعة للنسبة الأساسية', 'مبيعات خاضعة 15', 'خاضعة للنسبة الأساسية']],
    ['sCit', ['المبيعات الى المواطنين', 'المبيعات للمواطنين']],
    ['s0', ['النسبة الصفرية', 'المبيعات الصفرية', 'خاضعة للنسبة الصفرية']],
    ['sExp', ['الصادرات', 'مبيعات التصدير']],
    ['sExempt', ['المبيعات المعفاة', 'المعفاة من الضريبة']],
    ['p15', ['المشتريات الخاضعة', 'المشتريات المحلية']],
    ['pImp', ['استيراد البضائع', 'الاستيراد الخاضع عند الجمارك']],
    ['pRcm', ['الاحتساب العكسي', 'استيراد الخدمات']],
  ];
  function lastNumberIn(line) {
    const nums = line.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g);
    if (!nums || !nums.length) return null;
    return parseNum(nums[nums.length - 1]);
  }
  function processPdf() {
    const totals = {}; DECL_KEYS.concat(['pExempt', 'pZero']).forEach(k => totals[k] = { net: 0, vat: 0, count: 0 });
    let foundByLabel = 0;
    PDF_LABELS.forEach(([box, labels]) => {
      const line = pdfLines.find(l => labels.some(x => norm(l).includes(norm(x))));
      if (line) {
        const n = lastNumberIn(line);
        if (n != null) { totals[box].net = r2(n); totals[box].count = 1; foundByLabel++; }
      }
    });
    let heuristicRows = 0;
    if (foundByLabel < 3) {
      pdfLines.forEach(line => {
        const low = line.toLowerCase();
        const isSale = has(low, ['بيع', 'مبيعات', 'sale', 'فاتورة عميل']);
        const isPurch = has(low, ['شراء', 'مشتريات', 'purchase', 'فاتورة مورد', 'مورد']);
        if (!isSale && !isPurch) return;
        const nums = (line.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g) || []).map(parseNum).filter(x => x != null);
        if (nums.length < 2) return;
        let net, vat;
        if (nums.length >= 3) { net = nums[nums.length - 3]; vat = nums[nums.length - 2]; }
        else { const gross = nums[nums.length - 1]; net = gross / 1.15; vat = gross - net; }
        const box = has(low, ['تصدير', 'صادرات']) && isSale ? 'sExp' : (isSale ? 's15' : 'p15');
        totals[box].net += net; totals[box].vat += (box === 'sExp' ? 0 : vat); totals[box].count++; heuristicRows++;
      });
    }
    DECL_KEYS.concat(['pExempt', 'pZero']).forEach(k => { totals[k].net = r2(totals[k].net); totals[k].vat = r2(totals[k].vat); });
    window.__impTotals = totals;
    const agg = { totals, skipped: 0, unknownSide: 0, processed: heuristicRows || foundByLabel, totalsSkipped: 0, outOfRange: 0, issues: [] };
    if (foundByLabel < 3) agg.issues.push({ level: 'warn', code: 'pdfHeuristic', title: 'استخراج PDF استدلالي', detail: 'لم تُعثر على عناوين خانات إقرار جاهزة داخل الملف؛ استُنتجت الأرقام من أسطر المعاملات. قارن المعاينة بالأرقام قبل التعبئة، وفضّل Excel عند توفره.' });
    lastAgg = agg;
    const preview = pdfLines.slice(0, 8).map(l => `<tr><td>${esc(l.slice(0, 120))}</td></tr>`).join('');
    renderResults(agg, 'ملف PDF', `نوع الاستخراج: ${foundByLabel >= 3 ? 'عناوين خانات إقرار جاهزة داخل الملف' : 'أسطر معاملات داخل الملف'} — PDF أقل موثوقية من Excel؛ قارن الأرقام قبل تعبئة الإقرار.`);
    $('impOut').insertAdjacentHTML('afterbegin', `<div class="note"><b>معاينة نص PDF (أول الأسطر):</b><table>${preview}</table></div>`);
    goToStep(4);
  }

  /* ---------------- quality report + results ---------------- */
  function qualityScore(agg) {
    const total = agg.processed + agg.skipped + agg.unknownSide + agg.totalsSkipped;
    if (!total) return 0;
    let score = (agg.processed / total) * 100;
    score -= Math.min(30, agg.issues.length * 5);
    return clamp01(score);
  }
  function renderResults(agg, sourceLabel, extraNote) {
    const t = agg.totals;
    const rateFor = k => (k === 's0' || k === 'sExp' || k === 'sExempt' || k === 'pExempt' || k === 'pZero') ? '—' : '15%';
    const rowsHtml = DECL_KEYS.concat(['pExempt', 'pZero']).map(k => {
      const v = t[k];
      const dim = v.count === 0 ? ' style="opacity:.55"' : '';
      return `<tr${dim}><td>${esc(BOX_LABELS[k])}</td><td class="num">${fmt(v.net)}</td><td class="num">${rateFor(k)}</td><td class="num">${(k === 'pExempt' || k === 'pZero') ? 'مستبعدة' : fmt(v.vat)}</td><td class="num">${v.count}</td></tr>`;
    }).join('');
    const salesVat = r2(t.s15.vat + t.sCit.vat + t.pRcm.vat);
    const inputVat = r2(t.p15.vat + t.pImp.vat + t.pRcm.vat);
    const net = r2(salesVat - inputVat);
    const score = qualityScore(agg);
    const level = score >= 85 ? 'good' : score >= 60 ? 'mid' : 'low';

    /* quality ring + bar */
    const ring = $('impQualityRing'), sc = $('impQualityScore');
    if (ring) { ring.className = 'imp-ring ' + level; ring.style.setProperty('--p', score); }
    if (sc) sc.innerHTML = score + (agg.processed ? '<small>جودة الاستيراد</small>' : '<small>لا بيانات</small>');
    const bar = $('impQualityBar');
    if (bar) { bar.className = 'imp-q-bar' + (level === 'mid' ? ' mid' : level === 'low' ? ' low' : ''); bar.firstElementChild.style.width = score + '%'; }
    const title = $('impQualityTitle');
    if (title) title.textContent = score >= 85 ? 'جودة ممتازة — الأرقام جاهزة للمراجعة والتعبئة' : score >= 60 ? 'جودة مقبولة — راجع التنبيهات قبل التعبئة' : 'جودة منخفضة — صحّح المطابقة أو نوع السجلات أولاً';
    const qtext = $('impQualityText');
    if (qtext) qtext.textContent = `من ${sourceLabel}: صُنّف ${agg.processed} سجلاً. ${agg.unknownSide ? 'يوجد سجلات غير محددة النوع — حدّد نوع السجلات من الخطوة 2.' : ''} ${agg.totalsSkipped ? `استُبعدت ${agg.totalsSkipped} صفوف إجماليات.` : ''} ${agg.outOfRange ? `استُبعدت ${agg.outOfRange} خارج نطاق التواريخ.` : ''}`;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('qProcessed', agg.processed); set('qSkipped', agg.skipped); set('qUnknown', agg.unknownSide); set('qIssues', agg.issues.length);
    set('kpiNetVat', fmt(net) + ' ريال'); set('kpiSalesVat', fmt(salesVat) + ' ريال'); set('kpiInputVat', fmt(inputVat) + ' ريال');
    const netBox = $('kpiNetBox'); if (netBox) netBox.classList.toggle('negative', net < 0);
    const rowsEl = $('impQualityRows'); if (rowsEl) rowsEl.innerHTML = rowsHtml;

    /* issues list (first 6 visible, rest in details) */
    const list = $('impIssuesList'), detBox = $('impDetailsBox');
    if (list) {
      const item = x => `<div class="imp-issue ${x.level === 'err' ? 'err' : 'warn'}"><span class="badge ${x.level === 'err' ? 'b-bad' : 'b-warn'}">${x.level === 'err' ? 'خطأ' : 'تنبيه'}</span><div><b>${esc(x.title)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</div></div>`;
      list.innerHTML = agg.issues.slice(0, 6).map(item).join('');
      if (detBox) detBox.innerHTML = agg.issues.length > 6
        ? `<details class="imp-details"><summary>عرض كل التنبيهات (${agg.issues.length})</summary>${agg.issues.slice(6).map(item).join('')}</details>` : '';
    }
    /* acknowledgement gate when quality is imperfect */
    const needsAck = agg.processed > 0 && (score < 85 || agg.unknownSide > 0 || agg.issues.length > 0);
    const ackBox = $('impAckBox');
    if (ackBox) ackBox.style.display = needsAck ? '' : 'none';
    const ack = $('impAckConfirm'); if (ack) ack.checked = false;
    updateFillState();

    /* backward-compatible summary block (tests/screenshot flows read #impOut) */
    const out = $('impOut');
    out.classList.remove('hidden');
    out.innerHTML = `
      <div class="result ${net > 0 ? '' : 'warn'}">
        <b>من ${esc(sourceLabel)}:</b> صافي الضريبة المتوقع <b class="big num">${fmt(net)} ريال</b>
        ${net > 0 ? '(مستحقة السداد)' : net < 0 ? '(رصيد دائن)' : '(صفر — مدخلات = مخرجات)'}
        <div class="help">صفوف مصنّفة: ${agg.processed} · متخطاة (بلا مبلغ): ${agg.skipped} · غير مصنّفة النوع: ${agg.unknownSide}
        ${agg.unknownSide ? ' — حدّد نوع السجلات (مبيعات/مشتريات) من خطوة الرفع ثم ستُصنّف تلقائياً.' : ''}</div>
        ${extraNote ? `<div class="note">${esc(extraNote)}</div>` : ''}
      </div>
      <table><tr><th>خانة الإقرار</th><th>القيمة قبل الضريبة (ريال)</th><th>النسبة</th><th>الضريبة (ريال)</th><th>عدد السجلات</th></tr>${rowsHtml}</table>`;
  }

  function updateFillState() {
    const btn = $('impFillBtn'); if (!btn) return;
    const ack = $('impAckConfirm');
    const needsAck = $('impAckBox') && $('impAckBox').style.display !== 'none';
    const ready = lastAgg && lastAgg.processed > 0 && (!needsAck || (ack && ack.checked));
    btn.disabled = !ready;
    btn.title = ready ? '' : 'راجع الأرقام وأكّد المراجعة أولاً';
  }
  const ackEl = $('impAckConfirm');
  if (ackEl) ackEl.addEventListener('change', updateFillState);

  function fillReturn() {
    const t = window.__impTotals; if (!t) return;
    const values = {};
    const set = (key, v) => { values['ret_' + key] = v ? r2(v) : ''; };
    set('s15', t.s15.net); set('sCit', t.sCit.net); set('s0', t.s0.net);
    set('sExp', t.sExp.net); set('sExempt', t.sExempt.net);
    set('p15', t.p15.net); set('pImp', t.pImp.net); set('pRcm', t.pRcm.net);
    handoffTo('return', values, 'تمت تعبئة الإقرار من الملف — راجع الصافي في صفحة الإقرار قبل الإرسال');
  }
  $('impFillBtn').addEventListener('click', fillReturn);
  $('impPrintBtn').addEventListener('click', () => {
    document.body.classList.add('print-import');
    window.print();
    setTimeout(() => document.body.classList.remove('print-import'), 800);
  });
  $('impRestartBtn').addEventListener('click', resetImport);

  /* ---------------- stepper navigation ---------------- */
  function goToStep(n) {
    for (let i = 1; i <= 5; i++) {
      const pane = $('impPane' + i), step = $('impStep' + i);
      if (pane) pane.classList.toggle('hidden', i !== n);
      if (step) { step.classList.toggle('active', i === n); step.classList.toggle('done', i < n); }
    }
    const pane = $('impPane' + n);
    if (pane) pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  ['impStep1', 'impStep2', 'impStep3', 'impStep4', 'impStep5'].forEach((id, idx) => {
    const el = $(id); if (!el) return;
    el.addEventListener('click', () => {
      const target = idx + 1;
      if ((target >= 3 && !currentSheets.length && !pdfLines.length) || (target >= 4 && !lastAgg)) { toast2('ارفع ملفاً أولاً لإكمال هذه الخطوة'); return; }
      goToStep(target);
    });
  });

  function resetImport() {
    wb = null; currentSheets = []; currentFileName = ''; lastAgg = null; pdfLines = [];
    window.__impTotals = null;
    fileInput.value = '';
    if (drop) drop.classList.remove('loaded', 'drag');
    const t = $('impDropTitle'); if (t) t.textContent = 'اسحب الملف هنا أو اضغط للاختيار';
    setFileInfo('');
    $('impSheet').innerHTML = '<option value="-1">ارفع ملفاً أولاً</option>';
    $('impOut').innerHTML = ''; $('impOut').classList.add('hidden');
    goToStep(1);
    toast2('بدأ استيراد جديد');
  }

  /* ---------------- template + sample ---------------- */
  function buildDemoWorkbook() {
    if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة بعد — تحقق من الاتصال.');
    const headers = ['تاريخ الفاتورة', 'نوع العملية', 'رقم الفاتورة', 'الطرف', 'الرقم الضريبي للطرف', 'الوصف', 'المبلغ قبل الضريبة', 'نسبة الضريبة %', 'قيمة الضريبة', 'الإجمالي الشامل'];
    const sales = [
      ['2026-04-05', 'بيع', 'INV-101', 'شركة النور', '310122393500003', 'مبيعات محلية', 10000, 15, 1500, 11500],
      ['2026-04-12', 'بيع', 'INV-102', 'عميل تصدير خليجي', '', 'صادرات خارج دول التعاون', 5000, 0, 0, 5000],
      ['2026-04-20', 'بيع', 'INV-103', 'مستأجر', '', 'إيجار عقار سكني — معفاة', 3000, 0, 0, 3000],
    ];
    const purch = [
      ['2026-04-03', 'شراء محلي', 'BILL-55', 'مؤسسة الخليج', '300123456700003', 'مواد خام', 3000, 15, 450, 3450],
      ['2026-04-09', 'استيراد بضائع', 'IMP-7', 'مورد صيني', '', 'استيراد بضائع — جمارك', 6000, 15, 900, 6900],
      ['2026-04-15', 'استيراد خدمات', 'SVC-9', 'شركة برمجيات أجنبية', '', 'خدمات مستوردة — احتساب عكسي', 2000, 15, 300, 2300],
    ];
    const wbObj = XLSX.utils.book_new();
    [['مبيعات', sales], ['مشتريات', purch]].forEach(([name, rows]) => {
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = headers.map(() => ({ wch: 18 }));
      XLSX.utils.book_append_sheet(wbObj, ws, name);
    });
    return wbObj;
  }

  $('impTemplateBtn').addEventListener('click', () => {
    try { XLSX.writeFile(buildDemoWorkbook(), 'قالب-ضريبة-القيمة-المضافة.xlsx'); toast2('تم تنزيل القالب — املأ الورقتين ثم ارفعهما هنا'); }
    catch (e) { toast2(e.message); }
  });

  $('impSampleBtn').addEventListener('click', () => {
    try {
      const wbObj = buildDemoWorkbook();
      const buf = XLSX.write(wbObj, { type: 'array', bookType: 'xlsx' });
      wb = XLSX.read(buf, { type: 'array' });
      currentSheets = rowsToSheetData(wb);
      currentFileName = '(ملف تجريبي مولّد داخل المتصفح)';
      $('impOut').innerHTML = '';
      showMapping(currentFileName);
      toast2('هذا ملف مثال — ارفع ملفك الحقيقي بنفس الأعمدة');
    } catch (e) { $('impOut').innerHTML = `<div class="result bad"><b>${esc(e.message)}</b></div>`; }
  });

  onReady(() => { renderGuide(); goToStep(1); updateFillState(); });
})();
