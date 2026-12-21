/* Saudi VAT Advisor — homepage hero scene: invoice cards fly into a mini
   ZATCA return form box by box until the net tax appears. One ~7s run then
   it rests on the final state; replay button re-runs it. Numbers are demo
   data (labelled under the scene): sales 20,000 @15% = 3,000 VAT, purchases
   8,000 @15% = 1,200 input VAT, net due = 1,800. RCM 1,000 (150 both sides)
   nets to zero. Respects prefers-reduced-motion (instant final state). */
(function () {
  const $ = id => document.getElementById(id);
  const scene = $('heroScene');
  if (!scene) return;
  const fmt = n => Math.round(+n || 0).toLocaleString('en-US');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const cards = [...scene.querySelectorAll('.hs-card')];
  const steps = [
    { box: 'hsBoxSales15', val: 12000, vat: 1800, vatLabel: 'الضريبة: ', net: 1800 },
    { box: 'hsBoxSales15', val: 20000, vat: 3000, vatLabel: 'الضريبة: ', net: 3000 },
    { box: 'hsBoxSales0', val: 5000, vat: 0, vatLabel: 'الضريبة: ', net: 3000 },
    { box: 'hsBoxSalesExempt', val: 2000, vat: null, vatLabel: 'الضريبة: ', net: 3000 },
    { box: 'hsBoxPurch15', val: 8000, vat: 1200, vatLabel: 'المدخلات: ', net: 1800 },
    { box: 'hsBoxRcm', val: 1000, vat: 150, vatLabel: 'جانبان: ', net: 1800 },
  ];
  const FINAL_NET = 1800;
  let runToken = 0;
  let netCur = 0;
  let formShiftX = 0;

  /* At the end the completed form glides to the stage centre (the card
     source column is empty by then). Shift is measured from live rects so
     it works at any viewport width; on mobile the form is already centred. */
  function centerForm(instant) {
    const form = scene.querySelector('.hs-form');
    const stage = scene.querySelector('.hs-stage');
    if (!form || !stage) return;
    const fr = form.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const delta = (sr.left + sr.width / 2) - (fr.left + fr.width / 2);
    formShiftX += delta;
    if (instant) form.style.transition = 'none';
    form.style.transform = `translateX(${formShiftX}px)`;
    if (instant) { void form.offsetWidth; form.style.transition = ''; }
  }

  function tweenNet(target) {
    const el = $('hsNetVal');
    if (!el) return Promise.resolve();
    const from = netCur;
    const t0 = performance.now();
    const dur = 450;
    return new Promise(resolve => {
      const tick = t => {
        const p = Math.min(1, (t - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = fmt(from + (target - from) * eased) + ' ريال';
        if (p < 1) requestAnimationFrame(tick);
        else { netCur = target; resolve(); }
      };
      requestAnimationFrame(tick);
    });
  }

  function fillBox(step) {
    const box = $(step.box);
    if (!box) return;
    const v = box.querySelector('[data-val]'), t = box.querySelector('[data-vat]');
    if (v) v.textContent = fmt(step.val);
    if (t) t.textContent = step.vatLabel + (step.vat == null ? '—' : fmt(step.vat));
    box.classList.add('hit');
    setTimeout(() => box.classList.remove('hit'), 700);
  }

  function reset() {
    cards.forEach(c => {
      c.getAnimations().forEach(a => a.cancel());
      c.style.opacity = '';
      c.style.visibility = '';
    });
    steps.forEach(s => {
      const box = $(s.box);
      if (!box) return;
      const v = box.querySelector('[data-val]'), t = box.querySelector('[data-vat]');
      if (v) v.textContent = '0';
      if (t) t.textContent = s.vatLabel + (s.box === 'hsBoxSalesExempt' ? '—' : '0');
      box.classList.remove('hit');
    });
    const net = $('hsNet');
    if (net) net.classList.remove('done');
    const formEl = scene.querySelector('.hs-form');
    if (formEl) formEl.style.transform = '';
    formShiftX = 0;
    const nv = $('hsNetVal');
    if (nv) nv.textContent = '0 ريال';
    netCur = 0;
    const fin = $('hsFinish');
    if (fin) fin.classList.remove('show');
  }

  function finalState() {
    reset();
    steps.forEach(fillBox);
    cards.forEach(c => { c.style.visibility = 'hidden'; });
    const nv = $('hsNetVal');
    if (nv) nv.textContent = fmt(FINAL_NET) + ' ريال';
    netCur = FINAL_NET;
    const net = $('hsNet');
    if (net) net.classList.add('done');
    const fin = $('hsFinish');
    if (fin) fin.classList.add('show');
    centerForm(true);
  }

  function fly(card, boxEl, myToken) {
    const cr = card.getBoundingClientRect(), br = boxEl.getBoundingClientRect();
    const dx = (br.left + br.width / 2) - (cr.left + cr.width / 2);
    const dy = (br.top + br.height / 2) - (cr.top + cr.height / 2);
    let rot = 0;
    try {
      const m = new DOMMatrixReadOnly(getComputedStyle(card).transform);
      rot = Math.atan2(m.b, m.a) * 180 / Math.PI;
    } catch (e) { /* keep 0 */ }
    const anim = card.animate([
      { transform: `translate(0px, 0px) rotate(${rot}deg) scale(1)`, opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 28}px) rotate(${rot / 2}deg) scale(0.94)`, opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(0.55)`, opacity: 0.9 },
    ], { duration: 880, easing: 'cubic-bezier(.22,.61,.36,1)', fill: 'forwards' });
    return anim.finished.then(() => {
      if (myToken === runToken) card.style.visibility = 'hidden';
    }).catch(() => {});
  }

  async function run() {
    const my = ++runToken;
    reset();
    await sleep(550);
    for (let i = 0; i < steps.length; i++) {
      if (my !== runToken) return;
      const step = steps[i];
      const card = cards[i], box = $(step.box);
      if (!card || !box) continue;
      await fly(card, box, my);
      if (my !== runToken) return;
      fillBox(step);
      tweenNet(step.net);
      await sleep(330);
    }
    if (my !== runToken) return;
    const net = $('hsNet');
    if (net) net.classList.add('done');
    const fin = $('hsFinish');
    if (fin) fin.classList.add('show');
    centerForm(false);
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    const net = $('hsNet');
    if (!net || !net.classList.contains('done')) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => centerForm(true), 180);
  });

  const replay = $('hsReplay');
  if (replay) replay.addEventListener('click', () => { if (reduceMotion) finalState(); else run(); });

  /* Next VAT due-date counter (quarterly deadlines from the site's own rules) */
  (function dueCounter() {
    const el = $('dueCountText');
    if (!el) return;
    const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const QUARTERS = [[3, 'الربع الأول'], [6, 'الربع الثاني'], [9, 'الربع الثالث'], [12, 'الربع الرابع']];
    function nextDue(now) {
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const cands = [];
      for (let yy = now.getFullYear() - 1; yy <= now.getFullYear() + 1; yy++) {
        QUARTERS.forEach(([endMonth, label]) => {
          // deadline = last day of the month following the quarter end
          // (new Date(y, endMonth + 1, 0): endMonth is 1-indexed, so this lands on e.g. Apr 30 for Q1, Jan 31 next year for Q4)
          cands.push({ label, year: yy, due: new Date(yy, endMonth + 1, 0) });
        });
      }
      cands.sort((a, b) => a.due - b.due);
      return cands.find(c => c.due >= today);
    }
    function daysWord(d) {
      if (d === 0) return 'اليوم هو آخر موعد لـ';
      if (d === 1) return 'باقي يوم واحد على موعد';
      if (d === 2) return 'باقي يومان على موعد';
      if (d <= 10) return 'باقي ' + d + ' أيام على موعد';
      return 'باقي ' + d + ' يومًا على موعد';
    }
    function render() {
      const now = new Date();
      const n = nextDue(now);
      if (!n) return;
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const days = Math.round((n.due - today) / 86400000);
      const dueStr = n.due.getDate() + ' ' + MONTHS[n.due.getMonth()] + ' ' + n.due.getFullYear();
      el.textContent = daysWord(days) + ' إقرار ' + n.label + ' ' + n.year + ' (' + dueStr + ') — وللفترات الشهرية موعد مماثل آخر كل شهر.';
    }
    render();
    setInterval(render, 60000);
  })();

  if (reduceMotion) finalState();
  else run();
})();
