import { runStressScenarios } from "@/lib/stress-test";
import { stopAgeVariants } from "@/lib/stop-age-variants";
import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { howLongItLasts, incomeIfYouStopToday, largestMonthlySpend } from "@/lib/income-today";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household, Investment, OtherIncomeLine } from "@/types/household";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-07-01" };
const clock = { currentYear: 2026 };

const rent = (monthly: number): OtherIncomeLine => ({
  id: "rent", type: "Rental", source: "Direct", amount: monthly, frequency: "M", ownerId: "a", isTaxExempt: false,
});

const household = (monthlyRent: number, extra: Investment[] = []): Household => ({
  id: "h",
  name: "Landlord",
  members: [{ id: "a", name: "A", role: "ADULT", dateOfBirth: "1986-07-01", targetRetirementAge: 55 }],
  investments: [{ id: "fd", type: "FD", label: "FD", value: 5_000_000, monthlyContribution: 0, ownerId: "a" }, ...extra],
  liabilities: [],
  insurance: [],
  businesses: [],
  otherIncome: monthlyRent ? [rent(monthlyRent)] : [],
  expenses: { avgMonthly: 80_000, recurring: [], plannedFuture: [] },
} as unknown as Household);

const need = (h: Household) =>
  derive(h, DEFAULT_ASSUMPTIONS, lens, clock).regularTargetComponentsRealAt(15).total;

const runsOut = (h: Household) =>
  howLongMoneyLasts(moneyAtStop({ snapshot: h, assumptions: DEFAULT_ASSUMPTIONS, lens, stopAge: 55, ...clock }))
    .steadyRunsOutAge ?? 200;

