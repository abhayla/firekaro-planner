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
      expect(rows[i]!.lasts!.steady ?? planToAge + 1).toBeLessThanOrEqual(rows[i - 1]!.lasts!.steady ?? planToAge + 1);
    }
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
