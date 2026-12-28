// What the admin can switch: each part is off, only for the admin, or for everyone. A switch is never a permission
// or an agreement: it only takes a part away, and every other check still runs. Off hides, and deletes nothing.
const { HttpError } = require('./http');

const STATES = ['off', 'admin', 'everyone'];
/* A part nobody has switched yet works as it did before there were switches. */
const FEATURES = {
  message_rules: 'everyone', // /messages for people who are signed in
  other_devices: 'everyone', // the "Later" devices on "Connect your devices"
};

/* Each feature's state in this clinic. A state we don't know means off. */
async function states(sql, clinicId) {
  const saved = new Map((await sql`select feature, state from features where clinic_id = ${clinicId}`).map((row) => [row.feature, row.state]));
  return Object.fromEntries(Object.entries(FEATURES).map(([name, usual]) => { const state = saved.get(name) ?? usual; return [name, STATES.includes(state) ? state : 'off']; }));
}
const has = (state, user) => state === 'everyone' || (state === 'admin' && user.isAdmin);

/* The names of what this person may use. */
async function featuresOf(sql, user) {
  return Object.entries(await states(sql, user.clinicId)).filter(([, state]) => has(state, user)).map(([name]) => name);
}
async function requireFeature(sql, user, name) {
  if (!(await featuresOf(sql, user)).includes(name)) throw new HttpError(403, 'feature_off');
}

module.exports = { STATES, FEATURES, states, featuresOf, requireFeature };
