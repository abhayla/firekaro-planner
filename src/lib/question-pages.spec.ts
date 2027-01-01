import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { emptyHousehold } from "@/stores/household";
import { sequenceRiskWarning } from "@/lib/decumulation";
import {
  isItEnough,
  monthlyWithdrawal,
  testRate,
  type Clock,
  type Savings,
  inputProblem,
} from "./question-pages";

const clock: Clock = { today: "2026-12-24", year: 2026, fy: "2026-27" };
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-24T06:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

const base = emptyHousehold();
const liquid: Savings = { equity: 3e7, deposits: 1e7, locked: 0 };

describe("is it enough", () => {
  const input = { age: 45, planToAge: 90, monthlySpend: 70_000, savings: liquid };

  it("uses the planner's safe rate and buffers, and the parts add up", () => {
    const r = isItEnough(base, input, clock);
    expect(r.safeRate).toBe(0.0312); // 45-year horizon
    // ADR-0009: the spending part covers the tax on drawing it, so it is above spending ÷ rate.
    expect(r.parts.spending).toBeGreaterThan((70_000 * 12) / 0.0312);
    expect(r.parts.spending).toBeLessThan(((70_000 * 12) / 0.0312) * 1.3);
    expect(
      r.parts.spending + r.parts.familyBuffer + r.parts.medicalBuffer + r.parts.healthCover,
    ).toBeCloseTo(r.need, 0);
    // One person aged 45 buying their own cover: a real sum, yet small beside the spending part.
    expect(r.parts.healthCover).toBeGreaterThan(0);
    expect(r.parts.healthCover).toBeLessThan(r.parts.spending * 0.3);
    expect(r.parts.medicalBuffer).toBeCloseTo(r.parts.spending * 0.2, 0);
    // The family buffer is 7.5% more spending, plus the slightly higher tax on it.
    const buffered = (r.need - r.parts.healthCover) / r.parts.spending;
    expect(buffered).toBeGreaterThanOrEqual(1.275);
    expect(buffered).toBeLessThan(1.3);
    expect(r.have).toBe(4e7);
    expect(r.verdict).toBe("enough");
  });

  it("says short with the gap", () => {
    const r = isItEnough(base, { ...input, monthlySpend: 200_000 }, clock);
    expect(r.verdict).toBe("short");
    expect(r.gap).toBeCloseTo(r.need - r.have, 0);
  });

  it("flags money locked until 60 instead of saying yes", () => {
    const r = isItEnough(base, { ...input, savings: { equity: 0, deposits: 2e6, locked: 6.5e7 } }, clock);
    expect(r.verdict).toBe("locked-money");
    expect(r.workableFromAge).toBeGreaterThan(45);
  });

  it("uses the visitor's age, not a default, for money locked until 60", () => {
    const allLocked: Savings = { equity: 0, deposits: 0, locked: 5e7 };
    const at = (age: number) =>
      isItEnough(base, { age, planToAge: 90, monthlySpend: 50_000, savings: allLocked }, clock);
    expect(at(65).verdict).toBe("enough");
    expect(at(45).verdict).toBe("locked-money");
    expect(at(45).workableFromAge).toBe(60);
    // Under 30 the lock is longer, never shorter.
    expect(at(20).verdict).toBe("locked-money");
  });

  it("counts all the reachable money, not just the slice the target needs", () => {
    const r = isItEnough(base, { ...input, savings: { equity: 3e7, deposits: 0, locked: 4e7 } }, clock);
    expect(r.verdict).toBe("enough");
  });

  it("asks more of a deposit holder, because the interest is taxed", () => {
    const need = (savings: { equity: number; deposits: number; locked: number }) =>
      isItEnough(base, { age: 40, planToAge: 90, monthlySpend: 100_000, savings }, clock).need;
    expect(need({ equity: 0, deposits: 5.2e7, locked: 0 })).toBeGreaterThan(
      need({ equity: 5.2e7, deposits: 0, locked: 0 }),
    );
  });

  it("refuses impossible inputs instead of altering them", () => {
    expect(inputProblem({ age: 45, planToAge: 40 })).toMatch(/last to an age/);
    expect(inputProblem({ age: 85, planToAge: 90 })).toMatch(/18 to 80/);
    expect(inputProblem({ age: 45, planToAge: 90, equityPercent: 150 })).toMatch(/0 to 100/);
    expect(inputProblem({ age: 45.5, planToAge: 90 })).toMatch(/whole years/);
    expect(inputProblem({ age: 45, planToAge: 90, ratePercent: 4 })).toBeNull();
  });

  it("gives no verdict without spending", () => {
    expect(isItEnough(base, { ...input, monthlySpend: 0 }, clock).verdict).toBe("unknown");
  });
});

