import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";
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
  members: [{ id: "a", name: "A", role: "self", dateOfBirth: "1986-07-01", targetRetirementAge: 55 }],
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
    for (let i = 1; i < needs.length; i++) expect(needs[i]!).toBeLessThanOrEqual(needs[i - 1]!);
    expect(needs[2]!).toBeLessThan(needs[0]! * 0.7);
  });

  it("makes the money last longer", () => {
    expect(runsOut(household(80_000))).toBeGreaterThan(runsOut(household(0)));
  });

  it("is not counted twice with a let property already held as money", () => {
    const flat: Investment = {
      id: "flat", type: "RealEstate", label: "Let flat", value: 20_000_000, ownerId: "a", realEstateRole: "Investment",
    } as Investment;
    // A 1.2% rent is below what the flat gives when counted as money, so nothing is added.
    const k = derive(household(20_000, [flat]), DEFAULT_ASSUMPTIONS, lens, clock);
    expect(k.taxProfile.rentNetAnnual).toBe(0);
  });
});
