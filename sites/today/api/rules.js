// A therapist's own message rules. The same file that tests a rule in the page checks it here.
const { HttpError, endpoint, id } = require('./_lib/http');
const { audit, requireTherapist } = require('./_lib/session');

const MAX_RULES = 30;

async function list(context) {
  const user = await requireTherapist(context);
  const rows = await context.sql`select id, rule from rules where therapist_id = ${user.id} order by created_at, id`;
  return { rules: rows };
}

async function save(context) {
  const user = await requireTherapist(context), { body, sql } = context, { ruleProblems } = await import('../rules.mjs');
  if (ruleProblems(body.rule).length) throw new HttpError(400, 'bad_rule');
  const { trigger, conditions, recipients, channel, message } = body.rule;
  const rule = { trigger, recipients, channel, message, conditions: conditions.map(({ measure, comparison, value, nights }) => ({ measure, comparison, value: Number.isFinite(value) ? value : null, nights })) };
  if (body.id !== undefined) {
    const [row] = await sql`update rules set rule = ${sql.json(rule)}, updated_at = now() where id = ${id(body.id)} and therapist_id = ${user.id} returning id`;
    if (!row) throw new HttpError(404, 'not_found');
    await audit(sql, user.id, 'changed_rule', row.id);
    return { id: row.id };
  }
  const [{ count }] = await sql`select count(*)::int as count from rules where therapist_id = ${user.id}`;
  if (count >= MAX_RULES) throw new HttpError(429, 'too_many');
  const [row] = await sql`insert into rules (therapist_id, rule) values (${user.id}, ${sql.json(rule)}) returning id`;
  await audit(sql, user.id, 'added_rule', row.id);
  return { id: row.id };
}

async function remove(context) {
  const user = await requireTherapist(context), { body, sql } = context;
  const [row] = await sql`delete from rules where id = ${id(body.id)} and therapist_id = ${user.id} returning id`;
  if (!row) throw new HttpError(404, 'not_found');
  await audit(sql, user.id, 'deleted_rule', row.id);
}

module.exports = endpoint({ get: { default: list }, post: { save, remove } });
