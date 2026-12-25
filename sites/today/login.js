import { $ } from './dom.mjs';
import { OFF, explain, get, toGoogle } from './server.mjs';

const say = (text) => { $('note').textContent = text; $('note').hidden = !text; };
const query = new URLSearchParams(location.search);
if (query.has('failed')) say('Sign-in didn’t finish. Please try again.');
if (query.has('noinvite')) say('There’s no account for that Google sign-in yet. Open the personal link you were sent, and sign in from there.');

const ready = get('/api/me').catch(() => OFF);
$('google').addEventListener('click', async () => {
  $('google').disabled = true;
  try { await toGoogle(); } catch (error) {
    $('google').disabled = false;
    say(error.code === 'not_configured' ? 'Sign in with Google isn’t connected yet. Nothing was sent.' : explain(error));
    $('preview').hidden = error.code !== 'not_configured';
  }
});
$('apple').addEventListener('click', () => say('Sign in with Apple comes later. Use Google for now.'));
if ((await ready).signedIn) location.replace('/home');
