<script setup lang="ts">
import { isAnswerYears } from "@/lib/latest-stop-age";
import { stopAgeVariants } from "@/lib/stop-age-variants";
import { ageAsOf } from "@/lib/as-of-date";
import DateCondition from "@/components/shared/DateCondition.vue";
import { confirmDelete } from "@/lib/confirm-delete";
import { whatIf } from "@/lib/what-if";
/**
 * Q8/Q8.1/Q8.2/Q8.3 (v3) — What-If sandbox replacing the old Calculators page.
 *
 * Architecture:
 * - Read baseline values from useFireDerive + assumptions store.
 * - LeverPanel inline: ~12 sliders/inputs the user can adjust.
 * - DeltaCards inline: numeric deltas (FIRE date, years saved/lost, target delta).
 * - Optional chart in expansion panel: baseline vs what-if corpus curves.
 * - ScenarioManager inline: list/save/load/delete named scenarios.
 */
import { computed, onMounted, ref } from "vue";
import { useFireDerive, deflateProjectionPoints } from "@/lib/useFireDerive";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useHouseholdStore } from "@/stores/household";
import { useScenariosStore, type LeverValues } from "@/stores/scenarios";
import { useUiStore, SHARED_TARGET_AGE_MIN, SHARED_TARGET_AGE_MAX } from "@/stores/ui";
import {
  requiredMonthlyContributionFor,
  PRESCRIPTION_GROWTH_CLAUSE,
  ENOUGH_AS_SAVING_CLAUSE,
} from "@/lib/required-contribution";
import { formatINRCompact, formatYearsMonths } from "@/lib/formatters";
import InfoTip from "@/components/shared/InfoTip.vue";
import DeltaChip from "@/components/shared/DeltaChip.vue";
import Sparkline from "@/components/shared/Sparkline.vue";
import DiscoveryFooter from "@/components/shared/DiscoveryFooter.vue";
import LeafPageHeader from "@/components/income-layout/LeafPageHeader.vue";
// gh #66 / D-2026-06-13-03: the what-if sandbox models the WHOLE-HOUSEHOLD plan and does not lens
// per member (per-member what-if is the deferred #162 work). The self-gating badge makes the
// household scope explicit under a member lens; renders nothing on the default view.
import WholeHouseholdBadge from "@/components/shared/WholeHouseholdBadge.vue";

const fire = useFireDerive();
const assumptions = useAssumptionsStore();
const household = useHouseholdStore();
const scenarios = useScenariosStore();
// T-377: the shared session-only retirement-age field (also driven by the dashboard hero slider).
const ui = useUiStore();

onMounted(() => scenarios.hydrate());

// The planner stops counting at 100 years, and a date past the latest stop age is no date:
// both show as "the money does not get there", as on the Stress Test and Reports screens.
const years = (n: number) =>
  isAnswerYears(n, fire.anchorAge.value, fire.planToAge.value) ? n : Infinity;

// The plan's own figures. Every lever starts here and the sandbox re-runs the planner itself.
const baselineExpenses = computed(() => fire.annualExpensesToday.value);
const baselineMonthly = computed(() => fire.monthlyContribution?.value ?? 0);
const baselineReturn = computed(() => fire.blendedReturn.value);
const baselineSWR = computed(() => fire.effectiveSWR.value);
const baselineInflation = computed(() => assumptions.values.inflation);
const baselineStepUp = computed(() => assumptions.values.householdSavingsStepUpPercent ?? 0);

/** A lever left unset follows the plan. */
type Levers = {
  annualExpenses: number | null;
  monthlyContribution: number | null;
  expectedReturn: number | null;
  swr: number | null;
  inflation: number | null;
  healthcareInflation: number | null;
  lumpSumWindfall: number;
  householdStepUpPercentPerYear: number | null;
};
const untouched = (): Levers => ({
  annualExpenses: null,
  monthlyContribution: null,
  expectedReturn: null,
  swr: null,
  inflation: null,
  healthcareInflation: null,
  lumpSumWindfall: 0,
  householdStepUpPercentPerYear: null,
});
// Kept for the session, so going to the dashboard to try another age does not lose them. A different
// household starts clean.
const owner = household.data.members.map((m) => m.id).join();
if (ui.whatIfSandbox?.owner !== owner) ui.whatIfSandbox = { owner, levers: untouched() };
const levers = computed<Levers>({
  get: () => (ui.whatIfSandbox?.levers ?? untouched()) as Levers,
  set: (next) => (ui.whatIfSandbox = { owner, levers: next }),
});

function resetLevers() {
  levers.value = untouched();
}

const amount = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

