import { $, button, element, heading, show } from './dom.mjs';
import { explain, get, signedIn } from './server.mjs';
import { inviteForm, linkScreen, waitingRow } from './people.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.admin) location.replace('/home');

async function draw({ message = '', link = null, inviting = false, focus = true } = {}) {
  const again = (options) => draw(options).catch((error) => say(explain(error)));
  if (link) { say(''); return show(view, linkScreen(link, { say, done: () => again() }), true); }
  if (inviting) {
    say('');
    show(view, [heading('Invite a therapist'), inviteForm({ kind: 'therapist', label: 'Their name', hint: 'So you can recognise the link in this list.', say, done: (made) => again({ link: made }), cancel: () => again() })]);
    return view.querySelector('input').focus();
  }
  const { joined, waiting } = await get('/api/invites?action=therapists');
  show(view, [
    heading('Therapists'),
    element('p', { class: 'sub' }, 'They invite their own patients.'),
    joined.length + waiting.length === 0 && element('p', { class: 'note' }, 'Nobody yet.'),
    joined.length + waiting.length > 0 && element('ul', { class: 'services' },
      ...joined.map((row) => element('li', { class: 'rule' }, element('span', { class: 'name' }, row.name, element('small', {}, 'Joined')))),
      ...waiting.map((row) => waitingRow(row, { say, made: (made) => again({ link: made }), changed: (text) => again({ message: text }) }))),
    element('div', { class: 'stack' }, button('Invite a therapist', () => again({ inviting: true }))),
  ], focus);
  say(message);
}
if (me.admin) await draw({ focus: false }).catch((error) => say(explain(error)));
