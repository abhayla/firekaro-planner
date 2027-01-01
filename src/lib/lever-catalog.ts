/**
 * Lever catalog (objective 2, gh-issue #48) — builds the concrete acceleration LEVERS the
 * `lever-impact` engine ranks. Implements the agreed comparability policy (PROJECT-LOG /
 * issue #48): **realistic max-effort per lever**, each carrying a transparent BOUND note, so a
 * lever's rank reflects its biggest *achievable* win for THIS household — not an arbitrary increment.
 * A lever with no headroom (no surplus, already at the equity ceiling, nothing to trim) is OMITTED
 * (shown locked by the UI), never emitted with a fake impact.
 *
 * This is the first, cleanly-modelable slice — the three levers that perturb the FIRE baseline
 * directly. The INDIA-SPECIFIC tax/financial levers (old↔new regime arbitrage, 80CCD(1B) top-up,
 * employer-NPS ask, prepay-loan-vs-invest) need a tax/interest recomputation to turn "₹ freed" into
 * an extra investable contribution; they are the next increment and attach as more entries here once
 * their modelling is validated. Keep this module pure (`.claude/rules/calculation-modules.md`).
 */
import { LTCG_LISTED_RATE } from "@/lib/esop-tax";
import { corpusFor, type WithdrawalTaxProfile } from "./withdrawal-tax";
import type { FireBaseline, Lever } from "./lever-impact";
import { formatINRCompact } from "@/lib/formatters";
import { LIMIT_80CCD_1B } from "./tax-deductions";
import type { Expenses, Household } from "@/types/household";
import { SALARY_GROWTH_REAL_PERCENT_MAX, type Assumptions } from "@/types/assumptions";
import { toMonthly } from "./cashflow";
import type { ContributionSegments } from "./contribution-schedule";
import type { DeriveLens } from "./derive";
import { requiredMonthlyContributionFor, REQUIRED_CONTRIBUTION_TOLERANCE } from "./required-contribution";
import { returnBucketKey } from "./investment-traits";

/** Health and education cess on the tax. */
const CESS = 0.04;

/** Household-resolved inputs needed to bound each lever to a realistic max effort. */
export interface AccelerationContext {
  baseline: FireBaseline;
  /** Current monthly expenses (real ₹/mo) — basis for the expense-trim lever. */
  monthlyExpenses: number;
  /** Realistic achievable expense trim as a fraction (e.g. 0.10 = a 10% cut). Transparent + adjustable. */
  realisticExpenseTrimPct: number;
  /** Effective SWR used for the FIRE number — translates a recurring expense cut into a target-corpus reduction. */
  swr: number;
  /** `derive().taxProfile`. Given it, a spending cut also saves the tax on the money not drawn. */
  taxProfile?: WithdrawalTaxProfile;
  /** Current equity allocation % (0..100). */
  currentEquityPct: number;
  /** The household's realistic equity ceiling (0..100). At/above ⇒ the risk-notch lever is locked. */
  maxEquityPct: number;
  /** Expected NOMINAL-return delta per +1 percentage-point of equity (the equity−debt nominal-return spread ÷ 100; ADR-0006). */
  nominalReturnPerEquityPoint: number;
  /** ₹/yr already claimed under the ₹50k 80CCD(1B) NPS sub-limit. Headroom = cap − this. */
  currentNps80ccd1bUsed: number;
  /** Household top marginal tax rate (0..1, incl. cess in the real wiring) — the rate the 80CCD headroom saves. */
  marginalTaxRate: number;
  /**
   * The household's effective tax regime (`derive()`'s auto-optimized `householdTaxRecommendation.recommended`).
   * 80CCD(1B) is an OLD-regime-only Chapter VI-A deduction — under the NEW regime it saves ₹0, so the
   * lever MUST be locked for new-regime filers (the persona majority post-Budget-2025) to avoid showing
   * a phantom "years sooner" for a tax benefit they legally cannot claim (FinTech HIGH, 2026-06-06; rule 31).
   */
  regime: "OLD" | "NEW";
}

/** One realistic re-allocation step = +10pp equity. Exported so the band wiring can compute the
 *  perturbed portfolio volatility for the SAME notch the lever applies (single source of the notch). */