/** The plan owner's age: a viewed member's own age must not price the household's plan. */
function householdAge() {
  const born = household.earners[0]?.dateOfBirth;
  return born && fire.solverLens.value.viewingMemberId ? ageAsOf(born) : fire.anchorAge.value;
}
function runWhatIf(extra: { targetAge?: number; lens?: typeof fire.solverLens.value; untouched?: boolean } = {}) {
  const l: Partial<typeof levers.value> = extra.untouched ? {} : levers.value;
  return whatIf({
    household: household.data,
    assumptions: assumptions.values,
    lens: extra.lens ?? fire.solverLens.value,
    targetAge: extra.targetAge,
    npsExitYears:
      extra.targetAge === undefined ? undefined : Math.max(0, extra.targetAge - householdAge()),
    currentYear: new Date().getFullYear(),
    baseline: {
      annualExpenses: baselineExpenses.value,
      expectedReturn: baselineReturn.value,
      inflation: baselineInflation.value,
    },
    changes: {
      annualExpenses: l.annualExpenses ?? undefined,
      monthlyContribution: l.monthlyContribution ?? undefined,
      expectedReturn: l.expectedReturn ?? undefined,
      swr: l.swr ?? undefined,
      inflation: l.inflation ?? undefined,
      healthcareInflation: l.healthcareInflation ?? undefined,
      lumpSum: l.lumpSumWindfall || 0,
      stepUpPercent: l.householdStepUpPercentPerYear ?? undefined,
    },
  });
}
const whatIfPlan = computed(() => runWhatIf());

// What each control shows: the user's figure, or the plan's (saving follows the other levers).
const shown = {
  annualExpenses: computed({
    get: () => levers.value.annualExpenses ?? Math.round(baselineExpenses.value),
    set: (v: number) => (levers.value.annualExpenses = amount(v)),
  }),
  monthlyContribution: computed({
    get: () => levers.value.monthlyContribution ?? Math.round(whatIfPlan.value.monthlyContribution),
    set: (v: number) => (levers.value.monthlyContribution = amount(v)),
  }),
  expectedReturn: computed({
    get: () => levers.value.expectedReturn ?? baselineReturn.value,
    set: (v: number) => (levers.value.expectedReturn = v),
  }),
  swr: computed({
    get: () => levers.value.swr ?? baselineSWR.value,
    set: (v: number) => (levers.value.swr = v),
  }),
  inflation: computed({
    get: () => levers.value.inflation ?? baselineInflation.value,
    set: (v: number) => (levers.value.inflation = v),
  }),
  healthcare: computed({
    get: () => levers.value.healthcareInflation ?? assumptions.values.healthcareInflation,
    set: (v: number) => (levers.value.healthcareInflation = v),
  }),
  stepUp: computed({
    get: () => levers.value.householdStepUpPercentPerYear ?? baselineStepUp.value,
    set: (v: number) => (levers.value.householdStepUpPercentPerYear = v),
  }),
};
const expensesLever = shown.annualExpenses;
const savingLever = shown.monthlyContribution;
const returnLever = shown.expectedReturn;
const swrLever = shown.swr;
const inflationLever = shown.inflation;
const stepUpLever = shown.stepUp;
const healthcareLever = shown.healthcare;

// Baseline FIRE projection (read from useFireDerive).
// The household's need for stopping at the page's age, the same figure the FIRE screen shows there.
const baselineFireNumber = computed(() => fire.needAmount(targetAge.value, null, fire.fireNumber.value));
const baselineYearsToFire = computed(() => years(fire.yearsToRegular.value));
const fireYear = (years: number) =>
  Number.isFinite(years) ? new Date().getFullYear() + Math.ceil(years) : null;
const percent = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const baselineFireYear = computed(() => fireYear(baselineYearsToFire.value));

const unpaidBill = computed(() => whatIfPlan.value.unpaidBill);
/** The household run for stopping at the page's age, with or without the changes. */
const runAtAge = (untouched: boolean) =>
  runWhatIf({ targetAge: targetAge.value, lens: { ...fire.solverLens.value, viewingMemberId: null }, untouched });
const partsAtAge = (plan: ReturnType<typeof runWhatIf>) =>
  plan.regularTargetComponentsRealAt(Math.max(0, targetAge.value - plan.anchorAge));
const changedRun = computed(() => runAtAge(false));
const whatIfFireNumber = computed(() => {
  const plan = changedRun.value;
  const total = partsAtAge(plan).total;
  return Number.isFinite(total) && total > 0 ? Math.round(total) : plan.fireNumber;
});
const whatIfYears = computed(() => years(whatIfPlan.value.yearsToRegular));
const whatIfFireYear = computed(() => fireYear(whatIfYears.value));

const deltaYears = computed(() => {
  if (!Number.isFinite(baselineYearsToFire.value) || !Number.isFinite(whatIfYears.value)) return null;
  return baselineYearsToFire.value - whatIfYears.value;
});
/** "2.1 years sooner", "No change", or nothing when either plan has no date. */
const deltaText = computed(() => {
  const d = deltaYears.value;
  if (d === null) {
    return Number.isFinite(whatIfYears.value) ? "The money now gets there" : "";
  }
  if (Math.abs(d) < 0.05) return "No change";
  return `${Math.abs(d).toFixed(1)} years ${d > 0 ? "sooner" : "later"}`;
});
const deltaColor = computed(() => {
  const d = deltaYears.value ?? 0;
  return Math.abs(d) < 0.05 ? "grey" : d > 0 ? "success" : "warning";
});
const deltaCorpus = computed(() => whatIfFireNumber.value - baselineFireNumber.value);

