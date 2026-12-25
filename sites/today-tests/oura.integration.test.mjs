import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../today/rules.mjs';
import { canRun, startWorld } from './world.mjs';

const today = new Date().toISOString().slice(0, 10);
const person = (id, name) => ({ sub: `g-${id}`, email: `${id}@example.com`, name });
/* `n` nights ending today: HRV 40, 41, … so a mix-up of days would show. */
const nights = (n) => {
  const days = Array.from({ length: n }, (_, i) => addDays(today, i - n + 1));
  return {
    sleep: days.map((day, i) => ({ day, type: 'long_sleep', average_hrv: 40 + i, lowest_heart_rate: 55, total_sleep_duration: 7.5 * 3600, bedtime_start: `${addDays(day, -1)}T23:30:00.000+02:00`, bedtime_end: `${day}T07:15:00.000+02:00` })),
    daily_sleep: days.map((day) => ({ day, score: 80 })), daily_readiness: days.map((day) => ({ day, score: 75 })),
  };
};

describe.skipIf(!canRun)('Oura on the server (real database)', () => {
  let world, owner, dana, ron, pat, link;
  const join = async (from, kind, name, who) => {
    const browser = world.browser(who), { data: made } = await from.post('/api/invites', { action: 'create', kind, name });
    await browser.signIn(world.tokenIn(made.link));
    const { data } = await browser.get('/api/invites?action=mine');
    await browser.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement?.version });
    return browser;
  };
  const connect = async (browser, code = world.oura.approve()) => {
    const { data } = await browser.post('/api/oura', { action: 'connect' });
    return browser.post('/api/oura', { action: 'finish', code, state: new URL(data.url).searchParams.get('state') });
  };
  const open = (browser, id = link) => browser.get(`/api/patients?action=open&id=${id}`);
  const again = () => world.sql`update oura_connections set tried_at = null`; // as if 15 minutes went by
  const linkId = async (browser) => (await browser.get('/api/patients')).data.patients.find((p) => !p.stopped)?.id;

  beforeAll(async () => {
    world = await startWorld('oura');
    owner = world.browser(person('owner', 'Olive Owner'));
    await owner.signIn();
    dana = await join(owner, 'therapist', 'Dana', person('dana', 'Dana'));
    ron = await join(owner, 'therapist', 'Ron', person('ron', 'Ron'));
  }, 30000);
  beforeEach(async () => {
    await world.sql`delete from users where not is_admin and not is_therapist`;
    Object.assign(world.oura, { down: false, delay: 0, refreshes: 0, asked: [], scope: 'extapi:daily', data: nights(60) });
    pat = await join(dana, 'patient', 'Pat', person('pat', 'Pat'));
    link = await linkId(dana);
  });
  afterAll(() => world?.stop());

  it('connects, and brings in the nights the agreement names', async () => {
    expect((await open(dana)).data).toMatchObject({ name: 'Pat', oura: { state: 'none' }, nights: [] });
    expect((await connect(pat)).status).toBe(200);
    expect((await pat.get('/api/me')).data.oura).toEqual({ state: 'connected', lastNight: today });
    const { data } = await open(dana);
    expect(data.nights).toHaveLength(60);
    expect(data.nights.at(-1)).toEqual({ day: today, hrv: 99, lowestHeartRate: 55, sleepHours: 7.5, sleepScore: 80, readinessScore: 75, bedTime: -30, wakeTime: 435 });
    expect((await dana.get('/api/patients')).data.patients[0].oura).toEqual({ state: 'connected', lastNight: today });
  });

  it('asks Oura only for nightly data, and sends the person to the address Oura knows', async () => {
    const { data } = await pat.post('/api/oura', { action: 'connect' }), query = new URL(data.url).searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ response_type: 'code', scope: 'daily', redirect_uri: `${world.site.url}/onboarding` });
  });

  it('refuses a connection that someone else started, twice, or without the nightly data', async () => {
    const mine = await pat.post('/api/oura', { action: 'connect' }), state = new URL(mine.data.url).searchParams.get('state');
    dana.jar.set('__Host-today-oura', pat.jar.get('__Host-today-oura')); // even with the patient's own cookie
    expect((await dana.post('/api/oura', { action: 'finish', code: world.oura.approve(), state })).status).toBe(400);
    expect((await ron.post('/api/oura', { action: 'finish', code: world.oura.approve(), state })).status).toBe(400);
    expect((await pat.post('/api/oura', { action: 'finish', code: world.oura.approve(), state: 'x' })).status).toBe(400);
    expect((await pat.post('/api/oura', { action: 'finish', code: world.oura.approve(), state })).status).toBe(400); // one try each
    expect((await connect(pat, 'made-up')).status).toBe(400);
    world.oura.scope = 'extapi:email';
    expect((await connect(pat)).status).toBe(400);
    expect(await world.sql`select 1 from oura_connections`).toHaveLength(0);
  });

  it('shows nights to the patient’s own therapist and to nobody else', async () => {
    await connect(pat);
    for (const action of ['open', 'refresh']) {
      const ask = (browser) => (action === 'open' ? open(browser) : browser.post('/api/patients', { action, id: link }));
      expect((await ask(dana)).status).toBe(200);
      expect((await ask(ron)).status).toBe(404); // another therapist
      expect((await ask(owner)).status).toBe(403); // the admin
      expect((await ask(pat)).status).toBe(403); // a patient has no list of patients
      expect((await ask(world.browser(person('x', 'X')))).status).toBe(401);
    }
    for (const id of ['', 'x', '00000000-0000-0000-0000-000000000000', "' or 1=1"]) expect((await open(dana, encodeURIComponent(id))).status).toBe(404);
    expect((await world.sql`select count(*)::int as n from audit_log where action = 'opened_patient' and subject_id = ${link}`)[0].n).toBe(1);
  });

  it('cuts access the moment the patient stops, even during a refresh, and stops collecting', async () => {
    await connect(pat);
    await again();
    world.oura.delay = 150;
    const during = dana.post('/api/patients', { action: 'refresh', id: link });
    await new Promise((done) => setTimeout(done, 60));
    expect((await pat.post('/api/patients', { action: 'stop', id: link })).status).toBe(200);
    expect((await during).status).toBe(404);
    expect((await open(dana)).status).toBe(404);
    expect((await dana.get('/api/patients')).data.patients).toEqual([{ id: link, name: 'Pat', stopped: true }]);
    world.oura.asked = [];
    await again();
    expect((await pat.post('/api/oura', { action: 'refresh' })).data).toEqual({ changed: false });
    expect(world.oura.asked).toEqual([]);
  });

  it('neither keeps nor shows bed times under an agreement that didn’t name them, until they agree again', async () => {
    await world.sql`update care_links set agreement = '2026-12-25' where id = ${link}`;
    await connect(pat);
    const before = (await open(dana)).data;
    expect(before.bedTimes).toBe(false);
    expect(before.nights.at(-1)).toEqual({ day: today, hrv: 99, lowestHeartRate: 55, sleepHours: 7.5, sleepScore: 80, readinessScore: 75 });
    expect(await world.sql`select 1 from nights where bed_time is not null or wake_time is not null`).toHaveLength(0);

    const agree = async (therapist) => {
      const { data: made } = await therapist.post('/api/invites', { action: 'create', kind: 'patient', name: 'Pat' });
      await pat.post('/api/invites', { action: 'take', token: world.tokenIn(made.link) });
      const { data } = await pat.get('/api/invites?action=mine');
      expect(data.agreement.sees.join(' ')).toContain('went to bed');
      expect((await pat.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement.version })).status).toBe(200);
      await pat.post('/api/oura', { action: 'refresh' });
    };
    await agree(ron); // agreeing with one therapist changes nothing for the other
    expect((await open(ron, await linkId(ron))).data.nights[0]).toMatchObject({ bedTime: -30, wakeTime: 435 });
    expect((await open(dana)).data.nights[0]).not.toHaveProperty('bedTime');
    await agree(dana);
    const after = (await open(dana)).data; // the same link, and the nights already here are filled in
    expect(after.bedTimes).toBe(true);
    expect(after.nights).toHaveLength(60);
    expect(after.nights.every((night) => night.bedTime === -30 && night.wakeTime === 435)).toBe(true);
  });

  it('asks at most every 15 minutes, and later only for the last days', async () => {
    await connect(pat);
    expect(world.oura.asked.map((a) => a.start)).toEqual(Array(3).fill(addDays(today, -60)));
    world.oura.asked = [];
    await dana.post('/api/patients', { action: 'refresh', id: link });
    expect(world.oura.asked).toEqual([]);
    await world.sql`update oura_connections set tried_at = null, synced_at = now() - interval '5 days'`;
    await dana.post('/api/patients', { action: 'refresh', id: link });
    expect(world.oura.asked[0].start).toBe(addDays(today, -9));
  });

  it('renews an ending connection once, even when two visits arrive together', async () => {
    await connect(pat);
    await world.sql`update oura_connections set tried_at = null, expires_at = now() + interval '2 days'`;
    const { sync } = world.require('./_lib/oura.js'), [{ user_id: id }] = await world.sql`select user_id from oura_connections`;
    world.oura.delay = 120;
    const first = sync(world.sql, id);
    await new Promise((done) => setTimeout(done, 50)); // Oura has been asked and hasn't answered
    await Promise.all([first, again().then(() => sync(world.sql, id))]);
    expect(world.oura.refreshes).toBe(1);
    expect((await pat.get('/api/me')).data.oura.state).toBe('connected');
  });

  it('recovers when Oura drops the token early, and says so only when both are refused', async () => {
    await connect(pat);
    world.oura.access.clear();
    await again();
    expect((await pat.post('/api/oura', { action: 'refresh' })).data).toEqual({ changed: true });
    world.oura.access.clear(); world.oura.refresh.clear();
    await again();
    expect((await pat.post('/api/oura', { action: 'refresh' })).data).toEqual({ changed: false });
    expect((await pat.get('/api/me')).data.oura).toEqual({ state: 'again', lastNight: today });
    expect((await open(dana)).data).toMatchObject({ oura: { state: 'again' }, nights: { length: 60 } }); // what we have still shows
    expect((await connect(pat)).status).toBe(200);
    expect((await pat.get('/api/me')).data.oura.state).toBe('connected');
  });

  it('keeps using a token that still works when Oura refuses to renew it early', async () => {
    await connect(pat);
    world.oura.refresh.clear();
    await world.sql`update oura_connections set tried_at = null, expires_at = now() + interval '2 days'`;
    expect((await pat.post('/api/oura', { action: 'refresh' })).data).toEqual({ changed: true });
    expect((await pat.get('/api/me')).data.oura.state).toBe('connected');
  });

  it('survives Oura being down, without losing the connection', async () => {
    await connect(pat);
    world.oura.down = true;
    await world.sql`update oura_connections set tried_at = null, expires_at = now() + interval '1 day'`;
    expect((await dana.post('/api/patients', { action: 'refresh', id: link })).data.nights).toHaveLength(60);
    world.oura.down = false;
    await again();
    expect((await pat.post('/api/oura', { action: 'refresh' })).data).toEqual({ changed: true });
  });

  it('keeps the tokens encrypted, and forgets them on disconnect', async () => {
    await connect(pat);
    const stored = JSON.stringify(await world.sql`select * from oura_connections`);
    for (const token of [...world.oura.access, ...world.oura.refresh]) expect(stored).not.toContain(token);
    await pat.post('/api/oura', { action: 'disconnect' });
    expect(await world.sql`select 1 from oura_connections`).toHaveLength(0);
    expect((await pat.get('/api/me')).data.oura.state).toBe('none');
  });

  it('updates everyone once a day, only for the scheduler, and forgets people who never agreed', async () => {
    await connect(pat);
    await again();
    const visitor = world.browser(person('late', 'Late')), { data: made } = await dana.post('/api/invites', { action: 'create', kind: 'patient', name: 'Late' });
    await visitor.signIn(world.tokenIn(made.link));
    await world.sql`update users set created_at = now() - interval '40 days'`;
    await world.sql`update invites set expires_at = now() - interval '31 days' where used_at is null`;
    expect((await pat.get('/api/cron')).status).toBe(401);
    expect((await pat.request('/api/cron', { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
    const before = (await world.sql`select count(*)::int as n from users`)[0].n;
    expect((await pat.request('/api/cron', { headers: { authorization: 'Bearer cron-secret' } })).data).toEqual({ updated: 1 });
    expect((await world.sql`select count(*)::int as n from users`)[0].n).toBe(before - 1);
    expect((await pat.get('/api/me')).data.patient).toBe(true);
  });

  it('lets one person be admin, therapist and their own patient', async () => {
    const accept = async (kind) => {
      const { data: made } = await owner.post('/api/invites', { action: 'create', kind, name: 'Me' });
      expect((await owner.post('/api/invites', { action: 'take', token: world.tokenIn(made.link) })).status).toBe(200);
      const { data } = await owner.get('/api/invites?action=mine');
      return owner.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement?.version });
    };
    expect((await accept('therapist')).data).toEqual({ kind: 'therapist' });
    expect((await accept('patient')).data).toEqual({ kind: 'patient' });
    expect((await connect(owner)).status).toBe(200);
    expect((await owner.get('/api/me')).data).toMatchObject({ admin: true, therapist: true, patient: true, oura: { state: 'connected' }, sharing: [{ name: 'Olive Owner' }] });
    const mine = await linkId(owner);
    expect((await open(owner, mine)).data.nights).toHaveLength(60);
    expect((await open(owner)).status).toBe(404); // still not another therapist's patient
    expect((await owner.post('/api/patients', { action: 'stop', id: mine })).status).toBe(200);
    expect((await open(owner, mine)).status).toBe(404);
    await world.sql`update users set is_therapist = false where is_admin`;
  });

  it('writes why Google or Oura refused, in one word and nothing personal', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.GOOGLE_CLIENT_SECRET = 'wrong';
    expect((await world.browser(person('owner', 'Olive Owner')).signIn()).location).toBe('/login?failed');
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret';
    process.env.OURA_CLIENT_SECRET = 'wrong';
    expect((await connect(pat)).status).toBe(400);
    process.env.OURA_CLIENT_SECRET = 'oura-secret';
    expect((await connect(pat, 'made-up')).status).toBe(400);
    expect(log.mock.calls).toEqual([['today google refused', 401, 'invalid_client'], ['today oura refused', 401, 'invalid_client'], ['today oura refused', 400, 'invalid_grant']]);
    log.mockRestore();
  });

  it('says Oura isn’t set up while its secret is missing', async () => {
    process.env.OURA_CLIENT_SECRET = '';
    expect((await pat.post('/api/oura', { action: 'connect' })).data).toEqual({ error: 'oura_not_configured' });
    process.env.OURA_CLIENT_SECRET = 'oura-secret';
  });
});

