<template>
  <Sheet title="If work stopped today" @close="emit('close')">
    <p v-if="r.status === 'past-plan'">You are past the age the plan runs to.</p>
    <p v-else-if="r.status === 'no-money'">{{ !saved ? "No savings were entered, so there is nothing to draw on." : trial.locked.value > 0 ? "None of the savings entered can be used today. Provident funds and pension are locked until about 60." : "None of the savings entered can be used today." }}</p>
    <template v-else-if="hasFigure">
      <p v-if="goalsDropped"><b>Keeping the goals, nothing is left.</b></p>
      <p>{{ goalsDropped ? "Using goal money too: about" : "About" }} <b>{{ money(largest.badStart) }}</b> a month after tax, until {{ whose }} {{ r.lastsToAge }}, even if markets fall first.</p>
      <p v-if="largest.steady > largest.badStart">Up to {{ money(largest.steady) }} a month if markets behave.</p>
      <p v-if="spend > 0">Spending {{ money(spend) }} a month lasts {{ lasting }}.</p>
    </template>
    <template v-else-if="afterLoans >= 1">
      <p><b>Not enough to cover {{ own ? "your" : "their" }} spending for life.</b></p>
      <p v-if="spend > 0">{{ r.setAside.loans >= 1 ? "After paying the loans (balance estimated), " : "" }}{{ money(afterLoans) }} covers {{ money(spend) }} of spending a month {{ lasting.startsWith("until") ? lasting : `for ${lasting}` }}.</p>
      <p>Goals and later health cover are not paid for.</p>
      <p>{{ next }}</p>
    </template>
    <p v-else>Loans take all the money that can be drawn today.</p>
    <p v-if="own && showSpend && !text" class="mute">The spending used is what you typed plus money left over that you did not say you invest, and any loan EMI.</p>
    <Amount v-if="showSpend" v-model="text" label="Try a monthly spend" name="trySpend" money />
    <p v-if="unread" class="err" role="alert">Use digits only, like 45000. The line above still uses {{ money(spend) }}.</p>
    <details v-if="hasFigure"><summary>What is not used here</summary><p>The home you live in, and locked pension and provident funds.</p><p v-for="h in held" :key="h.name" class="row"><span>{{ h.name }}</span><b>{{ money(h.value) }}</b></p></details>
    <p v-if="r.setAside.loans >= 1" class="mute">Spending may still include the loan EMI, which errs on the low side. An estimate, not advice.</p>
    <p v-else class="mute">An estimate, not advice.</p>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Sheet from "./Sheet.vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money } from "./format";
import { howLongItLasts, incomeIfYouStopToday, largestMonthlySpend } from "@/lib/income-today";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ close: [] }>();
const own = computed(() => props.trial.state.mode === "own");
// The same branches as the live card (IncomeTodayCard).
const r = computed(() =>
  incomeIfYouStopToday(props.trial.household.data, props.trial.assumptions.values, { today: todayIsoLocal(), year: new Date().getFullYear(), fy: getCurrentFinancialYear() }),
);
const saved = computed(() => props.trial.household.data.investments.reduce((s, i) => s + i.value, 0));
// The amounts kept aside before a monthly figure is worked out.
const held = computed(() => {
  const s = r.value.setAside;
  return [
    { name: "Loans", value: s.loans },
    { name: "Goals", value: s.goals },
    { name: "Six months of spending", value: s.emergency },
    { name: "Health cover", value: s.health },
  ].filter((h) => h.value >= 1);
});
const goalsDropped = computed(() => r.value.status === "all-set-aside" && r.value.monthlyWithoutGoals >= 1);
const hasFigure = computed(() => r.value.status === "ok" || goalsDropped.value);
const afterLoans = computed(() => r.value.basisAfterLoans.money);
const showSpend = computed(() => hasFigure.value || (r.value.status === "all-set-aside" && afterLoans.value >= 1));
// The same two figures as the live card, so that typing one into the box gives what it promises.
// Cut down to what money() prints, so that typing the printed figure back never asks for more.
const down = (v: number) => {
  const step = v >= 10_000_000 ? 100_000 : v >= 100_000 ? 10_000 : 1;
  return Math.floor(v / step) * step;
};
const largest = computed(() => {
  const l = largestMonthlySpend(goalsDropped.value ? r.value.basisWithoutGoals : r.value.basis);
  return { badStart: down(l.badStart), steady: down(l.steady) };
});
const text = ref("");
const spend = computed(() => amount(text.value) ?? Math.round(r.value.monthlySpendToday));
const unread = computed(() => !!text.value.trim() && amount(text.value) == null);
const next = computed(() => {
  const age = props.trial.head.value.age;
  return age == null ? "No age works yet. See \"What would change this\" on the plan." : `On the plan, ${own.value ? "you" : props.trial.household.data.members[0]?.name ?? "they"} could stop at ${age}.`;
});
const whose = computed(() => (r.value.ageOwner ? `${r.value.ageOwner} is` : "you are"));
const lasting = computed(() => {
  const basis = hasFigure.value ? (goalsDropped.value ? r.value.basisWithoutGoals : r.value.basis) : r.value.basisAfterLoans;
  const { steadyUntil, badStartUntil } = howLongItLasts(basis, spend.value);
  const years = (until: number) => {
    const n = until - basis.age;
    return n < 1 ? "under a year" : `about ${n} ${n === 1 ? "year" : "years"}`;
  };
  const forLife = `until ${whose.value} ${r.value.lastsToAge}`;
  if (badStartUntil == null) return forLife;
  const first = steadyUntil == null ? forLife : years(steadyUntil);
  return steadyUntil === badStartUntil ? first : `${first}; ${years(badStartUntil)} if markets fall first`;
});
</script>
