import { describe, it, expect } from "vitest";
import { dropImpossible, parseWithin } from "./entry-limits";

describe("parseWithin", () => {
  it("takes numbers inside the range, ends included", () => {
    expect(parseWithin("12", 0, 20)).toBe(12);
    expect(parseWithin("0", 0, 20)).toBe(0);
    expect(parseWithin("20", 0, 20)).toBe(20);
  });
  it("refuses a fraction where only whole numbers work", () => {
    expect(parseWithin("2.5", 0, 40, true)).toBeNull();
    expect(parseWithin("3", 0, 40, true)).toBe(3);
  });
  it("refuses empty, words and out-of-range entries", () => {
    for (const text of ["", " ", "abc", "200", "-1", "Infinity"]) {
      expect(parseWithin(text, 0, 20), text).toBeNull();
    }
  });
});

describe("dropImpossible", () => {
  it("drops values no plan can hold and keeps unusual but possible ones", () => {
    const out = dropImpossible({
      equityReturn: 2,
      debtReturn: 0.3,
      inflation: Number.NaN,
      leanMultiplier: 0,
      inflationWeights: { general: 500, healthcare: 0, education: 0, housing: 0 },
    });
    expect(out).toEqual({ debtReturn: 0.3 });
  });
});
