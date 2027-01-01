import { describe, expect, it } from "vitest";
import { applyQuickAnswers, quickAnswersFromHousehold, keepsInvestChoice, quickSpending, QUICK_UNACCOUNTED_ID } from "./quick-number";
import { decodeQuickAnswers, encodeQuickAnswers } from "./quick-share";
import { derive } from "./derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { emptyQuickAnswers } from "@/types/quick-number";
import { createPinia, setActivePinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import type { Household } from "@/types/household";

const NOW = new Date("2026-06-01T00:00:00Z");
function emptyHousehold(): Household {
  setActivePinia(createPinia());
  return JSON.parse(JSON.stringify(useHouseholdStore().data)) as Household;
}
const base = { ...emptyQuickAnswers(), age: 35, targetAge: 50, spend: 60_000, income: 200_000, sip: 60_000, corpus: 3_000_000 };
const deriveFor = (hh: Household) =>
  derive(
    hh,
    DEFAULT_ASSUMPTIONS,
    { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-06-01" },
    { currentYear: 2026 },
  );
const run = (a: typeof base & { spendFixed?: boolean }) => applyQuickAnswers(emptyHousehold(), a, { now: NOW });
const planned = (r: ReturnType<typeof run>) =>
  r.household.expenses.avgMonthly +
  (r.household.expenses.recurring.find((x) => x.id === QUICK_UNACCOUNTED_ID)?.amount ?? 0);

describe("the confirmed spending line on /quick", () => {
  it("until confirmed, take-home not invested is counted as spending", () => {
    const r = run(base);
    expect(planned(r)).toBeGreaterThan(base.spend);
    expect(planned(r)).toBe(base.spend + r.unaccountedMonthly);
  });

  it("confirming the figure shown changes neither spending nor salary", () => {
    const before = run(base);
    const after = run({ ...base, spend: planned(before), spendFixed: true });
    expect(planned(after)).toBe(planned(before));
    expect(Math.abs(after.salaryAnnualCTC - before.salaryAnnualCTC)).toBeLessThanOrEqual(2000);
  });

  it("once confirmed, higher pay or a higher EMI does not move the spending", () => {
    const fixed = { ...base, spend: 80_000, spendFixed: true };
    for (const more of [{ income: 300_000 }, { hasLoan: true, emi: 30_000, loanRate: 0.08, loanYearsLeft: 10 }]) {
      const r = run({ ...fixed, ...more });
      expect(r.household.expenses.avgMonthly).toBe(80_000);
      expect(r.household.expenses.recurring.find((x) => x.id === QUICK_UNACCOUNTED_ID)).toBeUndefined();
    }
    expect(run({ ...fixed, income: 300_000 }).unaccountedMonthly).toBeGreaterThan(
      run(fixed).unaccountedMonthly,
    );
  });

  it("re-opening the calculator gives back the fixed spending and the take-home", () => {
    const fixed = { ...base, spend: 80_000, spendFixed: true };
    const r = run(fixed);
    const back = quickAnswersFromHousehold(r.household, undefined, NOW, undefined, {
      spendFixed: true,
      takeHome: fixed.income,
    })!;
    expect(back.spendFixed).toBe(true);
    expect(back.spend).toBe(80_000);
    expect(back.income).toBe(fixed.income);
    const again = applyQuickAnswers(r.household, back, { now: NOW, previousCreatedIds: r.createdIds });
    expect(Math.abs(again.salaryAnnualCTC - r.salaryAnnualCTC)).toBeLessThanOrEqual(2000);
  });

  it("with PF the only investing and no take-home, re-opening keeps the salary", () => {
    const a = { ...base, income: 0, sip: 5_000, spendFixed: true };
    const r = run(a);
    const back = quickAnswersFromHousehold(r.household, undefined, NOW, undefined, { spendFixed: true, takeHome: 0 })!;
    expect(back.sip).toBeGreaterThan(0);
    const again = applyQuickAnswers(r.household, back, { now: NOW, previousCreatedIds: r.createdIds });
    expect(Math.abs(again.salaryAnnualCTC - r.salaryAnnualCTC)).toBeLessThanOrEqual(2000);
  });

  it("the line counts spending added in the planner, and takes it off the left-over", () => {
    const a = { ...base, spend: 80_000, spendFixed: true };
    const r = run(a);
    const plain = quickSpending(r.household, a);
    r.household.expenses.recurring.push({
      id: "fees", label: "School fees", amount: 120_000, frequency: "A", source: "manual", ownerId: "Household",
    });
    const more = quickSpending(r.household, a);
    expect(more.monthly).toBe(plain.monthly + 10_000);
    expect(more.added).toBe(10_000);
    expect(more.leftover).toBe(plain.leftover - 10_000);
  });

  it("an EMI added in the planner is not shown as money left to invest", () => {
    const a = { ...base, spend: 80_000, spendFixed: true };
    const r = run(a);
    const plain = quickSpending(r.household, a);
    r.household.expenses.recurring.push({
      id: "auto-loan-car", label: "EMI — Car", amount: 25_000, frequency: "M", source: "auto-loan", sourceRefId: "car", ownerId: "Household",
    });
    const withLoan = quickSpending(r.household, a);
    expect(withLoan.monthly).toBe(plain.monthly);
    expect(withLoan.leftover).toBe(plain.leftover - 25_000);
  });

  it.each([
    { spend: 230_000, sip: 0 },
    { spend: 150_000, sip: 0, hasLoan: true, emi: 70_000, loanRate: 0.08, loanYearsLeft: 10 },
    { spend: 220_000, sip: 10_000 },
  ])("with nothing left over, confirming does not raise what is saved (%o)", (more) => {
    const a = { ...base, ...more };
    const before = run(a);
    const after = run({ ...a, spend: planned(before), spendFixed: true });
    expect(deriveFor(after.household).monthlyContribution).toBeLessThanOrEqual(
      deriveFor(before.household).monthlyContribution + 100,
    );
  });

  it("a lower figure leaves the salary, PF and saving as they were", () => {
    for (const sip of [0, 5_000, 30_000, 60_000]) {
      const a = { ...base, sip };
      const before = run(a);
      const after = run({ ...a, spend: 80_000, spendFixed: true });
      expect(Math.abs(after.salaryAnnualCTC - before.salaryAnnualCTC)).toBeLessThanOrEqual(2000);
      expect(after.household.expenses.notInvestedMonthly).toBeGreaterThan(0);
      expect(
        Math.abs(deriveFor(after.household).monthlyContribution - deriveFor(before.household).monthlyContribution),
      ).toBeLessThanOrEqual(200);
      expect(deriveFor(after.household).fireNumber).toBeLessThan(deriveFor(before.household).fireNumber);
    }
  });

  it.each([80_000, 120_000, 50_000])(
    "saving again after planner edits keeps the typed take-home (spending %i)",
    (spend) => {
      let r = run({ ...base, spend: 80_000, spendFixed: true });
      r.household.expenses.avgMonthly = spend;
      r.household.expenses.recurring.push({
        id: "fees", label: "School fees", amount: 20_000, frequency: "M", source: "manual", ownerId: "Household",
      });
      for (let i = 0; i < 2; i += 1) {
        const back = quickAnswersFromHousehold(r.household, undefined, NOW, undefined, {
          spendFixed: true, takeHome: base.income,
        })!;
        expect(back.income).toBe(base.income);
        r = applyQuickAnswers(r.household, back, { now: NOW, previousCreatedIds: r.createdIds });
      }
    },
  );

  it("without the saved preferences the money not invested is not turned into spending", () => {
    const r = run({ ...base, spend: 80_000, spendFixed: true });
    r.household.expenses.recurring.push({
      id: "fees", label: "School fees", amount: 20_000, frequency: "M", source: "manual", ownerId: "Household",
    });
    const back = quickAnswersFromHousehold(r.household, undefined, NOW)!;
    expect(back.spendFixed).toBe(true);
    expect(back.spend).toBe(80_000);
    // Never more than what was typed (a bill added since is not added to it).
    expect(back.income!).toBeLessThanOrEqual(base.income + 4_000);
  });

  it.each([0, 60_000])('"I invest it" survives re-saving (typed investing %i)', (sip) => {
    let r = run({ ...base, sip, spend: 80_000, spendFixed: true });
    r.household.expenses.notInvestedMonthly = 0;
    const chosen = deriveFor(r.household);
    for (let i = 0; i < 2; i += 1) {
      const back = quickAnswersFromHousehold(r.household, undefined, NOW, undefined, {
        spendFixed: true, takeHome: base.income,
      })!;
      r = applyQuickAnswers(r.household, back, { now: NOW, previousCreatedIds: r.createdIds });
      expect(r.household.expenses.notInvestedMonthly).toBe(0);
      expect(r.household.expenses.recurring.find((x) => x.id === QUICK_UNACCOUNTED_ID)).toBeUndefined();
      const now = deriveFor(r.household);
      expect(Math.abs(now.monthlyContribution - chosen.monthlyContribution)).toBeLessThanOrEqual(
        chosen.monthlyContribution * 0.02,
      );
    }
    expect(quickSpending(r.household, { ...base, sip, spend: 80_000, spendFixed: true }).leftover).toBe(0);
  });

  it('"I invest it" holds only for the money it was said about', () => {
    const opened = { ...base, spend: 80_000 };
    expect(keepsInvestChoice(opened, { ...opened }, false)).toBe(true);
    for (const change of [{ income: 300_000 }, { spend: 40_000 }, { sip: 20_000 }, { hasLoan: true, emi: 25_000 }]) {
      expect(keepsInvestChoice(opened, { ...opened, ...change }, false)).toBe(false);
    }
    expect(keepsInvestChoice(opened, { ...opened }, true)).toBe(false);
  });

  it("a shared link keeps the confirmation, so it shows the same number", () => {
    expect(decodeQuickAnswers(encodeQuickAnswers({ ...base, spendFixed: true }))?.spendFixed).toBe(true);
    expect(decodeQuickAnswers(encodeQuickAnswers(base))?.spendFixed).toBeUndefined();
  });
});
