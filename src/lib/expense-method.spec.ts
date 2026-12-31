import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { captureSnapshot, detectGoalPostShift, hasOlderMethodSnapshot, hasSnapshotWithoutTax, hasSnapshotWithoutHealthCover } from "./expense-history";
import { makeAdapter } from "./storage-adapter";
import { getAuthProvider } from "./auth-provider";
import { emptyHousehold } from "@/stores/household";

// The vitest env is "node": give the storage adapter an in-memory localStorage.
beforeAll(() => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
});

/** ADR-0009: history made by an earlier method is never compared with history made by this one. */
describe("expense history across calculation methods", () => {
  const old = { period: "2026-10", fy: "2026-27", capturedAt: "2026-10-01", totalAnnual: 1, byBucket: {}, fireTargetYear: 2040, fireNumber: 1 };

  beforeEach(() => makeAdapter(getAuthProvider()).set("expense-history", [old]));

  it("does not report a later target year as a shift when only the method changed", () => {
    expect(hasOlderMethodSnapshot()).toBe(true);
    captureSnapshot(emptyHousehold(), { period: "2026-11", fy: "2026-27", fireTargetYear: 2043, fireNumber: 2 });
    expect(detectGoalPostShift()).toEqual({ shiftCount: 0, totalYearsAdded: 0 });
  });

  it("shows the tax note only to history made before tax was counted", () => {
    expect(hasSnapshotWithoutTax()).toBe(true);
    // Made after tax, before health cover: older than today's calculation, but already taxed.
    makeAdapter(getAuthProvider()).set("expense-history", [{ ...old, method: "adr-0009" }]);
    expect(hasOlderMethodSnapshot()).toBe(true);
    expect(hasSnapshotWithoutTax()).toBe(false);
    expect(hasSnapshotWithoutHealthCover()).toBe(true);
  });

  it("does not show the health cover note for points made since it was counted", () => {
    for (const method of ["adr-0009+calc2", "adr-0009+calc7"]) {
      makeAdapter(getAuthProvider()).set("expense-history", [{ ...old, method }]);
      expect(hasSnapshotWithoutHealthCover()).toBe(false);
    }
  });

  it("still reports a shift between two points made the current way", () => {
    captureSnapshot(emptyHousehold(), { period: "2026-11", fy: "2026-27", fireTargetYear: 2043, fireNumber: 2 });
    captureSnapshot(emptyHousehold(), { period: "2026-12", fy: "2026-27", fireTargetYear: 2044, fireNumber: 2 });
    expect(detectGoalPostShift()).toEqual({ shiftCount: 1, totalYearsAdded: 1 });
  });
});
