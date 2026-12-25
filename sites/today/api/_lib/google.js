// Sign in with Google: OpenID Connect, code flow with PKCE, state and nonce. No library.
const { createHash } = require('node:crypto');
const config = require('./config');
const { randomToken, same } = require('./crypto');
const refused = require('./refused');

const redirectUri = () => config.siteUrl() + '/api/auth'; // must be listed in the Google client, exactly

function begin() {
  const secrets = { state: randomToken(), nonce: randomToken(), verifier: randomToken() };
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: config.googleId(), redirect_uri: redirectUri(), response_type: 'code', scope: 'openid email profile',
    state: secrets.state, nonce: secrets.nonce, prompt: 'select_account',
    code_challenge: createHash('sha256').update(secrets.verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return { url, secrets };
}

/* Who signed in, or null. The id token comes straight from Google over TLS in answer to our own secret, which
   the standard accepts in place of checking its signature. Everything in it is still checked. */
async function finish(code, secrets) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: config.googleId(), client_secret: config.googleSecret(), code_verifier: secrets.verifier }),
  });
  if (!response.ok) { await refused('google', response); return null; }
  let claims;
  try { claims = JSON.parse(Buffer.from((await response.json()).id_token.split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
  const ok = ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) && claims.aud === config.googleId()
    && claims.exp * 1000 > Date.now() && typeof claims.nonce === 'string' && same(claims.nonce, secrets.nonce)
    && typeof claims.sub === 'string' && claims.sub && typeof claims.email === 'string' && claims.email_verified === true;
  return ok ? { id: claims.sub, email: claims.email.toLowerCase(), name: String(claims.name || claims.email).slice(0, 120) } : null;
}

module.exports = { begin, finish };
