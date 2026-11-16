import { SelfRewardsSection } from "@/components/self-rewards-section";
import { todayInIsrael } from "@/lib/dates";
import { getT } from "@/lib/i18n/server";
import { getMetrics, getSelfRewards, rewardTotal } from "@/lib/queries";
import { selfRewardTemplates } from "@/lib/self-rewards";
import { MemberShell, loadMember } from "../_shell/member-shell";
import type { MemberSearchParams } from "../_shell/messages";

export const dynamic = "force-dynamic";
// Opening the page re-syncs a stale ring first.
export const maxDuration = 60;

export default async function MemberGoalsPage({ searchParams }: { searchParams: Promise<MemberSearchParams> }) {
  const { member } = await loadMember({ public: true });
  const { locale, t } = await getT();
  const [metrics, selfRewards, rewards] = await Promise.all([getMetrics(member.id), getSelfRewards(member.id), rewardTotal(member.id)]);
  const params = await searchParams;
  // `?idea=<template id>` (from the health score's next step) opens the builder on that ready idea; anything else is ignored.
  const idea = typeof params.idea === "string" && selfRewardTemplates(locale).some((x) => x.id === params.idea) ? params.idea : null;

  return (
    <MemberShell
      tab="goals"
      title={t.core.tabs.goals}
      lead={t.goals.lead}
      params={params}
    >
      <div id="goals">
        <SelfRewardsSection rows={selfRewards} metrics={metrics} today={todayInIsrael()} points={rewards.points} locale={locale} startIdea={idea} />
      </div>
    </MemberShell>
  );
}
