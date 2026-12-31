<template>
  <div class="pic">
    <svg class="scene" viewBox="0 0 320 240" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A family walking up a road to a flag">
      <rect width="320" height="240" fill="#dbe7ff" />
      <circle cx="248" cy="56" r="28" fill="#FFC845" />
      <path d="M0 150Q90 96 180 142T320 116V240H0Z" fill="#BFE5DE" />
      <path d="M0 190Q120 138 320 172V240H0Z" fill="#8FD3C6" />
      <path d="M36 252C120 196 224 204 224 124" fill="none" stroke="#fff" stroke-width="22" stroke-linecap="round" />
      <path d="M226 124V72" stroke="#1B49D1" stroke-width="5" />
      <path d="M226 72h36l-9 11 9 11h-36z" fill="#7A5AF0" />
      <g v-for="p in people" :key="p.x" :fill="p.c">
        <circle :cx="p.x" :cy="224 - p.h" :r="p.h * 0.17" />
        <rect :x="p.x - p.h * 0.17" :y="224 - p.h * 0.8" :width="p.h * 0.34" :height="p.h * 0.8" :rx="p.h * 0.15" />
      </g>
    </svg>
  </div>
</template>
<script setup lang="ts">
const people = [
  { x: 72, h: 62, c: "#1B49D1" },
  { x: 100, h: 56, c: "#7A5AF0" },
  { x: 126, h: 38, c: "#C2410C" },
  { x: 148, h: 30, c: "#0F7F6C" },
];
</script>
