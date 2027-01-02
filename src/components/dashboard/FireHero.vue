<script setup lang="ts">
import { isAskedProperty, isSpendable } from "@/lib/let-property";
import { isAnswerAge, latestStopAge } from "@/lib/latest-stop-age";
import { typedMonthly } from "@/lib/money-pots";
import DateCondition from "@/components/shared/DateCondition.vue";
import { epsShareAnnualFor } from "@/lib/eps-pension";
import { isReached } from "@/lib/stress-test";
import { ENOUGH_AS_SAVING_CLAUSE, PRESCRIPTION_GROWTH_CLAUSE } from "@/lib/required-contribution";
/**
 * FireHero — the Option-D verdict hero (design SSOT:
 * docs/design/2026-06-10-fire-dashboard-redesign/option-d-merged.html).
 *
 * Anatomy: eyebrow → big FIRE age → subline (years/date · honest confidence range ·
 * conditional "since you were away" delta) → 3-slot KPI strip (Vs your plan / Corpus
 * progress / Biggest win) → compact stats line. Tint follows the plan-variance verdict
 * tone (resolveHeroTone): ahead/on-track = success, behind = warning, no-baseline =
 * the neutral fire-orange gradient. Red is never a hero state.
 *
 * Honesty invariants kept from the pre-Option-D hero (relocation, zero data loss):
 * confidence band (#18) non-removable; bridge-gated headline subline (#15); the
 * household-primary headline (#22/#66) — same useFireDerive fields as before.
 */
import { nextTick, computed, onMounted, ref, watch } from "vue";
import { useRoute, RouterLink } from "vue-router";
import { useDisplay } from "vuetify";
import { createReusableTemplate } from "@vueuse/core";
import { householdTargets, undoStillApplies, type TargetUndo } from "@/lib/set-target-undo";
import { useFireDerive } from "@/lib/useFireDerive";
import { todayIsoLocal } from "@/lib/as-of-date";
import { planYearOf } from "@/lib/derive";
import { billsStillRunning } from "@/lib/running-bills";
import { useHouseholdStore } from "@/stores/household";
import { quickPlanMayCountPfTwice, quickPlanMayHoldDepositsAsPpf } from "@/lib/quick-number";
import { isAdultRole } from "@/types/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore, SHARED_TARGET_AGE_MIN, SHARED_TARGET_AGE_MAX } from "@/stores/ui";
import { usePlanBaseline } from "@/composables/usePlanBaseline";
import { computePlanVariance } from "@/lib/plan-variance";
import { useAcceleration } from "@/composables/useAcceleration";
import { useLifecycleDigest } from "@/composables/useLifecycleDigest";
import { resolveHeroTone, resolveGapTone } from "@/lib/dashboard-verdict";
import { ageRangeText, describeFireConfidenceBand } from "@/lib/fire-confidence-band";
import { MAX_PROJECTION_YEARS } from "@/lib/monte-carlo";
import { formatINRCompact } from "@/lib/formatters";
import { jointShareFor } from "@/lib/tax-deductions";
import { memberDifferenceLine } from "@/lib/member-view-copy";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import {
  expectedHeadlineCopy,
  feasibilityNoteCopy,
  EXPECTED_HEADLINE_CAVEAT,
} from "@/lib/fire-milestone-copy";
import InfoTip from "@/components/shared/InfoTip.vue";
import SavingsPathChart from "@/components/dashboard/viz/SavingsPathChart.vue";
import QuickExplainer from "@/components/quick/QuickExplainer.vue";
import RateTable from "@/components/dashboard/RateTable.vue";
import WhatChangesNumber from "@/components/dashboard/WhatChangesNumber.vue";
import SalaryStopNotes from "@/components/dashboard/SalaryStopNotes.vue";

const fire = useFireDerive();
const h = useHouseholdStore();
const a = useAssumptionsStore();
const ui = useUiStore();

// Whose ages the household figures are counted in: the first earner's, as in derive().
const agesOwner = computed(() => {
  if (hh.value.isMember) return "";
  const adults = h.data.members.filter((m) => isAdultRole(m.role));
  return adults.length > 1 ? (h.earners[0]?.name ?? "") : "";
});
// Property other than the home counts towards the target, but cannot be spent without selling.
const otherProperty = computed(() =>
  fire.memberFinancials.value.scopedInvestments
    .filter((i) => isAskedProperty(i) && isSpendable(i, fire.propertyAssumed.value ?? "Sell"))
    .reduce((s, i) => s + Math.max(0, i.value), 0),
);

// ---- Headline (age + when) ----
// D-2026-06-13-02: the headline reads the ONE member-lensed selector. On the default
// "Whole household" view hh carries exactly today's household fields (byte-identical);
// under "Viewing as <member>" it carries that adult's honest individual FIRE (option B —
// the household-only sub-parts below are hidden and the member caveat renders instead).
const hh = computed(() => fire.heroHeadline.value);
// ADR-0010: say when goals come out of the savings before the age shown, and when they cannot.
const goalsOnWayAmount = computed(() => req.value.progressNeedReal - req.value.needReal);
const quickPfRecheck = computed(() => quickPlanMayCountPfTwice(h.data));
const quickDepositRecheck = computed(() => quickPlanMayHoldDepositsAsPpf(h.data));
const goalsInProgressTarget = computed(
  () => !hh.value.isMember && req.value.progressNeedReal > req.value.needReal,
);
const unpaidGoal = computed(() => (hh.value.isMember ? undefined : fire.goalShortfalls.value[0]));

// Household view only: a member's own plan does not stop another salary.
// Nothing to say once the money is already enough.
const { xs } = useDisplay();
const [DefineAgeSlider, AgeSlider] = createReusableTemplate();
const salaryStops = computed(() =>
  hh.value.isMember || fire.yearsToRegular.value <= 0 ? [] : fire.salaryStops.value,
);

/** "This counts on Asha earning until 64", or nothing where nobody is needed past 60. */
const pastRetirement = computed(() => {
  const who = fire.earnsPast60.value.map((p) => `${p.name || "your partner"} earning until ${p.untilAge}`);
  return who.length ? `This counts on ${who.join(" and ")}. Most jobs end at about 60.` : "";
});

const planReaches = computed(() =>
  isReached(fire.yearsToRegular.value, fire.planToAge.value - fire.anchorAge.value),
);

const finiteYears = computed(() => Number.isFinite(hh.value.yearsToFire));
// "Achieved" is a household-plan verdict — under a member lens the headline renders the
// member's age (their current age when already covered), not the household congratulation.
const achieved = computed(
  () => !hh.value.isMember && finiteYears.value && hh.value.yearsToFire <= 0 && !fire.dateCondition.value,
);
// Member year uses ROUND so it stays coherent with individualFireAge (= round(anchor + raw),
// integer anchor) — pairing a ceil'd year with a rounded age drifts by 1 for fractional years
// (the #33 round-vs-ceil class). Household keeps ceil (byte-identical with householdFireAge).
// Member savings rate for the corpus-KPI sub — same-scope with the member headline
// (the household savingsRate beside an individual target would mix scopes).
const savingsRateDisplay = computed(() =>
  hh.value.isMember ? fire.memberFinancials.value.savingsRatePercent : fire.savingsRate.value,
);

// Why this adult's figure is not the household's, in one line.
const memberWhy = computed(() => {
  const id = ui.viewingMemberId;
  if (!hh.value.isMember || !id) return "";
  return memberDifferenceLine({
    name: hh.value.memberName ?? "this member",
    share: jointShareFor(h.data, id, a.values.householdSplitPercent ?? 50),
    stopAge: fire.heroTargetAge.value,
    householdStopAge: fire.householdPlanAge.value,
  });
});
// A member's date is solved at their own return; the household figure is the household's.
const returnShown = computed(() => {
  const own = fire.individualFireByMember.value.find((m) => m.memberId === ui.viewingMemberId);
  return hh.value.isMember && own ? own.nominalReturn : fire.blendedReturn.value;
});

// The plan's own assumption about where unentered saving goes matters to the date, so it is said.
const savingNotPlaced = computed(() => {
  if (hh.value.isMember) return false;
  const entered = h.data.investments.reduce((s, i) => s + typedMonthly(i), 0);
  return fire.monthlyContribution.value > entered + 500;
});

// ---- #18 Monte Carlo confidence band (NON-REMOVABLE honesty surface) ----
// Compact range in the subline (mockup: "most likely 48–62 allowing for markets");
// the full history-informed disclosure stays one hover away in the tooltip. The
// never-reached sentinel is never rendered as a literal age (fire-confidence-band rule).
const band = computed<{ offChart: boolean; text: string } | null>(() => {
  // The MC band models the HOUSEHOLD plan — hidden under a member lens (option B). The
  // early return also keeps the lazy Monte Carlo from running while lensed.
  if (hh.value.isMember) return null;
  if (!finiteYears.value || fire.yearsToRegular.value <= 0) return null;
  const mc = fire.monteCarlo.value;
  if (!mc || !Number.isFinite(mc.p10Years) || !Number.isFinite(mc.p90Years)) return null;
  const p10 = Math.ceil(mc.p10Years);
  const p90 = Math.ceil(mc.p90Years);
  const anchor = fire.anchorAge.value;
  const hasAge = Number.isFinite(anchor);
  if (p90 >= MAX_PROJECTION_YEARS) {
    return {
      offChart: true,
      text:
        p10 >= MAX_PROJECTION_YEARS
          ? "markets swing — most scenarios don't reach FIRE within a working lifetime at your current savings"
          : `markets swing — lucky markets could bring FIRE in ~${p10} yrs, unlucky ones beyond your horizon`,
    };
  }
  return {
    offChart: false,
    text: hasAge ? ageRangeText(anchor + p10, anchor + p90, latestStopAge(fire.planToAge.value, fire.olderAgeShift.value)) : `${p10}–${p90} yrs out`,
  };
});
const fullBandCopy = computed(() =>
  describeFireConfidenceBand(
    fire.monteCarlo.value,
    fire.yearsToRegular.value,
    fire.anchorAge.value,
    fire.planToAge.value,
    fire.olderAgeShift.value,
  ),
);

