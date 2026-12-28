/* A list of people and the personal links still waiting: the therapist's patients, and the admin's therapists. */
import { button, element, heading, isToday, linkTo, nightDate } from './dom.mjs';
import { explain, post } from './server.mjs';

/* How far somebody who joined has come, in words. */
const latest = (last) => (isToday(last) ? 'Last night is in' : `Latest night: ${nightDate(last)}`);
export const patientState = ({ stopped, oura }) => (stopped ? 'Stopped sharing' : oura.state === 'none' ? 'Joined. Oura not connected yet' : oura.state === 'again' ? 'Oura has to be connected again' : oura.lastNight ? latest(oura.lastNight) : 'Oura connected, no nights yet');
export const inviteState = ({ expired, opened }) => (expired ? 'Link expired' : opened ? 'Opened the link, not joined yet' : 'Invited, not joined yet');

/* A finished link, alone on the screen, with the ways to pass it on. The person who made it sends it: the server sends nothing. */
export function linkScreen({ name, kind, from, link, days }, { say, done }) {
  // A patient reads Hebrew first, like the page the link opens. The marks around the name keep the line in order.
  const text = kind === 'patient' ? `שלום, זו הזמנה אישית מ־\u2068${from}\u2069 להצטרף ל־today.\nלפתיחת ההזמנה:\n${link}` : `I’m inviting you to today. Open this link to join: ${link}`;
  return [heading(`Send this link to ${name}`), element('section', { class: 'box' },
    element('p', { class: 'link' }, link),
    element('div', { class: 'buttons' },
      button('Copy link', async () => { try { await navigator.clipboard.writeText(link); say('Link copied.'); } catch { say('Press and hold the link to copy it.'); } }, 'pill solid'),
      linkTo('Send on WhatsApp', `https://wa.me/?text=${encodeURIComponent(text)}`, 'pill', { target: '_blank', rel: 'noopener noreferrer' })),
    element('p', { class: 'note', style: 'text-align: start' }, `It works once, for ${days} days. Send it only to ${name}: whoever opens it first can join.`)),
  element('div', { class: 'stack' }, button('Done', done, 'cta light'))];
}

export function inviteForm({ kind, business, label, hint, done, cancel, say }) {
  const input = element('input', { class: 'control', type: 'text', maxlength: '60', autocomplete: 'off', required: true });
  const send = element('button', { class: 'cta', type: 'submit' }, 'Create link');
  return element('form', { class: 'box', novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { input.setAttribute('aria-invalid', 'true'); input.focus(); return say('Write a name first.'); }
    send.disabled = true; say('');
    try { done({ name, ...await post('/api/invites', { action: 'create', kind, name, business }) }); } catch (error) { send.disabled = false; say(explain(error)); }
  } }, element('label', { class: 'field' }, label, input, element('small', {}, hint)), send, button('Cancel', cancel, 'textlink'));
}

/* A link that nobody has used yet: make a new one (the old stops working), or cancel it. */
export function waitingRow(row, { made, changed, say }) {
  const act = (work) => async (event) => { const pressed = event.currentTarget; pressed.disabled = true; say(''); try { await work(); } catch (error) { pressed.disabled = false; say(explain(error)); } };
  return element('li', { class: 'rule' },
    element('span', { class: 'name' }, row.name, element('small', {}, inviteState(row))),
    element('span', { class: 'buttons' },
      button('New link', act(async () => made({ name: row.name, ...await post('/api/invites', { action: 'renew', id: row.id }) })), 'pill', { 'aria-label': `New link for ${row.name}` }),
      button('Cancel', act(async () => { await post('/api/invites', { action: 'cancel', id: row.id }); await changed(`The link for ${row.name} doesn’t work anymore.`); }), 'textlink', { 'aria-label': `Cancel the link for ${row.name}` })));
}
