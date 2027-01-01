import { describe, it, expect } from "vitest";
import { runOutCause, moneyLastsSentence } from "./money-lasts-line";
import { howLongMoneyLasts } from "./money-lasts";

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
  const pot = (opensYear: number, valueAtStop: number) => ({
    opensYear,
    valueAtStop,
    sharesShare: 0,
    taxAs: "deposits" as const,
  });
  const input = (goals: { year: number; amount: number; label?: string }[], pots = [pot(0, 2_000_000)]) => ({
    anchorAge: 40,
    stopYear: 0,
    endYear: 40,
    pots,
    goals,
    spendAt: () => 100_000,
    heldBack: 0,
    heldBackMaxShare: 0,
    taxProfile: { ownerShares: [1], pensionAnnual: 0, otherTaxableAnnual: 0, depositReturn: 0, fy: "2026-27" },
    realReturn: () => 0,
  });
  const ageOf = (i: ReturnType<typeof input>) => howLongMoneyLasts(i).steadyRunsOutAge!;

  it("names the goal whose removal moves the age most, whenever it falls", () => {
    const i = input([
      { year: 2, amount: 800_000, label: "College" },
      { year: 8, amount: 100_000, label: "Car" },
    ]);
    const without = ageOf(input([{ year: 8, amount: 100_000, label: "Car" }]));
    expect(runOutCause(i, ageOf(i))).toBe(` Without College, it would last to ${without}.`);
  });

  it("says what being able to use locked savings would do, and nothing when nothing changes it", () => {
    const locked = input([], [pot(0, 500_000), pot(30, 1_000_000)]);
    expect(runOutCause(locked, ageOf(locked))).toMatch(/^ If savings still locked at \d+ could be used/);
    const none = input([]);
    expect(runOutCause(none, ageOf(none))).toBe("");
  });
});
