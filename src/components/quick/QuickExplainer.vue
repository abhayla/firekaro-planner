<script setup lang="ts">
/**
 * T-378 (QN-4) — "why is the number so big?" + "how we got this", rendered from LIVE kernel
 * outputs. Design SSOT: docs/design/2026-08-27-quick-number-gap-hero/option-c-merged.html.
 *
 * Store-driven on purpose (no props): the same component renders on the `/quick` result AND
 * collapsed inside the dashboard hero, and both must show the SAME numbers as the hero beside them.
 * Every figure comes from `useFireDerive()` / `required-contribution.ts` — nothing is re-computed
 * here (contract section 5), which is what makes the explainer safe to trust.
 */
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import {
  assumptionsLine,
  epfNote,
  howWeGotThis,
  whySoBigBullets,
  type ExplainerInput,
} from "@/lib/quick-number-copy";
import { familyLines, numberParts } from "@/lib/number-parts";
import { QUICK_UNACCOUNTED_ID } from "@/lib/quick-number";
import { saleTaxGrossUp } from "@/lib/withdrawal-tax";
import { formatINRCompact } from "@/lib/formatters";

withDefaults(defineProps<{ dense?: boolean }>(), { dense: false });

const fire = useFireDerive();
const h = useHouseholdStore();
const a = useAssumptionsStore();
const ui = useUiStore();

const req = computed(() => fire.requiredContribution.value);

/** Today-rupee sum of every planned goal — the same lines T-376 made count toward the number. */
const plannedGoalsLumpToday = computed(() =>
  h.data.expenses.plannedFuture.reduce((s, p) => s + (p.todayAmount ?? 0), 0),
);

/** Take-home the quick visitor did not account for, counted as spending. */
const unaccountedAnnual = computed(
  () => 12 * (h.data.expenses.recurring.find((r) => r.id === QUICK_UNACCOUNTED_ID || r.id === "quick-unaccounted")?.amount ?? 0),
);

const input = computed<ExplainerInput>(() => ({
  spendTodayAnnual: fire.heroHeadline.value.isMember ? undefined : fire.annualExpensesToday.value,
  unaccountedAnnual: unaccountedAnnual.value,
  // NET of post-tax NPS annuity income — the base the kernel actually capitalises.
  annualExpensesToday: req.value.netAnnualExpensesReal,
  withdrawalTaxAnnual: req.value.withdrawalTaxAnnualReal,
  rentAnnual: req.value.rentAnnualReal,
  rentCoversSpending: req.value.rentCoversSpending,
  baseCorpus: req.value.needBaseReal,
  swrUsed: req.value.swrUsed,
  targetAge: fire.heroTargetAge.value,
  planToAge: fire.planToAge.value,
  plannedGoalsLumpToday: plannedGoalsLumpToday.value,
  // The two components an earlier draft left out — without them the four steps explained only
  // ~83% of the headline they sit beside (code-review H5 / FinTech HIGH 7).
  // From the AT-TARGET solver run, never the stored-target one — otherwise dragging the hero
  // slider recomputes step 1's SWR while steps 2 and 3 stay pinned to the old age, and the five
  // steps stop summing to the headline six inches above them (blind verification finding 2).
  plannedGoalsCorpus: req.value.needPlannedGoalsReal,
  goalsPaidBeforeReal: req.value.progressNeedReal - req.value.needReal,
  unpaidGoal: fire.heroHeadline.value.isMember ? undefined : fire.goalShortfalls.value[0],
  healthcareReservation: req.value.needHealthcareReservationReal,
  healthPremium: req.value.needHealthPremiumReal,
  currentCorpus: fire.fireWithdrawableCorpus.value,
  monthlyContributionReal: req.value.currentMonthlyReal,
  expectedReturn: fire.blendedReturn.value,
  // ADR-0006 — two DIFFERENT rates, and the copy names both: general CPI is only the display
  // deflator; the household basket is what the target itself grows at. Both come from the kernel.
  inflation: a.values.inflation,
  householdInflation: fire.householdInflation.value,
  yearsToTarget: req.value.yearsToTarget,
  haveAtTargetReal: req.value.haveAtTargetReal,
  needReal: req.value.needReal,
  needNominal: req.value.needNominal,
  targetYear: new Date().getFullYear() + req.value.yearsToTarget,
  guess: ui.quick?.guess,
}));

