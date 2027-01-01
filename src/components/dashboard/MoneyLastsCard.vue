<script setup lang="ts">
/**
 * MoneyLastsCard — "does your money last?" answered from the money the household is on course to
 * hold at the stop age, never from the FIRE target. When it runs short, one change that fixes it.
 * Decision support, not advice.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatINRCompact } from "@/lib/formatters";
import { planYearOf } from "@/lib/derive";
import { todayIsoLocal } from "@/lib/as-of-date";
import { paidGoalWhen } from "@/lib/goal-due";
import { useHouseholdStore } from "@/stores/household";
import { useFireDerive } from "@/lib/useFireDerive";
import { moneyFixes, previewFix, type MoneyFix } from "@/lib/money-fix";
import { moneyLastsSentence } from "@/lib/money-lasts-line";
import { rateTable } from "@/lib/rate-table";
import { useMoneyLasts } from "@/lib/useMoneyLasts";

const { atFire, stopAge, input, money, lasts, home } = useMoneyLasts();
const fire = useFireDerive();
const household = useHouseholdStore();


const hasEpf = computed(() => household.data.investments.some((i) => i.type === "EPF_VPF"));
const planToAge = computed(() => money.value.anchorAge + money.value.endYear);
const shortAt = computed(() => lasts.value.steadyRunsOutAge);
const state = computed(() => {
  if (lasts.value.status !== "ok") return lasts.value.status;
  if (shortAt.value === null) return "lasts";
  return shortAt.value < stopAge.value ? "short-before-stop" : "short";
});
/** Why the money runs out while still working: the monthly gap that year, or a goal falling due. */
const beforeStopReason = computed(() => {
  const year = (shortAt.value ?? 0) - money.value.anchorAge;
  const gap = money.value.spendAt(year) / 12;
  const goal = money.value.goals.some((g) => g.year === year);
  const spending = `you would be spending about ${formatINRCompact(gap)} a month more than comes in`;
  if (gap >= 500 && goal) return `That year a planned goal falls due, and ${spending}.`;
  if (gap >= 500) return `By then ${spending}. Closing that gap is the change to make first.`;
  if (goal) return "A planned goal falls due that year, and the money open to you does not cover it.";
  return "The money open to you by then does not cover what is due that year.";
});

// Finding the change runs the plan many times over, so it waits until the card is on screen.
const fixes = ref<MoneyFix[]>([]);
const looking = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => (state.value === "short" ? JSON.stringify(input.value) : null),
  (key) => {
    clearTimeout(timer);
    fixes.value = [];
    looking.value = key !== null;
    if (key === null) return;
    timer = setTimeout(() => {
      fixes.value = moneyFixes(input.value);
      looking.value = false;
    }, 50);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));

// The FIRE number may be called a cushion only when that amount itself lasts, both ways.
// It runs the plan again, so it waits until the card is on screen.
const numberKeepsCushion = ref(false);
let cushionTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => (state.value === "lasts" || state.value === "short" ? JSON.stringify(input.value) : null),
  (key) => {
    clearTimeout(cushionTimer);
    numberKeepsCushion.value = false;
    if (key === null) return;
    cushionTimer = setTimeout(() => {
      const used = rateTable(input.value, { usedOnly: true }).rows.find((r) => r.used);
      numberKeepsCushion.value = used?.lasts != null && used.lasts.steady === null && used.lasts.badStart === null;
    }, 50);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(cushionTimer));

const monthlySpend = computed(() => money.value.spendAt(money.value.workStopsYear) / 12);
/** Shown only when the money is priced at the stop, not followed there year by year. */
const haveAtStop = computed(() =>
  money.value.stopYear === money.value.workStopsYear ? money.value.haveAtStop : null,
);

