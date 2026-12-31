<script setup lang="ts">
/**
 * The hero's savings curve: savings at today's pace from now to the target age, against the one
 * number needed at that age, in today's rupees. Both end figures are the ones the hero prints.
 * It claims nothing about other ages, whose need and tax rules differ. Text is white on blue.
 */
import { computed } from "vue";
import type { SavingsPathPoint } from "@/lib/required-contribution";
import { formatINRCompact } from "@/lib/formatters";

const props = defineProps<{
  points: SavingsPathPoint[];
  needReal: number;
  /** Right edge of the frame: the slider's last age, so the two line up. */
  maxAge: number;
}>();

const W = 560;
const H = 300;
const TOP = 26;
const BASE = H - 28;

const first = computed(() => props.points[0]);
const target = computed(() => props.points[props.points.length - 1]);
const lastAge = computed(() => Math.max(props.maxAge, target.value?.age ?? 0));
const yMax = computed(() =>
  Math.max(1, props.needReal * 1.15, ...props.points.map((p) => p.haveReal * 1.15)),
);
const x = (age: number) => {
  const from = first.value?.age ?? 0;
  return ((age - from) / Math.max(1, lastAge.value - from)) * W;
};
const y = (v: number) => BASE - (Math.max(0, v) / yMax.value) * (BASE - TOP);

const line = computed(() =>
  props.points.map((p) => `${x(p.age).toFixed(1)},${y(p.haveReal).toFixed(1)}`).join(" "),
);
const area = computed(() => `0,${BASE} ${line.value} ${x(target.value?.age ?? 0).toFixed(1)},${BASE}`);

/** Keeps a label centred on `age` inside the frame. */
const anchorFor = (age: number) => (x(age) < 90 ? "start" : x(age) > W - 90 ? "end" : "middle");

const description = computed(() => {
  const t = target.value;
  if (!t) return "Savings by age";
  return `By age ${t.age} your savings reach ${formatINRCompact(t.haveReal)} against ${formatINRCompact(props.needReal)} needed, in today's rupees.`;
});
</script>

<template>
  <figure v-if="first && target && points.length > 1" class="savings-path" data-testid="hero-savings-path">
    <figcaption class="savings-path__legend">
      <span><i class="savings-path__key savings-path__key--have" />Your savings at today's pace</span>
      <span><i class="savings-path__key savings-path__key--need" />Needed to stop at {{ target.age }}</span>
    </figcaption>
    <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="description">
      <polygon :points="area" class="savings-path__area" />
      <line x1="0" :x2="x(target.age)" :y1="y(needReal)" :y2="y(needReal)" class="savings-path__need" />
      <polyline :points="line" class="savings-path__have" />
      <line :x1="x(target.age)" :x2="x(target.age)" :y1="TOP" :y2="BASE" class="savings-path__marker" />
      <circle :cx="x(target.age)" :cy="y(needReal)" r="6" class="savings-path__dot savings-path__dot--need" />
      <circle :cx="x(target.age)" :cy="y(target.haveReal)" r="7" class="savings-path__dot savings-path__dot--have" />
      <text :x="x(target.age)" :y="16" :text-anchor="anchorFor(target.age)">
        At {{ target.age }}: {{ formatINRCompact(target.haveReal) }} of {{ formatINRCompact(needReal) }}
      </text>
      <text x="0" :y="H - 6" text-anchor="start">Age {{ first.age }}, today</text>
      <text :x="W" :y="H - 6" text-anchor="end">{{ lastAge }}</text>
    </svg>
  </figure>
</template>

<style scoped>
.savings-path {
  margin: 0;
}
.savings-path svg {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}
.savings-path__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  font-size: 12px;
  font-weight: var(--weight-semibold);
  margin-bottom: 8px;
}
.savings-path__key {
  display: inline-block;
  width: 16px;
  height: 4px;
  border-radius: 4px;
  margin-right: 6px;
  vertical-align: middle;
}
.savings-path__key--have {
  background: #c4efff;
}
.savings-path__key--need {
  background: #ffd45c;
}
.savings-path__area {
  fill: rgba(125, 225, 255, 0.24);
}
.savings-path__have {
  fill: none;
  stroke: #c4efff;
  stroke-width: 4;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.savings-path__need {
  fill: none;
  stroke: #ffd45c;
  stroke-width: 2.5;
  stroke-dasharray: 7 7;
}
.savings-path__marker {
  stroke: rgba(255, 255, 255, 0.6);
  stroke-width: 1.5;
  stroke-dasharray: 3 4;
}
.savings-path__dot {
  stroke: #ffffff;
  stroke-width: 3;
}
.savings-path__dot--need {
  fill: #ffd45c;
}
.savings-path__dot--have {
  fill: #ffb020;
}
.savings-path text {
  fill: #ffffff;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 700;
}
</style>
