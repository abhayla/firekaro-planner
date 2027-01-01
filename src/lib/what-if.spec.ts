import { describe, it, expect } from "vitest";
import { whatIf, type WhatIfChanges } from "./what-if";
import { derive } from "./derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";

setActivePinia(createPinia());
loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27");
const household = useHouseholdStore().data;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
const currentYear = 2026;
const plan = derive(household, DEFAULT_ASSUMPTIONS, lens, { currentYear });
const baseline = {
  annualExpenses: plan.annualExpensesToday,
  expectedReturn: plan.blendedReturn,
  inflation: DEFAULT_ASSUMPTIONS.inflation,
};
const run = (changes: WhatIfChanges) =>
  whatIf({ household, assumptions: DEFAULT_ASSUMPTIONS, lens, currentYear, baseline, changes });

describe("What-If runs the planner on a changed plan", () => {
  it("gives the plan's own answer when nothing is changed", () => {
    const r = run({
      annualExpenses: baseline.annualExpenses,
      expectedReturn: baseline.expectedReturn,
      inflation: baseline.inflation,
      lumpSum: 0,
    });
    expect(r.fireNumber).toBe(plan.fireNumber);
    expect(r.yearsToRegular).toBe(plan.yearsToRegular);
  });

  it("spending more raises the target AND lowers what is saved", () => {
    const r = run({ annualExpenses: baseline.annualExpenses + 120_000 });
    expect(r.annualExpensesToday).toBeCloseTo(plan.annualExpensesToday + 120_000, 0);
    expect(r.fireNumber).toBeGreaterThan(plan.fireNumber);
    expect(r.monthlyContribution).toBeLessThan(plan.monthlyContribution);
    expect(r.yearsToRegular).toBeGreaterThan(plan.yearsToRegular);
  });

  it("moves the date the right way for each lever", () => {
    const years = plan.yearsToRegular;
    expect(run({ monthlyContribution: plan.monthlyContribution + 50_000 }).yearsToRegular).toBeLessThan(years);
    expect(run({ lumpSum: 5_000_000 }).yearsToRegular).toBeLessThan(years);
    expect(run({ stepUpPercent: 10 }).yearsToRegular).toBeLessThan(years);
    expect(run({ inflation: baseline.inflation + 0.02 }).yearsToRegular).toBeGreaterThan(years);
    expect(run({ expectedReturn: baseline.expectedReturn - 0.02 }).yearsToRegular).toBeGreaterThan(years);
    expect(run({ swr: 0.025 }).fireNumber).toBeGreaterThan(plan.fireNumber);
  });

  it("typing the saving the plan already has changes nothing, and saving more never delays", () => {
    const same = run({ monthlyContribution: plan.monthlyContribution });
    expect(same.yearsToRegular).toBe(plan.yearsToRegular);
    const more = run({ monthlyContribution: plan.monthlyContribution + 5_000 });
    expect(more.yearsToRegular).toBeLessThanOrEqual(plan.yearsToRegular);
    const less = run({ monthlyContribution: plan.monthlyContribution - 5_000 });
    expect(less.yearsToRegular).toBeGreaterThanOrEqual(plan.yearsToRegular);
  });

  // The quoted rate may rise with a windfall: more of the money then earns what the holdings earn.
  it("a large bill delays the date, and a windfall brings it nearer", () => {
    expect(run({ lumpSum: -5_000_000 }).yearsToRegular).toBeGreaterThan(plan.yearsToRegular);
    expect(run({ lumpSum: 10_000_000 }).yearsToRegular).toBeLessThan(plan.yearsToRegular);
  });

  it("a bigger bill never gives an earlier date, and one beyond the savings gives none", () => {
    const sellable = household.investments
      .filter((i) => i.type !== "RealEstate")
      .reduce((sum, i) => sum + i.value, 0);
    let previous = plan.yearsToRegular;
    for (let step = 1; step <= 25; step++) {
      const bill = (sellable * step) / 20;
      const r = run({ lumpSum: -bill });
      expect(r.yearsToRegular).toBeGreaterThanOrEqual(previous);
      expect(r.unpaidBill > 0).toBe(bill > sellable + 1);
      if (bill > sellable + 1) expect(r.yearsToRegular).toBe(Infinity);
      previous = r.yearsToRegular;
    }
  });

  it("a bill never brings the date nearer, whatever the savings are made of", () => {
    const mix = (locked: "PPF" | "EPF_VPF", lockedValue: number) => ({
      ...household,
      investments: [
        { id: "l", type: locked, value: lockedValue, ownerId: "Joint" },
        { id: "s", type: "Stocks", value: 2_000_000, ownerId: "Joint" },
      ] as typeof household.investments,
    });
    for (const h of [mix("PPF", 3_000_000), mix("PPF", 10_000_000), mix("EPF_VPF", 10_000_000)]) {
      const at = (lumpSum: number) =>
        whatIf({ household: h, assumptions: DEFAULT_ASSUMPTIONS, lens, currentYear, baseline, changes: { lumpSum } })
          .yearsToRegular;
      const none = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear }).yearsToRegular;
      for (const bill of [1_000_000, 6_000_000, 12_000_000]) {
        expect(at(-bill)).toBeGreaterThanOrEqual(none);
      }
    }
  });

  it("money received never delays, even with nothing invested yet", () => {
    const empty = { ...household, investments: [] };
    const at = (lumpSum: number) =>
      whatIf({ household: empty, assumptions: DEFAULT_ASSUMPTIONS, lens, currentYear, baseline, changes: { lumpSum } });
    expect(at(10_000_000).yearsToRegular).toBeLessThanOrEqual(at(0).yearsToRegular);
  });

  it("applies a spending cut deeper than the everyday figure", () => {
    const r = run({ annualExpenses: household.expenses.avgMonthly > 0 ? 100_000 : 0 });
    expect(r.annualExpensesToday).toBeCloseTo(100_000, -2);
  });

  it("never says 'now' while the money is short of the target", () => {
    const r = run({ monthlyContribution: plan.monthlyContribution * 20 });
    expect(r.yearsToRegular).toBeGreaterThan(0);
  });

  it("can turn a plan that never gets there into one that does", () => {
    const stuck = run({ monthlyContribution: 0 });
    expect(Number.isFinite(stuck.yearsToRegular)).toBe(false);
    expect(Number.isFinite(run({ monthlyContribution: 100_000 }).yearsToRegular)).toBe(true);
  });

  it("does not change the household it was given", () => {
    const before = JSON.stringify(household);
    run({ annualExpenses: 2_000_000, lumpSum: 1_000_000 });
    expect(JSON.stringify(household)).toBe(before);
  });
});
