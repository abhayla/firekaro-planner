/** An untouched What-If must quote the FIRE screen's amount for the same stop age. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { whatIf } from "@/lib/what-if";
import { derive } from "@/lib/derive";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

describe("What-If amount needed at an age", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of Object.entries({
    sharmas: loadSeedPersona,
    mehtas: loadMehtasSeed,
    iyers: loadIyersSeed,
    vermas: loadVermasSeed,
  })) {
    it(`${name}: equals the solver's need with no lever touched`, () => {
      const household = useHouseholdStore();
      const assumptions = useAssumptionsStore();
      load(household, assumptions);
      const currentYear = 2026;
      const base = derive(household.data, assumptions.values, LENS, { currentYear });
      for (const targetAge of [base.anchorAge + 5, 55, 62]) {
        const need = requiredMonthlyContributionFor({
          snapshot: household.data,
          assumptions: assumptions.values,
          lens: LENS,
          targetAge,
          currentYear,
          solve: false,
        }).needReal;
        const years = Math.max(0, targetAge - base.anchorAge);
        const plan = whatIf({
          household: household.data,
          assumptions: assumptions.values,
          lens: LENS,
          currentYear,
          targetAge,
          npsExitYears: years,
          baseline: {
            annualExpenses: base.annualExpensesToday,
            expectedReturn: base.blendedReturn,
            inflation: assumptions.values.inflation,
          },
          changes: {},
        });
        expect(Math.round(plan.regularTargetComponentsRealAt(years).total)).toBe(need);
      }
    });
  }
});
