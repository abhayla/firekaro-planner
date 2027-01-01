/**
 * ADR-0006 Phase 1c decision (b) — a DATED goal stops inflating on its due year.
 *
 * Phase 1 grew the whole FIRE target at one rate, so a ₹50 L education bill due in 8 years kept
 * compounding at education inflation for the ENTIRE horizon. Over a 17-year plan that is nine
 * extra years of 9% on money that was spent in year 8 — a target inflated by ~2.2x where the
 * honest figure is ~2.0x. Wrong in the pessimistic direction, but wrong: it is not the household's
 * plan, and it makes the goals layer look like a perpetual expense instead of a dated lump.
 *
 * The rule the kernel now implements:
 *   goal_i(t) = todayAmount_i x (1 + bucketRate_i)^min(t, dueYears_i)   [NOMINAL rupees]
 * i.e. its own price index until the due year, then FLAT IN NOMINAL RUPEES. Flat rather than
 * removed is the conservative half of the choice: the corpus had to carry the full amount to the
 * due date and is never credited back for having spent it.
 *
 * These assert the EXACT arithmetic through the real `derive()` + solver path, not a band.
 */
import { saleTaxGrossUp } from "./withdrawal-tax";
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

/**
 * ADR-0006 Phase 1d — the calendar year every `derive()` call in this file is evaluated in.
 *
 * The kernel no longer reads the wall clock (it used to, at `derive.ts`'s dated-goal handling), so
 * a pinned year is what makes these baselines DETERMINISTIC: without it they would silently shift
 * on 1 January, every dated goal a year nearer, hence a year less inflation, hence FIRE earlier —
 * the optimistic direction, arriving unannounced. 2026 is the year the current baselines were
 * measured in, so pinning it keeps them byte-identical and frozen from here on.
 */
const PINNED_CURRENT_YEAR = 2026;
const PINNED = { currentYear: PINNED_CURRENT_YEAR } as const;

/**
 * ₹50 L, one education goal, `dueInYears` from now, and NOTHING else in the family layer.
 * `bucket` is what the line's `inflationBucket` is set to — pass `null` (NOT `undefined`, which
 * would silently take the default) to exercise the ADR-0006 Phase 1d fallback, where the price
 * index has to come from `kind` instead.
 */
function oneEducationGoal(dueInYears: number, bucket: "education" | null = "education") {
  const h = useHouseholdStore();
  const a = useAssumptionsStore();
  loadSeedPersona(h, a);
    // Rent lowers the need and moves the date, which this test is not about.
    h.data.otherIncome = h.data.otherIncome.filter((o) => o.type !== "Rental");
  h.data.expenses.plannedFuture = [
    {
      id: "test-education-goal",
      label: "Undergraduate degree",
      todayAmount: 5_000_000,
      targetYear: PINNED_CURRENT_YEAR + dueInYears,
      isMultiYear: false,
      ...(bucket ? { inflationBucket: bucket } : {}),
      kind: "education",
    },
  ];
  // The extended-family contingency is a PERPETUAL leg that rides the household basket, and it
  // is reported inside the same `needPlannedGoalsReal` bucket. Zero it so this test reads the
  // dated-goal arithmetic and nothing else.
  h.data.extendedFamilyContingencyPercent = 0;
  return { h, a };
}

const grossUp = (k: ReturnType<typeof derive>) => saleTaxGrossUp(k.taxProfile.mixes.at(-1)!);

describe("ADR-0006 Phase 1c (b) — a dated goal inflates to its due year and then stops", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("₹50 L education goal due in 8 years: at a 17-year target it is capped at 8 years of education inflation", () => {
    const { h, a } = oneEducationGoal(8);
    const k = derive(h.data, a.values, LENS, PINNED);
    const anchorAge = k.anchorAge;
    const targetAge = anchorAge + 17;

    const r = requiredMonthlyContributionFor({
      snapshot: h.data,
      assumptions: a.values,
      lens: LENS,
      targetAge,
      currentYear: PINNED_CURRENT_YEAR,
    });
    expect(r.yearsToTarget, "the fixture must actually be a 17-year plan").toBe(17);

    // ADR-0010: paid in year 8, so it is no longer in the need at year 17. It is in the savings'
    // outflows, and in what progress is measured against, at its price when due (9% for 8 years,
    // then back to today's rupees at general CPI), with the tax on selling to pay it (ADR-0009).
    expect(r.needPlannedGoalsReal).toBe(0);
    const expected =
      (5_000_000 * Math.pow(1 + a.values.educationInflation, 8) / Math.pow(1 + a.values.inflation, 8)) * grossUp(k);
    expect(Math.abs(r.progressNeedReal - r.needReal - expected)).toBeLessThanOrEqual(1);

    // …and the three narrated steps still add up to the headline need (the T-378 e2e contract).
    // #176 note (2026-09-29): tolerance ±1 rupee — the three components and the total are each
    // ROUNDED INDEPENDENTLY (`required-contribution.ts` ~L391-399), so shifting the underlying
    // base by even a few paise (as #176's retirement-base exclusion does for this Sharmas
    // fixture) can move which side a `Math.round()` lands on for one part and not the total —
    // a pre-existing rounding-composition fragility, not a #176 regression. Exact-to-the-rupee
    // was never a real guarantee once each term rounds on its own.
    expect(
      Math.abs(
        r.needBaseReal + r.needPlannedGoalsReal + r.needHealthcareReservationReal - r.needReal,
      ),
    ).toBeLessThanOrEqual(1);
  });

  it("a goal falling beyond the horizon inflates for the WHOLE horizon (the cap never binds)", () => {
    // The schema requires a `targetYear`, so there is no literally undated goal; the case that
    // "inflates throughout" is a goal whose due year sits past the plan's own horizon.
    const { h, a } = oneEducationGoal(40);
    const k = derive(h.data, a.values, LENS, PINNED);
    const targetAge = k.anchorAge + 17;

    const r = requiredMonthlyContributionFor({
      snapshot: h.data,
      assumptions: a.values,
      lens: LENS,
      targetAge,
      currentYear: PINNED_CURRENT_YEAR,
    });

    const expected =
      (5_000_000 * Math.pow(1 + a.values.educationInflation, 17) / Math.pow(1 + a.values.inflation, 17)) *
      grossUp(k);
    expect(Math.abs(r.needPlannedGoalsReal - expected)).toBeLessThanOrEqual(1);
    // #176 note (2026-09-29): same ±1 rupee independent-rounding tolerance as above.
    expect(
      Math.abs(
        r.needBaseReal + r.needPlannedGoalsReal + r.needHealthcareReservationReal - r.needReal,
      ),
    ).toBeLessThanOrEqual(1);
  });

  it("leaves the need after its due year, and the savings pay it (ADR-0010)", () => {
    const { h, a } = oneEducationGoal(8);
    const k = derive(h.data, a.values, LENS, PINNED);
    const nominalAt = (t: number) =>
      k.regularTargetComponentsRealAt(t).plannedGoals * Math.pow(1 + a.values.inflation, t);
    expect(nominalAt(4), "it grows before the due year").toBeLessThan(nominalAt(8));
    expect(nominalAt(12), "gone once paid").toBe(0);
    expect(k.goalsPaidNominalAt(8)).toBe(0);
    // What was paid also stops earning: the outflow grows with the plan's return.
    expect(k.goalsPaidNominalAt(12)).toBeGreaterThan(nominalAt(8));
  });
});

