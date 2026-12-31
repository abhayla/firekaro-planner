<template>
  <main class="two">
    <div class="col">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <template v-if="head.age != null">
        <p>{{ name }} {{ head.canStopNow ? "can stop working" : "could stop working at" }}</p>
        <p class="big age">{{ head.canStopNow ? "Now" : head.age }}</p>
        <p><b>in {{ head.year }}</b>, {{ gap }}</p>
        <Road class="narrow-only" :now="head.now" :goal="head.goal" :stop="head.age" />
        <button class="row" @click="sheet = 'need'"><span>{{ who }} {{ own ? "need" : "needs" }} <b>{{ money(need!.need) }}</b></span><span class="link">Why</span></button>
      </template>
      <template v-else>
        <h1>Not yet on these numbers</h1>
        <p>At {{ head.goal }}, {{ who.toLowerCase() }} would be <b>{{ money(Math.max(0, goalAt.need - (goalAt.have ?? 0))) }}</b> short.</p>
        <Bars class="narrow-only full" :have="goalAt.have ?? 0" :need="goalAt.need" :who="name" />
        <p v-for="w in ways" :key="w">{{ w }}</p>
        <p v-if="!ways.length">No single change is enough. Spend less and earn more together.</p>
      </template>
      <button v-if="warning" class="warn" @click="sheet = 'warn'">{{ warning.short }} <u>Details</u></button>
      <div class="btnrow">
        <button v-if="head.age != null" class="btn" @click="emit('go', 'retire')">Try another age</button>
        <button v-else class="btn" @click="emit('go', 'q1')">Change my answers</button>
      </div>
    </div>
    <div class="col only-wide">
      <Road v-if="head.age != null" class="full" :now="head.now" :goal="head.goal" :stop="head.age" />
      <Bars v-else class="full" :have="goalAt.have ?? 0" :need="goalAt.need" :who="name" />
    </div>
    <Sheet v-if="sheet === 'need' && need" :title="`What is in ${money(need.need)}`" @close="sheet = ''">
      <p>In today's money, to stop at {{ need.age }} and last to age {{ need.planToAge }}.</p>
      <p v-for="p in parts" :key="p.name" class="row"><span>{{ p.name }}</span><b>{{ money(p.value) }}</b></p>
      <p><b>Assumed:</b> prices rise {{ pct(a.inflation) }} a year, shares earn {{ pct(a.equityReturn) }}, debt {{ pct(a.debtReturn) }}, PF {{ pct(a.epfReturn) }}. {{ name }} take{{ own ? "" : "s" }} out {{ pct(need.swr) }} of the money a year.</p>
      <p><b>Keeps going:</b> {{ investingLine }}</p>
      <p v-if="own && money_.left > 999"><b>Spending counted:</b> {{ inr(money_.spend + money_.left) }} a month before any EMI. That is your {{ inr(money_.spend) }} plus {{ inr(money_.left) }} of take-home you did not say you invest.</p>
      <p><b>Left out:</b> the home {{ own ? "you" : "they" }} live in. This is an estimate, not financial advice.</p>
    </Sheet>
    <Sheet v-if="sheet === 'warn' && warning" title="What this means" @close="sheet = ''">
      <p v-for="line in warning.long" :key="line">{{ line }}</p>
    </Sheet>
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Road from "./Road.vue";
import Bars from "./Bars.vue";
import Sheet from "./Sheet.vue";
import { money, inr, pct, partsThatAdd } from "./format";
import { toQuick } from "./answers";
import { dateConditionText } from "@/lib/date-condition";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const sheet = ref("");
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const a = computed(() => props.trial.assumptions.values);
const name = computed(() => (own.value ? "You" : props.trial.household.data.members[0]?.name ?? "They"));
const couple = computed(() => own.value && props.trial.state.draft.partner);
const who = computed(() => (!own.value ? "The family" : couple.value ? "You two" : "You"));
const need = computed(() => (head.value.age == null ? null : props.trial.at(head.value.age)));
const goalAt = computed(() => props.trial.at(head.value.goal));
const ways = computed(() => (head.value.age == null && own.value ? props.trial.waysForward() : []));
const gap = computed(() => {
  const d = (head.value.age ?? 0) - head.value.goal;
  const whose = own.value ? "your" : "the";
  if (!d) return `right on ${whose} goal`;
  return `${Math.abs(d)} ${Math.abs(d) > 1 ? "years" : "year"} ${d > 0 ? "after" : "before"} ${whose} goal of ${head.value.goal}`;
});
const parts = computed(() => {
  const n = need.value!;
  const list = [
    { name: "Everyday living", value: n.parts.living },
    { name: "Big goals and relatives", value: n.parts.family },
    { name: "Health cushion", value: n.parts.health },
  ];
  const printed = partsThatAdd(n.need, list.map((p) => p.value));
  return list.map((p, i) => ({ ...p, value: printed[i] }));
});
const money_ = computed(() => {
  const q = toQuick(props.trial.state.draft);
  return { sip: q.sip ?? 0, spend: q.spend, left: (q.income ?? 0) - q.spend - (q.emi ?? 0) - (q.sip ?? 0) };
});
const investingLine = computed(() =>
  own.value
    ? `${inr(money_.value.sip)} invested a month, rising with pay. Spending as it is today.`
    : "their pay, spending and investing as they are today, with yearly pay rises.",
);

