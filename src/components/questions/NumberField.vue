<script setup lang="ts">
defineProps<{ modelValue: number; label: string; testid: string; suffix?: string }>();
const emit = defineEmits<{ (e: "update:modelValue", value: number): void }>();
</script>

<template>
  <v-text-field
    :model-value="modelValue || null"
    :label="label"
    :suffix="suffix"
    type="number"
    min="0"
    variant="outlined"
    density="comfortable"
    hide-details
    :data-testid="testid"
    @update:model-value="emit('update:modelValue', Number($event) || 0)"
  />
</template>
