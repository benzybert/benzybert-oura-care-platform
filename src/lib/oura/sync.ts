import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { schema, type Db } from "../../db";
import { hasActiveConsent } from "../consent";
import { addDays, todayInIsrael } from "../dates";
import { evaluateAlerts } from "../alerts";
import { runHeartWatch } from "../heart/watch";
import { BEDTIME_REWARD_KIND, evaluateBedtimeConsistency, lastCompletedWeek } from "../rewards";
import type { DayMetric } from "../types";
import { OuraAuthError, fetchCollection, fetchOptional } from "./client";
import { usableAccessToken } from "./token";
import { ouraAccountHash } from "./account";
import { isSyncStale } from "./cooldown";
import {
  dailyActivityItem,
  dailyReadinessItem,
  dailySleepItem,
  dailyStressItem,
  mapToDayMetrics,
  sleepPeriodItem,
} from "./map";
import { coverageOf, fetchOptionalSet, storeExtras } from "./sync-extras";

const { ouraConnections, dailyMetrics, consents, alerts, rewardEvents } = schema;

/**
 * How far back each sync looks. Oura can revise recent days, so we re-pull a window. It also
 * backfills fields added later (sleep stages, night curves): the longest doctor-link window is 90 days,
 * but 35 covers the default 30-day view without making the daily call heavy.
 */
export const SYNC_WINDOW_DAYS = 35;

/**
 * How far back the one-off history pull goes after a ring is connected (members bring years of Oura data).
 * It skips the all-day heart-rate series, which is heavy and only shown for recent days.
 */
export const HISTORY_DAYS = 730;

export type SyncResult =
  | { status: "synced"; days: number }
  | { status: "skipped" }
  | { status: "needs_reconnect" };

/** Marks the connection dead, but only if it still holds the token pair Oura refused (a reconnect meanwhile wins). */
async function markRevoked(db: Db, memberId: string, refreshTokenEnc: string) {
  await db
    .update(ouraConnections)
    .set({ revokedAt: new Date() })
    .where(and(eq(ouraConnections.memberId, memberId), eq(ouraConnections.refreshTokenEnc, refreshTokenEnc)));
}

export async function syncMember(
  db: Db,
  memberId: string,
  now: Date = new Date(),
  windowDays: number = SYNC_WINDOW_DAYS,
  { history = false }: { history?: boolean } = {},
): Promise<SyncResult> {
  const [conn] = await db
    .select()
    .from(ouraConnections)
    .where(and(eq(ouraConnections.memberId, memberId), isNull(ouraConnections.revokedAt)))
    .limit(1);
  if (!conn) return { status: "skipped" };

  // A fresh token (refreshed a week ahead of expiry, under a row lock: src/lib/oura/token.ts).
  const first = await usableAccessToken(db, memberId, now);
  if (first.status === "gone") return { status: "skipped" };
  if (first.status === "dead") {
    await markRevoked(db, memberId, first.refreshTokenEnc);
    return { status: "needs_reconnect" };
  }

  try {
    return await pullAndStore(db, conn, memberId, first.accessToken, now, windowDays, history);
  } catch (err) {
    if (!(err instanceof OuraAuthError)) throw err;
  }
  // Oura answered 401 to the access token. Before calling the ring disconnected, refresh once and try again:
  // a token can be cut short on Oura's side while the refresh token is still good.
  const retry = await usableAccessToken(db, memberId, now, { rejected: first.accessToken });
  if (retry.status === "gone") return { status: "skipped" };
  if (retry.status === "dead") {
    await markRevoked(db, memberId, retry.refreshTokenEnc);
    return { status: "needs_reconnect" };
  }
  try {
    return await pullAndStore(db, conn, memberId, retry.accessToken, now, windowDays, history);
  } catch (err) {
    if (!(err instanceof OuraAuthError)) throw err;
    // A brand-new token rejected too: the member removed the app's access in Oura.
    const [current] = await db
      .select({ refreshTokenEnc: ouraConnections.refreshTokenEnc })
      .from(ouraConnections)
      .where(and(eq(ouraConnections.memberId, memberId), isNull(ouraConnections.revokedAt)))
      .limit(1);
    if (current) await markRevoked(db, memberId, current.refreshTokenEnc);
    return { status: "needs_reconnect" };
  }
}

