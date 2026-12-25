// Signing in and out. POST { action: 'google', invite? } answers with Google's address, Google sends the person
// back to GET /api/auth, and that starts the session. An account needs an invite, except the owner's.
const config = require('./_lib/config');
const google = require('./_lib/google');
const invites = require('./_lib/invites');
const { encrypt, hashToken, keyedHash, same, seal, unseal } = require('./_lib/crypto');
const { endpoint, redirect } = require('./_lib/http');
const { addCookie, audit, cookie, endSession, readCookie, startSession } = require('./_lib/session');

const LOGIN = '__Host-today-login', TEN_MINUTES = 600;

async function start({ res, body }) {
  const { url, secrets } = google.begin();
  const invite = typeof body.invite === 'string' && body.invite ? hashToken(body.invite) : null;
  addCookie(res, cookie(LOGIN, seal('login', { ...secrets, invite }, TEN_MINUTES), TEN_MINUTES));
  return { url };
}

async function back({ req, res, query, sql }) {
  const login = unseal('login', readCookie(req, LOGIN));
  addCookie(res, cookie(LOGIN, '', 0)); // one try each
  const { code, state } = query;
  if (!login || typeof code !== 'string' || typeof state !== 'string' || !same(state, login.state)) return redirect(res, '/login?failed');
  const person = await google.finish(code, login);
  if (!person) return redirect(res, '/login?failed');

  const user = await account(sql, person, login.invite);
  if (!user) return redirect(res, login.invite ? '/invite?gone' : '/login?noinvite');
  const claimed = login.invite ? await invites.claim(sql, login.invite, user.id) : null;
  await startSession(sql, res, user.id);
  await audit(sql, user.id, 'signed_in');
  if (login.invite) return redirect(res, claimed ? '/invite' : '/invite?gone');
  return redirect(res, '/home');
}

/* The account of this Google account, made now if they were invited or are the owner. Otherwise null, and nothing is kept. */
async function account(sql, person, inviteHash) {
  const googleHash = keyedHash('google', person.id), owner = Boolean(config.adminEmail()) && person.email === config.adminEmail();
  const name = encrypt(person.name), email = encrypt(person.email);
  const [known] = await sql`
    update users set last_login_at = now(), name_enc = ${name}, email_enc = ${email}, is_admin = is_admin or ${owner}
    where google_id_hash = ${googleHash} returning id`;
  if (known) return known;
  const invite = inviteHash ? await invites.find(sql, inviteHash) : null;
  if (!owner && !invite) return null;
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727002)`;
    const clinicId = invite?.clinic_id ?? (await tx`select id from clinics order by created_at limit 1`)[0]?.id ?? (await tx`insert into clinics (name) values ('today') returning id`)[0].id;
    const [made] = await tx`
      insert into users (google_id_hash, name_enc, email_enc, clinic_id, is_admin) values (${googleHash}, ${name}, ${email}, ${clinicId}, ${owner})
      on conflict (google_id_hash) do update set last_login_at = now() returning id`;
    return made;
  });
}

async function logout({ req, res, sql }) { await endSession(sql, req, res); }

module.exports = endpoint({ get: { default: back }, post: { google: start, logout } });
