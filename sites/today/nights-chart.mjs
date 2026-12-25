/* One measure over the last 30 nights: a line, the person's own usual as a soft band behind it, and the number
   for any night by pointer or arrow keys. The same numbers are in the table under the charts. */
import { MEASURES, TIMES, addDays, usualRange } from './rules.mjs';
import { element, nightDate } from './dom.mjs';

const HEIGHT = 132, TOP = 10, BOTTOM = 22, LEFT = 42, RIGHT = 10;
const svg = (tag, attributes, ...children) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};
const round = (value, { digits }) => Number(value.toFixed(digits));
const pad = (n) => String(n).padStart(2, '0');
const clock = (minutes) => { const m = ((minutes % 1440) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
export const measureOf = (id) => MEASURES[id] ?? TIMES[id];
/* A value without its unit, and with it. */
export const figure = (value, measure) => (measure.clock ? clock(value) : String(value));
export const amount = (value, measure) => `${figure(value, measure)}${measure.unit ? ` ${measure.unit}` : ''}`;

/* What the chart, the headline and the table all read: one entry per calendar day, missing nights included. */
export function series(nights, measureId, days = 30) {
  const byDay = new Map(nights.map((night) => [night.day, night])), last = nights.at(-1).day, measure = measureOf(measureId);
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(last, i - days + 1), raw = byDay.get(day)?.[measureId];
    return { day, value: Number.isFinite(raw) ? round(raw, measure) : null, usual: usualRange(byDay, day, measureId) };
  });
}
export function reading({ value, usual }, measure) {
  if (value === null) return 'No number for this night';
  if (!usual) return 'Too few nights to know their usual';
  const range = `${figure(usual.lo, measure)} to ${amount(usual.hi, measure)}`;
  if (usual.provisional) return `Provisional usual, from ${usual.nights} nights: ${range}`; // too early to say above or below
  const [above, below] = measure.clock ? ['Later than', 'Earlier than'] : ['Above', 'Below'];
  return `${value > usual.hi ? above : value < usual.lo ? below : 'Within'} their usual, ${range}`;
}

function ticks(lo, hi, measure) {
  const step = (measure.clock ? [30, 60, 120, 180, 240, 360] : [0.5, 1, 2, 5, 10, 20, 50, 100]).find((s) => (hi - lo) / s <= 3) ?? (measure.clock ? 720 : 200), first = Math.ceil(lo / step) * step;
  return Array.from({ length: Math.floor((hi - first) / step + 1e-9) + 1 }, (_, i) => Number((first + i * step).toFixed(1)));
}

