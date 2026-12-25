// Who is asking. The cookie holds a random token that page scripts can't read; the database holds only its hash.
const { decrypt, hashToken, randomToken } = require('./crypto');
const { HttpError } = require('./http');

const COOKIE = '__Host-today', DAYS = 30;

const cookie = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
function addCookie(res, line) {
  const before = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(before) ? before : before ? [before] : []), line]);
}
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return '';
}

async function startSession(sql, res, userId) {
  const token = randomToken();
  await sql`insert into sessions (token_hash, user_id, expires_at) values (${hashToken(token)}, ${userId}, now() + ${`${DAYS} days`}::interval)`;
  addCookie(res, cookie(COOKIE, token, DAYS * 86400));
}

/* The signed-in person, or null. A visit in the last 23 days of a session starts its 30 days again. */
async function currentUser(sql, req, res) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const [row] = await sql`
    select u.*, s.expires_at < now() + interval '23 days' as renew
    from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${hashToken(token)} and s.expires_at > now()`;
  if (!row) return null;
  if (row.renew) {
    await sql`update sessions set expires_at = now() + ${`${DAYS} days`}::interval where token_hash = ${hashToken(token)}`;
    addCookie(res, cookie(COOKIE, token, DAYS * 86400));
  }
  // The admin works here too: their own patients, never another therapist's.
  return { id: row.id, clinicId: row.clinic_id, name: decrypt(row.name_enc), email: decrypt(row.email_enc), isAdmin: row.is_admin, isTherapist: row.is_therapist || row.is_admin, onboarded: Boolean(row.onboarded_at) };
}

async function endSession(sql, req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await sql`delete from sessions where token_hash = ${hashToken(token)}`;
  addCookie(res, cookie(COOKIE, '', 0));
}

async function requireUser({ sql, req, res }) {
  const user = await currentUser(sql, req, res);
  if (!user) throw new HttpError(401, 'signed_out');
  return user;
}
async function requireAdmin(context) {
  const user = await requireUser(context);
  if (!user.isAdmin) throw new HttpError(403, 'not_allowed');
  return user;
}
async function requireTherapist(context) {
  const user = await requireUser(context);
  if (!user.isTherapist) throw new HttpError(403, 'not_allowed');
  return user;
}

const audit = (sql, actorId, action, subjectId = null) => sql`insert into audit_log (actor_id, action, subject_id) values (${actorId}, ${action}, ${subjectId})`;

module.exports = { cookie, addCookie, readCookie, startSession, currentUser, endSession, requireUser, requireAdmin, requireTherapist, audit };
