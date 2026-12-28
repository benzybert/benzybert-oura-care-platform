// A therapist's own patients, and only the numbers their business gets and the patient agreed to. Every read goes through care_links: agreed, not stopped, and with this therapist.
const { covered } = require('./_lib/agreement');
const { measuresOf } = require('./_lib/businesses');
const { decrypt } = require('./_lib/crypto');
const { HttpError, endpoint, id } = require('./_lib/http');
const { nightsOf, states, trySync } = require('./_lib/oura');
const { audit, requireTherapist, requireUser } = require('./_lib/session');

async function list(context) {
  const user = await requireTherapist(context), { sql } = context;
  const links = await sql`
    select id, patient_id, name_enc, stopped_at from care_links c
    where therapist_id = ${user.id} and (stopped_at is null or (stopped_at > now() - interval '30 days'
      and not exists (select 1 from care_links n where n.therapist_id = c.therapist_id and n.patient_id = c.patient_id and n.stopped_at is null)))
    order by agreed_at`;
  const waiting = await sql`select id, name_enc, expires_at < now() as expired, claimed_by is not null as opened from invites where invited_by = ${user.id} and kind = 'patient' and used_at is null and cancelled_at is null order by created_at`;
  const oura = await states(sql, links.filter((row) => !row.stopped_at).map((row) => row.patient_id));
  return {
    // Once they stop, nothing about them is shown but the name the therapist typed.
    patients: links.map((row) => ({ id: row.id, name: decrypt(row.name_enc), stopped: Boolean(row.stopped_at), ...(row.stopped_at ? {} : { oura: oura.get(row.patient_id) }) })),
    waiting: waiting.map((row) => ({ id: row.id, name: decrypt(row.name_enc), expired: row.expired, opened: row.opened })),
  };
}

/* The one place that hands out somebody else's nights. The link is checked again every time, so stopping holds at once. */
async function linkOf({ sql }, therapist, linkId) {
  const [link] = await sql`select id, patient_id, name_enc, agreement from care_links where id = ${id(linkId)} and therapist_id = ${therapist.id} and stopped_at is null`;
  if (!link) throw new HttpError(404, 'not_found');
  return link;
}
async function patient(sql, therapist, link) {
  const gets = await measuresOf(sql, therapist.clinicId), agreed = covered(link.agreement), measures = gets.filter((id) => agreed.includes(id));
  const { oura, nights } = await nightsOf(sql, link.patient_id);
  return {
    id: link.id, name: decrypt(link.name_enc), oura, measures, notAgreed: gets.filter((id) => !agreed.includes(id)),
    nights: nights.map((night) => Object.fromEntries(['day', ...measures].map((key) => [key, night[key]]))),
  };
}

async function open(context) {
  const user = await requireTherapist(context), { sql, query } = context, link = await linkOf(context, user, query.id);
  await audit(sql, user.id, 'opened_patient', link.id);
  return patient(sql, user, link);
}

/* After the page has shown what we have: asks Oura for anything newer. */
async function refresh(context) {
  const user = await requireTherapist(context), { sql, body } = context, link = await linkOf(context, user, body.id);
  await trySync(sql, link.patient_id);
  return patient(sql, user, await linkOf(context, user, body.id)); // Oura can take a while, and they may have stopped meanwhile
}

/* The patient ends it, and it holds from the next request on. */
async function stop(context) {
  const user = await requireUser(context), { body, sql } = context;
  const [link] = await sql`
    update care_links set stopped_at = now(), stopped_by = ${user.id}
    where id = ${id(body.id)} and patient_id = ${user.id} and stopped_at is null returning id`;
  if (!link) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'stopped_sharing', link.id);
}

module.exports = endpoint({ get: { default: list, open }, post: { refresh, stop } });
