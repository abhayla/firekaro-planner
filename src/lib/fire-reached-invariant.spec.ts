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
import { runMonteCarloFire, headlineBandInputs } from "@/lib/monte-carlo";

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

describe("every date-bearing figure agrees with the date shown", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const variants: Array<[string, (s: ReturnType<typeof useHouseholdStore>["data"], a: A["values"]) => void]> = [
    ["plain", () => {}],
    ["own withdrawal rate", (_s, a) => { a.swrOverride = 0.035; }],
    ["a bill that ends before the planned age", (s) => {
      s.expenses.recurring.push({ id: "fees", label: "School fees", amount: 40_000, frequency: "monthly", endYear: YEAR + 8 } as never);
    }],
  ];

  for (const [name, load] of SEEDS) {
    for (const [variant, change] of variants) {
      it(`${name}, ${variant}`, () => {
        const h = useHouseholdStore();
        const a = useAssumptionsStore();
        load(h, a);
        for (let scale = 1; scale <= 30; scale *= 1.3) {
          const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
          const assumptions = { ...a.values };
          change(snapshot, assumptions);
          for (const m of snapshot.members) if (m.targetRetirementAge) m.targetRetirementAge = 60;
          for (const inv of snapshot.investments) inv.value *= scale;
          const k = derive(snapshot, assumptions, LENS, { currentYear: YEAR });
          const at = `savings x${scale.toFixed(2)}`;
          expect(k.yearsToFat, at).toBeGreaterThanOrEqual(k.yearsToRegular);
          if (k.householdFireAge == null) continue;
          if (k.bridgeCoverage) {
            // The bridge rounds to whole ages, so it may sit one below the shown (rounded up) age.
            expect(k.bridgeCoverage.effectiveFireAge, at).toBeGreaterThanOrEqual(k.householdFireAge - 1);
            if (k.yearsToRegular > 0) expect(k.bridgeCoverage.effectiveFireAge, at).toBeGreaterThan(k.anchorAge);
          }
          for (const m of k.individualFireByMember) {
            if (Number.isFinite(m.yearsToIndividualFire)) {
              expect(m.individualFireAge, at).toBe(m.anchorAge + Math.ceil(m.yearsToIndividualFire));
            }
          }
          if (k.yearsToRegular <= 0) {
            const now = requiredMonthlyContributionFor({
              snapshot, assumptions, lens: LENS, targetAge: k.anchorAge, currentYear: YEAR, solve: false,
            });
            expect(k.fireWithdrawableCorpus, at).toBeGreaterThanOrEqual(now.needReal - 1);
          }
        }
      });
    }
  }
});

describe("the range never starts before a date held for an early stop", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("every percentile is at or after the date", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadIyersSeed(h, a);
    let held = 0;
    for (let scale = 1; scale <= 30; scale *= 1.2) {
      const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
      for (const m of snapshot.members) if (m.targetRetirementAge) m.targetRetirementAge = 62;
      for (const inv of snapshot.investments) inv.value *= scale;
      const k = derive(snapshot, a.values, LENS, { currentYear: YEAR });
      if (!k.dateHeld || !Number.isFinite(k.yearsToRegular)) continue;
      held++;
      expect(runMonteCarloFire(headlineBandInputs(k)).p10Years).toBeGreaterThanOrEqual(k.yearsToRegular);
    }
    expect(held).toBeGreaterThan(0);
  });
});

describe("looking at a later plan age does not move the sample family's date earlier", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("a later stop age asked about still names the same date", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, "2026-27");
    const lens = { ...LENS, currentFY: "2026-27", asOfDate: "2026-12-31" };
    const date = derive(h.data, a.values, lens, { currentYear: YEAR }).householdFireAge;
    expect(date).toBe(55); // 56 before release 22, 54 before separate money pots
    for (const targetAge of [56, 57, 58, 60]) {
      const look = requiredMonthlyContributionFor({
        snapshot: h.data, assumptions: a.values, lens, targetAge, currentYear: YEAR, solve: false,
      });
      expect(look.paceFireAge, `looking at ${targetAge}`).toBe(date);
    }
  });
});

describe("a date after the planned age is the one that age itself gives", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of SEEDS) {
    it(`${name}: the planner reaches it for that age, and the slider does not move "today's pace"`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      let late = 0;
      for (const plannedAge of [45, 50, 55]) {
        for (const scale of [0.6, 1, 1.6, 2.5]) {
          const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
          for (const m of snapshot.members) if (m.targetRetirementAge) m.targetRetirementAge = plannedAge;
          for (const inv of snapshot.investments) inv.value *= scale;
          const k = derive(snapshot, a.values, LENS, { currentYear: YEAR });
          if (!k.latePlan || k.householdFireAge == null) continue;
          late++;
          const at = `planned ${plannedAge}, savings x${scale}, date ${k.householdFireAge}`;
          const solve = (targetAge: number) =>
            requiredMonthlyContributionFor({
              snapshot,
              assumptions: a.values,
              lens: LENS,
              targetAge,
              currentYear: YEAR,
              solve: false,
            });
          expect(solve(k.householdFireAge).paceFireAge, at).toBeLessThanOrEqual(k.householdFireAge);
          const d = k.householdFireAge;
          const paces = new Set([plannedAge, d, d + 3, d + 8].map((t) => solve(t).paceFireAge));
          expect(paces.size, `${at}: ${[...paces]}`).toBeLessThanOrEqual(1);
          expect(runMonteCarloFire(headlineBandInputs(k)).p10Years, at).toBeGreaterThanOrEqual(0);
        }
      }
      // Sample households that never land after the planned age would make this vacuous.
      if (name === "vermas" || name === "sharmas") expect(late).toBeGreaterThan(0);
    });
  }
});
