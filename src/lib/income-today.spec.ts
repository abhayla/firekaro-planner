import { premiumAgeFactor } from "@/lib/health-after-job";
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore, emptyHousehold } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadVermasSeed } from "@/seeds/vermas";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household, Investment } from "@/types/household";
import { monthlyWithdrawal } from "@/lib/question-pages";
import { howLongItLasts, incomeIfYouStopToday, largestMonthlySpend } from "./income-today";
import { loadSeed } from "@/seeds";
import { formatINRCompact } from "@/lib/formatters";

const CLOCK = { today: "2026-12-29", year: 2026, fy: "2026-27" };

function household(investments: Investment[], age = 45): Household {
  return {
    ...emptyHousehold(),
    members: [
      {
        id: "you",
        name: "You",
        dateOfBirth: `${CLOCK.year - age}-01-01`,
        role: "ADULT",
        targetRetirementAge: 60,
        planToAge: 90,
        city: "Metro",
        health: "Healthy",
        riskAppetite: "Moderate",
        marital: "Single",
      },
    ],
    investments,
    expenses: { avgMonthly: 0, recurring: [], plannedFuture: [] },
  };
}
const hold = (type: Investment["type"], value: number): Investment => ({
  id: type,
  type,
  label: type,
  value,
  monthlyContribution: 0,
  ownerId: "you",
});
const loan = (outstandingBalance: number): Household["liabilities"][number] => ({
  id: "l",
  name: "Home",
  type: "HomeLoan",
  outstandingBalance,
  monthlyEMI: 40_000,
  interestRate: 8.5,
  ownerId: "you",
  isSharedWithSpouse: false,
});
const run = (h: Household) => incomeIfYouStopToday(h, DEFAULT_ASSUMPTIONS, CLOCK);

