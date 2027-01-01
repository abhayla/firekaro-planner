<template>
  <div class="scrim" @click.self="emit('close')">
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
let watcher: MutationObserver | null = null;
let shownError: Element | null = null;
function key(e: KeyboardEvent) {
  if (e.key === "Escape") return emit("close");
  if (e.key !== "Tab" || !box.value) return;
  const items = [...box.value.querySelectorAll<HTMLElement>("button, input, select, [href]")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at < 0 || at === items.length - 1 ? 0 : at + 1;
  e.preventDefault();
  items[next]?.focus();
}
onMounted(() => {
  window.addEventListener("keydown", key);
  opener = document.activeElement;
  box.value?.focus();
  // A new error message, and the button under it, are brought into view.
  watcher = new MutationObserver(() => {
    const err = box.value?.querySelector(".err");
    if (err && err !== shownError) (err.nextElementSibling ?? err).scrollIntoView({ block: "nearest" });
    shownError = err ?? null;
  });
  if (box.value) watcher.observe(box.value, { childList: true, subtree: true });
});
onUnmounted(() => {
  window.removeEventListener("keydown", key);
  watcher?.disconnect();
  (opener as HTMLElement | null)?.focus?.();
});
</script>
