<template>
  <div class="spend">
    <p><b>You spend about {{ money(monthly) }} a month, not counting EMI</b></p>
    <p v-if="!fixed && extra >= 1000" class="mute">This includes {{ money(extra) }} of your take-home that you did not say you invest.</p>
    <p v-if="fixed && leftover >= 1000" class="mute">{{ money(leftover) }} a month not counted as invested. If you invest it, add it to your monthly investing.</p>
    <template v-if="editing">
      <Amount v-model="text" label="Monthly spending, not counting EMI" name="spendFix" money />
      <p v-if="bad" class="err" role="alert">Use digits only, like 45000.</p>
      <p class="acts"><button type="button" class="link" @click="use">Use this</button><button type="button" class="link" @click="editing = false">Cancel</button></p>
    </template>
    <p v-else class="acts">
      <button v-if="!fixed && extra >= 1000" type="button" class="link" @click="emit('change', Math.round(monthly))">That's right</button>
      <button type="button" class="link" @click="open">Change</button>
    </p>
  </div>
</template>
<script setup lang="ts">
import { ref } from "vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money } from "./format";

const props = defineProps<{ monthly: number; extra: number; leftover: number; fixed: boolean }>();
const emit = defineEmits<{ change: [number] }>();
const editing = ref(false);
const bad = ref(false);
const text = ref("");
function open() {
  text.value = String(Math.round(props.monthly));
  bad.value = false;
  editing.value = true;
}
function use() {
  const v = amount(text.value);
  bad.value = !v;
  if (!v) return;
  emit("change", v);
  editing.value = false;
}
</script>
<style scoped>
.spend { display: flex; flex-direction: column; gap: 4px; }
.acts { margin-left: 0; }
</style>
