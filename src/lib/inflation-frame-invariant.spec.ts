/**
 * ADR-0006 REGRESSION LOCK — the kernel must never again collapse both sides of the FIRE
 * projection onto ONE inflation rate (gh #167 acceptance item 4).
 *
 * Why this file exists. `#20` fixed a real optimism bug by making the expense side grow at
 * general CPI *and* deflating returns at general CPI. That bought headline/chart agreement at the
 * price of the model asserting two different spending baskets for the same household in the same
 * run — and, because the FIRE target is expenses ÷ SWR, it silently understated `needReal`,
 * `needNominal`, `requiredMonthlyReal` and `householdFireAge` by `(1+g)^T`. Optimistic errors make
 * the salaried accumulator UNDER-SAVE, which is Tier-0 (`goal-anchored-decisions.md`).
 *
 * These are BEHAVIOURAL assertions, deliberately not a grep for a source comment: a string lock is
 * defeated by the next refactor, whereas a single-rate model cannot satisfy assertion 1 at all.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { derive } from "@/lib/derive";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import type { Assumptions } from "@/types/assumptions";

/**
 * #176 follow-up: `derive()`'s age reference and each seed's `dobFromAge` age-synthesis MUST use
 * the SAME clock, or a member's synthesized age and the age the kernel re-derives disagree by
 * however far apart the two clocks are. Before this fix `loadIyersSeed`/`loadMehtasSeed` called
 * `dobFromAge(age)` with NO `asOf` (defaulting to the REAL wall clock) while `DEFAULT_PRODUCT_LENS`
 * below carried only `currentFY: "2025-26"` (⇒ `derive()`'s pre-`asOfDate` fallback of 1 April
 * 2025) — a real, growing mismatch between "today" and "2025-04-01" that silently moved
 * `requiredMonthlyReal` with the wall clock (caught here: iyers 183414 -> 163599, -11%, the
 * optimistic direction). Both sides are now pinned to this ONE explicit date, matching the
 * `currentFY` below exactly, so the test is deterministic and never drifts again.
 */
const TEST_AS_OF = new Date(2025, 3, 1);
const TEST_AS_OF_ISO = "2025-04-01";

/** The EXACT lens the dashboard renders by default (#22 — never verify on a convenient lens). */
const DEFAULT_PRODUCT_LENS = {
  isFamilyView: false,
  viewingMemberId: null,
  currentFY: "2025-26",
  asOfDate: TEST_AS_OF_ISO,
} as const;

type Store = ReturnType<typeof useHouseholdStore>;
type ASt = ReturnType<typeof useAssumptionsStore>;
const PERSONAS: Array<{ name: string; load: (h: Store, a: ASt) => void }> = [
  { name: "sharmas", load: (h, a) => loadSeedPersona(h, a, DEFAULT_PRODUCT_LENS.currentFY) },
  { name: "mehtas", load: (h, a) => loadMehtasSeed(h, a, TEST_AS_OF) },
  { name: "iyers", load: (h, a) => loadIyersSeed(h, a, TEST_AS_OF) },
  { name: "vermas", load: (h, a) => loadVermasSeed(h, a, DEFAULT_PRODUCT_LENS.currentFY) },
];

/**
 * The PRE-ADR-0006 headline, captured from `src/lib/__snapshots__/headline-golden-master.spec.ts.snap`
 * (and the matching `requiredMonthlyContributionFor` run at each persona's STORED target age) on
 * commit e38b2f6, BEFORE any kernel edit on this branch. These are the "old" side of the honesty
 * ratchet and must never be re-derived from the live kernel — the whole point is that they are frozen.
 */
const PRE_ADR_0006 = {
  sharmas: { householdFireAge: 56, needReal: 105_982_068, requiredMonthlyReal: Number.POSITIVE_INFINITY },
  mehtas: { householdFireAge: 51, needReal: 102_333_391, requiredMonthlyReal: Number.POSITIVE_INFINITY },
  iyers: { householdFireAge: 57, needReal: 80_319_726, requiredMonthlyReal: 148_264 },
  vermas: { householdFireAge: 68, needReal: 113_310_486, requiredMonthlyReal: Number.POSITIVE_INFINITY },
} as const;