export const EQUITY_NOTCH_POINTS = 10;

/**
 * The save-more sensitivity is a USER-PARAMETERISED lever, not a fixed-bound catalog entry — its
 * magnitude is set live in the UI ("invest ₹X more/month"), so it is exported as a pure factory the
 * card calls on demand. It adds `extraMonthly` to monthly savings; the target is unchanged. This is
 * the GENUINE "save more" path that replaces the moot invest-surplus lever (D-2026-06-06-11): the
 * existing surplus is already invested by derive(), so only money the user does not yet invest counts.
 * Callers MUST omit it for `extraMonthly <= 0` (a non-positive amount is a no-op, not an accelerator).
 */
export function makeSaveMoreLever(extraMonthly: number): Lever {
  return {
    key: "save-more",
    label: `Invest ${formatINRCompact(extraMonthly)} more/month`,
    note: `Invest ${formatINRCompact(extraMonthly)} more every month`,
    apply: (b) => ({ ...b, monthlySavings: b.monthlySavings + extraMonthly }),
  };
}

/**
 * Build the realistic-max-effort acceleration levers that have headroom for this household.
 * Order is incidental — the engine ranks by years saved.
 */
export function buildAccelerationLevers(ctx: AccelerationContext): Lever[] {
  const levers: Lever[] = [];

  // NOTE: there is deliberately NO "invest your surplus" lever — `derive()` already computes
  // `annualSavings = income − tax − expenses` AS the monthly contribution, so the surplus is
  // already invested; an invest-surplus lever would double-count (D-2026-06-06-11). The genuine
  // "save more" path is a user-set sensitivity in the UI, not a fixed-bound catalog lever.

  // 1) Trim a realistic slice of recurring expenses — lowers the FIRE target (via SWR) AND adds the
  //    saved amount to monthly savings; both pull FIRE earlier.
  if (ctx.monthlyExpenses > 0 && ctx.realisticExpenseTrimPct > 0 && ctx.swr > 0) {
    const monthlyCut = Math.round(ctx.realisticExpenseTrimPct * ctx.monthlyExpenses);
    const annual = ctx.monthlyExpenses * 12;
    const freedTarget = ctx.taxProfile
      ? corpusFor(annual, ctx.swr, ctx.taxProfile) - corpusFor(annual - monthlyCut * 12, ctx.swr, ctx.taxProfile)
      : (monthlyCut * 12) / ctx.swr;
    const pct = Math.round(ctx.realisticExpenseTrimPct * 100);
    levers.push({
      key: "trim-expenses",
      label: `Trim spending ${pct}%`,
      note: `Cut ${formatINRCompact(monthlyCut)}/mo (${pct}% of spending) — lowers your target and adds to savings`,
      apply: (b) => ({
        ...b,
        // Clamp ≥ 0 — a large cut against a tiny target must never produce a negative FIRE number
        // (which the engine would read as "already FIRE"). Not realistic for the accumulator, but
        // defensively correct (FinTech review).
        targetCorpus: Math.max(0, b.targetCorpus - freedTarget),
        monthlySavings: b.monthlySavings + monthlyCut,
      }),
    });
  }

  // 2) Shift one realistic risk notch toward equity (bounded by the household's ceiling).
  // Whole points only: the share comes in unrounded, and a fraction of a point is no move at all.
  const equityNow = Math.round(ctx.currentEquityPct);
  const equityNotch = Math.min(EQUITY_NOTCH_POINTS, ctx.maxEquityPct - equityNow);
  if (equityNotch > 0) {
    const returnDelta = equityNotch * ctx.nominalReturnPerEquityPoint;
    levers.push({
      key: "risk-notch",
      label: "Shift one risk notch to equity",
      // HONESTY CAVEAT (FinTech review, 2026-06-06): the engine measures impact on a DETERMINISTIC
      // years-to-FIRE delta, so a return-raising lever would otherwise read as a free lunch next to
      // the risk-neutral surplus/trim levers. The years-saved here is the EXPECTED case only; the
      // added volatility/sequence risk (a wider range of FIRE dates, worse left tail) is real and is
      // disclosed in the note until per-lever confidence bands land (gh-48 follow-on).
      note: `Raise equity ${equityNow}% → ${equityNow + equityNotch}% (+${(returnDelta * 100).toFixed(1)}% expected return) — adds market risk: a wider range of outcomes, not a guaranteed gain`,
      apply: (b) => ({ ...b, expectedReturn: b.expectedReturn + returnDelta }),
    });
  }

  // 3) Fill the 80CCD(1B) NPS headroom — a near-deterministic cashflow lever. HONEST MODEL
  //    (D-2026-06-06-11): the ₹50k sub-limit contribution itself comes from the surplus that
  //    derive() ALREADY invests, so adding it to savings would double-count. The genuinely NEW
  //    investable cashflow is only the marginal TAX SAVED on filling the headroom, redirected to
  //    investing. (Conservative assumption: the ₹50k is funded FROM the already-invested surplus —
  //    if instead funded from consumption the full ₹50k would be new money, so this UNDER-states,
  //    the honest direction for the accumulator.) `marginalTaxRate` is the single top-slab rate incl.
  //    cess (a single-slab approximation — the accumulator's marginal ₹50k sits within one slab).
  //    Locked (omitted) when: no headroom, no tax to save, OR the household files the NEW regime
  //    (80CCD(1B) is OLD-regime-only → ₹0 saving under new; FinTech HIGH 2026-06-06, rule 31).
  const npsHeadroom = Math.max(0, LIMIT_80CCD_1B - ctx.currentNps80ccd1bUsed);
  if (ctx.regime === "OLD" && npsHeadroom > 0 && ctx.marginalTaxRate > 0) {
    const annualTaxSaved = Math.round(npsHeadroom * ctx.marginalTaxRate);
    // Round the MONTHLY contribution to whole rupees (integer-money rule, `calculation-modules.md`),
    // matching the trim lever's monthly rounding — avoids a fractional-rupee monthlySavings.
    const monthlyTaxSaved = Math.round(annualTaxSaved / 12);
    levers.push({
      key: "nps-80ccd1b",
      label: "Fill your 80CCD(1B) NPS headroom",
      note: `Invest ${formatINRCompact(npsHeadroom)}/yr in NPS under 80CCD(1B) → save ${formatINRCompact(annualTaxSaved)}/yr tax, redirected to investing`,
      // ADR-0006 Phase 1b: the tax saving is a FLAT extra inflow, not part of the savings
      // residual — a fixed statutory headroom times a slab rate does not grow with the
      // household's real wage curve. Adding it to `monthlySavings` handed it the 2% real
      // step-up and compounded a constant into a rising series, over-stating the lever.
      apply: (b) => ({
        ...b,
        flatExtraMonthlySavings: (b.flatExtraMonthlySavings ?? 0) + monthlyTaxSaved,
      }),
    });
  }

  return levers;
}

