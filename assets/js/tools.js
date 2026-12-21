/* Saudi VAT Advisor — Haseem-inspired tools: document generators (invoice /
   quote / credit-debit notes / vouchers with ZATCA TLV QR), QR reader,
   free calculators (percentage, discount, zakat, GOSI, end-of-service,
   penalties), expenses & supplier bills register, bank reconciliation.
   All local-first; logged-in users also save summaries to their account. */
(function () {
  const $ = id => document.getElementById(id);
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const fmt = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayStr = () => new Date().toISOString().slice(0, 10);
  function toast2(m) { if (typeof toast === 'function') toast(m); else alert(m); }
  const onEv = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  function track(type, title, payload) { window.dispatchEvent(new CustomEvent('vat:' + type, { detail: { title, ...payload } })); }

  /* ============ Arabic amount in words (tafqeet) ============ */
  const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const HUNDREDS = ['', 'مائة', 'مئتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
  function groupWords(n) {
    const parts = [];
    const h = Math.floor(n / 100), rem = n % 100;
    if (h) parts.push(HUNDREDS[h]);
    const w = h ? 'و' : '';
    if (rem >= 10 && rem < 20) parts.push(w + TEENS[rem - 10]);
    else {
      if (rem >= 20) parts.push(w + TENS[Math.floor(rem / 10)]);
      if (rem % 10) parts.push((rem >= 20 ? 'و' : w) + ONES[rem % 10]);
    }
    return parts.join(' ');
  }
  function amountWords(num) {
    let n = Math.floor(Math.abs(+num || 0));
    if (n === 0) return 'صفر';
    const scales = [[1000000000, 'مليار', 'ملياران', 'مليارات'], [1000000, 'مليون', 'مليونان', 'ملايين'], [1000, 'ألف', 'ألفان', 'آلاف']];
    const out = [];
    for (const [val, sg, du, pl] of scales) {
      const g = Math.floor(n / val); n %= val;
      if (!g) continue;
      if (g === 1) out.push(sg);
      else if (g === 2) out.push(du);
      else if (g <= 10) out.push(groupWords(g) + ' ' + pl);
      else out.push(groupWords(g) + ' ' + sg);
    }
    if (n) out.push(groupWords(n));
    return out.join(' و');
  }
  function tafqeet(amount) {
    const totalHalala = Math.round(Math.abs(+amount || 0) * 100);
    const riyal = Math.floor(totalHalala / 100), halala = totalHalala % 100;
    let s = 'فقط ' + amountWords(riyal) + ' ريال';
    if (halala) s += ' و' + amountWords(halala) + ' هللة';
    return s + ' لا غير';
  }
  window.__tafqeet = tafqeet;

  /* ============ ZATCA TLV QR ============ */
  function tlvEncode(tags) {
    let bin = '';
    Object.entries(tags).forEach(([tag, val]) => {
      const bytes = new TextEncoder().encode(String(val));
      bin += String.fromCharCode(+tag, bytes.length);
      bytes.forEach(b => bin += String.fromCharCode(b));
    });
    return btoa(bin);
  }
  function tlvDecode(text) {
    let bin;
    try { bin = atob(String(text).trim()); } catch (e) { return null; }
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const out = {}; let i = 0;
    while (i + 1 < bytes.length) {
      const tag = bytes[i], len = bytes[i + 1];
      if (i + 2 + len > bytes.length) break;
      out[tag] = new TextDecoder().decode(bytes.slice(i + 2, i + 2 + len));
      i += 2 + len;
    }
    return Object.keys(out).length ? out : null;
  }
  function qrSvg(text, cell) {
    if (!window.qrcode) return '';
    try {
      const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
      return qr.createSvgTag({ cellSize: cell || 3, margin: 6, scalable: true });
    } catch (e) { return ''; }
  }

  /* ============ Document generator ============ */
  let docs = [];
  try { docs = JSON.parse(localStorage.getItem('vatDocsV1') || '[]'); } catch (e) { docs = []; }
  let genCounter = 1001;
  try { genCounter = +(localStorage.getItem('vatDocCounter') || 1001); } catch (e) {}
  function saveDocs() { try { localStorage.setItem('vatDocsV1', JSON.stringify(docs)); localStorage.setItem('vatDocCounter', genCounter); } catch (e) {} }

  const GEN_TYPES = {
    invoice: 'فاتورة ضريبية', simplified: 'فاتورة ضريبية مبسطة', credit: 'إشعار دائن', debit: 'إشعار مدين', quote: 'عرض سعر',
  };
  function genItemsData() {
    return [...document.querySelectorAll('#genItems .gen-item')].map(row => ({
      desc: row.querySelector('[data-f=desc]').value,
      qty: +row.querySelector('[data-f=qty]').value || 0,
      price: +row.querySelector('[data-f=price]').value || 0,
      rate: +row.querySelector('[data-f=rate]').value || 0,
    })).filter(it => it.desc || it.qty || it.price);
  }
  function totalsOf(items) {
    let net = 0, vat = 0;
    items.forEach(it => { const n = r2(it.qty * it.price); it.net = n; it.vat = r2(n * it.rate / 100); net += n; vat += it.vat; });
    return { net: r2(net), vat: r2(vat), gross: r2(net + vat) };
  }
  let lastGenTotals = { net: 0, vat: 0, gross: 0 };
  function renderGen() {
    if (!$('genPreview') || !$('genType')) return;
    const type = $('genType').value;
    const items = genItemsData();
    const t = totalsOf(items); lastGenTotals = t;
    if (!items.some(it => (it.desc || '').trim() || it.price > 0) && !$('genSeller').value.trim() && !$('genBuyer').value.trim()) {
      $('genPreview').innerHTML = '<div style="text-align:center;padding:26px 12px;border:2px dashed var(--line-strong);border-radius:14px;color:var(--muted)"><div style="font-size:30px;margin-bottom:6px">🧾</div><b style="color:var(--ink);font-size:16px">لم تبدأ بعد — المعاينة فارغة</b><div class="help" style="margin-top:4px">املأ بيانات المستند وأضف بنداً واحداً على الأقل لتظهر الفاتورة هنا، أو اضغط «فاتورة مثال» للتجربة فوراً.</div></div>';
      return;
    }
    const isQuote = type === 'quote';
    const rows = items.length ? items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.desc)}</td><td class="num">${it.qty}</td><td class="num">${fmt(it.price)}</td><td class="num">${it.rate}%</td><td class="num">${fmt(it.net)}</td><td class="num">${fmt(it.vat)}</td><td class="num">${fmt(it.net + it.vat)}</td></tr>`).join('')
      : '<tr><td colspan="8" style="text-align:center;color:var(--muted)">أضف بنوداً للفاتورة من نموذج الإدخال</td></tr>';
    const qrText = (!isQuote && t.gross > 0 && $('genSellerVat').value.trim()) ? tlvEncode({
      1: $('genSeller').value || '—', 2: $('genSellerVat').value.trim(),
      3: new Date($('genDate').value || Date.now()).toISOString(),
      4: String(t.gross), 5: String(t.vat),
    }) : '';
    $('genPreview').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap">
        <div style="display:flex;gap:12px;align-items:center">
          <img src="/assets/logo-192.png" alt="" width="52" height="52" style="border-radius:12px">
          <div><b style="font-family:'Amiri',serif;font-size:21px">${esc($('genSeller').value || 'اسم المنشأة/البائع')}</b><br>
          <span class="help">رقم ضريبي: <span class="num" dir="ltr">${esc($('genSellerVat').value || '—')}</span></span><br>
          <span class="help">الفرع: ${esc($('genBranch').value || '—')}</span></div>
        </div>
        <div style="text-align:left">
          <span class="badge ${isQuote ? 'b-info' : 'b-ok'}" style="font-size:14px;padding:6px 16px">${GEN_TYPES[type]}</span><br>
          <span class="help">رقم: <b class="num" dir="ltr">${esc($('genNo').value || '—')}</b></span><br>
          <span class="help">التاريخ: <span class="num" dir="ltr">${esc($('genDate').value || '—')}</span></span>
          ${isQuote ? `<br><span class="help">صالح حتى: <span class="num" dir="ltr">${esc($('genDue').value || '—')}</span></span>` : `<br><span class="help">الاستحقاق: <span class="num" dir="ltr">${esc($('genDue').value || '—')}</span></span>`}
        </div>
      </div>
      <div class="note" style="margin-top:14px">
        <b>من:</b> ${esc($('genSeller').value || '—')} (<span class="num" dir="ltr">${esc($('genSellerVat').value || '—')}</span>)<br>
        <b>إلى:</b> ${esc($('genBuyer').value || '—')} ${$('genBuyerVat').value ? '— رقم ضريبي: <span class="num" dir="ltr">' + esc($('genBuyerVat').value) + '</span>' : ''}${$('genBuyerAddr').value ? '<br>' + esc($('genBuyerAddr').value) : ''}
        ${$('genRef').value ? `<br><b>مرجع المستند الأصلي:</b> ${esc($('genRef').value)}` : ''}
      </div>
      <table style="table-layout:fixed"><colgroup><col style="width:5%"><col style="width:27%"><col style="width:9%"><col style="width:17%"><col style="width:10%"><col style="width:12%"><col style="width:10%"><col style="width:10%"></colgroup><tr><th>#</th><th>الوصف</th><th>الكمية</th><th>السعر قبل الضريبة</th><th>نسبة الضريبة</th><th>الصافي</th><th>الضريبة</th><th>الإجمالي</th></tr>${rows}</table>
      <div style="display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;margin-top:14px;align-items:flex-start">
        <div style="min-width:260px">
          <table style="width:300px;margin-top:0">
            <tr><td>الإجمالي قبل الضريبة</td><td class="num">${fmt(t.net)}</td></tr>
            <tr><td>ضريبة القيمة المضافة</td><td class="num">${fmt(t.vat)}</td></tr>
            <tr class="total"><td>${isQuote ? 'الإجمالي التقديري' : 'المبلغ المستحق'}</td><td class="num">${fmt(t.gross)} ريال</td></tr>
          </table>
          ${$('genNotes').value ? `<div class="note">${esc($('genNotes').value)}</div>` : ''}
        </div>
        ${qrText ? `<div style="text-align:center"><div>${qrSvg(qrText, 2)}</div><div class="help" style="max-width:150px">رمز QR — صيغة TLV لهيئة ZATCA (المرحلة الأولى).</div></div>` : ''}
      </div>
      <div class="note"><b>المبلغ كتابةً:</b> ${tafqeet(t.gross)}</div>`;
  }
  function addGenItem(desc = '', qty = 1, price = '', rate = 15) {
    if (!$('genItems')) return;
    const row = document.createElement('div');
    row.className = 'gen-item';
    row.innerHTML = `
      <input data-f="desc" placeholder="وصف البند" value="${esc(desc)}" style="flex:2">
      <input data-f="qty" type="number" step="any" value="${qty}" placeholder="كمية" style="flex:.7">
      <input data-f="price" type="number" step="0.01" value="${price}" placeholder="السعر قبل الضريبة" style="flex:1">
      <select data-f="rate" style="flex:.8">
        <option value="15" ${rate === 15 ? 'selected' : ''}>15%</option>
        <option value="0" ${rate === 0 ? 'selected' : ''}>0% صفري/معفى</option>
      </select>
      <button type="button" class="btn btn-sm btn-danger gen-del">×</button>`;
    row.querySelector('.gen-del').onclick = () => { row.remove(); renderGen(); };
    $('genItems').appendChild(row);
    row.querySelectorAll('input,select').forEach(el => el.addEventListener('input', renderGen));
  }
  onEv('genAddItem', 'click', () => { addGenItem(); renderGen(); });
  ['genType', 'genSeller', 'genSellerVat', 'genBuyer', 'genBuyerVat', 'genBuyerAddr', 'genNo', 'genDate', 'genDue', 'genBranch', 'genRef', 'genNotes']
    .forEach(id => { const el = $(id); if (el) el.addEventListener('input', renderGen); el && el.addEventListener('change', renderGen); });
  onEv('genType', 'change', () => { const rr = $('genRefRow'); if (rr) rr.style.display = ['credit', 'debit'].includes($('genType').value) ? '' : 'none'; });

  function printDoc() {
    document.body.classList.add('print-doc');
    window.print();
    setTimeout(() => document.body.classList.remove('print-doc'), 800);
  }
  onEv('genPrint', 'click', () => { renderGen(); printDoc(); });
  /* Clean standalone PDF: the invoice is drawn on a canvas (browser-shapes
     Arabic text natively) and embedded into a minimal hand-built PDF, so the
     file contains no browser header/footer, no site chrome and no URL. */
  function loadImgEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('تعذّر تحميل الصورة'));
      img.src = src;
    });
  }
  function buildPdfBytes(jpegBytes, w, h) {
    const enc = new TextEncoder();
    const parts = [];
    let len = 0;
    const push = s => { const b = typeof s === 'string' ? enc.encode(s) : s; parts.push(b); len += b.length; };
    const content = 'q\n595.28 0 0 841.89 0 0 cm\n/Im1 Do\nQ\n';
    const objs = {
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>',
    };
    push('%PDF-1.4\n');
    const offsets = {};
    const writeObj = (n, body) => { offsets[n] = len; push(n + ' 0 obj\n'); push(body); push('\nendobj\n'); };
    writeObj(1, objs[1]); writeObj(2, objs[2]); writeObj(3, objs[3]);
    offsets[4] = len;
    push('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>\nstream\n');
    push(jpegBytes);
    push('\nendstream\nendobj\n');
    writeObj(5, '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream');
    const xrefPos = len;
    let xref = 'xref\n0 6\n0000000000 65535 f \n';
    for (let i = 1; i <= 5; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    push(xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF');
    const out = new Uint8Array(len);
    let at = 0;
    parts.forEach(p => { out.set(p, at); at += p.length; });
    return out;
  }
  async function downloadInvoicePdf() {
    const type = $('genType').value;
    const isQuote = type === 'quote';
    const items = genItemsData();
    if (!items.length) { toast2('أضف بنداً واحداً على الأقل قبل تنزيل PDF'); return; }
    const t = totalsOf(items);
    const qrText = (!isQuote && t.gross > 0 && $('genSellerVat').value.trim()) ? tlvEncode({
      1: $('genSeller').value || '—', 2: $('genSellerVat').value.trim(),
      3: new Date($('genDate').value || Date.now()).toISOString(),
      4: String(t.gross), 5: String(t.vat),
    }) : '';
    const W = 1240, H = 1754, M = 80, CW = W - M * 2;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#111'; x.textBaseline = 'top';
    // header: seller (right, RTL reading start) + doc meta (left)
    try { const logo = await loadImgEl('/assets/logo-192.png'); x.drawImage(logo, M + CW - 92, M - 6, 92, 92); } catch (e) {}
    x.textAlign = 'right';
    x.font = 'bold 34px Tahoma, Arial'; x.fillStyle = '#12362a';
    x.fillText($('genSeller').value || 'اسم المنشأة/البائع', M + CW - 108, M + 2);
    x.font = '22px Tahoma, Arial'; x.fillStyle = '#555';
    x.fillText('رقم ضريبي: ' + ($('genSellerVat').value || '—'), M + CW - 108, M + 52);
    if ($('genBranch').value) x.fillText('الفرع: ' + $('genBranch').value, M + CW - 108, M + 84);
    x.textAlign = 'left';
    x.font = 'bold 32px Tahoma, Arial'; x.fillStyle = '#0aa06e';
    x.fillText(GEN_TYPES[type], M, M + 2);
    x.font = '22px Tahoma, Arial'; x.fillStyle = '#333';
    x.fillText('رقم: ' + ($('genNo').value || '—'), M, M + 52);
    x.fillText('التاريخ: ' + ($('genDate').value || '—'), M, M + 84);
    x.fillText((isQuote ? 'صالح حتى: ' : 'الاستحقاق: ') + ($('genDue').value || '—'), M, M + 116);
    let y = M + 160;
    x.strokeStyle = '#0aa06e'; x.lineWidth = 4;
    x.beginPath(); x.moveTo(M, y); x.lineTo(M + CW, y); x.stroke();
    y += 18;
    // parties box
    x.fillStyle = '#f2f6f4'; x.fillRect(M, y, CW, 118);
    x.fillStyle = '#222'; x.font = '24px Tahoma, Arial'; x.textAlign = 'right';
    const sellerLine = 'من: ' + ($('genSeller').value || '—') + ' (' + ($('genSellerVat').value || '—') + ')';
    x.fillText(sellerLine, M + CW - 16, y + 16);
    const buyerLine = 'إلى: ' + ($('genBuyer').value || '—') + ($('genBuyerVat').value ? ' — رقم ضريبي: ' + $('genBuyerVat').value : '');
    x.fillText(buyerLine, M + CW - 16, y + 52);
    if ($('genBuyerAddr').value) x.fillText($('genBuyerAddr').value, M + CW - 16, y + 86);
    if ($('genRef').value) { x.font = '20px Tahoma, Arial'; x.fillText('مرجع المستند الأصلي: ' + $('genRef').value, M + CW - 16, y + 90); }
    y += 140;
    // items table (physical columns left→right; drawn for RTL reading)
    const cols = [
      { h: 'الإجمالي', w: 160, align: 'right' }, { h: 'الضريبة', w: 130, align: 'right' },
      { h: 'الصافي', w: 160, align: 'right' }, { h: 'الضريبة %', w: 90, align: 'center' },
      { h: 'السعر قبل الضريبة', w: 180, align: 'right' }, { h: 'الكمية', w: 100, align: 'center' },
      { h: 'الوصف', w: CW - 160 - 130 - 160 - 90 - 180 - 100 - 60, align: 'right' }, { h: '#', w: 60, align: 'center' },
    ];
    const rowH = 46;
    x.fillStyle = '#e9f6f0'; x.fillRect(M, y, CW, rowH);
    x.font = 'bold 22px Tahoma, Arial'; x.fillStyle = '#12362a';
    let cx = M + CW;
    cols.forEach(c => { x.textAlign = c.align; x.fillText(c.h, cx - 10, y + 11); cx -= c.w; });
    y += rowH;
    x.font = '23px Tahoma, Arial'; x.fillStyle = '#222';
    items.forEach((it, i) => {
      const vals = [fmt(it.net + it.vat), fmt(it.vat), fmt(it.net), it.rate + '%', fmt(it.price), String(it.qty), it.desc, String(i + 1)];
      let px = M + CW;
      x.strokeStyle = '#ddd'; x.lineWidth = 1;
      x.strokeRect(M, y, CW, rowH);
      cols.forEach((c, ci) => {
        if (ci > 0) { x.beginPath(); x.moveTo(px - cols[ci - 1].w, y); x.lineTo(px - cols[ci - 1].w, y + rowH); x.stroke(); }
        x.textAlign = c.align;
        x.fillText(vals[ci], px - 10, y + 11);
        px -= c.w;
      });
      y += rowH;
    });
    y += 26;
    // totals (right) beside QR (left) in one row
    const totW = 440, totX = M + CW - totW;
    const totRows = [
      ['الإجمالي قبل الضريبة', fmt(t.net)], ['ضريبة القيمة المضافة', fmt(t.vat)],
      [isQuote ? 'الإجمالي التقديري' : 'المبلغ المستحق', fmt(t.gross) + ' ريال'],
    ];
    totRows.forEach((r, ri) => {
      const ry = y + ri * 48;
      x.strokeStyle = '#ccc'; x.strokeRect(totX, ry, totW, 48);
      x.textAlign = 'right'; x.font = (ri === 2 ? 'bold 25px' : '23px') + ' Tahoma, Arial';
      x.fillStyle = ri === 2 ? '#0aa06e' : '#222';
      x.fillText(r[0], totX + totW - 14, ry + 11);
      x.textAlign = 'left'; x.fillText(r[1], totX + 14, ry + 11);
    });
    let bottomY = y + totRows.length * 48;
    if (qrText) {
      try {
        const svgBlob = new Blob([qrSvg(qrText, 4)], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(svgBlob);
        const qrImg = await loadImgEl(url);
        const qs = 190;
        x.drawImage(qrImg, M, y + 4, qs, qs);
        URL.revokeObjectURL(url);
        x.textAlign = 'center'; x.font = '17px Tahoma, Arial'; x.fillStyle = '#555';
        x.fillText('رمز QR — TLV (المرحلة الأولى)', M + qs / 2, y + qs + 8);
        bottomY = Math.max(bottomY, y + qs + 40);
      } catch (e) { /* QR optional in PDF if svg load fails */ }
    }
    if ($('genNotes').value) {
      x.textAlign = 'right'; x.font = '22px Tahoma, Arial'; x.fillStyle = '#333';
      x.fillText($('genNotes').value, M + CW, bottomY + 30);
      bottomY += 48;
    }
    x.fillStyle = '#f7faf8'; x.fillRect(M, bottomY + 16, CW, 64);
    x.strokeStyle = '#bcd8c9'; x.strokeRect(M, bottomY + 16, CW, 64);
    x.textAlign = 'right'; x.font = '23px Tahoma, Arial'; x.fillStyle = '#12362a';
    x.fillText('المبلغ كتابةً: ' + tafqeet(t.gross), M + CW - 16, bottomY + 34);
    const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92));
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    const pdf = buildPdfBytes(jpeg, W, H);
    const pdfBlob = new Blob([pdf], { type: 'application/pdf' });
    const noClean = String($('genNo').value || 'document').replace(/[^\w\-]+/g, '-');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(pdfBlob);
    a.download = GEN_TYPES[type].replace(/\s+/g, '-') + '-' + noClean + '.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast2('تم تنزيل ملف PDF النظيف');
  }
  onEv('genPdf', 'click', async () => {
    renderGen();
    try { await downloadInvoicePdf(); }
    catch (e) {
      toast2('تعذّر إنشاء PDF: ' + e.message);
      const prev = $('genPreview');
      if (!prev) return;
      const html = '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>فاتورة</title>'
        + '<style>@page{margin:12mm}body{font-family:Tahoma,Arial,sans-serif;direction:rtl;color:#000;padding:4mm}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border:1px solid #bbb;padding:6px 8px;text-align:right;font-size:13px}svg{width:30mm;height:auto}</style></head><body>'
        + prev.innerHTML + '</body></html>';
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      const w = window.open(url, '_blank');
      if (w) w.addEventListener('load', () => setTimeout(() => w.print(), 350));
    }
  });
  onEv('genToInvoice', 'click', () => {
    if ($('genType').value !== 'quote') { toast2('حوّل نوع المستند إلى «عرض سعر» أولاً'); return; }
    $('genType').value = 'invoice'; $('genType').dispatchEvent(new Event('change'));
    $('genNo').value = 'INV-' + (genCounter++);
    renderGen(); toast2('تم تحويل العرض إلى فاتورة ضريبية برقم جديد');
  });
  onEv('genSave', 'click', () => {
    const items = genItemsData(); const t = totalsOf(items);
    if (!items.length) { toast2('أضف بنداً واحداً على الأقل قبل الحفظ'); return; }
    const doc = {
      id: 'd' + Date.now(), kind: $('genType').value, no: $('genNo').value || ('INV-' + (genCounter++)),
      title: `${GEN_TYPES[$('genType').value]} ${$('genNo').value} — ${$('genBuyer').value || ''}`,
      seller: $('genSeller').value, sellerVat: $('genSellerVat').value, buyer: $('genBuyer').value, buyerVat: $('genBuyerVat').value,
      date: $('genDate').value, due: $('genDue').value, branch: $('genBranch').value, status: $('genStatus').value,
      items, totals: t, createdAt: Date.now(),
    };
    docs.unshift(doc); saveDocs(); renderDocs();
    track('doc', doc.title, { kind: doc.kind, no: doc.no, gross: t.gross, due: doc.due, status: doc.status });
    toast2('تم حفظ المستند في سجلاتك');
  });
  onEv('genSample', 'click', () => {
    $('genType').value = 'invoice'; $('genType').dispatchEvent(new Event('change'));
    $('genSeller').value = savedValue('coName') || '';
    $('genSellerVat').value = savedValue('coVat') || '310122393500003'; // demo VAT so the sample QR renders — replace with your own
    $('genBuyer').value = 'شركة المستقبل'; $('genBuyerVat').value = '310123456700003';
    $('genNo').value = 'INV-' + (genCounter); $('genDate').value = todayStr();
    const d = new Date(); d.setDate(d.getDate() + 30); $('genDue').value = d.toISOString().slice(0, 10);
    $('genItems').innerHTML = '';
    addGenItem('خدمات استشارية', 2, 5000, 15);
    addGenItem('توريد بضائع — تصدير', 10, 200, 0);
    renderGen(); toast2('تم تحميل مثال فاتورة — عدّل الأرقام ثم احفظ أو اطبع');
  });

  /* ---- vouchers ---- */
  function renderVoucher() {
    if (!$('vchPreview') || !$('vchAmount')) return;
    const amt = +$('vchAmount').value || 0;
    if (!amt && !$('vchParty').value.trim() && !$('vchDesc').value.trim()) {
      $('vchPreview').innerHTML = '<div style="text-align:center;padding:22px 12px;border:2px dashed var(--line-strong);border-radius:14px;color:var(--muted)"><b style="color:var(--ink)">معاينة السند فارغة</b><div class="help" style="margin-top:4px">أدخل الطرف والمبلغ ليظهر السند مكتوباً بالحروف هنا.</div></div>';
      return;
    }
    const isIn = $('vchType').value === 'in';
    $('vchPreview').innerHTML = `
      <div style="text-align:center;border-bottom:2px solid var(--line);padding-bottom:10px;margin-bottom:12px">
        <b style="font-family:'Amiri',serif;font-size:26px">${isIn ? 'سند قبض' : 'سند صرف'}</b>
        <div class="help">رقم: <span class="num">${esc($('vchRef').value || '—')}</span> · التاريخ: <span class="num">${esc($('vchDate').value || '—')}</span></div>
      </div>
      <p style="font-size:17px;line-height:2.1">
      استلمت ${isIn ? 'من' : 'إلى'}: <b>${esc($('vchParty').value || '—')}</b>
      ${isIn ? 'مبلغ وقدره' : 'مبلغ وقدره'}: <b class="num">${fmt(amt)} ريال</b><br>
      <span class="help" style="font-size:15px">(${tafqeet(amt)})</span><br>
      وذلك مقابل: ${esc($('vchDesc').value || '—')}<br>
      طريقة الدفع: ${esc($('vchMethod').value)}</p>
      <div style="display:flex;gap:40px;margin-top:26px;flex-wrap:wrap">
        <span>توقيع المستلم: ....................</span><span>توقيع المحاسب: ....................</span><span>اعتماد الإدارة: ....................</span>
      </div>`;
  }
  ['vchType', 'vchParty', 'vchAmount', 'vchDate', 'vchMethod', 'vchRef', 'vchDesc'].forEach(id => on(id, renderVoucher));
  onEv('vchSave', 'click', () => {
    const amt = +$('vchAmount').value || 0; if (!amt) { toast2('أدخل المبلغ أولاً'); return; }
    const doc = {
      id: 'd' + Date.now(), kind: $('vchType').value === 'in' ? 'voucher-in' : 'voucher-out',
      no: $('vchRef').value || 'VCH-' + (genCounter++),
      title: '',
      party: $('vchParty').value, date: $('vchDate').value, status: 'مدفوعة',
      totals: { net: amt, vat: 0, gross: amt }, createdAt: Date.now(),
    };
    doc.title = `${$('vchType').value === 'in' ? 'سند قبض' : 'سند صرف'} ${doc.no} — ${$('vchParty').value}`;
    $('vchRef').value = doc.no;
    docs.unshift(doc); saveDocs(); renderDocs(); renderVoucher();
    track('doc', doc.title, { kind: doc.kind, gross: amt });
    toast2('تم حفظ السند');
  });
  onEv('vchPrint', 'click', () => {
    const card = $('vchPrintCard');
    document.body.classList.add('print-voucher');
    card.classList.add('print-doc-card');
    window.print();
    setTimeout(() => { document.body.classList.remove('print-voucher'); card.classList.remove('print-doc-card'); }, 800);
  });

  /* ---- docs list + due alerts ---- */
  function renderDocs() {
    const wrap = $('docsList'); if (!wrap) return;
    const overdue = docs.filter(d => d.due && d.status !== 'مدفوعة' && d.status !== 'ملغاة' && ['invoice', 'simplified', 'debit'].includes(d.kind) && new Date(d.due) < new Date(todayStr()));
    const _al = $('docsAlert'); if (_al) _al.innerHTML = overdue.length ? `<div class="result warn" style="margin-top:0"><b>تنبيه:</b> لديك ${overdue.length} مستند غير مدفوع تجاوز تاريخ استحقاقه (${overdue.map(d => esc(d.no)).join('، ')}).</div>` : '';
    if (!docs.length) { wrap.innerHTML = '<p class="sub">لا مستندات محفوظة بعد — أنشئ فاتورتك الأولى بالأعلى.</p>'; return; }
    wrap.innerHTML = '<table><tr><th>المستند</th><th>الطرف</th><th>الإجمالي</th><th>الاستحقاق</th><th>الحالة</th><th></th></tr>' +
      docs.map(d => `<tr>
        <td><b>${esc(d.title || d.no)}</b><br><span class="help num">${esc(d.no)} · ${new Date(d.createdAt).toLocaleDateString('ar-SA')}</span></td>
        <td>${esc(d.buyer || d.party || '—')}</td>
        <td class="num">${fmt(d.totals ? d.totals.gross : 0)}</td>
        <td class="num">${esc(d.due || d.date || '—')}</td>
        <td><select data-doc-status="${d.id}" style="width:auto;padding:5px 9px">
          ${['مسودة', 'مرسلة', 'مدفوعة', 'ملغاة'].map(s => `<option ${d.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td><button class="btn btn-sm btn-danger" data-doc-del="${d.id}">حذف</button></td></tr>`).join('') + '</table>';
    wrap.querySelectorAll('[data-doc-status]').forEach(sel => sel.onchange = () => {
      const d = docs.find(x => x.id === sel.dataset.docStatus); if (d) { d.status = sel.value; saveDocs(); renderDocs(); renderExpTotals(); }
    });
    wrap.querySelectorAll('[data-doc-del]').forEach(b => b.onclick = () => { docs = docs.filter(x => x.id !== b.dataset.docDel); saveDocs(); renderDocs(); renderExpTotals(); });
  }

  /* ============ QR reader ============ */
  const QR_TAG_NAMES = { 1: 'اسم البائع', 2: 'الرقم الضريبي للبائع', 3: 'تاريخ ووقت الفاتورة', 4: 'إجمالي الفاتورة (شامل الضريبة)', 5: 'مبلغ ضريبة القيمة المضافة', 6: 'رقم هوية/سجل البائع', 7: 'الرقم الضريبي للمشتري', 8: 'رقم الفاتورة', 9: 'نوع الفاتورة' };
  let qrStream = null, qrTimer = null;
  function handleQrText(text) {
    const tags = tlvDecode(text);
    if (!tags) {
      $('qrOut').innerHTML = `<div class="result warn"><b>النص المقروء ليس رمز QR بتقنية ZATCA (TLV/Base64) — أو تعذّر فكّه.</b><br><span class="num" style="word-break:break-all">${esc(String(text).slice(0, 300))}</span></div>`;
      return;
    }
    window.__qrTags = tags;
    const checks = [];
    const vatNo = tags[2] || '', total = parseFloat(tags[4] || '0'), vatAmt = parseFloat(tags[5] || '0');
    checks.push([/^\d{15}$/.test(vatNo), `الرقم الضريبي للبائع: ${vatNo || 'غير موجود'} (${vatNo.length}/15 رقماً${vatNo && vatNo[0] !== '3' ? ' — لا يبدأ بـ3!' : ''})`]);
    checks.push([!!tags[1], `اسم البائع: ${tags[1] || 'غير موجود'}`]);
    if (total > 0 && vatAmt >= 0) {
      const expected = r2(total - total / 1.15);
      checks.push([Math.abs(expected - vatAmt) <= 0.05, `اتساق الضريبة: المتوقع من الإجمالي ${fmt(expected)} مقابل الظاهر ${fmt(vatAmt)}`]);
    }
    $('qrOut').innerHTML = `
      <div class="result ${checks.every(c => c[0]) ? '' : 'warn'}"><b>تمت قراءة فاتورة إلكترونية (ZATCA TLV)</b>
      <table>${Object.entries(tags).sort((a, b) => a[0] - b[0]).map(([t, v]) => `<tr><th style="width:34%">${QR_TAG_NAMES[t] || ('وسم ' + t)}</th><td class="num" style="word-break:break-all">${t === '4' || t === '5' ? fmt(parseFloat(v) || 0) : esc(v)}</td></tr>`).join('')}</table>
      <div class="note">${checks.map(c => `${c[0] ? '✓' : '✗'} ${esc(c[1])}`).join('<br>')}</div>
      <div class="row"><button class="btn btn-primary" id="qrFillAudit">تعبئة بيانات تدقيق الفاتورة بهذه القيم ←</button></div></div>`;
    $('qrFillAudit').onclick = () => {
      // Invoice audit lives on its own page (/app/invoice): hand the QR data over.
      const values = { '@inv_sellerName': true, '@inv_sellerVat': true, '@inv_amounts': true, '@inv_qr': true, invSellerVat: vatNo, invTotal: total || '', invVat: vatAmt || '' };
      if (tags[7]) { values.invBuyerVat = tags[7]; values['@inv_buyerVat'] = true; }
      handoffTo('invoice', values, 'تمت تعبئة نموذج تدقيق الفاتورة من رمز QR');
    };
    toast2('تمت قراءة رمز QR بنجاح');
  }
  function decodeCanvas(canvas) {
    if (!window.jsQR) { $('qrOut').innerHTML = '<div class="result bad"><b>مكتبة قراءة QR غير محمّلة.</b></div>'; return null; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(img.data, img.width, img.height);
    return code ? code.data : null;
  }
  async function qrFromImageFile(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    return decodeCanvas(canvas);
  }
  async function qrFromPdfFile(file) {
    if (!window.pdfjsLib) return null;
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/js/vendor/pdf.worker.min.js';
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    for (let p = 1; p <= Math.min(3, pdf.numPages); p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas'); canvas.width = vp.width; canvas.height = vp.height;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      const text = decodeCanvas(canvas);
      if (text) return text;
    }
    return null;
  }
  onEv('qrFile', 'change', async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const qn = $('qrFileName'); if (qn) qn.textContent = f.name;
    try {
      const isPdf = (f.name.split('.').pop() || '').toLowerCase() === 'pdf';
      const text = isPdf ? await qrFromPdfFile(f) : await qrFromImageFile(f);
      if (text) handleQrText(text);
      else $('qrOut').innerHTML = '<div class="result bad"><b>لم يتم العثور على رمز QR مقروء في الملف.</b> جرّب صورة أوضح بإضاءة أفضل، أو PDF يحتوي الرمز في صفحاته الأولى.</div>';
    } catch (e) { $('qrOut').innerHTML = `<div class="result bad"><b>${esc(e.message)}</b></div>`; }
  });
  onEv('qrStart', 'click', async () => {
    try {
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = $('qrVideo'); video.srcObject = qrStream; video.style.display = ''; await video.play();
      const canvas = $('qrCanvas');
      qrTimer = setInterval(() => {
        if (video.readyState === 4) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          canvas.getContext('2d').drawImage(video, 0, 0);
          const text = decodeCanvas(canvas);
          if (text) { stopQrCam(); handleQrText(text); }
        }
      }, 250);
    } catch (e) { $('qrOut').innerHTML = '<div class="result warn"><b>تعذّر فتح الكاميرا.</b> تأكد من منح إذن الكاميرا، أو ارفع صورة/ملف PDF للفاتورة بدلاً من ذلك.</div>'; }
  });
  function stopQrCam() {
    if (qrTimer) clearInterval(qrTimer); qrTimer = null;
    if (qrStream) qrStream.getTracks().forEach(t => t.stop()); qrStream = null;
    const v = $('qrVideo'); if (v) { v.style.display = 'none'; v.srcObject = null; }
  }
  onEv('qrStop', 'click', stopQrCam);

  /* ============ Free calculators ============ */
  function on(id, fn) { const el = $(id); if (el) el.addEventListener('input', fn); }
  // percentage + margin
  function calcPct() {
    if (!$('pctBase') || !$('pctVal')) return;
    const a = +$('pctBase').value || 0, p = +$('pctVal').value || 0;
    $('pctOutPart').textContent = fmt(a * p / 100) + ' ريال';
    $('pctOutInc').textContent = fmt(a * (1 + p / 100)) + ' ريال';
    $('pctOutDec').textContent = fmt(a * (1 - p / 100)) + ' ريال';
    const price = +$('pctPrice').value || 0, cost = +$('pctCost').value || 0;
    $('pctMarginOut').textContent = price > 0 ? fmt((price - cost) / price * 100) + '% من سعر البيع (ربح ' + fmt(price - cost) + ' ريال)' : '—';
  }
  ['pctBase', 'pctVal', 'pctPrice', 'pctCost'].forEach(id => on(id, calcPct));
  // discount
  function calcDisc() {
    if (!$('dscPrice') || !$('dscPct')) return;
    const price = +$('dscPrice').value || 0, d = +$('dscPct').value || 0;
    const discAmt = r2(price * d / 100), after = r2(price - discAmt);
    $('dscOut').innerHTML = price > 0 ? `<div class="result">قيمة الخصم <b class="big num">${fmt(discAmt)}</b> ريال<br>السعر بعد الخصم (قبل الضريبة) <b class="num">${fmt(after)}</b> ريال${$('dscVat').checked ? `<br>مع ضريبة 15%: <b class="num">${fmt(after * 1.15)}</b> ريال شامل الضريبة (الضريبة ${fmt(after * 0.15)})` : ''}</div>` : '<div class="result">أدخل السعر ونسبة الخصم.</div>';
  }
  ['dscPrice', 'dscPct', 'dscVat'].forEach(id => on(id, calcDisc));
  // zakat
  function calcZakat() {
    if (!$('zkAmount')) return;
    const amt = +$('zkAmount').value || 0, gold = +$('zkGold').value || 0, rate = +$('zkRate').value || 2.5;
    const nisab = gold > 0 ? r2(85 * gold) : null;
    if (!amt) { $('zkOut').innerHTML = '<div class="result">أدخل المبلغ الخاضع للزكاة (بعد حولان الحول).</div>'; return; }
    if (nisab != null && amt < nisab) { $('zkOut').innerHTML = `<div class="result warn"><b>المبلغ أقل من النصاب</b> (${fmt(nisab)} ريال = 85 غرام ذهب بسعر ${fmt(gold)}/غ) — الزكاة المستحقة: <b>0 ريال</b>.</div>`; return; }
    $('zkOut').innerHTML = `<div class="result">الزكاة المستحقة: <b class="big num">${fmt(amt * rate / 100)} ريال</b><br><span class="help">المعدل ${rate}% ${nisab != null ? '· النصاب ' + fmt(nisab) + ' ريال وتم تجاوزه' : ''} — الوعاء: المال والأموال التجارية بعد الحول والديون المستحقة، وتختلف التفاصيل الفقهية بحسب نوع المال.</span></div>`;
  }
  ['zkAmount', 'zkGold', 'zkRate'].forEach(id => on(id, calcZakat));
  // GOSI
  const GOSI_RATES = { old: [9.75, 11.75], n2025: [10.25, 12.25], n2026: [10.75, 12.75], n2027: [11.25, 13.25], n2028: [11.75, 13.75] };
  function calcGosi() {
    if (!$('gosiBasic')) return;
    const nat = $('gosiNat').value, sys = $('gosiSys').value;
    let wage = (+$('gosiBasic').value || 0) + (+$('gosiHouse').value || 0);
    wage = Math.min(wage, 45000);
    if (nat === 'saudi') wage = Math.max(wage, 1500);
    if (!wage) { $('gosiOut').innerHTML = '<div class="result">أدخل الراتب الأساسي وبدل السكن.</div>'; return; }
    let emp = 0, er = 0, note = '';
    if (nat === 'expat') { er = r2(wage * 0.02); note = 'المقيم: فرع الأخطار المهنية فقط 2% على صاحب العمل، ولا يُقتطع من الموظف شيء.'; wage = Math.max(wage, 400); er = r2(wage * 0.02); }
    else { const [e1, e2] = GOSI_RATES[sys] || GOSI_RATES.n2026; emp = r2(wage * e1 / 100); er = r2(wage * e2 / 100); note = `النسب: الموظف ${e1}% وصاحب العمل ${e2}%${sys !== 'old' ? ' (النظام المستجد المتدرج)' : ' (النظام القائم)'}.`; }
    $('gosiOut').innerHTML = `<div class="result">الأجر الخاضع للاشتراك: <b class="num">${fmt(wage)}</b> ريال (الأساسي + السكن، بحد أعلى 45,000)
      <table><tr><th>اشتراك الموظف</th><td class="num">${fmt(emp)} ريال</td></tr><tr><th>اشتراك صاحب العمل</th><td class="num">${fmt(er)} ريال</td></tr>
      <tr class="total"><td>الإجمالي الشهري</td><td class="num">${fmt(emp + er)} ريال</td></tr></table>
      <div class="help">${note} المرجع الرسمي: المؤسسة العامة للتأمينات الاجتماعية (GOSI) — النتيجة تقديرية.</div></div>`;
  }
  ['gosiNat', 'gosiSys', 'gosiBasic', 'gosiHouse'].forEach(id => on(id, calcGosi));
  // end of service
  function calcEos() {
    if (!$('eosStart')) return;
    const s = $('eosStart').value, e = $('eosEnd').value, sal = +$('eosSalary').value || 0, reason = $('eosReason').value;
    if (!s || !e || sal <= 0) { $('eosOut').innerHTML = '<div class="result">أدخل تاريخي البدء والانتهاء وآخر أجر شامل.</div>'; return; }
    const days = Math.max(0, (new Date(e) - new Date(s)) / 86400000);
    const years = days / 365.25;
    let reward, formula;
    if (reason === 'resign') {
      const f = years < 2 ? 0 : years < 5 ? 1 / 3 : years < 10 ? 2 / 3 : 1;
      reward = years * f * sal;
      formula = `استقالة: معامل ${f === 0 ? 'لا مكافأة (أقل من سنتين)' : '⅓ / ⅔ / كامل بحسب المدة (' + (f * 100).toFixed(0) + '%)'}`;
    } else {
      const first = Math.min(years, 5) * 0.5, rest = Math.max(0, years - 5) * 1;
      reward = (first + rest) * sal;
      formula = 'إنهاء من صاحب العمل: نصف أجر عن كل سنة من أول 5 سنوات، وأجر كامل عن كل سنة بعدها';
    }
    $('eosOut').innerHTML = `<div class="result">مدة الخدمة: <b>${years.toFixed(2)} سنة</b> (${Math.floor(days / 30.44)} شهراً تقريباً)<br>
      مكافأة نهاية الخدمة التقديرية: <b class="big num">${fmt(reward)} ريال</b><br><span class="help">${formula}. تبسيط لنظام العمل السعودي (المواد 84–87) — حالات خاصة (ترقية/وفاة/إصابة عمل/زواج المرأة) لها أحكامها، والأجر هو الشامل الأخير. راجع عقد العمل ومختصاً قبل الاعتماد.</span></div>`;
  }
  ['eosStart', 'eosEnd', 'eosSalary', 'eosReason'].forEach(id => on(id, calcEos));
  // ZATCA penalties
  function calcPen() {
    if (!$('penTax') || !$('penType')) return;
    const type = $('penType').value, tax = +$('penTax').value || 0, months = Math.max(0, Math.ceil(+$('penMonths').value || 0)), goods = +$('penGoods').value || 0, repeat = $('penRepeat').checked;
    const x2 = repeat ? '، وقد تصل للضعف عند التكرار خلال 3 سنوات (حد أقصى محتمل بتقدير الهيئة)' : '';
    let html = '';
    if (type === 'latePayment') html = tax ? `الغرامة المحسوبة: <b class="big num">${fmt(tax * 0.05 * months)} ريال</b><br><span class="help">5% × ${months} شهر × ${fmt(tax)} — الشهر الجزئي يُقرَّب شهراً كاملاً${x2}.</span>` : 'أدخل الضريبة غير المسددة وعدد الأشهر.';
    else if (type === 'lateReg') html = `<b class="big num">10,000 ريال</b> <span class="help">(غرامة ثابتة لعدم التسجيل في الموعد)${x2}.</span>`;
    else if (type === 'lateFiling') html = tax ? `نطاق الغرامة: <b class="big num">${fmt(tax * 0.05)} – ${fmt(tax * 0.25)} ريال</b><br><span class="help">5%–25% من الضريبة المستحقة — النسبة داخل النطاق يحددها تقدير الهيئة${x2}.</span>` : 'أدخل قيمة الضريبة التي كان يجب الإقرار عنها.';
    else if (type === 'wrongReturn') html = tax ? `غرامة الإقرار غير الصحيح: <b class="big num">${fmt(tax * 0.5)} ريال</b><br><span class="help">50% من فرق الضريبة (المستحقة − المعلنة)${x2}.</span>` : 'أدخل فرق الضريبة الناتج عن الخطأ.';
    else if (type === 'evasion') html = `<b>نطاق التهرب:</b> ${tax ? 'من ' + fmt(tax) + ' ريال (قيمة الضريبة)' : 'قيمة الضريبة'} ${goods ? 'إلى ' + fmt(goods * 3) + ' ريال (3 أضعاف قيمة السلع/الخدمات)' : 'حتى 3 أضعاف قيمة السلع أو الخدمات'}<br><span class="help">يحدده تقدير الهيئة بحسب الجسامة — لا تُعرض رقماً واحداً.</span>`;
    else if (type === 'records') html = `<b>حتى 50,000 ريال</b> <span class="help">(عدم حفظ الفواتير والسجلات أو عدم تقديمها — حد أقصى بتقدير الهيئة). الحفظ: 6 سنوات و15 سنة للعقارات.</span>`;
    else html = `<b>مخالفات الفوترة الإلكترونية:</b> تنبيه أولاً ثم غرامات متدرجة — من المعلن: عدم الإصدار يبدأ من 5,000 ريال، حذف/تعديل فاتورة من 10,000 ريال، وغياب QR يبدأ بتنبيه. السلّم التفصيلي بتقدير الهيئة.`;
    $('penOut').innerHTML = `<div class="result">${html}<br><span class="help">تقدير إرشادي على ضوء الغرامات المعلنة — المرجع النهائي هيئة الزكاة والضريبة والجمارك، ومبادرات إعفاء الغرامات (إن وُجدت بشروط) تُتحقق من الهيئة مباشرة.</span></div>`;
  }
  ['penType', 'penTax', 'penMonths', 'penGoods', 'penRepeat'].forEach(id => on(id, calcPen));

  /* ============ Expenses & supplier bills register ============ */
  let expenses = [];
  try { expenses = JSON.parse(localStorage.getItem('vatExpensesV1') || '[]'); } catch (e) { expenses = []; }
  function saveExp() { try { localStorage.setItem('vatExpensesV1', JSON.stringify(expenses)); } catch (e) {} }
  function expVatOf(e) { return r2(e.net * (e.rate || 0) / 100); }
  function renderExpTotals() {
    if (!$('expTotals')) return;
    const tot = { net: 0, vatDed: 0, vatBlocked: 0, grossPaid: 0, grossUnpaid: 0 };
    const byCat = {}, byBranch = {};
    expenses.forEach(e => {
      tot.net += e.net;
      const v = expVatOf(e);
      if (e.kind === 'deductible') tot.vatDed += v;
      else if (e.kind === 'blocked') tot.vatBlocked += v;
      if (e.status === 'مدفوعة') tot.grossPaid += e.net + v; else tot.grossUnpaid += e.net + v;
      byCat[e.category] = (byCat[e.category] || 0) + e.net + v;
      const br = e.branch || 'عام'; byBranch[br] = (byBranch[br] || 0) + e.net + v;
    });
    const overdue = expenses.filter(e => e.status !== 'مدفوعة' && e.due && new Date(e.due) < new Date(todayStr()));
    $('expAlert').innerHTML = overdue.length ? `<div class="result warn"><b>تنبيه:</b> ${overdue.length} فاتورة مورد/مصروف غير مدفوعة تجاوزت استحقاقها.</div>` : '';
    $('expTotals').innerHTML = `
      <div class="grid3">
        <div class="result" style="margin-top:0"><b>إجمالي المشتريات والمصروفات (قبل الضريبة)</b><br><b class="big num">${fmt(tot.net)}</b> ريال</div>
        <div class="result" style="margin-top:0"><b>ضريبة مدخلات قابلة للخصم</b><br><b class="big num">${fmt(tot.vatDed)}</b> ريال</div>
        <div class="result warn" style="margin-top:0"><b>ضريبة غير قابلة للخصم (محظورة)</b><br><b class="big num">${fmt(tot.vatBlocked)}</b> ريال</div>
      </div>
      <div class="help" style="margin-top:8px">مدفوع شامل الضريبة: ${fmt(tot.grossPaid)} · غير مدفوع: ${fmt(tot.grossUnpaid)} ريال</div>`;
    const catRows = Object.entries(byCat).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmt(v)}</td></tr>`).join('');
    const brRows = Object.entries(byBranch).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmt(v)}</td></tr>`).join('');
    $('expCatReport').innerHTML = `<table><tr><th>التصنيف (شامل الضريبة)</th><th>المبلغ</th></tr>${catRows || '<tr><td colspan="2">لا بيانات</td></tr>'}</table>
      <table><tr><th>الفرع / مركز التكلفة</th><th>المبلغ</th></tr>${brRows || '<tr><td colspan="2">عام</td></tr>'}</table>`;
    // branch filter options
    const branches = [...new Set(expenses.map(e => e.branch).filter(Boolean))];
    const cur = $('expBranchFilter').value;
    $('expBranchFilter').innerHTML = '<option value="">كل الفروع/مراكز التكلفة</option>' + branches.map(b => `<option ${b === cur ? 'selected' : ''}>${esc(b)}</option>`).join('');
    $('expBranchList').innerHTML = branches.map(b => `<option value="${esc(b)}">`).join('');
    renderExpList();
  }
  function renderExpList() {
    if (!$('expList')) return;
    const f = $('expBranchFilter').value;
    const list = expenses.filter(e => !f || e.branch === f);
    if (!list.length) { $('expList').innerHTML = '<p class="sub">لا مصروفات مسجلة بعد — أضف أول مصروف أو فاتورة مورد بالأعلى.</p>'; return; }
    $('expList').innerHTML = '<table><tr><th>التاريخ</th><th>الطرف / البيان</th><th>التصنيف</th><th>الفرع</th><th>قبل الضريبة</th><th>الضريبة</th><th>النوع</th><th>الحالة</th><th></th></tr>' +
      list.map(e => `<tr>
        <td class="num">${esc(e.date || '—')}</td>
        <td><b>${esc(e.party || '—')}</b><br><span class="help">${esc(e.desc || '')} ${e.invoice ? '· ' + esc(e.invoice) : ''}</span></td>
        <td>${esc(e.category)}</td><td>${esc(e.branch || 'عام')}</td>
        <td class="num">${fmt(e.net)}</td><td class="num">${fmt(expVatOf(e))}</td>
        <td><span class="badge ${e.kind === 'deductible' ? 'b-ok' : e.kind === 'blocked' ? 'b-bad' : 'b-info'}">${e.kind === 'deductible' ? 'قابلة للخصم' : e.kind === 'blocked' ? 'غير قابلة' : 'معفاة'}</span></td>
        <td><select data-exp-status="${e.id}" style="width:auto;padding:5px 9px">${['غير مدفوعة', 'مدفوعة'].map(s => `<option ${e.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>${e.due ? `<div class="help num">استحقاق ${esc(e.due)}</div>` : ''}</td>
        <td><button class="btn btn-sm btn-danger" data-exp-del="${e.id}">حذف</button></td></tr>`).join('') + '</table>';
    $('expList').querySelectorAll('[data-exp-status]').forEach(sel => sel.onchange = () => { const e = expenses.find(x => x.id === sel.dataset.expStatus); if (e) { e.status = sel.value; saveExp(); renderExpTotals(); } });
    $('expList').querySelectorAll('[data-exp-del]').forEach(b => b.onclick = () => { expenses = expenses.filter(x => x.id !== b.dataset.expDel); saveExp(); renderExpTotals(); });
  }
  onEv('expBranchFilter', 'change', renderExpList);
  onEv('expAdd', 'click', () => {
    const net = +$('expNet').value || 0;
    if (!net) { toast2('أدخل المبلغ قبل الضريبة للمصروف'); return; }
    const e = {
      id: 'e' + Date.now(), date: $('expDate').value || todayStr(), party: $('expParty').value, invoice: $('expInvoice').value,
      desc: $('expDesc').value, net, rate: +$('expRate').value || 0, kind: $('expKind').value,
      category: $('expCat').value, branch: $('expBranch').value.trim(), status: $('expStatus').value, due: $('expDue').value,
    };
    expenses.unshift(e); saveExp(); renderExpTotals();
    track('expense', `مصروف ${e.party || e.desc || ''} — ${fmt(e.net)} ريال`, { net: e.net, rate: e.rate, kind: e.kind, category: e.category, date: e.date });
    ['expParty', 'expInvoice', 'expDesc', 'expNet', 'expDue'].forEach(id => $(id).value = '');
    toast2('تم تسجيل المصروف');
  });
  onEv('expSample', 'click', () => {
    const set = (id, v) => { const el = $(id); if (el) el.value = v; };
    set('expDate', todayStr()); set('expParty', 'مؤسسة الخليج للتجارة'); set('expInvoice', 'BILL-1001');
    set('expDesc', 'مواد خام — مثال تجريبي'); set('expNet', '3000'); set('expRate', '15'); set('expKind', 'deductible');
    set('expCat', 'مواد وبضائع'); set('expBranch', 'الفرع الرئيسي'); set('expStatus', 'غير مدفوعة');
    const add = $('expAdd'); if (add) add.click();
    toast2('أُضيف مصروف مثال — عدّل الحقول أو احذفه من الجدول بالأسفل');
  });
  onEv('expFillReturn', 'click', () => {
    const ded = expenses.filter(e => e.kind === 'deductible' && e.rate === 15);
    const sum = r2(ded.reduce((a, e) => a + e.net, 0));
    const blocked = r2(expenses.filter(e => e.kind === 'blocked').reduce((a, e) => a + expVatOf(e), 0));
    if (blocked) saveValues({ prBlocked: blocked });
    const note = `تمت إضافة مشتريات قابلة للخصم ${fmt(sum)} ريال إلى الإقرار${blocked ? ' — واستُبعدت ضريبة محظورة ' + fmt(blocked) + ' ريال (ستجدها في خانة النفقات غير القابلة للخصم بصفحة الاحتساب العكسي)' : ''}`;
    // Return form lives on /app/return; hand the purchases value over.
    handoffTo('return', { ret_p15: sum || '' }, note);
  });
  onEv('expCsv', 'click', () => {
    const head = ['التاريخ', 'الطرف', 'رقم الفاتورة', 'البيان', 'قبل الضريبة', 'النسبة', 'الضريبة', 'التصنيف', 'الفرع', 'النوع', 'الحالة', 'الاستحقاق'];
    const rows = expenses.map(e => [e.date, e.party, e.invoice, e.desc, e.net, e.rate, expVatOf(e), e.category, e.branch, e.kind, e.status, e.due]);
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'سجل-المصروفات-وفواتير-الموردين.csv'; a.click(); URL.revokeObjectURL(a.href);
  });
  onEv('expClear', 'click', () => { if (!expenses.length) return; expenses = []; saveExp(); renderExpTotals(); toast2('تم مسح سجل المصروفات'); });

  /* ============ Bank reconciliation (lite) ============ */
  function parseStatementRows(rows) {
    if (!rows || !rows.length) return [];
    // find header row with مبلغ/amount-ish column
    let hr = 0;
    for (let i = 0; i < Math.min(10, rows.length); i++) {
      const s = (rows[i] || []).map(c => String(c ?? '')).join(' ').toLowerCase();
      if (/مبلغ|amount|مدين|دائن|debit|credit|رصيد|قيمة|value/.test(s)) { hr = i; break; }
    }
    const headers = (rows[hr] || []).map(c => normH(c));
    const findCol = words => headers.findIndex(h => words.some(w => h.includes(w)));
    const amtCol = findCol(['مبلغ', 'amount', 'قيمة', 'value']);
    const debCol = findCol(['مدين', 'debit']);
    const credCol = findCol(['دائن', 'credit']);
    const dateCol = findCol(['تاريخ', 'date']);
    const descCol = findCol(['بيان', 'وصف', 'description', 'details', 'الطرف', 'name']) ;
    const num = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; };
    const out = [];
    rows.slice(hr + 1).forEach(r => {
      if (!r) return;
      let amt = amtCol >= 0 ? num(r[amtCol]) : null;
      if (amt == null && debCol >= 0) amt = num(r[debCol]);
      if (amt == null && credCol >= 0) amt = num(r[credCol]);
      if (amt == null) {
        // fallback: largest numeric cell in row
        const nums = r.map(num).filter(x => x != null);
        if (nums.length) amt = nums.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a);
      }
      if (amt == null || amt === 0) return;
      let date = null;
      const rawDate = dateCol >= 0 ? r[dateCol] : r[0];
      if (rawDate instanceof Date) date = rawDate;
      else if (typeof rawDate === 'number' && rawDate > 20000) date = new Date(Date.UTC(1899, 11, 30) + rawDate * 86400000); // Excel serial
      else if (rawDate) { const d = new Date(rawDate); if (!isNaN(d) && d.getFullYear() > 1980) date = d; }
      out.push({ date, desc: String((descCol >= 0 ? r[descCol] : r[1]) ?? '').slice(0, 60), amount: Math.abs(amt) });
    });
    return out;
  }
  function normH(s) { return String(s ?? '').trim().toLowerCase().replace(/[ـ\s\-_()]/g, ''); }
  onEv('recFile', 'change', async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const rn = $('recFileName'); if (rn) rn.textContent = f.name;
    try {
      if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة.');
      let rows;
      if ((f.name.split('.').pop() || '').toLowerCase() === 'csv') {
        let text = new TextDecoder('utf-8').decode(await f.arrayBuffer());
        if ((text.match(/\uFFFD/g) || []).length > 3) { try { text = new TextDecoder('windows-1256').decode(await f.arrayBuffer()); } catch (e) {} }
        const w = XLSX.read(text, { type: 'string', cellDates: true }); rows = XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { header: 1, defval: null, raw: true });
      } else {
        const w = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
        rows = XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { header: 1, defval: null, raw: true });
      }
      const lines = parseStatementRows(rows);
      runReconciliation(lines);
    } catch (e) { $('recOut').innerHTML = `<div class="result bad"><b>${esc(e.message)}</b></div>`; }
  });
  function runReconciliation(lines) {
    const expected = [];
    expenses.forEach(e => expected.push({ label: `مصروف: ${e.party || e.desc || ''}`, amount: Math.abs(e.net + expVatOf(e)), date: e.date ? new Date(e.date) : null, used: false }));
    docs.filter(d => d.totals && d.totals.gross).forEach(d => expected.push({ label: `مستند: ${d.no}`, amount: Math.abs(d.totals.gross), date: d.date ? new Date(d.date) : null, used: false }));
    const matched = [], unmatched = [];
    lines.forEach(L => {
      let best = null, bestScore = 1e18;
      expected.forEach(x => {
        if (x.used) return;
        const diff = Math.abs(x.amount - L.amount);
        if (diff > 1) return;
        const dd = (x.date && L.date) ? Math.abs(x.date - L.date) / 86400000 : 0;
        if (dd > 10) return;
        const score = diff * 100 + dd;
        if (score < bestScore) { bestScore = score; best = x; }
      });
      if (best) { best.used = true; matched.push([L, best]); } else unmatched.push(L);
    });
    const leftExp = expected.filter(x => !x.used);
    $('recOut').innerHTML = `
      <div class="result ${unmatched.length ? 'warn' : ''}"><b>نتيجة المطابقة:</b> ${matched.length} حركة مطابقة من ${lines.length} في كشف البنك — بمعيار: تطابق المبلغ (±1 ريال) وتقارب التاريخ (≤ 10 أيام).
      ${lines.length === 0 ? 'لم يتم العثور على مبالغ في الملف — تأكد أن الكشف يحتوي عمود مبلغ واضح.' : ''}</div>
      <table><tr><th>حركة بنكية</th><th>مطابقة مع</th><th>المبلغ</th></tr>
      ${matched.map(([L, x]) => `<tr><td>${esc(L.desc)} <span class="help num">${L.date ? L.date.toISOString().slice(0, 10) : ''}</span></td><td>${esc(x.label)}</td><td class="num">${fmt(L.amount)}</td></tr>`).join('') || '<tr><td colspan="3">لا مطابقات بعد</td></tr>'}</table>
      ${unmatched.length ? `<h4>حركات بنكية بلا مقابل في سجلاتك (${unmatched.length})</h4><table>${unmatched.slice(0, 15).map(L => `<tr><td>${esc(L.desc)}</td><td class="num">${L.date ? L.date.toISOString().slice(0, 10) : ''}</td><td class="num">${fmt(L.amount)}</td></tr>`).join('')}</table>` : ''}
      ${leftExp.length ? `<div class="note">سجلاتك غير المطابقة بعد: ${leftExp.slice(0, 10).map(x => esc(x.label) + ' (' + fmt(x.amount) + ')').join(' · ')}</div>` : ''}`;
  }
  onEv('recRun', 'click', () => {
    if (!expenses.length && !docs.length) { $('recOut').innerHTML = '<div class="result warn"><b>أضف مصروفات أو فواتير أولاً</b> في السجلات أعلاه أو مولّد المستندات، ثم ارفع كشف البنك.</div>'; return; }
    $('recOut').innerHTML = '<div class="result">ارفع كشف حساب البنك (Excel/CSV) من الزر أعلاه لبدء المطابقة الآلية مقابل مصروفاتك ومستنداتك المسجلة.</div>';
    $('recFile').click();
  });

  /* ============ init ============ */
  function prefillGen() {
    const n = savedValue('coName') || '', v = savedValue('coVat') || '';
    if (n && $('genSeller') && !$('genSeller').value) $('genSeller').value = n;
    if (v && $('genSellerVat') && !$('genSellerVat').value) $('genSellerVat').value = v;
  }
  function initTools() {
    const setIfEmpty = (id, v) => { const el = $(id); if (el && !el.value) el.value = v; };
    if ($('genDate')) $('genDate').value = todayStr();
    setIfEmpty('vchDate', todayStr());
    setIfEmpty('expDate', todayStr());
    setIfEmpty('pctBase', '1000');
    setIfEmpty('pctVal', '15');
    if ($('genDue')) { const due = new Date(); due.setDate(due.getDate() + 30); $('genDue').value = due.toISOString().slice(0, 10); }
    prefillGen();
    if ($('genItems') && !$('genItems').children.length) addGenItem('', 1, '', 15);
    renderGen(); renderVoucher(); renderDocs(); renderExpTotals();
    calcPct(); calcDisc(); calcZakat(); calcGosi(); calcEos(); calcPen();
  }
  onReady(initTools);
})();
