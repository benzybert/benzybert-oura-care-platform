(() => {
  const auth = window.todayAuth, $ = (id) => document.getElementById(id);
  const { ouraClientId, whatsappNumber } = window.TODAY_CONFIG || {};
  const steps = [...document.querySelectorAll('.step')];
  const screens = steps.length - 1; // the last one is "done"
  const back = $('back'), progress = $('progress'), status = $('status');
  const OURA = 'today_oura', OURA_STATE = 'today_oura_state', REQUESTED = 'today_requested';
  let index = 0, preview = true;

  const say = (text, error) => { status.textContent = text; status.className = error ? 'note error' : 'note'; status.hidden = !text; };
  const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const redirectUri = () => location.origin + '/onboarding';

  /* Oura's browser-only flow. Nothing here can read the data yet, so the token is thrown away and only
     the fact of the approval (and when it ends) is kept on this device. */
  function connectOura() {
    if (!ouraClientId) return say('Oura isn’t connected yet. Nothing was sent.');
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(OURA_STATE, state);
    location.assign('https://cloud.ouraring.com/oauth/authorize?' + new URLSearchParams({
      response_type: 'token', client_id: ouraClientId, redirect_uri: redirectUri(), scope: 'daily', state,
    }));
  }

  /* back from Oura: 'connected', 'failed', or '' when this visit is something else */
  function ouraReturn() {
    const hash = new URLSearchParams(location.hash.slice(1)), query = new URLSearchParams(location.search);
    const state = hash.get('state') || query.get('state'), expected = localStorage.getItem(OURA_STATE);
    if (!hash.has('access_token') && !(expected && state === expected)) return '';
    history.replaceState(null, '', '/onboarding');
    if (!expected || state !== expected) return 'failed';
    localStorage.removeItem(OURA_STATE);
    if (!hash.get('access_token')) return 'failed';
    localStorage.setItem(OURA, JSON.stringify({ until: Date.now() + (Number(hash.get('expires_in')) || 0) * 1000 }));
    return 'connected';
  }

  function mark() {
    if (stored(OURA, {}).until > Date.now()) {
      $('oura').textContent = 'Connected';
      $('oura').disabled = true;
      $('oura').removeAttribute('aria-label');
      $('oura-note').textContent = 'Approved. Nothing is shared yet.';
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
    $('done-sub').textContent = preview ? 'That’s the whole flow. No account was created.' : 'Only you can see this for now.';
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
      await auth.saveProfile({});
      finished();
    } catch {
      button.disabled = false;
      say('Could not save. Please try again.', true);
    }
  }));

  back.addEventListener('click', () => (index ? show(index - 1, true) : location.assign('/login')));
  $('logout').addEventListener('click', async () => { await auth.signOut(); location.assign('/'); });

  (async () => {
    const oura = ouraReturn();
    mark();
    const params = new URLSearchParams(location.search), code = params.get('code');
    if (params.has('error') || location.hash.includes('error=')) return location.replace('/login?failed');
    let s = null;
    if (code) {
      history.replaceState(null, '', '/onboarding');
      s = await auth.finish(code);
      if (!s) return location.replace('/login?failed');
    } else s = await auth.session();
    if (!s && auth.configured && !params.has('preview')) return location.replace('/login');
    preview = !s;
    if (s && !oura && await auth.profile(s)) return finished();
    show(0);
    if (oura === 'failed') say('Oura didn’t connect. Please try again.', true);
  })().catch(() => say('Something went wrong. Reload the page to try again.', true));
})();
