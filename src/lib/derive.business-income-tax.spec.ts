import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household } from "@/types/household";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };

/** A made-up shop owner with no salary: the tax on the profit must come out of what is saved. */
function shopOwner(annualProfit: number): Household {
  const h = emptyHousehold();
  h.members = [
    { id: "a", name: "A", dateOfBirth: "1986-01-01", role: "ADULT", targetRetirementAge: 55, city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Single" },
  ];
  h.businesses = [{ id: "b", name: "Shop", ownerId: "a", annualProfit, frequency: "A", sharePercent: 100, isOperated: true, legalKind: "SoleProp" }];
  h.investments = [{ id: "mf", type: "MutualFunds", label: "MF", value: 5_000_000, monthlyContribution: 40_000, ownerId: "a" }];
  h.expenses.avgMonthly = 150_000;
  return h;
}

describe("business income is taxed in the year-by-year saving, not only on screen", () => {
  it("moves the date later than a projection that leaves the tax in", () => {
    const k = derive(shopOwner(6_000_000), DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2026 });
    expect(k.annualTax).toBeGreaterThan(500_000);
    // With the tax left in, this household showed 12.7 years; taxed, 17.1.
    // Separate money pots: 20.1, because saving that is not yet in any row goes half into deposits.
    expect(k.yearsToRegular).toBeGreaterThan(19);
    expect(k.yearsToRegular).toBeLessThan(21);
  });
});
