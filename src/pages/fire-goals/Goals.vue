<script setup lang="ts">
import DateCondition from "@/components/shared/DateCondition.vue";
import { progressTowards } from "@/lib/progress-percent";
import StudyAbroadCard from "@/components/goals/StudyAbroadCard.vue";
import { plannedGoalRise } from "@/lib/derived-records";
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { formatINRCompact } from "@/lib/formatters";
import { retirementGoalAgeYear, RETIREMENT_FALLBACK_YEARS } from "@/lib/retirement-goal";
import EmptyState from "@/components/shared/EmptyState.vue";
import LeafPageHeader from "@/components/income-layout/LeafPageHeader.vue";
import PanelCard from "@/components/shared/PanelCard.vue";

const household = useHouseholdStore();
const assumptions = useAssumptionsStore();
const fire = useFireDerive();
/** A share of the amount needed means little without the return that amount assumes. */
const onCondition = () => {
  const c = fire.dateCondition.value;
  return c ? ` (if your money earns ${(c.needs * 100).toFixed(1)}% after that)` : "";
};
const ui = useUiStore();

interface GoalCard {
  id: string;
  label: string;
  targetYear: number;
  todayAmount: number;
  abroad?: boolean;
  /** Null when there is no date to inflate to. */
  inflatedAmount: number | null;
  /** Retirement only: nothing tracks money set aside for a life-event goal. */
  progressPercent?: number;
  category: "retirement" | "life-event";
  icon: string;
  color: string;
  note?: string;
  /** Member lens only: the adult's individual FIRE is not reachable within their working life — show "—" for the year/age, never a sentinel. */
  unreachable?: boolean;
}

function inflatedAt(amount: number, year: number, rise: number): number {
  const yrs = Math.max(0, year - new Date().getFullYear());
  return Math.round(amount * Math.pow(1 + rise, yrs));
}

// D-2026-06-13-03: the Retirement/FIRE card lenses to the selected "View as <member>" adult,
// mirroring the Dashboard hero (D-2026-06-13-02). It reads the SAME `heroHeadline` selector the
// hero consumes, so Goals' member FIRE target/progress/age agree with the hero headline + the
// IndividualFireCard by construction (rule 26 coherence — never derive the member number twice).
// On the default "Whole household" view heroHeadline carries today's exact household fields, so
// this branch is byte-identical to the pre-lens card (#22/#33 guardrail).
const retirementCard = computed<GoalCard>(() => {
  const hh = fire.heroHeadline.value;
  const currentYear = new Date().getFullYear();
  if (hh.isMember) {
    // Member lens — that adult's honest individual FIRE (attributed corpus/expenses, per-member
    // SWR, reachability cap intact). Unreachable → honest "—" for year/age, never a sentinel.
    const reachable = hh.reachable && hh.fireAge != null;
    // With no date to name, the card falls back to the age on their plan, like the FIRE screen.
    const plan = fire.planned(ui.viewingMemberId);
    const need = reachable ? fire.needAtAge(hh.fireAge!) : plan.solved;
    const amount = need.hasTarget ? need.needReal : hh.fireNumber;
    const percent =
      progressTowards(hh.corpusForProgress, amount);
    const age = reachable ? hh.fireAge! : plan.age;
    return {
      id: "retirement",
      label: reachable
        ? `${hh.memberName}'s individual FIRE at age ${hh.fireAge}`
        : `${hh.memberName}'s individual FIRE`,
      // Member year uses ROUND to stay coherent with individualFireAge (= round(anchor + raw)) —
      // the same convention the hero uses (the #33 round-vs-ceil class). Fallback year only sorts
      // the unreachable card late; the template shows "—" for it (unreachable flag).
      targetYear: reachable ? currentYear + Math.round(hh.yearsToFire) : currentYear + RETIREMENT_FALLBACK_YEARS,
      todayAmount: amount,
      inflatedAmount: need.hasTarget ? need.needNominal : null,
      progressPercent: percent,
      category: "retirement",
      icon: "mdi-beach",
      color: "fire-orange",
      unreachable: !reachable,
      note: reachable
        ? `${percent}% of what they'll need to stop at ${age}${onCondition()} · their corpus ${formatINRCompact(hh.corpusForProgress)}`
        : `${percent}% of what they'll need to stop at ${age}, not reached at current savings · their corpus ${formatINRCompact(hh.corpusForProgress)}`,
    };
  }
  // gh-issue #33: derive the displayed age AND year from the same source the
  // dashboard uses (anchorAge + yearsToRegular) so they always correspond —
  // never an aspirational target age next to a computed achievable year.
  const { age, year } = retirementGoalAgeYear(
    fire.anchorAge.value,
    fire.yearsToRegular.value,
    currentYear,
  );
  // The amounts belong to the age in the title, not to the saved target age: the same figure the
  // FIRE screen shows when set to this age, in today's rupees and in that year's rupees.
  const reachable =
    Number.isFinite(fire.yearsToRegular.value) && fire.withinPlanToAge(age);
  const need = reachable ? fire.needAtAge(age) : fire.savedPlan.value.solved;
  const shownAge = reachable ? age : fire.savedPlan.value.age;
  const amount = need.hasTarget ? need.needReal : fire.fireNumber.value;
  const percent = progressTowards(fire.fireWithdrawableCorpus.value, amount);
  return {
    id: "retirement",
    unreachable: !reachable,
    label: reachable ? `Retirement at age ${age}` : "Retirement",
    targetYear: year,
    todayAmount: amount,
    inflatedAmount: need.hasTarget ? need.needNominal : null,
    progressPercent: percent,
    category: "retirement",
    icon: "mdi-beach",
    color: "fire-orange",
    note: `${percent}% of what you'll need to stop at ${shownAge}${onCondition()}${reachable ? "" : ", not reached at your pace"} · money you can use for it ${formatINRCompact(fire.fireWithdrawableCorpus.value)}`,
  };
});

