import { and, asc, desc, eq, getTableColumns, gt, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { hasActiveConsent, type ConsentRecord } from "./consent";
import { decrypt } from "./crypto";
import { addDays, todayInIsrael } from "./dates";
import { mergeScoreDays, type ContributorDay, type ScoreDay } from "./health-score";
import type { TodayExtras } from "./today";
import { hashShareToken, sharePath, shareLinkStatus, type ShareLinkStatus } from "./share-links";
import type { ConsentScope, DayExtras, DayMetric, DoctorRole, OuraEvent, OuraEventKind, OuraProfileData } from "./types";

const {
  members,
  dailyMetrics,
  consents,
  careAssignments,
  alerts,
  rewardEvents,
  auditLog,
  users,
  ouraConnections,
  doctorContacts,
  shareLinks,
  selfRewards,
  experiments,
  dailyExtras,
  ouraEvents,
  ouraProfile,
  suggestionBoxes,
  experimentSuggestions,
} = schema;

export type DoctorContact = { role: DoctorRole; name: string; email: string };

/** The member's saved doctors, keyed by role. Only ever called with the signed-in member's id. */
export async function getDoctorContacts(memberId: string): Promise<Partial<Record<DoctorRole, DoctorContact>>> {
  const rows = await getDb()
    .select({ role: doctorContacts.role, name: doctorContacts.name, email: doctorContacts.email })
    .from(doctorContacts)
    .where(eq(doctorContacts.memberId, memberId));
  return Object.fromEntries(rows.map((r) => [r.role, r]));
}

export type Member = typeof members.$inferSelect;

export async function getMemberForUser(userId: string): Promise<Member | null> {
  const [m] = await getDb().select().from(members).where(eq(members.userId, userId)).limit(1);
  return m ?? null;
}

export async function getMemberById(memberId: string): Promise<Member | null> {
  const [m] = await getDb().select().from(members).where(eq(members.id, memberId)).limit(1);
  return m ?? null;
}

/** All metric rows for a member, oldest first. */
export async function getMetrics(memberId: string): Promise<DayMetric[]> {
  return getDb()
    .select({
      day: dailyMetrics.day,
      sleepScore: dailyMetrics.sleepScore,
      readinessScore: dailyMetrics.readinessScore,
      averageHrv: dailyMetrics.averageHrv,
      lowestHeartRate: dailyMetrics.lowestHeartRate,
      totalSleepHours: dailyMetrics.totalSleepHours,
      steps: dailyMetrics.steps,
      bedtimeStartMinute: dailyMetrics.bedtimeStartMinute,
      stressMinutes: dailyMetrics.stressMinutes,
      recoveryMinutes: dailyMetrics.recoveryMinutes,
      stressSummary: dailyMetrics.stressSummary,
    })
    .from(dailyMetrics)
    .where(eq(dailyMetrics.memberId, memberId))
    .orderBy(asc(dailyMetrics.day));
}

/**
 * The member's days for the doctor dashboard and PDF: everything getMetrics has, plus the sleep
 * structure and night curves, limited to the window so the heavy columns of old days are never read.
 * Only ever called for the signed-in member or for the member behind an active share link.
 */
export async function getDashboardMetrics(memberId: string, windowDays: number): Promise<DayMetric[]> {
  const { memberId: _member, source: _source, updatedAt: _updated, ...columns } = getTableColumns(dailyMetrics);
  return getDb()
    .select(columns)
    .from(dailyMetrics)
    .where(and(eq(dailyMetrics.memberId, memberId), gte(dailyMetrics.day, addDays(todayInIsrael(), -windowDays))))
    .orderBy(asc(dailyMetrics.day));
}

/**
 * The rest of the Oura data per day (activity detail, SpO2, resilience, the heart-rate curve, ...) for the window.
 * Member's own page only: never called for a share link, the care view or the org view.
 */
export async function getDayExtras(memberId: string, windowDays: number): Promise<DayExtras[]> {
  const { memberId: _member, updatedAt: _updated, ...columns } = getTableColumns(dailyExtras);
  return getDb()
    .select(columns)
    .from(dailyExtras)
    .where(and(eq(dailyExtras.memberId, memberId), gte(dailyExtras.day, addDays(todayInIsrael(), -windowDays))))
    .orderBy(asc(dailyExtras.day));
}

/**
 * The few daily_extras columns the Today tab compares (activity score, calorie target, distance, inactivity alerts,
 * the minutes of low/medium/high activity, SpO2, bedtime window)
 * for the window, and today's all-day heart-rate curve on its own so the other days' curves are never read.
 * Member's own page only.
 */
export async function getTodayExtras(memberId: string, windowDays: number): Promise<{ rows: TodayExtras[]; heartBuckets: Array<number | null> | null }> {
  const today = todayInIsrael();
  const [rows, curve] = await Promise.all([
    getDb()
      .select({
        day: dailyExtras.day,
        activityScore: dailyExtras.activityScore,
        targetCalories: dailyExtras.targetCalories,
        totalCalories: dailyExtras.totalCalories,
        equivalentWalkingDistanceM: dailyExtras.equivalentWalkingDistanceM,
        inactivityAlerts: dailyExtras.inactivityAlerts,
        lowActivityMinutes: dailyExtras.lowActivityMinutes,
        mediumActivityMinutes: dailyExtras.mediumActivityMinutes,
        highActivityMinutes: dailyExtras.highActivityMinutes,
        spo2Average: dailyExtras.spo2Average,
        optimalBedtimeStart: dailyExtras.optimalBedtimeStart,
        optimalBedtimeEnd: dailyExtras.optimalBedtimeEnd,
      })
      .from(dailyExtras)
      .where(and(eq(dailyExtras.memberId, memberId), gte(dailyExtras.day, addDays(today, -windowDays))))
      .orderBy(asc(dailyExtras.day)),
    getDb()
      .select({ buckets: dailyExtras.heartRateBuckets })
      .from(dailyExtras)
      .where(and(eq(dailyExtras.memberId, memberId), eq(dailyExtras.day, today)))
      .limit(1),
  ]);
  return { rows, heartBuckets: curve[0]?.buckets ?? null };
}

/**
 * The three Oura scores per day for the member's health score (/member/score): sleep and readiness from
 * daily_metrics, activity from daily_extras. Light columns only, so a long window is cheap. Member's own page only:
 * never called for a share link, the care view or the org view.
 */
export async function getScoreDays(memberId: string, windowDays: number): Promise<ScoreDay[]> {
  const from = addDays(todayInIsrael(), -windowDays);
  const [metrics, extras] = await Promise.all([
    getDb()
      .select({ day: dailyMetrics.day, sleepScore: dailyMetrics.sleepScore, readinessScore: dailyMetrics.readinessScore })
      .from(dailyMetrics)
      .where(and(eq(dailyMetrics.memberId, memberId), gte(dailyMetrics.day, from))),
    getDb()
      .select({ day: dailyExtras.day, activityScore: dailyExtras.activityScore })
      .from(dailyExtras)
      .where(and(eq(dailyExtras.memberId, memberId), gte(dailyExtras.day, from))),
  ]);
  return mergeScoreDays(metrics, extras);
}

/** Oura's contributors behind the three scores, per day of the window. Member's own page only. */
export async function getScoreContributors(memberId: string, windowDays: number): Promise<ContributorDay[]> {
  const from = addDays(todayInIsrael(), -windowDays);
  const [metrics, extras] = await Promise.all([
    getDb()
      .select({ day: dailyMetrics.day, sleep: dailyMetrics.sleepContributors, readiness: dailyMetrics.readinessContributors })
      .from(dailyMetrics)
      .where(and(eq(dailyMetrics.memberId, memberId), gte(dailyMetrics.day, from))),
    getDb()
      .select({ day: dailyExtras.day, activity: dailyExtras.activityContributors })
      .from(dailyExtras)
      .where(and(eq(dailyExtras.memberId, memberId), gte(dailyExtras.day, from))),
  ]);
  const activity = new Map(extras.map((e) => [e.day, e.activity]));
  const days = new Set([...metrics.map((m) => m.day), ...extras.map((e) => e.day)]);
  const byDay = new Map(metrics.map((m) => [m.day, m]));
  return [...days].sort().map((day) => ({
    day,
    sleep: byDay.get(day)?.sleep ?? null,
    readiness: byDay.get(day)?.readiness ?? null,
    activity: activity.get(day) ?? null,
  }));
}

/** Workouts, sessions, tags, rest-mode periods and naps in the window, newest first. Member's own page only. */
export async function getOuraEvents(memberId: string, windowDays: number): Promise<OuraEvent[]> {
  const rows = await getDb()
    .select({
      id: ouraEvents.id,
      kind: ouraEvents.kind,
      day: ouraEvents.day,
      startAt: ouraEvents.startAt,
      endAt: ouraEvents.endAt,
      label: ouraEvents.label,
      data: ouraEvents.data,
    })
    .from(ouraEvents)
    .where(and(eq(ouraEvents.memberId, memberId), gte(ouraEvents.day, addDays(todayInIsrael(), -windowDays))))
    .orderBy(desc(ouraEvents.day), desc(ouraEvents.startAt))
    .limit(600);
  return rows.map((r) => ({ ...r, kind: r.kind as OuraEventKind }));
}

/** The ring and the person as Oura reports them, and which data families answered the last sync. */
export async function getOuraProfile(memberId: string): Promise<OuraProfileData | null> {
  const { memberId: _member, ...columns } = getTableColumns(ouraProfile);
  const [row] = await getDb().select(columns).from(ouraProfile).where(eq(ouraProfile.memberId, memberId)).limit(1);
  return row ?? null;
}

export async function getConsentRecords(memberId: string): Promise<ConsentRecord[]> {
  return getDb()
    .select({ scope: consents.scope, grantedAt: consents.grantedAt, revokedAt: consents.revokedAt })
    .from(consents)
    .where(eq(consents.memberId, memberId));
}

/** Of the given members, those with an active consent for `scope`. */
export async function membersWithConsent(memberIds: string[], scope: ConsentScope): Promise<Set<string>> {
  if (memberIds.length === 0) return new Set();
  const rows = await getDb()
    .select({
      memberId: consents.memberId,
      scope: consents.scope,
      grantedAt: consents.grantedAt,
      revokedAt: consents.revokedAt,
    })
    .from(consents)
    .where(and(inArray(consents.memberId, memberIds), eq(consents.scope, scope)));
  const byMember = new Map<string, ConsentRecord[]>();
  for (const r of rows) {
    byMember.set(r.memberId, [...(byMember.get(r.memberId) ?? []), r]);
  }
  return new Set(
    [...byMember.entries()].filter(([, recs]) => hasActiveConsent(recs, scope)).map(([id]) => id),
  );
}

export async function assignedMembers(careUserId: string): Promise<Member[]> {
  const rows = await getDb()
    .select({ member: members })
    .from(careAssignments)
    .innerJoin(members, eq(members.id, careAssignments.memberId))
    .where(eq(careAssignments.careUserId, careUserId))
    .orderBy(asc(members.displayId));
  return rows.map((r) => r.member);
}

export async function orgMembers(orgId: string): Promise<Member[]> {
  return getDb().select().from(members).where(eq(members.orgId, orgId));
}

export async function openAlerts(memberIds: string[]) {
  if (memberIds.length === 0) return [];
  return getDb()
    .select()
    .from(alerts)
    .where(and(inArray(alerts.memberId, memberIds), eq(alerts.status, "open")))
    .orderBy(desc(alerts.raisedForDay));
}

export async function rewardTotal(memberId: string): Promise<{ points: number; events: number }> {
  const rows = await getDb()
    .select({ points: rewardEvents.points })
    .from(rewardEvents)
    .where(eq(rewardEvents.memberId, memberId));
  return { points: rows.reduce((a, r) => a + r.points, 0), events: rows.length };
}

export type SelfRewardRow = typeof selfRewards.$inferSelect;

/** The member's own goals and treats, newest first. Member-only: never call this from a staff page. */
export async function getSelfRewards(memberId: string): Promise<SelfRewardRow[]> {
  return getDb()
    .select()
    .from(selfRewards)
    .where(eq(selfRewards.memberId, memberId))
    .orderBy(desc(selfRewards.createdAt));
}

/** One goal, only if it belongs to this member. */
export async function getOwnSelfReward(memberId: string, id: string): Promise<SelfRewardRow | null> {
  const [row] = await getDb()
    .select()
    .from(selfRewards)
    .where(and(eq(selfRewards.id, id), eq(selfRewards.memberId, memberId)))
    .limit(1);
  return row ?? null;
}

export type ExperimentRow = typeof experiments.$inferSelect;

/** The member's experiments, newest first. Only ever called with the signed-in member's id. */
export async function getExperiments(memberId: string): Promise<ExperimentRow[]> {
  return getDb()
    .select()
    .from(experiments)
    .where(eq(experiments.memberId, memberId))
    .orderBy(desc(experiments.startNight));
}

/** One experiment, only if it belongs to this member. */
export async function getOwnExperiment(memberId: string, id: string): Promise<ExperimentRow | null> {
  const [row] = await getDb()
    .select()
    .from(experiments)
    .where(and(eq(experiments.id, id), eq(experiments.memberId, memberId)))
    .limit(1);
  return row ?? null;
}

/**
 * The member's days between two Oura days (inclusive) with the sleep structure an experiment
 * compares. No night curves or contributors: the experiment only needs the daily numbers.
 */
export async function getExperimentMetrics(memberId: string, fromDay: string, toDay: string): Promise<DayMetric[]> {
  return getDb()
    .select({
      day: dailyMetrics.day,
      sleepScore: dailyMetrics.sleepScore,
      readinessScore: dailyMetrics.readinessScore,
      averageHrv: dailyMetrics.averageHrv,
      lowestHeartRate: dailyMetrics.lowestHeartRate,
      totalSleepHours: dailyMetrics.totalSleepHours,
      steps: dailyMetrics.steps,
      bedtimeStartMinute: dailyMetrics.bedtimeStartMinute,
      bedtimeEndMinute: dailyMetrics.bedtimeEndMinute,
      deepSleepMinutes: dailyMetrics.deepSleepMinutes,
      remSleepMinutes: dailyMetrics.remSleepMinutes,
      awakeMinutes: dailyMetrics.awakeMinutes,
      sleepEfficiency: dailyMetrics.sleepEfficiency,
      sleepLatencyMinutes: dailyMetrics.sleepLatencyMinutes,
      averageBreath: dailyMetrics.averageBreath,
      temperatureDeviation: dailyMetrics.temperatureDeviation,
    })
    .from(dailyMetrics)
    .where(and(eq(dailyMetrics.memberId, memberId), gte(dailyMetrics.day, fromDay), lte(dailyMetrics.day, toDay)))
    .orderBy(asc(dailyMetrics.day));
}

/** The member's first Oura day with sleep data, or null. The baseline month starts the night before it. */
export async function getFirstSleepDay(memberId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ day: dailyMetrics.day })
    .from(dailyMetrics)
    .where(
      and(
        eq(dailyMetrics.memberId, memberId),
        sql`(${dailyMetrics.sleepScore} is not null or ${dailyMetrics.totalSleepHours} is not null)`,
      ),
    )
    .orderBy(asc(dailyMetrics.day))
    .limit(1);
  return row?.day ?? null;
}

