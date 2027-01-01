import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";
import { migrateMember } from "@/stores/household";

/** A reload fills in missing member fields; it must not change any figure. */
describe.each(["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const)("%s: the same figures after a reload", (seed) => {
  it("has the same plan-to age, FIRE number and date", () => {
    setActivePinia(createPinia());
    loadSeed(seed);
    const data = useHouseholdStore().data;
    const assumptions = useAssumptionsStore().values;
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
    const run = (d: typeof data) => derive(d, assumptions, lens, { currentYear: 2026 });
    const before = run(data);
    const after = run({ ...data, members: JSON.parse(JSON.stringify(data.members)).map(migrateMember) });
    expect([after.planToAge, after.fireNumber, after.yearsToRegular]).toEqual([
      before.planToAge,
      before.fireNumber,
      before.yearsToRegular,
    ]);
  });
});
