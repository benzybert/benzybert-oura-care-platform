/* Right after "I agree": connect a ring, or skip. Oura's page sends everyone back to this address (it is listed in
   the Oura app), so this page also finishes the connection for someone who pressed Connect in My nights. The code in
   the address is useless without the server's secret, and leaves the address bar as soon as it is read. */
import { $ } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';

const REQUESTED = 'today_requested', say = (text) => { $('status').textContent = text; };
const asked = () => { try { return JSON.parse(localStorage.getItem(REQUESTED)) ?? []; } catch { return []; } };
const leave = async (to) => { await post('/api/me', { action: 'onboarded' }); location.replace(to); };
const press = (id, work) => $(id).addEventListener('click', async () => { $(id).disabled = true; say(''); try { await work(); } catch (error) { $(id).disabled = false; say(explain(error)); } });

press('oura', async () => location.assign((await post('/api/oura', { action: 'connect' })).url));
press('skip', () => leave('/home'));

for (const button of document.querySelectorAll('[data-request]')) {
  const service = button.dataset.request, done = () => { button.textContent = 'Requested'; button.disabled = true; button.removeAttribute('aria-label'); };
  if (asked().includes(service)) done();
  button.addEventListener('click', async () => {
    button.disabled = true; say('');
    try { await post('/api/request', { action: 'request', service }); localStorage.setItem(REQUESTED, JSON.stringify([...asked(), service])); done(); } catch {
      button.disabled = false; say('The request didn’t go through. Please try again.');
    }
  });
}

try {
  const query = new URLSearchParams(location.search), state = query.get('state'), code = query.get('code');
  if (state) history.replaceState(null, '', '/onboarding');
  let me = await signedIn();
  if (state && code) { // without a code they said no on Oura's page
    say('Bringing in your nights…');
    await post('/api/oura', { action: 'finish', code, state }).catch(() => {});
    me = await get('/api/me');
  }
  if (!me.patient || me.onboarded) location.replace(state ? '/nights?oura' : '/home');
  else if (me.oura.state === 'connected') await leave('/nights').catch(() => location.replace('/nights')); // home brings them back here to save it
  else {
    if (me.features.includes('other_devices')) for (const later of document.querySelectorAll('.later-devices')) later.hidden = false;
    $('connect').hidden = false; say(state ? explain({ code: 'oura_failed' }) : '');
  }
} catch (error) { say(explain(error)); }