export async function ouraStatus(memberId: string) {
  const [c] = await getDb()
    .select({ lastSyncAt: ouraConnections.lastSyncAt, connectedAt: ouraConnections.connectedAt, scopes: ouraConnections.scopes })
    .from(ouraConnections)
    .where(and(eq(ouraConnections.memberId, memberId), isNull(ouraConnections.revokedAt)))
    .limit(1);
  return c ?? null;
}

/** "Who looked at my data": views by staff, newest first. Actor names are not exposed, only role. */
export async function accessLogFor(memberId: string, limit = 10) {
  return getDb()
    .select({ at: auditLog.at, action: auditLog.action, scope: auditLog.scope, role: users.role })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(and(eq(auditLog.memberId, memberId), eq(auditLog.action, "view_member_summary")))
    .orderBy(desc(auditLog.at))
    .limit(limit);
}

export async function logAudit(entry: {
  /** null for someone without an account, e.g. a doctor opening a share link */
  actorUserId: string | null;
  memberId?: string | null;
  action: string;
  /** a consent scope, the doctor role for doctor sends and share links, or "share_link" */
  scope?: ConsentScope | DoctorRole | "share_link" | "circle" | "heart" | "challenge" | null;
}) {
  await getDb().insert(auditLog).values({
    actorUserId: entry.actorUserId,
    memberId: entry.memberId ?? null,
    action: entry.action,
    scope: entry.scope ?? null,
  });
}

