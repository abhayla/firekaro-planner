<script lang="ts">
import { editsOf, withEdits, type KeptEdits } from "@/lib/kept-edits";
/** What was typed stays for the session, one household at a time. */
const kept = new Map<string, { open: boolean; edits: KeptEdits }>();
</script>

<script setup lang="ts">
/** F8: what renting or buying does to the FIRE number and date. Shows both, recommends neither. */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import {
  buyVersusRent,
  buyVersusStaying,
  emiFor,
  isHomeRent,
  minDownPayment,
  ownOrRent,
  OWN_OR_RENT_DEFAULTS,
  type HousingOutcome,
} from "@/lib/own-or-rent";
import { toMonthly } from "@/lib/cashflow";
import { todayIsoLocal } from "@/lib/as-of-date";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const ui = useUiStore();
const familyKey = household.data.members.map((m) => `${m.id}:${m.name}:${m.dateOfBirth}`).join();
const saved = kept.get(familyKey);
const open = ref(saved?.open ?? false);
const more = ref(false);
// A link that brings the user here opens the comparison.
function onReveal(e: Event) {
  if ((e as CustomEvent<string>).detail === ".own-or-rent") open.value = true;
}
onMounted(() => window.addEventListener("fire:reveal", onReveal));
onBeforeUnmount(() => window.removeEventListener("fire:reveal", onReveal));
const ownsHome = computed(() =>
  household.data.liabilities.some((l) => l.type === "HomeLoan") ||
  household.data.investments.some((i) => i.type === "RealEstate"),
);

const rentNow = Math.round(
  household.data.expenses.recurring
    .filter(isHomeRent)
    .reduce(
      (s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }),
      0,
    ),
);

const pct = (v: number) => Math.round(v * 1000) / 10;
const form = reactive({
  monthlyRent: rentNow || null,
  // Never assumed: taking a rent off spending that does not hold it shows FIRE years early.
  rentInSpending: false,
  price: null as number | null,
  downPayment: null as number | null,
  stayYears: null as number | null,
  loanRate: pct(OWN_OR_RENT_DEFAULTS.loanRate),
  loanYears: OWN_OR_RENT_DEFAULTS.loanYears as number,
  rentRise: pct(OWN_OR_RENT_DEFAULTS.rentRise),
  buyingCost: pct(OWN_OR_RENT_DEFAULTS.buyingCost),
  upkeep: pct(OWN_OR_RENT_DEFAULTS.upkeep),
  sellingCost: pct(OWN_OR_RENT_DEFAULTS.sellingCost),
  priceRise: pct(assumptions.values.realEstateReturn),
});

const fresh: Record<string, unknown> = { ...form };
Object.assign(form, withEdits(fresh, saved?.edits ?? {}));
watch(
  [open, form],
  () => kept.set(familyKey, { open: open.value, edits: editsOf({ ...form }, fresh) }),
  { deep: true },
);

type Key = Exclude<keyof typeof form, "rentInSpending">;
const main: Array<[Key, string]> = [
  ["monthlyRent", "Monthly rent (₹)"],
  ["price", "House price (₹)"],
  ["downPayment", "Down payment (₹)"],
];
const assumed: Array<[Key, string]> = [
  ["priceRise", "House price rises (% a year)"],
  ["stayYears", "Years you will stay (blank: for good)"],
  ["loanRate", "Loan interest (% a year)"],
  ["loanYears", "Loan years"],
  ["rentRise", "Rent rises (% a year)"],
  ["buyingCost", "Stamp duty, registration and fees (% of price)"],
  ["upkeep", "Upkeep and property tax (% of value a year)"],
  ["sellingCost", "Selling costs (% of price)"],
];

const num = (v: unknown) =>
  Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0;
// An owner with no rent line may leave rent blank: buying is then compared with today's plan.
const rentOptional = computed(() => ownsHome.value && !rentNow);
const asNow = computed(() => rentOptional.value && !(num(form.monthlyRent) > 0));
const downTooLow = computed(() => num(form.downPayment) < minDownPayment(num(form.price)));
// A blank rate means the default, not zero.
const rate = (v: unknown, fallback: number) =>
  v === "" || v == null ? fallback : num(v) / 100;