describe("monthly withdrawal", () => {
  const r = monthlyWithdrawal(base, { retireAge: 45, planToAge: 90, savings: liquid }, clock);

  it("is the exact inverse of page 1", () => {
    const back = isItEnough(
      base,
      { age: 45, planToAge: 90, monthlySpend: r.monthlyAfterTax, savings: liquid },
      clock,
    );
    expect(Math.abs(back.need - 4e7)).toBeLessThan(500); // rupee rounding inside the kernel
  });

  it("takes tax off and holds back the buffers", () => {
    expect(r.monthlyAfterTax).toBeLessThan(r.monthlyBeforeTax);
    expect(r.yearlyBeforeTax - r.tax.total).toBeCloseTo(r.yearlyAfterTax, 0);
    expect(r.setAside).toBeCloseTo(4e7 - r.yearlyBeforeTax / r.safeRate, 0);
    expect(r.later[0].monthly).toBeGreaterThan(r.monthlyAfterTax);
  });

  it("warns when too much is locked for an early retiree", () => {
    const locked = monthlyWithdrawal(
      base,
      { retireAge: 40, planToAge: 90, savings: { equity: 0, deposits: 1e6, locked: 3.9e7 } },
      clock,
    );
    expect(locked.lockedMoneyShort).toBe(true);
    expect(r.lockedMoneyShort).toBe(false);
  });
});

describe("page 2 read back through page 1", () => {
  it("never asks for more money than was held, at any age or mix", () => {
    for (const retireAge of [25, 40, 55, 70]) {
      for (const total of [5e6, 2e7, 1.5e8]) {
        for (const lockedShare of [0, 0.9]) {
          const savings = {
            equity: total * (1 - lockedShare) * 0.7,
            deposits: total * (1 - lockedShare) * 0.3,
            locked: total * lockedShare,
          };
          const w = monthlyWithdrawal(base, { retireAge, planToAge: 90, savings }, clock);
          if (!(w.monthlyAfterTax > 0)) continue;
          const back = isItEnough(
            base,
            { age: retireAge, planToAge: 90, monthlySpend: w.monthlyAfterTax, savings },
            clock,
          );
          expect(back.need, `${retireAge}/${total}/${lockedShare}`).toBeLessThan(total * 1.001);
        }
      }
    }
  }, 60_000);
});

describe("plausibility", () => {
  it("keeps the headline figures in a sane band", () => {
    for (const age of [30, 40, 50, 60, 70]) {
      const r = monthlyWithdrawal(base, { retireAge: age, planToAge: 90, savings: liquid }, clock);
      const yearlyShare = r.yearlyAfterTax / 4e7;
      expect(yearlyShare).toBeGreaterThan(0.018);
      expect(yearlyShare).toBeLessThan(0.045);
    }
  });
});

describe("4% at 40", () => {
  const r = testRate(base, { retireAge: 40, planToAge: 90, equityPercent: 60, rate: 0.04 }, clock);

  it("compares against the planner's rate for a 50-year retirement", () => {
    expect(r.planner.rate).toBe(0.03);
    expect(r.years).toBe(50);
  });

  it("matches the planner's drawdown stress test", () => {
    const planner = sequenceRiskWarning({
      corpus: 1e7,
      annualRealWithdrawal: 4e5,
      expectedRealReturn: r.realReturn,
      yearsInRetirement: 50,
      fireAge: 40,
    });
    expect(r.tested.everythingFalls).toBe(planner.depletionAge ?? null);
  });

  it("a harsher test never lasts longer, and a lower rate never lasts shorter", () => {
    const age = (v: number | null) => v ?? 999;
    for (const o of [r.tested, r.planner]) {
      expect(age(o.sharesFall)).toBeLessThanOrEqual(age(o.steady));
      expect(age(o.everythingFalls)).toBeLessThanOrEqual(age(o.sharesFall));
    }
    expect(age(r.planner.everythingFalls)).toBeGreaterThanOrEqual(age(r.tested.everythingFalls));
  });
});

describe("the smaller-cover line", () => {
  it("never pays less for more savings", () => {
    const at = (deposits: number) =>
      monthlyWithdrawal(
        emptyHousehold(),
        { retireAge: 60, planToAge: 90, savings: { equity: 0, deposits, locked: 0 } },
        { today: "2026-12-29", year: 2026, fy: "2026-27" },
      ).monthlyAfterTax;
    expect(at(19_900_000)).toBeGreaterThanOrEqual(at(19_800_000));
  });
});
