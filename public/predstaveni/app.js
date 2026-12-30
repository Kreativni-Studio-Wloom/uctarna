/* Ukázka Účtárny. Celý „film“ je čistá funkce času: posun stránky určuje sekundu, render() ji nakreslí.
   Bez knihoven a sítě; v localStorage ukládá jen zvolený tarif billingPlan. Animuje se jen transform, opacity, clip-path a pár výšek uvnitř telefonu. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const signedIn = document.cookie.split(';').some(part => part.trim() === 'uctarna_app=1');

  /* ——— Výběr tarifu (month | year) ——— */
  const PLANS = {
    year: {
      renew: '2\u00a0490\u00a0Kč ročně',
      alt: '(nebo 249\u00a0Kč měsíčně)',
      slipLabel: 'Poté ročně (ušetříte 2\u00a0měsíce)',
      slipPrice: '2\u00a0490\u00a0Kč',
      slipNote: 'Po 14\u00a0dnech automatické obnovení za 2\u00a0490\u00a0Kč/rok · zrušíte kdykoli před účtováním',
    },
    month: {
      renew: '249\u00a0Kč měsíčně',
      alt: '(nebo 2\u00a0490\u00a0Kč ročně, ušetříte 2\u00a0měsíce)',
      slipLabel: 'Poté měsíčně',
      slipPrice: '249\u00a0Kč',
      slipNote: 'Po 14\u00a0dnech automatické obnovení za 249\u00a0Kč/měs. · zrušíte kdykoli před účtováním',
    },
  };
  let selectedPlan = 'year';
  try {
    const urlPlan = new URLSearchParams(location.search).get('plan');
    if (urlPlan === 'month' || urlPlan === 'year') {
      selectedPlan = urlPlan;
    } else {
      const saved = localStorage.getItem('billingPlan');
      if (saved === 'month' || saved === 'year') selectedPlan = saved;
    }
  } catch {}
  const savePlan = (plan) => {
    try { localStorage.setItem('billingPlan', plan); } catch {}
  };
  const applyPlan = (plan, persist = false) => {
    selectedPlan = plan === 'month' ? 'month' : 'year';
    if (persist) savePlan(selectedPlan);
    const spec = PLANS[selectedPlan];
    $$('[data-plan]').forEach((btn) => {
      const on = btn.dataset.plan === selectedPlan;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    const r = $('[data-plan-renew]'), a = $('[data-plan-alt]'), sl = $('[data-slip-label]'), sp = $('[data-slip-price]'), sn = $('[data-slip-note]');
    if (r) r.textContent = spec.renew;
    if (a) a.textContent = spec.alt;
    if (sl) sl.textContent = spec.slipLabel;
    if (sp) sp.textContent = spec.slipPrice;
    if (sn) sn.textContent = spec.slipNote;
    if (!signedIn) {
      $$('a[data-signup]').forEach((link) => {
        link.href = `/?registrace=1&plan=${selectedPlan}`;
      });
    }
  };
  const planButtons = $$('[data-plan]');
  planButtons.forEach((btn) => {
    btn.addEventListener('click', () => applyPlan(btn.dataset.plan, true));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = btn.dataset.plan === 'year' ? 'month' : 'year';
        applyPlan(next, true);
        $(`[data-plan="${next}"]`)?.focus();
      }
    });
  });
  $$('a[data-signup]').forEach((link) => {
    link.addEventListener('click', () => savePlan(selectedPlan));
  });
  applyPlan(selectedPlan, false);

  if (signedIn) {
    $('a[href="/?login=1"]')?.remove();
    $$('a[data-signup], a[href^="/?registrace=1"]').forEach(link => {
      link.href = location.hostname === 'uctarna-sandbox-7f29.vercel.app' ? '/' : 'https://app.uctarna.eu/';
      link.textContent = 'Otevřít pokladnu';
    });
  }
  const film = $('.film'), stage = $('.stage'), safe = $('.safe'), cam = $('#cam');
  if (!film || !stage) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const END = 60;
  // začátek kapitoly, klidný okamžik (sem skáče lišta), barva písma, název
  const CH = [
    [0, 0, 'light', 'Úvod'], [5, 11.8, 'dark', 'Nový produkt'], [13, 18, 'dark', 'Markování'], [20, 24.9, 'light', 'Čtečka kódů'],
    [27.5, 34, 'light', 'Věrnostní karta'], [36, 39.7, 'dark', 'Platba'], [45, 49.8, 'dark', 'EET'], [53, 59.6, 'light', 'Uzávěrka'],
  ];

  /* ——— Stroj ——— */
  const io = (x) => (x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
  const EASE = { io, l: (x) => x, o: (x) => 1 - (1 - x) ** 3, i: (x) => x * x * x, b: (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2 };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  /** Klíče [čas, hodnota, průběh?]; průběh patří k úseku, který v klíči končí. */
  const at = (k, t) => {
    if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) if (t < k[i][0]) {
      const [a, v] = k[i - 1], [b, w, e] = k[i];
      return v === w ? v : v + (w - v) * EASE[e || 'io']((t - a) / (b - a));
    }
    return k[k.length - 1][1];
  };
  let tracks = [], fns = [];
  const A = (sel, p) => {
    const el = typeof sel === 'string' ? $(sel) : sel;
    tracks.push({ el, p, keys: Object.keys(p), last: '' });
  };
  const f2 = (n) => Math.round(n * 100) / 100;
  const draw = (tr, t) => {
    const v = {}; let sig = '';
    for (const k of tr.keys) { v[k] = Math.round(at(tr.p[k], t) * 1000) / 1000; sig += v[k] + '|'; }
    if (sig === tr.last) return;
    tr.last = sig;
    const s = tr.el.style;
    if ('x' in v || 'y' in v || 's' in v || 'r' in v || 'rx' in v || 'ry' in v || 'sx' in v || 'py' in v) {
      s.transform = `translate3d(${f2(v.x || 0)}px,${'py' in v ? f2(v.py) + '%' : f2(v.y || 0) + 'px'},0)` + ('rx' in v ? ` rotateX(${v.rx}deg)` : '') + ('ry' in v ? ` rotateY(${v.ry}deg)` : '')
        + (v.r ? ` rotate(${v.r}deg)` : '') + ('sx' in v ? ` scaleX(${v.sx})` : 's' in v ? ` scale(${v.s})` : '');
    }
    if ('o' in v) { s.opacity = v.o; s.visibility = v.o <= .002 ? 'hidden' : 'visible'; }
    if ('h' in v) s.height = f2(v.h) + 'px';
    if ('hl' in v) s.setProperty('--h', v.hl);
  };
  const F = (fn) => fns.push({ fn, last: undefined });
  const text = (sel, fn) => { const els = $$(sel); F((t, prev) => { const v = String(fn(t)); if (v !== prev) els.forEach((e) => { e.textContent = v; }); return v; }); };
  const typed = (sel, str, a, b) => text(sel, (t) => str.slice(0, Math.round(clamp((t - a) / (b - a)) * str.length)));
  const show = (a, b, d = .35) => (b ? [[a, 0], [a + d, 1], [b, 1], [b + d, 0]] : [[a, 0], [a + d, 1]]);
  const pulse = (...ts) => ts.flatMap((t) => [[t - .02, 0], [t + .08, 1], [t + .55, 1], [t + .95, 0]]);
  const money = (n) => Math.round(n).toLocaleString('cs-CZ').replace(/\s/g, '\u00a0');

  /* ——— Film ——— */
  let S = 1, cx = 0, cy = 0, W = 0, H = 0, narrow = false, blooms = [];
  function build() {
    W = safe.clientWidth; H = safe.clientHeight;
    narrow = W < 900 && W / H < 1.15;
    document.documentElement.classList.toggle('narrow', narrow);
    tracks = []; fns = [];
    const v = (w, n) => (narrow ? n : w);

    // Kde a jak velký je telefon. Na výšku: pod nejdelším titulkem, nad lištou přehrávače.
    let capB = 0;
    if (narrow) $$('.cap:not(.c0)').forEach((c) => { capB = Math.max(capB, c.offsetTop + c.offsetHeight); });
    const top = narrow ? capB + 18 : 0, bot = narrow ? H - 66 : H, win = bot - top;
    S = narrow ? Math.min(W * .84 / 414, win * 1.42 / 824) : Math.min(H * .87 / 824, W * .6 / 860);
    cx = narrow ? W / 2 : W * .69; cy = narrow ? top + win / 2 : H * .505;
    // Na výšku: posun kamery, při kterém horní hrana telefonu sedí pod titulkem, a zmenšení, při kterém je vidět celý.
    const half = win / 2 / S, fit = Math.min(1, (half * 2) / 836);
    const ty = Math.max(0, 412 - half + 6), hy = narrow ? heroY() : 0;
    function heroY() { const c = $('.c0'); const b = c.offsetTop + c.offsetHeight + 26; return Math.max(0, (b - (cy - 412 * S)) / S); }

    // Rozměry závěrečné sestavy (počítač, tablet, telefon)
    const left = v(Math.max(W * .06, W / 2 - 660) + Math.min(W * .35, 500) + 28, 0), room = v((W - left - 20) / S, (W * .94) / S), L = Math.min(room / 1180, v(((H * .95) / S - 40) / 977, 9)), y0 = v(-(277 * L + 40) / 2, -100);
    const mid = v(((left + W - 20) / 2 - cx) / S, 0), edge = v(mid - room / 2, 0);

    // Kamera
    const lens = {
      x: v([[0, 0], [20, 0], [21.6, -70], [27.4, -70], [29, -125], [45.6, -125], [47, -110], [53, -110], [55, 0]], [[0, 0]]),
      y: v([[0, 30], [4.6, 0], [13.4, 0], [14.2, 24], [19.8, 24], [20.8, 0]], [[0, hy], [3.2, hy], [5, 0], [20.8, 0], [21.8, ty], [30.9, ty], [31.4, 0]]),
      s: v([[0, 1], [13.4, 1], [14.4, 1.07], [19.8, 1.07], [20.9, 1]], [[0, 1], [3.2, 1], [5, fit], [20.8, fit], [21.8, 1], [30.9, 1], [31.4, fit], [52.9, fit], [54.6, 1]]),
      rx: [[0, 7], [4.6, 0], [20.3, 0], [21.6, 7], [26.8, 7], [31.6, 0]],
      ry: v([[0, -20], [4.6, 0], [5.2, 0], [6.2, 7], [12.6, 7], [13.8, 0], [20.3, 0], [21.6, -13], [26.8, -13], [28.6, -7], [35.6, -7], [37, 0], [45.6, 0], [47, 8], [52.6, 8], [54, 0]],
        [[0, -14], [4.6, 0], [20.3, 0], [21.6, -8], [26.8, -8], [28.6, 0]]),
    };
    // Kóty scény jsou v bodech telefonu, S je převádí na velikost okna.
    for (const k of ['x', 'y', 's']) lens[k] = lens[k].map(([t, n, e]) => [t, n * S, e]);
    A(cam, lens);
    cam.style.left = cx + 'px'; cam.style.top = cy + 'px';

    // Telefon obsluhy
    A('#phone', {
      x: v([[0, 0], [53, 0], [55.2, v(mid + room / 2 - 130, 0)]], [[0, 0], [53, 0], [55.2, 120]]),
      y: [[0, 0], [53, 0], [55.2, y0 + 330 * L + 40]],
      s: v([[0, 1], [53, 1], [55.2, L * .72]], [[0, 1], [53, 1], [55.2, .44]]),
      r: [[0, v(5, 4)], [4.6, 0]],
    });

    // Zboží z pultu doletí do dlaždic
    const good = (id, x, y, r, s, tx, tty, a) => A(id, {
      x: [[0, x], [a, x], [a + 1.5, tx]], y: [[0, y], [a - .4, y - 26, 'o'], [a + 1.5, tty, 'i']], r: [[0, r], [a + 1.5, r > 0 ? -12 : 14]],
      s: [[0, s], [a, s * 1.06], [a + 1.5, .22]], o: [[0, 1], [a + 1.25, 1], [a + 1.5, 0]],
    });
    good('#g-cup', v(-285, -160), v(215, -60), -9, v(1.05, .78), -98, 250, 1);
    good('#g-cookie', v(290, 170), v(-215, -190), 14, v(1.05, .72), 84, 250, 1.6);
    good('#g-bottle', v(300, 172), v(150, 60), 10, v(1.12, .78), -98, 330, 2.2);
    for (const [id, a] of [['#t1', 2.4], ['#t2', 3], ['#t3', 3.6]]) A(id, { s: [[a, .3], [a + .5, 1, 'b']], o: [[a, 0], [a + .15, 1]] });

    const nx = W * .5 / S / fit - 90; // pravý okraj okna na výšku
    // Sklenice medu: nový produkt, pak čtečka
    A('#g-jar', {
      x: v([[4.6, 620], [6.4, 372], [12.6, 372], [13.6, 640], [21.2, 700], [23, 385], [25.4, 385], [26.8, 720]],
        [[4.6, 480], [6.4, nx], [12.6, nx], [13.6, 520], [21.2, 480], [23, 205], [25.4, 205], [26.8, 520]]),
      y: v([[4.6, 200], [6.4, 130], [13.6, 230], [21.2, 60], [23, -30], [26.8, 60]], [[4.6, 260], [6.4, 190], [13.6, 260], [21.2, 150], [23, 95], [26.8, 150]]),
      r: [[4.6, 24], [6.4, 5], [12.6, 5], [13.6, 20], [21.2, 20], [23, -5], [25.4, -5], [26.8, 16]],
      s: v([[0, 1.16]], [[0, .92]]), o: [[4.5, 0], [4.7, 1], [13.5, 1], [13.6, 0], [21.1, 0], [21.3, 1], [26.7, 1], [26.8, 0]],
    });
    A('#beam', { x: v([[0, 372]], [[0, nx]]), y: v([[8.5, 170], [8.8, 235], [9.1, 170]], [[8.5, 222], [8.8, 272], [9.1, 222]]), r: [[0, 5]], o: [[8.4, 0], [8.5, 1], [9.1, 1], [9.2, 0]] });

    // Nový produkt
    A('#v-new', { o: show(5.7, 10.3) });
    A('#m-new', { o: show(5.8, 10.2, .3), s: [[5.8, .9], [6.2, 1, 'b'], [10.2, 1], [10.5, .94]], y: [[5.8, 24], [6.2, 0]] });
    typed('#f1t', 'Med květový', 6.5, 7.3); typed('#f2t', '189', 7.5, 7.8); typed('#f3t', '110', 8, 8.25); typed('#f4t', $('#jar text:last-of-type').textContent, 8.9, 9.15);
    A('#f1', { hl: [[6.3, 0], [6.4, 1], [7.4, 1], [7.5, 0]] }); A('#f2', { hl: [[7.4, 0], [7.5, 1], [7.9, 1], [8, 0]] });
    A('#f3', { hl: [[7.9, 0], [8, 1], [8.35, 1], [8.45, 0]] }); A('#f4', { hl: [[8.6, 0], [8.7, 1], [9.4, 1], [9.6, 0]] });
    A('#t6', { s: [[10.8, .4], [11.35, 1, 'b']], o: [[10.8, 0], [10.95, 1]], hl: [[10.8, 1], [12.4, 1], [13, 0]] });

    // Košík a posun obsahu
    A('#sc', { y: [[10.2, 0], [10.8, -92], [12.9, -92], [13.7, 0], [32.2, 0], [32.9, -24], [44.2, -24], [44.3, 0]] });
    A('#cart', { y: [[30.2, 0], [30.3, 92], [44.2, 92], [44.3, 0]], h: [[16.4, 110], [16.8, 194], [24, 194], [24.1, 284], [32.4, 284], [32.8, 332], [44.2, 332], [44.3, 110]] });
    A('#low', { y: [[16.4, 0], [16.8, 84], [24, 84], [24.1, 174], [30.2, 174], [30.3, 266], [32.4, 266], [32.8, 314], [44.2, 314], [44.3, 0]] });
    A('#loy', { o: show(30.2, 44.2, .1) });
    A('#bcust', { o: [[30.2, 1], [30.3, 0], [44.2, 0], [44.3, 1]] });
    A('#empty', { o: [[14.15, 1], [14.3, 0], [44.2, 0], [44.3, 1]] });
    A('#c1', { o: show(14.2, 44.1, .2), y: [[14.2, -14], [14.6, 0, 'o']] });
    A('#c2', { o: show(16.5, 44.1, .2), y: [[16.5, -14], [16.9, 0, 'o']] });
    A('#c3', { o: show(24, 44.2, .1) });
    A('#dis', { o: show(32.6, 44, .25), s: [[32.6, .9], [33, 1, 'b']] });
    const down = [[32.4, 0], [32.8, 20], [44.2, 20], [44.3, 0]];
    A('#sum', { h: down.map(([t, x]) => [t, x + 74]) }); A('#s2', { o: show(32.6, 44, .25) }); A('#s3', { y: down }); A('#low2', { y: down });
    text('#c1q', (t) => (t < 15.2 ? 1 : 2)); text('#c1p', (t) => (t < 15.2 ? '55 Kč' : '110 Kč'));
    text('#cnt', (t) => (t < 14.2 ? 0 : t < 15.2 ? 1 : t < 16.4 ? 2 : t < 23.8 ? 3 : t < 44.2 ? 4 : 0)); text('#scnt', (t) => (t < 23.8 ? 3 : 4));
    const sub = [[14.2, 0], [14.5, 55], [15.2, 55], [15.5, 110], [16.4, 110], [16.7, 155], [23.8, 155], [24.4, 344]], gone = [[44.2, 1], [44.21, 0]];
    text('.sub', (t) => money(at(sub, t) * at(gone, t))); text('.tot', (t) => money(at([...sub, [32.7, 344], [33.5, 289]], t) * at(gone, t)));
    A('#t1', { hl: pulse(14.2, 15.2) }); A('#t2', { hl: pulse(16.4) });
    const badge = (id, ...ts) => A(id, { o: ts.flatMap((t) => [[t, 0], [t + .08, 1], [t + .7, 1], [t + .9, 0]]), s: ts.flatMap((t) => [[t, .3], [t + .35, 1, 'b'], [t + .9, 1]]) });
    badge('#b1', 14.2, 15.2); badge('#b2', 16.4); text('#b1', (t) => (t < 15.1 ? 1 : 2));

    // Čtečka
    A('#scan', { o: [[20.8, 0], [21, 1], [31.8, 1], [32.1, 0]], y: [[20.8, 800], [21.4, 0, 'o'], [31.7, 0], [32.1, 90]] });
    A('#fj', { x: [[21.8, 330], [23.1, 0, 'o'], [25.4, 0], [26.6, 440]], r: [[21.8, 18], [23.1, 0, 'o'], [25.4, 0], [26.6, 12]] });
    A('#fc', { x: [[28.3, 330], [29.5, 0, 'o'], [31.5, 0]], r: [[28.3, 12], [29.5, 0, 'o']] });
    const sweep = (a, b, h) => { const k = [[a, 0]]; for (let t = a, u = 1; t < b; t += .55, u ^= 1) k.push([t + .55, u * h]); return k; };
    A('#laser', { y: [...sweep(21.6, 23.6, 148), ...sweep(27, 29.8, 148)], o: [[21.5, 0], [21.6, 1], [23.7, 1], [23.8, 0], [26.9, 0], [27, 1], [29.9, 1], [30, 0]] });
    A('#ret', { o: [[23.7, 1], [23.75, 0], [25.6, 0], [25.9, 1], [29.95, 1], [30, 0]], s: [[25.9, 1], [28.4, 1], [29.2, 1.12]] });
    A('#retok', { o: [[23.7, 0], [23.75, 1], [25.3, 1], [25.6, 0], [29.95, 0], [30, 1]], s: [[23.7, 1.12], [24, .94], [24.3, 1], [28, 1.12], [29.95, 1.24], [30.3, 1.08], [30.6, 1.12]] });
    A('#to1', { o: show(23.8, 25.6, .2), s: [[23.8, .8], [24.2, 1, 'b']], y: [[23.8, 14], [24.2, 0]] });
    A('#to2', { o: show(30.05, 31.7, .2), s: [[30.05, .8], [30.45, 1, 'b']], y: [[30.05, 14], [30.45, 0]] });
    A('#l3', { o: show(23.9, 0, .25), y: [[23.9, -8], [24.3, 0]] });
    A('#l2', { y: [[23.8, 0], [24.2, 60]] }); A('#l1', { y: [[23.8, 60], [24.2, 120]] });
    A('#scust', { o: show(30.1, 0, .25) });

    // Telefon zákazníka
    A('#cust', {
      x: v([[27.6, 760], [29.3, 392], [36.6, 392], [38.8, 372], [44.6, 372], [46.2, 392], [47, 760]], [[27.6, 460], [29.3, 200], [30.9, 200], [31.6, nx + 20], [35.6, nx + 20], [36.4, 560], [38.3, 560], [39.1, nx], [42.4, nx], [43.1, 560], [50.2, 560], [51, nx - 60], [52.6, nx - 60], [53.4, 560]]),
      y: v([[27.6, 120], [29.3, 30], [38.8, 60], [46.2, 60]], [[27.6, 160], [29.3, 130], [31.6, 190], [38.3, 260], [39.1, 148], [43.1, 260], [50.2, 180], [51, 90]]),
      r: [[27.6, 22], [29.3, 5], [36.6, 5], [38.8, -5], [44.6, -5], [46.2, 4]],
      s: v([[0, 1]], [[0, .72], [36.4, .72], [38.4, .8]]), o: [[27.5, 0], [27.6, 1], [52.9, 1], [53.4, 0]],
    });
    if (!narrow) {
      // Na šířku se po EET vrátí s orazítkovanou kartou
      const c = tracks[tracks.length - 1].p; c.x = [[27.6, 760], [29.3, 392], [36.6, 392], [38.8, 372], [44.6, 372], [46, 800], [50.2, 800], [51.1, 385], [52.7, 385], [53.4, 800]];
      c.o = [[27.5, 0], [27.6, 1], [45.9, 1], [46, 0], [50.1, 0], [50.2, 1], [52.9, 1], [53.4, 0]]; c.y = [[27.6, 120], [29.3, 30], [38.8, 60], [46, 60], [50.2, 0]];
    }
    // Banka zákazníka: hledáček najede na QR kód z pokladny, přečte ho a otevře vyplněnou platbu
    A('#cS', { o: show(36, 40.6, .3) });
    A('#sqr', { x: [[38.4, 250], [39.1, 0, 'o']], y: [[38.4, 40], [39.1, 0, 'o']], r: [[38.4, 14], [39.1, 0, 'o']], o: [[38.3, 0], [38.5, 1]] });
    A('#laser3', { y: sweep(39.1, 40, 180), o: [[39, 0], [39.1, 1], [39.9, 1], [40, 0]] });
    A('#sok', { o: [[39.9, 0], [40, 1]] });
    A('#cB', { o: show(40.2, 45.9, .25) }); A('#cC', { o: show(41.6, 45.9, .25) });
    A('#cC .ring', { s: [[41.6, .4], [42.1, 1, 'b']] });
    A('#st10', { o: [[51.4, 0], [51.5, 1]], s: [[51.4, 2.6], [51.65, 1, 'i']] }); text('#stn', (t) => (t < 51.5 ? 9 : 10));
    A('#cnote', { o: show(51.7, 0, .25), y: [[51.7, -16], [52.1, 0, 'o']] });
    A('#tap2', { x: [[40.4, 190], [41.2, 141]], y: [[40.4, 590], [41.2, 550]], o: [[40.4, 0], [40.6, 1], [41.6, 1], [41.8, 0]], s: [[41.2, 1], [41.35, .7], [41.55, 1]] });

    // Platba
    A('#v-pay', { o: show(36.7, 43.7) });
    A('#m-pay', { o: show(36.8, 43.6, .25), s: [[36.8, .9], [37.2, 1, 'b'], [43.6, 1], [43.9, .94]], y: [[36.8, 24], [37.2, 0]] });
    A('#sel', { x: [[38.3, 0], [38.6, 239.25]] }); A('#su', { o: [[38.3, 1], [38.5, 0]] }); A('#p-a', { o: [[38.3, 1], [38.5, 0]] }); A('#p-b', { o: show(38.5, 0, .2) });
    A('#qb', { o: show(38.5, 0, .25), s: [[38.5, .94], [38.9, 1, 'b']] });
    A('#laser2', { y: sweep(39.1, 40, 124), o: [[39, 0], [39.1, 1], [40.1, 1], [40.2, 0]] });

    // EET
    A('#v-eet', { o: show(43.7, 52.9) });
    A('#m-eet', { o: show(43.8, v(52.8, 47.4), .25), s: [[43.8, .9], [44.2, 1, 'b']], y: [[43.8, 20], [44.2, 0]] });
    A('#ew', { o: [[45.5, 1], [45.7, 0]] }); A('#ew i', { r: [[43.8, 0], [45.7, 900, 'l']] });
    A('#eo', { o: [[45.6, 0], [45.7, 1]], s: [[45.6, .5], [46.1, 1, 'b']] });
    A('#et1', { o: [[45.5, 1], [45.7, 0]] }); A('#et2', { o: show(45.7, 0, .2) }); A('#epok', { o: show(45.8, 0, .2) });

    // Účtenka
    A('#prn', {
      x: v([[45.8, 420], [46.8, 352], [50.1, 352], [50.9, 760]], [[45.8, 0], [46.8, 0], [50.1, 0], [50.9, -460]]), y: v([[45.8, 620], [46.8, 300, 'o']], [[45.8, 760], [46.8, 345, 'o']]),
      s: v([[0, 1]], [[0, .95]]), o: [[45.7, 0], [45.8, 1], [50.8, 1], [50.9, 0]],
    });
    const feed = [[47, 100]]; for (let i = 1; i <= 14; i++) feed.push([47 + i * .19, 100 - i * 7.14], [47 + i * .19 + .05, 100 - i * 7.14]);
    A('#paper', { py: feed });

    // Závěr: počítač, tablet, telefon
    A('#lap', { x: [[0, mid]], y: [[53.4, 700], [55.2, y0, 'o']], s: [[53.4, L * .9], [55.2, L]], o: [[53.3, 0], [53.5, 1]] });
    A('#tab', { x: v([[54, edge - 100], [55.8, edge + 640 * L * .5 + 10, 'o']], [[54, -460], [55.8, -W * .2 / S, 'o']]), y: v([[54, 420], [55.8, y0 + 330 * L + 60, 'o']], [[54, 360], [55.8, y0 + 290 * L + 95, 'o']]), s: v([[0, L * .78]], [[0, (W * .56) / S / 800]]), r: [[54, -10], [55.8, -3]], o: [[53.9, 0], [54.1, 1]] });
    if (narrow) { const p = tracks.find((x) => x.el.id === 'phone').p; p.x = [[0, 0], [53, 0], [55.2, W * .29 / S]]; p.y = [[0, 0], [53, 0], [55.2, y0 + 290 * L + 110]]; }
    $$('.stat b').forEach((el) => F((t, prev) => { const n = Math.round(el.dataset.n * EASE.o(clamp((t - 55.2) / 2))); if (n !== prev) el.textContent = money(n) + (el.dataset.u ?? ' Kč'); return n; }));
    $$('.bar').forEach((el, i) => A(el, { sx: [[55.4 + i * .15, 0], [56.8 + i * .15, 1, 'o']] }));
    A('#mail', { o: show(57.8, 0, .25), s: [[57.8, .85], [58.3, 1, 'b']], y: [[57.8, -14], [58.3, 0]] });

    // Prst: [čas, x, y] na displeji
    const taps = [[8.5, 330, 494], [10, 238, 567], [14.2, 105, 634], [15.2, 105, 634], [16.4, 290, 634], [20.5, 145, 192], [31.5, 250, 754], [36.6, 195, 756], [38.2, 322, 351], [43.2, 235, 582]];
    const px = [], py = [], po = [], ps = [], ro = [], rs = [], rx = [], ry = [];
    taps.forEach(([t, x, y], i) => {
      const near = i && t - taps[i - 1][0] < 1.8;
      if (!near) { px.push([t - .7, x + 50]); py.push([t - .7, y + 90]); po.push([t - .7, 0], [t - .45, 1]); }
      px.push([t - .12, x]); py.push([t - .12, y]); ps.push([t - .12, 1], [t, .68], [t + .2, 1]);
      const next = taps[i + 1];
      if (!next || next[0] - t >= 1.8) po.push([t + .35, 1], [t + .6, 0]);
      px.push([t + .3, x]); py.push([t + .3, y]);
      ro.push([t - .01, 0], [t, .9], [t + .5, 0]); rs.push([t - .01, .4], [t, .4], [t + .5, 1.25, 'o']); rx.push([t - .01, x, 'l']); ry.push([t - .01, y, 'l']);
      if (next) { rx.push([next[0] - .02, x]); ry.push([next[0] - .02, y]); }
    });
    A('#tap', { x: px, y: py, o: po, s: ps }); A('#rip', { x: rx, y: ry, o: ro, s: rs });

    // Titulky
    CH.forEach(([a], i) => {
      const b = CH[i + 1] ? CH[i + 1][0] : 99;
      A('.c' + i, i ? { o: [[a + .15, 0], [a + .6, 1], [b - .35, 1], [b, 0]], y: [[a + .15, 34], [a + .8, 0, 'o'], [b - .35, 0], [b, -24, 'i']] }
        : { o: [[0, 1], [v(4.4, 3), 1], [v(4.9, 3.6), 0]], y: [[v(4.4, 3), 0], [v(4.9, 3.6), -30, 'i']] });
    });
    // Barva scény se rozlije z místa, kde se něco stalo
    const src = [0, [370, 130], [0, 220], [-50, -215], [390, 0], [0, 350], [0, -60], [0, 0]];
    blooms = src.slice(1).map(([x, y], i) => ({ el: $('.k' + (i + 1)), a: CH[i + 1][0] - .25, x: clamp(cx + x * S, 0, W), y: clamp(cy + y * S, 0, H), R: Math.hypot(W, H) * 1.12, last: -1 }));
  }

  let ink = '';
  function render(t) {
    for (const tr of tracks) draw(tr, t);
    for (const f of fns) f.last = f.fn(t, f.last);
    for (const b of blooms) {
      const p = clamp((t - b.a) / 1.15), over = t > b.a + 9.5;
      const k = over ? 2 : p;
      if (k === b.last) continue;
      b.last = k;
      b.el.style.visibility = p <= 0 || over ? 'hidden' : 'visible';
      b.el.style.clipPath = p >= 1 ? 'none' : `circle(${f2(b.R * io(p))}px at ${f2(b.x)}px ${f2(b.y)}px)`;
    }
    let c = 0; while (c < 7 && t >= CH[c + 1][0] + .22) c++;
    if (CH[c][2] !== ink) { ink = CH[c][2]; stage.dataset.ink = ink; }
    segs.forEach((s, i) => { const a = CH[i][0], b = CH[i + 1] ? CH[i + 1][0] : END, p = f2(clamp((t - a) / (b - a))); if (s.p !== p) { s.p = p; s.bar.style.setProperty('--p', p); } if (s.on !== (c === i)) { s.on = c === i; s.btn.toggleAttribute('aria-current', s.on); } });
    const sec = Math.floor(t + .01), tc = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    if (tcEl.textContent !== tc) tcEl.textContent = tc;
  }

  /* ——— Přehrávač ——— */
  const tcEl = $('.tc');
  const segs = CH.map(([a, , , name], i) => {
    const btn = document.createElement('button'), bar = document.createElement('i');
    btn.type = 'button'; btn.title = name; btn.setAttribute('aria-label', `Kapitola: ${name}`); btn.style.setProperty('--f', (CH[i + 1] ? CH[i + 1][0] : END) - a);
    btn.append(bar); btn.onclick = () => { stop(); go(CH[i][1]); }; $('.segs').append(btn);
    return { btn, bar };
  });
  const span = () => film.offsetHeight - stage.offsetHeight;
  const base = () => film.getBoundingClientRect().top + scrollY;
  const want = () => {
    const t = clamp((scrollY - base()) / span()) * END;
    if (!calm.matches) return t;
    let c = 0; while (c < 7 && t >= CH[c + 1][0]) c++;
    return CH[c][1];
  };
  const go = (t) => scrollTo(0, base() + (t / END) * span());

  let cur = 0, raf = 0, then = 0, playing = false, pos = 0;
  function frame(now) {
    raf = 0;
    const dt = Math.min(.05, (now - then) / 1000 || .016); then = now;
    if (playing) {
      pos += (span() / END) * dt;
      if (pos >= base() + span()) { pos = base() + span(); stop(); }
      scrollTo(0, pos);
    }
    const goal = want(), d = goal - cur;
    cur = calm.matches || Math.abs(d) < .004 ? goal : cur + d * (1 - Math.exp(-dt * 9));
    render(cur);
    if (playing || cur !== goal) kick();
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const label = () => { film.classList.toggle('playing', playing); $('.pp').setAttribute('aria-label', playing ? 'Zastavit ukázku' : 'Přehrát ukázku'); };
  function stop() { if (playing) { playing = false; label(); } }
  function play() {
    if (want() > END - .3) { scrollTo(0, base()); cur = 0; }
    pos = Math.max(scrollY, base()); playing = true; then = performance.now(); label(); kick();
  }
  $$('[data-play]').forEach((b) => b.addEventListener('click', () => (playing ? stop() : play())));
  for (const e of ['wheel', 'touchmove']) addEventListener(e, stop, { passive: true });
  addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Escape', 'Tab'].includes(e.key) || (e.key === ' ' && e.target.tagName !== 'BUTTON')) stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  addEventListener('scroll', () => { if (!raf) then = performance.now() - 16; kick(); }, { passive: true });

  const rebuild = () => { build(); ink = ''; render(cur); };
  let rt = 0;
  // Na mobilu se výška při schování lišty nemění (100svh), přestavuje se jen při skutečné změně.
  new ResizeObserver(() => { if (safe.clientWidth === W && safe.clientHeight === H) return; clearTimeout(rt); rt = setTimeout(rebuild, 60); }).observe(safe);
  calm.addEventListener?.('change', kick);
  build(); cur = want(); render(cur);
  document.fonts?.ready.then(rebuild);
})();
