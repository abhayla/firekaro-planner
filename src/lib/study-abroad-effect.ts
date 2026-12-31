/** F9: what a study-abroad goal does to the headline FIRE age, shown before it is saved. Pure. */
import type { Household, PlannedFutureLine } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import { derive } from "@/lib/derive";

export interface GoalEffect {
  /** Household FIRE age without the new goal; null when not reached. */
  before: number | null;
  after: number | null;
}

export function studyGoalEffect(
  household: Household,
  assumptions: Assumptions,
  goal: Omit<PlannedFutureLine, "id">,
  clock: { today: string; year: number; fy: string },
  replaceId: string | null = null,
): GoalEffect {
  const age = (plannedFuture: PlannedFutureLine[]) =>
    derive(
      { ...household, expenses: { ...household.expenses, plannedFuture } },
      assumptions,
      { isFamilyView: false, viewingMemberId: null, currentFY: clock.fy, asOfDate: clock.today },
      { currentYear: clock.year },
    ).householdFireAge;
  const current = household.expenses.plannedFuture;
  return {
    before: age(current),
    after: age([...current.filter((g) => g.id !== replaceId), { ...goal, id: "study-preview" }]),
  };
}
