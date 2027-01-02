<script setup lang="ts">
import { useUiStore } from "@/stores/ui";
import { hasSnapshotWithoutHealthCover, hasSnapshotWithoutTax } from "@/lib/expense-history";
import { computed, onMounted } from "vue";
import { useRoute } from "vue-router";
import { useHouseholdStore } from "@/stores/household";
import { useFeaturesStore } from "@/stores/features";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact, formatPercent } from "@/lib/formatters";
import { householdLifeCover, healthCoverAdequacy } from "@/lib/adequacy";
import { useCoverNeed } from "@/composables/useCoverNeed";
import { useFreedomScore } from "@/composables/useFreedomScore";
import { toMonthly } from "@/lib/cashflow";
import { isEmergencyFundEligible } from "@/lib/investment-traits";
import FireHero from "@/components/dashboard/FireHero.vue";
import { useMoneyLasts } from "@/lib/useMoneyLasts";
import HouseholdFigureTag from "@/components/dashboard/HouseholdFigureTag.vue";
import { isAdultRole } from "@/types/household";
import DashboardGroup from "@/components/dashboard/DashboardGroup.vue";
import IncomeTodayCard from "@/components/dashboard/IncomeTodayCard.vue";
import { useHealthEffect } from "@/composables/useHealthEffect";
import HealthAfterJobCard from "@/components/dashboard/HealthAfterJobCard.vue";
import OwnOrRentCard from "@/components/dashboard/OwnOrRentCard.vue";
import BridgeBreakdownCard from "@/components/dashboard/BridgeBreakdownCard.vue";
import PlanVarianceCard from "@/components/dashboard/PlanVarianceCard.vue";
import AccelerationCard from "@/components/dashboard/AccelerationCard.vue";
import IndividualFireCard from "@/components/dashboard/IndividualFireCard.vue";
import FireProjectionChart from "@/components/dashboard/FireProjectionChart.vue";
import AssetAllocationDonut from "@/components/dashboard/AssetAllocationDonut.vue";
import SectionCard from "@/components/dashboard/SectionCard.vue";
import LeafPageHeader from "@/components/income-layout/LeafPageHeader.vue";
import FamilyLayerCard from "@/components/dashboard/FamilyLayerCard.vue";
import FireMilestonesCard from "@/components/dashboard/FireMilestonesCard.vue";
import NudgeStack from "@/components/dashboard/NudgeStack.vue";
import FireTrajectoryChart from "@/components/charts/FireTrajectoryChart.vue";
import DemoTour from "@/components/tour/DemoTour.vue";
import DiscoveryFooter from "@/components/shared/DiscoveryFooter.vue";
import TrustPill from "@/components/shared/TrustPill.vue";

const household = useHouseholdStore();
const features = useFeaturesStore();
features.hydrate();
const fire = useFireDerive();
const ui = useUiStore();
// D-2026-06-13-02 option B: the whole-household-only analytics (projection chart, milestone
// ladder) hide under a member lens — the hero carries the member headline + caveat instead.
// Driven by heroHeadline.isMember (not a raw viewingMemberId null-check) so a STALE persisted
// member id — which the selector falls back to household for — can't hide the household
// analytics under a household headline.
const memberLensActive = computed(() => fire.heroHeadline.value.isMember);

// Named on screen whenever there is someone to switch to; the app bar offers the same adults.
const hasMemberChoice = computed(() => household.members.filter((m) => isAdultRole(m.role)).length > 1);
const memberName = computed(() => fire.heroHeadline.value.memberName);
const viewedMember = computed(() =>
  memberLensActive.value ? household.members.find((m) => m.id === ui.viewingMemberId) : undefined,
);
// A card group made only of household figures says so while it is closed, too.
const householdNote = (text: string) => (memberLensActive.value ? `Whole household: ${text}` : text);

