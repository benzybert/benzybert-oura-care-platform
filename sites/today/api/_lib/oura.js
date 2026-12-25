// Oura on the server: connecting, keeping the connection alive, and bringing in nights. Follows the old
// platform's src/lib/oura (token.ts, map.ts), which is where the lessons in the comments come from.
const { withBedTimes } = require('./agreement');
const config = require('./config');
const { decrypt, encrypt } = require('./crypto');
const refused = require('./refused');

const DAY = 86400000, FIRST_NIGHTS = 60, REFRESH_AHEAD = 7 * DAY;
const redirectUri = () => config.siteUrl() + '/onboarding'; // listed in the Oura app
class Refused extends Error {} // Oura says the token is no good, as opposed to Oura being down

const authorizeUrl = (state) => 'https://cloud.ouraring.com/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: config.ouraId(), redirect_uri: redirectUri(), scope: 'daily', state });

async function tokens(form) {
  const response = await fetch('https://api.ouraring.com/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ ...form, client_id: config.ouraId(), client_secret: config.ouraSecret() }),
  });
  if (response.status === 400 || response.status === 401) { await refused('oura', response); throw new Refused('oura token'); }
  if (!response.ok) throw new Error('oura token');
  const t = await response.json();
  if (!t.access_token || !t.refresh_token || !(t.expires_in > 0)) throw new Error('oura token');
  return { access: t.access_token, refresh: t.refresh_token, expiresAt: new Date(Date.now() + t.expires_in * 1000), scope: t.scope };
}

/* Finishes connecting. False when Oura refused the code, or the person left out their nightly data. */
async function connect(sql, userId, code) {
  let t;
  try { t = await tokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() }); } catch (error) { if (error instanceof Refused) return false; throw error; }
  if (t.scope && !/(^|[\s:])daily(\s|$)/.test(t.scope)) return false;
  await sql`
    insert into oura_connections (user_id, access_enc, refresh_enc, expires_at) values (${userId}, ${encrypt(t.access)}, ${encrypt(t.refresh)}, ${t.expiresAt})
    on conflict (user_id) do update set access_enc = excluded.access_enc, refresh_enc = excluded.refresh_enc, expires_at = excluded.expires_at,
      connected_at = now(), tried_at = null, synced_at = null, broken_at = null`;
  return true;
}

/* A token that works, or null when the person has to connect again. A refresh token can be spent only once, and
   two visits can arrive together, so the row is locked: the second one waits, then finds the new pair. It is
   refreshed a week ahead, so a bad day at Oura is retried many times before anything really expires. */
const usableToken = (sql, userId, rejected) => sql.begin(async (tx) => {
  const [row] = await tx`select * from oura_connections where user_id = ${userId} and broken_at is null for update`;
  if (!row) return null;
  const stored = decrypt(row.access_enc);
  if (rejected ? stored !== rejected : row.expires_at.getTime() - Date.now() > REFRESH_AHEAD) return stored;
  try {
    const t = await tokens({ grant_type: 'refresh_token', refresh_token: decrypt(row.refresh_enc) });
    await tx`update oura_connections set access_enc = ${encrypt(t.access)}, refresh_enc = ${encrypt(t.refresh)}, expires_at = ${t.expiresAt} where user_id = ${userId}`;
    return t.access;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    if (!rejected && row.expires_at.getTime() > Date.now()) return stored; // refused early, but the old one still works
    await tx`update oura_connections set broken_at = now() where user_id = ${userId}`;
    return null;
  }
});

async function collection(name, token, start, end) {
  const rows = [];
  let next = null;
  for (let page = 0; page < 20; page += 1) {
    const url = `https://api.ouraring.com/v2/usercollection/${name}?` + new URLSearchParams({ start_date: start, end_date: end, ...(next ? { next_token: next } : {}) });
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
    if (response.status === 401) throw new Refused('oura data');
    if (!response.ok) throw new Error('oura data');
    const body = await response.json();
    rows.push(...(Array.isArray(body.data) ? body.data : []));
    next = body.next_token;
    if (!next) break;
  }
  return rows;
}

