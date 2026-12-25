/* A personal link: who sent it and what it asks for, then Google, then the decision. The secret is after the #
   in the address, so it never reaches a server log. It is taken out of the address bar as soon as it is read. */
import { $, button, element, heading, linkTo, show } from './dom.mjs';
import { OFF, explain, get, logOut, post, toGoogle } from './server.mjs';

const KEPT = 'today_invite', view = $('view');
const say = (text) => { $('status').textContent = text; };
const token = (() => {
  const fromLink = location.hash.slice(1);
  if (fromLink) sessionStorage.setItem(KEPT, fromLink);
  if (location.hash || location.search) history.replaceState(null, '', '/invite');
  return sessionStorage.getItem(KEPT) ?? '';
})();

const list = (title, items) => element('section', { class: 'box' }, element('h2', {}, title), element('ul', {}, ...items.map((text) => element('li', {}, text))));
const terms = ({ from, agreement }) => [list(`What ${from} will see`, agreement.sees), list('Good to know', agreement.limits)];
const working = (work) => async (event) => {
  const pressed = event.currentTarget;
  pressed.disabled = true; say('');
  try { await work(); } catch (error) { pressed.disabled = false; if (error.code === 'invite_gone') return gone(); say(explain(error)); }
};

function gone(me) {
  sessionStorage.removeItem(KEPT);
  show(view, [heading('This link doesn’t work anymore'),
    element('p', { class: 'sub' }, 'It was already used, or its 14 days are over. Ask the person who sent it for a new one.'),
    element('div', { class: 'stack' }, me?.signedIn ? linkTo('Go to today', '/home') : linkTo('Back to the site', '/'))], true);
}

function intro(invite) {
  const patient = invite.kind === 'patient', google = button('Continue with Google', working(() => toGoogle(token)));
  google.prepend($('google-mark').content.cloneNode(true));
  show(view, [
    heading(patient ? `${invite.from} invited you to today` : `${invite.from} invited you as a therapist`),
    element('p', { class: 'sub' }, patient ? 'They ask to see your nights from Oura.' : 'You’ll invite patients, and see the nights they share with you.'),
    ...(patient ? terms(invite) : []),
    element('div', { class: 'stack' }, google, element('p', { class: 'note' }, patient ? 'You decide on the next screen. Nothing is shared yet.' : 'You decide on the next screen.')),
  ]);
}

function decide(invite, me) {
  const patient = invite.kind === 'patient';
  show(view, [
    heading(patient ? `Share your nights with ${invite.from}?` : 'Join as a therapist?'),
    element('p', { class: 'sub' }, patient ? 'Only if you want to.' : `${invite.from} invited you. You’ll invite patients, and see the nights they share with you.`),
    ...(patient ? terms(invite) : []),
    element('div', { class: 'stack' },
      button(patient ? 'I agree' : 'Join', working(async () => {
        try { await post('/api/invites', { action: 'accept', id: invite.id, agreement: invite.agreement?.version }); } catch (error) {
          if (error.code !== 'agreement_changed') throw error;
          decide(await get('/api/invites?action=mine'), me);
          return say('The text changed while you were reading. Please read it again.');
        }
        sessionStorage.removeItem(KEPT);
        location.assign(patient ? '/onboarding' : '/home');
      })),
      button('Not now', () => later(patient), 'textlink')),
    element('p', { class: 'account' }, `Signed in as ${me.email}. `, button('Not you?', working(async () => { await post('/api/auth', { action: 'logout' }); await start(true); }), 'textlink')),
  ], true);
}

function later(patient) {
  show(view, [heading('Nothing happened'),
    element('p', { class: 'sub' }, patient ? 'Your nights are not shared. If you change your mind, open the link again.' : 'If you change your mind, open the link again.'),
    element('div', { class: 'stack' }, button('Log out', working(() => logOut())), button('Go back', () => start(true), 'textlink'))], true);
}

/* Signed in: the link is tied to this account, and the decision is next. Not signed in: who is asking, and Google. */
async function start() {
  try {
    const me = await get('/api/me');
    if (!me.configured) return show(view, [heading('Invitations aren’t switched on yet'), element('p', { class: 'sub' }, 'Nothing was sent or saved.'), element('div', { class: 'stack' }, linkTo('Back to the site', '/'))]);
    if (!me.signedIn) return intro(await post('/api/invites', { action: 'look', token }));
    if (token) await post('/api/invites', { action: 'take', token }).catch((error) => { if (error.code !== 'invite_gone') throw error; });
    decide(await get('/api/invites?action=mine'), me);
  } catch (error) {
    if (error.code === 'invite_gone') return gone(await get('/api/me').catch(() => OFF));
    show(view, [heading('Your invitation'), element('p', { class: 'sub' }, explain(error)), element('div', { class: 'stack' }, button('Try again', () => location.reload()))]);
  }
}
await start();
