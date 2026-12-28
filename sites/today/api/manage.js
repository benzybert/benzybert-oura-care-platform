// The admin's page: businesses and what each one gets, therapists, how far each one's patients have come, and the
// switches. Another therapist's patients are only ever counted here: no names, no ids, no nights.
const { MEASURES, covered } = require('./_lib/agreement');
const { ALL, known } = require('./_lib/businesses');
const { decrypt } = require('./_lib/crypto');
const { FEATURES, STATES, states } = require('./_lib/features');
const { HttpError, endpoint, id } = require('./_lib/http');
const { audit, requireAdmin } = require('./_lib/session');

/* Every patient is in one step, the furthest they reached. */
async function steps(sql) {
  const rows = await sql`
    select i.invited_by as therapist, case when i.expires_at < now() then 'expired' when i.claimed_by is not null then 'opened' else 'invited' end as step, count(*)::int as count
    from invites i where i.kind = 'patient' and i.used_at is null and i.cancelled_at is null group by 1, 2
    union all
    select c.therapist_id, case when o.user_id is null then 'joined' when o.broken_at is not null then 'again' when n.last is null then 'connected' when n.last < current_date - 3 then 'quiet' else 'nights' end, count(*)::int
    from care_links c left join oura_connections o on o.user_id = c.patient_id
      left join lateral (select max(day) as last from nights where user_id = c.patient_id) n on true
    where c.stopped_at is null group by 1, 2`;
  const byTherapist = new Map();
  for (const { therapist, step, count } of rows) byTherapist.set(therapist, { ...byTherapist.get(therapist), [step]: count });
  return byTherapist;
}

/* What each business gets, how many patients share with it, and how many of them agreed to each number. */
async function businesses(sql) {
  const rows = await sql`select id, name, type, gets from clinics where type is not null order by created_at`;
  const agreements = await sql`
    select u.clinic_id, c.agreement, count(*)::int as count from care_links c join users u on u.id = c.therapist_id
    where c.stopped_at is null group by 1, 2`;
  return rows.map(({ id: clinic, name, type, gets }) => {
    const own = agreements.filter((row) => row.clinic_id === clinic), sum = (list) => list.reduce((total, row) => total + row.count, 0);
    return { id: clinic, name, type, gets: known(gets ?? []), sharing: sum(own), agreed: Object.fromEntries(MEASURES.map((measure) => [measure, sum(own.filter((row) => covered(row.agreement).includes(measure)))])) };
  });
}

async function overview(context) {
  const user = await requireAdmin(context), { sql } = context;
  const joined = await sql`
    select u.id, u.name_enc, case when c.type is not null then c.id end as business from users u join clinics c on c.id = u.clinic_id
    where u.is_therapist and u.id <> ${user.id} order by u.created_at`;
  const waiting = await sql`
    select i.id, i.name_enc, i.expires_at < now() as expired, i.claimed_by is not null as opened, case when c.type is not null then c.id end as business
    from invites i join clinics c on c.id = i.clinic_id
    where i.invited_by = ${user.id} and i.kind = 'therapist' and i.used_at is null and i.cancelled_at is null order by i.created_at`;
  const patients = await steps(sql);
  return {
    businesses: await businesses(sql),
    therapists: joined.map((row) => ({ id: row.id, name: decrypt(row.name_enc), business: row.business, patients: patients.get(row.id) ?? {} })),
    waiting: waiting.map((row) => ({ id: row.id, name: decrypt(row.name_enc), business: row.business, expired: row.expired, opened: row.opened })),
    features: await states(sql),
  };
}

/* A new business starts with what its type suggests. Changing the type later starts from the new type's list. */
async function business(context) {
  const user = await requireAdmin(context), { body, sql } = context, { TYPES } = await import('../businesses.mjs');
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 60) throw new HttpError(400, 'bad_name');
  if (typeof body.type !== 'string' || !Object.hasOwn(TYPES, body.type)) throw new HttpError(400, 'bad_request');
  const { gets } = TYPES[body.type];
  const [row] = body.id === undefined
    ? await sql`insert into clinics (name, type, gets) values (${name}, ${body.type}, ${gets}) returning id`
    : await sql`
      update clinics set name = ${name}, gets = case when type = ${body.type} then gets else ${gets}::text[] end, type = ${body.type}
      where id = ${id(body.id)} and type is not null returning id`;
  if (!row) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, body.id === undefined ? 'added_business' : 'changed_business', row.id);
  return { id: row.id };
}

/* One tick. It holds from the therapists' next request on. A business always gets at least one number. */
async function give(context) {
  const user = await requireAdmin(context), { body, sql } = context, clinic = id(body.id), { part, on } = body;
  if (!ALL.includes(part) || typeof on !== 'boolean') throw new HttpError(400, 'bad_request');
  const [found] = await sql`select 1 from clinics where id = ${clinic} and type is not null`;
  if (!found) throw new HttpError(404, 'not_found');
  const [row] = on
    ? await sql`update clinics set gets = array_append(array_remove(gets, ${part}), ${part}) where id = ${clinic} returning id`
    : await sql`update clinics set gets = array_remove(gets, ${part}) where id = ${clinic} and array_remove(gets, ${part}) && ${MEASURES}::text[] returning id`;
  if (!row) throw new HttpError(409, 'last_number');
  await audit(sql, user.id, `${on ? 'gave' : 'took'}_${part}`, clinic);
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
    const [row] = await tx`update users set is_therapist = false where id = ${therapist} and is_therapist and not is_admin returning id`;
    if (!row) throw new HttpError(404, 'not_found');
    await tx`update invites set cancelled_at = now() where invited_by = ${therapist} and used_at is null and cancelled_at is null`;
    await tx`update care_links set stopped_at = now(), stopped_by = ${user.id} where therapist_id = ${therapist} and stopped_at is null`;
    await audit(tx, user.id, 'removed_therapist', therapist);
  });
}

module.exports = endpoint({ get: { default: overview }, post: { feature, business, give, remove } });
