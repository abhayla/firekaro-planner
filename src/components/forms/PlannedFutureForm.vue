<script setup lang="ts">
import { useRoute } from "vue-router";
import { foreignTodayAmount } from "@/lib/study-abroad";
import { computed, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact } from "@/lib/formatters";
import type { PlannedFutureLine, PlannedFutureKind, InflationBucket } from "@/types/household";
import { expenseOwnerLabel, EXPENSE_OWNER_HOUSEHOLD } from "@/lib/expense-attribution";
import { plannedGoalInflationBucket, plannedGoalRise } from "@/lib/derived-records";
import EmptyState from "@/components/shared/EmptyState.vue";
import PanelCard from "@/components/shared/PanelCard.vue";
import EntityRow from "@/components/shared/EntityRow.vue";
import ExpenseOwnerSelect from "@/components/expenses/ExpenseOwnerSelect.vue";
import { useInlineAddForm } from "@/composables/useInlineAddForm";

const household = useHouseholdStore();
// #69 — clears stale Vuetify validation errors on the touched add fields after a successful
// add resets the draft (see useInlineAddForm.ts for the mechanism).
const { addForm, resetAfterAdd } = useInlineAddForm();
const assumptions = useAssumptionsStore();
// #81 Phase 1 — the displayed list is the KERNEL's member-lensed planned set (single source
// of the lens; household total unchanged). Selected adult → own + shared Household; else all.
const fire = useFireDerive();
const showOwnerChip = computed(() => household.data.members.length > 1);
const visiblePlanned = computed(() => fire.lensedPlannedExpenses.value);
const ownerLabelFor = (p: PlannedFutureLine): string =>
  expenseOwnerLabel(p.ownerId, household.data.members);

// v5 P4 (A6.5/A10.3) — goal kind → inflation-bucket routing (mirrors
// RecurringExpenseForm). Selecting a non-general kind auto-routes the bucket so
// the goal inflates at the correct rate; user can still override.
// ADR-0006 Phase 1d: `defaultBucket` reads `plannedGoalInflationBucket`, the same map the kernel
// and the store's legacy backfill use — this table used to be a fourth hand-written copy of it.
const PLANNED_KIND_OPTIONS: { value: PlannedFutureKind; label: string; defaultBucket: InflationBucket }[] = (
  [
    { value: "general", label: "General" },
    { value: "education", label: "Education" },
    { value: "marriage", label: "Marriage" },
    { value: "medical", label: "Medical" },
  ] as const
).map((o) => ({ ...o, defaultBucket: plannedGoalInflationBucket(o.value) }));

const plannedDraft = ref<{
  label: string;
  todayAmount: number | null;
  targetYear: number;
  isMultiYear: boolean;
  durationYears: number;
  kind: PlannedFutureKind;
  inflationBucket: InflationBucket;
  ownerId: string;
}>({
  label: "",
  todayAmount: null,
  targetYear: new Date().getFullYear() + 5,
  isMultiYear: false,
  durationYears: 4,
  kind: "general",
  inflationBucket: "general",
  ownerId: EXPENSE_OWNER_HOUSEHOLD,
});

// "Child's education" elsewhere in the app arrives ready to type the amount.
if (useRoute()?.query.add === "education") {
  Object.assign(plannedDraft.value, {
    kind: "education",
    inflationBucket: PLANNED_KIND_OPTIONS.find((k) => k.value === "education")!.defaultBucket,
    label: "Child's higher education",
    // A degree runs for years; one year's fee must not pass for the whole.
    isMultiYear: true,
    durationYears: 4,
  });
}

watch(
  () => plannedDraft.value.kind,
  (kind) => {
    const opt = PLANNED_KIND_OPTIONS.find((k) => k.value === kind);
    if (opt) plannedDraft.value.inflationBucket = opt.defaultBucket;
  },
);