// #15 bridge: when the liquid-runway bridge pushes the headline FIRE age later than the
// corpus-only adequacy age, surface BOTH so the honest headline doesn't hide it.
const bridgeSubline = computed(() => {
  // Household-only (the bridge models the household's locked money) — hidden under a member lens.
  if (hh.value.isMember) return null;
  const bc = fire.bridgeCoverage.value;
  if (!bc || bc.covered) return null;
  if (!isAnswerAge(bc.effectiveFireAge, fire.planToAge.value, fire.anchorAge.value, fire.olderAgeShift.value)) return null;
  return `Corpus target is reached at age ${bc.corpusOnlyFireAge} — but locked savings (PPF / NPS / pre-tax) keep your money from being fully spendable then, so sustainable FIRE is age ${bc.effectiveFireAge}.`;
});

// ---- "Since you were away" delta (folded in from LifecycleDigestCard, same logic) ----
// The hero is also the WhatsApp lifecycle nudge's deep-link landing (?digest=open +
// the #lifecycle-digest anchor) now that the standalone card is off this page.
const route = useRoute();
// v-card template ref resolves to the component instance — unwrap $el for the DOM node.
const heroEl = ref<{ $el?: HTMLElement } | null>(null);
const digest = useLifecycleDigest();
onMounted(() => {
  digest.ensureBaseline();
  if (route.query.digest === "open") {
    heroEl.value?.$el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
});
const deltaClass = computed(() => (digest.accentColor.value === "success" ? "text-success" : "text-warning"));

// ---- KPI slot 1: Vs your plan (plan-variance #138) ----
const { baseline, lockedPlan, lockBaseline } = usePlanBaseline();
// A baseline whose stored yearsToFire is not a finite number can't support ANY verdict: an
// Infinity captured pre-guard JSON-round-trips to null, and (null − current)×12 coerces to a
// finite-but-FABRICATED "behind" claim (code-review H1, 2026-06-10). Validate at the seam.
// A locked plan worked out by an older calculation is never differenced against today's: the gap
// would be our change, shown as the user's. usePlanBaseline re-works it; until it can, we pause.
const comparisonPaused = computed(() => !!lockedPlan.value && !baseline.value);
const baselineUsable = computed(
  () => !!baseline.value && Number.isFinite(baseline.value.yearsToFire),
);
const variance = computed(() => {
  if (!baseline.value || !baselineUsable.value) return null;
  return computePlanVariance({
    baseline: baseline.value,
    household: h.data,
    currentAssumptions: a.values,
    lens: {
      isFamilyView: ui.isFamilyView,
      viewingMemberId: ui.viewingMemberId,
      currentFY: ui.currentFY,
      asOfDate: todayIsoLocal(),
    },
    nowMs: Date.now(),
    // ADR-0006 Phase 1d — the wall clock enters at the component boundary; the kernel is pure.
    currentYear: new Date().getFullYear(),
  });
});
// Non-finite delta (e.g. the plan became unprojectable) → null → the no-claim tone; never
// render a sentinel as a literal number (the fire-confidence-band rule, applied here too).
const heroTone = computed(() => {
  const d = variance.value?.fireDateDeltaMonths;
  return resolveHeroTone({
    hasBaseline: !!baseline.value,
    fireDateDeltaMonths: d != null && Number.isFinite(d) ? d : null,
  });
});
// Tint class — neutral whenever there is no finite date to make a verdict about, AND under a
// member lens (the verdict tones depend on the household plan-variance, hidden while lensed).
const toneClass = computed(() => {
  if (hh.value.isMember) return "fire-hero--no-baseline";
  return finiteYears.value ? `fire-hero--${heroTone.value}` : "fire-hero--no-baseline";
});

const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const lockedOn = computed(() => (lockedPlan.value ? dayOf(lockedPlan.value.capturedAt) : ""));
const planSlot = computed(() => {
  if (!lockedPlan.value) return null;
  if (!baseline.value) {
    return { cls: "", value: "—", sub: `paused: our calculation changed. Your plan of ${lockedOn.value} is kept` };
  }
  const d = variance.value?.fireDateDeltaMonths;
  // Guarded for display: heroTone already falls back to "no-baseline" (the "—" branch below)
  // whenever d is non-finite, so m is only ever rendered for a real, finite claim.
  const m = d != null && Number.isFinite(d) ? Math.abs(Math.round(d)) : 0;
  // After a calculation change, progress counts from the re-worked copy; say so.
  const since = baseline.value === lockedPlan.value
    ? ""
    : `measured from ${dayOf(baseline.value.capturedAt)}, after our calculation changed. Your plan of ${lockedOn.value} is kept`;
  switch (heroTone.value) {
    case "ahead":
      return { cls: "text-success", value: `▲ ${m} mo ahead`, sub: since || `vs the plan you locked ${lockedOn.value}` };
    case "behind":
      return { cls: "text-warning", value: `▼ ${m} mo behind`, sub: since || `vs the plan you locked ${lockedOn.value}` };
    case "on-track":
      return { cls: since ? "" : "text-success", value: since ? "Restarted" : fire.dateCondition.value ? "Same date" : "✓ On track", sub: since || `right on the plan you locked ${lockedOn.value}` };
    default:
      // Baseline exists but the delta is indeterminate — make no claim (rule 20/31).
      return { cls: "", value: "—", sub: `plan locked ${lockedOn.value}` };
  }
});

// ---- KPI slot 3: Biggest win available (#48 — reuses the card's ranking, never re-ranks) ----
const accel = useAcceleration();
const reachableWins = computed(() => accel.rankedLevers.value.filter((l) => l.reachable && l.deltaYears > 0));
const topWin = computed(() => reachableWins.value[0] ?? null);
const moreWinsCount = computed(() => Math.max(0, reachableWins.value.length - 1));
// When the accessible-money bridge sets the date, per-lever scalar deltas overstate the real
// saving (rule 31) — the slot then points at the binding constraint instead of a number.
const bridgeBinding = computed(() => accel.bridgeBinding.value);
const showWinSlot = computed(() => bridgeBinding.value || topWin.value !== null);

// ================= T-377 (QN-2): the gap hero =================
// Design SSOT: docs/design/2026-08-27-quick-number-gap-hero/option-c-merged.html.
// The headline is now the age the user WANTS ("To retire at 50 you'll need ₹X"); the
// current-pace age is demoted to the honest annotation below the slider. EVERY number here
// comes from `useFireDerive().requiredContribution` (which solves through derive()) — this
// component computes no money of its own (contract §10: no parallel math).
// The hero's own floor: never below the shared minimum, never at-or-below the user's age
// (dragging to an age you have already passed cannot produce an honest plan — code-review L3).
const HERO_AGE_MIN = computed(() => {
  // The lensed adult's own age (the solver's `anchorAgeUsed`), never the household anchor —
  // otherwise a younger spouse loses valid positions and an older one can drag below their own
  // current age (FinTech re-review E2).
  const anchor = req.value.anchorAgeUsed;
  return Number.isFinite(anchor) ? Math.max(SHARED_TARGET_AGE_MIN, Math.round(anchor) + 1) : SHARED_TARGET_AGE_MIN;
});
const HERO_AGE_MAX = SHARED_TARGET_AGE_MAX;

const req = computed(() => fire.requiredContribution.value);
const reqPlus3 = computed(() => fire.requiredContributionAtTargetPlus3.value);

/**
 * The committed slider age — the value every money figure on the card is solved at. Reads the
 * SAME `ui.whatIfTargetAge` field /fire-goals/what-if writes.
 */
const targetAge = computed<number>(() => fire.heroTargetAge.value);
const runningBill = computed(() =>
  hh.value.isMember
    ? null
    : billsStillRunning(
        h.data.expenses.recurring,
        // The kernel's year frame, not the calendar's: before a birthday they differ by one.
        planYearOf(h.data, todayIsoLocal(), new Date().getFullYear()),
        targetAge.value - fire.anchorAge.value,
      ),
);

/**
 * The thumb's live position. The slider is bound to this local ref and only COMMITS to the
 * store on release (`@end`), because each committed value costs ~30 full `derive()` runs
 * (the solver bisects, plus the +3 hint) — binding v-model straight to the store re-solved on
 * every integer the thumb crossed and janked the drag (code-review M6). The thumb still moves
 * at 60fps; the numbers land the moment the user lets go.
 */
// The thumb follows the SLIDER age (what the user dragged); the headline may sit +3 above it
// while the "retire 3 years later" move is switched on (QN-5) — the two are deliberately distinct.
const sliderAge = ref<number>(fire.sliderTargetAge.value);
watch(
  () => fire.sliderTargetAge.value,
  (v) => {
    sliderAge.value = v;
  },
);
/**
 * True only while a pointer drag is in flight. A keyboard user (arrow keys) or a click on the
 * track never fires `@end`, so gating the commit on `@end` alone would leave the numbers frozen
 * for anyone not using a mouse — an a11y regression the perf fix must not introduce.
 */
const dragging = ref(false);

function commitSliderAge(v: number | number[]) {
  dragging.value = false;
  const n = Array.isArray(v) ? v[0] : v;
  ui.setWhatIfTargetAge(n, HERO_AGE_MIN.value);
}

/** Keyboard / track-click: commit immediately. Pointer drag: wait for release (`@end`). */
function onSliderInput(v: number | number[]) {
  const n = Array.isArray(v) ? v[0] : v;
  sliderAge.value = n;
  if (!dragging.value) ui.setWhatIfTargetAge(n, HERO_AGE_MIN.value);
}
/** True once the user has dragged away from their saved plan (enables "Set as my target"). */
const sliderMoved = computed(
  () => ui.whatIfTargetAge != null && ui.whatIfTargetAge !== fire.targetRetirementAge.value,
);

/**
 * The two rates the frame note names, guarded so a non-finite assumption can never render as "NaN%"
 * (rule 31 / defensive-coding). Both are read live from the kernel — hard-coding either would let
 * the copy drift from a user who edited their buckets.
 */
const basketPct = computed(() => {
  const v = fire.householdInflation.value;
  return (Number.isFinite(v) ? v * 100 : DEFAULT_ASSUMPTIONS.inflation * 100).toFixed(1);
});
const generalPct = computed(() => {
  const v = a.values.inflation;
  return (Number.isFinite(v) ? v * 100 : DEFAULT_ASSUMPTIONS.inflation * 100).toFixed(0);
});

const requiredFinite = computed(
  () => req.value.enoughAsSaving || Number.isFinite(req.value.requiredMonthlyReal),
);

/**
 * ADR-0006 item 4 — the first-class "unreachable at these assumptions" state.
 *
 * The #20 mistake this exists to prevent was bending the kernel until it printed a reachable
 * number. The kernel is now allowed to say "no monthly amount closes this", and the hero has to
 * carry that honestly instead of leaving the user with a bare "Move the age" tile and a headline
 * that still reads like a plan.
 *
 * Two independent honest signals, either of which means the target age is not achievable on the
 * assumptions in force:
 *   - `requiredMonthlyReal` is Infinity — the solver found no feasible monthly amount, either
 *     because the target is beyond the ceiling or because there is no take-home headroom left
 *     (`required-contribution.ts`, the `!reaches(hi)` and `hi <= 0` branches);
 *   - `paceFireAge` is null — today's pace never reaches the number inside the plan horizon.
 * `solved` gates both: on a `solve: false` run `requiredMonthlyReal` is Infinity by construction
 * and is explicitly NOT a verdict, so treating it as one would fabricate the state.
 */
const unreachableAtAssumptions = computed(
  () =>
    req.value.hasTarget &&
    req.value.solved &&
    (!requiredFinite.value || req.value.paceFireAge == null),
);
const pensionShareMonthly = computed(() =>
  Math.round(h.data.members.reduce((sum, m) => sum + epsShareAnnualFor(m), 0) / 12),
);
/** True when the unreachable block already says that today's pace never gets there. */
const paceAlreadySaid = computed(
  () =>
    unreachableAtAssumptions.value &&
    !fire.reachableTargetAge.value &&
    withinPlan(req.value.paceFireAge) == null,
);
/** The action question: does the user have to put MORE in every month than they do today? */
const mustInvestMore = computed(
  () =>
    !req.value.enoughAsSaving &&
    (!requiredFinite.value || req.value.requiredMonthlyReal > req.value.currentMonthlyReal),
);
const gapTone = computed(() => resolveGapTone(req.value.gapReal));

/**
 * The honest caveat on any prescription above today's savings: the extra has to come out of
 * spending, and cutting spending would ALSO lower the FIRE number — which this solver does not
 * re-solve (it holds today's expenses fixed). So such an amount is CONSERVATIVE, never
 * optimistic, and the user is told where it would have to come from (FinTech review HIGH-4).
 */
const feasibilityNote = computed<string | null>(() =>
  // gh #218 round 2 — the copy AND the basis of the comparison live in `fire-milestone-copy.ts`.
  // The over-the-line test uses the solver's own ceiling (`feasibleMonthlyCeilingReal`), not the
  // cash take-home: the prescription is PF-inclusive, cash is not, and mixing the two made an
  // affordable amount read as unaffordable across the whole PF-wide band.
  feasibilityNoteCopy({
    requiredMonthlyReal: req.value.requiredMonthlyReal,
    feasibleMonthlyCeilingReal: req.value.feasibleMonthlyCeilingReal,
    monthlyTakeHome: hh.value.monthlyTakeHome,
    monthlyPfSaved: req.value.monthlyPfSavedReal,
    mustInvestMore: mustInvestMore.value,
    formatCurrency: formatINRCompact,
  }),
);
// The label MUST come from the same horizon the amount was inflated over — re-deriving it here
// from the household anchor made the year disagree with the rupees under a member lens
// (FinTech re-review E1; contract §10 "no parallel math" applies to labels too).
const needYear = computed(() => new Date().getFullYear() + req.value.yearsToTarget);

/** "+3 years → ₹X/month" — the mockup's "Drag to feel it" hint. */
const plus3Hint = computed(() => {
  const r = reqPlus3.value.requiredMonthlyReal;
  if (reqPlus3.value.enoughAsSaving) {
    return `Three more years (to ${targetAge.value + 3}) and today's investing is enough, ${ENOUGH_AS_SAVING_CLAUSE}.`;
  }
  if (!Number.isFinite(r) && reqPlus3.value.shortInBadStart) {
    return `At ${targetAge.value + 3} the money would still run short if markets fall as you stop.`;
  }
  if (!Number.isFinite(r)) {
    return `Three more years (to ${targetAge.value + 3}) still wouldn't be enough at any realistic monthly amount.`;
  }
  return `Three more years (to ${targetAge.value + 3}) → ${formatINRCompact(r)}/month.`;
});

/** Gut-feel comparison — only when the /quick path actually recorded a guess (QN-1 writes it). */
const guessLine = computed(() => {
  const guess = ui.quick?.guess;
  if (!guess || !Number.isFinite(guess) || guess <= 0 || req.value.needReal <= 0) return null;
  const ratio = req.value.needReal / guess;
  const verdict =
    ratio > 1.15
      ? `— ${ratio.toFixed(1)}× more, and that's normal`
      : ratio < 0.85
        ? "— you were on the cautious side"
        : "— good instinct";
  return `Your gut said ${formatINRCompact(guess)} · the math says ${formatINRCompact(req.value.needReal)} ${verdict}.`;
});

// A later age than the limit is no date: say it is not reached, as Reports and What-If do.
const withinPlan = (age: number | null) => (isAnswerAge(age, fire.planToAge.value, hh.value.anchorAge, hh.value.isMember ? 0 : fire.olderAgeShift.value) ? age : null);

/** " by age 70", or nothing for someone already that old. */
const olderBy = () => (hh.value.isMember ? 0 : fire.olderAgeShift.value);
const byLatest = computed(() => {
  const latest = latestStopAge(fire.planToAge.value, olderBy());
  return hh.value.anchorAge < latest ? ` by age ${latest}` : "";
});

/** The DEMOTED current-pace annotation (what the headline used to claim). */
const paceLine = computed(() => {
  const pace = withinPlan(req.value.paceFireAge);
  // The "do this" tile shows an amount only when there is one and it is more than today's.
  const showsAmount = requiredFinite.value && mustInvestMore.value;
  if (pace == null) {
    const close = showsAmount ? ` — the "do this" amount is what closes it` : "";
    const raw = req.value.paceFireAge;
    // The slider goes past the limit: do not deny what the chosen age already covers.
    if (!showsAmount && raw != null && raw <= targetAge.value)
      return `At today's pace you would get there only after age ${latestStopAge(fire.planToAge.value, olderBy())}, later than we count as a plan.`;
    return `At today's pace you would <b>not</b> reach this number${byLatest.value}${close}.`;
  }
  if (pace <= targetAge.value) {
    const early = targetAge.value - pace;
    return early === 0
      ? `At today's pace you'd get there right on time, at <b>${pace}</b>.`
      : `At today's pace you'd get there at <b>${pace}</b> — ${early} year${early === 1 ? "" : "s"} early.`;
  }
  const late = pace - targetAge.value;
  // With no monthly amount on the "do this" tile, there is nothing to point at.
  const close = showsAmount ? ` The "do this" amount closes that gap.` : "";
  return `At today's pace you'd get there at <b>${pace}</b> — <b>${late} year${late === 1 ? "" : "s"} later</b> than you'd like.${close}`;
});

/**
 * ADR-0007 / gh #185 step 5 — the SECOND ("expected") headline number: "· 42 if your 12% hikes
 * continue". Household-only (the kernel's expected run is a household projection, same scope as
 * `paceFireAge`/`req.value.paceFireAge` — the conservative age this second number extends, never
 * replaces). Null (renders nothing) unless `expectedFireAgeBasis` says some earner's own hike beats
 * the conservative default — the kernel (`derive.ts`) is the only place that decision is made.
 */
const expectedPaceCopy = computed(() =>
  hh.value.isMember
    ? null
    : expectedHeadlineCopy(req.value.paceFireAge, fire.expectedFireAge.value, fire.expectedFireAgeBasis.value),
);
const expectedHeadlineCaveat = EXPECTED_HEADLINE_CAVEAT;

/** Persist the dragged age as the real plan (the only write the slider can make). */
function setAsMyTarget() {
  const age = targetAge.value;
  // Under "Viewing as <member>" the card is about THAT adult — writing every earner's target
  // would silently rewrite the other spouse's plan from a button labelled with one name
  // (code-review M2). On the household view, all earners share the household target.
  const writes = hh.value.isMember
    ? [{ id: ui.viewingMemberId as string, targetRetirementAge: age }]
    : householdTargets(h.earners, age);
  const saved = {
    age,
    slider: ui.whatIfTargetAge,
    delayOn: ui.whatIfLevers.includes("delay-3"),
    targets: writes.map((w) => ({
      id: w.id,
      targetRetirementAge: h.data.members.find((m) => m.id === w.id)?.targetRetirementAge,
      setTo: w.targetRetirementAge,
    })),
    viewing: ui.viewingMemberId,
  };
  for (const w of writes) h.updateMember(w.id, { targetRetirementAge: w.targetRetirementAge });
  ui.setWhatIfTargetAge(null); // follow the plan again now that the plan IS this age
  // The delay move is now baked into the saved age — switching it off keeps the headline honest.
  if (saved.delayOn) ui.toggleWhatIfLever("delay-3");
  undo.value = saved;
  focusLater('[data-testid="hero-undo-target"]');
}
/** What "Set as my target" replaced, until something it would put back is changed. */
const undo = ref<TargetUndo | null>(null);
function undoSetTarget() {
  const saved = undo.value;
  if (!saved) return;
  undo.value = null;
  for (const t of saved.targets) h.updateMember(t.id, { targetRetirementAge: t.targetRetirementAge });
  if (saved.delayOn && !ui.whatIfLevers.includes("delay-3")) ui.toggleWhatIfLever("delay-3");
  ui.setWhatIfTargetAge(saved.slider, HERO_AGE_MIN.value);
  focusLater('[data-testid="hero-age-slider"] [role="slider"]');
}
watch(
  () =>
    !undo.value ||
    undoStillApplies(undo.value, {
      slider: ui.whatIfTargetAge,
      delayOn: ui.whatIfLevers.includes("delay-3"),
      viewing: ui.viewingMemberId,
      members: h.data.members,
    }),
  (applies) => {
    if (!applies) undo.value = null;
  },
);
function focusLater(selector: string) {
  void nextTick(() => document.querySelector<HTMLElement>(selector)?.focus());
}
function stepAge(by: number) {
  // A saved age can already sit outside the slider's limits: a button at its limit does nothing.
  if (by < 0 ? sliderAge.value <= HERO_AGE_MIN.value : sliderAge.value >= HERO_AGE_MAX) return;
  ui.setWhatIfTargetAge(sliderAge.value + by, HERO_AGE_MIN.value);
}
function resetTargetAge() {
  ui.setWhatIfTargetAge(null);
}

// ---- Version 3 hero: the saved ring, the next-step button, and where the slider sits on the chart ----
const RING = 2 * Math.PI * 52;
/** The money the percentage counts (NPS is partly locked), so the ring's two figures match.
 *  Household view only: a member's percentage is measured against a different target. */
const ringSaved = computed(() => fire.fireWithdrawableCorpus.value);
const savedPercent = computed(() => {
  const v = hh.value.progressPercent;
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0;
});
/** Phones fold the second-number line so the card fits the first screen. */
const showMore = ref(false);
const chartNeed = computed(() => req.value.needReal);
/** Insets the slider so its thumb sits under the same age on the chart. */
const sliderInset = computed(() => {
  const first = req.value.savingsPath[0]?.age;
  if (first == null || HERO_AGE_MAX <= first) return "0%";
  return `${(Math.max(0, HERO_AGE_MIN.value - first) / (HERO_AGE_MAX - first)) * 100}%`;
});

function yearsLabel(years: number): string {
  const abs = Math.abs(years);
  if (abs < 1) return `${Math.round(abs * 12)} mo`;
  return `${abs.toFixed(1)} yr${abs >= 2 ? "s" : ""}`;
}

// The workings sit at the foot of the card; this opens them from beside the number.
const openWhy = ref<number | undefined>(undefined);
function showWhy() {
  openWhy.value = 0;
  void nextTick(() =>
    document.querySelector('[data-testid="hero-explainer-panel"]')?.scrollIntoView({ behavior: "smooth" }),
  );
}

function showStopToday() {
  document.querySelector('[data-testid="income-today"]')?.scrollIntoView({ behavior: "smooth" });
}
</script>

<template>
  <!-- One age control, drawn beside the chart on wide screens and under the amount on phones. -->
  <DefineAgeSlider>
      <!-- Live what-if on the retirement age — the SAME field /fire-goals/what-if writes. -->
      <div v-if="req.hasTarget" class="hero-slider" :style="{ '--slider-inset': sliderInset }">
        <div class="hero-slider__row">
          <span>Drag your retirement age</span>
          <span class="d-inline-flex align-center">
            <v-btn
              icon="mdi-minus"
              size="x-small"
              variant="outlined"
              aria-label="One year earlier"
              data-testid="hero-age-minus"
              :aria-disabled="sliderAge <= HERO_AGE_MIN"
              :class="{ 'opacity-50': sliderAge <= HERO_AGE_MIN }"
              @click="stepAge(-1)"
            />
            <b class="font-mono mx-2" data-testid="hero-target-age" aria-live="polite">{{ sliderAge }}</b>
            <v-btn
              icon="mdi-plus"
              size="x-small"
              variant="outlined"
              aria-label="One year later"
              data-testid="hero-age-plus"
              :aria-disabled="sliderAge >= HERO_AGE_MAX"
              :class="{ 'opacity-50': sliderAge >= HERO_AGE_MAX }"
              @click="stepAge(1)"
            />
          </span>
        </div>
        <v-slider
          :model-value="sliderAge"
          :min="HERO_AGE_MIN"
          @start="dragging = true"
          @update:model-value="onSliderInput"
          @end="commitSliderAge"
          :max="HERO_AGE_MAX"
          :step="1"
          density="compact"
          color="fire-gold"
          track-color="white"
          hide-details
          aria-label="Target retirement age"
          data-testid="hero-age-slider"
        />
        <div class="hero-slider__hint" data-testid="hero-slider-hint">{{ plus3Hint }}</div>
        <div v-if="sliderMoved" class="mt-2">
          <v-btn
            size="small"
            color="white"
            variant="flat"
            prepend-icon="mdi-target"
            data-testid="hero-set-target"
            @click="setAsMyTarget"
          >
            Set {{ targetAge }} as my target
          </v-btn>
          <v-btn size="small" variant="outlined" class="ml-2" data-testid="hero-reset-target" @click="resetTargetAge">
            Reset
          </v-btn>
          <div class="fire-hero__when mt-1">
            this is a what-if — nothing is saved until you set it as your target
          </div>
        </div>
        <div v-if="undo" class="mt-2" role="status" data-testid="hero-undo">
          <span class="text-body-2 mr-2">Your target is now {{ undo.age }}.</span>
          <v-btn
            size="small"
            variant="outlined"
            data-testid="hero-undo-target"
            :aria-label="`Undo: put back the target before ${undo.age}`"
            @click="undoSetTarget"
          >
            Undo
          </v-btn>
        </div>
      </div>
  </DefineAgeSlider>
  <v-card
    id="lifecycle-digest"
    ref="heroEl"
    variant="outlined"
    class="fire-hero mb-4"
    :class="toneClass"
    data-testid="fire-hero"
  >
    <!-- ===== Version 3 hero: the answer on blue, the workings below on white ===== -->
    <div class="fire-hero__top">
      <div class="fire-hero__grid" :class="{ 'fire-hero__grid--chart': req.hasTarget }">
        <div class="fire-hero__main">
          <div class="fire-hero__headline">
            <div
              v-if="req.hasTarget && !hh.isMember"
              class="fire-hero__ring"
              role="img"
              :aria-label="`${formatINRCompact(ringSaved)} usable for retirement, ${hh.progressPercent}% of what you need${goalsInProgressTarget ? ' plus the goals paid on the way' : ''}`"
              data-testid="hero-ring"
            >
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="52" class="fire-hero__ring-track" />
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  class="fire-hero__ring-fill"
                  :stroke-dasharray="`${(savedPercent / 100) * RING} ${RING}`"
                />
              </svg>
              <div class="fire-hero__ring-text">
                <b>{{ hh.progressPercent }}%</b>
                <span>{{ formatINRCompact(ringSaved) }} usable</span>
              </div>
            </div>
            <div class="fire-hero__headline-text">
      <div class="fire-hero__eyebrow">
        {{ hh.isMember ? `${hh.memberName}'s individual plan — to retire at` : "To retire at" }}
      </div>
      <div class="fire-hero__age" data-testid="fire-hero-age">{{ targetAge }}</div>
      <DateCondition />
      <slot name="under-age" />
      <div v-if="!req.hasTarget" class="fire-hero__when" data-testid="fire-hero-need">
        we can't put a number on this yet —
        <RouterLink to="/expenses">add your monthly spending</RouterLink> and your FIRE number appears here.
      </div>
      <div v-else class="fire-hero__when" data-testid="fire-hero-need">
        you'll need <b class="text-currency">{{ formatINRCompact(req.needReal) }}</b> in today's rupees
        <span class="fire-hero__sep">·</span> that's
        <b class="text-currency">{{ formatINRCompact(req.needNominal) }}</b> in {{ needYear }}
      </div>
      <AgeSlider v-if="xs" />
      <p v-if="quickDepositRecheck && !quickPfRecheck" class="fire-hero__frame-note" data-testid="fire-hero-quick-fd">
        This plan came from the quick calculator, which then counted any bank FDs as PPF, so the date may be
        too early. If you have FDs, <RouterLink to="/quick">open your answers</RouterLink> and say how much.
      </p>
      <p v-if="quickPfRecheck" class="fire-hero__frame-note" data-testid="fire-hero-quick-pf">
        This plan came from the quick calculator before a fix and may count your PF twice, which shows the
        date too early. <RouterLink to="/quick">Open your answers</RouterLink>, check your take-home (enter
        it if blank)<template v-if="quickDepositRecheck">, say how much is in bank FDs (they were counted as
        PPF)</template> and save again.
      </p>
      <p v-if="unpaidGoal" class="fire-hero__frame-note" data-testid="fire-hero-goal-short">
        Your savings will not cover <b>{{ unpaidGoal.label }}</b> in {{ unpaidGoal.year }}: short by about
        {{ formatINRCompact(unpaidGoal.shortToday) }} in today's rupees. The date assumes you borrow that and
        repay it from later savings.
      </p>
      <p v-if="goalsInProgressTarget" class="fire-hero__frame-note" data-testid="fire-hero-goals-paid">
        <template v-if="unpaidGoal">
          Goals due before you stop are not in the amount above. Your savings do not fully cover them, as
          explained above. Your progress counts them: {{ formatINRCompact(hh.fireTargetForProgress) }} in all.
        </template>
        <template v-else>
          Plus {{ formatINRCompact(goalsOnWayAmount) }} of goals paid before you stop. Save for
          {{ formatINRCompact(hh.fireTargetForProgress) }} in all.
        </template>
        <RouterLink to="/fire-goals/goals">See the goals</RouterLink>
      </p>
      <slot name="under-need" />
      <button
        v-if="!hh.isMember && req.hasTarget"
        type="button"
        class="fire-hero__stop-link mr-4"
        data-testid="fire-hero-why-link"
        @click="showWhy"
      >
        Why is the number so big ›
      </button>
      <button type="button" class="fire-hero__stop-link" data-testid="fire-hero-stop-link" @click="showStopToday">
        If work stopped today ›
      </button>
      <p v-if="agesOwner" class="fire-hero__frame-note" data-testid="fire-hero-ages-owner">
        The ages for the whole household are <b>{{ agesOwner }}'s</b>.
      </p>

            </div>
          </div>

          <div v-if="req.hasTarget" class="fire-hero__verdict">
      <!-- ADR-0006 item 4 — the honest headline-level state when no monthly amount closes the gap.
           It prints NO figure of its own (that is the whole point): it names the two things that
           can move, the plan and the assumptions behind it. The "Move the age" tile below stays as
           the tile-level version; this is the headline-level one. -->
      <div v-if="unreachableAtAssumptions" class="fire-hero__unreachable" data-testid="fire-hero-unreachable">
        <div class="fire-hero__unreachable-title">
          At these assumptions you don't get there by {{ targetAge }}.
        </div>
        <div v-if="fire.reachableTargetAge.value" class="mb-2" data-testid="fire-hero-next-step">
          <v-btn color="primary" size="small" @click="ui.setWhatIfTargetAge(fire.reachableTargetAge.value)">
            Show the plan for {{ fire.reachableTargetAge.value }}
          </v-btn>
          <RouterLink to="/preferences#pref-section-inflation" class="fire-hero__phone-link">Assumptions ›</RouterLink>
        </div>
        <p
          v-if="!fire.reachableTargetAge.value"
          class="fire-hero__unreachable-body fire-hero__unreachable-body--long"
        >
          <template v-if="req.pastOlderLimit">
            At this age the older of you would be past 70, and we count a date only up to then.
          </template>
          <template v-else-if="!requiredFinite">
            There is no honest monthly amount that closes this — so we're not going to invent one.
          </template>
          <template v-else>Today's pace does not get you there.</template>
          Two things can change it: the <b>plan</b> (drag the age slider, or switch on a move further down),
          and the <b>assumptions</b> underneath it — your spending basket, your expected returns and
          your savings step-up.
          <RouterLink to="/preferences#pref-section-inflation" data-testid="fire-hero-unreachable-assumptions">
            Review your assumptions
          </RouterLink>.
        </p>
        <!-- The same two levers in fewer words, so a phone shows the whole card. -->
        <p
          v-if="!fire.reachableTargetAge.value"
          class="fire-hero__unreachable-body fire-hero__unreachable-body--short"
        >
          <template v-if="req.pastOlderLimit">
            At this age the older of you would be past 70. Choose an earlier one.
          </template>
          <template v-else-if="!requiredFinite">
            No honest monthly amount closes this<template v-if="paceAlreadySaid">, and today's pace does not get there{{ byLatest }}</template>.
          </template>
          <template v-else>Today's pace does not get you there.</template>
          Change the <b>plan</b> (slider, moves below) or spending and return
          <RouterLink to="/preferences#pref-section-inflation" data-testid="fire-hero-unreachable-assumptions-phone">
            assumptions</RouterLink>.
        </p>
        <p v-else class="fire-hero__unreachable-body fire-hero__unreachable-body--alt">
          Or change the <b>plan</b> (the moves further down) or your
          <RouterLink to="/preferences#pref-section-inflation">assumptions</RouterLink>.
        </p>
      </div>

      <!-- DEMOTED: the current-pace FIRE age (what the headline used to claim) + the
           NON-REMOVABLE #18 confidence band + the "since you were away" delta. -->

      <p
        v-if="req.hasTarget"
        class="fire-hero__pace"
        :class="{ 'fire-hero__pace--folded': !showMore }"
        data-testid="fire-hero-pace"
      >
        <!-- On phones the short explanation above already says this, so it is not repeated. -->
        <span v-html="paceLine" :class="{ 'fire-hero__pace-line--said': paceAlreadySaid }"></span>
        <template v-if="expectedPaceCopy && withinPlan(fire.expectedFireAge.value) != null">
          <span class="fire-hero__sep fire-hero__extra">·</span>
          <span class="fire-hero__extra" data-testid="fire-hero-expected">
            {{ expectedPaceCopy }}
            <v-tooltip location="bottom" max-width="380" aria-label="How the second number is modelled">
              <template #activator="{ props: tipProps }">
                <button
                  type="button"
                  v-bind="tipProps"
                  class="fire-hero__band-info"
                  aria-label="How the second number is modelled"
                >
                  <v-icon icon="mdi-information-outline" size="14" aria-hidden="true" />
                </button>
              </template>
              <div class="text-body-2" data-testid="fire-hero-expected-caveat">{{ expectedHeadlineCaveat }}</div>
            </v-tooltip>
          </span>
        </template>
        <template v-if="band">
          <span class="fire-hero__sep">·</span>
          <span data-testid="fire-hero-confidence-subline">
            <template v-if="band.offChart">{{ band.text }}</template>
            <template v-else>most likely <b>{{ band.text }}</b> allowing for markets</template>
            <v-tooltip location="bottom" max-width="380" aria-label="How the confidence range is modelled">
              <template #activator="{ props: tipProps }">
                <button
                  type="button"
                  v-bind="tipProps"
                  class="fire-hero__band-info"
                  aria-label="How the confidence range is modelled"
                >
                  <v-icon icon="mdi-chart-bell-curve" size="14" aria-hidden="true" />
                </button>
              </template>
              <div class="text-body-2">{{ fullBandCopy }}</div>
            </v-tooltip>
          </span>
        </template>
        <template v-if="achieved">
          <span class="fire-hero__sep">·</span>
          <span class="text-success" data-testid="fire-hero-achieved">you're already at Regular FIRE</span>
        </template>
        <template v-if="!hh.isMember && digest.heroDeltaText.value">
          <span class="fire-hero__sep">·</span>
          <span :class="deltaClass" data-testid="hero-digest-delta">{{ digest.heroDeltaText.value }}</span>
          <button
            type="button"
            class="fire-hero__delta-dismiss"
            data-testid="hero-digest-dismiss"
            aria-label="Dismiss the since-you-were-away delta"
            @click="digest.acknowledge()"
          >
            <v-icon icon="mdi-close" size="12" aria-hidden="true" />
          </button>
        </template>
      </p>

      <!-- Beside the date it qualifies: a partner's salary stopping can move it. -->
      <SalaryStopNotes v-if="!xs && salaryStops.length" :stops="salaryStops" :plan-reaches="planReaches" />
      <p
        v-if="!hh.isMember && fire.assumesAllKeepWorking.value && fire.yearsToRegular.value > 0 && planReaches"
        class="fire-hero__subline"
        data-testid="fire-hero-both-work"
      >
        <template v-if="pastRetirement">{{ pastRetirement }} If either stops sooner, the date can be later.</template>
        <template v-else>
          This assumes you both keep working until the FIRE date. If one of you stops sooner, the date can be later.
        </template>
      </p>

      <button
        v-if="expectedPaceCopy && withinPlan(fire.expectedFireAge.value) != null"
        type="button"
        class="fire-hero__more"
        :aria-expanded="showMore"
        @click="showMore = !showMore"
      >
        {{ showMore ? "Show less" : "If your pay keeps rising" }}
      </button>

      <p v-if="bridgeSubline" class="fire-hero__subline" data-testid="fire-hero-bridge-subline">
        <v-icon icon="mdi-lock-clock" size="16" color="warning" class="mr-1" />
        {{ bridgeSubline }}
      </p>

          </div>

      <!-- The four numbers: need (above) · have by target · gap · do this. -->
      <div v-if="req.hasTarget" class="gap-tiles" data-testid="hero-gap-tiles">
        <div class="gap-tile">
          <div class="gap-tile__k">You'll have by {{ targetAge }}</div>
          <div class="gap-tile__v text-currency" data-testid="hero-have">
            {{ formatINRCompact(req.haveAtTargetReal) }}
          </div>
          <div class="gap-tile__s">
            at {{ formatINRCompact(req.currentMonthlyReal) }}/month, today's rupees
          </div>
        </div>
        <div class="gap-tile">
          <div class="gap-tile__k">Gap</div>
          <div
            class="gap-tile__v text-currency"
            :class="
              gapTone === 'short' || req.surplusWillNotLast ? 'text-warning' : gapTone === 'surplus' ? 'text-success' : ''
            "
            data-testid="hero-gap"
          >
            <template v-if="gapTone === 'unknown'">—</template>
            <template v-else>{{ gapTone === "short" ? "−" : "+" }}{{ formatINRCompact(Math.abs(req.gapReal)) }}</template>
          </div>
          <div class="gap-tile__s">
            <template v-if="req.surplusWillNotLast">above the amount, but it would not last</template>
            <template v-else>{{ gapTone === "short" ? "short" : gapTone === "surplus" ? "surplus" : "not enough data to say" }}</template>
          </div>
        </div>
        <div class="gap-tile gap-tile--act">
          <div class="gap-tile__k">Do this</div>
          <div class="gap-tile__v text-currency" data-testid="hero-required-monthly">
            <template v-if="!requiredFinite">Move the age</template>
            <template v-else-if="!mustInvestMore">Keep saving as you do</template>
            <template v-else>{{ formatINRCompact(req.requiredMonthlyReal) }} / month to start</template>
          </div>
          <!-- On phones the short explanation above already says no amount works. -->
          <div class="gap-tile__s" :class="{ 'gap-tile__s--said': !requiredFinite && paceAlreadySaid }">
            <template v-if="!requiredFinite">
              <template v-if="req.pastOlderLimit">
                at {{ targetAge }} the older of you would be past 70, and we count a date only up to then — drag the age earlier
              </template>
              <template v-else-if="req.shortInBadStart">
                at {{ targetAge }} the money would run short if markets fall as you stop — drag the age later
              </template>
              <template v-else>retiring at {{ targetAge }} is beyond any realistic monthly amount — drag the age later</template>
            </template>
            <template v-else-if="!mustInvestMore">
              your current {{ formatINRCompact(req.currentMonthlyReal) }}/month is enough for {{ targetAge
              }}<template v-if="req.enoughAsSaving">, {{ ENOUGH_AS_SAVING_CLAUSE }}</template>
            </template>
            <template v-else>
              <!-- #207: the solved figure is the STARTING real amount of a plan that rises with income
                   (`contribution(t) = required x income(t)/income(0)`), NOT a flat amount held for the
                   whole horizon. Saying "invest this every month" understates the later years.
                   `PRESCRIPTION_GROWTH_CLAUSE` is the one exported wording; the drift-lock in
                   `lens-coverage-invariant.spec.ts` asserts it renders here. -->
              {{ PRESCRIPTION_GROWTH_CLAUSE }} (you do
              {{ formatINRCompact(req.currentMonthlyReal) }} now) to retire at
              {{ targetAge }}<template v-if="feasibilityNote"> — {{ feasibilityNote }}</template>
              <span v-if="req.surplusWillNotLast" data-testid="hero-money-short-note">
                The amount is there, but on today's saving the money would run out before your plan ends if markets fall as you stop.
              </span>
            </template>
          </div>
        </div>
      </div>

        </div>

        <div v-if="req.hasTarget" class="fire-hero__side">
          <SavingsPathChart
            class="fire-hero__chart"
            :points="req.savingsPath"
            :need-real="chartNeed"
            :max-age="HERO_AGE_MAX"
          />
      <AgeSlider v-if="!xs" />

        </div>
      </div>
    </div>

    <div class="fire-hero__body">
    <div class="text-center">
      <!-- On phones it sits just under the blue card, so the card still fits the first screen. -->
      <SalaryStopNotes
        v-if="xs && req.hasTarget && salaryStops.length"
        class="mb-2"
        :stops="salaryStops"
        :plan-reaches="planReaches"
      />
      <p
        v-if="req.hasTarget && !hh.isMember && req.withdrawalTaxAnnualReal >= 1000"
        class="fire-hero__frame-note"
        data-testid="fire-hero-tax-note"
      >
        includes about {{ formatINRCompact(req.withdrawalTaxAnnualReal) }} a year of tax on what you
        withdraw, under today's tax rules with the limits rising with prices.
      </p>

      <!-- ADR-0006: the today's-rupee figure is the target AT {{ targetAge }}, not today's target.
           It is larger than today's number because your spending basket grows a little faster than
           general inflation, so the target creeps up even after deflating. Saying "today's money"
           without that read as a target standing still — the optimism gh #167 removed. -->
      <p v-if="req.hasTarget" class="fire-hero__frame-note" data-testid="fire-hero-frame-note">
        today's rupees, at age {{ targetAge }} — the target rises with your
        <RouterLink to="/preferences#pref-section-inflation">spending basket</RouterLink>
        ({{ basketPct }}%/yr), a little faster than the {{ generalPct }}% general inflation we
        deflate by.
      </p>
      <p v-if="req.hasTarget && runningBill" class="fire-hero__frame-note" data-testid="fire-hero-running-bill">
        {{ runningBill.label }}<template v-if="runningBill.more"> and {{ runningBill.more }} more</template>
        {{ runningBill.more ? "are" : "is" }} still running if you stop at {{ targetAge }}, so the number counts
        {{ runningBill.more ? "them" : "it" }} for your whole retirement, to be safe.<template v-if="!runningBill.more">
          It drops if you stop in {{ runningBill.endYear + 1 }} or later.</template>
      </p>
      <p v-if="req.hasTarget && savingNotPlaced" class="fire-hero__frame-note" data-testid="fire-hero-saving-mix">
        Saving you haven't entered against a holding is counted half in share funds, half in deposits.
      </p>
      <!-- Gut-feel comparison (only when the /quick path recorded a guess). -->
      <p v-if="guessLine" class="fire-hero__guess" data-testid="fire-hero-guess">{{ guessLine }}</p>

      <!-- D-2026-06-13-02 member caveat — the honesty anchor under the lens: names what the
           individual view excludes (children + shared split) and what it still skips vs the
           household plan (the locked-money bridge check only — gh #162 part 1 added the
           healthcare reserve to the individual target itself, so it is no longer an exclusion). -->
      <template v-if="hh.isMember">
        <p class="fire-hero__subline" data-testid="fire-hero-member-caveat">{{ memberWhy }}</p>
        <p class="fire-hero__subline" data-testid="fire-hero-member-household">
          <b>Whole household</b>: {{ formatINRCompact(fire.householdNeed.value) }} to stop at
          {{ fire.householdPlanAge.value }}<template v-if="fire.householdFireAge.value != null">; at today's pace,
          age {{ fire.householdFireAge.value }}</template>. Switch to <b>Whole household</b> above for your full plan.
        </p>
        <!-- The household date quoted above can lean on a salary the earner said would end sooner. -->
        <SalaryStopNotes
          v-if="fire.salaryStops.value.length && fire.yearsToRegular.value > 0"
          :stops="fire.salaryStops.value"
          :plan-reaches="planReaches"
          date-name="the household date"
        />
        <p
          v-if="fire.assumesAllKeepWorking.value && fire.householdFireAge.value != null"
          class="fire-hero__subline"
        >
          {{ pastRetirement || "The household date assumes you both keep working until then." }}
        </p>
      </template>
    </div>

    <!-- KPI strip (3 slots, hairline-separated; stacks < md). Under a member lens the
         household-only "Vs your plan" + "Biggest win" slots are hidden (option B) — only the
         lensed corpus-progress slot remains. -->
    <div class="kpi-strip" :class="{ 'kpi-strip--single': hh.isMember }" data-testid="hero-kpi-strip">
      <div v-if="!hh.isMember" class="kpi">
        <div class="kpi__label">Vs your plan</div>
        <template v-if="planSlot">
          <div class="kpi__value" :class="planSlot.cls" data-testid="hero-kpi-plan">{{ planSlot.value }}</div>
          <div class="kpi__sub">{{ planSlot.sub }}</div>
        </template>
        <!-- Lock only when there is a projectable plan to lock — capturing an Infinity
             yearsToFire seeds the fabricated-claim class (code-review M4/H1). -->
        <template v-else-if="finiteYears">
          <v-btn
            size="small"
            color="primary"
            variant="flat"
            prepend-icon="mdi-lock-check"
            class="mt-1"
            data-testid="plan-variance-lock"
            @click="lockBaseline"
          >
            Lock this as my plan
          </v-btn>
        </template>
        <template v-else>
          <div class="kpi__value">—</div>
          <div class="kpi__sub">add income or savings first — there's no projectable plan to lock yet</div>
        </template>
      </div>

      <div class="kpi">
        <div class="kpi__label">Usable for retirement</div>
        <div class="kpi__value text-currency" data-testid="hero-kpi-corpus">
          {{ formatINRCompact(hh.corpusForProgress) }}
          <span class="kpi__target">/ {{ formatINRCompact(hh.fireTargetForProgress) }}
            <InfoTip v-if="!goalsInProgressTarget" term="fire-number"><span class="d-sr-only">target</span></InfoTip>
          </span>
        </div>
        <div v-if="goalsInProgressTarget" class="kpi__sub" data-testid="hero-kpi-goals-in-target">
          your FIRE number plus {{ formatINRCompact(goalsOnWayAmount) }} of goals paid on the way
        </div>
        <div class="progress-wrap my-1">
          <v-progress-linear
            :model-value="hh.progressPercent"
            height="9"
            rounded
            color="fire-orange"
            bg-color="surface-variant"
            :aria-label="`FIRE progress: ${hh.progressPercent}% of the target corpus you'll need at age ${targetAge}${goalsInProgressTarget ? ' plus the goals paid on the way' : ''}`"
          />
        </div>
        <!-- ADR-0006 Phase 1d: the denominator is the SAME need the headline above quotes (the
             solver's `needReal` at the target age), so the label says WHICH target it is. Two
             unlabelled targets on one card is what this replaced. Under a member lens the figure
             is that member's own number, so the label stays generic there. -->
        <router-link
          to="/financial-health/net-worth"
          class="d-flex align-center text-body-2"
          style="min-height: 44px"
          data-testid="hero-net-worth"
        >
          Net worth {{ formatINRCompact(fire.memberFinancials.value.netWorth) }} ›
        </router-link>
        <div class="kpi__sub" data-testid="hero-kpi-corpus-sub">
          <span v-if="fire.memberFinancials.value.totalLiabilities > 0 && hh.corpusForProgress > fire.memberFinancials.value.netWorth" data-testid="hero-kpi-loans-note">
            Higher than net worth because loans are not taken off here: their EMIs are in your spending.<br />
          </span>
          <span v-if="otherProperty > 0" data-testid="hero-kpi-property">
            Includes {{ formatINRCompact(otherProperty) }} of property besides your home, which you
            would have to sell to spend.<br />
          </span>
          {{ hh.progressPercent }}% of {{ hh.isMember ? "their target" : `what you'll need at ${targetAge}` }}{{ goalsInProgressTarget ? " plus those goals" : "" }} ·
          <InfoTip term="savings-rate">saving</InfoTip>&nbsp;{{ savingsRateDisplay }}%<template v-if="!hh.isMember"> ·
          <InfoTip term="swr">SWR</InfoTip>&nbsp;{{ (fire.effectiveSWR.value * 100).toFixed(2) }}%</template>
        </div>
      </div>

      <div v-if="!hh.isMember && showWinSlot" class="kpi">
        <div class="kpi__label">Biggest win available</div>
        <template v-if="bridgeBinding">
          <div class="kpi__value" data-testid="hero-kpi-win">Close your bridge gap first</div>
          <div class="kpi__sub">your date is liquidity-limited — see the bridge card below</div>
        </template>
        <template v-else-if="topWin">
          <div class="kpi__value" data-testid="hero-kpi-win">
            {{ topWin.label }} <span class="text-success">→ {{ yearsLabel(topWin.deltaYears) }} sooner</span>
          </div>
          <div class="kpi__sub">
            <template v-if="moreWinsCount > 0">{{ moreWinsCount }} more win{{ moreWinsCount === 1 ? "" : "s" }} ranked below ↓</template>
            <template v-else>ranked from your own numbers — details below ↓</template>
          </div>
        </template>
      </div>
    </div>

    <!-- Annual savings / 12 is more than the monthly figure the plan invests; say where it goes. -->
    <p v-if="!hh.isMember && pensionShareMonthly > 0" class="fire-hero__frame-note text-center" data-testid="fire-hero-eps-note">
      The plan counts {{ formatINRCompact(req.currentMonthlyReal) }} a month as invested: {{ formatINRCompact(pensionShareMonthly) }} of your savings goes to the PF pension scheme (EPS), which pays a pension rather than adding to your corpus.
    </p>

    <!-- Compact stats line (relocated from the old stat blocks — zero data loss; the
         demo tour targets .fire-hero .stat-block). -->
    <div class="fire-hero__stats d-flex flex-wrap justify-center ga-6 mt-3">
      <div class="stat-block">
        <span class="stat-block__label">Annual savings</span>
        <span class="stat-block__value text-currency">{{ formatINRCompact(hh.annualSavings) }}</span>
      </div>
      <div class="stat-block">
        <span class="stat-block__label">Monthly take-home</span>
        <span class="stat-block__value text-currency">{{ formatINRCompact(hh.monthlyTakeHome) }}</span>
      </div>
      <div class="stat-block">
        <span class="stat-block__label">Blended return (assumed)</span>
        <span class="stat-block__value text-currency">{{ (returnShown * 100).toFixed(1) }}%</span>
      </div>
    </div>

    <!-- T-378 (QN-4) — the same "why so big / how we got this" explainer the /quick result shows,
         collapsed here so the dashboard stays a verdict and the reasoning is one click away.
         Hidden under a member lens: the explainer narrates the HOUSEHOLD plan's numbers. -->
    <v-expansion-panels v-if="!hh.isMember && req.hasTarget" v-model="openWhy" variant="accordion" flat class="mt-4">
      <v-expansion-panel data-testid="hero-explainer-panel">
        <v-expansion-panel-title>Why is the number so big, and how did we get it?</v-expansion-panel-title>
        <v-expansion-panel-text>
          <WhatChangesNumber />
          <QuickExplainer dense />
          <RateTable />
        </v-expansion-panel-text>
      </v-expansion-panel>
    </v-expansion-panels>
    </div>
  </v-card>
</template>

<style scoped>
.fire-hero {
  overflow: hidden;
}
.fire-hero__top {
  position: relative;
  overflow: hidden;
  container-type: inline-size;
  padding: 28px;
  background: var(--gradient-hero);
  color: #ffffff;
}
/* Two faint circles, top right: decoration only. */
.fire-hero__top::before,
.fire-hero__top::after {
  content: "";
  position: absolute;
  border-radius: 50%;
  background: rgba(125, 225, 255, 0.16);
  pointer-events: none;
}
.fire-hero__top::before {
  width: 320px;
  height: 320px;
  right: -100px;
  top: -140px;
}
.fire-hero__top::after {
  width: 200px;
  height: 200px;
  right: -40px;
  top: -80px;
}
.fire-hero__grid {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px 32px;
}
@container (min-width: 880px) {
  .fire-hero__grid--chart {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
  }
}
.fire-hero__main,
.fire-hero__side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.fire-hero__side {
  justify-content: center;
  /* In one column (tablet) the chart would otherwise stretch to the full card and tower. */
  width: 100%;
  max-width: 600px;
  margin-inline: auto;
}
.fire-hero__headline {
  display: flex;
  align-items: center;
  gap: 18px;
}
.fire-hero__headline-text {
  min-width: 0;
}
.fire-hero__ring {
  position: relative;
  flex: none;
  width: 116px;
  height: 116px;
}
.fire-hero__ring svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}
.fire-hero__ring circle {
  fill: none;
  stroke-width: 12;
}
.fire-hero__ring-track {
  stroke: rgba(255, 255, 255, 0.24);
}
.fire-hero__ring-fill {
  stroke: #ffd45c;
  stroke-linecap: round;
}
.fire-hero__ring-text {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  line-height: 1.15;
}
.fire-hero__ring-text b {
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 800;
}
.fire-hero__ring-text span {
  font-size: 11px;
  font-weight: var(--weight-semibold);
  max-width: 84px;
}
.fire-hero__verdict {
  background: #ffffff;
  color: var(--text-primary);
  border-radius: var(--radius-md);
  padding: 16px 18px;
}
.fire-hero__body {
  padding: 20px 24px;
  border-top: 4px solid transparent;
}
/* The verdict against the locked plan: success or warning, never red (contract 2.3). */
.fire-hero--ahead .fire-hero__body,
.fire-hero--on-track .fire-hero__body {
  border-top-color: rgb(var(--v-theme-success));
}
.fire-hero--behind .fire-hero__body {
  border-top-color: rgb(var(--v-theme-warning));
}
@media (max-width: 600px) {
  .fire-hero__top {
    padding: 18px 14px;
  }
  .fire-hero__body {
    padding: 16px 14px;
  }
  .fire-hero__ring {
    width: 92px;
    height: 92px;
  }
  .fire-hero__ring-text b {
    font-size: 20px;
  }
  .fire-hero__ring-text span {
    font-size: 9px;
    max-width: 68px;
  }
  .fire-hero__chart {
    display: none;
  }
}

/* 360px phones: tighten the edges so the whole blue card stays on the first screen. */
@media (max-width: 380px) {
  .fire-hero__top {
    padding-top: 12px;
    padding-bottom: 8px;
  }
}

.fire-hero__phone-link,
.fire-hero__more {
  display: none;
}

.fire-hero__eyebrow {
  font-size: 14px;
  font-weight: var(--weight-bold);
}
.fire-hero__age {
  font-family: var(--font-display);
  font-size: clamp(44px, 7vw, 62px);
  font-weight: 800;
  line-height: 1.05;
  color: #ffd45c;
}
.fire-hero__when {
  font-size: var(--type-sm);
  color: var(--text-secondary);
  margin-top: 2px;
}
.fire-hero__when b {
  color: var(--text-primary);
}
/* On the blue: white text, and the amount you need is the biggest thing on the card. */
.fire-hero__top .fire-hero__when,
.fire-hero__top .fire-hero__when b,
.fire-hero__top .fire-hero__when a {
  color: #ffffff;
}
/* A note takes its colour from the surface it sits on. Every white box inside the blue must reset
   this, or its notes come out white on white (e2e/fire-hero-contrast.spec.ts checks). */
.fire-hero__top {
  --hero-note: #ffffff;
}
.fire-hero__top .fire-hero__verdict,
.fire-hero__top .gap-tiles {
  --hero-note: var(--text-muted);
}
.fire-hero__headline-text .fire-hero__when b:first-of-type {
  display: block;
  font-size: clamp(32px, 4.5vw, 46px);
  line-height: 1.1;
  font-weight: 800;
}
.fire-hero__frame-note {
  font-size: var(--type-xs, 12px);
  color: var(--hero-note, var(--text-muted));
  margin: 2px 0 0;
}
/* A link in a note reads in the note's own colour; the theme's blue vanishes on the blue card. */
.fire-hero__frame-note a {
  color: inherit;
  text-decoration: underline;
}
/* ADR-0006 — the unreachable state. Warning-toned, never red: it is an honest limit of the
   current assumptions, not a failure (contract 2.3 — red is never a hero state). */
.fire-hero__unreachable {
  padding: 0;
}
.fire-hero__unreachable-title {
  font-weight: var(--weight-semibold);
  font-size: var(--type-sm);
  color: var(--text-primary);
}
.fire-hero__unreachable-body {
  font-size: var(--type-sm);
  color: var(--text-secondary);
  margin: 4px 0 0;
}
.fire-hero__unreachable-body--short {
  display: none;
}
.fire-hero__sep {
  margin: 0 4px;
  color: var(--text-muted);
}
.fire-hero__band-info,
.fire-hero__delta-dismiss {
  background: transparent;
  border: none;
  /* ≥20px hit target for the inline icon buttons (a11y — code-review L5). */
  padding: 4px 4px 4px 6px;
  margin: -4px 0;
  cursor: pointer;
  color: var(--text-muted);
  vertical-align: middle;
}
/* ===== T-377 (QN-2) gap hero ===== */
.fire-hero__guess {
  font-size: var(--type-sm);
  color: var(--text-secondary);
  margin: var(--space-2) auto 0;
  max-width: 640px;
}
.fire-hero__stop-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: var(--weight-semibold);
  color: inherit;
  text-decoration: underline;
  background: none;
  border: 0;
  cursor: pointer;
}
/* The DEMOTED current-pace annotation — deliberately smaller than the headline it replaced. */
.fire-hero__pace {
  font-size: var(--type-sm);
  line-height: var(--leading-snug);
  color: var(--text-secondary);
  margin: 0;
}
.fire-hero__pace b {
  color: var(--text-primary);
}
.fire-hero__verdict > * + * {
  margin-top: 8px;
}
.gap-tiles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  text-align: left;
  background: #ffffff;
  color: var(--text-primary);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.gap-tile {
  padding: 14px 16px;
  min-width: 0;
}
/* "Do this" is the single action — full width, tinted, visually the loudest tile. */
.gap-tile--act {
  grid-column: 1 / -1;
  border-top: 1.5px solid var(--border-subtle);
  background: var(--color-primary-50);
}
.gap-tile + .gap-tile:not(.gap-tile--act) {
  border-left: 1.5px solid var(--border-subtle);
}
/* A dot per figure: green what you will have, amber the gap, blue what to do. */
.gap-tile__k::before {
  content: "";
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-right: 6px;
  background: #12b981;
}
.gap-tile + .gap-tile .gap-tile__k::before {
  background: #f59e0b;
}
.gap-tile--act .gap-tile__k::before {
  background: #2f7bff;
}
.gap-tile__k {
  font-size: var(--type-xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}
.gap-tile__v {
  font-family: var(--font-mono);
  font-size: clamp(20px, 3vw, 28px);
  font-weight: 700;
  line-height: var(--leading-tight);
  margin-top: 4px;
}
.gap-tile__s {
  font-size: var(--type-xs);
  color: var(--text-secondary);
  margin-top: 2px;
}
.hero-slider__row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: var(--type-sm);
  font-weight: var(--weight-bold);
}
.hero-slider__row b {
  font-size: 22px;
  color: #ffd45c;
}
.hero-slider__hint,
.hero-slider .fire-hero__when {
  font-size: var(--type-xs);
}
/* Under the chart the thumb lines up with the age above it. */
@container (min-width: 600px) {
  .hero-slider :deep(.v-slider) {
    margin-left: var(--slider-inset);
    margin-right: 0;
  }
}

