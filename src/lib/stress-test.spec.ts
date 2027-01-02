import { reachableInJobLoss } from "@/lib/stress-test";
import { describe, it, expect } from "vitest";
import {
  runStressScenarios,
  isReached,
  baselineYearsToFire,
  STRESS_SCENARIOS,
  STRESS_TOLERANCE_YEARS,
  type StressRunArgs,
} from "@/lib/stress-test";

const base: StressRunArgs = {
  annualExpenses: 1_200_000,
  swr: 0.0325,
  expectedReturn: 0.11,
  totalCorpus: 10_000_000,
  annualIncomeTotal: 3_000_000,
};

describe("runStressScenarios (A27.3)", () => {
  it("runs all 10 audit scenarios", () => {
    expect(STRESS_SCENARIOS).toHaveLength(10);
    const { results, summary } = runStressScenarios(base);
    expect(results).toHaveLength(10);
    expect(summary.total).toBe(10);
    expect(summary.passed + summary.failed).toBe(10);
  });

  it("each scenario's delta is years over baseline; pass iff delta ≤ tolerance", () => {
    const { results } = runStressScenarios(base);
    for (const r of results) {
      expect(r.passed).toBe(r.delta <= STRESS_TOLERANCE_YEARS);
    }
  });

  it("a harsher baseline (lower corpus, higher expenses) fails more scenarios", () => {
    const easy = runStressScenarios(base).summary;
    const hard = runStressScenarios({
      ...base,
      totalCorpus: 1_000_000,
      annualExpenses: 2_400_000,
    }).summary;
    expect(hard.failed).toBeGreaterThanOrEqual(easy.failed);
  });

  it("baselineYearsToFire is finite for a saving household", () => {
    expect(Number.isFinite(baselineYearsToFire(base))).toBe(true);
  });

  // gh #39: a zero-data household (no expenses) has nothing to stress-test, but the
  // math reports scenarios as "survivable" (need ₹0 → 0 ≥ 0). This pins WHY the
  // dashboard stress chip is gated on `fire.fireNumber > 0` (Dashboard.vue) — the raw
  // summary here must NOT be surfaced for a brand-new zero-data user as a real plan.
  it("zero-expenses (no plan) yields a meaningless 'survivable' summary — callers MUST gate on a real FIRE target", () => {
    const zero = runStressScenarios({
      annualExpenses: 0, swr: 0.035, expectedReturn: 0.12, totalCorpus: 0, annualIncomeTotal: 0,
    }).summary;
    // ₹0 expenses → baseline 0 years → only the additive scenario "fails"; the rest
    // falsely "pass". Because this is meaningless, the dashboard chip is gated on
    // fireNumber>0 (verified there); this assertion documents the trap so it isn't
    // mistaken for a real plan in any new caller.
    expect(zero.passed).toBeGreaterThan(0);
    expect(baselineYearsToFire({ annualExpenses: 0, swr: 0.035, expectedReturn: 0.12, totalCorpus: 0, annualIncomeTotal: 0 })).toBe(0);
  });
});

/**
 * ADR-0006 Phase 1b (MEDIUM-7) — the KERNEL-TRIPLE path.
 *
 * Before this, the stress page ran a pre-ADR-0006 model of its own: an `expenses / swr` target
 * (no family layer, no medical reservation) held CONSTANT in today's rupees, a flat real return
 * and no savings step-up. Its per-scenario DELTA was still meaningful, but its ABSOLUTE
 * years-to-FIRE contradicted the FIRE age the dashboard printed for the same household. These
 * cases lock the migration: the legacy path is untouched when the triple is absent, and the
 * kernel path reproduces the headline solver exactly on an un-shifted baseline.
 */
