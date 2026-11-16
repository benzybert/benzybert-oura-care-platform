import { describe, expect, it } from "vitest";
import { addDays } from "./dates";
import { experimentTemplates } from "./experiments";
import {
  CONTRIBUTOR_KEYS,
  DRIVER_IDEAS,
  MAX_SERIES_DAYS,
  METRIC_PILLAR,
  MIN_PILLAR_DAYS,
  PILLAR_IDEAS,
  PILLAR_KEYS,
  SCORE_WINDOW_DAYS,
  bandOf,
  buildDrivers,
  buildHealthScore,
  mergeScoreDays,
  nextStep,
  scoreAt,
  stepKey,
  type ContributorDay,
  type ScoreDay,
} from "./health-score";
import { score as dict } from "./i18n/dict/score";
import { PRIMARY_METRIC_KEYS } from "./experiments";
import { SELF_REWARD_METRICS, selfRewardTemplates } from "./self-rewards";

const TODAY = "2026-11-16";

/** `n` days ending today (oldest first), each with the same three scores unless `at` says otherwise. */
function days(n: number, at: (i: number, day: string) => Partial<ScoreDay> = () => ({}), end = TODAY): ScoreDay[] {
  return Array.from({ length: n }, (_, k) => {
    const i = n - 1 - k; // days ago
    const day = addDays(end, -i);
    return { day, sleep: 80, readiness: 76, activity: 64, ...at(i, day) };
  });
}

describe("mergeScoreDays", () => {
  it("joins the two tables by day, oldest first, and drops anything that is not a number", () => {
    const merged = mergeScoreDays(
      [
        { day: "2026-11-02", sleepScore: 70, readinessScore: null },
        { day: "2026-11-01", sleepScore: 81, readinessScore: 77 },
      ],
      [
        { day: "2026-11-01", activityScore: 60 },
        { day: "2026-11-03", activityScore: Number.NaN },
      ],
    );
    expect(merged).toEqual([
      { day: "2026-11-01", sleep: 81, readiness: 77, activity: 60 },
      { day: "2026-11-02", sleep: 70, readiness: null, activity: null },
      { day: "2026-11-03", sleep: null, readiness: null, activity: null },
    ]);
  });
});

describe("the score", () => {
  it("is the plain average of the three pillars, each the average of its Oura score over 28 days", () => {
    const s = buildHealthScore(days(40), TODAY);
    expect(s.status).toBe("ready");
    expect(s.pillars.map((p) => [p.key, p.value])).toEqual([
      ["sleep", 80],
      ["readiness", 76],
      ["activity", 64],
    ]);
    // (80 + 76 + 64) / 3 = 73.33
    expect(s.score).toBe(73);
    expect(s.band).toBe("steady");
    expect(s.from).toBe(addDays(TODAY, -27));
    expect(s.to).toBe(TODAY);
    expect(s.daysWithData).toBe(SCORE_WINDOW_DAYS);
  });

  it("can be checked by hand: it averages the rounded pillars the page shows", () => {
    // sleep alternates 80/81 -> 80.5 -> 81; readiness 75.5 -> 76; activity 63.5 -> 64 (27 full days) => (81 + 76 + 64) / 3
    const rows = days(28, (i) => ({ sleep: i % 2 ? 80 : 81, readiness: i % 2 ? 75 : 76, activity: i % 2 ? 63 : 64 }));
    const s = buildHealthScore(rows, TODAY);
    const shown = s.pillars.map((p) => p.value as number);
    expect(s.score).toBe(Math.round(shown.reduce((a, b) => a + b, 0) / shown.length));
  });

  it("only counts days inside the window", () => {
    const rows = days(60, (i) => (i >= 28 ? { sleep: 20, readiness: 20, activity: 20 } : {}));
    expect(buildHealthScore(rows, TODAY).score).toBe(73);
  });

  it("leaves today's activity out until the day is over", () => {
    const rows = days(28, (i) => (i === 0 ? { activity: 5 } : {}));
    const s = buildHealthScore(rows, TODAY);
    const activity = s.pillars.find((p) => p.key === "activity");
    expect(activity?.value).toBe(64);
    expect(activity?.days).toBe(27);
    // sleep and readiness of today are final and count
    expect(s.pillars.find((p) => p.key === "sleep")?.days).toBe(28);
  });

  it("leaves a pillar out while it has fewer than the minimum days, and says so", () => {
    const rows = days(28, (i) => (i >= MIN_PILLAR_DAYS - 1 ? { activity: null } : {}));
    const s = buildHealthScore(rows, TODAY);
    const activity = s.pillars.find((p) => p.key === "activity");
    // today's activity is not counted, so one day short of the minimum
    expect(activity?.days).toBe(MIN_PILLAR_DAYS - 2);
    expect(activity?.value).toBeNull();
    expect(s.score).toBe(78); // (80 + 76) / 2
    expect(s.pillars.find((p) => p.lowest)?.key).toBe("readiness");
  });

  it("needs two pillars: one alone is still learning", () => {
    const rows = days(10, () => ({ readiness: null, activity: null }));
    const s = buildHealthScore(rows, TODAY);
    expect(s.status).toBe("learning");
    expect(s.score).toBeNull();
    expect(s.band).toBeNull();
    expect(s.daysToGo).toBe(MIN_PILLAR_DAYS);
  });

  it("counts down the days until there is a score", () => {
    const s = buildHealthScore(days(4), TODAY);
    expect(s.status).toBe("learning");
    // sleep and readiness have 4 days each, so 3 more
    expect(s.daysToGo).toBe(3);
    expect(buildHealthScore(days(7), TODAY).status).toBe("ready");
  });

  it("says there is nothing when no score exists at all", () => {
    expect(buildHealthScore([], TODAY).status).toBe("none");
    expect(buildHealthScore(days(5, () => ({ sleep: null, readiness: null, activity: null })), TODAY).status).toBe("none");
  });

  it("ignores days after today", () => {
    const rows = [...days(28), { day: addDays(TODAY, 1), sleep: 0, readiness: 0, activity: 0 }];
    expect(buildHealthScore(rows, TODAY).score).toBe(73);
  });

  it("reads the bands as Oura reads its own scores", () => {
    expect(bandOf(85)).toBe("strong");
    expect(bandOf(84)).toBe("steady");
    expect(bandOf(70)).toBe("steady");
    expect(bandOf(69)).toBe("low");
  });

  it("marks the lowest counted pillar", () => {
    const s = buildHealthScore(days(28), TODAY);
    expect(s.pillars.filter((p) => p.lowest).map((p) => p.key)).toEqual(["activity"]);
  });
});

