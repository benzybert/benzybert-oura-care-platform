import { describe, expect, it } from "vitest";
import { MESSAGES, addDays, deliveryTime, describeCondition, ruleProblems, runRules, settingsProblems, usualRange } from "../today/rules.mjs";
import { samplePatients } from "../today/sample-patients.mjs";

const DAY = "2026-12-23";
const settings = { on: true, quietFrom: 21 * 60, quietTo: 8 * 60, maxPerDay: 1 };
const condition = (over = {}) => ({ measure: "hrv", comparison: "above", value: 60, nights: 1, ...over });
const rule = (over = {}) => ({ trigger: "new_night", conditions: [condition()], recipients: ["patient", "therapist"], channel: "whatsapp", message: "new_update", ...over });
/** nights ending on DAY; null leaves the measure out, undefined leaves the whole night out */
const nightsOf = (values, over = {}) =>
  values.flatMap((hrv, i) => (hrv === undefined ? [] : [{ day: addDays(DAY, i - values.length + 1), arrivedAt: 9 * 60, hrv, ...over }]));
const last = (r, nights, s = settings) => runRules({ rules: [r], settings: s, nights }).at(-1).results[0];

describe("a number", () => {
  it("does not count the exact number as above or below", () => {
    expect(last(rule(), nightsOf([61])).sends).toBe(true);
    expect(last(rule(), nightsOf([60])).sends).toBe(false);
    const below = rule({ conditions: [condition({ comparison: "below" })] });
    expect(last(below, nightsOf([59])).sends).toBe(true);
    expect(last(below, nightsOf([60])).sends).toBe(false);
  });
  it("compares the number it shows", () => {
    const result = last(rule(), nightsOf([60.4]));
    expect(result.sends).toBe(false);
    expect(result.reasons[0].text).toBe("HRV was 60 ms, not above 60 ms.");
  });
  it("never sends on a missing value", () => {
    const below = rule({ conditions: [condition({ comparison: "below" })] });
    expect(last(below, nightsOf([null]))).toMatchObject({ sends: false, reasons: [{ met: false, text: "HRV is missing for this night." }] });
  });
});

describe("the person's own usual", () => {
  const above = rule({ conditions: [condition({ comparison: "above_usual", value: undefined })] });
  const flat = [40, 44, 40, 44, 40, 44, 40];
  it("is the average give or take one standard deviation, without the night itself", () => {
    const nights = nightsOf([...flat, 200]);
    expect(usualRange(new Map(nights.map((n) => [n.day, n])), DAY, "hrv")).toMatchObject({ lo: 40, hi: 44, provisional: true });
    expect(last(above, nights).sends).toBe(true);
    expect(last(above, nightsOf([...flat, 44])).sends).toBe(false);
  });
  it("is provisional until it rests on 14 nights", () => {
    const usual = (n) => usualRange(new Map(nightsOf([...Array(n).fill(40), 40]).map((night) => [night.day, night])), DAY, "hrv");
    expect(usual(6)).toBeNull();
    expect(usual(13)).toMatchObject({ nights: 13, provisional: true });
    expect(usual(14)).toMatchObject({ nights: 14, provisional: false });
    expect(last(above, nightsOf([...flat, 200])).reasons[0].text).toBe("HRV was 200 ms, above their usual (40 to 44, provisional: from 7 nights).");
  });
  it("needs 7 earlier nights", () => {
    const result = last(above, nightsOf([...flat.slice(1), 200]));
    expect(result.sends).toBe(false);
    expect(result.reasons[0].text).toBe("Too few nights to know their usual HRV (needs 7).");
  });
  it("ignores nights older than 28 days", () => {
    const old = flat.map((hrv, i) => ({ day: addDays(DAY, -40 + i), arrivedAt: 540, hrv }));
    expect(last(above, [...old, ...nightsOf([200])]).sends).toBe(false);
  });
});

describe("nights in a row", () => {
  const three = rule({ conditions: [condition({ nights: 3 })] });
  it("needs every night", () => {
    expect(last(three, nightsOf([61, 62, 63])).sends).toBe(true);
    expect(last(three, nightsOf([61, 50, 63]))).toMatchObject({ sends: false, reasons: [{ text: "HRV was above 60 ms on 2 of the last 3 nights." }] });
  });
  it("is broken by a night without data", () => {
    expect(last(three, nightsOf([61, 62, undefined, 63]))).toMatchObject({ sends: false, reasons: [{ text: "HRV was above 60 ms on 2 of the last 3 nights, with 1 missing." }] });
  });
});

describe("several conditions", () => {
  const both = rule({ conditions: [condition(), condition({ measure: "sleepHours", comparison: "below", value: 6 })] });
  it("all have to be true, and each says why", () => {
    expect(last(both, nightsOf([64], { sleepHours: 5.5 })).sends).toBe(true);
    const result = last(both, nightsOf([64], { sleepHours: 7 }));
    expect(result.sends).toBe(false);
    expect(result.reasons.map((r) => r.met)).toEqual([true, false]);
  });
});

