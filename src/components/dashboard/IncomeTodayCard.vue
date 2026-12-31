<script setup lang="ts">
/** F4: monthly income after tax if work stopped today. */
import { computed, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { howLongItLasts, incomeIfYouStopToday } from "@/lib/income-today";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();

const result = computed(() =>
  incomeIfYouStopToday(household.data, assumptions.values, {
    today: todayIsoLocal(),
    year: new Date().getFullYear(),
    fy: getCurrentFinancialYear(),
  }),
);

// F2: starts at today's spending until the person types their own.
const typed = ref<string | null>(null);
const spend = computed(() =>
  typed.value == null ? Math.round(result.value.monthlySpendToday) : Number(typed.value) || 0,
);
const runway = computed(() => howLongItLasts(result.value.basis, spend.value));
// Another household's spending replaces anything typed for the last one.
watch(
  () => `${result.value.monthlySpendToday}|${result.value.basis.money}`,
  () => (typed.value = null),
);
const lasts = (age: number | null) =>
  age == null ? `some is left at age ${result.value.lastsToAge}` : `it runs out at about age ${age}`;

const list = (rows: [string, number][]) =>
  rows
    .filter(([, value]) => value >= 1)
    .map(([label, value]) => `${label} ${formatINRCompact(value)}`)
    .join(", ");
const setAside = computed(() =>
  list([
    ["loans", result.value.setAside.loans],
    ["planned goals", result.value.setAside.goals],
    ["six months of spending", result.value.setAside.emergency],
    ["health premiums from today to your plan-to age", result.value.setAside.health],
  ]),
);
const leftOut = computed(() =>
  list([
    ["property", result.value.leftOut.property],
    ["NPS", result.value.leftOut.nps],
    ["PPF and EPF (locked until 60)", result.value.leftOut.lockedPf],
    ["EPF, PPF, NPS and FDs entered as one figure", result.value.leftOut.lockedMixed],
  ]),
);
</script>

<template>
  <v-card variant="outlined" class="pa-4" data-testid="income-today">
    <h3 class="text-subtitle-1 mb-1">
      {{ household.data.members.length > 1 ? "If your household" : "If you" }} stopped working today
    </h3>
    <template v-if="result.status === 'ok'">
      <p class="text-h6" data-testid="income-today-amount">
        About {{ formatINRCompact(result.monthlyAfterTax) }} a month after tax
      </p>
      <p class="text-body-2">
        In today's rupees, raised with prices every year, planned to last until age
        {{ result.lastsToAge }}.
      </p>
    </template>
    <p v-else-if="result.status === 'past-plan'" class="text-body-2">
      You are past the age your plan runs to. Raise it to see a monthly figure.
    </p>
    <p v-else-if="result.status === 'no-money'" class="text-body-2">
      You have no money entered that can be drawn today.
    </p>
    <template v-else>
      <p class="text-body-2">
        After the amounts below are set aside, nothing is left to draw a monthly income from.
      </p>
      <p v-if="result.monthlyWithoutGoals >= 1" class="text-body-2" data-testid="income-today-no-goals">
        Without the planned goals it would be about
        {{ formatINRCompact(result.monthlyWithoutGoals) }} a month after tax, until age
        {{ result.lastsToAge }}.
      </p>
    </template>
    <div v-if="result.status === 'ok'" class="mt-3" data-testid="runway">
      <v-text-field
        :model-value="typed ?? String(spend)"
        type="number"
        min="0"
        prefix="₹"
        label="Monthly spending to try"
        density="compact"
        hide-details
        data-testid="runway-spend"
        @update:model-value="typed = String($event ?? '')"
      />
      <template v-if="spend > 0">
        <p class="text-body-2 mt-2" data-testid="runway-steady">
          Steady markets: {{ lasts(runway.steadyUntil) }}.
        </p>
        <p class="text-body-2" data-testid="runway-bad">
          Bad first few years: {{ lasts(runway.badStartUntil) }}.
        </p>
      </template>
      <p v-else class="text-body-2 mt-2">Enter a monthly spending figure.</p>
      <p class="text-caption text-medium-emphasis">
        Uses the same money as above, after keeping a medical buffer aside (smaller if you spend less){{
          result.basis.contingency > 0 ? " and adding your family contingency to the spending" : ""
        }}. In today's rupees, with spending rising with your household's prices and tax on what you
        draw included. The bad start assumes shares fall 30% in the first year and nothing grows for
        two more. An estimate.
      </p>
    </div>
    <p v-if="setAside" class="text-caption text-medium-emphasis mt-2">Set aside first: {{ setAside }}.</p>
    <p v-if="leftOut" class="text-caption text-medium-emphasis">Not counted: {{ leftOut }}.</p>
    <p class="text-caption text-medium-emphasis">
      Rent, insurance premiums and all living costs come out of this figure. Employer health cover
      ends with the job. An estimate, not advice.
      <template v-if="result.leftOut.lockedMixed >= 1">
        To have your deposits counted, replace that one figure in the full planner with your EPF, PPF, NPS and deposits entered separately.
      </template>
    </p>
  </v-card>
</template>
