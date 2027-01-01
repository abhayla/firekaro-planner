<template>
  <main :class="two ? 'two' : 'one'">
    <div class="col">
      <template v-if="!screen">
        <h1 class="tab">More</h1>
        <p class="warn">Most of these show an example: a made-up family with detailed saved data, not your money.</p>
        <section v-for="g in GROUPS" :key="g" class="card full">
          <h2>{{ g }}</h2>
          <p v-if="SCREENS.some((x) => x.group === g && !x.own)" class="mute">Example family</p>
          <button v-for="s in SCREENS.filter((x) => x.group === g)" :key="s.id" class="row" @click="emit('go', `m-${s.id}`)">
            <span>{{ s.title }}</span><b v-if="s.big && s.id !== 'whatif' && s.id !== 'report'">{{ s.big }}</b>
          </button>
        </section>
      </template>
      <template v-else>
        <button class="link" @click="emit('go', 'more')">‹ All screens</button>
        <div class="group">
          <h1 class="tab">{{ screen.title }}</h1>
          <p v-if="!screen.own" class="warn">Example family, not your money.</p>
        </div>
        <div class="group">
          <p v-if="screen.label" class="mute">{{ screen.label }}</p>
          <p v-if="screen.big" class="big">{{ screen.big }}</p>
          <p v-if="screen.says">{{ screen.says }}</p>
        </div>
        <div v-if="screen.id === 'assumptions'" class="card full"><Assumed :trial="trial" /></div>
        <div v-if="screen.bars" class="card full hbars">
          <div v-for="(b, i) in screen.bars" :key="b.name">
            <p class="row"><span>{{ b.name }}</span><b>{{ b.value }}</b></p>
            <i :style="{ width: `${width(b.value)}%`, background: COLOURS[i % COLOURS.length] }"></i>
          </div>
        </div>
      </template>
    </div>
    <div v-if="screen && (screen.rows || screen.more || screen.action)" class="col">
        <section v-if="screen.rows" class="card full">
          <h2 v-if="screen.rowsTitle">{{ screen.rowsTitle }}</h2>
          <component :is="r.edit ? 'button' : 'div'" v-for="r in screen.rows" :key="r.name" class="row item" @click="r.edit && (editing = { name: r.name, fields: r.edit, existing: true })">
            <span>{{ r.name }}<small v-if="r.note" class="mute">{{ r.note }}</small></span><b v-if="r.value">{{ r.value }}</b><u v-if="r.edit">Edit</u>
          </component>
        </section>
        <details v-for="m in screen.more" :key="m.title" class="card full">
          <summary>{{ m.title }}</summary>
          <p v-for="w in m.words" :key="w">{{ w }}</p>
          <p v-for="r in m.rows" :key="r.name" class="row"><span>{{ r.name }}</span><b>{{ r.value }}</b></p>
        </details>
        <div v-if="screen.action" class="btnrow full">
          <button class="btn" @click="editing = { name: screen.action.name, fields: screen.action.fields }">{{ screen.action.name }}</button>
        </div>
    </div>
    <Sheet v-if="editing" :title="editing.name" @close="editing = null">
      <label v-for="f in editing.fields" :key="f" class="field"><span>{{ f }}</span><span class="box"><input autocomplete="off" /></span></label>
      <p class="mute">{{ editing.existing ? "In the app this changes only this saved entry. Example only: nothing is saved." : "Example only. Nothing is saved." }}</p>
      <button class="btn" @click="editing = null">Done</button>
    </Sheet>
  </main>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Sheet from "../Sheet.vue";
import Assumed from "./Assumed.vue";
import type { Trial } from "../model";
import { GROUPS, SCREENS } from "./more";

const props = defineProps<{ id: string; trial: Trial }>();
const emit = defineEmits<{ go: [to: string] }>();
const COLOURS = ["#1B49D1", "#7A5AF0", "#0F7F6C", "#FFC845"];
const screen = computed(() => SCREENS.find((s) => s.id === props.id));
// Two columns on a laptop when there is a picture to sit beside the list.
const two = computed(() => Boolean(screen.value?.bars && (screen.value.rows || screen.value.more || screen.value.action)));
const editing = ref<{ name: string; fields: string[]; existing?: boolean } | null>(null);
watch(() => props.id, () => (editing.value = null));

// Only sets how long each drawn bar is; the printed figure is the app's own.
function size(s: string) {
  const n = parseFloat(s.replace(/[^\d.]/g, ""));
  return n * (/Cr$/.test(s) ? 1e7 : /L$/.test(s) ? 1e5 : /K/.test(s) ? 1e3 : 1);
}
function width(value: string) {
  const of = value.match(/^(\d+) of (\d+)$/);
  return Math.max(2, (of ? +of[1] / +of[2] : size(value) / Math.max(...screen.value!.bars!.map((b) => size(b.value)))) * 100);
}
</script>
<style scoped>
.hbars i { display: block; height: 12px; border-radius: 999px; }
.item { color: inherit; }
.item span { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.item small { font-size: 14px; }
.item b { white-space: nowrap; }
.item u { color: var(--blue); }
.card > .row + .row { border-top: 1px solid #e3e9f8; }
details .row { margin-top: 8px; }
</style>