describe("anything broken does not send", () => {
  it.each([
    ["no rule", null],
    ["unknown trigger", rule({ trigger: "full_moon" })],
    ["a name every object has", rule({ trigger: "constructor" })],
    ["unknown measure", rule({ conditions: [condition({ measure: "mood" })] })],
    ["unknown comparison", rule({ conditions: [condition({ comparison: "toString" })] })],
    ["no number", rule({ conditions: [condition({ value: null })] })],
    ["not a number", rule({ conditions: [condition({ value: Number.NaN })] })],
    ["text for a number", rule({ conditions: [condition({ value: "60" })] })],
    ["a number out of range", rule({ conditions: [condition({ value: 0 })] })],
    ["zero nights", rule({ conditions: [condition({ nights: 0 })] })],
    ["no conditions", rule({ conditions: [] })],
    ["a condition that is not there", rule({ conditions: [null] })],
    ["four conditions", rule({ conditions: Array(4).fill(condition()) })],
    ["nobody to send to", rule({ recipients: [] })],
    ["an unknown person", rule({ recipients: ["patient", "employer"] })],
    ["the same person twice", rule({ recipients: ["patient", "patient"] })],
    ["unknown channel", rule({ channel: "fax" })],
    ["unknown message", rule({ message: "other" })],
  ])("%s", (_name, broken) => {
    expect(ruleProblems(broken).length).toBeGreaterThan(0);
    expect(last(broken, nightsOf([99]))).toMatchObject({ sends: false, stopped: "rule" });
  });
  it.each([
    ["missing", null],
    ["no quiet hours set", { ...settings, quietFrom: Number.NaN }],
    ["no daily limit", { ...settings, maxPerDay: 0 }],
    ["a switch that is not yes or no", { ...settings, on: "yes" }],
  ])("settings: %s", (_name, broken) => {
    expect(settingsProblems(broken).length).toBeGreaterThan(0);
    expect(last(rule(), nightsOf([99]), broken)).toMatchObject({ sends: false, stopped: "settings" });
  });
});

describe("the admin's limits", () => {
  it("sends nothing while Messages is off, and still says what the rule found", () => {
    expect(last(rule(), nightsOf([64]), { ...settings, on: false })).toMatchObject({ sends: false, matched: true, stopped: "off", deliveries: [] });
  });
  it("holds a message until quiet hours end", () => {
    expect(deliveryTime(settings, DAY, 7 * 60)).toEqual({ day: DAY, minute: 480, delayed: true });
    expect(deliveryTime(settings, DAY, 8 * 60)).toEqual({ day: DAY, minute: 480, delayed: false });
    expect(deliveryTime(settings, DAY, 20 * 60 + 59).delayed).toBe(false);
    expect(deliveryTime(settings, DAY, 21 * 60)).toEqual({ day: "2026-12-24", minute: 480, delayed: true });
  });
  it("handles quiet hours inside one day, and none at all", () => {
    expect(deliveryTime({ quietFrom: 780, quietTo: 900 }, DAY, 800)).toEqual({ day: DAY, minute: 900, delayed: true });
    expect(deliveryTime({ quietFrom: 780, quietTo: 900 }, DAY, 900).delayed).toBe(false);
    expect(deliveryTime({ quietFrom: 0, quietTo: 0 }, DAY, 0).delayed).toBe(false);
  });
  it("counts messages per person per day, over all rules", () => {
    const run = (maxPerDay) => runRules({ rules: [rule({ recipients: ["patient"] }), rule()], settings: { ...settings, maxPerDay }, nights: nightsOf([64, 65]) });
    for (const night of run(1)) {
      expect(night.results[1].deliveries).toMatchObject([{ recipient: "patient", sends: false }, { recipient: "therapist", sends: true }]);
    }
    expect(run(2).at(-1).results[1].deliveries.every((d) => d.sends)).toBe(true);
  });
  it("counts a held message on the day it goes out", () => {
    const nights = [{ day: addDays(DAY, -1), arrivedAt: 22 * 60, hrv: 64 }, { day: DAY, arrivedAt: 9 * 60, hrv: 64 }];
    const [late, next] = runRules({ rules: [rule()], settings, nights });
    expect(late.results[0].deliveries[0]).toMatchObject({ sends: true, day: DAY, minute: 480 });
    expect(next.results[0].sends).toBe(false);
  });
});

describe("what people read", () => {
  it("has no numbers and no health words", () => {
    for (const texts of Object.values(MESSAGES)) for (const text of Object.values(texts)) expect(text).not.toMatch(/\d|hrv|heart|sleep|score/i);
  });
  it("describes a condition", () => {
    expect(describeCondition(condition())).toBe("HRV is above 60 ms");
    expect(describeCondition(condition({ measure: "sleepHours", comparison: "below_usual", nights: 3 }))).toBe("Sleep is below their usual, 3 nights in a row");
  });
});

describe("the nights it looks at", () => {
  it("covers the last 30 days only, and copes with no nights", () => {
    expect(runRules({ rules: [rule()], settings, nights: nightsOf(Array(50).fill(64)) })).toHaveLength(30);
    expect(runRules({ rules: [rule()], settings, nights: [] })).toEqual([]);
  });
  it("sample patients are always the same, and show why the usual matters", () => {
    expect(samplePatients(DAY)).toEqual(samplePatients(DAY));
    const sends = (r) => samplePatients(DAY).map((p) => runRules({ rules: [r], settings, nights: p.nights }).filter((n) => n.results[0].sends).length);
    expect(sends(rule())).toEqual([1, 30, 0]);
    expect(Math.max(...sends(rule({ conditions: [condition({ comparison: "above_usual" })] })))).toBeLessThan(15);
  });
});
