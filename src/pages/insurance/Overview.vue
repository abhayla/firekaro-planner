<script setup lang="ts">
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact } from "@/lib/formatters";
import { householdLifeCover, healthCoverAdequacy } from "@/lib/adequacy";
import { useCoverNeed } from "@/composables/useCoverNeed";
import EmptyState from "@/components/shared/EmptyState.vue";
import LeafPageHeader from "@/components/income-layout/LeafPageHeader.vue";
import MetricCard from "@/components/shared/MetricCard.vue";
import LimitMeter from "@/components/shared/LimitMeter.vue";

const fire = useFireDerive();

// gh #66: policy splits + premium are member-lensed (selected member + "Joint"); equal the full
// household.data.insurance on the default "Whole household" view. The life-adequacy benchmark uses
// the lensed primary earner so the "cover vs 10× income" ratio is member-scoped under a lens.
const lifePolicies = computed(() => fire.lensedInsurance.value.filter((p) => p.type === "Life"));
const healthPolicies = computed(() => fire.lensedInsurance.value.filter((p) => p.type === "Health"));
const vehiclePolicies = computed(() => fire.lensedInsurance.value.filter((p) => p.type === "Vehicle"));

const totalLifeCover = computed(() => lifePolicies.value.reduce((s, p) => s + p.sumAssured, 0));
const totalHealthCover = computed(() => healthPolicies.value.reduce((s, p) => s + p.sumAssured, 0));
const annualPremium = computed(() => fire.lensedInsurance.value.reduce((s, p) => s + p.annualPremium, 0));

const { needs, healthTarget } = useCoverNeed();
const lensedNeeds = computed(() => needs.value.filter((n) => fire.lensedEarners.value.some((e) => e.id === n.memberId)));
const life = computed(() => householdLifeCover(lensedNeeds.value, fire.lensedInsurance.value));
const lifeAdequacy = computed(() =>
  life.value.target > 0 ? { status: life.value.adequate ? "adequate" : "under" } : null,
);
const healthAdequacy = computed(() =>
  totalHealthCover.value > 0 ? healthCoverAdequacy(totalHealthCover.value, healthTarget.value) : null,
);

const noPolicies = computed(() => fire.lensedInsurance.value.length === 0);
</script>

<template>
  <v-container fluid class="py-6 insurance-overview">
    <LeafPageHeader
      eyebrow="Insurance · Overview"
      title="Insurance"
      description="Coverage adequacy at a glance — life, health, and vehicle. Drill into Policies to edit individual covers."
    />

    <EmptyState
      v-if="noPolicies"
      icon="mdi-shield-outline"
      title="No insurance policies tracked yet"
      copy="Add your term life and health policies on Policies — we'll flag gaps and feed the insurance-adequacy factor on your Health Score."
      cta-label="Open Policies"
      cta-route="/insurance/policies"
    />

    <v-row v-else dense>
      <v-col cols="12" sm="6" md="4">
        <MetricCard
          icon="mdi-shield-account"
          icon-color="primary"
          label="Life"
          :value="formatINRCompact(totalLifeCover)"
          :footnote="`across ${lifePolicies.length} polic${lifePolicies.length === 1 ? 'y' : 'ies'}`"
          class="h-100"
        >
          <template #footer>
            <LimitMeter
              v-if="lifeAdequacy"
              class="mt-3"
              label="Earners' own cover vs what the family would need"
              :used="life.covered"
              :limit="life.target"
              :color="lifeAdequacy.status === 'adequate' ? 'success' : 'warning'"
              :format-value="formatINRCompact"
            />
            <v-chip v-else size="small" variant="tonal" color="info" class="mt-2">
              {{ lensedNeeds.length ? "No term cover needed on what is entered" : "Add salary on Income → Salary to estimate the need" }}
            </v-chip>
          </template>
        </MetricCard>
      </v-col>
      <v-col cols="12" sm="6" md="4">
        <MetricCard
          icon="mdi-medical-bag"
          icon-color="success"
          label="Health"
          :value="formatINRCompact(totalHealthCover)"
          :footnote="`across ${healthPolicies.length} polic${healthPolicies.length === 1 ? 'y' : 'ies'}`"
          class="h-100"
        >
          <template #footer>
            <LimitMeter
              v-if="healthAdequacy"
              class="mt-3"
              label="Cover vs commonly advised"
              :used="totalHealthCover"
              :limit="healthTarget"
              :color="healthAdequacy.status === 'adequate' ? 'success' : 'warning'"
              :format-value="formatINRCompact"
            />
          </template>
        </MetricCard>
      </v-col>
      <v-col cols="12" sm="6" md="4">
        <MetricCard
          icon="mdi-car-cog"
          icon-color="warning"
          label="Vehicle"
          :value="vehiclePolicies.length"
          :footnote="`polic${vehiclePolicies.length === 1 ? 'y' : 'ies'} on file`"
          class="h-100"
        />
      </v-col>
    </v-row>

    <p v-if="!noPolicies" class="text-caption text-medium-emphasis mt-2">
      Term cover need is our estimate: loans, plus the family's spending for the years they would need it
      (after the partner's pay), plus planned goals, less money that can be spent now. If the partner's pay
      stops too, the need is higher. Health cover is common advice, not a requirement.
    </p>

    <v-row v-if="!noPolicies" dense class="mt-2">
      <v-col cols="12" sm="6" md="4">
        <MetricCard
          icon="mdi-cash-multiple"
          icon-color="info"
          label="Total annual premium"
          :value="formatINRCompact(annualPremium)"
          unit="/yr"
          :footnote="`~${formatINRCompact(Math.round(annualPremium / 12))}/mo via Expenses → Recurring`"
        />
      </v-col>
    </v-row>
  </v-container>
</template>

<style scoped>
.insurance-overview {
  max-width: 1280px;
}
</style>
