/** F9: what a study-abroad goal does to the headline FIRE age, shown before it is saved. Pure. */
import { isAnswerAge } from "@/lib/latest-stop-age";
import type { Household, PlannedFutureLine } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import { derive } from "@/lib/derive";
import type { DeriveOverrides } from "@/lib/derive-overrides";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";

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
    return isAnswerAge(k.householdFireAge, k.planToAge, k.anchorAge, k.olderAgeShift) ? k.householdFireAge : null;
  };
  const current = household.expenses.plannedFuture;
  return {
    before: age(current),
    after: age([...current.filter((g) => g.id !== replaceId), { ...goal, id: "study-preview" }]),
  };
}

export interface GoalCost {
  /** ₹ a month over today's saving, in today's money, that keeps the FIRE age where it was.
   *  Null when no amount does, or when the age does not move by a year. */
  extraMonthly: number | null;
  /** True when that much more is beyond what the household's pay allows. */
  beyondPay: boolean;
  /** The amount needed on the day work stops at the planned age. */
  need: { before: number; after: number };
  /** The same with the goals paid before then: what savings are measured against. */
  total: { before: number; after: number };
}

const STEP = 500;
/** Past this no amount is quoted. */
const MOST = 1e8;

export function studyGoalCost(
  household: Household,
  assumptions: Assumptions,
  goal: Omit<PlannedFutureLine, "id">,
  clock: { today: string; year: number; fy: string },
  replaceId: string | null,
  effect: GoalEffect,
  stopAge: number,
): GoalCost {
  const lens = { isFamilyView: false, viewingMemberId: null, currentFY: clock.fy, asOfDate: clock.today };
  const current = household.expenses.plannedFuture;
  const changed: Household = {
    ...household,
    expenses: {
      ...household.expenses,
      plannedFuture: [...current.filter((g) => g.id !== replaceId), { ...goal, id: "study-preview" }],
    },
  };
  const at = (snapshot: Household) =>
    requiredMonthlyContributionFor({ snapshot, assumptions, lens, targetAge: stopAge, currentYear: clock.year, solve: false });
  const was = at(household);
  const now = at(changed);
  const cost: GoalCost = {
    extraMonthly: null,
    beyondPay: false,
    need: { before: was.needReal, after: now.needReal },
    total: { before: was.progressNeedReal, after: now.progressNeedReal },
  };

  const target = effect.before;
  if (target == null || (effect.after != null && effect.after - target < 1)) return cost;
  // The extra must work both as a new investment on top of the plan and as a higher level of
  // saving (What-If's control), which also changes how withdrawals are taxed.
  const startAtAge = Math.floor(derive(changed, assumptions, lens, { currentYear: clock.year }).anchorAge);
  const reaches = (overrides: DeriveOverrides) => {
    const k = derive(changed, assumptions, lens, { currentYear: clock.year, ...overrides });
    return k.householdFireAge != null && k.householdFireAge <= target;
  };
  const keeps = (more: number) =>
    reaches({ extraContributionSegments: [{ amount: more, startAtAge }] }) &&
    reaches({ monthlySavingShiftReal: more });
  let high = Math.max(20, Math.ceil(now.currentMonthlyReal / STEP));
  while (!keeps(high * STEP)) {
    if (high * STEP > MOST) return cost;
    high *= 2;
  }
  let low = 0;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (keeps(mid * STEP)) high = mid;
    else low = mid;
  }
  cost.extraMonthly = high * STEP;
  cost.beyondPay = now.currentMonthlyReal + cost.extraMonthly > now.feasibleMonthlyCeilingReal;
  return cost;
}

/** What the goal does to the money asked for at the planned stop age, in one or two sentences. */
export function goalMoneyText(cost: GoalCost, stopAge: number, money: (rupees: number) => string): string {
  const change = cost.need.after - cost.need.before;
  const totalChange = cost.total.after - cost.total.before;
  // Compared in rupees: two different amounts can print alike.
  const moved = (rupees: number) => Math.abs(rupees) >= 1000;
  const [total, totalAfter] = [money(cost.total.before), money(cost.total.after)];
  const totalSays =
    total === totalAfter
      ? `the total to save goes ${totalChange > 0 ? "up" : "down"} by ${money(Math.abs(totalChange))}`
      : `the total to save goes from ${total} to ${totalAfter}`;
  if (!moved(change)) {
    return moved(totalChange) ? `Paid before you stop, so the number at ${stopAge} stays; ${totalSays}.` : "";
  }
  const number = change > 0 ? `Adds ${money(change)} to` : `Takes ${money(-change)} off`;
  // A course that runs across the stop also changes what is paid on the way.
  return moved(totalChange - change)
    ? `${number} the number at ${stopAge}, and ${totalSays}.`
    : `${number} the number at ${stopAge}.`;
}

/** Education goals that could be the course being typed: all but those naming a different child. */
export function possibleSameCourse<T extends { label: string }>(
  goals: T[],
  typedLabel: string,
  childNames: string[],
): T[] {
  const typedFor = childNamedIn(typedLabel, childNames);
  return goals.filter((g) => {
    const savedFor = childNamedIn(g.label, childNames);
    return !(typedFor && savedFor && typedFor !== savedFor);
  });
}
