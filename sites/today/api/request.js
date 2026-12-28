// A patient asks for a service that isn't connected yet. The owner gets one email with the service's
// name and nothing about the person. Needs RESEND_API_KEY and SIGNUP_TO, like signup.js.
const { requireFeature } = require('./_lib/features');
const { HttpError, endpoint } = require('./_lib/http');
const { requireUser } = require('./_lib/session');

const SERVICES = { 'apple-health': 'Apple Health', garmin: 'Garmin', whoop: 'WHOOP', fitbit: 'Fitbit' };

async function request(context) {
  const user = await requireUser(context), service = String(context.body.service || '');
  await requireFeature(context.sql, user, 'other_devices');
  if (!Object.hasOwn(SERVICES, service)) throw new HttpError(400, 'unknown_service');

  const key = process.env.RESEND_API_KEY, to = process.env.SIGNUP_TO;
  if (!key || !to) throw new HttpError(503, 'not_configured');

  const from = process.env.SIGNUP_FROM || 'today <onboarding@resend.dev>', day = new Date().toISOString().slice(0, 10);
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    // One email per service per day, however often the button is pressed: it must not flood the inbox
    // or use up the sending quota. The message stays identical all day.
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': 'today-request-' + service + '-' + day },
    body: JSON.stringify({
      from, to: to.split(',').map((x) => x.trim()).filter(Boolean),
      subject: 'Requested on today: ' + SERVICES[service],
      text: 'Someone asked to connect ' + SERVICES[service] + ' (' + day + ').\n\nAt most one of these emails is sent per service per day.\n',
    }),
  }).catch(() => null);
  if (!sent?.ok) throw new HttpError(502, 'send_failed');
}

module.exports = endpoint({ post: { request } });
