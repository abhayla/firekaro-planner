<script setup lang="ts">
import { shortfallOf } from "@/lib/cashflow-steps";
import { isAnswerAge, isAnswerYears } from "@/lib/latest-stop-age";
import { ALL_YOU_OWN, USABLE } from "@/lib/useMoneyTotals";
import DateCondition from "@/components/shared/DateCondition.vue";
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact, formatPercent, formatYearsMonths } from "@/lib/formatters";
import PanelCard from "@/components/shared/PanelCard.vue";
import MemberLensBadge from "@/components/shared/MemberLensBadge.vue";
import WholeHouseholdBadge from "@/components/shared/WholeHouseholdBadge.vue";

const household = useHouseholdStore();
const ui = useUiStore();
const fire = useFireDerive();

// The tax and the progress that belong to the FIRE number printed with them.
const planTax = computed(
  () => fire.needAtAge(fire.householdPlanAge.value, null).withdrawalTaxAnnualReal,
);
const planPercent = computed(() => fire.householdPlanProgress.value.percent);

// #81 Phase 3: Reports follows the FIRE pattern — the HOUSEHOLD report stays primary + the default
// (byte-identical), and when an adult is selected a clearly-labelled member section is ADDED (their
// standalone individual FIRE + same-scope income/expenses/net worth from the resolver). The household
// FIRE number stays the decision-driving figure.
// The household's own, whoever is being viewed, as the rows beside it are.
const householdShortfall = computed(() =>
  shortfallOf(fire.householdAnnualIncome.value, fire.householdAnnualTax.value, fire.annualExpensesToday.value),
);
const fh = computed(() => fire.memberFinancials.value);
const selectedAdult = computed(
  () => fire.individualFireByMember.value.find((r) => r.memberId === ui.viewingMemberId) ?? null,
);

// Net worth is everything owned less everything owed, home and home loan both.
const totalAssets = computed(() => household.data.investments.reduce((s, i) => s + i.value, 0));

const today = computed(() => new Date().toLocaleDateString("en-IN", { dateStyle: "long" }));

function printReport() {
  window.print();
}
</script>

