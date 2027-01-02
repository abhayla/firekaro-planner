<script setup lang="ts">
import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { askedProperties, NOT_A_LISTED_PROPERTY } from "@/lib/let-property";

const props = defineProps<{ modelValue: string | undefined }>();
defineEmits<{ "update:modelValue": [value: string | undefined] }>();

const household = useHouseholdStore();
const properties = computed(() => askedProperties(household.data.investments));
const items = computed(() => [
  ...properties.value.map((p) => ({ value: p.id, title: p.label || "Property" })),
  { value: NOT_A_LISTED_PROPERTY, title: "Not from a listed property" },
]);
// With one property listed an unlinked rent is taken as its rent, and shown so.
const shown = computed(() => {
  if (items.value.some((i) => i.value === props.modelValue)) return props.modelValue;
  return properties.value.length === 1 ? properties.value[0]!.id : null;
});
</script>

<template>
  <v-select
    v-if="properties.length"
    :model-value="shown"
    :items="items"
    item-title="title"
    item-value="value"
    label="Which property is this rent from?"
    variant="outlined"
    density="comfortable"
    data-testid="rent-property-select"
    @update:model-value="(v) => $emit('update:modelValue', v)"
  />
</template>
