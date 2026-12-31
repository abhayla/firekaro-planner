/** A date whose money lasts only at a return today's mix does not earn says so, with that age. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { useFireDerive } from "./useFireDerive";
import { dateConditionFor, dateConditionText } from "./date-condition";

describe("the condition a FIRE date rests on", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("names the needed return and the age today's mix gives", () => {
    loadMehtasSeed(useHouseholdStore(), useAssumptionsStore());
    const fire = useFireDerive();
    const c = fire.dateCondition.value!;
    expect(c.age).toBe(fire.householdFireAge.value);
    expect(c.needs).toBeGreaterThan(c.earns);
    expect(c.todaysMixAge!).toBeGreaterThan(c.age);
    expect(dateConditionText(c).headline).toContain(`Age ${c.age} if`);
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

  it("says none only when no later age works either", () => {
    expect(dateConditionFor(result(51), () => result(null))?.todaysMixAge).toBeNull();
  });
});
