import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../today/rules.mjs';
import { canRun, startWorld } from './world.mjs';

const today = new Date().toISOString().slice(0, 10);
const person = (id, name) => ({ sub: `g-${id}`, email: `${id}@example.com`, name });
const RULE = { trigger: 'new_night', conditions: [{ measure: 'hrv', comparison: 'above', value: 60, nights: 1 }], recipients: ['patient'], channel: 'whatsapp', message: 'new_update' };
const SETTINGS = { on: true, quietFrom: 1320, quietTo: 420, maxPerDay: 2 };

describe.skipIf(!canRun)('the admin’s page (real database)', () => {
  let world, owner, dana, ron;
  const invite = async (from, kind, name) => world.tokenIn((await from.post('/api/invites', { action: 'create', kind, name })).data.link);
  const accept = async (browser) => {
    const { data } = await browser.get('/api/invites?action=mine');
    return browser.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement?.he.version });
  };
  const join = async (from, kind, name, id) => { const browser = world.browser(person(id, name)); await browser.signIn(await invite(from, kind, name)); await accept(browser); return browser; };
  const connect = async (browser, sleep) => {
    Object.assign(world.oura.data, { sleep });
    const { data } = await browser.post('/api/oura', { action: 'connect' });
    return browser.post('/api/oura', { action: 'finish', code: world.oura.approve(), state: new URL(data.url).searchParams.get('state') });
  };
  const night = (day) => ({ day, type: 'long_sleep', average_hrv: 40, lowest_heart_rate: 55, total_sleep_duration: 25000 });
  const manage = async () => (await owner.get('/api/manage')).data;
  const turn = (name, state, who = owner) => who.post('/api/manage', { action: 'feature', name, state });
  const cron = () => owner.request('/api/cron', { headers: { authorization: 'Bearer cron-secret' } });

  beforeAll(async () => {
    world = await startWorld('manage');
    owner = world.browser(person('owner', 'Olive Owner'));
    await owner.signIn();
    dana = await join(owner, 'therapist', 'Dana', 'dana');
    ron = await join(owner, 'therapist', 'Ron', 'ron');
  }, 30000);
  afterAll(() => world?.stop());

  it('counts another therapist’s patients by step, and says nothing else about them', async () => {
    await invite(dana, 'patient', 'Secret Invited');
    await world.browser(person('opened', 'Secret Opened')).signIn(await invite(dana, 'patient', 'Secret Opened'));
    await invite(dana, 'patient', 'Secret Late');
    const late = (await dana.get('/api/patients')).data.waiting.find((row) => row.name === 'Secret Late');
    await world.sql`update invites set expires_at = now() - interval '1 minute' where id = ${late.id}`;
    await join(dana, 'patient', 'Secret Joined', 'joined');
    await connect(await join(dana, 'patient', 'Secret Empty', 'empty'), []);
    await connect(await join(dana, 'patient', 'Secret Quiet', 'quiet'), [night(addDays(today, -10))]);
    await connect(await join(dana, 'patient', 'Secret Nights', 'nights'), [night(today)]);
    const broken = await join(dana, 'patient', 'Secret Broken', 'broken');
    await connect(broken, [night(today)]);
    await world.sql`update oura_connections set broken_at = now() where user_id = (select user_id from oura_connections order by connected_at desc limit 1)`;

    const data = await manage(), row = data.therapists.find((t) => t.name === 'Dana');
    expect(row.patients).toEqual({ invited: 1, opened: 1, expired: 1, joined: 1, connected: 1, quiet: 1, nights: 1, again: 1 });
    expect(data.therapists.find((t) => t.name === 'Ron').patients).toEqual({});
    expect(JSON.stringify(data)).not.toContain('Secret');
    expect((await dana.get('/api/patients')).data.waiting.map(({ name, opened }) => [name, opened])).toEqual([['Secret Invited', false], ['Secret Opened', true], ['Secret Late', false]]);
  });

  it('is for the admin only', async () => {
    for (const who of [dana, world.browser(person('x', 'X'))]) {
      expect([401, 403]).toContain((await who.get('/api/manage')).status);
      expect([401, 403]).toContain((await turn('message_rules', 'off', who)).status);
      expect([401, 403]).toContain((await who.post('/api/manage', { action: 'remove', id: (await manage()).therapists[0].id })).status);
    }
  });

  it('switches a part for nobody, the admin or everyone, on the server', async () => {
    const works = async (who) => [(await who.get('/api/rules')).status, (await who.get('/api/settings')).status, (await who.get('/api/me')).data.features.includes('message_rules')];
    expect((await manage()).features).toEqual({ message_rules: 'everyone', other_devices: 'everyone' });
    expect(await works(dana)).toEqual([200, 200, true]);
    const { id } = (await dana.post('/api/rules', { action: 'save', rule: RULE })).data;

    expect((await turn('message_rules', 'admin')).status).toBe(200);
    expect(await works(dana)).toEqual([403, 403, false]);
    expect(await works(owner)).toEqual([200, 200, true]);
    expect((await turn('message_rules', 'off')).status).toBe(200);
    expect(await works(owner)).toEqual([403, 403, false]);
    expect((await owner.post('/api/settings', { action: 'save', settings: SETTINGS })).status).toBe(403);
    for (const body of [{ action: 'save', rule: RULE }, { action: 'remove', id }]) expect((await dana.post('/api/rules', body)).status).toBe(403);

    await turn('message_rules', 'everyone');
    expect((await dana.get('/api/rules')).data.rules).toEqual([{ id, rule: RULE }]); // off deleted nothing
    for (const [name, state] of [['message_rules', 'on'], ['constructor', 'off'], [undefined, 'off']]) expect((await turn(name, state)).status).toBe(400);
  });

  it('takes requests for other devices only from people who can see them', async () => {
    const ask = (who) => who.post('/api/request', { action: 'request', service: 'garmin' });
    expect((await ask(world.browser(person('x', 'X')))).status).toBe(401);
    await turn('other_devices', 'off');
    expect((await ask(ron)).data).toEqual({ error: 'feature_off' });
    await turn('other_devices', 'everyone');
    expect((await ask(ron)).data).toEqual({ error: 'not_configured' }); // past the switch: only the mail settings are missing here
  });

  it('removes a therapist: access and open links end, and patients keep their own nights', async () => {
    const pat = await join(ron, 'patient', 'Pat', 'pat'), open = await invite(ron, 'patient', 'Later');
    await connect(pat, [night(today)]);
    await connect(ron, [night(today)]);
    const link = (await ron.get('/api/patients')).data.patients[0].id, { id } = (await manage()).therapists.find((t) => t.name === 'Ron');
    expect((await owner.post('/api/manage', { action: 'remove', id })).status).toBe(200);
    expect((await ron.get(`/api/patients?action=open&id=${link}`)).status).toBe(403);
    expect((await pat.post('/api/invites', { action: 'look', token: open })).status).toBe(404);
    expect((await pat.get('/api/me')).data).toMatchObject({ patient: true, sharing: [] });
    expect((await manage()).therapists.map((t) => t.name)).toEqual(['Dana']);
    expect((await owner.post('/api/manage', { action: 'remove', id })).status).toBe(404);

    // the daily clean-up must not take the removed therapist, and with them their patients' agreements
    await world.sql`update users set created_at = now() - interval '60 days'`;
    expect((await cron()).status).toBe(200);
    for (const who of [ron, pat]) expect((await who.get('/api/oura')).data.nights).toHaveLength(1);
    expect((await pat.get('/api/me')).data.patient).toBe(true);
  });

  it('never removes the admin', async () => {
    const [{ id }] = await world.sql`update users set is_therapist = true where is_admin returning id`;
    expect((await owner.post('/api/manage', { action: 'remove', id })).status).toBe(404);
  });
});
