import { describe, it, expect } from "vitest";
import { emptyHousehold } from "@/stores/household";
import { sequenceRiskWarning } from "@/lib/decumulation";
import {
  isItEnough,
  monthlyWithdrawal,
  testRate,
  yearlyWithdrawalTax,
  type Clock,
  type Savings,
} from "./question-pages";

const clock: Clock = { today: "2026-12-24", year: 2026, fy: "2026-27" };
const base = emptyHousehold();
const liquid: Savings = { equity: 3e7, deposits: 1e7, locked: 0 };

describe("is it enough", () => {
  const input = { age: 45, planToAge: 90, monthlySpend: 80_000, savings: liquid };

  it("uses the planner's safe rate and buffers, and the parts add up", () => {
    const r = isItEnough(base, input, clock);
    expect(r.safeRate).toBe(0.0325); // 45-year horizon
    expect(r.parts.spending).toBeCloseTo((80_000 * 12) / 0.0325, 0);
    expect(r.parts.spending + r.parts.familyBuffer + r.parts.medicalBuffer).toBeCloseTo(r.need, 0);
    expect(r.need / r.parts.spending).toBeCloseTo(1.275, 3);
    expect(r.have).toBe(4e7);
    expect(r.verdict).toBe("enough");
  });

  it("says short with the gap", () => {
    const r = isItEnough(base, { ...input, monthlySpend: 200_000 }, clock);
    expect(r.verdict).toBe("short");
    expect(r.gap).toBeCloseTo(r.need - r.have, 0);
  });

  it("flags money locked until 60 instead of saying yes", () => {
    const r = isItEnough(base, { ...input, savings: { equity: 0, deposits: 2e6, locked: 3.8e7 } }, clock);
    expect(r.verdict).toBe("locked-money");
    expect(r.workableFromAge).toBeGreaterThan(45);
  });

  it("gives no verdict without spending", () => {
    expect(isItEnough(base, { ...input, monthlySpend: 0 }, clock).verdict).toBe("unknown");
  });
});

describe("yearly withdrawal tax (new regime, FY 2026-27)", () => {
  it("is nil while the gain fits inside the basic exemption plus ₹1.25L", () => {
    // sale 7.5L → gain 5.25L = 4L + 1.25L
    expect(yearlyWithdrawalTax(750_000, 0).total).toBe(0);
  });

  it("taxes the gain above that at 12.5% plus cess", () => {
    // gain 14L − 4L − 1.25L = 8.75L
    expect(yearlyWithdrawalTax(2_000_000, 0).total).toBe(Math.round(875_000 * 0.125 * 1.04));
  });

  it("keeps the rebate on interest up to ₹12L when there is no sale", () => {
    expect(yearlyWithdrawalTax(0, 1_100_000).total).toBe(0);
  });

  it("loses the rebate when interest plus gain passes ₹12L", () => {
    // interest 8L → slab tax 20k; gain 7L → (7L − 1.25L) × 12.5%
    const t = yearlyWithdrawalTax(1_000_000, 800_000);
    expect(t.interest).toBe(Math.round(20_000 * 1.04));
    expect(t.equity).toBe(Math.round(575_000 * 0.125 * 1.04));
  });
});

describe("monthly withdrawal", () => {
  const r = monthlyWithdrawal(base, { retireAge: 45, planToAge: 90, savings: liquid }, clock);

  it("is the exact inverse of page 1", () => {
    const back = isItEnough(
      base,
      { age: 45, planToAge: 90, monthlySpend: r.monthlyBeforeTax, savings: liquid },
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