export function nightsChart(points, measureId) {
  const measure = measureOf(measureId), known = points.flatMap((p) => [p.value, p.usual?.lo, p.usual?.hi]).filter((v) => Number.isFinite(v));
  if (!known.length) return null;
  const least = Math.min(...known), most = Math.max(...known), air = Math.max((most - least) * 0.12, measure.clock ? 15 : measure.digits ? 0.3 : 2);
  const lo = Math.max(measure.min, least - air), hi = Math.min(measure.max, most + air);
  const tip = element('div', { class: 'tip', role: 'status', hidden: true });
  const box = element('div', { class: 'nights-chart', tabindex: '0', role: 'group', 'aria-label': `${measure.label}, last ${points.length} nights. Use the left and right arrow keys to read each night.` }, tip);
  let width = 0, at = null, cross = null;
  const x = (i) => LEFT + (i / (points.length - 1)) * (width - LEFT - RIGHT);
  const y = (value) => TOP + (1 - (value - lo) / (hi - lo)) * (HEIGHT - TOP - BOTTOM);

  function draw() {
    const line = [], bands = { settled: [], provisional: [] };
    points.forEach(({ value }, i) => { if (value !== null) line.push(`${i && points[i - 1].value !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`); });
    for (let i = 0; i < points.length; i += 1) { // each unbroken stretch of the usual is one shape, and so is each provisional one
      if (!points[i].usual) continue;
      const { provisional } = points[i].usual;
      let end = i;
      while (points[end + 1]?.usual?.provisional === provisional) end += 1;
      const next = end;
      if (points[end + 1]?.usual) end += 1; // reaches the next stretch, so no gap shows between them
      const span = Array.from({ length: end - i + 1 }, (_, k) => i + k);
      if (span.length > 1) bands[provisional ? 'provisional' : 'settled'].push(`M${span.map((k) => `${x(k).toFixed(1)} ${y(points[k].usual.hi).toFixed(1)}`).join('L')}L${span.reverse().map((k) => `${x(k).toFixed(1)} ${y(points[k].usual.lo).toFixed(1)}`).join('L')}Z`);
      i = next;
    }
    const lone = points.map((p, i) => i).filter((i) => points[i].value !== null && points[i - 1]?.value == null && points[i + 1]?.value == null);
    const latest = points.findLastIndex((p) => p.value !== null);
    cross = svg('g', { class: 'cross', visibility: 'hidden' }, svg('line', { y1: TOP, y2: HEIGHT - BOTTOM }), svg('circle', { r: 5 }));
    const text = (tx, ty, anchor, label) => svg('text', { x: tx, y: ty, 'text-anchor': anchor }, label);
    box.querySelector('svg')?.remove();
    box.prepend(svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, 'aria-hidden': 'true' },
      ...ticks(lo, hi, measure).flatMap((tick) => [svg('line', { class: 'grid', x1: LEFT, x2: width - RIGHT, y1: y(tick), y2: y(tick) }), text(LEFT - 8, y(tick) + 4, 'end', figure(tick, measure))]),
      svg('path', { class: 'usual', d: bands.settled.join('') }), svg('path', { class: 'usual provisional', d: bands.provisional.join('') }), svg('path', { class: 'line', d: line.join('') }),
      ...lone.map((i) => svg('circle', { class: 'dot', cx: x(i), cy: y(points[i].value), r: 3 })),
      ...(latest >= 0 ? [svg('circle', { class: 'dot end', cx: x(latest), cy: y(points[latest].value), r: 5 })] : []),
      text(LEFT, HEIGHT - 4, 'start', nightDate(points[0].day, 'short')), text(width - RIGHT, HEIGHT - 4, 'end', nightDate(points.at(-1).day, 'short')), cross));
    if (at !== null) point(at);
  }
  function point(i) {
    at = Math.min(points.length - 1, Math.max(0, i));
    const { day, value, usual } = points[at], [guide, dot] = cross.children;
    cross.setAttribute('visibility', 'visible');
    guide.setAttribute('x1', x(at)); guide.setAttribute('x2', x(at));
    dot.setAttribute('visibility', value === null ? 'hidden' : 'visible');
    if (value !== null) { dot.setAttribute('cx', x(at)); dot.setAttribute('cy', y(value)); }
    tip.replaceChildren(element('strong', {}, value === null ? 'No number' : amount(value, measure)), element('span', {}, nightDate(day)), ...(usual ? [element('span', {}, `${usual.provisional ? 'Provisional usual' : 'Usual'} ${figure(usual.lo, measure)} to ${figure(usual.hi, measure)}`)] : []));
    tip.hidden = false;
    const room = width - tip.offsetWidth, left = x(at) > width / 2 ? x(at) - tip.offsetWidth - 10 : x(at) + 10;
    tip.style.left = `${Math.max(0, Math.min(room, left))}px`;
  }
  function clear() { at = null; tip.hidden = true; cross?.setAttribute('visibility', 'hidden'); }
  const nearest = (event) => point(Math.round(((event.clientX - box.getBoundingClientRect().left - LEFT) / (width - LEFT - RIGHT)) * (points.length - 1)));
  box.addEventListener('pointermove', nearest);
  box.addEventListener('pointerdown', nearest);
  box.addEventListener('pointerleave', clear);
  box.addEventListener('blur', clear);
  box.addEventListener('keydown', (event) => {
    const to = { ArrowLeft: (at ?? points.length) - 1, ArrowRight: (at ?? points.length - 2) + 1, Home: 0, End: points.length - 1 }[event.key];
    if (event.key === 'Escape') clear();
    if (to === undefined) return;
    event.preventDefault(); point(to);
  });
  new ResizeObserver(([entry]) => { const now = Math.round(entry.contentRect.width); if (now && now !== width) { width = now; draw(); } }).observe(box);
  return box;
}
