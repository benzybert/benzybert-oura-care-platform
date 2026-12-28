/* The admin's page: businesses, who is at which step, and what is switched on. One business, with what it gets, is
   /manage#<id>. Other therapists' patients are only counted. */
import { $, button, element, heading, linkTo, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { inviteForm, inviteState, linkScreen, patientState, waitingRow } from './people.mjs';
import { MEASURE_IDS, TYPES } from './businesses.mjs';
import { MEASURES } from './rules.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
/* The server decides which of these exist; the words for them are here. */
const FEATURES = {
  message_rules: ['Message rules', 'Off hides the page. The rules are kept.'],
  other_devices: ['Other devices', 'Apple Health, Garmin, WHOOP and Fitbit, to request while joining.'],
};
const STATES = { off: 'Off', admin: 'Only me', everyone: 'Everyone' };
const STEPS = {
  expired: 'Link expired', invited: 'Invited', opened: 'Opened the link, not joined', joined: 'Joined, no Oura yet', again: 'Oura has to be connected again',
  connected: 'Oura connected, no nights yet', quiet: 'No new nights for over 3 days', nights: 'Nights are arriving',
};

function counted(patients) {
  const steps = Object.keys(STEPS).filter((step) => patients[step]), total = steps.reduce((sum, step) => sum + patients[step], 0);
  if (!total) return [element('small', {}, 'Joined. No patients yet')];
  return [element('small', {}, total === 1 ? '1 patient' : `${total} patients`), ...steps.map((step) => element('small', {}, `${STEPS[step]}: ${patients[step]}`))];
}

/* A therapist, with a question before they are removed: their patients would have to agree again. */
function therapistRow({ id, name, patients }, changed) {
  const row = element('li', { class: 'rule' });
  const plain = () => row.replaceChildren(element('span', { class: 'name' }, name, ...counted(patients)), button('Remove', () => { ask(); row.querySelector('button').focus(); }, 'textlink', { 'aria-label': `Remove ${name}` }));
  const ask = () => row.replaceChildren(element('div', { class: 'part' },
    element('p', {}, `${name} will stop seeing patients’ nights right away, and their open links will stop working. Patients keep their own nights. To undo this, ${name} needs a new link, and each patient has to agree again.`),
    element('div', { class: 'buttons' },
      button('Remove', async (event) => {
        event.currentTarget.disabled = true;
        try { await post('/api/manage', { action: 'remove', id }); await changed(`${name} was removed.`); } catch (error) { plain(); say(explain(error)); }
      }, 'pill solid'),
      button('Keep', () => { plain(); row.querySelector('button').focus(); }, 'pill'))));
  plain();
  return row;
}

function featureRow(name, state) {
  const [label, line] = FEATURES[name];
  const select = element('select', { class: 'control', 'aria-label': label, onchange: async () => {
    select.disabled = true; say('');
    try { await post('/api/manage', { action: 'feature', name, state: select.value }); state = select.value; say(`${label}: ${STATES[state].toLowerCase()}.`); } catch (error) { select.value = state; say(`Not saved. ${explain(error)}`); }
    select.disabled = false; select.focus();
  } }, ...Object.entries(STATES).map(([value, text]) => element('option', { value }, text)));
  select.value = state;
  return element('div', { class: 'row' }, element('span', { class: 'name' }, label, element('small', {}, line)), select);
}

const plural = (count, one, many = `${one}s`) => (count === 0 ? `No ${many} yet` : count === 1 ? `1 ${one}` : `${count} ${many}`);
const joinedPatients = ({ patients }) => ['joined', 'again', 'connected', 'quiet', 'nights'].reduce((sum, step) => sum + (patients[step] ?? 0), 0);

/* ---- one business ---- */
function businessForm({ id, name = '', type = '' }, { done, cancel }) {
  const input = element('input', { class: 'control', type: 'text', maxlength: '60', autocomplete: 'off', required: true, value: name });
  const kind = element('select', { class: 'control', required: true }, !type && element('option', { value: '' }, 'Choose'), ...Object.entries(TYPES).map(([value, { label }]) => element('option', { value }, label)));
  kind.value = type;
  const send = element('button', { class: 'cta', type: 'submit' }, id ? 'Save' : 'Add');
  const missing = (field, text) => { field.setAttribute('aria-invalid', 'true'); field.focus(); say(text); };
  return element('form', { class: 'box', novalidate: true, oninput: (event) => event.target.removeAttribute('aria-invalid'), onsubmit: async (event) => {
    event.preventDefault();
    if (!input.value.trim()) return missing(input, 'Write a name first.');
    if (!kind.value) return missing(kind, 'Choose what kind it is.');
    send.disabled = true; say('');
    try { done((await post('/api/manage', { action: 'business', id, name: input.value, type: kind.value })).id); } catch (error) { send.disabled = false; say(explain(error)); }
  } },
  element('label', { class: 'field' }, 'Name', input, element('small', {}, 'Only you see it.')),
  element('label', { class: 'field' }, 'Kind', kind, element('small', {}, id ? 'Another kind starts from its own list, and replaces your choices.' : 'It suggests what they need. You can change all of it.')),
  send, button('Cancel', cancel, 'textlink'));
}

/* One tick. Under a number, how many patients still have to agree to it: a tick never shows more than they agreed to. */
function tick(business, part, label, line, changed) {
  const input = element('input', { class: 'switch', type: 'checkbox', role: 'switch', 'data-part': part, checked: business.gets.includes(part), onchange: async () => {
    const on = input.checked;
    input.disabled = true; say('');
    try { await post('/api/manage', { action: 'give', id: business.id, part, on }); await changed(`${label}: ${on ? 'on' : 'off'}.`, part); } catch (error) { input.checked = !on; input.disabled = false; input.focus(); say(`Not saved. ${explain(error)}`); }
  } });
  return element('label', { class: 'row' }, element('span', { class: 'name' }, label, line && element('small', {}, line)), input);
}
function numberLine({ gets, agreed, sharing }, id) {
  const without = sharing - agreed[id];
  if (!gets.includes(id) || !without) return '';
  return `${without} of ${plural(sharing, 'patient')} didn’t agree to this one, so it stays hidden for them. Their therapist can send a new link.`;
}

function businessView(business, { therapists, waiting, features }, { again, joinRows }) {
  const type = TYPES[business.type], state = features.message_rules;
  return [
    heading(business.name),
    element('p', { class: 'sub' }, type?.label ?? ''),
    button('Change name or kind', () => again({ editing: business }), 'textlink'),
    element('section', { class: 'part' },
      element('h2', {}, 'What they get'),
      element('div', { class: 'box' },
        ...MEASURE_IDS.map((id) => tick(business, id, MEASURES[id].label, numberLine(business, id), (message, part) => again({ message, part }))),
        tick(business, 'message_rules', FEATURES.message_rules[0], state === 'everyone' ? 'Therapists write them. No WhatsApp is sent yet.' : 'Hidden from them for now: it isn’t switched on for everyone in Manage.', (message, part) => again({ message, part }))),
      element('p', { class: 'note', style: 'text-align: start' }, 'The list started as a guess from the kind of business. It isn’t medical advice: ask them what they need.')),
    type?.missing.length > 0 && element('section', { class: 'part' },
      element('h2', {}, 'Not in today yet'),
      element('p', {}, 'They may ask for these. today doesn’t collect them, so there is nothing to switch on.'),
      element('div', { class: 'box' }, element('ul', {}, ...type.missing.map((text) => element('li', {}, text))))),
    element('section', { class: 'part' },
      element('h2', {}, 'Therapists'),
      therapists.length + waiting.length ? joinRows(therapists, waiting) : element('p', {}, 'Nobody yet.'),
      button('Invite a therapist', () => again({ inviting: true }))),
  ];
}

/* ---- the page ---- */
async function draw({ message = '', part = '', link = null, inviting = false, editing = null, focus = true } = {}) {
  const again = (options) => draw(options).catch((error) => say(explain(error))), id = location.hash.slice(1);
  $('back').href = id ? '/manage' : '/home';
  $('back').setAttribute('aria-label', id ? 'Back to Manage' : 'Back');
  if (link) { say(''); return show(view, linkScreen(link, { say, done: () => again() }), true); }
  if (inviting) {
    say('');
    show(view, [heading('Invite a therapist'), inviteForm({ kind: 'therapist', business: id, label: 'Their name', hint: 'So you can recognise the link in this list.', say, done: (made) => again({ link: made }), cancel: () => again() })]);
    return view.querySelector('input').focus();
  }
  if (editing) {
    say('');
    show(view, [heading(editing.id ? 'Change name or kind' : 'Add a business'), businessForm(editing, { cancel: () => again(), done: (saved) => { if (location.hash === `#${saved}`) again(); else location.hash = saved; } })]);
    return view.querySelector('input').focus();
  }
  const [data, mine] = await Promise.all([get('/api/manage'), get('/api/patients')]);
  if (location.hash.slice(1) !== id) return; // moved on meanwhile
  const at = (list, business) => list.filter((row) => row.business === business);
  const joinRows = (therapists, waiting) => element('ul', { class: 'services' }, ...therapists.map((row) => therapistRow(row, (text) => again({ message: text }))),
    ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) })));

  if (id) {
    const business = data.businesses.find((row) => row.id === id);
    if (!business) { history.replaceState(null, '', '/manage'); return again({ focus }); }
    show(view, businessView(business, { therapists: at(data.therapists, id), waiting: at(data.waiting, id), features: data.features }, { again, joinRows }), focus && !part);
    view.querySelector(`[data-part="${part}"]`)?.focus({ preventScroll: true });
    return say(message);
  }

  const own = [...mine.patients.map((row) => [row.name, patientState(row)]), ...mine.waiting.map((row) => [row.name, inviteState(row)])];
  const alone = [at(data.therapists, null), at(data.waiting, null)];
  const row = (business) => {
    const therapists = at(data.therapists, business.id), patients = therapists.reduce((sum, therapist) => sum + joinedPatients(therapist), 0);
    return element('li', { class: 'rule' }, element('span', { class: 'name' }, business.name, element('small', {}, TYPES[business.type]?.label ?? ''),
      element('small', {}, therapists.length ? `${plural(therapists.length, 'therapist')}, ${plural(patients, 'patient').toLowerCase()}` : 'No therapists yet')), linkTo('Open', `#${business.id}`, 'pill', { 'aria-label': `Open ${business.name}` }));
  };
  show(view, [
    heading('Manage'),
    element('section', { class: 'part' },
      element('h2', {}, 'Businesses'),
      data.businesses.length ? element('ul', { class: 'services' }, ...data.businesses.map(row)) : element('p', {}, 'Nobody yet. Add a business, choose what it gets, then invite its therapists.'),
      button('Add a business', () => again({ editing: {} }))),
    alone.flat().length > 0 && element('section', { class: 'part' },
      element('h2', {}, 'Therapists without a business'),
      element('p', {}, 'They get everything. To move one, invite them again from the business.'),
      joinRows(...alone)),
    element('section', { class: 'part' },
      element('div', { class: 'row' }, element('h2', {}, 'Your patients'), linkTo('Open', '/patients', 'pill', { 'aria-label': 'Open Patients' })),
      own.length ? element('ul', { class: 'services' }, ...own.map(([name, state]) => element('li', { class: 'rule' }, element('span', { class: 'name' }, name, element('small', {}, state))))) : element('p', {}, 'Nobody yet.')),
    element('section', { class: 'part' }, element('h2', {}, 'Switched on for'),
      element('div', { class: 'box' }, ...Object.keys(FEATURES).filter((name) => data.features[name]).map((name) => featureRow(name, data.features[name])))),
  ], focus);
  say(message);
}

const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.admin) location.replace('/home');
else {
  addEventListener('hashchange', () => draw().catch((error) => say(explain(error))));
  await draw({ focus: false }).catch((error) => say(explain(error)));
}
