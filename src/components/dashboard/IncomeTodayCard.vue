<script setup lang="ts">
/** F4: what work stopping today would pay each month, and how long today's spending would last. */
import { computed, nextTick, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { howLongItLasts, incomeIfYouStopToday, largestMonthlySpend } from "@/lib/income-today";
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
const figureBasis = computed(() =>
  goalsDropped.value ? result.value.basisWithoutGoals : result.value.basis,
);
// The figure shown first is the one that survives a bad start.
const largest = computed(() => largestMonthlySpend(figureBasis.value));
const hasFigure = computed(
  () => (result.value.status === "ok" || goalsDropped.value) && largest.value.badStart >= 1,
);
// No income for life either way: show what the money left after the loans would cover.
const noIncome = computed(
  () =>
    (result.value.status === "all-set-aside" && !goalsDropped.value) ||
    ((result.value.status === "ok" || goalsDropped.value) && largest.value.badStart < 1),
);
const afterLoans = computed(() => result.value.basisAfterLoans.money);
const showSpend = computed(() => hasFigure.value || (noIncome.value && afterLoans.value >= 1));

// F2: starts at today's spending until the person types their own.
const typed = ref<string | null>(null);
const digits = computed(() => typed.value ?? String(Math.round(result.value.monthlySpendToday)));
const spend = computed(() => Number(digits.value) || 0);
// Another household's spending replaces anything typed for the last one.
watch(
  () => `${result.value.monthlySpendToday}|${result.value.basis.money}|${afterLoans.value}`,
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

const until = computed(
  () =>
    `until ${result.value.ageOwner ? `${result.value.ageOwner} is` : "you are"} ${result.value.lastsToAge}`,
);
const lasting = computed(() => {
  const basis = noIncome.value
    ? result.value.basisAfterLoans
    : goalsDropped.value
      ? result.value.basisWithoutGoals
      : result.value.basis;
  const { steadyUntil, badStartUntil } = howLongItLasts(basis, spend.value);
  const bare = (until: number) => (until - basis.age < 1 ? "under a year" : String(until - basis.age));
  const years = (until: number) =>
    until - basis.age < 1 ? bare(until) : `${bare(until)} year${until - basis.age === 1 ? "" : "s"}`;
  if (badStartUntil == null) return { short: false, text: until.value };
  const first = steadyUntil == null ? until.value : years(steadyUntil);
  // The second figure does not repeat "years".
  const second = steadyUntil == null ? years(badStartUntil) : bare(badStartUntil);
  return {
    short: true,
    text: steadyUntil === badStartUntil ? first : `${first}; ${second} if markets fall first`,
  };
});
// "for about 6 years", but "for under a year" and "until you are 92".
const covers = computed(() => {
  const { text } = lasting.value;
  if (text.startsWith("until")) return text;
  return text.startsWith("under") ? `for ${text}` : `for about ${text}`;
});
const failing = computed(
  () => noIncome.value || (hasFigure.value && spend.value > 0 && lasting.value.short),
);
const nextStep = computed(() => {
  if (noIncome.value && afterLoans.value < 1) return "Next: build savings you can reach and pay down loans.";
  if (failing.value) return "Next: add reachable savings";
  return result.value.status === "no-money" ? "Next: add your savings." : "";
});

// Only what is really set aside is named.
const sentenceList = (names: [string, boolean][]) => {
  const on = names.filter(([, here]) => here).map(([name]) => name);
  return on.length > 1 ? `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]}` : (on[0] ?? "");
};
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const keptBack = computed(() => result.value.reachable - figureBasis.value.money);
const keptFor = computed(() => {
  const { loans, goals, emergency, health } = result.value.setAside;
  return sentenceList([
    ["loans", loans >= 1],
    ["goals", !goalsDropped.value && goals >= 1],
    ["six months' spending", emergency >= 1],
    ["health premiums", health >= 1],
  ]);
});
// With nothing to draw on, what is needed against what can be reached.
const needed = computed(() => {
  const { loans, emergency, health } = result.value.setAside;
  return loans + emergency + health;
});
const neededFor = computed(() => {
  const { loans, emergency, health } = result.value.setAside;
  return capitalised(
    sentenceList([
      ["loans", loans >= 1],
      ["later health premiums", health >= 1],
      ["six months' spending", emergency >= 1],
    ]),
  );
});
// What the money cannot cover at all, and what it covers but the years shown below spend.
const shortAndSpent = computed(() => {
  const { loans, goals, emergency, health } = result.value.setAside;
  const forHealth = result.value.reachable - loans - emergency;
  const healthShort = health >= 1 && forHealth < health;
  const goalsShort = goals >= 1 && forHealth - health < goals;
  return {
    short: sentenceList([
      ["goals", goalsShort],
      ["later health cover", healthShort],
    ]),
    shortIsPlural: goalsShort,
    spent: sentenceList([
      ["goals", goals >= 1 && !goalsShort],
      ["later health cover", health >= 1 && !healthShort],
    ]),
  };
});
const hasEpf = computed(() => household.data.investments.some((i) => i.type === "EPF_VPF"));
const hasEsop = computed(() =>
  household.data.investments.some((i) => i.type === "ESOP" && (i.vestedValueINR ?? i.vestedPercent ?? 0) > 0),
);

const list = (rows: [string, number][]) =>
  rows
    .filter(([, value]) => value >= 1)
    .map(([label, value]) => `${label} ${formatINRCompact(value)}`)
    .join(", ");
// The amount is more than what is owed: selling investments to clear it is taxed.
const loanLabel = computed(() => {
  const owed = household.data.liabilities.reduce((s, l) => s + Math.max(0, l.outstandingBalance || 0), 0);
  const tax = result.value.setAside.loans - owed;
  return tax >= 1000
    ? `loans (${formatINRCompact(owed)} owed and ${formatINRCompact(tax)} tax on selling to pay them)`
    : "loans";
});
const setAside = computed(() =>
  list([
    [loanLabel.value, result.value.setAside.loans],
    ["planned goals", goalsDropped.value ? 0 : result.value.setAside.goals],
    ["six months of spending (not part of the years shown)", result.value.setAside.emergency],
    [`health premiums to age ${result.value.lastsToAge}`, result.value.setAside.health],
  ]),
);
// Names only the kinds of PF the household holds.
const heldLabel = computed(() => {
  const { lockedPf, heldEpf } = result.value.leftOut;
  const parts = [
    lockedPf - heldEpf > 0 ? "PPF before 60" : "",
    heldEpf > 0 ? "a quarter of EPF before 55" : "",
  ].filter(Boolean);
  return `Held back: ${parts.join(", ")}`;
});
const leftOut = computed(() =>
  list([
    ["property (not cash today)", result.value.leftOut.property],
    ["NPS (locked, so left out)", result.value.leftOut.nps],
    [heldLabel.value, result.value.leftOut.lockedPf],
    ["EPF, PPF, NPS and FDs entered as one figure", result.value.leftOut.lockedMixed],
    ["ESOP with no vested value entered", result.value.leftOut.unvestedEsop],
  ]),
);
</script>

<template>
  <v-card variant="outlined" class="pa-4" data-testid="income-today">
    <h3 class="text-subtitle-1 mb-1">If work stopped today</h3>
    <template v-if="hasFigure">
      <p v-if="goalsDropped" class="text-h6 income-warning" data-testid="income-today-no-goals">
        Keeping your goals, nothing is left.
      </p>
      <p :class="goalsDropped ? 'text-body-1' : 'text-h6'" data-testid="income-today-amount">
        {{ goalsDropped ? "Using your goal money too: about" : "About" }}
        {{ formatINRCompact(largest.badStart) }} a month after tax, {{ until }}, even if markets fall first.
      </p>
      <p v-if="largest.steady > largest.badStart" class="text-body-2" data-testid="income-today-steady">
        Up to {{ formatINRCompact(largest.steady) }} a month if markets behave.
      </p>
      <p class="text-body-2" data-testid="runway-line">
        <template v-if="spend > 0">
          You spend {{ formatINRCompact(spend) }}; that lasts {{ lasting.text }}.
        </template>
        <template v-else>Type your monthly spending to see how long it lasts.</template>
      </p>
      <p class="text-body-2" data-testid="income-today-used">
        Uses {{ formatINRCompact(figureBasis.money) }} of the {{ formatINRCompact(result.reachable) }} you
        can reach.<template v-if="keptBack >= 1">
          {{ " " }}{{ formatINRCompact(keptBack) }} is kept for {{ keptFor }}.</template
        >
      </p>
    </template>
    <p v-else-if="result.status === 'past-plan'" class="text-body-2">
      You are past the age your plan runs to. Raise it to see a monthly figure.
    </p>
    <p v-else-if="result.status === 'no-money'" class="text-body-2">
      You have no money entered that can be drawn today.
    </p>
    <template v-else-if="afterLoans >= 1">
      <p class="text-h6" data-testid="income-today-amount">Not enough for an income for life.</p>
      <p v-if="needed > result.reachable" class="text-body-2" data-testid="income-today-short">
        You can reach {{ formatINRCompact(result.reachable) }}. {{ neededFor }}
        {{ neededFor === "Six months' spending" ? "needs" : "need" }} {{ formatINRCompact(needed) }}.
      </p>
      <p class="text-body-2" data-testid="runway-line">
        <template v-if="spend > 0">
          {{ result.setAside.loans >= 1 ? "After paying your loans, " : ""
          }}{{ formatINRCompact(afterLoans) }} covers your {{ formatINRCompact(spend) }} a month
          {{ covers }}.
        </template>
        <template v-else>Type your monthly spending to see how long it lasts.</template>
      </p>
      <p
        v-if="shortAndSpent.short || shortAndSpent.spent"
        class="text-body-2 income-warning"
        data-testid="income-today-unfunded"
      >
        <template v-if="shortAndSpent.short">
          {{ capitalised(shortAndSpent.short) }} {{ shortAndSpent.shortIsPlural ? "are" : "is" }} not funded.
        </template>
        <template v-if="shortAndSpent.spent"> This spends the money for {{ shortAndSpent.spent }} too. </template>
      </p>
    </template>
    <p v-else class="text-body-2" data-testid="income-today-nothing">
      Your loans take all {{ formatINRCompact(result.reachable) }} you can reach.
    </p>
    <p
      v-if="
        noIncome
          ? afterLoans >= 1 && (result.basisAfterLoans.profile.rentNetAnnual ?? 0) > 0
          : (figureBasis.profile.rentNetAnnual ?? 0) > 0
      "
      class="text-body-2"
      data-testid="income-today-rent"
    >
      This counts on your rent continuing. A tenant can leave.
    </p>
    <p v-if="!result.healthCounted" class="text-body-2 income-warning" data-testid="income-today-no-health">
      No health premium counted.
    </p>
    <p v-if="nextStep" class="mb-0">
      <router-link to="/investments" class="income-next" data-testid="income-today-next">
        {{ nextStep }} ›
      </router-link>
      <router-link v-if="failing && !(noIncome && afterLoans < 1)" to="/expenses/overview" class="income-next" data-testid="income-today-spend">
        or spend less ›
      </router-link>
    </p>
    <v-text-field
      v-if="showSpend"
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
    <p v-if="result.soldNames" class="text-body-2 mt-2" data-testid="income-today-property">
      This assumes you sell {{ result.soldNames }} today, after costs and tax, and the rent from it stops.
    </p>
    <p v-else-if="result.propertyAssumed === 'Keep'" class="text-body-2 mt-2" data-testid="income-today-property">
      This assumes you keep your let property and live partly on the rent.
    </p>

    <details class="mt-2" data-testid="income-today-details">
      <summary class="text-body-2">Details</summary>
      <p v-if="setAside && result.reachable >= 1" class="text-caption text-medium-emphasis mt-2">Set aside first: {{ setAside }}.</p>
      <p v-if="leftOut" class="text-caption text-medium-emphasis">Not counted: {{ leftOut }}.</p>
      <p v-if="hasEpf" class="text-caption text-medium-emphasis" data-testid="income-today-pf-tax">
        PF taken out before five years of service is taxable; that tax is not counted here.
      </p>
      <p v-if="hasEsop" class="text-caption text-medium-emphasis">
        Vested ESOP only. Options count the gain over the exercise price after about 31% tax; RSUs and shares you own count in full, before tax on selling.
      </p>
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
.income-next {
  display: flex;
  align-items: center;
  min-height: 44px;
  font-size: 0.875rem;
}
summary {
  cursor: pointer;
  min-height: 44px;
  line-height: 44px;
}
</style>
