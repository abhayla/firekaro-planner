import { describe, it, expect } from "vitest";
import { billsStillRunning } from "./running-bills";

const emi = { label: "EMI — Home", endYear: 2040, amount: 40_000 };

describe("billsStillRunning", () => {
  it("names a loan that ends on or after the stop year", () => {
    expect(billsStillRunning([emi], 2027, 10)).toEqual({ label: "EMI — Home", endYear: 2040, more: 0 });
    expect(billsStillRunning([emi], 2027, 13)?.endYear).toBe(2040);
  });
  it("is silent once the bill ends before the stop, or never ends", () => {
    expect(billsStillRunning([emi], 2027, 14)).toBeNull();
    expect(billsStillRunning([{ label: "Rent", amount: 20_000 }], 2027, 5)).toBeNull();
  });
  it("names the biggest and counts the rest", () => {
    const fee = { label: "School fee", endYear: 2041, amount: 10_000 };
    expect(billsStillRunning([fee, emi], 2027, 10)).toMatchObject({ label: "EMI — Home", more: 1 });
  });
});
