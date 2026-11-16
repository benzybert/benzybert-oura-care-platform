import { addDays } from "./dates";
import { READINESS_CONTRIBUTOR_KEYS, SLEEP_CONTRIBUTOR_KEYS } from "./doctor-dashboard-detail";
import { CLEAR_EFFECT, SLIGHT_EFFECT } from "./experiments";
import { stdDev } from "./series-math";

/**
 * The member's health score (`/member/score`, Nov 2026): one number for the last four weeks.
 *
 * It is deliberately plain, so a member can check it by hand: each pillar is the average of one of Oura's own
 * 0-100 daily scores (sleep, readiness, activity) over the last 28 days, and the score is the average of the
 * pillars. Nothing else goes in, no weights, no population comparison. Around that number the page shows how it
 * moved against the four weeks before (the experiments' size-of-change thresholds against the member's own
 * day-to-day spread, never a significance test), which of Oura's contributors hold each pillar back, and one next
 * step picked by a fixed rule.
 *
 * Pure: the page passes the member's own rows in. Member-only, computed on read, nothing stored, and not a
 * diagnosis or a medical measure.
 */

/** Four weeks: every weekday counts the same number of times, so weekends do not tilt the number. */
export const SCORE_WINDOW_DAYS = 28;
/** A pillar with fewer scored days than this in the window is still learning and is left out. */
export const MIN_PILLAR_DAYS = 7;
/** The score needs at least this many pillars. */
export const MIN_PILLARS = 2;
/** Oura's own reading of its scores: 85 and up optimal, 70 to 84 good, under 70 pay attention. */
export const STRONG_FROM = 85;
export const STEADY_FROM = 70;
/** Contributors under this are marked: Oura's own "pay attention" line (the same as the Today tab). */
export const LOW_CONTRIBUTOR = 70;
/** How far back the line of the score over time goes. */
export const MAX_SERIES_DAYS = 182;

export const PILLAR_KEYS = ["sleep", "readiness", "activity"] as const;
export type PillarKey = (typeof PILLAR_KEYS)[number];

export const ACTIVITY_CONTRIBUTOR_KEYS = [
  "meet_daily_targets",
  "move_every_hour",
  "recovery_time",
  "stay_active",
  "training_frequency",
  "training_volume",
] as const;

/** Oura's contributor names per pillar, in Oura's order. Labels are in the dictionary (`dataLib.contributors`). */
export const CONTRIBUTOR_KEYS: Record<PillarKey, readonly string[]> = {
  sleep: SLEEP_CONTRIBUTOR_KEYS,
  readiness: READINESS_CONTRIBUTOR_KEYS,
  activity: ACTIVITY_CONTRIBUTOR_KEYS,
};

/** One day's three Oura scores. Activity comes from daily_extras, the other two from daily_metrics. */
export type ScoreDay = { day: string } & Record<PillarKey, number | null>;
/** One day's contributor scores (1 to 100) per pillar. */
export type ContributorDay = { day: string } & Record<PillarKey, Record<string, number> | null>;

export type Band = "strong" | "steady" | "low";
export type Strength = "unknown" | "none" | "slight" | "clear";

export type Pillar = {
  key: PillarKey;
  /** the pillar's 0-100 value (rounded mean of the window), null while it has too few days */
  value: number | null;
  /** scored days in the window */
  days: number;
  /** the same pillar in the four weeks before, and the difference in whole points */
  previous: number | null;
  delta: number | null;
  /** the lowest of the counted pillars */
  lowest: boolean;
};

export type ScoreChange = {
  /** the score of the four weeks before, on the pillars both windows have */
  previous: number | null;
  /** whole points, now minus before */
  delta: number | null;
  /** |change| in the member's own day-to-day standard deviations */
  effect: number | null;
  strength: Strength;
  direction: "up" | "down" | "none";
  /** days with data in the four weeks before (fewer than 28 for a new ring) */
  previousDays: number;
};

