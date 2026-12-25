/* A therapist's patients: the list, new invites, and one patient's nights (/patients#<link id>). */
import { $, button, element, heading, isToday, nightDate, linkTo, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { inviteForm, linkScreen, waitingRow } from './people.mjs';
import { MEASURES } from './rules.mjs';
import { amount, nightsChart, reading, series } from './nights-chart.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const latest = (last) => (isToday(last) ? 'Last night is in' : `Latest night: ${nightDate(last)}`);
const state = ({ stopped, oura }) => (stopped ? 'Stopped sharing' : oura.state === 'none' ? 'Joined. Oura not connected yet' : oura.state === 'again' ? 'Oura has to be connected again' : oura.lastNight ? latest(oura.lastNight) : 'Oura connected, no nights yet');

/* ---- the list ---- */
async function list({ message = '', link = null, inviting = false, focus = true } = {}) {
  const again = (options) => list(options).catch((error) => say(explain(error)));
  $('sheet').classList.remove('wide');
  if (link) { say(''); return show(view, linkScreen(link, { say, done: () => again() }), true); }
  if (inviting) {
    say('');
    show(view, [heading('Invite a patient'), inviteForm({ kind: 'patient', label: 'Their name, as you know them', hint: 'Only you see it. The patient doesn’t.', say, done: (made) => again({ link: made }), cancel: () => again() })]);
    return view.querySelector('input').focus();
  }
  const { patients, waiting } = await get('/api/patients');
  if (location.hash.length > 1) return; // moved on to a patient meanwhile
  show(view, [
    heading('Patients'),
    element('p', { class: 'sub' }, 'Only you see the names you write here.'),
    patients.length + waiting.length === 0 && element('p', { class: 'note' }, 'Nobody yet. Invite your first patient.'),
    patients.length + waiting.length > 0 && element('ul', { class: 'services' },
      ...patients.map((row) => element('li', { class: 'rule' }, element('span', { class: 'name' }, row.name, element('small', {}, state(row))),
        !row.stopped && linkTo('Open', `#${row.id}`, 'pill', { 'aria-label': `Open ${row.name}` }))),
      ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) }))),
    element('div', { class: 'stack' }, button('Invite a patient', () => again({ inviting: true }))),
  ], focus);
  say(message);
}

/* ---- one patient ---- */
function card(nights, id) {
  const measure = MEASURES[id], points = series(nights, id), last = points.at(-1);
  return element('section', { class: 'box' }, element('h2', {}, measure.label),
    element('div', { class: 'now' }, last.value !== null && element('strong', {}, amount(last.value, measure)), element('span', {}, reading(last, measure))),
    nightsChart(points, id));
}
function table(nights) {
  const ids = Object.keys(MEASURES), byDay = Object.fromEntries(ids.map((id) => [id, series(nights, id)]));
  const rows = byDay[ids[0]].map(({ day }, i) => element('tr', {}, element('th', { scope: 'row' }, nightDate(day, 'short')), ...ids.map((id) => element('td', {}, byDay[id][i].value === null ? 'none' : byDay[id][i].value.toFixed(MEASURES[id].digits))))).reverse();
  return element('details', { class: 'all-nights' }, element('summary', {}, 'All 30 nights in a table'),
    element('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'All 30 nights' }, element('table', {},
      element('thead', {}, element('tr', {}, element('th', { scope: 'col' }, 'Night to'), ...ids.map((id) => element('th', { scope: 'col' }, `${MEASURES[id].label}${MEASURES[id].unit && MEASURES[id].unit !== 'hours' ? `, ${MEASURES[id].unit}` : ''}`)))),
      element('tbody', {}, ...rows))));
}
function drawPatient({ name, oura, nights }, focus) {
  const last = nights.at(-1)?.day;
  $('sheet').classList.toggle('wide', nights.length > 0);
  show(view, [
    heading(name),
    element('p', { class: 'sub' }, last ? (isToday(last) ? `Last night, to ${nightDate(last)}` : `Latest night, to ${nightDate(last)}`) : oura.state === 'none' ? 'Oura isn’t connected yet.' : 'No nights yet.'),
    oura.state === 'again' && element('p', { class: 'warn' }, 'No new nights are arriving: Oura has to be connected again. They can do it on their own today page.'),
    oura.state === 'none' && last && element('p', { class: 'warn' }, 'No new nights are arriving: Oura was disconnected.'),
    ...(nights.length ? [
      element('p', { class: 'key' }, element('i', { 'aria-hidden': 'true' }), 'Shaded: their usual, from 28 nights'),
      element('div', { class: 'measures' }, ...Object.keys(MEASURES).map((id) => card(nights, id))),
      table(nights),
      element('p', { class: 'note' }, 'Not live: a night arrives after the ring syncs. These numbers are not a diagnosis.'),
    ] : []),
  ], focus);
}
async function patient(id) {
  say('');
  const same = () => location.hash === `#${id}`;
  const first = await get(`/api/patients?action=open&id=${encodeURIComponent(id)}`);
  if (!same()) return;
  drawPatient(first, true);
  if (first.oura.state !== 'connected') return;
  // What we have shows at once. Oura is asked for anything newer behind it.
  const fresh = await post('/api/patients', { action: 'refresh', id });
  if (same() && JSON.stringify(fresh) !== JSON.stringify(first)) drawPatient(fresh, false);
}

/* ---- */
async function go(focus) {
  const id = location.hash.slice(1);
  $('back').href = id ? '/patients' : '/home';
  $('back').setAttribute('aria-label', id ? 'Back to patients' : 'Back');
  try { await (id ? patient(id) : list({ focus })); } catch (error) {
    if (!id || error.code !== 'not_found') return say(explain(error));
    history.replaceState(null, '', '/patients');
    $('back').href = '/home';
    await list({ message: 'This patient isn’t sharing with you anymore.' });
  }
}
const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.therapist) location.replace('/home');
else { addEventListener('hashchange', () => go(true)); await go(false); }
