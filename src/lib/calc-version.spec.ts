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
      return [name, [two(d.yearsToRegular), Math.round(d.fireNumber / 1000), two(d.yearsToLean), two(d.yearsToFat)]];
    }),
  );
}

const EXPECTED = { version: 1, figures: {
  // years to FIRE, FIRE number in thousands, years to Lean, years to Fat
  iyers: [19.08, 93138, 8.08, 20.17],
  mehtas: [5.83, 112164, 0, 8.92],
  ravi: [39.33, 9807, 27.33, 39.33],
  sharmas: [20.08, 94938, 10.08, 20.25],
  vermas: [17, 94286, 7.08, 21.25],
} };

describe("calculation version", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T06:00:00Z`) });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("is raised whenever the calculation's figures move", () => {
    expect(figures()).toEqual(EXPECTED.figures);
    expect(CALC_VERSION).toBe(EXPECTED.version);
  });
});
