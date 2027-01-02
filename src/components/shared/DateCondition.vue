<script setup lang="ts">
/** The condition a FIRE date rests on. Shown beside every date; renders nothing when none applies. */
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useUiStore } from "@/stores/ui";
import { dateConditionText } from "@/lib/date-condition";
import { askedProperties, propertyAssumptionText } from "@/lib/let-property";
import { useHouseholdStore } from "@/stores/household";

const fire = useFireDerive();
const ui = useUiStore();
const text = computed(() =>
  fire.dateCondition.value ? dateConditionText(fire.dateCondition.value) : null,
);
// What was taken for a property the user has not answered about.
const household = useHouseholdStore();
const property = computed(() =>
  fire.propertyAssumed.value ? propertyAssumptionText(household.data, fire.propertyAssumed.value) : null,
);
// A rent that names no property is put right on the rent itself.
const answerAt = computed(() =>
  askedProperties(household.data.investments).some((i) => !i.whenYouStop)
    ? "/investments"
    : "/income/other-sources",
);
</script>

<template>
  <div v-if="property" class="date-condition" data-testid="property-assumption">
    <div class="text-body-2">
      {{ property }} <RouterLink :to="answerAt">Tell us</RouterLink>
    </div>
  </div>
  <div v-if="text" class="date-condition" data-testid="date-condition">
    <div class="date-condition__headline"><template v-if="ui.viewingMemberId">Whole household: </template>{{ text.headline }}</div>
    <div class="text-body-2">{{ text.detail }}</div>
  </div>
</template>

<style scoped>
.date-condition {
  border-left: 4px solid rgb(var(--v-theme-warning));
  padding: 6px 12px;
  margin: 8px 0;
  text-align: left;
}
/* The card behind can be dark blue, where the theme's link colour does not show. */
.date-condition a {
  color: inherit;
  text-decoration: underline;
}
.date-condition__headline {
  font-weight: 700;
}
</style>