describe('reading Oura’s answer', () => {
  it('takes the longest real night, leaves naps out, and reads past what is broken', async () => {
    const { createRequire } = await import('node:module');
    const { nightsFrom } = createRequire(import.meta.url)('../today/api/_lib/oura.js');
    const day = '2026-12-20', long = (hours, hrv) => ({ day, type: 'long_sleep', total_sleep_duration: hours * 3600, average_hrv: hrv, lowest_heart_rate: 50 });
    expect(nightsFrom({ sleep: [long(3, 30), long(6.256, 44), { ...long(9, 99), type: 'late_nap' }, null, { day: 5 }], dailySleep: [{ day, score: 81 }, { day: 'x', score: 1 }], dailyReadiness: [{ day: '2026-12-21', score: null }] }))
      .toEqual([{ day, hrv: 44, lowest_heart_rate: 50, sleep_hours: 6.26, sleep_score: 81, readiness_score: null, bed_time: null, wake_time: null }]);
  });
  it('reads bed times on the clock where the person slept, on either side of midnight', async () => {
    const { createRequire } = await import('node:module');
    const { nightsFrom } = createRequire(import.meta.url)('../today/api/_lib/oura.js');
    const times = (bedtime_start, bedtime_end) => { const [{ bed_time: bed, wake_time: wake }] = nightsFrom({ sleep: [{ day: '2026-12-20', type: 'long_sleep', total_sleep_duration: 25200, bedtime_start, bedtime_end }], dailySleep: [], dailyReadiness: [] }); return [bed, wake]; };
    expect(times('2026-12-19T23:30:00.000+02:00', '2026-12-20T07:05:30.000+02:00')).toEqual([-30, 425]);
    expect(times('2026-12-20T00:00:00-05:00', '2026-12-20T08:00:00-05:00')).toEqual([0, 480]);
    expect(times('2026-12-01T23:30:00+02:00', 'soon')).toEqual([null, null]);
  });
});
