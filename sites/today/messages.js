/* /messages, two portals over one feature: the admin switches Messages on and sets the limits, the therapist
   writes the rules. Signed in, both are saved. Otherwise it is a preview that lives in this tab's memory. */
import { $, element, heading, nightDate } from './dom.mjs';
import { explain, get, post } from './server.mjs';
import {
  COMPARISONS, MAX_CONDITIONS, MAX_NIGHTS, MAX_PER_DAY, MEASURES, RECIPIENTS, TRIGGERS,
  describeCondition, ruleProblems, runRules, settingsProblems, usualRange,
} from './rules.mjs';
import { samplePatients } from './sample-patients.mjs';

const view = $('view'), status = $('status'), sheet = $('sheet');

const settings = { on: true, quietFrom: 21 * 60, quietTo: 8 * 60, maxPerDay: 1 }; // the preview's
let measures = Object.keys(MEASURES); // the ones this therapist gets
const newCondition = (measure = measures[0]) => ({ measure, comparison: 'above', value: MEASURES[measure].start, nights: 1 });
const newRule = () => ({ trigger: 'new_night', conditions: [newCondition()], recipients: ['patient', 'therapist'], channel: 'whatsapp', message: 'new_update' });
let rules = [{ id: null, rule: newRule() }]; // the preview's
const patients = samplePatients(new Date().toISOString().slice(0, 10)); // the therapist's own come first when signed in
let preview = true, portal = 'therapist', patientId = patients[0].id;
let editing = null; // { index (rules.length for a new one), draft }

const pad = (n) => String(n).padStart(2, '0');
const clock = (minute) => (Number.isInteger(minute) ? `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}` : '');
const minutes = (text) => { const m = /^(\d\d):(\d\d)/.exec(text); return m ? m[1] * 60 + +m[2] : Number.NaN; };
const people = (list) => list.map((r) => RECIPIENTS[r].label.toLowerCase()).join(' and ');
const say = (text) => { status.textContent = text; };

const choice = (label, key, options, value, onchange) => {
  const select = element('select', { class: 'control', 'aria-label': label, 'data-key': key, onchange: (event) => onchange(event.target.value) },
    ...options.map(([id, text]) => element('option', { value: id }, text)));
  select.value = String(value);
  return select;
};
const upTo = (n) => Array.from({ length: n }, (_, i) => [String(i + 1), String(i + 1)]);

/* ---- Admin ---- */
let saving = Promise.resolve(), timer;
function saveSettings(text = 'Saved.') {
  if (preview || settingsProblems(settings).length) return;
  const copy = { ...settings };
  saving = saving.then(() => post('/api/settings', { action: 'save', settings: copy })).then(() => say(text), (error) => say(`Not saved. ${explain(error)}`));
}
const soon = () => { clearTimeout(timer); timer = setTimeout(saveSettings, 600); }; // while a time is being typed

function adminView() {
  const problems = element('p', { class: 'note error', role: 'alert' });
  const check = () => { problems.textContent = settingsProblems(settings).join(' ') + (settingsProblems(settings).length ? ' Nothing sends until then.' : ''); };
  const time = (key, label) => element('input', { class: 'control', type: 'time', 'aria-label': label, value: clock(settings[key]), oninput: (event) => { settings[key] = minutes(event.target.value); check(); soon(); } });
  const limits = element('fieldset', { class: 'box', disabled: !settings.on },
    element('legend', { class: 'visually-hidden' }, 'Limits'),
    element('div', { class: 'row' },
      element('span', { class: 'name' }, 'Quiet hours', element('small', {}, 'Messages wait until they end.')),
      element('span', { class: 'sentence' }, time('quietFrom', 'Quiet hours start'), 'to', time('quietTo', 'Quiet hours end'))),
    element('div', { class: 'row' },
      element('span', { class: 'name' }, 'Most messages a day', element('small', {}, 'For each person, from all rules.')),
      choice('Most messages a day', 'max', upTo(MAX_PER_DAY), settings.maxPerDay, (value) => { settings.maxPerDay = Number(value); check(); saveSettings(); })));
  check();
  return [
    heading('Messages'),
    element('p', { class: 'sub' }, preview ? 'For the whole clinic' : 'For everyone'),
    element('div', { class: 'box' }, element('label', { class: 'row' },
      element('span', { class: 'name' }, 'WhatsApp messages', element('small', {}, 'Off keeps the rules and stops sending.')),
      element('input', { class: 'switch', type: 'checkbox', role: 'switch', checked: settings.on, onchange: (event) => { settings.on = event.target.checked; limits.disabled = !settings.on; const text = settings.on ? 'Messages is on.' : 'Messages is off. No rule sends.'; if (preview) say(text); else saveSettings(text); } }))),
    limits, problems,
  ];
}

