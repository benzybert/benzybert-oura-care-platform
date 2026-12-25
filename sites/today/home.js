import { $, button, day, element, heading, isToday, linkTo, nightDate, show } from './dom.mjs';
import { explain, logOut, post, signedIn } from './server.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
const door = (name, line, href) => element('li', { class: 'rule' }, element('span', { class: 'name' }, name, element('small', {}, line)), linkTo('Open', href, 'pill', { 'aria-label': `Open ${name}` }));

/* Who sees my nights, with a question before it stops: agreeing again needs a new link. */
function sharingRow(link) {
  const row = element('li', { class: 'rule' });
  const plain = () => row.replaceChildren(element('span', { class: 'name' }, link.name, element('small', {}, `Since ${day(link.since)}`)), button('Stop', () => { ask(); row.querySelector('button').focus(); }, 'pill', { 'aria-label': `Stop sharing with ${link.name}` }));
  const ask = () => row.replaceChildren(element('div', { class: 'part' },
    element('p', {}, `${link.name} will stop seeing your nights right away. To share again, you’ll need a new link from them.`),
    element('div', { class: 'buttons' },
      button('Stop sharing', async (event) => {
        event.currentTarget.disabled = true;
        try { await post('/api/patients', { action: 'stop', id: link.id }); await draw(true); say(`You stopped sharing with ${link.name}.`); } catch (error) { plain(); say(explain(error)); }
      }, 'pill solid'),
      button('Keep sharing', () => { plain(); row.querySelector('button').focus(); }, 'pill'))));
  plain();
  return row;
}

/* The person's own ring. Connecting goes through Oura's page and comes back by way of /onboarding. */
function ouraRow({ state, lastNight }) {
  const line = state === 'none' ? 'Not connected' : state === 'again' ? 'Oura stopped sending. Connect it again.' : !lastNight ? 'Connected. No nights yet' : isToday(lastNight) ? 'Connected. Last night is in' : `Connected. Latest night: ${nightDate(lastNight)}`;
  const act = (work) => async (event) => { const pressed = event.currentTarget; pressed.disabled = true; say(''); try { await work(); } catch (error) { pressed.disabled = false; say(explain(error)); } };
  return element('li', { class: 'rule' }, element('span', { class: 'name' }, 'Oura', element('small', {}, line)),
    state === 'connected'
      ? button('Disconnect', act(async () => { await post('/api/oura', { action: 'disconnect' }); await draw(true); say('Oura is disconnected. No new nights will arrive. The ones already here stay.'); }), 'pill', { 'aria-label': 'Disconnect Oura' })
      : button('Connect', act(async () => location.assign((await post('/api/oura', { action: 'connect' })).url)), 'pill solid', { 'aria-label': 'Connect Oura' }));
}

/* The admin sees no patients until they are a therapist too, so the page says so where Patients will be. */
const joinRow = () => element('li', { class: 'rule' }, element('span', { class: 'name' }, 'Patients', element('small', {}, 'For therapists. Do you see patients too?')),
  button('Join as a therapist', async (event) => {
    const pressed = event.currentTarget;
    pressed.disabled = true; say('');
    try { await post('/api/invites', { action: 'join' }); await draw(true); say('You’re a therapist here now. Open Patients to invite someone.'); } catch (error) { pressed.disabled = false; say(explain(error)); }
  }, 'pill solid'));

async function draw(focus) {
  const me = await signedIn();
  if (me.patient && !me.onboarded) return location.replace('/onboarding');
  const doors = [
    me.therapist ? door('Patients', 'Who joined, and new invites', '/patients') : me.admin && joinRow(),
    me.therapist && door('Message rules', 'Who gets a WhatsApp, and when', '/messages'),
    me.admin && door('Therapists', 'Who works here, and new invites', '/therapists'),
    me.admin && door('Message settings', 'On or off, quiet hours, limits', '/messages#admin'),
  ].filter(Boolean);
  show(view, [
    heading(`Hello, ${me.name.split(' ')[0]}`),
    doors.length > 0 && element('ul', { class: 'services' }, ...doors),
    me.patient && element('section', { class: 'part' }, element('h2', {}, 'Your nights'), element('ul', { class: 'services' }, ouraRow(me.oura))),
    me.patient && element('section', { class: 'part' }, element('h2', {}, 'Who sees your nights'),
      me.sharing.length ? element('ul', { class: 'services' }, ...me.sharing.map(sharingRow)) : element('p', {}, 'Nobody. You’re not sharing with anyone.')),
    !doors.length && !me.patient && element('p', { class: 'sub' }, 'Open the personal link from your therapist to join.'),
    element('div', { class: 'stack' }, element('p', { class: 'account' }, `Signed in as ${me.email}`), button('Log out', () => logOut().catch((error) => say(explain(error))), 'textlink')),
  ], focus);
  return me;
}
const me = await draw(false).catch((error) => say(explain(error)));
// The page shows what we know at once, and asks Oura for anything newer behind it.
if (me?.oura?.state === 'connected') await post('/api/oura', { action: 'refresh' }).then(({ changed }) => changed && draw(false), () => {});
if (new URLSearchParams(location.search).has('oura')) {
  history.replaceState(null, '', '/home');
  say(me?.oura?.state === 'connected' ? 'Oura is connected.' : 'Oura didn’t connect. Try again, and leave the box for your daily data ticked.');
}
