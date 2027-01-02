import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";
import { rateTable } from "@/lib/rate-table";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };

describe("withdrawal rate table", () => {
  it.each(["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const)("%s: a lower rate needs more and never runs out earlier", (seed) => {
    setActivePinia(createPinia());
    loadSeed(seed);
    const input = {
      snapshot: useHouseholdStore().data,
      assumptions: useAssumptionsStore().values,
      lens,
      currentYear: 2026,
      stopAge: 55,
    };
    const { rows, planToAge } = rateTable(input);
    const headline = requiredMonthlyContributionFor({ ...input, targetAge: 55, solve: false }).needReal;
    expect(rows.find((r) => r.used)!.need).toBe(headline);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.rate).toBeGreaterThan(rows[i - 1]!.rate);
      expect(rows[i]!.need).toBeLessThan(rows[i - 1]!.need);
      // Ravi holds nothing yet, so there is no lasting age to compare.
      if (rows[i]!.lasts) expect(rows[i]!.lasts!.steady ?? planToAge + 1).toBeLessThanOrEqual(rows[i - 1]!.lasts!.steady ?? planToAge + 1);
    }
  });

  it("prices the 3% row at 3% when a late stop leaves few years", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const base = { snapshot: useHouseholdStore().data, assumptions: useAssumptionsStore().values, lens, currentYear: 2026, stopAge: 70 };
    const { rows, rate } = rateTable(base);
    expect(rate).toBeGreaterThan(0.04);
    const [three, four, used] = [0.03, 0.04, rate].map((r) => rows.find((row) => row.rate === r)!);
    expect(used!.used).toBe(true);
    expect(three!.need / four!.need).toBeGreaterThan(1.15);
    expect(four!.need).toBeGreaterThan(used!.need);
  });

  it("gives each row what setting that rate would give", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const assumptions = useAssumptionsStore().values;
    const base = { snapshot: useHouseholdStore().data, lens, currentYear: 2026, stopAge: 55 };
    for (const rate of [0.03, 0.04]) {
      const row = rateTable({ ...base, assumptions }).rows.find((r) => r.rate === rate)!;
      const set = rateTable({ ...base, assumptions: { ...assumptions, swrOverride: rate } }).rows.find((r) => r.used)!;
      expect(row.need).toBe(set.need);
      expect(row.lasts).toEqual(set.lasts);
    }
  });

  it("does not charge goals due before the stop again, when spending has outrun income", () => {
    setActivePinia(createPinia());
    loadSeed("vermas");
    const household = useHouseholdStore().data;
    const snapshot = { ...household, expenses: { ...household.expenses, avgMonthly: household.expenses.avgMonthly * 2.5 } };
    const assumptions = useAssumptionsStore().values;
    const base = { assumptions, lens, currentYear: 2026, stopAge: 55 };
    const used = (h: typeof snapshot) => rateTable({ ...base, snapshot: h }).rows.find((r) => r.used)!;
    // Charged again, the goals before 55 ran the money out in a bad start at 88.
    expect(used(snapshot).lasts!.badStart ?? 200).toBeGreaterThan(90);
  });

  it("says nothing about lasting when nothing is invested", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const table = rateTable({
      snapshot: { ...useHouseholdStore().data, investments: [] },
      assumptions: useAssumptionsStore().values,
      lens,
      currentYear: 2026,
      stopAge: 55,
    });
    expect(table.rows.every((r) => r.lasts === null)).toBe(true);
  });

  it("shows two rows when the rate in use is 4%", () => {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const table = rateTable({
      snapshot: useHouseholdStore().data,
      assumptions: { ...useAssumptionsStore().values, swrOverride: 0.04 },
      lens,
      currentYear: 2026,
      stopAge: 55,
    });
    expect(table.rows.map((r) => r.rate)).toEqual([0.03, 0.04]);
  });
});
