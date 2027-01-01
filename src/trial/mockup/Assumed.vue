<template>
  <div class="stack">
    <p class="mute">Try a figure. It resets when you close. Every figure is ours until you change it.</p>
    <div>
      <p class="mute">{{ props.trial.state.mode === "own" ? "Your age" : "The example family's age" }} with these figures</p>
      <p class="big age-now" role="status"><s v-if="changed && age !== head">{{ head ?? "Not yet" }}</s> {{ age ?? "Not yet" }}</p>
      <p v-if="changed && age === head" class="mute">No change to the age.</p>
      <p v-if="flat" class="mute">{{ flat }}</p>
    </div>
    <component :is="g.title ? 'section' : 'details'" v-for="g in groups" :key="g.title" class="stack">
      <h2 v-if="g.title">{{ g.title }}</h2>
      <summary v-else>More figures</summary>
      <label v-for="r in g.rows" :key="r.key" class="field">
        <span>{{ r.key === "salaryGrowthRealPercent" ? `Your pay: about ${rise} a year` : r.name }}</span>
        <small v-if="r.key === 'salaryGrowthRealPercent'">Of which above prices:</small>
        <span class="box"><input inputmode="decimal" :name="r.key" :value="text[r.key] ?? shown(r)" @change="set(r, ($event.target as HTMLInputElement).value)" />%</span>
        <small v-if="bad[r.key]" class="err" role="alert">Type a number from 0 to {{ top(r) }}.</small>
        <small v-else>{{ over[r.key] == null ? "" : `Your figure, ours is ${ours(r)}%. ` }}{{ r.why }}</small>
        <button v-if="over[r.key] != null" type="button" class="link" @click="clear(r.key)">Use {{ ours(r) }}%</button>
      </label>
    </component>
    <p class="mute">A study-abroad goal uses its own fee rise and rupee fall.</p>
    <button v-if="changed" class="link" @click="reset">Put all back to our figures</button>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive } from "vue";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { DEFAULT_PREMIUM_RISE } from "@/lib/health-after-job";
import type { Trial } from "../model";
import { yearlyRise } from "../facts";

const props = defineProps<{ trial: Trial }>();
type Key = "premium" | "inflation" | "healthcareInflation" | "educationInflation" | "housingInflation" | "salaryGrowthRealPercent" | "equityReturn" | "debtReturn" | "epfReturn" | "realEstateReturn";
type Row = { key: Key; name: string; why: string; whole?: boolean };
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "How fast prices rise",
    rows: [
      { key: "inflation", name: "Everyday prices", why: "A little above the long average." },
      { key: "healthcareInflation", name: "Health care", why: "Medical bills rise much faster than the official index." },
      { key: "premium", name: "Health insurance premiums", why: "At first; the rise slows later. Our estimate." },
      { key: "educationInflation", name: "School and college", why: "Our estimate." },
      { key: "housingInflation", name: "Rent and housing", why: "Our estimate." },
    ],
  },
  { title: "Your pay", rows: [{ key: "salaryGrowthRealPercent", name: "Pay rise above prices, a year", why: "On top of prices, until age 50. Many people's pay does not rise this fast.", whole: true }] },
  {
    title: "What your money earns",
    rows: [
      { key: "equityReturn", name: "Shares and share funds", why: "It can be far lower for years." },
      { key: "debtReturn", name: "Deposits and bond funds", why: "Before tax." },
      { key: "epfReturn", name: "Provident fund", why: "The declared rate." },
      { key: "realEstateReturn", name: "Property", why: "Home prices move unevenly." },
    ],
  },
];
// Three figures up front, the rest folded away.
const MAIN: Key[] = ["inflation", "salaryGrowthRealPercent", "equityReturn"];
const all = GROUPS.flatMap((g) => g.rows);
const groups = [{ title: "What matters most", rows: MAIN.map((k) => all.find((r) => r.key === k)!) }, { title: "", rows: all.filter((r) => !MAIN.includes(r.key)) }];
const over = reactive<Partial<Record<Key, number>>>({});
const text = reactive<Partial<Record<Key, string>>>({});
const bad = reactive<Partial<Record<Key, boolean>>>({});
const scale = (r: Row) => (r.whole ? 1 : 100);
const top = (r: Row) => (r.whole ? 15 : 25);
const tidy = (v: number) => String(+v.toFixed(2));
// The premium rise is kept with the household, the rest with the assumptions.
const ours = (r: Row) => tidy((r.key === "premium" ? DEFAULT_PREMIUM_RISE : DEFAULT_ASSUMPTIONS[r.key]!) * scale(r));
const now = (k: Key) => (k === "premium" ? (props.trial.household.data.healthPremiumRise ?? DEFAULT_PREMIUM_RISE) : props.trial.assumptions.values[k]!);
const shown = (r: Row) => tidy((over[r.key] ?? now(r.key)) * scale(r));
function clear(k: Key) {
  delete over[k];
  delete text[k];
  delete bad[k];
}
// A figure that cannot be used stays in its box with the reason, and counts for nothing.
function set(r: Row, typed: string) {
  clear(r.key);
  const v = Number(typed);
  if (typed.trim() === "" || !Number.isFinite(v) || v < 0 || v > top(r)) {
    text[r.key] = typed;
    bad[r.key] = true;
  } else over[r.key] = v / scale(r);
}
function reset() {
  for (const r of all) clear(r.key);
}
function ageNow() {
  const { premium, ...rest } = over;
  return props.trial.ageWith(rest, premium);
}
// The same calculation with pay only keeping up with prices.
const flat = computed(() => {
  if (head.value == null || !props.trial.assumptions.values.salaryGrowthRealPercent) return "";
  const a = props.trial.ageWith({ salaryGrowthRealPercent: 0 });
  return a === head.value ? "" : `If pay only keeps up with prices: ${a ?? "no age by 70"}.`;
});
const rise = computed(() => `${yearlyRise({ ...props.trial.assumptions.values, ...over }, props.trial.head.value.now)}%`);
const changed = computed(() => Object.keys(over).length > 0);
const head = computed(() => props.trial.head.value.age);
const age = computed(() => (changed.value ? ageNow() : head.value));
</script>
<style scoped>
.age-now { font-size: 48px; }
.age-now s { color: var(--mute); font-size: 24px; }
</style>
