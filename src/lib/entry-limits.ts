import { assumptionsSchema, type Assumptions } from "@/types/assumptions";

/** The number typed, or null when it is empty, not a number, or outside the range. */
export function parseWithin(text: string, min: number, max: number, whole = false): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return whole && !Number.isInteger(n) ? null : n;
}

/**
 * Drops stored assumptions the schema calls impossible (200% returns, say), so the research
 * default applies instead. The server refuses such a document, so every later save would fail.
 * Values that are unusual but possible are the user's own and stay.
 */
export function dropImpossible(parsed: Partial<Assumptions>): Partial<Assumptions> {
  const out: Record<string, unknown> = { ...parsed };
  for (const [key, schema] of Object.entries(assumptionsSchema.shape)) {
    if (key in out && out[key] !== undefined && !schema.safeParse(out[key]).success) delete out[key];
  }
  return out as Partial<Assumptions>;
}
