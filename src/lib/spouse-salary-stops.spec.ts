import { describe, it, expect } from "vitest";
import { derive } from "./derive";
import { realIncomeAt } from "./income-path";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";

setActivePinia(createPinia());
loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27");
const seeded = useHouseholdStore().data;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
const years = (secondBornIn: number, secondStopsAt: number) =>
  derive(
    {
      ...seeded,
      members: seeded.members.map((m) =>
        m.id === "priya"
          ? { ...m, dateOfBirth: `${secondBornIn}-04-01`, targetRetirementAge: secondStopsAt, planToAge: 90 }
          : m,
      ),
    },
    DEFAULT_ASSUMPTIONS,
    lens,
    { currentYear: 2026 },
  ).yearsToRegular;

describe("an older partner's salary stops at their own retirement", () => {
  it("pays nothing from the stop age", () => {
    const path = { annualAmount: 100, ageAtYear0: 55, realGrowthPercent: 0, taperAge: 50, stopAge: 60 };
    expect(realIncomeAt(path, 4)).toBe(100);
    expect(realIncomeAt(path, 5)).toBe(0);
  });

  it("gives a later date than the same salary lasting longer", () => {
    expect(years(1972, 60)).toBeGreaterThan(years(1972, 75));
  });
});