describe("income if you stop today (F4)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("equals the public withdrawal page for the same money", () => {
    // The page counts one 45-year-old's own health cover (F10); give the planner the same premium.
    // Health cover is sized by what the household spends, so the planner is given spending close to
    // the page's answer, plus the six months of it that the planner keeps back.
    const spend = 72_000;
    const planner = run({
      ...household([hold("MutualFunds", 30_000_000), hold("FD", 10_000_000 + 6 * spend)]),
      healthPremiumAfterJob: premiumAgeFactor(45),
      expenses: { avgMonthly: spend, recurring: [], plannedFuture: [] },
    });
    const page = monthlyWithdrawal(
      emptyHousehold(),
      { retireAge: 45, planToAge: 90, savings: { equity: 30_000_000, deposits: 10_000_000, locked: 0 } },
      CLOCK,
    );
    // Within 0.5%: the extra six months sit in deposits, which are taxed differently.
    expect(Math.abs(planner.monthlyAfterTax / page.monthlyAfterTax - 1)).toBeLessThan(0.005);
    expect(planner.lastsToAge).toBe(90);
  });

  it("counts three quarters of EPF below 55, not NPS or property, and says what is held back", () => {
    const base = run(household([hold("MutualFunds", 10_000_000)]));
    const more = run(
      household([
        hold("MutualFunds", 10_000_000),
        hold("EPF_VPF", 5_000_000),
        hold("NPS", 2_000_000),
        hold("RealEstate", 9_000_000),
      ]),
    );
    const open = run(household([hold("MutualFunds", 10_000_000), hold("EPF_VPF", 5_000_000)]));
    expect(open.monthlyAfterTax).toBeGreaterThan(base.monthlyAfterTax);
    expect(more.monthlyAfterTax).toBeCloseTo(open.monthlyAfterTax, 0);
    expect(more.leftOut).toEqual({ property: 9_000_000, nps: 2_000_000, lockedPf: 1_250_000, heldEpf: expect.any(Number), lockedMixed: 0, unvestedEsop: 0 });
  });

  it("counts PPF from 60, and all of EPF from 55", () => {
    expect(run(household([hold("PPF", 10_000_000)], 60)).status).toBe("ok");
    expect(run(household([hold("PPF", 10_000_000)], 45)).status).toBe("no-money");
    expect(run(household([hold("EPF_VPF", 10_000_000)], 55)).leftOut.lockedPf).toBe(0);
    expect(run(household([hold("EPF_VPF", 10_000_000)], 54)).leftOut.lockedPf).toBe(2_500_000);
  });

  it("locks PF by its owner's age, not the main earner's", () => {
    const h = household([hold("MutualFunds", 1_000_000)], 61);
    h.members.push({ ...h.members[0]!, id: "sp", name: "Spouse", dateOfBirth: "1986-01-01" });
    h.investments.push({ ...hold("EPF_VPF", 10_000_000), id: "sp-pf", ownerId: "sp" });
    expect(run(h).leftOut.lockedPf).toBe(2_500_000);
  });

  it("does not call the quick form's mixed figure PPF", () => {
    const h = household([{ ...hold("PPF", 5_000_000), quickSource: true }]);
    const r = run(h);
    expect(r.status).toBe("no-money");
    expect(r.leftOut).toMatchObject({ lockedPf: 0, lockedMixed: 5_000_000 });
  });

  it("taxes the quick form's mixed figure as a deposit from 60", () => {
    const big = 100_000_000;
    const mixedRun = run(household([{ ...hold("PPF", big), quickSource: true }], 62));
    const deposit = run(household([hold("FD", big)], 62));
    expect(mixedRun.monthlyAfterTax).toBeCloseTo(deposit.monthlyAfterTax, 0);
  });

  it("gives no figure past the age the plan runs to", () => {
    expect(run(household([hold("FD", 10_000_000)], 92)).status).toBe("past-plan");
  });

  it("sets a loan aside before anything is spent", () => {
    const h = household([hold("MutualFunds", 10_000_000)]);
    const without = run(h).monthlyAfterTax;
    h.liabilities = [
      {
        id: "l",
        name: "Home",
        type: "HomeLoan",
        outstandingBalance: 4_000_000,
        monthlyEMI: 40_000,
        interestRate: 8.5,
        ownerId: "you",
        isSharedWithSpouse: false,
      },
    ];
    expect(run(h).monthlyAfterTax).toBeLessThan(without);
    h.liabilities[0]!.outstandingBalance = 20_000_000;
    expect(run(h).status).toBe("all-set-aside");
  });

  it("says what the money would pay without the goals when they use it all", () => {
    const h = household([hold("MutualFunds", 10_000_000)]);
    h.expenses.plannedFuture = [
      { id: "g", label: "College", todayAmount: 20_000_000, targetYear: 2035, isMultiYear: false },
    ];
    const r = run(h);
    expect(r.status).toBe("all-set-aside");
    expect(r.monthlyWithoutGoals).toBeGreaterThan(0);
  });

  it("counts ESOP only from an entered vested figure", () => {
    const esop = hold("ESOP", 10_000_000);
    const reachable = (extra: Partial<Investment>) => run(household([{ ...esop, ...extra }])).reachable;
    expect(reachable({ vestedValueINR: 4_000_000 })).toBe(4_000_000);
    expect(reachable({ totalGrantValue: 10_000_000, vestedPercent: 60 })).toBe(6_000_000);
    // Options count the gain over the exercise price after tax.
    expect(reachable({ totalGrantValue: 5_000_000, vestedPercent: 100, exercisePrice: 40, fmvAtVest: 100 })).toBe(2_064_000);
    const blank = run(household([esop]));
    expect(blank.reachable).toBe(0);
    expect(blank.leftOut.unvestedEsop).toBe(10_000_000);
  });

  it("adds sale tax to a loan paid off, as to a goal", () => {
    const h = household([hold("MutualFunds", 30_000_000)]);
    h.liabilities = [loan(4_000_000)];
    h.expenses.plannedFuture = [
      { id: "g", label: "Car", todayAmount: 4_000_000, targetYear: 2030, isMultiYear: false },
    ];
    const r = run(h);
    expect(r.setAside.loans).toBeGreaterThan(4_000_000);
    expect(r.setAside.loans).toBeCloseTo(r.setAside.goals, 0);
    expect(r.basisAfterLoans.money).toBeCloseTo(30_000_000 - r.setAside.loans, 0);
  });

  it("holds back education rises above the deposit return until the goal year", () => {
    const goals = (extra: object) => {
      const h = household([hold("MutualFunds", 30_000_000)]);
      h.expenses.plannedFuture = [
        { id: "g", label: "College", todayAmount: 2_000_000, targetYear: 2036, isMultiYear: false, ...extra },
      ];
      return run(h).setAside.goals;
    };
    const { educationInflation, debtReturn } = DEFAULT_ASSUMPTIONS;
    const factor = ((1 + educationInflation) / (1 + debtReturn)) ** 10;
    expect(factor).toBeGreaterThan(1);
    expect(goals({ kind: "education" }) / goals({})).toBeCloseTo(factor, 6);
    expect(goals({ inflationBucket: "education" }) / goals({})).toBeCloseTo(factor, 6);
  });

  it("runs both halves on the money without goals when keeping them leaves nothing", () => {
    const h = household([hold("MutualFunds", 10_000_000)]);
    h.expenses.plannedFuture = [
      { id: "g", label: "College", todayAmount: 20_000_000, targetYear: 2035, isMultiYear: false },
    ];
    const r = run(h);
    expect(r.basis.money).toBe(0);
    expect(r.basisWithoutGoals.money).toBeGreaterThan(0);
    expect(howLongItLasts(r.basisWithoutGoals, r.monthlyWithoutGoals).steadyUntil).toBeNull();
  });

  it("says when no health premium is counted", () => {
    const h = household([hold("MutualFunds", 10_000_000)]);
    h.expenses.avgMonthly = 50_000;
    expect(run(h).healthCounted).toBe(true);
    h.healthPremiumAfterJob = 0;
    expect(run(h).healthCounted).toBe(false);
  });

  it("stays finite and under the safe rate for the sample households", () => {
    for (const load of [loadSeedPersona, loadVermasSeed, loadMehtasSeed, loadIyersSeed]) {
      setActivePinia(createPinia());
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      const r = incomeIfYouStopToday(h.data, a.values, CLOCK);
      expect(Number.isFinite(r.monthlyAfterTax)).toBe(true);
      expect(r.monthlyAfterTax).toBeGreaterThanOrEqual(0);
      const rent = r.basis.profile.rentNetAnnual ?? 0;
      expect(r.monthlyAfterTax).toBeLessThanOrEqual((r.moneyUsed * 0.05 + rent) / 12);
    }
  });
});

