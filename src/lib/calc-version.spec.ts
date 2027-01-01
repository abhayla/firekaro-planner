/**
 * The reminder to raise CALC_VERSION. These are what the calculation returns today for the sample
 * households on a fixed date. If this fails, your change moves users' numbers: raise CALC_VERSION
 * by one and update EXPECTED in the same pull request. Otherwise locked plans and "since you were
 * away" would report your change as the user's own progress.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { loadRaviSeed } from "@/seeds/ravi";
import { derive } from "@/lib/derive";
import { CALC_VERSION } from "@/lib/calc-version";
import { pinClock } from "@/test-clock";

const TODAY = "2026-12-31";
const AS_OF = new Date(2026, 3, 1);

function figures() {
  const loaders = {
    sharmas: () => loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27"),
    mehtas: () => loadMehtasSeed(useHouseholdStore(), useAssumptionsStore(), AS_OF),
    iyers: () => loadIyersSeed(useHouseholdStore(), useAssumptionsStore(), AS_OF),
    vermas: () => loadVermasSeed(useHouseholdStore(), useAssumptionsStore(), "2026-27"),
    ravi: () => loadRaviSeed(useHouseholdStore(), useAssumptionsStore(), AS_OF),
  };
  const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: TODAY };
  return Object.fromEntries(
    Object.entries(loaders).map(([name, load]) => {
      setActivePinia(createPinia());
      load();
      const d = derive(useHouseholdStore().data, useAssumptionsStore().values, lens, { currentYear: 2026 });
      const two = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : "never");
      return [name, [
        two(d.yearsToRegular), Math.round(d.fireNumber / 1000), two(d.yearsToLean), two(d.yearsToFat),
        // Plan variance also compares these, so a change in how they are worked out counts too.
        Math.round((d.totalCorpus - d.totalLiabilitiesValue) / 1000), Math.round(d.monthlyContribution), Math.round(d.annualExpensesToday),
      ]];
    }),
  );
}

const EXPECTED = { version: 10, figures: {
  // years to FIRE, FIRE number (thousands), years to Lean, years to Fat, net worth (thousands),
  // monthly contribution, yearly expenses
  iyers: [23.08, 103812, 18.08, 27.5, 13800, 139602, 1942992],
  mehtas: [11.08, 119173, 1.08, 21.08, 80600, 279819, 2534996],
  ravi: [44.17, 11543, 40.42, 48.08, 0, 3126, 249996],
  sharmas: [25.42, 100943, 20.42, 30.75, 7200, 193872, 2076996],
  vermas: [21.92, 98885, 16.67, 27.08, 22850, 116771, 2006000],
} };

describe("calculation version", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T06:00:00Z`) });
  });
  afterAll(() => {
    pinClock();
  });

  it("is raised whenever the calculation's figures move", () => {
    expect(figures()).toEqual(EXPECTED.figures);
    expect(CALC_VERSION).toBe(EXPECTED.version);
  });
});