/**
 * ADR-0006 Phase 1b (MEDIUM-8) — the LIVE-DEFAULTS direction record.
 *
 * Assertion 4 below is deliberately scoped to the FRAME leg, because the re-grounded inputs and
 * the 2% step-up move the headline EARLIER by design. That scoping has a hole: a future change
 * that made the frame more optimistic could hide behind the step-up on the live path and never
 * trip anything. So the live-defaults prescription is RECORDED here with an explicit, commented
 * allowance, and a movement outside it has to be argued in the PR rather than absorbed silently.
 *
 * Measured on this branch at each persona's STORED target age, default product lens. Only the
 * Iyers have a finite figure; the other three are honestly unreachable at their stored age (the
 * ADR-0006 item-4 state), and "unreachable" is itself the assertion for them — a finite number
 * appearing there would mean the kernel had started inventing one again.
 */
const LIVE_DEFAULTS_REQUIRED_MONTHLY = {
  // RE-RECORDED 2026-09-29 at gh #87 (per-assessee household tax): Infinity -> 268,414. The
  // Sharmas' plan became REACHABLE at their stored target age. The move is DOWNWARD (the
  // optimistic direction), so the term is named and re-derived rather than merely re-recorded:
  //
  //   The ONLY changed term is the household's annual income tax. `derive()` used to run ONE
  //   `computeTax` over the POOLED household income - a single-filer model. India taxes each
  //   adult separately, so pooling pushed Priya's entire income through Rohit's marginal slabs
  //   and granted the household ONE basic exemption / standard deduction / 87A rebate instead of
  //   two. Measured on this seed: pooled tax 11,65,840 vs the truth (Rohit 5,48,496 + Priya
  //   1,68,064) 7,16,560 - the old model charged this household 4,49,280/yr of tax it does not
  //   owe. That phantom tax came straight out of `annualSavings` (19,27,164 -> 23,76,444), which
  //   is why the solver previously could not reach the target at all. The new figure is not the
  //   kernel inventing reachability - it is the kernel no longer inventing a tax bill.
  // ADR-0009 (2026-12-29): tax on withdrawals raises the need past what this household can invest
  // by age 47 (ceiling about 2.80 L/month), so the honest answer is now "unreachable".
  sharmas: Number.POSITIVE_INFINITY,
  mehtas: Number.POSITIVE_INFINITY,
  // RE-RECORDED at ADR-0006 Phase 1c: 146,273 → 158,421 (+8.3%, just outside the ±8% band).
  // The move is UPWARD — the conservative direction — and the cause is named: the healthcare
  // corpus reservation now drifts at `healthcareInflation` (9%) instead of the household basket
  // (6.24%), so over the Iyers' 17-year horizon the reservation leg is ~1.5x bigger and the
  // prescription rises with it. The goal-capping half of Phase 1c pushes the other way but the
  // Iyers' family layer is small, so the reservation dominates. Re-recorded, not widened: the
  // ±8% allowance below is unchanged.
  // RE-RECORDED at ADR-0007 / gh #185 (the income path): 158,421 → 183,414 (+15.8%, outside the
  // ±8% band). The move is UPWARD — the CONSERVATIVE direction — and the cause is named: the
  // prescription is "what must you invest EVERY month, flat, in today's ₹, to hit the target at
  // your stored age". The retired savings step-up made that flat figure smaller because the plan
  // it was measured against grew the residual 2%/yr for free. The income path replaces that with
  // per-earner income growth MINUS 1%/yr general-bucket lifestyle creep, and for the Iyers (two
  // mid-career earners, 17-year horizon) the creep on a large expense base outweighs the income
  // growth on a residual that is already a big share of income — so the honest flat prescription is
  // higher. Re-recorded, not widened: the ±8% allowance below is unchanged.
  //
  // RE-RECORDED 2026-09-29 at gh #207 (the solver probe rides the income path): 183,414 -> 160,512
  // (-12.5%, outside the +/-8% band). The move is DOWNWARD - the OPTIMISTIC direction - so the term
  // is named and RE-DERIVED, never merely re-recorded:
  //
  //   The ONLY changed term is the income-path scaling of the solver's PROBE. `derive()` used to
  //   treat the T-377 `monthlyContributionReal` override as a FLAT real scalar that replaced the
  //   income-path residual outright, so the prescription was solved against a kernel run in which
  //   the household's income never grew - while the HEADLINE it is measured against grows income at
  //   `salaryGrowthRealPercent`. Measured proof that this is exactly the term: running the NEW kernel
  //   with `salaryGrowthRealPercent: 0` reproduces 183,414 to the rupee. The old constant WAS the
  //   zero-growth answer.
  //
  //   Magnitude check. The Iyers' conservative real income path over their 17-year horizon
  //   (anchor 38 -> target 55, earners 35L @ dob 1987 and 8L @ dob 1989, 2%/yr real, taper 50) has
  //   income(17)/income(0) = 1.2778 and an arithmetic mean scale of 1.1639 across the horizon. The
  //   observed prescription ratio is 183,414/160,512 = 1.1427 - just BELOW the arithmetic mean,
  //   which is the correct side: a compounding corpus weights the EARLY years (scale near 1.0) more
  //   heavily than the late ones, so the return-weighted effective scale must be smaller than the
  //   unweighted mean. A ratio at or above 1.2778 would have meant the probe was scaling on the
  //   END-of-horizon income (a real leak); 1.1427 is the honest middle.
  //
  //   Why DOWNWARD is honest here and not optimism: the prescription answers "what must I start
  //   investing, in today's rupees, to hit my target at 55". The old figure demanded the user hold
  //   that amount flat for 17 years while simultaneously telling them (on the headline) that their
  //   income would grow 2%/yr real - two contradictory plans on one screen. The new figure is the
  //   STARTING amount of a plan that rises with income, which is both smaller at the start and
  //   strictly larger in later years. It is not a smaller total commitment; it is the same
  //   commitment, honestly phased. Re-recorded, not widened: the +/-8% allowance below is unchanged.
  // ADR-0009: 1,44,460 -> 2,04,343. About half the money is in deposits, whose interest is taxed.
  // F10 (2026-12-31): 2,04,343 -> not reachable. Health cover is now counted by default; the extra
  // need takes the monthly amount past what the household can save by the stored age of 55.
  // 2026-12-31 (insurer's chart read directly: children's own rates and the floater discount):
  // not reachable -> 2,20,144. The health estimate is lower, so the amount fits again. It stays
  // above the 2,04,343 of before health cover was counted.
  // ADR-0010 (goals are paid out of the savings): reaching 55 now takes about 2,35,000 a month,
  // above the 2,20,144 the household has, so no amount is quoted.
  iyers: Number.POSITIVE_INFINITY,
  vermas: Number.POSITIVE_INFINITY,
} as const;
/**
 * How far the live figure may move before someone has to explain it. The step-up leg is worth
 * roughly −1.5% on the Iyers' prescription and the frame leg roughly +2.5%, so a band of ±8%
 * catches a re-framing large enough to matter while tolerating ordinary re-grounding.
 */
const LIVE_DEFAULTS_ALLOWANCE = 0.08;

/**
 * The pre-ADR-0006 INPUTS. Forcing them isolates the FRAME leg of the change from the re-grounded
 * assumptions + the step-up default, which move the headline in the opposite (earlier) direction
 * by design (ADR-0006 guard: a frame-only landing would have shipped a defeatist headline).
 */
const PRE_ADR_0006_INPUTS: Partial<Assumptions> = {
  healthcareInflation: 0.14,
  inflationWeights: { general: 60, healthcare: 20, education: 10, housing: 10 },
  householdSavingsStepUpPercent: 0,
};

describe("ADR-0006 — the FIRE target and the corpus must not share one inflation rate (gh #167)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  // ------------------------------------------------------------------ assertion 1
  it("negative control: raising ONE expense bucket must raise the prescription and never pull FIRE earlier", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, DEFAULT_PRODUCT_LENS.currentFY); // Sharmas: anchor 30, stored target 47 ⇒ T = 17 (≥ 10)

    const baseline = a.values;
    // ONLY healthcare moves. CPI, weights, returns, step-up all identical.
    const hotter: Assumptions = { ...baseline, healthcareInflation: 0.15 };

    const kBase = derive(h.data, baseline, DEFAULT_PRODUCT_LENS);
    const kHot = derive(h.data, hotter, DEFAULT_PRODUCT_LENS);
    const targetAge = kBase.targetRetirementAge;
    const T = targetAge - kBase.anchorAge;
    expect(T, "fixture must have a long enough horizon for the drift to bite").toBeGreaterThanOrEqual(10);

    const rcBase = requiredMonthlyContributionFor({
      snapshot: h.data, assumptions: baseline, lens: DEFAULT_PRODUCT_LENS, targetAge,
    });
    const rcHot = requiredMonthlyContributionFor({
      snapshot: h.data, assumptions: hotter, lens: DEFAULT_PRODUCT_LENS, targetAge,
    });

    const why =
      "gh #167 / ADR-0006: derive.ts must grow the FIRE target at the HOUSEHOLD BASKET while the " +
      "corpus grows at the NOMINAL return. If both sides were collapsed onto general CPI again, " +
      "every assertion below would read UNCHANGED.";

    // `fireNumber` is a TODAY's-rupee figure — an inflation rate cannot move it. The NPS pension
    // netted off it does depend on the age work stops, so that is held fixed here.
    const pinned = { npsExitYears: T };
    expect(
      derive(h.data, hotter, DEFAULT_PRODUCT_LENS, pinned).fireNumber,
      `${why} — fireNumber is today's ₹ and must not move`,
    ).toBeCloseTo(derive(h.data, baseline, DEFAULT_PRODUCT_LENS, pinned).fireNumber, 6);
    // …but everything that looks FORWARD must get harder.
    expect(kHot.realTargetDriftRate, `${why} — the real target drift must rise`).toBeGreaterThan(
      kBase.realTargetDriftRate,
    );
    expect(rcHot.needReal, `${why} — needReal at T=${T}`).toBeGreaterThan(rcBase.needReal);
    expect(rcHot.needNominal, `${why} — needNominal at T=${T}`).toBeGreaterThan(rcBase.needNominal);

    expect(kBase.householdFireAge, "baseline must be reachable for the comparison to mean anything").not.toBeNull();
    expect(kHot.householdFireAge, `${why} — FIRE age must not come EARLIER`).toBeGreaterThanOrEqual(
      kBase.householdFireAge as number,
    );
    expect(kHot.householdFireAge, `${why} — FIRE age must be STRICTLY later at T=${T} ≥ 10`).toBeGreaterThan(
      kBase.householdFireAge as number,
    );
  });

  // ------------------------------------------------------------------ assertion 2
  it("positive control: when all four buckets equal general CPI the headline collapses to the single-rate model", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, DEFAULT_PRODUCT_LENS.currentFY);
    const cpi = a.values.inflation;

    // Four buckets, all at CPI — the drift must vanish EXACTLY.
    const flat: Assumptions = {
      ...a.values,
      healthcareInflation: cpi,
      educationInflation: cpi,
      housingInflation: cpi,
      // ADR-0007 / gh #185 — lifestyle creep is BUCKET-SCOPED (it is added to the `general` rate
      // only, because the other three are non-volitional price indices already above CPI). A
      // bucket-scoped term is weight-DEPENDENT by construction: at the default weights the creep
      // enters the basket at 0.74 × 1%, and at general:100 it enters at 1.00 × 1%. So with creep on,
      // "the weights cannot matter" is NOT a true statement about this kernel, and asserting it
      // would be asserting a model the kernel deliberately does not implement (the same trap the
      // aggregate-drift note below describes). This fixture therefore sets creep to 0, which is
      // exactly the right scope for THIS lock: it is the ADR-0006 INFLATION-FRAME collapse
      // property — when every PRICE index equals CPI, the price frame must vanish however the
      // price weights are arranged. Creep is not a price index and is not what this lock is about.
      // The creep term has its own dedicated locks: `kernel-invariants.property.spec.ts` (creep
      // monotonicity — higher creep never pulls FIRE earlier) and the ADR-0007 (c) reasoning.
      expenseGrowthAboveInflationPercent: 0,
    };
    // The single-rate reference: the SAME flat bucket rates, but arrived at the other way — one
    // bucket carrying all the weight. When every bucket rate equals CPI, the weighting cannot
    // matter, so these two must be the same plan field for field. That is the generalisation
    // claim, stated as a property of the kernel rather than of one hard-coded number.
    const singleRate: Assumptions = {
      ...flat,
      inflationWeights: { general: 100, healthcare: 0, education: 0, housing: 0 },
    };

    const kFlat = derive(h.data, flat, DEFAULT_PRODUCT_LENS);
    const kRef = derive(h.data, singleRate, DEFAULT_PRODUCT_LENS);

    // The BASE leg is what collapses. `realTargetDriftRate` is the household basket measured
    // against CPI, and it must vanish EXACTLY.
    expect(kFlat.realTargetDriftRate, "g must be 0 when every bucket is CPI").toBeCloseTo(0, 12);
    expect(kRef.realTargetDriftRate, "g must be 0 for the single-rate reference").toBeCloseTo(0, 12);
    // And the base COMPONENT must genuinely stand still in today's rupees for the whole horizon —
    // a zero rate that the schedule then ignored would pass the line above and fail here.
    const T = Math.max(1, kFlat.targetRetirementAge - kFlat.anchorAge);
    expect(
      kFlat.regularTargetComponentsRealAt(T).base,
      "the base leg must be flat in today's ₹ when the basket is CPI",
    ).toBeCloseTo(kFlat.regularTargetComponentsRealAt(0).base, 4);

    // ADR-0006 Phase 1c — WHAT THIS DOES NOT ASSERT, deliberately. The AGGREGATE target still
    // drifts here, and must: the healthcare reservation rides `healthcareInflation` (which this
    // fixture also flattened to CPI, so that leg is flat) but every DATED goal stops inflating on
    // its due year, which makes the goals leg FALL in real terms afterwards. Asserting
    // "aggregate drift == 0" would therefore be asserting a model the kernel does not implement,
    // and the only way to make it pass would be to delete the goal cap — i.e. the assertion
    // would be enforcing the bug. The collapse claim belongs to the BASE leg and to the
    // field-for-field equality below.
    const why =
      "ADR-0006 §3: the change is a GENERALISATION, not a re-tuning — a household whose bucket " +
      "rates all equal CPI must get the same headline whichever way the weights are set, field " +
      "for field.";
    expect(kFlat.yearsToRegular, `${why} — yearsToRegular`).toBe(kRef.yearsToRegular);
    expect(kFlat.fireNumber, `${why} — fireNumber`).toBe(kRef.fireNumber);
    expect(kFlat.householdFireAge, `${why} — householdFireAge`).toBe(kRef.householdFireAge);
    expect(kFlat.progressPercent, `${why} — progressPercent`).toBe(kRef.progressPercent);
  });

  // ------------------------------------------------------------------ assertion 3
  for (const persona of PERSONAS) {
    it(`${persona.name}: the headline solver and the chart crossover agree within a year (two-frame lock)`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      persona.load(h, a);
      const k = derive(h.data, a.values, DEFAULT_PRODUCT_LENS);

      expect(k.householdFireAge, `${persona.name}: headline must be reachable`).not.toBeNull();
      expect(
        k.crossovers.regular.age,
        `${persona.name}: the projection must cross its own regular target within the horizon`,
      ).not.toBeNull();

      // This is the ONE property `#20` bought by collapsing both sides. The new model must keep it
      // WITHOUT the collapse — it now holds because both paths run the same nominal frame AND the
      // projection's regular target is the headline `fireNumber` (before ADR-0006 it was
      // expenses ÷ SWR, which put the chart 4–8 years optimistically early on every seed).
      expect(
        Math.abs((k.crossovers.regular.age as number) - (k.householdFireAge as number)),
        `${persona.name}: headline ${k.householdFireAge} vs chart crossover ${k.crossovers.regular.age} — ` +
          "the two frames have drifted apart (ADR-0006 assertion 3)",
      ).toBeLessThanOrEqual(1);
    });
  }

  // ------------------------------------------------------------------ assertion 4
  for (const persona of PERSONAS) {
    it(`${persona.name}: honesty ratchet — the FRAME change alone may only move the number conservatively`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      persona.load(h, a);

      // The frame leg in isolation: today's kernel, yesterday's inputs.
      const frameOnly: Assumptions = { ...a.values, ...PRE_ADR_0006_INPUTS } as Assumptions;
      const planned = derive(h.data, frameOnly, DEFAULT_PRODUCT_LENS);
      // Both sides measure against the planned age's need: the old baselines did, and holding a
      // late date to its own smaller need is a separate rule from the frame.
      const k = derive(h.data, frameOnly, DEFAULT_PRODUCT_LENS, {
        npsExitYears: Math.max(0, planned.targetRetirementAge - planned.anchorAge),
      });
      const rc = requiredMonthlyContributionFor({
        snapshot: h.data,
        assumptions: frameOnly,
        lens: DEFAULT_PRODUCT_LENS,
        targetAge: k.targetRetirementAge,
      });
      const old = PRE_ADR_0006[persona.name as keyof typeof PRE_ADR_0006];

      const why =
        "ADR-0006 assertion 4: removing the optimistic frame may only push the number UP and the " +
        "date LATER. A smaller/earlier figure here is an optimistic regression and must be " +
        "justified explicitly, never re-baselined silently. (Scoped to the frame leg on purpose — " +
        "the re-grounded inputs + the 2% step-up move the headline EARLIER by design.)";
      expect(rc.needReal, `${persona.name}: needReal ${rc.needReal} vs pre-ADR-0006 ${old.needReal} — ${why}`)
        .toBeGreaterThanOrEqual(old.needReal);
      // …and the PRESCRIPTION itself, which is what the user acts on. `needReal` rising while the
      // required monthly FELL would be an optimism leak the needReal check alone cannot see
      // (Infinity >= Infinity holds for the three unreachable personas, which is the right
      // statement: removing the optimistic frame must not make an unreachable plan reachable).
      expect(
        rc.requiredMonthlyReal,
        `${persona.name}: requiredMonthlyReal ${rc.requiredMonthlyReal} vs pre-ADR-0006 ` +
          `${old.requiredMonthlyReal} — ${why}`,
      ).toBeGreaterThanOrEqual(old.requiredMonthlyReal);
      expect(k.householdFireAge, `${persona.name}: FIRE age must stay reachable under the frame leg`).not.toBeNull();
      expect(
        k.householdFireAge as number,
        `${persona.name}: FIRE age ${k.householdFireAge} vs pre-ADR-0006 ${old.householdFireAge} — ${why}`,
      ).toBeGreaterThanOrEqual(old.householdFireAge);
    });
  }
});

