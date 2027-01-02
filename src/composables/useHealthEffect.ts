/** F10: what the after-job health premium does to the plan, against not counting it. */
import { isAnswerAge } from "@/lib/latest-stop-age";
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
      isAnswerAge(k.householdFireAge, k.planToAge, k.anchorAge, k.olderAgeShift) ? k.householdFireAge : null;
    const [ageWith, ageWithout] = [age(withIt), age(without)];
    return {
      planToAge: withIt.planToAge,
      ageWith,
      ageWithout,
    };
  });

  /** The ages here leave out any What-If move, so they must say so while one is on. */
  const movesOn = computed(() => ui.whatIfLevers.length > 0);

  return { movesOn, typed, estimate, premium, fromOwn, effect };
}
