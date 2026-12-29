import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadMauryasSeed } from "@/seeds/mauryas";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

describe("tax on withdrawals uses the date the plan reaches, not the hoped-for age (ADR-0009)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("a target of 50 that is only reached after 60 is taxed with nothing locked", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadMauryasSeed(h, a, LENS.currentFY);
    const k = derive(h.data, a.values, LENS);
    expect(k.anchorAge + k.yearsToRegular).toBeGreaterThanOrEqual(60);
    expect(k.taxProfile.mixes).toHaveLength(1);
    expect(Math.round(k.baseFireNumber / 1e5)).toBe(761);
  });

  it("a target past 60 that is reached before 60 keeps the locked money out of what is sold", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    for (const m of h.data.members) m.targetRetirementAge = 62;
    h.data.investments = h.data.investments.filter((i) => i.type !== "NPS");
    const k = derive(h.data, a.values, LENS);
    expect(k.anchorAge + k.yearsToRegular).toBeLessThan(60);
    expect(k.taxProfile.mixes).toHaveLength(2);
  });

  it("a plan that stops before 60 still keeps the locked money out of what is sold", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    const k = derive(h.data, a.values, LENS);
    expect(k.anchorAge + k.yearsToRegular).toBeLessThan(60);
    expect(k.taxProfile.mixes).toHaveLength(2);
  });
});
