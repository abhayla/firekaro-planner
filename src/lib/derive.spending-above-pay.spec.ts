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

  it("gives no date while spending is above pay, and the chart draws on savings", () => {
    const k = run(140_000);
    expect(k.monthlyShortfall).toBeGreaterThan(0);
    expect(k.yearsToRegular).toBe(Number.POSITIVE_INFINITY);
    expect(k.projection[5].corpus).toBeLessThan(run(110_000).projection[5].corpus);
    const idle = derive({ ...household(140_000), expenses: { ...household(140_000).expenses, avgMonthly: 400_000 } }, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 });
    expect(idle.projection[3].corpus).toBeLessThan(idle.projection[0].corpus);
  });

  it("counts PF as money that cannot pay a bill", () => {
    // Take-home plus PF covers this spending; take-home alone does not.
    const h = household(130_000);
    h.investments.push({ id: "pf", type: "EPF_VPF", label: "PF", value: 500_000, monthlyContribution: 18_000, ownerId: "a" });
    const k = derive(h, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 });
    expect(k.monthlyContribution).toBeGreaterThan(0);
    expect(k.monthlyShortfall).toBeGreaterThan(0);
  });

  it("shows no shortfall when there is money left over", () => {
    expect(run(60_000).monthlyShortfall).toBe(0);
  });

  it("still reports the cash gap when some money is set aside as not invested", () => {
    const h = household(130_000);
    h.investments.push({ id: "pf", type: "EPF_VPF", label: "PF", value: 500_000, monthlyContribution: 18_000, ownerId: "a" });
    h.expenses.notInvestedMonthly = 40_000;
    expect(derive(h, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2027 }).monthlyShortfall).toBeGreaterThan(0);
  });

});
