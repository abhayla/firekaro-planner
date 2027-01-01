import { describe, it, expect } from "vitest";
import {
  calculateNpsWithdrawal, npsExitType,
  suggestNpsCap,
  postTaxAnnuityIncome,
  calculateHouseholdNps,
  npsLumpSumTax,
  levelPensionRealFactor,
  NPS_FULL_WITHDRAWAL_THRESHOLD,
  NPS_EARLY_EXIT_THRESHOLD,
} from "./nps-withdrawal";

// PFRDA exit rules as amended 16 Dec 2025 (PIB 2206763). Only 60% is tax-free
// (Income-tax Act 2025, Schedule II, Sl. No. 6). Before the amendment: 60/40 with
// a full lump ≤ ₹5L (normal) and ≤ ₹2.5L (premature).

describe("normal exit, non-government", () => {
  it("corpus up to ₹8L (old limit ₹5L) is a full lump; 40% of it is taxable", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: NPS_FULL_WITHDRAWAL_THRESHOLD });
    expect(r.isBelowThreshold).toBe(true);
    expect(r.lumpSum).toBe(800_000);
    expect(r.taxableLumpSum).toBe(320_000);
    expect(r.annuityCorpus).toBe(0);
    expect(r.annuityIncomeTaxable).toBe(false);
  });

  it("above ₹8L: 80% lump (20% of it taxable) and 20% annuity (old 60/40)", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: 10_000_000 });
    expect(r.lumpSum).toBe(8_000_000);
    expect(r.taxableLumpSum).toBe(2_000_000);
    expect(r.annuityCorpus).toBe(2_000_000);
    expect(r.annuityIncomeAnnual).toBe(120_000);
    expect(r.annuityIncomeTaxable).toBe(true);
  });

  it("honors a custom annuity rate", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: 10_000_000, annuityRate: 0.065 });
    expect(r.annuityIncomeAnnual).toBe(130_000);
  });
});

describe("normal exit, government keeps 60/40", () => {
  it("has no taxable lump above the threshold", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: 10_000_000, sector: "government" });
    expect(r.lumpSum).toBe(6_000_000);
    expect(r.annuityCorpus).toBe(4_000_000);
    expect(r.taxableLumpSum).toBe(0);
  });
});

describe("premature exit (before 60), both sectors", () => {
  it("corpus up to ₹5L (old limit ₹2.5L) is a full lump", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: NPS_EARLY_EXIT_THRESHOLD, exitType: "early" });
    expect(r.lumpSum).toBe(500_000);
    expect(r.taxableLumpSum).toBe(200_000);
  });

  it("above ₹5L: 20% tax-free lump, 80% annuity", () => {
    const r = calculateNpsWithdrawal({ totalCorpus: 10_000_000, exitType: "early" });
    expect(r.lumpSum).toBe(2_000_000);
    expect(r.taxableLumpSum).toBe(0);
    expect(r.annuityCorpus).toBe(8_000_000);
    expect(r.annuityIncomeAnnual).toBe(480_000);
  });
});

describe("calculateHouseholdNps — limits are per subscriber", () => {
  it("does not pool two ₹6L balances into an annuity", () => {
    const r = calculateHouseholdNps(
      [
        { ownerId: "a", value: 600_000 },
        { ownerId: "b", value: 600_000 },
      ],
      () => "private",
    );
    expect(r.annuityCorpus).toBe(0);
    expect(r.lumpSum).toBe(1_200_000);
  });

  it("applies each owner's sector", () => {
    const r = calculateHouseholdNps(
      [
        { ownerId: "gov", value: 2_000_000 },
        { ownerId: "pvt", value: 2_000_000 },
      ],
      (id) => (id === "gov" ? "government" : "private"),
    );
    expect(r.annuityCorpus).toBe(800_000 + 400_000);
  });
});

