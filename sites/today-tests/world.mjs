/* What the server tests share: a throwaway database, stand-ins for Google and Oura, and people with browsers.
   Runs only with TEST_DATABASE_URL on this machine, because it empties that database first. */
import { createRequire } from 'node:module';
import { startSite } from './site.mjs';

const require = createRequire(new URL('../today/api/', import.meta.url));
export const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
export const canRun = ['localhost', '127.0.0.1'].includes(databaseUrl && new URL(databaseUrl).hostname);

export async function startWorld() {
  const postgres = require('postgres'), db = require('./_lib/db.js');
  const admin = postgres(databaseUrl, { onnotice: () => {} });
  await admin.unsafe('drop schema public cascade; create schema public;');
  const site = await startSite();
  const before = { ...process.env }, realFetch = globalThis.fetch;
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl, SITE_URL: site.url, TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret', ADMIN_EMAIL: 'owner@example.com',
    OURA_CLIENT_SECRET: 'oura-secret', CRON_SECRET: 'cron-secret',
  });

  /* Google: code -> who signed in. Each code works once, and only with the verifier it was asked for with. */
  const google = { codes: new Map(), claims: {}, calls: 0 };
  const outside = { oura: null };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    if (url === 'https://oauth2.googleapis.com/token') {
      google.calls += 1;
      const form = init.body, asked = google.codes.get(form.get('code'));
      google.codes.delete(form.get('code'));
      const { createHash } = await import('node:crypto');
      if (!asked || form.get('client_secret') !== 'google-secret' || form.get('redirect_uri') !== `${site.url}/api/auth`
        || createHash('sha256').update(form.get('code_verifier')).digest('base64url') !== asked.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const claims = { iss: 'https://accounts.google.com', aud: 'google-id', exp: Date.now() / 1000 + 3600, nonce: asked.nonce, email_verified: true, ...asked.person, ...google.claims };
      return Response.json({ id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` });
    }
    if (url.includes('ouraring.com') && outside.oura) return outside.oura(new URL(url), init);
    if (!url.startsWith('http://localhost')) throw new Error(`unexpected request to ${new URL(url).host}`);
    return realFetch(input, init);
  };

  /* A person with their own browser: a cookie jar, and Google signing them in as `person`. */
  function browser(person) {
    const jar = new Map();
    async function request(path, init = {}) {
      const response = await realFetch(new URL(path, site.url), { redirect: 'manual', ...init, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...init.headers } });
      for (const line of response.headers.getSetCookie()) {
        const [pair, ...rest] = line.split('; '), at = pair.indexOf('=');
        if (rest.includes('Max-Age=0')) jar.delete(pair.slice(0, at)); else jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      const text = await response.text();
      return { status: response.status, headers: response.headers, location: response.headers.get('location'), data: text.startsWith('{') ? JSON.parse(text) : text };
    }
    const self = {
      jar, request,
      get: (path) => request(path),
      post: (path, body, headers = {}) => request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: site.url, ...headers } }),
      /* What Google does with the address we sent the person to. Returns the way back. */
      atGoogle(address, as = person) {
        const query = new URL(address).searchParams, code = `code-${Math.random()}`;
        google.codes.set(code, { person: as, nonce: query.get('nonce'), challenge: query.get('code_challenge') });
        return `/api/auth?${new URLSearchParams({ code, state: query.get('state') })}`;
      },
      async signIn(invite) {
        const { data } = await self.post('/api/auth', { action: 'google', invite });
        return self.get(self.atGoogle(data.url));
      },
    };
    return self;
  }
  const tokenIn = (link) => link.split('#')[1];

  return {
    site, sql: admin, google, outside, browser, tokenIn, require,
    async stop() { globalThis.fetch = realFetch; for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key]; Object.assign(process.env, before); await db.close(); await admin.end(); await site.close(); },
  };
}
