// Messages, for every business: on or off, quiet hours, most messages a day. The admin sets them, therapists read them.
const { requireFeature } = require('./_lib/features');
const { HttpError, endpoint } = require('./_lib/http');
const { audit, requireAdmin, requireUser } = require('./_lib/session');

const OFF = { on: false, quietFrom: 21 * 60, quietTo: 8 * 60, maxPerDay: 1 }; // until the admin decides otherwise

async function read(context) {
  const user = await requireUser(context);
  if (!user.isAdmin && !user.isTherapist) throw new HttpError(403, 'not_allowed');
  await requireFeature(context.sql, user, 'message_rules');
  const [row] = await context.sql`select settings from message_settings where clinic_id in (select clinic_id from users where is_admin)`;
  return { settings: row?.settings ?? OFF };
}

async function save(context) {
  const user = await requireAdmin(context), { body, sql } = context, { settingsProblems } = await import('../rules.mjs');
  await requireFeature(sql, user, 'message_rules');
  const { on, quietFrom, quietTo, maxPerDay } = body.settings ?? {}, settings = { on, quietFrom, quietTo, maxPerDay };
  if (settingsProblems(settings).length) throw new HttpError(400, 'bad_settings');
  await sql`
    insert into message_settings (clinic_id, settings, updated_by) values (${user.clinicId}, ${sql.json(settings)}, ${user.id})
    on conflict (clinic_id) do update set settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now()`;
  await audit(sql, user.id, 'changed_message_settings', user.clinicId);
}

module.exports = endpoint({ get: { default: read }, post: { save } });
