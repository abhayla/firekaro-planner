<script setup lang="ts">
import { formatValueDate, oldestValueNote } from "@/lib/value-date";
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { formatINRCompact } from "@/lib/formatters";
import type { LoanType } from "@/types/household";
import { typeLabel as investmentTypeLabel } from "@/lib/investment-traits";
import { ALL_YOU_OWN, npsLeftOut, USABLE, useMoneyTotals } from "@/lib/useMoneyTotals";
import NetWorthOverTime from "@/components/charts/NetWorthOverTime.vue";
import LeafPageHeader from "@/components/income-layout/LeafPageHeader.vue";
import MetricCard from "@/components/shared/MetricCard.vue";
import PanelCard from "@/components/shared/PanelCard.vue";
import EntityRow from "@/components/shared/EntityRow.vue";
import MemberLensBadge from "@/components/shared/MemberLensBadge.vue";

// #81 Phase 3: net worth is member-LENSED via the SAME-SCOPE resolver. It reads the split-scoped
// lists (member-owned at 100% + Joint at the household split %) so a member's net worth = THEIR
// share — coherent with their FIRE progress + every other member-scoped FH figure (one Joint
// convention everywhere). On the default "Whole household" view the split weight is 1, so the figure
// is byte-identical to before. Both sides (assets − liabilities) use the identical convention.
const fire = useFireDerive();
const fh = computed(() => fire.memberFinancials.value);
const money = useMoneyTotals();

const LOAN_LABEL: Record<LoanType, string> = {
  HomeLoan: "Home Loan",
  CommercialPropertyLoan: "Commercial Loan",
  PersonalLoan: "Personal Loan",
  CarLoan: "Car Loan",
  EducationLoan: "Education Loan",
  CreditCard: "Credit Card",
  Other: "Other",
};

// One row for each holding and loan, so a tap can open that very item. Two rows of the same name
// (each earner's "EPF") carry the owner's name.
const household = useHouseholdStore();
const assetRows = computed(() => {
  const rows = fh.value.scopedInvestments.map((i) => ({
    id: i.id,
    ownerId: i.ownerId,
    name: i.label || investmentTypeLabel(i.type),
    value: i.value,
    updated: i.valueUpdatedOn,
  }));
  return rows
    .map((r) => {
      const owner = household.data.members.find((m) => m.id === r.ownerId)?.name;
      const shared = rows.some((o) => o.id !== r.id && o.name === r.name);
      return { id: r.id, title: shared && owner ? `${r.name} · ${owner}` : r.name, value: r.value, updated: r.updated };
    })
    .sort((a, b) => b.value - a.value);
});
const loanRows = computed(() =>
  fh.value.scopedLiabilities
    .map((l) => ({ id: l.id, title: l.name || LOAN_LABEL[l.type], value: l.outstandingBalance }))
    .sort((a, b) => b.value - a.value),
);

const usableNote = computed(() => {
  const m = money.value;
  const out: string[] = [];
  if (m.home > 0) out.push(`home ${formatINRCompact(m.home)}`);
  if (m.npsLocked > 0) out.push(npsLeftOut(m.npsLocked, m.nps));
  const notes: string[] = [];
  // Each amount left out is on its own line.
  notes.push(...out.map((part) => `Without ${part}.`));
  if (m.isMemberView && m.holdsNps) notes.push("NPS lock not taken off.");
  if (m.keptProperty > 0) notes.push(`${formatINRCompact(m.keptProperty)} of property kept for its rent is not counted as money to spend.`);
  if (m.otherProperty > 0) notes.push(`Includes ${formatINRCompact(m.otherProperty)} of property you would have to sell.`);
  if (m.loans > 0) notes.push(`Your loans of ${formatINRCompact(m.loans)} are not taken off this.`);
  return notes.join("\n") || undefined;
});

const missingNote = computed(() => {
  const m = money.value;
  const base = "Cash and savings-account money counts once you add it under Holdings.";
  if (!m.isMemberView) return base;
  const child = m.dependantsOwn > 0 ? ` ${formatINRCompact(m.dependantsOwn)} in a child's name is only in the household view.` : "";
  return `${base} Joint items show this person's share.${child}`;
});