describe("how long the money lasts (F2)", () => {
  beforeEach(() => setActivePinia(createPinia()));
  const basis = () =>
    run(household([hold("MutualFunds", 30_000_000), hold("FD", 20_000_000)])).basis;

  it("keeps money at the card's own monthly figure, in steady markets", () => {
    const r = run(household([hold("MutualFunds", 30_000_000), hold("FD", 20_000_000)]));
    expect(howLongItLasts(r.basis, r.monthlyAfterTax).steadyUntil).toBeNull();
  });

  it("never lasts longer by spending more, or after a bad start", () => {
    const b = basis();
    let previous = Infinity;
    for (const spend of [0, 50_000, 100_000, 200_000, 400_000, 800_000, 2_000_000]) {
      const r = howLongItLasts(b, spend);
      const steady = r.steadyUntil ?? Infinity;
      expect(steady).toBeLessThanOrEqual(previous);
      expect(r.badStartUntil ?? Infinity).toBeLessThanOrEqual(steady);
      previous = steady;
    }
  });

  it("handles nothing and far too much", () => {
    const b = basis();
    expect(howLongItLasts(b, 0).badStartUntil).toBeNull();
    expect(howLongItLasts(b, 100_000_000).steadyUntil).toBe(45);
    expect(howLongItLasts(b, Number.NaN).steadyUntil).toBeNull();
  });

  it("runs out sooner when spending creeps above price rises", () => {
    const h = household([hold("MutualFunds", 30_000_000)]);
    const plain = run(h).basis;
    const creeping = incomeIfYouStopToday(
      h,
      { ...DEFAULT_ASSUMPTIONS, expenseGrowthAboveInflationPercent: 3 },
      CLOCK,
    ).basis;
    expect(creeping.realReturn(0)).toBeLessThan(plain.realReturn(0));
  });
});

describe("the monthly figure shown on the card", () => {
  it.each(["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const)(
    "%s: the largest spend lasts, and a thousand more does not",
    (seed) => {
      setActivePinia(createPinia());
      loadSeed(seed);
      const result = incomeIfYouStopToday(useHouseholdStore().data, useAssumptionsStore().values, {
        today: "2026-12-30",
        year: 2026,
        fy: "2026-27",
      });
      for (const basis of [result.basis, result.basisWithoutGoals]) {
        const { badStart, steady } = largestMonthlySpend(basis);
        expect(steady).toBeGreaterThanOrEqual(badStart);
        if (badStart <= 0) continue;
        // Sane bound: an income for life is a few percent of the money a year.
        expect(badStart * 12).toBeLessThan(basis.money * 0.07 + (basis.profile.rentNetAnnual ?? 0));
        // The figure as the card prints it must itself last.
        const shown = formatINRCompact(badStart);
        const unit = shown.endsWith("Cr") ? 1e7 : shown.endsWith("L") ? 1e5 : 1e3;
        expect(howLongItLasts(basis, Math.round(Number(shown.replace(/[^0-9.]/g, "")) * unit)).badStartUntil).toBeNull();
        expect(howLongItLasts(basis, badStart).badStartUntil).toBeNull();
        expect(howLongItLasts(basis, badStart + 1000).badStartUntil).not.toBeNull();
        expect(howLongItLasts(basis, steady).steadyUntil).toBeNull();
        expect(howLongItLasts(basis, steady + 1000).steadyUntil).not.toBeNull();
      }
    },
  );
});
