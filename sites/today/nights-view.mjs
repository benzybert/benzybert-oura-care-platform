/* A person's nights: the measures against their usual, and the same numbers in a table. For /nights, where
   the usual is "your", and for a therapist's /patients, where it is "their", with only the measures that therapist gets. */
import { element, isToday, nightDate } from './dom.mjs';
import { MEASURES } from './rules.mjs';
import { amount, nightsChart, reading, series } from './nights-chart.mjs';

export const latestNight = (nights) => `${isToday(nights.at(-1).day) ? 'Last' : 'Latest'} night, to ${nightDate(nights.at(-1).day)}`;

function card(nights, id, whose) {
  const measure = MEASURES[id], points = series(nights, id), last = points.at(-1);
  return element('section', { class: 'box' }, element('h2', {}, measure.label),
    element('div', { class: 'now' }, last.value !== null && element('strong', {}, amount(last.value, measure)), element('span', {}, reading(last, measure, whose))),
    nightsChart(points, id));
}
function table(nights, ids) {
  const byDay = Object.fromEntries(ids.map((id) => [id, series(nights, id)]));
  const rows = byDay[ids[0]].map(({ day }, i) => element('tr', {}, element('th', { scope: 'row' }, nightDate(day, 'short')), ...ids.map((id) => element('td', {}, byDay[id][i].value === null ? 'none' : byDay[id][i].value.toFixed(MEASURES[id].digits))))).reverse();
  return element('details', { class: 'all-nights' }, element('summary', {}, 'All 30 nights in a table'),
    element('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'All 30 nights' }, element('table', {},
      element('thead', {}, element('tr', {}, element('th', { scope: 'col' }, 'Night to'), ...ids.map((id) => element('th', { scope: 'col' }, `${MEASURES[id].label}${MEASURES[id].unit && MEASURES[id].unit !== 'hours' ? `, ${MEASURES[id].unit}` : ''}`)))),
      element('tbody', {}, ...rows))));
}
export const nightsView = (nights, whose, ids = Object.keys(MEASURES)) => (nights.length && ids.length ? [
  element('p', { class: 'key' }, element('i', { 'aria-hidden': 'true' }), `Shaded: ${whose} usual, from 28 nights`),
  element('div', { class: 'measures' }, ...ids.map((id) => card(nights, id, whose))),
  table(nights, ids),
  element('p', { class: 'note' }, 'Not live: a night arrives after the ring syncs. These numbers are not a diagnosis.'),
] : []);
