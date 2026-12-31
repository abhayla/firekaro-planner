/** F10: what the after-job health premium does to the plan, against not counting it. */
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { derive } from "@/lib/derive";
import { chartFamilyPremium, estimatedFamilyPremium } from "@/lib/health-after-job";
import { todayIsoLocal } from "@/lib/as-of-date";

/** "about 7 months", "about 1 year", "about 5 years". */
export function aboutHowLong(months: number): string {
  if (months < 12) return `about ${months} ${months === 1 ? "month" : "months"}`;
  const years = Math.round(months / 12);
  return `about ${years} ${years === 1 ? "year" : "years"}`;
}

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
    const years = withIt.yearsToRegular - without.yearsToRegular;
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
      months: Number.isFinite(years) ? Math.max(0, Math.round(years * 12)) : null,
      unreachable: !Number.isFinite(withIt.yearsToRegular),
      alreadyUnreachable: !Number.isFinite(without.yearsToRegular),
    };
  });

  return { typed, estimate, premium, fromOwn, effect };
}
