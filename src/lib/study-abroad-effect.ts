/** F9: what a study-abroad goal does to the headline FIRE age, shown before it is saved. Pure. */
import type { Household, PlannedFutureLine } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import { derive } from "@/lib/derive";

export interface GoalEffect {
  /** Household FIRE age without the new goal; null when not reached by the plan-to age, as on the dashboard. */
  before: number | null;
  after: number | null;
}

const words = (text: string) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).join(" ")} `;

/** The child a goal label names, as whole words; the longest name wins. */
export function childNamedIn(label: string, names: string[]): string | null {
  const haystack = words(label);
  const found = names.filter((n) => n.trim() && haystack.includes(words(n.trim())));
  return found.sort((a, b) => b.length - a.length)[0] ?? null;
}

export function studyGoalEffect(
  household: Household,
  assumptions: Assumptions,
  goal: Omit<PlannedFutureLine, "id">,
  clock: { today: string; year: number; fy: string },
  replaceId: string | null = null,
): GoalEffect {
  const age = (plannedFuture: PlannedFutureLine[]) => {
    const k = derive(
      { ...household, expenses: { ...household.expenses, plannedFuture } },
      assumptions,
      { isFamilyView: false, viewingMemberId: null, currentFY: clock.fy, asOfDate: clock.today },
      { currentYear: clock.year },
    );
    return k.householdFireAge != null && k.householdFireAge <= k.planToAge ? k.householdFireAge : null;
  };
  const current = household.expenses.plannedFuture;
  return {
    before: age(current),
    after: age([...current.filter((g) => g.id !== replaceId), { ...goal, id: "study-preview" }]),
  };
}
