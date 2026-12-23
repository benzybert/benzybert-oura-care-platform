(() => {
  /* patient: how to join, shown in place */
  const btn = document.getElementById('patient'), note = document.getElementById('patient-note');
  btn.addEventListener('click', () => {
    note.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    note.scrollIntoView({ block: 'nearest' });
  });

  /* the ring of a day from the home page, complete: five sources and the amber piece that was missing */
  const canvas = document.getElementById('field'), ctx = canvas.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const COLORS = ['--c-sleep', '--c-heart', '--c-move', '--c-labs', '--c-meds', '--color-accent'].map((n) => css.getPropertyValue(n).trim());
  const RK = [0.94, 0.82, 0.70, 0.58, 0.46], TAU = Math.PI * 2;
  const WEDGE_A = -Math.PI * 0.39, WEDGE_W = Math.PI * 0.30;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, dots = [];

  function setup() {
    W = innerWidth; H = innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let s = 1234567;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const small = W < 820, n = small ? 700 : 1500, amber = small ? 70 : 150;
    dots = Array.from({ length: n + amber }, (_, i) => ({ k: i < n ? i % 5 : 5, ring: i < n ? i % 5 : Math.floor(rnd() * 5), u: rnd(), j: 1 + (rnd() - 0.5) * 0.03, r: rnd() < 0.35 ? 1.6 : 0.9 }));
  }

  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.52, R = W < 820 ? H * 0.8 : Math.max(W * 0.56, H * 0.86);
    for (const d of dots) {
      let a;
      if (d.k < 5) {
        const u = (((d.u + t * (d.k % 2 ? 1 : -1) * (0.004 + 0.002 * d.k)) % 1) + 1) % 1;
        a = WEDGE_A + WEDGE_W + u * (TAU - WEDGE_W);
        ctx.globalAlpha = 0.75 * Math.min(1, Math.min(u, 1 - u) / 0.03);
      } else { a = WEDGE_A + (0.06 + 0.88 * d.u) * WEDGE_W; ctx.globalAlpha = 0.9; }
      const q = R * RK[d.ring] * d.j;
      ctx.fillStyle = COLORS[d.k];
      ctx.beginPath(); ctx.arc(cx + q * Math.cos(a), cy + q * Math.sin(a), d.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  let raf = 0;
  const loop = (now) => { if (!document.hidden) draw(now / 1000); raf = requestAnimationFrame(loop); };
  const start = () => { cancelAnimationFrame(raf); setup(); if (still.matches) draw(0); else raf = requestAnimationFrame(loop); };
  addEventListener('resize', start);
  still.addEventListener('change', start);
  start();
})();
