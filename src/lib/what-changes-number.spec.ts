import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { whatChangesNumber } from "./what-changes-number";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };

describe.each(["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const)("what changes the number: %s", (seed) => {
  it("shows the dashboard's own figures", () => {
    setActivePinia(createPinia());
    loadSeed(seed);
    const input = {
      snapshot: useHouseholdStore().data,
      assumptions: useAssumptionsStore().values,
      lens,
      currentYear: 2026,
      stopAge: 55,
    };
    const rows = whatChangesNumber(input);
    const now = requiredMonthlyContributionFor({ ...input, targetAge: 55, solve: false }).needReal;
    const spend = rows.find((r) => r.label.startsWith("Spend"))!;
    expect(spend.need).toBeLessThan(now);
    // The line is the dashboard's own figure for the changed household.
    const { expenses } = input.snapshot;
    const less = { ...input.snapshot, expenses: { ...expenses, avgMonthly: expenses.avgMonthly - 10_000 } };
    expect(spend.need).toBe(
      requiredMonthlyContributionFor({ ...input, snapshot: less, targetAge: 55, solve: false }).needReal,
    );
    for (const r of rows) expect(r.inAll).toBeGreaterThanOrEqual(r.need - 1);
    expect(rows.some((r) => r.label === "Stop at 58")).toBe(true);
  });

  it("offers no spending cut to a household that spends less than the cut", () => {
    setActivePinia(createPinia());
    loadSeed(seed);
    const data = useHouseholdStore().data;
    const snapshot = { ...data, expenses: { avgMonthly: 8_000, recurring: [], plannedFuture: data.expenses.plannedFuture } };
    const rows = whatChangesNumber({ snapshot, assumptions: useAssumptionsStore().values, lens, currentYear: 2026, stopAge: 55 });
    expect(rows.some((r) => r.label.startsWith("Spend"))).toBe(false);
  });
});
