/**
 * T-377 (QN-2) — "how much must I invest every month to retire at N?"
 *
 * The one solver behind the dashboard gap hero (design SSOT:
 * docs/design/2026-08-27-quick-number-gap-hero/option-c-merged.html). Pure: no store, no DOM.
 *
 * METHOD — binary search on the household REAL monthly contribution driven through the REAL
 * `derive()` kernel (never a parallel closed-form). Every candidate is a full kernel run, so the
 * answer honours step-up (ADR-0004), the accessible-money bridge (#15), horizon-driven SWR, the
 * healthcare reservation, the family/planned-goals layer (#165) and the member lens (#81).
 * Bisection is sound only because `derive()`'s years-to-FIRE is monotone non-increasing in the
 * contribution — that precondition is LOCKED by `kernel-invariants.property.spec.ts` (T-377), not
 * assumed. If that property ever fails, this module must fall back to a monotone scan; shipping a
 * silently-wrong "do this" number is the optimism error the honesty mandate exists to prevent.
 *
 * ADR-0006 RE-STATEMENT OF THAT CONTRACT FOR A MOVING TARGET. The target is no longer a constant:
 * it now grows at the household expense basket while the corpus grows at the nominal return. For
 * the CORPUS-ONLY leg the monotonicity argument is easy: for any fixed year `t`, `corpus_t` is
 * strictly increasing in the contribution `C`, while `target_t` depends only on today's expenses
 * and the basket — it is INDEPENDENT of `C`. So the set of years at which `corpus_t >= target_t`
 * can only grow as `C` grows, and its first element is non-increasing.
 *
 * THAT ARGUMENT IS NOT SUFFICIENT FOR THE HEADLINE, and the difference is worth naming rather than
 * glossed. The headline is
 *     yearsToRegular = max(corpusOnlyYears, bridge.effectiveFireAge − anchorAge)
 * and the BRIDGE leg is contribution-dependent: `derive.ts` scales every holding by
 * `corpusScale = driftedTargetReal / totalCorpus` at the ADEQUACY AGE, and that age moves when `C`
 * moves. So a larger `C` reaches adequacy earlier, at a DIFFERENT scale, over a DIFFERENT bridge
 * window — there is no target-independence argument to lean on, and in principle a larger
 * contribution could land on a worse liquidity profile. The soundness of the bisection therefore
 * rests on the BEHAVIOURAL property test `kernel-invariants.property.spec.ts` (which asserts
 * monotonicity on the HEADLINE `yearsToRegular`, bridge included, across fast-check perturbations
 * of every seed AND a deliberately bridge-CONSTRAINED fixture), not on the argument above. If that
 * property ever goes red the solver must fall back to a monotone scan; the test is not the thing
 * to relax.
 *
 * FRAME. `needReal`/`haveAtTargetReal`/`requiredMonthlyReal` are TODAY's rupees at the TARGET AGE
 * — i.e. the nominal figure at T deflated at general CPI. `needNominal` is the nominal target at T
 * read directly off the same basket growth, never a separate `(1+CPI)^T` multiplication of the
 * real figure (which was the pre-ADR-0006 shape and understated it by `((1+b)/(1+CPI))^T`).
 *
 * HONESTY (rule 31): an unreachable target returns `Infinity` — never a fabricated finite amount —
 * and `paceFireAge` is `null` when the current pace never reaches the number within the horizon.
 * No field is ever NaN.
 */
import { drawFor } from "./withdrawal-tax";
import { epsShareAnnualFor } from "@/lib/eps-pension";
import type { Household } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import { derive, type DeriveLens, type DeriveOverrides } from "@/lib/derive";
import { survivesBadStart, LATEST_QUOTED_AGE } from "@/lib/enough";
import { projectCorpus } from "@/lib/fire-math";
import { toMonthly } from "@/lib/cashflow";
import { expenseRowShare } from "@/lib/member-row-share";
import {
  employerNpsOf,
  netCashSalary,
  pfFromInvestmentRows,
  PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
} from "@/lib/salary-cash";
import type { ContributionSegments } from "@/lib/contribution-schedule";

/** Bisection stops once the bracket is this tight (rupees/month). */
/**
 * gh #207 — the ONE growth clause every surface that prints `requiredMonthlyReal` must carry.
 *
 * Exported from the module that PRODUCES the number so the copy cannot drift from its source. After
 * #207 the solved figure is no longer a flat amount held for the whole horizon: it is the STARTING
 * real contribution of a plan that rises with the household's income
 * (`contribution(t) = required × income(t)/income(0)`). Copy that still says "invest this every
 * month" understates what the later years actually ask for — the exact honesty defect the #207
 * review caught, because the number got fixed and four surfaces kept the old sentence.
 *
 * The rate is deliberately written as the conservative default it is drawn from
 * (`assumptions.salaryGrowthRealPercent`, default 2) rather than interpolated per household: the
 * clause is a disclosure of the SHAPE of the plan, not a second number to reconcile. The drift-lock
 * in `lens-coverage-invariant.spec.ts` asserts this clause renders on every such surface.
 */
