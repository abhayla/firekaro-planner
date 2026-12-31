<script setup lang="ts">
/**
 * The three cards under the answer: what is needed, the one next step, and what could move the
 * date. Every figure comes from the same kernel calls as the details and the other screens.
 */
import { computed, nextTick } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useFeaturesStore } from "@/stores/features";
import { useUiStore } from "@/stores/ui";
import { useAcceleration } from "@/composables/useAcceleration";
import { useStressRun } from "@/composables/useStressRun";
import { isReached } from "@/lib/stress-test";
import { formatINRCompact } from "@/lib/formatters";

const props = defineProps<{ age: number | null; goal: number }>();

const fire = useFireDerive();
const ui = useUiStore();
const features = useFeaturesStore();
const isMember = computed(() => fire.heroHeadline.value.isMember);

// Priced at the likely age; at the goal age when there is no likely age to price.
const needAge = computed(() => props.age ?? props.goal);
const need = computed(() => {
  const n = fire.needAtAge(needAge.value, isMember.value ? ui.viewingMemberId : null);
  return n.hasTarget ? n.needReal : null;
});
const saved = computed(() =>
  isMember.value ? fire.heroHeadline.value.corpusForProgress : fire.fireWithdrawableCorpus.value,
);

const accel = useAcceleration();
const topWin = computed(() =>
  isMember.value || accel.bridgeBinding.value
    ? null
    : (accel.rankedLevers.value.find((l) => l.reachable && l.deltaYears > 0) ?? null),
);
function sooner(years: number): string {
  return years < 1 ? `${Math.round(years * 12)} months` : `${years.toFixed(1)} year${years >= 2 ? "s" : ""}`;
}
async function showWays() {
  window.dispatchEvent(new CustomEvent("fire:reveal", { detail: "ways" }));
  await nextTick();
  document.getElementById("ways-to-get-there")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

const stress = useStressRun();
const planYears = computed(() => fire.planToAge.value - fire.anchorAge.value);
// Same gating as the stress chip: a plan that never gets there is not "failing under stress".
const failed = computed(() => {
  if (isMember.value || !features.isEnabled("fire.stressTest") || !(fire.fireNumber.value > 0)) return [];
  if (!isReached(stress.value.baselineYears, planYears.value)) return [];
  return stress.value.results
    .filter((r) => !r.passed)
    .map((r) => ({
      id: r.scenario.id,
      name: r.scenario.name,
      outcome: isReached(r.yearsToFire, planYears.value)
        ? `about ${Math.round(r.delta)} years later`
        : `not reached even by age ${fire.planToAge.value}`,
    }));
});
</script>

<template>
  <div class="plan-summary" data-testid="plan-summary">
    <v-card v-if="need != null" variant="outlined" class="plan-summary__card" data-testid="plan-summary-need">
      <span class="plan-summary__tile plan-summary__tile--blue"><v-icon icon="mdi-target" color="white" /></span>
      <div>
        <div class="plan-summary__k">You need, to stop at {{ needAge }}</div>
        <div class="plan-summary__v text-currency">{{ formatINRCompact(need) }}</div>
        <div class="plan-summary__s">
          <template v-if="!isMember">You have {{ formatINRCompact(saved) }} · </template>today's rupees
        </div>
      </div>
    </v-card>

    <v-card v-if="topWin" variant="outlined" class="plan-summary__card" data-testid="plan-summary-next">
      <span class="plan-summary__tile plan-summary__tile--amber"><v-icon icon="mdi-check-bold" color="white" /></span>
      <div>
        <div class="plan-summary__k">Your next step</div>
        <div class="plan-summary__step">{{ topWin.label }}: {{ sooner(topWin.deltaYears) }} sooner</div>
        <button type="button" class="plan-summary__link" @click="showWays">See the ways</button>
      </div>
    </v-card>

    <div v-if="failed.length" class="plan-summary__warn" data-testid="plan-summary-warnings">
      <strong>
        <v-icon icon="mdi-alert-outline" size="18" />
        {{ failed.length === 1 ? "1 thing" : `${failed.length} things` }} could push this much later
      </strong>
      <ul>
        <li v-for="f in failed" :key="f.id">{{ f.name }}: {{ f.outcome }}</li>
      </ul>
      <RouterLink to="/fire-goals/stress-test" class="plan-summary__link">Open stress test</RouterLink>
    </div>
  </div>
</template>

<style scoped>
.plan-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
  padding: 16px 16px 0;
}
.plan-summary__card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
}
.plan-summary__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  border-radius: 14px;
}
.plan-summary__tile--blue {
  background: linear-gradient(140deg, #2f7bff, #1442c4);
}
.plan-summary__tile--amber {
  background: linear-gradient(140deg, #f59e0b, #c2620a);
}
.plan-summary__k,
.plan-summary__s {
  font-size: 13px;
  color: var(--text-secondary);
}
.plan-summary__v {
  font-family: var(--font-display);
  font-size: 30px;
  font-weight: 800;
  line-height: 1.15;
}
.plan-summary__step {
  font-size: 16px;
  font-weight: var(--weight-bold);
}
.plan-summary__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: var(--weight-bold);
  text-decoration: underline;
  cursor: pointer;
}
.plan-summary__warn {
  grid-column: 1 / -1;
  padding: 14px 16px 6px;
  border-radius: var(--radius-md);
  background: #fff1d6;
  color: #7a4300;
  font-size: 14px;
}
.plan-summary__warn ul {
  margin: 6px 0 0;
  padding-left: 20px;
}
</style>
