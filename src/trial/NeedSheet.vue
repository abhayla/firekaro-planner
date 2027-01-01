<template>
  <Sheet :title="health ? 'Health cover after work' : `What is in ${money(need.need)}`" @close="emit('close')">
    <template v-if="health">
      <button class="link" @click="health = false">‹ Back to the need</button>
      <HealthPanel :trial="trial" />
    </template>
    <template v-else>
    <p>In today's money, to stop at {{ need.age }} and last to age {{ need.planToAge }}.</p>
    <p v-for="p in parts" :key="p.name" class="row"><span>{{ p.name }}</span><b>{{ money(p.value) }}</b></p>
    <p v-if="need.paidFirst > 0">This is what must be left on the day {{ own ? "you" : "they" }} stop. Goals due before then are not in it: {{ money(before) }} at today's prices, about {{ money(need.paidFirst) }} in today's money when paid{{ need.paidFirst > before * 1.02 ? " (these costs rise faster than other prices, and selling investments is taxed)" : "" }}. They are paid from savings first, so both have to be saved for.</p>
    <p v-if="short">Savings will not cover {{ goalName(short.label) }} in {{ short.year }}: about {{ money(short.shortToday) }} would have to be borrowed and repaid.</p>
    <details open><summary>What we assumed</summary>
    <p><b>Assumed, each year:</b> prices rise {{ pct(a.inflation) }}. {{ payRise }} Shares earn {{ pct(a.equityReturn) }}, deposits and bond funds {{ pct(a.debtReturn) }}, provident funds {{ pct(a.epfReturn) }}. After {{ own ? "you" : "they" }} stop, about {{ pct(need.swr) }} of the money is used in the first year.</p>
    <p v-if="need.investLast > need.investNow * 1.02"><b>All of each pay rise is assumed invested:</b> about {{ money(round100(need.investLast)) }} a month in all by the last working year, in today's money.</p>
    <p v-else>Monthly investing is assumed to stay at about {{ money(round100(need.investNow)) }} until {{ own ? "you" : "they" }} stop, in today's money.</p>
    <p>What {{ own ? "you" : "they" }} already have stays where it is, and each monthly amount goes into its own holding. Saving with no holding named is counted half in share funds, half in deposits. Together: about {{ pct(need.growth) }} a year.</p>
    </details>
    <p v-if="own"><b>Invested now:</b> {{ investing }}</p>
    <template v-if="own && SPENDING_AS_SHOWN">
      <p><b>You spend about</b> {{ money(money_.spend) }} a month, not counting EMI. <button class="link" @click="$emit('edit')">Change</button></p>
      <p v-if="money_.left > 999">{{ money(money_.left) }} a month not counted as invested.</p>
    </template>
    <p v-else-if="own && money_.left > 999"><b>Spending counted:</b> {{ money(money_.spend + money_.left) }} a month before any loan EMI. That is your {{ money(money_.spend) }} plus {{ money(money_.left) }} of take-home you did not say you invest.{{ pfNote }}</p>
    <p><b>Left out:</b> the home {{ own ? "you" : "they" }} live in. This is an estimate, not financial advice.</p>
    <button class="row" @click="health = true"><span>Health cover after work</span><span class="link">See</span></button>
    </template>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import HealthPanel from "./HealthPanel.vue";
import Sheet from "./Sheet.vue";
import { goalName, money, pct, partsThatAdd } from "./format";
import { useHealthEffect } from "@/composables/useHealthEffect";
import { countedNow, SPENDING_AS_SHOWN, useFacts } from "./facts";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial; age: number }>();
const emit = defineEmits<{ close: []; edit: [] }>();
const health = ref(false);
const own = computed(() => props.trial.state.mode === "own");
const a = computed(() => props.trial.assumptions.values);
const need = computed(() => props.trial.at(props.age));
const { money_, pf } = useFacts(props.trial);
const { premium } = useHealthEffect();
const round100 = (n: number) => Math.round(n / 100) * 100;
const payRise = computed(() => {
  const until = a.value.salaryGrowthTaperAge ?? 50;
  return props.trial.head.value.now >= until ? "Pay is taken to rise only with prices." : `Pay rises ${a.value.salaryGrowthRealPercent}% a year above prices until age ${until}.`;
});
const pfNote = computed(() => {
  const inPay = pf.value > money_.value.sip ? 0 : money_.value.inSip;
  return inPay > 0 ? ` Of the ${money(money_.value.sip)} you invest, about ${money(inPay)} is provident fund, taken before pay reaches you.` : "";
});
const before = computed(() => {
  const stopYear = new Date().getFullYear() + props.age - props.trial.head.value.now;
  return props.trial.household.data.expenses.plannedFuture.filter((g) => g.targetYear < stopYear).reduce((s, g) => s + g.todayAmount, 0);
});
const short = computed(() => {
  const u = props.trial.unpaid.value;
  return u && u.year < new Date().getFullYear() + props.age - props.trial.head.value.now ? u : null;
});
const parts = computed(() => {
  const n = need.value;
  const goals = props.trial.household.data.expenses.plannedFuture.length;
  const reserve = pct(props.trial.household.data.extendedFamilyContingencyPercent ?? 0.075);
  const list = [
    { name: "Everyday living", value: n.parts.living },
    { name: goals ? `Big goals, plus ${reserve} extra for family help (we did not ask)` : `Extra for family help: ${reserve} added (we did not ask)`, value: n.parts.family },
    { name: premium.value > 0 ? "Medical bills and health cover" : "Medical bills", value: n.parts.health },
  ];
  const rounded = partsThatAdd(n.need, list.map((p) => p.value));
  return list.map((p, i) => ({ ...p, value: rounded[i] }));
});
const investing = computed(() => {
  const { sip, left } = money_.value;
  if (left < 0) return `you typed ${money(sip)} a month. ${countedNow(need.value.investNow, pf.value > 0)}`;
  if (pf.value <= 0) return `${money(sip)} a month, as you typed.`;
  if (pf.value <= sip) return `${money(sip)} a month, as you typed. Provident fund cut from pay is part of it.`;
  return `you typed ${money(sip)} a month. Provident fund cut from pay is more than that, so ${money(pf.value)} a month is counted.`;
});
</script>
