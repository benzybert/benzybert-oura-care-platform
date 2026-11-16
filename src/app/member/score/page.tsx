import { cookies } from "next/headers";
import "@/components/health-score/health-score.css";
import { DayBands, DriverList, N, PillarList, ScoreDial } from "@/components/health-score/score-parts";
import { ScoreTrendChart, type TrendPoint } from "@/components/health-score/score-trend-chart";
import { ExplainToggle } from "@/components/member-data/explain-toggle";
import { todayInIsrael } from "@/lib/dates";
import { experimentPhase, experimentTemplates } from "@/lib/experiments";
import { formatDay } from "@/lib/format-locale";
import {
  MAX_SERIES_DAYS,
  METRIC_PILLAR,
  MIN_PILLAR_DAYS,
  PILLAR_KEYS,
  SCORE_WINDOW_DAYS,
  buildDrivers,
  buildHealthScore,
  nextStep,
  stepKey,
  type PillarKey,
} from "@/lib/health-score";
import { dirOf } from "@/lib/i18n";
import { dataLib } from "@/lib/i18n/dict/data-lib";
import { getT } from "@/lib/i18n/server";
import { EXPLAIN_COOKIE, dataHref } from "@/lib/member-nav";
import { getExperiments, getScoreContributors, getScoreDays, getSelfRewards } from "@/lib/queries";
import { selfRewardTemplates, windowEnd } from "@/lib/self-rewards";
import { MemberShell, loadMember } from "../_shell/member-shell";
import type { MemberSearchParams } from "../_shell/messages";

export const dynamic = "force-dynamic";
// Opening the page re-syncs a stale ring first.
export const maxDuration = 60;

const DAY_MS = 86_400_000;
/** A member's own words (a goal or experiment name) inside a sentence: kept as one run, whatever language they are in. */
const iso = (text: string) => `\u2068${text}\u2069`;
/** The table under the chart lists one row a week, newest first. */
const TABLE_WEEKS = 26;

/**
 * The member's health score, answer first (Nov 2026): the number for the last four weeks with a one-line reading and
 * how it moved, the three pillars it is the average of, one next step picked by a fixed rule (what stands out, one
 * thing to try, a link that starts it as a goal or an experiment), the score over time, and Oura's contributors
 * folded. Captions follow the data tab's "Explain" switch (same cookie); the not-a-diagnosis note always shows.
 *
 * Own data on the member's own page: no consent scope and no audit entry. Computed on read from the member's Oura
 * scores (src/lib/health-score.ts), nothing stored, and never read by the care, organization or doctor views.
 * Open in the public view (read-only), where the links that start something are hidden.
 */
