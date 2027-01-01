import { beforeAll, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { childNamedIn, goalMoneyText, studyGoalCost, studyGoalEffect } from "@/lib/study-abroad-effect";
import { derive } from "@/lib/derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import type { Household, PlannedFutureLine } from "@/types/household";

const clock = { today: "2026-12-31", year: 2026, fy: "2026-27" };
const goal = (todayAmount: number): Omit<PlannedFutureLine, "id"> => ({
  label: "Abroad",
  todayAmount,
  targetYear: 2040,
  isMultiYear: true,
  durationYears: 4,
  kind: "education",
  inflationBucket: "education",
});

let household: Household;
beforeAll(() => {
  setActivePinia(createPinia());
  const store = useHouseholdStore();
  loadMehtasSeed(store, useAssumptionsStore(), new Date("2026-12-31"));
  household = store.data;
});

describe("studyGoalEffect", () => {
  it("leaves the age alone for a goal of nothing and never brings it earlier for a large one", () => {
    const none = studyGoalEffect(household, DEFAULT_ASSUMPTIONS, goal(0), clock);
    expect(none.after).toBe(none.before);
    const big = studyGoalEffect(household, DEFAULT_ASSUMPTIONS, goal(2e7), clock);
    expect(big.before).toBe(none.before);
    expect(big.after ?? Infinity).toBeGreaterThan(big.before ?? Infinity);
  });

  it("quotes no age past the plan-to age", () => {
    const huge = studyGoalEffect(household, DEFAULT_ASSUMPTIONS, goal(5e9), clock);
    expect(huge.after).toBeNull();
  });

  it("matches a child's name only as a whole word", () => {
    expect(childNamedIn("Anaya abroad", ["Ana", ""])).toBeNull();
    expect(childNamedIn("Priya abroad", ["Ria"])).toBeNull();
    expect(childNamedIn("Aarav's overseas Masters", ["Aarav", "Meera"])).toBe("Aarav");
  });

  it("does not count a replaced goal", () => {
    const existing = { ...goal(2e7), id: "old" };
    const h = { ...household, expenses: { ...household.expenses, plannedFuture: [existing] } };
    const replaced = studyGoalEffect(h, DEFAULT_ASSUMPTIONS, goal(2e7), clock, "old");
    expect(replaced.after).toBe(replaced.before);
  });
});

describe("what keeps the age, and what the goal does to the money", () => {
  const cost = (g: Omit<PlannedFutureLine, "id">, stopAge: number) => {
    const effect = studyGoalEffect(household, DEFAULT_ASSUMPTIONS, g, clock);
    return { effect, cost: studyGoalCost(household, DEFAULT_ASSUMPTIONS, g, clock, null, effect, stopAge) };
  };

  it("saving that much more gives the old age again, and 500 less does not", () => {
    const { effect, cost: c } = cost(goal(2e7), 55);
    expect(effect.after! - effect.before!).toBeGreaterThanOrEqual(1);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: clock.fy, asOfDate: clock.today };
    const changed = {
      ...household,
      expenses: { ...household.expenses, plannedFuture: [...household.expenses.plannedFuture, { ...goal(2e7), id: "x" }] },
    };
    const startAtAge = Math.floor(derive(changed, DEFAULT_ASSUMPTIONS, lens, { currentYear: clock.year }).anchorAge);
    const ages = (amount: number) =>
      [{ extraContributionSegments: [{ amount, startAtAge }] }, { monthlySavingShiftReal: amount }].map(
        (o) => derive(changed, DEFAULT_ASSUMPTIONS, lens, { currentYear: clock.year, ...o }).householdFireAge!,
      );
    expect(Math.max(...ages(c.extraMonthly!))).toBeLessThanOrEqual(effect.before!);
    expect(Math.max(...ages(c.extraMonthly! - 500))).toBeGreaterThan(effect.before!);
  });

  it("asks for nothing more when the age does not move", () => {
    expect(cost(goal(0), 55).cost.extraMonthly).toBeNull();
  });

  const rupees = (n: number) => String(Math.round(n));
  const base = { extraMonthly: null, beyondPay: false };

  it("says a goal paid before the stop leaves the number alone", () => {
    const text = goalMoneyText({ ...base, need: { before: 100000, after: 100000 }, total: { before: 100000, after: 150000 } }, 50, rupees);
    expect(text).toBe("Paid before you stop, so the number at 50 stays; the total to save goes from 100000 to 150000.");
  });

  it("says what a later goal adds to the number", () => {
    const text = goalMoneyText({ ...base, need: { before: 100000, after: 150000 }, total: { before: 100000, after: 150000 } }, 50, rupees);
    expect(text).toBe("Adds 50000 to the number at 50.");
  });

  it("gives both when a course runs across the stop", () => {
    const text = goalMoneyText({ ...base, need: { before: 100000, after: 150000 }, total: { before: 100000, after: 190000 } }, 50, rupees);
    expect(text).toBe("Adds 50000 to the number at 50, and the total to save goes from 100000 to 190000.");
  });

  it("does not call a small rise in the number paid-before-you-stop because both print alike", () => {
    const short = (n: number) => (n > 1e6 ? `${(n / 1e7).toFixed(2)}Cr` : String(n));
    const both = { before: 122_500_000, after: 122_545_904 };
    expect(goalMoneyText({ ...base, need: both, total: both }, 47, short)).toBe("Adds 45904 to the number at 47.");
  });
});