const variantsAtAge = (plan: ReturnType<typeof runWhatIf>) =>
  stopAgeVariants(plan, partsAtAge(plan), assumptions.values.leanMultiplier, assumptions.values.fatMultiplier);
const changedVariants = computed(() => variantsAtAge(changedRun.value));
const unchangedVariants = computed(() => variantsAtAge(runAtAge(true)));
const leanShiftWhatIf = computed(() => changedVariants.value.lean);
const fatShiftWhatIf = computed(() => changedVariants.value.fat);
const baselineLean = computed(() => unchangedVariants.value.lean);
const baselineFat = computed(() => unchangedVariants.value.fat);

// Corpus path (today's rupees), baseline against what-if, over at most 30 years.
const showChart = ref(false);
const PROJECTION_YEARS = 30;
const baselinePath = computed(() =>
  deflateProjectionPoints(fire.projection.value, baselineInflation.value, true),
);
const whatIfPath = computed(() =>
  deflateProjectionPoints(
    whatIfPlan.value.projection,
    levers.value.inflation ?? baselineInflation.value,
    true,
  ),
);
// Both paths stop at the same year, so their end figures can be compared.
const projectionYears = computed(() =>
  Math.max(0, Math.min(PROJECTION_YEARS, baselinePath.value.length - 1, whatIfPath.value.length - 1)),
);
const baselineProjection = computed(() => baselinePath.value.slice(0, projectionYears.value + 1));
const whatIfProjection = computed(() => whatIfPath.value.slice(0, projectionYears.value + 1));

// Spark series: one point a year, sampled every 5 years.
const sample = (points: { corpus: number }[]) =>
  points.length > 0
    ? points.filter((_, i, arr) => i % 5 === 0 || i === arr.length - 1).map((p) => p.corpus)
    : [0];
const baselineSparkData = computed(() => sample(baselineProjection.value));
const whatIfSparkData = computed(() => sample(whatIfProjection.value));

// Scenario manager state.
const newScenarioName = ref("");
function saveCurrentAsScenario() {
  if (!newScenarioName.value.trim()) return;
  const l = levers.value;
  const diff: LeverValues = {};
  if (l.annualExpenses !== null) diff.annualExpenses = l.annualExpenses;
  if (l.monthlyContribution !== null) diff.monthlyContribution = l.monthlyContribution;
  if (l.expectedReturn !== null) diff.expectedReturn = l.expectedReturn;
  if (l.swr !== null) diff.swr = l.swr;
  if (l.inflation !== null) diff.inflation = l.inflation;
  if (l.healthcareInflation !== null) diff.healthcareInflation = l.healthcareInflation;
  if (l.lumpSumWindfall) diff.lumpSumWindfall = l.lumpSumWindfall;
  if (l.householdStepUpPercentPerYear !== null) {
    diff.householdStepUpPercentPerYear = l.householdStepUpPercentPerYear;
  }
  scenarios.addScenario(newScenarioName.value.trim(), diff);
  newScenarioName.value = "";
}

function loadScenario(id: string) {
  const s = scenarios.scenarios.find((x) => x.id === id);
  if (!s) return;
  const v = s.leverValues;
  levers.value = {
    annualExpenses: v.annualExpenses ?? null,
    monthlyContribution: v.monthlyContribution ?? null,
    expectedReturn: v.expectedReturn ?? null,
    swr: v.swr ?? null,
    inflation: v.inflation ?? null,
    healthcareInflation: v.healthcareInflation ?? null,
    lumpSumWindfall: v.lumpSumWindfall ?? 0,
    householdStepUpPercentPerYear: v.householdStepUpPercentPerYear ?? null,
  };
}

// ---- Retire-by-age reverse solver (gh-issue #30) ----
// "Pick a target retirement age → see the required monthly SIP to get there."
//
// ADR-0006 Phase 1b (HIGH-2). This used to call a SECOND, closed-form reverse-SIP helper in
// `adequacy.ts` that never made the ADR-0006 migration: it discounted a CONSTANT today's-₹
// target, compounded at
// `rate/12`, and knew nothing about the savings step-up. It therefore quoted a DIFFERENT — always
// smaller — ₹/month than the dashboard hero for the same household at the same age, which is the
// cross-screen incoherence class this repo has been bitten by before. That function is deleted;
// this card now reads the ONE solver `requiredMonthlyContributionFor`, exactly as the hero does,
// so the two screens cannot disagree. Baseline plan only (the levers above do not feed it —
// per-lever what-if solving is the deferred #162 work), same as before.
// T-377: one shared range with the dashboard hero (the store clamps to it too) so the two
// sliders can never render different numbers for the same stored value (code-review M4).
const ageFloor = computed(() =>
  Math.max(SHARED_TARGET_AGE_MIN, Math.round((fire.anchorAge.value ?? 30) + 1)),
);
const ageCeiling = SHARED_TARGET_AGE_MAX;
const defaultTargetAge = computed(() => {
  const fromHousehold = fire.targetRetirementAge.value;
  const fallback = (fire.anchorAge.value ?? 30) + 15;
  const raw = Number.isFinite(fromHousehold) && (fromHousehold ?? 0) > 0 ? fromHousehold : fallback;
  return Math.min(ageCeiling, Math.max(ageFloor.value, Math.round(raw)));
});

