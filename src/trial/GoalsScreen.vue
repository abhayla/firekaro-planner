<template>
  <main class="two">
    <div class="col">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <h1>Goals</h1>
      <template v-if="goals.length">
        <p class="big">{{ money(total) }}</p>
        <p>of big costs ahead, at today's prices. {{ where }}</p>
        <ul class="stops narrow-only">
          <li v-for="g in withMarks(first)" :key="g.key" :class="g.kind"><span>{{ g.year }}</span><i class="dotg"></i><span>{{ g.label }}</span><b v-if="goals.length > 1">{{ g.amount }}</b></li>
        </ul>
        <button v-if="goals.length > first.length" class="link" @click="sheet = true">{{ goals.length - first.length }} more {{ goals.length - first.length > 1 ? "goals" : "goal" }}</button>
      </template>
      <template v-else>
        <p>No big goals yet. Children's college and weddings can change {{ own ? "your" : "the" }} age.</p>
        <Scene class="narrow-only" />
      </template>
      <div class="btnrow">
        <button v-if="own" class="btn" @click="emit('go', 'q6')">{{ goals.length ? "Change these costs" : "Add children's costs" }}</button>
        <button v-else class="btn" @click="trial.useMine() || emit('go', 'q1')">Use my own numbers</button>
      </div>
      <button class="row" @click="extra = 'abroad'"><span>Child studying abroad</span><span class="link">{{ trial.abroad.value.length ? "Change" : "Add" }}</span></button>
      <button class="row" @click="extra = 'home'"><span>Rent or buy a home?</span><span class="link">Compare</span></button>
    </div>
    <div class="col only-wide">
      <ul v-if="goals.length" class="stops full">
        <li v-for="g in withMarks(first)" :key="g.key" :class="g.kind"><span>{{ g.year }}</span><i class="dotg"></i><span>{{ g.label }}</span><b v-if="goals.length > 1">{{ g.amount }}</b></li>
      </ul>
      <Scene v-else class="pic" />
    </div>
    <AbroadSheet v-if="extra === 'abroad'" :trial="trial" @close="extra = ''" />
    <HomeSheet v-if="extra === 'home'" :trial="trial" @close="extra = ''" />
    <Sheet v-if="sheet" title="All goals" @close="sheet = false">
      <ul class="stops">
        <li v-for="g in goals" :key="g.key" :class="g.kind"><span>{{ g.year }}</span><i class="dotg"></i><span>{{ g.label }}</span><b>{{ g.amount }}</b></li>
      </ul>
    </Sheet>
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Scene from "./Scene.vue";
import Sheet from "./Sheet.vue";
import AbroadSheet from "./AbroadSheet.vue";
import HomeSheet from "./HomeSheet.vue";
import { money } from "./format";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const sheet = ref(false);
const extra = ref("");
const own = computed(() => props.trial.state.mode === "own");
const lines = computed(() => [...props.trial.household.data.expenses.plannedFuture].sort((x, y) => x.targetYear - y.targetYear));
const total = computed(() => lines.value.reduce((s, g) => s + g.todayAmount, 0));
const goals = computed(() =>
  lines.value.map((g) => ({
    key: g.id,
    year: g.targetYear,
    kind: g.kind ?? "general",
    label: g.label.replace(" — all kids", "").replace(" (every 3 yrs)", ", every 3 years: only the first counted").replace("overseas Masters", "study abroad"),
    amount: money(g.todayAmount),
  })),
);
// Which side of the need each goal falls on, at the plan's own age.
const where = computed(() => {
  const h = props.trial.head.value;
  if (h.age == null) return "The plan saves for them as they fall due.";
  if (props.trial.unpaid.value) return "Savings will not cover all of them: the age assumes the gap is borrowed.";
  const before = lines.value.filter((g) => g.targetYear < h.year).length;
  if (!before) return `Counted inside what ${own.value ? "you" : "they"} need to stop.`;
  if (before === lines.value.length) return "Paid from savings when due, on top of the need. The age allows for them.";
  return `Those before ${h.year} are paid from savings, on top of the need. Later ones are inside it.`;
});
const stopRow = computed(() => {
  const h = props.trial.head.value;
  return h.age == null ? null : { key: "stop", year: h.year, kind: "me", label: own.value ? "You could stop" : `${props.trial.household.data.members[0]?.name ?? "They"} could stop`, amount: "" };
});
// Today, the big costs and the stop year on one line of time.
const withMarks = (list: typeof goals.value) =>
  [{ key: "today", year: new Date().getFullYear(), kind: "today", label: "Today", amount: "" }, ...list, ...(stopRow.value ? [stopRow.value] : [])].sort((x, y) => x.year - y.year);
const first = computed(() => goals.value.slice(0, 3));
</script>
