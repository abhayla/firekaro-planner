<script setup lang="ts">
/** "If you withdraw less or more": inside the workings under the FIRE number, hidden in member view. */
import { computed } from "vue";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";
import { rateTable } from "@/lib/rate-table";
import { useFireDerive } from "@/lib/useFireDerive";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";

const fire = useFireDerive();
const assumptions = useAssumptionsStore();
const ui = useUiStore();

const stopAge = computed(() => fire.heroTargetAge.value);
const table = computed(() =>
  rateTable({
    // The same plan the headline prices, switched-on moves included.
    snapshot: fire.activePlan.value.snapshot,
    assumptions: fire.activePlan.value.assumptions,
    extraContributionSegments: fire.activePlan.value.extraSegments,
    lens: { isFamilyView: false, viewingMemberId: null, currentFY: ui.currentFY, asOfDate: todayIsoLocal() },
    currentYear: new Date().getFullYear(),
    stopAge: stopAge.value,
  }),
);
const percent = (rate: number) => `${(rate * 100).toFixed(2).replace(/\.00$/, "")}%`;
const set = computed(() => assumptions.values.swrOverride ?? 0);
const own = computed(() => set.value > 0);
const lastsText = (age: number | null | undefined) =>
  age === undefined ? "cannot say" : age === null ? `${table.value.planToAge} or more` : `age ${age}`;
</script>

<template>
  <div class="rate-table mt-4" data-testid="rate-table">
    <p class="text-body-2 font-weight-bold mb-1">If you withdraw less or more</p>
    <table class="rate-table__grid text-body-2">
      <thead>
        <tr>
          <th scope="col">Withdraw in first year</th>
          <th scope="col">Money needed to stop at {{ stopAge }} (today's rupees)</th>
          <th scope="col">Lasts to, steady markets</th>
          <th scope="col">After a bad start</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in table.rows" :key="row.rate" :class="{ 'font-weight-bold': row.used }">
          <th scope="row">
            {{ percent(row.rate) }}
            <span v-if="row.used" class="d-block text-caption">{{ own ? "your rate" : "used above" }}</span>
          </th>
          <td>{{ formatINRCompact(row.need) }}</td>
          <td>{{ lastsText(row.lasts ? row.lasts.steady : undefined) }}</td>
          <td>{{ lastsText(row.lasts ? row.lasts.badStart : undefined) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="text-caption text-medium-emphasis mt-2">
      3% means taking ₹3 of every ₹100 in the first year, then raising it with prices. A lower rate needs
      more money. Lasts-to assumes you stop with exactly that row's amount, held in your present mix.
      <template v-if="own && table.rate > set + 0.00005">
        You set {{ percent(set) }}. With {{ table.planToAge - stopAge }} years left, we use {{ percent(table.rate) }}.
      </template>
      <template v-else-if="own">You set {{ percent(table.rate) }}.</template>
      <template v-else>
        We use {{ percent(table.rate) }} because your money has to last {{ table.planToAge - stopAge }} years.
      </template>
    </p>
  </div>
</template>

<style scoped>
.rate-table__grid {
  width: 100%;
  border-collapse: collapse;
}
.rate-table__grid th,
.rate-table__grid td {
  text-align: left;
  vertical-align: top;
  padding: 4px 6px 4px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.rate-table__grid thead th {
  font-weight: 600;
  font-size: 0.75rem;
}
</style>
