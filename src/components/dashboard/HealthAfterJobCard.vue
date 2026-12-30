<script setup lang="ts">
/** F10: the family health premium that starts when the employer's cover ends. */
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive } from "@/lib/derive";
import {
  DEFAULT_PREMIUM_RISE,
  PREMIUM_RISE_EASED_BY,
  PREMIUM_RISE_HOLD_YEARS,
  ownHealthPremiums,
} from "@/lib/health-after-job";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const ui = useUiStore();

const premium = computed(() => household.data.healthPremiumAfterJob ?? 0);
const own = computed(() => ownHealthPremiums(household.data));
const risePercent = computed(
  () => Math.round((household.data.healthPremiumRise ?? DEFAULT_PREMIUM_RISE) * 1000) / 10,
);

const kernel = (healthPremiumAfterJob: number | undefined) =>
  derive(
    { ...household.data, healthPremiumAfterJob },
    assumptions.values,
    {
      isFamilyView: ui.isFamilyView,
      viewingMemberId: ui.viewingMemberId,
      currentFY: ui.currentFY,
      asOfDate: todayIsoLocal(),
    },
    { currentYear: new Date().getFullYear() },
  );

const effect = computed(() => {
  if (!(premium.value > 0)) return null;
  const withIt = kernel(premium.value);
  const without = kernel(undefined);
  const years = withIt.yearsToRegular - without.yearsToRegular;
  // The sum needed on the day work stops, not if it stopped today.
  const stopIn = Number.isFinite(withIt.yearsToRegular)
    ? withIt.yearsToRegular
    : Math.max(0, withIt.targetRetirementAge - withIt.anchorAge);
  return {
    extra: withIt.healthPremiumReserveAt(stopIn),
    // Rounded up like the headline age.
    stopAge: withIt.anchorAge + Math.ceil(stopIn),
    months: Number.isFinite(years) ? Math.max(0, Math.round(years * 12)) : null,
    unreachable: !Number.isFinite(withIt.yearsToRegular),
    alreadyUnreachable: !Number.isFinite(without.yearsToRegular),
  };
});

function save(value: string | null) {
  const n = Number(value);
  household.data.healthPremiumAfterJob = value && n > 0 ? n : undefined;
}
function saveRise(input: HTMLInputElement) {
  const n = Number(input.value);
  household.data.healthPremiumRise =
    input.value !== "" && Number.isFinite(n) ? Math.round(Math.min(30, Math.max(0, n)) * 10) / 1000 : undefined;
  // Show the figure that is actually used.
  input.value = String(risePercent.value);
}
</script>

<template>
  <v-card variant="outlined" class="pa-4" data-testid="health-after-job">
    <div class="text-subtitle-1">Health cover after you stop working</div>
    <p class="text-body-2 mt-1 mb-3">
      An employer's health cover ends with the job. What would your family's cover cost per year if
      you bought it yourself today?
    </p>
    <v-text-field
      :model-value="premium || ''"
      type="number"
      min="0"
      prefix="₹"
      label="Yearly family premium today"
      density="compact"
      hide-details
      data-testid="health-premium"
      @change="save(($event.target as HTMLInputElement).value)"
    />
    <v-text-field
      :model-value="risePercent"
      type="number"
      min="0"
      max="30"
      suffix="%"
      label="Premium rise a year, early years (assumption)"
      density="compact"
      hide-details
      class="mt-2"
      data-testid="health-premium-rise"
      @change="saveRise($event.target as HTMLInputElement)"
    />
    <p v-if="!effect" class="text-body-2 mt-2" data-testid="health-effect">
      Not counted yet. Your FIRE number and date leave it out.
    </p>
    <p v-else class="text-body-2 mt-2" data-testid="health-effect">
      Stopping at about age {{ effect.stopAge }}, you need about
      {{ formatINRCompact(effect.extra) }} more for this, in today's rupees.
      <template v-if="effect.alreadyUnreachable">The plan does not reach FIRE yet, with or without it.</template>
      <template v-else-if="effect.unreachable">With it, the plan does not reach FIRE yet.</template>
      <template v-else-if="effect.months === 0">Your date does not change.</template>
      <template v-else>Your date moves about {{ effect.months }} months later.</template>
    </p>
    <p class="text-caption text-medium-emphasis mt-2">
      Counted from the year work stops until your plan-to age, with the same family covered. The
      default 10.1% is Aon's projected 2027 medical cost rise for India (published November 2026),
      measured on employer plans. Our own assumptions: your rate holds for
      {{ PREMIUM_RISE_HOLD_YEARS }} years from today, eases to at most 1% above inflation by year
      {{ PREMIUM_RISE_EASED_BY }}, and premiums also climb with age as on New India Assurance's
      family floater chart.
      <template v-if="own > 0">
        Less the {{ formatINRCompact(own) }} a year of health premiums already in your spending.
      </template>
      Separate from the medical buffer, which is for bills insurance does not pay. An estimate.
    </p>
  </v-card>
</template>
