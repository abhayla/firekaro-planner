import { describe, expect, it } from "vitest";
import { afterInterestTax, moneyPots } from "./money-pots";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Investment } from "@/types/household";

const pot = (type: Investment["type"], slab: number) =>
  moneyPots({
    saving: afterInterestTax(DEFAULT_ASSUMPTIONS, slab),
    epfReturn: DEFAULT_ASSUMPTIONS.epfReturn,
    holdings: [{ investment: { id: "h", type, value: 1_000_000, ownerId: "Joint" }, share: 1, yearsLeft: 20 }],
    savedMonthly: 0,
    owners: [{ share: 1, yearsLeft: 20 }],
  });

describe("cash grows as savings-account money", () => {
  it("grows at 3% before tax, and less after it", () => {
    const after = (slab: number) => pot("Cash", slab).heldAt(() => 0, 10).byHolding.get("h")!;
    expect(after(0)).toBeLessThanOrEqual(1_000_000 * (1 + 0.03 / 12) ** 120 + 1);
    expect(after(0.3)).toBeLessThan(after(0));
    expect(after(0.3)).toBeLessThan(1_000_000 * 1.03 ** 10);
  });

  it("never grows faster than the same money in a deposit", () => {
    for (const slab of [0, 0.05, 0.2, 0.3]) {
      const cash = pot("Cash", slab).yearlyReturns(() => 0)(0);
      expect(cash).toBeLessThan(pot("FD", slab).yearlyReturns(() => 0)(0));
      expect(cash).toBeLessThan(0.031);
    }
  });
});