/* Phone: the whole top card fits the first screen. Nothing is dropped; one line folds. */
@media (max-width: 600px) {
  .fire-hero__main,
  .fire-hero__side {
    gap: 10px;
  }
  .fire-hero__grid {
    gap: 10px;
  }
  .fire-hero__headline {
    flex-direction: row-reverse;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .fire-hero__ring {
    width: 80px;
    height: 80px;
  }
  .fire-hero__ring-text b {
    font-size: 17px;
  }
  .fire-hero__eyebrow,
  .fire-hero__age {
    display: inline;
    font-size: 16px;
  }
  /* With no ring (member view) the text must still start at the left edge. */
  .fire-hero__headline-text {
    flex: 1;
  }
  .fire-hero__age {
    margin-left: 4px;
  }
  .fire-hero__verdict {
    padding: 10px 14px;
  }
  .fire-hero__verdict > * + * {
    margin-top: 6px;
  }
  .fire-hero__unreachable-body--alt,
  .fire-hero__unreachable-body--long {
    display: none;
  }
  .fire-hero__unreachable-body--short {
    display: block;
  }
  .gap-tile__s--said,
  .fire-hero__pace-line--said,
  .fire-hero__pace-line--said + .fire-hero__sep {
    display: none;
  }
  .fire-hero__phone-link {
    display: inline;
    margin-left: 14px;
    font-size: var(--type-sm);
    font-weight: var(--weight-bold);
  }
  .fire-hero__pace--folded .fire-hero__extra {
    display: none;
  }
  .fire-hero__more {
    display: block;
    background: transparent;
    border: none;
    padding: 2px 0;
    font-size: var(--type-xs);
    font-weight: var(--weight-bold);
    color: rgb(var(--v-theme-primary));
    cursor: pointer;
  }
  .gap-tile {
    padding: 8px 12px;
  }
  .gap-tile__v {
    font-size: 19px;
    margin-top: 0;
  }
  .gap-tile__s {
    margin-top: 0;
    line-height: 1.3;
  }
}

.fire-hero__subline {
  font-size: var(--type-sm);
  line-height: var(--leading-snug);
  color: var(--text-secondary);
  margin: var(--space-2) auto 0;
  max-width: 760px;
}

/* KPI strip — 3 hairline-separated slots; stacks below md with horizontal hairlines. */
.kpi-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--space-3);
  text-align: left;
}
/* Member lens: only the corpus-progress slot remains (option B) — let it span full width. */
.kpi-strip--single {
  grid-template-columns: 1fr;
}
.kpi {
  padding: 0 var(--space-4);
  border-left: 1px solid var(--border-subtle);
  min-width: 0;
}
.kpi:first-child {
  border-left: none;
  padding-left: var(--space-1);
}
@media (max-width: 959px) {
  .kpi-strip {
    grid-template-columns: 1fr;
    gap: var(--space-3);
  }
  .kpi {
    border-left: none;
    border-top: 1px solid var(--border-subtle);
    padding: var(--space-2) var(--space-1) 0;
  }
  .kpi:first-child {
    border-top: none;
    padding-top: 0;
  }
}
.kpi__label {
  font-size: 11px;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--text-muted);
  font-weight: var(--weight-bold);
}
.kpi__value {
  font-size: var(--type-lg);
  font-weight: 800;
  margin-top: 3px;
  color: var(--text-primary);
}
.kpi__target {
  color: var(--text-muted);
  font-weight: var(--weight-medium);
  font-size: var(--type-sm);
}
.kpi__sub {
  font-size: var(--type-xs);
  color: var(--text-muted);
  margin-top: 2px;
}

.fire-hero__stats {
  border-top: 1px dashed var(--border-subtle);
  padding-top: var(--space-2);
}
.stat-block {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.stat-block__label {
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: var(--tracking-wide);
  font-size: 10px;
  font-weight: var(--weight-medium);
}
.stat-block__value {
  font-size: var(--type-sm);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}
</style>
