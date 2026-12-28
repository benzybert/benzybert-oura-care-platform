(() => {
  const root = document.documentElement;
  const rm = root.classList.contains('rm');
  root.classList.add('js-ready');

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  /* ---------- the field ---------- */
  const canvas = $('#field');
  const ctx = canvas.getContext('2d');
  const css = getComputedStyle(root);
  const tok = (n) => css.getPropertyValue(n).trim();
  const COLORS = [tok('--c-sleep'), tok('--c-heart'), tok('--c-move'), tok('--c-labs'), tok('--c-meds'), tok('--color-accent')];
  const RK = [0.94, 0.82, 0.70, 0.58, 0.46];          // ring radius per source
  const WEDGE_A = -Math.PI * 0.39, WEDGE_W = Math.PI * 0.30; // the missing piece, up and to the right
  const TAU = Math.PI * 2;

  let W = 0, H = 0, DPR = 1, N = 0, NA = 0;
  let bx, by, ph, ph2, dl, uu, rj, st, tier, ta, tk;

  function seed() {
    const small = innerWidth < 820;
    N = small ? 950 : 2400; NA = small ? 80 : 170;
    const T = N + NA;
    bx = new Float32Array(T); by = new Float32Array(T); ph = new Float32Array(T); ph2 = new Float32Array(T);
    dl = new Float32Array(T); uu = new Float32Array(T); rj = new Float32Array(T); st = new Uint8Array(T); tier = new Uint8Array(T);
    ta = new Float32Array(T); tk = new Uint8Array(T);
    let s = 1234567;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    for (let i = 0; i < T; i++) {
      bx[i] = rnd() * 1.1 - 0.05; by[i] = rnd() * 1.1 - 0.05;
      ph[i] = rnd() * TAU; ph2[i] = rnd() * TAU; dl[i] = rnd();
      uu[i] = rnd(); rj[i] = (rnd() - 0.5) * 0.03; tier[i] = rnd() < 0.35 ? 1 : 0;
      if (i < N) st[i] = i % 5; else { st[i] = 5; ta[i] = rnd(); tk[i] = Math.floor(rnd() * 5); }
    }
  }

  function geo(name) {
    const m = W < 820;
    switch (name) {
      case 'hero': return m ? { cx: W * 0.5, cy: H * 0.68, R: W * 0.44 } : { cx: W * 0.69, cy: H * 0.52, R: Math.min(W * 0.34, H * 0.46) };
      case 'story': return m ? { cx: W * 0.5, cy: H * 0.6, R: W * 0.5 } : { cx: W * 0.76, cy: H * 0.5, R: Math.min(W * 0.32, H * 0.55) };
      case 'privacy': return m ? { cx: W * 0.5, cy: H * 0.5, R: W * 0.5 } : { cx: W * 0.82, cy: H * 0.5, R: Math.min(W * 0.26, H * 0.52) };
      default: return m ? { cx: W * 0.5, cy: H * 0.4, R: W * 0.52 } : { cx: W * 0.5, cy: H * 0.4, R: Math.min(W * 0.42, H * 0.62) };
    }
  }

  let L = {}; // measured layout
  function measure() {
    W = innerWidth; H = innerHeight;
    const r = (id) => { const e = document.getElementById(id); const b = e.getBoundingClientRect(); return { top: b.top + scrollY, h: b.height, e }; };
    L = { hero: r('top'), five: r('five'), story: r('story'), cases: r('cases'), privacy: r('privacy'), finale: r('contact') };
    const dpr = Math.min(devicePixelRatio || 1, W < 820 ? 1.5 : 2);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      DPR = dpr; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    if (!bx || (W < 820) !== (N < 800)) seed();
  }

  const S = { cx: 0, cy: 0, R: 1, g: 0, f: 0, I: 1 }; // smoothed state
  let inited = false;

  function targets(y) {
    const vh = H;
    const heroSpan = Math.max(1, L.hero.h - vh);
    const p = clamp((y - L.hero.top) / heroSpan);
    const g = y >= L.hero.top + heroSpan ? 1 : smooth(clamp((p - 0.08) / 0.5));
    const storySpan = Math.max(1, L.story.h - vh);
    const q = clamp((y - L.story.top) / storySpan);
    const f = y < L.story.top ? 0 : y > L.story.top + L.story.h ? 1 : smooth(clamp((q - 0.78) / 0.17));
    // geometry anchors: [y, name, intensity]
    const fiveCover = L.five.top + vh * 0.12, fiveEnd = L.five.top + L.five.h - vh * 1.12;
    const behindText = W < 820 ? 0.25 : 0.9; // on a phone the ring sits behind the privacy text
    const anchors = [
      [L.hero.top, 'hero', 1], [fiveCover, 'hero', 1], [Math.max(fiveCover + 1, fiveEnd), 'story', 0.9],
      [L.cases.top + vh * 0.2, 'story', 0.9], [L.cases.top + L.cases.h - vh * 1.1, 'privacy', behindText],
      [L.finale.top - vh * 0.2, 'privacy', behindText], [L.finale.top + vh * 0.5, 'finale', 0.6],
    ];
    let a = anchors[0], b = anchors[anchors.length - 1];
    for (let i = 0; i < anchors.length - 1; i++) if (y >= anchors[i][0] && y <= anchors[i + 1][0]) { a = anchors[i]; b = anchors[i + 1]; break; }
    if (y < anchors[0][0]) b = a; else if (y > anchors[anchors.length - 1][0]) a = b;
    const t = a === b ? 0 : smooth(clamp((y - a[0]) / (b[0] - a[0])));
    const ga = geo(a[1]), gb = geo(b[1]);
    return { g, f, I: lerp(a[2], b[2], t), cx: lerp(ga.cx, gb.cx, t), cy: lerp(ga.cy, gb.cy, t), R: lerp(ga.R, gb.R, t), p, q };
  }

  let prev = null, pulseAt = -1, lastF = 0;
  function pos(i, t, out) {
    const k = st[i];
    const sx = (bx[i] + 0.06 * Math.sin(t * 0.17 + ph[i]) + 0.03 * Math.sin(t * 0.43 + ph2[i])) * W;
    const sy = (by[i] + 0.06 * Math.cos(t * 0.14 + ph2[i]) + 0.03 * Math.cos(t * 0.37 + ph[i])) * H;
    if (k < 5) {
      const gi = ease(clamp((S.g - dl[i] * 0.4) / 0.6));
      const speed = (k % 2 ? 1 : -1) * (0.012 + 0.006 * k);
      let u = (uu[i] + t * speed) % 1; if (u < 0) u += 1;
      const th = WEDGE_A + WEDGE_W + u * (TAU - WEDGE_W);
      const rad = S.R * RK[k] * (1 + rj[i]);
      out.x = lerp(sx, S.cx + rad * Math.cos(th), gi);
      out.y = lerp(sy, S.cy + rad * Math.sin(th), gi);
      const edge = Math.min(u, 1 - u);
      out.a = lerp(0.55, 1, gi) * clamp(edge / 0.03 + (1 - gi), 0, 1);
    } else {
      const fi = ease(clamp((S.f - ta[i] * 0.5) / 0.5));
      const th = WEDGE_A + (0.06 + 0.88 * uu[i]) * WEDGE_W;
      const rad = S.R * RK[tk[i]] * (1 + rj[i]);
      out.x = lerp(sx, S.cx + rad * Math.cos(th), fi);
      out.y = lerp(sy, S.cy + rad * Math.sin(th), fi);
      out.a = 0.95;
    }
  }

  const pt = { x: 0, y: 0, a: 1 };
  function draw(t) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const T = N + NA;
    if (!prev || prev.length !== T * 2) { prev = new Float32Array(T * 2); for (let i = 0; i < T; i++) { pos(i, t, pt); prev[i * 2] = pt.x; prev[i * 2 + 1] = pt.y; } }
    // batches: 6 strands x 2 tiers
    for (let b = 0; b < 12; b++) {
      const k = b >> 1, ti = b & 1;
      ctx.beginPath();
      let any = false;
      for (let i = 0; i < T; i++) {
        if (st[i] !== k || tier[i] !== ti) continue;
        pos(i, t, pt);
        const px = prev[i * 2], py = prev[i * 2 + 1];
        if (pt.a > 0.12) { ctx.moveTo(px, py); ctx.lineTo(pt.x + 0.01, pt.y); any = true; }
        prev[i * 2] = pt.x; prev[i * 2 + 1] = pt.y;
      }
      if (!any) continue;
      ctx.strokeStyle = COLORS[k];
      const w1 = (k === 5 ? 1.4 : 1) * (ti ? 3.2 : 1.8);
      const a1 = S.I * (ti ? 1 : 0.85);
      ctx.lineWidth = w1 * 3.4; ctx.globalAlpha = a1 * 0.1; ctx.stroke();   // glow
      ctx.lineWidth = w1; ctx.globalAlpha = a1; ctx.stroke();
    }
    // thin ring guides: the structure under the dust
    const gg = clamp((S.g - 0.5) / 0.5);
    if (gg > 0.01) {
      ctx.lineWidth = 1;
      for (let k = 0; k < 5; k++) {
        ctx.strokeStyle = COLORS[k]; ctx.globalAlpha = S.I * gg * 0.22;
        ctx.beginPath(); ctx.arc(S.cx, S.cy, S.R * RK[k], WEDGE_A + WEDGE_W, WEDGE_A + TAU); ctx.stroke();
      }
    }
    // the missing piece
    const gapA = clamp((S.g - 0.8) / 0.2) * (1 - S.f);
    if (gapA > 0.01) {
      const pulse = 0.6 + 0.4 * Math.sin(t * 2.2);
      ctx.globalAlpha = S.I * gapA * 0.9 * pulse;
      ctx.strokeStyle = COLORS[5]; ctx.lineWidth = 1.2; ctx.setLineDash([3, 7]);
      ctx.beginPath();
      ctx.arc(S.cx, S.cy, S.R * 1.02, WEDGE_A, WEDGE_A + WEDGE_W); ctx.stroke();
      ctx.beginPath(); ctx.arc(S.cx, S.cy, S.R * 0.38, WEDGE_A, WEDGE_A + WEDGE_W); ctx.stroke();
      ctx.beginPath();
      for (const a of [WEDGE_A, WEDGE_A + WEDGE_W]) { ctx.moveTo(S.cx + Math.cos(a) * S.R * 0.38, S.cy + Math.sin(a) * S.R * 0.38); ctx.lineTo(S.cx + Math.cos(a) * S.R * 1.02, S.cy + Math.sin(a) * S.R * 1.02); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    // the moment it completes
    if (S.f > 0.97 && lastF <= 0.97) pulseAt = t;
    lastF = S.f;
    if (pulseAt >= 0) {
      const d = (t - pulseAt) / 1.8;
      if (d < 1) { ctx.globalAlpha = S.I * 0.6 * (1 - d); ctx.strokeStyle = COLORS[5]; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(S.cx, S.cy, S.R * (0.3 + d * 1.0), 0, TAU); ctx.stroke(); }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  /* ---------- DOM-linked state ---------- */
  const heroEl = L.hero, legend = $$('.legend li'), gapCap = $('.gap-cap'), stageCap = $('.stage-cap');
  const heroPin = $('.hero .pin');
  const nav = $('#nav');
  const ledgerRows = $$('.ledger-list li'), turn = $('.turn');
  const chapters = $$('.chapters li');
  const reveal = $('#reveal-rect');
  const stage = $('.story-stage');
  const cases = $$('.grp li');
  const themed = $$('[data-theme]');

  function domState(y, T) {
    const { p, q } = T;
    // hero copy fades as the field gathers
    heroPin.style.setProperty('--out', clamp((p - 0.16) / 0.22).toFixed(3));
    const lg = clamp((S.g - 0.9) / 0.1) * (1 - clamp((p - 0.98) / 0.02));
    const visible = lg > 0.01;
    legend.forEach((el, k) => {
      el.style.opacity = visible ? (lg * 0.95).toFixed(3) : '0';
      const x = S.cx - 8, yy = S.cy - S.R * RK[k] - 11;
      el.style.transform = `translate(${(x - el.offsetWidth).toFixed(1)}px, ${yy.toFixed(1)}px)`;
    });
    const a = WEDGE_A + WEDGE_W / 2, gc = clamp((S.g - 0.95) / 0.05) * (1 - clamp(S.f * 4));
    gapCap.style.opacity = (gc * 0.95).toFixed(3);
    const gx = Math.min(S.cx + Math.cos(a) * S.R * 1.08, W - 24 - gapCap.offsetWidth);
    gapCap.style.transform = `translate(${gx.toFixed(1)}px, ${(S.cy + Math.sin(a) * S.R * 1.08 - 8).toFixed(1)}px)`;
    stageCap.style.opacity = (clamp((p - 0.62) / 0.12) * (1 - clamp((y - (L.hero.top + L.hero.h - H * 1.0)) / (H * 0.3)))).toFixed(3);

    // five apps: rows arrive one by one
    const pl = clamp((y - L.five.top) / Math.max(1, L.five.h - H));
    ledgerRows.forEach((li, i) => li.classList.toggle('in', pl > 0.1 + i * 0.12));
    turn.classList.toggle('in', pl > 0.1 + 3 * 0.12);

    // story: chart draws, chapters light up
    const stops = [[0, 200], [0.2, 424], [0.4, 484], [0.6, 580], [0.78, 650]];
    let x = stops[stops.length - 1][1];
    for (let i = 0; i < stops.length - 1; i++) if (q <= stops[i + 1][0]) { const t = clamp((q - stops[i][0]) / (stops[i + 1][0] - stops[i][0])); x = lerp(stops[i][1], stops[i + 1][1], t); break; }
    reveal.setAttribute('width', x.toFixed(1));
    const idx = q < 0.2 ? 0 : q < 0.4 ? 1 : q < 0.6 ? 2 : q < 0.78 ? 3 : 4;
    chapters.forEach((li, i) => li.classList.toggle('on', i === idx));

    // wordmark
    const fin = clamp((y + H - L.finale.top) / (H * 1.1));
    root.style.setProperty('--wm', (fin * 0.9).toFixed(3));
    root.style.setProperty('--wmin', smooth(clamp((fin - 0.45) / 0.5)).toFixed(3));

    // nav colour follows the section under it
    let on = 'dark';
    for (const s of themed) { const b = s.getBoundingClientRect(); if (b.top <= 40 && b.bottom > 40) on = s.dataset.theme; }
    if (nav.dataset.on !== on) nav.dataset.on = on;
  }

  let casesBusy = 0;
  function casesFocus() {
    const b = L.cases.e.getBoundingClientRect();
    if (b.bottom < 0 || b.top > H) return;
    const mid = H * 0.5; let best = null, bd = 1e9;
    for (const li of cases) { const r = li.getBoundingClientRect(); const d = Math.abs(r.top + r.height / 2 - mid); if (d < bd) { bd = d; best = li; } }
    for (const li of cases) li.classList.toggle('on', li === best);
  }

  /* ---------- loop ---------- */
  let last = performance.now(), tAcc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now; tAcc += dt;
    const y = scrollY, T = targets(y);
    const k = inited ? 1 - Math.exp(-dt * 7) : 1; inited = true;
    for (const key of ['cx', 'cy', 'R', 'g', 'f', 'I']) S[key] = lerp(S[key], T[key], key === 'g' || key === 'f' ? 1 - Math.exp(-dt * 9) : k);
    // is any transparent section on screen? if not, skip drawing
    const covered = (() => { const a = L.five, c = L.cases; return (y >= a.top + 8 && y <= a.top + a.h - H - 8) || (y >= c.top + 8 && y <= c.top + c.h - H - 8); })();
    if (!covered) draw(tAcc); else if (prev) { /* keep trails short after a covered stretch */ prev = null; }
    domState(y, T);
    if (++casesBusy % 2 === 0) casesFocus();
  }

  function staticMode() {
    measure();
    Object.assign(S, geo('hero'), { g: 1, f: 1, I: 0.45 });
    draw(2);
    chapters.forEach((li) => li.classList.add('on'));
  }

  /* ---------- form that posts nowhere yet ---------- */
  $$('form[data-endpoint]').forEach((form) => {
    const input = $('input', form), help = $('[aria-live]', form);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const ok = input.checkValidity();
      input.toggleAttribute('aria-invalid', !ok);
      if (!ok) { help.textContent = 'That address looks incomplete. Try name@example.com.'; input.focus(); return; }
      if (!form.dataset.endpoint) { help.textContent = 'Nothing was sent: the form is not connected yet.'; return; }
      fetch(form.dataset.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: input.value.trim(), website: (form.elements.website || {}).value || '' }) })
        .then((r) => { help.textContent = r.ok ? 'Thank you. We will write to ' + input.value.trim() + '.' : 'Sending failed. Try again in a minute.'; })
        .catch(() => { help.textContent = 'Sending failed. Try again in a minute.'; });
    });
  });

  /* ---------- go ---------- */
  measure();
  // a short window (or a 200% zoom) uses the static layout; crossing that line reloads once
  const shortMq = matchMedia('(max-height: 600px)');
  const wasShort = shortMq.matches;
  const onShort = () => { if (shortMq.matches !== wasShort) location.reload(); };
  if (shortMq.addEventListener) shortMq.addEventListener('change', onShort);
  const remeasure = () => { measure(); prev = null; if (rm) staticMode(); };
  addEventListener('resize', remeasure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure);
  addEventListener('load', remeasure);
  if (rm) { staticMode(); return; }
  Object.assign(S, targets(scrollY));
  requestAnimationFrame(frame);
})();