describe("the change against the four weeks before", () => {
  /** earlier weeks around `before`, recent weeks around `now`, with a day-to-day swing of about ±`swing` */
  const shifted = (before: number, now: number, swing: number) =>
    days(56, (i) => {
      const wobble = (i % 4) - 1.5; // -1.5, -0.5, 0.5, 1.5
      const v = (i >= 28 ? before : now) + wobble * swing;
      return { sleep: v, readiness: v, activity: v };
    });

  it("is unknown without earlier days", () => {
    const s = buildHealthScore(days(28), TODAY);
    expect(s.change.strength).toBe("unknown");
    expect(s.change.previous).toBeNull();
    expect(s.pillars.every((p) => p.previous === null && p.delta === null)).toBe(true);
  });

  it("calls a small move 'the same', inside the member's own day-to-day swing", () => {
    const s = buildHealthScore(shifted(74, 75, 6), TODAY);
    expect(s.change.delta).toBe(1);
    expect(s.change.strength).toBe("none");
    expect(s.change.direction).toBe("none");
  });

  it("calls a middling move a tendency and a large one clear, with the direction", () => {
    const slight = buildHealthScore(shifted(70, 75, 6), TODAY);
    expect(slight.change.strength).toBe("slight");
    expect(slight.change.direction).toBe("up");
    const clear = buildHealthScore(shifted(82, 70, 6), TODAY);
    expect(clear.change.strength).toBe("clear");
    expect(clear.change.direction).toBe("down");
    expect(clear.change.previous).toBe(82);
    expect(clear.change.delta).toBe(-12);
    expect(clear.pillars.every((p) => p.delta === -12)).toBe(true);
  });

  it("never calls a change that rounds to no points a change", () => {
    const s = buildHealthScore(shifted(75, 75.2, 0.1), TODAY);
    expect(s.change.delta).toBe(0);
    expect(s.change.strength).toBe("none");
  });

  it("compares only the pillars both periods have, so a new pillar does not look like a jump", () => {
    // activity scores exist only in the recent four weeks, and they are low
    const rows = days(56, (i) => (i >= 28 ? { activity: null } : { activity: 40 }));
    const s = buildHealthScore(rows, TODAY);
    expect(s.score).toBe(65); // (80 + 76 + 40) / 3
    expect(s.change.previous).toBe(78); // sleep and readiness only
    expect(s.change.delta).toBe(0); // on sleep and readiness nothing moved
    expect(s.pillars.find((p) => p.key === "activity")?.delta).toBeNull();
  });

  it("tells how many days the earlier period really has", () => {
    expect(buildHealthScore(days(44), TODAY).change.previousDays).toBe(16);
  });
});

