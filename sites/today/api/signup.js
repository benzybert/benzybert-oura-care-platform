// Receives the sign-up form and emails it to the site owner through Resend.
// Needs RESEND_API_KEY and SIGNUP_TO in the project's environment variables.
// SIGNUP_FROM is optional (defaults to Resend's shared test sender).
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method_not_allowed' }); }

  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});
  if (body.website) return res.status(200).json({ ok: true }); // honeypot: pretend it worked
  const email = String(body.email || '').trim();
  if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: 'invalid_email' });

  const key = process.env.RESEND_API_KEY, to = process.env.SIGNUP_TO;
  if (!key || !to) return res.status(503).json({ error: 'not_configured' });

  const from = process.env.SIGNUP_FROM || 'today <onboarding@resend.dev>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: to.split(',').map((x) => x.trim()).filter(Boolean), reply_to: email,
        subject: 'New sign-up on today',
        text: 'Someone asked for a conversation.\n\nEmail: ' + email + '\nTime: ' + new Date().toISOString() + '\n',
      }),
    });
    if (!r.ok) return res.status(502).json({ error: 'send_failed' });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(502).json({ error: 'send_failed' });
  }
};

function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }
