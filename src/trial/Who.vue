<template>
  <button class="pill" @click="own ? (open = true) : mine()">
    <template v-if="own">Your numbers · <u>Edit</u></template>
    <template v-else>Made-up family · <u>use mine</u></template>
  </button>
  <Sheet v-if="open" title="Your answers" @close="open = false">
      <button v-for="(s, i) in STEPS" :key="s.title" class="row" @click="emit('go', `q${i + 1}`)"><span>{{ s.title }}</span><span class="link">Change</span></button>
      <button class="link" @click="restart">Start over</button>
      <button class="link" @click="family">See the made-up family</button>
  </Sheet>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Sheet from "./Sheet.vue";
import { STEPS } from "./answers";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const own = computed(() => props.trial.state.mode === "own");
const open = ref(false);
function mine() {
  open.value = false;
  if (!props.trial.state.done) return emit("go", "q1");
  props.trial.useOwn();
}
function family() {
  open.value = false;
  props.trial.useFamily();
}
function restart() {
  props.trial.startOver();
  emit("go", "first");
}
</script>
