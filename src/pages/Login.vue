<script setup lang="ts">
import { ref } from "vue";
import { RouterLink } from "vue-router";
import { authClient } from "@/lib/auth-client";
import PublicFooter from "@/components/public/PublicFooter.vue";
import { reportSigninToolClick } from "@/lib/activation-events";
import { FREE_TOOLS } from "@/lib/public-pages";

/**
 * v6 login UI. Triggers Better Auth Google social sign-in; on success the browser
 * is redirected to Google, then back to `callbackURL`, where the `main.ts` boot
 * seam resolves the session (`GET /api/planner/me`) and installs ServerAuthProvider.
 * The router's onboarding guard then routes the authenticated user appropriately.
 */
const [mainTool, ...moreTools] = FREE_TOOLS;
const signingIn = ref(false);
const error = ref("");

async function signInWithGoogle() {
  signingIn.value = true;
  error.value = "";
  try {
    await authClient.signIn.social({
      provider: "google",
      callbackURL: window.location.origin, // re-boot → session resolved → onboarding guard routes
    });
    // On success Better Auth redirects to Google; control does not return here.
  } catch {
    error.value = "Sign-in could not start. Please try again.";
    signingIn.value = false;
  }
}
</script>

<template>
  <v-container tag="main" class="fill-height d-flex flex-column align-center justify-center">
    <v-card variant="outlined" max-width="420" class="pa-8 text-center" rounded="xl">
      <div class="login-logo mb-3"><v-icon icon="mdi-fire" size="32" color="white" /></div>
      <h1 class="text-h5 font-weight-bold mb-1">FireKaro</h1>
      <div class="text-body-2 text-medium-emphasis mb-6">
        Sign in to plan your financial independence.
      </div>

      <v-btn
        :loading="signingIn"
        color="primary"
        variant="flat"
        size="large"
        block
        prepend-icon="mdi-google"
        @click="signInWithGoogle"
      >
        Sign in with Google
      </v-btn>

      <v-alert
        v-if="error"
        type="error"
        variant="tonal"
        density="compact"
        class="mt-4 text-left"
      >
        {{ error }}
      </v-alert>
    </v-card>

    <nav
      v-if="mainTool"
      aria-labelledby="free-tools-heading"
      class="d-flex flex-column align-center text-center mt-6 px-4"
      data-testid="free-tools"
    >
      <h2 id="free-tools-heading" class="text-subtitle-1 font-weight-bold mb-3">Try it first, no sign-in</h2>
      <v-btn
        :to="{ name: mainTool.name }"
        color="primary"
        variant="tonal"
        size="large"
        class="mb-3"
        @click="reportSigninToolClick(mainTool.name)"
      >
        {{ mainTool.label }}
      </v-btn>
      <RouterLink
        v-for="tool in moreTools"
        :key="tool.name"
        :to="{ name: tool.name }"
        class="text-body-2 text-primary py-2"
        @click="reportSigninToolClick(tool.name)"
      >
        {{ tool.label }}
      </RouterLink>
    </nav>
    <PublicFooter />
  </v-container>
</template>

<style scoped>
.login-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 60px;
  height: 60px;
  border-radius: 18px;
  background: var(--gradient-brand);
}
</style>
