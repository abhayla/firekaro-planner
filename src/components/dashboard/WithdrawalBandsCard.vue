<script setup lang="ts">
/**
 * WithdrawalBandsCard (#obj-4) — the post-FIRE "how much can I safely withdraw this year?"
 * surface. Turns the pure {@link safeWithdrawalBands} accessor (which REUSES the existing
 * Floor/Ceiling rule) into an honest, plain-language safe range for the retiree.
 *
 * Coherence (rule 26 / #20): the corpus + SWR fed in are the headline's own
 * `fireWithdrawableCorpus` + `effectiveSWR`, evaluated in the real frame (inflation 0) — never
 * a parallel computation. For a household still accumulating, the current corpus would understate
 * the band, so we show an HONEST forward preview at the FIRE number instead of a misleading
 * small number. Decision-support, never advice.
 */
import { isAnswerAge } from "@/lib/latest-stop-age";
import { computed } from "vue";
import { safeWithdrawalBands } from "@/lib/decumulation";
import { yearlyLivingNeed } from "@/lib/money-at-stop";
import { useMoneyLasts } from "@/lib/useMoneyLasts";
import { formatINRCompact } from "@/lib/formatters";
import { isReached } from "@/lib/stress-test";

// The same household figures as the card above, whoever is being viewed.
const { atFire, planAge, home, planRun, planParts, datePlan, money } = useMoneyLasts();

const corpusNow = computed(() => home.value.fireWithdrawableCorpus);
const planReaches = computed(() =>
  isReached(home.value.yearsToRegular, home.value.planToAge - home.value.anchorAge),
);
// Drawing this year starts today; otherwise the amounts are those of the page's stop age.
const parts = computed(() =>
  atFire.value ? datePlan.value.regularTargetComponentsRealAt(0) : planParts.value,
);
const fireNumber = computed(() => parts.value.total ?? 0);
const swr = computed(() => (atFire.value ? datePlan.value : planRun.value).tableSWR ?? 0);
/** Today's pace gets there later than the age these amounts are priced at. */
const laterDate = computed(() => {
  const age = home.value.householdFireAge;
  return isAnswerAge(age, home.value.planToAge, home.value.anchorAge, home.value.olderAgeShift) && planReaches.value && age > planAge.value ? age : null;
});
const isPreview = computed(() => !atFire.value && fireNumber.value > 0);

// Only the part of the FIRE number that pays for living is drawn down yearly. Money set aside for
// family goals and medical shocks has its own use, so drawing a share of it would overstate.
const livingNumber = computed(() => parts.value.base ?? 0);
const setAside = computed(() => Math.max(0, fireNumber.value - livingNumber.value));

// The corpus the bands are evaluated on: the real one once at FIRE; while still accumulating, what
// the household is on course to hold, never more than the target pays for living.
const onCourse = computed(() => money.value.haveAtStop);
const evalCorpus = computed(() =>
  atFire.value
    ? Math.max(0, corpusNow.value - setAside.value)
    : Math.max(0, Math.min(livingNumber.value, onCourse.value - setAside.value)),
);

// A household on course for more than the living part of its FIRE number draws on that part only.
const capped = computed(() => !atFire.value && livingNumber.value < onCourse.value - setAside.value);

const bands = computed(() =>
  safeWithdrawalBands({ corpus: evalCorpus.value, swr: swr.value, inflation: 0 }),
);

// Where income will not cover spending before the stop, there is no sum at the stop to draw on.
const drawnBeforeStop = computed(() => !atFire.value && money.value.stopYear !== money.value.workStopsYear);
/** Why no range can be shown although there is a FIRE number. */
const noRange = computed(() => {
  if (fireNumber.value <= 0) return null;
  if (drawnBeforeStop.value) return "You spend more than comes in before you stop, so there is no range to show yet.";
  if (livingNumber.value > 0 && evalCorpus.value <= 0) {
    return "What you are on course to hold is all taken by family goals, medical shocks and health insurance, so there is no range to show.";
  }
  return null;
});

const yearlyNeed = computed(() => yearlyLivingNeed(money.value));
const fallsShort = computed(() => yearlyNeed.value - bands.value.suggested >= 10_000);

const plannable = computed(() => !drawnBeforeStop.value && evalCorpus.value > 0 && swr.value > 0 && bands.value.suggested > 0);
// data-state reflects the ACTUAL rendered state (unplannable when there's no FIRE number yet).
const dataState = computed(() => (!plannable.value ? "unplannable" : atFire.value ? "at-fire" : "preview"));
</script>

