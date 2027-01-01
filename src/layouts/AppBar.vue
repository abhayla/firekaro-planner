<script setup lang="ts">
import { computed, ref, onMounted, watch } from "vue";
import { useRouter } from "vue-router";
import { useDisplay } from "vuetify";
import { useUiStore } from "@/stores/ui";
import { useHouseholdStore } from "@/stores/household";
import { isAdultRole } from "@/types/household";
import AssumptionsPanel from "@/components/shared/AssumptionsPanel.vue";
import { SEED_META, loadSeed, getActiveSeed, type SeedName } from "@/seeds";
import { hasEntries, SAMPLE_QUESTION } from "@/lib/start-over";
import { authClient } from "@/lib/auth-client";
import { getAdapter } from "@/lib/storage-adapter";
import { ServerAdapter } from "@/lib/server-adapter";
import { saveStatus } from "@/lib/save-status";

function reloadPage() {
  const adapter = getAdapter();
  if (adapter instanceof ServerAdapter) adapter.abandon();
  window.location.reload();
}

const ui = useUiStore();
const display = useDisplay();
const household = useHouseholdStore();
const router = useRouter();

// Sign-out only applies in real server-adapter (authenticated) mode — the demo /
// localStorage deployment has no account to sign out of.
const isServerMode = computed(
  () =>
    import.meta.env.VITE_USE_SERVER_ADAPTER === "on" ||
    import.meta.env.VITE_USE_SERVER_ADAPTER === "true",
);

async function signOut() {
  const adapter = getAdapter();
  // Send what is still waiting while the session can save it; never hold sign-out up for long.
  if (adapter instanceof ServerAdapter) {
    await Promise.race([adapter.flushAllPending(), new Promise((r) => setTimeout(r, 5000))]);
    if (adapter.needsLeaveWarning() && !window.confirm("Your last change is not saved. Sign out anyway?")) return;
    adapter.abandon();
  }
  await authClient.signOut();
  // Full reload so the main.ts boot seam re-resolves /me (now 401) → router → /login.
  window.location.href = "/login";
}

const showAssumptions = ref(false);

// v4 F.5 — seed switcher: 3 anonymized variants + persistence + route-to-wizard for empty
const activeSeedName = ref<SeedName>(getActiveSeed());
const activeSeedMeta = computed(() => SEED_META[activeSeedName.value]);
const seedOptions = computed(() => Object.values(SEED_META));

// v4 E.8 — Cmd-K trigger dispatches a synthetic keydown so App.vue's global handler picks it up
function openCmdK() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
}

async function onSwitchSeed(name: SeedName) {
  if (name === activeSeedName.value) return;
  const household = useHouseholdStore();
  if (hasEntries(household.data) && !window.confirm(SAMPLE_QUESTION)) return;
  activeSeedName.value = name;
  loadSeed(name);
  if (name === "empty") {
    await router.push("/wizard");
  } else {
    await router.push("/fire-goals/dashboard");
  }
  // Force fresh hydration so any cached computeds re-evaluate against new data
  setTimeout(() => window.location.reload(), 50);
}

// #81 Phase 2 (decision 7): the "Viewing as" lens membership is Household + ALL ADULTS
// (earning or not). DEPENDENTS are HIDDEN here — a child has no standalone financial view;
// their costs are attributed to the household / the children ring in the expense owner picker
// instead. The account holder is tagged "(you)" for orientation.
const adultMembers = computed(() => household.members.filter((m) => isAdultRole(m.role)));
const showMemberFilter = computed(() => adultMembers.value.length > 1);
const memberOptions = computed(() => {
  // Only the wizard's own "you" row is known to be the account holder; list order is not.
  return [
    { value: "all", label: "Whole household" },
    ...adultMembers.value.map((m) => ({
      value: m.id,
      label: (m.name || "Adult") + (m.id === "you" || m.id === "quick-self" ? " (you)" : ""),
    })),
  ];
});

const viewingValue = computed({
  // Coerce a stale selection that points at a now-hidden dependent (or an unknown id) back to
  // "Whole household" so the select never shows a blank/invalid value.
  get: () => {
    const v = ui.viewingMemberId;
    if (!v) return "all";
    return adultMembers.value.some((m) => m.id === v) ? v : "all";
  },
  set: (v: string | null) => ui.setViewingMemberId(!v || v === "all" ? null : v),
});

// Reset a STALE store selection (a now-hidden dependent / removed member) to null so the lens the
// dashboard actually COMPUTES (derive reads ui.viewingMemberId raw) always matches the filter shown
// — not just the select's display. Reactive (no reload). Code-review #81 Phase 2 MED-2.
function normalizeViewingSelection() {
  const v = ui.viewingMemberId;
  if (v && !adultMembers.value.some((m) => m.id === v)) ui.setViewingMemberId(null);
}
onMounted(normalizeViewingSelection);
watch(adultMembers, normalizeViewingSelection);

