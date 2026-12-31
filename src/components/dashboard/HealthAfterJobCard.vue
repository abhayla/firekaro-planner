<script setup lang="ts">
/** F10: the family health premium that starts when the employer's cover ends. */
import { computed, ref } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive } from "@/lib/derive";
import {
  DEFAULT_PREMIUM_RISE,
  PREMIUM_RISE_EASED_BY,
  PREMIUM_RISE_HOLD_YEARS,
  estimatedFamilyPremium,
  insuredPeople,
  ownHealthPremiums,
} from "@/lib/health-after-job";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const ui = useUiStore();

const year = new Date().getFullYear();
// Blank means the estimate, 0 means the user chose not to count it.
const typed = computed(() => household.data.healthPremiumAfterJob);
const estimate = computed(() => estimatedFamilyPremium(household.data, year));
const premium = computed(() => typed.value ?? estimate.value);
const covered = computed(() => {
  const names = insuredPeople(household.data, year).map((p) =>
    p.until ? `${p.name} (until ${p.until})` : p.name,
  );
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
});
const editing = ref(false);
const own = computed(() => ownHealthPremiums(household.data));
const risePercent = computed(
  () => Math.round((household.data.healthPremiumRise ?? DEFAULT_PREMIUM_RISE) * 1000) / 10,
);

const kernel = (healthPremiumAfterJob: number) =>
  derive(
    { ...household.data, healthPremiumAfterJob },
    assumptions.values,
    {
      isFamilyView: ui.isFamilyView,
      viewingMemberId: ui.viewingMemberId,
      currentFY: ui.currentFY,
      asOfDate: todayIsoLocal(),
    },
    { currentYear: year },
  );

const effect = computed(() => {
  if (!(premium.value > 0)) return null;
  const withIt = kernel(premium.value);
  const without = kernel(0);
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

// A blank box goes back to the estimate; "0" is the user's choice not to count it.
function save(value: string | null) {
  const n = Number(value);
  household.data.healthPremiumAfterJob = value && Number.isFinite(n) && n >= 0 ? n : undefined;
  editing.value = false;
}
function dontCount() {
  household.data.healthPremiumAfterJob = 0;
  editing.value = false;
}
function countAgain() {
  household.data.healthPremiumAfterJob = undefined;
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
    <p class="text-body-2 mt-1 mb-2">An employer's health cover ends with the job.</p>

    <template v-if="effect">
      <p class="text-body-2" data-testid="health-effect">
        We count <b>{{ formatINRCompact(premium) }} a year</b>
        {{ typed === undefined ? "(an estimate)" : "(your figure)" }} for {{ covered }}. Stopping at about age
        {{ effect.stopAge }}, you need about <b>{{ formatINRCompact(effect.extra) }} more</b> for this,
        in today's rupees.
        <template v-if="effect.alreadyUnreachable">The plan does not reach FIRE yet, with or without it.</template>
        <template v-else-if="effect.unreachable">With it, the plan does not reach FIRE yet.</template>
        <template v-else-if="effect.months === 0">Your date does not change.</template>
        <template v-else>Your date is about {{ effect.months }} months later because of it.</template>
      </p>
    </template>
    <p v-else-if="typed === 0" class="text-body-2" data-testid="health-effect">
      Not counted. Your FIRE number and date leave it out.
    </p>
    <p v-else class="text-body-2" data-testid="health-effect">
      Add your monthly spending and we will estimate this.
    </p>

    <div class="d-flex flex-wrap ga-2 mt-2">
      <v-btn
        v-if="typed === 0"
        size="small"
        variant="tonal"
        color="primary"
        data-testid="health-count"
        @click="countAgain"
      >
        Count it
      </v-btn>
      <template v-else>
        <v-btn
          size="small"
          variant="tonal"
          color="primary"
          data-testid="health-change"
          @click="editing = !editing"
        >
          Change
        </v-btn>
        <v-btn size="small" variant="text" data-testid="health-dont-count" @click="dontCount">
          Don't count
        </v-btn>
      </template>
    </div>

    <v-text-field
      v-if="editing"
      :model-value="premium || ''"
      type="number"
      min="0"
      prefix="₹"
      label="Yearly family premium if bought today"
      hint="Leave blank to use the estimate"
      persistent-hint
      density="compact"
      class="mt-2"
      data-testid="health-premium"
      @change="save(($event.target as HTMLInputElement).value)"
    />

    <p class="text-caption text-medium-emphasis mt-2">
      Parents, brothers and sisters need their own cover and are not counted. This is separate from
      the medical buffer, which is for bills insurance does not pay.
    </p>

    <details class="mt-1">
      <summary class="text-body-2">How this is worked out</summary>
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
      <p class="text-caption text-medium-emphasis mt-2">
        The estimate adds each person's premium from New India Assurance's family floater chart
        (₹10 lakh cover, zone 1, read on 29 December 2026). It is not a quote. It is counted from the
        year work stops until your plan-to age. Children leaving at 25 is our own assumption. The
        default rise of 10.1% is Aon's projected 2027 medical cost rise for India (published November
        2026), measured on employer plans. Also our assumption: your rate holds for
        {{ PREMIUM_RISE_HOLD_YEARS }} years from today, eases to at most 1% above inflation by year
        {{ PREMIUM_RISE_EASED_BY }}, and premiums climb with age as on the same chart.
        <template v-if="own > 0">
          Less the {{ formatINRCompact(own) }} a year of health premiums already in your spending.
        </template>
      </p>
    </details>
  </v-card>
</template>
