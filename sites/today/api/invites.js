// Personal links. The admin invites therapists, a therapist invites patients. A link works once, for 14 days.
const { agreementFor } = require('./_lib/agreement');
const { measuresOf } = require('./_lib/businesses');
const config = require('./_lib/config');
const { decrypt, encrypt, hashToken, randomToken } = require('./_lib/crypto');
const { HttpError, endpoint, id } = require('./_lib/http');
const { claim, find, open } = require('./_lib/invites');
const { audit, requireAdmin, requireTherapist, requireUser } = require('./_lib/session');

const DAYS = 14, MAX_OPEN = 200;
const address = (token) => `${config.siteUrl()}/invite#${token}`;
const mayInvite = (context, kind) => {
  if (kind === 'therapist') return requireAdmin(context);
  if (kind === 'patient') return requireTherapist(context);
  throw new HttpError(400, 'bad_request');
};
const tokenOf = (body) => { if (typeof body.token !== 'string' || !body.token) throw new HttpError(404, 'invite_gone'); return hashToken(body.token); };

/* The agreement names what the inviter's business gets right now. */
const agreementOf = async (sql, clinicId) => agreementFor(await measuresOf(sql, clinicId));

/* What the invited person sees. Never the name the therapist typed. */
async function shown(sql, invite) {
  const [by] = await sql`select name_enc, clinic_id from users where id = ${invite.invited_by}`;
  return { id: invite.id, kind: invite.kind, from: decrypt(by.name_enc), ...(invite.kind === 'patient' ? { agreement: await agreementOf(sql, by.clinic_id) } : {}) };
}

/* Before signing in: whoever holds the link sees who sent it and what it asks for. */
async function look({ body, sql }) {
  const invite = await find(sql, tokenOf(body));
  if (!invite) throw new HttpError(404, 'invite_gone');
  return shown(sql, invite);
}

/* Already signed in when the link was opened. */
async function take(context) {
  const user = await requireUser(context), { body, sql } = context;
  const hash = tokenOf(body);
  if (await claim(sql, hash, user.id)) return;
  throw (await find(sql, hash))?.invited_by === user.id ? new HttpError(409, 'own_invite') : new HttpError(404, 'invite_gone');
}

/* The link this person opened and hasn't answered yet. */
async function mine(context) {
  const user = await requireUser(context), { sql } = context;
  const [invite] = await sql`select * from invites where claimed_by = ${user.id} and invited_by <> ${user.id} and ${open(sql)} order by created_at desc limit 1`;
  if (!invite) throw new HttpError(404, 'invite_gone');
  return shown(sql, invite);
}

async function accept(context) {
  const user = await requireUser(context), { body, sql } = context, inviteId = id(body.id);
  return sql.begin(async (tx) => {
    const [invite] = await tx`select * from invites where id = ${inviteId} and claimed_by = ${user.id} and ${open(tx)} for update`;
    if (!invite) throw new HttpError(404, 'invite_gone');
    if (invite.invited_by === user.id) throw new HttpError(409, 'own_invite');
    if (invite.kind === 'therapist') {
      // They work for the business that invited them. The admin stays where the switches are.
      await tx`update users set is_therapist = true, clinic_id = case when is_admin then clinic_id else ${invite.clinic_id} end where id = ${user.id}`;
      await audit(tx, user.id, 'therapist_joined', invite.id);
    } else {
      const [inviter] = await tx`select is_therapist or is_admin as works, clinic_id from users where id = ${invite.invited_by}`;
      if (!inviter.works) throw new HttpError(404, 'invite_gone'); // removed by the admin meanwhile
      // They agreed to the text on their screen, in either language, so it has to be a current one.
      const agreement = await agreementOf(tx, inviter.clinic_id);
      if (!Object.values(agreement).some((text) => text.version === body.agreement)) throw new HttpError(409, 'agreement_changed');
      const [link] = await tx`
        insert into care_links (therapist_id, patient_id, name_enc, agreement) values (${invite.invited_by}, ${user.id}, ${invite.name_enc}, ${body.agreement})
        on conflict (therapist_id, patient_id) where stopped_at is null do update set name_enc = excluded.name_enc, agreement = excluded.agreement, agreed_at = now()
        returning id`;
      await audit(tx, user.id, 'agreed_to_share', link.id);
    }
    await tx`update invites set used_at = now() where id = ${invite.id}`;
    return { kind: invite.kind };
  });
}

async function create(context) {
  const { body, sql } = context, user = await mayInvite(context, body.kind);
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 60) throw new HttpError(400, 'bad_name');
  let clinicId = user.clinicId;
  if (body.kind === 'therapist' && body.business !== undefined) {
    const [business] = await sql`select id from clinics where id = ${id(body.business)} and type is not null`;
    if (!business) throw new HttpError(404, 'not_found');
    clinicId = business.id;
  }
  const [{ count }] = await sql`select count(*)::int as count from invites where invited_by = ${user.id} and ${open(sql)}`;
  if (count >= MAX_OPEN) throw new HttpError(429, 'too_many');
  const token = randomToken();
  const [invite] = await sql`
    insert into invites (kind, clinic_id, invited_by, name_enc, token_hash, expires_at)
    values (${body.kind}, ${clinicId}, ${user.id}, ${encrypt(name)}, ${hashToken(token)}, now() + ${`${DAYS} days`}::interval) returning id`;
  await audit(sql, user.id, `invited_${body.kind}`, invite.id);
  return { id: invite.id, kind: body.kind, from: user.name, link: address(token), days: DAYS };
}

/* A new secret for the same invite: the old link stops working. */
async function renew(context) {
  const user = await requireUser(context), { body, sql } = context, inviteId = id(body.id), token = randomToken();
  const [own] = await sql`select kind from invites where id = ${inviteId} and invited_by = ${user.id}`;
  if (!own) throw new HttpError(404, 'not_found');
  await mayInvite(context, own.kind);
  const [invite] = await sql`
    update invites set token_hash = ${hashToken(token)}, expires_at = now() + ${`${DAYS} days`}::interval, claimed_by = null
    where id = ${inviteId} and used_at is null and cancelled_at is null returning id`;
  if (!invite) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'renewed_invite', invite.id);
  return { id: invite.id, kind: own.kind, from: user.name, link: address(token), days: DAYS };
}

async function cancel(context) {
  const user = await requireUser(context), { body, sql } = context;
  const [invite] = await sql`update invites set cancelled_at = now() where id = ${id(body.id)} and invited_by = ${user.id} and used_at is null and cancelled_at is null returning id`;
  if (!invite) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'cancelled_invite', invite.id);
}

module.exports = endpoint({ get: { mine }, post: { look, take, accept, create, renew, cancel } });
