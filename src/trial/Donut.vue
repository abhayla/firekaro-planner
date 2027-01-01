<template>
  <div class="donut">
    <svg viewBox="0 0 100 100" role="img" :aria-label="label">
      <circle v-for="r in ring" :key="r.name" r="40" cx="50" cy="50" fill="none" :stroke="r.colour" stroke-width="18"
        pathLength="100" :stroke-dasharray="`${r.share} ${100 - r.share}`" :stroke-dashoffset="-r.from" transform="rotate(-90 50 50)" />
    </svg>
    <div class="legend">
      <p v-for="p in shown" :key="p.name"><i :style="{ background: p.colour }"></i>{{ p.name }}<b v-if="shown.length > 1">{{ money(p.value) }}</b></p>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { money, partsThatAdd } from "./format";

const props = defineProps<{ parts: { name: string; value: number; colour: string }[] }>();
const total = computed(() => props.parts.reduce((s, p) => s + p.value, 0));
const shown = computed(() => {
  const list = props.parts.filter((p) => p.value > 0);
  const printed = partsThatAdd(total.value, list.map((p) => p.value));
  return list.map((p, i) => ({ ...p, value: printed[i] }));
});
const ring = computed(() => {
  let from = 0;
  return props.parts.filter((p) => p.value > 0).map((p) => {
    const share = (p.value / total.value) * 100;
    const r = { ...p, share, from };
    from += share;
    return r;
  });
});
const label = computed(() => shown.value.map((p) => `${p.name} ${money(p.value)}`).join(", "));
</script>
