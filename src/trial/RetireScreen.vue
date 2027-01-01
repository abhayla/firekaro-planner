<template>
  <main class="two">
    <div class="col">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <h1>Can {{ own ? "you" : first }} stop at {{ age }}?</h1>
      <div class="stepper">
        <button :disabled="age <= min" aria-label="One year earlier" @click="pick = age - 1">−</button>
        <input type="range" :min="min" :max="max" :value="age" aria-label="Age to stop working" @input="pick = Number(($event.target as HTMLInputElement).value)" />
        <button :disabled="age >= max" aria-label="One year later" @click="pick = age + 1">+</button>
      </div>
      <p class="big verdict" :class="x.ok ? (conditional || borrow ? 'iff' : 'yes') : 'no'">{{ x.ok ? (conditional || borrow ? "Yes, if…" : "Yes") : "Not yet" }}</p>
      <p>{{ line }}</p>
      <p v-if="fromPay" class="mute">What you would have comes from investing future pay rises (assumed).</p>
      <p v-if="stuck">Enough in total, but too much is locked in provident funds and pension until about 60.</p>
      <p v-if="borrow">{{ x.ok ? `Only if you can borrow for ${goalName(borrow.label)} in ${borrow.year} and repay it.` : `Savings will not cover ${goalName(borrow.label)} in ${borrow.year}.` }}</p>
      <Bars v-if="!blocked" class="full narrow-only" :have="x.have" :need="x.need" :who="name" />
      <Scene v-else class="narrow-only" />
      <button class="row narrow-only" @click="sheet = true"><span>What makes up the need</span><span class="link">Why</span></button>
      <div class="btnrow">
        <button v-if="head.age != null && age !== head.age" class="btn" @click="pick = head.age">Show the earliest age, {{ head.age }}</button>
        <button v-else-if="head.age != null" class="btn" @click="emit('go', 'plan')">Back to the plan</button>
        <button v-else class="btn" @click="emit('go', 'q1')">Change my answers</button>
      </div>
      <button class="row narrow-only" @click="today = true"><span>If work stopped today</span><span class="link">See</span></button>
      <p>{{ todo }}</p>
      <p v-if="why" class="mute">{{ why }}</p>
    </div>
    <div class="col only-wide">
      <Bars v-if="!blocked" class="full" :have="x.have" :need="x.need" :who="name" />
      <Scene v-else class="pic" />
      <button class="row" @click="sheet = true"><span>What makes up the need</span><span class="link">Why</span></button>
      <button class="row" @click="today = true"><span>If work stopped today</span><span class="link">See</span></button>
    </div>
    <StopToday v-if="today" :trial="trial" @close="today = false" />
    <NeedSheet v-if="sheet" :trial="trial" :age="age" @close="sheet = false" />
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Bars from "./Bars.vue";
import Scene from "./Scene.vue";
import NeedSheet from "./NeedSheet.vue";
import StopToday from "./StopToday.vue";
import { goalName, money, pct, printed } from "./format";
import { useFacts } from "./facts";
import { latestStopAge } from "@/lib/latest-stop-age";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const { money_ } = useFacts(props.trial);
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const first = computed(() => props.trial.household.data.members[0]?.name ?? "they");
const name = computed(() => (own.value ? "You" : "The family"));
const sheet = ref(false);
const today = ref(false);
const min = computed(() => Math.max(head.value.now, Math.min(45, head.value.goal, head.value.age ?? 99)));
// No age past the latest one the app quotes can be tried.
const latest = computed(() => latestStopAge(props.trial.at(head.value.goal).planToAge));
const max = computed(() => (head.value.age == null ? latest.value : Math.max(Math.min(60, latest.value), Math.min(latest.value, head.value.goal + 5), Math.min(latest.value, head.value.age + 5), head.value.age)));
const pick = ref<number | null>(null);
const age = computed(() => Math.min(max.value, Math.max(min.value, pick.value ?? head.value.goal)));
const x = computed(() => props.trial.at(age.value));
// When the need moves sharply from the age before, say what actually moved it.
const why = computed(() => {
  if (age.value <= min.value) return "";
  const before = props.trial.at(age.value - 1);
  const now = x.value;
  if (now.paidFirst > before.paidFirst) {
    if (printed(now.have) < printed(before.have) || printed(now.need) < printed(before.need)) return `Stopping at ${age.value}: some goal costs come out of savings first.`;
  }
  if (Math.abs(now.need / before.need - 1) <= 0.05) return "";
  // The calculation drops the EMI after the loan line's last year.
  const end = props.trial.household.data.expenses.recurring.find((r) => r.source === "auto-loan")?.endYear;
  const loanEnds = end == null ? null : end - new Date().getFullYear() + props.trial.head.value.now;
  if (loanEnds != null && age.value - 1 <= loanEnds && loanEnds < age.value && now.need < before.need)
    return `Your home loan is paid off by ${age.value}, so you need less than at ${age.value - 1}.`;
  if (Math.abs(now.tax - before.tax) > before.tax * 0.1 && now.tax < before.tax === now.need < before.need)
    return `From ${age.value}, ${now.tax < before.tax ? "less" : "more"} tax is taken on the money you take out, so the need ${now.need < before.need ? "drops" : "rises"}.`;
  if (now.need < before.need && now.paidFirst > before.paidFirst + 10_000)
    return `Goals paid by ${age.value} come out of the savings, so there is less money and less is needed.`;
  // Name only the parts that moved the same way as the total.
  const up = now.need > before.need;
  const goals = props.trial.household.data.expenses.plannedFuture.length;
  const moved = (
    [
      ["everyday living", now.parts.living - before.parts.living],
      [goals ? "big goals (with help for relatives)" : "helping relatives", now.parts.family - before.parts.family],
      ["the health cushion", now.parts.health - before.parts.health],
    ] as const
  ).filter(([, d]) => (up ? d > 10_000 : d < -10_000)).map(([n]) => n);
  if (!moved.length) return "";
  const list = moved.length > 1 ? `${moved.slice(0, -1).join(", ")} and ${moved.at(-1)}` : moved[0];
  return `Compared with ${age.value - 1}, it needs ${up ? "more" : "less"} for ${list}.`;
});
const todo = computed(() => (blocked.value ? "Check your spending and investing figures first." : stuck.value ? "A later age helps, or more savings outside provident funds." : x.value.ok ? "Change the age with − and +." : head.value.age == null ? `Stopping later alone is not enough, even at ${latest.value}.` : own.value ? (money_.value.left > 999 ? "Stop later, or invest more. Spending less helps only if you invest what you save." : "Stop later, spend less or invest more.") : "A later age or more investing would help."));
const fromPay = computed(() => own.value && money_.value.sip === 0 && x.value.have > 0 && !props.trial.household.data.investments.some((i) => i.value > 0 || (i.monthlyContribution ?? 0) > 0));
// A goal due before this age that savings cannot pay.
const borrow = computed(() => {
  const u = props.trial.unpaid.value;
  return u && u.year < new Date().getFullYear() + age.value - props.trial.head.value.now ? u : null;
});
const stuck = computed(() => !x.value.ok && age.value < 60 && props.trial.locked.value > 0 && printed(x.value.have) >= printed(x.value.need));
const conditional = computed(() => !!head.value.condition);
const blocked = computed(() => head.value.age == null && own.value && money_.value.left < 0 && printed(x.value.have) >= printed(x.value.need));
const line = computed(() => {
  if (blocked.value) return "No age can be shown while more goes out than comes home.";
  const { ok } = x.value;
  const c = head.value.condition;
  const diff = printed(x.value.have) - printed(x.value.need);
  const size = `At ${age.value}: ${diff === 0 ? (ok ? "just about enough" : "a little short") : `${money(Math.abs(diff))} ${diff > 0 ? "to spare" : "short"}`}, in today's money. `;
  if (ok && c) return `${size}Only if money earns ${pct(c.needs)} a year after stopping.`;
  if (ok) return size;
  return size;
});
</script>
