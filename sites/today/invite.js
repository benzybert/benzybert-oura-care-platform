/* A personal link: who sent it, then Google, then the terms and the decision. The secret is after the #
   in the address, so it never reaches a server log. It is taken out of the address bar as soon as it is read. */
import { $, button, element, heading, linkTo, show } from './dom.mjs';
import { OFF, explain, get, logOut, post, toGoogle } from './server.mjs';

const KEPT = 'today_invite', LANGUAGE = 'today_invite_language', view = $('view');
const say = (text) => { $('status').textContent = text; };
const token = (() => {
  const fromLink = location.hash.slice(1);
  if (fromLink) sessionStorage.setItem(KEPT, fromLink);
  if (location.hash || location.search) history.replaceState(null, '', '/invite');
  return sessionStorage.getItem(KEPT) ?? '';
})();

/* ---- the words ---- a patient reads Hebrew, or English with one press. What they agree to comes from the server. */
const name = (text) => `\u2068${text}\u2069`; // keeps an English name or address in its place inside a Hebrew line
const TEXT = {
  he: {
    title: 'ההזמנה שלך ל־today', other: 'English', google: 'המשך עם Google', toSite: 'חזרה לאתר', toToday: 'מעבר ל־today', again: 'לנסות שוב',
    invited: (from) => `קיבלת הזמנה ל־today מ־${name(from)}`, asks: 'הבקשה: לראות את הלילות שלך מ־Oura.', next: 'במסך הבא כתוב מה בדיוק יהיה גלוי. שום דבר לא משותף בלי ההסכמה שלך.',
    share: (from) => `לשתף את הלילות שלך עם ${name(from)}?`, only: 'רק אם זה מתאים לך.', sees: (from) => `מה יהיה גלוי ל־${name(from)}`, limits: 'טוב לדעת',
    agree: 'אני מסכים/ה', notNow: 'לא עכשיו', account: (email) => `החשבון המחובר: ${name(email)}. `, notYou: 'לא שלך?', changed: 'הטקסט השתנה בזמן הקריאה. צריך לקרוא אותו שוב.',
    nothing: 'לא קרה כלום', notShared: 'הלילות שלך לא משותפים. אם דעתך תשתנה, אפשר לפתוח שוב את הקישור.', logOut: 'התנתקות', back: 'חזרה',
    gone: 'הקישור הזה כבר לא פעיל', goneWhy: 'כבר השתמשו בו, או שעברו 14 הימים שלו. אפשר לבקש קישור חדש ממי ששלח אותו.',
    off: 'ההזמנות עדיין לא פעילות', offWhy: 'שום דבר לא נשלח ולא נשמר.', trouble: 'ההזמנה שלך',
    explain: (error) => (error.code === 'offline' ? 'אין חיבור. כדאי לבדוק את האינטרנט ולנסות שוב.' : 'זה לא הצליח. אפשר לנסות שוב.'),
  },
  en: {
    title: 'Your invitation to today', other: 'עברית', google: 'Continue with Google', toSite: 'Back to the site', toToday: 'Go to today', again: 'Try again',
    invited: (from) => `${from} invited you to today`, asks: 'They ask to see your nights from Oura.', next: 'Next, you’ll read what they would see. Nothing is shared until you agree.',
    share: (from) => `Share your nights with ${from}?`, only: 'Only if you want to.', sees: (from) => `What ${from} will see`, limits: 'Good to know',
    agree: 'I agree', notNow: 'Not now', account: (email) => `Signed in as ${email}. `, notYou: 'Not you?', changed: 'The text changed while you were reading. Please read it again.',
    nothing: 'Nothing happened', notShared: 'Your nights are not shared. If you change your mind, open the link again.', logOut: 'Log out', back: 'Go back',
    gone: 'This link doesn’t work anymore', goneWhy: 'It was already used, or its 14 days are over. Ask the person who sent it for a new one.',
    off: 'Invitations aren’t switched on yet', offWhy: 'Nothing was sent or saved.', trouble: 'Your invitation',
    explain,
  },
};
let chosen = sessionStorage.getItem(LANGUAGE) === 'en' ? 'en' : 'he', t = TEXT[chosen];

/* Draws a screen: `draw(t)` returns its parts. A therapist's screens are in English, like the pages they go on to;
   the others can be switched, and are drawn again in the other language. */
function screen(draw, { focus = true, english = false } = {}) {
  const language = english ? 'en' : chosen, root = document.documentElement;
  t = TEXT[language];
  root.lang = language; root.dir = language === 'he' ? 'rtl' : 'ltr'; document.title = t.title;
  const other = chosen === 'he' ? 'en' : 'he';
  show(view, [...draw(), !english && button(t.other, () => { chosen = other; sessionStorage.setItem(LANGUAGE, chosen); say(''); screen(draw); }, 'textlink language', { lang: other })], focus);
}

