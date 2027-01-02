<script setup lang="ts">
/**
 * FireMilestonesCard — Coast FIRE + Barista FIRE callouts +
 * audit-mandated 3-variant chips (Lean / Regular / Fat).
 *
 * Phase 4 Stage I per docs/goals/build-firekaro-mvp-v5.md §7.
 * Audit Entry #2 A2.1 (multiplier model) + A2.3 (Coast) + A2.5 (Barista).
 *
 * Feature-gating:
 *  - Coast section: fire.coast
 *  - Barista section: fire.barista
 *  - Variant chips always shown (core FIRE concept).
 */
import { progressTowards } from "@/lib/progress-percent";
import { stopAgeVariants } from "@/lib/stop-age-variants";
import { computed, ref } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useFireDerive } from "@/lib/useFireDerive";
import { useFeaturesStore } from "@/stores/features";
import { calculateCoastFire, baristaNeed } from "@/lib/coast-fire";
import { incomeIfYouStopToday } from "@/lib/income-today";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { formatINRCompact } from "@/lib/formatters";
import { coastFireBlurb, baristaFireBlurb } from "@/lib/fire-milestone-copy";
import CoastTrajectoryChart from "@/components/charts/CoastTrajectoryChart.vue";
import MilestoneLadder, { type LadderMilestone } from "@/components/dashboard/viz/MilestoneLadder.vue";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const features = useFeaturesStore();
const fire = useFireDerive();

// Variant bands, reconciled to the headline FIRE target (audit Entry #2 A2.1).
// Family-layer obligations + the healthcare reservation are FIXED costs that
// don't shrink if you live leaner — only your lifestyle (base) expenses scale.
// So Regular === the headline FIRE number; Lean/Fat scale only the base by the
// user-editable multipliers (A2.4, /preferences §Variants) and keep the fixed
// buffers constant.
const leanMult = computed(() => assumptions.values.leanMultiplier);
const fatMult = computed(() => assumptions.values.fatMultiplier);
// All three are priced from one plan, for stopping at one age. Priced at different times, Lean can
// come out above Regular.
const variants = computed(() =>
  stopAgeVariants(fire.planRun.value, fire.planParts.value, leanMult.value, fatMult.value),
);
const leanPctLabel = computed(() => `${Math.round(leanMult.value * 100)}% lifestyle + buffers`);
const fatPctLabel = computed(() => `${Math.round(fatMult.value * 100)}% lifestyle + buffers`);

const startYear = new Date().getFullYear();
const anchorAge = computed(() => fire.anchorAge.value);
const yearsToRetirement = computed(() => {
  return Math.max(0, fire.stopAge.value - (anchorAge.value || 35));
});

// ADR-0010: the savings held today are also for the goals paid before the stop.
const goalsOnTheWay = computed(() => fire.planRun.value.goalsDueBeforeReal(yearsToRetirement.value));
/** What Coast discounts. With goals on the way, the solver's own bar at the stop year. */
const coastTarget = computed(() => {
  const run = fire.planRun.value;
  if (!(goalsOnTheWay.value > 0)) {
    return { fireNumber: run.fireNumber, targetDriftRate: run.effectiveTargetDriftRate };
  }
  const years = yearsToRetirement.value;
  return {
    fireNumber: run.regularTargetSchedule(years) / Math.pow(1 + assumptions.values.inflation, years),
    targetDriftRate: 0,
  };
});

const realReturn = computed(() => {
  // ADR-0006 / gh #180 — the ONE real return, read straight off the kernel.
  //
  // This used to be `realReturnForCoast(blendedReturn, householdInflation())`, i.e. the nominal
  // return deflated at the household EXPENSE BASKET, while the hero six inches above deflated at
  // GENERAL CPI. Two real returns for one household on one dashboard — the live two-rate
  // contradiction #180 was filed for. `realBlendedReturn` is the kernel's `(1+r)/(1+CPI) − 1`,
  // the same figure the headline solver, the Monte Carlo band and the projection chart use.
  //
  // A1 (gh-issue #9 L2): NO positive clamp — a negative real return must flow through so
  // coast-fire returns coastCorpus = fireNumber (you cannot coast).
  return fire.realBlendedReturn.value;
});

