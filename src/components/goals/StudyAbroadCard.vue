<script setup lang="ts">
import { confirmDelete } from "@/lib/confirm-delete";
/** F9: add a child's study abroad as a goal priced in its own currency. */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { formatINRCompact } from "@/lib/formatters";
import { childNamedIn, goalMoneyText, studyGoalCost, studyGoalEffect, type GoalCost } from "@/lib/study-abroad-effect";
import { useFireDerive } from "@/lib/useFireDerive";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import {
  CURRENCIES,
  DEFAULT_FEE_RISE,
  DEFAULT_MARKUP,
  foreignRise,
  foreignTodayAmount,
  type CurrencyCode,
} from "@/lib/study-abroad";
import type { ForeignCost, PlannedFutureLine } from "@/types/household";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const fire = useFireDerive();
const route = useRoute();
const card = ref<{ $el?: HTMLElement } | null>(null);
/** The home link "Child's education", and the older "abroad" links. */
const linked = route?.query.open === "abroad" || route?.query.open === "education";
const open = ref(linked);
onMounted(() => {
  if (linked) card.value?.$el?.scrollIntoView?.();
});
/** What the last save did, said once it is in the goals. */
const added = ref("");
const more = ref(false);
const replace = ref(false);
const keepBoth = ref(false);
const year = new Date().getFullYear();
const pct = (v: number) => Math.round(v * 1000) / 10;

const blank = () => ({
  label: "",
  currency: "USD" as CurrencyCode,
  yearlyCost: null as number | null,
  oneOff: null as number | null,
  years: 4 as number | null,
  startYear: null as number | null,
  exchangeRate: CURRENCIES.USD.rate as number | null,
  markup: pct(DEFAULT_MARKUP) as number | null,
  feeRise: pct(DEFAULT_FEE_RISE) as number | null,
  rupeeFall: pct(CURRENCIES.USD.rupeeFall) as number | null,
});
const form = reactive(blank());

function pickCurrency(code: CurrencyCode) {
  form.currency = code;
  form.exchangeRate = CURRENCIES[code].rate;
  form.rupeeFall = pct(CURRENCIES[code].rupeeFall);
}

const num = (v: unknown, fallback = 0) =>
  v === "" || v == null || !Number.isFinite(Number(v)) ? fallback : Math.max(0, Number(v));

const cost = computed<ForeignCost>(() => ({
  currency: form.currency,
  yearlyCost: num(form.yearlyCost),
  oneOff: num(form.oneOff),
  years: Math.min(10, Math.max(1, Math.round(num(form.years, 1)))),
  exchangeRate: num(form.exchangeRate, CURRENCIES[form.currency].rate),
  markup: Math.min(100, num(form.markup, pct(DEFAULT_MARKUP))) / 100,
  feeRise: Math.min(100, num(form.feeRise, pct(DEFAULT_FEE_RISE))) / 100,
  rupeeFall: Math.min(100, num(form.rupeeFall, pct(CURRENCIES[form.currency].rupeeFall))) / 100,
  asOfYear: year,
}));
const ready = computed(() => cost.value.yearlyCost > 0 && num(form.startYear) >= year);
const inStartYear = (f: ForeignCost, start: number) =>
  foreignTodayAmount(f, year) * Math.pow(1 + foreignRise(f), Math.max(0, start - year));

const saved = computed(() => household.data.expenses.plannedFuture.filter((g) => g.foreign));

/** The saved course being changed, if any. */
const editingId = ref<string | null>(null);
const line = computed<Omit<PlannedFutureLine, "id">>(() => ({
  label: form.label.trim() || "Study abroad",
  todayAmount: foreignTodayAmount(cost.value, year),
  targetYear: Math.round(num(form.startYear)),
  isMultiYear: cost.value.years > 1,
  durationYears: cost.value.years,
  kind: "education",
  inflationBucket: "education",
  foreign: cost.value,
}));

