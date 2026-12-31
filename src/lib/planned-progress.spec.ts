/** Score, milestones and messages measure against the FIRE screen's figure for the saved plan. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { loadSeedPersona } from "@/lib/seed-persona";

describe("planned progress", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("household: same need and percentage as the FIRE screen", () => {
    loadSeedPersona(useHouseholdStore(), useAssumptionsStore());
    const fire = useFireDerive();
    expect(fire.savedPlan.value.need).toBe(fire.requiredContribution.value.progressNeedReal);
    expect(fire.savedPlan.value.need).toBeGreaterThan(fire.requiredContribution.value.needReal);
    expect(fire.savedPlan.value.percent).toBe(fire.householdProgressPercent.value);
    expect(fire.memberFinancials.value.fireProgressPercent).toBe(fire.savedPlan.value.percent);
    expect(fire.savedPlan.value.need).toBeGreaterThan(fire.fireNumber.value);
  });

  it("member: the score uses the percentage on their FIRE screen", () => {
    const household = useHouseholdStore();
    loadSeedPersona(household, useAssumptionsStore());
    useUiStore().viewingMemberId = household.earners[0]!.id;
    const fire = useFireDerive();
    expect(fire.memberFinancials.value.fireProgressPercent).toBe(fire.heroHeadline.value.progressPercent);
  });
});