function inflatedAt(amount: number, year: number, rise: number): number {
  const yrs = Math.max(0, year - new Date().getFullYear());
  return Math.round(amount * Math.pow(1 + rise, yrs));
}

// Q5 (v3) — reactive validation.
const labelRules = [(v: string) => (!!v && v.trim().length > 0) || "Label is required"];
const positiveAmountRules = [(v: number | null) => (v !== null && v > 0) || "Amount must be positive"];
const yearRules = [(v: number | null) => (v !== null && v >= new Date().getFullYear()) || "Year must be current or future"];
const isAddValid = computed(() =>
  !!plannedDraft.value.label?.trim() &&
  plannedDraft.value.todayAmount !== null && plannedDraft.value.todayAmount > 0 &&
  plannedDraft.value.targetYear >= new Date().getFullYear(),
);
const isEditValid = computed(() =>
  !!editing.value && !!editing.value.label?.trim() && editing.value.todayAmount > 0 && editing.value.targetYear >= new Date().getFullYear(),
);

function addPlanned() {
  if (!isAddValid.value) return;
  household.addPlannedFuture({
    label: plannedDraft.value.label,
    todayAmount: Number(plannedDraft.value.todayAmount),
    targetYear: Number(plannedDraft.value.targetYear),
    isMultiYear: plannedDraft.value.isMultiYear,
    durationYears: plannedDraft.value.isMultiYear ? plannedDraft.value.durationYears : undefined,
    kind: plannedDraft.value.kind,
    inflationBucket: plannedDraft.value.inflationBucket,
    ownerId: plannedDraft.value.ownerId,
  });
  plannedDraft.value = {
    label: "",
    todayAmount: null,
    targetYear: new Date().getFullYear() + 5,
    isMultiYear: false,
    durationYears: 4,
    kind: "general",
    inflationBucket: "general",
    ownerId: EXPENSE_OWNER_HOUSEHOLD,
  };
  resetAfterAdd();
}

function removeGoal(goal: PlannedFutureLine) {
  if (window.confirm(`Delete "${goal.label}"? This cannot be undone.`)) household.removePlannedFuture(goal.id);
}

// Q4 (v3) — pencil-edit dialog pattern.
const editing = ref<PlannedFutureLine | null>(null);
const showEdit = computed({
  get: () => !!editing.value,
  set: (v) => { if (!v) editing.value = null; },
});
function startEdit(row: PlannedFutureLine) {
  editing.value = { ...row, kind: row.kind ?? "general", ownerId: row.ownerId ?? EXPENSE_OWNER_HOUSEHOLD };
}
function amountChanged(row: PlannedFutureLine): boolean {
  const before = household.data.expenses.plannedFuture.find((p) => p.id === row.id);
  return Number(row.todayAmount) !== before?.todayAmount;
}
/** The row as Save stores it, so the preview and the stored figure cannot differ. */
function asSaved(row: PlannedFutureLine): PlannedFutureLine {
  // A typed-over rupee amount drops the abroad details.
  if (!row.foreign || amountChanged(row)) return { ...row, foreign: undefined };
  if (!row.isMultiYear || !row.durationYears) return { ...row };
  // Changing the number of years re-prices a course abroad.
  const years = Math.min(10, Math.max(1, Math.round(row.durationYears)));
  if (years === row.foreign.years) return { ...row };
  const foreign = { ...row.foreign, years };
  return { ...row, foreign, todayAmount: foreignTodayAmount(foreign, new Date().getFullYear()) };
}
function saveEdit() {
  if (!editing.value) return;
  const kind = editing.value.kind ?? "general";
  // Auto-route the bucket from the kind on save (mirrors the add-form watcher).
  const bucket = PLANNED_KIND_OPTIONS.find((k) => k.value === kind)?.defaultBucket ?? "general";
  const { foreign, todayAmount } = asSaved(editing.value);
  editing.value.todayAmount = todayAmount;
  household.updatePlannedFuture(editing.value.id, {
    label: editing.value.label,
    todayAmount: Number(editing.value.todayAmount),
    targetYear: Number(editing.value.targetYear),
    isMultiYear: editing.value.isMultiYear,
    durationYears: editing.value.isMultiYear ? editing.value.durationYears : undefined,
    kind,
    inflationBucket: bucket,
    ownerId: editing.value.ownerId ?? EXPENSE_OWNER_HOUSEHOLD,
    // A rupee figure typed here replaces the foreign-currency pricing.
    foreign,
  });
  editing.value = null;
}
</script>