// ============================================================================================
// QN-5 (T-379) — the "How to get there — pick your moves" PLAN levers.
//
// These are NOT FireBaseline perturbations like the ranked levers above: each is a pure
// transform of the SOLVER's inputs (household snapshot + assumptions + target age + extra
// contribution segments), and its effect is measured by re-solving through the ONE solver
// `requiredMonthlyContributionFor` (which itself runs `derive()`). The effect metric everywhere
// is "less to find" = Δ(required monthly − current monthly). Stacking = apply every switched-on
// lever to the inputs, then re-solve ONCE — never a sum of individual effects (spec §6).
//
// Nothing here is assumed by default: a lever that does not apply to this household is
// AVAILABLE=false with a plain-words reason, never silently dropped and never faked.
// ============================================================================================

/** Everything the solver is given. A plan lever maps one of these to another (pure). */
export interface PlanInputs {
  snapshot: Household;
  assumptions: Assumptions;
  targetAge: number;
  /** ADR-0004 segments summed onto the household savings residual (derive-overrides.ts). */
  extraSegments: ContributionSegments;
}

export interface PlanLeverContext {
  /** Age the projection starts from (the lensed adult's / primary earner's — `derive().anchorAge`). */
  anchorAge: number;
  /** `ui.quick.directPlans` — true ONLY when the user said their mutual funds are direct plans. */
  directPlans: boolean | null | undefined;
  /** True under "Viewing as <member>": household-level moves cannot be read off the individual number. */
  memberLens: boolean;
  /** The wall-clock year, for the loan's years-left. */
  currentYear: number;
}

