<script setup lang="ts">
import { saveStatus } from "@/lib/save-status";
import { getAdapter } from "@/lib/storage-adapter";
import { ServerAdapter } from "@/lib/server-adapter";
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { useUiStore } from "@/stores/ui";
import SidebarLayout from "@/layouts/SidebarLayout.vue";
import CommandPalette from "@/components/command-palette/CommandPalette.vue";

const ui = useUiStore();
const cmdkOpen = ref(false);

function onGlobalKeydown(e: KeyboardEvent) {
  // Cmd-K / Ctrl-K opens palette
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    cmdkOpen.value = true;
    return;
  }
  // `/` opens palette when not focused in an input
  if (e.key === "/" && !cmdkOpen.value) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    e.preventDefault();
    cmdkOpen.value = true;
  }
}

onMounted(() => {
  ui.hydrate();
  window.addEventListener("keydown", onGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
});

// Demo chip shows only in the localStorage/sample deployment (e.g. GitHub Pages).
// In real server-adapter mode (login + authenticated SaaS) it must NOT show.
const isDemo = computed(
  () =>
    import.meta.env.VITE_USE_SERVER_ADAPTER !== "on" &&
    import.meta.env.VITE_USE_SERVER_ADAPTER !== "true",
);

function reloadPage() {
  // The user chose the other device's copy, so the browser must not warn about leaving.
  const adapter = getAdapter();
  if (adapter instanceof ServerAdapter) adapter.abandon();
  window.location.reload();
}
</script>

<template>
  <v-app>
    <router-view v-slot="{ Component, route }">
      <transition name="page" mode="out-in" appear>
        <SidebarLayout v-if="route.meta?.layout === 'sidebar'" :key="route.path">
          <component :is="Component" />
        </SidebarLayout>
        <component v-else :is="Component" :key="route.path" />
      </transition>
    </router-view>

    <v-chip
      v-if="isDemo"
      size="x-small"
      color="warning"
      variant="flat"
      class="demo-chip"
    >
      [DEMO]
    </v-chip>

    <v-snackbar :model-value="saveStatus === 'conflict'" :timeout="-1" color="error" location="bottom">
      Your plan was changed on another device or tab, so your last change was not saved.
      <template #actions>
        <v-btn variant="text" @click="reloadPage">Reload</v-btn>
      </template>
    </v-snackbar>

    <!-- Stays up until a save succeeds, so nobody keeps typing into a plan that is not being kept. -->
    <v-snackbar
      :model-value="saveStatus === 'error'"
      :timeout="-1"
      color="error"
      location="bottom"
      data-testid="save-failed"
    >
      Your latest changes are not saved. Keep this page open while we try again. If this message
      stays, check the last figure you entered, and sign in again in a new tab if you have been
      signed out.
    </v-snackbar>

    <v-snackbar
      :model-value="saveStatus === 'not-loaded'"
      :timeout="-1"
      color="error"
      location="bottom"
      data-testid="plan-not-loaded"
    >
      We could not load your saved plan. Nothing you type now is saved to your account. Reload the
      page to try again.
    </v-snackbar>

    <!-- v4 Stage E — Cmd-K command palette (global; opens on Cmd-K / Ctrl-K / `/`) -->
    <CommandPalette v-model="cmdkOpen" />
  </v-app>
</template>

<style scoped>
/* On a phone the top right holds the settings button. */
@media (max-width: 599px) {
  .demo-chip {
    top: auto !important;
    bottom: 12px;
  }
}
.demo-chip {
  position: fixed;
  /* Bottom left, clear of the app bar's controls. */
  bottom: 12px;
  left: 12px;
  z-index: 9999;
  font-weight: 600;
  letter-spacing: 0.05em;
  /* Decorative badge — must never intercept clicks on the AppBar controls it overlaps. */
  pointer-events: none;
}
</style>
