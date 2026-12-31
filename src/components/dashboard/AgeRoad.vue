<script setup lang="ts">
/** Today, the goal age and the likely age on one line, with the market range shaded. */
import { computed } from "vue";

const props = defineProps<{
  today: number;
  goal: number;
  likely: number;
  range: { from: number; to: number } | null;
}>();

const end = computed(() => Math.max(props.goal, props.likely, props.range?.to ?? 0, props.today + 1) + 1);
const x = (age: number) => `${Math.min(100, Math.max(0, ((age - props.today) / (end.value - props.today)) * 100))}%`;
const label = computed(
  () =>
    `Age today ${props.today}, goal ${props.goal}, likely ${props.likely}` +
    (props.range ? `, range ${props.range.from} to ${props.range.to}` : ""),
);
</script>

<template>
  <div class="age-road" role="img" :aria-label="label">
    <div class="age-road__line">
      <span
        v-if="range"
        class="age-road__range"
        :style="{ left: x(range.from), width: `calc(${x(range.to)} - ${x(range.from)})` }"
      />
      <span class="age-road__dot" :style="{ left: '0%' }" />
      <span class="age-road__dot age-road__dot--goal" :style="{ left: x(goal) }" />
      <span class="age-road__dot age-road__dot--likely" :style="{ left: x(likely) }" />
    </div>
    <div class="age-road__key" aria-hidden="true">
      <span>Today {{ today }}</span>
      <span><i class="age-road__swatch age-road__swatch--goal" />Goal {{ goal }}</span>
      <span><i class="age-road__swatch age-road__swatch--likely" />Likely {{ likely }}</span>
    </div>
  </div>
</template>

<style scoped>
.age-road__line {
  position: relative;
  height: 8px;
  margin: 8px 9px;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.3);
}
.age-road__range {
  position: absolute;
  top: -4px;
  height: 16px;
  border-radius: 99px;
  background: rgba(255, 212, 92, 0.45);
}
.age-road__dot {
  position: absolute;
  top: 4px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  transform: translate(-50%, -50%);
}
.age-road__dot--goal {
  background: var(--color-primary, #0b52e6);
  border: 3px solid #ffffff;
}
.age-road__dot--likely {
  width: 18px;
  height: 18px;
  background: #ffd45c;
}
.age-road__key {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 13px;
  font-weight: var(--weight-semibold);
}
.age-road__swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 5px;
  border-radius: 50%;
}
.age-road__swatch--goal {
  border: 2px solid #ffffff;
}
.age-road__swatch--likely {
  background: #ffd45c;
}
</style>
