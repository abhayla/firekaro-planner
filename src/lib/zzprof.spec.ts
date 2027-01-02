import { it } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { loadSeed } from "@/seeds";

it("bench", () => {
  for (const spendX of [1]) {
    setActivePinia(createPinia());
    loadSeed("sharmas");
    const h = useHouseholdStore();
    h.data.expenses.avgMonthly *= spendX;
    const ui = useUiStore();
    const fire = useFireDerive() as unknown as Record<string, { value?: unknown }>;
    const slow: Record<string, number> = {};
    let total = 0;
    const ages = [52, 55, 58, 62];
    for (const age of ages) {
      ui.whatIfTargetAge = age;
      for (const [k, v] of Object.entries(fire)) {
        const t = performance.now();
        if (v && typeof v === "object" && "value" in v) void v.value;
        const d = performance.now() - t;
        slow[k] = (slow[k] ?? 0) + d;
        total += d;
      }
    }
    const top = Object.entries(slow).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}=${Math.round(v / ages.length)}`);
    console.log("BENCH", spendX, "perchange", Math.round(total / ages.length), top.join(" "));
  }
}, 600000);
