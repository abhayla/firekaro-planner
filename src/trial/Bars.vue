<template>
  <div class="bars" role="img" :aria-label="`You would have ${money(have)}. You would need ${money(need)}.`">
    <div class="bar"><b>{{ money(have) }}</b><i :style="{ height: h(have) }"></i><span>{{ who }} would have</span></div>
    <div class="bar need"><b>{{ money(need) }}</b><i :style="{ height: h(need) }"></i><span>{{ who }} would need</span></div>
  </div>
</template>
<script setup lang="ts">
import { money } from "./format";

const props = defineProps<{ have: number; need: number; who: string }>();
// Both bars start at zero; 70% of the box is the larger one.
const h = (v: number) => `${(v / Math.max(props.have, props.need, 1)) * 64}%`;
</script>
