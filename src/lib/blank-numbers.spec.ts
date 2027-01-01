import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import { z } from "zod";
import { tidyBlankNumbers } from "@/lib/blank-numbers";
import { setAdapter } from "@/lib/storage-adapter";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadVermasSeed } from "@/seeds/vermas";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useHouseholdStore } from "@/stores/household";
import { assumptionsSchema, DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { householdSchema } from "@/types/household";

/** Every number field of every record present is cleared, as an emptied box leaves it. */
function clearAll(value: unknown, schema: z.ZodTypeAny): number {
  let s = schema;
  while (s instanceof z.ZodOptional || s instanceof z.ZodNullable || s instanceof z.ZodDefault || s instanceof z.ZodEffects) {
    s = s instanceof z.ZodDefault ? s.removeDefault() : s instanceof z.ZodEffects ? s.innerType() : s.unwrap();
  }
  if (value === null || typeof value !== "object") return 0;
  if (s instanceof z.ZodArray) return (value as unknown[]).reduce<number>((n, v) => n + clearAll(v, (s as z.ZodArray<z.ZodTypeAny>).element), 0);
  if (!(s instanceof z.ZodObject)) return 0;
  let cleared = 0;
  const row = value as Record<string, unknown>;
  for (const [key, field] of Object.entries(s.shape as Record<string, z.ZodTypeAny>)) {
    let inner = field;
    while (inner instanceof z.ZodOptional || inner instanceof z.ZodDefault) {
      inner = inner instanceof z.ZodDefault ? inner.removeDefault() : inner.unwrap();
    }
    if (inner instanceof z.ZodNumber) {
      row[key] = "";
      cleared++;
    } else cleared += clearAll(row[key], field);
  }
  return cleared;
}

const saved = new Map<string, string>();
const adapter = {
  get: <T,>(k: string): T | null => (saved.has(k) ? (JSON.parse(saved.get(k)!) as T) : null),
  set: (k: string, v: unknown) => void saved.set(k, JSON.stringify(v)),
  remove: (k: string) => void saved.delete(k),
  clearForCurrentUser: () => saved.clear(),
};

describe("cleared number boxes", () => {
  beforeEach(() => {
    saved.clear();
    setAdapter(adapter);
    setActivePinia(createPinia());
  });

  const seeds = {
    sharmas: () => loadSeedPersona(useHouseholdStore(), useAssumptionsStore()),
    iyers: () => loadIyersSeed(useHouseholdStore(), useAssumptionsStore()),
    mehtas: () => loadMehtasSeed(useHouseholdStore(), useAssumptionsStore()),
    vermas: () => loadVermasSeed(useHouseholdStore(), useAssumptionsStore()),
  };

  it.each(Object.entries(seeds))("%s: every number cleared still saves in a form the server accepts", async (_, load) => {
    load();
    const store = useHouseholdStore();
    expect(clearAll(store.data, householdSchema)).toBeGreaterThan(20);
    await nextTick();
    await nextTick();
    const result = householdSchema.safeParse(JSON.parse(saved.get("household")!));
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it("clears the optional ESOP prices rather than sending empty text", async () => {
    const store = useHouseholdStore();
    loadVermasSeed(store, useAssumptionsStore());
    const row = store.addInvestment({ type: "ESOP", value: 0, ownerId: "arjun", totalGrantValue: 5_000_000, vestedPercent: 100, exercisePrice: 40, fmvAtVest: 100 });
    store.updateInvestment(row.id, { exercisePrice: "" as never, fmvAtVest: "" as never });
    await nextTick();
    await nextTick();
    const doc = householdSchema.parse(JSON.parse(saved.get("household")!));
    const esop = doc.investments.find((i) => i.id === row.id)!;
    expect(esop.value).toBe(5_000_000);
    expect("exercisePrice" in esop).toBe(false);
  });

  it("removes a cleared year that a form read as 0", async () => {
    const store = useHouseholdStore();
    loadVermasSeed(store, useAssumptionsStore());
    store.addInvestment({ type: "PPF", value: 100, ownerId: "arjun", openingYear: 0 });
    await nextTick();
    await nextTick();
    const result = householdSchema.safeParse(JSON.parse(saved.get("household")!));
    expect(result.success).toBe(true);
  });

  it("keeps a typed age to its limit instead of dropping to the default", () => {
    const row = { planToAge: 115, targetRetirementAge: 55.5 };
    const schema = z.object({
      planToAge: z.number().int().min(50).max(110).optional(),
      targetRetirementAge: z.number().int().min(30).max(80).optional(),
    });
    tidyBlankNumbers(row, schema);
    expect(row).toEqual({ planToAge: 110, targetRetirementAge: 55 });
    const other = { planToAge: 95.5, targetRetirementAge: 28 };
    tidyBlankNumbers(other, schema);
    expect(other).toEqual({ planToAge: 96, targetRetirementAge: 30 });
  });

  it("gives a cleared assumption its default back", () => {
    const values = { ...DEFAULT_ASSUMPTIONS, inflation: "" as unknown as number };
    tidyBlankNumbers(values, assumptionsSchema, DEFAULT_ASSUMPTIONS);
    expect(values.inflation).toBe(DEFAULT_ASSUMPTIONS.inflation);
  });
});
