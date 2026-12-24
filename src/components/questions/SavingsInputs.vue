<script setup lang="ts">
import LakhInput from "@/components/quick/LakhInput.vue";
import type { Savings } from "@/lib/question-pages";

defineProps<{ modelValue: Savings }>();
const emit = defineEmits<{ (e: "update:modelValue", value: Savings): void }>();
</script>

<template>
  <v-row dense>
    <v-col cols="12" sm="4">
      <LakhInput
        :model-value="modelValue.equity"
        label="Shares and equity funds"
        testid="q-equity"
        @update:model-value="emit('update:modelValue', { ...modelValue, equity: $event })"
      />
    </v-col>
    <v-col cols="12" sm="4">
      <LakhInput
        :model-value="modelValue.deposits"
        label="FDs and savings"
        testid="q-deposits"
        @update:model-value="emit('update:modelValue', { ...modelValue, deposits: $event })"
      />
    </v-col>
    <v-col cols="12" sm="4">
      <LakhInput
        :model-value="modelValue.locked"
        label="EPF and PPF"
        testid="q-locked"
        @update:model-value="emit('update:modelValue', { ...modelValue, locked: $event })"
      />
    </v-col>
  </v-row>
  <p class="text-caption text-medium-emphasis mt-2">
    Leave out the home you live in, and take off any loans you still owe. NPS has its own exit and
    tax rules, so it is not covered here; the full planner handles it.
  </p>
</template>
