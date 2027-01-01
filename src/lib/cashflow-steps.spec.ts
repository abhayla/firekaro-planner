import { describe, it, expect } from "vitest";
import { cashflowSteps, shortfallOf } from "./cashflow-steps";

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
    expect(values(cashflowSteps({ income: 10000, tax: 1000, expenses: 3000, notInvested: 0, saved: 4000 }))).toContainEqual([
      "Covers the family", 2000,
    ]);
  });
  it("never calls money kept aside a shortfall", () => {
    const steps = cashflowSteps({ income: 100, tax: 20, expenses: 60, notInvested: 50, saved: 0 });
    expect(values(steps)).toContainEqual(["Not invested", 20]);
    expect(values(steps).at(-1)).toEqual(["Left to save", 0]);
    expect(shortfallOf(100, 20, 60)).toBe(0);
  });
  it("is short for a member who spends beyond take-home, whatever is saved for them", () => {
    const steps = cashflowSteps({ income: 66, tax: 0, expenses: 77, notInvested: 0, saved: 2 });
    expect(values(steps).at(-1)).toEqual(["Short", 11]);
    expect(shortfallOf(66, 0, 77)).toBe(11);
  });
});
