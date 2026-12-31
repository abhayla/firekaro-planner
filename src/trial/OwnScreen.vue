<template>
  <main class="two">
    <div class="col">
      <Who :trial="trial" @go="(s) => emit('go', s)" />
      <h1>What {{ own ? "you" : "they" }} own</h1>
      <p class="big">{{ money(total) }}</p>
      <p v-if="!total">Nothing saved yet.</p>
      <p v-else-if="locked > 0">saved today. <b>{{ money(locked) }}</b> is in provident funds and pension, mostly locked until about 60.</p>
      <p v-else-if="money(usable) === money(total)">saved today. All of it can pay for life after work.</p>
      <p v-else>saved today. <b>{{ money(usable) }}</b> of it can pay for life after work.</p>
      <Donut v-if="total" class="full narrow-only" :parts="parts" />
      <Scene v-else class="narrow-only" />
      <button class="row" @click="sheet = true"><span>What is not counted here</span><span class="link">See</span></button>
      <div class="btnrow">
        <button v-if="own" class="btn" @click="emit('go', 'q4')">Change my savings</button>
        <button v-else class="btn" @click="trial.useMine() || emit('go', 'q1')">Use my own numbers</button>
      </div>
    </div>
    <div class="col only-wide">
      <Donut v-if="total" class="full" :parts="parts" />
      <Scene v-else class="pic" />
    </div>
    <Sheet v-if="sheet" title="Not counted" @close="sheet = false">
      <p>The home {{ own ? "you" : "they" }} live in is not money that can be spent.</p>
      <p>Some savings, such as provident funds or gold, may be locked or held back, so less than the total pays for life after work.</p>
      <p v-if="own">Loans other than the home loan EMI you typed, and insurance, are not asked here.</p>
    </Sheet>
  </main>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import Who from "./Who.vue";
import Donut from "./Donut.vue";
import Scene from "./Scene.vue";
import Sheet from "./Sheet.vue";
import { money } from "./format";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ go: [string] }>();
const sheet = ref(false);
const own = computed(() => props.trial.state.mode === "own");
const rows = computed(() => props.trial.household.data.investments.filter((i) => !(i.type === "RealEstate" && i.realEstateRole === "PrimaryResidence")));
const sum = (...types: string[]) => rows.value.filter((i) => types.includes(i.type)).reduce((s, i) => s + i.value, 0);
const total = computed(() => rows.value.reduce((s, i) => s + i.value, 0));
const locked = computed(() => sum("EPF_VPF", "PPF", "NPS"));
const usable = computed(() => props.trial.fire.fireWithdrawableCorpus.value);
const parts = computed(() => {
  const list = [
    { name: own.value ? "Funds and shares" : "Mutual funds", value: sum("MutualFunds"), colour: "#1B49D1" },
    { name: "Provident funds, pension", value: sum("EPF_VPF", "PPF", "NPS"), colour: "#7A5AF0" },
    { name: "Shares", value: sum("Stocks", "ESOP"), colour: "#0F7F6C" },
    { name: "Property", value: sum("RealEstate"), colour: "#C2410C" },
  ];
  const rest = total.value - list.reduce((s, p) => s + p.value, 0);
  return [...list, { name: own.value ? "Deposits and other" : "Gold, deposits, other", value: rest, colour: "#FFC845" }];
});
</script>
