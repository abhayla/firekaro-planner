<script setup lang="ts">
/** The condition a FIRE date rests on. Shown beside every date; renders nothing when none applies. */
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useUiStore } from "@/stores/ui";
import { dateConditionText } from "@/lib/date-condition";

const fire = useFireDerive();
const ui = useUiStore();
const text = computed(() =>
  fire.dateCondition.value ? dateConditionText(fire.dateCondition.value) : null,
);
</script>

<template>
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
.date-condition__headline {
  font-weight: 700;
}
</style>
