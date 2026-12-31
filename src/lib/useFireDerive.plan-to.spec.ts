/** No age past the plan-to age is priced, and member progress uses the headline's own need. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { loadSeedPersona } from "@/lib/seed-persona";

describe("figures past the plan-to age, and member progress", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("returns today's figure for an age past plan-to", () => {
    loadSeedPersona(useHouseholdStore(), useAssumptionsStore());
    const fire = useFireDerive();
    const past = fire.planToAge.value + 1;
    expect(fire.needAmount(past, null, 123)).toBe(123);
    expect(fire.needAmount(130, null, 123)).toBe(123);
    expect(fire.needAmount(fire.planToAge.value - 10, null, 123)).not.toBe(123);
  });

  it("member view: the progress target is the need the headline quotes", () => {
    const household = useHouseholdStore();
    loadSeedPersona(household, useAssumptionsStore());
    useUiStore().viewingMemberId = household.earners[0]!.id;
    const fire = useFireDerive();
    const hero = fire.heroHeadline.value;
    expect(hero.isMember).toBe(true);
    expect(hero.fireTargetForProgress).toBe(fire.requiredContribution.value.needReal);
    expect(hero.progressPercent).toBe(
      Math.min(100, Math.round((hero.corpusForProgress / hero.fireTargetForProgress) * 100)),
    );
  });
});