const headline = computed(() => {
  switch (state.value) {
    case "lasts":
      // A plan that a fall at the start would break is not a plain yes.
      return `${badStartFails.value ? "Only if markets behave" : "Yes"}. If you stop at ${stopAge.value}, your money lasts to ${planToAge.value} in steady markets.`;
    case "short":
      return `No. If you stop at ${stopAge.value}, your money runs out at ${shortAt.value}.`;
    case "short-before-stop":
      return `No. Your money runs out at ${shortAt.value}, while you are still working.`;
    case "past-plan":
      return `Your plan ends at ${planToAge.value}. Choose an earlier stop age.`;
    case "no-spending":
      return "Add your monthly expenses to see how long your money lasts.";
    default:
      return "We cannot work this out from the figures entered.";
  }
});
const badStartFails = computed(() => lasts.value.badStartRunsOutAge !== null);
const badStart = computed(() => {
  const age = lasts.value.badStartRunsOutAge;
  if (state.value !== "lasts" && state.value !== "short") return "";
  // A fall that comes after the money has gone adds nothing.
  if (age === null) return "It still lasts after a bad start: a 30% fall in shares as you stop.";
  return `After a bad start, a 30% fall in shares as you stop, it would run out at ${age}.`;
});
const spendingNow = computed(() => home.value.annualExpensesToday / 12);
function sentence(f: MoneyFix): string {
  const until = `to ${planToAge.value} in steady markets`;
  // Today's saving is already all that is left over, so more of it comes out of spending.
  if (f.kind === "save-more") {
    const left = spendingNow.value - f.monthlyMore;
    const from = left > 0 ? ` (${formatINRCompact(spendingNow.value)} a month now, ${formatINRCompact(left)} until you stop)` : "";
    return `Spending ${formatINRCompact(f.monthlyMore)} a month less from now${from}, and saving it, would make it last ${until}.`;
  }
  if (f.kind === "stop-later") return `Stopping at ${f.age} instead would make it last ${until}.`;
  return `Spending ${formatINRCompact(f.monthlySpend)} a month instead of ${formatINRCompact(f.monthlyPlanned)} from then would make it last ${until}.`;
}
// "Try it" shows the answer with one change made, without saving anything.
const tried = ref<number | null>(null);
watch(fixes, () => (tried.value = null));
const shownFixes = computed(() => fixes.value.map((f) => ({ text: sentence(f), fix: f })));
const preview = computed(() => {
  const fix = tried.value === null ? undefined : fixes.value[tried.value];
  if (!fix) return "";
  const result = previewFix(input.value, fix);
  if (result.status !== "ok") return "";
  return moneyLastsSentence({
    stopAge: fix.kind === "stop-later" ? fix.age : stopAge.value,
    planToAge: planToAge.value,
    stopNow: atFire.value && fix.kind !== "stop-later",
    steadyRunsOutAge: result.steadyRunsOutAge,
    badStartRunsOutAge: result.badStartRunsOutAge,
  });
});

const ageIn = (year: number) => money.value.anchorAge + year;
const thisYear = new Date().getFullYear();
// Goal offsets count from the kernel's year.
const planYear = computed(() => planYearOf(household.data, todayIsoLocal(), thisYear));
/**
 * The largest one-off goals behind the answer, each at its own cost in today's prices. The amount the
 * calculation takes also holds selling tax and lost growth, so it is not quoted as the goal.
 */
const bigGoals = computed(() =>
  [...money.value.paidGoals.map((g) => ({ ...g, paid: true })), ...money.value.goals.map((g) => ({ ...g, paid: false }))]
    .filter((g) => (g.todayAmount ?? 0) > 0 && g.year < money.value.endYear)
    .sort((a, b) => (b.todayAmount ?? 0) - (a.todayAmount ?? 0))
    .map((g) => ({
      label: g.label || "A planned goal",
      cost: g.todayAmount ?? 0,
      // One due while still working is counted against this money at the stop.
      when: g.paid
        ? paidGoalWhen(planYear.value, g.year, fire.goalShortfalls.value)
        : g.year < money.value.workStopsYear
          ? `due ${planYear.value + g.year}, before you stop, and counted against this money`
          : `due ${planYear.value + g.year}, at ${ageIn(g.year)}`,
    })),
);
/** Money counted in the total that cannot be spent at the stop, by the age it opens. */
const locked = computed(() => {
  const rows = new Map<string, { age: number; property: boolean; amount: number }>();
  for (const p of money.value.pots) {
    if (!(p.opensYear > money.value.stopYear && p.valueAtStop > 0)) continue;
    const age = ageIn(p.opensYear);
    const key = `${age}-${p.property === true}`;
    const row = rows.get(key) ?? { age, property: p.property === true, amount: 0 };
    rows.set(key, { ...row, amount: row.amount + p.valueAtStop });
  }
  return [...rows.values()].sort((a, b) => a.age - b.age);
});
const answered = computed(() => ["lasts", "short", "short-before-stop"].includes(state.value));
const tone = computed(() => {
  if (!answered.value) return "info";
  if (state.value !== "lasts") return "error";
  return lasts.value.badStartRunsOutAge === null ? "success" : "warning";
});
</script>

