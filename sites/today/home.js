import { $, button, day, element, heading, linkTo, show } from './dom.mjs';
import { explain, logOut, post, signedIn } from './server.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const door = (name, line, href) => element('li', { class: 'rule' }, element('span', { class: 'name' }, name, element('small', {}, line)), linkTo('Open', href, 'pill', { 'aria-label': `Open ${name}` }));

/* Who sees my nights, with a question before it stops: agreeing again needs a new link. */
function sharingRow(link) {
  const row = element('li', { class: 'rule' });
  const plain = () => row.replaceChildren(element('span', { class: 'name' }, link.name, element('small', {}, `Since ${day(link.since)}`)), button('Stop', () => { ask(); row.querySelector('button').focus(); }, 'pill', { 'aria-label': `Stop sharing with ${link.name}` }));
  const ask = () => row.replaceChildren(element('div', { class: 'part' },
    element('p', {}, `${link.name} will stop seeing your nights right away. You’ll keep getting them in My nights until you disconnect Oura there. To share again, you’ll need a new link.`),
    element('div', { class: 'buttons' },
      button('Stop sharing', async (event) => {
        event.currentTarget.disabled = true;
        try { await post('/api/patients', { action: 'stop', id: link.id }); await draw(true); say(`You stopped sharing with ${link.name}.`); } catch (error) { plain(); say(explain(error)); }
      }, 'pill solid'),
      button('Keep sharing', () => { plain(); row.querySelector('button').focus(); }, 'pill'))));
  plain();
  return row;
}

async function draw(focus) {
  const me = await signedIn();
  if (me.patient && !me.onboarded) return location.replace('/onboarding');
  const doors = [
    (me.therapist || me.patient || me.oura.state !== 'none') && door('My nights', { connected: 'From your Oura ring', again: 'Oura has to be connected again', none: 'Connect your Oura ring' }[me.oura.state], '/nights'),
    me.therapist && door('Patients', 'Who joined, and new invites', '/patients'),
    me.therapist && me.features.includes('message_rules') && door('Message rules', 'Who gets a WhatsApp, and when', '/messages'),
    me.admin && door('Manage', 'Who joined, and what is switched on', '/manage'),
  ].filter(Boolean);
  show(view, [
    heading(`Hello, ${me.name.split(' ')[0]}`),
    doors.length > 0 && element('ul', { class: 'services' }, ...doors),
    me.patient && element('section', { class: 'part' }, element('h2', {}, 'Who sees your nights'),
      me.sharing.length ? element('ul', { class: 'services' }, ...me.sharing.map(sharingRow)) : element('p', {}, 'Nobody. You’re not sharing with anyone.')),
    !doors.length && element('p', { class: 'sub' }, 'Open the personal link from your therapist to join.'),
    element('div', { class: 'stack' }, element('p', { class: 'account' }, `Signed in as ${me.email}`), button('Log out', () => logOut().catch((error) => say(explain(error))), 'textlink')),
  ], focus);
}
await draw(false).catch((error) => say(explain(error)));