export type ShareLink = typeof shareLinks.$inferSelect;

export type ShareLinkListItem = {
  id: string;
  status: ShareLinkStatus;
  recipientRole: DoctorRole | null;
  recipientLabel: string | null;
  patientName: string | null;
  windowDays: number;
  createdAt: Date;
  expiresAt: Date;
  viewCount: number;
  lastViewedAt: Date | null;
  /** "/share/<token>" for active links whose token can be decrypted, else null */
  path: string | null;
};

/** The member's own links, newest first. Only ever called with the signed-in member's id. */
export async function listShareLinks(memberId: string, limit = 8): Promise<ShareLinkListItem[]> {
  const rows = await getDb()
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.memberId, memberId))
    .orderBy(desc(shareLinks.createdAt))
    .limit(limit);
  const now = new Date();
  return rows.map((r) => {
    const status = shareLinkStatus(r, now);
    let path: string | null = null;
    if (status === "active") {
      try {
        path = sharePath(decrypt(r.tokenEnc));
      } catch {
        path = null; // key rotated: the link still works, it just cannot be shown again
      }
    }
    return {
      id: r.id,
      status,
      recipientRole: r.recipientRole,
      recipientLabel: r.recipientLabel,
      patientName: r.patientName,
      windowDays: r.windowDays,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      viewCount: r.viewCount,
      lastViewedAt: r.lastViewedAt,
      path,
    };
  });
}