/* ---- Therapist: the list ---- */
const stoppedNote = () => {
  if (!settings.on) return 'Messages is off for this clinic. Rules can be written, but nothing sends until the admin turns it on.';
  if (settingsProblems(settings).length) return 'The admin’s limits aren’t complete, so nothing sends.';
  return '';
};
const warning = () => (stoppedNote() ? element('p', { class: 'warn' }, stoppedNote()) : null);

function listView() {
  return [
    heading('Message rules'),
    element('p', { class: 'sub' }, 'Who gets a WhatsApp, and when.'),
    warning(),
    rules.length
      ? element('ul', { class: 'services' }, ...rules.map(({ rule }, index) => {
        const text = rule.conditions.map(describeCondition).join(' and ');
        return element('li', { class: 'rule' },
          element('span', { class: 'name' }, text, element('small', {}, `To ${people(rule.recipients)}`)),
          element('button', { class: 'pill', type: 'button', 'aria-label': `Edit: ${text}`, onclick: () => edit(index) }, 'Edit'));
      }))
      : element('p', { class: 'note' }, 'No rules yet. Nothing sends.'),
    element('div', { class: 'stack' }, element('button', { class: 'cta', type: 'button', onclick: () => edit(rules.length) }, 'New rule')),
  ];
}

/* ---- Therapist: the builder ---- */
function edit(index) {
  editing = { index, draft: structuredClone(rules[index]?.rule ?? newRule()) };
  say('');
  render(true);
}
function leave(message) { editing = null; render(true); say(message); }

function conditionRow(condition, index, changed, redraw) {
  const { conditions } = editing.draft, measure = MEASURES[condition.measure], n = conditions.length > 1 ? ` ${index + 1}` : '';
  return element('div', { class: 'part' },
    index > 0 && element('span', { class: 'and' }, 'and'),
    element('div', { class: 'sentence' },
      choice(`Measure${n}`, `measure${index}`, Object.entries(MEASURES).filter(([id]) => measures.includes(id) || id === condition.measure).map(([id, m]) => [id, measures.includes(id) ? m.label : `${m.label} (switched off)`]), condition.measure, (id) => { condition.measure = id; condition.value = MEASURES[id].start; redraw(`measure${index}`); }),
      choice(`Comparison${n}`, `comparison${index}`, Object.entries(COMPARISONS).map(([id, c]) => [id, c.label]), condition.comparison, (id) => { condition.comparison = id; redraw(`comparison${index}`); }),
      !COMPARISONS[condition.comparison].usual && element('input', { class: 'control', type: 'number', inputmode: 'decimal', step: 'any', min: measure.min, max: measure.max, 'aria-label': `Number${n}${measure.unit ? `, ${measure.unit}` : ''}`, value: condition.value ?? '',
        oninput: (event) => { condition.value = event.target.value === '' ? null : event.target.valueAsNumber; event.target.setAttribute('aria-invalid', String(!(condition.value !== null && condition.value >= measure.min && condition.value <= measure.max))); changed(); } }),
      element('span', {}, `${!COMPARISONS[condition.comparison].usual && measure.unit ? `${measure.unit} ` : ''}for`),
      choice(`Nights in a row${n}`, `nights${index}`, upTo(MAX_NIGHTS), condition.nights, (value) => { condition.nights = Number(value); redraw(`nights${index}`); }),
      element('span', {}, condition.nights === 1 ? 'night' : 'nights in a row'),
      conditions.length > 1 && element('button', { class: 'textlink', type: 'button', 'aria-label': `Remove condition ${index + 1}`, onclick: () => { conditions.splice(index, 1); redraw('add'); } }, 'Remove')));
}