<template>
  <div>
    <PanelCard title="Add a planned expense" icon="mdi-calendar-plus" icon-color="primary" class="mb-4">
      <v-form ref="addForm">
      <v-row dense align="center">
        <v-col cols="12" md="3">
          <v-text-field v-model="plannedDraft.label" label="Label *" density="compact" :rules="labelRules" />
        </v-col>
        <v-col cols="6" md="2">
          <v-select
            v-model="plannedDraft.kind"
            :items="PLANNED_KIND_OPTIONS"
            item-title="label"
            item-value="value"
            label="Kind"
            density="compact"
            data-testid="planned-kind-select"
            hint="Every planned purchase — including General — counts toward your FIRE number."
            persistent-hint
          />
        </v-col>
        <v-col cols="6" md="2">
          <v-text-field v-model.number="plannedDraft.todayAmount" type="number" :label="plannedDraft.isMultiYear ? 'Total, today\'s ₹ *' : 'Today\'s ₹ *'" prefix="₹" density="compact" :rules="positiveAmountRules" />
        </v-col>
        <v-col cols="6" md="2">
          <v-text-field v-model.number="plannedDraft.targetYear" type="number" label="Target year *" density="compact" :rules="yearRules" />
        </v-col>
        <v-col cols="6" md="2">
          <v-checkbox v-model="plannedDraft.isMultiYear" label="Multi-year" density="compact" hide-details />
        </v-col>
        <v-col cols="6" md="2" v-if="plannedDraft.isMultiYear">
          <v-text-field v-model.number="plannedDraft.durationYears" type="number" label="Years" density="compact" />
        </v-col>
        <!-- Last on a phone, so nobody adds before choosing who it is for. -->
        <v-col cols="12" md="1" order="2" order-md="0" class="text-right">
          <v-btn size="small" variant="flat" color="primary" :disabled="!isAddValid" @click="addPlanned">
            <v-icon icon="mdi-plus" />
          </v-btn>
        </v-col>
        <!-- #81 Phase 1 — member attribution owner picker (hidden when solo). -->
        <v-col cols="12" md="4">
          <ExpenseOwnerSelect v-model="plannedDraft.ownerId" />
        </v-col>
      </v-row>
      <div v-if="plannedDraft.isMultiYear" class="text-caption text-medium-emphasis mt-1">
        Enter the total for all the years. It is counted once. For something you pay every year, add it under Recurring.
      </div>
      <div
        v-if="plannedDraft.todayAmount && plannedDraft.targetYear"
        class="text-caption text-medium-emphasis mt-1"
      >
        {{ formatINRCompact(plannedDraft.todayAmount) }} today →
        ~{{ formatINRCompact(inflatedAt(plannedDraft.todayAmount, plannedDraft.targetYear, plannedGoalRise(plannedDraft, assumptions.values))) }}
        in {{ plannedDraft.targetYear }} at {{ Math.round(plannedGoalRise(plannedDraft, assumptions.values) * 1000) / 10 }}% a year.
      </div>
      </v-form>
    </PanelCard>

    <template v-if="visiblePlanned.length">
      <div class="section-eyebrow">Your planned expenses</div>
      <PanelCard>
        <EntityRow
          v-for="p in visiblePlanned"
          :key="p.id"
          :title="p.label"
          :value="formatINRCompact(p.todayAmount)"
          accent="primary"
        >
          <template #leading>
            <v-icon icon="mdi-calendar-star-outline" color="primary" />
          </template>
          <template #meta>
            <v-chip
              v-if="showOwnerChip"
              size="x-small"
              variant="tonal"
              color="primary"
              class="mr-1"
              data-testid="planned-owner-chip"
            >
              {{ ownerLabelFor(p) }}
            </v-chip>
            {{ p.isMultiYear ? `Total for ${p.durationYears} yrs from ${p.targetYear}` : `One-time in ${p.targetYear}` }}
            · inflates to ~{{ formatINRCompact(inflatedAt(p.todayAmount, p.targetYear, plannedGoalRise(p, assumptions.values))) }}
          </template>
          <template #trailing>
            <v-btn icon size="x-small" variant="text" aria-label="Edit" @click="startEdit(p)">
              <v-icon icon="mdi-pencil" />
            </v-btn>
            <v-btn icon size="x-small" variant="text" aria-label="Delete" @click="removeGoal(p)">
              <v-icon icon="mdi-delete" />
            </v-btn>
          </template>
        </EntityRow>
      </PanelCard>
    </template>
    <EmptyState
      v-else
      icon="mdi-calendar-arrow-right"
      title="No planned future expenses yet"
      copy="Capture upcoming one-offs (a wedding, college, a sabbatical year) in today's rupees — we inflate to the target year and roll them into your FIRE plan."
    />

    <v-dialog v-model="showEdit" max-width="640" persistent>
      <v-card v-if="editing">
        <v-card-title>Edit planned expense</v-card-title>
        <v-divider />
        <v-card-text style="max-height: 70vh; overflow-y: auto">
          <v-row dense>
            <v-col cols="12" md="6">
              <v-text-field v-model="editing.label" label="Label *" density="comfortable" :rules="labelRules" />
            </v-col>
            <v-col cols="6" md="3">
              <v-select v-model="editing.kind" :items="PLANNED_KIND_OPTIONS" item-title="label" item-value="value" label="Kind" density="comfortable" />
            </v-col>
            <v-col cols="6" md="3">
              <v-text-field v-model.number="editing.todayAmount" type="number" :label="editing.isMultiYear ? 'Total, today\'s ₹ *' : 'Today\'s ₹ *'" prefix="₹" density="comfortable" :rules="positiveAmountRules" />
            </v-col>
            <v-col cols="6" md="3">
              <v-text-field v-model.number="editing.targetYear" type="number" label="Target year *" density="comfortable" :rules="yearRules" />
            </v-col>
            <v-col cols="6" md="3">
              <v-checkbox v-model="editing.isMultiYear" label="Multi-year" density="comfortable" hide-details />
            </v-col>
            <v-col cols="6" md="3" v-if="editing.isMultiYear">
              <v-text-field v-model.number="editing.durationYears" type="number" label="Years" density="comfortable" />
            </v-col>
            <v-col cols="12" md="6">
              <ExpenseOwnerSelect v-model="editing.ownerId" density="comfortable" />
            </v-col>
          </v-row>
          <div
            v-if="editing.todayAmount && editing.targetYear"
            class="text-caption text-medium-emphasis mt-1"
          >
            {{ formatINRCompact(asSaved(editing).todayAmount) }} today →
            ~{{ formatINRCompact(inflatedAt(asSaved(editing).todayAmount, editing.targetYear, plannedGoalRise(asSaved(editing), assumptions.values))) }}
            in {{ editing.targetYear }} at {{ +(plannedGoalRise(asSaved(editing), assumptions.values) * 100).toFixed(1) }}%
            {{ asSaved(editing).foreign ? "a year (fees and the rupee's fall)" : "inflation" }}.
          </div>
        </v-card-text>
        <v-divider />
        <v-card-actions>
          <v-spacer />
          <v-btn variant="outlined" @click="editing = null">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!isEditValid" @click="saveEdit">
            <v-icon icon="mdi-content-save" class="mr-1" />
            Save changes
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>
