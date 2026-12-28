// Once a day (vercel.json): brings in nights for everyone whose Oura is connected, and clears out what is no longer needed.
const config = require('./_lib/config');
const { same } = require('./_lib/crypto');
const { HttpError, endpoint } = require('./_lib/http');
const { trySync } = require('./_lib/oura');

const AT_ONCE = 4, TIME = 240000;

async function daily({ req, sql }) {
  if (!config.cronSecret() || !same(req.headers.authorization, `Bearer ${config.cronSecret()}`)) throw new HttpError(401, 'signed_out');
  await sql`delete from sessions where expires_at < now()`;
  await sql`delete from invites where used_at is null and expires_at < now() - interval '30 days'`;
  // Signed in from an invite but never agreed to anything: forget them. Never a therapist who was removed: their
  // patients' agreements would go with them, and so would the patients' own place here.
  await sql`
    delete from users u where not is_admin and not is_therapist and created_at < now() - interval '30 days'
      and not exists (select 1 from care_links c where u.id in (c.patient_id, c.therapist_id)) and not exists (select 1 from invites i where i.claimed_by = u.id and i.used_at is null and i.cancelled_at is null)`;
  const waiting = await sql`select user_id from oura_connections where broken_at is null order by synced_at nulls first`;
  const until = Date.now() + TIME;
  let updated = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (waiting.length && Date.now() < until) if (await trySync(sql, waiting.shift().user_id)) updated += 1;
  }));
  return { updated };
}

module.exports = endpoint({ get: { default: daily } });
