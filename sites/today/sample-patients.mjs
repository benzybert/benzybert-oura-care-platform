/* Made-up patients for trying a rule. The nights are generated from fixed seeds, so they are always the
   same; only the dates move with the day they are asked for. Nobody real is in here. */
import { addDays } from './rules.mjs';

const NIGHTS = 65; // 30 to look at, and enough before them to know the person's usual

const PEOPLE = [
  { id: 'a', name: 'Sample patient A', seed: 11, hrv: 45, spread: 5, heart: 56, sleep: 7.1, last: { hrv: 64, lowestHeartRate: 53, sleepHours: 7.8, sleepScore: 86, readinessScore: 88 } },
  { id: 'b', name: 'Sample patient B', seed: 23, hrv: 86, spread: 7, heart: 47, sleep: 7.6, last: { hrv: 66, lowestHeartRate: 53, sleepHours: 6.1, sleepScore: 68, readinessScore: 64 } },
  { id: 'c', name: 'Sample patient C', seed: 37, hrv: 33, spread: 4, heart: 63, sleep: 6.2, gaps: 0.2, last: { hrv: 31, lowestHeartRate: 65, sleepHours: 5.4, sleepScore: 61, readinessScore: 66 } },
];

function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nightsOf(person, endDay) {
  const next = random(person.seed), wobble = () => next() + next() + next() - 1.5; // about -1 to 1
  const score = (value) => Math.round(Math.min(97, Math.max(35, value)));
  const nights = [];
  for (let back = NIGHTS - 1; back >= 0; back -= 1) {
    const w = wobble() * 1.6, s = wobble(), arrivedAt = 390 + Math.floor(next() * 210), skipped = next() < (person.gaps ?? 0);
    if (back && skipped) continue;
    const sleepHours = Math.round((person.sleep + s * 1.3) * 10) / 10;
    nights.push({
      day: addDays(endDay, -back), arrivedAt,
      hrv: Math.round(person.hrv + w * person.spread), lowestHeartRate: Math.round(person.heart - w * 2.5), sleepHours,
      sleepScore: score(76 + (sleepHours - 7) * 9 + w * 3), readinessScore: score(77 + w * 7 + s * 4),
      ...(back === 0 ? { ...person.last, arrivedAt: 432 } : {}),
    });
  }
  return nights;
}

export const samplePatients = (endDay) => PEOPLE.map((person) => ({ id: person.id, name: person.name, nights: nightsOf(person, endDay) }));
