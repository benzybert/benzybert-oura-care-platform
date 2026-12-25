/* Message rules: when something happens, if the conditions are true, send. A rule is plain data:
     { trigger, conditions: [{ measure, comparison, value, nights }], recipients, channel, message }
   This file is the logic only. It touches no page and no network, so the server can run the same file
   later. Anything unknown or broken means "do not send". The design is in docs/MESSAGES.md. */

export const TRIGGERS = { new_night: { label: 'a new night of data arrives' } };

/* `digits`: values are rounded to this before they are compared, so the number shown is the number used. */
export const MEASURES = {
  hrv: { label: 'HRV', subject: 'HRV', unit: 'ms', digits: 0, min: 1, max: 300, start: 60 },
  lowestHeartRate: { label: 'Lowest heart rate', subject: 'Lowest heart rate', unit: 'bpm', digits: 0, min: 20, max: 200, start: 55 },
  sleepHours: { label: 'Hours of sleep', subject: 'Sleep', unit: 'hours', digits: 1, min: 0, max: 24, start: 7 },
  sleepScore: { label: 'Sleep score', subject: 'Sleep score', unit: '', digits: 0, min: 0, max: 100, start: 70 },
  readinessScore: { label: 'Readiness score', subject: 'Readiness score', unit: '', digits: 0, min: 0, max: 100, start: 70 },
};

/* Clock times on the patient's page, not in message rules. Minutes from midnight at the start of the day the night
   ended on, so 23:30 the evening before is -30 and averages work across midnight. */
export const TIMES = {
  bedTime: { label: 'Bedtime', clock: true, digits: 0, min: -1440, max: 1440 },
  wakeTime: { label: 'Wake time', clock: true, digits: 0, min: -1440, max: 2880 },
};

export const COMPARISONS = {
  above: { label: 'is above', word: 'above', direction: 1, usual: false },
  below: { label: 'is below', word: 'below', direction: -1, usual: false },
  above_usual: { label: 'is above their usual', word: 'above', direction: 1, usual: true },
  below_usual: { label: 'is below their usual', word: 'below', direction: -1, usual: true },
};

export const RECIPIENTS = { patient: { label: 'Patient' }, therapist: { label: 'Therapist' } };
export const CHANNELS = { whatsapp: { label: 'WhatsApp' } };

/* Fixed texts: no numbers, no names, no health details. WhatsApp has to approve them before real use. */
export const MESSAGES = {
  new_update: { patient: 'You have a new update in today.', therapist: 'A patient has a new update in today.' },
};

export const MAX_CONDITIONS = 3, MAX_NIGHTS = 7, MAX_PER_DAY = 5;
/* "Their usual": the average give or take one standard deviation of the 28 days before that night. */
export const USUAL_DAYS = 28, MIN_USUAL_NIGHTS = 7;
/* Under this many nights the usual is still settling, so it is shown as provisional. */
export const SETTLED_NIGHTS = 14;

const known = (list, key) => typeof key === 'string' && Object.hasOwn(list, key);
const round = (value, digits) => Number(value.toFixed(digits));
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const withUnit = (value, measure) => `${value}${measure.unit ? ` ${measure.unit}` : ''}`;

export function addDays(day, n) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/* What is wrong with a rule, in words for the person writing it. Empty: the rule can run. */
export function ruleProblems(rule) {
  if (!rule || typeof rule !== 'object') return ['This rule can’t be read.'];
  const problems = [];
  if (!known(TRIGGERS, rule.trigger)) problems.push('Choose what starts the rule.');
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  if (conditions.length < 1) problems.push('Add a condition.');
  if (conditions.length > MAX_CONDITIONS) problems.push(`Use up to ${MAX_CONDITIONS} conditions.`);
  for (const condition of conditions) {
    if (!known(MEASURES, condition?.measure) || !known(COMPARISONS, condition?.comparison)) { problems.push('Choose a measure and a comparison.'); continue; }
    const measure = MEASURES[condition.measure];
    if (!COMPARISONS[condition.comparison].usual && !(isNumber(condition.value) && condition.value >= measure.min && condition.value <= measure.max)) {
      problems.push(`${measure.label} needs a number from ${measure.min} to ${measure.max}.`);
    }
    if (!isWhole(condition.nights, 1, MAX_NIGHTS)) problems.push(`Choose 1 to ${MAX_NIGHTS} nights in a row.`);
  }
  const recipients = Array.isArray(rule.recipients) ? rule.recipients : [];
  if (!recipients.length) problems.push('Choose who gets the message.');
  else if (recipients.some((r) => !known(RECIPIENTS, r)) || new Set(recipients).size !== recipients.length) problems.push('Choose who gets the message again.');
  if (!known(CHANNELS, rule.channel) || !known(MESSAGES, rule.message)) problems.push('Choose a message.');
  return problems;
}

/* The admin's settings: { on, quietFrom, quietTo, maxPerDay }, times in minutes after midnight.
   The same start and end means no quiet hours. */
export function settingsProblems(settings) {
  if (!settings || typeof settings !== 'object' || typeof settings.on !== 'boolean') return ['The settings can’t be read.'];
  const problems = [];
  if (!isWhole(settings.quietFrom, 0, 1439) || !isWhole(settings.quietTo, 0, 1439)) problems.push('Set both quiet hours.');
  if (!isWhole(settings.maxPerDay, 1, MAX_PER_DAY)) problems.push(`Choose 1 to ${MAX_PER_DAY} messages a day.`);
  return problems;
}

