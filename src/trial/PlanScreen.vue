<template>
  <main class="two">
    <div class="col main">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <div v-if="head.age != null" class="group">
        <h1 class="tab">{{ own ? "Your plan" : "Their plan" }}</h1>
        <p>{{ name }} {{ head.canStopNow ? "can stop working" : "could stop working at" }}</p>
        <p class="big age">{{ head.canStopNow ? "Now" : head.age }}</p>
        <p><b>in {{ head.year }}</b>, {{ gap }}</p>
        <p>{{ condition }}</p>
      </div>
      <div v-else class="group">
        <h1 class="tab">{{ own ? "Your plan" : "Their plan" }}</h1>
        <p class="big">Not yet</p>
        <p>At {{ head.goal }}, {{ who.toLowerCase() }} would be <b>{{ money(short) }}</b> short, in today's money.</p>
      </div>
      <Road v-if="head.age != null" class="full narrow-only" :now="head.now" :goal="head.goal" :stop="head.age" />
      <Bars v-else class="full narrow-only" :have="goalAt.have" :need="goalAt.need" :who="name" plain />
      <button v-if="head.age != null" class="row" @click="sheet = 'need'"><span>{{ who }} {{ own ? "need" : "needs" }} <b>{{ money(need!.need) }}</b> then, in today's money</span><span class="link">Why</span></button>
      <button v-else class="row" @click="openWays"><span>What would change this</span><span class="link">See</span></button>
      <button v-if="warning" class="warn" @click="sheet = 'warn'">{{ warning.short }} <u>Details</u></button>
      <div class="btnrow">
        <button v-if="head.age != null" class="btn" @click="emit('go', 'retire')">Try another age</button>
        <button v-else class="btn" @click="emit('go', 'q1')">Change my answers</button>
      </div>
    </div>
    <div class="col only-wide">
      <Road v-if="head.age != null" class="full" :now="head.now" :goal="head.goal" :stop="head.age" />
      <Bars v-else class="full" :have="goalAt.have" :need="goalAt.need" :who="name" plain />
    </div>
    <Sheet v-if="sheet === 'need' && need" :title="`What is in ${money(need.need)}`" @close="sheet = ''">
      <p>In today's money, to stop at {{ need.age }} and last to age {{ need.planToAge }}.</p>
      <p v-for="p in parts" :key="p.name" class="row"><span>{{ p.name }}</span><b>{{ money(p.value) }}</b></p>
      <p><b>Assumed, each year:</b> prices rise {{ pct(a.inflation) }}. Pay rises {{ a.salaryGrowthRealPercent }}% above prices, and investing with it. Shares earn {{ pct(a.equityReturn) }}, deposits and bond funds {{ pct(a.debtReturn) }}, provident funds {{ pct(a.epfReturn) }}. {{ own ? "You take" : "They take" }} out {{ pct(need.swr) }} of the money to live on.</p>
      <p v-if="own"><b>Invested now:</b> {{ investing }}</p>
      <p v-if="own && money_.left > 999"><b>Spending counted:</b> {{ inr(money_.spend + money_.left) }} a month before any loan EMI. That is your {{ inr(money_.spend) }} plus {{ inr(money_.left) }} of take-home you did not say you invest.</p>
      <p><b>Left out:</b> the home {{ own ? "you" : "they" }} live in. This is an estimate, not financial advice.</p>
    </Sheet>
    <Sheet v-if="sheet === 'ways'" title="What would change this" @close="sheet = ''">
      <p v-if="ways == null" role="status">Working it out…</p>
      <template v-else><p v-for="w in ways" :key="w">{{ w }}</p></template>
      <div class="btnrow"><button class="btn" @click="emit('go', 'q1')">Change my answers</button></div>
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
import { money, inr, pct, partsThatAdd, printed } from "./format";
import { toQuick } from "./answers";
import { dateConditionText } from "@/lib/date-condition";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const sheet = ref("");
const ways = ref<string[] | null>(null);
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const a = computed(() => props.trial.assumptions.values);
const name = computed(() => (own.value ? "You" : props.trial.household.data.members[0]?.name ?? "They"));
const couple = computed(() => own.value && props.trial.state.saved.partner);
const who = computed(() => (!own.value ? "The family" : couple.value ? "You two" : "You"));
const need = computed(() => (head.value.age == null ? null : props.trial.at(head.value.age)));
const goalAt = computed(() => props.trial.at(head.value.goal));
const short = computed(() => Math.max(0, printed(goalAt.value.need) - printed(goalAt.value.have)));
function openWays() {
  sheet.value = "ways";
  // Let "Working it out" paint before the search, which can take seconds.
  if (ways.value == null) setTimeout(() => (ways.value = own.value ? props.trial.waysForward() : ["Stop later, spend less or invest more."]), 50);
}
// Who the age belongs to and who is counted in it.
const condition = computed(() => {
  if (!own.value) return `The age is ${name.value}'s; the whole family is counted, if it keeps earning, spending and investing like this.`;
  if (couple.value) return "The age is yours; your partner is counted as the same age. This holds if you both keep earning, spending and investing like this.";
  return "Only you are counted. This holds if you keep earning, spending and investing like this.";
});
const gap = computed(() => {
  const d = (head.value.age ?? 0) - head.value.goal;
  const whose = own.value ? "your" : "the";
  if (!d) return `right on ${whose} goal`;
  return `${Math.abs(d)} ${Math.abs(d) > 1 ? "years" : "year"} ${d > 0 ? "after" : "before"} ${whose} goal of ${head.value.goal}`;
});
const parts = computed(() => {
  const n = need.value!;
  const goals = props.trial.household.data.expenses.plannedFuture.length;
  const reserve = pct(props.trial.household.data.extendedFamilyContingencyPercent ?? 0.075);
  const list = [
    { name: "Everyday living", value: n.parts.living },
    { name: goals ? `Big goals, plus ${reserve} extra for helping relatives` : `Help for relatives: an assumed ${reserve} extra on spending`, value: n.parts.family },
    { name: "Health cushion: assumed 20% of living money, rising with medical prices", value: n.parts.health },
  ];
  const rounded = partsThatAdd(n.need, list.map((p) => p.value));
  return list.map((p, i) => ({ ...p, value: rounded[i] }));
});
const money_ = computed(() => {
  const q = toQuick(props.trial.state.saved);
  return { sip: q.sip ?? 0, spend: q.spend, left: (q.income ?? 0) - q.spend - (q.emi ?? 0) - (q.sip ?? 0) };
});
const pf = computed(() => props.trial.household.data.investments.filter((i) => i.type === "EPF_VPF").reduce((s, i) => s + (i.monthlyContribution ?? 0), 0));

