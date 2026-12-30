<script setup lang="ts">
/**
 * A titled group of dashboard cards (issues 267, 268). Open on a desktop; closed on a phone, so a
 * first-time user sees one answer and a short list instead of a dozen screens. A closed group still
 * shows its `warning`, so nothing the user must know is hidden behind a tap.
 */
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useDisplay } from "vuetify";

const props = withDefaults(
  defineProps<{ title: string; note: string; warning?: string; anchors?: string[] }>(),
  { warning: "", anchors: () => [] },
);

const { smAndDown } = useDisplay();
const open = ref(!smAndDown.value);
// Cards are built the first time the group opens (charts cannot size inside a hidden box), then kept.
const built = ref(open.value);

function show(value: boolean) {
  open.value = value;
  if (value) built.value = true;
}

// The demo tour asks for the group that holds its next target.
function reveal(event: Event) {
  if (props.anchors.includes((event as CustomEvent<string>).detail)) void nextTick(() => show(true));
}
onMounted(() => window.addEventListener("fire:reveal", reveal));
onBeforeUnmount(() => window.removeEventListener("fire:reveal", reveal));
</script>

<template>
  <section class="dashboard-group" data-testid="dashboard-group">
    <button type="button" class="dashboard-group__head" :aria-expanded="open" @click="show(!open)">
      <span class="dashboard-group__text">
        <span class="dashboard-group__title">{{ title }}</span>
        <span class="dashboard-group__note">{{ note }}</span>
        <span v-if="warning" class="dashboard-group__warning" data-testid="dashboard-group-warning">
          <v-icon icon="mdi-alert-outline" size="14" /> {{ warning }}
        </span>
      </span>
      <v-icon :icon="open ? 'mdi-chevron-up' : 'mdi-chevron-down'" />
    </button>
    <div v-if="built" v-show="open">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.dashboard-group {
  margin-bottom: 12px;
}
.dashboard-group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 14px 16px;
  margin-bottom: 8px;
  text-align: left;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  cursor: pointer;
}
.dashboard-group__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dashboard-group__title {
  font-weight: var(--weight-medium);
  color: var(--text-primary);
}
.dashboard-group__note {
  font-size: 12px;
  color: var(--text-muted);
}
.dashboard-group__warning {
  font-size: 12px;
  color: rgb(var(--v-theme-warning));
}
</style>
