<script setup lang="ts">
/**
 * A titled group of dashboard cards (issues 267, 268). Open on a desktop; closed on a phone, so a
 * first-time user sees one answer and a short list instead of a dozen screens. A closed group still
 * shows its `warning`, so nothing the user must know is hidden behind a tap.
 */
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useDisplay } from "vuetify";

type Tone = "royal" | "sky" | "violet" | "teal" | "navy";
const props = withDefaults(
  defineProps<{ title: string; note?: string; icon: string; tone?: Tone; warning?: string; anchors?: string[] }>(),
  { tone: "royal", warning: "", anchors: () => [] },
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
  <section class="dashboard-group" :class="`dashboard-group--${tone}`" data-testid="dashboard-group">
    <button type="button" class="dashboard-group__head" :aria-expanded="open" @click="show(!open)">
      <span class="dashboard-group__tile"><v-icon :icon="icon" size="22" color="white" /></span>
      <span class="dashboard-group__text">
        <span class="dashboard-group__title">{{ title }}</span>
        <span v-if="note" class="dashboard-group__note">{{ note }}</span>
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
/* One soft tint per section so the colour carries on below the top card (Version 3). */
.dashboard-group {
  margin-bottom: 12px;
}
.dashboard-group--royal {
  --tint: #e3edff;
  --accent: #0b52e6;
  --from: #2f7bff;
  --to: #1442c4;
}
.dashboard-group--sky {
  --tint: #ddf4fd;
  --accent: #0670a8;
  --from: #19b4e6;
  --to: #0670a8;
}
.dashboard-group--violet {
  --tint: #eae8ff;
  --accent: #4338ca;
  --from: #7c7bff;
  --to: #4338ca;
}
.dashboard-group--teal {
  --tint: #dcf6f3;
  --accent: #0b6e6a;
  --from: #19bfae;
  --to: #0b6e6a;
}
.dashboard-group--navy {
  --tint: #e6ecf9;
  --accent: #1e3a8a;
  --from: #5a7ad8;
  --to: #1e3a8a;
}
.dashboard-group__head {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 14px 16px;
  margin-bottom: 8px;
  text-align: left;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--tint);
  cursor: pointer;
}
.dashboard-group__head[aria-expanded="true"] {
  background: rgb(var(--v-theme-surface));
  border-top: 6px solid var(--from);
  box-shadow: var(--shadow-md);
}
.dashboard-group__head > .v-icon:last-child {
  color: var(--accent);
}
.dashboard-group__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: linear-gradient(140deg, var(--from), var(--to));
}
.dashboard-group__text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dashboard-group__title {
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: var(--weight-bold);
  color: var(--text-primary);
}
.dashboard-group__note {
  font-size: 12px;
  color: var(--text-secondary);
}
.dashboard-group__warning {
  font-size: 12px;
  font-weight: var(--weight-semibold);
  color: var(--color-warning-fg);
}
</style>
