import { describe, it, expect } from "vitest";
import { moneyPots } from "@/lib/money-pots";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Investment } from "@/types/household";

const ppf = (monthlyContribution: number): Investment => ({
  id: "p", type: "PPF", label: "PPF", value: 0, monthlyContribution, ownerId: "a",
});
const pots = (monthly: number) =>
  moneyPots({
    saving: DEFAULT_ASSUMPTIONS,
    epfReturn: DEFAULT_ASSUMPTIONS.epfReturn,
    holdings: [{ investment: ppf(monthly), share: 1, yearsLeft: 25 }],
    savedMonthly: monthly * 20,
    owners: [{ share: 1, yearsLeft: 25 }],
  });

describe("moneyPots — PPF takes no more than its yearly limit", () => {
  it("stops a rising typed amount at ₹1.5L a year and saves the rest elsewhere", () => {
    const monthly = 12_500;
    const p = pots(monthly);
    const held = p.heldAt(() => monthly * 20, 25);
    let atLimit = 0;
    const m = Math.pow(1 + DEFAULT_ASSUMPTIONS.ppfReturn, 1 / 12) - 1;
    for (let i = 0; i < 25 * 12; i++) atLimit = atLimit * (1 + m) + monthly;
    expect(held.byHolding.get("p")).toBeCloseTo(atLimit, 0);
    expect(held.savedShares).toBeGreaterThan(0);
  });
});

describe("derive — a PPF amount typed above the limit is not counted twice", () => {
  it("gives the same date and number as one typed at the limit", () => {
    const plan = (monthlyContribution: number) => {
      const h = emptyHousehold();
      h.members = [
        {
          id: "a", name: "A", dateOfBirth: "1991-01-01", role: "ADULT", targetRetirementAge: 50, city: "Metro",
          health: "Healthy", riskAppetite: "Moderate", marital: "Single",
          salary: { annualCTC: 12e5, hikePercent: 0, hasEpf: false },
        },
      ];
      h.investments = [ppf(monthlyContribution)];
      h.expenses.avgMonthly = 50_000;
      const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };
      const d = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026 });
      return [d.yearsToRegular, d.fireNumber];
    };
    expect(plan(100_000)).toEqual(plan(12_500));
  });
});

describe("derive — a number already met today, with the money locked", () => {
  it("never gives a later date for money added that is free to spend", () => {
    const years = (funds: number) => {
      const h = emptyHousehold();
      h.members = [
        {
          id: "a", name: "A", dateOfBirth: "1995-03-01", role: "ADULT", targetRetirementAge: 43, city: "Metro",
          health: "Healthy", riskAppetite: "Moderate", marital: "Single",
          salary: { annualCTC: 7.5e5, hikePercent: 0 },
        },
      ];
      h.investments = [
        { id: "epf", type: "EPF_VPF", label: "EPF", value: 3_694_228, monthlyContribution: 12_500, ownerId: "a" },
        { id: "p", type: "PPF", label: "PPF", value: 7_055_377, ownerId: "a" },
        ...(funds ? [{ id: "f", type: "MutualFunds" as const, label: "Funds", value: funds, ownerId: "a" }] : []),
      ];
      h.expenses.avgMonthly = 18_750;
      const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };
      return derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026 }).yearsToRegular;
    };
    const base = years(0);
    for (const funds of [1e5, 5e5, 1e6, 5e6]) expect(years(funds)).toBeLessThanOrEqual(base);
  });
});
