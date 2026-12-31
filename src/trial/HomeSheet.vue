<template>
  <Sheet title="Rent or buy a home?" @close="emit('close')">
    <p>This only compares. It does not change your plan.</p>
    <form class="stack" novalidate @submit.prevent="show">
      <Amount v-model="form.rent" label="Rent now, a month" name="rent" money />
      <Amount v-model="form.price" label="Home price" name="price" money />
      <Amount v-model="form.down" label="Down payment" name="down" money />
      <fieldset class="yesno">
        <legend>Does your monthly spending include this rent?</legend>
        <label class="check"><input v-model="form.inSpending" type="radio" name="inSpending" :value="true" />Yes</label>
        <label class="check"><input v-model="form.inSpending" type="radio" name="inSpending" :value="false" />No</label>
      </fieldset>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <button class="btn">Compare</button>
    </form>
    <template v-if="out">
      <p>Cash needed now: <b>{{ money(out.upfront) }}</b> (down payment and fees). You have {{ money(out.spendable) }} you can use, before keeping anything for emergencies.</p>
      <p v-if="!out.buy">That is not enough, so buying is not worked out.</p>
      <template v-else>
        <p>Buying: {{ money(out.monthly) }} a month. Rent: {{ money(out.rentNow) }} a month.</p>
        <p><b>{{ out.verdict }}</b></p>
        <p v-if="out.buy.fireNumber < out.rent.fireNumber">Buying needs less partly because rent keeps rising for life while a loan ends. The down payment still leaves your savings today.</p>
      </template>
      <p v-if="owns">This adds another home.</p>
      <p class="mute">Assumed: rent and house prices rise {{ pct(d.rentRise) }} a year, loan at {{ pct(d.loanRate) }} for {{ d.loanYears }} years, fees {{ pct(d.buyingCost) }}, upkeep {{ pct(d.upkeep) }} a year. No tax benefit counted.{{ own ? " Deposits and provident funds are not counted as cash for buying." : "" }}</p>
    </template>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from "vue";
import Sheet from "./Sheet.vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money, pct, printed } from "./format";
import { emiFor, minDownPayment, ownOrRent, OWN_OR_RENT_DEFAULTS as d } from "@/lib/own-or-rent";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ close: [] }>();
const own = computed(() => props.trial.state.mode === "own");
const owns = computed(() => props.trial.household.data.investments.some((i) => i.type === "RealEstate" && i.realEstateRole === "PrimaryResidence") || props.trial.household.data.liabilities.some((l) => l.type === "HomeLoan"));
const form = reactive({ rent: "", price: "", down: "", inSpending: null as boolean | null });
const error = ref("");
type Out = ReturnType<typeof ownOrRent> & { monthly: number; rentNow: number; verdict: string };
const out = shallowRef<Out | null>(null);
watch(form, () => (out.value = null));
function show() {
  const rent = amount(form.rent);
  const price = amount(form.price);
  const down = amount(form.down);
  if (!rent || rent > 1e7) return (error.value = "Type the monthly rent.");
  if (!price || price < 1e5 || price > 1e10) return (error.value = "Type the home price in full, like 1,00,00,000.");
  if (down == null || down > price) return (error.value = "Type a down payment no larger than the price.");
  if (down < minDownPayment(price)) return (error.value = `A bank will usually want at least ${money(minDownPayment(price))} down.`);
  if (form.inSpending == null) return (error.value = "Choose Yes or No.");
  error.value = "";
  const input = { monthlyRent: rent, rentRise: d.rentRise, rentInSpending: form.inSpending, price, downPayment: down, loanRate: d.loanRate, loanYears: d.loanYears, stayYears: d.loanYears, buyingCost: d.buyingCost, upkeep: d.upkeep, sellingCost: d.sellingCost, priceRise: d.rentRise };
  const r = ownOrRent(props.trial.household.data, props.trial.assumptions.values, input, { today: todayIsoLocal(), year: new Date().getFullYear(), fy: getCurrentFinancialYear() });
  let verdict = "";
  if (r.buy) {
    const gap = printed(r.buy.fireNumber) - printed(r.rent.fireNumber);
    const need = gap === 0 ? "Buying needs about the same" : `Buying needs ${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"} at today's prices`;
    const a = r.rent.fireAge;
    const b = r.buy.fireAge;
    const years = a == null || b == null ? (b == null ? "; no age works if you buy" : "; no age works if you rent") : a === b ? "; the age is the same" : `; you stop ${Math.abs(b - a)} ${Math.abs(b - a) > 1 ? "years" : "year"} ${b > a ? "later" : "sooner"}`;
    verdict = `${need}${years}.`;
  }
  out.value = { ...r, monthly: emiFor(price - down, d.loanRate, d.loanYears) + (price * d.upkeep) / 12, rentNow: rent, verdict };
}
</script>