export const PRESCRIPTION_GROWTH_CLAUSE = "rising with your income (~2%/yr real)";

/** What "today's investing is enough" rests on when the saving path alone reaches the age. */
export const ENOUGH_AS_SAVING_CLAUSE = "as long as you also invest what your pay rises leave over";

/** The same disclosure as a full sentence, for surfaces with room for one. */
export const PRESCRIPTION_GROWTH_SENTENCE =
  "This is what you start with — it rises with your income (~2%/yr real), so later years ask for more.";

export const REQUIRED_CONTRIBUTION_TOLERANCE = 100;
/** Fraction of the yearly draw behind the base corpus that goes in tax. */
function baseTaxShare(k: ReturnType<typeof derive>): number {
  const { draw, tax } = drawFor(k.retirementAnnualExpensesToday, k.effectiveSWR, k.taxProfile);
  return draw > 0 && Number.isFinite(draw) ? tax / draw : 0;
}

/** Hard iteration cap — bisection over the bracket converges long before this. */
export const REQUIRED_CONTRIBUTION_MAX_ITERATIONS = 60;

export interface RequiredContributionInput {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  /** The age the user wants to retire at (the hero slider). */
  targetAge: number;
  /** QN-5: extra ADR-0004 segments summed onto the savings residual (the roll-the-EMI lever). */
  extraContributionSegments?: ContributionSegments;
  /**
   * ADR-0006 Phase 1d — the calendar year to evaluate dated goals against, threaded straight into
   * every `derive()` run below so the four runs this solver makes cannot disagree about how far
   * away a goal is. Callers supply the wall clock; specs pin it. See `DeriveOverrides.currentYear`.
   */
  currentYear?: number;
  /** Other things being tried in every run of this solve. */
  overrides?: DeriveOverrides;
  /**
   * `false` skips the bisection (the expensive part) and returns `requiredMonthlyReal = Infinity`
   * with `solved: false` — for callers that only need need / have-by-target / gap (the QN-4 chart
   * samples six ages per render; solving each one made every slider release cost ~300 ms for
   * numbers the chart never draws). Default `true`.
   */
  solve?: boolean;
}

/** One year of the hero chart, both figures in today's rupees. */
export interface SavingsPathPoint {
  age: number;
  /** Savings at today's pace. At the target age this is `haveAtTargetReal`. */
  haveReal: number;
}

export interface RequiredContributionResult {
  /** No amount, because the older of a couple would be past the limit at `targetAge`. */
  pastOlderLimit?: boolean;
  /** Rupees/month in today's money needed to reach the number by `targetAge`. Infinity = unreachable. */
  requiredMonthlyReal: number;
  /** What the household (or lensed adult) actually invests today, rupees/month. */
  currentMonthlyReal: number;
  /** needReal minus haveAtTargetReal. Positive = short, negative = surplus. */
  gapReal: number;
  /** The FIRE number for this target age, today's rupees. */
  needReal: number;
  /** Corpus the CURRENT pace reaches by `targetAge`, today's rupees. */
  haveAtTargetReal: number;
  /** FIRE age at today's pace (unchanged by the slider). null = never within the horizon. */
  paceFireAge: number | null;
  /** The same need in `targetAge`-year rupees — shown ONCE beside the real figure. */
  needNominal: number;
  /** Horizon-driven safe withdrawal rate used for this target age. */
  swrUsed: number;
  /** The age the projection actually started from (the LENSED adult's, not the household's). */
  anchorAgeUsed: number;
  /** Whole years from `anchorAgeUsed` to the target — the card must reuse this, never re-derive it. */
  yearsToTarget: number;
  /** False when there is no FIRE target yet (no expenses entered) — the card must make NO claim. */
  hasTarget: boolean;
  /** False when the caller asked not to solve (`solve: false`) — `requiredMonthlyReal` is then not a verdict. */
  solved: boolean;
  /**
   * The date today's saving path gives is already at or before the target, although the solved
   * amount is above today's investing: enough only if what pay rises leave over is invested too.
   */
  enoughAsSaving: boolean;
  /** The amount can be reached by the target age, but no amount within reach lasts a bad start. */
  shortInBadStart: boolean;
  /** The amount is met, yet on today's saving the money would run out: no surplus may be praised. */
  surplusWillNotLast: boolean;
  /**
   * T-378: the three components of `needReal`, taken from the SAME at-target kernel run.
   *
   * The QN-4 explainer narrates need as base + goals layer + medical reservation, and those steps
   * have to keep summing to the headline when the slider moves. Reading the components off the
   * STORED-target `derive()` while `needReal` comes from the AT-target one desynced them the moment
   * the user dragged the age, because all three are built on the horizon-driven SWR (blind
   * verification finding 2). One run, one set of parts.
   */
  needBaseReal: number;
  needPlannedGoalsReal: number;
  /** `needReal` plus the goals paid before then: what progress from today's savings is measured against. */
  progressNeedReal: number;
  needHealthcareReservationReal: number;
  /** The part of it that pays health insurance after the job (F10). */
  needHealthPremiumReal: number;
  /**
   * The expense base the kernel actually capitalises — today's expenses NET of post-tax NPS annuity
   * income (`derive.ts`). Quoting the gross figure over-sums the steps for any household with NPS
   * (blind verification finding 3).
   */
  netAnnualExpensesReal: number;
  /** The part of `netAnnualExpensesReal` that is tax on the withdrawals. */
  withdrawalTaxAnnualReal: number;
  /** Rent that goes on after work stops, netted from the spending above. */
  rentAnnualReal?: number;
  rentCoversSpending?: boolean;
  /**
   * gh #218 round 2 — the INVESTABLE CEILING the solver itself used, ₹/month in today's money:
   * `cash take-home + PF/12 − livingFloor`. Exported because every "can they actually afford
   * this?" comparison MUST use the same basis the prescription was solved against.
   *
   * Why a consumer cannot just use `monthlyTakeHome`: take-home is now CASH (PF removed), while
   * `requiredMonthlyReal` is solved against a ceiling that adds PF back (PF is investment, not
   * spending) and is compared with `currentMonthlyReal`, which is PF-INCLUSIVE. Comparing a
   * PF-inclusive prescription against a PF-exclusive take-home makes an affordable amount read as
   * "more than you take home" for anything in the PF-wide band between them — up to ~₹35k/month
   * on the Sharmas (FinTech review HIGH, round 2). One module owns the basis; consumers read it.
   *
   * It is 0 when there is no feasible headroom (and `requiredMonthlyReal` is then Infinity).
   */
  feasibleMonthlyCeilingReal: number;
  /**
   * PF (less the pension share) and employer NPS already going into savings, ₹/month. It is inside
   * `requiredMonthlyReal` but never reaches the bank, so "left to live on" adds it back.
   */
  monthlyPfSavedReal: number;
  /** Savings year by year from today to the target age. Empty without a target. */
  savingsPath: SavingsPathPoint[];
}

