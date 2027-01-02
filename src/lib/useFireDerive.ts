import { dateConditionFor, type DateCondition } from "@/lib/date-condition";
import { shortfallOf } from "@/lib/cashflow-steps";
import { isAnswerAge } from "@/lib/latest-stop-age";
import { computed, effectScope } from "vue";
import { plainCopy } from "@/lib/plain-copy";
import { getActivePinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive, readNow } from "@/lib/derive";
import { todayIsoLocal } from "@/lib/as-of-date";
import {
  employerNpsOf,
  netCashSalary,
  pfFromInvestmentRows,
  PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
} from "@/lib/salary-cash";
import {
  buildPlanLevers,
  applyPlanLevers,
  evaluatePlanLevers,
  type PlanInputs,
} from "@/lib/lever-catalog";
import {
  requiredMonthlyContributionFor,
  type RequiredContributionResult,
} from "@/lib/required-contribution";
import { plannedProgress, progressTowards } from "@/lib/planned-progress";
import { runMonteCarloFire, headlineBandInputs } from "@/lib/monte-carlo";
import { isEmergencyFundEligible } from "@/lib/investment-traits";
import { ownedRowShare, liabilityShare } from "@/lib/member-row-share";
import type { ProjectionPoint } from "@/lib/fire-math";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";

/**
 * #139 — DISPLAY-LAYER deflation of the FIRE projection into today's purchasing power.
 *
 * Pure (no store/DOM), exported so the honest-direction invariants are unit-tested
 * directly. The kernel (`derive.ts` / `fire-math.ts`) is UNTOUCHED — this only
 * re-scales the already-emitted, already-rounded projection points for display.
 *
 * When `real` is false the input is returned byte-identical (the toggle-OFF path can
 * never alter a plotted ₹). When true, EVERY ₹ field (corpus + the three FIRE targets
 * + the inflated-expense line + any withdrawal) is divided by `(1 + inflation)^yearIndex`
 * where `yearIndex = point.year − year0` and `year0` = the projection's first year (the
 * SAME origin the kernel uses).
 *
 * Deflator MUST be GENERAL CPI (`assumptions.inflation` = 6%), NEVER the 4-bucket
 * `householdInflation` (≈6.24% since ADR-0006; it was 7.90% under the non-disjoint 60/20/10/10
 * weights and a 14% healthcare rate) — re-using the household EXPENSE basket as a RETURN deflator
 * is the #20 "FIRE-at-115" bug (FinTech-validated 2026-06-03), and re-grounding the basket makes
 * it smaller, not correct.
 *
 * ADR-0006: the kernel now grows the target at the BASKET while this deflates at CPI, so the
 * deflated target line SLOPES UP at `g = (1+b)/(1+CPI) − 1` instead of being flat. The crossover
 * year is still preserved — corpus and targets are divided by the same factor — but "the real
 * target is a flat line" is no longer true and must not be re-asserted anywhere.
 */
export function deflateProjectionPoints(
  points: ProjectionPoint[],
  inflation: number,
  real: boolean,
): ProjectionPoint[] {
  if (!real) return points;
  const inf = Number.isFinite(inflation) ? inflation : DEFAULT_ASSUMPTIONS.inflation;
  const year0 = points.length ? points[0].year : new Date().getFullYear();
  const deflate = (v: number, f: number): number => {
    const r = v / f;
    return Number.isFinite(r) ? Math.round(r) : v;
  };
  return points.map((p) => {
    const f = Math.pow(1 + inf, p.year - year0);
    return {
      ...p,
      corpus: deflate(p.corpus, f),
      targetForRegular: deflate(p.targetForRegular, f),
      targetForLean: deflate(p.targetForLean, f),
      targetForFat: deflate(p.targetForFat, f),
      inflatedAnnualExpenses: deflate(p.inflatedAnnualExpenses, f),
      ...(p.withdrawal !== undefined ? { withdrawal: deflate(p.withdrawal, f) } : {}),
    };
  });
}

/**
 * D-2026-06-13-02 — the normalized shape FireHero's headline consumes (member-lensed
 * individual FIRE when "Viewing as <member>", today's household values otherwise).
 */
export interface HeroHeadline {
  /** Their age today: the member\'s own under a member view. */
  anchorAge: number;
  isMember: boolean;
  memberName: string | null;
  /** Rendered big age — null = the honest "—" path (unreachable / no DOB), never a sentinel. */
  fireAge: number | null;
  /** May be Infinity when unreachable — consumers MUST gate rendering on `reachable`. */
  yearsToFire: number;
  fireNumber: number;
  corpusForProgress: number;
  fireTargetForProgress: number;
  progressPercent: number;
  annualSavings: number;
  monthlyTakeHome: number;
  reachable: boolean;
}

/**
 * Single source of truth for all FIRE dashboard math — now a thin Pinia-aware
 * wrapper (Stage-T0 B-1). It reads the household + assumptions stores + the UI
 * lens, calls the pure {@link derive} kernel once, and re-exposes every field
 * as a `computed` so the public surface (and every consumer) is unchanged.
 *
 * All math lives in `lib/derive.ts`; the kernel is unit-tested directly in
 * `derive.spec.ts`, and `useFireDerive.seed.spec.ts` locks the end-to-end
 * behaviour through the real stores.
 */
