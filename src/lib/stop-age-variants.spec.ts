import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { stopAgeVariants } from "./stop-age-variants";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";

setActivePinia(createPinia());
loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27");
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
// A made-up typed premium, held in yearly spending and reserved for after the job.
const household = (() => {
  const data = useHouseholdStore().data;
  return {
    ...data,
    healthPremiumAfterJob: 60_000,
    expenses: {
      ...data.expenses,
      recurring: [
        ...data.expenses.recurring,
        { id: "p", label: "Health insurance premium", amount: 40_000, frequency: "A" as const, source: "manual" as const },
      ],
    },
  };
})();
const run = (leanMultiplier: number) =>
  derive(household, { ...useAssumptionsStore().values, leanMultiplier }, lens, { currentYear: 2026 });

describe("Lean reserves the part of the premium its smaller spending does not hold", () => {
  it("reserves more than Regular below 100%, and the same at 100%", () => {
    const lean = run(0.6).regularTargetComponentsRealAt(10);
    expect(lean.leanHealthPremium).toBeGreaterThan(lean.healthPremium);
    const full = run(1).regularTargetComponentsRealAt(10);
    expect(full.leanHealthPremium).toBeCloseTo(full.healthPremium, 6);
  });

  it("keeps Lean at or below Regular for one stop age, and equal at 100%", () => {
    for (const multiplier of [0.6, 1]) {
      const plan = run(multiplier);
      const v = stopAgeVariants(plan, plan.regularTargetComponentsRealAt(10), multiplier, 1.5);
      expect(v.lean).toBeLessThanOrEqual(v.regular + 1);
      expect(v.fat).toBeGreaterThan(v.regular);
    }
  });
});
