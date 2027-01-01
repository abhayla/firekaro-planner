<template>
  <main class="one">
    <form class="card" novalidate @submit.prevent="next">
      <div class="qtop">
        <button type="button" class="link" @click="back">‹ {{ editing ? "Cancel" : "Back" }}</button>
        <span class="mute">{{ editing ? "Change one answer" : `${step + 1} of ${STEPS.length}` }}</span>
      </div>
      <div v-if="!editing" class="prog"><i v-for="i in STEPS.length" :key="i" :class="{ on: i <= step + 1 }"></i></div>
      <h1 tabindex="-1">{{ q.title }}</h1>
      <p v-if="q.note" class="mute">{{ q.note }}</p>
      <fieldset v-if="step === 1" class="yesno">
        <legend>Is provident fund (PF) cut from your pay?</legend>
        <label class="check"><input v-model="draft.hasEpf" type="radio" name="pf" :value="true" @change="delete errors.pf" />Yes</label>
        <label class="check"><input v-model="draft.hasEpf" type="radio" name="pf" :value="false" @change="delete errors.pf" />No</label>
        <small v-if="errors.pf" class="err" role="alert">{{ errors.pf }}</small>
      </fieldset>
      <label v-if="step === 1" class="check"><input v-model="draft.partner" type="checkbox" />Count my partner (my age)</label>
      <label v-for="f in fields" :key="f.key" class="field">
        <span>{{ f.key === "income" && draft.partner ? "Both take-homes, a month" : f.label }}</span>
        <span class="box"><i v-if="f.unit">₹</i><input v-model="draft.typed[f.key]" :name="f.key" inputmode="numeric" autocomplete="off" :aria-invalid="!!errors[f.key]" @input="delete errors[f.key]" /></span>
        <small v-if="echo(f, draft.typed[f.key])">{{ echo(f, draft.typed[f.key]) }}</small>
        <small v-if="errors[f.key]" class="err" role="alert">{{ errors[f.key] }}</small>
      </label>
      <label v-if="askSpend" class="field">
        <span>You spend about this a month, not counting EMI</span>
        <span class="box"><i>₹</i><input v-model="draft.typed.spend" name="spendShown" inputmode="numeric" autocomplete="off" :aria-invalid="!!errors.spend" @input="delete errors.spend" /></span>
        <small v-if="errors.spend" class="err" role="alert">{{ errors.spend }}</small>
      </label>
      <p v-if="leftover" class="mute">{{ leftover }}</p>
      <div class="btnrow"><button class="btn">{{ editing ? "Save" : last ? "Show my age" : "Next" }}</button></div>
      <StartOver v-if="step === 0 && Object.keys(draft.typed).length" @yes="restart" />
    </form>
  </main>
</template>
<script setup lang="ts">
import { computed, reactive } from "vue";
import { STEPS, fieldError, echo, toQuick } from "./answers";
import StartOver from "./StartOver.vue";
import { money } from "./format";
import { SPENDING_AS_SHOWN } from "./facts";
import { quickPfInSip } from "@/lib/quick-number";
import type { Trial } from "./model";

const props = defineProps<{ trial: Trial; step: number }>();
const emit = defineEmits<{ go: [string] }>();
const draft = computed(() => props.trial.state.draft);
const q = computed(() => STEPS[props.step] ?? STEPS[0]);
const fields = computed(() => q.value.fields.filter((f) => !f.onlyWithPartner || draft.value.partner));
const last = computed(() => props.step === STEPS.length - 1);
const errors = reactive<Record<string, string>>({});
// Someone who already has an answer changes one screen and saves; nothing changes until then.
const editing = computed(() => props.trial.state.done);
function back() {
  if (!editing.value) return emit("go", props.step ? `q${props.step}` : props.trial.state.mode ? "plan" : "first");
  props.trial.discard();
  emit("go", "plan");
}

// Money not typed as invested is counted as spending, so say how much while it can still be changed.
const leftover = computed(() => {
  const typed = fields.value.find((f) => f.key === "sip");
  if (!typed || !String(draft.value.typed.sip ?? "").trim() || fieldError(typed, draft.value)) return "";
  const q = toQuick(draft.value);
  const sip = q.sip ?? 0;
  const pf = quickPfInSip(q, props.trial.assumptions.values, props.trial.household.data);
  const left = (q.income ?? 0) - q.spend - (q.emi ?? 0) - (sip - pf);
  if (left < 1000) return "";
  if (SPENDING_AS_SHOWN) return `${money(left)} a month not counted as invested.`;
  return `${money(left)} a month left over counts as spending. Add it here if you save it.`;
});
// Beside the investing answer, the spending it will be judged against, still open to change.
const askSpend = computed(() => SPENDING_AS_SHOWN && fields.value.some((f) => f.key === "sip"));
function check(index: number) {
  return STEPS[index].fields.filter((f) => fieldError(f, draft.value));
}
function next() {
  for (const k of Object.keys(errors)) delete errors[k];
  for (const f of check(props.step)) errors[f.key] = fieldError(f, draft.value);
  const spend = STEPS.flatMap((s) => s.fields).find((f) => f.key === "spend");
  if (askSpend.value && spend && fieldError(spend, draft.value)) errors.spend = fieldError(spend, draft.value);
  if (props.step === 1 && draft.value.hasEpf == null) errors.pf = "Choose Yes or No.";
  if (Object.keys(errors).length) return;
  if (!editing.value && !last.value) return emit("go", `q${props.step + 2}`);
  const bad = STEPS.findIndex((_, i) => check(i).length || (i === 1 && draft.value.hasEpf == null));
  if (bad >= 0) return emit("go", `q${bad + 1}`);
  props.trial.commit();
  emit("go", "plan");
}
function restart() {
  props.trial.startOver();
}
</script>