// T-377 (QN-2): the retirement age is ONE shared session-only field (`ui.whatIfTargetAge`), set by
// the dashboard slider and read here. null = follow the household's saved target. Clamped to this
// page's own floor/ceiling so a hero value outside them can never render an impossible age here.
const targetAge = computed<number>(() => {
    const shared = ui.whatIfTargetAge;
    if (shared == null || !Number.isFinite(shared)) return defaultTargetAge.value;
    return Math.min(ageCeiling, Math.max(ageFloor.value, Math.round(shared)));
});

const solved = computed(() =>
  requiredMonthlyContributionFor({
    snapshot: household.data,
    assumptions: assumptions.values,
    // The page is badged "Whole household", so its years-to-go are the household's too.
    lens: { ...fire.solverLens.value, viewingMemberId: null },
    targetAge: targetAge.value,
  }),
);

/**
 * The card's view of that one solve. `reachable` is the honest gate: when the solver finds no
 * feasible monthly amount it returns Infinity, and rule 31 forbids rendering a fabricated finite
 * figure in its place — so the numbers are withheld and the card says so.
 */
const retireByAge = computed(() => {
  const r = solved.value;
  const reachable = r.enoughAsSaving || (r.solved && Number.isFinite(r.requiredMonthlyReal));
  const required = r.enoughAsSaving ? r.currentMonthlyReal : reachable ? r.requiredMonthlyReal : 0;
  return {
    reachable,
    enoughAsSaving: r.enoughAsSaving,
    yearsToTarget: r.yearsToTarget,
    requiredMonthlySIP: required,
    currentMonthlySIP: r.currentMonthlyReal,
    additionalMonthlySIP: Math.max(0, required - r.currentMonthlyReal),
    onTrack: reachable && required <= r.currentMonthlyReal,
  };
});

// True only once we actually have a FIRE target to solve against (empty-household guard).
const hasFireTarget = computed(() => (fire.fireNumber.value ?? 0) > 0);

function resetTargetAge() {
  // Clearing the shared field is the reset — it makes both screens follow the saved plan again.
  ui.setWhatIfTargetAge(null);
}
</script>

