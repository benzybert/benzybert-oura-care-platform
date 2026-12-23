// A patient asks for a service that isn't connected yet. The owner gets one email with the service's
// name and nothing about the person. Needs RESEND_API_KEY and SIGNUP_TO, like signup.js.
const SERVICES = { 'apple-health': 'Apple Health', garmin: 'Garmin', whoop: 'WHOOP', fitbit: 'Fitbit', imessage: 'iMessage' };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method_not_allowed' }); }

  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});
  const service = String(body.service || '');
  if (!Object.hasOwn(SERVICES, service)) return res.status(400).json({ error: 'unknown_service' });

  const key = process.env.RESEND_API_KEY, to = process.env.SIGNUP_TO;
  if (!key || !to) return res.status(503).json({ error: 'not_configured' });

  const from = process.env.SIGNUP_FROM || 'today <onboarding@resend.dev>';
  const day = new Date().toISOString().slice(0, 10);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // One email per service per day, however often the button is pressed: a public endpoint must not
      // be able to flood the inbox or use up the sending quota. The message stays identical all day.
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': 'today-request-' + service + '-' + day },
      body: JSON.stringify({
        from, to: to.split(',').map((x) => x.trim()).filter(Boolean),
        subject: 'Requested on today: ' + SERVICES[service],
        text: 'Someone asked to connect ' + SERVICES[service] + ' (' + day + ').\n\nAt most one of these emails is sent per service per day.\n',
      }),
    });
    if (!r.ok) return res.status(502).json({ error: 'send_failed' });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(502).json({ error: 'send_failed' });
  }
};

function safeJson(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