<template>
  <v-card
    variant="outlined"
    class="bands-card pa-5 mb-4"
    data-testid="withdrawal-bands"
    :data-state="dataState"
  >
    <div class="d-flex align-center mb-3">
      <v-icon icon="mdi-cash-multiple" color="fire-green" size="26" class="mr-2" />
      <h3 class="bands-card__eyebrow flex-grow-1">Your safe withdrawal range</h3>
      <v-chip
        v-if="bands.triggered !== 'none'"
        size="small"
        :color="bands.triggered === 'floor' ? 'warning' : 'success'"
        variant="tonal"
        :data-testid="`withdrawal-bands-${bands.triggered}`"
      >
        {{ bands.triggered === "floor" ? "Floor triggered" : "Ceiling capped" }}
      </v-chip>
    </div>

    <!-- Unplannable: no FIRE number yet. -->
    <v-alert
      v-if="!plannable"
      type="info"
      variant="tonal"
      density="comfortable"
      data-testid="withdrawal-bands-unplannable"
    >
      <div class="bands-card__headline">We can't show a safe range yet.</div>
      <div v-if="noRange" class="text-body-2 mt-1">{{ noRange }}</div>
      <div v-else class="text-body-2 mt-1">
        Add your income, expenses and investments so we can compute your FIRE number — then the safe
        withdrawal range follows from it.
      </div>
    </v-alert>

    <template v-else>
      <v-alert
        :type="atFire ? 'success' : 'info'"
        variant="tonal"
        density="comfortable"
        class="mb-3"
        data-testid="withdrawal-bands-range"
      >
        <div v-if="isPreview" class="bands-card__preview-label text-caption text-medium-emphasis mb-1">
          Preview for stopping at {{ planAge }}: your FIRE number then is ~{{ formatINRCompact(fireNumber) }}
          in today's rupees<template v-if="onCourse < fireNumber">, and you are on course for ~{{ formatINRCompact(onCourse) }}</template>.<template v-if="laterDate"> At today's pace you get there at {{ laterDate }}.</template><template
            v-else-if="!planReaches"> At today's pace you do not reach it.</template>
        </div>
        <div class="bands-card__headline">
          Withdraw
          <span class="bands-card__band">{{ formatINRCompact(bands.floor) }}–{{ formatINRCompact(bands.ceiling) }}</span>
          {{ isPreview ? "a year" : "this year" }} for living costs
        </div>
        <div class="text-body-2 mt-1">
          Suggested draw <strong>{{ formatINRCompact(bands.suggested) }}</strong> ·
          {{ (swr * 100).toFixed(2) }}% of {{ formatINRCompact(evalCorpus) }}, before tax.
          <span v-if="capped" data-testid="withdrawal-bands-set-aside">
            That is the part of your FIRE number that pays for living<template v-if="setAside >= 1000">; another
            {{ formatINRCompact(setAside) }} of it is for family goals, medical shocks and health insurance</template>.
          </span>
          <span v-else-if="setAside >= 1000" data-testid="withdrawal-bands-set-aside">
            That is what is left after {{ formatINRCompact(setAside) }} is set aside for family goals, medical shocks and
            health insurance.
          </span>
        </div>
        <div v-if="fallsShort" class="text-body-2 font-weight-medium mt-1" data-testid="withdrawal-bands-short">
          The suggested draw is less than your living costs<template v-if="!atFire"> would be from then</template>, before
          health insurance.
        </div>
      </v-alert>

      <div class="bands-card__explain d-flex align-start">
        <v-icon icon="mdi-information-outline" size="18" class="mr-2 mt-1 flex-shrink-0" color="primary" />
        <span class="text-body-2 text-medium-emphasis">
          The <strong>floor</strong> is the lower guide to drop to in a down year; the
          <strong>ceiling</strong> is the most to take when the corpus runs healthy. Staying inside the
          band is what keeps the corpus lasting — it's a guide, not a rule you've set.
        </span>
      </div>
    </template>

    <p class="bands-card__disclaimer text-caption text-medium-emphasis mt-4 mb-0">
      Decision support, not advice — this shows a research-grounded safe range, never an instruction on
      what to spend.
    </p>
  </v-card>
</template>

<style scoped>
.bands-card {
  border-color: var(--border-subtle);
}
.bands-card__eyebrow {
  font-family: var(--font-display);
  font-size: var(--type-lg);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}
.bands-card__headline {
  font-family: var(--font-display);
  font-size: 1.05rem;
  font-weight: var(--weight-semibold);
  line-height: 1.3;
}
.bands-card__band {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.bands-card__disclaimer {
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--space-2);
}
</style>
