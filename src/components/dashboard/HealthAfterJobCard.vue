<script setup lang="ts">
/** F10: the family health premium that starts when the employer's cover ends. */
import { computed, ref, nextTick } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { aboutHowLong, useHealthEffect } from "@/composables/useHealthEffect";
import {
  DEFAULT_PREMIUM_RISE,
  PREMIUM_RISE_EASED_BY,
  PREMIUM_RISE_HOLD_YEARS,
  chartFamilyPremium,
  estimateCoverLakh,
  insuredPeople,
  ownHealthPremiums,
  unclearPremiumLines,
} from "@/lib/health-after-job";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact } from "@/lib/formatters";

const household = useHouseholdStore();
const { typed, premium, fromOwn, effect } = useHealthEffect();
const fire = useFireDerive();

// The same year the plan counts ages from.
const year = computed(() => fire.datePlan.value.planYear);
const covered = computed(() => {
  const names = insuredPeople(household.data, year.value).map((p) =>
    p.until ? `${p.name} (until ${p.until})` : p.name,
  );
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
});
const coverLakh = computed(() => estimateCoverLakh(household.data));
const unclear = computed(() => unclearPremiumLines(household.data));
const editing = ref(false);
const premiumField = ref<{ $el: HTMLElement } | null>(null);
// The box opens ready to type over.
async function change() {
  editing.value = !editing.value;
  if (!editing.value) return;
  await nextTick();
  const input = premiumField.value?.$el.querySelector("input");
  input?.focus();
  input?.select();
}
const own = computed(() => ownHealthPremiums(household.data, year.value));
const chart = computed(() => chartFamilyPremium(household.data, year.value));
const risePercent = computed(
  () => Math.round((household.data.healthPremiumRise ?? DEFAULT_PREMIUM_RISE) * 1000) / 10,
);

// A blank box goes back to the estimate; "0" is the user's choice not to count it.
function save(value: string | null) {
  const n = Number(value);
  lastTyped.value = undefined;
  household.data.healthPremiumAfterJob = value && Number.isFinite(n) && n >= 0 ? n : undefined;
  editing.value = false;
}
// So that "Don't count" followed by "Count it" keeps the user's own figure.
const lastTyped = ref<{ family: string; value?: number }>();
const family = () => household.data.members.map((m) => m.id).join();
function dontCount() {
  lastTyped.value = { family: family(), value: typed.value };
  household.data.healthPremiumAfterJob = 0;
  editing.value = false;
}
function countAgain() {
  const kept = lastTyped.value;
  household.data.healthPremiumAfterJob = kept && kept.family === family() ? kept.value : undefined;
}
function saveRise(input: HTMLInputElement) {
  const n = Number(input.value);
  household.data.healthPremiumRise =
    input.value !== "" && Number.isFinite(n) ? Math.round(Math.min(30, Math.max(0, n)) * 10) / 1000 : undefined;
  // Show the figure that is actually used.
  input.value = String(risePercent.value);
}
</script>

