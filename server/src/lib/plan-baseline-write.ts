/**
 * A write carrying `rebased` is the app re-working an existing locked plan, not the user locking
 * one. A screen left open from before the user's latest Re-lock would send the older plan this way,
 * so such a write only applies to the plan it was worked out from.
 */
export function planToStore<T extends { capturedAt: string; rebased?: unknown }>(stored: unknown, incoming: T): T {
  const current = stored as T | null | undefined;
  return incoming.rebased && current?.capturedAt && current.capturedAt !== incoming.capturedAt ? current : incoming;
}
