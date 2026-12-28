/* My nights: the signed-in person's own ring. Connecting goes through Oura's page and comes back here (?oura). */
import { $, button, element, heading, show } from './dom.mjs';
import { explain, get, post, signedIn } from './server.mjs';
import { latestNight, nightsView } from './nights-view.mjs';

const view = $('view'), say = (text) => { $('status').textContent = text; };
let mine;

const press = (work) => async (event) => { const pressed = event.currentTarget; pressed.disabled = true; try { await work(); } catch (error) { draw({ focus: true, problem: explain(error) }); } };
const connect = press(async () => location.assign((await post('/api/oura', { action: 'connect' })).url));
const disconnect = press(async () => { await post('/api/oura', { action: 'disconnect' }); mine = await get('/api/oura'); draw({ focus: true }); say('Oura is disconnected.'); });

function draw({ focus = false, problem = '' } = {}) {
  const { oura: { state }, nights } = mine, connected = state === 'connected';
  const warning = problem || (state === 'again' ? 'No new nights are arriving. Connect Oura again.' : !connected && nights.length ? 'No new nights are arriving: Oura isn’t connected.' : '');
  $('sheet').classList.toggle('wide', nights.length > 0);
  say('');
  show(view, [
    heading(me.therapist && state === 'none' && !nights.length ? 'Connect your own ring' : 'My nights'), // the words of the row on the home page
    element('p', { class: 'sub' }, nights.length ? latestNight(nights) : connected ? 'No nights yet. They show up after your ring syncs.' : 'HRV, heart rate and sleep from your Oura ring, night by night.'),
    warning && element('p', { class: 'warn' }, warning),
    !connected && element('div', { class: 'stack' }, button('Connect Oura', connect)),
    ...nightsView(nights, 'your'),
    connected && element('div', { class: 'stack' }, button('Disconnect Oura', disconnect, 'textlink')),
  ], focus);
}

const me = await signedIn().catch((error) => { say(explain(error)); throw error; });
if (!me.therapist && !me.patient && me.oura.state === 'none') location.replace('/home');
else try {
  mine = await get('/api/oura');
  const back = new URLSearchParams(location.search).has('oura');
  if (back) history.replaceState(null, '', '/nights');
  draw({ problem: back && mine.oura.state !== 'connected' ? explain({ code: 'oura_failed' }) : '' });
  if (mine.oura.state === 'connected') { // what we have shows at once, and Oura is asked for anything newer behind it
    const before = JSON.stringify(mine);
    await post('/api/oura', { action: 'refresh' });
    mine = await get('/api/oura');
    if (JSON.stringify(mine) !== before) draw();
  }
} catch (error) { if (!mine) say(explain(error)); }
