import { computed } from "vue";
import type { DatePlanFields } from "@/lib/derive";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import {
  buildAccelerationLevers,
  makeSaveMoreLever,
  trimmableMonthlyExpenses,
  EQUITY_NOTCH_POINTS,
  PLAN_TRIM_FRACTION,
  type AccelerationContext,
} from "@/lib/lever-catalog";
import {
  rankLeverImpacts,
  computeLeverImpact,
  yearsToFire,
  type FireBaseline,
  type LeverImpact,
  type Lever,
} from "@/lib/lever-impact";
import { resolveEffectiveSWRByHorizon } from "@/lib/assumption-math";
import { computeLeverBand, volatilityAfterEquityNotch, type LeverBand } from "@/lib/lever-bands";
import { deriveDeductions } from "@/lib/tax-deductions";
import { todayIsoLocal } from "@/lib/as-of-date";
import { resolveContribution, resolveTarget } from "@/lib/fire-math";
import { getTaxConfigForFY } from "@/lib/tax";

/**
 * Impure Pinia-aware wiring for the lever-impact engine (objective 2, gh-issue #48) — the composable
 * the AccelerationCard reads. It assembles the pure {@link FireBaseline} + {@link AccelerationContext}
 * from the live stores (via {@link useFireDerive}), runs the pure ranking engine + per-lever band, and
 * exposes the ranked accelerators + an on-demand "save ₹X more/mo" sensitivity. All FIRE/tax/band math
 * stays in the pure libs; this layer only maps stores → pure inputs → pure outputs
 * (`.claude/rules/pinia-store-conventions.md` + `calculation-modules.md`).
 *
 * BASELINE COHERENCE (#20/#47, Rule 26) — and its ONE honest exception: the engine baseline uses the
 * same withdrawable corpus, real FIRE number, contribution, and REAL blended return the headline uses,
 * so the scalar `yearsToFire(baseline)` equals `fire.yearsToRegular` WHENEVER FIRE is corpus-limited.
 * It does NOT when the accessible-money BRIDGE is the binding constraint: the headline is
 * `max(corpusOnlyYears, bridge runway)` (derive.ts), so a liquidity-short household's honest headline is
 * LATER than the scalar model. Showing the scalar number there would be 1–2yr more OPTIMISTIC than the
 * truth (the rule-31 / bug-#22 class — caught in independent review 2026-06-06). Therefore the card
 * ALWAYS displays `headlineYears` (never the scalar baseline), and when `bridgeBinding` is true it drops
 * the scalar per-lever "N years sooner" deltas (which overstate the liquidity-gated date) in favour of an
 * honest "your date is bridge-limited — close the bridge gap first" caveat. (Making the per-lever deltas
 * themselves bridge-aware needs a full derive() re-run per lever — tracked as a follow-up, not done here.)
 *
 * DOUBLE-COUNT GUARD (bug-#11 / D-2026-06-06-11): derive() already invests the household savings
 * residual, so there is no invest-surplus lever and the save-more sensitivity only ever ADDS money the
 * user is not yet investing — `saveMoreImpact(0)` is a no-op (null), never a phantom acceleration.
 */

/**
 * Assumption: a realistic equity ceiling for the urban-salaried accumulator. derive() exposes no
 * household equity cap, so the risk-notch lever is bounded by this research-grounded default — aggressive
 * but not reckless. Above it, the risk-notch is locked. (Surfaced as an explicit Assumption, not a
 * fabricated value, per the calc-module honesty rule.)
 */
const DEFAULT_MAX_EQUITY_PCT = 80;

/** A ranked lever impact, optionally enriched with a confidence band (only the variance-bearing one). */
export interface RankedLever extends LeverImpact {
  band?: LeverBand | null;
}