<template>
  <v-card variant="outlined" class="pa-4 health-after-job" data-testid="health-after-job">
    <div class="text-subtitle-1">Health cover after you stop working</div>
    <p class="text-body-2 mt-1 mb-2">An employer's health cover ends with the job.</p>

    <template v-if="effect">
      <p class="text-body-2" data-testid="health-effect">
        We count <b>{{ formatINRCompact(premium) }} a year</b>
        {{ fromOwn ? "(what you pay now)" : typed === undefined ? "(an estimate)" : "(your figure)" }} for {{ covered }}. Stopping at about age
        {{ effect.stopAge }}, you need about <b>{{ formatINRCompact(effect.extra) }} more</b> for this,
        in today's rupees.
        <template v-if="effect.alreadyUnreachable">The plan does not reach FIRE yet, with or without it.</template>
        <template v-else-if="effect.unreachable">With it, the plan does not reach FIRE yet.</template>
        <template v-else-if="effect.months === 0">Your date does not change.</template>
        <template v-else>Your date is {{ aboutHowLong(effect.months ?? 0) }} later because of it.</template>
      </p>
      <p v-if="fromOwn" class="text-body-2 mt-1" data-testid="health-from-own">
        This is more than New India's chart for them ({{ formatINRCompact(chart) }}), so we start from
        yours. Your spending already holds it; we add only the later rise. If it includes parents,
        accident or illness cover, or employer cover, use Change and enter only your family's health
        premium.
      </p>
      <p class="text-body-2 mt-1" data-testid="health-then">
        By age {{ effect.stopAge }} the premium would be about
        <b>{{ formatINRCompact(effect.yearlyThen) }} a year</b> more than your spending holds now, in
        today's rupees. Adults are counted until
        {{ household.data.members.find((m) => m.role === "ADULT")?.name }} is {{ effect.planToAge }}.
        {{ typed === undefined && !fromOwn ? `Estimate at ₹${coverLakh} lakh cover, from` : "It rises with age as in" }}
        New India's chart read December 2026.
        <template v-if="typed === undefined && !fromOwn">These are Maharashtra and Gujarat prices, this insurer's dearest; other insurers may differ. If yours is different, enter it with Change.</template>
      </p>
    </template>
    <p v-else-if="typed === 0" class="text-body-2" data-testid="health-effect">
      Not counted. Your FIRE number and date leave it out.
    </p>
    <p v-else class="text-body-2" data-testid="health-effect">
      Add your monthly spending and we will estimate this.
    </p>

    <p v-if="unclear.length && typed !== 0" class="text-body-2 mt-2" data-testid="health-unclear">
      {{ unclear.map((l) => `“${l}”`).join(", ") }} in your spending is not taken off, because it may
      cover someone outside the family policy, so it may be counted twice. If it is only for your
      family, add "family" to its name. If a parent or sibling lives with you, record it under
      Insurance against the person it covers and remove this line.
    </p>

    <div class="d-flex flex-wrap ga-2 mt-2">
      <v-btn
        v-if="typed === 0"
        min-height="44"
        variant="tonal"
        color="primary"
        data-testid="health-count"
        @click="countAgain"
      >
        Count it
      </v-btn>
      <template v-else>
        <v-btn
          min-height="44"
          variant="tonal"
          color="primary"
          data-testid="health-change"
          @click="change"
        >
          Change
        </v-btn>
        <v-btn min-height="44" variant="text" data-testid="health-dont-count" @click="dontCount">
          Don't count
        </v-btn>
      </template>
    </div>

    <v-text-field
      v-if="editing"
      ref="premiumField"
      :model-value="premium || ''"
      type="number"
      min="0"
      prefix="₹"
      label="Yearly family premium if bought today"
      :hint="own > chart ? 'Leave blank to use what you pay now' : 'Leave blank to use the estimate'"
      persistent-hint
      density="compact"
      class="mt-2"
      data-testid="health-premium"
      @change="save(($event.target as HTMLInputElement).value)"
    />

    <p class="text-body-2 mt-2" data-testid="health-schemes">
      Government schemes may pay some hospital bills: anyone aged 70 or over can get the Ayushman Vay
      Vandana card (₹5 lakh a year, shared by the family members aged 70 or over; CGHS, ECHS and CAPF members pick one), and some families qualify
      earlier under PM-JAY or a state scheme. We have not assumed any of this.
    </p>

    <p class="text-caption text-medium-emphasis mt-2">
      Parents, brothers and sisters need their own cover and are not counted. This is separate from
      the medical buffer, which is for bills insurance does not pay.
    </p>

    <details class="mt-1">
      <summary class="text-body-2">How this is worked out</summary>
      <v-text-field
        :model-value="risePercent"
        type="number"
        min="0"
        max="30"
        suffix="%"
        label="Premium rise a year, early years (assumption)"
        density="compact"
        hide-details
        class="mt-2"
        data-testid="health-premium-rise"
        @change="saveRise($event.target as HTMLInputElement)"
      />
      <p class="text-caption text-medium-emphasis mt-2">
        <template v-if="fromOwn">
          We start from your own premiums, higher than New India's chart total. The chart is used for how
          they climb with age.
        </template>
        {{ fromOwn ? "The chart" : "The estimate" }} adds each person's premium from New India Assurance's family floater chart
        (₹{{ coverLakh }} lakh cover, zone 1, without GST, read on 31 December 2026) and takes off its
        discount for two or more members. If your own health premiums are higher than that total, we start from them instead. Households spending under ₹5 lakh a year are priced at
        ₹5 lakh cover, others at ₹10 lakh; that line is our choice. It is not a quote. It is counted from the
        year work stops until your plan-to age. Children leaving at 25 is our own assumption. The
        default rise of 10.1% is Aon's projected 2027 medical cost rise for India (published November
        2026), measured on employer plans. Also our assumption: your rate holds for
        {{ PREMIUM_RISE_HOLD_YEARS }} years from today, eases to at most 1% above inflation by year
        {{ PREMIUM_RISE_EASED_BY }}, and premiums climb with age as on the same chart.
        <template v-if="own > 0">
          Less the {{ formatINRCompact(own) }} a year of health premiums already in your spending.
        </template>
      </p>
    </details>
  </v-card>
</template>
