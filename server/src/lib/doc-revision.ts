import { createHash } from "node:crypto";

/**
 * Revisions for the documents that are saved whole (assumptions, scenarios, features), so a save
 * from an out-of-date copy is refused instead of replacing what another device saved. The revision
 * is a hash of the content as GET returns it; no column is needed.
 */

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .filter((k) => source[k] !== undefined)
      .sort()
      .map((k) => [k, canonical(source[k])]),
  );
}

export function docRevision(doc: unknown): string {
  if (doc === null || doc === undefined) return "none";
  return createHash("sha1").update(JSON.stringify(canonical(doc))).digest("hex");
}

const queues = new Map<string, Promise<unknown>>();

/** Runs jobs of one key one after another. The API is a single process (ecosystem.config.cjs). */
export function oneAtATime<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(job, job);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return run;
}

/**
 * Write a whole document unless the caller's copy is out of date. Returns the revision now stored,
 * or null for a conflict. A body that matches what is stored (a retry whose answer was lost) is
 * accepted without writing. A caller that sends no expected revision writes as before.
 */
export function saveIfCurrent(args: {
  key: string;
  expected: string | undefined;
  incoming: unknown;
  read: () => Promise<unknown>;
  write: () => Promise<unknown>;
}): Promise<string | null> {
  return oneAtATime(args.key, async () => {
    if (args.expected !== undefined) {
      const stored = docRevision(await args.read());
      if (stored !== args.expected) return stored === docRevision(args.incoming) ? stored : null;
    }
    await args.write();
    return docRevision(await args.read());
  });
}
