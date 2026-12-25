// The signed-in person's own ring and their own nights. No id is ever taken from the browser here.
// Oura sends the person back to /onboarding, which hands the code to `finish`.
const config = require('./_lib/config');
const { authorizeUrl, connect, nightsOf, trySync } = require('./_lib/oura');
const { randomToken, same, seal, unseal } = require('./_lib/crypto');
const { HttpError, endpoint } = require('./_lib/http');
const { addCookie, audit, cookie, readCookie, requireUser } = require('./_lib/session');

const PENDING = '__Host-today-oura', TEN_MINUTES = 600;
const ready = () => { if (!config.ouraSecret()) throw new HttpError(503, 'oura_not_configured'); };

async function mine(context) {
  const user = await requireUser(context);
  return nightsOf(context.sql, user.id);
}

/* Only for someone who joined: a person who opened a link and never agreed to it has nothing stored here. */
async function start(context) {
  ready();
  const user = await requireUser(context), state = randomToken();
  if (!user.isTherapist && !(await context.sql`select 1 from care_links where patient_id = ${user.id} limit 1`).length) throw new HttpError(403, 'not_allowed');
  addCookie(context.res, cookie(PENDING, seal('oura', { state, user: user.id }, TEN_MINUTES), TEN_MINUTES));
  return { url: authorizeUrl(state) };
}

async function finish(context) {
  ready();
  const user = await requireUser(context), { req, res, body, sql } = context, pending = unseal('oura', readCookie(req, PENDING));
  addCookie(res, cookie(PENDING, '', 0));
  if (!pending || pending.user !== user.id || typeof body.state !== 'string' || !same(body.state, pending.state) || typeof body.code !== 'string' || !body.code) throw new HttpError(400, 'oura_failed');
  if (!await connect(sql, user.id, body.code)) throw new HttpError(400, 'oura_failed');
  await audit(sql, user.id, 'connected_oura');
  await trySync(sql, user.id);
}

async function refresh(context) {
  const user = await requireUser(context);
  return { changed: await trySync(context.sql, user.id) };
}

/* Forgets the tokens. Oura is not told, because the old platform uses the same Oura app and could lose its connection. */
async function disconnect(context) {
  const user = await requireUser(context);
  await context.sql`delete from oura_connections where user_id = ${user.id}`;
  await audit(context.sql, user.id, 'disconnected_oura');
}

module.exports = endpoint({ get: { default: mine }, post: { connect: start, finish, refresh, disconnect } });