describe("the days behind the score", () => {
  it("splits the window's days by the day's own average", () => {
    const rows = days(28, (i) => (i < 5 ? { sleep: 90, readiness: 90, activity: 90 } : i < 8 ? { sleep: 60, readiness: 60, activity: 60 } : {}));
    const s = buildHealthScore(rows, TODAY);
    // days 0..4 strong (today counts on sleep and readiness alone), 5..7 low, the other 20 steady
    expect(s.dayBands).toEqual({ strong: 5, steady: 20, low: 3 });
  });

  it("skips days with fewer than two scores", () => {
    const rows = days(28, (i) => (i === 3 ? { readiness: null, activity: null } : {}));
    const s = buildHealthScore(rows, TODAY);
    expect(s.dayBands.strong + s.dayBands.steady + s.dayBands.low).toBe(27);
  });
});

describe("the score over time", () => {
  it("starts on the first day a score exists and ends today", () => {
    const s = buildHealthScore(days(20), TODAY);
    expect(s.series[0]?.day).toBe(addDays(TODAY, -(20 - MIN_PILLAR_DAYS)));
    expect(s.series[s.series.length - 1]).toEqual({ day: TODAY, value: 73 });
    expect(s.series).toHaveLength(20 - MIN_PILLAR_DAYS + 1);
  });

  it("matches the score of the window that ends on each day", () => {
    const rows = days(60, (i) => ({ sleep: 60 + (i % 9), readiness: 70 + (i % 5), activity: 50 + (i % 7) }));
    const s = buildHealthScore(rows, TODAY);
    for (const p of [s.series[0], s.series[20], s.series[s.series.length - 1]]) {
      expect(p?.value).toBe(scoreAt(rows, p?.day as string, TODAY).score);
    }
  });

  it("goes back at most half a year", () => {
    const s = buildHealthScore(days(400), TODAY);
    expect(s.series).toHaveLength(MAX_SERIES_DAYS);
    expect(s.series[0]?.day).toBe(addDays(TODAY, -(MAX_SERIES_DAYS - 1)));
  });
});

describe("contributors", () => {
  const rows = (n: number, at: (i: number) => Partial<ContributorDay> = () => ({})): ContributorDay[] =>
    Array.from({ length: n }, (_, k) => {
      const i = n - 1 - k;
      return {
        day: addDays(TODAY, -i),
        sleep: { total_sleep: 88, efficiency: 92, timing: 55, deep_sleep: 71 },
        readiness: { hrv_balance: 66, body_temperature: 40, resting_heart_rate: 90 },
        activity: { stay_active: 80, training_frequency: 48 },
        ...at(i),
      };
    });

  it("averages each contributor over the window, lowest first, and marks those under 70", () => {
    const d = buildDrivers(rows(28), TODAY);
    expect(d.sleep.map((x) => [x.key, x.value, x.low])).toEqual([
      ["timing", 55, true],
      ["deep_sleep", 71, false],
      ["total_sleep", 88, false],
      ["efficiency", 92, false],
    ]);
    expect(d.readiness[0]).toMatchObject({ key: "body_temperature", value: 40, low: true });
    expect(d.activity.map((x) => x.key)).toEqual(["training_frequency", "stay_active"]);
  });

  it("leaves out a contributor with too few days, and today's unfinished activity", () => {
    const d = buildDrivers(
      rows(28, (i) => (i >= 5 ? { sleep: { total_sleep: 88 } } : i === 0 ? { activity: { stay_active: 1, training_frequency: 1 } } : {})),
      TODAY,
    );
    expect(d.sleep.map((x) => x.key)).toEqual(["total_sleep"]);
    expect(d.activity.find((x) => x.key === "stay_active")).toMatchObject({ value: 80, days: 27 });
  });

  it("ignores names Oura does not list and days outside the window", () => {
    const d = buildDrivers(
      rows(40, (i): Partial<ContributorDay> => (i >= 28 ? { sleep: { timing: 1, total_sleep: 1, efficiency: 1, deep_sleep: 1 } } : { sleep: { timing: 55, made_up: 3 } })),
      TODAY,
    );
    expect(d.sleep).toEqual([{ pillar: "sleep", key: "timing", value: 55, days: 28, low: true }]);
  });
});

