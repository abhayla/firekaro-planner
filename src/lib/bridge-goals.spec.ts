import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";

/** Already past the number, with most of it locked in PPF until 60. */
const years = (goalAmount: number, targetYear: number) => {
  const h = emptyHousehold();
  h.members = [
    {
      id: "a", name: "A", dateOfBirth: "1981-01-01", role: "ADULT", targetRetirementAge: 46, city: "Metro",
      health: "Healthy", riskAppetite: "Moderate", marital: "Single",
      salary: { annualCTC: 30e5, hikePercent: 0, hasEpf: false },
    },
  ];
  h.investments = [
    { id: "f", type: "MutualFunds", label: "Funds", value: 12e6, ownerId: "a" },
    { id: "p", type: "PPF", label: "PPF", value: 60e6, ownerId: "a" },
  ];
  h.expenses.avgMonthly = 1e5;
  if (goalAmount) {
    h.expenses.plannedFuture = [
      {
        id: "g", label: "Education", todayAmount: goalAmount, targetYear, isMultiYear: false,
        kind: "education", inflationBucket: "education", ownerId: "Household",
      },
    ];
  }
  const lens = { isFamilyView: true, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };
  return derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026 }).yearsToRegular;
};

describe("the before-60 check pays goals that fall due after the stop", () => {
  it.each([2031, 2036])("a large goal in %i cannot also be living money", (year) => {
    expect(years(8e6, year)).toBeGreaterThan(years(0, year));
  });
});
