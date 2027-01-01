<script setup lang="ts">
import { useHouseholdStore } from "@/stores/household";
import { computed } from "vue";
import { Bar } from "vue-chartjs";
import {
  Chart as ChartJS,
  Title,
  Tooltip,
  Legend,
  BarElement,
  CategoryScale,
  LinearScale,
} from "chart.js";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact } from "@/lib/formatters";
import { cashflowSteps } from "@/lib/cashflow-steps";

ChartJS.register(Title, Tooltip, Legend, BarElement, CategoryScale, LinearScale);

const fire = useFireDerive();
const household = useHouseholdStore();

// 8c — Monthly cashflow waterfall: Income → -Tax → -Expenses → Left to save (or Short)
// Implemented as a stacked-floating-bar trick: the "transparent" base series
// positions each bar at the cumulative running total; the "value" series renders the bar.
const chartData = computed(() => {
  // #81 Phase 3: member-LENSED via the same-scope resolver. When an adult is selected, income +
  // expenses + savings are all THAT member's own slice (no spurious member÷household mix). On the
  // default lens the resolver returns the household figures + the household annualSavings, so the
  // chart is byte-identical to before.
  const fh = fire.memberFinancials.value;
  const monthlyIncome = fh.annualIncome / 12;
  const monthlyExpenses = fh.annualExpenses / 12;
  const monthlySavings = fh.isMemberView
    ? Math.max(0, fh.surplus) / 12
    : (fire.annualSavings.value || 0) / 12;
  // For one adult it is what their income leaves after tax, spending and what the plan saves.
  const kept = household.data.expenses.notInvestedMonthly ?? 0;
  const monthlyTax = fh.annualTax / 12;
  const notInvested =
    !fh.isMemberView || !kept
      ? kept
      : Math.min(kept, Math.max(0, monthlyIncome - monthlyTax - monthlyExpenses - monthlySavings));

  const colors = {
    Income: "#0a8f66",
    Tax: "#b45309",
    Expenses: "#ef4444",
    "Not invested": "#8f9dbd",
    "Covers the family": "#4338ca",
    "Left to save": "#1550d8",
    Short: "#b91c1c",
  };
  const steps = cashflowSteps({
    income: monthlyIncome,
    tax: monthlyTax,
    expenses: monthlyExpenses,
    notInvested,
    saved: monthlySavings,
  }).map((s) => ({ ...s, color: colors[s.label] }));

  return {
    labels: steps.map((s) => s.label),
    datasets: [
      {
        label: "base",
        data: steps.map((s) => s.base),
        backgroundColor: "rgba(0,0,0,0)",
        borderWidth: 0,
        stack: "waterfall",
      },
      {
        label: "amount",
        data: steps.map((s) => s.value),
        backgroundColor: steps.map((s) => s.color),
        borderRadius: 4,
        stack: "waterfall",
        barPercentage: 0.5,
      },
    ],
  };
});

const chartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: "#0b1b3f",
      padding: 12,
      cornerRadius: 8,
      titleFont: { family: "Plus Jakarta Sans", size: 12, weight: 600 as const },
      bodyFont: { family: "Outfit", size: 12 },
      filter: (ctx: { datasetIndex: number }) => ctx.datasetIndex === 1,
      callbacks: {
        label: (ctx: { parsed: { y: number | null }; label: string }) =>
          `${ctx.label}: ${formatINRCompact(ctx.parsed.y ?? 0)}`,
      },
    },
  },
  scales: {
    x: {
      stacked: true,
      grid: { display: false },
      ticks: { font: { family: "Plus Jakarta Sans", size: 12, weight: 500 as const }, color: "#3b4a6b" },
    },
    y: {
      stacked: true,
      grid: { color: "rgba(0,0,0,0.04)" },
      ticks: {
        font: { family: "Outfit", size: 11 },
        color: "#54628a",
        callback: (val: number | string) => formatINRCompact(Number(val)),
      },
    },
  },
}));

const isEmpty = computed(
  () => (fire.householdAnnualIncome.value ?? 0) === 0 && fire.annualExpensesToday.value === 0,
);
</script>

<template>
  <v-card variant="outlined" class="pa-4 cashflow-card">
    <div class="cashflow-card__header">
      <h3 class="cashflow-card__title">Monthly Cashflow</h3>
      <div class="cashflow-card__sub">
        Where your money goes each month · income, tax, spending, then what is left
      </div>
    </div>
    <div v-if="isEmpty" class="cashflow-card__empty">
      <v-icon icon="mdi-cash-flow" size="48" color="grey" />
      <div class="cashflow-card__empty-title">No cashflow yet</div>
      <div class="cashflow-card__empty-copy">
        Add income and expenses to visualise where your money goes.
      </div>
    </div>
    <div v-else class="cashflow-card__chart-wrap" aria-label="Monthly cashflow waterfall chart">
      <Bar :data="chartData" :options="chartOptions" />
    </div>
  </v-card>
</template>

<style scoped>
.cashflow-card__header {
  margin-bottom: var(--space-3);
}

.cashflow-card__title {
  font-family: var(--font-display);
  font-size: var(--type-md);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-tight);
  color: var(--text-primary);
  line-height: var(--leading-tight);
}

.cashflow-card__sub {
  font-size: var(--type-xs);
  color: var(--text-muted);
  margin-top: 2px;
}

.cashflow-card__chart-wrap {
  height: 280px;
  position: relative;
}

.cashflow-card__empty {
  height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  background: var(--surface-muted);
  border-radius: var(--radius-md);
  border: 1px dashed var(--border-subtle);
}

.cashflow-card__empty-title {
  font-size: var(--type-md);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}

.cashflow-card__empty-copy {
  font-size: var(--type-sm);
  color: var(--text-secondary);
  max-width: 300px;
  text-align: center;
}
</style>
