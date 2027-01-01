<template>
  <Sheet title="Child studying abroad" @close="emit('close')">
    <p v-for="(a, i) in saved" :key="i" class="row"><span>{{ goalName(a.line.label) }}, {{ money(a.line.todayAmount) }} at today's prices, from {{ a.line.targetYear }}</span><span class="acts"><button class="link" @click="edit(i)">Change</button><button class="link" @click="editing = null; trial.removeAbroad(i)">Remove</button></span></p>
    <form class="stack" novalidate @submit.prevent="add">
      <label class="field"><span>Child's name</span><span class="box"><input v-model="form.who" name="who" maxlength="40" autocomplete="off" list="kids" /></span></label>
      <datalist id="kids"><option v-for="n in names" :key="n" :value="n" /></datalist>
      <label class="field"><span>Currency</span><span class="box"><select v-model="form.currency" name="currency"><option value="" disabled>Choose</option><option v-for="c in Object.keys(CURRENCIES)" :key="c">{{ c }}</option></select></span></label>
      <Amount v-model="form.cost" :label="`Fees and living, a year${form.currency ? ` (${form.currency})` : ''}`" name="cost" />
      <p v-if="yearly" class="mute">About {{ money(yearly) }} a year in rupees.{{ yearly > 1e7 ? ` Check the fee is in ${form.currency}, not rupees.` : "" }}</p>
      <Amount v-model="form.years" label="Years of study" name="years" />
      <Amount v-model="form.start" label="Start year" name="start" />
      <fieldset v-if="clash" class="yesno">
        <legend>Does this replace "{{ goalName(clash.label) }}"?</legend>
        <label class="check"><input v-model="form.replace" type="radio" name="replace" :value="true" />Yes</label>
        <label class="check"><input v-model="form.replace" type="radio" name="replace" :value="false" />No</label>
      </fieldset>
      <p v-if="blanket">This is added on top of the college money for all your children, so part may be counted twice.</p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <template v-if="preview">
        <p>Whole course: {{ money(preview.today) }} at today's prices, about {{ money(preview.later) }} when it starts in {{ preview.line.targetYear }}.</p>
        <p><b>{{ preview.effect }}</b></p>
        <p v-if="preview.stuck">{{ editing == null ? "Add it" : "Save it" }} to see on the plan what would change this.</p>
        <p class="mute">Assumed: ₹{{ preview.rate }} per {{ form.currency }} (12 Dec 2026), fees rise {{ pct(DEFAULT_FEE_RISE) }} a year, the rupee falls {{ pct(preview.fall) }} a year, the bank adds {{ pct(DEFAULT_MARKUP) }}. Tax on sending money abroad is not included.</p>
      </template>
      <button class="btn">{{ preview ? (editing == null ? "Add this course" : "Save this course") : "Show the effect" }}</button>
    </form>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import Sheet from "./Sheet.vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money, pct, goalName } from "./format";
