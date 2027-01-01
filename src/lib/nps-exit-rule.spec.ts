import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household } from "@/types/household";

// The NPS exit rule changes after 15 years in it and at 60. The money needed and the date must come
// from the same rule: made-up households on which they did not.
const lens = { viewingMemberId: null, isFamilyView: true, currentFY: "2026-27", asOfDate: "2027-01-01" };
const run = (h: unknown) => derive(h as Household, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });

const atForty8 = {"id": "h", "name": "S", "members": [{"id": "a", "name": "a", "role": "ADULT", "dateOfBirth": "1979-01-01", "targetRetirementAge": 55, "salary": {"annualCTC": 1800000, "hasEpf": true, "employerNpsAnnual": 0}}], "liabilities": [], "insurance": [], "businesses": [], "otherIncome": [], "investments": [{"id": "mf", "type": "MutualFunds", "label": "Flexi cap", "value": 0, "monthlyContribution": 50000, "ownerId": "a"}, {"id": "na", "type": "NPS", "label": "NPS", "value": 5000000, "monthlyContribution": 15000, "ownerId": "a"}, {"id": "fd", "type": "FD", "label": "FD", "value": 2000000, "monthlyContribution": 0, "ownerId": "a"}], "expenses": {"avgMonthly": 45000, "recurring": [], "plannedFuture": []}};
const at37 = {"id": "h", "name": "S", "members": [{"id": "a", "name": "a", "role": "ADULT", "dateOfBirth": "1989-01-01", "targetRetirementAge": 60, "salary": {"annualCTC": 800000, "hasEpf": true, "employerNpsAnnual": 0}}], "liabilities": [{"id": "hl", "type": "HomeLoan", "label": "Home", "outstandingBalance": 8000000, "interestRate": 8.5, "emi": 70000, "remainingMonths": 200, "ownerId": "a"}], "insurance": [{"id": "l", "type": "Life", "insuredPersonId": "a", "sumAssured": 10000000, "annualPremium": 60000}], "businesses": [], "otherIncome": [], "investments": [{"id": "pf", "type": "EPF_VPF", "label": "VPF", "value": 500000, "monthlyContribution": 8000, "ownerId": "a"}, {"id": "mf", "type": "MutualFunds", "label": "Flexi cap", "value": 1000000, "monthlyContribution": 5000, "ownerId": "a"}, {"id": "na", "type": "NPS", "label": "NPS", "value": 5000000, "monthlyContribution": 40000, "ownerId": "a"}, {"id": "fd", "type": "FD", "label": "FD", "value": 2000000, "monthlyContribution": 0, "ownerId": "a"}], "expenses": {"avgMonthly": 40000, "recurring": [], "plannedFuture": []}};

const chosen53 = {"id": "h", "name": "S", "members": [{"id": "a", "name": "a", "role": "ADULT", "dateOfBirth": "1988-01-01", "targetRetirementAge": 53, "salary": {"annualCTC": 800000, "hasEpf": true, "employerNpsAnnual": 32000}}, {"id": "b", "name": "b", "role": "ADULT", "dateOfBirth": "1988-01-01", "targetRetirementAge": 53, "salary": {"annualCTC": 800000, "hasEpf": true, "employerNpsAnnual": 56000.00000000001}}], "liabilities": [], "insurance": [], "businesses": [], "otherIncome": [], "investments": [{"id": "pf", "type": "EPF_VPF", "label": "VPF", "value": 0, "monthlyContribution": 8000, "ownerId": "a"}, {"id": "na", "type": "NPS", "label": "NPS", "value": 1000000, "monthlyContribution": 40000, "ownerId": "a"}, {"id": "nb", "type": "NPS", "label": "NPS", "value": 1000000, "monthlyContribution": 40000, "ownerId": "b"}], "expenses": {"avgMonthly": 40000, "recurring": [], "plannedFuture": []}};

describe("NPS exit rule and the FIRE date", () => {
  it("shows the money needed under the rule that holds on the date", () => {
    // Stops before 60 with under 15 more years: the early-exit rule, not the one at 60.
    const r = run(atForty8);
    expect(r.householdFireAge).toBe(59);
    expect(r.fireNumber / 1e7).toBeCloseTo(1.58, 2);
  });
  it("does not give a late date when an earlier stop already works", () => {
    const r = run(at37);
    expect(r.yearsToRegular).toBeLessThanOrEqual(17);
    expect(r.householdFireAge).toBeLessThanOrEqual(55);
    // Nothing may name an earlier age than the date.
    expect(r.bridgeCoverage!.effectiveFireAge).toBeGreaterThanOrEqual(r.householdFireAge!);
  });
  it("prices a chosen stop age on that age's own rule when the passes swing far apart", () => {
    const r = run(chosen53);
    expect(r.householdFireAge).toBe(53);
    expect(r.fireNumber / 1e5).toBeCloseTo(75.1, 0);
  });
});
