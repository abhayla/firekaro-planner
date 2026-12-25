<script setup lang="ts">
/** Shared frame of the public question pages: question, inputs, answer, assumptions. */
import { RouterLink } from "vue-router";
import PublicFooter from "@/components/public/PublicFooter.vue";
import type { SourceRow } from "@/lib/question-sources";

const props = defineProps<{ current: string; title: string; intro: string; sources: SourceRow[] }>();

const QUESTIONS = [
  { name: "q-enough", title: "Is my money enough to retire?" },
  { name: "q-withdrawal", title: "How much can I withdraw each month?" },
  { name: "q-four-percent", title: "Is 4% safe if I retire at 40?" },
];
</script>

<template>
  <v-container tag="main" fluid class="py-6">
    <v-row justify="center">
      <v-col cols="12" md="10" lg="8" xl="7">
        <RouterLink to="/quick" class="text-body-2">FireKaro · get your full FIRE number</RouterLink>
        <header class="mt-3 mb-4">
          <h1 class="text-h5 font-weight-bold font-display">{{ props.title }}</h1>
          <p class="text-body-2 text-medium-emphasis mt-1">{{ props.intro }}</p>
        </header>

        <v-card variant="outlined" class="pa-4 mb-4">
          <slot name="inputs" />
        </v-card>

        <section aria-label="Answer">
          <slot />
        </section>

        <h2 class="text-subtitle-1 font-weight-bold mt-6 mb-1">What this assumes, and from where</h2>
        <v-list density="compact" class="bg-transparent" data-testid="q-sources">
          <v-list-item v-for="row in props.sources" :key="row.what" class="px-0">
            <div class="text-body-2 font-weight-medium">{{ row.what }}: {{ row.value }}</div>
            <div class="text-caption text-medium-emphasis">
              <a v-if="row.url" :href="row.url" target="_blank" rel="noopener">{{ row.source }}</a>
              <template v-else>{{ row.source }}</template>
              · {{ row.date }}
            </div>
          </v-list-item>
        </v-list>
        <p class="text-caption text-medium-emphasis">
          A calculator for learning, not personal advice. What you type stays in your browser.
        </p>

        <nav aria-label="Other questions" class="d-flex flex-column ga-1 mt-4">
          <RouterLink
            v-for="q in QUESTIONS.filter((x) => x.name !== props.current)"
            :key="q.name"
            :to="{ name: q.name }"
          >
            {{ q.title }}
          </RouterLink>
        </nav>
        <PublicFooter />
      </v-col>
    </v-row>
  </v-container>
</template>
