<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { useAssumptionsStore } from "@/stores/assumptions";
import { formatINRCompact, formatPercent } from "@/lib/formatters";
import { ageAsOf, todayIsoLocal } from "@/lib/as-of-date";
import InfoTip from "@/components/shared/InfoTip.vue";
import {
  basicAnnualFromPercent,
  defaultEmployerNpsPercent,
  employerNpsAnnualFromPercents,
  salaryEditPercents,
} from "@/lib/salary-percent";
import { previewEarnerTakeHome } from "@/lib/tax-deductions";
import { partnerPayCarve, QUICK_UNACCOUNTED_ID } from "@/lib/quick-number";
import { EPS_PREVIOUS_WAGE_CEILING, EPS_WAGE_CEILING, epsStatus } from "@/lib/eps-pension";
import { resolveBasicAnnual } from "@/lib/salary-cash";
import type { Member } from "@/types/household";

const props = defineProps<{ earner: Member }>();

const household = useHouseholdStore();
const ui = useUiStore();
const assumptions = useAssumptionsStore();

// gh-issue #222: was a bare `computeTax`/`recommendRegime` call with a hardcoded
// `oldDed = 175000` old-regime deduction — every earner whose REAL 80C/80D/§24/80CCD(1B)
// deductions differ from ₹1.75L got a wrong regime pick and take-home here, disagreeing
// with the tax-planning page's per-earner card for the same person on the same data. Now
// routes through `previewEarnerTakeHome` (`tax-deductions.ts`), the SAME derivation
// `computeEarnerTaxCard` gives the tax-planning page — one derivation, not two.
function deriveTakeHomeFor(
  ctc: number,
  employerNps: number,
  employerNpsBasic: number,
  employerSector: "private" | "government" = "private",
  hasEpf = true,
) {
  if (!ctc) return null;
  const card = previewEarnerTakeHome(
    household.data,
    props.earner,
    ui.currentFY,
    {
      annualCTC: ctc,
      employerNpsAnnual: employerNps,
      basicAnnual: employerNpsBasic,
      employerSector,
      hasEpf,
    },
    assumptions.values.householdSplitPercent ?? 50,
  );
  if (!card) return null;
  return {
    annual: card.takeHome,
    monthly: Math.round(card.takeHome / 12),
    regime: card.rec,
    effectiveRate: card.effRate,
  };
}

function projectedCTC(ctc: number, hike: number, years = 20): number {
  if (!ctc) return 0;
  return Math.round(ctc * Math.pow(1 + hike / 100, years));
}

const ctc = computed(() => props.earner.salary?.annualCTC ?? 0);
const hike = computed(() => props.earner.salary?.hikePercent ?? 8);
const employerNps = computed(() => props.earner.salary?.employerNpsAnnual ?? 0);
const basicAnnual = computed(() => props.earner.salary?.basicAnnual ?? 0);
const employerSector = computed(() => props.earner.salary?.employerSector ?? "private");
// #223 — absent ⇒ true (most salaried members of the persona are EPF-covered).
const hasEpf = computed(() => props.earner.salary?.hasEpf ?? true);
const takeHome = computed(() =>
  deriveTakeHomeFor(ctc.value, employerNps.value, basicAnnual.value, employerSector.value, hasEpf.value),
);

