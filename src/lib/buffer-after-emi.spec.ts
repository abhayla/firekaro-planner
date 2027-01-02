import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "@/lib/derive";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

describe("family buffer once an EMI has ended", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("does not keep a share of a payment that ends before work stops", () => {
    loadSeed("sharmas");
    const household = useHouseholdStore();
    const assumptions = useAssumptionsStore();
    const buffer = (endYear: number | undefined, amount: number) => {
      const h = JSON.parse(JSON.stringify(household.data));
      h.expenses.plannedFuture = [];
      h.expenses.recurring.push({
        id: "x", label: "Loan", amount, frequency: "M", source: "manual", endYear,
      });
      const withShare = derive(h, assumptions.values, lens).familyLayerCorpus;
      h.extendedFamilyContingencyPercent = 0;
      return withShare - derive(h, assumptions.values, lens).familyLayerCorpus;
    };
    // The buffer on a payment over before the stop is nil; on one that never ends it is not.
    const none = buffer(2027, 0);
    // (Not exactly equal: spending more until then changes the money held, and so the sale tax.)
    expect(Math.abs(buffer(2027, 50_000) / none - 1)).toBeLessThan(0.1);
    expect(buffer(undefined, 50_000) / none).toBeGreaterThan(1.2);
  });
});
