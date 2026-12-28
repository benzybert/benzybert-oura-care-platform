// The admin's page: therapists, how far each one's patients have come, and the switches. Another therapist's
// patients are only ever counted here: no names, no ids, no nights.
const { decrypt } = require('./_lib/crypto');
const { FEATURES, STATES, states } = require('./_lib/features');
const { HttpError, endpoint, id } = require('./_lib/http');
const { audit, requireAdmin } = require('./_lib/session');

/* Every patient is in one step, the furthest they reached. */
async function steps(sql, clinicId) {
  const rows = await sql`
    select i.invited_by as therapist, case when i.expires_at < now() then 'expired' when i.claimed_by is not null then 'opened' else 'invited' end as step, count(*)::int as count
    from invites i where i.clinic_id = ${clinicId} and i.kind = 'patient' and i.used_at is null and i.cancelled_at is null group by 1, 2
    union all
    select c.therapist_id, case when o.user_id is null then 'joined' when o.broken_at is not null then 'again' when n.last is null then 'connected' when n.last < current_date - 3 then 'quiet' else 'nights' end, count(*)::int
    from care_links c join users u on u.id = c.therapist_id left join oura_connections o on o.user_id = c.patient_id
      left join lateral (select max(day) as last from nights where user_id = c.patient_id) n on true
    where u.clinic_id = ${clinicId} and c.stopped_at is null group by 1, 2`;
  const byTherapist = new Map();
  for (const { therapist, step, count } of rows) byTherapist.set(therapist, { ...byTherapist.get(therapist), [step]: count });
  return byTherapist;
}

async function overview(context) {
  const user = await requireAdmin(context), { sql } = context;
  const joined = await sql`select id, name_enc from users where clinic_id = ${user.clinicId} and is_therapist and id <> ${user.id} order by created_at`;
  const waiting = await sql`
    select id, name_enc, expires_at < now() as expired, claimed_by is not null as opened from invites
    where invited_by = ${user.id} and kind = 'therapist' and used_at is null and cancelled_at is null order by created_at`;
  const patients = await steps(sql, user.clinicId);
  return {
    therapists: joined.map((row) => ({ id: row.id, name: decrypt(row.name_enc), patients: patients.get(row.id) ?? {} })),
    waiting: waiting.map((row) => ({ id: row.id, name: decrypt(row.name_enc), expired: row.expired, opened: row.opened })),
    features: await states(sql, user.clinicId),
  };
}

async function feature(context) {
  const user = await requireAdmin(context), { body, sql } = context;
  if (typeof body.name !== 'string' || !Object.hasOwn(FEATURES, body.name) || !STATES.includes(body.state)) throw new HttpError(400, 'bad_request');
  await sql`
    insert into features (clinic_id, feature, state, updated_by) values (${user.clinicId}, ${body.name}, ${body.state}, ${user.id})
    on conflict (clinic_id, feature) do update set state = excluded.state, updated_by = excluded.updated_by, updated_at = now()`;
  await audit(sql, user.id, `switched_${body.name}_${body.state}`, user.clinicId);
}

/* Their patients stop sharing with them, and their open links stop working. Everyone keeps their own nights.
   Links first: someone agreeing at this moment is waited for, and then stopped with the rest. */
async function remove(context) {
  const user = await requireAdmin(context), { body, sql } = context, therapist = id(body.id);
  await sql.begin(async (tx) => {
    const [row] = await tx`update users set is_therapist = false where id = ${therapist} and clinic_id = ${user.clinicId} and is_therapist and not is_admin returning id`;
    if (!row) throw new HttpError(404, 'not_found');
    await tx`update invites set cancelled_at = now() where invited_by = ${therapist} and used_at is null and cancelled_at is null`;
    await tx`update care_links set stopped_at = now(), stopped_by = ${user.id} where therapist_id = ${therapist} and stopped_at is null`;
    await audit(tx, user.id, 'removed_therapist', therapist);
  });
}

module.exports = endpoint({ get: { default: overview }, post: { feature, remove } });