/**
 * ADR-0006 Phase 1d (F5) — a goal's price index falls back to its `kind` before it falls back to
 * general CPI.
 *
 * `inflationBucket` is optional and most real lines never carry one; `kind` is the field the goal
 * form and `derived-records.ts` actually classify by. Routing on the bucket alone sent every
 * bucket-less education goal to 6% all-items CPI instead of 9% education inflation, which makes
 * the FIRE target too SMALL — the optimistic direction.
 */
describe("ADR-0006 Phase 1d (F5) — an education goal with no bucket still inflates at education inflation", () => {
  beforeEach(() => setActivePinia(createPinia()));

  /** The goal's own price when due (year 8), today's rupees: the tax on selling is divided out. */
  function goalRealWhenDue(h: ReturnType<typeof useHouseholdStore>, a: ReturnType<typeof useAssumptionsStore>) {
    const k = derive(h.data, a.values, LENS, PINNED);
    const r = requiredMonthlyContributionFor({
      snapshot: h.data,
      assumptions: a.values,
      lens: LENS,
      targetAge: k.anchorAge + 17,
      currentYear: PINNED_CURRENT_YEAR,
    });
    return Math.round((r.progressNeedReal - r.needReal) / grossUp(k));
  }

  /** 9% to the due year, back to today's rupees at 6% — the bucketed answer. */
  const EDUCATION_ANSWER = Math.round(5_000_000 * Math.pow(1.09 / 1.06, 8));

  it("the two rates are genuinely different, else nothing below proves anything", () => {
    const a = useAssumptionsStore();
    expect(a.values.educationInflation).not.toBeCloseTo(a.values.inflation, 6);
  });

  it("an EXPLICIT education bucket prices the goal at education inflation", () => {
    const { h, a } = oneEducationGoal(8, "education");
    expect(goalRealWhenDue(h, a)).toBeCloseTo(EDUCATION_ANSWER, -1);
  });

  it("kind: 'education' with NO bucket prices IDENTICALLY — it does not fall through to CPI", () => {
    const { h, a } = oneEducationGoal(8, null);
    const goal = h.data.expenses.plannedFuture[0];
    // The line reaches the kernel with no usable bucket — either genuinely absent, or stamped
    // "general" by the store's hydrate backfill, which is the same under-pricing by another route.
    expect(goal.inflationBucket ?? "general").toBe("general");
    expect(goal.kind).toBe("education");

    const got = goalRealWhenDue(h, a);
    expect(got, "a bucket-less education goal must cost the same as a bucketed one").toBeCloseTo(EDUCATION_ANSWER, -1);

    // …and strictly more than the all-items-CPI answer the pre-1d routing gave it.
    const atGeneralCpi = Math.round(
      5_000_000,
    );
    expect(got, "the pre-1d fallback under-priced this goal").toBeGreaterThan(atGeneralCpi);
  });
});

describe("ADR-0010 — goals the savings cannot cover are named", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const withGoals = (amounts: number[]) => {
    const { h, a } = oneEducationGoal(2);
    const goal = h.data.expenses.plannedFuture[0]!;
    h.data.expenses.plannedFuture = amounts.map((todayAmount, i) => ({ ...goal, id: `g${i}`, todayAmount }));
    return derive(h.data, a.values, LENS, PINNED);
  };

  it("tests goals due in one year together", () => {
    // Each alone fits in what will be saved by then; together they do not.
    let amount = 1_000_000;
    while (withGoals([amount]).goalShortfalls.length === 0) amount *= 1.25;
    const each = amount / 1.6;
    expect(withGoals([each]).goalShortfalls).toEqual([]);
    const both = withGoals([each, each]).goalShortfalls;
    expect(both).toHaveLength(1);
    expect(both[0]!.shortToday).toBeGreaterThan(0);
    expect(both[0]!.label).toContain("and 1 more");
  });

  it("an unaffordable goal makes the date later the bigger it is, never forgiven", () => {
    expect(withGoals([4e7]).yearsToRegular).toBeGreaterThan(withGoals([2e7]).yearsToRegular);
  });
});
