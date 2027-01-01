import { test, expect, type Page } from "@playwright/test";

// Notes on the FIRE card have twice come out white on white: the card is blue with white boxes
// inside it. This reads every piece of text on the card against the surface actually behind it.

const STATES = [
  { name: "sample household", seed: "seed-persona", load: "loadSeedPersona" },
  { name: "Mehtas: condition, plan not reached", seed: "../seeds/mehtas", load: "loadMehtasSeed" },
  { name: "Iyers", seed: "../seeds/iyers", load: "loadIyersSeed" },
  { name: "Vermas", seed: "../seeds/vermas", load: "loadVermasSeed" },
  { name: "Mehtas, one member's view", seed: "../seeds/mehtas", load: "loadMehtasSeed", member: true },
] as const;

/** Text on the card whose colour is too close to what is behind it. 3:1 catches a lost note. */
async function unreadable(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const rgba = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const light = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    /** Solid colours behind an element; a gradient gives each of its stops. */
    const behind = (el: Element | null): number[][] => {
      for (; el; el = el.parentElement) {
        const s = getComputedStyle(el);
        const stops = s.backgroundImage.includes("gradient") ? s.backgroundImage.match(/rgb\([^)]*\)/g) : null;
        if (stops) return stops.map(rgba);
        const [r, g, b, a = 1] = rgba(s.backgroundColor);
        if (a >= 0.6) return [[r, g, b]];
      }
      return [[255, 255, 255]];
    };
    const bad: string[] = [];
    const card = document.querySelector(".fire-hero");
    if (!card) return ["no FIRE card on the page"];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      const text = n.textContent!.trim();
      // A lone separator dot is decoration, not something to read.
      if (!/[\p{L}\p{N}]/u.test(text) || el.closest("svg, .v-btn, .v-chip") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const colour = rgba(getComputedStyle(el).color).slice(0, 3);
      if (Math.min(...behind(el).map((bg) => ratio(colour, bg))) < 3) bad.push(text.slice(0, 80));
    }
    return bad;
  });
}

for (const width of [390, 1366]) {
  for (const state of STATES) {
    test(`FIRE card text is readable: ${state.name} at ${width}px`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 900 });
      // The retry below must not hide an app error that only happens on a first load.
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      // On a cold start Vite finds more dependencies while the page loads and reloads it, which
      // throws away a script that is running. Load again until the page stays put.
      await expect(async () => {
        await page.goto("/", { waitUntil: "networkidle" });
        await page.evaluate(async ([seed, load, member]) => {
          const path = seed === "seed-persona" ? "/src/lib/seed-persona.ts" : `/src/seeds/${seed.split("/").pop()}.ts`;
          const [s, h, a] = await Promise.all(
            [path, "/src/stores/household.ts", "/src/stores/assumptions.ts"].map((p) => import(/* @vite-ignore */ p)),
          );
          // Only the Vermas take a third argument (the financial year).
          s[load](h.useHouseholdStore(), a.useAssumptionsStore(), ...(load === "loadVermasSeed" ? ["2025-26"] : []));
          if (member) {
            const ui = await import(/* @vite-ignore */ "/src/stores/ui.ts" as string);
            ui.useUiStore().viewingMemberId = h.useHouseholdStore().data.members[0].id;
          }
          const app = (document.querySelector("#app") as unknown as { __vue_app__: { config: { globalProperties: { $router: { push(p: string): Promise<void> } } } } }).__vue_app__;
          await app.config.globalProperties.$router.push("/fire-goals/dashboard");
        }, [state.seed, state.load, "member" in state ? "yes" : ""]);
        await expect(page.locator(".fire-hero").first()).toBeVisible();
      }).toPass({ timeout: 45_000 });
      await page.waitForTimeout(1500);
      expect(await unreadable(page)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
