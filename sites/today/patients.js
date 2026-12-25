/* A therapist's patients: the list, new invites, and one patient's nights (/patients#<link id>). */
import { $, button, element, heading, isToday, nightDate, linkTo, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { inviteForm, linkBox, waitingRow } from './people.mjs';
import { MEASURES, SETTLED_NIGHTS } from './rules.mjs';
import { amount, figure, measureOf, nightsChart, reading, series } from './nights-chart.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const latest = (last) => (isToday(last) ? 'Last night is in' : `Latest night: ${nightDate(last)}`);
const state = ({ stopped, oura }) => (stopped ? 'Stopped sharing' : oura.state === 'none' ? 'Joined. Oura not connected yet' : oura.state === 'again' ? 'Oura has to be connected again' : oura.lastNight ? latest(oura.lastNight) : 'Oura connected, no nights yet');

/* ---- the list ---- */
async function list({ message = '', link = null, inviting = false, focus = true } = {}) {
  const { patients, waiting } = await get('/api/patients');
  if (location.hash.length > 1) return; // moved on to a patient meanwhile
  const again = (options) => list(options).catch((error) => say(explain(error)));
  $('sheet').classList.remove('wide');
  show(view, [
    heading('Patients'),
    element('p', { class: 'sub' }, 'Only you see the names you write here.'),
    link && linkBox(link, say),
    patients.length + waiting.length === 0 && !link && !inviting && element('p', { class: 'note' }, 'Nobody yet. Invite your first patient.'),
    patients.length + waiting.length > 0 && element('ul', { class: 'services' },
      ...patients.map((row) => element('li', { class: 'rule' }, element('span', { class: 'name' }, row.name, element('small', {}, state(row))),
        !row.stopped && linkTo('Open', `#${row.id}`, 'pill', { 'aria-label': `Open ${row.name}` }))),
      ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) }))),
    inviting
      ? inviteForm({ kind: 'patient', label: 'Their name, as you know them', hint: 'Only you see it. The patient doesn’t.', say, done: (made) => again({ link: made }), cancel: () => again() })
      : element('div', { class: 'stack' }, button('Invite a patient', () => again({ inviting: true }), link ? 'cta light' : 'cta')),
  ], focus);
  if (inviting) view.querySelector('input').focus();
  if (link) view.querySelector('h2').focus();
  say(message);
}

/* ---- one patient ---- */
/* Bedtime and wake time come only when the patient agreed to a text that names them. */
const shownMeasures = (bedTimes) => Object.keys(MEASURES).flatMap((id) => (bedTimes && id === 'sleepHours' ? ['bedTime', 'wakeTime', id] : [id]));
function card(points, id) {
  const measure = measureOf(id), last = points.at(-1);
  return element('section', { class: 'box' }, element('h2', {}, measure.label),
    element('div', { class: 'now' }, last.value !== null && element('strong', {}, amount(last.value, measure)), element('span', {}, reading(last, measure))),
    nightsChart(points, id));
}
function table(byDay) {
  const ids = Object.keys(byDay), cell = (value, measure) => (value === null ? 'none' : measure.clock ? figure(value, measure) : value.toFixed(measure.digits));
  const rows = byDay[ids[0]].map(({ day }, i) => element('tr', {}, element('th', { scope: 'row' }, nightDate(day, 'short')), ...ids.map((id) => element('td', {}, cell(byDay[id][i].value, measureOf(id)))))).reverse();
  return element('details', { class: 'all-nights' }, element('summary', {}, 'All 30 nights in a table'),
    element('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'All 30 nights' }, element('table', {},
      element('thead', {}, element('tr', {}, element('th', { scope: 'col' }, 'Night to'), ...ids.map((id) => element('th', { scope: 'col' }, `${measureOf(id).label}${measureOf(id).unit && measureOf(id).unit !== 'hours' ? `, ${measureOf(id).unit}` : ''}`)))),
      element('tbody', {}, ...rows))));
}
function drawPatient({ name, oura, nights, bedTimes }, focus) {
  const last = nights.at(-1)?.day;
  const byDay = Object.fromEntries((last ? shownMeasures(bedTimes) : []).map((id) => [id, series(nights, id)]));
  const early = Object.values(byDay).some((points) => points.some(({ usual }) => usual?.provisional));
  $('sheet').classList.toggle('wide', nights.length > 0);
  show(view, [
    heading(name),
    element('p', { class: 'sub' }, last ? (isToday(last) ? `Last night, to ${nightDate(last)}` : `Latest night, to ${nightDate(last)}`) : oura.state === 'none' ? 'Oura isn’t connected yet.' : 'No nights yet.'),
    oura.state === 'again' && element('p', { class: 'warn' }, 'No new nights are arriving: Oura has to be connected again. They can do it on their own today page.'),
    oura.state === 'none' && last && element('p', { class: 'warn' }, 'No new nights are arriving: Oura was disconnected.'),
    ...(nights.length ? [
      element('p', { class: 'key' }, element('i', { 'aria-hidden': 'true' }), 'Shaded: their usual, from 28 nights'),
      early && element('p', { class: 'key' }, element('i', { class: 'provisional', 'aria-hidden': 'true' }), `Dashed: provisional, from fewer than ${SETTLED_NIGHTS} nights`),
      element('div', { class: 'measures' }, ...Object.entries(byDay).map(([id, points]) => card(points, id))),
      table(byDay),
      !bedTimes && element('p', { class: 'note' }, 'Bedtime and wake time aren’t shown: they agreed to share before today included them. To ask them, send them a new invite.'),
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