const list = (title, items) => element('section', { class: 'box' }, element('h2', {}, title), element('ul', {}, ...items.map((text) => element('li', {}, text))));
const working = (work) => async (event) => {
  const pressed = event.currentTarget;
  pressed.disabled = true; say('');
  try { await work(); } catch (error) { pressed.disabled = false; if (error.code === 'invite_gone') return gone(); if (error.code === 'own_invite') return start(); say(t.explain(error)); }
};
const googleButton = () => { const google = button(t.google, working(() => toGoogle(token))); google.prepend($('google-mark').content.cloneNode(true)); return google; };
const account = (me) => element('p', { class: 'account' }, t.account(me.email), button(t.notYou, working(async () => { await post('/api/auth', { action: 'logout' }); await start(); }), 'textlink'));

function gone(me) {
  sessionStorage.removeItem(KEPT);
  screen(() => [heading(t.gone), element('p', { class: 'sub' }, t.goneWhy),
    element('div', { class: 'stack' }, me?.signedIn ? linkTo(t.toToday, '/home') : linkTo(t.toSite, '/'))]);
}

/* The person who made the link opened it. It isn't used up, and somebody else on this device can still join with it. */
function own(me) {
  screen(() => [heading('This is a link you made'),
    element('p', { class: 'sub' }, 'It’s for the person you’re inviting, and it still works. Send it to them.'),
    element('div', { class: 'stack' }, linkTo('Go to today', '/home')), account(me)], { english: true });
}

function intro(invite) {
  if (invite.kind === 'therapist') return screen(() => [
    heading(`${invite.from} invited you as a therapist`),
    element('p', { class: 'sub' }, 'You’ll invite patients, and see the nights they share with you.'),
    element('div', { class: 'stack' }, googleButton(), element('p', { class: 'note' }, 'You decide on the next screen.'))], { focus: false, english: true });
  screen(() => [heading(t.invited(invite.from)), element('p', { class: 'sub' }, t.asks),
    element('div', { class: 'stack' }, googleButton(), element('p', { class: 'note' }, t.next))], { focus: false });
}

function decide(invite, me) {
  if (invite.kind === 'therapist') return screen(() => [
    heading('Join as a therapist?'),
    element('p', { class: 'sub' }, `${invite.from} invited you. You’ll invite patients, and see the nights they share with you.`),
    element('div', { class: 'stack' }, button('Join', working(() => accept(invite, '/patients?invite'))), button(t.notNow, () => later(invite, me), 'textlink')),
    account(me)], { english: true });
  screen(() => {
    const agreement = invite.agreement[chosen]; // the text on the screen is the one that is agreed to
    return [heading(t.share(invite.from)), element('p', { class: 'sub' }, t.only),
      list(t.sees(invite.from), agreement.sees), list(t.limits, agreement.limits),
      element('div', { class: 'stack' },
        button(t.agree, working(async () => {
          try { await accept(invite, '/onboarding', agreement.version); } catch (error) {
            if (error.code !== 'agreement_changed') throw error;
            decide(await get('/api/invites?action=mine'), me);
            say(t.changed);
          }
        })),
        button(t.notNow, () => later(invite, me), 'textlink')),
      account(me)];
  });
}
async function accept(invite, next, agreement) {
  await post('/api/invites', { action: 'accept', id: invite.id, agreement });
  sessionStorage.removeItem(KEPT);
  location.assign(next);
}

function later(invite, me) {
  const therapist = invite.kind === 'therapist';
  screen(() => [heading(t.nothing), element('p', { class: 'sub' }, therapist ? 'If you change your mind, open the link again.' : t.notShared),
    element('div', { class: 'stack' }, button(t.logOut, working(() => logOut())), button(t.back, () => decide(invite, me), 'textlink'))], { english: therapist });
}

/* Signed in: the link is tied to this account, and the decision is next. Not signed in: who is asking, and Google. */
async function start() {
  let me = OFF;
  try {
    me = await get('/api/me');
    if (!me.configured) return screen(() => [heading(t.off), element('p', { class: 'sub' }, t.offWhy), element('div', { class: 'stack' }, linkTo(t.toSite, '/'))], { focus: false });
    if (!me.signedIn) return intro(await post('/api/invites', { action: 'look', token }));
    if (token) await post('/api/invites', { action: 'take', token }).catch((error) => { if (error.code !== 'invite_gone') throw error; });
    decide(await get('/api/invites?action=mine'), me);
  } catch (error) {
    if (error.code === 'own_invite') return own(me);
    if (error.code === 'invite_gone') return gone(me);
    screen(() => [heading(t.trouble), element('p', { class: 'sub' }, t.explain(error)), element('div', { class: 'stack' }, button(t.again, () => location.reload()))], { focus: false });
  }
}
await start();
