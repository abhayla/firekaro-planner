<template>
  <main class="two">
    <div class="col">
      <p class="brand">FireKaro</p>
      <h1>At what age could you stop working?</h1>
      <Scene class="pic narrow-only" />
      <p>Answer 6 short questions. No sign-in.</p>
      <div class="btnrow"><button class="btn" @click="emit('go', 'q1')">Start with my numbers</button></div>
      <button class="link" @click="family">See a made-up family</button>
      <p class="mute">An estimate, not financial advice.</p>
    </div>
    <Scene class="only-wide-pic" />
  </main>
</template>
<script setup lang="ts">
import Scene from "./Scene.vue";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
function family() {
  props.trial.useFamily();
  emit("go", "plan");
}
</script>
<style>
.only-wide-pic{display:none}
@media (min-width:1100px){.narrow-only{display:none}.only-wide-pic{display:block}.only-wide-pic .scene{height:520px}}
</style>