// Q4 (v3) + ISSUES-v2 #1: salary fields are no longer inline-editable. Pencil opens
// a focused dialog. Read-only summary card outside.
// Basic + employer NPS are edited as PERCENTAGES (basic as % of CTC, NPS as % of basic).
// Law-grounded defaults prefill for a BRAND-NEW entry only; an existing record derives its
// percentages from the stored ₹ amounts (absent → 0%, never resurrected to a default) —
// salary-percent.ts owns the defaults + conversion and documents the why.
const editing = ref<{ annualCTC: number; hikePercent: number; vpfTopUpPercent: number | null; basicPercent: number; employerNpsPercent: number; employerSector: "private" | "government"; hasEpf: boolean; epsMembership: NonNullable<Member["salary"]>["epsMembership"] | "unsure" } | null>(null);
const showEdit = computed({
  get: () => !!editing.value,
  set: (v) => { if (!v) editing.value = null; },
});
function startEdit() {
  const pct = salaryEditPercents(props.earner.salary);
  payInside.value = null;
  editing.value = {
    annualCTC: ctc.value,
    hikePercent: hike.value,
    vpfTopUpPercent: props.earner.salary?.vpfTopUpPercent ?? null,
    basicPercent: pct.basicPercent,
    employerNpsPercent: pct.employerNpsPercent,
    employerSector: props.earner.salary?.employerSector ?? "private",
    hasEpf: props.earner.salary?.hasEpf ?? true,
    epsMembership: props.earner.salary?.epsMembership ?? "unsure",
  };
}

// Flipping the sector swaps the NPS default ONLY while the field still holds the previous
// sector's untouched default (government 14 ⇄ private 0) — a user-typed value is never overwritten.
watch(
  () => editing.value?.employerSector,
  (sector, prev) => {
    if (!editing.value || sector == null || prev == null || sector === prev) return;
    if (Number(editing.value.employerNpsPercent) === defaultEmployerNpsPercent(prev)) {
      editing.value.employerNpsPercent = defaultEmployerNpsPercent(sector);
    }
  },
);

// Live ₹ equivalents shown under the % fields so the saved amounts stay transparent.
const editingBasicAnnual = computed(() =>
  editing.value ? basicAnnualFromPercent(Number(editing.value.annualCTC) || 0, Number(editing.value.basicPercent) || 0) : 0,
);
const editingNpsAnnual = computed(() =>
  editing.value
    ? employerNpsAnnualFromPercents(
        Number(editing.value.annualCTC) || 0,
        Number(editing.value.basicPercent) || 0,
        Number(editing.value.employerNpsPercent) || 0,
      )
    : 0,
);

// Pay at or below the old ceiling settles EPS membership, so the question is hidden.
const editingBasicMonthly = computed(
  () =>
    resolveBasicAnnual({
      annualCTC: Number(editing.value?.annualCTC) || 0,
      basicAnnual: editingBasicAnnual.value,
    }) / 12,
);
const askEpsMembership = computed(
  () => !!editing.value?.hasEpf && editingBasicMonthly.value > EPS_PREVIOUS_WAGE_CEILING,
);
const epsUnanswered = computed(() => epsStatus(props.earner) === "unknown");

// Q5 (v3) — reactive validation for salary edit dialog.
const positiveCTCRules = [(v: number) => (v > 0) || "CTC must be > 0"];
const hikeRules = [(v: number) => (v >= 0 && v <= 25) || "0-25%"];
const vpfRules = [(v: number | null) => v === null || (v >= 0 && v <= 50) || "0-50%"];
// A cleared <input type=number> yields "" — reject it explicitly (""  >= 0 coerces true).
const isValidPct = (v: unknown): boolean => {
  if (v === "" || v === null || v === undefined) return false;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100;
};
const employerNpsRules = [(v: unknown) => isValidPct(v) || "0-100%"];
const basicRules = [
  (v: unknown) => isValidPct(v) || "0-100%",
  // NPS is a % OF BASIC — without a basic % a non-zero NPS would silently save as ₹0.
  (v: unknown) =>
    !(Number(editing.value?.employerNpsPercent) > 0) ||
    Number(v) > 0 ||
    "Required when employer NPS % is set",
];
const isEditValid = computed(() =>
  !!editing.value && Number(editing.value.annualCTC) > 0 &&
  Number(editing.value.hikePercent) >= 0 && Number(editing.value.hikePercent) <= 25 &&
  (editing.value.vpfTopUpPercent === null ||
    (Number(editing.value.vpfTopUpPercent) >= 0 && Number(editing.value.vpfTopUpPercent) <= 50)) &&
  isValidPct(editing.value.employerNpsPercent) &&
  isValidPct(editing.value.basicPercent) &&
  !(Number(editing.value.employerNpsPercent) > 0 && !(Number(editing.value.basicPercent) > 0)),
);
// The quick calculator may have booked both partners' pay under the first. Only the user knows.
const payInside = ref<boolean | null>(null);
const carve = computed(() =>
  editing.value
    ? partnerPayCarve(
        household.data,
        props.earner.id,
        {
          annualCTC: Number(editing.value.annualCTC) || 0,
          hikePercent: Number(editing.value.hikePercent) || 0,
          vpfTopUpPercent:
            editing.value.vpfTopUpPercent === null ? undefined : Number(editing.value.vpfTopUpPercent),
          basicAnnual: editingBasicAnnual.value > 0 ? editingBasicAnnual.value : undefined,
          employerNpsAnnual: editingNpsAnnual.value > 0 ? editingNpsAnnual.value : undefined,
          employerSector: editing.value.employerSector,
          hasEpf: editing.value.hasEpf,
        },
      )
    : null,
);

