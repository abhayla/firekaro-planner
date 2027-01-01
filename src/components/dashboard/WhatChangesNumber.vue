<script setup lang="ts">
/** "What changes it": the FIRE number worked out again with one thing different. Household view only. */
import { computed } from "vue";
import { todayIsoLocal } from "@/lib/as-of-date";
import { formatINRCompact } from "@/lib/formatters";
import { whatChangesNumber } from "@/lib/what-changes-number";
import { useFireDerive } from "@/lib/useFireDerive";
import { useUiStore } from "@/stores/ui";

const fire = useFireDerive();
const ui = useUiStore();

const rows = computed(() =>
  whatChangesNumber({
    // The same plan the headline prices, switched-on moves included.
    snapshot: fire.activePlan.value.snapshot,
    assumptions: fire.activePlan.value.assumptions,
    extraContributionSegments: fire.activePlan.value.extraSegments,
    lens: { isFamilyView: false, viewingMemberId: null, currentFY: ui.currentFY, asOfDate: todayIsoLocal() },
    currentYear: new Date().getFullYear(),
    stopAge: fire.heroTargetAge.value,
  }),
);
</script>

<template>
  <div v-if="rows.length" class="mb-4" data-testid="what-changes-number">
    <p class="text-body-2 font-weight-bold mb-1">What changes it</p>
    <p v-for="row in rows" :key="row.label" class="text-body-2">
      {{ row.label }}: <b>{{ formatINRCompact(row.need) }}</b>
    </p>
  </div>
</template>
