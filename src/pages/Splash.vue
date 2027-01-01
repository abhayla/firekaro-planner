<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { START_OVER_QUESTION, hasEntries } from "@/lib/start-over";
import TrustPill from "@/components/shared/TrustPill.vue";
import PublicFooter from "@/components/public/PublicFooter.vue";

// DEMO-ONLY: the "Explore with sample data" path loads a demo persona. In server/
// authenticated mode it must NOT show — it would pollute the real user's account
// with the Sharma seed (gh #36). A real new user starts their own plan.
const isServerMode = computed(
  () =>
    import.meta.env.VITE_USE_SERVER_ADAPTER === "on" ||
    import.meta.env.VITE_USE_SERVER_ADAPTER === "true",
);

const router = useRouter();
const household = useHouseholdStore();
const assumptions = useAssumptionsStore();

household.hydrate();
assumptions.hydrate();

/** Every start below erases the household. */
const mayStartOver = () => !hasEntries(household.data) || window.confirm(START_OVER_QUESTION);

function exploreWithSample() {
  if (!mayStartOver()) return;
  household.resetAll();
  assumptions.reset();
  loadSeedPersona(household, assumptions);
  router.push({ name: "fire-dashboard" });
}

// T-378 (QN-1): "start my own plan" now means the ten-card express path. The seven-step wizard
// stays as "refine your plan" — reachable from the link below and from the quick result.
function startMyOwnPlan() {
  if (!mayStartOver()) return;
  household.resetAll();
  router.push({ name: "quick" });
}

function startDetailedWizard() {
  if (!mayStartOver()) return;
  household.resetAll();
  router.push({ name: "wizard", params: { step: "profile" } });
}

function continuePlan() {
  if (household.wizardCompleted) router.push({ name: "fire-dashboard" });
  else if (household.profileComplete) router.push({ name: "wizard", params: { step: "income" } });
  else router.push({ name: "wizard", params: { step: "profile" } });
}
</script>

<template>
  <v-container tag="main" aria-label="FIREKaro intro" class="splash-container fill-height" fluid>
    <v-row justify="center" align="center" class="w-100">
      <v-col cols="12" md="8" lg="6">
        <div class="splash-hero text-center mb-6">
          <div class="hero-icon mb-4">
            <v-icon icon="mdi-fire" size="48" color="fire-orange" />
          </div>
          <h1 class="text-h3 font-weight-bold font-display mb-2">FIREKaro</h1>
          <p class="text-h6 mb-1">
            Plan your path to Financial Independence
          </p>
          <p class="text-body-2 mb-0">
            A simplified FIRE advisor for Indian households · no spreadsheets, no jargon walls
          </p>
        </div>

        <v-row dense justify="center">
          <v-col v-if="!isServerMode" cols="12" md="6">
            <v-card
              variant="outlined"
              class="splash-card lift-on-hover interactive-card pa-6 h-100 d-flex flex-column"
              @click="exploreWithSample"
            >
              <v-icon icon="mdi-account-group" size="48" color="primary" class="mb-3" />
              <h2 class="text-h6 font-weight-bold font-display mb-2">Explore with sample data</h2>
              <p class="text-body-2 text-medium-emphasis flex-grow-1">
                See FIREKaro with the Sharma family — couple in their early 30s,
                two kids, mid-career professionals. Lands you on the Dashboard in one click.
              </p>
              <v-btn color="primary" variant="flat" class="mt-3" @click.stop="exploreWithSample">
                Try the sample
                <v-icon icon="mdi-arrow-right" class="ml-1" />
              </v-btn>
            </v-card>
          </v-col>

          <v-col cols="12" :md="isServerMode ? 8 : 6">
            <v-card
              variant="outlined"
              class="splash-card lift-on-hover interactive-card pa-6 h-100 d-flex flex-column"
              @click="startMyOwnPlan"
            >
              <v-icon icon="mdi-pencil-plus" size="48" color="fire-orange" class="mb-3" />
              <h2 class="text-h6 font-weight-bold font-display mb-2">Start my own plan</h2>
              <p class="text-body-2 text-medium-emphasis flex-grow-1">
                Ten quick questions, about three minutes, and you get one honest FIRE number —
                what you'll need, what you'll have, and what to do every month to close the gap.
              </p>
              <v-btn color="fire-orange" variant="flat" class="mt-3" @click.stop="startMyOwnPlan">
                Find my number
                <v-icon icon="mdi-arrow-right" class="ml-1" />
              </v-btn>
              <a
                class="text-caption mt-3 d-inline-block"
                href="#"
                data-testid="splash-detailed-wizard"
                @click.stop.prevent="startDetailedWizard"
              >
                Prefer the detailed seven-step wizard?
              </a>
            </v-card>
          </v-col>
        </v-row>

        <div v-if="household.members.length > 0" class="text-center mt-6">
          <v-btn variant="text" @click="continuePlan">
            Continue where I left off
            <v-icon icon="mdi-arrow-right" class="ml-1" />
          </v-btn>
        </div>

        <!-- Phase 7 Stage U — extended 4-claim trust pill. -->
        <TrustPill variant="splash" />
        <PublicFooter />
      </v-col>
    </v-row>
  </v-container>
</template>

<style scoped>
.splash-container {
  min-height: 100vh;
}
.splash-card {
  cursor: pointer;
  border-width: 1.5px;
  /* Hover lift + transitions inherited from .lift-on-hover + .interactive-card in motion.css */
}
.splash-card:hover {
  border-color: rgba(var(--v-theme-primary), 0.5);
}
.splash-hero {
  padding: 32px 20px;
  border-radius: 28px;
  background: var(--gradient-hero);
  color: #ffffff;
}
.hero-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 80px;
  height: 80px;
  border-radius: 24px;
  background: #ffffff;
}
.trust-pill {
  background: var(--surface-muted);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  color: var(--text-secondary);
}
</style>
