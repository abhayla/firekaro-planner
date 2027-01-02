/** "Enough" means the amount and a bad start; the smaller late-stop amount is given only with both. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";
import { survivesBadStart } from "@/lib/enough";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

describe("enough", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const plan = (spendTimes: number, savingsTimes: number) => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    const data = JSON.parse(JSON.stringify(h.data));
    for (const r of data.expenses.recurring) r.amount *= spendTimes;
    for (const i of data.investments) i.value *= savingsTimes;
    return { data, assumptions: a.values };
  };

  it.each([[1, 1], [0.75, 4], [1, 4], [2, 1]])("no date named fails a bad start (spend %s, savings %s)", (e, i) => {
    const { data, assumptions } = plan(e, i);
    const k = derive(data, assumptions, LENS, { currentYear: 2026 });
    const age = k.householdFireAge;
    if (age != null && age <= 70) {
      expect(survivesBadStart({ snapshot: data, assumptions, lens: LENS, stopAge: age, currentYear: 2026 })).toBe(true);
    }
    // No other age may claim to come after it the wrong way round.
    expect(k.yearsToLean).toBeLessThanOrEqual(k.yearsToRegular);
    expect(k.yearsToFat).toBeGreaterThanOrEqual(k.yearsToRegular);
    expect(k.expectedYearsToRegular).toBeLessThanOrEqual(k.yearsToRegular);
  });

  it("keeps the table rate where nothing checks a bad start", () => {
    const { data, assumptions } = plan(1, 1);
    const late = { currentYear: 2026, targetRetirementAge: 68, npsExitYears: 38 };
    const checked = derive(data, assumptions, LENS, late);
    const plain = derive(data, assumptions, LENS, { ...late, tableRateOnly: true });
    expect(checked.effectiveSWR).toBeGreaterThan(checked.tableSWR);
    expect(plain.effectiveSWR).toBe(plain.tableSWR);
    const past = derive(data, assumptions, LENS, { currentYear: 2026, targetRetirementAge: 75, npsExitYears: 45 });
    expect(past.effectiveSWR).toBe(past.tableSWR);
  });
});
