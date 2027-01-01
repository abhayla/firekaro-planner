<script setup lang="ts">
/**
 * A number box that only passes on entries inside its range. While typing, the last good number
 * stays in the plan; leaving the box on a bad entry puts back what was there before.
 */
import { computed, ref, watch } from "vue";
import { parseWithin } from "@/lib/entry-limits";

const props = defineProps<{
  value: number | undefined;
  min: number;
  max: number;
  decimals?: number;
  allowEmpty?: boolean;
  whole?: boolean;
}>();
const emit = defineEmits<{ commit: [value: number | undefined] }>();

function shown(n: number | undefined): string {
  if (n === undefined) return "";
  return props.decimals === undefined ? String(n) : n.toFixed(props.decimals);
}

const draft = ref(shown(props.value));
const refused = ref("");
const focused = ref(false);
let before = props.value;

watch(
  () => props.value,
  (n) => {
    // Skips the box's own put-back on leaving, so its message stays up.
    if (!focused.value && draft.value !== shown(n)) {
      draft.value = shown(n);
      refused.value = "";
    }
  },
);

const range = computed(() => `${props.min} to ${props.max}${props.whole ? ", whole years" : ""}`);
const unusual = computed(
  () => props.value !== undefined && parseWithin(String(props.value), props.min, props.max, props.whole) === null,
);
const message = computed(() => {
  if (refused.value) return refused.value;
  if (!focused.value && unusual.value) return `Outside the usual range of ${range.value}.`;
  return "";
});

let unreadable = false;
function onRawInput(e: Event) {
  unreadable = (e.target as HTMLInputElement).validity.badInput;
}

function onInput(text: string | null) {
  draft.value = text ?? "";
  if (draft.value === "" && props.allowEmpty && !unreadable) {
    refused.value = "";
    emit("commit", undefined);
    return;
  }
  const n = parseWithin(draft.value, props.min, props.max, props.whole);
  if (n === null) {
    refused.value = `Use a number from ${range.value}.`;
    return;
  }
  refused.value = "";
  emit("commit", n);
}

function onFocus() {
  focused.value = true;
  before = props.value;
  refused.value = "";
}

function onBlur() {
  focused.value = false;
  if (refused.value) {
    emit("commit", before);
    draft.value = shown(before);
    refused.value = `Use a number from ${range.value}. Kept ${shown(before) || "it empty"}.`;
    return;
  }
  draft.value = shown(props.value);
}
</script>

<template>
  <v-text-field
    type="number"
    :min="min"
    :max="max"
    :model-value="draft"
    :error-messages="message"
    @input.capture="onRawInput"
    @update:model-value="onInput"
    @focus="onFocus"
    @blur="onBlur"
  />
</template>