export function describeCondition({ measure, comparison, value, nights }) {
  const m = MEASURES[measure], c = COMPARISONS[comparison];
  return `${m.subject} ${c.label}${c.usual ? '' : ` ${withUnit(value, m)}`}${nights > 1 ? `, ${nights} nights in a row` : ''}`;
}

/* Their usual range before `day` and how many nights it rests on, or null with too few nights. */
export function usualRange(byDay, day, measureId) {
  const { digits } = MEASURES[measureId] ?? TIMES[measureId], values = [];
  for (let back = 1; back <= USUAL_DAYS; back += 1) {
    const value = byDay.get(addDays(day, -back))?.[measureId];
    if (isNumber(value)) values.push(value);
  }
  if (values.length < MIN_USUAL_NIGHTS) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1));
  return { lo: round(mean - sd, digits), hi: round(mean + sd, digits), nights: values.length, provisional: values.length < SETTLED_NIGHTS };
}

function checkCondition(condition, byDay, day) {
  const measure = MEASURES[condition.measure], comparison = COMPARISONS[condition.comparison];
  const checked = Array.from({ length: condition.nights }, (_, back) => {
    const night = addDays(day, -back), raw = byDay.get(night)?.[condition.measure];
    if (!isNumber(raw)) return { missing: true };
    const range = comparison.usual ? usualRange(byDay, night, condition.measure) : null;
    if (comparison.usual && !range) return { learning: true };
    const value = round(raw, measure.digits);
    const line = comparison.usual ? (comparison.direction > 0 ? range.hi : range.lo) : condition.value;
    return { value, range, met: comparison.direction > 0 ? value > line : value < line };
  });
  const met = checked.every((night) => night.met === true);
  const target = comparison.usual ? 'their usual' : withUnit(condition.value, measure);
  if (checked.some((night) => night.learning)) return { met, text: `Too few nights to know their usual ${measure.label === 'HRV' ? 'HRV' : measure.label.toLowerCase()} (needs ${MIN_USUAL_NIGHTS}).` };
  if (condition.nights === 1) {
    const [night] = checked;
    if (night.missing) return { met, text: `${measure.subject} is missing for this night.` };
    const detail = night.range ? ` (${night.range.lo} to ${night.range.hi}${night.range.provisional ? `, provisional: from ${night.range.nights} nights` : ''})` : '';
    return { met, text: `${measure.subject} was ${withUnit(night.value, measure)}, ${met ? '' : 'not '}${comparison.word} ${target}${detail}.` };
  }
  const missing = checked.filter((night) => night.missing).length;
  const count = checked.filter((night) => night.met).length;
  return { met, text: `${measure.subject} was ${comparison.word} ${target} on ${count} of the last ${condition.nights} nights${missing ? `, with ${missing} missing` : ''}.` };
}

/* When a message ready at `minute` on `day` may go out. */
export function deliveryTime(settings, day, minute) {
  const { quietFrom: from, quietTo: to } = settings;
  const quiet = from < to ? minute >= from && minute < to : from > to && (minute >= from || minute < to);
  if (!quiet) return { day, minute, delayed: false };
  return { day: from > to && minute >= from ? addDays(day, 1) : day, minute: to, delayed: true };
}

/* Runs the rules, in order, over the nights that arrived in the last `days` days, for one patient.
   A night is { day, arrivedAt (minutes after midnight), and the measures }. Each rule looks at a night
   once. Returns one entry per night: { day, arrivedAt, results: [one per rule] }. */
export function runRules({ rules, settings, nights, days = 30 }) {
  const byDay = new Map(nights.map((night) => [night.day, night]));
  const sorted = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  if (!sorted.length) return [];
  const first = addDays(sorted.at(-1).day, 1 - days);
  const broken = settingsProblems(settings).length > 0;
  const sent = new Map();
  return sorted.filter((night) => night.day >= first).map((night) => ({
    day: night.day, arrivedAt: night.arrivedAt,
    results: rules.map((rule) => {
      const none = (stopped, reasons = []) => ({ sends: false, matched: false, stopped, reasons, deliveries: [] });
      if (ruleProblems(rule).length) return none('rule');
      const reasons = rule.conditions.map((condition) => checkCondition(condition, byDay, night.day));
      const matched = reasons.every((reason) => reason.met);
      if (broken || !isWhole(night.arrivedAt, 0, 1439)) return { ...none('settings', reasons), matched };
      if (!settings.on) return { ...none('off', reasons), matched };
      if (!matched) return none(null, reasons);
      const time = deliveryTime(settings, night.day, night.arrivedAt);
      const deliveries = rule.recipients.map((recipient) => {
        const key = `${recipient} ${time.day}`, already = sent.get(key) ?? 0;
        if (already >= settings.maxPerDay) return { recipient, sends: false };
        sent.set(key, already + 1);
        return { recipient, sends: true, ...time, text: MESSAGES[rule.message][recipient] };
      });
      return { sends: deliveries.some((d) => d.sends), matched, stopped: null, reasons, deliveries };
    }),
  }));
}
