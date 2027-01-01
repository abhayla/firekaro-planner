/** This release must open and save a plan written by the release after it (rollback safety). */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { householdSchema } from "@/types/household";
import { derive } from "@/lib/derive";
import * as traits from "@/lib/investment-traits";
import { quickPlanHasPartnerPay } from "@/lib/quick-number";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

describe("a plan saved by the next release", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("passes the schema with nothing dropped, and is worked out", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    const newer = JSON.parse(JSON.stringify(h.data));
    newer.expenses.notInvestedMonthly = 5000;
    newer.investments.push({
      id: "cash-1", type: "Cash", label: "Savings account", value: 200_000,
      monthlyContribution: 0, ownerId: "Joint", valueUpdatedOn: "2027-01-01",
    });
    const parsed = householdSchema.parse(newer);
    expect(parsed.expenses.notInvestedMonthly).toBe(5000);
    expect(parsed.investments.at(-1)).toEqual(newer.investments.at(-1));

    const cash = parsed.investments.at(-1)!;
    for (const trait of [
      traits.liquidity, traits.taxBucket, traits.inflationRoute, traits.assetClass,
      traits.returnBucketKey, traits.accessibilityClass, traits.liquidationTaxTreatment,
    ]) expect(trait(cash)).toBeDefined();
    expect(traits.typeLabel("Cash")).toBeTruthy();
    expect(Number.isFinite(derive(parsed, a.values, LENS).fireNumber)).toBe(true);
  });
});

describe("a calculator plan with a partner's salary split out", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("is told apart, so the calculator cannot write over the second salary", () => {
    const h = useHouseholdStore();
    const adult = {
      dateOfBirth: "1992-01-01", role: "ADULT", city: "Metro", health: "Healthy", riskAppetite: "Moderate",
      marital: "Married", planToAge: 90, targetRetirementAge: 50, salary: { annualCTC: 1_000_000, hikePercent: 8 },
    } as const;
    h.addMember({ id: "quick-self", name: "You", ...adult });
    expect(quickPlanHasPartnerPay(h.data)).toBe(false);
    h.addMember({ id: "quick-spouse", name: "Partner", ...adult });
    expect(quickPlanHasPartnerPay(h.data)).toBe(true);
  });
});