// Flat or falling house prices are a real case, so this one rate may be negative.
const priceRise = computed(() => {
  const typed = Number(form.priceRise);
  return String(form.priceRise ?? "") === "" || !Number.isFinite(typed)
    ? assumptions.values.realEstateReturn
    : Math.min(0.5, Math.max(-0.2, typed / 100));
});
const ready = computed(
  () =>
    (num(form.monthlyRent) > 0 || rentOptional.value) &&
    num(form.price) > 0 &&
    String(form.downPayment ?? "") !== "" &&
    num(form.downPayment) <= num(form.price),
);

const result = computed(() => {
  if (!open.value || !ready.value) return null;
  return ownOrRent(
    household.data,
    assumptions.values,
    {
      monthlyRent: num(form.monthlyRent),
      // A rent line settles it: the line itself is taken out.
      rentInSpending: !asNow.value && form.rentInSpending,
      price: num(form.price),
      downPayment: num(form.downPayment),
      stayYears: num(form.stayYears) || 999,
      loanRate: rate(form.loanRate, OWN_OR_RENT_DEFAULTS.loanRate),
      loanYears:
        Math.round(num(form.loanYears)) || OWN_OR_RENT_DEFAULTS.loanYears,
      rentRise: rate(form.rentRise, OWN_OR_RENT_DEFAULTS.rentRise),
      buyingCost: rate(form.buyingCost, OWN_OR_RENT_DEFAULTS.buyingCost),
      upkeep: rate(form.upkeep, OWN_OR_RENT_DEFAULTS.upkeep),
      sellingCost: rate(form.sellingCost, OWN_OR_RENT_DEFAULTS.sellingCost),
      priceRise: priceRise.value,
    },
    {
      today: todayIsoLocal(),
      year: new Date().getFullYear(),
      fy: getCurrentFinancialYear(),
    },
  );
});

const monthlyIfBought = computed(
  () =>
    emiFor(
      num(form.price) - Math.max(num(form.downPayment), minDownPayment(num(form.price))),
      rate(form.loanRate, OWN_OR_RENT_DEFAULTS.loanRate),
      Math.round(num(form.loanYears)) || OWN_OR_RENT_DEFAULTS.loanYears,
    ) +
    (num(form.price) * rate(form.upkeep, OWN_OR_RENT_DEFAULTS.upkeep)) / 12,
);
const summary = computed(() => {
  const r = result.value;
  if (!r?.buy) return "";
  // Where only the gap is shown, "not reached" by this card's method would contradict the main screen.
  const dates = !r.gapOnly || (r.rent.fireAge != null && r.buy.fireAge != null);
  return asNow.value ? buyVersusStaying(r.rent, r.buy) : buyVersusRent(r.rent, r.buy, dates);
});

const fire = useFireDerive();
// The card must not leave a gap with the main screen unexplained.
const differsFromMain = computed(() => {
  const r = result.value;
  return !!r && !r.anchored && r.mainAge != null && r.rent.fireAge != null && r.rent.fireAge !== r.mainAge;
});

/**
 * What the purchase does to the month, in cash: PF is saved but cannot pay a loan. Nothing is
 * floored before the subtraction, so a shortfall cannot read as money left over.
 */
const monthly = computed(() => {
  const rent = asNow.value ? 0 : num(form.monthlyRent);
  const rentPaid = asNow.value ? 0 : rentNow || rent;
  const spendingHoldsRent = !asNow.value && (rentNow > 0 || form.rentInSpending);
  const saving = result.value?.saving ?? 0;
  const pf = fire.requiredContribution.value.monthlyPfSavedReal;
  const before = saving - pf - (spendingHoldsRent ? 0 : rentPaid);
  const after = before + rentPaid - monthlyIfBought.value;
  const emi = monthlyIfBought.value - (num(form.price) * rate(form.upkeep, OWN_OR_RENT_DEFAULTS.upkeep)) / 12;
  const loans = household.data.liabilities.reduce((s, l) => s + (l.monthlyEMI || 0), 0) + emi;
  const pay = fire.monthlyTakeHome.value;
  // The planner never counts saving below zero, so at zero the real figure is not known.
  return { known: saving > 0, before, after, pf, share: pay > 0 ? loans / pay : 0 };
});
const columns = computed(() => {
  const r = result.value;
  if (!r) return [];
  return [
    [asNow.value ? "As you are now" : "Rent", r.rent],
    ["Buy", r.buy],
  ] as Array<[string, HousingOutcome | null]>;
});
</script>

