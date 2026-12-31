<template>
  <main class="two">
    <div class="col">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <h1>Can {{ own ? "you" : "they" }} stop at {{ age }}?</h1>
      <div class="stepper">
        <button :disabled="age <= min" aria-label="One year earlier" @click="pick = age - 1">−</button>
        <input type="range" :min="min" :max="max" :value="age" aria-label="Age to stop working" @input="pick = Number(($event.target as HTMLInputElement).value)" />
        <button :disabled="age >= max" aria-label="One year later" @click="pick = age + 1">+</button>
      </div>
      <p class="big verdict" :class="x.ok ? (conditional ? 'iff' : 'yes') : 'no'">{{ x.ok ? (conditional ? "Yes, if…" : "Yes") : "Not yet" }}</p>
      <p>{{ line }}</p>
      <Bars class="full narrow-only" :have="x.have" :need="x.need" :who="name" />
      <p class="mute">Today's money, at {{ age }}. The need also shifts with age: fewer years to pay for, later prices for health and goals.</p>
      <div class="btnrow">
        <button v-if="head.age != null && age !== head.age" class="btn" @click="pick = head.age">Show the earliest age, {{ head.age }}</button>
        <button v-else-if="head.age != null" class="btn" @click="emit('go', 'plan')">Back to the plan</button>
        <button v-else class="btn" @click="emit('go', 'q1')">Change my answers</button>
      </div>
    </div>
    <div class="col only-wide"><Bars class="full" :have="x.have" :need="x.need" :who="name" /></div>
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Bars from "./Bars.vue";
import { money, pct, printed } from "./format";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const head = computed(() => props.trial.head.value);
const own = computed(() => props.trial.state.mode === "own");
const name = computed(() => (own.value ? "You" : "They"));
const min = computed(() => Math.max(head.value.now, Math.min(45, head.value.goal, head.value.age ?? 99)));
const max = computed(() => Math.max(60, Math.min(75, head.value.goal + 5), Math.min(75, (head.value.age ?? 0) + 5), head.value.age ?? 0));
const pick = ref<number | null>(null);
const age = computed(() => Math.min(max.value, Math.max(min.value, pick.value ?? head.value.goal)));
const x = computed(() => props.trial.at(age.value));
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
