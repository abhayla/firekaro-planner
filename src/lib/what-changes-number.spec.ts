import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeed } from "@/seeds";
import { whatChangesNumber } from "./what-changes-number";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };

describe.each(["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const)("what changes the number: %s", (seed) => {
  it("less spending and no premiums each lower the amount for the same stop age", () => {
    setActivePinia(createPinia());
    loadSeed(seed);
    const input = {
      snapshot: useHouseholdStore().data,
      assumptions: useAssumptionsStore().values,
      lens,
      currentYear: 2026,
      stopAge: 55,
    };
    const rows = whatChangesNumber(input);
    const need = (label: string) => rows.find((r) => r.label.startsWith(label))?.need;
    const later = rows.find((r) => r.label === "Stop at 58");
    const now = whatChangesNumber({ ...input, stopAge: 52 }).find((r) => r.label === "Stop at 55")!.need;
    expect(need("Spend")!).toBeLessThan(now);
    expect(need("Leave out") ?? 0).toBeLessThan(now);
    expect(later).toBeDefined();
  });
});