const incomeHeadline = computed(() => formatINRCompact(fire.annualIncome.value.total) + " / yr");
// A member's tile counts shared ("Joint" / household) rows in full, so say so.
const incomeSub = computed(() => {
  const n = fire.lensedEarners.value.length;
  const base = `${n} earner${n === 1 ? "" : "s"}`;
  const joint = [...fire.lensedOtherIncome.value, ...fire.lensedBusinesses.value].some((r) => r.ownerId === "Joint");
  return memberLensActive.value && joint ? `${base} • incl. all joint income` : base;
});

// Member-lens fix: the section-card VALUE must re-scope with its already-lensed COUNT under
// "Viewing as <member>" (the bug was a household value beside a per-member count → frozen value).
// All three read lensed twins; on the default "Whole household" view they equal the household totals.
const expensesHeadline = computed(() => formatINRCompact(fire.lensedMonthlyExpenses.value) + " / mo");
const expensesSub = computed(() => {
  if (memberLensActive.value) return "Own + all shared household spending";
  const n = fire.lensedRecurringExpenses.value.length;
  return `${n} recurring line${n === 1 ? "" : "s"}`;
});

const investmentsHeadline = computed(
  () => `${formatINRCompact(fire.heroHeadline.value.corpusForProgress)} usable`,
);
const investmentsSub = computed(
  () => `${fire.lensedInvestments.value.length} instrument${fire.lensedInvestments.value.length === 1 ? "" : "s"}`,
);

const liabilitiesHeadline = computed(() => formatINRCompact(fire.lensedTotalLiabilitiesValue.value));
const nextEnd = computed(() => {
  const ends = fire.lensedLiabilities.value
    .map((l) => l.derivedEndYear)
    .filter((v): v is number => typeof v === "number");
  if (!ends.length) return null;
  return Math.min(...ends);
});
const liabilitiesSub = computed(() => {
  if (fire.lensedLiabilities.value.length === 0) return "No loans";
  const base = `${fire.lensedLiabilities.value.length} loan${fire.lensedLiabilities.value.length === 1 ? "" : "s"}`;
  return nextEnd.value ? `${base} • next ends ${nextEnd.value}` : base;
});

// Insurance roll-up
const { needs: coverNeeds, health: coverHealth } = useCoverNeed();
const insuranceStatus = computed<"ok" | "warn">(() => {
  const policies = fire.lensedInsurance.value;
  if (policies.length === 0) return "warn";
  const lensed = coverNeeds.value.filter((n) => fire.lensedEarners.value.some((e) => e.id === n.memberId));
  const anyUnder =
    !householdLifeCover(lensed, household.data.insurance).adequate ||
    healthCoverAdequacy(coverHealth.value.covered, coverHealth.value.target).status === "under";
  return anyUnder ? "warn" : "ok";
});

const insuranceHeadline = computed(() => {
  if (fire.lensedInsurance.value.length === 0) return "No policies";
  return insuranceStatus.value === "ok" ? "✓ Adequate" : "⚠ Check cover";
});
const insuranceSub = computed(
  () => `${fire.lensedInsurance.value.length} polic${fire.lensedInsurance.value.length === 1 ? "y" : "ies"}`,
);

const taxRec = computed(() => fire.householdTaxRecommendation.value);
const taxHeadline = computed(() => `${formatPercent(fire.fyTax.value.effectiveRate, 1)}`);
const taxSub = computed(() => `Recommended: ${taxRec.value.recommended === "OLD" ? "Old" : "New"} regime`);

