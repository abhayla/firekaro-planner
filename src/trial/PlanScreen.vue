<template>
  <main class="two">
    <div class="col main">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <div v-if="head.age != null" class="group">
        <h1 class="tab">{{ own ? "Your plan" : "Their plan" }}</h1>
        <p>{{ name }} {{ head.canStopNow ? "can stop working" : "could stop working at" }}</p>
        <p class="big age">{{ head.canStopNow ? "Now" : head.age }}</p>
        <p><b>in {{ head.year }}</b>, {{ gap }}</p>
        <button class="link who" @click="sheet = 'who'">{{ condition }}</button>
        <div class="pair">
          <button v-if="head.canStopNow" class="link" @click="today = true">See how long the money lasts</button>
          <button v-else-if="own && head.age > head.goal" class="link" @click="openWays">How to reach {{ head.goal }}</button>
          <button class="link who" @click="sheet = 'assume'">{{ flat || "Assumptions." }} <u>Change</u></button>
        </div>
      </div>
      <div v-else class="group">
        <h1 class="tab">{{ own ? "Your plan" : "Their plan" }}</h1>
        <p class="big no">Not yet</p>
        <button class="link who" @click="sheet = 'who'">{{ condition }}</button>
        <p v-if="blocked">No age can be shown while more goes out than comes home.</p>
        <p v-else>At {{ head.goal }}, {{ who.toLowerCase() }} would be <b>{{ money(short) }}</b> short, in today's money.</p>
        <button class="link who" @click="sheet = 'assume'">Assumptions. <u>Change</u></button>
      </div>
      <Road v-if="head.age != null" class="full narrow-only" :now="head.now" :goal="head.goal" :stop="head.age" />
      <Bars v-else-if="!blocked" class="full narrow-only" :have="goalAt.have" :need="goalAt.need" :who="name" plain />
      <Scene v-else class="full narrow-only" />
      <button v-if="head.age != null" class="row" @click="sheet = 'need'"><span>At {{ need!.age }}, {{ who.toLowerCase() }} {{ own ? "need" : "needs" }} <b>{{ money(need!.need) }}</b>, today's money</span><span class="link">Why</span></button>
      <button v-if="warning" class="warn" @click="sheet = 'warn'">{{ warning.short }} <u>Details</u></button>
      <div class="btnrow">
        <button v-if="head.age != null" class="btn" @click="emit('go', 'retire')">Try another age</button>
        <button v-else class="btn" @click="openWays">What would change this</button>
      </div>
      <button v-if="head.age == null" class="row" @click="sheet = 'need'"><span>What makes up the need</span><span class="link">Why</span></button>
    </div>
    <div class="col only-wide">
      <Road v-if="head.age != null" class="full" :now="head.now" :goal="head.goal" :stop="head.age" />
      <Bars v-else-if="!blocked" class="full" :have="goalAt.have" :need="goalAt.need" :who="name" plain />
      <Scene v-else class="pic" />
    </div>
    <Sheet v-if="sheet === 'assume'" title="What we assume" @close="sheet = ''"><Assumed :trial="trial" /></Sheet>
    <FamilySheet v-if="sheet === 'who'" :trial="trial" @close="sheet = ''" />
    <NeedSheet v-if="sheet === 'need'" :trial="trial" :age="head.age ?? head.goal" @close="sheet = ''" />
    <Sheet v-if="sheet === 'ways'" :title="head.age == null ? 'What would change this' : `How to reach ${head.goal}`" @close="sheet = ''">
      <p v-if="ways == null" role="status">Working it out…</p>
      <template v-else><p v-for="w in ways" :key="w">{{ w }}</p></template>
      <div class="btnrow"><button class="btn" @click="emit('go', 'q1')">Change my answers</button></div>
    </Sheet>
    <StopToday v-if="today" :trial="trial" @close="today = false" />
    <Sheet v-if="sheet === 'warn' && warning" :title="warning.long.length > 1 ? 'Things to check' : 'What this means'" @close="sheet = ''">
      <p v-for="line in warning.long" :key="line">{{ line }}</p>
    </Sheet>
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Road from "./Road.vue";
import Bars from "./Bars.vue";
import Scene from "./Scene.vue";
import Sheet from "./Sheet.vue";
import { goalName, money, pct, printed } from "./format";
import NeedSheet from "./NeedSheet.vue";
import StopToday from "./StopToday.vue";
import FamilySheet from "./FamilySheet.vue";
import Assumed from "./mockup/Assumed.vue";
import { latestStopAge } from "@/lib/latest-stop-age";
import { countedNow, useFacts } from "./facts";
import { dateConditionText } from "@/lib/date-condition";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const sheet = ref("");
const ways = ref<string[] | null>(null);
const today = ref(false);
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const name = computed(() => (own.value ? "You" : props.trial.household.data.members[0]?.name ?? "They"));
const couple = computed(() => own.value && props.trial.state.saved.partner);
const who = computed(() => (!own.value ? "The family" : couple.value ? "You two" : "You"));
const need = computed(() => (head.value.age == null ? null : props.trial.at(head.value.age)));
const goalAt = computed(() => props.trial.at(head.value.goal));
const a = computed(() => props.trial.assumptions.values);
// The same calculation with pay only keeping up with prices.
const flat = computed(() => {
  if (head.value.age == null || head.value.canStopNow || !a.value.salaryGrowthRealPercent) return "";
  const age = props.trial.ageWith({ salaryGrowthRealPercent: 0 });
  if (age === head.value.age) return "";
  return `No pay rises: ${age ?? `past ${latestStopAge(goalAt.value.planToAge)}`}.`;
});
const short = computed(() => Math.max(0, printed(goalAt.value.need) - printed(goalAt.value.have)));
function openWays() {
  sheet.value = "ways";
  // Let "Working it out" paint before the search, which can take seconds.
  if (ways.value != null) return;
  if (!own.value) ways.value = ["Stop later, spend less or invest more."];
  else void props.trial.waysForward(head.value.age == null ? undefined : head.value.goal).then((w) => (ways.value = w));
}
// Who the age belongs to and who is counted in it.
const condition = computed(() => {
  // The calculation invests each pay rise; say so where it does.
  const n = need.value ?? goalAt.value;
  const if_ = n.investLast > n.investNow * 1.02 ? "if pay rises are invested" : "if nothing changes";
  if (!own.value) return `${name.value}'s age, whole family, ${if_}.`;
  if (couple.value) return `Both of you, ${if_}.`;
  return `Only you, ${if_}. Details`;
});
const blocked = computed(() => head.value.age == null && own.value && money_.value.left < 0 && short.value === 0);
const gap = computed(() => {
  const d = (head.value.age ?? 0) - head.value.goal;
  const whose = own.value ? "your" : "the";
  if (!d) return `right on ${whose} goal`;
  return `${Math.abs(d)} ${Math.abs(d) > 1 ? "years" : "year"} ${d > 0 ? "after" : "before"} ${whose} goal`;
});
const { money_, pf } = useFacts(props.trial);

