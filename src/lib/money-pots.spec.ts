import { describe, it, expect } from "vitest";
import { moneyPots } from "@/lib/money-pots";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Investment } from "@/types/household";

const ppf = (monthlyContribution: number): Investment => ({
  id: "p", type: "PPF", label: "PPF", value: 0, monthlyContribution, ownerId: "a",
});
const pots = (monthly: number) =>
  moneyPots({
    saving: DEFAULT_ASSUMPTIONS,
    epfReturn: DEFAULT_ASSUMPTIONS.epfReturn,
    holdings: [{ investment: ppf(monthly), share: 1, yearsLeft: 25 }],
    savedMonthly: monthly * 20,
    owners: [{ share: 1, yearsLeft: 25 }],
  });

describe("moneyPots — PPF takes no more than its yearly limit", () => {
  it("stops a rising typed amount at ₹1.5L a year and saves the rest elsewhere", () => {
    const monthly = 12_500;
    const p = pots(monthly);
    const held = p.heldAt(() => monthly * 20, 25);
    let atLimit = 0;
    const m = Math.pow(1 + DEFAULT_ASSUMPTIONS.ppfReturn, 1 / 12) - 1;
    for (let i = 0; i < 25 * 12; i++) atLimit = atLimit * (1 + m) + monthly;
    expect(held.byHolding.get("p")).toBeCloseTo(atLimit, 0);
    expect(held.savedShares).toBeGreaterThan(0);
  });
});