let lastCondition: { key: string; value: DateCondition | null } | null = null;

// Many components on one screen ask. One set of computeds per app answers them all, so a change is
// worked out once. The date is part of the key: ages and "years from now" rest on it.
const shared = new WeakMap<object, { day: string; fire: ReturnType<typeof createFireDerive> }>();

export function useFireDerive() {
  const pinia = getActivePinia()!;
  const day = todayIsoLocal();
  let entry = shared.get(pinia);
  if (!entry || entry.day !== day) {
    entry = { day, fire: effectScope(true).run(createFireDerive)! };
    shared.set(pinia, entry);
  }
  return entry.fire;
}

function createFireDerive() {
  const h = useHouseholdStore();
  const a = useAssumptionsStore();
  const ui = useUiStore();

  // The math runs on plain copies of what is stored (see `plainCopy`).
  const data = computed(() => plainCopy(h.data));
  const values = computed(() => plainCopy(a.values));

  // The lens defaults to the whole household (derive() only scopes to a member when
  // one is EXPLICITLY selected — gh-issue #22 root fix), so no per-consumer flag is
  // needed: every consumer gets the coherent household FIRE number by default.
  const run = (atTodaysMix: boolean, targetRetirementAge?: number, wholeHousehold = false, snapshot?: typeof h.data) =>
    readNow(derive(
      snapshot ?? data.value,
      values.value,
      {
        isFamilyView: ui.isFamilyView,
        viewingMemberId: wholeHousehold ? null : ui.viewingMemberId,
        currentFY: ui.currentFY,
        // #176 follow-up: the wall clock enters HERE too (mirroring `currentYear` below) so a
        // member's derived age matches their profile TODAY, not a stale FY-start snapshot that
        // could be up to 12 months in the past — see `derive.ts`'s `pinnedAsOf` comment.
        asOfDate: todayIsoLocal(),
      },
      // ADR-0006 Phase 1d: the wall clock enters HERE, at the composable boundary. The kernel is
      // pure and never calls Date, so a dated goal's "years from now" cannot silently change under
      // a golden master on 1 January (see DeriveOverrides.currentYear).
      { currentYear: new Date().getFullYear(), atTodaysMix, targetRetirementAge },
    ));
  const d = computed(() => run(false));
  /** Years to the date if the household were `snapshot`: the same solve as the headline. */
  const yearsToDateFor = (snapshot: typeof h.data) => run(false, undefined, false, snapshot).yearsToRegular;
  // The condition is the household's, whoever is being viewed. Every screen asks for it, so the
  // answer is kept until something it rests on changes.
  const condition = computed(() => {
    const key = JSON.stringify([data.value, values.value, ui.currentFY, ui.isFamilyView, todayIsoLocal()]);
    if (lastCondition?.key !== key) {
      const shown = ui.viewingMemberId ? run(false, undefined, true) : d.value;
      lastCondition = { key, value: dateConditionFor(shown, (stopAge) => run(true, stopAge, true)) };
    }
    return lastCondition.value;
  });

  // #81 Phase 3 — the SAME-SCOPE Financial-Health resolver. When an adult is selected in "Viewing
  // as", every figure is THAT member's own slice; on the default "Whole household" view it is the
  // full household (byte-identical). CRUCIAL: a member's share of "Joint"/shared assets, liquid,
  // liabilities and EMI is taken at the SAME complementary share (#232) the income/expense attribution
  // uses (FinTech #81 Phase-3 HIGH-1/2 fix). So EVERY FH ratio — net worth (assets − liab), savings
  // rate, DTI (EMI ÷ take-home), emergency months (liquid ÷ burn), health score — divides figures
  // built on ONE identical Joint convention. Mixing a 100%-Joint numerator with a split denominator
  // (the deeper #23 trap) over-states a member's safety; unifying the split kills it. Member-owned =
  // 100%; "Joint"/shared = complementary share; dependent-owned excluded. Same-scope enforced ONCE, here.
  const memberFinancials = computed(() => {
    const k = d.value;
    const adult = k.individualFireByMember.find((r) => r.memberId === ui.viewingMemberId) ?? null;
    const splitPercent = values.value.householdSplitPercent ?? 50;
    // The member's share applied to every member-scoped FH figure (1 by default = household view).
    // #232: complementary shares (member-row-share.ts), the SAME ones computeIndividualFire uses.
    const invWeight = (ownerId: string): number =>
      !adult ? 1 : ownedRowShare(data.value, adult.memberId, splitPercent, ownerId);
    const liabWeight = (ownerId: string, isSharedWithSpouse: boolean): number =>
      !adult ? 1 : liabilityShare(data.value, adult.memberId, splitPercent, { ownerId, isSharedWithSpouse });

    // Split-scoped lists — the member's SHARE of each holding/loan (own full, Joint × split). The
    // FH screens read these for both totals AND per-row breakdowns, so every screen uses one convention.
    const scopedInvestments = k.lensedInvestments.map((i) => ({
      ...i,
      value: Math.round(i.value * invWeight(i.ownerId)),
    }));
    const scopedLiabilities = k.lensedLiabilities.map((l) => ({
      ...l,
      outstandingBalance: Math.round(l.outstandingBalance * liabWeight(l.ownerId, l.isSharedWithSpouse)),
      monthlyEMI: Math.round(l.monthlyEMI * liabWeight(l.ownerId, l.isSharedWithSpouse)),
    }));

    const totalAssets = scopedInvestments.reduce((s, i) => s + i.value, 0);
    const totalLiabilities = scopedLiabilities.reduce((s, l) => s + l.outstandingBalance, 0);
    const liquid = scopedInvestments
      .filter((i) => isEmergencyFundEligible(i))
      .reduce((s, i) => s + i.value, 0);
    const monthlyEMI = scopedLiabilities.reduce((s, l) => s + l.monthlyEMI, 0);
    // Insurance is per insured-person (not Joint) — lensedInsurance is already the member's own policies.
    const lifeCover = k.lensedInsurance
      .filter((p) => p.type === "Life")
      .reduce((s, p) => s + p.sumAssured, 0);
    const healthCover = k.lensedInsurance
      .filter((p) => p.type === "Health")
      .reduce((s, p) => s + p.sumAssured, 0);
    // Income/tax/expenses: member attribution when lensed (already split-Joint), household by default.
    const annualIncome = adult ? adult.attributableAnnualIncome : k.householdAnnualIncome ?? 0;
    // The member's tax is their own return, the figure the Taxes screen shows and the household adds up.
    const ownReturn = adult
      ? k.perAssesseeTax.perAssessee.find((r) => r.memberId === adult.memberId)
      : undefined;
    const annualTax = adult
      ? (ownReturn?.tax ?? adult.attributableAnnualTax)
      : k.householdAnnualTax ?? 0;
    const annualExpenses = adult ? adult.attributableAnnualExpenses : k.annualExpensesToday;
    const annualTakeHome = annualIncome - annualTax;
    // #232: a member's surplus is their CONSERVED attributable savings (a non-earner's shortfall is
    // carried by the earner, Σ members == household), never their own leftover floored at 0.
    // Money neither spent nor invested is not a surplus the plan saves.
    const notInvested = (data.value.expenses.notInvestedMonthly ?? 0) * 12;
    const surplus = adult ? adult.attributableAnnualSavings : Math.max(0, annualTakeHome - annualExpenses - notInvested);
    const adultMember = adult ? data.value.members.find((m) => m.id === adult.memberId) ?? null : null;
    return {
      isMemberView: adult != null,
      memberName: adult?.name ?? null,
      // Is the lensed adult an earner? (drives the non-earner health-score caveat.)
      isEarner: adult ? k.lensedEarners.some((m) => m.id === adult.memberId) : true,
      annualIncome,
      annualTax,
      annualExpenses,
      surplus,
      monthlySurplus: Math.round(surplus / 12),
      // Spending beyond take-home, which `surplus` floors to nothing. A member's own is covered
      // by the household.
      annualShortfall: shortfallOf(annualIncome, annualTax, annualExpenses),
      // Split-scoped lists for the NetWorth/Banking breakdowns (one convention with the ratios).
      scopedInvestments,
      scopedLiabilities,
      totalAssets,
      totalLiabilities,
      netWorth: totalAssets - totalLiabilities,
      liquid,
      // Health-score inputs — each member-scoped (one Joint convention) when lensed, kernel by default.
      // gh #218 — the DISPLAYED cash figure is net of that member's own PF legs + professional
      // tax (one helper, `salary-cash.ts`); `annualTakeHome` above stays post-tax GROSS because
      // `surplus` and `savingsRatePercent` measure the residual against the gross it came out of.
      monthlyTakeHome: adult
        ? netCashSalary({
            annualCTC: annualIncome,
            // That member's OWN EPF rows — EPF is never "Joint", so no split applies.
            annualPf: pfFromInvestmentRows(data.value, adult.memberId),
            annualEmployerNps: employerNpsOf(adultMember ? [adultMember] : []),
            annualTax,
            professionalTax: adultMember?.salary?.annualCTC
              ? PROFESSIONAL_TAX_ANNUAL_PER_EARNER
              : 0,
          }).monthly
        : k.monthlyTakeHome,
      monthlyEMI,
      savingsRatePercent: adult
        ? annualTakeHome > 0
          ? Math.round((surplus / annualTakeHome) * 100)
          : 0
        : k.savingsRate,
      // Against the need at the saved plan's age, as the FIRE screen measures it.
      fireProgressPercent: planned(adult?.memberId ?? null).percent,
      lifeCover,
      healthCover,
      primaryMemberId: adult ? adult.memberId : h.earners[0]?.id ?? null,
      primaryIncome: adult ? adultMember?.salary?.annualCTC ?? 0 : h.earners[0]?.salary?.annualCTC ?? 0,
    };
  });

  // D-2026-06-13-02 — the ONE selector behind the FireHero headline (reverses the #81
  // hero-invariance per PROJECT-LOG). PURE SELECTION over already-computed kernel values —
  // no FIRE math here. Branches on the "Viewing as" lens:
  //   - Whole household (viewingMemberId null, or a stale id): EXACTLY today's household
  //     fields, byte-identical — the persona's default view is unchanged (#22/#23 guardrail).
  //   - Member selected: that adult's honest mini-household FIRE from individualFireByMember
  //     (attributed corpus/expenses, per-member SWR, the reachability cap intact). An
  //     unreachable individual FIRE yields fireAge null — the hero renders the honest "—",
  //     never a sentinel/absurd age (rule 31 / fire-confidence-band discipline).
  /**
   * ADR-0006 Phase 1d — the household progress pair (target + percent), sourced from the SOLVER so
   * the KPI denominator is the number the headline quotes.
   *
   * Falls back to the kernel's anchor-year `fireNumber` when the solver has no target to report
   * (`hasTarget` false, or a non-finite/zero need) — a progress bar divided by 0 or NaN is the
   * fabricated-claim class, and the honest fallback is the figure the kernel is sure of.
   */
  const householdProgressTarget = computed<{ target: number; percent: number }>(() => {
    const k = d.value;
    const solved = requiredContribution.value;
    const target =
      solved.hasTarget && Number.isFinite(solved.progressNeedReal) && solved.progressNeedReal > 0
        ? solved.progressNeedReal
        : k.fireNumber;
    if (!(target > 0)) return { target: k.fireNumber, percent: 0 };
    return {
      target,
      percent: progressTowards(k.fireWithdrawableCorpus, target),
    };
  });

  const memberProgress = computed<{ target: number; percent: number }>(() => {
    const adult = d.value.individualFireByMember.find((m) => m.memberId === ui.viewingMemberId);
    if (!adult) return { target: 0, percent: 0 };
    const solved = requiredContribution.value;
    const target = solved.hasTarget && solved.needReal > 0 ? solved.needReal : adult.individualFireNumber;
    const percent = progressTowards(adult.attributableCorpus, target);
    return { target, percent };
  });

  const heroHeadline = computed<HeroHeadline>(() => {
    const k = d.value;
    const r = k.individualFireByMember.find((m) => m.memberId === ui.viewingMemberId) ?? null;
    if (!r) {
      return {
        isMember: false,
        memberName: null,
        anchorAge: k.anchorAge,
        // householdFireAge is null when unreachable; guard the no-DOB NaN edge to null too.
        fireAge: isAnswerAge(k.householdFireAge, k.planToAge, k.anchorAge, k.olderAgeShift) ? k.householdFireAge : null,
        yearsToFire: k.yearsToRegular,
        fireNumber: k.fireNumber,
        // The same money the percentage beside it counts (NPS pension share left out).
        corpusForProgress: k.fireWithdrawableCorpus,
        // ADR-0006 Phase 1d — the progress denominator is the SAME need the headline six inches
        // above quotes: the solver's `needReal` at the hero's own target age. It used to be
        // `k.fireNumber`, the ANCHOR-year target, so the card read "₹1.10 Cr / ₹10.60 Cr" directly
        // under "you'll need ₹12.17 Cr" — two different unlabelled targets on one card, and the
        // smaller one flattering the progress bar. `fireNumber` has not moved and is still exposed
        // as `fireNumber` for anything that genuinely wants today's target; what changed is that
        // the PROGRESS pair now shares one target with the sentence it sits under.
        fireTargetForProgress: householdProgressTarget.value.target,
        progressPercent: householdProgressTarget.value.percent,
        annualSavings: k.annualSavings,
        monthlyTakeHome: k.monthlyTakeHome,
        reachable: Number.isFinite(k.yearsToRegular),
      };
    }
    const mf = memberFinancials.value;
    const reachable = Number.isFinite(r.yearsToIndividualFire);
    return {
      isMember: true,
      memberName: r.name,
      anchorAge: r.anchorAge,
      fireAge: reachable && isAnswerAge(r.individualFireAge, k.planToAge, r.anchorAge) ? r.individualFireAge : null,
      yearsToFire: r.yearsToIndividualFire,
      fireNumber: r.individualFireNumber,
      corpusForProgress: r.attributableCorpus,
      // As for the household: progress is against the need the headline quotes for this adult.
      fireTargetForProgress: memberProgress.value.target,
      progressPercent: memberProgress.value.percent,
      annualSavings: mf.surplus,
      monthlyTakeHome: mf.monthlyTakeHome,
      reachable,
    };
  });

  // ---- T-377 (QN-2): the gap-hero solver, Pinia-aware ----
  // `heroTargetAge` is the ONE age the hero slider and /fire-goals/what-if share: the
  // session-only `ui.whatIfTargetAge` when the user has dragged it, else the household's own
  // `targetRetirementAge` (the persisted plan). Dragging the slider is a what-if — it never
  // writes the plan; "Set as my target" does that through the household store.
  const sliderTargetAge = computed<number>(() => {
    const slider = ui.whatIfTargetAge;
    // Nobody can stop at an age already passed; a member's own age is capped by the kernel.
    const notPast = (age: number) => (d.value.applyMemberLens ? age : Math.max(age, Math.round(d.value.anchorAge)));
    if (slider != null && Number.isFinite(slider)) return notPast(Math.round(slider));
    // Untouched slider ⇒ follow the SAVED plan of whatever scope is on screen. Under a member
    // lens that is THAT adult's own targetRetirementAge — `derive().targetRetirementAge` is
    // deliberately the household/primary-earner value, so using it would show one spouse the
    // other's target age (code-review M3).
    const lensedMember = d.value.applyMemberLens
      ? data.value.members.find((m) => m.id === ui.viewingMemberId) ?? null
      : null;
    const fromPlan = lensedMember?.targetRetirementAge ?? d.value.targetRetirementAge;
    return notPast(Number.isFinite(fromPlan) && (fromPlan ?? 0) > 0 ? Math.round(fromPlan as number) : 50);
  });

  const solverLens = computed(() => ({
    isFamilyView: ui.isFamilyView,
    viewingMemberId: ui.viewingMemberId,
    currentFY: ui.currentFY,
    // #176 follow-up: same wall-clock age reference as the main `d` lens above.
    asOfDate: todayIsoLocal(),
  }));

  // ---- QN-5 (T-379): the "how to get there" plan levers ----
  // The catalog is built from the live household + assumptions; the switched-on set lives in
  // `ui.whatIfLevers` (session-only, like the slider). `planBase` is today's plan at the slider
  // age with NO lever applied — the reference every "less to find" is measured against;
  // `activePlan` is the same inputs with the switched-on levers stacked (re-solved, never summed).
  const planLevers = computed(() =>
    buildPlanLevers(data.value, values.value, {
      anchorAge: d.value.anchorAge,
      directPlans: ui.quick?.directPlans ?? null,
      memberLens: d.value.applyMemberLens,
      currentYear: new Date().getFullYear(),
    }),
  );
  const planBase = computed<PlanInputs>(() => ({
    snapshot: data.value,
    assumptions: values.value,
    targetAge: sliderTargetAge.value,
    extraSegments: [],
  }));
  const activePlan = computed<PlanInputs>(() =>
    applyPlanLevers(planBase.value, planLevers.value, new Set(ui.whatIfLevers)),
  );
  /** The switched-on moves stacked on a changed household. */
  const withMoves = (snapshot: typeof h.data) => {
    const plan = applyPlanLevers({ ...planBase.value, snapshot }, planLevers.value, new Set(ui.whatIfLevers));
    return { snapshot: plan.snapshot, assumptions: plan.assumptions, extraContributionSegments: plan.extraSegments };
  };
  /** Each lever ALONE vs today's plan — one full solve per available lever (memoised by Vue). */
  const planLeverEffects = computed(() =>
    evaluatePlanLevers(planBase.value, solverLens.value, planLevers.value),
  );
  /** The age every money figure on the hero is solved at: the slider age, +3 when "retire later" is on. */
  const heroTargetAge = computed<number>(() => activePlan.value.targetAge);

  // One solver run per (household, assumptions, lens, targetAge, levers). Vue caches it, so the
  // slider recomputes only on change. Every number on the hero comes from here — never from a
  // component-local formula (contract §10: no parallel math).
  const requiredContribution = computed<RequiredContributionResult>(() =>
    requiredMonthlyContributionFor({
      snapshot: activePlan.value.snapshot,
      assumptions: activePlan.value.assumptions,
      lens: solverLens.value,
      targetAge: activePlan.value.targetAge,
      extraContributionSegments: activePlan.value.extraSegments,
      // ADR-0006 Phase 1d — the wall clock enters at the composable boundary; the kernel is pure.
      currentYear: new Date().getFullYear(),
    }),
  );

  /** Need and progress for the saved plan of the household (`null`) or of one adult. */
  function planned(memberId: string | null) {
    return plannedProgress({
      snapshot: data.value,
      assumptions: values.value,
      lens: solverLens.value,
      currentYear: new Date().getFullYear(),
      memberId,
      kernel: d.value,
    });
  }
  const savedPlan = computed(() => planned(null));

  /**
   * The need at a given age, for screens that name their own age (Goals). Same solver as the hero,
   * without the bisection, so two screens quoting one age cannot quote two amounts.
   */
  function needAtAge(age: number, memberId: string | null = ui.viewingMemberId): RequiredContributionResult {
    return requiredMonthlyContributionFor({
      snapshot: data.value,
      assumptions: values.value,
      lens: { ...solverLens.value, viewingMemberId: memberId },
      targetAge: age,
      currentYear: new Date().getFullYear(),
      solve: false,
    });
  }

  /** A date past the plan-to age is not a date: nothing is quoted or priced for it. */
  const withinPlanToAge = (age: number) => Number.isFinite(age) && age <= d.value.planToAge;

  /**
   * The amount to show for someone (`null` = the whole household) who stops at `age`, in today's
   * rupees. Without an age there is nothing to price it to, so the caller's today's-prices figure
   * is returned.
   */
  function needAmount(age: number | null | undefined, memberId: string | null, atTodaysPrices: number): number {
    // A member's age is already capped at their own plan-to age by the kernel.
    if (age == null || !Number.isFinite(age) || (memberId === null && !withinPlanToAge(age))) return atTodaysPrices;
    const need = needAtAge(age, memberId);
    return need.hasTarget ? need.needReal : atTodaysPrices;
  }
  /**
   * The household's FIRE number at the age it plans to stop (the slider's, else the saved one):
   * the FIRE screen's figure. Its what-if levers are not applied, as on Goals and What-If.
   */
  const householdPlanAge = computed<number>(() =>
    Math.max(
      d.value.applyMemberLens ? (d.value.targetRetirementAge ?? sliderTargetAge.value) : sliderTargetAge.value,
      Math.round(d.value.anchorAge),
    ),
  );
  // A chosen stop age, not a computed date, so the plan-to cut-off above does not apply.
  const householdNeed = computed<number>(() => {
    const need = needAtAge(householdPlanAge.value, null);
    return need.hasTarget ? need.needReal : d.value.fireNumber;
  });

  /** Progress for the screens that show it for the planned stop age, goals paid on the way counted. */
  const householdPlanProgress = computed<{ percent: number; countsGoals: boolean }>(() => {
    const need = needAtAge(householdPlanAge.value, null);
    const target = need.hasTarget ? need.progressNeedReal : d.value.fireNumber;
    return {
      percent: progressTowards(d.value.fireWithdrawableCorpus, target),
      countsGoals: need.hasTarget && need.progressNeedReal > need.needReal,
    };
  });

  /**
   * The plan for stopping at the age the headline prices. Every card that shows a FIRE number
   * reads this run, so one household and one stop age get one amount. The date is separate.
   */
  const stopAge = householdPlanAge;
  const planRun = computed(() =>
    readNow(derive(data.value, values.value, solverLens.value, {
      currentYear: new Date().getFullYear(),
      targetRetirementAge: stopAge.value,
      npsExitYears: Math.max(0, stopAge.value - d.value.anchorAge),
    })),
  );
  const planParts = computed(() =>
    planRun.value.regularTargetComponentsRealAt(Math.max(0, stopAge.value - d.value.anchorAge)),
  );

  /** The "+3 years → ₹X" slider hint (mockup: "Three more years … Drag to feel it."). */
  const requiredContributionAtTargetPlus3 = computed<RequiredContributionResult>(() =>
    requiredMonthlyContributionFor({
      snapshot: activePlan.value.snapshot,
      assumptions: activePlan.value.assumptions,
      lens: solverLens.value,
      targetAge: activePlan.value.targetAge + 3,
      extraContributionSegments: activePlan.value.extraSegments,
      currentYear: new Date().getFullYear(),
    }),
  );

  /**
   * The same solve at the age today's pace reaches (issue 268): the hero offers that age as the next
   * step only if it really is reachable once re-solved there (SWR and bridge move with the age).
   */
  const reachableTargetAge = computed<number | null>(() => {
    const pace = requiredContribution.value.paceFireAge;
    if (!isAnswerAge(pace, d.value.planToAge, d.value.anchorAge, d.value.olderAgeShift) || pace <= activePlan.value.targetAge) return null;
    if (ui.whatIfLevers.length > 0) return null;
    const at = requiredMonthlyContributionFor({
      snapshot: activePlan.value.snapshot,
      assumptions: activePlan.value.assumptions,
      lens: solverLens.value,
      targetAge: pace,
      extraContributionSegments: activePlan.value.extraSegments,
      currentYear: new Date().getFullYear(),
    });
    const ok = Number.isFinite(at.requiredMonthlyReal) && at.paceFireAge != null && at.paceFireAge <= pace;
    return ok ? pace : null;
  });

  return {
    /** Household corpus against the same need the hero quotes. */
    householdProgressPercent: computed(() => householdProgressTarget.value.percent),
    reachableTargetAge,
    // T-377 (QN-2) — the gap hero's solver + the shared slider age.
    heroTargetAge,
    sliderTargetAge,
    requiredContribution,
    requiredContributionAtTargetPlus3,
    needAtAge,
    needAmount,
    planned,
    savedPlan,
    withinPlanToAge,
    householdNeed,
    householdPlanProgress,
    householdPlanAge,
    stopAge,
    planRun,
    planParts,
    // QN-5 (T-379) — the plan levers + the lever-applied solver inputs.
    planLevers,
    yearsToDateFor,
    planBase,
    activePlan,
    withMoves,
    planLeverEffects,
    solverLens,
    // #81 Phase 3 — the centralized same-scope Financial-Health resolver (member or household).
    memberFinancials,
    // D-2026-06-13-02 — the member-lensed FireHero headline selector (see above).
    heroHeadline,
    applyMemberLens: computed(() => d.value.applyMemberLens),
    lensedMembers: computed(() => d.value.lensedMembers),
    lensedEarners: computed(() => d.value.lensedEarners),
    lensedInvestments: computed(() => d.value.lensedInvestments),
    lensedLiabilities: computed(() => d.value.lensedLiabilities),
    lensedInsurance: computed(() => d.value.lensedInsurance),
    // #66: member-attributable income collections for the Business / Other-Sources screens.
    lensedBusinesses: computed(() => d.value.lensedBusinesses),
    lensedOtherIncome: computed(() => d.value.lensedOtherIncome),
    // #81 Phase 1 — member-attributable expense display (display-only; FIRE total unchanged).
    lensedRecurringExpenses: computed(() => d.value.lensedRecurringExpenses),
    lensedPlannedExpenses: computed(() => d.value.lensedPlannedExpenses),
    lensedMonthlyExpenses: computed(() => d.value.lensedMonthlyExpenses),
    // #81 Phase 2 — standalone individual FIRE per adult + the household−Σ(adults) gap.
    individualFireByMember: computed(() => d.value.individualFireByMember),
    individualFireExpenseGapAnnual: computed(() => d.value.individualFireExpenseGapAnnual),
    householdFireAge: computed(() => {
      const age = d.value.householdFireAge;
      return isAnswerAge(age, d.value.planToAge, d.value.anchorAge, d.value.olderAgeShift) ? age : null;
    }),
    anchorAge: computed(() => d.value.anchorAge),
    targetRetirementAge: computed(() => d.value.targetRetirementAge),
    annualExpensesToday: computed(() => d.value.annualExpensesToday),
    annualIncome: computed(() => d.value.annualIncome),
    annualTax: computed(() => d.value.annualTax),
    annualSavings: computed(() => d.value.annualSavings),
    monthlyContribution: computed(() => d.value.monthlyContribution),
    monthlyShortfall: computed(() => d.value.monthlyShortfall),
    monthlyTakeHome: computed(() => d.value.monthlyTakeHome),
    savingsRate: computed(() => d.value.savingsRate),
    effectiveSWR: computed(() => d.value.effectiveSWR),
    /** The withdrawal rate itself; `effectiveSWR` is the rate spending is priced at. */
    tableSWR: computed(() => d.value.tableSWR),
    planToAge: computed(() => d.value.planToAge),
    fireNumber: computed(() => d.value.fireNumber),
    baseFireNumber: computed(() => d.value.baseFireNumber),
    retirementAnnualExpensesToday: computed(() => d.value.retirementAnnualExpensesToday),
    withdrawalTaxAnnual: computed(() => d.value.withdrawalTaxAnnual),
    taxProfile: computed(() => d.value.taxProfile),
    familyLayer: computed(() => d.value.familyLayer),
    familyLayerCorpus: computed(() => d.value.familyLayerCorpus),
    healthcareReservation: computed(() => d.value.healthcareReservation),
    healthPremiumReserve: computed(() => d.value.healthPremiumReserve),
    healthcareReservationPercent: computed(() => d.value.healthcareReservationPercent),
    variants: computed(() => d.value.variants),
    blendedReturn: computed(() => d.value.blendedReturn),
    // ADR-0006: the household 4-bucket expense basket the FIRE target grows at.
    householdInflation: computed(() => d.value.householdInflation),
    realBlendedReturn: computed(() => d.value.realBlendedReturn),
    realReturnSchedule: computed(() => d.value.realReturnSchedule),
    // ADR-0006: the REAL drift of the FIRE target ((1+basket)/(1+CPI) − 1). This is the BASE
    // leg's drift only — see the component schedule below for the whole target.
    realTargetDriftRate: computed(() => d.value.realTargetDriftRate),
    // ADR-0006 Phase 1c: the whole target as a curve, not a rate. `regularTargetComponentsRealAt(t)`
    // is the today's-₹ target at year `t` split into base / planned-goals / medical reservation
    // (summing to `total`); `effectiveTargetDriftRate` is the single rate that reproduces that
    // curve over the SOLVED horizon, for the few consumers that need one number. Any consumer
    // drawing or perturbing "the target over time" reads one of these — never `realTargetDriftRate`,
    // which now describes only one of the three legs.
    regularTargetComponentsRealAt: computed(() => d.value.regularTargetComponentsRealAt),
    // ADR-0010: dated goals leave the savings on their date.
    goalsPaidNominalAt: computed(() => d.value.goalsPaidNominalAt),
    goalShortfalls: computed(() => d.value.goalShortfalls),
    effectiveTargetDriftRate: computed(() => d.value.effectiveTargetDriftRate),
    effectiveTargetGrowthNominal: computed(() => d.value.effectiveTargetGrowthNominal),
    // ADR-0007 / gh #185 — the income path's effective real inflow growth (the acceleration card /
    // lever bands read this instead of the retired `householdSavingsStepUpPercent`).
    effectiveInflowRealGrowthPercent: computed(() => d.value.effectiveInflowRealGrowthPercent),
    // ADR-0007 / gh #185 — the SECOND number ("or 42 if your 12% hikes continue"). Never the
    // headline: `expectedFireAgeBasis` is null when no earner typed a hike% above the conservative
    // default, in which case the UI shows ONE number.
    expectedFireAge: computed(() => d.value.expectedFireAge),
    expectedFireAgeBasis: computed(() => d.value.expectedFireAgeBasis),
    // ADR-0006: the REAL (today's-₹) corpus-inflow schedule the headline was solved with.
    householdContributionSchedule: computed(() => d.value.householdContributionSchedule),
    bandContributionSchedule: computed(() => d.value.bandContributionSchedule),
    // ADR-0006: the NOMINAL triple the headline solver actually ran on. Exposed so the stress
    // scenarios (and any other consumer) re-use it instead of rebuilding a second, differently-
    // framed model of the same plan.
    nominalContributionSchedule: computed(() => d.value.nominalContributionSchedule),
    expectedReturnSchedule: computed(() => d.value.expectedReturnSchedule),
    portfolioVolatility: computed(() => d.value.portfolioVolatility),
    // Canonical per-bucket corpus weights (₹) backing blendedReturn/portfolioVolatility — the basis
    // the obj-2 acceleration composable must use for risk-notch equity headroom + perturbed σ (gh-48).
    returnWeights: computed(() => d.value.returnWeights),
    // #18 Monte Carlo headline confidence band — LAZY (Vue computed only runs the
    // simulation when a consumer reads it, e.g. FireHero). Same real frame as the
    // corrected headline so p50 ≈ the deterministic years-to-FIRE. The MC tapers its
    // per-year MEAN along the GLIDE schedule (#24 Part 1) so p50 converges to the headline
    // for glide-ON households; meanReturn stays as the scalar fallback (glide-OFF resolves
    // identically). #24 Part 2: HISTORY-FED block-bootstrap — passing the real Indian-equity
    // series swaps the IID draw for circular-block sampling of standardized historical
    // deviations (location-scaled to this household's mean+vol), so the band now carries the
    // REAL return shape + serial structure (mean-reversion) of Indian equity since 1991 —
    // measured tighter-or-equal to IID, not heavier (the lognormal's fat tail was an
    // artifact); surfaced as the "history-informed" disclosure.
    //
    // ADR-0006 Phase 1d: the argument object is built by `headlineBandInputs` — the ONE builder
    // the digest's MC age and the plausibility lock also use. Three hand-assembled copies of the
    // same call had already drifted apart (the digest was a whole leg behind, the "mirrors
    // production" spec was mirroring nothing); a shared builder makes that impossible rather than
    // re-detectable. The rationale for each field lives on the builder.
    monteCarlo: computed(() => runMonteCarloFire(headlineBandInputs(d.value))),
    annualEpfVpfContribution: computed(() => d.value.annualEpfVpfContribution),
    householdMarginalRate: computed(() => d.value.householdMarginalRate),
    epfAfterTaxReturn: computed(() => d.value.epfAfterTaxReturn),
    yearsToRegular: computed(() => d.value.yearsToRegular),
    salaryStops: computed(() => d.value.salaryStops),
    olderAgeShift: computed(() => d.value.olderAgeShift),
    earnsPast60: computed(() => d.value.earnsPast60),
    assumesAllKeepWorking: computed(() => d.value.assumesAllKeepWorking),
    corpusOnlyYearsToRegular: computed(() => d.value.corpusOnlyYearsToRegular),
    bridgeCoverage: computed(() => d.value.bridgeCoverage),
    drawsDownBeforeDate: computed(() => d.value.drawsDownBeforeDate),
    dateHeld: computed(() => d.value.dateHeld),
    waitsForAge: computed(() => d.value.waitsForAge),
    /** The plan behind the date: what stress tests and levers must measure against. */
    latePlan: computed(() => d.value.latePlan),
    soonerPlan: computed(() => d.value.soonerPlan),
    datePlan: computed(() => d.value.latePlan ?? d.value),
    dateCondition: condition,
    propertyAssumed: computed(() => d.value.propertyAssumed),
    yearsToLean: computed(() => d.value.yearsToLean),
    yearsToFat: computed(() => d.value.yearsToFat),
    chartStopAge: computed(() => d.value.chartStopAge),
    projection: computed(() => d.value.projection),
    // #139 — chart-owned real/nominal toggle. The chart passes its local `showRealTerms`
    // ref; OFF returns the projection byte-identical, ON returns today's-₹ values. Deflator
    // is live GENERAL CPI (`values.value.inflation`), never householdInflation (#20). Crossover
    // markers still read `crossovers` (unchanged) — deflation provably preserves the year.
    deflateProjection: (real: boolean): ProjectionPoint[] =>
      deflateProjectionPoints(d.value.projection, values.value.inflation, real),
    crossovers: computed(() => d.value.crossovers),
    progressPercent: computed(() => d.value.progressPercent),
    fyTax: computed(() => d.value.fyTax),
    householdTaxRecommendation: computed(() => d.value.householdTaxRecommendation),
    // #87 round 1 — the per-assessee returns behind `annualTax`, so /tax-planning renders the
    // kernel's figure (same pinned asOfDate, same member lens) instead of re-deriving it.
    perAssesseeTax: computed(() => d.value.perAssesseeTax),
    // Preserved as a function for the original call-site API (NudgeStack).
    estimatedDeductionsForOld: () => d.value.estimatedDeductionsForOld,
    totalCorpus: computed(() => d.value.totalCorpus),
    totalLiabilitiesValue: computed(() => d.value.totalLiabilitiesValue),
    // Member-scoped twins for the dashboard section-card headlines — re-scope under "Viewing as
    // <member>" so the displayed VALUE matches the lensed instrument/loan COUNT (default-lens =
    // household value, byte-identical). The FIRE number/hero keeps the household totalCorpus above.
    lensedTotalCorpus: computed(() => d.value.lensedTotalCorpus),
    lensedTotalLiabilitiesValue: computed(() => d.value.lensedTotalLiabilitiesValue),
    npsAnnuityIncome: computed(() => d.value.npsAnnuityIncome),
    fireWithdrawableCorpus: computed(() => d.value.fireWithdrawableCorpus),
    // Whole-household income/tax for the cashflow / financial-health charts — they mix income with
    // HOUSEHOLD expenses/savings/tax, so they MUST read the household income (not the lensed display)
    // to avoid a spurious negative surplus under a member lens (#23 HIGH follow-up).
    householdAnnualIncome: computed(() => d.value.householdAnnualIncome),
    householdAnnualTax: computed(() => d.value.householdAnnualTax),
  };
}
