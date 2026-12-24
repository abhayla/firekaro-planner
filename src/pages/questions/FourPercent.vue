<script setup lang="ts">
import { computed, ref } from "vue";
import QuestionShell from "@/components/questions/QuestionShell.vue";
import NumberField from "@/components/questions/NumberField.vue";
import { emptyHousehold } from "@/stores/household";
import { clampAge, testRate, QUESTION_TAX_FY, type RateOutcome } from "@/lib/question-pages";
import { CRASH, RETURNS, SAFE_RATE, INFLATION } from "@/lib/question-sources";
import { todayIsoLocal } from "@/lib/as-of-date";

const retireAge = ref(40);
const planToAge = ref(90);
const equityPercent = ref(60);
const ratePercent = ref(4);
const clock = { today: todayIsoLocal(), year: new Date().getFullYear(), fy: QUESTION_TAX_FY };

const usedAge = computed(() => clampAge(retireAge.value, 18, 80, 40));
const usedPlanTo = computed(() => clampAge(planToAge.value, usedAge.value + 1, 110, 90));
const usedRate = computed(() => (ratePercent.value > 0 ? Math.min(20, ratePercent.value) : 4) / 100);
const result = computed(() =>
  testRate(
    emptyHousehold(),
    { retireAge: usedAge.value, planToAge: usedPlanTo.value, equityPercent: equityPercent.value, rate: usedRate.value },
    clock,
  ),
);

const show = (rate: number) => `${Math.round(rate * 10_000) / 100}%`;
const cell = (ranOutAt: number | null) =>
  ranOutAt == null ? `Lasts to ${usedPlanTo.value}` : `Runs out at ${ranOutAt}`;

const ROWS: { key: keyof Omit<RateOutcome, "rate">; label: string }[] = [
  { key: "steady", label: "Steady markets" },
  { key: "sharesFall", label: "Shares fall 30% in year one" },
  { key: "everythingFalls", label: "All your money falls 30% in year one" },
];

const headline = computed(() => {
  const t = result.value.tested;
  const failed = [t.steady, t.sharesFall, t.everythingFalls].filter((v) => v != null).length;
  const rate = show(t.rate);
  if (failed === 0) return `${rate} lasts to ${usedPlanTo.value} in all three tests.`;
  if (t.steady != null) return `No. ${rate} runs out even in steady markets.`;
  return `Not safe. ${rate} lasts in steady markets but not after a bad start.`;
});
const tone = computed(() =>
  result.value.tested.everythingFalls == null ? "success" : "warning",
);
</script>

<template>
  <QuestionShell
    current="q-four-percent"
    title="Is a 4% withdrawal rate safe if I retire at 40?"
    intro="The 4% rule comes from the US and a 30-year retirement. Retiring at 40 can mean 50 years."
    :sources="[SAFE_RATE, RETURNS, INFLATION, CRASH]"
  >
    <template #inputs>
      <v-row dense>
        <v-col cols="6" sm="3"><NumberField v-model="retireAge" label="Retire at" testid="q-age" /></v-col>
        <v-col cols="6" sm="3"><NumberField v-model="planToAge" label="Last to age" testid="q-plan-to" /></v-col>
        <v-col cols="6" sm="3">
          <NumberField v-model="equityPercent" label="In shares" suffix="%" testid="q-equity-percent" />
        </v-col>
        <v-col cols="6" sm="3">
          <NumberField v-model="ratePercent" label="Rate to test" suffix="%" testid="q-rate" />
        </v-col>
      </v-row>
      <p class="text-caption text-medium-emphasis mt-2">The rest is in fixed deposits.</p>
    </template>

    <v-alert :type="tone" variant="tonal" data-testid="q-verdict">{{ headline }}</v-alert>
    <v-table density="compact" class="mt-3" data-testid="q-outcomes">
      <thead>
        <tr>
          <th scope="col">Over {{ result.years }} years</th>
          <th scope="col" class="text-right">{{ show(result.tested.rate) }}</th>
          <th scope="col" class="text-right">{{ show(result.planner.rate) }}, FireKaro's rate</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in ROWS" :key="row.key">
          <th scope="row" class="font-weight-regular">{{ row.label }}</th>
          <td class="text-right">{{ cell(result.tested[row.key]) }}</td>
          <td class="text-right">{{ cell(result.planner[row.key]) }}</td>
        </tr>
      </tbody>
    </v-table>
    <p class="text-caption text-medium-emphasis mt-2">
      You take the same amount every year, raised with prices, with no cuts in bad years, before tax.
      "Steady" means {{ (result.realReturn * 100).toFixed(1) }}% a year above inflation, which real
      markets do not deliver smoothly.
    </p>
  </QuestionShell>
</template>