<template>
  <v-card variant="outlined" class="money-card pa-5 mb-4" data-testid="money-lasts" :data-state="state">
    <div class="d-flex align-center mb-3">
      <v-icon icon="mdi-timer-sand" color="primary" size="26" class="mr-2" />
      <h3 class="money-card__eyebrow">Does your money last?</h3>
    </div>

    <v-alert :type="tone" variant="tonal" density="comfortable" class="mb-3" data-testid="money-lasts-verdict">
      <div class="money-card__headline">{{ headline }}</div>
      <div v-if="badStart" class="text-body-2 mt-1" data-testid="money-lasts-bad-start">{{ badStart }}</div>
      <template v-if="state === 'short'">
        <div v-if="!shownFixes.length" class="text-body-2 font-weight-medium mt-2" data-testid="money-lasts-fix">
          {{ looking ? "Looking for the change that would fix it…" : "No single change is enough on its own." }}
        </div>
        <template v-else>
          <div class="text-body-2 font-weight-medium mt-2" data-testid="money-lasts-fix">
            {{ shownFixes[0].text }}
            <v-btn size="small" variant="outlined" class="ml-1" data-testid="money-lasts-try-0" @click="tried = tried === 0 ? null : 0">
              {{ tried === 0 ? "Hide" : "Try it" }}
            </v-btn>
          </div>
          <div v-if="tried === 0 && preview" class="text-body-2 mt-1" data-testid="money-lasts-preview">
            With this change. {{ preview }} Nothing is saved.
          </div>
          <details v-if="shownFixes.length > 1" class="text-body-2 mt-1" data-testid="money-lasts-other">
            <summary>Or change something else</summary>
            <template v-for="(other, i) in shownFixes.slice(1)" :key="other.text">
              <div class="mt-1">
                {{ other.text }}
                <v-btn size="small" variant="outlined" class="ml-1" :data-testid="`money-lasts-try-${i + 1}`" @click="tried = tried === i + 1 ? null : i + 1">
                  {{ tried === i + 1 ? "Hide" : "Try it" }}
                </v-btn>
              </div>
              <div v-if="tried === i + 1 && preview" class="mt-1" data-testid="money-lasts-preview">
                With this change. {{ preview }} Nothing is saved.
              </div>
            </template>
          </details>
        </template>
      </template>
      <div
        v-if="state === 'short-before-stop'"
        class="text-body-2 font-weight-medium mt-2"
        data-testid="money-lasts-fix"
      >
        {{ beforeStopReason }}
      </div>
    </v-alert>

    <details
      v-if="(state === 'lasts' || state === 'short') && (bigGoals.length || locked.length)"
      class="text-body-2 mb-2"
      data-testid="money-lasts-drains"
    >
      <summary>Goals and locked money</summary>
      <div v-for="(g, i) in bigGoals.slice(0, 5)" :key="i" class="mt-1">
        {{ g.label }}: {{ formatINRCompact(g.cost) }} at today's prices, {{ g.when }}
      </div>
      <div v-if="bigGoals.length > 5" class="mt-1">and {{ bigGoals.length - 5 }} smaller goals</div>
      <div v-for="row in locked" :key="`${row.age}-${row.property}`" class="mt-1">
        <template v-if="row.property">
          {{ formatINRCompact(row.amount) }} is property, counted as sold when you are {{ row.age }}
        </template>
        <template v-else>{{ formatINRCompact(row.amount) }} is locked until you are {{ row.age }}</template>
      </div>
    </details>

    <p v-if="state === 'lasts' || state === 'short'" class="text-body-2 text-medium-emphasis mb-0">
      <template v-if="haveAtStop !== null">
        You are on course to have {{ formatINRCompact(haveAtStop) }} at {{ stopAge }}.
      </template>
      It has to pay about {{ formatINRCompact(monthlySpend) }} a month from then, your planned goals and
      the tax on taking it out. Money for a medical shock is kept aside. EPF and PPF count only once they
      open.<template v-if="hasEpf"> PF taken out before five years of service is taxable; that tax is not counted here.</template> All amounts are in today's rupees.<template v-if="numberKeepsCushion">
        Your FIRE number asks for more than lasting to {{ planToAge }}: it keeps a cushion for bad years and a
        longer life.</template
      >
    </p>
  </v-card>
</template>

<style scoped>
.money-card {
  border-color: var(--border-subtle);
}
.money-card__eyebrow {
  font-family: var(--font-display);
  font-size: var(--type-lg);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}
.money-card__headline {
  font-family: var(--font-display);
  font-size: 1.05rem;
  font-weight: var(--weight-semibold);
  line-height: 1.3;
}
</style>
