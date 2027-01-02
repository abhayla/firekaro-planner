import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";
import { useFireDerive } from "@/lib/useFireDerive";
import { plainCopy } from "@/lib/plain-copy";

describe("one set of figures per app", () => {
  it("gives every caller the same figures, and hears a change deep in what is stored", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const first = useFireDerive();
    expect(useFireDerive()).toBe(first);
    const before = first.fireNumber.value;
    useHouseholdStore().data.expenses.avgMonthly *= 2;
    expect(first.fireNumber.value).toBeGreaterThan(before);
    useAssumptionsStore().values.inflation += 0.01;
    expect(first.planLeverEffects.value.baseline.currentMonthlyReal).toBeGreaterThanOrEqual(0);
  });

  it("does not carry figures over to another app", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const first = useFireDerive();
    setActivePinia(createPinia());
    loadSeed("ravi");
    expect(useFireDerive()).not.toBe(first);
  });

  it("copies the stored values exactly, without the reactive wrapper", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const household = useHouseholdStore().data;
    expect(plainCopy(household)).toEqual(household);
    expect(plainCopy(household).members).not.toBe(household.members);
  });
});
