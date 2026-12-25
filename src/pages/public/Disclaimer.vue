<script setup lang="ts">
import PublicFooter from "@/components/public/PublicFooter.vue";
</script>

<template>
  <v-container tag="main" aria-label="Disclaimer" class="py-8">
    <v-row justify="center">
      <v-col cols="12" md="9" lg="7">
        <router-link to="/quick" class="text-body-2">FireKaro</router-link>
        <h1 class="text-h4 font-weight-bold mt-2 mb-4">Disclaimer</h1>

        <p class="mb-4">
          FireKaro provides calculators and educational material about financial independence in
          India. It is not investment, tax, legal or insurance advice, and it is not a
          recommendation to buy, sell or hold any product.
        </p>

        <h2 class="text-h6 mb-2">Results are estimates</h2>
        <p class="mb-4">
          Every result depends on what you enter and on assumptions about returns, inflation, tax
          and how long you live. Actual outcomes will differ, and can be much worse. Past returns do
          not predict future returns. A date or corpus shown here is not a promise that your money
          will last.
        </p>

        <h2 class="text-h6 mb-2">Rules change</h2>
        <p class="mb-4">
          Tax, EPF, NPS and other rules change. FireKaro may be out of date or wrong. Check the
          current official rules before you act on a figure.
        </p>

        <h2 class="text-h6 mb-2">Your decision</h2>
        <p class="mb-4">
          FireKaro cannot see your whole situation. Before a large or irreversible decision, such as
          leaving a job, speak to a qualified adviser. You are responsible for the decisions you make.
        </p>

        <PublicFooter />
      </v-col>
    </v-row>
  </v-container>
</template>
