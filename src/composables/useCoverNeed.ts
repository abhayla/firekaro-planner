import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { todayIsoLocal } from "@/lib/as-of-date";
import { healthCover, lifeCoverNeeds } from "@/lib/cover-need";

/** Every insurance screen reads the same figures, so they cannot differ. */
export function useCoverNeed() {
  const household = useHouseholdStore();
  const ui = useUiStore();
  const needs = computed(() => lifeCoverNeeds(household.data, new Date(todayIsoLocal()), ui.currentFY));
  const health = computed(() => healthCover(household.data, new Date(todayIsoLocal())));
  return { needs, health };
}
