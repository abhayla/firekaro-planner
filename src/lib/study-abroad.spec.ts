import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { ForeignCost, Household } from "@/types/household";
import { foreignRise, foreignTodayAmount, withPricedForeignGoals } from "./study-abroad";

const usd: ForeignCost = {
  currency: "USD",
  yearlyCost: 50_000,
  oneOff: 5_000,
  years: 2,
  exchangeRate: 90,
  markup: 0.02,
  feeRise: 0.04,
  rupeeFall: 0.03,
  asOfYear: 2026,
};
const g = 1.04 * 1.03 - 1;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-29" };
const run = (h: Household) => derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026 });

describe("study abroad (F9)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("prices the whole course, later years' rises and the bank's margin included", () => {
    expect(foreignRise(usd)).toBeCloseTo(g);
    expect(foreignTodayAmount(usd, 2026)).toBeCloseTo((50_000 * (2 + g) + 5_000) * 90 * 1.02, -1);
    expect(foreignTodayAmount(usd, 2028)).toBeCloseTo(foreignTodayAmount(usd, 2026) * (1 + g) ** 2, -2);
  });

  it("moves the FIRE number by the goal at its own rise, not the Indian education rate", () => {
    const store = useHouseholdStore();
    store.hydrate();
    loadSeedPersona(store, useAssumptionsStore());
    const line = {
      id: "f",
      label: "x",
      todayAmount: foreignTodayAmount(usd, 2026),
      targetYear: 2040,
      isMultiYear: true,
      kind: "education" as const,
    };
    const withGoal = (foreign?: ForeignCost): Household => ({
      ...store.data,
      expenses: { ...store.data.expenses, plannedFuture: [{ ...line, foreign }] },
    });
    const steep = run(withGoal({ ...usd, rupeeFall: 0.1 }));
    const plain = run(withGoal(usd));
    expect(steep.regularTargetSchedule(14)).toBeGreaterThan(plain.regularTargetSchedule(14));
    const none = run({ ...store.data, expenses: { ...store.data.expenses, plannedFuture: [] } });
    expect(plain.fireNumber).toBeGreaterThan(none.fireNumber);
  });

  it("leaves a household without one exactly as it was", () => {
    const store = useHouseholdStore();
    store.hydrate();
    loadSeedPersona(store, useAssumptionsStore());
    expect(withPricedForeignGoals(store.data, 2030)).toBe(store.data);
  });
});

describe("study abroad on reload (F9)", () => {
  it("brings the stored rupee figure up to this year, and only once", () => {
    const old: ForeignCost = { ...usd, asOfYear: 2025 };
    const h = {
      expenses: { plannedFuture: [{ id: "f", label: "x", todayAmount: 1, targetYear: 2040, isMultiYear: true, foreign: old }] },
    } as unknown as Household;
    const once = withPricedForeignGoals(h, 2026);
    const twice = withPricedForeignGoals(once, 2026);
    expect(once.expenses.plannedFuture[0]!.todayAmount).toBe(foreignTodayAmount(old, 2026));
    expect(twice.expenses.plannedFuture[0]!.todayAmount).toBe(once.expenses.plannedFuture[0]!.todayAmount);
  });
});
