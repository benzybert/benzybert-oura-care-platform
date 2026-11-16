import { ExperimentsSection, pickFeatured } from "@/components/experiments-section";
import { todayInIsrael } from "@/lib/dates";
import { loadExperimentView } from "@/lib/experiment-view";
import { SuggestionsCard } from "@/components/suggestions-card";
import { getT } from "@/lib/i18n/server";
import { getExperiments, getSuggestionBox, getSuggestions } from "@/lib/queries";
import { EXPERIMENT_TEMPLATES } from "@/lib/experiments";
import { pollVoteUrl, suggestUrl } from "@/lib/suggestions";
import { MemberShell, loadMember } from "../_shell/member-shell";
import type { MemberSearchParams } from "../_shell/messages";

export const dynamic = "force-dynamic";
// Opening the page re-syncs a stale ring first.
export const maxDuration = 60;

export default async function MemberExperimentsPage({ searchParams }: { searchParams: Promise<MemberSearchParams> }) {
  const { member, publicView } = await loadMember({ public: true });
  const { locale, t } = await getT();
  const L = t.experiments.list;
  const today = todayInIsrael();
  // Readers' ideas (and the addresses some carry) are never even loaded for the public view.
  const [rows, box, suggestions] = await Promise.all([
    getExperiments(member.id),
    publicView ? null : getSuggestionBox(member.id),
    publicView ? [] : getSuggestions(member.id),
  ]);
  const pollLinks = box ? EXPERIMENT_TEMPLATES.map((t) => ({ title: t.title, url: pollVoteUrl(box.slug, t.id, { reader: true }) })) : [];
  const featuredRow = pickFeatured(rows, today);
  const featured = featuredRow ? await loadExperimentView(featuredRow, today, rows) : null;
  const params = await searchParams;
  // `?idea=<template id>` (from the health score's next step) opens the form on that ready idea; anything else is ignored.
  const idea = typeof params.idea === "string" && EXPERIMENT_TEMPLATES.some((x) => x.id === params.idea) ? params.idea : null;

  return (
    <MemberShell tab="experiments" title={t.core.tabs.experiments} params={params}>
      <section className="card" aria-label={L.baselineTitle}>
        <h2>{L.baselineTitle}</h2>
        <p className="muted">{L.baselineLead}</p>
        <a className="btn" href="/member/experiments/baseline">
          {L.baselineButton}
        </a>
      </section>
      <ExperimentsSection rows={rows} featured={featured} today={today} locale={locale} startIdea={idea} />
      {/* Readers' ideas were sent to the member alone: never shown in the public view. */}
      {!publicView && <SuggestionsCard url={box ? suggestUrl(box.slug) : null} suggestions={suggestions} pollLinks={pollLinks} locale={locale} />}
    </MemberShell>
  );
}