export type PlanLeverKey =
  | "step-up-10"
  | "delay-3"
  | "trim-expenses"
  | "direct-plans"
  | "no-prepay-roll-emi"
  | "raise-income"
  | "side-income";

export interface PlanLever {
  key: PlanLeverKey;
  label: string;
  /** One line, plain words — what the move IS, in the user's own numbers. */
  note: string;
  available: boolean;
  /** Shown greyed-out in place of the effect when `available` is false. */
  unavailableReason?: string;
  /** Pure: returns NEW inputs, never mutates. Identity when unavailable. */
  apply: (p: PlanInputs) => PlanInputs;
}

/** The spec's fixed magnitudes — one place, so the copy and the math cannot drift. */
export const PLAN_STEP_UP_PERCENT = 10;
export const PLAN_DELAY_YEARS = 3;
export const PLAN_TRIM_FRACTION = 0.1;

// ---- Income-side levers (gh #185 step 7) --------------------------------------------------
// The two INCOME-side moves the kernel can now evaluate now that ADR-0007's per-earner income
// path is live (`income-path.ts`, `derive.ts`): raising the CONSERVATIVE real growth rate that
// feeds the headline itself, and adding a start-dated side-income stream. Both go through the
// SAME `planToFind` re-solve as every other plan lever — no parallel math.

/** Real growth uplift applied on top of the household's conservative default (percentage points). */
export const PLAN_RAISE_INCOME_UPLIFT_PP = 2;
// `SALARY_GROWTH_REAL_PERCENT_MAX` is imported from `@/types/assumptions` (the schema's own
// `.max()` bound) — the lever must never ask the solver to resolve a value the store itself would
// reject. Was duplicated here as a magic `10`; gh #185 step 7 review.
/** Real, today's-₹ monthly amount the side-income lever adds. */
export const PLAN_SIDE_INCOME_MONTHLY = 5000;
/** Side income never starts before this age, regardless of how young the earner is today. */
export const PLAN_SIDE_INCOME_MIN_START_AGE = 25;
/** …and never sooner than this many years from today, so it always reads as a genuine plan, not
 *  an instant "and you already have it" for someone already past 25. */
export const PLAN_SIDE_INCOME_YEARS_FROM_NOW = 3;

/**
 * The ONE trimmable monthly spend base — shared by BOTH "Trim spending 10%" levers (the ranked
 * accelerator via `AccelerationContext.monthlyExpenses` and the QN-5 plan lever), so the two rows
 * can never quote different rupees for the same label. It is the discretionary spend only: the
 * `avgMonthly` lump + the MANUAL recurring lines (converted to monthly). The auto-flowed EMI and
 * insurance-premium lines are deliberately EXCLUDED — a solver has no business assuming a loan
 * default or a lapsed policy (honesty, rule 31).
 */
export function trimmableMonthlyExpenses(expenses: Expenses): number {
  return (
    expenses.avgMonthly +
    expenses.recurring
      .filter((r) => r.source === "manual")
      .reduce((sum, r) => sum + toMonthly({ amount: r.amount, period: r.frequency }), 0)
  );
}
/** Direct vs regular mutual-fund TER gap, as a return uplift on the MF-bearing buckets. */
export const PLAN_DIRECT_PLAN_UPLIFT = 0.008;

/** Copies only the branch a lever touches (the rest is shared, read-only). */
function withAssumptions(p: PlanInputs, patch: Partial<Assumptions>): PlanInputs {
  return { ...p, assumptions: { ...p.assumptions, ...patch } };
}