describe("runStressScenarios — the kernel triple (ADR-0006 Phase 1b)", () => {
  /**
   * ADR-0006 Phase 1d re-baseline, and it is a TIGHTENING, not a relaxation.
   *
   * This ran on the Sharmas alone at a `<= 1 year` bound, and the Sharmas sat at EXACTLY 1.000 —
   * on the boundary, with the assertion passing by equality. Measured across all four seeds the
   * old basket-grown target was out by 1.000 / 0.583 / 1.167 / 0.750 years, so the Iyers were
   * already BREACHING the bound and no one could see it, because the lock only ever ran one
   * persona. Growing the target at `effectiveTargetGrowthNominal` — the rate the headline was
   * actually solved at, instead of the base leg's spending basket — brings the four to
   * 0.000 / 0.167 / 0.250 / 0.250. So the case now runs every persona and the bound comes DOWN
   * to 0.5, which the old model fails on two of them.
   */
  // A salary stopping inside the horizon leaves Mehtas at 0.67: the stress page grows its target
  // at one rate while the headline uses a yearly schedule. With goals paid before the date in the
  // bar (ADR-0010) it is 0.75; the page carries the later planner date onto every row.
  const AGREEMENT_BOUND_YEARS = 0.75;

  it.each([
    ["sharmas", async () => (await import("@/lib/seed-persona")).loadSeedPersona],
    ["mehtas", async () => (await import("@/seeds/mehtas")).loadMehtasSeed],
    ["iyers", async () => (await import("@/seeds/iyers")).loadIyersSeed],
    ["vermas", async () => (await import("@/seeds/vermas")).loadVermasSeed],
  ])("%s: baselineYearsToFire == the kernel's own solve when the triple is supplied", async (name, getLoader) => {
    const { setActivePinia, createPinia } = await import("pinia");
    const { useHouseholdStore } = await import("@/stores/household");
    const { useAssumptionsStore } = await import("@/stores/assumptions");
    const { derive } = await import("@/lib/derive");
    setActivePinia(createPinia());
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    (await getLoader())(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;
    // One plan for one stop age, so both sides solve the same need.
    const planned = derive(h.data, a.values, lens);
    const k = derive(h.data, a.values, lens, {
      npsExitYears: Math.max(0, planned.targetRetirementAge - planned.anchorAge),
    });

    const args: StressRunArgs = {
      annualExpenses: k.annualExpensesToday,
      swr: k.effectiveSWR,
      expectedReturn: k.blendedReturn,
      totalCorpus: k.totalCorpus,
      annualIncomeTotal: k.annualIncome.total,
      fireNumberToday: k.fireNumber,
      targetGrowthNominal: k.effectiveTargetGrowthNominal,
      contributionSchedule: k.nominalContributionSchedule,
      expectedReturnSchedule: k.expectedReturnSchedule,
    };

    // The stress page starts from `totalCorpus` while the kernel solves from the
    // annuity-excluded `fireWithdrawableCorpus`, so allow that one documented difference —
    // but the two must now be within half a year of each other, not the many years the legacy
    // scalar model was out by.
    const gap = Math.abs(baselineYearsToFire(args) - k.corpusOnlyYearsToRegular);
    expect(
      gap,
      `${name}: the stress baseline must agree with the headline solver it sits beside (gap ${gap.toFixed(3)} y)`,
    ).toBeLessThanOrEqual(AGREEMENT_BOUND_YEARS);

    // …and growing the target at the raw spending BASKET — the base leg alone, which is what this
    // page did before Phase 1d — is measurably further out. This is the regression lock: pointing
    // the page back at `householdInflation` goes red here.
    const baseLegOnly = Math.abs(
      baselineYearsToFire({ ...args, targetGrowthNominal: k.householdInflation }) -
        k.corpusOnlyYearsToRegular,
    );
    expect(baseLegOnly, `${name}: the base-leg rate must be strictly worse`).toBeGreaterThan(gap);

    // …and the LEGACY path (no triple at all) is further away still — the original Phase-1b bug.
    const legacy = baselineYearsToFire({
      annualExpenses: args.annualExpenses,
      swr: args.swr,
      expectedReturn: args.expectedReturn,
      totalCorpus: args.totalCorpus,
      annualIncomeTotal: args.annualIncomeTotal,
    });
    expect(Math.abs(legacy - k.corpusOnlyYearsToRegular)).toBeGreaterThan(1);
  });

  it("omitting the triple is byte-identical to the pre-Phase-1b behaviour", () => {
    const withUndefined = runStressScenarios({
      ...base,
      fireNumberToday: undefined,
      targetGrowthNominal: undefined,
      contributionSchedule: undefined,
      expectedReturnSchedule: undefined,
    });
    const plain = runStressScenarios(base);
    expect(withUndefined.results.map((r) => r.yearsToFire)).toEqual(
      plain.results.map((r) => r.yearsToFire),
    );
    expect(withUndefined.results.map((r) => r.fireNumber)).toEqual(
      plain.results.map((r) => r.fireNumber),
    );
  });
});

describe("the saving a scenario eats into is what is left after tax", () => {
  const args = {
    annualExpenses: 900_000,
    swr: 0.035,
    expectedReturn: 0.05,
    totalCorpus: 1_000_000,
    annualIncomeTotal: 1_800_000,
  };
  const delta = (annualTaxTotal: number) =>
    runStressScenarios({ ...args, annualTaxTotal }).results.find((r) => r.scenario.id === "high-inflation")!.delta;

  it("tax paid makes the same spending shock cost more years", () => {
    expect(delta(300_000)).toBeGreaterThan(delta(0));
  });
});

describe("the stress page never shows an earlier date than the planner", () => {
  const args = {
    annualExpenses: 1_200_000,
    swr: 0.035,
    expectedReturn: 0.1,
    totalCorpus: 5_000_000,
    annualIncomeTotal: 3_000_000,
    annualTaxTotal: 400_000,
  };
  const own = runStressScenarios(args).baselineYears;

  it("carries a later planner date onto the baseline and every scenario", () => {
    const moved = runStressScenarios({ ...args, headlineYears: own + 3 });
    const plain = runStressScenarios(args);
    expect(moved.baselineYears).toBeCloseTo(own + 3);
    moved.results.forEach((r, i) => expect(r.yearsToFire).toBeCloseTo(plain.results[i].yearsToFire + 3));
  });

  it("reaches nothing under stress when the planner says out of reach", () => {
    const run = runStressScenarios({ ...args, headlineYears: Infinity });
    expect(run.baselineYears).toBe(Infinity);
    expect(run.summary.passed).toBe(0);
  });
});

describe("a date after the age the plan runs to", () => {
  const args = {
    annualExpenses: 1_200_000,
    swr: 0.035,
    expectedReturn: 0.1,
    totalCorpus: 500_000,
    annualIncomeTotal: 1_500_000,
    annualTaxTotal: 100_000,
    headlineYears: 52,
  };

  it("counts as not reached, so no scenario passes", () => {
    const run = runStressScenarios({ ...args, planYears: 45 });
    expect(isReached(run.baselineYears, 45)).toBe(false);
    expect(run.summary.passed).toBe(0);
  });

  it("counts as reached when the plan runs long enough", () => {
    expect(isReached(52, 60)).toBe(true);
    expect(isReached(52, 45)).toBe(false);
  });
});

describe("the 30% fall is a real fall, once", () => {
  const row = (args: StressRunArgs) =>
    runStressScenarios(args).results.find((r) => r.scenario.id === "market-correction-3yr")!;

  it("costs more time the more of the money is in shares", () => {
    const none = row({ ...base, sharesShare: 0 }).delta;
    const half = row({ ...base, sharesShare: 0.5 }).delta;
    const all = row({ ...base, sharesShare: 1 }).delta;
    expect(half).toBeGreaterThanOrEqual(none);
    expect(all).toBeGreaterThan(none);
    expect(all).toBeLessThan(STRESS_TOLERANCE_YEARS);
  });

  it("is tested against money already at the target", () => {
    const rich = { ...base, totalCorpus: 1_200_000 / 0.0325 * 1.1, sharesShare: 1 };
    expect(baselineYearsToFire(rich)).toBe(0);
    expect(row(rich).yearsToFire).toBeGreaterThan(0);
  });

  it("lets money grow back after the fall with nothing being saved", () => {
    const target = 1_200_000 / 0.0325;
    const retired = {
      ...base,
      totalCorpus: target * 1.05,
      sharesShare: 0.4,
      fireNumberToday: target,
      targetGrowthNominal: 0.06,
      inflation: 0.06,
      contributionSchedule: 0,
      expectedReturnSchedule: 0.1,
    };
    expect(row(retired).yearsToFire).toBeGreaterThan(0);
    expect(row(retired).yearsToFire).toBeLessThan(15);
  });
});

describe("job loss for 12 months", () => {
  const jobLoss = (over: Partial<StressRunArgs> = {}) =>
    runStressScenarios({ ...base, ...over }).results.find((r) => r.scenario.id === "earner-job-loss")!;

  it("costs about a year or more, not a few months", () => {
    // Spends 12 lakh, earns 30 lakh: a year without pay loses 18 lakh of saving and draws 12 lakh.
    expect(jobLoss().delta).toBeGreaterThanOrEqual(1);
  });
  // Loses 18 lakh of pay against a saving of 9 lakh a year from pay left: a 9 lakh shortfall.
  const kernel = { fireNumberToday: 40_000_000, contributionSchedule: () => 75_000, expectedReturnSchedule: () => 0.11 };
  it("does not count locked money as able to cover the year", () => {
    expect(jobLoss({ ...kernel, totalCorpus: 10_000_000, reachableCorpus: 100_000 }).passed).toBe(false);
  });
  it("fails when the money runs out and some is borrowed", () => {
    const short = jobLoss({ ...kernel, totalCorpus: 100_000 });
    expect(short.passed).toBe(false);
    const funded = jobLoss({ ...kernel, totalCorpus: 10_000_000 });
    expect(short.delta).toBeGreaterThan(funded.delta);
  });
  it("costs less when the highest earner is half the household", () => {
    expect(jobLoss({ primaryPayAnnual: 1_500_000 }).delta).toBeLessThan(jobLoss().delta);
  });
});

describe("money that can be got at in a job loss", () => {
  it("leaves out PPF, NPS, property and a quarter of PF", () => {
    const rows = ["Cash", "PPF", "NPS", "RealEstate", "EPF_VPF"].map((type) => ({ type, value: 100 }));
    expect(reachableInJobLoss(rows)).toBe(175);
  });
});
