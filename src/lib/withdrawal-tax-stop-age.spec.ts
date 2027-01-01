import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadVermasSeed } from "@/seeds/vermas";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

describe("tax on withdrawals uses the date the plan reaches, not the hoped-for age (ADR-0009)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("a target of 50 that is only reached after 60 is taxed with nothing locked", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadVermasSeed(h, a, LENS.currentFY);
    // Health cover is counted by default (F10). This test is about something else, so it is off here.
    h.data.healthPremiumAfterJob = 0;
    const k = derive(h.data, a.values, LENS);
    expect(k.anchorAge + k.yearsToRegular).toBeGreaterThanOrEqual(60);
    expect(k.taxProfile.mixes).toHaveLength(1);
    // 612 before ADR-0010: the date is later, and the tax mix is that date's.
    // 607 before the withdrawal rate stepped down gradually.
    // 616 before release 22: money not yet saved is taxed half as shares, half as deposits.
    // 645 before rent stopped being taxed beside a flat the plan sells.
    // 633 before the PF tax limit became per person, own money only.
    expect(Math.round(k.baseFireNumber / 1e5)).toBe(634);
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

  it("a higher return never shows a later date when the two passes flip across 60", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadVermasSeed(h, a);
    const lens = { ...LENS, currentFY: "2025-26" };
    const scaled = (f: number) => {
      const next = { ...a.values };
      for (const k of Object.keys(next) as (keyof typeof next)[]) {
        if (k.endsWith("Return")) (next as Record<string, unknown>)[k] = (next[k] as number) * f;
      }
      return derive(h.data, next, lens);
    };
    // Found by the property test: the second figure used to be a month LATER than the first.
    const lower = scaled(1.2763282418853523);
    const higher = scaled(1.2944272232979643);
    expect(higher.yearsToRegular).toBeLessThanOrEqual(lower.yearsToRegular);
    expect(higher.corpusOnlyYearsToRegular).toBeLessThanOrEqual(lower.corpusOnlyYearsToRegular);
  });
});
