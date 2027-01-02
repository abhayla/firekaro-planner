import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-01" };

function household(spend: number) {
  const h = emptyHousehold();
  h.members = [
    { id: "a", name: "A", dateOfBirth: "1992-01-01", role: "ADULT", targetRetirementAge: 55, city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Single", salary: { annualCTC: 1_800_000 } },
  ] as never;
  h.investments = [{ id: "mf", type: "MutualFunds", label: "MF", value: 5_000_000, monthlyContribution: 0, ownerId: "a" }];
  h.expenses.avgMonthly = spend;
  return h;
}
const run = (spend: number) => derive(household(spend), DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 });

describe("spending above pay comes out of savings while working", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("draws on savings until pay catches up", () => {
    const k = run(140_000);
    expect(k.monthlyShortfall).toBeGreaterThan(0);
    const inflow = k.householdContributionSchedule as (y: number) => number;
    expect(inflow(0)).toBeLessThan(0);
    expect(inflow(15)).toBeGreaterThan(0);
  });

  it("gives no date once the savings cannot cover the gap", () => {
    const h = household(140_000);
    h.investments[0].value = 50_000;
    expect(derive(h, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 }).yearsToRegular).toBe(Number.POSITIVE_INFINITY);
  });

  it("counts PF as money that cannot pay a bill", () => {
    // Take-home plus PF covers this spending; take-home alone does not.
    const h = household(130_000);
    h.investments.push({ id: "pf", type: "EPF_VPF", label: "PF", value: 500_000, monthlyContribution: 18_000, ownerId: "a" });
    const k = derive(h, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 });
    expect(k.monthlyContribution).toBeGreaterThan(0);
    expect(k.monthlyShortfall).toBeGreaterThan(0);
  });

  it("gives no date when pay never catches up, and no shortfall when there is money left over", () => {
    expect(run(1_000_000).yearsToRegular).toBe(Number.POSITIVE_INFINITY);
    expect(run(60_000).monthlyShortfall).toBe(0);
  });
});