// Rule 31: with no FIRE target there is nothing honest to explain — make NO claim rather than
// narrating a story around zeroes.
const hasTarget = computed(() => req.value.hasTarget && req.value.needReal > 0);
const parts = computed(() =>
  numberParts({
    living: req.value.needBaseReal,
    goals: req.value.needPlannedGoalsReal,
    medical: req.value.needHealthcareReservationReal,
  }),
);
const family = computed(() => {
  const mixes = fire.taxProfile.value.mixes;
  const today = fire.planRun.value.regularTargetComponentsRealAt(0).base;
  return familyLines({
    goals: req.value.needPlannedGoalsReal,
    familyToday: fire.familyLayerCorpus.value,
    goalsToday: fire.familyLayer.value.allPlannedGoals.reduce((s, g) => s + (g.todayAmount ?? 0), 0),
    taxGrossUp: saleTaxGrossUp(mixes[mixes.length - 1]!),
    drift: today > 0 ? req.value.needBaseReal / today : 1,
  });
});
const bullets = computed(() => whySoBigBullets(input.value));
const steps = computed(() => howWeGotThis(input.value));
const assumptions = computed(() => assumptionsLine(input.value));
// #223 — the toggle's ground truth is whether the household actually carries an EPF row for the
// self member, so this stays correct through a reload with no extra state to keep in sync.
const note = computed(() =>
  epfNote(h.data.investments.some((i) => i.type === "EPF_VPF" && i.ownerId === "quick-self")),
);
</script>

<template>
  <div v-if="hasTarget" class="quick-explainer" data-testid="quick-explainer">
    <div class="mb-4" data-testid="number-bar">
      <p class="text-body-2 font-weight-bold mb-2">
        {{ formatINRCompact(req.needReal) }} at age {{ fire.heroTargetAge.value }} is made of
      </p>
      <div class="number-bar" aria-hidden="true">
        <span
          v-for="p in parts"
          :key="p.key"
          :class="`number-bar__part number-bar__part--${p.key}`"
          :style="{ width: `${p.share}%` }"
        />
      </div>
      <ul class="number-bar__legend">
        <li v-for="p in parts" :key="p.key" class="text-body-2">
          <span :class="`number-bar__dot number-bar__part--${p.key}`" aria-hidden="true" />
          {{ p.label }}: <b>{{ formatINRCompact(p.value) }}</b> ({{ Math.round(p.share) }}%)
          <ul v-if="p.key === 'goals' && family.length" class="number-bar__sub" data-testid="number-bar-family">
            <li v-for="f in family" :key="f.label" class="text-caption">
              {{ f.label }}: {{ formatINRCompact(f.value) }}
            </li>
            <li v-if="plannedGoalsLumpToday > 0" class="text-caption text-medium-emphasis">
              Your goals list adds to {{ formatINRCompact(plannedGoalsLumpToday) }} at today's prices. Some costs,
              such as education, rise faster than other prices.
            </li>
          </ul>
        </li>
      </ul>
    </div>

    <v-card variant="outlined" :class="dense ? 'pa-4' : 'pa-6'" class="mb-4">
      <h3 class="text-subtitle-1 font-weight-bold font-display mb-3">
        Why is the number so big?
      </h3>
      <ul class="quick-explainer__list" data-testid="quick-why-list">
        <li v-for="(line, i) in bullets" :key="i" class="text-body-2 mb-2">{{ line }}</li>
      </ul>
    </v-card>

    <v-card variant="outlined" :class="dense ? 'pa-4' : 'pa-6'">
      <h3 class="text-subtitle-1 font-weight-bold font-display mb-3">
        How we got this — no magic
      </h3>
      <ol class="quick-explainer__list" data-testid="quick-steps-list">
        <li v-for="(line, i) in steps" :key="i" class="text-body-2 mb-2">{{ line }}</li>
      </ol>
      <p v-if="note" class="text-caption text-medium-emphasis mt-3" data-testid="quick-epf-note">
        {{ note }}
      </p>
      <p class="text-caption text-medium-emphasis mt-3" data-testid="quick-assumptions">
        {{ assumptions }}
      </p>
      <RouterLink class="text-caption" to="/preferences#pref-section-assumptions">
        Change any assumption in the full planner
      </RouterLink>
    </v-card>
  </div>
</template>

<style scoped>
.number-bar {
  display: flex;
  gap: 2px;
  height: 14px;
  border-radius: 7px;
  overflow: hidden;
}
.number-bar__part--living {
  background: rgb(var(--v-theme-primary));
}
.number-bar__part--goals {
  background: rgb(var(--v-theme-fire-orange));
}
.number-bar__part--medical {
  background: rgb(var(--v-theme-success));
}
.number-bar__legend {
  list-style: none;
  padding: 0;
  margin-top: 8px;
}
.number-bar__sub {
  list-style: none;
  padding-left: 16px;
}
.number-bar__dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 6px;
}
.quick-explainer__list {
  padding-left: 1.1rem;
}
.quick-explainer__list li {
  line-height: 1.5;
}
</style>
