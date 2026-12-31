<template>
  <div class="scrim" @click.self="emit('close')" @keydown.esc="emit('close')">
    <section ref="box" class="sheet" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
      <div class="row"><h2>{{ title }}</h2><button class="link" @click="emit('close')">Close</button></div>
      <slot />
    </section>
  </div>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
let opener: Element | null = null;
onMounted(() => {
  opener = document.activeElement;
  box.value?.focus();
});
onUnmounted(() => (opener as HTMLElement | null)?.focus?.());
</script>
