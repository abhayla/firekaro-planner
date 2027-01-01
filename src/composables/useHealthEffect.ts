/** F10: what the after-job health premium does to the plan, against not counting it. */
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive } from "@/lib/derive";
import { chartFamilyPremium, estimatedFamilyPremium } from "@/lib/health-after-job";
import { todayIsoLocal } from "@/lib/as-of-date";

export function useHealthEffect() {
  const household = useHouseholdStore();
  const assumptions = useAssumptionsStore();
  const ui = useUiStore();
  const year = new Date().getFullYear();

  // Blank means the estimate, 0 means the user chose not to count it.
  const typed = computed(() => household.data.healthPremiumAfterJob);
  const estimate = computed(() => estimatedFamilyPremium(household.data, year));
  const premium = computed(() => typed.value ?? estimate.value);
  /** Nothing typed, and what the family pays today is more than the chart. */
  const fromOwn = computed(
    () => typed.value === undefined && estimate.value > chartFamilyPremium(household.data, year),
  );

  const kernel = (healthPremiumAfterJob: number) =>
    derive(
      { ...household.data, healthPremiumAfterJob },
      assumptions.values,
      {
        isFamilyView: ui.isFamilyView,
        viewingMemberId: ui.viewingMemberId,
        currentFY: ui.currentFY,
        asOfDate: todayIsoLocal(),
      },
      { currentYear: year },
    );

  const effect = computed(() => {
    if (!(premium.value > 0)) return null;
    const withIt = kernel(premium.value);
    const without = kernel(0);
    // The ages the dashboard prints, and none past the plan-to age.
    const age = (k: typeof withIt) =>
      k.householdFireAge != null && k.householdFireAge <= k.planToAge ? k.householdFireAge : null;
    const [ageWith, ageWithout] = [age(withIt), age(without)];
    // The sum needed on the day work stops, not if it stopped today.
    const stopIn = Number.isFinite(withIt.yearsToRegular)
      ? withIt.yearsToRegular
      : Math.max(0, withIt.targetRetirementAge - withIt.anchorAge);
    return {
      extra: withIt.healthPremiumReserveAt(stopIn),
      yearlyThen: withIt.extraHealthPremiumAt(stopIn),
      planToAge: withIt.planToAge,
      // Rounded up like the headline age.
      stopAge: withIt.anchorAge + Math.ceil(stopIn),
      ageWith,
      ageWithout,
    };
  });

  /** The ages here leave out any What-If move, so they must say so while one is on. */
  const movesOn = computed(() => ui.whatIfLevers.length > 0);

  return { movesOn, typed, estimate, premium, fromOwn, effect };
}
