/* The pages' only way to the server. Failures become an Error whose `code` the page can explain. */
async function call(path, options) {
  let response, data = {};
  try { response = await fetch(path, options); } catch { throw Object.assign(new Error('offline'), { code: 'offline' }); }
  try { data = await response.json(); } catch { /* an answer without JSON is a failure below */ }
  if (response.ok) return data;
  throw Object.assign(new Error(`${path} ${response.status}`), { code: data.error || 'server', status: response.status });
}
export const get = (path) => call(path, { headers: { Accept: 'application/json' } });
export const post = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const OFF = { configured: false, signedIn: false };
/* For a page that needs an account: the signed-in person, or on to the sign-in page. */
export async function signedIn() {
  const me = await get('/api/me');
  if (me.signedIn) return me;
  location.replace('/login');
  return new Promise(() => {}); // the page is leaving
}
export async function toGoogle(invite) { location.assign((await post('/api/auth', { action: 'google', invite })).url); }
export async function logOut(next = '/') { await post('/api/auth', { action: 'logout' }); location.assign(next); }

export function explain(error) {
  if (error.code === 'signed_out') { location.replace('/login'); return ''; }
  return { offline: 'No connection. Check your internet and try again.', not_configured: 'This isn’t connected yet. Nothing was sent.', oura_not_configured: 'Oura isn’t connected to today yet. Nothing was sent.', oura_failed: 'Oura didn’t connect. Try again, and leave the box for your daily data ticked.', too_many: 'That’s the most you can have. Remove one first.', bad_name: 'Write a name, up to 60 letters.', not_found: 'This has changed since you opened it. Reload the page.', invite_gone: 'This link doesn’t work anymore.', feature_off: 'This is switched off for now.', measure_off: 'One of these numbers isn’t switched on for you.', last_number: 'Keep at least one number.' }[error.code]
    ?? 'That didn’t work. Please try again.';
}
