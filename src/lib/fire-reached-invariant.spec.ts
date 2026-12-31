/**
 * The app must never say FIRE is reached while the money is short of what stopping at that age
 * takes. Every "reached" wording reads derive()'s dates (0 years = reached), so the rule is held
 * there, over the sample households at many sizes of savings and planned ages.
 */
import { setActivePinia, createPinia } from "pinia";
import { beforeEach, describe, expect, it } from "vitest";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { derive } from "@/lib/derive";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { plannedProgress } from "@/lib/planned-progress";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;
const YEAR = 2026;

type H = ReturnType<typeof useHouseholdStore>;
type A = ReturnType<typeof useAssumptionsStore>;
const SEEDS: Array<[string, (h: H, a: A) => void]> = [
  ["sharmas", (h, a) => loadSeedPersona(h, a, LENS.currentFY)],
  ["mehtas", (h, a) => loadMehtasSeed(h, a)],
  ["iyers", (h, a) => loadIyersSeed(h, a)],
  ["vermas", (h, a) => loadVermasSeed(h, a, LENS.currentFY)],
];

describe("FIRE is never called reached while the need is not met", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of SEEDS) {
    it(`${name}: a date of "now" means the money covers stopping now`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      let reached = 0;
      for (const plannedAge of [45, 55, 62]) {
        for (let scale = 0.5; scale <= 30; scale *= 1.15) {
          const snapshot = structuredClone(JSON.parse(JSON.stringify(h.data))) as typeof h.data;
          for (const m of snapshot.members) if (m.targetRetirementAge) m.targetRetirementAge = plannedAge;
          for (const inv of snapshot.investments) inv.value *= scale;
          const k = derive(snapshot, a.values, LENS, { currentYear: YEAR });
          if (k.yearsToRegular > 0) continue;
          reached++;
          const now = requiredMonthlyContributionFor({
            snapshot,
            assumptions: a.values,
            lens: LENS,
            targetAge: k.anchorAge,
            currentYear: YEAR,
            solve: false,
          });
          const at = `planned ${plannedAge}, savings x${scale.toFixed(2)}`;
          expect(k.fireWithdrawableCorpus, at).toBeGreaterThanOrEqual(now.needReal - 1);
          expect(k.fireWithdrawableCorpus, at).toBeGreaterThanOrEqual(k.fireNumber - 1);
          expect(
            plannedProgress({ snapshot, assumptions: a.values, lens: LENS, currentYear: YEAR, memberId: null, kernel: k })
              .percent,
            at,
          ).toBeLessThanOrEqual(100);
          expect(k.crossovers.regular.age ?? k.anchorAge, at).toBeLessThanOrEqual(k.anchorAge + 1);
        }
      }
      expect(reached).toBeGreaterThan(0);
    });
  }

  it("does not call a plan reached on the smaller figure for a later planned age", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadIyersSeed(h, a);
    const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
    for (const m of snapshot.members) if (m.targetRetirementAge) m.targetRetirementAge = 62;
    const base = derive(snapshot, a.values, LENS, { currentYear: YEAR });
    // Exactly what stopping at 62 takes today, which is less than stopping now takes.
    const scale = (base.fireNumber * 1.001) / base.fireWithdrawableCorpus;
    for (const inv of snapshot.investments) inv.value *= scale;
    const k = derive(snapshot, a.values, LENS, { currentYear: YEAR });
    expect(k.yearsToRegular).toBeGreaterThan(0);
  });
});
