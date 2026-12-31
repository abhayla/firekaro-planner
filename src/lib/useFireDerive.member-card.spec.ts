// The "Household vs individual" card prices each adult at their planned stop age, so it must give
// the same amount as that adult's own FIRE screen, whichever view is on.
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { loadSeedPersona } from "@/lib/seed-persona";
import { useFireDerive } from "@/lib/useFireDerive";

describe("member amount: comparison card vs the member's own screen", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    loadSeedPersona(useHouseholdStore(), useAssumptionsStore());
  });

  it("matches for every adult", () => {
    const h = useHouseholdStore();
    const ui = useUiStore();
    const fire = useFireDerive();
    const adults = h.data.members.filter((m) => m.role === "ADULT");
    expect(adults.length).toBeGreaterThan(1);
    for (const m of adults) {
      ui.setViewingMemberId(null);
      const fromHouseholdView = fire.needAmount(m.targetRetirementAge, m.id, 0);
      ui.setViewingMemberId(m.id);
      expect(fire.heroTargetAge.value).toBe(m.targetRetirementAge);
      expect(fire.requiredContribution.value.needReal).toBeCloseTo(fromHouseholdView, 0);
      expect(fromHouseholdView).toBeGreaterThan(0);
    }
  });
});
