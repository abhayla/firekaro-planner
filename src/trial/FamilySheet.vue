<template>
  <Sheet title="Who is counted" @close="emit('close')">
    <p>All amounts here are in today's money.</p>
    <template v-if="!own">
      <p>{{ head.age == null ? "No age works for the family yet." : `${rows[0]?.name ?? 'One earner'}'s age, for the whole family: ${head.age}.` }}</p>
      <p>Whole family, to stop at {{ head.goal }}: <b>{{ money(trial.at(head.goal).need) }}</b>. This decides when the family can stop.</p>
      <p v-for="r in rows" :key="r.name"><b>{{ r.name }} alone</b>, to stop at {{ r.stopAge }}: {{ money(r.need) }}. {{ r.age == null ? `On ${r.name}'s own costs, no age works yet.` : `On ${r.name}'s own costs, age ${r.age}.` }}</p>
      <p>Alone leaves out children's costs and family goals. The two do not add up to the family figure.</p>
      <p>Can {{ rows.length > 1 ? rows.map((r) => r.name).join(" or ") : "one of them" }} stop first? We cannot say yet.</p>
    </template>
    <template v-else-if="trial.state.saved.partner">
      <p>Both of you, to stop at {{ head.goal }}: <b>{{ money(trial.at(head.goal).need) }}</b>.</p>
      <p>We cannot split it, as your partner's pay and age were not asked separately.</p>
      <p>Can one of us stop first? We cannot say yet.</p>
    </template>
    <template v-else>
      <p>Only you are counted. To stop at {{ head.goal }}: <b>{{ money(trial.at(head.goal).need) }}</b>.</p>
      <p>To count your partner, change "What comes home each month?" under Edit.</p>
    </template>
  </Sheet>
</template>
<script setup lang="ts">
import { computed } from "vue";
import Sheet from "./Sheet.vue";
import { money } from "./format";
import { useFireDerive } from "@/lib/useFireDerive";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial }>();
const emit = defineEmits<{ close: [] }>();
const fire = useFireDerive();
const own = computed(() => props.trial.state.mode === "own");
const head = computed(() => props.trial.head.value);
// Priced as the live app's card does: each adult at the age they plan to stop.
const rows = computed(() =>
  fire.individualFireByMember.value.map((r) => {
    const planned = props.trial.household.data.members.find((m) => m.id === r.memberId)?.targetRetirementAge;
    const stopAge = Math.max(planned ?? fire.targetRetirementAge.value, Math.round(r.anchorAge));
    const age = r.individualFireAge;
    return { name: r.name, stopAge, need: fire.needAmount(stopAge, r.memberId, r.individualFireNumber), age: age != null && Number.isFinite(age) ? age : null };
  }),
);
</script>