function saveEdit() {
  if (!editing.value) return;
  // Read before the partner's pay is saved: after it, there is nothing left to tell apart.
  const split = payInside.value === true ? carve.value : null;
  household.updateMember(props.earner.id, {
    salary: {
      annualCTC: Number(editing.value.annualCTC) || 0,
      hikePercent: Number(editing.value.hikePercent) || 0,
      vpfTopUpPercent:
        editing.value.vpfTopUpPercent === null ? undefined : Number(editing.value.vpfTopUpPercent),
      // Persist the ₹ amounts the tax engine consumes, computed from the edited %s.
      // 0 persists as ABSENT: gratuity/EPS treat a recorded basic (even 0) as ground truth
      // and would zero out / drop their "estimated" disclosures on a stored 0.
      basicAnnual: editingBasicAnnual.value > 0 ? editingBasicAnnual.value : undefined,
      employerNpsAnnual: editingNpsAnnual.value > 0 ? editingNpsAnnual.value : undefined,
      employerSector: editing.value.employerSector,
      hasEpf: editing.value.hasEpf,
      epsMembership:
        editing.value.epsMembership === "unsure" ? undefined : editing.value.epsMembership,
    },
  });
  if (split) {
    household.updateMember(split.selfId, { salary: split.toSalary });
    for (const line of split.lines) {
      household.updateInvestment(line.id, { monthlyContribution: line.monthlyContribution });
    }
    if (split.leftover?.id) {
      household.updateRecurring(split.leftover.id, { amount: split.leftover.amount });
    } else if (split.leftover) {
      // Under the calculator's own id, so that it stays that line and is not read as a bill.
      household.data.expenses.recurring.push({
        id: QUICK_UNACCOUNTED_ID,
        label: "Unaccounted spending (from your take-home)",
        amount: split.leftover.amount,
        frequency: "M",
        source: "manual",
        kind: "general",
        inflationBucket: "general",
        ownerId: "Household",
      });
    }
    if (split.notInvestedMonthly !== null) {
      household.data.expenses.notInvestedMonthly = split.notInvestedMonthly || undefined;
    }
  }
  editing.value = null;
}
</script>

