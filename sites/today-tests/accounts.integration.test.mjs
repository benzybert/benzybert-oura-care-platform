import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canRun, startWorld } from './world.mjs';

const OWNER = { sub: 'g-owner', email: 'Owner@example.com', name: 'Olive Owner' };
const DANA = { sub: 'g-dana', email: 'dana@example.com', name: 'Dana Therapist' };
const RON = { sub: 'g-ron', email: 'ron@example.com', name: 'Ron Therapist' };
const PAT = { sub: 'g-pat', email: 'pat@example.com', name: 'Pat Patient' };
const QUINN = { sub: 'g-quinn', email: 'quinn@example.com', name: 'Quinn Patient' };
const RULE = { trigger: 'new_night', conditions: [{ measure: 'hrv', comparison: 'above', value: 60, nights: 1 }], recipients: ['patient', 'therapist'], channel: 'whatsapp', message: 'new_update' };

describe.skipIf(!canRun)('accounts, invites and agreement (real database)', () => {
  let world, owner, dana, ron, pat;
  const invite = async (from, kind, name) => world.tokenIn((await from.post('/api/invites', { action: 'create', kind, name })).data.link);
  const join = async (from, kind, name, person) => {
    const who = world.browser(person);
    await who.signIn(await invite(from, kind, name));
    const { data } = await who.get('/api/invites?action=mine');
    expect((await who.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement?.he.version })).status).toBe(200);
    return who;
  };

  beforeAll(async () => {
    world = await startWorld('accounts');
    owner = world.browser(OWNER);
    expect((await owner.signIn()).location).toBe('/home');
    dana = await join(owner, 'therapist', 'Dana', DANA);
    ron = await join(owner, 'therapist', 'Ron', RON);
    pat = await join(dana, 'patient', 'Pat from Tuesday', PAT);
  }, 30000);
  afterAll(() => world?.stop());

  it('makes the owner the admin, and nobody else', async () => {
    expect((await owner.get('/api/me')).data).toMatchObject({ signedIn: true, admin: true, therapist: true, patient: false }); // works here too
    expect((await dana.get('/api/me')).data).toMatchObject({ admin: false, therapist: true });
    expect((await pat.get('/api/me')).data).toMatchObject({ admin: false, therapist: false, patient: true, sharing: [{ name: 'Dana Therapist' }] });
    const imposter = world.browser({ ...OWNER, sub: 'g-other', email_verified: false });
    expect((await imposter.signIn()).location).toBe('/login?failed');
  });

  it('keeps nothing about someone without an invite', async () => {
    const [{ count: before }] = await world.sql`select count(*)::int as count from users`;
    const stranger = world.browser({ sub: 'g-x', email: 'x@example.com', name: 'X' });
    expect((await stranger.signIn()).location).toBe('/login?noinvite');
    expect((await stranger.signIn('not-a-real-invite')).location).toBe('/invite?gone');
    expect((await stranger.get('/api/me')).data).toEqual({ configured: true, signedIn: false });
    expect((await world.sql`select count(*)::int as count from users`)[0].count).toBe(before);
  });

  it('recognises a person by the Google account, not by the email', async () => {
    const again = world.browser({ ...PAT, email: 'new-address@example.com' });
    expect((await again.signIn()).location).toBe('/home');
    expect((await again.get('/api/me')).data).toMatchObject({ patient: true, email: 'new-address@example.com' });
    const sameEmail = world.browser({ sub: 'g-someone-else', email: 'pat@example.com', name: 'Pat Two' });
    expect((await sameEmail.signIn()).location).toBe('/login?noinvite');
  });

  it('refuses a forged, repeated or altered sign-in', async () => {
    const victim = world.browser(PAT), attacker = world.browser(QUINN);
    const start = await attacker.post('/api/auth', { action: 'google' }), wayBack = attacker.atGoogle(start.data.url);
    expect((await victim.get(wayBack)).location).toBe('/login?failed'); // another browser's sign-in
    await victim.post('/api/auth', { action: 'google' }); // now with a sign-in of their own under way
    const asked = world.google.calls;
    expect((await victim.get(wayBack)).location).toBe('/login?failed');
    expect(world.google.calls).toBe(asked); // refused before Google was asked
    const own = await victim.post('/api/auth', { action: 'google' }), back = victim.atGoogle(own.data.url);
    const login = victim.jar.get('__Host-today-login');
    expect((await victim.get(back)).location).toBe('/home');
    expect((await victim.get(back)).location).toBe('/login?failed'); // the same address again
    victim.jar.set('__Host-today-login', login);
    expect((await victim.get(back)).location).toBe('/login?failed'); // even with the old cookie: the code is spent
    for (const wrong of [{ aud: 'another-app' }, { iss: 'https://evil.example' }, { nonce: 'x' }, { exp: 1 }, { email_verified: false }]) {
      world.google.claims = wrong;
      expect((await world.browser(PAT).signIn()).location).toBe('/login?failed');
    }
    world.google.claims = {};
  });

  it('keeps the session out of reach: a hidden, secure cookie, and only its hash in the database', async () => {
    const who = world.browser(PAT), response = await who.signIn(), line = response.headers.getSetCookie().find((c) => c.startsWith('__Host-today='));
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(line).toContain(part);
    const token = who.jar.get('__Host-today');
    expect(await world.sql`select 1 from sessions where token_hash = ${token}`).toHaveLength(0);
    await who.post('/api/auth', { action: 'logout' });
    who.jar.set('__Host-today', token);
    expect((await who.get('/api/me')).data.signedIn).toBe(false);
  });

  it('ends a session when its time is up, and renews one in use', async () => {
    const who = world.browser(PAT);
    await who.signIn();
    const { hashToken } = world.require('./_lib/crypto.js'), hash = hashToken(who.jar.get('__Host-today'));
    await world.sql`update sessions set expires_at = now() + interval '2 days' where token_hash = ${hash}`;
    expect((await who.get('/api/me')).data.signedIn).toBe(true);
    expect((await world.sql`select expires_at > now() + interval '29 days' as renewed from sessions where token_hash = ${hash}`)[0].renewed).toBe(true);
    await world.sql`update sessions set expires_at = now() - interval '1 second' where token_hash = ${hash}`;
    expect((await who.get('/api/me')).data.signedIn).toBe(false);
  });

  it('takes changes only from our own pages', async () => {
    const body = { action: 'create', kind: 'patient', name: 'Z' };
    expect((await dana.post('/api/invites', body, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await dana.request('/api/invites', { method: 'POST', body: JSON.stringify(body) })).status).toBe(403);
    expect((await dana.post('/api/invites', body, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await dana.request('/api/invites', { method: 'DELETE' })).status).toBe(405);
    expect((await dana.post('/api/invites', { action: 'constructor' })).status).toBe(400);
  });

  it('shows the invited person who sent it and what they agree to, and never the typed name', async () => {
    const token = await invite(dana, 'patient', 'The anxious one'), nobody = world.browser(QUINN);
    const { data } = await nobody.post('/api/invites', { action: 'look', token });
    expect(data).toMatchObject({ kind: 'patient', from: 'Dana Therapist' });
    const { he, en } = data.agreement; // the same promises in both languages, and each saved under its own version
    expect(he.sees).toHaveLength(en.sees.length);
    expect(he.limits).toHaveLength(en.limits.length);
    expect(he.version).not.toBe(en.version);
    expect(JSON.stringify(data)).not.toContain('anxious');
    expect(await world.sql`select 1 from invites where token_hash = ${token}`).toHaveLength(0);
  });

  it('doesn’t let anyone use a link they made, and keeps it working for the other person', async () => {
    const made = (await dana.post('/api/invites', { action: 'create', kind: 'patient', name: 'Mum' })).data, token = world.tokenIn(made.link);
    expect(made).toMatchObject({ kind: 'patient', from: 'Dana Therapist' });
    expect(await dana.post('/api/invites', { action: 'take', token })).toMatchObject({ status: 409, data: { error: 'own_invite' } });
    await dana.signIn(token); // and not by signing in from it
    expect((await dana.get('/api/invites?action=mine')).status).toBe(404);
    expect((await dana.get('/api/patients')).data.waiting.find((w) => w.id === made.id)).toMatchObject({ opened: false });
    // one that was tied to them before this rule
    await world.sql`update invites set claimed_by = invited_by where id = ${made.id}`;
    const { he, en } = (await dana.post('/api/invites', { action: 'look', token })).data.agreement;
    expect(await dana.post('/api/invites', { action: 'accept', id: made.id, agreement: he.version })).toMatchObject({ status: 409, data: { error: 'own_invite' } });

    const mum = world.browser({ sub: 'g-mum', email: 'mum@example.com', name: 'Mum' });
    expect((await mum.signIn(token)).location).toBe('/invite');
    expect((await mum.post('/api/invites', { action: 'accept', id: made.id, agreement: en.version })).status).toBe(200); // either language
    const { id } = (await dana.get('/api/patients')).data.patients.find((p) => p.name === 'Mum');
    expect((await world.sql`select agreement from care_links where id = ${id}`)[0].agreement).toBe(en.version);
    expect((await mum.post('/api/patients', { action: 'stop', id })).status).toBe(200);
    await world.sql`delete from care_links where id = ${id}`;
  });

  it('lets an invite work once, and not after it expires, is cancelled or is replaced', async () => {
    const token = await invite(dana, 'patient', 'Quinn'), quinn = world.browser(QUINN);
    expect((await quinn.signIn(token)).location).toBe('/invite');
    const { data } = await quinn.get('/api/invites?action=mine');
    expect((await quinn.post('/api/invites', { action: 'accept', id: data.id, agreement: 'an older text' })).status).toBe(409);
    expect((await dana.get('/api/patients')).data.patients.map((p) => p.name)).toEqual(['Pat from Tuesday']); // signing in is not agreeing
    expect((await ron.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement.he.version })).status).toBe(404);
    const twice = await Promise.all([1, 2].map(() => quinn.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement.he.version })));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 404]);
    expect((await quinn.post('/api/invites', { action: 'look', token })).status).toBe(404);

    const old = await invite(dana, 'patient', 'Late');
    const { waiting } = (await dana.get('/api/patients')).data, late = waiting.find((w) => w.name === 'Late');
    await world.sql`update invites set expires_at = now() - interval '1 minute' where id = ${late.id}`;
    expect((await quinn.post('/api/invites', { action: 'look', token: old })).status).toBe(404);
    expect((await ron.post('/api/invites', { action: 'renew', id: late.id })).status).toBe(404); // not Ron's
    const fresh = world.tokenIn((await dana.post('/api/invites', { action: 'renew', id: late.id })).data.link);
    expect((await quinn.post('/api/invites', { action: 'look', token: old })).status).toBe(404);
    expect((await quinn.post('/api/invites', { action: 'look', token: fresh })).status).toBe(200);
    expect((await ron.post('/api/invites', { action: 'cancel', id: late.id })).status).toBe(404);
    expect((await dana.post('/api/invites', { action: 'cancel', id: late.id })).status).toBe(200);
    expect((await quinn.post('/api/invites', { action: 'look', token: fresh })).status).toBe(404);
  });

  it('keeps each role to its own doors', async () => {
    const nobody = world.browser(QUINN);
    const doors = ['/api/patients', '/api/rules', '/api/settings', '/api/manage', '/api/invites?action=mine'];
    for (const door of doors) expect((await nobody.get(door)).status, door).toBe(401);
    for (const door of doors.slice(0, 4)) expect((await pat.get(door)).status, door).toBe(403);
    expect((await dana.get('/api/manage')).status).toBe(403);
    expect((await dana.post('/api/invites', { action: 'create', kind: 'therapist', name: 'Friend' })).status).toBe(403);
    expect((await pat.post('/api/invites', { action: 'create', kind: 'patient', name: 'P' })).status).toBe(403);
    expect((await dana.post('/api/settings', { action: 'save', settings: { on: true, quietFrom: 0, quietTo: 0, maxPerDay: 5 } })).status).toBe(403);
  });

  it('gives a therapist their own patients only, and only the patient can stop', async () => {
    expect((await ron.get('/api/patients')).data.patients).toEqual([]);
    const { patients } = (await dana.get('/api/patients')).data, link = patients.find((p) => p.name === 'Pat from Tuesday');
    expect((await ron.post('/api/patients', { action: 'stop', id: link.id })).status).toBe(404);
    for (const other of [owner, dana]) expect((await other.post('/api/patients', { action: 'stop', id: link.id })).status).toBe(404);
    expect((await pat.post('/api/patients', { action: 'stop', id: link.id })).status).toBe(200);
    expect((await dana.get('/api/patients')).data.patients.find((p) => p.id === link.id)).toMatchObject({ stopped: true });
    expect((await pat.get('/api/me')).data.sharing).toEqual([]);

    const again = await invite(dana, 'patient', 'Pat again');
    expect((await pat.post('/api/invites', { action: 'take', token: again })).status).toBe(200); // already signed in
    const { data } = await pat.get('/api/invites?action=mine');
    await pat.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement.he.version });
    expect((await dana.get('/api/patients')).data.patients.filter((p) => p.name.startsWith('Pat'))).toMatchObject([{ name: 'Pat again', stopped: false }]);
    expect(await world.sql`select agreement, stopped_at from care_links where patient_id = (select patient_id from care_links where id = ${link.id})`).toHaveLength(2); // history stays
  });

  it('saves the settings, off until the admin turns Messages on', async () => {
    expect((await dana.get('/api/settings')).data.settings.on).toBe(false);
    const settings = { on: true, quietFrom: 1320, quietTo: 420, maxPerDay: 2 };
    expect((await owner.post('/api/settings', { action: 'save', settings: { ...settings, extra: 'x' } })).status).toBe(200);
    expect((await dana.get('/api/settings')).data.settings).toEqual(settings);
    for (const broken of [undefined, {}, { ...settings, maxPerDay: 99 }, { ...settings, quietFrom: null }]) expect((await owner.post('/api/settings', { action: 'save', settings: broken })).status).toBe(400);
    expect((await dana.get('/api/settings')).data.settings).toEqual(settings);
  });

  it('saves a therapist’s own rules, and refuses a broken one', async () => {
    const { data } = await dana.post('/api/rules', { action: 'save', rule: { ...RULE, extra: 'x' } });
    expect((await dana.get('/api/rules')).data.rules).toEqual([{ id: data.id, rule: RULE }]);
    expect((await ron.get('/api/rules')).data.rules).toEqual([]);
    expect((await ron.post('/api/rules', { action: 'save', id: data.id, rule: RULE })).status).toBe(404);
    expect((await ron.post('/api/rules', { action: 'remove', id: data.id })).status).toBe(404);
    expect((await dana.post('/api/rules', { action: 'save', rule: { ...RULE, recipients: [] } })).status).toBe(400);
    const changed = { ...RULE, conditions: [{ measure: 'sleepHours', comparison: 'below_usual', value: null, nights: 2 }] };
    expect((await dana.post('/api/rules', { action: 'save', id: data.id, rule: changed })).status).toBe(200);
    expect((await dana.get('/api/rules')).data.rules).toEqual([{ id: data.id, rule: changed }]);
    expect((await dana.post('/api/rules', { action: 'remove', id: data.id })).status).toBe(200);
    expect((await dana.get('/api/rules')).data.rules).toEqual([]);
  });

  it('writes names and addresses encrypted, and none of them in the audit log', async () => {
    const everything = JSON.stringify([await world.sql`select * from users`, await world.sql`select * from invites`, await world.sql`select * from care_links`, await world.sql`select * from audit_log`]);
    for (const text of ['Dana', 'dana@example.com', 'Pat', 'Tuesday', 'g-pat']) expect(everything).not.toContain(text);
    const actions = (await world.sql`select distinct action from audit_log`).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['signed_in', 'invited_patient', 'agreed_to_share', 'stopped_sharing', 'therapist_joined', 'changed_message_settings']));
  });

  it('gives the admin their own patients, never another therapist’s', async () => {
    expect((await owner.get('/api/patients')).data.patients).toEqual([]);
    const link = (await dana.get('/api/patients')).data.patients.find((p) => !p.stopped);
    expect((await dana.get(`/api/patients?action=open&id=${link.id}`)).status).toBe(200);
    expect((await owner.get(`/api/patients?action=open&id=${link.id}`)).status).toBe(404);
    expect((await owner.post('/api/patients', { action: 'refresh', id: link.id })).status).toBe(404);
  });

  it('is a preview until it is set up', async () => {
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_SECRET = '';
    expect((await dana.get('/api/me')).data).toEqual({ configured: false, signedIn: false });
    expect((await dana.post('/api/auth', { action: 'google' })).status).toBe(503);
    expect((await dana.get('/api/patients')).status).toBe(503);
    process.env.GOOGLE_CLIENT_SECRET = secret;
  });
});

describe('the database address', () => {
  it('checks the certificate, and drops what the library can’t read', async () => {
    const { createRequire } = await import('node:module');
    const { options } = createRequire(import.meta.url)('../today/api/_lib/db.js');
    expect(options('postgresql://u:p%40ss@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require'))
      .toMatchObject({ host: 'ep-x-pooler.eu-central-1.aws.neon.tech', port: 5432, database: 'neondb', username: 'u', password: 'p@ss', ssl: 'verify-full', prepare: false });
    expect(options('postgres://u@localhost:5599/t').ssl).toBe(false);
  });
});
