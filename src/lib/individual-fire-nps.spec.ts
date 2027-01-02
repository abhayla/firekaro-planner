import { describe, it, expect } from "vitest";
import { computeIndividualFire } from "@/lib/individual-fire";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household } from "@/types/household";

const household = {
  members: [
    { id: "a", name: "A", role: "ADULT", dateOfBirth: "1987-01-01", targetRetirementAge: 55, salary: { annualCTC: 2_400_000 } },
  ],
  investments: [{ id: "n", type: "NPS", label: "NPS", value: 5_000_000, monthlyContribution: 0, ownerId: "a" }],
  liabilities: [],
  insurance: [],
  otherIncome: [],
  businesses: [],
  expenses: { avgMonthly: 60_000, recurring: [], plannedFuture: [] },
} as unknown as Household;

describe("a member's NPS", () => {
  const run = (share: number, monthly = 0) =>
    computeIndividualFire(
      {
        ...household,
        investments: [{ ...household.investments[0], monthlyContribution: monthly }],
      } as Household,
      DEFAULT_ASSUMPTIONS,
      "a",
      "2026-27",
      undefined,
      new Date("2027-01-02"),
      { nps: { lockedShareOf: () => share, fundedShare: 1 } },
    )!;
  it("counts only what can be drawn towards the date, and all of it as owned", () => {
    const locked = run(0.8);
    expect(locked.attributableCorpus).toBe(5_000_000);
    expect(locked.usableCorpus).toBe(1_000_000);
    expect(locked.yearsToIndividualFire).toBeGreaterThan(run(0).yearsToIndividualFire);
  });
  it("does not count the locked part of new NPS saving either", () => {
    const locked = run(0.8, 25_000);
    expect(locked.spendableMonthly(30_000, 0)).toBeCloseTo(10_000);
    // A shortfall is drawn from savings, so it is not floored away.
    expect(locked.spendableMonthly(-10_000, 0)).toBe(-10_000);
    expect(locked.yearsToIndividualFire).toBeGreaterThan(run(0, 25_000).yearsToIndividualFire);
  });
});