const coast = computed(() =>
  calculateCoastFire({
    fireNumber: coastTarget.value.fireNumber,
    yearsToRetirement: yearsToRetirement.value,
    realReturn: realReturn.value,
    // ADR-0006 Phase 1b — the FIRE number this card discounts is NOT constant in today's rupees:
    // it rises because the household's spending basket outruns the CPI the return above is
    // deflated by. Discounting a flat target under-stated the coast corpus and told the user they
    // could stop saving earlier than they can.
    //
    // Phase 1c: at the EFFECTIVE drift. `realTargetDriftRate` is now only the BASE leg's rate —
    // it misses the medical reservation running at 9% (and the goal caps running the other way),
    // so it under-states the target this card discounts, i.e. it errs optimistic. Coast-FIRE
    // takes one rate, so it gets the one rate that reproduces the kernel's own target curve.
    targetDriftRate: coastTarget.value.targetDriftRate,
  }),
);

/**
 * ADR-0006 Phase 1c — the today's-₹ FIRE target at year `t`, handed to the trajectory chart so
 * its target line is the kernel's own curve (rising, and bending as dated goals fall due) rather
 * than a flat line the corpus can meet years early.
 */
const targetRealAt = computed(() => {
  const componentsAt = fire.planRun.value.regularTargetComponentsRealAt;
  return (t: number) => componentsAt(t).total;
});

const goalsPaidRealAt = computed(() => {
  const paidAt = fire.planRun.value.goalsPaidNominalAt;
  const inflation = assumptions.values.inflation;
  return (t: number) => paidAt(t) / Math.pow(1 + inflation, Math.max(0, t));
});

const baristaIncome = computed(() => {
  // Assume half of current household income as barista income — a useful
  // illustrative default. The user can override on /preferences §Variants
  // once the editable barista field lands.
  // Work income only: rent and interest carry on anyway, and the savings already earn their own.
  return (fire.annualIncome.value.salaryIncome + fire.annualIncome.value.businessShare) * 0.5;
});

// Folded: one short line until asked (the full terms are long).
const showBarista = ref(false);

const barista = computed(() => {
  // F10: health premiums start when the full-time job ends, part-time work or not.
  const reserve = fire.planRun.value.healthPremiumReserve;
  const need = baristaNeed({
    annualExpenses: fire.annualExpensesToday.value,
    baristaIncome: baristaIncome.value,
    swr: fire.planRun.value.effectiveSWR,
    // The NPS pension is not paid while still working part-time, so it covers no draw.
    taxProfile: { ...fire.planRun.value.taxProfile, pensionAnnual: 0 },
    coastCorpus: calculateCoastFire({
      fireNumber: Math.max(0, coastTarget.value.fireNumber - reserve),
      yearsToRetirement: yearsToRetirement.value,
      realReturn: realReturn.value,
      targetDriftRate: coastTarget.value.targetDriftRate,
    }).coastCorpus,
    yearsToRetirement: yearsToRetirement.value,
    realReturn: realReturn.value,
    expenseDrift: fire.planRun.value.realTargetDriftRate,
  });
  const baristaCorpus = need.corpus + reserve;
  // The shortfall comes from money that can be reached now, after loans, planned goals and an
  // emergency fund, the same money "If you stopped working today" draws on (not PF or property).
  const reachable = incomeIfYouStopToday(household.data, assumptions.values, {
    today: todayIsoLocal(),
    year: new Date().getFullYear(),
    fy: getCurrentFinancialYear(),
  }, fire.propertyAssumed.value).basis.money;
  return {
    baristaCorpus,
    drawsPresentValue: need.drawsPresentValue,
    reachableShort: reachable < need.drawsPresentValue,
    hasReachedBarista: (held: number) => held >= baristaCorpus && reachable >= need.drawsPresentValue,
  };
});

// The money the FIRE screen counts: a locked part of NPS cannot pay for any of these.
const currentCorpus = computed(() => fire.fireWithdrawableCorpus.value);

// gh #39: with no FIRE target (zero expenses) coast/barista corpora are 0, so
// hasReachedCoast/Barista(0) is trivially true and baristaProgress would read 100% —
// a brand-new zero-data user is falsely shown "Reached". Gate on a real target.
const hasFireTarget = computed(() => fire.fireNumber.value > 0);

