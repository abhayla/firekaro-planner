import { beforeAll, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { childNamedIn, studyGoalEffect } from "@/lib/study-abroad-effect";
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