const oldestNote = computed(() => oldestValueNote(fh.value.scopedInvestments));

const editLink = (path: string, id: string) => ({ path, query: { edit: id, from: "net-worth" } });
</script>

<template>
  <v-container fluid class="py-6 networth-page">
    <LeafPageHeader
      eyebrow="Financial Health · Net Worth"
      title="Net Worth"
      description="All you own, minus loans."
    >
      <template #actions>
        <MemberLensBadge />
      </template>
    </LeafPageHeader>

    <v-row dense>
      <v-col cols="6" md="3">
        <MetricCard label="Net worth" :value="formatINRCompact(money.netWorth)" value-color="primary" min-height="0" data-testid="nw-net" />
      </v-col>
      <v-col cols="6" md="3">
        <MetricCard :label="ALL_YOU_OWN" :value="formatINRCompact(money.allYouOwn)" min-height="0" data-testid="nw-all" />
      </v-col>
      <v-col cols="6" md="3">
        <MetricCard label="Loans" :value="formatINRCompact(money.loans)" min-height="0" data-testid="nw-loans" />
      </v-col>
      <v-col cols="6" md="3">
        <MetricCard :label="USABLE" :value="formatINRCompact(money.usable)" :footnote="usableNote" min-height="0" data-testid="nw-usable" />
      </v-col>
    </v-row>
    <p class="text-caption text-medium-emphasis mt-2 mb-0" data-testid="nw-missing">{{ missingNote }}</p>
    <p class="text-caption text-medium-emphasis mb-0" data-testid="nw-oldest">{{ oldestNote }}</p>

    <!-- The 36-month trend is HOUSEHOLD-level (snapshots have no per-member history), so it is hidden
         under a member lens to avoid showing a household series beneath a member headline. -->
    <v-row v-if="!fh.isMemberView" dense class="mt-4">
      <v-col cols="12">
        <NetWorthOverTime :months="36" />
      </v-col>
    </v-row>

    <v-row dense class="mt-2">
      <v-col cols="12" md="6">
        <div class="section-eyebrow">{{ ALL_YOU_OWN }} · tap to edit</div>
        <PanelCard>
          <router-link
            v-for="row in assetRows"
            :key="row.id"
            class="networth-row"
            :to="editLink('/investments/holdings', row.id)"
          >
            <EntityRow :title="row.title" :value="formatINRCompact(row.value)" accent="success">
              <template #meta>{{ row.updated ? `Updated ${formatValueDate(row.updated)}` : "Date not recorded" }}</template>
              <template #trailing><v-icon icon="mdi-chevron-right" size="small" /></template>
            </EntityRow>
          </router-link>
          <router-link v-if="assetRows.length === 0" class="text-caption pa-2" to="/investments/holdings">
            Add what you own
          </router-link>
        </PanelCard>
      </v-col>
      <v-col cols="12" md="6">
        <div class="section-eyebrow">Loans</div>
        <PanelCard>
          <router-link
            v-for="row in loanRows"
            :key="row.id"
            class="networth-row"
            :to="editLink('/liabilities/loans', row.id)"
          >
            <EntityRow :title="row.title" :value="formatINRCompact(row.value)" accent="error">
              <template #trailing><v-icon icon="mdi-chevron-right" size="small" /></template>
            </EntityRow>
          </router-link>
          <div v-if="loanRows.length === 0" class="text-medium-emphasis text-caption pa-2">No loans.</div>
        </PanelCard>
      </v-col>
    </v-row>
  </v-container>
</template>

<style scoped>
.networth-page {
  max-width: 1280px;
}
.networth-page :deep(.metric-card__footnote) {
  white-space: pre-line;
}
.networth-row {
  display: block;
  color: inherit;
  text-decoration: none;
}
.networth-row + .networth-row {
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.networth-row :deep(.entity-row) {
  flex-wrap: nowrap;
}
</style>
