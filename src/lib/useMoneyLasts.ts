/**
 * How long the household's own money lasts if it stops at the page's stop age, or today once the
 * money is already there. Household view.
 */
import { computed, type ComputedRef } from "vue";
import { todayIsoLocal } from "@/lib/as-of-date";
import { derive } from "@/lib/derive";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { moneyAtStop, type MoneyAtStopInput } from "@/lib/money-at-stop";
import { moneyLastsSentence, runOutCause } from "@/lib/money-lasts-line";
import { formatINRCompact } from "@/lib/formatters";
import { useFireDerive } from "@/lib/useFireDerive";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";

export function useMoneyLasts() {
  const fire = useFireDerive();
  const household = useHouseholdStore();
  const assumptions = useAssumptionsStore();
  const ui = useUiStore();

  // Worked out for the whole household whoever is being viewed, so "Viewing as" moves nothing.
  const lens = () => ({
    isFamilyView: false,
    viewingMemberId: null,
    currentFY: ui.currentFY,
    asOfDate: todayIsoLocal(),
  });
  const year = () => new Date().getFullYear();
  const home = computed(() => derive(household.data, assumptions.values, lens(), { currentYear: year() }));
  const anchorAge = computed(() => Math.round(home.value.anchorAge));
  /** The age the page prices: the FIRE screen's slider, else the saved plan, never one passed. */
  const planAge = computed(() => {
    const chosen = ui.whatIfTargetAge ?? home.value.targetRetirementAge;
    return Math.max(Number.isFinite(chosen) && chosen > 0 ? Math.round(chosen) : 50, anchorAge.value);
  });
  const planRun = computed(() =>
    derive(household.data, assumptions.values, lens(), {
      currentYear: year(),
      targetRetirementAge: planAge.value,
      npsExitYears: planAge.value - anchorAge.value,
    }),
  );
  const planParts = computed(() =>
    planRun.value.regularTargetComponentsRealAt(planAge.value - anchorAge.value),
  );
  const datePlan = computed(() => home.value.latePlan ?? home.value);

  const atFire = computed(() => {
    const have = home.value.fireWithdrawableCorpus;
    const need = datePlan.value.fireNumber;
    return (
      have > 0 &&
      need > 0 &&
      home.value.yearsToRegular <= 0 &&
      !fire.dateCondition.value &&
      have >= Math.max(need, planParts.value.total)
    );
  });
  const stopAge = computed(() => (atFire.value ? anchorAge.value : planAge.value));

  const input: ComputedRef<MoneyAtStopInput> = computed(() => ({
    snapshot: household.data,
    assumptions: assumptions.values,
    lens: lens(),
    currentYear: year(),
    stopAge: stopAge.value,
  }));
  const money = computed(() => moneyAtStop(input.value));
  const lasts = computed(() => howLongMoneyLasts(money.value));

  const line = computed(() =>
    lasts.value.status !== "ok"
      ? ""
      : moneyLastsSentence({
          stopAge: stopAge.value,
          planToAge: money.value.anchorAge + money.value.endYear,
          stopNow: atFire.value,
          steadyRunsOutAge: lasts.value.steadyRunsOutAge,
          badStartRunsOutAge: lasts.value.badStartRunsOutAge,
          cause:
            lasts.value.steadyRunsOutAge == null
              ? ""
              : runOutCause({
                  anchorAge: money.value.anchorAge,
                  runsOutAge: lasts.value.steadyRunsOutAge,
                  stopYear: money.value.stopYear,
                  goals: money.value.goals,
                  pots: money.value.pots,
                  money: formatINRCompact,
                }),
        }),
  );

  return { atFire, stopAge, planAge, home, planRun, planParts, datePlan, input, money, lasts, line };
}
