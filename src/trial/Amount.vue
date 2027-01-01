<template>
  <label class="field">
    <span>{{ label }}</span>
    <span class="box"><i v-if="money">₹</i><input :value="modelValue" inputmode="numeric" autocomplete="off" :name="name" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" /></span>
    <small v-if="money && amount(modelValue)">{{ words(amount(modelValue)!) }}</small>
  </label>
</template>
<script setup lang="ts">
import { amount } from "./extras";
import { words } from "./format";

defineProps<{ label: string; modelValue: string; name: string; money?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [string] }>();
</script>
