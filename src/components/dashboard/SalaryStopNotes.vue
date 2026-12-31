<script setup lang="ts">
/** The partner-salary caveat that sits beside the FIRE date it qualifies. */
import { RouterLink } from "vue-router";
import type { useFireDerive } from "@/lib/useFireDerive";

defineProps<{
  stops: ReturnType<typeof useFireDerive>["salaryStops"]["value"];
  planReaches: boolean;
  /** How to refer to the date, where more than one date is on screen. */
  dateName?: string;
}>();
</script>

<template>
  <div class="salary-stops">
    <p v-for="stop in stops" :key="stop.memberId" data-testid="fire-hero-salary-stop">
      <template v-if="stop.chosenAge !== undefined">
        <b>{{ stop.name || "Your partner" }}'s</b> salary is counted until age {{ stop.stopAge }}, though
        their <RouterLink to="/profile">retirement age</RouterLink> is {{ stop.chosenAge }}. If they really
        stop at {{ stop.chosenAge }}, <template v-if="planReaches">{{ dateName ?? "this FIRE date" }} is hopeful and the real one
        would be later</template><template v-else>you are further from FIRE than this shows</template>.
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
</style>