// One warning on the screen (the most serious); its sheet lists everything that applies.
const warning = computed(() => {
  const { sip, left } = money_.value;
  const found: { short: string; long: string[] }[] = [];
  const pf = props.trial.household.data.investments.filter((i) => i.type === "EPF_VPF").reduce((s, i) => s + (i.monthlyContribution ?? 0), 0);
  const counted = own.value && pf > 0 ? ` PF cut from pay is still counted, about ${inr(pf)} a month.` : "";
  if (own.value && left < 0)
    found.push({
      short: "You spend and invest more than comes home.",
      long: [`Your spending, EMI and investing are ${inr(-left)} a month more than your take-home. We counted the ${inr(sip)} a month you typed as invested. Check the three figures before you trust the age.`],
    });
  const c = head.value.condition;
  if (c && head.value.age != null) {
    const t = dateConditionText(c);
    found.push({ short: `Only if money earns ${pct(c.needs)} a year after stopping.`, long: [t.headline, t.detail, "Today's mix means where the savings sit now."] });
  }
  if (own.value && sip === 0)
    found.push({
      short: "You invest ₹0, so ₹0 is counted.",
      long: [`${left > 999 ? `${inr(left)} a month is left over. Because you do not invest it, we count it as spending.` : "Nothing is left over each month to invest."}${counted}`],
    });
  else if (own.value && left > 999)
    found.push({
      short: "Money left over counts as spending.",
      long: [`${inr(left)} a month of your take-home is neither spent nor invested in your answers. We count it as spending, so the age is not flattered. If you invest it, say so and the age comes earlier.`],
    });
  const w = head.value.age == null ? null : props.trial.worstCase.value;
  if (w) {
    const you = own.value ? "you" : name.value;
    if (w.age === head.value.age) found.push({ short: "Returns are not promised.", long: [`Tested with 4 points less return every year: the age stays ${w.age}.`] });
    else
      found.push({
        short: `If returns are 4 points lower: ${w.age == null ? "no age works" : "age " + w.age}.`,
        long: [`We tested every year earning 4 points less than assumed. Then ${you} ${w.age == null ? "would never get there" : `could stop only at ${w.age}`}. It is one test, not a forecast.`],
      });
  }
  return found.length ? { short: found[0].short, long: found.flatMap((f) => f.long) } : null;
});
</script>
<style>
@media (min-width:1100px){.only-wide{display:flex}}
</style>