// The app counts provident fund cut from pay even when it is more than what was typed.
const counted = computed(() => Math.max(money_.value.sip, pf.value));
const investing = computed(() => {
  const { sip } = money_.value;
  if (pf.value <= 0) return `${inr(sip)} a month, as you typed.`;
  if (pf.value <= sip) return `${inr(sip)} a month, as you typed, which includes about ${inr(pf.value)} of provident fund cut from pay.`;
  return `you typed ${inr(sip)}. Provident fund cut from pay is about ${inr(pf.value)}, and the age counts that ${inr(counted.value)} a month.`;
});

// One warning on the screen (the most serious); its sheet lists everything that applies.
const warning = computed(() => {
  const { sip, left } = money_.value;
  const notes: string[] = [];
  let shortText = "";
  const add = (s: string, long: string) => {
    shortText ||= s;
    notes.push(long);
  };
  const w = head.value.age == null ? null : props.trial.worstCase.value;
  const you = own.value ? "you" : "they";
  const risk = !w ? "" : w.age === head.value.age ? `the age stays ${w.age}` : w.age == null ? `${you} would never get there` : `${you} could stop only at ${w.age}, not ${head.value.age}`;
  if (own.value && left < 0)
    add("You spend and invest more than comes home.", `Your spending, EMI and investing are ${inr(-left)} a month more than your take-home. We counted ${inr(counted.value)} a month as invested. Check the three figures before you trust the age.`);
  const c = head.value.condition;
  if (c && head.value.age != null) {
    const t = dateConditionText(c);
    add(`Only if money earns ${pct(c.needs)} a year after stopping.`, `${t.headline} ${t.detail} Today's mix means where the savings sit now.`);
  }
  const lower = w ? `If shares fell 30% now and stayed flat for two years, ${risk}.` : "";
  if (own.value && sip === 0)
    add(
      "You invest nothing of your own.",
      `${left > 999 ? `${inr(left)} a month is left over. Because you do not invest it, we count it as spending.` : "Nothing is left over each month to invest."}${pf.value > 0 ? ` Provident fund cut from pay is still counted, about ${inr(pf.value)} a month.` : ""}`,
    );
  if (w) add(lower, `${lower} "Flat" means no growth above rising prices; saving continues. It is one test, not a forecast.`);
  if (own.value && sip > 0 && left > 999) add("Money left over counts as spending.", `${inr(left)} a month of your take-home is neither spent nor invested in your answers. We count it as spending, so the age is not flattered.`);
  if (head.value.age == null) add("Market risks are tested only once an age works.", "Market risks are not tested until an age works.");
  return notes.length ? { short: shortText, long: notes } : null;
});
</script>
<style>
@media (min-width:1100px){.only-wide{display:flex}}
</style>
