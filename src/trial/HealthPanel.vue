<template>
  <p>{{ own ? "Your" : "The" }} job's health cover ends when work ends.</p>
  <p v-if="premium > 0"><b>Counted:</b> {{ money(premium) }} a year at today's prices{{ typed == null ? " (an estimate)" : " (your figure)" }}{{ people ? ` for ${people}` : "" }}. Adults are counted for life, children until 25 (assumed). This is separate from the 20% health cushion.</p>
  <p v-else><b>Not counted:</b> the age may be too early.</p>
  <p v-if="without == null">No age works yet, with or without it.</p>
  <p v-else-if="typed === 0">Stopping age without it: {{ without }}.</p>
  <p v-else>Stopping age with it: {{ withIt ?? "none yet" }}. Without it: {{ without }}.</p>
  <p>Parents and siblings need their own cover.</p>
  <form class="stack" @submit.prevent="save">
    <Amount v-model="text" label="Yearly family premium, if bought today" name="premium" money />
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <button class="btn">Use my figure</button>
  </form>
  <button v-if="typed !== 0" class="link" @click="set(0)">Don't count it</button>
  <button v-if="typed != null" class="link" @click="set(undefined)">{{ typed === 0 ? "Count it again" : "Go back to the estimate" }}</button>
  <p class="mute">The estimate is from one insurer's price list (New India, Maharashtra and Gujarat, without GST). Yours may differ. Prices were read in December 2026. Premiums are assumed to rise about 10% a year at first, then more slowly.</p>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Amount from "./Amount.vue";
import { amount } from "./extras";
import { money } from "./format";
import { useHealthEffect } from "@/composables/useHealthEffect";
import { insuredPeople } from "@/lib/health-after-job";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const { typed, premium } = useHealthEffect();
const own = computed(() => props.trial.state.mode === "own");
const text = ref("");
const error = ref("");
const people = computed(() => insuredPeople(props.trial.household.data, new Date().getFullYear()).map((p) => (!own.value ? p.name : p.name === "You" ? "you" : p.name === "Spouse" ? "your partner" : p.name)).join(", "));
const age = (p: number) => props.trial.ageWithPremium(p);
const withIt = computed(() => age(premium.value));
const without = computed(() => age(0));
const set = (v: number | undefined) => props.trial.setHealth(v);
function save() {
  const v = amount(text.value);
  if (v == null || v < 1000 || v > 1e6) return (error.value = "Type a yearly amount from 1,000 to 10,00,000.");
  error.value = "";
  set(v);
  text.value = "";
}
</script>