export type HealthScore = {
  status: "ready" | "learning" | "none";
  today: string;
  from: string;
  to: string;
  score: number | null;
  band: Band | null;
  pillars: Pillar[];
  /** days in the window with at least one of the three scores */
  daysWithData: number;
  /** how many more scored days until there is a score (status "learning") */
  daysToGo: number | null;
  change: ScoreChange;
  /** how the window's days split by the day's own average of the three scores */
  dayBands: Record<Band, number>;
  /** the score of the 28 days ending on each day, oldest first, from the first day it exists */
  series: Array<{ day: string; value: number }>;
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const meanOf = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const bandOf = (score: number): Band => (score >= STRONG_FROM ? "strong" : score >= STEADY_FROM ? "steady" : "low");

/** The two tables' rows joined by day, oldest first. */
export function mergeScoreDays(
  metrics: Array<{ day: string; sleepScore: number | null; readinessScore: number | null }>,
  extras: Array<{ day: string; activityScore: number | null }>,
): ScoreDay[] {
  const byDay = new Map<string, ScoreDay>();
  const at = (day: string) => {
    let d = byDay.get(day);
    if (!d) byDay.set(day, (d = { day, sleep: null, readiness: null, activity: null }));
    return d;
  };
  for (const m of metrics) {
    const d = at(m.day);
    d.sleep = isNum(m.sleepScore) ? m.sleepScore : null;
    d.readiness = isNum(m.readinessScore) ? m.readinessScore : null;
  }
  for (const e of extras) at(e.day).activity = isNum(e.activityScore) ? e.activityScore : null;
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/**
 * A day's value for a pillar. Today's activity score is still filling up (Oura adds to it with every sync), so
 * it is left out until the day is over; sleep and readiness are final once the night has arrived.
 */
const valueOn = (d: ScoreDay, key: PillarKey, today: string): number | null => (key === "activity" && d.day === today ? null : d[key]);

type WindowPillar = { key: PillarKey; raw: number | null; value: number | null; days: number };
type WindowScore = { from: string; to: string; pillars: WindowPillar[]; score: number | null; daysWithData: number };

/** The pillars and the score of the 28 days ending on `endDay`. */
export function scoreAt(days: ScoreDay[], endDay: string, today: string): WindowScore {
  const from = addDays(endDay, -(SCORE_WINDOW_DAYS - 1));
  const inWindow = days.filter((d) => d.day >= from && d.day <= endDay);
  const pillars = PILLAR_KEYS.map((key): WindowPillar => {
    const vals = inWindow.map((d) => valueOn(d, key, today)).filter(isNum);
    const raw = vals.length >= MIN_PILLAR_DAYS ? meanOf(vals) : null;
    return { key, raw, value: raw === null ? null : Math.round(raw), days: vals.length };
  });
  const counted = pillars.filter((p) => p.value !== null);
  return {
    from,
    to: endDay,
    pillars,
    // the average of the rounded pillars, so the number on the page can be checked by hand
    score: counted.length >= MIN_PILLARS ? Math.round(meanOf(counted.map((p) => p.value as number))) : null,
    daysWithData: inWindow.filter((d) => PILLAR_KEYS.some((k) => isNum(valueOn(d, k, today)))).length,
  };
}

/** One day's own average of the pillars in `keys` (at least two of them). */
function dayAverage(d: ScoreDay, keys: readonly PillarKey[], today: string): number | null {
  const vals = keys.map((k) => valueOn(d, k, today)).filter(isNum);
  return vals.length >= MIN_PILLARS ? meanOf(vals) : null;
}

export function buildHealthScore(rows: ScoreDay[], today: string): HealthScore {
  const days = rows.filter((d) => d.day <= today).sort((a, b) => (a.day < b.day ? -1 : 1));
  const now = scoreAt(days, today, today);
  const before = scoreAt(days, addDays(today, -SCORE_WINDOW_DAYS), today);
  const beforeByKey = new Map(before.pillars.map((p) => [p.key, p]));

  const counted = now.pillars.filter((p) => p.value !== null);
  const lowestKey = now.score === null ? null : ([...counted].sort((a, b) => (a.raw as number) - (b.raw as number))[0]?.key ?? null);
  const pillars: Pillar[] = now.pillars.map((p) => {
    const previous = beforeByKey.get(p.key)?.value ?? null;
    return {
      key: p.key,
      value: p.value,
      days: p.days,
      previous,
      delta: p.value !== null && previous !== null ? p.value - previous : null,
      lowest: p.key === lowestKey,
    };
  });

  // The change is measured on the pillars both windows have, so a pillar that only just started does not look like a jump.
  const common = PILLAR_KEYS.filter((k) => now.pillars.find((p) => p.key === k)?.raw != null && beforeByKey.get(k)?.raw != null);
  const change: ScoreChange = { previous: null, delta: null, effect: null, strength: "unknown", direction: "none", previousDays: before.daysWithData };
  if (now.score !== null && common.length >= MIN_PILLARS) {
    const pick = (w: WindowScore) => w.pillars.filter((p) => common.includes(p.key));
    const nowRaw = meanOf(pick(now).map((p) => p.raw as number));
    const beforeRaw = meanOf(pick(before).map((p) => p.raw as number));
    const nowShown = Math.round(meanOf(pick(now).map((p) => p.value as number)));
    change.previous = Math.round(meanOf(pick(before).map((p) => p.value as number)));
    change.delta = nowShown - change.previous;
    const usual = days.filter((d) => d.day >= before.from && d.day <= before.to).map((d) => dayAverage(d, common, today));
    const sd = stdDev(usual);
    if (sd !== null && sd > 0 && usual.filter(isNum).length >= MIN_PILLAR_DAYS) {
      change.effect = Math.abs(nowRaw - beforeRaw) / sd;
      // a change that rounds to no points is never called a change
      change.strength = change.delta === 0 ? "none" : change.effect >= CLEAR_EFFECT ? "clear" : change.effect >= SLIGHT_EFFECT ? "slight" : "none";
      if (change.strength === "slight" || change.strength === "clear") change.direction = change.delta > 0 ? "up" : "down";
    }
  }

  const dayBands: Record<Band, number> = { strong: 0, steady: 0, low: 0 };
  for (const d of days) {
    if (d.day < now.from) continue;
    const v = dayAverage(d, PILLAR_KEYS, today);
    if (v !== null) dayBands[bandOf(v)] += 1;
  }

  const series: HealthScore["series"] = [];
  const first = days[0]?.day;
  if (first) {
    const start = [first, addDays(today, -(MAX_SERIES_DAYS - 1))].sort().pop() as string;
    for (let day = start; day <= today; day = addDays(day, 1)) {
      const s = scoreAt(days, day, today).score;
      if (s !== null) series.push({ day, value: s });
    }
  }

  const hasAny = days.some((d) => PILLAR_KEYS.some((k) => isNum(d[k])));
  const dayCounts = now.pillars.map((p) => p.days).sort((a, b) => b - a);
  return {
    status: now.score !== null ? "ready" : hasAny ? "learning" : "none",
    today,
    from: now.from,
    to: now.to,
    score: now.score,
    band: now.score === null ? null : bandOf(now.score),
    pillars,
    daysWithData: now.daysWithData,
    daysToGo: now.score !== null || !hasAny ? null : Math.max(1, MIN_PILLAR_DAYS - (dayCounts[MIN_PILLARS - 1] ?? 0)),
    change,
    dayBands,
    series,
  };
}

// ---------------------------------------------------------------------------------------------
// What carries each pillar and what holds it back: Oura's contributors over the same four weeks

export type Driver = {
  pillar: PillarKey;
  key: string;
  /** mean over the window, 1 to 100 */
  value: number;
  days: number;
  low: boolean;
};

/** Each pillar's contributors averaged over the window, lowest first. Today's activity is left out, as in the score. */
export function buildDrivers(rows: ContributorDay[], today: string): Record<PillarKey, Driver[]> {
  const from = addDays(today, -(SCORE_WINDOW_DAYS - 1));
  const inWindow = rows.filter((r) => r.day >= from && r.day <= today);
  const out = { sleep: [], readiness: [], activity: [] } as Record<PillarKey, Driver[]>;
  for (const pillar of PILLAR_KEYS) {
    for (const key of CONTRIBUTOR_KEYS[pillar]) {
      const vals = inWindow
        .filter((r) => !(pillar === "activity" && r.day === today))
        .map((r) => r[pillar]?.[key])
        .filter(isNum);
      if (vals.length < MIN_PILLAR_DAYS) continue;
      const value = Math.round(meanOf(vals));
      out[pillar].push({ pillar, key, value, days: vals.length, low: value < LOW_CONTRIBUTOR });
    }
    out[pillar].sort((a, b) => a.value - b.value);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// What's next: notice the lowest contributor of the lowest pillar, pick the step that fits it, offer to start it

/** Ready-made ways to act on a contributor: a goal idea (self-rewards) and an experiment idea, by template id. */
export type StepIdea = { goal: string | null; experiment: string | null };

/** Used when a pillar has no contributor data. */
export const PILLAR_IDEAS: Record<PillarKey, StepIdea> = {
  sleep: { goal: "sleep-week", experiment: "fixed_bedtime" },
  readiness: { goal: "beat-my-hrv", experiment: "no_alcohol" },
  activity: { goal: "steps-5-of-7", experiment: null },
};

/**
 * Which idea fits which contributor (`pillar.key`). A contributor listed here also has a short tip in the
 * dictionary (`score.next.tips`). Body temperature is left out on purpose: it is not something to act on with a
 * habit, and reading it is a matter for a doctor.
 */
export const DRIVER_IDEAS: Record<string, StepIdea> = {
  "sleep.total_sleep": { goal: "seven-hours-month", experiment: null },
  "sleep.efficiency": { goal: null, experiment: "screens" },
  "sleep.restfulness": { goal: null, experiment: "cool_room" },
  "sleep.rem_sleep": { goal: null, experiment: "no_alcohol" },
  "sleep.deep_sleep": { goal: null, experiment: "caffeine" },
  "sleep.latency": { goal: null, experiment: "screens" },
  "sleep.timing": { goal: "steady-bedtime", experiment: "fixed_bedtime" },
  "readiness.previous_night": { goal: "sleep-week", experiment: null },
  "readiness.sleep_balance": { goal: "seven-hours-month", experiment: null },
  "readiness.resting_heart_rate": { goal: "lower-rhr", experiment: null },
  "readiness.hrv_balance": { goal: "beat-my-hrv", experiment: "no_alcohol" },
  "readiness.recovery_index": { goal: null, experiment: "no_alcohol" },
  "readiness.previous_day_activity": { goal: null, experiment: null },
  "readiness.activity_balance": { goal: null, experiment: null },
  "readiness.sleep_regularity": { goal: "steady-bedtime", experiment: "fixed_bedtime" },
  "activity.meet_daily_targets": { goal: "steps-5-of-7", experiment: null },
  "activity.move_every_hour": { goal: null, experiment: null },
  "activity.recovery_time": { goal: null, experiment: null },
  "activity.stay_active": { goal: "steps-5-of-7", experiment: null },
  "activity.training_frequency": { goal: "move-streak", experiment: null },
  "activity.training_volume": { goal: "move-streak", experiment: null },
};

export const stepKey = (d: Pick<Driver, "pillar" | "key">) => `${d.pillar}.${d.key}`;

export type NextStep =
  | { kind: "none" }
  /** every counted pillar is in Oura's top range: nothing to fix */
  | { kind: "keep" }
  | {
      kind: "focus";
      pillar: PillarKey;
      pillarValue: number;
      /** the lowest contributor of that pillar that a habit can move, when Oura sent contributors */
      driver: Driver | null;
      idea: StepIdea;
    };

/**
 * One next step, by a fixed rule and nothing cleverer: take the lowest pillar; unless it is already in Oura's
 * top range, take its lowest contributor that has a tip, and the ready idea that fits it.
 */
export function nextStep(score: HealthScore, drivers: Record<PillarKey, Driver[]>): NextStep {
  if (score.status !== "ready") return { kind: "none" };
  const lowest = score.pillars.find((p) => p.lowest);
  if (!lowest || lowest.value === null) return { kind: "none" };
  if (lowest.value >= STRONG_FROM) return { kind: "keep" };
  const driver = drivers[lowest.key].find((d) => stepKey(d) in DRIVER_IDEAS) ?? null;
  return {
    kind: "focus",
    pillar: lowest.key,
    pillarValue: lowest.value,
    driver,
    idea: driver ? (DRIVER_IDEAS[stepKey(driver)] as StepIdea) : PILLAR_IDEAS[lowest.key],
  };
}

/** Which pillar a goal's metric (self-rewards) or an experiment's deciding metric belongs to. */
export const METRIC_PILLAR: Record<string, PillarKey> = {
  sleep_score: "sleep",
  total_sleep_hours: "sleep",
  bedtime: "sleep",
  readiness_score: "readiness",
  average_hrv: "readiness",
  lowest_heart_rate: "readiness",
  steps: "activity",
  sleepScore: "sleep",
  totalSleepHours: "sleep",
  deepSleepMinutes: "sleep",
  sleepEfficiency: "sleep",
  averageHrv: "readiness",
  lowestHeartRate: "readiness",
  readinessScore: "readiness",
};