type Connection = typeof ouraConnections.$inferSelect;

/** One pull from Oura and the writes that follow. Throws OuraAuthError when Oura rejects the access token. */
async function pullAndStore(
  db: Db,
  conn: Connection,
  memberId: string,
  accessToken: string,
  now: Date,
  windowDays: number,
  history: boolean,
): Promise<SyncResult> {
  const today = todayInIsrael(now);
  // Oura's end_date can be exclusive for some collections; ask for tomorrow to be safe.
  const range = { start: addDays(today, -windowDays), end: addDays(today, 1) };
  // The bonus data (SpO2, workouts, heart-rate curve, ...) is fetched in parallel and can never fail the sync.
  const optionalPromise = fetchOptionalSet(accessToken, range, now, { heartRate: !history });
  const [dailySleep, dailyReadiness, dailyActivity, sleepPeriods, stress] = await Promise.all([
    fetchCollection("daily_sleep", accessToken, range, dailySleepItem),
    fetchCollection("daily_readiness", accessToken, range, dailyReadinessItem),
    fetchCollection("daily_activity", accessToken, range, dailyActivityItem),
    fetchCollection("sleep", accessToken, range, sleepPeriodItem),
    // Stress is a context signal, not essential: an account without Oura's stress feature must still sync.
    fetchOptional(() =>
      fetchCollection("daily_stress", accessToken, range, dailyStressItem),
    ),
  ]);
  const dailyStress = stress.status === "ok" ? stress.rows : undefined;

  const rows = mapToDayMetrics({ dailySleep, dailyReadiness, dailyActivity, sleepPeriods, dailyStress });
  if (rows.length > 0) {
    await db
      .insert(dailyMetrics)
      .values(rows.map((r) => ({ memberId, ...r, source: "oura" as const })))
      .onConflictDoUpdate({
        target: [dailyMetrics.memberId, dailyMetrics.day],
        // Never overwrite a good value with a late, empty one.
        set: {
          sleepScore: sql`coalesce(excluded.sleep_score, ${dailyMetrics.sleepScore})`,
          readinessScore: sql`coalesce(excluded.readiness_score, ${dailyMetrics.readinessScore})`,
          averageHrv: sql`coalesce(excluded.average_hrv, ${dailyMetrics.averageHrv})`,
          lowestHeartRate: sql`coalesce(excluded.lowest_heart_rate, ${dailyMetrics.lowestHeartRate})`,
          totalSleepHours: sql`coalesce(excluded.total_sleep_hours, ${dailyMetrics.totalSleepHours})`,
          steps: sql`coalesce(excluded.steps, ${dailyMetrics.steps})`,
          bedtimeStartMinute: sql`coalesce(excluded.bedtime_start_minute, ${dailyMetrics.bedtimeStartMinute})`,
          stressMinutes: sql`coalesce(excluded.stress_minutes, ${dailyMetrics.stressMinutes})`,
          recoveryMinutes: sql`coalesce(excluded.recovery_minutes, ${dailyMetrics.recoveryMinutes})`,
          stressSummary: sql`coalesce(excluded.stress_summary, ${dailyMetrics.stressSummary})`,
          deepSleepMinutes: sql`coalesce(excluded.deep_sleep_minutes, ${dailyMetrics.deepSleepMinutes})`,
          lightSleepMinutes: sql`coalesce(excluded.light_sleep_minutes, ${dailyMetrics.lightSleepMinutes})`,
          remSleepMinutes: sql`coalesce(excluded.rem_sleep_minutes, ${dailyMetrics.remSleepMinutes})`,
          awakeMinutes: sql`coalesce(excluded.awake_minutes, ${dailyMetrics.awakeMinutes})`,
          timeInBedMinutes: sql`coalesce(excluded.time_in_bed_minutes, ${dailyMetrics.timeInBedMinutes})`,
          sleepEfficiency: sql`coalesce(excluded.sleep_efficiency, ${dailyMetrics.sleepEfficiency})`,
          sleepLatencyMinutes: sql`coalesce(excluded.sleep_latency_minutes, ${dailyMetrics.sleepLatencyMinutes})`,
          restlessPeriods: sql`coalesce(excluded.restless_periods, ${dailyMetrics.restlessPeriods})`,
          averageBreath: sql`coalesce(excluded.average_breath, ${dailyMetrics.averageBreath})`,
          averageHeartRate: sql`coalesce(excluded.average_heart_rate, ${dailyMetrics.averageHeartRate})`,
          bedtimeEndMinute: sql`coalesce(excluded.bedtime_end_minute, ${dailyMetrics.bedtimeEndMinute})`,
          temperatureDeviation: sql`coalesce(excluded.temperature_deviation, ${dailyMetrics.temperatureDeviation})`,
          sleepContributors: sql`coalesce(excluded.sleep_contributors, ${dailyMetrics.sleepContributors})`,
          readinessContributors: sql`coalesce(excluded.readiness_contributors, ${dailyMetrics.readinessContributors})`,
          activeCalories: sql`coalesce(excluded.active_calories, ${dailyMetrics.activeCalories})`,
          activeMinutes: sql`coalesce(excluded.active_minutes, ${dailyMetrics.activeMinutes})`,
          sedentaryMinutes: sql`coalesce(excluded.sedentary_minutes, ${dailyMetrics.sedentaryMinutes})`,
          hypnogram: sql`coalesce(excluded.hypnogram, ${dailyMetrics.hypnogram})`,
          nightHeartRate: sql`coalesce(excluded.night_heart_rate, ${dailyMetrics.nightHeartRate})`,
          nightHrv: sql`coalesce(excluded.night_hrv, ${dailyMetrics.nightHrv})`,
          updatedAt: sql`now()`,
        },
      });
  }

  // Extras are saved after the core rows and are best effort: they must not fail a sync that already worked.
  try {
    const optional = await optionalPromise;
    // Members who connected before "sign in with Oura" get their account link on their next sync.
    const ouraId = optional.personal.status === "ok" ? optional.personal.rows[0]?.id : null;
    if (ouraId && !conn.ouraAccountHash) {
      await db
        .update(ouraConnections)
        .set({ ouraAccountHash: ouraAccountHash(ouraId) })
        .where(eq(ouraConnections.memberId, memberId))
        .catch(() => undefined); // another member already holds this Oura account: leave it unlinked
    }
    await storeExtras(db, memberId, {
      range,
      optional,
      dailyActivity,
      dailyReadiness,
      sleepPeriods,
      coverage: history
        ? undefined
        : coverageOf(
            optional,
            { daily_sleep: dailySleep.length, daily_readiness: dailyReadiness.length, daily_activity: dailyActivity.length, sleep: sleepPeriods.length },
            stress,
            now,
          ),
    });
  } catch {
    // Never log: the error can carry Oura's response text.
  }

  await db
    .update(ouraConnections)
    .set(history ? { historySyncedAt: now } : { lastSyncAt: now })
    .where(eq(ouraConnections.memberId, memberId));
  await runInsights(db, memberId, today);
  // The heart watch tells the member's family if something moved. Best effort: it must not fail a sync that worked.
  await runHeartWatch(db, memberId, today, now).catch(() => undefined);
  return { status: "synced", days: rows.length };
}

