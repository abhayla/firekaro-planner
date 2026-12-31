<script setup lang="ts">
/** The partner-salary caveat that sits beside the FIRE date it qualifies. */
import { computed } from "vue";
import { RouterLink } from "vue-router";
import type { useFireDerive } from "@/lib/useFireDerive";
import { useUiStore } from "@/stores/ui";

type Stops = ReturnType<typeof useFireDerive>["salaryStops"]["value"];
const props = defineProps<{
  stops: Stops;
  planReaches: boolean;
  /** How to refer to the date, where more than one date is on screen. */
  dateName?: string;
}>();
const ui = useUiStore();

/** New partners once got 50 without being asked, so a saved 50 is checked with the user. */
const UNASKED_DEFAULT_AGE = 50;
const isUnasked = (stop: Stops[number]) =>
  stop.chosenAge === UNASKED_DEFAULT_AGE && stop.stopAge === UNASKED_DEFAULT_AGE;
const shown = computed(() =>
  props.stops.filter((s) => !(isUnasked(s) && ui.confirmedStopAges.includes(`${s.memberId}:${s.stopAge}`))),
);
</script>

<template>
  <div class="salary-stops">
    <p v-for="stop in shown" :key="stop.memberId" data-testid="fire-hero-salary-stop">
      <template v-if="isUnasked(stop)">
        <b>{{ stop.name || "Your partner" }}'s</b> salary is counted until {{ stop.stopAge }}. Is that right?
        <button type="button" class="salary-stops__action" data-testid="salary-stop-confirm" @click="ui.confirmStopAge(stop.memberId, stop.stopAge)">Yes</button>
        <RouterLink to="/profile" class="salary-stops__action">Change</RouterLink>
      </template>
      <template v-else-if="stop.chosenAge === undefined">
        No retirement age is set for <b>{{ stop.name || "your partner" }}</b>, so their salary is counted
        to {{ stop.stopAge }}. <RouterLink to="/profile">Set it</RouterLink>.
      </template>
      <template v-else-if="stop.chosenAge < stop.stopAge">
        <b>{{ stop.name || "Your partner" }}'s</b> retirement age of {{ stop.chosenAge }} has passed; we
        count one more year, to {{ stop.stopAge }}. <RouterLink to="/profile">Change it</RouterLink>.
      </template>
      <template v-else>
        <b>{{ stop.name || "Your partner" }}'s</b> salary is counted only until age {{ stop.stopAge
        }}<template v-if="planReaches">, so {{ dateName ?? "your FIRE date" }} can be later than if it continued</template>. If
        they will work longer,
        <RouterLink to="/profile">change their retirement age</RouterLink>.
      </template>
    </p>
  </div>
</template>

<style scoped>
.salary-stops p {
  font-size: var(--type-xs, 12px);
  color: var(--text-secondary);
  margin: 2px 0 0;
}
.salary-stops p + p {
  margin-top: 6px;
}
.salary-stops__action {
  margin-left: 6px;
  font: inherit;
  font-weight: 600;
  color: inherit;
  text-decoration: underline;
  cursor: pointer;
}
</style>
