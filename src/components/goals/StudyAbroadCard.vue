<script setup lang="ts">
import { confirmDelete } from "@/lib/confirm-delete";
/** F9: add a child's study abroad as a goal priced in its own currency. */
import { computed, reactive } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { formatINRCompact } from "@/lib/formatters";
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

function add() {
  if (!ready.value) return;
  const line: Omit<PlannedFutureLine, "id"> = {
    label: form.label.trim() || "Study abroad",
    todayAmount: foreignTodayAmount(cost.value, year),
    targetYear: Math.round(num(form.startYear)),
    isMultiYear: cost.value.years > 1,
    durationYears: cost.value.years,
    kind: "education",
    inflationBucket: "education",
    foreign: cost.value,
  };
  household.addPlannedFuture(line);
  Object.assign(form, blank());
}

type Key = "yearlyCost" | "oneOff" | "years" | "startYear" | "exchangeRate" | "markup" | "feeRise" | "rupeeFall";
const main = computed<Array<[Key, string]>>(() => [
  ["yearlyCost", `Fees and living a year (${form.currency})`],
  ["oneOff", `One-off: visa, flights, tests (${form.currency})`],
  ["years", "Years of study"],
  ["startYear", "Start year"],
]);
const assumed = computed<Array<[Key, string]>>(() => [
  ["exchangeRate", `Rupees per ${form.currency} today`],
  ["markup", "Bank's margin on the rate (%)"],
  ["feeRise", "Fees rise (% a year)"],
  ["rupeeFall", "Rupee falls (% a year)"],
]);
</script>

<template>
  <v-card variant="outlined" class="pa-4 mb-6" data-testid="study-abroad">
    <div class="text-subtitle-1">Study abroad</div>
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
    <div class="text-caption text-medium-emphasis mt-2 mb-1">Assumptions you can change</div>
    <v-row dense>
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
    <p v-if="ready" class="text-body-2 mt-3" data-testid="abroad-result">
      You will need about {{ formatINRCompact(inStartYear(cost, num(form.startYear))) }} in
      {{ form.startYear }} for the whole course. Each year of study is counted at the fee and exchange rate
      expected in that year, so this is future money, not today's. The same course starting today would be about
      {{ formatINRCompact(foreignTodayAmount(cost, year)) }}.
    </p>
    <v-btn class="mt-2" color="primary" :disabled="!ready" data-testid="abroad-add" @click="add">
      Add to my goals
    </v-btn>
    <div v-for="g in saved" :key="g.id" class="d-flex align-center justify-space-between mt-2" data-testid="abroad-saved">
      <span class="text-body-2">
        {{ g.label }}: about {{ formatINRCompact(inStartYear(g.foreign!, g.targetYear)) }} in
        {{ g.targetYear }} ({{ g.foreign!.currency }})
      </span>
      <v-btn icon="mdi-delete" variant="text" size="small" :aria-label="`Remove ${g.label}`" @click="confirmDelete('this goal', () => household.removePlannedFuture(g.id))" />
    </div>
    <p class="text-caption text-medium-emphasis mt-2">
      Exchange rates are those of 12 December 2026 and the rupee's fall is its 2015 to 2025 average
      (finplann.com). The fee rise and bank margin are our assumptions. Tax collected on money sent
      abroad is not included: from April 2026 it is 2% above ₹10 lakh a year if you pay from your
      own money, can be set off against income tax, and is nil from a bank education loan. Check
      with your bank.
    </p>
  </v-card>
</template>
