import { describe, it, expect } from "vitest";
import { planToStore } from "./plan-baseline-write.js";

const older = { capturedAt: "2026-01-05T00:00:00.000Z" };
const newer = { capturedAt: "2026-06-01T00:00:00.000Z" };

describe("planToStore", () => {
  it("keeps a newer Re-lock when a stale screen re-works the older plan", () => {
    expect(planToStore(newer, { ...older, rebased: older })).toBe(newer);
  });
  it("applies a re-worked copy of the stored plan", () => {
    const write = { ...older, rebased: newer };
    expect(planToStore(older, write)).toBe(write);
  });
  it("always applies the user's own lock", () => {
    expect(planToStore(newer, older)).toBe(older);
  });
  it("applies a first write", () => {
    const write = { ...older, rebased: older };
    expect(planToStore(null, write)).toBe(write);
  });
});
