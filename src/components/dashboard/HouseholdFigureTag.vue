<script setup lang="ts">
/** Under "Viewing as <member>", marks the card below it as a household figure. Silent otherwise. */
import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";

const fire = useFireDerive();
const headline = computed(() => fire.heroHeadline.value);
</script>

<template>
  <div v-if="headline.isMember" class="household-tag mb-1" data-testid="household-figure-tag">
    <v-chip size="small" variant="tonal" color="info" prepend-icon="mdi-home-account" class="h-auto py-1 text-wrap">
      Whole household, not {{ headline.memberName }} alone
    </v-chip>
  </div>
</template>
