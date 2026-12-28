// What a patient agrees to, word for word. The version is saved with each agreement, so change the date
// whenever the text changes, and say in COVERS which numbers the new text names. A lawyer has not checked this
// text: see "Before a real patient" in docs/MESSAGES.md.
//
// The text names only the numbers this therapist's business gets, and the saved version says which they were:
// "2026-12-25:hrv,sleepHours". Without a list it was all five. A therapist never sees a number that isn't in it.
const DATE = '2026-12-25';
const WORDS = { hrv: 'HRV', lowestHeartRate: 'lowest heart rate', sleepHours: 'hours of sleep', sleepScore: 'sleep score', readinessScore: 'readiness score' };
const MEASURES = Object.keys(WORDS);
const COVERS = { '2026-12-25': MEASURES };

const COUNT = ['No numbers', 'One number', 'Two numbers', 'Three numbers', 'Four numbers', 'Five numbers'];
const sentence = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/* The agreement for a therapist whose business gets these numbers. */
function agreementFor(gets) {
  const measures = MEASURES.filter((id) => gets.includes(id));
  return {
    version: measures.length === MEASURES.length ? DATE : `${DATE}:${measures.join(',')}`,
    sees: [
      `${COUNT[measures.length]} for each night: ${sentence(measures.map((id) => WORDS[id]))}.`,
      'The 60 nights before you connect Oura, and every night after that.',
      'Whether your Oura is connected, and when it last sent data.',
    ],
    limits: [
      'Nothing else from Oura, and not your Google account.',
      'Nobody watches your nights live. In an emergency, call your local emergency number.',
      'You can stop sharing at any time. It works right away.',
    ],
  };
}

/* The numbers a saved agreement covers. A version we don't know covers nothing. */
function covered(version) {
  const [date, list] = String(version).split(':'), all = Object.hasOwn(COVERS, date) ? COVERS[date] : [];
  return list === undefined ? all : all.filter((id) => list.split(',').includes(id));
}

module.exports = { MEASURES, agreementFor, covered };