/** Alerts and rewards, computed only for the scopes the member has consented to. */
export async function runInsights(db: Db, memberId: string, today: string): Promise<void> {
  const consentRows = await db
    .select({ scope: consents.scope, grantedAt: consents.grantedAt, revokedAt: consents.revokedAt })
    .from(consents)
    .where(eq(consents.memberId, memberId));

  const metrics: DayMetric[] = await db
    .select({
      day: dailyMetrics.day,
      sleepScore: dailyMetrics.sleepScore,
      readinessScore: dailyMetrics.readinessScore,
      averageHrv: dailyMetrics.averageHrv,
      lowestHeartRate: dailyMetrics.lowestHeartRate,
      totalSleepHours: dailyMetrics.totalSleepHours,
      steps: dailyMetrics.steps,
      bedtimeStartMinute: dailyMetrics.bedtimeStartMinute,
    })
    .from(dailyMetrics)
    .where(eq(dailyMetrics.memberId, memberId))
    .orderBy(asc(dailyMetrics.day));

  const lastDay = metrics[metrics.length - 1]?.day;

  // Only evaluate when data is fresh; stale data must not raise "current" alerts.
  if (hasActiveConsent(consentRows, "care_team") && lastDay && lastDay >= addDays(today, -3)) {
    const open = await db
      .select({ rule: alerts.rule })
      .from(alerts)
      .where(and(eq(alerts.memberId, memberId), eq(alerts.status, "open")));
    const openRules = new Set(open.map((a) => a.rule));
    const fresh = evaluateAlerts(metrics).filter((f) => !openRules.has(f.rule));
    if (fresh.length > 0) {
      await db
        .insert(alerts)
        .values(fresh.map((f) => ({ memberId, rule: f.rule, raisedForDay: f.day })))
        .onConflictDoNothing();
    }
  }

  if (hasActiveConsent(consentRows, "rewards")) {
    const week = lastCompletedWeek(today);
    const result = evaluateBedtimeConsistency(metrics, week);
    if (result.earned) {
      await db
        .insert(rewardEvents)
        .values({ memberId, kind: BEDTIME_REWARD_KIND, points: result.points, day: week.start })
        .onConflictDoNothing();
    }
  }
}

