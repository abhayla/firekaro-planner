/**
 * How far the money goes towards the FIRE number for the age on the saved plan: the FIRE screen's
 * figure, so no score, milestone or message measures against a smaller one (today's prices).
 */
import type { derive, DeriveLens } from "@/lib/derive";
import { progressTowards } from "@/lib/progress-percent";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import type { Assumptions } from "@/types/assumptions";
import type { Household } from "@/types/household";

export { progressTowards };

export interface PlannedProgressInput {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  currentYear: number;
  /** `null` = the whole household; an adult's id = their own FIRE. */
  memberId: string | null;
  /** The kernel result for the same snapshot, already computed by the caller. */
  kernel: ReturnType<typeof derive>;
}

export function plannedProgress(input: PlannedProgressInput) {
  const { snapshot, assumptions, lens, currentYear, memberId, kernel } = input;
  const adult = kernel.individualFireByMember.find((m) => m.memberId === memberId) ?? null;
  const ownAge = adult
    ? snapshot.members.find((m) => m.id === adult.memberId)?.targetRetirementAge
    : undefined;
  const age = Math.round(ownAge || kernel.targetRetirementAge || 50);
  const solved = requiredMonthlyContributionFor({
    snapshot,
    assumptions,
    lens: { ...lens, viewingMemberId: adult ? memberId : null },
    targetAge: age,
    currentYear,
    solve: false,
  });
  const todaysPrices = adult ? adult.individualFireNumber : kernel.fireNumber;
  const need = solved.hasTarget && solved.progressNeedReal > 0 ? solved.progressNeedReal : todaysPrices;
  const corpus = adult ? adult.attributableCorpus : kernel.fireWithdrawableCorpus;
  const percent = progressTowards(corpus, need);
  return { age, need, percent, solved };
}
