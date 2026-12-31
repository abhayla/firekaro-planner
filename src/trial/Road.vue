<template>
  <div class="pic road" role="img" :aria-label="label">
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path d="M0 140Q90 108 180 138T320 124V180H0Z" fill="#BFE5DE" />
      <path d="M0 164Q130 130 320 156V180H0Z" fill="#8FD3C6" />
    </svg>
    <i class="sun"></i>
    <div class="line">
      <span v-for="p in points" :key="p.kind" class="dot" :class="[p.kind, { up: p.up }]" :style="{ left: p.pos + '%' }">
        <span>{{ p.text }}<br /><b>{{ p.age }}</b></span>
      </span>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ now: number; goal: number; stop: number }>();
const label = computed(() => `Today ${props.now}, goal ${props.goal}, could stop at ${props.stop}`);
// Positions are to scale from today; labels close together swap sides instead of overlapping.
const points = computed(() => {
  const last = Math.max(props.goal, props.stop, props.now + 1);
  // Marks at the same age become one dot with both names.
  const list: { age: number; text: string; kind: string }[] = [];
  for (const m of [
    { age: props.now, text: "Today", kind: "today" },
    { age: props.goal, text: "Goal", kind: "goal" },
    { age: props.stop, text: "Stop", kind: "stop" },
  ].sort((x, y) => x.age - y.age)) {
    const same = list.find((p) => p.age === m.age);
    if (same) Object.assign(same, { text: `${same.text} and ${m.text.toLowerCase()}`, kind: m.kind });
    else list.push(m);
  }
  let previous = -99;
  let up = false;
  return list.map((p) => {
    const pos = ((p.age - props.now) / (last - props.now)) * 100;
    up = pos - previous < 24 ? !up : false;
    previous = pos;
    return { ...p, pos, up };
  });
});
</script>