function editorView() {
  const { draft, index } = editing, isNew = index === rules.length;
  const conditionsBox = element('div', { class: 'part' }), result = element('div', { class: 'part' });
  const save = element('button', { class: 'cta', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      const id = preview ? null : (await post('/api/rules', { action: 'save', id: rules[index]?.id, rule: draft })).id;
      rules[index] = { id, rule: draft };
      leave(isNew ? `Rule added${preview ? ' to this preview' : ''}.` : `Rule changed${preview ? ' in this preview' : ''}.`);
    } catch (error) { save.disabled = false; say(`Not saved. ${explain(error)}`); }
  } }, isNew ? 'Add rule' : preview ? 'Done' : 'Save');
  const changed = () => { save.disabled = ruleProblems(draft).length > 0; result.replaceChildren(...testResult(draft, index)); };
  const redraw = (focusKey) => {
    conditionsBox.replaceChildren(...draft.conditions.map((condition, i) => conditionRow(condition, i, changed, redraw)),
      ...(draft.conditions.length < MAX_CONDITIONS ? [element('button', { class: 'textlink', type: 'button', 'data-key': 'add', onclick: () => {
        const unused = measures.find((id) => !draft.conditions.some((c) => c.measure === id));
        draft.conditions.push(newCondition(unused)); redraw(`measure${draft.conditions.length - 1}`);
      } }, 'Add a condition')] : []));
    if (focusKey) conditionsBox.querySelector(`[data-key="${focusKey}"]`)?.focus();
    changed();
  };
  redraw();
  load(patientId, changed);
  const who = Object.entries(RECIPIENTS).map(([id, { label }]) => element('label', { class: 'check' },
    element('input', { type: 'checkbox', checked: draft.recipients.includes(id), onchange: (event) => { draft.recipients = Object.keys(RECIPIENTS).filter((r) => (r === id ? event.target.checked : draft.recipients.includes(r))); changed(); } }), label));
  return [
    heading(isNew ? 'New rule' : 'Edit rule'),
    warning(),
    element('div', { class: 'builder' },
      element('div', { class: 'part' },
        element('section', { class: 'box' }, element('h2', {}, 'When'), element('p', {}, `${TRIGGERS[draft.trigger].label[0].toUpperCase()}${TRIGGERS[draft.trigger].label.slice(1)}.`)),
        element('section', { class: 'box' }, element('h2', {}, 'If'), conditionsBox),
        element('section', { class: 'box' }, element('h2', {}, 'Send a WhatsApp to'), element('div', { class: 'checks', role: 'group', 'aria-label': 'Send to' }, ...who))),
      element('section', { class: 'box' },
        element('div', { class: 'row' }, element('h2', {}, 'Test it'), choice('Test on', 'patient', patients.map((p) => [p.id, p.name]), patientId, (id) => { patientId = id; changed(); load(id, changed); })),
        result)),
    element('div', { class: 'stack' }, save,
      element('button', { class: 'textlink', type: 'button', onclick: () => leave('') }, 'Cancel'),
      !isNew && element('button', { class: 'textlink', type: 'button', onclick: async (event) => {
        event.currentTarget.disabled = true;
        try {
          if (!preview) await post('/api/rules', { action: 'remove', id: rules[index].id });
          rules.splice(index, 1);
          leave(`Rule deleted${preview ? ' from this preview' : ''}.`);
        } catch (error) { event.target.disabled = false; say(`Not deleted. ${explain(error)}`); }
      } }, 'Delete rule')),
  ];
}

/* A real patient's nights are fetched when they are chosen, and kept only while this page is open. */
async function load(id, changed) {
  const patient = patients.find((p) => p.id === id);
  if (patient.nights) return;
  try { patient.nights = (await get(`/api/patients?action=open&id=${id}`)).nights.map((night) => ({ ...night, arrivedAt: 8 * 60 })); } catch (error) {
    patients.splice(patients.indexOf(patient), 1);
    patientId = patients[0].id;
    say(explain(error));
    return render(false);
  }
  if (patientId === id && editing) changed();
}