<template>
  <v-card variant="outlined" class="pa-3 mb-2">
    <v-row v-if="epsUnanswered" dense>
      <v-col cols="12">
        <v-alert type="info" variant="tonal" density="compact" data-testid="eps-unanswered">
          Your plan counts no EPS pension for {{ earner.name }} yet.
          <v-btn variant="text" size="small" @click="startEdit">Answer one question</v-btn>
        </v-alert>
      </v-col>
    </v-row>
    <v-row dense align="center">
      <v-col cols="12" md="3">
        <div class="text-subtitle-2">{{ earner.name }}</div>
        <div class="text-caption text-medium-emphasis">Age {{ ageAsOf(earner.dateOfBirth, todayIsoLocal()) }}</div>
      </v-col>
      <v-col cols="6" md="3">
        <div class="text-caption text-medium-emphasis">
          <InfoTip term="ctc">Annual CTC</InfoTip>
        </div>
        <div class="text-h6 font-weight-bold">{{ ctc > 0 ? formatINRCompact(ctc) : "—" }}</div>
      </v-col>
      <v-col cols="6" md="2">
        <div class="text-caption text-medium-emphasis">
          <InfoTip term="hike-percent">Annual hike</InfoTip>
        </div>
        <div class="text-h6 font-weight-bold">{{ hike }}%</div>
      </v-col>
      <v-col cols="12" md="3">
        <div class="text-caption text-medium-emphasis">
          At {{ hike }}%/yr, CTC grows to <strong>{{ formatINRCompact(projectedCTC(ctc, hike, 20)) }}</strong>
          in 20 years.
        </div>
      </v-col>
      <v-col cols="12" md="1" class="text-right">
        <v-btn icon variant="text" size="small" aria-label="Edit salary" @click="startEdit">
          <v-icon icon="mdi-pencil" />
        </v-btn>
      </v-col>
    </v-row>
    <div
      v-if="takeHome"
      class="take-home-strip d-flex flex-wrap align-center ga-3 px-2 py-2 mt-2"
    >
      <v-icon icon="mdi-cash-check" size="small" color="success" />
      <span class="text-caption">
        Estimated take-home (after tax, PF{{ employerNps > 0 ? ", employer NPS" : "" }} and professional tax,
        {{ takeHome.regime === "OLD" ? "Old" : "New" }} regime):
        <strong>{{ formatINRCompact(takeHome.monthly) }}/mo</strong>
        (~{{ formatINRCompact(takeHome.annual) }}/yr,
        eff. {{ formatPercent(takeHome.effectiveRate, 1) }})
      </span>
    </div>

    <v-dialog v-model="showEdit" max-width="640" persistent>
      <v-card v-if="editing">
        <v-card-title>Edit salary — {{ earner.name }}</v-card-title>
        <v-divider />
        <v-card-text style="max-height: 70vh; overflow-y: auto">
          <p class="text-caption text-medium-emphasis mb-3">
            CTC and hike % drive the multi-year FIRE projection. VPF top-up (optional) flows
            into the EPF investment line.
          </p>
          <v-row dense>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="editing.annualCTC"
                type="number"
                label="Annual CTC *"
                prefix="₹"
                density="comfortable"
                hint="From your offer letter, including your employer's PF share"
                persistent-hint
                :rules="positiveCTCRules"
              />
            </v-col>
            <v-col cols="6" md="3">
              <v-text-field
                v-model.number="editing.hikePercent"
                type="number"
                label="Annual hike % *"
                suffix="%"
                density="comfortable"
                min="0"
                max="25"
                step="0.5"
                :rules="hikeRules"
                hint="Used for your expected FIRE age; the headline uses a conservative default."
                persistent-hint
                data-testid="hike-percent-hint"
              />
            </v-col>
            <v-col cols="6" md="3">
              <v-text-field
                v-model.number="editing.vpfTopUpPercent"
                type="number"
                label="VPF top-up %"
                suffix="%"
                density="comfortable"
                min="0"
                max="50"
                step="0.5"
                placeholder="0"
                :rules="vpfRules"
              />
            </v-col>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="editing.basicPercent"
                type="number"
                label="Basic salary (Basic + DA) — % of CTC"
                suffix="%"
                density="comfortable"
                min="0"
                max="100"
                step="0.5"
                :hint="`≈ ${formatINRCompact(editingBasicAnnual)}/yr — caps the 80CCD(2) employer-NPS deduction. The Code on Wages (in force Nov 2025) floors Basic+DA at ~50% of pay.`"
                persistent-hint
                :rules="basicRules"
                data-testid="basic-percent-field"
              />
            </v-col>
            <v-col cols="12" md="6">
              <v-text-field
                v-model.number="editing.employerNpsPercent"
                type="number"
                label="Employer NPS — % of basic (80CCD(2))"
                suffix="%"
                density="comfortable"
                min="0"
                max="100"
                step="0.5"
                :hint="`≈ ${formatINRCompact(editingNpsAnnual)}/yr — enter your employer's NPS % if they contribute (your CTC above should include it): deductible up to 14% of basic (new regime; govt also old) / 10% (old regime, private). Leave 0 if they don't.`"
                persistent-hint
                :rules="employerNpsRules"
                data-testid="employer-nps-percent-field"
              />
            </v-col>
            <v-col cols="12" md="6">
              <v-select
                v-model="editing.employerSector"
                :items="[
                  { title: 'Private / other', value: 'private' },
                  { title: 'Government', value: 'government' },
                ]"
                label="Employer sector"
                density="comfortable"
                hint="Government employees get the 14% 80CCD(2) ceiling under the OLD regime too (private = 10% old / 14% new)."
                persistent-hint
                data-testid="employer-sector-select"
              />
            </v-col>
            <v-col cols="12" md="6" class="d-flex align-center justify-space-between">
              <span class="text-body-2">My salary has EPF (PF deducted)</span>
              <v-btn-toggle
                v-model="editing.hasEpf"
                mandatory
                density="compact"
                color="primary"
                data-testid="salary-has-epf"
              >
                <v-btn :value="true" data-testid="salary-has-epf-yes">Yes</v-btn>
                <v-btn :value="false" data-testid="salary-has-epf-no">No</v-btn>
              </v-btn-toggle>
            </v-col>
            <v-col v-if="askEpsMembership" cols="12">
              <div class="text-body-2 mb-1">
                What does the pension (EPS) column in your EPF passbook show?
              </div>
              <v-radio-group
                v-model="editing.epsMembership"
                density="compact"
                color="primary"
                hide-details
                data-testid="salary-eps-membership"
              >
                <v-radio value="before2026" label="Contributions since before September 2026" data-testid="salary-eps-before2026" />
                <v-radio value="from2026" label="Contributions only from September 2026" data-testid="salary-eps-from2026" />
                <v-radio value="never" label="No pension contributions" data-testid="salary-eps-never" />
                <v-radio value="unsure" label="Not sure" data-testid="salary-eps-unsure" />
              </v-radio-group>
              <div class="text-caption text-medium-emphasis">
                {{
                  editingBasicMonthly > EPS_WAGE_CEILING
                    ? "Until you answer, your plan counts no EPS pension."
                    : "Until you answer, your plan counts an EPS pension from September 2026 only."
                }}
              </div>
            </v-col>
            <v-col v-if="carve" cols="12">
              <div class="text-body-2 mb-1">
                Is this pay already inside the {{ formatINRCompact(carve.fromCTC) }} salary under
                "{{ carve.selfName }}"?
              </div>
              <v-radio-group
                v-model="payInside"
                density="compact"
                color="primary"
                hide-details
                data-testid="salary-inside-household"
              >
                <v-radio :value="true" label="Yes, it is inside that figure" data-testid="salary-inside-yes" />
                <v-radio :value="false" label="No, it is extra" data-testid="salary-inside-no" />
              </v-radio-group>
              <div v-if="payInside !== null" class="text-caption text-medium-emphasis">
                {{
                  payInside
                    ? `So it is counted once, the salary under "${carve.selfName}" goes to ${formatINRCompact(carve.toCTC)} a year, and your investing and leftover figures move with it.`
                    : "Both salaries are counted in full."
                }}
              </div>
            </v-col>
          </v-row>
        </v-card-text>
        <v-divider />
        <v-card-actions>
          <v-spacer />
          <v-btn variant="outlined" @click="editing = null">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!isEditValid || (!!carve && payInside === null)" @click="saveEdit">
            <v-icon icon="mdi-content-save" class="mr-1" />
            Save changes
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<style scoped>
.take-home-strip {
  background: rgba(10, 143, 102, 0.08);
  border: 1px solid rgba(10, 143, 102, 0.25);
  border-radius: 8px;
}
</style>
