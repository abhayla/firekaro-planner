<script setup lang="ts">
/** Shared frame of the public question pages: question, inputs, answer, assumptions. */
import { RouterLink } from "vue-router";
import PublicFooter from "@/components/public/PublicFooter.vue";
import { FREE_TOOLS } from "@/lib/public-pages";
import type { SourceRow } from "@/lib/question-sources";

const props = defineProps<{ current: string; title: string; intro: string; sources: SourceRow[] }>();

const QUESTIONS = FREE_TOOLS.filter((p) => p.name !== "quick");
</script>

<template>
  <v-container tag="main" fluid class="py-6">
    <v-row justify="center">
      <v-col cols="12" md="10" lg="8" xl="7">
        <RouterLink to="/quick" class="text-body-2">FireKaro · get your full FIRE number</RouterLink>
        <header class="question-hero mt-3 mb-4">
          <h1 class="text-h5 font-weight-bold font-display">{{ props.title }}</h1>
          <p class="text-body-2 mt-2 mb-0">{{ props.intro }}</p>
        </header>

        <v-card variant="outlined" class="pa-4 mb-4">
          <slot name="inputs" />
        </v-card>

        <section aria-label="Answer">
          <slot />
        </section>

        <h2 class="question-section mt-6 mb-2">What this assumes, and from where</h2>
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

        <nav aria-label="Other questions" class="question-next mt-4">
          <RouterLink
            v-for="q in QUESTIONS.filter((x) => x.name !== props.current)"
            :key="q.name"
            :to="{ name: q.name }"
          >
            {{ q.label }}
          </RouterLink>
        </nav>
        <PublicFooter />
      </v-col>
    </v-row>
  </v-container>
</template>

<style>
/* Not scoped: `.question-section` is also used by the pages inside this frame. */
.question-hero {
  padding: 22px 20px;
  border-radius: var(--radius-lg);
  background: var(--gradient-hero);
  color: #ffffff;
}
.question-section {
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--color-primary-50);
  color: var(--color-primary-700);
  font-size: var(--type-md);
}
.question-next {
  display: grid;
  gap: 10px;
}
.question-next a {
  padding: 16px;
  border-radius: var(--radius-md);
  background: var(--color-primary-50);
  font-weight: var(--weight-bold);
}
</style>