/**
 * The share of today's spending a household is assumed to keep. A prescription that requires
 * cutting spending below this is not a plan — and it is also SELF-CONTRADICTORY, because the
 * FIRE number it is solving against was built on today's spending (FinTech re-review §B: quoting
 * Rs3.11 L/month to a household that spends Rs1.73 L/month asserts both "you'll spend Rs20.8 L/yr
 * forever, hence Rs10.6 Cr" and "spend Rs2.8 L/yr for 17 years"). Beyond this floor the honest
 * answer is Infinity → "Move the age", not a number from a different household's plan.
 */
export const MIN_LIVING_RETENTION = 0.5;

/** Finite-or-fallback guard so no arithmetic edge can put a NaN on screen. */
function safe(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * "You'll have by <age>": today's pace projected in the REAL frame with the SAME inflow and return
 * schedules the kernel just used, so it cannot drift from "when you get there". `atTarget` is the
 * kernel run with the stop at that age.
 */
function projectHaveAtTarget(
  atTarget: ReturnType<typeof derive>,
  from: {
    startCorpus: number;
    inflowReal: ReturnType<typeof derive>["householdContributionSchedule"];
    returns: ReturnType<typeof derive>["expectedReturnSchedule"];
    goalsCounted: boolean;
    inflation: number;
    anchorAge: number;
    yearsToTarget: number;
    swr: number;
  },
) {
  const { startCorpus, inflowReal, returns, inflation, anchorAge, yearsToTarget } = from;
  const inflow: typeof inflowReal =
    typeof inflowReal === "number" && inflowReal <= 0
      ? inflowReal
      : (yearIndex: number) =>
          (typeof inflowReal === "function" ? inflowReal(yearIndex) : inflowReal) *
          Math.pow(1 + inflation, yearIndex);
  // ADR-0006: NOMINAL returns + a CPI-grown inflow, then deflate the endpoint at CPI — the exact
  // path the kernel's own solver walks, not a second, differently-framed projection.
  const wholeYears = Math.max(0, Math.round(yearsToTarget));
  // horizonYears 0 means "today" — projectCorpus would still run a full year of growth if we
  // forced a minimum of 1, inventing returns that have not happened (code-review H1).
  const points =
    wholeYears === 0
      ? []
      : projectCorpus({
          currentCorpus: safe(startCorpus),
          monthlyContribution: inflow,
          expectedReturns: returns,
          inflation: 0, // only the corpus line is read here, never the target/expense lines
          annualExpensesToday: safe(atTarget.annualExpensesToday),
          startAge: anchorAge,
          swr: from.swr,
          horizonYears: wholeYears,
        });
  const atTargetPoint = points.find((pt) => pt.ageYears >= anchorAge + wholeYears) ?? points[points.length - 1];
  // Nominal corpus at T, deflated at general CPI → today's rupees, the frame `needReal` is in.
  const nominal = safe(atTargetPoint?.corpus ?? startCorpus);
  const goalsGoneReal = (years: number): number =>
    from.goalsCounted ? safe(atTarget.goalsPaidNominalAt(years)) / Math.pow(1 + inflation, Math.max(0, years)) : 0;
  const haveReal = Math.max(
    0,
    Math.round(nominal / Math.pow(1 + inflation, wholeYears) - goalsGoneReal(yearsToTarget)),
  );
  return { points, goalsGoneReal, haveReal };
}

/**
 * The household's run with the stop at `stopAge` and what today's pace has saved by then, without
 * solving for an amount. `anchorAge` spares a kernel run when the caller already has it.
 */
export function householdAtStop(input: {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  stopAge: number;
  overrides: DeriveOverrides;
  anchorAge?: number;
}) {
  const { snapshot, assumptions, lens, overrides } = input;
  const anchorAge = safe(input.anchorAge ?? derive(snapshot, assumptions, lens, { ...overrides, plannedOnly: true }).anchorAge, 30);
  const yearsToTarget = Math.max(0, Math.round(input.stopAge) - anchorAge);
  const atStop = derive(snapshot, assumptions, lens, {
    ...overrides,
    targetRetirementAge: anchorAge + yearsToTarget,
    npsExitYears: yearsToTarget,
  });
  const have = projectHaveAtTarget(atStop, {
    startCorpus: atStop.fireWithdrawableCorpus,
    inflowReal: atStop.haveContributionSchedule,
    returns: atStop.expectedReturnSchedule,
    goalsCounted: true,
    inflation: safe(assumptions.inflation, 0.06),
    anchorAge,
    yearsToTarget,
    swr: safe(atStop.effectiveSWR, 0.035),
  }).haveReal;
  return { anchorAge, stopYear: yearsToTarget, atStop, haveReal: have };
}

export function requiredMonthlyContributionFor(
  input: RequiredContributionInput,
): RequiredContributionResult {
  const { snapshot, assumptions, lens } = input;
  const extra = input.extraContributionSegments ?? [];
  // ADR-0006 Phase 1d: `currentYear` rides along with the extra segments so EVERY derive() call in
  // this solver — baseline, at-target, and each bisection probe — evaluates dated goals against the
  // same year. A solver whose probes disagreed with its own baseline about a goal's due date would
  // bisect against a moving target.
  const extraOverride: DeriveOverrides = {
    ...input.overrides,
    ...(extra.length > 0 ? { extraContributionSegments: extra } : {}),
    ...(input.currentYear != null ? { currentYear: input.currentYear } : {}),
  };
  // A non-finite target age can never produce an honest answer — reject it before it can
  // silently fall back to the stored target while the predicate always fails (code-review L6).
  if (!Number.isFinite(input.targetAge)) {
    const k = derive(snapshot, assumptions, lens, extraOverride);
    return {
      requiredMonthlyReal: Number.POSITIVE_INFINITY,
      enoughAsSaving: false,
      shortInBadStart: false,
      surplusWillNotLast: false,
      monthlyPfSavedReal: 0,
      currentMonthlyReal: Math.max(0, Math.round(safe(k.monthlyContribution))),
      gapReal: Number.NaN, // → resolveGapTone "unknown" → the UI makes NO claim
      needReal: 0,
      haveAtTargetReal: 0,
      paceFireAge: null,
      needNominal: 0,
      swrUsed: safe(k.effectiveSWR, 0.035),
      anchorAgeUsed: safe(k.anchorAge, 30),
      yearsToTarget: 0,
      hasTarget: false,
      solved: true,
      needBaseReal: 0,
      needPlannedGoalsReal: 0,
      progressNeedReal: 0,
      needHealthcareReservationReal: 0,
      needHealthPremiumReal: 0,
      netAnnualExpensesReal: 0,
      withdrawalTaxAnnualReal: 0,
      feasibleMonthlyCeilingReal: 0,
      savingsPath: [],
    };
  }
  const targetAge = Math.round(input.targetAge);

  // ---- baseline: today's pace, today's target (the slider must not move these) ----
  const base = derive(snapshot, assumptions, lens, extraOverride);
  // `individualFireByMember` is computed for EVERY adult regardless of the lens, so keying off
  // `viewingMemberId` alone would switch a SOLO household (single parent) onto the individual
  // number — which excludes the dependants' costs. Honour the kernel's own lens gate instead.
  const lensedMemberId = base.applyMemberLens ? lens.viewingMemberId : null;
  const lensedAdult =
    base.individualFireByMember.find((m) => m.memberId === lensedMemberId) ?? null;

  const currentMonthlyReal = lensedAdult
    ? Math.round(lensedAdult.attributableAnnualCorpusSavings / 12)
    : base.monthlyContribution;

  // paceFireAge is resolved BELOW from the at-target kernel run, so the "at today's pace you'd
  // get there at N" annotation sits on the SAME SWR/need curve as the prescription beside it.
  // Reading it from `base` (the STORED target's SWR) produced a card that could say both
  // "your current amount is enough for 55" and "at today's pace: 56" (FinTech MEDIUM-HIGH-5).

  // ---- the plan AS IF retirement were at `targetAge` (moves SWR, glide, bridge window) ----
  // NPS is taken at the slider age, so its exit rule and balance are those of that age.
  const npsExitYears = Math.max(0, targetAge - (lensedAdult ?? base).anchorAge);
  const atTarget = derive(snapshot, assumptions, lens, {
    ...extraOverride,
    targetRetirementAge: targetAge,
    npsExitYears,
  });
  const atTargetAdult =
    atTarget.individualFireByMember.find((m) => m.memberId === lensedMemberId) ?? null;

  const paceOf = (k: typeof atTarget) => {
    const adult = k.individualFireByMember.find((m) => m.memberId === lensedMemberId);
    if (!adult) return k.householdFireAge;
    return Number.isFinite(adult.individualFireAge) ? adult.individualFireAge : null;
  };
  // "Today's pace" stops whenever the money is enough, so NPS is taken then, not at the slider
  // age. The two runs differ when NPS is held (its exit) or when the date reached is on the other
  // side of 60 from the target (ADR-0009), and must not contradict each other: if stopping at the
  // target works, the pace age is never later than it. The kernel decides whether they differ.
  const paceAtTarget = paceOf(atTarget);
  const paceOwnExit = paceOf(
    derive(snapshot, assumptions, lens, { ...extraOverride, targetRetirementAge: targetAge }),
  );
  // A plan whose date falls after its planned age already has one date, the headline's. Reading it
  // from the looked-at age instead let the slider move it: the rate and health money follow that age.
  const latePace = !lensedAdult && base.latePlan ? base.householdFireAge : null;
  // Money is shared, so a partner's view is held to the household's run too: its saving is the
  // household's, moved by what the partner would add.
  const runLens = lensedMemberId ? { ...lens, viewingMemberId: null } : lens;
  const householdSaving = lensedMemberId ? derive(snapshot, assumptions, runLens, extraOverride).monthlyContribution : 0;
  // The run counts ages as the first earner's, and a partner's view names the partner's own.
  const ageGap = lensedAdult ? base.anchorAge - lensedAdult.anchorAge : 0;
  const lasts = (stopAge: number, monthly: number | null): boolean =>
    !!input.overrides?.amountOnly ||
    survivesBadStart({
      snapshot,
      assumptions,
      lens: runLens,
      stopAge: stopAge + ageGap,
      currentYear: input.currentYear ?? base.planYear,
      overrides:
        monthly === null
          ? extraOverride
          : {
              ...extraOverride,
              monthlyContributionReal: lensedMemberId
                ? Math.max(0, householdSaving + monthly - currentMonthlyReal)
                : monthly,
            },
    });
  // The runs above test the amount only; no age is named for today's pace unless the money also
  // lasts a bad start from it.
  const amountPace =
    paceAtTarget != null && paceAtTarget <= targetAge
      ? Math.min(latePace ?? paceOwnExit ?? paceAtTarget, targetAge)
      : latePace ?? (paceOwnExit != null && paceOwnExit > targetAge ? paceOwnExit : paceAtTarget);
  const shortAtPace = amountPace != null && !lasts(amountPace, null);
  const moneyDate = base.householdFireAge == null ? null : base.householdFireAge - ageGap;
  const paceFireAgeRaw = !shortAtPace
    ? amountPace
    : // A household date above the quoted ages was never run, whatever age it reads as here.
      moneyDate != null &&
        base.householdFireAge! + (lensedMemberId ? base.olderAgeShift : base.quotedAgeShift) <= LATEST_QUOTED_AGE &&
        moneyDate > amountPace!
      ? moneyDate
      : null;

  const needRealToday = atTargetAdult ? atTargetAdult.individualFireNumber : atTarget.fireNumber;
  const swrUsed = safe(atTarget.effectiveSWR, 0.035);
  // The lensed adult's OWN age — `derive().anchorAge` is deliberately the primary earner's
  // (the #23 household-invariance guardrail), so using it under a lens would project an older
  // spouse for too many years and OVER-state their corpus (FinTech HIGH-2 / code-review H2).
  const anchorAge = safe(atTargetAdult ? atTargetAdult.anchorAge : atTarget.anchorAge, 30);
  const yearsToTarget = Math.max(0, targetAge - anchorAge);
  const inflation = safe(assumptions.inflation, 0.06);
  // ADR-0006. The FIRE number the household must actually hit AT the target age is today's number
  // re-priced along the kernel's COMPONENT TARGET SCHEDULE for `yearsToTarget` years — NOT grown at
  // one rate. The target is a sum of legs that move differently:
  //
  //   target(T) = (base + contingency)·(1+b)^T          the perpetual ongoing spend, at the basket
  //             + reservation·(1+healthcareInflation)^T  the medical-shock buffer, at medical inflation
  //             + Σ goal_i·(1+rate_i)^min(T, due_i)      each dated lump, at ITS bucket, capped on its due year
  //
  // and the two figures the hero prints are that one schedule read in two frames:
  //   needReal    = regularTargetComponentsRealAt(T).total   (today's rupees — already CPI-deflated)
  //   needNominal = needReal × (1+CPI)^T                     (target-year rupees)
  //
  // Before ADR-0006 the real figure was the UNDRIFTED needToday and the nominal one was
  // `needToday × (1+CPI)^T`, so both were short — an optimistic prescription (gh #167). Phase 1b
  // then grew the whole target at a single scalar `(1+g)^T` where `g = realTargetDriftRate`; Phase
  // 1c retired that, because a scalar OVER-states the need for any household whose goals fall due
  // inside the horizon (their legs stop rising and the scalar does not), and because the three
  // narrated components would stop summing to the headline the moment one goal's due year landed
  // inside T. `realTargetDriftRate` survives only as the fallback below, for the degenerate case
  // where the kernel could not produce a component total at all.
  const atTargetComponents = atTarget.regularTargetComponentsRealAt(yearsToTarget);
  const componentDriftFactor =
    atTarget.fireNumber > 0 && Number.isFinite(atTargetComponents.total)
      ? atTargetComponents.total / atTarget.fireNumber
      : Math.pow(1 + safe(atTarget.realTargetDriftRate, 0), yearsToTarget);
  const cpiInflator = Math.pow(1 + inflation, yearsToTarget);
  // Household scope: `needRealToday` IS `atTarget.fireNumber`, so this is exactly the component
  // total. Member lens: the individual number carries the same household drift it always has.
  const needReal = needRealToday * componentDriftFactor;

  // "You'll have by <target>" — the CURRENT pace projected in the REAL frame with the SAME
  // inflow schedule + real return schedule the kernel just used (no re-built parallel math).
  // Under a member lens the individual path has no projection of its own, so the adult's
  // attributable corpus is grown with their own scalar contribution through the same primitive.
  const { points, goalsGoneReal, haveReal: haveAtTargetReal } = projectHaveAtTarget(atTarget, {
    // Under a member lens the individual path has no projection of its own, so the adult's
    // attributable corpus is grown with their own scalar contribution through the same primitive.
    startCorpus: atTargetAdult ? atTargetAdult.usableCorpus : atTarget.fireWithdrawableCorpus,
    inflowReal: atTargetAdult
      ? (y: number) => Math.max(0, currentMonthlyReal - atTargetAdult.npsLockedMonthlyAt(y))
      : atTarget.haveContributionSchedule,
    // Growing a debt-heavy spouse's corpus at the household blend over-states it (up to ~1.7x
    // across 25 years) — FinTech HIGH-1 / code-review M1.
    returns: atTargetAdult ? atTargetAdult.returnSchedule : atTarget.expectedReturnSchedule,
    // ADR-0010: goals paid on the way are gone. A member lens has no household goals in it.
    goalsCounted: !lensedMemberId,
    inflation,
    anchorAge,
    yearsToTarget,
    swr: swrUsed,
  });

  // ---- the hero chart: the same projection as "what you'll have", year by year up to the target ----
  // Stops at the target on purpose: other ages have their own need, NPS exit and tax rules.
  const savingsPath: SavingsPathPoint[] =
    needReal > 0
      ? points.map((pt, t) => ({
          age: anchorAge + t,
          haveReal: Math.max(0, Math.round(safe(pt.corpus) / Math.pow(1 + inflation, t) - goalsGoneReal(t))),
        }))
      : [];

  // ---- binary search on the real monthly contribution ----
  // A couple's date is quoted only while the older one is at most 70, so nor is an amount.
  // In a partner's view the ages are the partner's; `ageGap` turns them into the first earner's.
  const apart = base.olderAgeShift > 0 || base.quotedAgeShift < 0;
  const olderPast = (age: number) => apart && age + ageGap + base.olderAgeShift > LATEST_QUOTED_AGE;
  const pastOlderLimit = olderPast(targetAge);
  const reaches = (monthly: number | null): boolean => {
    if (pastOlderLimit) return false;
    const k = derive(snapshot, assumptions, lens, {
      ...extraOverride,
      ...(monthly === null ? {} : { monthlyContributionReal: monthly }),
      targetRetirementAge: targetAge,
      npsExitYears,
    });
    if (lensedMemberId) {
      const m = k.individualFireByMember.find((x) => x.memberId === lensedMemberId);
      return m != null && Number.isFinite(m.individualFireAge) && m.individualFireAge <= targetAge;
    }
    return k.householdFireAge != null && k.householdFireAge <= targetAge;
  };

  // ---- the FEASIBLE ceiling (rule 31) ----
  // Take-home alone is an asymptote, not a bound: investing 100% of it means spending zero.
  // The real ceiling is take-home MINUS a living floor, and the floor is the larger of
  //   (a) contractually committed outflows — the auto-flowed EMI + insurance premium, which a
  //       solver has no business assuming away (prescribing a loan default), and
  //   (b) half of today's spending — a 50% permanent cut is already the outer edge of what a
  //       salaried accumulator will actually do.
  // Scope matters: under a member lens this must be THAT adult's take-home and THAT adult's
  // expenses, never the couple's — the household figure would let the card quote one spouse
  // more than twice their own income (FinTech re-review §D).
  // gh #218 — `base.monthlyTakeHome` is now NET of both PF legs and professional tax, but PF is
  // still money the household is CONTRIBUTING (it lands in the corpus via the auto-flowed EPF
  // row), so a ceiling on "how much can you invest" must add it back. The net effect on the
  // ceiling is exactly minus professional tax (≈₹208/earner/month) versus the old figure — the
  // one term that is a genuine outflow and was previously counted as investable.
  const scopeMember = atTargetAdult
    ? snapshot.members.find((m) => m.id === atTargetAdult.memberId) ?? null
    : null;
  const ceilingPf = pfFromInvestmentRows(snapshot, atTargetAdult ? atTargetAdult.memberId : null);
  const monthlyTakeHome = atTargetAdult
    ? netCashSalary({
        annualCTC: atTargetAdult.attributableAnnualIncome,
        annualPf: ceilingPf,
        annualEmployerNps: employerNpsOf(scopeMember ? [scopeMember] : []),
        annualTax: atTargetAdult.attributableAnnualTax,
        professionalTax: scopeMember?.salary?.annualCTC ? PROFESSIONAL_TAX_ANNUAL_PER_EARNER : 0,
      }).monthly
    : safe(base.monthlyTakeHome);
  const monthlyExpenses = atTargetAdult
    ? Math.max(0, atTargetAdult.attributableAnnualExpenses / 12)
    : Math.max(0, safe(atTarget.annualExpensesToday) / 12);
  // Contractual outflows already inside the expense base (auto-flowed by the household store).
  // #232: the member's share of each committed row is the SAME share their attributable expenses
  // carry (own 100%, shared complementary, the other adult's 0) — never one split on every row.
  const scopeShare = (r: (typeof snapshot.expenses.recurring)[number]): number =>
    atTargetAdult
      ? expenseRowShare(snapshot, atTargetAdult.memberId, assumptions.householdSplitPercent ?? 50, r)
      : 1;
  const committedMonthly = snapshot.expenses.recurring
    .filter((r) => r.source === "auto-loan" || r.source === "auto-insurance")
    .reduce((sum, r) => sum + toMonthly({ amount: r.amount, period: r.frequency }) * scopeShare(r), 0);
  const livingFloor = Math.max(committedMonthly, MIN_LIVING_RETENTION * monthlyExpenses);
  // The PF already committed is investable headroom by definition (it IS an investment), so it
  // is added back on top of the cash figure before the living floor is taken off.
  // The EPS share of that PF buys a pension, so it is not headroom for the corpus (gh #244).
  const scopeEps = snapshot.members
    .filter((m) => !atTargetAdult || m.id === atTargetAdult.memberId)
    .reduce((sum, m) => sum + epsShareAnnualFor(m), 0);
  // The employer's NPS payment is saved the same way: out of take-home, but still headroom.
  const ceilingNps = employerNpsOf(
    snapshot.members.filter((m) => !atTargetAdult || m.id === atTargetAdult.memberId),
  );
  const monthlyPfSavedReal = Math.round((ceilingPf - Math.min(ceilingPf, scopeEps) + ceilingNps) / 12);
  const hi = Math.max(0, monthlyTakeHome + monthlyPfSavedReal - livingFloor);

  let requiredMonthlyReal: number;
  const solve = input.solve !== false;
  if (!solve) {
    requiredMonthlyReal = Number.POSITIVE_INFINITY; // not solved — see `solved`
  } else if (hi <= 0) {
    // No feasible headroom (no income, or every rupee of take-home is already committed) —
    // there is no honest monthly amount to quote (FinTech re-review §A finding 4, MEDIUM).
    requiredMonthlyReal = Number.POSITIVE_INFINITY;
  } else if (reaches(0)) {
    // Already there without investing another rupee (a genuine surplus case).
    requiredMonthlyReal = 0;
  } else if (!reaches(hi)) {
    // Beyond any realistic monthly amount — the UI says "move the age", never a fake number.
    requiredMonthlyReal = Number.POSITIVE_INFINITY;
  } else {
    let lo = 0;
    let up = hi;
    for (
      let i = 0;
      i < REQUIRED_CONTRIBUTION_MAX_ITERATIONS && up - lo > REQUIRED_CONTRIBUTION_TOLERANCE;
      i++
    ) {
      const mid = (lo + up) / 2;
      if (reaches(mid)) up = mid;
      else lo = mid;
    }
    // Return the REACHING end of the bracket — rounding down would advertise an amount that
    // does not actually get the user there.
    // Anything inside the tolerance band is noise, not a plan ("invest Rs87/month" as the
    // headline action is absurd) — treat it as already-there (code-review L4).
    requiredMonthlyReal = up <= REQUIRED_CONTRIBUTION_TOLERANCE ? 0 : Math.ceil(up);
  }

  // The money must also last after a bad start from that age. Runs are dear, so the amount is
  // found first and the run tried on it; only where it fails is a larger one looked for.
  let shortInBadStart = false;
  if (solve && Number.isFinite(requiredMonthlyReal) && !lasts(targetAge, requiredMonthlyReal)) {
    if (!lasts(targetAge, hi)) {
      shortInBadStart = true;
      requiredMonthlyReal = Number.POSITIVE_INFINITY;
    } else {
      let lo = requiredMonthlyReal;
      let up = hi;
      while (up - lo > REQUIRED_CONTRIBUTION_TOLERANCE) {
        const mid = (lo + up) / 2;
        if (lasts(targetAge, mid)) up = mid;
        else lo = mid;
      }
      requiredMonthlyReal = Math.ceil(up);
    }
  }

  // A tried amount replaces today's whole saving path, pay rises and all, so it can be more than
  // today's investing at an age the date itself already reaches. The surfaces say that instead.
  // Someone spending more than reaches the bank is not told to keep saving as they do.
  const enoughAsSaving =
    solve &&
    !(base.monthlyShortfall > 0) &&
    requiredMonthlyReal > Math.max(0, Math.round(safe(currentMonthlyReal))) &&
    reaches(null) &&
    lasts(targetAge, null);

  // The hero renders needReal and needNominal in ONE sentence, so the nominal figure is grown
  // from the ROUNDED real figure — otherwise the two numbers a user can check against each
  // other differ by a rupee for no reason.
  const needRealRounded = Math.max(0, Math.round(safe(needReal)));
  // The higher figure can come from the amount test, so the run on today's saving is asked.
  const surplusWillNotLast =
    solve &&
    Math.round(needReal) <= Math.round(haveAtTargetReal) &&
    (shortInBadStart ||
      (requiredMonthlyReal > Math.max(0, Math.round(safe(currentMonthlyReal))) && !enoughAsSaving && !lasts(targetAge, null)));
  return {
    requiredMonthlyReal,
    pastOlderLimit,
    shortInBadStart,
    surplusWillNotLast,
    enoughAsSaving,
    currentMonthlyReal: Math.max(0, Math.round(safe(currentMonthlyReal))),
    monthlyPfSavedReal,
    gapReal: needRealRounded - haveAtTargetReal,
    needReal: needRealRounded,
    haveAtTargetReal,
    paceFireAge:
      paceFireAgeRaw != null && Number.isFinite(paceFireAgeRaw) && !(lensedMemberId && olderPast(paceFireAgeRaw))
        ? paceFireAgeRaw
        : null,
    // The SAME component total, quoted in target-year rupees: `needReal × (1+CPI)^T`. It is not
    // `needToday × (1+b)^T` — that single-rate form was retired in Phase 1c because the basket is
    // only the perpetual leg's rate (see the derivation above). Grown from the ROUNDED real figure
    // so the two numbers the hero prints side by side reconcile exactly for a user who checks them.
    needNominal: Math.max(0, Math.round(safe(needRealRounded * cpiInflator, needRealRounded))),
    swrUsed,
    anchorAgeUsed: anchorAge,
    yearsToTarget: Math.max(0, Math.round(yearsToTarget)),
    hasTarget: needRealRounded > 0,
    solved: solve,
    // ADR-0006: the three narrated components are at the SAME target age as `needReal`, so they
    // carry the SAME real drift — otherwise base + goals + reservation would stop summing to the
    // headline the moment the slider moved (the desync T-378 fixed, re-opened by the drift).
    // ADR-0006 Phase 1c: each component carries its OWN drift, read straight off the kernel's
    // component schedule at the target horizon — the base and contingency at the household
    // basket, the reservation at medical inflation, each dated goal capped at its due year.
    // They sum to `needReal` by construction for the household scope.
    needBaseReal: Math.max(0, Math.round(safe(atTargetComponents.base))),
    needPlannedGoalsReal: Math.max(0, Math.round(safe(atTargetComponents.plannedGoals))),
    // Progress is measured against the need and the goals paid on the way: today's savings are for both.
    progressNeedReal: Math.max(0, Math.round(needReal + (lensedMemberId ? 0 : safe(atTarget.goalsDueBeforeReal(yearsToTarget))))),
    needHealthPremiumReal: Math.max(0, Math.round(safe(atTargetComponents.healthPremium))),
    needHealthcareReservationReal: Math.max(
      0,
      Math.round(safe(atTargetComponents.healthcareReservation)),
    ),
    rentAnnualReal: atTarget.taxProfile.rentNetAnnual ?? 0,
    rentCoversSpending:
      (atTarget.taxProfile.rentNetAnnual ?? 0) > 0 &&
      (atTarget.taxProfile.rentNetAnnual ?? 0) + atTarget.taxProfile.pensionAnnual >=
        atTarget.retirementAnnualExpensesToday,
    // The draw the base corpus pays for: spending after pension, PLUS the tax on drawing it.
    netAnnualExpensesReal: Math.max(
      0,
      Math.round(safe(atTargetComponents.base * safe(atTarget.effectiveSWR, 0.035))),
    ),
    // The tax share of that draw, at the same date. The base grows with the spending basket, so the
    // share worked out in today's rupees is applied to it (ADR-0009).
    withdrawalTaxAnnualReal: Math.max(
      0,
      Math.round(
        safe(
          atTargetComponents.base *
            safe(atTarget.effectiveSWR, 0.035) *
            baseTaxShare(atTarget),
        ),
      ),
    ),
    // gh #218 round 2 — the very `hi` the bisection used, so a consumer's affordability check and
    // the prescription share one basis (see the interface doc).
    feasibleMonthlyCeilingReal: Math.max(0, Math.round(safe(hi))),
    savingsPath,
  };
}
