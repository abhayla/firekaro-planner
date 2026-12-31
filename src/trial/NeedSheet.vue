<template>
  <Sheet :title="health ? 'Health cover after work' : `What is in ${money(need.need)}`" @close="emit('close')">
    <template v-if="health">
      <button class="link" @click="health = false">‹ Back to the need</button>
      <HealthPanel :trial="trial" />
    </template>
    <template v-else>
    <p>In today's money, to stop at {{ need.age }} and last to age {{ need.planToAge }}.</p>
    <p v-for="p in parts" :key="p.name" class="row"><span>{{ p.name }}</span><b>{{ money(p.value) }}</b></p>
    <p v-if="need.paidFirst > 0">This is what must be left on the day {{ own ? "you" : "they" }} stop. Goals due before then, about {{ money(need.paidFirst) }}, are paid from savings first, so both have to be saved for.</p>
    <p><b>Assumed, each year:</b> prices rise {{ pct(a.inflation) }}. Pay rises {{ a.salaryGrowthRealPercent }}% above prices, and investing with it. Shares earn {{ pct(a.equityReturn) }}, deposits and bond funds {{ pct(a.debtReturn) }}, provident funds {{ pct(a.epfReturn) }}. {{ own ? "You take" : "They take" }} out {{ pct(need.swr) }} of the money to live on.</p>
    <p>All the money, including what is added later, is taken to grow like {{ own ? "your" : "their" }} savings today: about {{ pct(need.growth) }} a year.</p>
    <p v-if="own"><b>Invested now:</b> {{ investing }}</p>
    <p v-if="own && money_.left > 999"><b>Spending counted:</b> {{ money(money_.spend + money_.left) }} a month before any loan EMI. That is your {{ money(money_.spend) }} plus {{ money(money_.left) }} of take-home you did not say you invest.</p>
    <p><b>Left out:</b> the home {{ own ? "you" : "they" }} live in. This is an estimate, not financial advice.</p>
    <button class="row" @click="health = true"><span>Health cover after work</span><span class="link">See</span></button>
    </template>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import HealthPanel from "./HealthPanel.vue";
import Sheet from "./Sheet.vue";
import { money, pct, partsThatAdd } from "./format";
import { useFacts } from "./facts";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial; age: number }>();
const emit = defineEmits<{ close: [] }>();
const health = ref(false);
const own = computed(() => props.trial.state.mode === "own");
const a = computed(() => props.trial.assumptions.values);
const need = computed(() => props.trial.at(props.age));
const { money_, pf, counted } = useFacts(props.trial);
const parts = computed(() => {
  const n = need.value;
  const goals = props.trial.household.data.expenses.plannedFuture.length;
  const reserve = pct(props.trial.household.data.extendedFamilyContingencyPercent ?? 0.075);
  const list = [
    { name: "Everyday living", value: n.parts.living },
    { name: goals ? `Big goals, plus ${reserve} extra for helping relatives` : `Help for relatives: an assumed ${reserve} extra on spending`, value: n.parts.family },
    { name: "Health: a cushion of 20% of living money, and health cover after work", value: n.parts.health },
  ];
  const rounded = partsThatAdd(n.need, list.map((p) => p.value));
  return list.map((p, i) => ({ ...p, value: rounded[i] }));
});
const investing = computed(() => {
  const { sip } = money_.value;
  if (pf.value <= 0) return `${money(sip)} a month, as you typed.`;
  if (pf.value <= sip) return `${money(sip)} a month, as you typed, which includes about ${money(pf.value)} of provident fund cut from pay.`;
  return `you typed ${money(sip)}. Provident fund cut from pay is about ${money(pf.value)}, and the age counts that ${money(counted.value)} a month.`;
});
</script>
