import { describe, expect, it } from "vitest";
import { realAnnualSurplusAt } from "./income-path";

const input = {
  paths: [],
  nonSalaryIncome0: 1_200_000,
  effectiveTaxRate0: 0,
  annualExpenses0: 600_000,
  realExpenseDrift: 0,
};

describe("take-home that is neither spent nor invested", () => {
  it("is kept out of what is saved", () => {
    expect(realAnnualSurplusAt({ ...input, annualNotInvested0: 200_000 }, 0)).toBe(400_000);
    expect(realAnnualSurplusAt({ ...input, annualNotInvested0: 900_000 }, 0)).toBe(0);
  });

  it("is never drawn from savings when spending already exceeds income", () => {
    expect(realAnnualSurplusAt({ ...input, annualExpenses0: 1_500_000, annualNotInvested0: 200_000 }, 0)).toBe(-300_000);
  });
});
