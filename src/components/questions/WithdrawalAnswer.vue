<script setup lang="ts">
/**
 * The withdrawal answer: the monthly amount, where the yearly draw goes, and what the same
 * shopping costs later. Draws the result of `monthlyWithdrawal` and works out no money itself.
 */
import { computed } from "vue";
import type { WithdrawalResult } from "@/lib/question-pages";
import { formatINRCompact } from "@/lib/formatters";

const props = defineProps<{ result: WithdrawalResult }>();

const parts = computed(() =>
  [
    { key: "yours", label: "Yours to spend", value: props.result.yearlyAfterTax },
    { key: "equity", label: "Tax on equity gains", value: props.result.tax.equity },
    { key: "interest", label: "Tax on deposit interest", value: props.result.tax.interest },
  ].map((p) => ({
    ...p,
    percent: props.result.yearlyBeforeTax > 0 ? (p.value / props.result.yearlyBeforeTax) * 100 : 0,
  })),
);

const bars = computed(() => {
  const all = [
    { label: "Today", monthly: props.result.monthlyAfterTax },
    ...props.result.later.map((l) => ({ label: `In ${l.years} years`, monthly: l.monthly })),
  ];
  const top = Math.max(1, ...all.map((b) => b.monthly));
  return all.map((b) => ({ ...b, height: Math.max(4, (b.monthly / top) * 110) }));
});
</script>

<template>
  <div class="answer" data-testid="q-verdict">
    <p class="answer__lead">
      About <b>{{ formatINRCompact(result.monthlyAfterTax) }}</b> a month after tax, in today's rupees,
      raised every year with prices.
    </p>
    <div class="answer__split">
      <p class="answer__split-title">Where your yearly {{ formatINRCompact(result.yearlyBeforeTax) }} goes</p>
      <div class="answer__stack" aria-hidden="true">
        <span
          v-for="p in parts"
          :key="p.key"
          :class="`answer__seg answer__seg--${p.key}`"
          :style="{ width: `${p.percent}%` }"
        />
      </div>
      <ul class="answer__legend">
        <li v-for="p in parts" :key="p.key">
          <i :class="`answer__seg--${p.key}`" />{{ p.label }} <b>{{ formatINRCompact(p.value) }}</b>
        </li>
      </ul>
    </div>
  </div>

  <div class="later" data-testid="q-later">
    <p class="later__title">To buy the same things each month</p>
    <ul class="later__bars">
      <li v-for="(b, i) in bars" :key="b.label">
        <b>{{ formatINRCompact(b.monthly) }}</b>
        <span :class="`later__bar later__bar--${i % 3}`" :style="{ height: `${b.height}px` }" aria-hidden="true" />
        <span>{{ b.label }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.answer {
  padding: 20px;
  border-radius: var(--radius-lg);
  background: var(--gradient-hero);
  color: #ffffff;
}
.answer__lead {
  font-weight: var(--weight-semibold);
  margin: 0 0 16px;
}
.answer__lead b {
  display: block;
  font-family: var(--font-display);
  font-size: clamp(36px, 8vw, 52px);
  font-weight: 800;
  line-height: 1.1;
}
.answer__split {
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: #ffffff;
  color: var(--text-primary);
}
.answer__split-title,
.later__title {
  font-weight: var(--weight-bold);
  margin: 0 0 10px;
}
.answer__stack {
  display: flex;
  height: 14px;
  overflow: hidden;
  border-radius: var(--radius-full);
  background: var(--color-gray-100);
}
.answer__seg--yours {
  background: #0aa576;
}
.answer__seg--equity {
  background: #ffb020;
}
.answer__seg--interest {
  background: #e0457b;
}
.answer__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  padding: 0;
  margin: 10px 0 0;
  list-style: none;
  font-size: var(--type-sm);
}
.answer__legend i {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 6px;
  border-radius: 50%;
}
.later {
  margin-top: 16px;
}
.later__bars {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  align-items: end;
  gap: 12px;
  padding: 0;
  margin: 0;
  list-style: none;
  text-align: center;
  font-size: var(--type-xs);
}
.later__bars li {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.later__bars b {
  font-family: var(--font-display);
  font-size: var(--type-md);
}
.later__bar {
  width: 100%;
  max-width: 90px;
  border-radius: 12px 12px 5px 5px;
}
.later__bar--0 {
  background: linear-gradient(180deg, #2ee6a0, #0a8f66);
}
.later__bar--1 {
  background: linear-gradient(180deg, #38a8ff, #1550d8);
}
.later__bar--2 {
  background: linear-gradient(180deg, #8b8bff, #3b2bb5);
}
</style>
