import { describe, expect, it } from "vitest";
import { editsOf, withEdits } from "./kept-edits";

const fresh = { monthlyRent: 35_000, price: null, loanYears: 20 };

describe("kept edits", () => {
  it("brings back what was typed", () => {
    const edits = editsOf({ ...fresh, price: 8_000_000 }, fresh);
    expect(Object.keys(edits)).toEqual(["price"]);
    expect(withEdits(fresh, edits)).toEqual({ ...fresh, price: 8_000_000 });
  });

  it("lets a newer rent from Expenses win over the kept one", () => {
    const edits = editsOf({ ...fresh, monthlyRent: 40_000, price: 8_000_000 }, fresh);
    const now = { ...fresh, monthlyRent: 60_000 };
    expect(withEdits(now, edits)).toEqual({ ...now, price: 8_000_000 });
  });

  it("keeps nothing of an untouched prefill, so a new one shows", () => {
    expect(withEdits({ ...fresh, monthlyRent: 60_000 }, editsOf(fresh, fresh)).monthlyRent).toBe(60_000);
  });
});
