// The signed-in person: what they can open, whether their ring is connected, and who sees their nights.
const { decrypt } = require('./_lib/crypto');
const { featuresOf } = require('./_lib/features');
const { endpoint } = require('./_lib/http');
const { states } = require('./_lib/oura');
const { currentUser, requireUser } = require('./_lib/session');

async function me({ req, res, sql }) {
  const user = await currentUser(sql, req, res);
  if (!user) return { configured: true, signedIn: false };
  const links = await sql`
    select c.id, c.agreed_at, c.stopped_at, u.name_enc from care_links c join users u on u.id = c.therapist_id
    where c.patient_id = ${user.id} order by c.agreed_at`;
  return {
    configured: true, signedIn: true, name: user.name, email: user.email,
    admin: user.isAdmin, therapist: user.isTherapist, patient: links.length > 0, onboarded: user.onboarded,
    oura: (await states(sql, [user.id])).get(user.id),
    features: await featuresOf(sql, user),
    sharing: links.filter((link) => !link.stopped_at).map((link) => ({ id: link.id, name: decrypt(link.name_enc), since: link.agreed_at })),
  };
}

async function onboarded(context) {
  const user = await requireUser(context);
  await context.sql`update users set onboarded_at = coalesce(onboarded_at, now()) where id = ${user.id}`;
}

module.exports = endpoint({ get: { default: me }, post: { onboarded } }, { whenOff: { configured: false, signedIn: false } });