// Option-D ladder (contract §3.6): Lean / Regular / Fat pins with amounts on one rail. Regular's age
// is the kernel-owned householdFireAge (never a re-derived copy; the #33/#65 coherence class).
// Regular's amount is the FIRE number for stopping at the planned age. The pins carry no age.
const ladderMilestones = computed<LadderMilestone[]>(() => {
  // A pin with goals in it is not the named amount, so it says so.
  const suffix = goalsOnTheWay.value > 0 ? " + goals" : "";
  const pin = (label: string, amount: number, color: string) => ({
    label: `${label}${suffix}`,
    amount: amount + goalsOnTheWay.value,
    age: null,
    color,
  });
  return [
    // Lean's pin green mirrors the chart palette's debt-green (chartColors), Regular = success,
    // Fat = primary — the mockup's pin colors.
    pin("Lean", variants.value.lean, "#7cb342"),
    pin("Regular", variants.value.regular, "rgb(var(--v-theme-success))"),
    pin("Fat", variants.value.fat, "rgb(var(--v-theme-primary))"),
  ];
});

const coastProgress = computed(() => {
  if (!hasFireTarget.value) return 0;
  if (coast.value.coastCorpus <= 0) return 0;
  return progressTowards(currentCorpus.value, coast.value.coastCorpus);
});

const baristaProgress = computed(() => {
  if (!hasFireTarget.value) return 0;
  if (barista.value.baristaCorpus <= 0) return 100;
  const percent = progressTowards(currentCorpus.value, barista.value.baristaCorpus);
  return barista.value.hasReachedBarista(currentCorpus.value) ? percent : Math.min(99, percent);
});
</script>

