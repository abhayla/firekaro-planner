<script setup lang="ts">
import type { Investment } from "@/types/household";

defineProps<{ modelValue: Investment["whenYouStop"] | null }>();
defineEmits<{ "update:modelValue": [value: Investment["whenYouStop"]] }>();

const ITEMS = [
  { value: "Sell", title: "Sell it" },
  { value: "Keep", title: "Keep it for the rent" },
];
</script>

<template>
  <v-select
    :model-value="modelValue"
    :items="ITEMS"
    item-title="title"
    item-value="value"
    label="When you stop working, will you sell this property, or keep it for the rent?"
    placeholder="Not decided"
    hint="Until you answer, the plan uses whichever gives the later date."
    persistent-hint
    clearable
    density="compact"
    data-testid="sell-or-keep-select"
    @update:model-value="(v) => $emit('update:modelValue', v ?? undefined)"
  />
</template>
