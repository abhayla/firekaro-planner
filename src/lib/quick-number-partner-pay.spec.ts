import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { applyQuickAnswers, partnerPayCarve, quickPlanHasPartnerPay } from "@/lib/quick-number";
import { derive } from "@/lib/derive";
import { emptyHousehold, useHouseholdStore } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { emptyQuickAnswers } from "@/types/quick-number";

const now = new Date("2027-01-01T12:00:00");
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-01" };
const answers = {
  ...emptyQuickAnswers(35),
  targetAge: 55,
  spend: 80_000,
  income: 200_000,
  sip: 70_000,
  includeSpouse: true,
};

function couple(extra: Partial<typeof answers> & { spendFixed?: boolean } = {}) {
  const store = useHouseholdStore();
  store.replaceAll(applyQuickAnswers(emptyHousehold(), { ...answers, ...extra }, { now }).household);
  const takeHome = () => derive(store.data, DEFAULT_ASSUMPTIONS, lens).monthlyTakeHome;
  const invested = () => store.data.investments.reduce((s, i) => s + (i.monthlyContribution ?? 0), 0);
  const partner = store.data.members.find((m) => m.id !== "quick-self" && m.role === "ADULT")!;
  return { store, takeHome, invested, partnerId: partner.id };
}

const pay = { annualCTC: 900_000, hikePercent: 0 };

describe("a partner's salary added after the quick calculator", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("is taken out of the household take-home, not added to it", () => {
    const { store, takeHome, invested, partnerId } = couple();
    const before = takeHome();
    const beforeInvested = invested();
    const carve = partnerPayCarve(store.data, partnerId, pay)!;
    expect(carve.toCTC).toBeLessThan(carve.fromCTC);

    store.updateMember(partnerId, { salary: pay });
    expect(takeHome()).toBeGreaterThan(before * 1.2);

    store.updateMember(carve.selfId, { salary: carve.toSalary });
    store.updateInvestment(carve.line!.id, { monthlyContribution: carve.line!.monthlyContribution });
    if (carve.leftover) store.updateRecurring(carve.leftover.id, { amount: carve.leftover.amount });
    expect(Math.abs(takeHome() - before)).toBeLessThan(before * 0.005);
    expect(Math.abs(invested() - beforeInvested)).toBeLessThanOrEqual(1);
    // The calculator can no longer be saved over this plan.
    expect(quickPlanHasPartnerPay(store.data)).toBe(true);
  });

  it("keeps take-home spent and invested from the bank when the partner's PF is more than was typed", () => {
    const { store, partnerId } = couple({ sip: 35_000 });
    const heavyPf = { annualCTC: 1_500_000, hikePercent: 0, vpfTopUpPercent: 100 };
    const carve = partnerPayCarve(store.data, partnerId, heavyPf)!;
    const fromBank = (line: number, leftover: number) => line + leftover;
    const line = store.data.investments.find((i) => i.id === carve.line!.id)!.monthlyContribution ?? 0;
    const leftover = store.data.expenses.recurring.find((r) => r.id === carve.leftover!.id)!.amount;
    expect(carve.line!.monthlyContribution).toBe(0);
    expect(fromBank(carve.line!.monthlyContribution, carve.leftover!.amount)).toBe(fromBank(line, leftover));
  });

  it("offers nothing when the pay cannot be inside it, or is already recorded", () => {
    const { store, partnerId } = couple();
    const offer = (id: string, ctc: number) =>
      partnerPayCarve(store.data, id, { annualCTC: ctc, hikePercent: 0 });
    expect(offer(partnerId, 90_000_000)).toBeNull();
    expect(offer("quick-self", 900_000)).toBeNull();
    store.updateMember(partnerId, { salary: { annualCTC: 500_000, hikePercent: 0 } });
    expect(offer(partnerId, 900_000)).toBeNull();
  });
});
