import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEASURE_IDS, TYPES } from '../today/businesses.mjs';
import { canRun, startWorld } from './world.mjs';

const today = new Date().toISOString().slice(0, 10);
const person = (id, name) => ({ sub: `g-${id}`, email: `${id}@example.com`, name });
const rule = (measure) => ({ trigger: 'new_night', conditions: [{ measure, comparison: 'above', value: 60, nights: 1 }], recipients: ['patient'], channel: 'whatsapp', message: 'new_update' });

describe.skipIf(!canRun)('what each business gets (real database)', () => {
  let world, owner, dana, pat, clinic;
  const act = (body, who = owner) => who.post('/api/manage', body);
  const give = (part, on, id = clinic) => act({ action: 'give', id, part, on });
  const invite = async (from, kind, name, business) => world.tokenIn((await from.post('/api/invites', { action: 'create', kind, name, business })).data.link);
  const accept = async (browser) => {
    const { data } = await browser.get('/api/invites?action=mine');
    return browser.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement?.he.version });
  };
  const join = async (from, kind, name, id, business) => { const browser = world.browser(person(id, name)); await browser.signIn(await invite(from, kind, name, business)); expect((await accept(browser)).status).toBe(200); return browser; };
  const connect = async (browser) => {
    const { data } = await browser.post('/api/oura', { action: 'connect' });
    await browser.post('/api/oura', { action: 'finish', code: world.oura.approve(), state: new URL(data.url).searchParams.get('state') });
  };
  const manage = async () => (await owner.get('/api/manage')).data;
  const business = async (id = clinic) => (await manage()).businesses.find((row) => row.id === id);
  const seen = async (who, name) => {
    const { id } = (await who.get('/api/patients')).data.patients.find((row) => row.name === name);
    const opened = (await who.get(`/api/patients?action=open&id=${id}`)).data, refreshed = (await who.post('/api/patients', { action: 'refresh', id })).data;
    expect(refreshed).toEqual(opened);
    return opened;
  };

  beforeAll(async () => {
    world = await startWorld('businesses');
    Object.assign(world.oura.data, {
      sleep: [{ day: today, type: 'long_sleep', average_hrv: 41, lowest_heart_rate: 55, total_sleep_duration: 25200 }],
      daily_sleep: [{ day: today, score: 81 }], daily_readiness: [{ day: today, score: 77 }],
    });
    owner = world.browser(person('owner', 'Olive Owner'));
    await owner.signIn();
    clinic = (await act({ action: 'business', name: '  Night   House ', type: 'sleep' })).data.id;
    dana = await join(owner, 'therapist', 'Dana', 'dana', clinic);
    pat = await join(dana, 'patient', 'Pat', 'pat');
    await connect(pat);
  }, 30000);
  afterAll(() => world?.stop());

  it('starts from its kind, and is the admin’s alone', async () => {
    expect(await business()).toEqual({ id: clinic, name: 'Night House', type: 'sleep', gets: MEASURE_IDS.filter((id) => TYPES.sleep.gets.includes(id)), sharing: 1, agreed: { hrv: 0, lowestHeartRate: 1, sleepHours: 1, sleepScore: 1, readinessScore: 0 } });
    expect((await manage()).therapists).toMatchObject([{ name: 'Dana', business: clinic, patients: { nights: 1 } }]);
    for (const body of [{ action: 'business', name: 'X', type: 'sleep' }, { action: 'give', id: clinic, part: 'hrv', on: true }]) expect((await act(body, dana)).status).toBe(403);
    for (const body of [{ name: '', type: 'sleep' }, { name: 'X', type: 'constructor' }, { name: 'X' }]) expect((await act({ action: 'business', ...body })).status).toBe(400);
  });

  it('sends the therapist only the numbers that are ticked', async () => {
    const view = await seen(dana, 'Pat');
    expect(view.measures).toEqual(['lowestHeartRate', 'sleepHours', 'sleepScore']);
    expect(view.nights).toEqual([{ day: today, lowestHeartRate: 55, sleepHours: 7, sleepScore: 81 }]);
    await give('sleepScore', false);
    expect((await seen(dana, 'Pat')).nights).toEqual([{ day: today, lowestHeartRate: 55, sleepHours: 7 }]);
    await give('sleepScore', true);
    expect((await pat.get('/api/oura')).data.nights[0]).toEqual({ day: today, hrv: 41, lowestHeartRate: 55, sleepHours: 7, sleepScore: 81, readinessScore: 77 }); // their own stay whole
  });

  it('shows a new number only for patients who agreed to it', async () => {
    await give('hrv', true);
    let view = await seen(dana, 'Pat');
    expect(view.notAgreed).toEqual(['hrv']);
    expect(view.nights[0]).not.toHaveProperty('hrv');
    expect(await business()).toMatchObject({ sharing: 1, agreed: { hrv: 0 } });

    const again = await invite(dana, 'patient', 'Pat');
    await pat.post('/api/invites', { action: 'take', token: again });
    expect((await pat.get('/api/invites?action=mine')).data.agreement.en.sees[0]).toBe('Four numbers for each night: HRV, lowest heart rate, hours of sleep and sleep score.');
    expect((await accept(pat)).status).toBe(200);
    view = await seen(dana, 'Pat');
    expect([view.notAgreed, view.nights[0].hrv]).toEqual([[], 41]);
  });

  it('refuses a yes to a list that changed while it was on the screen', async () => {
    const quinn = world.browser(person('quinn', 'Quinn'));
    await quinn.signIn(await invite(dana, 'patient', 'Quinn'));
    const { data } = await quinn.get('/api/invites?action=mine');
    await give('readinessScore', true);
    expect((await quinn.post('/api/invites', { action: 'accept', id: data.id, agreement: data.agreement.en.version })).data).toEqual({ error: 'agreement_changed' });
    await give('readinessScore', false);
  });

  it('opens message rules for a business only when both it and the switch are on, and only on its numbers', async () => {
    const save = (measure) => dana.post('/api/rules', { action: 'save', rule: rule(measure) });
    expect((await save('hrv')).data).toEqual({ error: 'feature_off' });
    await give('message_rules', true);
    expect((await save('hrv')).status).toBe(200);
    expect((await save('readinessScore')).data).toEqual({ error: 'measure_off' });
    expect((await dana.get('/api/rules')).data.measures).toEqual(['hrv', 'lowestHeartRate', 'sleepHours', 'sleepScore']);
    await act({ action: 'feature', name: 'message_rules', state: 'admin' }); // the admin's switch holds for every business
    expect((await dana.get('/api/rules')).status).toBe(403);
    await act({ action: 'feature', name: 'message_rules', state: 'everyone' });
    await owner.post('/api/settings', { action: 'save', settings: { on: true, quietFrom: 1320, quietTo: 420, maxPerDay: 2 } });
    expect((await dana.get('/api/settings')).data.settings.maxPerDay).toBe(2);
  });

  it('keeps at least one number, and refuses what doesn’t exist', async () => {
    const { id } = (await act({ action: 'business', name: 'Small', type: 'heart' })).data;
    expect((await Promise.all(TYPES.heart.gets.map((part) => give(part, false, id)))).map((r) => r.status).sort()).toEqual([200, 200, 409]);
    expect((await business(id)).gets).toHaveLength(1);
    expect((await give('bloodPressure', true, id)).status).toBe(400);
    const [home] = await world.sql`select id from clinics where type is null`;
    expect((await give('hrv', false, home.id)).status).toBe(404); // the admin's own clinic isn't a business
    expect((await owner.post('/api/invites', { action: 'create', kind: 'therapist', name: 'X', business: home.id })).status).toBe(404);
  });

  it('keeps the ticks when only the name changes, and starts over with another kind', async () => {
    const before = (await business()).gets;
    await act({ action: 'business', id: clinic, name: 'New Name', type: 'sleep' });
    expect(await business()).toMatchObject({ name: 'New Name', gets: before });
    await act({ action: 'business', id: clinic, name: 'New Name', type: 'biofeedback' });
    expect((await business()).gets).toEqual(MEASURE_IDS.filter((id) => TYPES.biofeedback.gets.includes(id)));
  });

  it('gives the admin and therapists without a business everything, and moves a therapist with a new link', async () => {
    const ron = await join(owner, 'therapist', 'Ron', 'ron');
    await connect(await join(ron, 'patient', 'Sam', 'sam'));
    expect((await seen(ron, 'Sam')).measures).toEqual(MEASURE_IDS);
    await ron.post('/api/invites', { action: 'take', token: await invite(owner, 'therapist', 'Ron', clinic) });
    await accept(ron);
    expect((await manage()).therapists.find((t) => t.name === 'Ron').business).toBe(clinic);
    expect((await seen(ron, 'Sam')).measures).toEqual((await business()).gets);

    expect((await owner.post('/api/invites', { action: 'take', token: await invite(owner, 'therapist', 'Me', clinic) })).data).toEqual({ error: 'own_invite' });
    await join(owner, 'patient', 'Tal', 'tal');
    expect((await seen(owner, 'Tal')).measures).toEqual(MEASURE_IDS);
  });
});
