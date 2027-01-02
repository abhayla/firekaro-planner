import { describe, it, expect } from "vitest";
import { taxOnRaising } from "@/lib/own-or-rent";
import type { Investment } from "@/types/household";

const row = (type: Investment["type"], value: number) => ({ id: type, type, value }) as Investment;

describe("tax on selling to pay a down payment", () => {
  it("is nothing when deposits above the kept-back money cover it", () => {
    expect(taxOnRaising([row("FD", 3_000_000)], 2_000_000, 500_000)).toBe(0);
  });
  it("is 13% of the gain above 1.25 lakh on shares, on the larger sale that also pays it", () => {
    // 32 lakh from funds: sale S with S - (0.8S - 1.25L) x 13% = 32L.
    const tax = taxOnRaising([row("MutualFunds", 6_000_000)], 3_200_000, 0);
    const sold = 3_200_000 + tax;
    expect(tax).toBeCloseTo((0.8 * sold - 125_000) * 0.13, -1);
    expect(tax).toBeGreaterThan(300_000);
  });
  it("ignores money that is locked away", () => {
    expect(taxOnRaising([row("RealEstate", 5_000_000)], 1_000_000, 0)).toBe(0);
  });
});
