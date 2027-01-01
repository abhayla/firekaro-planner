<template>
  <Sheet title="Rent or buy a home?" @close="emit('close')">
    <p>This only compares. It does not change the plan.</p>
    <form class="stack" novalidate @submit.prevent="show">
      <Amount v-model="form.rent" label="Rent now, a month" name="rent" money />
      <Amount v-model="form.price" label="Home price" name="price" money />
      <Amount v-model="form.down" label="Down payment" name="down" money />
      <fieldset v-if="!rentListed" class="yesno">
        <legend>Does {{ own ? "your" : "their" }} monthly spending include this rent?</legend>
        <label class="check"><input v-model="form.inSpending" type="radio" name="inSpending" :value="true" />Yes</label>
        <label class="check"><input v-model="form.inSpending" type="radio" name="inSpending" :value="false" />No</label>
      </fieldset>
      <Amount v-model="form.stay" label="Years you will stay (empty: for good)" name="stay" />
      <Amount v-model="form.rise" label="House prices rise, % a year (empty: assumed)" name="rise" />
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <button class="btn">Compare</button>
    </form>
    <div v-if="out" ref="result" class="stack">
      <p>Cash needed now: <b>{{ money(out.upfront) }}</b> (down payment and fees). {{ own ? "You have" : "The family has" }} {{ money(out.spendable) }} to use, before keeping anything for emergencies.</p>
      <p v-if="!out.buy">You are <b>{{ money(out.upfront - out.spendable) }}</b> short of the cash needed, so buying is not worked out. Try a lower price.</p>
      <template v-else>
        <p>Buying: {{ money(out.monthly) }} a month. Rent: {{ money(out.rentNow) }} a month.</p>
        <p><b>{{ out.verdict }}</b></p>
        <p v-if="out.mainAge != null && out.rent.fireAge != null && out.rent.fireAge !== out.mainAge">The plan says {{ out.mainAge }}, renting here says {{ out.rent.fireAge }}. Here rent rises on its own each year and money locked until 60 is not checked{{ out.added ? ", and the rent is added on top of spending" : "" }}. So compare renting with buying, not with the plan.</p>
        <p v-if="condition">These ages assume money earns {{ pct(condition.needs) }} a year after stopping; today's mix earns {{ pct(condition.earns) }}.</p>
        <p v-if="income && out.monthly > income">The monthly cost is more than comes home each month.</p>
        <p v-if="out.buy.fireNumber < out.rent.fireNumber">Buying needs less partly because rent keeps rising for life while a loan ends. The down payment still leaves the savings today.</p>
      </template>
      <p v-if="owns">This adds another home.</p>
      <p class="mute">Assumed: rent rises {{ pct(d.rentRise) }} a year, house prices {{ pct(out.rise) }}, loan at {{ pct(d.loanRate) }} for {{ d.loanYears }} years, fees {{ pct(d.buyingCost) }}, upkeep {{ pct(d.upkeep) }} a year. No tax benefit counted.{{ own ? " Provident funds are not counted as cash for buying." : "" }}</p>
    </div>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, watch } from "vue";
import Sheet from "./Sheet.vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money, pct, printed } from "./format";
import { emiFor, isHomeRent, minDownPayment, ownOrRent, OWN_OR_RENT_DEFAULTS as d } from "@/lib/own-or-rent";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ close: [] }>();
const own = computed(() => props.trial.state.mode === "own");
const condition = computed(() => props.trial.head.value.condition);
const owns = computed(() => props.trial.household.data.investments.some((i) => i.type === "RealEstate" && i.realEstateRole === "PrimaryResidence") || props.trial.household.data.liabilities.some((l) => l.type === "HomeLoan"));
const form = reactive({ rent: "", price: "", down: "", stay: "", rise: "", inSpending: null as boolean | null });
// A rent line in the household's own spending already answers the question.
const rentListed = computed(() => props.trial.household.data.expenses.recurring.some(isHomeRent));
const income = computed(() => (own.value ? amount(String(props.trial.state.saved.typed.income ?? "")) : null));
const error = ref("");
type Out = ReturnType<typeof ownOrRent> & { monthly: number; rentNow: number; verdict: string; rise: number; added: boolean };
const out = shallowRef<Out | null>(null);
const result = ref<HTMLElement | null>(null);
watch(form, () => (out.value = null));
function show() {
  const rent = amount(form.rent);
  const price = amount(form.price);
  const down = amount(form.down);
  if (!rent || rent < 1000 || rent > 1e7) return (error.value = "Type the monthly rent, at least 1,000.");
  if (!price || price < 1e5 || price > 1e10) return (error.value = "Type the home price in full, like 1,00,00,000.");
  if (down == null || down > price) return (error.value = "Type a down payment no larger than the price.");
  if (down < minDownPayment(price)) return (error.value = `A bank will usually want at least ${money(minDownPayment(price))} down.`);
  if (!rentListed.value && form.inSpending == null) return (error.value = "Choose Yes or No.");
  const inSpending = rentListed.value || form.inSpending === true;
  const spending = own.value ? amount(String(props.trial.state.saved.typed.spend ?? "")) : null;
  if (inSpending && spending && rent > spending) return (error.value = "Rent is more than your spending. Please check.");
  const stay = form.stay.trim() ? amount(form.stay) : 999;
  if (stay == null || stay < 1) return (error.value = "Type the years in digits, or leave it empty.");
  const rise = form.rise.trim() ? Number(form.rise) / 100 : props.trial.assumptions.values.realEstateReturn;
  if (!Number.isFinite(rise) || rise < 0 || rise > 0.2) return (error.value = "Type a price rise from 0 to 20.");
  error.value = "";
  const input = { monthlyRent: rent, rentRise: d.rentRise, rentInSpending: inSpending, price, downPayment: down, loanRate: d.loanRate, loanYears: d.loanYears, stayYears: stay, buyingCost: d.buyingCost, upkeep: d.upkeep, sellingCost: d.sellingCost, priceRise: rise };
  const r = ownOrRent(props.trial.household.data, props.trial.assumptions.values, input, { today: todayIsoLocal(), year: new Date().getFullYear(), fy: getCurrentFinancialYear() });
  let verdict = "";
  if (r.buy) {
    const gap = printed(r.buy.fireNumber) - printed(r.rent.fireNumber);
    const need = gap === 0 ? "Buying needs about the same" : `Buying needs ${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"} at today's prices`;
    const a = r.rent.fireAge;
    const b = r.buy.fireAge;
    const years = a == null || b == null ? (b == null ? "; no age works if you buy" : "; no age works if you rent") : `. Renting, stop at ${a}. Buying, stop at ${b}`;
    verdict = `${need}${years}.`;
  }
  out.value = { ...r, monthly: emiFor(price - down, d.loanRate, d.loanYears) + (price * d.upkeep) / 12, rentNow: rent, verdict, rise, added: !inSpending };
  void nextTick(() => result.value?.scrollIntoView({ block: "start" }));
}
</script>
