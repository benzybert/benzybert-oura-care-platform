// The frame around every function: who may call it, what comes back, and what is never logged.
const config = require('./config');
const { db } = require('./db');

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

function readBody(req) {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* not JSON */ }
  throw new HttpError(400, 'bad_request');
}

/* A change must come from our own pages: the browser sets Origin, and a plain cross-site form can't send JSON. */
function ownPage(req) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (req.headers.origin !== config.siteUrl() || type !== 'application/json') throw new HttpError(403, 'wrong_origin');
}

/* endpoint({ get: { default: fn, name: fn }, post: { name: fn } }): `action` picks the function, in the query
   for GET and in the body for POST. What it returns is sent as JSON. */
const endpoint = ({ get = {}, post = {} }, { whenOff } = {}) => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); throw new HttpError(405, 'method_not_allowed'); }
    if (!config.configured()) {
      if (whenOff && req.method === 'GET') return res.status(200).json(whenOff);
      throw new HttpError(503, 'not_configured');
    }
    if (req.method === 'POST') ownPage(req);
    const body = req.method === 'POST' ? readBody(req) : {};
    const actions = req.method === 'POST' ? post : get, action = req.method === 'POST' ? body.action : req.query.action ?? 'default';
    if (typeof action !== 'string' || !Object.hasOwn(actions, action)) throw new HttpError(400, 'unknown_action');
    const result = await actions[action]({ req, res, body, query: req.query, sql: await db() });
    if (!res.writableEnded) res.status(200).json(result ?? { ok: true });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.code });
    // Only the kind of failure. A database message can quote the row it failed on.
    console.error('today api', error?.code || error?.name || 'error');
    return res.status(500).json({ error: 'server' });
  }
};

function redirect(res, path) {
  res.setHeader('Location', path);
  res.status(303).end();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function id(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(404, 'not_found');
  return value;
}

module.exports = { HttpError, endpoint, redirect, id };
