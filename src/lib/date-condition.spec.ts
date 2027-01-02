/** A date whose money lasts only at a return today's mix does not earn says so, with that age. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { useFireDerive } from "./useFireDerive";
import { derive } from "./derive";
import { dateConditionFor, dateConditionText } from "./date-condition";

describe("the condition a FIRE date rests on", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("names the needed return and the age today's mix gives", () => {
    loadMehtasSeed(useHouseholdStore(), useAssumptionsStore());
    // A higher rate than the planner's own, so that today's mix falls short of what it needs.
    useAssumptionsStore().values.swrOverride = 0.045;
    // The date on screen also has to be one the money lasts from, which can settle the condition by
    // itself, so the wording is checked on the date the amount alone gives.
    const data = useHouseholdStore().data;
    const values = useAssumptionsStore().values;
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-02" };
    const at = (atTodaysMix: boolean, targetRetirementAge?: number) =>
      derive(data, values, lens, { currentYear: 2027, amountOnly: true, atTodaysMix, targetRetirementAge });
    const shown = at(false);
    const c = dateConditionFor(shown, (stopAge) => at(true, stopAge))!;
    expect(c.age).toBe(shown.householdFireAge);
    expect(c.needs).toBeGreaterThan(c.earns);
    // A later age, or the same age after more months of saving.
    expect(c.todaysMixAge! > c.age || (c.todaysMixAge === c.age && c.extraMonths > 0)).toBe(true);
    expect(dateConditionText(c).headline).toContain(`Age ${c.age} if`);
    // With the money check the date is later than the amount alone gives.
    expect(useFireDerive().householdFireAge.value!).toBeGreaterThan(c.age);
  });

  it("says nothing when today's mix carries the date", () => {
    loadIyersSeed(useHouseholdStore(), useAssumptionsStore());
    expect(useFireDerive().dateCondition.value).toBeNull();
  });
});

describe("before saying no age works on today's mix", () => {
  const result = (age: number | null) =>
    ({
      householdFireAge: age,
      yearsToRegular: age == null ? Infinity : age - 45,
      anchorAge: 45,
      planToAge: 90,
      latePlan: null,
      effectiveSWR: 0.035,
      retirementReturn: 0.07,
      realLivingReturn: 0.007,
      householdInflation: 0.0624,
    }) as never;

  it("asks at later stop ages and names the first that works", () => {
    const c = dateConditionFor(result(51), (stopAge) => result(stopAge != null && stopAge >= 61 ? stopAge : null));
    expect(c?.todaysMixAge).toBe(61);
  });

  it("still speaks when today's mix lands on the same age some months later", () => {
    const later = { ...(result(51) as object), yearsToRegular: 6.34 } as never;
    const c = dateConditionFor(result(51), () => later)!;
    expect(c.todaysMixAge).toBe(51);
    expect(c.extraMonths).toBe(4);
    expect(dateConditionText(c).detail).toContain("4 more months of saving");
  });

  it("says none only when no later age works either", () => {
    expect(dateConditionFor(result(51), () => result(null))?.todaysMixAge).toBeNull();
  });
});
