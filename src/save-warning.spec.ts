import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// A failed save is said plainly, on every page, until a save succeeds.
const app = readFileSync(resolve(__dirname, "./App.vue"), "utf8");

describe("warning when a save fails", () => {
  it("is shown for as long as the save status is an error", () => {
    const block = app.slice(app.indexOf("saveStatus === 'error'") - 40, app.indexOf("</v-snackbar>", app.indexOf("saveStatus === 'error'")));
    expect(block).toContain(':timeout="-1"');
    expect(block).toContain("are not saved");
  });

  it("is shown when the saved plan could not be read at start", () => {
    const main = readFileSync(resolve(__dirname, "./main.ts"), "utf8");
    expect(main).toMatch(/setAdapter\(null\);\s*saveStatus\.value = "not-loaded";/);
    expect(app).toContain("saveStatus === 'not-loaded'");
  });
});
