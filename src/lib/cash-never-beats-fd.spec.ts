import { describe, expect, it } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadIyersSeed } from "@/seeds/iyers";
import { derive } from "@/lib/derive";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

/** The sample household holding `amount` as `type` and nothing else. */
function plan(type: "Cash" | "FD", amount: number) {
  setActivePinia(createPinia());
  const household = useHouseholdStore();
  const assumptions = useAssumptionsStore();
  loadIyersSeed(household, assumptions);
  household.data.investments = [{ id: "x", type, value: amount, ownerId: "Joint" }];
  return derive(household.data, assumptions.values, LENS);
}

describe("moving a deposit into cash never makes FIRE look nearer", () => {
  for (const amount of [5_000_000, 20_000_000, 60_000_000, 150_000_000]) {
    it(`holding ₹${amount}`, () => {
      const cash = plan("Cash", amount);
      const deposit = plan("FD", amount);
      expect(cash.yearsToRegular).toBeGreaterThanOrEqual(deposit.yearsToRegular);
    });
  }
});
