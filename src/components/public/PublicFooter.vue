<template>
  <footer class="public-footer text-caption text-medium-emphasis text-center mt-8">
    <p class="mb-1">Calculations and education only, not financial advice.</p>
    <router-link to="/disclaimer">Disclaimer</router-link>
    <span aria-hidden="true"> · </span>
    <router-link to="/privacy">Privacy</router-link>
  </footer>
</template>

<style scoped>
.public-footer {
  width: 100%;
}
.public-footer a {
  color: inherit;
}
</style>
