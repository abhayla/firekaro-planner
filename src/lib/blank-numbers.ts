/**
 * A cleared number box holds "" (Vuetify with `v-model.number`). The server rejects the whole
 * document for one such value, so it is tidied before saving: the fallback is restored where there
 * is one, else an optional field is removed and a required one takes zero or the lowest allowed.
 * An optional number outside its limits (a cleared year read as 0) is removed too.
 */
import { z } from "zod";

function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return unwrap(schema.unwrap());
  if (schema instanceof z.ZodDefault) return unwrap(schema.removeDefault());
  if (schema instanceof z.ZodEffects) return unwrap(schema.innerType());
  return schema;
}

function isNumber(schema: z.ZodTypeAny): boolean {
  const s = unwrap(schema);
  if (s instanceof z.ZodNumber) return true;
  if (s instanceof z.ZodLiteral) return typeof s.value === "number";
  if (s instanceof z.ZodUnion) return (s.options as z.ZodTypeAny[]).every(isNumber);
  return false;
}

function lowestAllowed(schema: z.ZodTypeAny): number {
  if (schema.safeParse(0).success) return 0;
  const s = unwrap(schema);
  const min = s instanceof z.ZodNumber ? s._def.checks.find((c) => c.kind === "min") : undefined;
  return min && "value" in min ? min.value : 0;
}

/**
 * A figure typed past a limit keeps to that limit, so the plan does not drop to a default that
 * flatters it. Nothing is returned where the default is the safer figure: a zero (a cleared box),
 * a year below its range, or a plan-to age below it.
 */
function nearestAllowed(key: string, held: unknown, schema: z.ZodTypeAny): number | undefined {
  const s = unwrap(schema);
  if (!(s instanceof z.ZodNumber) || typeof held !== "number" || !(held > 0)) return undefined;
  const limit = (kind: "min" | "max") => {
    const check = s._def.checks.find((c) => c.kind === kind);
    return check && "value" in check ? check.value : undefined;
  };
  // A longer life and an earlier stop are the cautious ways to round.
  let near = s.isInt ? (key === "planToAge" ? Math.ceil(held) : Math.floor(held)) : held;
  const min = limit("min");
  const max = limit("max");
  if (max !== undefined && near > max) near = max;
  if (min !== undefined && near < min) {
    if (key === "planToAge" || min >= 1900) return undefined;
    near = min;
  }
  return schema.safeParse(near).success ? near : undefined;
}

/** Tidies `value` in place against `schema`. */
export function tidyBlankNumbers(value: unknown, schema: z.ZodTypeAny, fallback?: unknown): void {
  if (value === null || typeof value !== "object") return;
  const s = unwrap(schema);
  if (s instanceof z.ZodArray) {
    for (const item of value as unknown[]) tidyBlankNumbers(item, s.element);
    return;
  }
  if (s instanceof z.ZodRecord) {
    for (const item of Object.values(value)) tidyBlankNumbers(item, s.valueSchema);
    return;
  }
  if (s instanceof z.ZodUnion || s instanceof z.ZodDiscriminatedUnion) {
    for (const option of s.options as z.ZodTypeAny[]) tidyBlankNumbers(value, option);
    return;
  }
  if (!(s instanceof z.ZodObject)) return;
  const row = value as Record<string, unknown>;
  const back = (fallback ?? {}) as Record<string, unknown>;
  for (const [key, field] of Object.entries(s.shape as Record<string, z.ZodTypeAny>)) {
    if (!(key in row)) continue;
    const held = row[key];
    if (!isNumber(field)) {
      tidyBlankNumbers(held, field, back[key]);
      continue;
    }
    const blank = held === "" || (typeof held === "number" && !Number.isFinite(held)) || (held === null && !field.isNullable());
    // A number box without `.number` leaves the digits as text.
    const typed = !blank && typeof held === "string" && Number.isFinite(Number(held)) ? Number(held) : undefined;
    if (typed !== undefined) row[key] = typed;
    else if (blank) {
      if (typeof back[key] === "number") row[key] = back[key];
      else if (field.isOptional()) delete row[key];
      else row[key] = lowestAllowed(field);
    }
    if (field.isOptional() && key in row && !field.safeParse(row[key]).success) {
      const near = nearestAllowed(key, row[key], field);
      if (near === undefined) delete row[key];
      else row[key] = near;
    }
  }
}