describe("what's next", () => {
  const drivers = (over: Partial<ReturnType<typeof buildDrivers>> = {}) => ({
    sleep: [{ pillar: "sleep" as const, key: "timing", value: 55, days: 28, low: true }],
    readiness: [
      { pillar: "readiness" as const, key: "body_temperature", value: 40, days: 28, low: true },
      { pillar: "readiness" as const, key: "hrv_balance", value: 66, days: 28, low: true },
    ],
    activity: [{ pillar: "activity" as const, key: "training_frequency", value: 48, days: 27, low: true }],
    ...over,
  });

  it("takes the lowest contributor of the lowest pillar, with the ready idea that fits it", () => {
    const step = nextStep(buildHealthScore(days(28), TODAY), drivers());
    expect(step).toEqual({
      kind: "focus",
      pillar: "activity",
      pillarValue: 64,
      driver: { pillar: "activity", key: "training_frequency", value: 48, days: 27, low: true },
      idea: { goal: "move-streak", experiment: null },
    });
  });

  it("skips body temperature, which is not a habit to work on", () => {
    const rows = days(28, () => ({ readiness: 50 }));
    const step = nextStep(buildHealthScore(rows, TODAY), drivers());
    expect(step.kind === "focus" && step.driver?.key).toBe("hrv_balance");
    expect(step.kind === "focus" && step.idea).toEqual({ goal: "beat-my-hrv", experiment: "no_alcohol" });
  });

  it("falls back to the pillar's own idea when Oura sent no contributors", () => {
    const step = nextStep(buildHealthScore(days(28), TODAY), drivers({ activity: [] }));
    expect(step).toMatchObject({ kind: "focus", pillar: "activity", driver: null, idea: PILLAR_IDEAS.activity });
  });

  it("suggests nothing to fix when every pillar is in Oura's top range", () => {
    const rows = days(28, () => ({ sleep: 90, readiness: 88, activity: 86 }));
    expect(nextStep(buildHealthScore(rows, TODAY), drivers())).toEqual({ kind: "keep" });
  });

  it("has nothing to say before there is a score", () => {
    expect(nextStep(buildHealthScore(days(3), TODAY), drivers())).toEqual({ kind: "none" });
  });
});

describe("the ideas and tips behind a next step", () => {
  const goalIds = selfRewardTemplates("en").map((t) => t.id);
  const experimentIds = experimentTemplates("en").map((t) => t.id);

  it("points only at goal and experiment ideas that exist", () => {
    for (const idea of [...Object.values(DRIVER_IDEAS), ...Object.values(PILLAR_IDEAS)]) {
      if (idea.goal) expect(goalIds).toContain(idea.goal);
      if (idea.experiment) expect(experimentIds).toContain(idea.experiment);
    }
  });

  it("covers every Oura contributor except body temperature, and nothing else", () => {
    const all = PILLAR_KEYS.flatMap((pillar) => CONTRIBUTOR_KEYS[pillar].map((key) => stepKey({ pillar, key })));
    expect(Object.keys(DRIVER_IDEAS).sort()).toEqual(all.filter((k) => k !== "readiness.body_temperature").sort());
  });

  it("has a tip for each of them in English and in Hebrew", () => {
    for (const locale of ["en", "he"] as const) {
      expect(Object.keys(dict[locale].next.tips).sort()).toEqual(Object.keys(DRIVER_IDEAS).sort());
      for (const tip of Object.values(dict[locale].next.tips)) expect(tip.length).toBeGreaterThan(20);
    }
    // the Hebrew tips are translations, not the English ones showing through
    for (const key of Object.keys(DRIVER_IDEAS)) expect(dict.he.next.tips[key]).not.toBe(dict.en.next.tips[key]);
  });

  it("knows the pillar of every goal metric and every deciding metric of an experiment", () => {
    for (const metric of [...SELF_REWARD_METRICS, ...PRIMARY_METRIC_KEYS]) expect(PILLAR_KEYS).toContain(METRIC_PILLAR[metric]);
  });
});

describe("the wording", () => {
  it("keeps the sign in front of the digits in both languages", () => {
    expect(dict.en.change.clear(-4, 78)).toBe("−4 against the four weeks before (78): a clear drop.");
    expect(dict.en.change.slight(3, 70)).toContain("+3 against");
    expect(dict.he.change.clear(-4, 78)).toContain("‎−4‎");
    expect(dict.he.pillars.vsBefore(2)).toContain("‎+2‎");
    expect(dict.en.pillars.vsBefore(0)).toBe("Same as the four weeks before");
  });

  it("writes ranges with words, never with a dash between two numbers", () => {
    const strings = (v: unknown): string[] =>
      typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
    for (const locale of ["en", "he"] as const) {
      for (const s of strings(dict[locale])) expect(s, s).not.toMatch(/\d\s?[-–—]\s?\d/);
    }
  });
});
