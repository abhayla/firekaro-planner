<script setup lang="ts">
/**
 * The hero's savings curve: savings at today's pace against the number needed, by age, in today's
 * rupees. Draws `requiredContribution.savingsPath` only, so its two dots-on-the-target-age figures
 * are the ones the hero prints. Drawn on the blue hero; text is white.
 */
import { computed, useId } from "vue";
import type { SavingsPathPoint } from "@/lib/required-contribution";
import { formatINRCompact } from "@/lib/formatters";

const props = defineProps<{
  points: SavingsPathPoint[];
  targetAge: number;
  /** Age today's pace reaches the number; null = never within the plan. */
  paceAge: number | null;
}>();

const W = 560;
const H = 300;
const TOP = 26;
const BASE = H - 28;
const clipId = useId();

const first = computed(() => props.points[0]);
const last = computed(() => props.points[props.points.length - 1]);
const at = (age: number) => props.points.find((p) => p.age === age);
const target = computed(() => at(props.targetAge));

// Compounding runs far above the need by the last age, so the frame is set by the figures on the
// card and the curve leaves it at the top.
const yMax = computed(() => {
  const t = target.value;
  return Math.max(1, t ? Math.max(t.needReal, t.haveReal) * 1.6 : 1);
});
const x = (age: number) => {
  const span = Math.max(1, (last.value?.age ?? 1) - (first.value?.age ?? 0));
  return ((age - (first.value?.age ?? 0)) / span) * W;
};
const y = (v: number) => BASE - (Math.max(0, v) / yMax.value) * (BASE - TOP);

const line = (key: "haveReal" | "needReal") =>
  props.points.map((p) => `${x(p.age).toFixed(1)},${y(p[key]).toFixed(1)}`).join(" ");
const area = computed(() => `0,${BASE} ${line("haveReal")} ${W},${BASE}`);

/** Keeps a label centred on `age` inside the frame. */
const anchorFor = (age: number) => (x(age) < 90 ? "start" : x(age) > W - 90 ? "end" : "middle");
const pacePoint = computed(() =>
  props.paceAge != null && props.paceAge !== props.targetAge ? at(props.paceAge) : undefined,
);

const description = computed(() => {
  const t = target.value;
  if (!t) return "Savings by age";
  const pace = props.paceAge != null ? ` At today's pace you reach the number at ${props.paceAge}.` : "";
  return `By age ${t.age} your savings reach ${formatINRCompact(t.haveReal)} against ${formatINRCompact(t.needReal)} needed, in today's rupees.${pace}`;
});
</script>

<template>
  <figure v-if="first && last && target" class="savings-path" data-testid="hero-savings-path">
    <figcaption class="savings-path__legend">
      <span><i class="savings-path__key savings-path__key--have" />Your savings at today's pace</span>
      <span><i class="savings-path__key savings-path__key--need" />What you'd need at each age</span>
    </figcaption>
    <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="description">
      <clipPath :id="clipId"><rect x="0" y="0" :width="W" :height="BASE" /></clipPath>
      <g :clip-path="`url(#${clipId})`">
        <polygon :points="area" class="savings-path__area" />
        <polyline :points="line('needReal')" class="savings-path__need" />
        <polyline :points="line('haveReal')" class="savings-path__have" />
      </g>
      <line :x1="x(target.age)" :x2="x(target.age)" :y1="TOP" :y2="BASE" class="savings-path__marker" />
      <circle :cx="x(target.age)" :cy="y(target.needReal)" r="6" class="savings-path__dot savings-path__dot--need" />
      <circle :cx="x(target.age)" :cy="y(target.haveReal)" r="7" class="savings-path__dot savings-path__dot--have" />
      <text :x="x(target.age)" :y="16" :text-anchor="anchorFor(target.age)">
        At {{ target.age }}: {{ formatINRCompact(target.haveReal) }} of {{ formatINRCompact(target.needReal) }}
      </text>
      <template v-if="pacePoint">
        <circle :cx="x(pacePoint.age)" :cy="Math.max(TOP, y(pacePoint.haveReal))" r="7" class="savings-path__dot savings-path__dot--pace" />
        <text :x="x(pacePoint.age)" :y="BASE - 8" :text-anchor="anchorFor(pacePoint.age)">
          {{ pacePoint.age }} at today's pace
        </text>
      </template>
      <text x="0" :y="H - 6" text-anchor="start">Age {{ first.age }}, today</text>
      <text :x="W" :y="H - 6" text-anchor="end">{{ last.age }}</text>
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
.savings-path__dot--pace {
  fill: #2ee6a0;
}
.savings-path text {
  fill: #ffffff;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 700;
}
</style>
