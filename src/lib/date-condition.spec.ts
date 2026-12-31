/** A date whose money lasts only at a return today's mix does not earn says so, with that age. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { useFireDerive } from "./useFireDerive";
import { dateConditionText } from "./date-condition";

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