const number = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
/* Oura's local time, "2026-12-24T23:30:00.000+02:00", as minutes from midnight at the start of `day`: -30. */
function minutesFrom(day, text) {
  const [, date, hour, minute] = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)/.exec(typeof text === 'string' ? text : '') ?? [];
  const minutes = date ? (Date.parse(date) - Date.parse(day)) / 60000 + hour * 60 + Number(minute) : Number.NaN;
  return minutes >= -1440 && minutes < 2880 ? minutes : null;
}
/* One row per day. The night is the longest "long_sleep" of that day: naps are left out. */
function nightsFrom({ sleep, dailySleep, dailyReadiness }) {
  const days = new Map();
  const at = (day) => { if (!days.has(day)) days.set(day, { day, hrv: null, lowest_heart_rate: null, sleep_hours: null, sleep_score: null, readiness_score: null, bed_time: null, wake_time: null }); return days.get(day); };
  const valid = (row) => row && typeof row.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(row.day);
  const longest = new Map();
  for (const period of sleep.filter(valid)) {
    if (period.type === 'long_sleep' && (period.total_sleep_duration ?? 0) > (longest.get(period.day)?.total_sleep_duration ?? -1)) longest.set(period.day, period);
  }
  for (const [day, period] of longest) {
    const seconds = number(period.total_sleep_duration);
    Object.assign(at(day), { hrv: number(period.average_hrv), lowest_heart_rate: number(period.lowest_heart_rate), sleep_hours: seconds && Math.round(seconds / 36) / 100,
      bed_time: minutesFrom(day, period.bedtime_start), wake_time: minutesFrom(day, period.bedtime_end) });
  }
  for (const row of dailySleep.filter(valid)) at(row.day).sleep_score = number(row.score);
  for (const row of dailyReadiness.filter(valid)) at(row.day).readiness_score = number(row.score);
  return [...days.values()].filter((n) => n.hrv ?? n.lowest_heart_rate ?? n.sleep_hours ?? n.sleep_score ?? n.readiness_score);
}

/* Brings in what is new. At most one try every 15 minutes, and only while the person shares with somebody:
   nobody's nights are collected for no one. The first time it takes 60 nights, later the days since the last time. */
async function sync(sql, userId) {
  const [row] = await sql`
    update oura_connections o set tried_at = now()
    where user_id = ${userId} and broken_at is null and (tried_at is null or tried_at < now() - interval '15 minutes')
      and exists (select 1 from care_links where patient_id = o.user_id and stopped_at is null) returning synced_at`;
  if (!row) return false;
  const since = row.synced_at ? Math.ceil((Date.now() - row.synced_at.getTime()) / DAY) + 3 : FIRST_NIGHTS;
  const date = (shift) => new Date(Date.now() + shift * DAY).toISOString().slice(0, 10);
  const start = date(-Math.min(since, FIRST_NIGHTS)), end = date(1); // the end can be exclusive
  const fetchAll = (token) => Promise.all(['sleep', 'daily_sleep', 'daily_readiness'].map((name) => collection(name, token, start, end)));

  let token = await usableToken(sql, userId), data;
  if (!token) return false;
  try { data = await fetchAll(token); } catch (error) {
    if (!(error instanceof Refused)) throw error;
    token = await usableToken(sql, userId, token);
    if (!token) return false;
    data = await fetchAll(token);
  }
  const [{ allowed }] = await sql`select exists (select 1 from care_links where patient_id = ${userId} and stopped_at is null and agreement in ${sql(withBedTimes)}) as allowed`;
  const rows = nightsFrom({ sleep: data[0], dailySleep: data[1], dailyReadiness: data[2] }).map((night) => ({ user_id: userId, ...night, ...(allowed ? {} : { bed_time: null, wake_time: null }) }));
  await sql.begin(async (tx) => {
    if (rows.length) {
      await tx`
        insert into nights ${tx(rows, 'user_id', 'day', 'hrv', 'lowest_heart_rate', 'sleep_hours', 'sleep_score', 'readiness_score', 'bed_time', 'wake_time')}
        on conflict (user_id, day) do update set hrv = coalesce(excluded.hrv, nights.hrv), lowest_heart_rate = coalesce(excluded.lowest_heart_rate, nights.lowest_heart_rate),
          sleep_hours = coalesce(excluded.sleep_hours, nights.sleep_hours), sleep_score = coalesce(excluded.sleep_score, nights.sleep_score),
          readiness_score = coalesce(excluded.readiness_score, nights.readiness_score),
          bed_time = coalesce(excluded.bed_time, nights.bed_time), wake_time = coalesce(excluded.wake_time, nights.wake_time), updated_at = now()`;
    }
    await tx`update oura_connections set synced_at = now() where user_id = ${userId}`;
  });
  return true;
}
/* For a page: a failure at Oura must not break it, the nights we already have still show. */
const trySync = (sql, userId) => sync(sql, userId).catch((error) => { console.error('today oura', error?.code || error?.name || 'error'); return false; });

/* Oura's state as the patient and their therapist see it: 'none', 'again' (has to connect again) or 'connected'. */
async function states(sql, userIds) {
  const rows = userIds.length ? await sql`
    select u.id, o.user_id is not null as has, o.broken_at is not null as broken, (select max(day)::text from nights n where n.user_id = u.id) as last
    from users u left join oura_connections o on o.user_id = u.id where u.id in ${sql(userIds)}` : [];
  return new Map(rows.map((row) => [row.id, { state: !row.has ? 'none' : row.broken ? 'again' : 'connected', lastNight: row.last }]));
}

module.exports = { authorizeUrl, connect, sync, trySync, states, nightsFrom };
