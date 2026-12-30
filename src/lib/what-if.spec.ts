import { describe, it, expect } from "vitest";
import { whatIf, type WhatIfLevers } from "./what-if";
import { mixFromValues, type WithdrawalTaxProfile } from "./withdrawal-tax";

const base: WhatIfLevers = {
  annualExpenses: 600_000,
  monthlyContribution: 50_000,
  expectedReturn: 0.1,
  inflation: 0.06,
  swr: 0.035,
  lumpSum: 0,
};
const TAX: WithdrawalTaxProfile = {
  mixes: [mixFromValues({})],
  ownerShares: [1],
  pensionAnnual: 0,
  otherTaxableAnnual: 0,
  depositReturn: 0.07,
  fy: "2026-27",
};
const run = (levers: Partial<WhatIfLevers>) =>
  whatIf({
    planTarget: 30_000_000,
    planYears: 18,
    corpus: 3_000_000,
    taxProfile: TAX,
    baseline: base,
    levers: { ...base, ...levers },
  });

describe("What-If starts from the plan", () => {
  it("gives the plan's own target and date when nothing is touched", () => {
    expect(run({})).toEqual({ target: 30_000_000, years: 18 });
  });
  it("moves the date the right way", () => {
    expect(run({ monthlyContribution: 80_000 }).years).toBeLessThan(18);
    expect(run({ annualExpenses: 900_000 }).years).toBeGreaterThan(18);
    expect(run({ inflation: 0.08 }).years).toBeGreaterThan(18);
    expect(run({ lumpSum: 2_000_000 }).years).toBeLessThan(18);
    expect(run({ annualExpenses: 900_000 }).target).toBeGreaterThan(30_000_000);
  });
});