// Financial Health card (Q21B 7th card)
const monthlyBurn = computed(() => {
  const recurring = household.data.expenses.recurring.reduce(
    (s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }),
    0,
  );
  return household.data.expenses.avgMonthly + recurring;
});
const liquidAssets = computed(() =>
  household.data.investments
    .filter(isEmergencyFundEligible)
    .reduce((s, i) => s + i.value, 0),
);
const emergencyMonths = computed(() =>
  monthlyBurn.value > 0 ? liquidAssets.value / monthlyBurn.value : 0,
);
const monthlyEMI = computed(() =>
  household.data.liabilities.reduce((s, l) => s + l.monthlyEMI, 0),
);
const dtiPercent = computed(() =>
  fire.monthlyTakeHome.value > 0 ? (monthlyEMI.value / fire.monthlyTakeHome.value) * 100 : 0,
);
// What a closed group must still say (the bridge warning lives inside it).
const stopWarning = computed(() => {
  const bridge = fire.bridgeCoverage.value;
  return bridge && !bridge.covered ? "Locked savings open too late, so your FIRE age moves later." : "";
});
// The bridge card hides itself when there is nothing locked or assumed; its group goes with it.
const showBridge = computed(() => {
  const b = fire.bridgeCoverage.value;
  return !!b && (b.lockedCorpus > 0 || b.unlockTimeline.length > 0 || b.assumptions.length > 0);
});
// Health cover after the job is part of the age, so it is said next to the age.
const health = useHealthEffect();
const healthMoves = computed(() => {
  // A member view shows that adult's own age, which this household figure does not describe.
  const e = memberLensActive.value ? null : health.effect.value;
  if (!e || e.ageWithout == null) return "";
  const source = health.typed.value !== undefined ? "" : health.fromOwn.value ? " at what you pay now" : " at a premium we estimated";
  const cover = `health cover after your job${source}`;
  const before = health.movesOn.value ? ", before the moves you switched on" : "";
  if (e.ageWith == null) return `With ${cover}, the plan does not reach FIRE yet${before}.`;
  return e.ageWith === e.ageWithout
    ? `Includes ${cover}. Your age stays ${e.ageWith}${before}.`
    : `Includes ${cover}: it moves your age from ${e.ageWithout} to ${e.ageWith}${before}.`;
});
// Whether the money lasts, said under the age. The same figures as the "After you retire" page.
const moneyLasts = useMoneyLasts();
const lastsLine = computed(() => (memberLensActive.value ? "" : moneyLasts.line.value));
function showCard(selector: string) {
  const reveal = () => window.dispatchEvent(new CustomEvent("fire:reveal", { detail: selector }));
  reveal();
  setTimeout(() => {
    // Again: a card inside a group that was closed only starts listening once the group opens.
    reveal();
    document.querySelector(selector)?.scrollIntoView({ behavior: "smooth" });
  }, 150);
}
const route = useRoute();
onMounted(() => {
  if (route.query.open === "own-or-rent") showCard(".own-or-rent");
});

const healthNote = computed(() =>
  fire.healthPremiumReserve.value > 0
    ? `Your FIRE number counts health cover after the job (${health.fromOwn.value ? "what you pay now" : "an estimate unless you typed one"}).`
    : "Health cover after the job is not counted in your FIRE number.",
);
const freedomScore = useFreedomScore();
const healthHeadline = computed(() => `${freedomScore.value.score} / 100`);
const healthSub = computed(() => freedomScore.value.status);

const showEmpty = computed(() => household.members.length === 0);

// A5.x — household planning horizon (plan-to age − retirement age), shown
// read-only beside the hero. Drives the horizon-based SWR.
const planningHorizonYears = computed(() =>
  Math.max(
    0,
    fire.planToAge.value -
      Math.min(
        fire.targetRetirementAge.value,
        Number.isFinite(fire.yearsToRegular.value)
          ? fire.anchorAge.value + Math.ceil(fire.yearsToRegular.value)
          : fire.targetRetirementAge.value,
      ),
  ),
);

// Under a member view the horizon is that adult's own: their stop age to their plan-to age.
const horizonText = computed(() => {
  const m = viewedMember.value;
  if (m) {
    const stop = fire.heroTargetAge.value;
    const to = m.planToAge ?? 90;
    return `${m.name}'s planning horizon: ${Math.max(0, to - stop)} yrs (retire @${stop} → plan runs to age ${to})`;
  }
  return `Planning horizon: ${planningHorizonYears.value} yrs (retire @${fire.targetRetirementAge.value} → plan runs to age ${fire.planToAge.value})`;
});