<template>
  <v-container fluid class="py-6 what-if-page">
    <LeafPageHeader
      eyebrow="FIRE · What-If"
      title="What-If Sandbox"
      description="Model salary, return and expense levers and watch your FIRE date shift live. Save scenarios for later comparison."
    >
      <template #actions>
        <v-chip
          v-if="scenarios.scenarios.length > 0"
          size="small"
          variant="tonal"
          color="info"
          prepend-icon="mdi-bookmark-multiple"
        >
          {{ scenarios.scenarios.length }} saved
        </v-chip>
        <v-btn variant="outlined" size="small" prepend-icon="mdi-refresh" @click="resetLevers">
          Reset to baseline
        </v-btn>
      </template>
    </LeafPageHeader>

    <WholeHouseholdBadge class="mb-4" />
    <DateCondition />
    <v-btn variant="text" color="primary" class="mb-2 px-0" data-testid="whatif-own-or-rent" :to="{ path: '/fire-goals', query: { open: 'own-or-rent' } }">
      Own or rent? Compare the two
    </v-btn>

    <v-alert v-if="unpaidBill > 0" type="warning" variant="tonal" class="mb-4" data-testid="whatif-unpaid-bill">
      This bill is {{ formatINRCompact(unpaidBill) }} more than your savings. It would have to be
      borrowed, which What-If cannot work out, so no date is shown.
    </v-alert>

    <!-- Prominent delta hero strip — 3 cards above the lever group -->
    <v-row dense class="mb-4 delta-hero">
      <v-col cols="12" md="4">
        <v-card variant="outlined" class="pa-4 interactive-card delta-card">
          <div class="delta-card__label">
            <v-icon icon="mdi-calendar-clock" size="16" class="mr-1" />
            FIRE date
          </div>
          <div class="delta-card__value text-currency">
            {{ whatIfFireYear ?? "—" }}
          </div>
          <div class="delta-card__sub text-medium-emphasis">
            baseline · {{ baselineFireYear ?? "—" }}
          </div>
          <div v-if="deltaText" class="mt-2">
            <v-chip :color="deltaColor" size="x-small" variant="tonal">{{ deltaText }}</v-chip>
          </div>
          <div v-else-if="unpaidBill === 0 && !Number.isFinite(whatIfYears)" class="text-caption text-warning mt-2">
            No date at this pace: not by the latest age we count
          </div>
        </v-card>
      </v-col>
      <v-col cols="12" md="4">
        <v-card variant="outlined" class="pa-4 interactive-card delta-card">
          <div class="delta-card__label">
            <v-icon icon="mdi-bullseye-arrow" size="16" class="mr-1" />
            <InfoTip term="fire-number">FIRE number to stop at {{ targetAge }}</InfoTip>
          </div>
          <div class="delta-card__value text-currency">
            {{ formatINRCompact(whatIfFireNumber) }}
          </div>
          <div class="delta-card__sub text-medium-emphasis">
            baseline · {{ formatINRCompact(baselineFireNumber) }}
          </div>
          <div class="mt-2">
            <DeltaChip
              :value="deltaCorpus"
              format="currency"
              size="x-small"
              invert-colors
            />
          </div>
        </v-card>
      </v-col>
      <v-col v-if="unpaidBill === 0" cols="12" md="4">
        <v-card variant="outlined" class="pa-4 interactive-card delta-card">
          <div class="d-flex align-start justify-space-between">
            <div>
              <div class="delta-card__label">
                <v-icon icon="mdi-chart-line" size="16" class="mr-1" />
                Corpus in {{ projectionYears }} years
              </div>
              <div class="delta-card__value text-currency">
                {{ formatINRCompact(whatIfProjection[whatIfProjection.length - 1]?.corpus ?? 0) }}
              </div>
              <div class="delta-card__sub text-medium-emphasis">
                baseline · {{ formatINRCompact(baselineProjection[baselineProjection.length - 1]?.corpus ?? 0) }}
              </div>
            </div>
            <Sparkline
              :data="whatIfSparkData"
              :width="68"
              :height="36"
              color="var(--color-primary)"
              :fill="true"
              aria-label="What-If corpus trajectory"
            />
          </div>
        </v-card>
      </v-col>
    </v-row>

    <v-row>
      <v-col cols="12" md="7">
        <v-card variant="outlined" class="pa-4 mb-3">
          <h2 class="text-subtitle-1 font-weight-bold mb-3">Income &amp; savings</h2>
          <v-row dense>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="expensesLever"
                type="number"
                label="Annual expenses (₹)"
                prefix="₹"
                density="comfortable"
                hint="Today's annual spend; what-if FIRE target derives from this"
                persistent-hint
              />
            </v-col>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="savingLever"
                type="number"
                label="Monthly contribution (₹)"
                prefix="₹"
                density="comfortable"
                hint="What you save and invest each month. Follows your spending until you type a figure."
                persistent-hint
              />
            </v-col>
            <v-col cols="12">
              <div class="d-flex align-center justify-space-between mb-1">
                <span class="text-caption">
                  Annual savings step-up:
                  <strong data-testid="whatif-stepup-value">{{ stepUpLever }}%</strong>
                  <span class="text-medium-emphasis"> / yr (real, above inflation)</span>
                </span>
              </div>
              <v-slider
                v-model="stepUpLever"
                :min="0"
                :max="15"
                :step="1"
                thumb-label="always"
                density="compact"
                color="primary"
                hide-details
                aria-label="Annual household savings step-up percent"
                data-testid="whatif-stepup-slider"
              />
              <div class="text-caption text-medium-emphasis">
                Grow what you save each year — watch the FIRE date move.
              </div>
            </v-col>
          </v-row>
        </v-card>

        <v-card variant="outlined" class="pa-4 mb-3">
          <h2 class="text-subtitle-1 font-weight-bold mb-3">Returns &amp; inflation</h2>
          <v-row dense>
            <v-col cols="12" md="6">
              <div class="d-flex align-center justify-space-between mb-1">
                <span class="text-caption">Expected return: <strong>{{ (returnLever * 100).toFixed(1) }}%</strong></span>
              </div>
              <v-slider v-model="returnLever" :min="0.03" :max="0.18" :step="0.001" thumb-label="always" density="compact" hide-details>
                <template #thumb-label="{ modelValue }">{{ percent(modelValue) }}</template>
              </v-slider>
            </v-col>
            <v-col cols="12" md="6">
              <div class="d-flex align-center justify-space-between mb-1">
                <span class="text-caption"><InfoTip term="swr">SWR</InfoTip>: <strong>{{ (swrLever * 100).toFixed(2) }}%</strong></span>
              </div>
              <v-slider v-model="swrLever" :min="0.02" :max="0.05" :step="0.0001" thumb-label="always" density="compact" hide-details>
                <template #thumb-label="{ modelValue }">{{ percent(modelValue, 2) }}</template>
              </v-slider>
            </v-col>
            <v-col cols="12" md="6">
              <div class="d-flex align-center justify-space-between mb-1">
                <span class="text-caption">Inflation: <strong>{{ (inflationLever * 100).toFixed(1) }}%</strong></span>
              </div>
              <v-slider v-model="inflationLever" :min="0.02" :max="0.10" :step="0.001" thumb-label="always" density="compact" hide-details>
                <template #thumb-label="{ modelValue }">{{ percent(modelValue) }}</template>
              </v-slider>
            </v-col>
            <v-col cols="12" md="6">
              <div class="d-flex align-center justify-space-between mb-1">
                <span class="text-caption">Health cost rise: <strong>{{ (healthcareLever * 100).toFixed(1) }}%</strong></span>
              </div>
              <v-slider v-model="healthcareLever" :min="0.04" :max="0.15" :step="0.001" thumb-label="always" density="compact" hide-details aria-label="Yearly rise in health costs">
                <template #thumb-label="{ modelValue }">{{ percent(modelValue) }}</template>
              </v-slider>
            </v-col>
          </v-row>
        </v-card>

        <v-card variant="outlined" class="pa-4 mb-3">
          <h2 class="text-subtitle-1 font-weight-bold mb-3">One-time money</h2>
          <v-row dense>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="levers.lumpSumWindfall"
                type="number"
                label="One-time money (₹)"
                prefix="₹"
                density="comfortable"
                hint="Received today, such as an inheritance. Enter a minus figure for a large bill."
                persistent-hint
              />
            </v-col>
          </v-row>
        </v-card>
      </v-col>

      <v-col cols="12" md="5">
        <v-card variant="outlined" class="pa-4 mb-3">
          <h2 class="text-subtitle-1 font-weight-bold mb-2">Delta vs baseline</h2>
          <v-row dense>
            <v-col cols="12">
              <div class="text-caption text-medium-emphasis">FIRE date</div>
              <div class="text-body-2">
                Baseline: <strong>{{ baselineFireYear ?? "—" }}</strong> (in {{ Number.isFinite(baselineYearsToFire) ? formatYearsMonths(Math.ceil(baselineYearsToFire)) : "—" }})
              </div>
              <div class="text-body-2">
                What-if: <strong>{{ whatIfFireYear ?? "—" }}</strong> (in {{ Number.isFinite(whatIfYears) ? formatYearsMonths(Math.ceil(whatIfYears)) : "—" }})
              </div>
              <v-chip v-if="deltaText" :color="deltaColor" size="small" variant="tonal" class="mt-2">
                {{ deltaText }}
              </v-chip>
            </v-col>
            <v-col cols="12" class="mt-3">
              <div class="text-caption text-medium-emphasis"><InfoTip term="fire-number">FIRE number to stop at {{ targetAge }}</InfoTip></div>
              <div class="text-body-2">
                Baseline: <strong>{{ formatINRCompact(baselineFireNumber) }}</strong>
              </div>
              <div class="text-body-2">
                What-if: <strong>{{ formatINRCompact(whatIfFireNumber) }}</strong>
              </div>
              <v-chip
                :color="deltaCorpus > 0 ? 'warning' : deltaCorpus < 0 ? 'success' : 'grey'"
                size="small"
                variant="tonal"
                class="mt-2"
              >
                Δ {{ deltaCorpus > 0 ? "+" : "" }}{{ formatINRCompact(deltaCorpus) }}
              </v-chip>
            </v-col>
            <v-col cols="12" class="mt-3">
              <div class="text-caption text-medium-emphasis">Lean / Fat shifts: to stop at {{ targetAge }}, in today's money</div>
              <div class="text-body-2">
                <InfoTip term="lean-fire">Lean</InfoTip>:
                {{ formatINRCompact(baselineLean) }} → {{ formatINRCompact(leanShiftWhatIf) }}
              </div>
              <div class="text-body-2">
                <InfoTip term="fat-fire">Fat</InfoTip>:
                {{ formatINRCompact(baselineFat) }} → {{ formatINRCompact(fatShiftWhatIf) }}
              </div>
            </v-col>
          </v-row>
        </v-card>

        <!-- Retire-by-age reverse solver (gh-issue #30) -->
        <v-card variant="outlined" class="pa-4 mb-3 retire-by-age" data-testid="retire-by-age-card">
          <div class="d-flex align-center justify-space-between mb-1">
            <h2 class="text-subtitle-1 font-weight-bold mb-0">
              <v-icon icon="mdi-target-account" size="18" class="mr-1" />
              Retire by age
            </h2>
            <v-btn
              variant="text"
              size="x-small"
              icon="mdi-refresh"
              aria-label="Reset target age to baseline"
              @click="resetTargetAge"
            />
          </div>
          <p class="text-caption text-medium-emphasis mb-3">
            The monthly SIP it takes to stop at this age, and how much more than today's saving that is.
          </p>

          <div class="d-flex align-center justify-space-between mb-1">
            <span class="text-caption">
              Retire by age:
              <strong class="font-mono" data-testid="retire-target-age">{{ targetAge }}</strong>
            </span>
            <span class="text-caption text-medium-emphasis font-mono">
              {{ retireByAge.yearsToTarget }} yr{{ retireByAge.yearsToTarget === 1 ? "" : "s" }} from now
            </span>
          </div>
          <v-btn
            variant="outlined"
            size="small"
            to="/fire-goals/dashboard"
            prepend-icon="mdi-tune-variant"
            data-testid="retire-age-change"
          >
            Change the age on the dashboard
          </v-btn>

          <div v-if="hasFireTarget && retireByAge.reachable" class="retire-grid mt-3">
            <div class="retire-cell">
              <div class="layer-label">Required monthly SIP</div>
              <div class="layer-value text-currency" data-testid="retire-required-sip">
                {{ formatINRCompact(retireByAge.requiredMonthlySIP ?? 0) }}
              </div>
              <!-- #207: the required SIP is the STARTING real amount of a plan that rises with
                   income, not a flat one — one exported clause, drift-locked in
                   `lens-coverage-invariant.spec.ts`. -->
              <div class="layer-detail">
                to start,
                {{ retireByAge.enoughAsSaving ? ENOUGH_AS_SAVING_CLAUSE : PRESCRIPTION_GROWTH_CLAUSE }}
                — to hit your FIRE number by {{ targetAge }}
              </div>
            </div>
            <div class="retire-cell">
              <div class="layer-label">Additional SIP needed</div>
              <div
                class="layer-value text-currency"
                :class="retireByAge.additionalMonthlySIP > 0 ? 'text-warning' : 'text-success'"
                data-testid="retire-additional-sip"
              >
                {{ retireByAge.additionalMonthlySIP > 0 ? "+" : ""
                }}{{ formatINRCompact(retireByAge.additionalMonthlySIP ?? 0) }}
              </div>
              <div class="layer-detail">
                beyond your current {{ formatINRCompact(retireByAge.currentMonthlySIP ?? 0) }}/mo
              </div>
            </div>
          </div>

          <div
            v-if="hasFireTarget && retireByAge.reachable"
            class="d-flex align-center justify-space-between mt-3"
          >
            <v-chip
              size="small"
              variant="tonal"
              :color="retireByAge.onTrack && !fire.dateCondition.value ? 'success' : 'warning'"
              :prepend-icon="retireByAge.onTrack && !fire.dateCondition.value ? 'mdi-check-circle' : 'mdi-alert'"
              data-testid="retire-ontrack-chip"
            >
              {{ !retireByAge.onTrack ? "Needs more" : fire.dateCondition.value ? "Enough, on the condition above" : "On track" }}
            </v-chip>
            <span class="text-caption text-medium-emphasis text-right">
              <template v-if="retireByAge.onTrack">
                Today's {{ formatINRCompact(retireByAge.currentMonthlySIP ?? 0) }}/mo already gets you
                there<template v-if="retireByAge.enoughAsSaving">, {{ ENOUGH_AS_SAVING_CLAUSE }}</template>.
              </template>
              <template v-else>
                Step up to {{ formatINRCompact(retireByAge.requiredMonthlySIP ?? 0) }}/mo to start,
                {{ PRESCRIPTION_GROWTH_CLAUSE }}, to retire by {{ targetAge }}.
              </template>
            </span>
          </div>
          <div
            v-else-if="hasFireTarget"
            class="text-caption text-medium-emphasis mt-3"
            data-testid="retire-unreachable"
          >
            At these assumptions you don't get there by {{ targetAge }} — there is no honest
            monthly amount that closes it, so we're not going to invent one. Drag the age above, or
            review your assumptions on /preferences.
          </div>
          <div v-else class="text-caption text-medium-emphasis mt-3">
            Add income, expenses and investments first — then this solves the SIP you'd need.
          </div>
        </v-card>

        <v-card variant="outlined" class="pa-4 mb-3">
          <div class="d-flex align-center justify-space-between mb-2">
            <h2 class="text-subtitle-1 font-weight-bold mb-0">
              <v-icon icon="mdi-bookmark-multiple-outline" size="18" class="mr-1" />
              Saved scenarios
            </h2>
            <span class="text-caption text-medium-emphasis font-mono">
              {{ scenarios.scenarios.length }}
            </span>
          </div>
          <v-row dense align="center">
            <v-col cols="9">
              <v-text-field
                v-model="newScenarioName"
                label="Name this scenario"
                density="compact"
                hide-details
                placeholder="e.g. Move to Tier-2 city"
              />
            </v-col>
            <v-col cols="3" class="text-right">
              <v-btn
                size="small"
                variant="flat"
                color="primary"
                :disabled="!newScenarioName.trim()"
                aria-label="Save scenario"
                @click="saveCurrentAsScenario"
              >
                <v-icon icon="mdi-content-save" />
              </v-btn>
            </v-col>
          </v-row>
          <div v-if="scenarios.scenarios.length > 0" class="scenarios-chip-list mt-3">
            <v-chip
              v-for="s in scenarios.scenarios"
              :key="s.id"
              size="small"
              variant="tonal"
              color="primary"
              closable
              class="scenario-chip"
              :title="`${Object.keys(s.leverValues).length} levers overridden — click to load`"
              @click="loadScenario(s.id)"
              @click:close="confirmDelete('this saved scenario', () => scenarios.removeScenario(s.id))"
            >
              <v-icon icon="mdi-tray-arrow-up" size="14" class="mr-1" />
              {{ s.name }}
              <span class="scenario-chip__count font-mono">
                · {{ Object.keys(s.leverValues).length }}
              </span>
            </v-chip>
          </div>
          <div v-else class="text-caption text-medium-emphasis mt-3">
            No scenarios yet — adjust the levers and save your first one. Click a chip later to reload it.
          </div>
        </v-card>
      </v-col>
    </v-row>

    <v-expansion-panels v-if="unpaidBill === 0" v-model="showChart" class="mt-3">
      <v-expansion-panel value="chart">
        <v-expansion-panel-title>
          <v-icon icon="mdi-chart-multiline" size="18" class="mr-2" />
          Side-by-side corpus projection
        </v-expansion-panel-title>
        <v-expansion-panel-text>
          <div class="text-caption text-medium-emphasis mb-3">
            {{ projectionYears }} years, in today's rupees, sampled every 5 years. Each sparkline traces the path your corpus would take.
          </div>
          <div class="projection-grid">
            <div class="projection-row">
              <div class="projection-row__label">Baseline</div>
              <Sparkline
                :data="baselineSparkData"
                :width="240"
                :height="42"
                color="var(--color-gray-500)"
                :fill="true"
                aria-label="Baseline corpus trajectory"
              />
              <div class="projection-row__value text-currency">
                {{ formatINRCompact(baselineProjection[baselineProjection.length - 1]?.corpus ?? 0) }}
              </div>
            </div>
            <div class="projection-row">
              <div class="projection-row__label">What-If</div>
              <Sparkline
                :data="whatIfSparkData"
                :width="240"
                :height="42"
                color="var(--color-primary)"
                :fill="true"
                aria-label="What-If corpus trajectory"
              />
              <div class="projection-row__value text-currency">
                {{ formatINRCompact(whatIfProjection[whatIfProjection.length - 1]?.corpus ?? 0) }}
              </div>
            </div>
          </div>
          <div class="text-caption text-medium-emphasis mt-3 font-mono">
            Household members · {{ household.members.length }}
          </div>
        </v-expansion-panel-text>
      </v-expansion-panel>
    </v-expansion-panels>

    <DiscoveryFooter
      :also-show-keys="[
        'fire.coast',
        'fire.barista',
        'fire.stressTest',
        'fire.healthcareBuffer',
      ]"
    />
  </v-container>
