// What a patient agrees to, word for word, in the languages of the invitation page. Both say the same thing: change
// them together. The version is saved with each agreement and tells which text was read, so change its date whenever
// that text changes, and say in COVERS which numbers the new text names. A lawyer has not checked these texts: see
// "Before a real patient" in docs/MESSAGES.md.
//
// The text names only the numbers this therapist's business gets, and the saved version says which they were:
// "2026-12-25:hrv,sleepHours". Without a list it was all five. A therapist never sees a number that isn't in it.
const MEASURES = ['hrv', 'lowestHeartRate', 'sleepHours', 'sleepScore', 'readinessScore'];
const COVERS = { '2026-12-25': MEASURES, '2026-12-28-he': MEASURES };

const TEXTS = {
  he: {
    date: '2026-12-28-he',
    words: { hrv: 'שונות קצב הלב (HRV)', lowestHeartRate: 'הדופק הנמוך ביותר', sleepHours: 'שעות השינה', sleepScore: 'ציון השינה', readinessScore: 'ציון המוכנות (Readiness)' },
    count: ['שום מספר', 'מספר אחד', 'שני מספרים', 'שלושה מספרים', 'ארבעה מספרים', 'חמישה מספרים'],
    each: 'לכל לילה', and: ' ו',
    sees: [
      '60 הלילות שלפני חיבור Oura, וכל לילה אחרי החיבור.',
      'האם ה־Oura שלך מחובר, ומתי הגיעו ממנו נתונים בפעם האחרונה.',
    ],
    limits: [
      'שום דבר אחר מ־Oura, וגם לא חשבון Google שלך.',
      'אף אחד לא עוקב אחרי הלילות שלך בזמן אמת. במקרה חירום יש להתקשר למספר החירום המקומי.',
      'אפשר להפסיק את השיתוף בכל רגע. זה נכנס לתוקף מיד.',
    ],
  },
  en: {
    date: '2026-12-25',
    words: { hrv: 'HRV', lowestHeartRate: 'lowest heart rate', sleepHours: 'hours of sleep', sleepScore: 'sleep score', readinessScore: 'readiness score' },
    count: ['No numbers', 'One number', 'Two numbers', 'Three numbers', 'Four numbers', 'Five numbers'],
    each: 'for each night', and: ' and ',
    sees: [
      'The 60 nights before you connect Oura, and every night after that.',
      'Whether your Oura is connected, and when it last sent data.',
    ],
    limits: [
      'Nothing else from Oura, and not your Google account.',
      'Nobody watches your nights live. In an emergency, call your local emergency number.',
      'You can stop sharing at any time. It works right away.',
    ],
  },
};

/* The agreement for a therapist whose business gets these numbers, in every language. */
function agreementFor(gets) {
  const measures = MEASURES.filter((id) => gets.includes(id));
  return Object.fromEntries(Object.entries(TEXTS).map(([language, { date, words, count, each, and, sees, limits }]) => {
    const names = measures.map((id) => words[id]), list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')}${and}${names.at(-1)}`;
    return [language, {
      version: measures.length === MEASURES.length ? date : `${date}:${measures.join(',')}`,
      sees: [`${count[measures.length]} ${each}: ${list}.`, ...sees],
      limits,
    }];
  }));
}

/* The numbers a saved agreement covers. A version we don't know covers nothing. */
function covered(version) {
  const [date, list] = String(version).split(':'), all = Object.hasOwn(COVERS, date) ? COVERS[date] : [];
  return list === undefined ? all : all.filter((id) => list.split(',').includes(id));
}

module.exports = { MEASURES, agreementFor, covered };
