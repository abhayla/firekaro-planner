<script setup lang="ts">
/**
 * Every sentence here describes what the code does. Change the code and this page together:
 * sign-up (server/src/lib/comms-signup.ts — no CRM copy), counters (activation-events.ts, events.ts),
 * share links (quick-share.ts), WhatsApp (whatsapp-sender.ts). The 90-day purge (send-log-retention.ts) runs only from the daily
 * lifecycle job, which is off, so this page must not promise it.
 */
import PublicFooter from "@/components/public/PublicFooter.vue";
</script>

<template>
  <v-container tag="main" aria-label="Privacy" class="py-8">
    <v-row justify="center">
      <v-col cols="12" md="9" lg="7">
        <router-link to="/quick" class="text-body-2">FireKaro</router-link>
        <h1 class="text-h4 font-weight-bold mt-2 mb-1">Privacy</h1>
        <p class="text-body-2 text-medium-emphasis mb-4">Last updated 29 December 2026.</p>

        <h2 class="text-h6 mb-2">Without signing in</h2>
        <p class="mb-4">
          What you type into a calculator is worked out in your browser. Your answers to the quick
          FIRE number questions are kept in this browser's storage. If you later sign in to an
          account that has no plan yet, they are uploaded to that account.
        </p>

        <h2 class="text-h6 mb-2">Share links</h2>
        <p class="mb-4">
          A share link contains your answers, including income, spending and savings, inside the web
          address. Anyone who has the link can read them, and web servers that handle the address can
          record it. Share it only with people you would tell those figures to. Opening someone's link
          without signing in also saves their answers in your browser, and they become your plan if
          you then sign up with an account that has none.
        </p>

        <h2 class="text-h6 mb-2">Visit counts</h2>
        <p class="mb-4">
          We count visits to our public pages, clicks on the free tools on the sign-in screen,
          completed calculations, sign-ups, returns and plan updates. Visits, clicks and calculations carry a random ID made in your browser, which stays with
          your account if you sign in, and your account ID while you are signed in. The other counts
          carry your account ID. None of them carries your name or the figures you entered. We do
          not use advertising cookies.
        </p>

        <h2 class="text-h6 mb-2">When you sign in</h2>
        <p class="mb-2">Sign-in is with Google. We store:</p>
        <ul class="mb-4 pl-6">
          <li>your name, email address, profile picture and Google sign-in tokens</li>
          <li>your IP address and browser type for each sign-in session</li>
          <li>
            the plan you enter, which can include names and dates of birth of family members
            (including children), health status, income, expenses, investments, loans and insurance
          </li>
        </ul>
        <p class="mb-4">
          A sign-in cookie keeps you signed in. Account and plan data is stored with Supabase in its
          Mumbai region. The website runs on a Hostinger server behind Cloudflare, which handle your
          requests and keep technical logs.
        </p>

        <h2 class="text-h6 mb-2">Who else receives your details</h2>
        <ul class="mb-4 pl-6">
          <li>
            If you add a WhatsApp number in Preferences, we may send you messages through Wati, which
            receives the number and the message. A message can include figures from your plan, such as net worth, savings rate and FIRE date. You can revoke
            this in Preferences, which stops the messages. Our message log keeps your number, including
            where it appears in a delivery error, until you ask us to delete it by emailing
            <a href="mailto:privacy@firekaro.com">privacy@firekaro.com</a>.
          </li>
          <li>Google, when you use it to sign in.</li>
        </ul>
        <p class="mb-4">We do not sell your data.</p>

        <h2 class="text-h6 mb-2">Keeping and deleting</h2>
        <p class="mb-4">
          We keep your account and plan until they are deleted. There is no button yet to delete your
          account. To have it deleted, or to ask anything about your data, email
          <a href="mailto:privacy@firekaro.com">privacy@firekaro.com</a>.
        </p>

        <PublicFooter />
      </v-col>
    </v-row>
  </v-container>
</template>