describe("rent that goes on after work stops", () => {
  it("never raises the money needed, and lowers it", () => {
    const needs = [0, 40_000, 80_000, 150_000, 300_000].map((r) => need(household(r)));
    for (let i = 1; i < 4; i++) expect(needs[i]!).toBeLessThanOrEqual(needs[i - 1]!);
    // Past the point where rent covers the spending, what is left over is saved and changes the
    // stop age the buffers are priced for, so the figure can move a little.
    expect(needs[4]!).toBeLessThan(needs[0]! * 0.4);
    expect(needs[2]!).toBeLessThan(needs[0]! * 0.7);
  });

  it("makes the money last longer", () => {
    expect(runsOut(household(80_000))).toBeGreaterThan(runsOut(household(0)));
  });

  it("counts in what can be spent if work stops today, and in how long that lasts", () => {
    const today = { fy: "2026-27", today: "2026-07-01", year: 2026 };
    const none = incomeIfYouStopToday(household(0), DEFAULT_ASSUMPTIONS, today);
    const let_ = incomeIfYouStopToday(household(80_000), DEFAULT_ASSUMPTIONS, today);
    expect(let_.monthlyAfterTax).toBeGreaterThan(none.monthlyAfterTax + 50_000);
    expect(howLongItLasts(let_.basis, 60_000).steadyUntil).toBeNull();
    expect(howLongItLasts(none.basis, 60_000).steadyUntil).not.toBeNull();
  });

  it("pays its own tax and the pot's when it is far above the spending", () => {
    // Deposits only, rent several times the spending: the interest is taxed at a high rate.
    const h = household(150_000);
    h.expenses.avgMonthly = 20_000;
    (h.investments[0] as Investment).value = 2_400_000;
    const r = incomeIfYouStopToday(h, DEFAULT_ASSUMPTIONS, { fy: "2026-27", today: "2026-07-01", year: 2026 });
    expect(howLongItLasts(r.basis, 20_000).steadyUntil).toBeNull();
    expect(largestMonthlySpend(r.basis).badStart).toBeGreaterThan(50_000);
  });

  it("never prices Lean above Regular where it covers the spending", () => {
    for (const monthly of [60_000, 100_000, 200_000, 400_000]) {
      const k = derive(household(monthly), DEFAULT_ASSUMPTIONS, lens, clock);
      const v = stopAgeVariants(k, k.regularTargetComponentsRealAt(15), 0.7, 1.5);
      expect(v.lean).toBeLessThanOrEqual(v.regular);
      expect(v.fat).toBeGreaterThanOrEqual(v.regular);
    }
  });

  it("is not counted as spare while loans are left unpaid", () => {
    const owing = household(80_000);
    owing.liabilities = [{ id: "l", type: "Home", label: "Loan", outstandingBalance: 30_000_000, emi: 250_000, interestRate: 0.085, ownerId: "a" }] as unknown as Household["liabilities"];
    const r = incomeIfYouStopToday(owing, DEFAULT_ASSUMPTIONS, { fy: "2026-27", today: "2026-07-01", year: 2026 });
    expect(r.monthlyAfterTax).toBe(0);
  });

  it("is not counted beside a property the plan holds as money and sells", () => {
    const shop = {
      id: "shop", type: "RealEstate", label: "Let shop", value: 10_000_000, ownerId: "a", realEstateRole: "Investment",
    } as Investment;
    const k = derive(household(70_000, [shop]), DEFAULT_ASSUMPTIONS, lens, clock);
    expect(k.taxProfile.rentNetAnnual).toBe(0);
    // The rent is still pay while working, so what is saved, and its tax mix, differ a little.
    expect(need(household(70_000, [shop])) / need(household(0, [shop]))).toBeCloseTo(1, 2);
  });

  it("keeps a buffer, and a date, where rent covers all the spending", () => {
    const rich = household(300_000);
    rich.healthPremiumAfterJob = 0;
    const k = derive(rich, DEFAULT_ASSUMPTIONS, lens, clock);
    expect(k.healthcareReservationPercent).toBeGreaterThan(0);
    expect(k.fireNumber).toBeGreaterThan(80_000 * 12);
    expect(k.yearsToRegular).toBeLessThanOrEqual(5);
  });

  it("gives a landlord with no savings a figure that does not use up a buffer", () => {
    const r = incomeIfYouStopToday(
      { ...household(80_000), investments: [] },
      DEFAULT_ASSUMPTIONS,
      { fy: "2026-27", today: "2026-07-01", year: 2026 },
    );
    const largest = largestMonthlySpend(r.basis);
    expect(largest.steady).toBeLessThanOrEqual(80_000);
  });
  it("keeps Lean no dearer than Regular, and Regular no dearer than Fat", () => {
    for (const r of [60_000, 150_000, 300_000]) {
      const k = derive(household(r), DEFAULT_ASSUMPTIONS, lens, clock);
      const v = stopAgeVariants(k, k.regularTargetComponentsRealAt(15), DEFAULT_ASSUMPTIONS.leanMultiplier, DEFAULT_ASSUMPTIONS.fatMultiplier);
      expect(v.lean).toBeLessThanOrEqual(v.regular);
      expect(v.regular).toBeLessThanOrEqual(v.fat);
    }
  });

  it("is not paid beside the price of a property before 60", () => {
    const shop = {
      id: "shop", type: "RealEstate", label: "Let shop", value: 10_000_000, ownerId: "a", realEstateRole: "Investment",
    } as Investment;
    const income = (r: number) =>
      derive(household(r, [shop]), DEFAULT_ASSUMPTIONS, lens, clock).bridgeCoverage?.bridgeIncomeAnnual;
    expect(income(70_000)).toBe(income(0));
  });
  it("moves a stress target by what the scenario changes, without inflating the goals", () => {
    const h = household(90_000);
    h.expenses.plannedFuture = [{ id: "g", label: "Goal", todayAmount: 10_000_000, targetYear: 2038, isMultiYear: false }] as Household["expenses"]["plannedFuture"];
    const k = derive(h, DEFAULT_ASSUMPTIONS, lens, clock);
    const result = runStressScenarios({
      annualExpenses: k.retirementAnnualExpensesToday,
      swr: k.effectiveSWR,
      expectedReturn: 0.1,
      totalCorpus: k.totalCorpus,
      annualIncomeTotal: 3_000_000,
      taxProfile: k.taxProfile,
      fireNumberToday: k.fireNumber,
    });
    // +50% spending: the planner's own figure for that household is the cap.
    const planner = derive({ ...h, expenses: { ...h.expenses, avgMonthly: 120_000 } }, DEFAULT_ASSUMPTIONS, lens, clock);
    const worst = Math.max(...result.results.map((r) => r.fireNumber));
    expect(worst).toBeLessThan(planner.fireNumber * 1.15);
  });
});
