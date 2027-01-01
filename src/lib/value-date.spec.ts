import { describe, expect, it } from "vitest";
import { oldestValueNote, stampValueDates, todayIso } from "./value-date";
import type { Investment } from "@/types/household";

const row = (id: string, value: number, valueUpdatedOn?: string): Investment => ({
  id,
  type: "Cash",
  value,
  ownerId: "Joint",
  ...(valueUpdatedOn ? { valueUpdatedOn } : {}),
});

describe("value dates", () => {
  it("dates new and changed values and leaves the rest alone", () => {
    const out = stampValueDates(
      [row("a", 1), row("b", 5), row("c", 3)],
      [row("a", 1), row("b", 2, "2026-01-01")],
      "2027-01-01",
    );
    expect(out.map((r) => r.valueUpdatedOn)).toEqual([undefined, "2027-01-01", "2027-01-01"]);
  });

  it("names the oldest date and counts undated rows", () => {
    expect(oldestValueNote([row("a", 1, "2026-03-02"), row("b", 1, "2025-12-31"), row("c", 1)])).toBe(
      "Oldest value entered on 31 Dec 2025. Date not recorded for 1 of 3 holdings.",
    );
  });

  it("formats today in local time", () => {
    expect(todayIso(new Date(2027, 0, 5, 0, 30))).toBe("2027-01-05");
  });
});