export function buildPlanLevers(
  snapshot: Household,
  assumptions: Assumptions,
  ctx: PlanLeverContext,
): PlanLever[] {
  const identity = (p: PlanInputs) => p;
  const memberLensReason = "a household-level move — switch to Whole household to see its effect";

  // 1) Step-up: raise the REAL household savings 10%/yr (ADR-0004; the kernel already honours it).
  //    Under a member lens the individual path has no step-up, so the lever cannot be read there.
  const currentStepUp = assumptions.householdSavingsStepUpPercent ?? 0;
  const stepUpAvailable = !ctx.memberLens && currentStepUp < PLAN_STEP_UP_PERCENT;
  const stepUp: PlanLever = {
    key: "step-up-10",
    label: `Raise investing ${PLAN_STEP_UP_PERCENT}% every year`,
    note: "salary hikes → SIP hikes; above inflation, every year — often the single biggest lever",
    available: stepUpAvailable,
    unavailableReason: stepUpAvailable
      ? undefined
      : ctx.memberLens
        ? memberLensReason
        : `you already step up ${currentStepUp}%/yr — at or above this move`,
    apply: stepUpAvailable
      ? (p) =>
          withAssumptions(p, {
            householdSavingsStepUpPercent: Math.max(
              p.assumptions.householdSavingsStepUpPercent ?? 0,
              PLAN_STEP_UP_PERCENT,
            ),
          })
      : identity,
  };

  // 2) Delay: retire 3 years later — 3 more years of investing, 3 fewer to fund.
  const delay: PlanLever = {
    key: "delay-3",
    label: `Retire ${PLAN_DELAY_YEARS} years later`,
    note: `${PLAN_DELAY_YEARS} more years of investing, ${PLAN_DELAY_YEARS} fewer to fund`,
    available: true,
    apply: (p) => ({ ...p, targetAge: p.targetAge + PLAN_DELAY_YEARS }),
  };

  // 3) Trim: 10% off the discretionary spending (the avgMonthly lump + manual recurring lines) —
  //    never the contractual EMI / premium auto-flow lines (a solver has no business assuming a
  //    loan default). Lower spending lowers the FIRE number AND raises the savings residual that
  //    derive() invests — both genuine, no double count (the residual is income − tax − expenses,
  //    recomputed by the kernel).
  const trimmable = trimmableMonthlyExpenses(snapshot.expenses);
  const trimAvailable = trimmable > 0;
  const trim: PlanLever = {
    key: "trim-expenses",
    label: `Trim spending ${Math.round(PLAN_TRIM_FRACTION * 100)}%`,
    note: "lower spend lowers the target AND frees cash to invest — EMIs and premiums are left alone",
    available: trimAvailable,
    unavailableReason: trimAvailable ? undefined : "no spending entered yet",
    apply: trimAvailable
      ? (p) => ({
          ...p,
          snapshot: {
            ...p.snapshot,
            expenses: {
              ...p.snapshot.expenses,
              avgMonthly: Math.round(p.snapshot.expenses.avgMonthly * (1 - PLAN_TRIM_FRACTION)),
              recurring: p.snapshot.expenses.recurring.map((r) =>
                r.source === "manual" ? { ...r, amount: Math.round(r.amount * (1 - PLAN_TRIM_FRACTION)) } : r,
              ),
            },
          },
        })
      : identity,
  };

  // 4) Direct plans: ~0.8% lower fees ≈ +0.8% expected return — on FUND-held money only. The
  //    "equity" return bucket lumps direct stocks with equity mutual funds and the kernel applies
  //    ONE equityReturn to both, so the uplift is SCALED by the fund-held share of that bucket
  //    (a stocks-only household gets nothing — stocks pay no TER; FinTech review M1). International
  //    holdings are fund-based (FoF / LRS) and take the full uplift. A What-If on the return
  //    assumption — no new persisted field; "Make this my plan" maps it onto the existing
  //    equityReturn override (spec §6).
  const equityBucket = snapshot.investments.filter((i) => returnBucketKey(i) === "equity");
  const equityValue = equityBucket.reduce((s, i) => s + (Number.isFinite(i.value) ? i.value : 0), 0);
  const fundValue = equityBucket
    .filter((i) => i.type === "MutualFunds")
    .reduce((s, i) => s + (Number.isFinite(i.value) ? i.value : 0), 0);
  const fundShare = equityValue > 0 ? Math.min(1, Math.max(0, fundValue / equityValue)) : 0;
  const hasInternational = snapshot.investments.some((i) => returnBucketKey(i) === "international" && i.value > 0);
  let directReason: string | undefined;
  if (ctx.directPlans === true) directReason = "you are already on direct plans";
  else if (fundShare <= 0 && !hasInternational) directReason = "no mutual funds to move — stocks pay no fund fee";
  const directAvailable = directReason == null;
  const upliftPct = (PLAN_DIRECT_PLAN_UPLIFT * 100).toFixed(1);
  const scopeNote =
    fundShare > 0 && fundShare < 0.999
      ? ` — on the ${Math.round(fundShare * 100)}% of your equity that's in funds`
      : "";
  const direct: PlanLever = {
    key: "direct-plans",
    label: "Move to direct mutual funds",
    note: `~${upliftPct}% lower fees ≈ +${upliftPct}% return, for free${scopeNote}${
      ctx.directPlans == null ? " (if you're already on direct plans, ignore this)" : ""
    }`,
    available: directAvailable,
    unavailableReason: directReason,
    apply: directAvailable
      ? (p) =>
          withAssumptions(p, {
            equityReturn: p.assumptions.equityReturn + PLAN_DIRECT_PLAN_UPLIFT * fundShare,
            internationalReturn: (p.assumptions.internationalReturn ?? 0) + PLAN_DIRECT_PLAN_UPLIFT,
          })
      : identity,
  };

  // 5) Don't prepay the loan — roll the EMI into investing when it ends. Available only when a
  //    loan exists whose rate is BELOW the expected equity return after tax (else the honest line is the
  //    opposite: prepay it). Effect = an ADR-0004 segment adding the EMI from the loan's end age.
  //    The EMI is a fixed NOMINAL rupee amount while a segment amount is REAL, so it is deflated
  //    at the arithmetic time-midpoint of the investing window (loan end → target): the real
  //    value of a fixed rupee falls ~6%/yr, and deflating only to the end year would overstate
  //    the later years (the midpoint deflator slightly UNDER-states the true average — the safe
  //    direction). Documented simplifications (FinTech review, both conservative): the rate
  //    is against the return after tax on the gain (Sec 24(b) relief, which would make the loan
  //    cheaper, is left out: cautious), and the kernel keeps today's EMI inside the FIRE target for the
  //    whole horizon — so this move adds a genuine extra inflow but never shrinks the target.
  const loans = snapshot.liabilities.filter((l) => l.monthlyEMI > 0);
  const inflation = Number.isFinite(assumptions.inflation) ? assumptions.inflation : 0.06;
  // What investing keeps after tax on the gain; a loan dearer than that is better prepaid.
  const afterTaxReturn = assumptions.equityReturn * (1 - LTCG_LISTED_RATE * (1 + CESS));
  const qualifying = loans.filter(
    (l) =>
      l.interestRate / 100 < afterTaxReturn &&
      l.derivedEndYear != null &&
      l.derivedEndYear > ctx.currentYear,
  );
  let noPrepayReason: string | undefined;
  if (ctx.memberLens) noPrepayReason = memberLensReason;
  else if (loans.length === 0) noPrepayReason = "no loan";
  else if (loans.every((l) => l.interestRate / 100 >= afterTaxReturn))
    noPrepayReason = "your loan costs more than investing earns after tax — prepay it";
  else if (qualifying.length === 0) noPrepayReason = "add the loan's end year to see this move";
  const noPrepayAvailable = noPrepayReason == null;
  const emiTotal = qualifying.reduce((s, l) => s + l.monthlyEMI, 0);
  const noPrepay: PlanLever = {
    key: "no-prepay-roll-emi",
    label: "Don't prepay the loan — roll the EMI into investing when it ends",
    note:
      qualifying.length > 0
        ? `your loan rate is below what investing earns after tax; keep it, and the day the ${formatINRCompact(emiTotal)}/month EMI stops, invest it — a genuine extra on top of today's plan (your target still assumes today's spending)`
        : "your loan rate is below what investing earns after tax; keep it, and the day the EMI stops, invest it — a genuine extra on top of today's plan (your target still assumes today's spending)",
    available: noPrepayAvailable,
    unavailableReason: noPrepayReason,
    apply: noPrepayAvailable
      ? (p) => {
          const segments: ContributionSegments = qualifying.map((l) => {
            const yearsLeft = Math.max(1, (l.derivedEndYear as number) - ctx.currentYear);
            const startAtAge = ctx.anchorAge + yearsLeft;
            const investingYears = Math.max(0, p.targetAge - startAtAge);
            const deflateYears = yearsLeft + investingYears / 2;
            return {
              amount: Math.round(l.monthlyEMI / Math.pow(1 + inflation, deflateYears)),
              startAtAge,
            };
          });
          return { ...p, extraSegments: [...p.extraSegments, ...segments] };
        }
      : identity,
  };

  // 6) Raise income: lift the CONSERVATIVE real salary-growth default (the rate that feeds the
  //    headline itself, `assumptions.salaryGrowthRealPercent` → `income-path.ts` →
  //    `derive.ts`'s per-earner income path) by a realistic uplift, capped at the assumption's own
  //    schema bound so the solver never sees a value the store would reject. Needs at least one
  //    earner with income — a household with no salary has nothing for this lever to raise, and
  //    a member lens has no bearing here (the household-level assumption drives every earner's path
  //    the same as it does for the headline; no lensing exclusion is needed).
  const hasEarnerIncome = snapshot.members.some((m) => (m.salary?.annualCTC ?? 0) > 0);
  const currentSalaryGrowth = assumptions.salaryGrowthRealPercent ?? 0;
  const raiseIncomeAvailable = hasEarnerIncome && currentSalaryGrowth < SALARY_GROWTH_REAL_PERCENT_MAX;
  const raisedGrowth = Math.min(
    SALARY_GROWTH_REAL_PERCENT_MAX,
    currentSalaryGrowth + PLAN_RAISE_INCOME_UPLIFT_PP,
  );
  const raiseIncome: PlanLever = {
    key: "raise-income",
    label: `Grow your income ${PLAN_RAISE_INCOME_UPLIFT_PP}% faster than inflation, every year`,
    note: `sustained every year to age ${assumptions.salaryGrowthTaperAge ?? 50} — a real career step-change, not a single hike; if it stops, the gain shrinks. Never moves your headline; shown beside it.`,
    available: raiseIncomeAvailable,
    unavailableReason: raiseIncomeAvailable
      ? undefined
      : hasEarnerIncome
        ? `you're already at the ${SALARY_GROWTH_REAL_PERCENT_MAX}% realistic ceiling for this move`
        : "no salary income to raise yet",
    apply: raiseIncomeAvailable
      ? (p) => withAssumptions(p, { salaryGrowthRealPercent: raisedGrowth })
      : identity,
  };

  // 7) Side income: a genuinely NEW, start-dated income stream (freelance, a side business, a
  //    second job) modelled the same way as the no-prepay lever — a real ₹/month
  //    `ContributionSegment` added to the solver's `extraSegments` from a start age. `OtherIncomeLine`
  //    has no `startAge` field yet (step 6 of this spec has not landed), so this is deliberately an
  //    EVALUATION-time override, never a persisted field (spec step 7 brief). Available for every
  //    household — it does not depend on existing earnings, which is the whole point of the lever
  //    for a low-band household with little room to raise its primary salary.
  const sideIncomeStartAge = Math.max(
    PLAN_SIDE_INCOME_MIN_START_AGE,
    ctx.anchorAge + PLAN_SIDE_INCOME_YEARS_FROM_NOW,
  );
  const sideIncome: PlanLever = {
    key: "side-income",
    label: `Add ${formatINRCompact(PLAN_SIDE_INCOME_MONTHLY)}/month side income from age ${sideIncomeStartAge}`,
    note: `a freelance gig, a side business, or a second job bringing in ${formatINRCompact(PLAN_SIDE_INCOME_MONTHLY)}/month (today's ₹) starting at age ${sideIncomeStartAge} — on top of today's plan`,
    available: true,
    apply: (p) => ({
      ...p,
      extraSegments: [...p.extraSegments, { amount: PLAN_SIDE_INCOME_MONTHLY, startAtAge: sideIncomeStartAge }],
    }),
  };

  return [stepUp, delay, trim, direct, noPrepay, raiseIncome, sideIncome];
}