<template>
  <v-container fluid class="py-6 report-page">
    <div class="d-flex justify-space-between align-start mb-6 no-print-flex">
      <div>
        <div class="page-eyebrow">Financial Health · Report</div>
        <h1 class="page-title-xl font-display">Health Report</h1>
        <div class="text-caption text-medium-emphasis font-mono mt-1">{{ today }}</div>
      </div>
      <div class="d-flex align-center ga-2 no-print">
        <MemberLensBadge />
        <v-btn variant="outlined" prepend-icon="mdi-printer" @click="printReport">Print</v-btn>
      </div>
    </div>

    <PanelCard
      v-if="selectedAdult"
      :title="`${selectedAdult.name}'s personal slice`"
      icon="mdi-account-eye-outline"
      icon-color="primary"
      class="mb-4"
      data-testid="report-member-section"
    >
      <div class="report-row"><span>Personal FIRE number{{ isAnswerAge(selectedAdult.individualFireAge, fire.planToAge.value, selectedAdult.anchorAge) ? ` to stop at ${selectedAdult.individualFireAge}` : " (at today's prices)" }}</span><span class="text-currency">{{ formatINRCompact(fire.needAmount(isAnswerAge(selectedAdult.individualFireAge, fire.planToAge.value, selectedAdult.anchorAge) ? selectedAdult.individualFireAge : null, selectedAdult.memberId, selectedAdult.individualFireNumber)) }}</span></div>
      <div class="report-row"><span>Personal FIRE age</span><span class="font-mono">{{ isAnswerAge(selectedAdult.individualFireAge, fire.planToAge.value, selectedAdult.anchorAge) ? selectedAdult.individualFireAge : "not within horizon" }}</span></div>
      <div class="report-row"><span>Their income (incl. their split of shared)</span><span class="text-currency">{{ formatINRCompact(fh.annualIncome) }}</span></div>
      <div class="report-row"><span>Their expenses (own + their split of shared)</span><span class="text-currency">{{ formatINRCompact(fh.annualExpenses) }}</span></div>
      <div class="report-row"><span>Their net worth (own + Joint)</span><span class="text-currency">{{ formatINRCompact(fh.netWorth) }}</span></div>
      <v-alert type="info" variant="tonal" density="compact" class="mt-2">
        This is {{ selectedAdult.name }}'s own slice (excludes the children + half of shared). The
        <strong>household FIRE ({{ formatINRCompact(fire.householdNeed.value) }})</strong> below is the
        decision-driving number for when the family can stop.
      </v-alert>
    </PanelCard>

    <PanelCard title="Household" icon="mdi-account-group" icon-color="primary" class="mb-4">
      {{ household.data.name || "Your household" }} — {{ household.members.length }} members ({{ household.earners.length }} earners)
    </PanelCard>

    <PanelCard title="FIRE picture" icon="mdi-fire" icon-color="warning" class="mb-4">
      <WholeHouseholdBadge class="mb-2" />
      <DateCondition />
      <div class="report-row"><span>FIRE number to stop at {{ fire.householdPlanAge.value }} (today's rupees)</span><span class="text-currency">{{ formatINRCompact(fire.householdNeed.value) }}</span></div>
      <div v-if="planTax >= 1000" class="report-row" data-testid="report-withdrawal-tax"><span>Tax on withdrawals, per year, included above (today's rupees)</span><span class="text-currency">{{ formatINRCompact(planTax) }}</span></div>
      <div class="report-row"><span>Progress to the amount needed when you plan to stop{{ fire.householdPlanProgress.value.countsGoals ? ", plus goals paid on the way" : "" }}</span><span class="font-mono">{{ planPercent }}%</span></div>
      <div class="report-row"><span>Years to FIRE</span><span class="font-mono">{{ isAnswerYears(fire.yearsToRegular.value, fire.anchorAge.value, fire.planToAge.value, fire.olderAgeShift.value) ? formatYearsMonths(fire.yearsToRegular.value) : "Not reached at this pace" }}</span></div>
    </PanelCard>

    <PanelCard title="Income &amp; Expenses" icon="mdi-swap-vertical" icon-color="success" class="mb-4">
      <div class="report-row"><span>Annual income</span><span class="text-currency">{{ formatINRCompact(fire.householdAnnualIncome.value) }}</span></div>
      <div class="report-row"><span>Annual tax</span><span><span class="text-currency">{{ formatINRCompact(fire.householdAnnualTax.value) }}</span> <span class="font-mono text-medium-emphasis">({{ formatPercent(ui.viewingMemberId && fire.householdAnnualIncome.value > 0 ? (fire.householdAnnualTax.value / fire.householdAnnualIncome.value) * 100 : fire.fyTax.value.effectiveRate, 1) }})</span></span></div>
      <div class="report-row"><span>Annual expenses</span><span class="text-currency">{{ formatINRCompact(fire.annualExpensesToday.value) }}</span></div>
      <div class="report-row"><span>Savings rate</span><span class="font-mono">{{ Math.round(fire.savingsRate.value) }}%</span></div>
      <div v-if="householdShortfall > 0" class="report-row"><span>Spent beyond take-home each month</span><span class="font-mono text-error">{{ formatINRCompact(Math.round(householdShortfall / 12)) }}</span></div>
    </PanelCard>

    <PanelCard title="Household investments &amp; loans" icon="mdi-scale-balance" icon-color="info" class="mb-4">
      <div class="report-row"><span>{{ ALL_YOU_OWN }}</span><span class="text-currency">{{ formatINRCompact(totalAssets) }}</span></div>
      <div class="report-row"><span>{{ USABLE }}</span><span class="text-currency">{{ formatINRCompact(fire.fireWithdrawableCorpus.value) }}</span></div>
      <div class="report-row"><span>Total liabilities</span><span class="text-currency">{{ formatINRCompact(fire.totalLiabilitiesValue.value) }}</span></div>
      <div class="report-row"><span>Net worth</span><span class="text-currency text-primary font-weight-bold">{{ formatINRCompact(totalAssets - fire.totalLiabilitiesValue.value) }}</span></div>
    </PanelCard>

    <v-alert type="info" variant="tonal" density="compact" class="mt-4 no-print">
      Simplified one-page summary. No PDF export — use browser print (Ctrl+P / Cmd+P) for a paper copy.
    </v-alert>
  </v-container>
</template>

<style scoped>
.report-page {
  max-width: 960px;
}
.page-eyebrow {
  font-size: 0.72rem;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: rgba(var(--v-theme-on-surface), 0.45);
  font-weight: 700;
  margin-bottom: 6px;
}
.page-title-xl {
  font-size: 2.5rem;
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.05;
}
.report-row .text-currency {
  white-space: nowrap;
}
.report-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
  font-weight: var(--weight-medium);
}
</style>

<style>
@media print {
  .v-app-bar, .v-navigation-drawer, .demo-chip, .v-btn, .no-print, .no-print-flex .v-btn {
    display: none !important;
  }
}
</style>
