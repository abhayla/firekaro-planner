<script setup lang="ts">
/**
 * Net-worth-over-time chart. REAL data only (Rule 20 / honesty) — reads the
 * monthly net-worth snapshot series captured on the Dashboard, NOT a synthesised
 * back-projection from current corpus. With ≤1 captured point it renders nothing
 * (a fabricated history is never drawn); the series accrues one
 * real point per month. Mirrors FireTrajectoryChart (A30.3).
 */
import { computed } from "vue";
import { Line } from "vue-chartjs";
import { registerChartJSOnce } from "@/lib/chart-setup";
import { useHouseholdStore } from "@/stores/household";
import { loadAllSnapshots, periodLabel } from "@/lib/expense-history";
import { formatINRCompact } from "@/lib/formatters";

registerChartJSOnce();

const SAME_BASIS_FROM = "2027-01";

const household = useHouseholdStore();

// Depend on snapshotVersion so we re-read (non-reactive) localStorage whenever a
// snapshot is captured/enriched.
const points = computed(() => {
  void household.snapshotVersion;
  // Months before this one saved net worth without the home, so they are not comparable.
  return loadAllSnapshots().filter((s) => typeof s.netWorth === "number" && s.period >= SAME_BASIS_FROM);
});

const isEmpty = computed(() => points.value.length <= 1);

const chartData = computed(() => ({
  labels: points.value.map((s) => periodLabel(s.period)),
  datasets: [
    {
      label: "Net worth",
      data: points.value.map((s) => s.netWorth as number),
      borderColor: "#1550d8",
      backgroundColor: "rgba(21, 80, 216, 0.10)",
      fill: true,
      borderWidth: 2,
      pointRadius: 3,
      pointHoverRadius: 5,
      tension: 0.25,
    },
  ],
}));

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
      callbacks: {
        label: (ctx: { parsed: { y: number | null } }) => formatINRCompact(ctx.parsed.y ?? 0),
      },
    },
  },
  scales: {
    x: { grid: { display: false }, ticks: { font: { family: "Plus Jakarta Sans", size: 11 }, color: "#54628a", maxTicksLimit: 8 } },
    y: {
      grid: { color: "rgba(0,0,0,0.04)" },
      ticks: {
        font: { family: "Outfit", size: 11 },
        color: "#54628a",
        callback: (val: number | string) => formatINRCompact(Number(val)),
      },
    },
  },
}));
</script>

<template>
  <v-card v-if="!isEmpty" variant="outlined" class="pa-4 networth-card">
    <div class="d-flex align-center justify-space-between mb-3 flex-wrap ga-2">
      <div>
        <h3 class="networth-card__title">Net Worth over time</h3>
        <div class="networth-card__sub">All you own minus loans, captured monthly</div>
      </div>
      <v-chip size="x-small" variant="tonal" color="primary">{{ points.length }} pts</v-chip>
    </div>
    <div class="networth-card__chart-wrap" aria-label="Net worth over time line chart">
      <Line :data="chartData" :options="chartOptions" />
    </div>
  </v-card>
</template>

<style scoped>
.networth-card__title {
  font-family: var(--font-display);
  font-size: var(--type-md);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-tight);
  color: var(--text-primary);
  line-height: var(--leading-tight);
}

.networth-card__sub {
  font-size: var(--type-xs);
  color: var(--text-muted);
  margin-top: 2px;
}

.networth-card__chart-wrap {
  height: 280px;
  position: relative;
}
</style>
