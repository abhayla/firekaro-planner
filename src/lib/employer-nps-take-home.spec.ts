import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { derive } from "@/lib/derive";
import { computeEarnerTaxCard } from "@/lib/tax-deductions";
import { employerNpsOf, netCashSalary } from "@/lib/salary-cash";
import { loadSeedPersona } from "@/lib/seed-persona";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useHouseholdStore } from "@/stores/household";

describe("employer NPS and take-home", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const withNps = (amount: number) => {
    const store = useHouseholdStore();
    loadSeedPersona(store, useAssumptionsStore());
    const h = JSON.parse(JSON.stringify(store.data)) as typeof store.data;
    const earner = h.members.find((m) => (m.salary?.annualCTC ?? 0) > 0)!;
    earner.salary!.employerNpsAnnual = amount;
    return { h, earner };
  };

  it("is money that never reaches the bank", () => {
    const base = { annualCTC: 2000000, annualPf: 0, annualTax: 200000, professionalTax: 2400 };
    expect(netCashSalary({ ...base, annualEmployerNps: 140000 }).annual).toBe(netCashSalary(base).annual - 140000);
  });

  it("counts only members on a salary", () => {
    expect(employerNpsOf([{ salary: { annualCTC: 0, employerNpsAnnual: 5000 } }, {}])).toBe(0);
  });

  it("lowers the household take-home, by more than the tax it saves", () => {
    const run = (amount: number) => derive(withNps(amount).h, useAssumptionsStore().values, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    expect(run(140000).monthlyTakeHome).toBeLessThan(run(0).monthlyTakeHome);
  });

  it("lowers the earner card too", () => {
    const card = (amount: number) => computeEarnerTaxCard(withNps(amount).earner, "2026-27", 0, "NEW");
    expect(card(140000).takeHome).toBeLessThan(card(0).takeHome);
  });
});

describe("employer NPS stays in savings", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("raises savings by the tax it saves, and lowers take-home by the payment less that tax", () => {
    const store = useHouseholdStore();
    const assumptions = useAssumptionsStore();
    loadSeedPersona(store, assumptions);
    const run = (amount: number) => {
      const h = JSON.parse(JSON.stringify(store.data)) as typeof store.data;
      h.members.find((m) => (m.salary?.annualCTC ?? 0) > 0)!.salary!.employerNpsAnnual = amount;
      return derive(h, assumptions.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" });
    };
    const [without, withNps] = [run(0), run(140000)];
    const taxSaved = without.annualTax - withNps.annualTax;
    expect(withNps.annualSavings - without.annualSavings).toBeCloseTo(taxSaved, 0);
    expect(Math.abs((without.monthlyTakeHome - withNps.monthlyTakeHome) * 12 - (140000 - taxSaved))).toBeLessThanOrEqual(12);
  });
});
