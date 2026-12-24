<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { reportCalculation } from "@/lib/activation-events";
import QuestionShell from "@/components/questions/QuestionShell.vue";
import NumberField from "@/components/questions/NumberField.vue";
import SavingsInputs from "@/components/questions/SavingsInputs.vue";
import { emptyHousehold } from "@/stores/household";
import { inputProblem, monthlyWithdrawal, savingsTotal, QUESTION_TAX_FY, type Savings } from "@/lib/question-pages";
import {
  BUFFERS, EQUITY_TAX, GAIN_SHARE, INFLATION, RETURNS, SAFE_RATE, SLAB_TAX,
} from "@/lib/question-sources";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";

const retireAge = ref(50);
const planToAge = ref(90);
const savings = ref<Savings>({ equity: 0, deposits: 0, locked: 0 });
const clock = { today: todayIsoLocal(), year: new Date().getFullYear(), fy: QUESTION_TAX_FY };

const problem = computed(() =>
  inputProblem({ age: retireAge.value, planToAge: planToAge.value }),
);
const ready = computed(() => savingsTotal(savings.value) > 0);
const result = computed(() =>
  monthlyWithdrawal(
    emptyHousehold(),
    { retireAge: retireAge.value, planToAge: planToAge.value, savings: savings.value },
    clock,
  ),
);
// Counted once per visit, and only from the visitor's own figures.
watch(
  () => ready.value && !problem.value,
  (answered) => answered && void reportCalculation("q-withdrawal"),
);
</script>

<template>
  <QuestionShell
    current="q-withdrawal"
    title="How much can I withdraw each month, after tax and inflation?"
    intro="Enter the money you will retire with, in today's rupees."
    :sources="[SAFE_RATE, BUFFERS, EQUITY_TAX, SLAB_TAX, GAIN_SHARE, RETURNS, INFLATION]"
  >
    <template #inputs>
      <v-row dense class="mb-3">
        <v-col cols="6"><NumberField v-model="retireAge" label="Age you retire" testid="q-age" /></v-col>
        <v-col cols="6">
          <NumberField v-model="planToAge" label="Money must last to age" testid="q-plan-to" />
        </v-col>
      </v-row>
      <SavingsInputs v-model="savings" />
    </template>

    <v-alert v-if="problem" type="info" variant="tonal" data-testid="q-problem">{{ problem }}</v-alert>
    <p v-else-if="!ready" class="text-body-2 text-medium-emphasis">Add your money to see the answer.</p>
    <template v-else>
      <v-alert v-if="result.lockedMoneyShort" type="warning" variant="tonal" data-testid="q-verdict">
        Too much of your money is locked until 60 to draw a safe amount from age {{ retireAge }}.
        The figures below apply only if you can reach all of it.
      </v-alert>
      <v-alert v-else-if="result.monthlyAfterTax <= 0" type="warning" variant="tonal" data-testid="q-verdict">
        Tax on the deposit interest would be as large as the safe withdrawal, so this mix gives no
        safe amount to spend.
      </v-alert>
      <v-alert v-else type="info" variant="tonal" data-testid="q-verdict">
        About {{ formatINRCompact(result.monthlyAfterTax) }} a month after tax, in today's rupees,
        raised every year with prices.
      </v-alert>
      <v-table density="compact" class="mt-3">
        <tbody>
          <tr><td>Kept aside for family and medical shocks</td><td class="text-right">{{ formatINRCompact(result.setAside) }}</td></tr>
          <tr><td>Safe withdrawal on the rest, {{ (result.safeRate * 100).toFixed(2) }}% a year</td><td class="text-right">{{ formatINRCompact(result.yearlyBeforeTax) }}</td></tr>
          <tr><td>Tax on equity gains</td><td class="text-right" data-testid="q-tax-equity">{{ formatINRCompact(result.tax.equity) }}</td></tr>
          <tr><td>Tax on deposit interest</td><td class="text-right" data-testid="q-tax-interest">{{ formatINRCompact(result.tax.interest) }}</td></tr>
          <tr><td>Yearly, after tax</td><td class="text-right">{{ formatINRCompact(result.yearlyAfterTax) }}</td></tr>
          <tr v-for="l in result.later" :key="l.years">
            <td>Same buying power in {{ l.years }} years, per month</td>
            <td class="text-right">{{ formatINRCompact(l.monthly) }}</td>
          </tr>
        </tbody>
      </v-table>
      <p class="text-caption text-medium-emphasis mt-2">
        Tax is worked out for one resident on the new regime with no other income, on today's rules.
        Money split between two people is usually taxed less.
        EPF and PPF are treated as out of reach until 60 (EPF can often be taken out earlier).
        <template v-if="result.surchargeNotIncluded">Surcharge applies at your size and is not included.</template>
      </p>
    </template>
  </QuestionShell>
</template>