export type SyncSummary = { synced: number; skipped: number; needsReconnect: number; failed: number };

/**
 * The half-hourly tick: syncs only the connections whose last sync is at least `maxAgeMs` old, over a short
 * window (the daily cron keeps the long one). Sequential, like syncAll.
 */
export async function syncStale(
  db: Db,
  opts: { now?: Date; maxAgeMs: number; windowDays: number },
): Promise<SyncSummary> {
  const now = opts.now ?? new Date();
  const rows = await db
    .select({ memberId: ouraConnections.memberId, lastSyncAt: ouraConnections.lastSyncAt })
    .from(ouraConnections)
    .where(isNull(ouraConnections.revokedAt));

  const summary: SyncSummary = { synced: 0, skipped: 0, needsReconnect: 0, failed: 0 };
  for (const { memberId, lastSyncAt } of rows) {
    if (!isSyncStale(lastSyncAt, now, opts.maxAgeMs)) {
      summary.skipped++;
      continue;
    }
    try {
      const r = await syncMember(db, memberId, now, opts.windowDays);
      if (r.status === "synced") summary.synced++;
      else if (r.status === "skipped") summary.skipped++;
      else summary.needsReconnect++;
    } catch {
      // Never log the error: it can carry Oura's response text.
      summary.failed++;
    }
  }
  return summary;
}

/** Sequential on purpose: Oura refresh tokens are single-use and rate limits are shared. */
export async function syncAll(db: Db): Promise<SyncSummary> {
  const rows = await db
    .select({ memberId: ouraConnections.memberId })
    .from(ouraConnections)
    .where(isNull(ouraConnections.revokedAt));

  const summary: SyncSummary = { synced: 0, skipped: 0, needsReconnect: 0, failed: 0 };
  for (const { memberId } of rows) {
    try {
      const r = await syncMember(db, memberId);
      if (r.status === "synced") summary.synced++;
      else if (r.status === "skipped") summary.skipped++;
      else summary.needsReconnect++;
    } catch (err) {
      summary.failed++;
      console.error("oura sync failed", memberId, err instanceof Error ? err.message : "unknown error");
    }
  }
  return summary;
}