const children = computed(() => household.data.members.filter((m) => m.role === "DEPENDENT"));
function pickChild(name: string, dateOfBirth: string) {
  if (editingId.value) cancel();
  form.label = `${name} abroad`;
  const adultAt = Number(dateOfBirth.slice(0, 4)) + 18;
  form.startYear = adultAt >= year ? adultAt : null;
}
/** An education goal that already names the same child, so the course is not counted twice unnoticed. */
const sameChild = computed(() => {
  const names = children.value.map((m) => m.name);
  const child = childNamedIn(form.label, names);
  if (!child) return null;
  return (
    household.data.expenses.plannedFuture.find(
      (g) => g.kind === "education" && childNamedIn(g.label, names) === child,
    ) ?? null
  );
});
function edit(g: PlannedFutureLine) {
  open.value = true;
  added.value = "";
  const f = g.foreign!;
  // Saved prices are as of the year they were typed. The form shows and saves this year's, so an
  // edit cannot make the course cheaper by forgetting the rises since.
  const elapsed = Math.max(0, year - f.asOfYear);
  const rolled = (v: number, rise: number) => Math.round(v * Math.pow(1 + rise, elapsed) * 100) / 100;
  Object.assign(form, {
    label: g.label,
    currency: f.currency,
    yearlyCost: rolled(f.yearlyCost, f.feeRise),
    oneOff: f.oneOff ? rolled(f.oneOff, f.feeRise) : null,
    years: f.years,
    startYear: g.targetYear,
    exchangeRate: rolled(f.exchangeRate, f.rupeeFall),
    markup: pct(f.markup),
    feeRise: pct(f.feeRise),
    rupeeFall: pct(f.rupeeFall),
  });
  editingId.value = g.id;
}
function cancel() {
  Object.assign(form, blank());
  replace.value = false;
  keepBoth.value = false;
  editingId.value = null;
}
watch(
  () => saved.value.some((g) => g.id === editingId.value),
  (there) => {
    if (!there && editingId.value) cancel();
  },
);
/** Any other education goal could be this same course under another name. */
const educationGoals = computed(() =>
  household.data.expenses.plannedFuture.filter((g) => g.kind === "education" && g.id !== editingId.value),
);
const clash = computed(() => {
  if (sameChild.value) return sameChild.value;
  const only = educationGoals.value.length === 1 ? educationGoals.value[0]! : null;
  if (!only) return null;
  // A goal that names a different child is a different course.
  const names = children.value.map((m) => m.name);
  const typedFor = childNamedIn(form.label, names);
  const savedFor = childNamedIn(only.label, names);
  return typedFor && savedFor && typedFor !== savedFor ? null : only;
});
const replaceId = computed(() => editingId.value ?? (replace.value ? (clash.value?.id ?? null) : null));

// An answer belongs to the goal it was given for.
watch(
  () => clash.value?.id,
  () => {
    replace.value = false;
    keepBoth.value = false;
  },
);
/**
 * A goal naming the same child may be this course or another one (school fees, a first degree), so
 * nothing is counted or removed until the user says which.
 */
const mustChoose = computed(
  () => !editingId.value && !!sameChild.value && clash.value?.id === sameChild.value.id && !replace.value && !keepBoth.value,
);
const clock = () => ({ today: todayIsoLocal(), year, fy: getCurrentFinancialYear() });
const effect = computed(() =>
  open.value && ready.value && !mustChoose.value
    ? studyGoalEffect(household.data, assumptions.values, line.value, clock(), replaceId.value)
    : null,
);

// The amount that keeps the age runs the plan many times, so it waits until typing stops.
const costNow = () =>
  effect.value
    ? studyGoalCost(household.data, assumptions.values, line.value, clock(), replaceId.value, effect.value, fire.householdPlanAge.value)
    : null;
const keepCost = ref<GoalCost | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => (effect.value ? JSON.stringify([household.data, assumptions.values, line.value, replaceId.value, fire.householdPlanAge.value]) : null),
  (key) => {
    clearTimeout(timer);
    keepCost.value = null;
    if (key !== null) timer = setTimeout(() => (keepCost.value = costNow()), 400);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));
