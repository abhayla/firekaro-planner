import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// An education goal already in the plan is never counted a second time without the user saying so.
const card = readFileSync(resolve(__dirname, "./StudyAbroadCard.vue"), "utf8");

describe("study abroad with an education goal already there", () => {
  it("asks replace or keep both before anything can be added", () => {
    expect(card).toContain("!editingId.value && !!clash.value && !replace.value && !keepBoth.value");
    expect(card).toContain(':disabled="!ready || mustChoose || !keepCost"');
    expect(card).not.toContain("otherwise both are counted");
  });
});