/** Stack the switched-on levers onto the inputs (pure; order = catalog order). */
export function applyPlanLevers(
  base: PlanInputs,
  levers: readonly PlanLever[],
  on: ReadonlySet<string>,
): PlanInputs {
  return levers.filter((l) => l.available && on.has(l.key)).reduce((acc, l) => l.apply(acc), base);
}

export interface PlanToFind {
  /** required − current, floored at 0. Infinity when the target is beyond any realistic amount. */
  toFind: number;
  requiredMonthlyReal: number;
  currentMonthlyReal: number;
  hasTarget: boolean;
  /** need − have-by-target (today's ₹). Always finite — the gradient that survives an unreachable target. */
  gapReal: number;
}

/** The "extra to find" for a plan — ONE full solve through `derive()`. */
export function planToFind(base: PlanInputs, lens: DeriveLens): PlanToFind {
  const r = requiredMonthlyContributionFor({
    snapshot: base.snapshot,
    assumptions: base.assumptions,
    lens,
    targetAge: base.targetAge,
    extraContributionSegments: base.extraSegments,
  });
  const required = r.enoughAsSaving ? r.currentMonthlyReal : r.requiredMonthlyReal;
  const gap = required - r.currentMonthlyReal;
  return {
    toFind: Number.isFinite(gap) ? Math.max(0, gap) : Number.POSITIVE_INFINITY,
    requiredMonthlyReal: required,
    currentMonthlyReal: r.currentMonthlyReal,
    hasTarget: r.hasTarget,
    gapReal: Number.isFinite(r.gapReal) ? r.gapReal : 0,
  };
}