// One warning on the screen (the most serious); its sheet lists everything that applies.
const warning = computed(() => {
  const { sip, left } = money_.value;
  const notes: string[] = [];
  let shortText = "";
  const add = (s: string, long: string) => {
    shortText ||= s;
    notes.push(long);
  };
  const u = props.trial.unpaid.value;
  if (u)
    add(`Savings fall short for a goal in ${u.year}.`, `Savings will not cover ${goalName(u.label)}. Short by about ${money(u.shortToday)} in today's money. The age assumes you borrow that and repay it from later savings.`);
  const w = head.value.age == null ? null : props.trial.worstCase.value;
  const you = own.value ? "you" : "they";
  const risk = !w ? "" : w.age === head.value.age ? `the age stays ${w.age}` : w.age == null ? `${you} would never get there` : `${you} could stop only at ${w.age}, not ${head.value.age}`;
  const atGoal = goalAt.value;
  if ((head.value.age == null || head.value.age > head.value.goal) && head.value.goal < 60 && props.trial.locked.value > 0 && printed(atGoal.have) >= printed(atGoal.need))
    add(`Enough by ${head.value.goal}, but locked until 60.`, `In total there is enough at ${head.value.goal}, but too much of it is in provident funds and pension, which cannot all be drawn before about 60. The money that can be drawn would run out first.`);
  if (own.value && left < 0) {
    const { spend, inSip } = money_.value;
    add(
      "More goes out than comes home.",
      `${inSip <= 0 ? "" : inSip >= sip ? `All ${money(sip)} you invest is your own provident fund share, already taken from pay. ` : `Your own provident fund share, ${money(inSip)} of the ${money(sip)} you invest, is already taken from pay. `}${sip === 0 || (inSip > 0 && inSip >= sip) ? "Spending and EMI" : "Spending, EMI and investing"} come to ${money(-left)} a month more than your take-home. ${countedNow(need.value?.investNow ?? goalAt.value.investNow, pf.value > 0)} Check the figures before you trust the age.`,
    );
  }
  const c = head.value.condition;
  if (c && head.value.age != null) {
    const t = dateConditionText(c);
    add(`Only if money earns ${pct(c.needs)} a year after stopping.`, `${t.headline} ${t.detail} Today's mix means where the savings sit now.`);
  }
  const lower = w ? `If shares fell 30% today and only kept pace with prices for two years, ${risk}.` : "";
  if (own.value && sip === 0 && left >= 0)
    add(
      "You invest nothing of your own.",
      `${left > 999 ? `${money(left)} a month is left over. ${money_.value.fixed ? "It is not counted as invested." : "Because you do not invest it, we count it as spending."}` : "Nothing is left over each month to invest."}${pf.value > 0 ? ` Provident fund cut from pay is still counted, about ${money(pf.value)} a month.` : ""}`,
    );
  const big = own.value && sip > 0 && left > money_.value.spend * 0.5;
  const leftover = () =>
    money_.value.fixed
      ? add("Left-over money is not invested.", `${money(left)} a month not counted as invested. If you invest it, add it to your monthly investing.`)
      : add("Left-over money counts as spent.", `${money(left)} a month of your take-home is neither spent nor invested in your answers. We count it as spending, so the age is not flattered.`);
  if (big) leftover();
  if (w) add(w.age === head.value.age ? `If shares fell 30%: still ${w.age}.` : w.age == null ? "If shares fell 30%: never." : `If shares fell 30%: age ${w.age}.`, `${lower} Saving continues. This is one test, not a forecast.`);
  if (!big && own.value && sip > 0 && left > 999) leftover();
  if (head.value.age == null) add("Market risks are tested only once an age works.", "Market risks are not tested until an age works.");
  return notes.length ? { short: shortText, long: notes } : null;
});
</script>
<style>
@media (min-width:1100px){.only-wide{display:flex}}
</style>
