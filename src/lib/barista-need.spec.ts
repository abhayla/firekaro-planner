import { describe, expect, it } from "vitest";
import { baristaNeed } from "./coast-fire";

const base = {
  annualExpenses: 1_500_000,
  baristaIncome: 2_000_000,
  swr: 0.035,
  coastCorpus: 5_000_000,
  yearsToRetirement: 10,
  realReturn: 0.03,
  expenseDrift: 0,
};

describe("baristaNeed (issue 267)", () => {
  it("is never zero when part-time income covers spending: retirement must still be funded", () => {
    const need = baristaNeed(base);
    expect(need.drawsPresentValue).toBe(0);
    expect(need.corpus).toBe(5_000_000);
  });

  it("adds each year's shortfall, undiscounted when returns are positive", () => {
    const need = baristaNeed({ ...base, baristaIncome: 1_000_000 });
    expect(need.drawsPresentValue).toBeCloseTo(5_000_000, 0);
    expect(need.corpus).toBeCloseTo(Math.max(500_000 / 0.035, 10_000_000), 0);
  });

  it("asks for more when spending outgrows inflation", () => {
    const flat = baristaNeed({ ...base, baristaIncome: 1_000_000 });
    const rising = baristaNeed({ ...base, baristaIncome: 1_000_000, expenseDrift: 0.02 });
    expect(rising.drawsPresentValue).toBeGreaterThan(flat.drawsPresentValue);
  });
});
