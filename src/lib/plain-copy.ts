import { toRaw } from "vue";

/**
 * A plain copy of a store object, read through the reactive wrapper so a computed that calls this
 * still hears every change. The math reads the same values thousands of times per plan, and
 * reading them through the wrapper costs about a fifth of the time.
 */
export function plainCopy<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(plainCopy) as T;
  const raw = toRaw(value);
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return raw;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = plainCopy((value as Record<string, unknown>)[key]);
  return copy as T;
}
