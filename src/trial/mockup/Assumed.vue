<template>
  <div class="stack">
    <p class="mute">Your age with these figures</p>
    <p class="big age-now" role="status"><s v-if="changed && age !== head">{{ head ?? "Not yet" }}</s> {{ age ?? "Not yet" }}</p>
    <section v-for="g in GROUPS" :key="g.title" class="stack">
      <h2>{{ g.title }}</h2>
      <label v-for="r in g.rows" :key="r.key" class="field">
        <span>{{ r.name }}</span>
        <span class="box"><input inputmode="decimal" :name="r.key" :value="shown(r)" @change="set(r, ($event.target as HTMLInputElement).value)" />%</span>
        <small>{{ over[r.key] == null ? "Our figure" : `Your figure, ours is ${ours(r)}%` }}. {{ r.why }}</small>
        <button v-if="over[r.key] != null" type="button" class="link" @click="delete over[r.key]">Use {{ ours(r) }}%</button>
      </label>
    </section>
    <button v-if="changed" class="link" @click="reset">Put all back to our figures</button>
    <p class="mute">Changing a figure here shows what it would do. This picture of the screen does not save it.</p>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive } from "vue";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Trial } from "../model";

const props = defineProps<{ trial: Trial }>();
type Key = "inflation" | "healthcareInflation" | "educationInflation" | "housingInflation" | "salaryGrowthRealPercent" | "equityReturn" | "debtReturn" | "epfReturn" | "realEstateReturn";
type Row = { key: Key; name: string; why: string; whole?: boolean };
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "How fast prices rise",
    rows: [
      { key: "inflation", name: "Everyday prices", why: "A little above the long average." },
      { key: "healthcareInflation", name: "Health care", why: "Medical bills rise much faster than the official index." },
      { key: "educationInflation", name: "School and college", why: "No reliable source; this is our judgement." },
      { key: "housingInflation", name: "Rent and housing", why: "Our judgement." },
    ],
  },
  { title: "Your pay", rows: [{ key: "salaryGrowthRealPercent", name: "Pay rise above prices, a year", why: "Counted until age 50. Many people's pay does not rise this fast.", whole: true }] },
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
const over = reactive<Partial<Record<Key, number>>>({});
const scale = (r: Row) => (r.whole ? 1 : 100);
const tidy = (v: number) => String(+v.toFixed(2));
const ours = (r: Row) => tidy(DEFAULT_ASSUMPTIONS[r.key]! * scale(r));
const shown = (r: Row) => tidy((over[r.key] ?? props.trial.assumptions.values[r.key]!) * scale(r));
function set(r: Row, text: string) {
  const v = Number(text);
  if (text.trim() === "" || !Number.isFinite(v) || v < 0 || v > (r.whole ? 15 : 25)) delete over[r.key];
  else over[r.key] = v / scale(r);
}
function reset() {
  for (const k of Object.keys(over) as Key[]) delete over[k];
}
const changed = computed(() => Object.keys(over).length > 0);
const head = computed(() => props.trial.head.value.age);
const age = computed(() => (changed.value ? props.trial.ageWith({ ...over }) : head.value));
</script>
<style scoped>
.age-now { font-size: 48px; }
.age-now s { color: var(--mute); font-size: 24px; }
</style>
