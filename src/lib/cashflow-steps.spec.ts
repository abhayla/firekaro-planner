import { describe, it, expect } from "vitest";
import { cashflowSteps } from "./cashflow-steps";

const values = (steps: ReturnType<typeof cashflowSteps>) => steps.map((s) => [s.label, s.value]);

describe("cash flow steps", () => {
  it("names tax as tax and ends at what is saved", () => {
    expect(values(cashflowSteps({ income: 100, tax: 20, expenses: 50, notInvested: 0, saved: 30 }))).toEqual([
      ["Income", 100], ["Tax", 20], ["Expenses", 50], ["Left to save", 30],
    ]);
  });
  it("shows overspending as short, not as nothing left", () => {
    expect(values(cashflowSteps({ income: 50, tax: 0, expenses: 80, notInvested: 0, saved: 0 })).at(-1)).toEqual([
      "Short", 30,
    ]);
  });
  it("shows what a member puts towards others", () => {
    expect(values(cashflowSteps({ income: 100, tax: 10, expenses: 30, notInvested: 0, saved: 40 }))).toContainEqual([
      "Covers the family", 20,
    ]);
  });
});