<template>
  <v-card variant="outlined" class="fire-milestones-card" data-testid="fire-milestones-card">
    <v-card-title>FIRE milestones</v-card-title>
    <v-card-text>
      <!-- Option-D ladder: where the current corpus sits vs Lean / Regular / Fat (amounts +
           ages on the rail). Only meaningful with a real FIRE target — the zero-data state
           keeps the honest ₹0 variant chips below instead (gh #39 class). -->
      <template v-if="hasFireTarget">
        <MilestoneLadder
          :corpus-now="currentCorpus"
          :milestones="ladderMilestones"
          class="mb-1"
          data-testid="milestone-ladder"
        />
        <div class="text-caption text-medium-emphasis mb-4" data-testid="ladder-amounts">
          Lean {{ formatINRCompact(variants.lean) }} ({{ leanPctLabel }}) · Regular
          {{ formatINRCompact(variants.regular) }}, your FIRE number · Fat {{ formatINRCompact(variants.fat) }}
          ({{ fatPctLabel }}). All three are for stopping at {{ fire.stopAge.value }}, in today's rupees.
          <template v-if="goalsOnTheWay > 0">
            {{ formatINRCompact(goalsOnTheWay) }} of goals fall due before {{ fire.stopAge.value }}, so the
            pins above add it to each.{{
              fire.goalShortfalls.value.length ? " Your savings do not fully cover them; the plan assumes you borrow." : ""
            }}
          </template>
        </div>
      </template>
      <!-- Variant chips (zero-data fallback — the ladder carries these figures once a target exists) -->
      <div v-else class="variant-grid mb-4">
        <div class="variant-chip">
          <div class="variant-label">Lean FIRE</div>
          <div class="variant-value">{{ formatINRCompact(variants.lean) }}</div>
          <div class="variant-detail">{{ leanPctLabel }}</div>
        </div>
        <div class="variant-chip variant-primary">
          <div class="variant-label">Regular FIRE</div>
          <div class="variant-value">{{ formatINRCompact(variants.regular) }}</div>
          <div class="variant-detail">your full FIRE target</div>
        </div>
        <div class="variant-chip">
          <div class="variant-label">Fat FIRE</div>
          <div class="variant-value">{{ formatINRCompact(variants.fat) }}</div>
          <div class="variant-detail">{{ fatPctLabel }}</div>
        </div>
      </div>

      <!-- Coast FIRE callout -->
      <div v-if="features.isEnabled('fire.coast')" class="milestone-block">
        <div class="d-flex align-center justify-space-between mb-1">
          <strong>Coast FIRE</strong>
          <v-chip
            v-if="hasFireTarget && !fire.dateCondition.value && coast.hasReachedCoast(currentCorpus)"
            color="success"
            size="small"
            variant="tonal"
          >
            <v-icon icon="mdi-check-circle" size="small" class="mr-1" />
            Reached
          </v-chip>
          <v-chip
            v-else
            color="info"
            size="small"
            variant="tonal"
          >
            {{ coastProgress }}% of way there
          </v-chip>
        </div>
        <!-- gh #39 (new-user path): the descriptive prose + trajectory chart are only
             meaningful with a real FIRE target. Without one (zero-data user) they'd assert
             "at ₹0 your corpus compounds to your full FIRE number (no contributions needed)" —
             an absurd false positive. Gate on hasFireTarget; show an honest prompt otherwise. -->
        <div class="text-body-2 text-medium-emphasis">
          {{ coastFireBlurb(hasFireTarget, formatINRCompact(coast.coastCorpus)) }}
        </div>
        <v-progress-linear
          :model-value="coastProgress"
          color="primary"
          height="8"
          rounded
          class="mt-2"
        />
        <!-- A21.1 — corpus-vs-Coast trajectory chart (only with a real FIRE target — gh #39) -->
        <CoastTrajectoryChart
          v-if="hasFireTarget"
          :current-corpus="currentCorpus"
          :fire-number="fire.planRun.value.fireNumber"
          :years-to-retirement="yearsToRetirement"
          :real-return="realReturn"
          :start-year="startYear"
          :target-real-at="targetRealAt"
          :goals-paid-real-at="goalsPaidRealAt"
        />
      </div>

      <!-- Barista FIRE callout -->
      <div v-if="features.isEnabled('fire.barista')" class="milestone-block">
        <div class="d-flex align-center justify-space-between mb-1">
          <strong>Barista FIRE</strong>
          <v-chip
            v-if="hasFireTarget && !fire.dateCondition.value && barista.hasReachedBarista(currentCorpus)"
            color="success"
            size="small"
            variant="tonal"
          >
            <v-icon icon="mdi-check-circle" size="small" class="mr-1" />
            Reached
          </v-chip>
          <v-chip v-else color="info" size="small" variant="tonal">
            {{ baristaProgress }}% of way there
          </v-chip>
        </div>
        <div class="text-body-2 text-medium-emphasis" data-testid="barista-short">
          <template v-if="hasFireTarget">
            Part-time until {{ fire.stopAge.value }}: needs {{ formatINRCompact(barista.baristaCorpus) }} saved now.
            <span v-if="barista.reachableShort" class="text-warning">Too little is within reach before retiring.</span>
          </template>
          <template v-else>Add income and expenses to see this.</template>
        </div>
        <v-btn
          variant="text"
          color="primary"
          size="small"
          class="px-0"
          :aria-expanded="showBarista"
          data-testid="barista-more"
          @click="showBarista = !showBarista"
        >
          {{ showBarista ? "Hide details" : "Show details" }}
        </v-btn>
        <div v-if="showBarista" data-testid="barista-details">
          <div class="text-body-2 text-medium-emphasis">
            {{ baristaFireBlurb(hasFireTarget, formatINRCompact(barista.baristaCorpus), formatINRCompact(baristaIncome), barista.reachableShort, fire.stopAge.value) }}
          </div>
          <div v-if="hasFireTarget && barista.reachableShort" class="text-body-2 text-warning mt-1">
            You would draw about {{ formatINRCompact(barista.drawsPresentValue) }} before retiring, more than the
            money you can reach today after loans, goals, health premiums and an emergency fund.
          </div>
        </div>
        <v-progress-linear
          :model-value="baristaProgress"
          color="primary"
          height="8"
          rounded
          class="mt-2"
        />
      </div>
    </v-card-text>
  </v-card>
</template>

<style scoped>
.variant-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}
@media (max-width: 600px) {
  .variant-grid { grid-template-columns: 1fr; }
}
.variant-chip {
  padding: 12px;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.04);
  text-align: center;
}
.variant-chip.variant-primary {
  background: rgba(var(--v-theme-primary), 0.08);
  border: 1px solid rgba(var(--v-theme-primary), 0.2);
}
.variant-label {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: rgba(var(--v-theme-on-surface), 0.65);
}
.variant-value {
  font-size: 1.25rem;
  font-weight: 700;
  font-family: var(--font-mono);
  margin: 4px 0;
}
.variant-detail {
  font-size: 0.7rem;
  color: rgba(var(--v-theme-on-surface), 0.55);
}
.milestone-block {
  padding: 12px 0;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.milestone-block:last-child { border-bottom: none; }
</style>
