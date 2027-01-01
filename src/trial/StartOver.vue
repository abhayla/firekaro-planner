<template>
  <button v-if="!ask" type="button" class="link" @click="ask = true">Start over</button>
  <div v-else class="stack" role="alert">
    <p><b>Erase all your answers?</b></p>
    <div class="acts"><button type="button" class="link" @click="emit('yes')">Erase</button><button type="button" class="link" @click="ask = false">Keep them</button></div>
  </div>
</template>
<script setup lang="ts">
import { ref } from "vue";

const emit = defineEmits<{ yes: [] }>();
const ask = ref(false);
</script>
