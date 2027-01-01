// Private trial of a new look: a separate entry that reuses the app's stores and calculation.
// Never part of `npm run build`. Build: npx vite build --config vite.trial.config.ts
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";

// One self-contained index.html, so the trial can be opened as a single private page.
function singleFile(): Plugin {
  return {
    name: "trial-single-file",
    closeBundle() {
      const at = (p: string) => fileURLToPath(new URL(`./dist-trial/${p}`, import.meta.url));
      let html = readFileSync(at("trial.html"), "utf8");
      let script = "";
      html = html.replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/, (_, f) => {
        script = readFileSync(at(f), "utf8").replace(/<\/script/g, "<\\/script");
        return "";
      });
      html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/, (_, f) => `<style>${readFileSync(at(f), "utf8")}</style>`);
      writeFileSync(at("index.html"), html.replace("</body>", () => `<script type="module">${script}</script></body>`));
    },
  };
}

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [vue(), singleFile()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    outDir: "dist-trial",
    assetsInlineLimit: 200_000,
    modulePreload: false,
    rollupOptions: { input: "trial.html" },
  },
});
