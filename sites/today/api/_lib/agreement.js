// What a patient agrees to, word for word, in the languages of the invitation page. Both say the same thing: change
// them together. The version is saved with each agreement and tells which text was read, so change it whenever that
// text changes. A lawyer has not checked these texts: see "Before a real patient" in docs/MESSAGES.md.
module.exports = {
  he: {
    version: '2026-12-28-he',
    sees: [
      'חמישה מספרים לכל לילה: שונות קצב הלב (HRV), הדופק הנמוך ביותר, שעות השינה, ציון השינה וציון המוכנות (Readiness).',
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
    version: '2026-12-25',
    sees: [
      'Five numbers for each night: HRV, lowest heart rate, hours of sleep, sleep score and readiness score.',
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
