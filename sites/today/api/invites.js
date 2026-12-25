// Personal links. The admin invites therapists, a therapist invites patients. A link works once, for 14 days.
const agreement = require('./_lib/agreement');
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

/* What the invited person sees. Never the name the therapist typed. */
async function shown(sql, invite) {
  const [by] = await sql`select name_enc from users where id = ${invite.invited_by}`;
  return { id: invite.id, kind: invite.kind, from: decrypt(by.name_enc), ...(invite.kind === 'patient' ? { agreement } : {}) };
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
  if (!await claim(sql, tokenOf(body), user.id)) throw new HttpError(404, 'invite_gone');
}

/* The link this person opened and hasn't answered yet. */
async function mine(context) {
  const user = await requireUser(context), { sql } = context;
  const [invite] = await sql`select * from invites where claimed_by = ${user.id} and ${open(sql)} order by created_at desc limit 1`;
  if (!invite) throw new HttpError(404, 'invite_gone');
  return shown(sql, invite);
}

async function accept(context) {
  const user = await requireUser(context), { body, sql } = context, inviteId = id(body.id);
  return sql.begin(async (tx) => {
    const [invite] = await tx`select * from invites where id = ${inviteId} and claimed_by = ${user.id} and ${open(tx)} for update`;
    if (!invite) throw new HttpError(404, 'invite_gone');
    if (invite.kind === 'therapist') {
      await tx`update users set is_therapist = true where id = ${user.id}`;
      await audit(tx, user.id, 'therapist_joined', invite.id);
    } else {
      // They agreed to the text on their screen, so it has to be the current one.
      if (body.agreement !== agreement.version) throw new HttpError(409, 'agreement_changed');
      const [link] = await tx`
        insert into care_links (therapist_id, patient_id, name_enc, agreement) values (${invite.invited_by}, ${user.id}, ${invite.name_enc}, ${agreement.version})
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
  const [{ count }] = await sql`select count(*)::int as count from invites where invited_by = ${user.id} and ${open(sql)}`;
  if (count >= MAX_OPEN) throw new HttpError(429, 'too_many');
  const token = randomToken();
  const [invite] = await sql`
    insert into invites (kind, clinic_id, invited_by, name_enc, token_hash, expires_at)
    values (${body.kind}, ${user.clinicId}, ${user.id}, ${encrypt(name)}, ${hashToken(token)}, now() + ${`${DAYS} days`}::interval) returning id`;
  await audit(sql, user.id, `invited_${body.kind}`, invite.id);
  return { id: invite.id, link: address(token), days: DAYS };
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
  return { id: invite.id, link: address(token), days: DAYS };
}

async function cancel(context) {
  const user = await requireUser(context), { body, sql } = context;
  const [invite] = await sql`update invites set cancelled_at = now() where id = ${id(body.id)} and invited_by = ${user.id} and used_at is null and cancelled_at is null returning id`;
  if (!invite) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'cancelled_invite', invite.id);
}

/* The admin's list: therapists who joined, and links still waiting. */
async function therapists(context) {
  const user = await requireAdmin(context), { sql } = context;
  const joined = await sql`select id, name_enc from users where clinic_id = ${user.clinicId} and is_therapist order by created_at`;
  const waiting = await sql`select id, name_enc, expires_at < now() as expired from invites where invited_by = ${user.id} and kind = 'therapist' and used_at is null and cancelled_at is null order by created_at`;
  return { joined: joined.map((row) => ({ id: row.id, name: decrypt(row.name_enc) })), waiting: waiting.map((row) => ({ id: row.id, name: decrypt(row.name_enc), expired: row.expired })) };
}

/* An admin who sees patients too. They could invite themselves; this skips the link. Only ever the person asking. */
async function join(context) {
  const user = await requireAdmin(context), { sql } = context;
  const [joined] = await sql`update users set is_therapist = true where id = ${user.id} and not is_therapist returning id`;
  if (joined) await audit(sql, user.id, 'therapist_joined');
}

module.exports = endpoint({ get: { mine, therapists }, post: { look, take, accept, create, renew, cancel, join } });