// Member-lens caveat (mirrors the hero's honesty anchor): names that this is the member's
// INDIVIDUAL goal and keeps the whole-household FIRE goal one glance away. Null on the default view.
const memberCaveat = computed(() => {
  const hh = fire.heroHeadline.value;
  if (!hh.isMember) return null;
  return {
    name: hh.memberName,
    householdFireNumber: fire.needAmount(fire.householdFireAge.value, null, fire.fireNumber.value),
    householdFireAge: fire.householdFireAge.value,
  };
});

const lifeEventCards = computed<GoalCard[]>(() => {
  return household.data.expenses.plannedFuture.map((p) => {
    return {
      id: p.id,
      label: p.label,
      targetYear: p.targetYear,
      todayAmount: p.todayAmount,
      abroad: !!p.foreign,
      inflatedAmount: inflatedAt(p.todayAmount, p.targetYear, plannedGoalRise(p, assumptions.values)),
      category: "life-event",
      icon: "mdi-target",
      color: "primary",
      note: p.isMultiYear ? `Spans ${p.durationYears} years from ${p.targetYear}` : undefined,
    };
  });
});

const allGoals = computed<GoalCard[]>(() => [retirementCard.value, ...lifeEventCards.value].sort((a, b) => a.targetYear - b.targetYear));
</script>

<template>
  <v-container fluid class="py-6 goals-page">
    <LeafPageHeader
      eyebrow="FIRE · Goals"
      title="Life-event Goals"
    />
    <DateCondition />
    <p class="text-body-2 text-medium-emphasis mb-6" style="max-width: 760px; margin-top: -16px">
      Roadmap of every major financial event. Retirement is auto-included from your FIRE math.
      Other goals come from <router-link to="/expenses/planned">Expenses → Planned</router-link> — same data, two views.
    </p>

    <v-alert
      v-if="memberCaveat"
      type="info"
      variant="tonal"
      density="comfortable"
      class="mb-6"
      style="max-width: 760px"
      data-testid="goals-member-caveat"
    >
      This is <b>{{ memberCaveat.name }}'s individual</b> FIRE goal — it funds only their own lifestyle
      (excludes the children's costs and the family-level goals and contingencies) and skips the
      locked-money bridge check the household plan includes.
      <template v-if="memberCaveat.householdFireAge != null">
        The <b>whole household</b> reaches FIRE at {{ memberCaveat.householdFireAge }}; the amount needed then, in today's
        rupees, is {{ formatINRCompact(memberCaveat.householdFireNumber) }}.
      </template>
      <template v-else>
        The <b>whole household's</b> FIRE goal at today's prices is {{ formatINRCompact(memberCaveat.householdFireNumber) }}.
      </template>
      Switch to <b>Whole household</b> above for the family goal.
    </v-alert>

    <StudyAbroadCard />

    <v-row dense>
      <v-col v-for="g in allGoals" :key="g.id" cols="12" sm="6" md="4">
        <PanelCard :title="g.label" :icon="g.icon" :icon-color="g.color" class="h-100">
          <div class="text-caption text-medium-emphasis mb-3 font-mono">Target · {{ g.unreachable ? '—' : g.targetYear }}</div>
          <div class="d-flex justify-space-between mb-1">
            <span class="text-caption text-medium-emphasis">{{ g.abroad ? "Today's ₹, later years' rises in" : g.category === "retirement" && g.inflatedAmount == null ? "At today's prices" : "Today's ₹" }}</span>
            <span class="font-weight-medium text-currency">{{ formatINRCompact(g.todayAmount) }}</span>
          </div>
          <div class="d-flex justify-space-between mb-3">
            <span class="text-caption text-medium-emphasis">{{ g.category === "retirement" ? `In ${g.unreachable ? "that year" : g.targetYear}'s ₹` : "Inflated to target" }}</span>
            <span class="font-weight-medium text-currency">{{ g.inflatedAmount == null ? "—" : formatINRCompact(g.inflatedAmount) }}</span>
          </div>
          <v-progress-linear
            v-if="g.progressPercent != null"
            :model-value="g.progressPercent"
            :color="g.color"
            height="8"
            rounded
          />
          <div class="d-flex justify-space-between align-center mt-2">
            <span class="text-caption text-medium-emphasis" v-if="g.note">{{ g.note }}</span>
            <span v-if="g.progressPercent != null" class="text-caption font-mono font-weight-bold" :class="`text-${g.color}`">
              {{ g.progressPercent }}%
            </span>
          </div>
        </PanelCard>
      </v-col>
    </v-row>

    <EmptyState
      v-if="lifeEventCards.length === 0"
      class="mt-5"
      icon="mdi-flag-checkered"
      title="Only the auto-Retirement card is showing"
      copy="Add weddings, college, sabbaticals, big trips, or anything else that needs corpus — they'll all roll into this roadmap and your FIRE math automatically."
      cta-label="Add a planned expense"
      cta-route="/expenses/planned"
    />
  </v-container>
</template>

<style scoped>
.goals-page {
  max-width: 1280px;
}
</style>