// A36 estate-readiness + A27.3 stress-test red-flags moved OUT of the header chips into
// the severity-coded suggestions (NudgeStack synthetic entries — Option-D decision 8).

// P3 (A30.1/A30.3): enrich the current month's snapshot with the live FIRE
// number + target year so the trajectory chart has a real point. Idempotent
// per period — replaces, never duplicates. The target year is today + the
// years-to-regular-FIRE estimate (used by the goal-post-shift detector).
onMounted(() => {
  if (household.members.length === 0) return;
  const years = fire.yearsToRegular.value;
  const targetYear = Number.isFinite(years)
    ? new Date().getFullYear() + Math.ceil(years)
    : undefined;
  // Net worth = FIRE corpus − liabilities (A29.x real net-worth trend series).
  const netWorth = household.totalCorpus - household.totalLiabilities;
  // Read before this month's point is replaced by one worked out the current way.
  if (hasSnapshotWithoutTax()) ui.raiseTaxNote();
  // Only when the estimate is what moved their number: they typed nothing and it is counted.
  if (hasSnapshotWithoutHealthCover()) {
    // A figure they chose themselves is not news, now or if they later go back to the estimate.
    if (household.data.healthPremiumAfterJob !== undefined) ui.dismissHealthNote();
    else if (fire.healthPremiumReserve.value > 0) ui.raiseHealthNote();
  }
  household.recordFireSnapshot(fire.fireNumber.value, targetYear, netWorth);
});
</script>

