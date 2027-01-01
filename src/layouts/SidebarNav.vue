<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useFeaturesStore } from "@/stores/features";

const route = useRoute();
const router = useRouter();
const features = useFeaturesStore();
features.hydrate();

interface NavChild {
  title: string;
  path: string;
  feature?: string;
}
interface NavSection {
  title: string;
  icon: string;
  path: string;
  children: NavChild[];
}

const DASHBOARD_PATH = "/fire-goals/dashboard";

const sections: NavSection[] = [
  {
    title: "Dashboard",
    icon: "mdi-home-outline",
    path: DASHBOARD_PATH,
    children: [],
  },
  {
    title: "Income",
    icon: "mdi-currency-inr",
    path: "/income",
    children: [
      { title: "Overview", path: "/income/overview" },
      { title: "Salary", path: "/income/salary" },
      { title: "Business", path: "/income/business" },
      { title: "Other Sources", path: "/income/other-sources" },
    ],
  },
  {
    title: "Taxes",
    icon: "mdi-calculator-variant",
    path: "/tax-planning",
    children: [],
  },
  {
    title: "Expenses",
    icon: "mdi-cart-outline",
    path: "/expenses",
    children: [
      { title: "Overview", path: "/expenses/overview" },
      { title: "Recurring", path: "/expenses/recurring" },
      { title: "Planned", path: "/expenses/planned" },
    ],
  },
  {
    title: "Investments",
    icon: "mdi-chart-line",
    path: "/investments",
    children: [
      { title: "Overview", path: "/investments/overview" },
      { title: "Holdings", path: "/investments/holdings" },
    ],
  },
  {
    title: "Liabilities",
    icon: "mdi-credit-card-outline",
    path: "/liabilities",
    children: [
      { title: "Overview", path: "/liabilities/overview" },
      { title: "Loans", path: "/liabilities/loans" },
    ],
  },
  {
    title: "Insurance",
    icon: "mdi-shield-check",
    path: "/insurance",
    children: [
      { title: "Overview", path: "/insurance/overview" },
      { title: "Policies", path: "/insurance/policies" },
      { title: "Will & Nominees", path: "/estate-planning", feature: "estate.planning" },
    ],
  },
  {
    title: "Financial Health",
    icon: "mdi-finance",
    path: "/financial-health",
    children: [
      { title: "Health Score", path: "/financial-health" },
      { title: "Net Worth", path: "/financial-health/net-worth" },
      { title: "Cash Flow", path: "/financial-health/cash-flow" },
      { title: "Banking", path: "/financial-health/banking" },
      { title: "Emergency Fund", path: "/financial-health/emergency-fund" },
      { title: "Reports", path: "/financial-health/reports" },
    ],
  },
  {
    title: "FIRE",
    icon: "mdi-fire",
    path: "/fire-goals",
    children: [
      { title: "Goals", path: "/fire-goals/goals" },
      { title: "Can I retire?", path: "/fire-goals/readiness" },
      { title: "After you retire", path: "/fire-goals/drawdown" },
      { title: "What-If", path: "/fire-goals/what-if" },
    ],
  },
  {
    title: "Profile",
    icon: "mdi-account-multiple",
    path: "/profile",
    children: [],
  },
  {
    title: "Glossary",
    icon: "mdi-book-open-page-variant",
    path: "/glossary",
    children: [],
  },
];

function isSectionActive(section: NavSection): boolean {
  // The dashboard has its own item, though its address is under the FIRE section's.
  if (route.path === DASHBOARD_PATH) return section.path === DASHBOARD_PATH;
  return (
    route.path === section.path ||
    route.path.startsWith(section.path + "/") ||
    // "Will & Nominees" sits under Insurance but its path does not.
    section.children.some((child) => child.path === route.path)
  );
}

function visibleChildren(section: NavSection) {
  return section.children.filter((child) => !child.feature || features.isEnabled(child.feature));
}

function isChildActive(childPath: string): boolean {
  return route.path === childPath;
}

// Q6 (v3) — strict single-open accordion. We let Vuetify's v-list-group toggle the `opened`
// model freely; a watcher then enforces "at most one open group at a time" by trimming any
// extras whenever the array grows past length 1. Route changes auto-open the active parent.
const opened = ref<string[]>([]);
const lastOpened = ref<string | null>(null);

const activeParentTitle = computed(() => {
  // On the dashboard the FIRE pages stay one tap away, without the group being highlighted.
  if (route.path === DASHBOARD_PATH) return "FIRE";
  const found = sections.find((s) => s.children.length > 0 && isSectionActive(s));
  return found?.title ?? null;
});

watch(
  activeParentTitle,
  (title) => {
    opened.value = title ? [title] : [];
    lastOpened.value = title;
  },
  { immediate: true },
);

// Enforce single-open: if the model has > 1 entry (user expanded a second group), keep only
// the newly-added one (the one that wasn't in the previous snapshot).
watch(opened, (next, prev) => {
  if (next.length <= 1) {
    lastOpened.value = next[0] ?? null;
    return;
  }
  const prevSet = new Set(prev ?? []);
  const newlyAdded = next.find((t) => !prevSet.has(t));
  opened.value = newlyAdded ? [newlyAdded] : [next[next.length - 1]];
  lastOpened.value = opened.value[0] ?? null;
});

function navigateTo(path: string) {
  router.push(path);
}
</script>

<template>
  <div class="sidebar-nav">
    <router-link :to="DASHBOARD_PATH" class="brand d-flex align-center pa-4" aria-label="FIREKaro dashboard">
      <span class="brand__tile mr-3"><v-icon icon="mdi-fire" color="white" size="22" /></span>
      <span class="text-h6 font-weight-bold">FIREKaro</span>
    </router-link>
    <v-divider />

    <nav aria-label="Primary navigation">
    <v-list density="compact" nav v-model:opened="opened" role="presentation">
      <template v-for="section in sections" :key="section.title">
        <v-list-item
          v-if="section.children.length === 0"
          :prepend-icon="section.icon"
          :title="section.title"
          :active="isSectionActive(section)"
          @click="navigateTo(section.path)"
        />

        <v-list-group v-else :value="section.title">
          <template #activator="{ props: activatorProps }">
            <v-list-item
              v-bind="activatorProps"
              :prepend-icon="section.icon"
              :title="section.title"
              :active="isSectionActive(section)"
            />
          </template>
          <v-list-item
            v-for="child in visibleChildren(section)"
            :key="child.path"
            :title="child.title"
            :active="isChildActive(child.path)"
            class="pl-8"
            @click="navigateTo(child.path)"
          />
        </v-list-group>
      </template>
    </v-list>
    </nav>
  </div>
</template>

<style scoped>
.sidebar-nav {
  height: 100%;
}
.brand {
  color: inherit;
  text-decoration: none;
  letter-spacing: -0.01em;
}
.brand__tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--gradient-brand);
}
</style>