/**
 * ADR-0006 Phase 1b (MEDIUM-8) — the LIVE-DEFAULTS direction case.
 *
 * Assertion 4 is frame-only by design. This is the companion that watches the path the user
 * actually gets, so a future optimistic frame change cannot hide behind the step-up leg.
 */
describe("ADR-0006 — the LIVE prescription is recorded, not just the frame leg", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const persona of PERSONAS) {
    it(`${persona.name}: requiredMonthlyReal on live defaults is where it was recorded`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      persona.load(h, a);
      const k = derive(h.data, a.values, DEFAULT_PRODUCT_LENS);
      const rc = requiredMonthlyContributionFor({
        snapshot: h.data,
        assumptions: a.values,
        lens: DEFAULT_PRODUCT_LENS,
        targetAge: k.targetRetirementAge,
      });
      const recorded = LIVE_DEFAULTS_REQUIRED_MONTHLY[persona.name as keyof typeof LIVE_DEFAULTS_REQUIRED_MONTHLY];

      if (!Number.isFinite(recorded)) {
        expect(
          Number.isFinite(rc.requiredMonthlyReal),
          `${persona.name}: this plan is honestly unreachable at its stored target age. A finite ` +
            "figure here means the kernel has started inventing one again (ADR-0006 item 4).",
        ).toBe(false);
        return;
      }

      const lo = recorded * (1 - LIVE_DEFAULTS_ALLOWANCE);
      const hi = recorded * (1 + LIVE_DEFAULTS_ALLOWANCE);
      expect(
        rc.requiredMonthlyReal,
        `${persona.name}: the live prescription moved from ${recorded} to ${rc.requiredMonthlyReal}, ` +
          `outside the ±${LIVE_DEFAULTS_ALLOWANCE * 100}% allowance. That is not automatically wrong — ` +
          "but it must be explained per persona in the PR and this constant re-recorded, never " +
          "silently widened. A DOWNWARD move especially: it is the optimistic direction.",
      ).toBeGreaterThanOrEqual(lo);
      expect(rc.requiredMonthlyReal).toBeLessThanOrEqual(hi);
    });
  }
});