export interface PlanLeverEffect {
  key: PlanLeverKey;
  /** ₹/month LESS the user has to find with ONLY this lever on (vs. today's plan). ≥ 0, finite. */
  lessToFind: number;
  /** This lever alone turns an unreachable target into a reachable one. */
  rescues: boolean;
  /** Even with this lever the target is beyond any realistic monthly amount. */
  stillUnreachable: boolean;
  /**
   * ₹ of the need−have GAP this lever closes on its own (today's ₹, ≥ 0). The honest gradient
   * when the target is out of reach with AND without the lever — "less to find" is undefined
   * there (∞ − ∞), but the corpus gap still moves, and the user deserves to see by how much.
   */
  gapClosed: number;
}

/**
 * Evaluate every lever ALONE against today's plan (each a full re-solve). Unavailable levers get
 * a zero effect (the UI shows the reason instead of a number). Pure; the caller memoises.
 */
export function evaluatePlanLevers(
  base: PlanInputs,
  lens: DeriveLens,
  levers: readonly PlanLever[],
): { baseline: PlanToFind; effects: PlanLeverEffect[] } {
  const baseline = planToFind(base, lens);
  const effects = levers.map((l): PlanLeverEffect => {
    if (!l.available) {
      return { key: l.key, lessToFind: 0, rescues: false, stillUnreachable: false, gapClosed: 0 };
    }
    const one = planToFind(l.apply(base), lens);
    const rescues = !Number.isFinite(baseline.toFind) && Number.isFinite(one.toFind);
    const stillUnreachable = !Number.isFinite(one.toFind);
    const delta =
      Number.isFinite(baseline.toFind) && Number.isFinite(one.toFind) ? baseline.toFind - one.toFind : 0;
    // A lever can only ever narrow the need−have gap; a widening is a stacking/apply bug, not a
    // "did nothing" — surface it in dev rather than flooring it away silently (FinTech L6).
    const rawGapClosed = Math.round(baseline.gapReal - one.gapReal);
    if (rawGapClosed < -REQUIRED_CONTRIBUTION_TOLERANCE && import.meta.env?.DEV) {
      console.warn(`[lever-catalog] ${l.key} WIDENED the gap by ${-rawGapClosed} — check its apply()`);
    }
    const gapClosed = Math.max(0, rawGapClosed);
    return { key: l.key, lessToFind: Math.max(0, Math.round(delta)), rescues, stillUnreachable, gapClosed };
  });
  return { baseline, effects };
}