function keepText(c: GoalCost | null): string {
  const e = effect.value;
  if (!c || !e || e.before == null || (e.after != null && e.after - e.before < 1)) return "";
  if (c.extraMonthly == null) return `No monthly amount keeps it at ${e.before}.`;
  const beyond = c.beyondPay ? " That is more than your pay allows." : "";
  const amount = formatINRCompact(c.extraMonthly);
  return `Or save ${amount} more a month, in today's money and raised with prices each year, to stay at ${e.before}.${beyond}`;
}
const moneyText = (c: GoalCost | null) => (c ? goalMoneyText(c, fire.householdPlanAge.value, formatINRCompact) : "");
const costText = (c: GoalCost | null) => [keepText(c), moneyText(c)].filter(Boolean).join(" ");
const effectText = computed(() => {
  const e = effect.value;
  if (!e) return "";
  const who = "The household's FIRE age";
  if (e.before == null && e.after == null) return "Your plan does not reach FIRE yet, with or without this.";
  if (e.after == null) return `With this, FIRE is no longer reached (age ${e.before} now).`;
  if (e.before == null) return `${who} becomes ${e.after}. Today's goals do not reach FIRE.`;
  return e.after === e.before ? `${who} stays ${e.before}.` : `${who} moves from ${e.before} to ${e.after}.`;
});

function add() {
  if (!ready.value || mustChoose.value || !keepCost.value) return;
  const said = costText(keepCost.value);
  const removed = !editingId.value && replaceId.value ? ` Removed “${clash.value?.label}”.` : "";
  added.value = `${editingId.value ? "Saved" : "Added"} “${line.value.label}”.${removed} ${effectText.value} ${said}`.trim();
  if (editingId.value) {
    household.updatePlannedFuture(editingId.value, line.value);
  } else {
    if (replaceId.value) household.removePlannedFuture(replaceId.value);
    household.addPlannedFuture(line.value);
  }
  cancel();
}

type Key = "yearlyCost" | "oneOff" | "years" | "startYear" | "exchangeRate" | "markup" | "feeRise" | "rupeeFall";
const main = computed<Array<[Key, string]>>(() => [
  ["yearlyCost", `Fees and living a year (${form.currency})`],
  ["years", "Years of study"],
  ["startYear", "Start year"],
]);
const assumed = computed<Array<[Key, string]>>(() => [
  ["oneOff", `One-off: visa, flights, tests (${form.currency})`],
  ["exchangeRate", `Rupees per ${form.currency} today`],
  ["markup", "Bank's margin on the rate (%)"],
  ["feeRise", "Fees rise (% a year)"],
  ["rupeeFall", "Rupee falls (% a year)"],
]);
</script>

