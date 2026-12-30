import { describe, it, expect } from "vitest";
import { derive } from "./derive";
import { whatIf } from "./what-if";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Investment } from "@/types/household";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";

setActivePinia(createPinia());
loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27");
const seeded = useHouseholdStore().data;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
const plan = (investments: Investment[], blendedReturnPinned?: number) =>
  derive({ ...seeded, investments }, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026, blendedReturnPinned });

const property: Investment = {
  id: "flat",
  type: "RealEstate",
  value: 8_000_000,
  ownerId: "Joint",
  realEstateRole: "Investment",
};
const oneRupee: Investment = { id: "cash", type: "MutualFunds", value: 1, ownerId: "Joint" };

describe("savings with no holding to sit in are still free cash", () => {
  it("adding ₹1 of funds to a household holding only property does not move the date", () => {
    const without = plan([property]);
    expect(Number.isFinite(without.yearsToRegular)).toBe(true);
    // The return follows what is held, so it is held still to isolate the cash itself.
    const withRupee = plan([property, oneRupee], without.blendedReturn);
    expect(Math.abs(without.yearsToRegular - withRupee.yearsToRegular)).toBeLessThan(0.1);
  });

  it.each([
    ["nothing", []],
    ["only the home they live in", [{ ...property, realEstateRole: "PrimaryResidence" as const }]],
    ["only property", [property]],
  ])("₹1 received in What-If does not move the date for a household holding %s", (_name, investments) => {
    const household = { ...seeded, investments: investments as Investment[] };
    const before = plan(investments as Investment[]);
    const after = whatIf({
      household,
      assumptions: DEFAULT_ASSUMPTIONS,
      lens,
      currentYear: 2026,
      baseline: {
        annualExpenses: before.annualExpensesToday,
        expectedReturn: before.blendedReturn,
        inflation: DEFAULT_ASSUMPTIONS.inflation,
      },
      changes: { lumpSum: 1 },
    });
    expect(Math.abs(before.yearsToRegular - after.yearsToRegular)).toBeLessThan(0.1);
  });
});