describe("calculateHouseholdNps — exit type is per owner", () => {
  it("uses each owner's own exit type", () => {
    const r = calculateHouseholdNps(
      [
        { ownerId: "a", value: 1_000_000 },
        { ownerId: "b", value: 1_000_000 },
      ],
      () => "private",
      (id) => (id === "a" ? "early" : "normal"),
    );
    expect(r.annuityCorpus).toBe(800_000 + 200_000);
  });
});

describe("npsLumpSumTax", () => {
  it("is zero with nothing taxable", () => {
    expect(npsLumpSumTax(0, 0.3, "2026-27")).toBe(0);
  });

  it("uses the marginal rate when that is higher than the slab tax on the amount", () => {
    expect(npsLumpSumTax(200_000, 0.3, "2026-27")).toBe(62_400);
  });

  it("uses the slab tax for a large lump of a low-rate household", () => {
    expect(npsLumpSumTax(2_000_000, 0, "2026-27")).toBe(208_000);
  });
});

describe("postTaxAnnuityIncome (A2 — annuity is slab-taxable, #7)", () => {
  it("haircuts the gross annuity by the marginal slab rate", () => {
    // ₹2.4L gross annuity at a 30% retirement slab plus cess → ₹1,65,120 net.
    expect(postTaxAnnuityIncome(240_000, 0.3)).toBe(165_120);
  });

  it("returns the gross amount at a 0% rate (annuity below the exemption)", () => {
    expect(postTaxAnnuityIncome(120_000, 0)).toBe(120_000);
  });

  it("clamps a nonsensical rate into [0,1] (defensive)", () => {
    expect(postTaxAnnuityIncome(100_000, -0.5)).toBe(100_000);
    expect(postTaxAnnuityIncome(100_000, 2)).toBe(0);
  });
});

describe("suggestNpsCap", () => {
  it("fires when projected corpus exceeds the 5-years-of-expenses-via-lump-sum cap", () => {
    // suggestedCap = (annualExpenses * 5) / 0.6 = (1,200,000*5)/0.6 = 10,000,000
    const r = suggestNpsCap(12_000_000, 1_200_000);
    expect(r.suggestedCap).toBe(10_000_000);
    expect(r.suggestCap).toBe(true);
    expect(r.reason).toMatch(/annuity/i);
  });

  it("does not fire when projected corpus is within the sweet spot", () => {
    const r = suggestNpsCap(8_000_000, 1_200_000);
    expect(r.suggestCap).toBe(false);
    expect(r.reason).toMatch(/sweet spot/i);
  });

  it("scales the cap with annual expenses", () => {
    const lean = suggestNpsCap(0, 600_000).suggestedCap; // (600000*5)/0.6 = 5,000,000
    const rich = suggestNpsCap(0, 2_400_000).suggestedCap; // (2,400,000*5)/0.6 = 20,000,000
    expect(lean).toBe(5_000_000);
    expect(rich).toBe(20_000_000);
  });
});

describe("levelPensionRealFactor — a fixed pension loses value to inflation", () => {
  it("is 1 without inflation and the mean discount with it", () => {
    expect(levelPensionRealFactor(0, 30)).toBe(1);
    expect(levelPensionRealFactor(0.06, 1)).toBe(1);
    expect(levelPensionRealFactor(0.06, 35)).toBeCloseTo(0.439, 3);
  });
});

describe("npsExitType — PFRDA 2025 reg 3(1)(b) and 4(1)(a)", () => {
  it("is normal from 60 for everyone", () => {
    expect(npsExitType("government", 60, 1)).toBe("normal");
    expect(npsExitType("private", 62, 1)).toBe("normal");
  });

  it("is normal before 60 only for non-government subscribers with 15 years", () => {
    expect(npsExitType("private", 50, 15)).toBe("normal");
    expect(npsExitType(undefined, 50, 15)).toBe("normal");
    expect(npsExitType("private", 50, 14)).toBe("early");
    expect(npsExitType("government", 50, 30)).toBe("early");
  });
});
