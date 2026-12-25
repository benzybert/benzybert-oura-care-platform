import { $, button, element, heading, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { inviteForm, linkBox, waitingRow } from './people.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.therapist) location.replace('/home');

async function draw({ message = '', link = null, inviting = false, focus = true } = {}) {
  const { patients, waiting } = await get('/api/patients');
  const again = (options) => draw(options).catch((error) => say(explain(error)));
  show(view, [
    heading('Patients'),
    element('p', { class: 'sub' }, 'Only you see the names you write here.'),
    link && linkBox(link, say),
    patients.length + waiting.length === 0 && !link && !inviting && element('p', { class: 'note' }, 'Nobody yet. Invite your first patient.'),
    patients.length + waiting.length > 0 && element('ul', { class: 'services' },
      ...patients.map((row) => element('li', { class: 'rule' }, element('span', { class: 'name' }, row.name, element('small', {}, row.stopped ? 'Stopped sharing' : 'Joined')))),
      ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) }))),
    inviting
      ? inviteForm({ kind: 'patient', label: 'Their name, as you know them', hint: 'Only you see it. The patient doesn’t.', say, done: (made) => again({ link: made }), cancel: () => again() })
      : element('div', { class: 'stack' }, button('Invite a patient', () => again({ inviting: true }), link ? 'cta light' : 'cta')),
  ], focus);
  if (inviting) view.querySelector('input').focus();
  if (link) view.querySelector('h2').focus();
  say(message);
}
if (me.therapist) await draw({ focus: false }).catch((error) => say(explain(error)));
