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
      <p class="big verdict" :class="x.ok ? (conditional ? 'iff' : 'yes') : 'no'">{{ x.ok ? (conditional ? "Yes, if…" : "Yes") : "Not yet" }}</p>
      <p>{{ line }}</p>
      <Bars class="full narrow-only" :have="x.have" :need="x.need" :who="name" />
      <p class="mute">In today's money.</p>
      <button class="row narrow-only" @click="sheet = true"><span>What makes up the need</span><span class="link">Why</span></button>
      <div class="btnrow">
        <button v-if="head.age != null && age !== head.age" class="btn" @click="pick = head.age">Show the earliest age, {{ head.age }}</button>
        <button v-else-if="head.age != null" class="btn" @click="emit('go', 'plan')">Back to the plan</button>
        <button v-else class="btn" @click="emit('go', 'q1')">Change my answers</button>
      </div>
      <p class="narrow-only">{{ todo }}</p>
      <p v-if="why" class="mute narrow-only">{{ why }}</p>
    </div>
    <div class="col only-wide">
      <Bars class="full" :have="x.have" :need="x.need" :who="name" />
      <button class="row" @click="sheet = true"><span>What makes up the need</span><span class="link">Why</span></button>
      <p>{{ todo }}</p>
      <p v-if="why" class="mute">{{ why }}</p>
    </div>
    <NeedSheet v-if="sheet" :trial="trial" :age="age" @close="sheet = false" />
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Bars from "./Bars.vue";
import NeedSheet from "./NeedSheet.vue";
import { money, pct, printed } from "./format";
import { toQuick } from "./answers";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const first = computed(() => props.trial.household.data.members[0]?.name ?? "they");
const name = computed(() => (own.value ? "You" : "The family"));
const sheet = ref(false);
const min = computed(() => Math.max(head.value.now, Math.min(45, head.value.goal, head.value.age ?? 99)));
const max = computed(() => (head.value.age == null ? 75 : Math.max(60, Math.min(75, head.value.goal + 5), Math.min(75, (head.value.age ?? 0) + 5), head.value.age ?? 0)));
const pick = ref<number | null>(null);
const age = computed(() => Math.min(max.value, Math.max(min.value, pick.value ?? head.value.goal)));
const x = computed(() => props.trial.at(age.value));
// When the need moves sharply from the age before, say what actually moved it.
const why = computed(() => {
  if (age.value <= min.value) return "";
  const before = props.trial.at(age.value - 1);
  const now = x.value;
  if (Math.abs(now.need / before.need - 1) <= 0.05) return "";
  const q = toQuick(props.trial.state.saved);
  const loanEnds = q.age + (q.loanYearsLeft ?? 0);
  if (own.value && q.hasLoan && age.value - 1 < loanEnds && loanEnds <= age.value && now.need < before.need)
    return `Your home loan is paid off by ${age.value}, so you need less than at ${age.value - 1}.`;
  if (now.swr !== before.swr)
    return `From ${age.value} the plan takes out ${pct(now.swr)} a year instead of ${pct(before.swr)}, as the money has fewer years to last, so the need ${now.need < before.need ? "drops" : "rises"}.`;
  if (Math.abs(now.tax - before.tax) > before.tax * 0.1 && now.tax < before.tax === now.need < before.need)
    return `From ${age.value}, ${now.tax < before.tax ? "less" : "more"} tax is taken on the money you take out, so the need ${now.need < before.need ? "drops" : "rises"}.`;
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
const todo = computed(() => (x.value.ok ? "Try an earlier age with − and +." : own.value ? "Stop later, spend less or invest more." : "A later age or more investing would help."));
const conditional = computed(() => !!head.value.condition);
const line = computed(() => {
  const { ok } = x.value;
  const c = head.value.condition;
  const diff = printed(x.value.have) - printed(x.value.need);
  const size = diff === 0 ? "Just about enough. " : `${money(Math.abs(diff))} ${diff > 0 ? "to spare" : "short"}. `;
  if (ok && c) return `${size}Only if money earns ${pct(c.needs)} a year after stopping.`;
  if (ok) return size;
  return head.value.age == null ? `${size}Change something to get there.` : size;
});
</script>
