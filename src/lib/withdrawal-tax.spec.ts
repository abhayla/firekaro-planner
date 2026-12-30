import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  EMPTY_MIX,
  corpusFor,
  drawFor,
  mixFromValues,
  saleTaxGrossUp,
  taxOnDraw,
  type WithdrawalTaxProfile,
  profileMoney,
} from "./withdrawal-tax";

const half = { ...EMPTY_MIX, equity: 0.5, deposits: 0.5 };
const profile = (over: Partial<WithdrawalTaxProfile> = {}): WithdrawalTaxProfile => ({
  mixes: [half],
  ownerShares: [1],
  pensionAnnual: 0,
  otherTaxableAnnual: 0,
  depositReturn: 0.07,
  fy: "2026-27",
  ...over,
});
const only = (k: keyof typeof EMPTY_MIX) => ({ ...EMPTY_MIX, [k]: 1 });

describe("withdrawal tax", () => {
  it("charges nothing when the money is tax-free", () => {
    const p = profile({ mixes: [only("taxFree")] });
    expect(drawFor(2_400_000, 0.035, p)).toEqual({ draw: 2_400_000, tax: 0 });
  });

  it("charges nothing on a small all-deposit household", () => {
    // ₹3.6L a year needs ₹1.03 Cr; interest of ₹7.2L is inside the new-regime rebate.
    expect(drawFor(360_000, 0.035, profile({ mixes: [only("deposits")] })).tax).toBe(0);
  });

  it("taxes all the interest the deposits earn, not only the part drawn", () => {
    // ₹12L at 3.5% needs about ₹3.8 Cr, which earns about ₹27L of interest.
    const { draw, tax } = drawFor(1_200_000, 0.035, profile({ mixes: [only("deposits")] }));
    expect(tax).toBeGreaterThan(350_000);
    expect(draw - tax).toBeCloseTo(1_200_000, -1);
  });

  it("applies the ₹1.25L equity exemption after the basic exemption is used up", () => {
    // Gain = 80% of ₹10L = ₹8L, no other income: 8 - 4 (basic) - 1.25 = 2.75L at 12.5% + cess.
    expect(taxOnDraw(1_000_000, 0, only("equity"), profile())).toBe(Math.round(275_000 * 0.125 * 1.04));
  });

  it("gives two owners two sets of limits", () => {
    const one = drawFor(2_400_000, 0.035, profile());
    const two = drawFor(2_400_000, 0.035, profile({ ownerShares: [0.5, 0.5] }));
    expect(two.tax).toBeLessThan(one.tax);
  });

  it("makes the draw cover the tax on a taxable pension that is netted from spending", () => {
    const p = profile({ mixes: [only("taxFree")], pensionAnnual: 2_000_000 });
    const { draw, tax } = drawFor(2_400_000, 0.035, p);
    expect(tax).toBeGreaterThan(0);
    expect(draw).toBeCloseTo(400_000 + tax, -1);
  });

  it("uses rent and EPS only to fill slabs, never charging their own tax to the draw", () => {
    const p = profile({ mixes: [only("taxFree")], otherTaxableAnnual: 3_000_000 });
    expect(drawFor(600_000, 0.035, p).tax).toBe(0);
  });

  it("takes the higher of the locked and unlocked mixes", () => {
    const p = profile({ mixes: [only("taxFree"), only("deposits")] });
    expect(drawFor(2_400_000, 0.035, p)).toEqual(drawFor(2_400_000, 0.035, profile({ mixes: [only("deposits")] })));
  });

  it("returns no answer rather than a half-solved one for an impossible rate", () => {
    expect(corpusFor(5_000_000, 0, profile())).toBe(Infinity);
  });

  it("still gives a number at a very low rate, and a lower rate never needs less", () => {
    const deposits = profile({ mixes: [only("deposits")] });
    const at = (rate: number) => corpusFor(5_000_000, rate, deposits);
    expect(Number.isFinite(at(0.01))).toBe(true);
    expect(at(0.01)).toBeGreaterThan(at(0.02));
    expect(at(0.02)).toBeGreaterThan(at(0.035));
  });

  it("draw = spending - pension + tax, never less with more spending", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.double({ min: 0.03, max: 0.045, noNaN: true }),
        (spend, extra, rate) => {
          const a = drawFor(spend, rate, profile());
          const b = drawFor(spend + extra, rate, profile());
          expect(a.tax).toBeGreaterThanOrEqual(0);
          expect(Math.abs(a.draw - a.tax - spend)).toBeLessThanOrEqual(1);
          expect(b.draw).toBeGreaterThanOrEqual(a.draw - 1);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("needs more in deposits than in equity for a large household", () => {
    expect(corpusFor(3_000_000, 0.035, profile({ mixes: [only("deposits")] }))).toBeGreaterThan(
      corpusFor(3_000_000, 0.035, profile({ mixes: [only("equity")] })),
    );
  });

  it("assumes half deposits when nothing is held", () => {
    expect(mixFromValues({})).toEqual(half);
    expect(mixFromValues({ equity: 3, taxFree: 1 })).toEqual({ ...EMPTY_MIX, equity: 0.75, taxFree: 0.25 });
  });

  it("grosses a one-off goal up by the tax on selling for it", () => {
    expect(saleTaxGrossUp(only("deposits"))).toBe(1);
    expect(saleTaxGrossUp(only("equity"))).toBeCloseTo(1 / (1 - 0.8 * 0.125 * 1.04), 6);
  });
});

describe("before-60 mix", () => {
  it("taxes interest only on the deposits that exist, not on locked money", () => {
    const { mixes } = profileMoney({
      holdings: [
        { bucket: "deposits", value: 2_000_000, lockedTo60: false, owners: [{ id: "a", share: 1 }] },
        { bucket: "taxFree", value: 38_000_000, lockedTo60: true, owners: [{ id: "a", share: 1 }] },
      ],
      retirementAge: 45,
      equityShiftedToDeposits: 0,
    });
    expect(mixes[0]!.deposits).toBeCloseTo(0.05, 5);
  });
});

describe("rebate limit", () => {
  it("a small gain past the limit costs no more than the income above it", () => {
    const p = profile({ mixes: [only("equity")], otherTaxableAnnual: 0, pensionAnnual: 1_190_000 });
    const without = taxOnDraw(0, 0, only("equity"), p);
    const withGain = taxOnDraw(25_000, 0, only("equity"), p);
    expect(withGain - without).toBe(10_400);
  });

  it("adds no slab tax when the slab income is already well past the limit", () => {
    const p = profile({ mixes: [only("equity")], otherTaxableAnnual: 0, pensionAnnual: 1_300_000 });
    expect(taxOnDraw(25_000, 0, only("equity"), p)).toBe(taxOnDraw(0, 0, only("equity"), p));
  });
});

// Just past a surcharge threshold each extra rupee of interest goes in tax, and the solver used to
// give up there and report that no amount was enough.
describe("spending that lands on a surcharge threshold", () => {
  const rate = 0.03902997270709204;

  it("still finds an amount, and it covers the spending and its tax", () => {
    const { draw, tax } = drawFor(7_551_756, rate, profile());
    expect(Number.isFinite(draw)).toBe(true);
    expect(draw - tax).toBeGreaterThanOrEqual(7_551_756 - 1);
  });

  it("never asks for less when spending rises, right across the range", () => {
    let last = 0;
    for (let spending = 1_000_000; spending <= 40_000_000; spending += 25_000) {
      const { draw, tax } = drawFor(spending, rate, profile());
      expect(Number.isFinite(draw), `no amount at spending ${spending}`).toBe(true);
      expect(draw - tax).toBeGreaterThanOrEqual(spending - 1);
      expect(draw).toBeGreaterThanOrEqual(last);
      last = draw;
    }
  });
});