import { CURRENCIES, DEFAULT_FEE_RISE, DEFAULT_MARKUP, foreignRise, foreignTodayAmount, type CurrencyCode } from "@/lib/study-abroad";
import { childNamedIn, studyGoalEffect } from "@/lib/study-abroad-effect";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import type { PlannedFutureLine } from "@/types/household";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ close: [] }>();
const year = new Date().getFullYear();
const blank = () => ({ who: "", currency: "" as CurrencyCode | "", cost: "", years: "", start: "", replace: null as boolean | null });
const form = reactive(blank());
const error = ref("");
const shown = ref(false);
watch(form, () => (shown.value = false));
const saved = computed(() => props.trial.abroad.value);
const goals = computed(() => props.trial.household.data.expenses.plannedFuture.filter((g) => g.kind === "education" && !g.foreign));
const names = computed(() => props.trial.household.data.members.filter((m) => m.role === "DEPENDENT").map((m) => m.name));
// The first child without a course, starting at 18: shown in the boxes, so it can be changed.
const next = props.trial.household.data.members.find((m) => m.role === "DEPENDENT" && !saved.value.some((a) => a.line.label === `${m.name} abroad`));
if (next) {
  form.who = next.name;
  const born = Number(next.dateOfBirth?.slice(0, 4));
  if (born) form.start = String(Math.max(new Date().getFullYear() + 1, born + 18));
}
/** One college figure for several children cannot be swapped for one child's course. */
const blanket = computed(() => names.value.length > 1 && goals.value.some((g) => g.label.includes("all kids")));
const editing = ref<number | null>(null);
function edit(i: number) {
  const { line, replaces } = saved.value[i];
  const f = line.foreign!;
  Object.assign(form, { who: line.label.replace(/ abroad$/, ""), currency: f.currency, cost: String(f.yearlyCost), years: String(f.years), start: String(line.targetYear), replace: replaces ? true : null });
  editing.value = i;
}
const clash = computed(() => {
  if (editing.value != null || blanket.value || !form.who.trim()) return null;
  const names = props.trial.household.data.members.filter((m) => m.role === "DEPENDENT").map((m) => m.name);
  const child = childNamedIn(form.who, names);
  const same = child ? goals.value.find((g) => childNamedIn(g.label, names) === child) : undefined;
  if (same) return same;
  const only = goals.value.length === 1 ? goals.value[0] : undefined;
  if (!only) return null;
  const other = childNamedIn(only.label, names);
  return child && other && other !== child ? null : only;
});
function problem() {
  const years = amount(form.years);
  const start = amount(form.start);
  const cost = amount(form.cost);
  if (!form.who.trim()) return "Type which child.";
  if (saved.value.some((a, i) => i !== editing.value && a.line.label === `${form.who.trim()} abroad`)) return "That child already has a course. Use Change above.";
  if (!form.currency) return "Choose a currency.";
  if (!cost || cost > 1e8) return "Type the yearly cost in digits.";
  if (!years || years > 10) return "Type 1 to 10 years of study.";
  if (!start || start < year || start > year + 30) return `Type a start year from ${year} to ${year + 30}.`;
  if (clash.value && form.replace == null) return "Choose Yes or No.";
  return "";
}
const yearly = computed(() => (form.currency ? (amount(form.cost) ?? 0) * CURRENCIES[form.currency as CurrencyCode].rate : 0));
const preview = computed(() => {
  if (!shown.value || problem()) return null;
  const currency = form.currency as CurrencyCode;
  const { rate, rupeeFall } = CURRENCIES[currency];
  const foreign = { currency, yearlyCost: amount(form.cost)!, oneOff: 0, years: amount(form.years)!, exchangeRate: rate, markup: DEFAULT_MARKUP, feeRise: DEFAULT_FEE_RISE, rupeeFall, asOfYear: year };
  const line: Omit<PlannedFutureLine, "id"> = { label: `${form.who.trim()} abroad`, todayAmount: foreignTodayAmount(foreign, year), targetYear: amount(form.start)!, isMultiYear: foreign.years > 1, durationYears: foreign.years, kind: "education", inflationBucket: "education", foreign };
  const old = editing.value == null ? undefined : saved.value[editing.value];
  const replaces = old ? old.replaces : form.replace ? clash.value?.label : undefined;
  const e = studyGoalEffect(props.trial.household.data, props.trial.assumptions.values, line, { today: todayIsoLocal(), year, fy: getCurrentFinancialYear() }, old ? `trial-abroad-${editing.value}` : form.replace ? (clash.value?.id ?? null) : null);
  const effect = e.after == null ? (e.before == null ? "No age works yet, with or without it." : `With it, no age works yet (${e.before} ${editing.value == null ? "without" : "with the course as saved"}).`) : e.before == null ? `Stopping age: ${e.after}.` : e.before === e.after ? `Stopping age stays ${e.after}.` : `Stopping age: ${e.before} → ${e.after}.`;
  return { line, replaces, effect, stuck: e.after == null, today: line.todayAmount, later: line.todayAmount * Math.pow(1 + foreignRise(foreign), line.targetYear - year), rate, fall: rupeeFall };
});
function add() {
  if (!preview.value) {
    error.value = problem();
    shown.value = !error.value;
    return;
  }
  if (editing.value == null) props.trial.addAbroad(preview.value.line, preview.value.replaces);
  else props.trial.updateAbroad(editing.value, preview.value.line);
  Object.assign(form, blank());
  emit("close");
}
</script>
