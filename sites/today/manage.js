/* The admin's page: who is at which step, and what is switched on. Other therapists' patients are only counted. */
import { $, button, element, heading, linkTo, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { inviteForm, inviteState, linkScreen, patientState, waitingRow } from './people.mjs';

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

async function draw({ message = '', link = null, inviting = false, focus = true } = {}) {
  const again = (options) => draw(options).catch((error) => say(explain(error)));
  if (link) { say(''); return show(view, linkScreen(link, { say, done: () => again() }), true); }
  if (inviting) {
    say('');
    show(view, [heading('Invite a therapist'), inviteForm({ kind: 'therapist', label: 'Their name', hint: 'So you can recognise the link in this list.', say, done: (made) => again({ link: made }), cancel: () => again() })]);
    return view.querySelector('input').focus();
  }
  const [{ therapists, waiting, features }, mine] = await Promise.all([get('/api/manage'), get('/api/patients')]);
  const own = [...mine.patients.map((row) => [row.name, patientState(row)]), ...mine.waiting.map((row) => [row.name, inviteState(row)])];
  show(view, [
    heading('Manage'),
    element('section', { class: 'part' },
      element('div', { class: 'row' }, element('h2', {}, 'Your patients'), linkTo('Open', '/patients', 'pill', { 'aria-label': 'Open Patients' })),
      own.length ? element('ul', { class: 'services' }, ...own.map(([name, state]) => element('li', { class: 'rule' }, element('span', { class: 'name' }, name, element('small', {}, state))))) : element('p', {}, 'Nobody yet.')),
    element('section', { class: 'part' },
      element('h2', {}, 'Therapists'),
      therapists.length + waiting.length
        ? element('ul', { class: 'services' }, ...therapists.map((row) => therapistRow(row, (text) => again({ message: text }))),
          ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) })))
        : element('p', {}, 'Nobody yet.'),
      button('Invite a therapist', () => again({ inviting: true }))),
    element('section', { class: 'part' }, element('h2', {}, 'Switched on for'),
      element('div', { class: 'box' }, ...Object.keys(FEATURES).filter((name) => features[name]).map((name) => featureRow(name, features[name])))),
  ], focus);
  say(message);
}

const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.admin) location.replace('/home');
else await draw({ focus: false }).catch((error) => say(explain(error)));
