import { describe, expect, it } from "vitest";
import { numberParts } from "./number-parts";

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