</template>

<style scoped>
/* The always-on value bubble sits above the thumb; keep it off the label above. */
.what-if-page :deep(.v-slider) {
  margin-top: 30px;
}

.what-if-page {
  max-width: 1280px;
}

.delta-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.delta-card__label {
  font-size: var(--type-xs);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
}

.delta-card__value {
  font-size: var(--type-2xl);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-tight);
  line-height: var(--leading-tight);
  margin-top: 2px;
}

.delta-card__sub {
  font-size: var(--type-xs);
  font-family: var(--font-mono);
}

.scenarios-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.scenario-chip {
  cursor: pointer;
}

.scenario-chip__count {
  font-size: 11px;
  opacity: 0.75;
  margin-left: 4px;
}

.projection-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.projection-row {
  display: grid;
  grid-template-columns: 80px 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-muted);
}

.projection-row__label {
  font-size: var(--type-xs);
  text-transform: uppercase;
  letter-spacing: var(--tracking-wide);
  color: var(--text-secondary);
  font-weight: var(--weight-semibold);
}

.projection-row__value {
  font-size: var(--type-md);
  font-weight: var(--weight-semibold);
  text-align: right;
}

/* Retire-by-age reverse solver (gh-issue #30) — mirrors FamilyLayerCard's layer idiom. */
.retire-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.retire-cell .layer-label {
  font-size: var(--type-xs);
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: var(--tracking-wide);
  margin-bottom: 4px;
}

.retire-cell .layer-value {
  font-size: var(--type-xl);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-tight);
  line-height: var(--leading-tight);
}

.retire-cell .layer-detail {
  font-size: var(--type-xs);
  color: var(--text-secondary);
  margin-top: 2px;
}

@media (max-width: 599px) {
  .retire-grid {
    grid-template-columns: 1fr;
  }
}
</style>
