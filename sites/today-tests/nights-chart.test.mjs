import { describe, expect, it } from 'vitest';
import { amount, measureOf, reading, series } from '../today/nights-chart.mjs';
import { addDays } from '../today/rules.mjs';

const DAY = '2026-12-23';
const nightsOf = (bedTimes) => bedTimes.map((bedTime, i) => ({ day: addDays(DAY, i - bedTimes.length + 1), bedTime, hrv: 40 + (i % 2) * 4 }));
const latest = (bedTimes, id = 'bedTime') => reading(series(nightsOf(bedTimes), id).at(-1), measureOf(id));
const around = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? 20 : -20)); // 23:40 and 00:20

describe('a patient’s bedtime', () => {
  it('is a time on the clock', () => {
    expect([-30, 0, 425, 1500].map((value) => amount(value, measureOf('wakeTime')))).toEqual(['23:30', '00:00', '07:05', '01:00']);
  });
  it('averages across midnight, and says earlier or later', () => {
    expect(latest([...around(20), 90])).toBe('Later than their usual, 23:39 to 00:21');
    expect(latest([...around(20), -90])).toBe('Earlier than their usual, 23:39 to 00:21');
    expect(latest([...around(20), 0])).toBe('Within their usual, 23:39 to 00:21');
  });
});

describe('a new patient', () => {
  it('gets a provisional usual, and nothing is called above or below it, under 14 nights', () => {
    expect(latest([...around(6), 90])).toBe('Too few nights to know their usual');
    expect(latest([...around(13), 90])).toMatch(/^Provisional usual, from 13 nights: 23:\d\d to 00:\d\d$/);
    expect(latest([...around(14), 90])).toMatch(/^Later than their usual/);
    expect(latest(around(10), 'hrv')).toMatch(/^Provisional usual, from 9 nights: \d+ to \d+ ms$/);
  });
});