const savedLabel = computed(() => {
  if (!household.lastSavedAt) return "";
  const ms = Date.now() - household.lastSavedAt;
  if (ms < 5_000) return "just now";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m ago`;
  const d = new Date(household.lastSavedAt);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
});
</script>

<template>
  <div class="app-bar-inner d-flex align-center justify-space-between px-3 w-100">
    <div class="d-flex align-center ga-2">
      <v-btn
        v-if="saveStatus === 'conflict'"
        size="small"
        color="error"
        variant="flat"
        prepend-icon="mdi-refresh"
        data-testid="save-conflict"
        @click="reloadPage"
      >
        {{ display.xs.value ? "Reload" : "Not saved. Reload" }}
      </v-btn>
      <span v-else-if="saveStatus === 'error'" class="text-caption text-error d-flex align-center">
        <v-icon icon="mdi-alert-circle" size="x-small" class="mr-1" />
        Not saved. Trying again
      </span>
      <span v-else-if="saveStatus === 'not-loaded'" class="text-caption text-error">Not saved</span>
      <span v-else-if="saveStatus === 'saving'" class="text-caption text-medium-emphasis d-none d-sm-flex">
        Saving…
      </span>
      <span
        v-else-if="household.lastSavedAt"
        class="text-caption text-success d-none d-sm-flex align-center"
      >
        <v-icon icon="mdi-check-circle" size="x-small" class="mr-1" />
        Saved {{ savedLabel }}
      </span>
    </div>

    <div class="app-bar-actions d-flex align-center justify-end ga-2">
      <!-- v4 F.5 — seed switcher dropdown. DEMO-ONLY: in server/authenticated mode it
           must NOT render — loadSeed() would overwrite the real user's household (gh #36). -->
      <v-menu v-if="!isServerMode" offset="4">
        <template #activator="{ props: menuProps }">
          <v-btn
            v-bind="menuProps"
            size="small"
            variant="outlined"
            :prepend-icon="display.xs.value ? undefined : activeSeedMeta.icon"
            append-icon="mdi-chevron-down"
            class="seed-switcher-btn"
            :aria-label="`Sample household: ${activeSeedMeta.label}`"
          >
            <v-icon v-if="display.xs.value" :icon="activeSeedMeta.icon" />
            <template v-else>{{ activeSeedMeta.label }}</template>
          </v-btn>
        </template>
        <v-list density="compact" min-width="280" rounded="md">
          <v-list-subheader>Try a different scenario</v-list-subheader>
          <v-list-item
            v-for="meta in seedOptions"
            :key="meta.id"
            :prepend-icon="meta.icon"
            :active="meta.id === activeSeedName"
            @click="onSwitchSeed(meta.id)"
          >
            <v-list-item-title>{{ meta.label }}</v-list-item-title>
            <v-list-item-subtitle>{{ meta.description }}</v-list-item-subtitle>
          </v-list-item>
        </v-list>
      </v-menu>

      <v-select
        v-if="showMemberFilter"
        v-model="viewingValue"
        :items="memberOptions"
        item-title="label"
        item-value="value"
        density="compact"
        hide-details
        :prepend-inner-icon="display.xs.value ? undefined : 'mdi-eye'"
        :label="display.xs.value ? undefined : 'Viewing as'"
        aria-label="Viewing as"
        class="viewing-as"
        :clearable="viewingValue !== 'all'"
        persistent-clear
      >
        <!-- On a phone "Whole household" does not fit, so the closed control says "Household". -->
        <template v-if="display.xs.value" #selection="{ item }">
          {{ item.value === memberOptions[0]?.value ? "Household" : item.title }}
        </template>
      </v-select>

      <!-- FY selector removed: the current FY is now auto-derived from the wall
           clock (getCurrentFinancialYear). Manual FY selection lives on the
           tax-planning screen only (page-local, regime comparison). -->

      <!-- v4 E.8 — Cmd-K trigger -->
      <v-btn
        v-if="!display.xs.value"
        size="small"
        variant="outlined"
        class="cmdk-trigger"
        @click="openCmdK"
        title="Open command palette (⌘K or /)"
      >
        <v-icon icon="mdi-magnify" size="14" class="mr-1" />
        <span class="cmdk-trigger__hint">⌘K</span>
      </v-btn>

      <v-btn
        icon
        size="small"
        variant="text"
        @click="showAssumptions = true"
        title="Adjust assumptions"
      >
        <v-icon icon="mdi-cog" />
      </v-btn>

      <v-btn
        v-if="isServerMode"
        icon
        size="small"
        variant="text"
        @click="signOut"
        title="Sign out"
        aria-label="Sign out"
      >
        <v-icon icon="mdi-logout" />
      </v-btn>
    </div>

    <AssumptionsPanel v-model="showAssumptions" />
  </div>
</template>

<style scoped>
.app-bar-inner {
  letter-spacing: -0.01em;
  min-width: 0;
}
/* One row at every width: a wrapped second row falls outside the 48px bar and cannot be reached. */
.app-bar-actions {
  flex: 1 1 auto;
  min-width: 0;
}
.viewing-as {
  flex: 0 1 220px;
  min-width: 0;
}

.cmdk-trigger {
  letter-spacing: var(--tracking-wide);
}

.cmdk-trigger__hint {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
}
</style>