<template>
  <v-card variant="outlined" class="pa-4 own-or-rent" data-testid="own-or-rent">
    <div class="text-subtitle-1">
      Own or rent: what it does to your FIRE date
    </div>
    <v-btn
      v-if="!open"
      variant="text"
      color="primary"
      class="px-0"
      data-testid="own-or-rent-open"
      @click="open = true"
    >
      Compare the two
    </v-btn>
    <template v-else>
      <v-row dense class="mt-1">
        <v-col v-for="[key, label] in main" :key="key" cols="12" sm="6">
          <v-text-field
            v-model="form[key]"
            :label="key === 'monthlyRent' && rentOptional ? 'Monthly rent, if you pay any (₹)' : label"
            :data-testid="`own-${key}`"
            type="number"
            min="0"
            density="compact"
            :hint="num(form[key]) > 0 ? formatINRCompact(num(form[key])) : ''"
            persistent-hint
          />
        </v-col>
      </v-row>
      <v-checkbox
        v-if="!rentNow && !asNow"
        v-model="form.rentInSpending"
        label="My spending figures already include this rent"
        density="compact"
        hide-details
      />
      <p v-if="!result" class="text-body-2 mt-3">
        Enter {{ rentOptional ? "" : "the rent," }} the house price and a down payment no larger than the
        price.
      </p>
      <div v-else class="mt-3" data-testid="own-or-rent-result">
        <p
          v-if="summary"
          class="text-body-1 font-weight-medium"
          data-testid="own-or-rent-summary"
        >
          {{ summary }}
        </p>
        <p class="text-body-2 mb-2" data-testid="own-or-rent-cash">
          To buy: {{ formatINRCompact(result.upfront) }} in cash now (down payment<template v-if="result.saleTax > 0">, fees and about {{ formatINRCompact(result.saleTax) }} tax on selling investments</template><template v-else> and fees</template>), then
          {{ formatINRCompact(monthlyIfBought) }} a month (loan and upkeep)<template v-if="!asNow">,
          instead of {{ formatINRCompact(num(form.monthlyRent)) }} rent</template>.
        </p>
        <p v-if="!ui.viewingMemberId && result.buy" class="text-body-2 mb-2" data-testid="own-or-rent-monthly">
          <span v-if="!monthly.known" class="text-warning">
            Your plan saves nothing today, so these payments have nothing to come from.
          </span>
          <span v-else-if="monthly.after > 0">
            Money left to save each month{{ monthly.pf > 0 ? ", besides what your pay already saves," : "" }} goes from
            {{ formatINRCompact(Math.max(0, monthly.before)) }} to {{ formatINRCompact(monthly.after) }}.
          </span>
          <span v-else class="text-warning">
            After buying you would be {{ formatINRCompact(-monthly.after) }} a month short{{
              monthly.pf > 0 ? ", not counting what is saved from your pay, which cannot pay a loan" : ""
            }}.
          </span>
          <span v-if="monthly.share > 0.5" class="text-warning">
            Loan payments would be {{ Math.round(monthly.share * 100) }}% of take-home pay; banks commonly
            stop near half.
          </span>
        </p>
        <p v-if="!asNow && summary && !(num(form.stayYears) > 0) && result.buy && result.buy.fireNumber < result.rent.fireNumber" class="text-body-2 mb-2">
          Why buying needs less: rent rises {{ pct(rate(form.rentRise, OWN_OR_RENT_DEFAULTS.rentRise)) }}% a
          year for as long as you rent, while the loan payment stays level and then ends.
        </p>
        <p v-if="ownsHome" class="text-body-2 mb-2">
          You already have property or a home loan; this counts a new purchase on top.
        </p>
        <p v-if="downTooLow" class="text-body-2 mb-2 text-warning" data-testid="own-or-rent-minimum">
          Banks usually need at least {{ formatINRCompact(result.downPayment) }} down for this price, so
          buying is worked out with that.
        </p>
        <v-row v-if="!result.gapOnly || !result.buy" dense>
          <v-col v-for="[name, side] in columns" :key="name" cols="6">
            <div class="text-subtitle-2">{{ name }}</div>
            <div v-if="side && result.gapOnly" class="text-body-2">See the note below.</div>
            <div v-else-if="side" class="text-body-2">
              {{ side.fireAge == null ? "Not reached in your plan" : `FIRE at age ${side.fireAge}` }}
            </div>
            <div v-else class="text-body-2">
              You can spend {{ formatINRCompact(result.spendable) }} today after keeping six months'
              spending aside, less than the {{ formatINRCompact(result.upfront) }} needed.
            </div>
          </v-col>
        </v-row>
        <p class="text-caption text-medium-emphasis mt-2" data-testid="own-or-rent-vs-headline">
          <template v-if="result.anchored && result.mainAge != null">
            "As you are now" is the age on your main screen; buying is counted from it.
          </template>
          <template v-else-if="result.gapOnly">
            {{ result.mainAge != null ? `Your main screen says ${result.mainAge}.` : "Your main screen does not reach FIRE yet." }}
            This card counts rent year by year as its own cost and dates things differently, so it shows only
            how buying compares with renting. Do not take that off your main screen's age.
          </template>
          <template v-else-if="differsFromMain">
            Your main screen says {{ result.mainAge }} for the plan as it is; Rent here tries
            {{ formatINRCompact(num(form.monthlyRent)) }} a month rising {{ pct(rate(form.rentRise, OWN_OR_RENT_DEFAULTS.rentRise)) }}%
            a year<template v-if="!rentNow && !form.rentInSpending">
            on top of your spending (tick the box above if your figures already hold it)</template>. Compare
            the two columns with each other.
          </template>
          <template v-else>Compare the two with each other.</template>
          Tax on selling savings for the house assumes four fifths of what is sold is long-term gain.
          <template v-if="fire.dateCondition.value">
            As on your main screen, these ages assume your money earns about
            {{ (fire.dateCondition.value.needs * 100).toFixed(1) }}% a year after you stop; today's mix earns
            about {{ (fire.dateCondition.value.earns * 100).toFixed(1) }}%.
          </template>
        </p>
      </div>
      <v-btn
        variant="text"
        size="small"
        class="px-0 mt-2"
        :aria-expanded="more"
        data-testid="own-or-rent-more"
        @click="more = !more"
      >
        {{ more ? "Hide" : "Change" }} assumptions
      </v-btn>
      <template v-if="more">
        <v-row dense class="mt-1">
          <v-col v-for="[key, label] in assumed" :key="key" cols="12" sm="6">
            <v-text-field
              v-model="form[key]"
              :label="label"
              :data-testid="`own-${key}`"
              type="number"
              min="0"
              density="compact"
              hide-details
            />
          </v-col>
        </v-row>
        <p class="text-caption text-medium-emphasis mt-2">
          House prices are assumed to change {{ pct(priceRise) }}% a year.
          <template v-if="num(form.stayYears) > 0">You stay {{ num(form.stayYears) }} years, then sell.</template>
          <template v-else>You stay for good, so the home's value is not counted and a faster rise only adds upkeep.</template>
          Rent already counted in your spending is taken out first, then each side's housing costs are added. A home sold after
          your stay grows at the price rise above, pays selling costs, the loan
          and gains tax, and you rent from then. No
          home-loan tax deduction is counted. An estimate; it does not say which
          to choose.
        </p>
      </template>
    </template>
  </v-card>
</template>