export async function countActiveShareLinks(memberId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(shareLinks)
    .where(and(eq(shareLinks.memberId, memberId), isNull(shareLinks.revokedAt), gt(shareLinks.expiresAt, new Date())));
  return row?.n ?? 0;
}

/** Looks a link up by its token (via the hash). Returns it whatever its status; callers check. */
export async function findShareLinkByToken(token: string): Promise<ShareLink | null> {
  const [row] = await getDb()
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.tokenHash, hashShareToken(token)))
    .limit(1);
  return row ?? null;
}

export async function recordShareView(linkId: string): Promise<void> {
  await getDb()
    .update(shareLinks)
    .set({ viewCount: sql`${shareLinks.viewCount} + 1`, lastViewedAt: new Date() })
    .where(eq(shareLinks.id, linkId));
}

// ---------------------------------------------------------------------------------------------
// Experiment suggestions from readers (src/lib/suggestions.ts). Member-only: no staff or org page reads them.

export type SuggestionRow = typeof experimentSuggestions.$inferSelect;

export async function getSuggestionBox(memberId: string): Promise<{ slug: string } | null> {
  const [row] = await getDb()
    .select({ slug: suggestionBoxes.slug })
    .from(suggestionBoxes)
    .where(eq(suggestionBoxes.memberId, memberId))
    .limit(1);
  return row ?? null;
}

