<script setup lang="ts">
/** F10: the family health premium that starts when the employer's cover ends. */
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive } from "@/lib/derive";
import { MEDICAL_EXCESS_YEARS, ownHealthPremiums } from "@/lib/health-after-job";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const ui = useUiStore();

const premium = computed(() => household.data.healthPremiumAfterJob ?? 0);
const own = computed(() => ownHealthPremiums(household.data));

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
  return {
    extra: withIt.fireNumber - without.fireNumber,
    months: Number.isFinite(years) ? Math.max(0, Math.round(years * 12)) : null,
    unreachable: !Number.isFinite(withIt.yearsToRegular),
    alreadyUnreachable: !Number.isFinite(without.yearsToRegular),
  };
});

function save(value: string | null) {
  const n = Number(value);
  household.data.healthPremiumAfterJob = value && n > 0 ? n : undefined;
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
    <p v-if="!effect" class="text-body-2 mt-2" data-testid="health-effect">
      Not counted yet. Your FIRE number and date leave it out.
    </p>
    <p v-else class="text-body-2 mt-2" data-testid="health-effect">
      Adds {{ formatINRCompact(effect.extra) }} to your FIRE number.
      <template v-if="effect.alreadyUnreachable">The plan does not reach FIRE yet, with or without it.</template>
      <template v-else-if="effect.unreachable">With it, the plan does not reach FIRE yet.</template>
      <template v-else-if="effect.months === 0">Your date does not change.</template>
      <template v-else>Your date moves about {{ effect.months }} months later.</template>
    </p>
    <p class="text-caption text-medium-emphasis mt-2">
      Counted from the year work stops until your plan-to age. Rises with age (an insurer's age
      chart) and medical inflation for {{ MEDICAL_EXCESS_YEARS }} years, then with prices.
      <template v-if="own > 0">
        Less the {{ formatINRCompact(own) }} a year of health premiums already in your spending.
      </template>
      Separate from the medical buffer, which is for bills insurance does not pay. An estimate.
    </p>
  </v-card>
</template>
