<script setup lang="ts">
import { computed, ref } from "vue";
import QuestionShell from "@/components/questions/QuestionShell.vue";
import NumberField from "@/components/questions/NumberField.vue";
import SavingsInputs from "@/components/questions/SavingsInputs.vue";
import LakhInput from "@/components/quick/LakhInput.vue";
import { emptyHousehold } from "@/stores/household";
import { clampAge, isItEnough, savingsTotal, QUESTION_TAX_FY, type Savings } from "@/lib/question-pages";
import { BUFFERS, INFLATION, RETURNS, SAFE_RATE } from "@/lib/question-sources";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";

const age = ref(45);
const planToAge = ref(90);
const spend = ref(0);
const savings = ref<Savings>({ equity: 0, deposits: 0, locked: 0 });
const clock = { today: todayIsoLocal(), year: new Date().getFullYear(), fy: QUESTION_TAX_FY };

const usedAge = computed(() => clampAge(age.value, 18, 80, 45));
const usedPlanTo = computed(() => clampAge(planToAge.value, usedAge.value + 1, 110, 90));
const ready = computed(() => spend.value > 0 && savingsTotal(savings.value) > 0);
const result = computed(() =>
  isItEnough(
    emptyHousehold(),
    { age: usedAge.value, planToAge: usedPlanTo.value, monthlySpend: spend.value, savings: savings.value },
    clock,
  ),
);

const headline = computed(() => {
  const r = result.value;
  if (r.verdict === "enough") return "Yes, on these assumptions it is enough.";
  if (r.verdict === "short") return `Not yet. You are about ${formatINRCompact(r.gap)} short.`;
  const from = r.workableFromAge;
  const when = from != null && from < usedPlanTo.value ? ` It works from about age ${from}.` : "";
  return `The total is enough, but too much of it is locked until 60.${when}`;
});
const tone = computed(() => (result.value.verdict === "enough" ? "success" : "warning"));
</script>

<template>
  <QuestionShell
    current="q-enough"
    title="Is my money enough to retire?"
    intro="Enter what you spend and what you have. This checks whether you could stop working today."
    :sources="[SAFE_RATE, INFLATION, RETURNS, BUFFERS]"
  >
    <template #inputs>
      <v-row dense>
        <v-col cols="6"><NumberField v-model="age" label="Your age" testid="q-age" /></v-col>
        <v-col cols="6">
          <NumberField v-model="planToAge" label="Money must last to age" testid="q-plan-to" />
        </v-col>
      </v-row>
      <LakhInput v-model="spend" label="Monthly spending, without loan EMIs" testid="q-spend" class="my-3" />
      <SavingsInputs v-model="savings" />
    </template>

    <p v-if="!ready" class="text-body-2 text-medium-emphasis">
      Add your monthly spending and your money to see the answer.
    </p>
    <template v-else>
      <v-alert :type="tone" variant="tonal" data-testid="q-verdict">{{ headline }}</v-alert>
      <v-table density="compact" class="mt-3">
        <tbody>
          <tr><td>You have</td><td class="text-right" data-testid="q-have">{{ formatINRCompact(result.have) }}</td></tr>
          <tr><td>You need</td><td class="text-right" data-testid="q-need">{{ formatINRCompact(result.need) }}</td></tr>
          <tr><td>· for spending, at {{ (result.safeRate * 100).toFixed(2) }}% a year</td><td class="text-right">{{ formatINRCompact(result.parts.spending) }}</td></tr>
          <tr><td>· for family emergencies</td><td class="text-right">{{ formatINRCompact(result.parts.familyBuffer) }}</td></tr>
          <tr><td>· for medical shocks</td><td class="text-right">{{ formatINRCompact(result.parts.medicalBuffer) }}</td></tr>
        </tbody>
      </v-table>
      <p class="text-caption text-medium-emphasis mt-2">
        Not counted: children's education or weddings, a house purchase, pensions, rent or other
        income, and tax on what you withdraw.
      </p>
    </template>
  </QuestionShell>
</template>