export async function findSuggestionBox(slug: string): Promise<{ memberId: string } | null> {
  const [row] = await getDb()
    .select({ memberId: suggestionBoxes.memberId })
    .from(suggestionBoxes)
    .where(eq(suggestionBoxes.slug, slug))
    .limit(1);
  return row ?? null;
}

/** The member's suggestions, newest first: the new ones and the last few handled. */
export async function getSuggestions(memberId: string, limit = 100): Promise<SuggestionRow[]> {
  return getDb()
    .select()
    .from(experimentSuggestions)
    .where(eq(experimentSuggestions.memberId, memberId))
    .orderBy(desc(experimentSuggestions.createdAt))
    .limit(limit);
}

/** Ideas sent to this member since `since`, and how many are still new: the public form's limits. */
export async function suggestionLoad(memberId: string, since: Date): Promise<{ recent: number; waiting: number }> {
  const [row] = await getDb()
    .select({
      recent: sql<number>`count(*) filter (where ${experimentSuggestions.createdAt} >= ${since.toISOString()})`.mapWith(Number),
      waiting: sql<number>`count(*) filter (where ${experimentSuggestions.status} = 'new')`.mapWith(Number),
    })
    .from(experimentSuggestions)
    .where(eq(experimentSuggestions.memberId, memberId));
  return { recent: row?.recent ?? 0, waiting: row?.waiting ?? 0 };
}
