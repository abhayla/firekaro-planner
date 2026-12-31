<script setup lang="ts">
/** F4: what work stopping today would pay each month, and how long today's spending would last. */
import { computed, nextTick, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { howLongItLasts, incomeIfYouStopToday } from "@/lib/income-today";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { formatINRCompact, groupIndian, rupeeDigits } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();

const result = computed(() =>
  incomeIfYouStopToday(household.data, assumptions.values, {
    today: todayIsoLocal(),
    year: new Date().getFullYear(),
    fy: getCurrentFinancialYear(),
  }),
);

// Both halves use one money: with the goals kept aside, or without them when that leaves nothing.
const goalsDropped = computed(
  () => result.value.status === "all-set-aside" && result.value.monthlyWithoutGoals >= 1,
);
const hasFigure = computed(() => result.value.status === "ok" || goalsDropped.value);
const monthly = computed(() =>
  goalsDropped.value ? result.value.monthlyWithoutGoals : result.value.monthlyAfterTax,
);

// F2: starts at today's spending until the person types their own.
const typed = ref<string | null>(null);
const digits = computed(() => typed.value ?? String(Math.round(result.value.monthlySpendToday)));
const spend = computed(() => Number(digits.value) || 0);
// Another household's spending replaces anything typed for the last one.
watch(
  () => `${result.value.monthlySpendToday}|${result.value.basis.money}`,
  () => (typed.value = null),
);
function onSpend(event: Event) {
  const input = event.target as HTMLInputElement;
  const before = rupeeDigits(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
  typed.value = rupeeDigits(input.value);
  const shown = groupIndian(typed.value);
  input.value = shown;
  // Keep the cursor after the same digit once the commas have moved.
  let at = 0;
  for (let seen = 0; at < shown.length && seen < before; at++) if (shown[at] !== ",") seen++;
  void nextTick(() => input.setSelectionRange(at, at));
}

const lasting = computed(() => {
  const basis = goalsDropped.value ? result.value.basisWithoutGoals : result.value.basis;
  const { steadyUntil, badStartUntil } = howLongItLasts(basis, spend.value);
  const bare = (until: number) => (until - basis.age < 1 ? "under a year" : String(until - basis.age));
  const years = (until: number) =>
    until - basis.age < 1 ? bare(until) : `${bare(until)} year${until - basis.age === 1 ? "" : "s"}`;
  const toPlanAge = `to age ${result.value.lastsToAge}`;
  if (badStartUntil == null) return toPlanAge;
  if (steadyUntil === badStartUntil) return years(badStartUntil);
  if (steadyUntil == null) return `${toPlanAge}, or ${years(badStartUntil)} after a bad start`;
  // The second figure does not repeat "years".
  return `${years(steadyUntil)}, ${bare(badStartUntil)} after a bad start`;
});

const list = (rows: [string, number][]) =>
  rows
    .filter(([, value]) => value >= 1)
    .map(([label, value]) => `${label} ${formatINRCompact(value)}`)
    .join(", ");
const setAside = computed(() =>
  list([
    ["loans", result.value.setAside.loans],
    ["planned goals", goalsDropped.value ? 0 : result.value.setAside.goals],
    ["six months of spending", result.value.setAside.emergency],
    [`health premiums to age ${result.value.lastsToAge}`, result.value.setAside.health],
  ]),
);
const leftOut = computed(() =>
  list([
    ["property", result.value.leftOut.property],
    ["NPS", result.value.leftOut.nps],
    ["PPF and EPF (not counted before 60)", result.value.leftOut.lockedPf],
    ["EPF, PPF, NPS and FDs entered as one figure", result.value.leftOut.lockedMixed],
  ]),
);
// Named when nothing is left even without the goals, so the person sees where the money went.
const takers = computed(() => {
  const { loans, emergency, health } = result.value.setAside;
  const names = [
    loans >= 1 && "loans",
    health >= 1 && "health cover",
    emergency >= 1 && "six months of spending",
  ].filter(Boolean) as string[];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
});
</script>

<template>
  <v-card variant="outlined" class="pa-4" data-testid="income-today">
    <h3 class="text-subtitle-1 mb-1">If work stopped today</h3>
    <template v-if="hasFigure">
      <p class="text-h6" data-testid="income-today-amount">
        About {{ formatINRCompact(monthly) }} a month after tax, to age {{ result.lastsToAge }}.
      </p>
      <p class="text-body-2" data-testid="runway-line">
        <template v-if="spend > 0">
          You spend {{ formatINRCompact(spend) }}; that lasts {{ lasting }}.
        </template>
        <template v-else>Type your monthly spending to see how long it lasts.</template>
      </p>
      <p v-if="goalsDropped" class="text-body-2 income-warning" data-testid="income-today-no-goals">
        Keeping goals aside leaves nothing.
      </p>
      <p v-else-if="result.setAside.goals >= 1" class="text-body-2" data-testid="income-today-goals">
        Goals are kept aside.
      </p>
    </template>
    <p v-else-if="result.status === 'past-plan'" class="text-body-2">
      You are past the age your plan runs to. Raise it to see a monthly figure.
    </p>
    <p v-else-if="result.status === 'no-money'" class="text-body-2">
      You have no money entered that can be drawn today.
    </p>
    <template v-else>
      <p class="text-h6" data-testid="income-today-amount">Nothing left for a monthly income.</p>
      <p class="text-body-2" data-testid="income-today-nothing">
        <template v-if="result.setAside.goals >= 1">Even without your goals, </template>{{ takers }} need
        all {{ formatINRCompact(result.reachable) }} you can reach.
      </p>
    </template>
    <p v-if="!result.healthCounted" class="text-body-2 income-warning" data-testid="income-today-no-health">
      No health premium counted.
    </p>
    <v-text-field
      v-if="hasFigure"
      :model-value="groupIndian(digits)"
      type="text"
      inputmode="numeric"
      prefix="₹"
      label="Try spending"
      density="compact"
      hide-details
      class="mt-3"
      data-testid="runway-spend"
      @input="onSpend"
    />
    <details class="mt-2" data-testid="income-today-details">
      <summary class="text-body-2">Details</summary>
      <p v-if="setAside" class="text-caption text-medium-emphasis mt-2">Set aside first: {{ setAside }}.</p>
      <p v-if="leftOut" class="text-caption text-medium-emphasis">Not counted: {{ leftOut }}.</p>
      <p class="text-caption text-medium-emphasis">
        In today's rupees, with spending rising with your household's prices, tax on what you draw and
        a medical buffer held back{{ result.basis.contingency > 0 ? ", plus your family contingency" : "" }}.
        A bad start means shares fall 30% in the first year and nothing grows for two more. Rent,
        insurance premiums and all living costs come out of your spending.<template
          v-if="result.setAside.loans >= 1"
        >
          Any EMI still in it is counted although the loan is paid off above, which errs on the low
          side.</template
        >
        Employer health cover ends with the job. An estimate, not advice.
        <template v-if="result.leftOut.lockedMixed >= 1">
          To have your deposits counted, replace that one figure in the full planner with your EPF,
          PPF, NPS and deposits entered separately.
        </template>
      </p>
    </details>
  </v-card>
</template>

<style scoped>
.income-warning {
  color: var(--color-warning-fg);
}
summary {
  cursor: pointer;
}
</style>
