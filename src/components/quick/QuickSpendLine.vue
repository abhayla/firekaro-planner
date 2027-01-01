<script setup lang="ts">
/**
 * The spending figure behind the number, shown above it so it can be checked. Until the user
 * confirms or changes it, take-home left after EMI and investing is counted as spending.
 */
import { ref } from "vue";
import LakhInput from "@/components/quick/LakhInput.vue";
import { formatINRCompact } from "@/lib/formatters";

const props = defineProps<{
  /** Monthly spending the plan counts, without the EMI. */
  monthly: number;
  /** The part of it that is take-home they did not say they spend or invest. */
  extra: number;
  /** Spending added in the full planner, already inside `monthly`. */
  added: number;
  /** Take-home beside spending, EMI and investing. */
  leftover: number;
  fixed: boolean;
}>();
const emit = defineEmits<{ (e: "change", monthly: number): void }>();

const editing = ref(false);
const draft = ref(0);

function startEdit() {
  draft.value = props.monthly;
  editing.value = true;
}

function save(value: number) {
  if (!(value > props.added)) return;
  emit("change", value);
  editing.value = false;
}
</script>

<template>
  <v-card variant="outlined" class="pa-4 mb-4" data-testid="quick-spend-line">
    <div class="d-flex flex-wrap align-center justify-space-between ga-2">
      <b data-testid="quick-spend-line-text">
        You spend about {{ formatINRCompact(monthly) }} a month, not counting EMI
      </b>
      <div v-if="!editing" class="d-flex ga-2">
        <v-btn
          v-if="!fixed"
          size="small"
          variant="tonal"
          data-testid="quick-spend-line-confirm"
          @click="save(monthly)"
        >
          That's right
        </v-btn>
        <v-btn size="small" variant="text" data-testid="quick-spend-line-edit" @click="startEdit">
          Change
        </v-btn>
      </div>
    </div>
    <p v-if="added > 0" class="text-caption text-medium-emphasis mt-1">
      Includes {{ formatINRCompact(added) }} of spending added in the planner.
    </p>
    <p v-if="!fixed && extra > 0" class="text-caption text-medium-emphasis mt-1">
      This includes {{ formatINRCompact(extra) }} of your take-home that you did not say you invest.
    </p>
    <p v-if="fixed && leftover > 0" class="text-caption mt-1" data-testid="quick-spend-line-leftover">
      {{ formatINRCompact(leftover) }} a month not counted as invested. If you invest it, add it to
      your monthly investing.
    </p>
    <div v-if="editing" class="mt-3">
      <LakhInput v-model="draft" label="Monthly spending, not counting EMI" testid="quick-spend-line-input" />
      <p v-if="added > 0 && draft <= added" class="text-caption mt-1">
        Must be more than the {{ formatINRCompact(added) }} added in the planner.
      </p>
      <div class="d-flex ga-2 mt-2">
        <v-btn
          size="small"
          color="primary"
          :disabled="!(draft > added)"
          data-testid="quick-spend-line-save"
          @click="save(draft)"
        >
          Use this
        </v-btn>
        <v-btn size="small" variant="text" @click="editing = false">Cancel</v-btn>
      </div>
    </div>
  </v-card>
</template>