/* Runs the draft in its place among the other rules, so the daily limit counts the way it would. */
function testResult(draft, index) {
  const problems = ruleProblems(draft);
  if (problems.length) return [element('p', { class: 'verdict', role: 'status' }, 'Not ready to test.'), ...[...new Set(problems)].map((text) => element('p', {}, text))];
  const { nights, real, name } = patients.find((p) => p.id === patientId);
  if (!nights) return [element('p', { class: 'note' }, 'Loading their nights…')];
  if (!nights.length) return [element('p', { class: 'verdict', role: 'status' }, `No nights from ${name} yet.`)];
  const all = rules.map(({ rule }) => rule); all[index] = draft;
  const run = runRules({ rules: all, settings, nights }).map((night) => ({ ...night, result: night.results[index] }));
  const { result, day, arrivedAt } = run.at(-1), times = run.filter((night) => night.result.sends).length;
  const range = usualRange(new Map(nights.map((night) => [night.day, night])), day, draft.conditions[0].measure);
  const { subject, unit } = MEASURES[draft.conditions[0].measure];
  const after = real ? `After the night to ${nightDate(day)}` : 'After last night';
  const verdict = result.sends ? `${after}, it would send.` : result.stopped ? 'It would not send: Messages is stopped by the admin.' : result.matched ? 'It would not send: the daily limit is reached.' : `${after}, it would not send.`;
  return [
    element('p', { class: 'note', style: 'text-align: start' }, `${range ? `Usual ${subject === 'HRV' ? subject : subject.toLowerCase()}: ${range.lo} to ${range.hi}${unit ? ` ${unit}` : ''}. ` : ''}${real ? `Times assume the night arrives at ${clock(arrivedAt)}.` : `Last night’s data arrived at ${clock(arrivedAt)}.`}`),
    element('p', { class: 'verdict', role: 'status' }, verdict),
    element('ul', { class: 'reasons' }, ...result.reasons.map((reason) => element('li', { class: reason.met ? 'met' : undefined },
      element('span', { class: 'mark', 'aria-hidden': 'true' }), element('span', {}, element('span', { class: 'visually-hidden' }, reason.met ? 'True: ' : 'Not true: '), reason.text)))),
    ...result.deliveries.map((delivery) => element('div', { class: 'outgoing' },
      element('small', {}, `To the ${RECIPIENTS[delivery.recipient].label.toLowerCase()}${delivery.sends ? ` at ${clock(delivery.minute)}${delivery.delayed ? ', after quiet hours' : ''}` : `: not sent, they already got ${settings.maxPerDay === 1 ? 'a message' : `${settings.maxPerDay} messages`} that day`}`),
      delivery.sends && element('p', { class: 'bubble' }, delivery.text, element('span', {}, location.host)))),
    element('p', {}, `In the last 30 nights: ${times === 0 ? 'it would never have sent' : times === 1 ? 'it would have sent once' : `it would have sent ${times} times`}.`),
  ];
}

/* ---- */
function render(focus) {
  for (const name of ['admin', 'therapist']) $(`to-${name}`).removeAttribute('aria-current');
  $(`to-${portal}`).setAttribute('aria-current', 'page');
  sheet.classList.toggle('wide', portal === 'therapist' && !!editing);
  view.replaceChildren(...(portal === 'admin' ? adminView() : editing ? editorView() : listView()).filter(Boolean));
  if (focus) { view.querySelector('h1').focus({ preventScroll: true }); scrollTo(0, 0); }
}
/* An open rule stays open, so the admin's change can be tested on it straight away. */
for (const name of ['admin', 'therapist']) $(`to-${name}`).addEventListener('click', () => { portal = name; say(''); render(false); });

/* Which of the two this person may use. Someone who isn't signed in gets the preview of both. */
try {
  const me = await get('/api/me');
  if (me.signedIn) {
    if ((!me.admin && !me.therapist) || !me.features.includes('message_rules')) { location.replace('/home'); await new Promise(() => {}); } // the page is leaving
    preview = false;
    Object.assign(settings, (await get('/api/settings')).settings);
    ({ rules, measures } = me.therapist ? await get('/api/rules') : { rules: [], measures });
    if (me.therapist) patients.unshift(...(await get('/api/patients')).patients.filter((p) => !p.stopped).map(({ id, name }) => ({ id, name, real: true, nights: null })));
    patientId = patients[0].id;
    portal = me.admin && (!me.therapist || location.hash === '#admin') ? 'admin' : 'therapist';
    $('back').hidden = false;
    $('about').textContent = 'Saved for your clinic. No WhatsApp is sent yet.';
  }
  $('about').hidden = false;
  $('portals').hidden = me.signedIn && !(me.admin && me.therapist);
  render(false);
} catch (error) { say(explain(error)); }
