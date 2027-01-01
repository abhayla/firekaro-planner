import { describe, it, expect } from "vitest";
import { runOutCause, moneyLastsSentence } from "./money-lasts-line";

const base = { stopAge: 47, planToAge: 91, stopNow: false };

describe("whether the money lasts, in one sentence", () => {
  it("says the bad start too when the money runs short", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: 68, badStartRunsOutAge: 55 })).toBe(
      "Stop at 47: your money runs out at 68; after a bad start, at 55.",
    );
  });
  it("does not repeat a bad start that is no worse", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: 68, badStartRunsOutAge: 68 })).toBe(
      "Stop at 47: your money runs out at 68.",
    );
  });
  it("keeps the lasting sentences", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: null, badStartRunsOutAge: null })).toBe(
      "Stop at 47: your money lasts to 91, even after a bad start.",
    );
    expect(moneyLastsSentence({ ...base, stopNow: true, steadyRunsOutAge: null, badStartRunsOutAge: 80 })).toBe(
      "Stop now: your money lasts to 91; after a bad start, only to 80.",
    );
  });
});

describe("runOutCause", () => {
  const base = { anchorAge: 40, runsOutAge: 51, stopYear: 5, money: (n: number) => `R${n}` };

  it("names the largest goal due around then and the money still locked", () => {
    const text = runOutCause({
      ...base,
      goals: [
        { year: 11, amount: 200, label: "College", todayAmount: 100 },
        { year: 10, amount: 50, label: "Car", todayAmount: 50 },
        { year: 20, amount: 900, label: "Wedding" },
      ],
      pots: [{ opensYear: 20, valueAtStop: 500_000 }, { opensYear: 0, valueAtStop: 900_000 }],
    });
    expect(text).toBe(" College (R100 at today's prices) falls due around then, and R500000 is still locked.");
  });

  it("says nothing when neither is there", () => {
    expect(runOutCause({ ...base, goals: [], pots: [{ opensYear: 0, valueAtStop: 1e7 }] })).toBe("");
  });
});
