import { describe, expect, it } from "vitest";
import { progressTowards } from "@/lib/progress-percent";

describe("progressTowards", () => {
  it("never shows 100 before the target is met", () => {
    expect(progressTowards(999_999, 1_000_000)).toBe(99);
    expect(progressTowards(1_000_000, 1_000_000)).toBe(100);
    expect(progressTowards(2_000_000, 1_000_000)).toBe(100);
    expect(progressTowards(5, 0)).toBe(0);
    expect(progressTowards(-5, 100)).toBe(0);
  });
});
