import { describe, expect, it } from "vitest";
import { familyLines, numberParts } from "./number-parts";

describe("numberParts", () => {
  it("splits the number into shares that make the whole", () => {
    const parts = numberParts({ living: 6e7, goals: 3e7, medical: 1e7 });
    expect(parts.map((p) => p.share)).toEqual([60, 30, 10]);
    expect(parts.reduce((s, p) => s + p.value, 0)).toBe(1e8);
  });

  it("leaves out an empty or unreadable part", () => {
    expect(numberParts({ living: 5e7, goals: 0, medical: NaN }).map((p) => p.key)).toEqual(["living"]);
    expect(numberParts({ living: 0, goals: 0, medical: 0 })).toEqual([]);
  });
});

describe("familyLines", () => {
  it("splits the family part into goals, their tax and support, adding back to the part", () => {
    expect(familyLines({ goals: 3.2e7, familyToday: 2.7e7, goalsToday: 2e7, taxGrossUp: 1.1, drift: 1.2 }).reduce((s, l) => s + l.value, 0)).toBeCloseTo(3.2e7, 0);
  });

  it("shows no support line when none is kept", () => {
    const lines = familyLines({ goals: 2.2e7, familyToday: 2.2e7, goalsToday: 2e7, taxGrossUp: 1.1, drift: 1 });
    expect(lines.map((l) => l.label)).toHaveLength(2);
  });
});
