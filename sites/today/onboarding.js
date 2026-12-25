import { OFF, explain, get, logOut, post } from './server.mjs';

(() => {
  const $ = (id) => document.getElementById(id);
  const { whatsappNumber } = window.TODAY_CONFIG || {};
  const steps = [...document.querySelectorAll('.step')];
  const screens = steps.length - 1; // the last one is "done"
  const back = $('back'), progress = $('progress'), status = $('status');
  const REQUESTED = 'today_requested';
  let index = 0, preview = true, me = OFF;

  const say = (text, error) => { status.textContent = text; status.className = error ? 'note error' : 'note'; status.hidden = !text; };
  const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };

  /* Oura's own page asks for approval and sends the person back here with a code, which the server turns into the
     connection. The code is useless without the server's secret, and leaves the address bar as soon as it is read. */
  async function connectOura() {
    if (preview) return say('This is a preview. Oura connects once you’re signed in.');
    $('oura').disabled = true;
    try { location.assign((await post('/api/oura', { action: 'connect' })).url); } catch (error) { $('oura').disabled = false; say(explain(error), true); }
  }

  /* back from Oura: true, false, or null when this visit is something else */
  async function ouraReturn() {
    const query = new URLSearchParams(location.search), state = query.get('state'), code = query.get('code');
    if (!state) return null;
    history.replaceState(null, '', '/onboarding');
    if (!code) return false; // they said no on Oura's page
    say('Bringing in your nights…');
    try { await post('/api/oura', { action: 'finish', code, state }); return true; } catch { return false; }
  }

  function mark() {
    if (me.oura?.state === 'connected') {
      $('oura').textContent = 'Connected';
      $('oura').disabled = true;
      $('oura').removeAttribute('aria-label');
      $('oura-note').textContent = me.oura.lastNight ? 'Your nights are in' : 'No nights yet';
    }
    const asked = stored(REQUESTED, []);
    document.querySelectorAll('[data-request]').forEach((button) => {
      if (asked.includes(button.dataset.request)) requested(button);
    });
  }

  function requested(button) {
    button.textContent = 'Requested';
    button.disabled = true;
    button.removeAttribute('aria-label');
  }

  async function request(button) {
    const service = button.dataset.request;
    button.disabled = true;
    say('');
    try {
      const r = await fetch('/api/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service }) });
      if (!r.ok) throw new Error('request ' + r.status);
      localStorage.setItem(REQUESTED, JSON.stringify([...stored(REQUESTED, []), service]));
      requested(button);
    } catch {
      button.disabled = false;
      say('The request didn’t go through. Please try again.', true);
    }
  }

  function openWhatsApp() {
    const number = String(whatsappNumber || '').replace(/\D/g, '');
    if (!number) return say('WhatsApp isn’t connected yet. Nothing was sent.');
    window.open('https://wa.me/' + number + '?text=' + encodeURIComponent('Hi, I just joined today.'), '_blank', 'noopener');
  }

  function show(i, focus) {
    index = i;
    steps.forEach((s, n) => { s.hidden = n !== i; });
    const done = i === screens;
    progress.hidden = done;
    back.hidden = done || (i === 0 && !preview);
    progress.style.setProperty('--done', (i + 1) / (screens + 1));
    progress.setAttribute('aria-valuenow', i + 1);
    say(preview && !done ? 'Preview: you’re not signed in.' : '');
    if (focus) steps[i].querySelector('h1').focus();
  }

  function finished() {
    $('done-sub').textContent = preview ? 'That’s the whole flow. No account was created.' : !me.sharing.length ? 'Nobody sees your nights.' : `${me.sharing.map((link) => link.name).join(' and ')} can see your nights${me.oura.state === 'connected' ? '' : ' once Oura is connected'}. You can stop at any time.`;
    if (!preview) { $('done-next').textContent = 'Go to today'; $('done-next').href = '/home'; }
    $('logout').hidden = preview;
    show(screens, true);
  }

  $('oura').addEventListener('click', connectOura);
  $('whatsapp').addEventListener('click', openWhatsApp);
  document.querySelectorAll('[data-request]').forEach((button) => button.addEventListener('click', () => request(button)));

  steps.slice(0, screens).forEach((form, n) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (n < screens - 1) return show(n + 1, true);
    if (preview) return finished();
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await post('/api/me', { action: 'onboarded' });
      finished();
    } catch {
      button.disabled = false;
      say('Could not save. Please try again.', true);
    }
  }));

  back.addEventListener('click', () => (index ? show(index - 1, true) : location.assign('/login')));
  $('logout').addEventListener('click', async () => { await logOut().catch(() => say('That didn’t work. Please try again.', true)); });

  (async () => {
    me = await get('/api/me');
    if (me.configured && !me.signedIn && !new URLSearchParams(location.search).has('preview')) return location.replace('/login');
    preview = !me.signedIn;
    const oura = preview ? null : await ouraReturn();
    if (me.signedIn && (me.onboarded || !me.patient)) return location.replace(oura === null ? '/home' : '/home?oura');
    if (oura) me = await get('/api/me');
    mark();
    show(0);
    if (oura === false) say(explain({ code: 'oura_failed' }), true);
  })().catch(() => say('Something went wrong. Reload the page to try again.', true));
})();
