import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MEASURE_IDS, TYPES } from '../today/businesses.mjs';
import { MEASURES } from '../today/rules.mjs';

const agreement = createRequire(import.meta.url)('../today/api/_lib/agreement.js');

describe('the agreement and the kinds of business', () => {
  it('names the same numbers everywhere', () => {
    expect(MEASURE_IDS).toEqual(Object.keys(MEASURES));
    expect(agreement.MEASURES).toEqual(MEASURE_IDS);
  });

  it('names only what the business gets, and its version says what that was', () => {
    const all = agreement.agreementFor(MEASURE_IDS), two = agreement.agreementFor(['sleepHours', 'hrv', 'bloodPressure']);
    expect(all.sees[0]).toBe('Five numbers for each night: HRV, lowest heart rate, hours of sleep, sleep score and readiness score.');
    expect(agreement.covered(all.version)).toEqual(MEASURE_IDS); // fails when the date changes and COVERS wasn't updated
    expect(two.sees[0]).toBe('Two numbers for each night: HRV and hours of sleep.');
    expect(agreement.agreementFor(['hrv']).sees[0]).toBe('One number for each night: HRV.');
    expect(agreement.covered(two.version)).toEqual(['hrv', 'sleepHours']);
    expect(two.version).not.toBe(all.version);
  });

  it('covers nothing when the version is unknown or broken', () => {
    for (const version of ['2020-01-01', '2020-01-01:hrv', '2026-12-25:', '2026-12-25:weight', '', null, 'constructor']) expect(agreement.covered(version)).toEqual([]);
  });

  it('starts every kind with numbers that exist, and never lists one of them as missing', () => {
    for (const { label, gets, missing } of Object.values(TYPES)) {
      expect(label).toBeTruthy();
      expect(gets.length).toBeGreaterThan(0);
      expect(gets.every((id) => MEASURE_IDS.includes(id))).toBe(true);
      expect(missing.filter((text) => Object.values(MEASURES).some((m) => m.label === text))).toEqual([]);
    }
  });
});
