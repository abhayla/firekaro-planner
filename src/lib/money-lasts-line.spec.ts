import { describe, it, expect } from "vitest";
import { moneyLastsSentence } from "./money-lasts-line";

const base = { stopAge: 47, planToAge: 91, stopNow: false };

describe("whether the money lasts, in one sentence", () => {
  it("says the bad start too when the money runs short", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: 68, badStartRunsOutAge: 55 })).toBe(
      "Stop at 47: your money runs out at 68; after a bad start, at 55.",
    );
  });
  it("does not repeat a bad start that is no worse", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: 68, badStartRunsOutAge: 68 })).toBe(
      "Stop at 47: your money runs out at 68.",
    );
  });
  it("keeps the lasting sentences", () => {
    expect(moneyLastsSentence({ ...base, steadyRunsOutAge: null, badStartRunsOutAge: null })).toBe(
      "Stop at 47: your money lasts to 91, even after a bad start.",
    );
    expect(moneyLastsSentence({ ...base, stopNow: true, steadyRunsOutAge: null, badStartRunsOutAge: 80 })).toBe(
      "Stop now: your money lasts to 91; after a bad start, only to 80.",
    );
  });
});