<template>
  <v-card ref="card" variant="outlined" class="px-4 py-2 mb-4" data-testid="study-abroad">
    <v-btn
      variant="text"
      color="primary"
      class="px-0"
      :append-icon="open ? 'mdi-chevron-up' : 'mdi-chevron-down'"
      :aria-expanded="open"
      data-testid="abroad-open"
      @click="open = !open"
    >
      Add a child's course
    </v-btn>
    <div v-if="open" class="pb-2">
      <p class="text-body-2">
        Studying in India? <router-link to="/expenses/planned?add=education">Add it here</router-link>. Abroad, fill in below.
      </p>
      <div v-if="children.length" class="d-flex flex-wrap ga-2 mt-1">
        <v-chip v-for="c in children" :key="c.id" @click="pickChild(c.name, c.dateOfBirth)">{{ c.name }}</v-chip>
      </div>
      <v-row dense class="mt-1">
        <v-col cols="12" sm="6">
          <v-text-field v-model="form.label" label="Whose, or what for" maxlength="80" density="compact" hide-details />
        </v-col>
        <v-col cols="12" sm="6">
          <v-select
            :model-value="form.currency"
            :items="Object.keys(CURRENCIES)"
            label="Currency"
            density="compact"
            hide-details
            @update:model-value="pickCurrency($event as CurrencyCode)"
          />
        </v-col>
        <v-col v-for="[key, label] in main" :key="key" cols="12" sm="6">
          <v-text-field
            v-model="form[key]"
            :label="label"
            :data-testid="`abroad-${key}`"
            type="number"
            min="0"
            density="compact"
            hide-details
          />
        </v-col>
      </v-row>

      <p v-if="ready && !editingId && !clash && educationGoals.length" class="text-body-2 mt-2" data-testid="abroad-others">
        Your goals already hold {{ educationGoals.map((g) => `“${g.label}”`).join(", ") }}. If one of
        these is this course, delete it, or it is counted twice.
      </p>
      <div v-if="!editingId && clash && sameChild && clash.id === sameChild.id" class="mt-2" data-testid="abroad-choose">
        <p class="text-body-2 mb-1">You already have “{{ clash.label }}”. Is this the same course?</p>
        <v-btn-toggle
          :model-value="replace ? 'replace' : keepBoth ? 'both' : undefined"
          color="primary"
          variant="outlined"
          density="compact"
          divided
          @update:model-value="(v: string | undefined) => { replace = v === 'replace'; keepBoth = v === 'both'; }"
        >
          <v-btn value="replace" data-testid="abroad-replace">Replace it</v-btn>
          <v-btn value="both" data-testid="abroad-keep">Keep both</v-btn>
        </v-btn-toggle>
      </div>
      <v-checkbox
        v-else-if="!editingId && clash"
        v-model="replace"
        :label="`Replace “${clash.label}” (otherwise both are counted)`"
        density="compact"
        hide-details
        data-testid="abroad-replace"
      />
      <div v-if="ready && !mustChoose" class="mt-3" data-testid="abroad-result">
        <p class="text-body-1 font-weight-medium" data-testid="abroad-effect">{{ effectText }}</p>
        <p v-if="!keepCost" class="text-body-2 text-medium-emphasis">Working out what this costs you…</p>
        <p v-else-if="costText(keepCost)" class="text-body-2" data-testid="abroad-cost">{{ costText(keepCost) }}</p>
        <p class="text-body-2">
          Whole course: about {{ formatINRCompact(foreignTodayAmount(cost, year)) }} if it started today,
          {{ formatINRCompact(inStartYear(cost, num(form.startYear))) }} starting in {{ form.startYear }}.
          Tax collected on money sent abroad is not included.
        </p>
        <p class="text-body-2" data-testid="abroad-rise">
          The rupee cost rises about {{ pct(foreignRise(cost)) }}% a year: fees {{ pct(cost.feeRise) }}% and a
          falling rupee {{ pct(cost.rupeeFall) }}%.
        </p>
      </div>
      <v-btn class="mt-2" color="primary" :disabled="!ready || mustChoose || !keepCost" data-testid="abroad-add" @click="add">
        {{ editingId ? "Save changes" : "Add to my goals" }}
      </v-btn>
      <v-btn v-if="editingId" class="mt-2 ml-2" variant="text" data-testid="abroad-cancel" @click="cancel">
        Cancel
      </v-btn>

      <div>
        <v-btn
          variant="text"
          size="small"
          class="px-0 mt-2"
          :aria-expanded="more"
          data-testid="abroad-more"
          @click="more = !more"
        >
          {{ more ? "Hide" : "Change" }} assumptions
        </v-btn>
      </div>
      <template v-if="more">
        <v-row dense class="mt-1">
          <v-col v-for="[key, label] in assumed" :key="key" cols="12" sm="6">
            <v-text-field
              v-model="form[key]"
              :label="label"
              :data-testid="`abroad-${key}`"
              type="number"
              min="0"
              density="compact"
              hide-details
            />
          </v-col>
        </v-row>
        <p class="text-caption text-medium-emphasis mt-2">
          Exchange rates are those of 12 December 2026 and the rupee's fall is its 2015 to 2025 average
          (finplann.com). The fee rise and bank margin are our assumptions. Tax collected on money sent
          abroad is not included: from April 2026 it is 2% above ₹10 lakh a year if you pay from your
          own money, can be set off against income tax, and is nil from a bank education loan. Check
          with your bank.
        </p>
      </template>
    </div>
    <p v-if="added" class="text-body-2 font-weight-medium" role="status" data-testid="abroad-added">{{ added }}</p>
    <div v-for="g in saved" :key="g.id" class="d-flex align-center justify-space-between mt-2" data-testid="abroad-saved">
      <span class="text-body-2">
        {{ g.label }}: about {{ formatINRCompact(inStartYear(g.foreign!, g.targetYear)) }} for the course
        starting {{ g.targetYear }} ({{ g.foreign!.currency }})
      </span>
      <v-btn icon="mdi-pencil" variant="text" size="small" :aria-label="`Edit ${g.label}`" data-testid="abroad-edit" @click="edit(g)" />
      <v-btn icon="mdi-delete" variant="text" size="small" :aria-label="`Remove ${g.label}`" @click="confirmDelete('this goal', () => household.removePlannedFuture(g.id))" />
    </div>
  </v-card>
</template>