export function useAcceleration() {
  const fire = useFireDerive();
  const h = useHouseholdStore();
  const a = useAssumptionsStore();
  const ui = useUiStore();

  const baselineFor = (plan: DatePlanFields): FireBaseline => ({
    currentCorpus: plan.fireWithdrawableCorpus, // bridge-adjusted liquid base — the headline's base
    targetCorpus: plan.fireNumber,
    monthlySavings: plan.monthlyContribution,
    // ADR-0006 NOMINAL triple — the exact frame `derive()`'s headline solver runs in, so the card's
    // baseline reproduces the headline instead of approximating it: nominal return, target growing
    // at the household expense basket, savings growing at general CPI on top of the real step-up
    // (which tapers to 0 at 50). The old CPI-real scalar left the card ~1-3 years OPTIMISTIC
    // against the headline printed beside it.
    //
    // Phase 1c: the target no longer grows at ONE rate — the medical reservation rides healthcare
    // inflation and each dated goal stops on its due year — but `FireBaseline` takes a scalar, so
    // it gets `effectiveTargetGrowthNominal`: the constant nominal rate that reproduces the
    // kernel's component curve over the horizon the headline was actually SOLVED at. Handing it
    // the raw household basket put the card's baseline a full year off the headline beside it.
    expectedReturn: plan.blendedReturn,
    quotedReturn: plan.blendedReturn,
    returnSchedule:
      typeof plan.expectedReturnSchedule === "function" ? plan.expectedReturnSchedule : undefined,
    kernel: {
      savings: (y: number) => resolveContribution(plan.nominalContributionSchedule, y),
      target: (y: number) => resolveTarget(plan.regularTargetSchedule, y),
      monthlySavings: plan.monthlyContribution,
      targetCorpus: plan.fireNumber,
      savingsStepUpPercent: plan.effectiveInflowRealGrowthPercent,
    },
    targetGrowthRate: plan.effectiveTargetGrowthNominal,
    savingsInflationRate: a.values.inflation,
    // ADR-0007 / gh #185: the kernel's inflow is now the INCOME-PATH surplus residual, not a
    // stepped-up scalar, so the retired `householdSavingsStepUpPercent` no longer describes it.
    // `effectiveInflowRealGrowthPercent` is the constant real rate that reproduces the kernel's
    // own inflow over the horizon the headline was solved at (same technique as
    // `effectiveTargetGrowthNominal` beside it) — so the card keeps reproducing the headline
    // instead of drifting ~0.7 years optimistic against it. The taper is already INSIDE that
    // effective rate (the income path tapers per earner), so the baseline carries no separate
    // taper: the effective rate is measured OVER that horizon, so it applies across the whole of
    // it. `savingsStepUpTaperYears` must therefore be the solved horizon itself — and it must be
    // FINITE: `lever-impact.resolveBaselineSchedules` rejects a non-finite taper (`Number.isFinite`)
    // and silently drops the step-up altogether, which is exactly how an earlier pass at this line
    // left the card 4 years PESSIMISTIC against the headline beside it.
    savingsStepUpPercent: plan.effectiveInflowRealGrowthPercent,
    savingsStepUpTaperYears: Number.isFinite(fire.yearsToRegular.value)
      ? Math.max(0, fire.yearsToRegular.value)
      : Math.max(0, fire.heroTargetAge.value - fire.anchorAge.value),
  });
  const baseline = computed(() => baselineFor(fire.datePlan.value));

  // Canonical per-bucket corpus weights — the SAME basis derive() uses for blendedReturn/volatility
  // (whole-household, primary-residence excluded). MUST NOT be re-aggregated from lensedInvestments:
  // that includes the primary residence and lenses to a member, silently diverging from the headline
  // and overstating the risk-notch headroom (gh-48 coherence; FinTech/code-review HIGH 2026-06-06).
  const returnWeights = computed(() => fire.returnWeights.value);

  const portfolioTotal = computed(() => Object.values(returnWeights.value).reduce((s, v) => s + v, 0));

  // EQUITY-RISK exposure (not just the domestic-equity bucket): equity + international + reit all carry
  // equity-like market risk, so they ALL count toward "how equity-heavy am I already" — otherwise the
  // risk-notch would tell an internationally-/REIT-diversified accumulator to add equity they already
  // hold (optimistic skew, rule 31). NOTE: ESOP currently routes to the `other` bucket via the shared
  // returnBucketKey (a pre-existing bucketing quirk, out of scope here), so ESOP equity exposure is
  // mildly understated — the conservative direction (never overstates current equity).
  const currentEquityPct = computed(() => {
    const w = returnWeights.value;
    return portfolioTotal.value > 0 ? ((w.equity + w.international + w.reit) / portfolioTotal.value) * 100 : 0;
  });

  const ctx = computed<AccelerationContext>(() => {
    // Nominal equity−debt spread per +1pp equity (ADR-0006: kept ≥ 0).
    // ADR-0006: the baseline is NOMINAL now, so the per-point spread must be nominal too — a real
    // spread applied to a nominal return understates the risk-notch by a factor of (1+CPI).
    const nominalReturnPerEquityPoint = Math.max(
      0,
      (a.values.equityReturn - a.values.debtReturn) / 100,
    );
    // 80CCD tax saving is on the deduction, so the marginal rate includes cess (the deduction shrinks
    // the base on which cess is levied). Single-slab approximation; OLD-regime-only (gated in the catalog).
    const marginalTaxRate = fire.householdMarginalRate.value * (1 + getTaxConfigForFY(ui.currentFY).cessRate);
    return {
      baseline: baseline.value,
      // ONE constant + ONE base for BOTH "Trim spending 10%" rows on the card (the ranked
      // accelerator here and the QN-5 plan lever in the picker below it): `PLAN_TRIM_FRACTION` and
      // `trimmableMonthlyExpenses` — the discretionary spend only, with the auto-flowed EMI /
      // insurance-premium lines excluded. Feeding the full `annualExpensesToday/12` here would make
      // the two identically-labelled rows quote different rupees, and would silently assume the user
      // can trim a contractual EMI.
      monthlyExpenses: trimmableMonthlyExpenses(h.data.expenses),
      realisticExpenseTrimPct: PLAN_TRIM_FRACTION,
      swr: fire.datePlan.value.effectiveSWR,
      taxProfile: fire.datePlan.value.taxProfile,
      currentEquityPct: currentEquityPct.value,
      maxEquityPct: DEFAULT_MAX_EQUITY_PCT,
      nominalReturnPerEquityPoint,
      currentNps80ccd1bUsed: deriveDeductions(h.data, { asOfDate: todayIsoLocal() }).section80CCD1B,
      marginalTaxRate,
      regime: fire.householdTaxRecommendation.value?.recommended ?? "NEW",
    };
  });

  // The perturbed σ for the risk-notch band — the SAME notch the lever applies (single-sourced via
  // EQUITY_NOTCH_POINTS), computed by the pure `volatilityAfterEquityNotch` helper (the rebalance math
  // lives in the lib, not the composable — calculation-modules rule).
  const riskNotchPerturbedVolatility = computed<number | null>(() => {
    const notch = Math.min(EQUITY_NOTCH_POINTS, DEFAULT_MAX_EQUITY_PCT - Math.round(currentEquityPct.value));
    return volatilityAfterEquityNotch(returnWeights.value, notch);
  });

  // A lever that brings work to an earlier age must meet that age's bigger need.
  /** The last whole year from now at which a date that waits for an age could still move. */
  const yearSooner = () => Math.ceil(fire.yearsToRegular.value) - 1;
  // The simple model already gets there a year sooner with no change, so it cannot size a lever.
  const cannotSize = computed(() => {
    // It holds one steady saving rate, so it cannot show years where the savings are drawn on.
    if (fire.drawsDownBeforeDate.value) return true;
    const sooner = fire.soonerPlan.value;
    return sooner != null && yearsToFire(baselineFor(sooner)) <= yearSooner();
  });

  function heldToStopAge(impact: LeverImpact, lever: Lever): LeverImpact {
    const sooner = fire.soonerPlan.value;
    if (!sooner) return heldForNeed(impact, lever);
    // The date waits for an age: a lever moves it only if it pays for stopping a year sooner.
    const date = fire.yearsToRegular.value;
    const against = computeLeverImpact(baselineFor(sooner), lever);
    const moves = against.reachable && against.perturbedYears <= yearSooner();
    return {
      ...impact,
      perturbedYears: moves ? against.perturbedYears : date,
      deltaYears: moves ? date - against.perturbedYears : 0,
      reachable: true,
    };
  }

  function heldForNeed(impact: LeverImpact, lever: Lever): LeverImpact {
    if (!impact.reachable || !(impact.deltaYears > 0)) return impact;
    const rate = resolveEffectiveSWRByHorizon(
      a.values,
      fire.anchorAge.value + Math.ceil(impact.perturbedYears),
      fire.planToAge.value,
    );
    const factor = fire.datePlan.value.effectiveSWR / rate;
    const age = fire.anchorAge.value + Math.ceil(impact.perturbedYears);
    // A bill still running at the lever's date is not in this figure, so claim nothing for it.
    const year = new Date().getFullYear();
    const billStillRunning = h.data.expenses.recurring.some(
      (r) =>
        typeof r.endYear === "number" &&
        r.endYear >= year + Math.max(0, age - fire.anchorAge.value) &&
        r.endYear < year + Math.max(0, fire.datePlan.value.targetRetirementAge - fire.anchorAge.value),
    );
    if (billStillRunning) return { ...impact, deltaYears: 0 };
    if (!(factor > 1)) return impact;
    const harder = computeLeverImpact({ ...baseline.value, targetCorpus: baseline.value.targetCorpus * factor }, lever);
    return {
      ...impact,
      perturbedYears: harder.perturbedYears,
      deltaYears: Math.max(0, impact.baselineYears - harder.perturbedYears),
      reachable: harder.reachable,
    };
  }

  /**
   * The steady-rate model overstates a trim (money not invested, bills that end, goals, tax on
   * what is drawn), so its years are solved on the plan itself, like the headline.
   */
  function solvedTrim(impact: LeverImpact): LeverImpact {
    const trim = fire.planLevers.value.find((l) => l.key === "trim-expenses");
    const date = fire.yearsToRegular.value;
    const none = { ...impact, deltaYears: NaN, reachable: false };
    if (!trim?.available || !Number.isFinite(date)) return none;
    const plan = trim.apply({ snapshot: h.data, assumptions: a.values, targetAge: 0, extraSegments: [] });
    const trimmed = fire.yearsToDateFor(plan.snapshot);
    if (!Number.isFinite(trimmed)) return none;
    const deltaYears = Math.max(0, date - trimmed);
    return { ...impact, baselineYears: date, perturbedYears: date - deltaYears, deltaYears, reachable: true };
  }

  const rankedLevers = computed<RankedLever[]>(() => {
    // The simple model cannot size a lever when the date is set by the bigger early-stop need.
    if (fire.dateHeld.value || cannotSize.value) return [];
    const levers = buildAccelerationLevers(ctx.value);
    const ranked = rankLeverImpacts(baseline.value, levers)
      .map((impact) => {
        const lever = levers.find((l) => l.key === impact.key);
        if (!lever) return impact;
        return impact.key === "trim-expenses" ? solvedTrim(impact) : heldToStopAge(impact, lever);
      })
      .sort((x, y) => (y.reachable ? y.deltaYears : -1) - (x.reachable ? x.deltaYears : -1));
    const rawYears = (key: string) => {
      const lever = levers.find((l) => l.key === key);
      return lever ? computeLeverImpact(baseline.value, lever).perturbedYears : Infinity;
    };
    return ranked.map((impact): RankedLever => {
      // Only the variance-bearing risk-notch gets a band (the cashflow levers are near-deterministic).
      // No range beside a figure that was cut back for an earlier stop: it would claim more.
      const cutBack = impact.perturbedYears > rawYears(impact.key);
      if (impact.key === "risk-notch" && impact.reachable && !cutBack) {
        const lever = levers.find((l) => l.key === "risk-notch");
        const perturbedVol = riskNotchPerturbedVolatility.value;
        if (lever && perturbedVol != null) {
          return { ...impact, band: computeLeverBand({ baseline: lever.apply(baseline.value), volatility: perturbedVol }) };
        }
      }
      return impact;
    });
  });

  /**
   * On-demand "invest ₹X more/month" sensitivity for the card's stepper. Returns null for a non-positive
   * amount (the genuine save-more path only counts money not already invested — the double-count guard).
   */
  function saveMoreImpact(extraMonthly: number): LeverImpact | null {
    if (!(extraMonthly > 0) || fire.dateHeld.value || cannotSize.value) return null;
    const lever = makeSaveMoreLever(extraMonthly);
    return heldToStopAge(computeLeverImpact(baseline.value, lever), lever);
  }

  // The scalar corpus-model years-to-FIRE (the engine's internal frame) vs the honest bridge-adjusted
  // headline the user sees. They are equal when FIRE is corpus-limited; the headline is LATER when the
  // bridge runway gates it. The card renders headlineYears and uses bridgeBinding to decide whether the
  // scalar per-lever deltas are safe to show (rule 31 optimism guard — see the module doc).
  const baselineYears = computed(() => yearsToFire(baseline.value));
  const headlineYears = computed(() => fire.yearsToRegular.value);
  const BRIDGE_BINDING_TOLERANCE_YEARS = 0.25;
  const bridgeMovesDate = () => {
    const bridge = fire.bridgeCoverage.value;
    return bridge != null && bridge.effectiveFireAge > bridge.corpusOnlyFireAge;
  };
  const bridgeBinding = computed(
    () =>
      !fire.dateHeld.value &&
      !fire.waitsForAge.value &&
      !fire.drawsDownBeforeDate.value &&
      // The bridge itself must say it moves the date: the two models also differ around dated goals.
      bridgeMovesDate() &&
      Number.isFinite(headlineYears.value) &&
      Number.isFinite(baselineYears.value) &&
      headlineYears.value - baselineYears.value > BRIDGE_BINDING_TOLERANCE_YEARS,
  );

  return {
    baseline,
    /** The scalar corpus-model years-to-FIRE (engine frame). Equals the headline ONLY when corpus-limited. */
    baselineYears,
    /** The honest, bridge-adjusted FireHero headline — the number the card ALWAYS shows as the baseline. */
    headlineYears,
    /**
     * True when the accessible-money bridge (early-years liquidity), not corpus size, sets the FIRE date —
     * i.e. the honest headline is materially later than the scalar model. The card then drops the scalar
     * per-lever "N years sooner" deltas (they overstate the liquidity-gated date) and shows a bridge caveat.
     */
    bridgeBinding,
    /** True when the date is set by the bigger need of stopping early: no lever figures then. */
    dateHeld: fire.dateHeld,
    cannotSize,
    drawsDown: fire.drawsDownBeforeDate,
    /** Ranked accelerators, biggest years-saved first; the risk-notch carries a confidence band. */
    rankedLevers,
    /** Current monthly contribution — a sane ceiling for the save-more stepper. */
    monthlyContribution: computed(() => fire.monthlyContribution.value),
    saveMoreImpact,
  };
}