export default async function MemberScorePage({ searchParams }: { searchParams: Promise<MemberSearchParams> }) {
  const { member, publicView } = await loadMember({ public: true });
  const { locale, t } = await getT();
  const s = t.score;
  const today = todayInIsrael();
  const explain = (await cookies()).get(EXPLAIN_COOKIE)?.value === "1";

  const [days, contributorRows, goals, experiments] = await Promise.all([
    getScoreDays(member.id, MAX_SERIES_DAYS + SCORE_WINDOW_DAYS),
    getScoreContributors(member.id, SCORE_WINDOW_DAYS),
    getSelfRewards(member.id),
    getExperiments(member.id),
  ]);
  const score = buildHealthScore(days, today);
  const drivers = buildDrivers(contributorRows, today);
  const step = nextStep(score, drivers);
  const contributorLabels = dataLib[locale].contributors;
  const pillarHrefs: Record<PillarKey, string> = {
    sleep: dataHref({ view: "sleep" }),
    readiness: dataHref({ view: "health" }),
    activity: dataHref({ view: "activity" }),
  };

  // ---- how it moved against the four weeks before
  const c = score.change;
  const changeLine =
    c.previous === null || c.delta === null || c.strength === "unknown"
      ? s.change.unknown
      : c.strength === "none"
        ? s.change.same(c.previous)
        : c.strength === "slight"
          ? s.change.slight(c.delta, c.previous)
          : s.change.clear(c.delta, c.previous);
  const shortBefore = c.previous !== null && c.previousDays < SCORE_WINDOW_DAYS ? s.change.shortBefore(c.previousDays) : null;

  // ---- what's next: the ready ideas behind the step, and whether the member is already on it
  const focus = step.kind === "focus" ? step : null;
  const goalIdea = focus?.idea.goal ? (selfRewardTemplates(locale).find((x) => x.id === focus.idea.goal) ?? null) : null;
  const experimentIdea = focus?.idea.experiment ? (experimentTemplates(locale).find((x) => x.id === focus.idea.experiment) ?? null) : null;
  const activeGoal = focus ? (goals.find((g) => g.claimedAt === null && windowEnd(g) >= today && METRIC_PILLAR[g.metric] === focus.pillar) ?? null) : null;
  const openExperiment = focus
    ? (experiments.find((x) => experimentPhase(x, today) !== "finished" && METRIC_PILLAR[x.primaryMetric] === focus.pillar) ?? null)
    : null;
  const tip = focus ? (focus.driver ? (s.next.tips[stepKey(focus.driver)] ?? s.next.pillarTips[focus.pillar]) : s.next.pillarTips[focus.pillar]) : null;

  // ---- the score over time
  const first = score.series[0];
  const points: TrendPoint[] = first
    ? score.series.map((p) => ({
        t: Math.round((Date.parse(p.day) - Date.parse(first.day)) / DAY_MS),
        label: formatDay(p.day, locale),
        value: p.value,
      }))
    : [];
  const values = score.series.map((p) => p.value);
  const last = score.series[score.series.length - 1];
  const weekly = [...score.series]
    .reverse()
    .filter((p) => Math.round((Date.parse(today) - Date.parse(p.day)) / DAY_MS) % 7 === 0)
    .slice(0, TABLE_WEEKS);

  const how = (
    <>
      <details className="card hs-how">
        <summary>{s.how.title}</summary>
        <ul>
          {s.how.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </details>
      <p className="muted small hs-disclaimer">{s.how.disclaimer}</p>
    </>
  );

  if (score.status !== "ready" || score.score === null || score.band === null) {
    return (
      <MemberShell tab="score" title={t.core.tabs.score} lead={s.lead} params={await searchParams}>
        <div className="hs">
          <section className="card hs-waiting">
            <h2>{score.status === "learning" ? s.learning.title : s.none.title}</h2>
            <p className="muted">{score.status === "learning" ? s.learning.text(score.daysToGo ?? MIN_PILLAR_DAYS) : s.none.text}</p>
            {score.status === "learning" && <PillarList pillars={score.pillars} hrefs={pillarHrefs} minDays={MIN_PILLAR_DAYS} t={s} />}
          </section>
          {how}
        </div>
      </MemberShell>
    );
  }

  const reading = s.reading[score.band];

  return (
    <MemberShell tab="score" title={t.core.tabs.score} lead={s.lead} params={await searchParams}>
      <div className="hs-toolbar">
        <ExplainToggle initial={explain} targetId="score" on={t.dataViews.page.explainOn} off={t.dataViews.page.explainOff} aria={t.dataViews.page.explainAria} />
      </div>

      <div className="hs" id="score" data-explain={explain ? "on" : "off"}>
        <section className={`card hs-hero is-${score.band}`} aria-labelledby="hs-reading">
          <ScoreDial value={score.score} t={s} />
          <div className="hs-hero-text">
            <p className="hs-eyebrow">
              {s.label} · {s.window(formatDay(score.from, locale), formatDay(score.to, locale))}
            </p>
            <h2 id="hs-reading">{reading.title}</h2>
            <p className="muted">{reading.text}</p>
            <p className="hs-change">
              {changeLine}
              {shortBefore && <span className="muted"> {shortBefore}</span>}
            </p>
            <p className="hs-explain">{s.change.explain}</p>
            <DayBands bands={score.dayBands} t={s} />
            <p className="muted small hs-counted">{s.daysCounted(score.daysWithData, SCORE_WINDOW_DAYS)}</p>
            <p className="hs-explain">{s.bands.explain}</p>
          </div>
        </section>

        <div className="hs-grid">
          <section className="card" aria-labelledby="hs-pillars">
            <h2 id="hs-pillars">{s.pillars.title}</h2>
            <PillarList pillars={score.pillars} hrefs={pillarHrefs} minDays={MIN_PILLAR_DAYS} t={s} />
            <p className="hs-explain">{s.pillars.explain}</p>
          </section>

          {step.kind !== "none" && (
            <section className="card hs-next" aria-labelledby="hs-next">
              <h2 id="hs-next">{s.next.title}</h2>
              {step.kind === "keep" ? (
                <>
                  <p className="hs-next-lead">{s.next.keep.title}</p>
                  <p className="muted">{s.next.keep.text}</p>
                  {!publicView && (
                    <div className="hs-actions">
                      <a className="btn secondary" href="/member/experiments#new-experiment">
                        {s.next.openExperiments}
                      </a>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <ol className="hs-steps">
                    <li>
                      <span className="hs-step-label">{s.next.noticed}</span>
                      <p>
                        {s.next.pillarLine(s.pillars.names[step.pillar], step.pillarValue)}
                        {step.driver && <> {s.next.driverLine(contributorLabels[step.pillar][step.driver.key] ?? step.driver.key, step.driver.value)}</>}
                      </p>
                    </li>
                    <li>
                      <span className="hs-step-label">{s.next.toTry}</span>
                      <p>{tip}</p>
                    </li>
                    {(activeGoal || openExperiment || (!publicView && (goalIdea || experimentIdea))) && (
                      <li>
                        <span className="hs-step-label">{s.next.start}</span>
                        {activeGoal && (
                          <p>
                            {s.next.covered(iso(activeGoal.title || t.goals.kinds[activeGoal.kind].title))} <a href="/member/goals">{s.next.openGoals}</a>
                          </p>
                        )}
                        {openExperiment && (
                          <p>
                            {s.next.running(iso(openExperiment.title))} <a href={`/member/experiments/${openExperiment.id}`}>{s.next.openExperiments}</a>
                          </p>
                        )}
                        {!publicView && (
                          <div className="hs-actions">
                            {goalIdea && !activeGoal && (
                              <a className="btn" href={`/member/goals?idea=${goalIdea.id}#new-goal`} title={s.next.idea(goalIdea.title)}>
                                {s.next.goal}
                              </a>
                            )}
                            {experimentIdea && !openExperiment && (
                              <a
                                className={`btn${goalIdea && !activeGoal ? " secondary" : ""}`}
                                href={`/member/experiments?idea=${experimentIdea.id}#new-experiment`}
                                title={s.next.idea(experimentIdea.title)}
                              >
                                {s.next.experiment}
                              </a>
                            )}
                          </div>
                        )}
                      </li>
                    )}
                  </ol>
                  <p className="muted small">{s.next.note}</p>
                </>
              )}
            </section>
          )}
        </div>

        <section className="card" aria-labelledby="hs-trend">
          <h2 id="hs-trend">{s.trend.title}</h2>
          <p className="hs-explain">
            {s.trend.lead} {s.trend.edges}
          </p>
          {points.length < 3 || !first || !last ? (
            <p className="muted">{s.trend.empty}</p>
          ) : (
            <>
              <ScoreTrendChart
                points={points}
                ariaLabel={s.trend.aria(first.value, last.value, Math.min(...values), Math.max(...values), formatDay(first.day, locale), formatDay(last.day, locale))}
                tipLabel={s.trend.tipLabel}
                textDir={dirOf(locale)}
              />
              <details className="hs-table">
                <summary>{s.trend.table}</summary>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{s.trend.tableDay}</th>
                        <th scope="col">{s.trend.tableScore}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {weekly.map((p) => (
                        <tr key={p.day}>
                          <td>{formatDay(p.day, locale)}</td>
                          <td>
                            <N>{p.value}</N>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
        </section>

        <details className="card hs-behind">
          <summary>{s.drivers.title}</summary>
          <p className="hs-explain">{s.drivers.note}</p>
          <div className="hs-drivers-grid">
            {PILLAR_KEYS.map((key) => (
              <DriverList key={key} pillar={key} drivers={drivers[key]} labels={contributorLabels[key]} t={s} />
            ))}
          </div>
        </details>

        {how}
      </div>
    </MemberShell>
  );
}