<template>
  <v-container fluid class="py-4 px-md-6">
    <div v-if="showEmpty" class="empty-state text-center py-12">
      <v-icon icon="mdi-fire" size="72" color="fire-orange" />
      <h2 class="text-h5 font-weight-bold mt-4 mb-2">Start your FIRE plan</h2>
      <p class="text-body-2 text-medium-emphasis mb-4">Add at least one earner to see your dashboard.</p>
      <v-btn color="primary" variant="flat" :to="{ name: 'wizard', params: { step: 'profile' } }">
        Open the wizard
      </v-btn>
    </div>

    <template v-else>
      <v-alert
        v-if="ui.taxNote === 'show'"
        type="info"
        variant="tonal"
        closable
        close-label="Dismiss the note about tax"
        class="mb-4"
        data-testid="tax-on-withdrawals-note"
        @click:close="ui.dismissTaxNote()"
      >
        Your FIRE number now includes tax on your withdrawals, so it may be higher than before. Nothing
        about your money has changed.
      </v-alert>

      <v-alert
        v-if="
          ui.healthNote === 'show' &&
          household.data.healthPremiumAfterJob === undefined &&
          fire.healthPremiumReserve.value > 0
        "
        type="info"
        variant="tonal"
        closable
        close-label="Dismiss the note about health cover"
        class="mb-4"
        data-testid="health-counted-note"
        @click:close="ui.dismissHealthNote()"
      >
        Your FIRE number now counts health insurance for your family after your job ends, so your date
        may be later than before. Nothing about your money has changed. You can change the figure or
        leave it out under "Health cover, and own or rent".
      </v-alert>

      <LeafPageHeader
        class="dash-header"
        :class="{ 'dash-header--shared': hasMemberChoice && !memberLensActive }"
        eyebrow="FIRE · Dashboard"
        title="FIRE Dashboard"
        description="Your whole FIRE picture at a glance — income, corpus, projection and every section in one view."
      >
        <template #actions>
          <v-btn
            variant="outlined"
            size="small"
            prepend-icon="mdi-pencil"
            :to="{ name: 'wizard', params: { step: 'profile' } }"
          >
            Edit profile
          </v-btn>
        </template>
      </LeafPageHeader>

      <!-- Whose figures are on screen. Further down, the app bar's clear button does the same in one tap. -->
      <div
        v-if="hasMemberChoice"
        class="d-flex flex-wrap align-center ga-2 mb-2"
        data-testid="viewing-line"
      >
        <span class="text-body-2 font-weight-medium">Viewing: {{ memberName ?? "whole household" }}</span>
        <v-btn
          v-if="memberLensActive"
          size="small"
          variant="tonal"
          color="primary"
          data-testid="back-to-household"
          @click="ui.setViewingMemberId(null)"
        >
          Back to household
        </v-btn>
        <v-btn
          v-if="memberLensActive"
          size="small"
          variant="text"
          color="primary"
          data-testid="compare-with-household"
          @click="showCard('[data-testid=individual-fire-card]')"
        >
          Compare with household
        </v-btn>
      </div>

      <!-- P5 (A5.x / A36) — horizon + estate-readiness chips beside the hero. -->
      <div class="d-none d-sm-flex flex-wrap ga-2 mb-2">
        <!-- D-2026-06-13-02: the WholeHouseholdBadge was REMOVED here — the FIRE headline now
             LENSES to the selected member, so a "does not change when you view X" badge would be
             actively false on this screen. The hero's member caveat carries the household anchor. -->
        <v-chip size="small" variant="tonal" color="primary" prepend-icon="mdi-timer-sand" class="h-auto py-1 text-wrap">
          {{ horizonText }}
        </v-chip>
      </div>

      <!-- One row to the three questions whose cards sit far down the page. -->
      <nav class="dash-jump d-flex flex-wrap align-center mb-2" aria-label="More questions" data-testid="dash-jump">
        <v-btn variant="text" size="small" color="primary" class="px-1" to="/financial-health/net-worth" data-testid="jump-net-worth">Net worth</v-btn>
        <span aria-hidden="true">·</span>
        <v-btn variant="text" size="small" color="primary" class="px-1" @click="showCard('.own-or-rent')">Own or rent</v-btn>
        <span aria-hidden="true">·</span>
        <v-btn variant="text" size="small" color="primary" class="px-1" :to="{ path: '/fire-goals/goals', query: { open: 'education' } }">Child's education</v-btn>
        <span aria-hidden="true">·</span>
        <v-btn variant="text" size="small" color="primary" class="px-1" @click="showCard('.health-after-job')">Health after job</v-btn>
      </nav>

      <v-alert
        v-if="!viewedMember && fire.monthlyShortfall.value > 0 && fire.annualIncome.value.total > 0"
        type="warning"
        variant="tonal"
        density="compact"
        class="mb-3"
        data-testid="spending-above-pay"
      >
        You spend about {{ formatINRCompact(fire.monthlyShortfall.value) }} a month more than reaches
        your bank account.
        {{
          Number.isFinite(fire.yearsToRegular.value)
            ? "It has to come out of your savings, so they grow more slowly."
            : "It has to come out of your savings, and no FIRE date is worked out until that changes."
        }}
      </v-alert>

      <!-- Option-D verdict hero: big age + confidence range + since-you-were-away delta
           (LifecycleDigestCard's diff, folded into the hero subline — the card is no longer
           mounted here; the hero carries the ?digest=open deep-link anchor) + the 3-slot
           KPI strip (vs-plan / corpus progress / biggest win). -->
      <FireHero>
        <template #under-need>
          <router-link v-if="lastsLine" to="/fire-goals/drawdown" class="dash-lasts d-block text-body-2 my-1" data-testid="money-lasts-line">
            {{ lastsLine }} ›
          </router-link>
        </template>
        <template #under-age>
          <p v-if="healthMoves" class="text-body-2 mb-1" data-testid="health-moves-date">
            {{ healthMoves }}
            <v-btn variant="text" size="small" class="px-1 text-decoration-underline" @click="showCard('.health-after-job')">
              Change
            </v-btn>
          </p>
        </template>
      </FireHero>
      <!-- Phones: the horizon note sits under the card so the card starts higher. -->
      <div class="d-flex d-sm-none flex-wrap ga-2 mb-2">
        <v-chip size="small" variant="tonal" color="primary" prepend-icon="mdi-timer-sand" class="h-auto py-1 text-wrap">
          {{ horizonText }}
        </v-chip>
      </div>

      <HouseholdFigureTag />
      <IncomeTodayCard class="mb-4" />

      <DashboardGroup icon="mdi-fire" tone="royal" title="Ways to get there sooner">
      <!-- Accountability pair: am I tracking my plan, and what's my biggest move? -->
      <v-row dense>
        <!-- #138 — plan-vs-actual variance waterfall (progress / reality / goalpost). -->
        <!-- The locked plan is the household's, so it is folded away under a member view. -->
        <v-col v-if="!memberLensActive" cols="12" md="6">
          <PlanVarianceCard class="h-100" />
        </v-col>
        <!-- #48 obj-2 — ranked accelerator impact bars + the save-more what-if. -->
        <v-col cols="12" :md="memberLensActive ? 12 : 6">
          <AccelerationCard class="h-100" />
        </v-col>
      </v-row>

      </DashboardGroup>

      <!-- #15 — accessible-money bridge (compact, #74/#76): honest verdict + the unlock
           timeline; links to Readiness for the full per-holding detail. -->
      <DashboardGroup v-if="showBridge" icon="mdi-shield-half-full" tone="sky" title="Money you can reach" note="Whether locked savings open in time." :warning="stopWarning">
        <HouseholdFigureTag v-if="fire.bridgeCoverage.value" />
        <BridgeBreakdownCard variant="compact" class="mb-4" />
      </DashboardGroup>

      <DashboardGroup icon="mdi-home-heart" tone="violet" title="Health cover, and own or rent" :note="memberLensActive ? 'Whole household' : undefined" :warning="healthNote" :anchors="['.health-after-job', '.own-or-rent']">
      <HouseholdFigureTag />
      <HealthAfterJobCard class="mb-4" />
      <HouseholdFigureTag />
      <OwnOrRentCard class="mb-4" />
      </DashboardGroup>

      <DashboardGroup icon="mdi-flag-checkered" tone="teal" :title="'Milestones and family'" :note="memberLensActive ? 'Each adult and your assets.' : 'Lean and Fat targets, each adult and your assets.'" :anchors="['.fire-milestones-card', '.family-layer-card', '[data-testid=individual-fire-card]']">
      <!-- Milestone ladder: where the corpus sits vs Lean / Regular / Fat (+ Coast/Barista).
           Whole-household-only — hidden under a member lens (D-2026-06-13-02 option B). -->
      <v-row v-if="!memberLensActive" dense>
        <v-col cols="12">
          <FireMilestonesCard />
        </v-col>
      </v-row>

      <v-row dense>
        <!-- #81 Phase 2 — household (primary) vs each adult's personal FIRE + the gap. -->
        <v-col cols="12" md="6">
          <IndividualFireCard class="h-100" />
        </v-col>
        <v-col cols="12" md="6">
          <AssetAllocationDonut class="h-100" />
        </v-col>
      </v-row>

      <!-- Family layer (sandwich-gen commitments) — self-hides without commitments; kept
           full-width (the Iyers tour anchors .family-layer-card). -->
      <v-row dense>
        <v-col cols="12">
          <FamilyLayerCard />
        </v-col>
      </v-row>

      </DashboardGroup>

      <!-- Suggestions stay outside the groups: some are warnings. -->
      <HouseholdFigureTag />
      <NudgeStack class="mb-4" />

      <DashboardGroup icon="mdi-chart-line" tone="navy" title="Charts and all sections">
      <v-row v-if="!memberLensActive" dense>
        <v-col cols="12">
          <FireProjectionChart />
        </v-col>
      </v-row>

      <!-- P3 Stage (A30.3) — real FIRE-number trajectory from monthly snapshots. -->
      <v-row dense>
        <v-col cols="12">
          <HouseholdFigureTag />
          <FireTrajectoryChart />
        </v-col>
      </v-row>

      <div class="section-eyebrow">Sections at a glance</div>
      <v-row dense>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Income"
            icon="mdi-cash-multiple"
            color="success"
            :headline="incomeHeadline"
            :sub-line="incomeSub"
            route="/income/overview"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Expenses"
            icon="mdi-cart-arrow-down"
            color="error"
            :headline="expensesHeadline"
            :sub-line="expensesSub"
            route="/expenses/overview"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Investments"
            icon="mdi-trending-up"
            color="primary"
            :headline="investmentsHeadline"
            :sub-line="investmentsSub"
            route="/investments/overview"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Liabilities"
            icon="mdi-bank"
            color="warning"
            :headline="liabilitiesHeadline"
            :sub-line="liabilitiesSub"
            route="/liabilities/overview"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Insurance"
            icon="mdi-shield-check"
            :color="insuranceStatus === 'ok' ? 'success' : 'warning'"
            :headline="insuranceHeadline"
            :sub-line="insuranceSub"
            :status="insuranceStatus === 'ok' ? 'ok' : 'warn'"
            route="/insurance/overview"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Tax"
            icon="mdi-calculator-variant"
            color="info"
            :headline="taxHeadline"
            :sub-line="taxSub"
            route="/tax-planning"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4" lg="3">
          <SectionCard
            title="Health"
            icon="mdi-heart-pulse"
            color="fire-orange"
            :headline="healthHeadline"
            :sub-line="healthSub"
            route="/financial-health"
          />
        </v-col>
      </v-row>

      </DashboardGroup>

      <!-- Phase 7 Stage U — extended 4-claim trust pill. -->
      <TrustPill variant="footer" />
    </template>

    <!-- Phase 3 Stage H — Discovery footer: lists disabled features
         gating this route + a CTA to /preferences#features. The Dashboard
         route is not directly feature-gated, but the alsoShowKeys prop
         lets the footer surface dashboard-relevant features the user
         turned off (Coast/Barista/stress-test/estate). -->
    <DiscoveryFooter
      :also-show-keys="[
        'fire.coast',
        'fire.barista',
        'fire.stressTest',
        'estate.planning',
        'fire.healthcareBuffer',
        'family.parentsBucket',
        'family.educationTarget',
        'family.marriageEvent',
        'family.extendedContingency',
        'tax.sandwichGenNudges',
        'investments.international',
        'investments.reit',
        'investments.esop',
      ]"
    />

    <DemoTour />
  </v-container>
</template>

<style scoped>
.empty-state {
  margin-top: 6rem;
}
.trust-pill {
  background: var(--surface-muted);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-full);
  color: var(--text-secondary);
}

@media (max-width: 600px) {
  /* The title stays for screen readers; its room goes to the jump row. */
  .dash-header :deep(.page-title-xl) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .dash-header {
    margin-bottom: 4px !important;
  }
  .dash-header :deep(.page-eyebrow),
  .dash-header :deep(p) {
    display: none;
  }
  .dash-header :deep(.page-header__row) {
    align-items: center;
  }
}
/* "Viewing: whole household" is short enough to share the Edit profile row, from 360px up. */
@media (min-width: 360px) and (max-width: 600px) {
  .dash-header--shared {
    margin-bottom: -32px !important;
  }
  .dash-header--shared :deep(.page-header__row) {
    justify-content: flex-end;
  }
}
.dash-lasts {
  color: inherit;
  font-weight: 600;
}
</style>
