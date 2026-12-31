import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import vuetify from "vite-plugin-vuetify";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { PUBLIC_PAGES, pageHtml, sitemapXml } from "./src/lib/public-pages";

// FIREKaro v5 MVP — Vite config
// Port allocation (project-wide invariant per docs/goals/build-firekaro-mvp-v5.md §3 Stage A0):
//   5173 = production app (src/)
//   5174 = v4 demo (demo/)
//   5175 = v5 mvp (this build)

// One indexable HTML file per public page (dist/<path>/index.html) plus sitemap.xml. Skipped for the
// sub-path demo build, which is not the site search engines should list.
function publicPagesPlugin(): Plugin {
  let outDir = "";
  let atRoot = false;
  return {
    name: "firekaro-public-pages",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      atRoot = config.base === "/";
    },
    closeBundle() {
      if (!atRoot) return;
      const shell = readFileSync(resolve(outDir, "index.html"), "utf8");
      for (const page of PUBLIC_PAGES) {
        const dir = resolve(outDir, `.${page.path}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, "index.html"), pageHtml(shell, page));
      }
      writeFileSync(resolve(outDir, "sitemap.xml"), sitemapXml());
    },
  };
}

export default defineConfig({
  // Subpath base for GitHub Pages production builds (Phase 0 — docs/v6-fire-planner-product-plan.md §5).
  // CI sets DEPLOY_BASE=/FIREKaro-Vue/; local dev + default build stay at "/" (non-negotiable).
  base: process.env.DEPLOY_BASE ?? "/",
  // New on every build, so a saved "since you were away" baseline never spans a release.
  define: { __APP_BUILD__: JSON.stringify(Date.now().toString(36)) },
  plugins: [vue(), vuetify({ autoImport: true }), publicPagesPlugin()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5175,
    strictPort: true,
  },
  preview: {
    port: 5175,
  },
});
