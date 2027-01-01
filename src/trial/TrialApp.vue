<template>
  <div class="wrap">
    <FirstScreen v-if="screen === 'first'" :trial="trial" @go="go" />
    <Questions v-else-if="step >= 0" :key="step" :trial="trial" :step="step" @go="go" />
    <PlanScreen v-else-if="screen === 'plan'" :trial="trial" @go="go" />
    <OwnScreen v-else-if="screen === 'own'" :trial="trial" @go="go" />
    <GoalsScreen v-else-if="screen === 'goals'" :trial="trial" @go="go" />
    <MoreScreen v-else-if="more" :trial="trial" :id="screen.slice(2)" @go="go" />
    <RetireScreen v-else :trial="trial" @go="go" />
  </div>
  <nav v-if="tabs" aria-label="Main">
    <button v-for="t in TABS" :key="t.id" :aria-current="screen === t.id || (more && t.id === 'more') ? 'page' : undefined" @click="go(t.id)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="t.icon" /></svg>{{ t.id === "retire" ? (trial.state.mode === "family" ? `Can ${trial.household.data.members[0]?.name ?? "they"} stop?` : "Can you stop?") : t.id === "plan" && trial.state.mode === "family" ? "Their plan" : t.id === "own" && trial.state.mode === "family" ? "What they own" : t.name }}
    </button>
  </nav>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { useTrial } from "./model";
import FirstScreen from "./FirstScreen.vue";
import Questions from "./Questions.vue";
import PlanScreen from "./PlanScreen.vue";
import OwnScreen from "./OwnScreen.vue";
import GoalsScreen from "./GoalsScreen.vue";
import RetireScreen from "./RetireScreen.vue";
import MoreScreen from "./mockup/MoreScreen.vue";

const trial = useTrial();
const TABS = [
  { id: "plan", name: "Your plan", icon: "M4 11l8-7 8 7v9H4z" },
  { id: "own", name: "What you own", icon: "M4 7h16v12H4zM15 13h5" },
  { id: "goals", name: "Goals", icon: "M6 21V4h11l-2 4 2 4H6" },
  { id: "retire", name: "Can you stop?", icon: "M12 3a9 9 0 100 18 9 9 0 100-18zM8 12l3 3 5-6" },
  { id: "more", name: "More", icon: "M5 7h14M5 12h14M5 17h14" },
];

// The address bar holds only the screen name, so the phone's Back button works. Figures never go in it.
const read = () => location.hash.slice(1);
const hash = ref(read());
window.addEventListener("hashchange", () => (hash.value = read()));
const screen = computed(() => {
  const h = hash.value;
  if (!trial.state.mode) return /^q\d$/.test(h) ? h : "first";
  return h || "plan";
});
const step = computed(() => (/^q\d$/.test(screen.value) ? Number(screen.value.slice(1)) - 1 : -1));
const more = computed(() => screen.value === "more" || screen.value.startsWith("m-"));
const tabs = computed(() => more.value || TABS.some((t) => t.id === screen.value));
function go(to: string) {
  // Editing starts from the saved answers, never from an abandoned edit.
  if (/^q\d$/.test(to) && step.value < 0) trial.discard();
  location.hash = to;
  hash.value = to;
  window.scrollTo({ top: 0 });
}
</script>
