// A therapist's own patients. Every read goes through care_links: agreed, not stopped, and with this therapist.
const { decrypt } = require('./_lib/crypto');
const { HttpError, endpoint, id } = require('./_lib/http');
const { audit, requireTherapist, requireUser } = require('./_lib/session');

async function list(context) {
  const user = await requireTherapist(context), { sql } = context;
  const links = await sql`
    select id, name_enc, stopped_at from care_links c
    where therapist_id = ${user.id} and (stopped_at is null or (stopped_at > now() - interval '30 days'
      and not exists (select 1 from care_links n where n.therapist_id = c.therapist_id and n.patient_id = c.patient_id and n.stopped_at is null)))
    order by agreed_at`;
  const waiting = await sql`select id, name_enc, expires_at < now() as expired from invites where invited_by = ${user.id} and kind = 'patient' and used_at is null and cancelled_at is null order by created_at`;
  return {
    patients: links.map((row) => ({ id: row.id, name: decrypt(row.name_enc), stopped: Boolean(row.stopped_at) })),
    waiting: waiting.map((row) => ({ id: row.id, name: decrypt(row.name_enc), expired: row.expired })),
  };
}

/* Either side can end it, and it holds from the next request on. */
async function stop(context) {
  const user = await requireUser(context), { body, sql } = context;
  const [link] = await sql`
    update care_links set stopped_at = now(), stopped_by = ${user.id}
    where id = ${id(body.id)} and stopped_at is null and (patient_id = ${user.id} or therapist_id = ${user.id}) returning id`;
  if (!link) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'stopped_sharing', link.id);
}

module.exports = endpoint({ get: { default: list }, post: { stop } });
