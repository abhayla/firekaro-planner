import { describe, it, expect } from "vitest";
import { calculateBaristaFire } from "./coast-fire";
import { EMPTY_MIX } from "./withdrawal-tax";

describe("barista FIRE with tax (ADR-0009)", () => {
  it("part-time income equal to expenses is not enough once it pays its own tax", () => {
    const r = calculateBaristaFire({
      annualExpenses: 2_000_000,
      baristaIncome: 2_000_000,
      swr: 0.035,
      taxProfile: {
        mixes: [{ ...EMPTY_MIX, equity: 1 }],
        ownerShares: [1],
        pensionAnnual: 0,
        otherTaxableAnnual: 0,
        depositReturn: 0.07,
        fy: "2025-26",
      },
    });
    expect(r.baristaCorpus).toBeGreaterThan(0);
    expect(r.hasReachedBarista(0)).toBe(false);
  });

  it("stacks the part-time income on top of rent", () => {
    const corpus = (otherTaxableAnnual: number) =>
      calculateBaristaFire({
        annualExpenses: 2_000_000,
        baristaIncome: 1_000_000,
        swr: 0.035,
        taxProfile: {
          mixes: [{ ...EMPTY_MIX, taxFree: 1 }],
          ownerShares: [1],
          pensionAnnual: 0,
          otherTaxableAnnual,
          depositReturn: 0.07,
          fy: "2025-26",
        },
      }).baristaCorpus;
    // Alone, ₹10L of pay is under the rebate. On top of ₹15L of rent it pays tax.
    expect(corpus(1_500_000)).toBeGreaterThan(corpus(0) + 1_000_000);
  });
});
